"use server"

import { randomUUID } from "crypto"
import { createClient } from "@/lib/supabase/server"
import { traerTodo } from "@/lib/supabase/traer-todo"
import { puedeBuscar, limiteBusqueda } from "@/lib/busqueda"
import { buscarSimilares } from "@/lib/similitud-texto"
import { obtenerPermisosRol, obtenerPermisosUsuario, obtenerUsuarioId } from "@/lib/permisos"
import { requerirScope } from "@/lib/permisos"
import { combinarBloquesConResoluciones } from "@/lib/apu-import-types"
import { mapearDatosDesperdicio, type DatosDesperdicio } from "@/lib/desperdicio"
import {
  esConceptoFijo,
  NOMBRE_CONCEPTO_FIJO,
  type ConceptoFijo,
  type FilaModalidad,
  type Modalidad,
  type ResultadoModalidades,
} from "@/lib/modalidades"
import type { ItemInfoModalidad } from "@/lib/excel-modalidades"
import type { ItemVigente as ItemVigenteComparar } from "@/lib/comparar-version"
import {
  compararUnidad,
  describirPresentacion,
  lineaNecesitaConversion,
  nombreUnidad,
  normalizarUnidad,
  unidadMaestro,
  type PresentacionInsumo,
} from "@/lib/unidades"
import { CATEGORIAS_APU } from "@/app/(app)/presupuestos/categorias-apu"
import type { ResultadoAccion } from "@/lib/caja-menor"
import { conversionPendiente } from "@/lib/requisicion-unidades"
import type {
  BloqueApuInput,
  ResolucionInsumo,
  BloqueConResolucion,
  FilaRevisionImport,
  CandidatoInsumo,
  CategoriaManoObra,
  ResolucionManoObra,
  CategoriaEquipo,
  ResolucionEquipo,
  FilaExportTransporte,
  FilaImportTransporte,
} from "@/lib/apu-import-types"
import type { FilaPrecioInsumo, ListasPreciosInsumos, SolicitudParaPrecio } from "@/lib/excel-precios-insumos"
import {
  claveActividad,
  claveSolicitudRecurso,
  claveUnidad,
  mapSolicitudRecursoAprobar,
  type SolicitudRecursoAprobar,
} from "@/lib/solicitudes-recurso"

//Aprobado


// Ver sin editar (Compras ve el presupuesto para seguir de dónde sale una
// requisición): la pantalla oculta lo que escribe. La base lo exige igual
// (proyectos_editables = acción editar_presupuestos).
export async function puedeEditarPresupuestos(): Promise<boolean> {
  const p = await obtenerPermisosRol()
  return !!p && (p.esAdministrador || p.acciones.includes("editar_presupuestos"))
}

export async function crearPresupuesto(proyectoId: string, nombre: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("presupuestos")
    .insert({ proyecto_id: proyectoId, nombre })
    .select()
    .single()

  if (error) {
    if (error.code === "23505") {
      throw new Error(
        "Este proyecto ya tiene un presupuesto. Usa 'Crear versión nueva' en vez de crear uno nuevo."
      )
    }
    throw new Error(error.message)
  }

  return data
}

export async function verProyectos() {
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  if (!userId) {
    throw new Error("No autenticado.")
  }

  const permisos = await obtenerPermisosUsuario(userId)

  if (permisos.veTodosProyectos) {
    const { data, error } = await supabase
      .from("proyectos")
      .select("id, codigo, nombre")
      .eq("solo_pagos", false)
      .order("codigo", { ascending: false, nullsFirst: false })

    if (error) {
      throw new Error(error.message)
    }

    return data
  }

  const idsPermitidos = Array.from(permisos.proyectos.keys())

  if (idsPermitidos.length === 0) {
    return []
  }

  const { data, error } = await supabase
    .from("proyectos")
    .select("id, codigo, nombre")
    .eq("solo_pagos", false)
    .in("id", idsPermitidos)
    .order("codigo", { ascending: false, nullsFirst: false })

  if (error) {
    throw new Error(error.message)
  }

  return data
}

export type PresupuestoExistente = {
  id: string
  nombre: string
  estado: string
  created_at: string
}

export async function verPresupuestoDeProyecto(
  proyectoId: string
): Promise<PresupuestoExistente | null> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("presupuestos")
    .select("id, nombre, estado, created_at")
    .eq("proyecto_id", proyectoId)
    .maybeSingle()

  if (error) {
    throw new Error(error.message)
  }

  return data
}

export async function cargarItemsDePresupuesto(
  presupuestoId: string
): Promise<ItemPresupuesto[]> {
  const supabase = await createClient()

  const { data: presupuesto, error: errorPresupuesto } = await supabase
    .from("presupuestos")
    .select("version_actual_id")
    .eq("id", presupuestoId)
    .single()

  if (errorPresupuesto) {
    throw new Error(errorPresupuesto.message)
  }

  if (!presupuesto.version_actual_id) {
    return []
  }

  return cargarVersion(presupuesto.version_actual_id)
}

function ordenarJerarquicamente(items: ItemPresupuesto[]): ItemPresupuesto[] {
  const hijosPorPadre = new Map<string | null, ItemPresupuesto[]>()

  for (const item of items) {
    const lista = hijosPorPadre.get(item.padreId) ?? []
    lista.push(item)
    hijosPorPadre.set(item.padreId, lista)
  }

  for (const lista of hijosPorPadre.values()) {
    lista.sort((a, b) => a.codigo.localeCompare(b.codigo, "es", { numeric: true }))
  }

  const resultado: ItemPresupuesto[] = []

  function visitar(padreId: string | null) {
    for (const item of hijosPorPadre.get(padreId) ?? []) {
      resultado.push(item)
      visitar(item.id)
    }
  }

  visitar(null)

  const idsIncluidos = new Set(resultado.map((i) => i.id))
  for (const item of items) {
    if (!idsIncluidos.has(item.id)) {
      resultado.push(item)
    }
  }

  return resultado
}

export type ItemPresupuestoInput = {
  id: string
  padreId: string | null
  nivel: number
  codigo: string
  descripcion: string
  unidad: string | null
  cantidad?: number | null
  valorUnitario?: number | null
  valorTotal?: number | null
  apuId?: string | null
  precioOriginal: number | null
}

export type ItemPresupuesto = ItemPresupuestoInput & {
  guardado: boolean
  pendienteAprobacion?: boolean
  // Modalidad de ejecución (20270101003900); null = sin modalidad.
  modalidad?: Modalidad | null
}

async function obtenerOCrearVersionActual(
  supabase: Awaited<ReturnType<typeof createClient>>,
  presupuestoId: string
): Promise<string> {
  const { data: presupuesto, error: errorLectura } = await supabase
    .from("presupuestos")
    .select("version_actual_id")
    .eq("id", presupuestoId)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }

  if (presupuesto.version_actual_id) {
    return presupuesto.version_actual_id
  }

  const { data: nuevaVersion, error: errorCreacion } = await supabase
    .from("presupuesto_versiones")
    .insert({ presupuesto_id: presupuestoId, numero: 1, nombre: "Versión inicial" })
    .select("id")
    .single()

  if (errorCreacion) {
    throw new Error(errorCreacion.message)
  }

  const { error: errorLink } = await supabase
    .from("presupuestos")
    .update({ version_actual_id: nuevaVersion.id })
    .eq("id", presupuestoId)

  if (errorLink) {
    throw new Error(errorLink.message)
  }

  return nuevaVersion.id
}

export type VersionPresupuesto = {
  id: string
  numero: number
  nombre: string
  creadoEn: string
  esActual: boolean
}

export async function listarVersiones(presupuestoId: string): Promise<VersionPresupuesto[]> {
  const supabase = await createClient()

  const [{ data: presupuesto, error: errorPresupuesto }, { data, error }] = await Promise.all([
    supabase.from("presupuestos").select("version_actual_id").eq("id", presupuestoId).single(),
    supabase
      .from("presupuesto_versiones")
      .select("id, numero, nombre, creado_en")
      .eq("presupuesto_id", presupuestoId)
      .order("numero", { ascending: false }),
  ])
  if (errorPresupuesto) throw new Error(errorPresupuesto.message)
  if (error) throw new Error(error.message)

  return (data ?? []).map((v) => ({
    id: v.id,
    numero: v.numero,
    nombre: v.nombre,
    creadoEn: v.creado_en,
    esActual: v.id === presupuesto.version_actual_id,
  }))
}

// ---------------------------------------------------------------------------
// Import con hoja APU abandonado (20261103000000_import_presupuesto_abandonado.sql).
// La página que importa avisa cada 10 s que sigue viva (latido) y lo limpia
// al terminar. Si alguien sale de la página a mitad, el latido se detiene y
// al abrir el presupuesto se descarta lo subido: hay que volver a importar.
// ---------------------------------------------------------------------------

export async function latidoImportPresupuesto(presupuestoId: string, activo: boolean) {
  const supabase = await createClient()
  const { error } = await supabase.rpc("latido_import_presupuesto", {
    p_presupuesto_id: presupuestoId,
    p_activo: activo,
  })
  if (error) throw new Error(error.message)
}

export type ResultadoImportAbandonado =
  | { estado: "ninguno" | "con_movimientos" }
  | { estado: "en_curso"; segundos: number }
  | { estado: "descartado"; presupuestoBorrado: boolean; version: string }

export async function descartarImportAbandonado(presupuestoId: string): Promise<ResultadoImportAbandonado> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("descartar_import_abandonado", { p_presupuesto_id: presupuestoId })
  if (error) throw new Error(error.message)
  const r = (data ?? { estado: "ninguno" }) as any
  if (r.estado === "en_curso") return { estado: "en_curso", segundos: Number(r.segundos) }
  if (r.estado === "descartado") {
    return { estado: "descartado", presupuestoBorrado: Boolean(r.presupuesto_borrado), version: r.version }
  }
  return { estado: r.estado === "con_movimientos" ? "con_movimientos" : "ninguno" }
}

// % de subcontrato a todo costo del proyecto (20270101003900); null = no se ha
// fijado (Admin › Proyectos).
export async function obtenerTopeTodoCosto(proyectoId: string): Promise<number | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("proyectos").select("tope_todo_costo_pct").eq("id", proyectoId).maybeSingle()
  if (error) throw new Error(error.message)
  return data?.tope_todo_costo_pct == null ? null : Number(data.tope_todo_costo_pct)
}

// Aplica las modalidades a la versión vigente del presupuesto
// (fijar_modalidades_presupuesto). Con confirmar = false solo devuelve el
// resumen; si alguna fila tiene error no aplica nada y devuelve los errores.
export async function fijarModalidadesPresupuesto(
  presupuestoId: string,
  filas: FilaModalidad[],
  confirmar: boolean
): Promise<ResultadoModalidades> {
  const supabase = await createClient()
  const { data: presupuesto, error: errorPresupuesto } = await supabase
    .from("presupuestos")
    .select("version_actual_id")
    .eq("id", presupuestoId)
    .single()
  if (errorPresupuesto) throw new Error(errorPresupuesto.message)
  if (!presupuesto.version_actual_id) throw new Error("El presupuesto todavía no tiene versión.")

  const { data, error } = await supabase.rpc("fijar_modalidades_presupuesto", {
    p_version_id: presupuesto.version_actual_id,
    p_filas: filas,
    p_confirmar: confirmar,
  })
  if (error) throw new Error(error.message)
  const r = data as any
  if (confirmar && r.aplicado) await candidatosManoObraAgregada(supabase, presupuesto.version_actual_id)
  return {
    aplicado: Boolean(r.aplicado),
    errores: (r.errores ?? []).map((e: any) => ({ fila: Number(e.fila), codigo: e.codigo ?? null, error: String(e.error) })),
    cambian: Number(r.cambian ?? 0),
    porModalidad: r.por_modalidad ?? {},
    lineasGuardadas: Number(r.lineas_guardadas ?? 0),
    lineasNoRequeridas: Number(r.lineas_no_requeridas ?? 0),
    solicitudesCerradas: Number(r.solicitudes_cerradas ?? 0),
    valorAntes: Number(r.valor_antes ?? 0),
    valorDespues: Number(r.valor_despues ?? r.valor_antes ?? 0),
    preciosCambian: Number(r.precios_cambian ?? 0),
  }
}

// La mano de obra que agregó la modalidad (subcontrato de mano de obra en un
// ítem sin mano de obra, 20270101004600) llega sin candidatos: se le ponen los
// del catálogo con el nombre del ítem (el mismo ranking del import), para
// elegirla en Revisar pendientes. Solo las que todavía no tienen.
async function candidatosManoObraAgregada(supabase: Awaited<ReturnType<typeof createClient>>, versionId: string) {
  const { data, error } = await supabase
    .from("apu_import_revision")
    .select("id, candidatos, presupuesto_items!inner(descripcion, version_id)")
    .eq("agregada_por_modalidad", true)
    .eq("estado", "pendiente")
    .is("dividida_de", null)
    .eq("presupuesto_items.version_id", versionId)
  if (error) throw new Error(error.message)
  const sinCandidatos = (data ?? []).filter((f: any) => !Array.isArray(f.candidatos) || f.candidatos.length === 0)
  await procesarEnLotes(sinCandidatos, 8, async (f: any) => {
    const candidatos = await buscarManoObraSimilares(f.presupuesto_items?.descripcion ?? "")
    if (candidatos.length === 0) return
    const { error: e } = await supabase.from("apu_import_revision").update({ candidatos }).eq("id", f.id)
    if (e) throw new Error(e.message)
  })
}

// Ítems hoja de la versión con lo que hace falta para el Excel de modalidades
// (info_modalidades_version, 20270101004100).
export async function infoModalidadesVersion(versionId: string): Promise<ItemInfoModalidad[]> {
  const supabase = await createClient()
  const filas = await traerTodo<any>((desde, hasta) =>
    supabase.rpc("info_modalidades_version", { p_version_id: versionId }).range(desde, hasta)
  )
  const numeroONull = (v: unknown) => (v == null ? null : Number(v))
  return filas.map((f) => ({
    codigo: f.codigo,
    descripcion: f.descripcion,
    unidad: f.unidad ?? null,
    precioOficial: numeroONull(f.precio_original),
    modalidad: f.modalidad ?? null,
    manoObraOficial: numeroONull(f.mano_obra_oficial),
    herramientaMenorPct: numeroONull(f.herramienta_menor_pct),
    herramientaMenorApu: numeroONull(f.herramienta_menor_apu),
    tieneManoObra: Boolean(f.tiene_mano_obra),
    conInsumos: Boolean(f.con_insumos),
    conMovimientos: Boolean(f.con_movimientos),
  }))
}

// Lo mismo, desde el presupuesto (su versión vigente): para cambiar la
// modalidad de un ítem en Revisar pendientes.
export async function infoModalidadesPresupuesto(presupuestoId: string): Promise<ItemInfoModalidad[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("presupuestos").select("version_actual_id").eq("id", presupuestoId).single()
  if (error) throw new Error(error.message)
  if (!data.version_actual_id) return []
  return infoModalidadesVersion(data.version_actual_id)
}

// Para cambiar la modalidad desde el editor de APU: el presupuesto y los ítems
// de la versión vigente del ítem (null si el ítem es de una versión vieja).
export async function infoModalidadesDeItem(
  presupuestoItemId: string
): Promise<{ presupuestoId: string; codigo: string; items: ItemInfoModalidad[] } | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("presupuesto_items")
    .select("codigo, version_id, presupuesto_id, presupuestos:presupuesto_id(version_actual_id)")
    .eq("id", presupuestoItemId)
    .single()
  if (error) throw new Error(error.message)
  const vigente = (data as any).presupuestos?.version_actual_id
  if (!vigente || vigente !== data.version_id) return null
  return { presupuestoId: data.presupuesto_id, codigo: data.codigo, items: await infoModalidadesVersion(vigente) }
}

// Versión nueva desde el Excel (20270101004700): cada línea que ya estaba en
// la versión anterior toma lo decidido antes (línea resuelta con la cantidad
// nueva, la misma solicitud pendiente, el rechazo); pasan el desperdicio y las
// modalidades. Una sola vez por versión.
export type ResultadoReutilizarDecisiones = {
  resueltas: number
  solicitudes: number
  rechazadas: number
  nuevas: number
  quitadas: number
  modalidades: number
  erroresModalidades: { codigo: string | null; error: string }[]
}

export async function reutilizarDecisionesVersionAnterior(presupuestoId: string): Promise<ResultadoReutilizarDecisiones> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("reutilizar_decisiones_version", { p_presupuesto_id: presupuestoId })
  if (error) throw new Error(error.message)
  const r = data as any
  return {
    resueltas: Number(r.resueltas ?? 0),
    solicitudes: Number(r.solicitudes ?? 0),
    rechazadas: Number(r.rechazadas ?? 0),
    nuevas: Number(r.nuevas ?? 0),
    quitadas: Number(r.quitadas ?? 0),
    modalidades: Number(r.modalidades ?? 0),
    erroresModalidades: ((r.errores_modalidades ?? []) as any[]).map((e) => ({ codigo: e.codigo ?? null, error: String(e.error) })),
  }
}

export async function crearVersionVacia(
  presupuestoId: string,
  nombre: string
): Promise<VersionPresupuesto> {
  const supabase = await createClient()

  const { data: ultimaVersion, error: errorUltima } = await supabase
    .from("presupuesto_versiones")
    .select("numero")
    .eq("presupuesto_id", presupuestoId)
    .order("numero", { ascending: false })
    .limit(1)
    .maybeSingle()

  if (errorUltima) {
    throw new Error(errorUltima.message)
  }

  const siguienteNumero = (ultimaVersion?.numero ?? 0) + 1

  const { data: nuevaVersion, error: errorCreacion } = await supabase
    .from("presupuesto_versiones")
    .insert({ presupuesto_id: presupuestoId, numero: siguienteNumero, nombre })
    .select("id, numero, nombre, creado_en")
    .single()

  if (errorCreacion) {
    throw new Error(errorCreacion.message)
  }

  const { error: errorLink } = await supabase
    .from("presupuestos")
    .update({ version_actual_id: nuevaVersion.id })
    .eq("id", presupuestoId)

  if (errorLink) {
    throw new Error(errorLink.message)
  }

  return {
    id: nuevaVersion.id,
    numero: nuevaVersion.numero,
    nombre: nuevaVersion.nombre,
    creadoEn: nuevaVersion.creado_en,
    esActual: true,
  }
}

// Columnas de item_apu que hay que copiar al duplicar un APU (versión nueva,
// APU recomendado). Antes solo se copiaban las de insumo y se perdían las
// líneas de mano de obra, equipo, transporte y herramienta menor: el APU
// copiado valía menos en cuanto se recalculaba.
const COLUMNAS_COPIA_ITEM_APU =
  "insumo_id, mano_obra_categoria_id, porcentaje_mano_obra, equipo_categoria_id, transporte_precio_id, cantidad, cantidad_base, rendimiento, tipo, precio_unitario_congelado, unidad, factor_unidad, no_aplica, concepto_fijo"

function copiaLineaApu(linea: any, apuId: string) {
  return {
    apu_id: apuId,
    insumo_id: linea.insumo_id,
    mano_obra_categoria_id: linea.mano_obra_categoria_id,
    porcentaje_mano_obra: linea.porcentaje_mano_obra,
    equipo_categoria_id: linea.equipo_categoria_id,
    transporte_precio_id: linea.transporte_precio_id,
    // Sin desperdicio: la copia toma el % de SU versión (disparador
    // trg_item_apu_desperdicio, 20270101003000).
    cantidad: linea.cantidad_base ?? linea.cantidad,
    rendimiento: linea.rendimiento ?? 1,
    tipo: linea.tipo,
    precio_unitario_congelado: linea.precio_unitario_congelado,
    unidad: linea.unidad ?? null,
    factor_unidad: linea.factor_unidad ?? 1,
    no_aplica: linea.no_aplica ?? null,
  }
}

// Versión nueva = copia de la actual (ítems con su jerarquía y un APU propio
// por ítem, con el precio congelado tal cual) que queda como actual. Todo en
// una transacción en la base (crear_nueva_version,
// 20261228300000_crear_nueva_version.sql): antes se hacía aquí en 5 pasos y un
// fallo a mitad dejaba una versión vacía y APUs huérfanos.
export async function crearNuevaVersion(
  presupuestoId: string,
  nombre: string
): Promise<VersionPresupuesto> {
  const supabase = await createClient()

  // Un presupuesto recién creado todavía no tiene versión: se crea la inicial.
  await obtenerOCrearVersionActual(supabase, presupuestoId)

  const { data, error } = await supabase.rpc("crear_nueva_version", {
    p_presupuesto_id: presupuestoId,
    p_nombre: nombre,
  })
  if (error) throw new Error(error.message)

  const v = data as { id: string; numero: number; nombre: string; creado_en: string }
  return {
    id: v.id,
    numero: Number(v.numero),
    nombre: v.nombre,
    creadoEn: v.creado_en,
    esActual: true,
  }
}
// Líneas del import de la versión vigente que todavía no son línea de APU
// (pendientes, rechazadas o esperando una solicitud de insumo). crear_nueva_version
// no las copia: la pantalla avisa antes de crear la versión (2026-11-11).
export async function contarLineasSinResolverVersion(
  presupuestoId: string
): Promise<{ pendientes: number; esperandoSolicitud: number }> {
  const supabase = await createClient()
  const { data: p, error: errorP } = await supabase
    .from("presupuestos")
    .select("version_actual_id")
    .eq("id", presupuestoId)
    .maybeSingle()
  if (errorP) throw new Error(errorP.message)
  if (!p?.version_actual_id) return { pendientes: 0, esperandoSolicitud: 0 }

  const contar = async (estados: string[]) => {
    const { count, error } = await supabase
      .from("apu_import_revision")
      .select("id, presupuesto_items!inner(version_id)", { count: "exact", head: true })
      .eq("presupuesto_items.version_id", p.version_actual_id)
      .is("item_apu_id", null)
      .in("estado", estados)
    if (error) throw new Error(error.message)
    return count ?? 0
  }
  const [pendientes, esperandoSolicitud] = await Promise.all([
    contar(["pendiente", "rechazado"]),
    contar(["solicitud_pendiente"]),
  ])
  return { pendientes, esperandoSolicitud }
}
//Funcion para borrar presupuesto en descartar
// Borra el presupuesto COMPLETO (todas sus versiones e ítems). Se niega si
// ya hay requisiciones sobre él: la base no lo permitiría igual (FK), pero
// devolvía un error técnico; además borrar un presupuesto en uso perdería
// la trazabilidad de lo pedido y comprado.
export async function EliminarPresupuesto(presupuestoId: string) {
  const supabase = await createClient()

  const { count, error: errorConteo } = await supabase
    .from("pedidos_insumos")
    .select("id, presupuesto_item:presupuesto_items!inner(presupuesto_id)", { count: "exact", head: true })
    .eq("presupuesto_item.presupuesto_id", presupuestoId)
  if (errorConteo) throw new Error(errorConteo.message)
  if ((count ?? 0) > 0) {
    throw new Error(
      `No se puede borrar: este presupuesto ya tiene ${count} requisición(es). Si necesitas cambiarlo, crea una versión nueva.`
    )
  }

  const { data, error: errorBorrar } = await supabase
    .from("presupuestos")
    .delete()
    .eq("id", presupuestoId)
    .select("id")

  if (errorBorrar) throw new Error(errorBorrar.message)
  // RLS no da error al bloquear un DELETE: simplemente no borra filas.
  if (!data || data.length === 0) {
    throw new Error("No se borró el presupuesto: no tienes permiso para editar este proyecto.")
  }
}
export async function actualizarEstadoPresupuesto(
  presupuestoId: string,
  nuevoEstado: "Borrador" | "En ejecucion" | "Con movimientos"
) {
  const supabase = await createClient()
  const { error } = await supabase
    .from("presupuestos")
    .update({ estado: nuevoEstado })
    .eq("id", presupuestoId)

  if (error) {
    throw new Error(error.message)
  }
}

export async function cargarVersion(versionId: string): Promise<ItemPresupuesto[]> {
  const supabase = await createClient()

  // Paginado: la API corta en 1000 filas sin avisar; un presupuesto más
  // grande se veía (y se exportaba) incompleto.
  const data = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("presupuesto_items")
      .select(
        "id, padre_id, nivel, codigo, descripcion, unidad, cantidad, valor_unitario, valor_total, apu_id, precio_original, modalidad"
      )
      .eq("version_id", versionId)
      .order("id")
      .range(desde, hasta)
  )

  const items: ItemPresupuesto[] = data.map((r) => ({
    id: r.id,
    padreId: r.padre_id,
    nivel: r.nivel,
    codigo: r.codigo,
    descripcion: r.descripcion,
    unidad: r.unidad,
    cantidad: r.cantidad,
    valorUnitario: r.valor_unitario,
    valorTotal: r.valor_total,
    apuId: r.apu_id,
    precioOriginal: r.precio_original,
    modalidad: r.modalidad ?? null,
    guardado: true,
  }))

  return ordenarJerarquicamente(items)
}

export async function AñadirItemPresuouesto(
  presupuestoId: string,
  items: ItemPresupuestoInput[]
) {
  const supabase = await createClient()

  const versionActualId = await obtenerOCrearVersionActual(supabase, presupuestoId)

  const filas = items.map((item) => ({
    id: item.id,
    presupuesto_id: presupuestoId,
    version_id: versionActualId,
    padre_id: item.padreId,
    nivel: item.nivel,
    codigo: item.codigo,
    descripcion: item.descripcion,
    unidad: item.unidad,
    cantidad: item.cantidad ?? null,
    // la base guarda el unitario con 2 decimales: el total se calcula con ese
    // mismo valor redondeado, para que unitario × cantidad = total
    valor_unitario: item.valorUnitario != null ? redondear2(item.valorUnitario) : null,
    valor_total:
      item.cantidad != null && item.valorUnitario != null
        ? redondear2(item.cantidad * redondear2(item.valorUnitario))
        : null,
    apu_id: item.apuId ?? null,
    precio_original: item.precioOriginal ?? null,
  }))

  const { error } = await supabase.from("presupuesto_items").insert(filas)

  if (error) {
    throw new Error(error.message)
  }

  return filas.length
}

export async function actualizarCantidadPresupuestoItem(
  id: string,
  nuevaCantidad: number
): Promise<{ cantidad: number; valorTotal: number | null }> {
  if (!Number.isFinite(nuevaCantidad) || nuevaCantidad < 0) {
    throw new Error("La cantidad no puede ser negativa.")
  }
  const supabase = await createClient()

  const { data: actual, error: errorLectura } = await supabase
    .from("presupuesto_items")
    .select("valor_unitario, version_id, presupuesto:presupuestos(version_actual_id)")
    .eq("id", id)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }
  // Las versiones anteriores son de solo lectura (la pantalla lo bloquea,
  // pero la acción no lo validaba: una pestaña vieja podía cambiarlas).
  // El embed puede venir como objeto o como arreglo según cómo lo infiera
  // PostgREST; se normaliza.
  const embed = actual.presupuesto as unknown
  const presupuestoPadre = (Array.isArray(embed) ? embed[0] : embed) as { version_actual_id: string | null } | null
  const versionActual = presupuestoPadre?.version_actual_id
  if (versionActual && actual.version_id !== versionActual) {
    throw new Error("Este ítem es de una versión anterior del presupuesto (solo lectura). Actualiza la página.")
  }

  const valorTotal =
    actual.valor_unitario != null ? redondear2(nuevaCantidad * Number(actual.valor_unitario)) : null

  const { error } = await supabase
    .from("presupuesto_items")
    .update({ cantidad: nuevaCantidad, valor_total: valorTotal })
    .eq("id", id)

  if (error) {
    throw new Error(error.message)
  }

  return { cantidad: nuevaCantidad, valorTotal }
}

export type InsumoSugerido = {
  id: string
  codigo: number
  descripcion: string
  u_m: string | null
  tipo: string | null
  vr_unitario: number | null
  // presentación (1 u_m = contenido unidad_uso), si la tiene
  unidad_uso?: string | null
  contenido?: number | null
}

export async function buscarInsumos(
  termino: string,
  tipos?: string[]
): Promise<InsumoSugerido[]> {
  if (!puedeBuscar(termino)) return []

  const supabase = await createClient()

  let query = supabase
    .from("maestro_insumos")
    .select("id, codigo, descripcion, u_m, tipo, vr_unitario, unidad_uso, contenido")
    .ilike("descripcion", `%${termino.trim()}%`)
    .order("descripcion")
    .limit(limiteBusqueda(termino))

  if (tipos && tipos.length > 0) {
    query = query.in("tipo", tipos)
  }

  const { data, error } = await query

  if (error) {
    throw new Error(error.message)
  }

  // vr_unitario ya no es "el" precio -- maestro_insumos.vr_unitario solo
  // sirve de fallback para un insumo sin historial de compras. Acá se
  // sobreescribe con el precio EFECTIVO (promedio de compra dinámico si
  // lo tiene) vía precios_efectivos_insumos, en un solo round-trip para
  // toda la lista -- así lo que se muestra/usa para recomendar precio ya
  // no depende del campo fijo. El campo se sigue llamando vr_unitario
  // (mismo tipo InsumoSugerido, para no romper a quien ya lo consume)
  // pero su contenido es el precio efectivo.
  return await conPreciosEfectivos(data ?? [])
}

// Reemplaza el campo vr_unitario de cada fila con el precio EFECTIVO CON IVA
// (precios_presupuesto_insumos: promedio de compra dinámico, o vr_unitario si
// el insumo no tiene historial, más su IVA -- el presupuesto va con IVA, ver
// 20261114000000_presupuesto_con_iva.sql) -- helper compartido por
// buscarInsumos y buscarInsumosSimilares para no duplicar esta lógica.
async function conPreciosEfectivos<T extends { id: string; vr_unitario: number | null }>(
  filas: T[]
): Promise<T[]> {
  if (filas.length === 0) return filas
  const supabase = await createClient()
  const ids = Array.from(new Set(filas.map((f) => f.id)))

  // En tandas de 500: el import de APU llega a pedir miles de ids a la vez,
  // y una sola respuesta podría pasar el límite de filas de la API.
  const precioPorId = new Map<string, number | null>()
  for (let i = 0; i < ids.length; i += 500) {
    const { data: precios, error } = await supabase.rpc("precios_presupuesto_insumos", {
      p_insumo_ids: ids.slice(i, i + 500),
    })
    if (error) throw new Error(error.message)
    for (const p of (precios ?? []) as { insumo_id: string; precio_efectivo: number | null }[]) {
      precioPorId.set(p.insumo_id, p.precio_efectivo)
    }
  }
  return filas.map((f) => ({ ...f, vr_unitario: precioPorId.get(f.id) ?? f.vr_unitario }))
}

export type InsumoSimilar = InsumoSugerido & {
  similitud: number
  medidaDistinta: boolean
  unidadDistinta: boolean
}

export async function buscarInsumosSimilares(
  termino: string,
  umbral = 0.4,
  tipos?: string[]
): Promise<InsumoSimilar[]> {
  if (!termino || termino.trim().length < 2) return []

  const supabase = await createClient()

  const { data, error } = await supabase.rpc("buscar_insumos_candidatos", {
    p_termino: termino.trim(),
    p_tipos: tipos && tipos.length > 0 ? tipos : null,
    // Antes 300 -- el RPC ya ordena por distancia de trigram
    // (order by descripcion <-> p_termino), así que el candidato
    // correcto virtualmente siempre está entre los primeros 50. Bajar
    // esto corta ~6x el trabajo de buscarSimilares() más abajo (TF-IDF +
    // Jaccard + Levenshtein sobre CADA candidato) -- ese cálculo es puro
    // JavaScript en un solo hilo, y era el cuello de botella real en
    // presupuestos grandes (import lento incluso después de optimizar
    // las idas y vueltas a la base de datos).
    p_limite: 50,
  })

  if (error) {
    throw new Error(error.message)
  }

  const conSimilitud = puntuarCandidatosInsumo(termino, data ?? [], umbral)

  // Mismo criterio que buscarInsumos: vr_unitario pasa a ser el precio
  // EFECTIVO (promedio de compra dinámico, o fallback), no el fijo --
  // esto es lo que matchearInsumosApuImport usa para decidir si un
  // insumo "tiene precio real" (ver PRECIOS_PLACEHOLDER más abajo).
  return await conPreciosEfectivos(conSimilitud)
}

// Ranking TF-IDF + Jaccard + Levenshtein (lib/similitud-texto) de los
// candidatos que devolvió la base para UN término: top 5 sobre el umbral,
// con la similitud y las marcas de medida/unidad distinta. Compartido por
// buscarInsumosSimilares (un término) y matchearInsumosApuImport (lote).
function puntuarCandidatosInsumo(termino: string, filas: any[], umbral: number): InsumoSimilar[] {
  const candidatos = filas.map((f: any) => ({ id: f.id, texto: f.descripcion, unidad: f.u_m }))
  const resultados = buscarSimilares(termino, null, candidatos, { top: 5, umbral })

  const porId = new Map(filas.map((f: any) => [f.id, f]))
  return resultados
    .map((r) => {
      const fila = porId.get(r.candidato.id)
      return fila
        ? {
            ...fila,
            similitud: r.score,
            medidaDistinta: r.detalle.medidaDistinta,
            unidadDistinta: r.detalle.unidadDistinta,
          }
        : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
}

export type SolicitudInsumoInput = {
  descripcion: string
  tipo?: string | null
  uM?: string | null
  agrupacion?: string | null
  presupuestoItemId?: string | null
  // Cantidad por unidad del ítem con la que entra la línea al APU cuando se
  // aprueba (solicitud hecha desde el editor de APU; en el import la cantidad
  // viene de la línea del Excel).
  cantidad?: number | null
  // De dónde viene (filtro de Aprobación de insumos). Sin él, del presupuesto.
  origen?: OrigenSolicitudInsumo
  // Proyecto de la requisición administrativa (las del presupuesto lo toman del ítem).
  proyectoId?: string | null
}

// Catálogo COMPLETO de mano de obra, sin filtro -- pensado para
// cachearse una sola vez del lado del cliente y filtrar ahí en cada
// tecla, en vez de un roundtrip al servidor por cada pausa al escribir
// (que es lo que hacía buscarManoObraSimilares usada como buscador
// libre -- de ahí la lentitud reportada). El catálogo es chico (~150
// filas hoy) así que traerlo completo una vez es más barato que 150
// búsquedas de red durante la vida de un solo diálogo abierto.
// ---------------------------------------------------------------------------
// Dividir la mano de obra de un ítem en varios trabajos (20270101004400): cada
// trabajo se contrata por separado (ej. fabricación e instalación).

export type InfoDivisionManoObra = {
  puedeDividir: boolean
  puedeJuntar: boolean
  // Por qué no se puede (null = sí se puede).
  motivo: string | null
  dividida: boolean
  unidad: string | null
  // Texto de la mano de obra en el Excel ("Cuadrilla AA"...).
  excel: string | null
  lineas: { nombre: string; valor: number | null; estado: string }[]
}

export async function infoDivisionManoObra(presupuestoItemId: string): Promise<InfoDivisionManoObra> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("info_division_mano_obra", { p_item: presupuestoItemId })
  if (error) throw new Error(error.message)
  const r = data as any
  return {
    puedeDividir: Boolean(r.puede_dividir),
    puedeJuntar: Boolean(r.puede_juntar),
    motivo: r.motivo ?? null,
    dividida: Boolean(r.dividida),
    unidad: r.unidad ?? null,
    excel: r.excel ?? null,
    lineas: ((r.lineas ?? []) as any[]).map((l) => ({
      nombre: String(l.nombre ?? ""),
      valor: l.valor == null ? null : Number(l.valor),
      estado: String(l.estado ?? ""),
    })),
  }
}

// Cada trabajo con la categoría elegida del catálogo (o null). Sin categoría,
// si el nombre es igual a uno del catálogo se enlaza; si no, va a Aprobación
// de mano de obra (20270101004500).
export async function dividirManoObraItem(
  presupuestoItemId: string,
  trabajos: { nombre: string; categoriaId: string | null }[]
): Promise<{ trabajos: number; enCatalogo: number; porAprobar: number }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("dividir_mano_obra_item", {
    p_item: presupuestoItemId,
    p_trabajos: trabajos.map((t) => ({ nombre: t.nombre, categoria_id: t.categoriaId })),
  })
  if (error) throw new Error(error.message)
  const r = data as any
  // Candidatos del catálogo para los trabajos que no quedaron enlazados: si su
  // solicitud se rechaza o se cierra (cambio de modalidad), en Revisar
  // pendientes salen opciones para elegir (el mismo ranking del import).
  const { data: filas, error: errorFilas } = await supabase
    .from("apu_import_revision")
    .select("id, descripcion_original")
    .eq("presupuesto_item_id", presupuestoItemId)
    .neq("estado", "resuelto")
    .not("dividida_de", "is", null)
  if (errorFilas) throw new Error(errorFilas.message)
  await Promise.all(
    (filas ?? []).map(async (f) => {
      const candidatos = await buscarManoObraSimilares(f.descripcion_original)
      if (candidatos.length === 0) return
      const { error: e } = await supabase.from("apu_import_revision").update({ candidatos }).eq("id", f.id)
      if (e) throw new Error(e.message)
    })
  )
  return { trabajos: Number(r.trabajos ?? 0), enCatalogo: Number(r.en_catalogo ?? 0), porAprobar: Number(r.por_aprobar ?? 0) }
}

export async function juntarManoObraItem(presupuestoItemId: string): Promise<void> {
  const supabase = await createClient()
  const { error } = await supabase.rpc("juntar_mano_obra_item", { p_item: presupuestoItemId })
  if (error) throw new Error(error.message)
}

export async function listarManoObraCategoriasCompleto(): Promise<CategoriaManoObra[]> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from("mano_obra_categorias")
    .select("id, grupo, categoria, unidad, valor_unitario")
    .order("categoria")

  if (error) {
    throw new Error(error.message)
  }

  return (data ?? []).map((f) => ({
    id: f.id,
    grupo: f.grupo,
    categoria: f.categoria,
    unidad: f.unidad,
    valorUnitario: f.valor_unitario,
    similitud: 1,
  }))
}

/**
 * Busca CATEGORÍAS de mano de obra parecidas al nombre de un ÍTEM del
 * presupuesto -- NO se usa para líneas de insumo/equipo/transporte, ni
 * la consulta es el texto de la línea de mano de obra del Excel
 * ("Cuadrilla AA-4"). Reusa el mismo motor de similitud
 * (buscarSimilares) contra un catálogo distinto (mano_obra_categorias
 * en vez de maestro_insumos).
 */
export async function buscarManoObraSimilares(nombreItem: string): Promise<CategoriaManoObra[]> {
  if (!nombreItem || nombreItem.trim().length < 2) return []

  const supabase = await createClient()

  const { data, error } = await supabase.rpc("buscar_mano_obra_candidatos", {
    p_termino: nombreItem.trim(),
    p_limite: 50,
  })

  if (error) {
    throw new Error(error.message)
  }

  return rankearManoObra(nombreItem, data ?? [])
}

// Ranking de categorías de MO para un nombre de ítem, sobre filas ya
// traídas (del RPC de un ítem, o del catálogo completo en el import).
function rankearManoObra(nombreItem: string, filas: any[]): CategoriaManoObra[] {
  if (!nombreItem || nombreItem.trim().length < 2) return []
  const candidatos = filas.map((f: any) => ({ id: f.id, texto: f.categoria, unidad: f.unidad }))
  // umbral más bajo que el de insumos (0.4) A PROPÓSITO -- acá NUNCA hay
  // auto_match (decisión de negocio), así que no hay riesgo de asignar
  // algo mal solo. Con un umbral más laxo se le muestran al ingeniero
  // más opciones "en el vecindario" para elegir, en vez de arriesgarse a
  // devolver 0 candidatos en categorías nuevas/poco pobladas del
  // catálogo (que es chico -- ~74 categorías vs. ~5.270 insumos).
  const resultados = buscarSimilares(nombreItem, null, candidatos, { top: 8, umbral: 0.25 })

  const porId = new Map(filas.map((f: any) => [f.id, f]))
  return resultados
    .map((r) => {
      const fila = porId.get(r.candidato.id)
      return fila
        ? {
            id: fila.id,
            grupo: fila.grupo,
            categoria: fila.categoria,
            unidad: fila.unidad,
            valorUnitario: fila.valor_unitario,
            similitud: r.score,
          }
        : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
}

/**
 * Busca CATEGORÍAS de equipo/maquinaria parecidas al TEXTO DE LA LÍNEA
 * del Excel (ej. "Retroexcavadora 320 sobre orugas") -- a diferencia de
 * mano de obra, acá SÍ importa el texto de la línea (identifica la
 * máquina), así que reusa el mismo prefiltro SQL + motor de similitud
 * que buscarInsumosSimilares (arriba), contra equipo_categorias en vez
 * de maestro_insumos.
 */
export async function buscarEquipoSimilares(termino: string, umbral = 0.3): Promise<CategoriaEquipo[]> {
  if (!termino || termino.trim().length < 2) return []

  const supabase = await createClient()

  const { data, error } = await supabase.rpc("buscar_equipo_candidatos", {
    p_termino: termino.trim(),
    // Mismo razonamiento que buscar_insumos_candidatos: el RPC ya ordena
    // por distancia de trigram, así que 50 alcanza sin sobrecargar el
    // motor TF-IDF/Jaccard/Levenshtein en TS con todo el catálogo.
    p_limite: 50,
  })

  if (error) {
    throw new Error(error.message)
  }

  const filas: any[] = data ?? []
  const candidatos = filas.map((f: any) => ({ id: f.id, texto: f.categoria, unidad: f.unidad }))

  const resultados = buscarSimilares(termino, null, candidatos, { top: 5, umbral })

  const porId = new Map(filas.map((f: any) => [f.id, f]))
  return resultados
    .map((r) => {
      const fila = porId.get(r.candidato.id)
      return fila
        ? {
            id: fila.id,
            grupo: fila.grupo,
            categoria: fila.categoria,
            unidad: fila.unidad,
            valorUnitario: fila.valor_unitario,
            similitud: r.score,
          }
        : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
}

export async function crearSolicitudInsumo(input: SolicitudInsumoInput) {
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  if (input.cantidad != null && !(Number.isFinite(input.cantidad) && input.cantidad > 0)) {
    throw new Error("La cantidad tiene que ser mayor que cero.")
  }

  const { data, error } = await supabase
    .from("solicitudes_insumos")
    .insert({
      descripcion: input.descripcion,
      tipo: input.tipo ?? null,
      u_m: input.uM ?? null,
      agrupacion: input.agrupacion ?? null,
      solicitado_por: userId ?? null,
      presupuesto_item_id: input.presupuestoItemId ?? null,
      cantidad: input.cantidad ?? null,
      origen: input.origen ?? "presupuesto",
      proyecto_id: input.proyectoId ?? null,
      estado: "pendiente",
    })
    .select()
    .single()

  if (error) {
    throw new Error(error.message)
  }

  return data
}

// Solicitud de insumo nuevo para líneas del import (todas del mismo insumo):
// si ya hay una PENDIENTE del import con la misma descripción y unidad, se
// reutiliza; si no, se crea. Lo hace asignar_solicitud_insumo en una sola
// transacción, de a una por insumo, así dos guardados casi simultáneos no
// crean dos solicitudes. Antes "No existe" creaba una por línea: en el
// Malecón, 24 iguales para "Repisa ordinario 3 m".
async function asignarSolicitudInsumo(revisionIds: string[]): Promise<string> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("asignar_solicitud_insumo", { p_revision_ids: revisionIds })
  if (error) throw new Error(error.message)
  return data as string
}

export type OrigenSolicitudInsumo = "presupuesto" | "requisicion_administrativa" | "requisicion_extraordinaria"

export type SolicitudInsumo = {
  id: string
  descripcion: string
  tipo: string | null
  uM: string | null
  agrupacion: string | null
  solicitadoPor: string | null
  solicitadoPorNombre: string | null
  presupuestoItemId: string | null
  itemCodigo: string | null
  itemDescripcion: string | null
  proyectoId: string | null
  proyectoNombre: string | null
  origen: OrigenSolicitudInsumo
  estado: "pendiente" | "aprobado" | "rechazado"
  createdAt: string
  codigoMaestroAsignado: number | null
  resueltoAt: string | null
  resueltoPor: string | null
  resueltoPorNombre: string | null
  motivoRechazo: string | null
  // Insumo del maestro con el mismo nombre (sin mayúsculas, tildes ni
  // puntuación): la solicitud no se puede aprobar como nueva, se resuelve con
  // aprobarSolicitudConInsumoExistente.
  existente: InsumoExistente | null
}

export type InsumoExistente = { id: string; codigo: number; descripcion: string; uM: string | null }

/** Insumos del maestro con el mismo nombre que cada texto (insumos_por_nombre, 20270101010300). */
export async function insumosExistentesPorNombre(nombres: string[]): Promise<Record<string, InsumoExistente>> {
  const supabase = await createClient()
  const unicos = [...new Set(nombres.map((n) => n.trim()).filter(Boolean))]
  const resultado: Record<string, InsumoExistente> = {}
  for (const lote of trocear(unicos, 300)) {
    const { data, error } = await supabase.rpc("insumos_por_nombre", { p_nombres: lote })
    if (error) throw new Error(error.message)
    for (const f of (data ?? []) as { nombre: string; id: string; codigo: number; descripcion: string; u_m: string | null }[]) {
      // Si hay dos iguales en el maestro, el de código más bajo (vienen ordenados).
      if (!resultado[f.nombre]) {
        resultado[f.nombre] = { id: f.id, codigo: Number(f.codigo), descripcion: f.descripcion, uM: f.u_m }
      }
    }
  }
  return resultado
}

// Solo pendientes: las resueltas se borran (ver borrarSolicitudResuelta).
// Completas por páginas: un import grande puede dejar más de 1000.
export async function listarSolicitudesInsumos(): Promise<SolicitudInsumo[]> {
  await requerirScope("admin_insumos")
  const supabase = await createClient()

  const filas = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("solicitudes_insumos")
      .select(
        `
        id, descripcion, tipo, u_m, agrupacion, solicitado_por,
        presupuesto_item_id, estado, created_at,
        codigo_maestro_asignado, resuelto_at, resuelto_por, motivo_rechazo, origen,
        proyecto:proyectos!solicitudes_insumos_proyecto_id_fkey (id, nombre),
        presupuesto_items:presupuesto_item_id (
          codigo, descripcion,
          presupuestos:presupuesto_id (
            proyectos:proyecto_id (id, nombre)
          )
        )
      `
      )
      .eq("estado", "pendiente")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(desde, hasta)
  )

  const idsPersonas = [
    ...new Set(
      filas
        .flatMap((f) => [f.solicitado_por, f.resuelto_por])
        .filter((id): id is string => Boolean(id))
    ),
  ]

  const nombrePorId = new Map<string, string>()
  if (idsPersonas.length > 0) {
    const { data: perfiles, error: errorPerfiles } = await supabase
      .from("perfiles")
      .select("id, nombre")
      .in("id", idsPersonas)

    if (errorPerfiles) {
      throw new Error(errorPerfiles.message)
    }

    for (const p of perfiles ?? []) {
      nombrePorId.set(p.id, p.nombre)
    }
  }

  const existentes = await insumosExistentesPorNombre(filas.map((f: any) => String(f.descripcion ?? "")))

  return filas.map((r: any) => ({
    id: r.id,
    descripcion: r.descripcion,
    tipo: r.tipo,
    uM: r.u_m,
    agrupacion: r.agrupacion,
    solicitadoPor: r.solicitado_por,
    solicitadoPorNombre: r.solicitado_por ? nombrePorId.get(r.solicitado_por) ?? null : null,
    presupuestoItemId: r.presupuesto_item_id,
    itemCodigo: r.presupuesto_items?.codigo ?? null,
    itemDescripcion: r.presupuesto_items?.descripcion ?? null,
    // Del ítem del presupuesto; si no tiene (requisición administrativa), el
    // que se eligió al pedirlo.
    proyectoId: r.presupuesto_items?.presupuestos?.proyectos?.id ?? r.proyecto?.id ?? null,
    proyectoNombre: r.presupuesto_items?.presupuestos?.proyectos?.nombre ?? r.proyecto?.nombre ?? null,
    origen:
      r.origen === "requisicion_administrativa" || r.origen === "requisicion_extraordinaria" ? r.origen : "presupuesto",
    estado: r.estado,
    createdAt: r.created_at,
    codigoMaestroAsignado: r.codigo_maestro_asignado,
    resueltoAt: r.resuelto_at,
    resueltoPor: r.resuelto_por,
    resueltoPorNombre: r.resuelto_por ? nombrePorId.get(r.resuelto_por) ?? null : null,
    motivoRechazo: r.motivo_rechazo ?? null,
    existente: existentes[String(r.descripcion ?? "").trim()] ?? null,
  }))
}

// Las solicitudes de insumo, mano de obra y equipo solo existen mientras están
// pendientes: al aprobarlas o rechazarlas se borran (el motivo de rechazo pasa
// a apu_import_revision). Se llama AL FINAL de cada acción: aprobar un insumo
// todavía lee las líneas del import por solicitud_id después del UPDATE, y la
// FK (ON DELETE SET NULL) las soltaría. Si el borrado falla no se revierte la
// resolución: la solicitud ya no está pendiente y no sale en ninguna lista.
// Ver 20261101000000_volumen_inventario_y_solicitudes.sql.
async function borrarSolicitudResuelta(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tipo: "insumo" | "mano_obra" | "equipo",
  id: string
) {
  const { error } = await supabase.rpc("borrar_solicitud_resuelta", { p_tipo: tipo, p_id: id })
  if (error) console.error(`No se pudo borrar la solicitud resuelta ${id}:`, error.message)
}

export type AprobarSolicitudInput = {
  solicitudId: string
  vrUnitario: number
  tipo?: string
  // Unidad en que se COMPRA (la del precio). Sin ella, la del presupuesto.
  uM?: string | null
  agrupacion?: string | null
  // IVA del insumo en % (0, 5 o 19); el precio se guarda sin IVA y vr_neto con él
  ivaPorcentaje?: number | null
  // Nombre con que entra al maestro (quien aprueba puede corregirlo). Sin él,
  // el de la solicitud.
  descripcion?: string | null
}

const TIPOS_MAESTRO = new Set<string>(CATEGORIAS_APU.flatMap((c) => c.tipos as readonly string[]))
const IVAS_PERMITIDOS = [0, 5, 19]

/** Agrupaciones que ya usa el maestro ("020 - 020 - FERRETERIA MENOR"), para elegir al aprobar. */
export async function listarAgrupacionesInsumos(): Promise<string[]> {
  const supabase = await createClient()
  const filas = await traerTodo<{ agrupacion: string | null; id: string }>((desde, hasta) =>
    supabase.from("maestro_insumos").select("id, agrupacion").not("agrupacion", "is", null).order("id").range(desde, hasta)
  )
  const unicas = new Set<string>()
  for (const f of filas) {
    const a = f.agrupacion?.trim()
    if (a && !a.toLowerCase().startsWith("null")) unicas.add(a)
  }
  return Array.from(unicas).sort()
}

export async function aprobarSolicitudInsumo(
  input: AprobarSolicitudInput
): Promise<InsumoSugerido> {
  await requerirScope("admin_insumos")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  if (input.vrUnitario == null || PRECIOS_PLACEHOLDER.includes(input.vrUnitario) || input.vrUnitario <= 0) {
    throw new Error("La solicitud necesita un precio real -- no puede quedar en 0 ni vacío.")
  }

  const { data: solicitud, error: errorLectura } = await supabase
    .from("solicitudes_insumos")
    .select("id, descripcion, tipo, u_m, agrupacion, presupuesto_item_id, estado, cantidad")
    .eq("id", input.solicitudId)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }

  if (solicitud.estado !== "pendiente") {
    throw new Error("Esta solicitud ya fue resuelta.")
  }

  // El maestro tiene que quedar estandarizado: tipo del catálogo, unidad con
  // el texto "NOMBRE - CÓDIGO", agrupación de las que ya existen e IVA. Antes
  // se guardaba lo que viniera del Excel ("INSUMO", "m³", sin agrupación).
  const tipoFinal = input.tipo ?? solicitud.tipo
  if (!tipoFinal || !TIPOS_MAESTRO.has(tipoFinal)) {
    throw new Error("Elige el tipo del insumo de la lista antes de aprobar.")
  }
  // La unidad del insumo es la de COMPRA (rollo, bulto, unidad) y el precio
  // es por esa unidad (decisión del usuario, 2026-11-11). Por defecto, la del
  // presupuesto. Si es otra, las líneas del presupuesto que lo pidieron no
  // entran al APU todavía: vuelven al ingeniero para que confirme la
  // conversión (devolver_lineas_para_conversion, más abajo).
  const unidadPresupuesto = unidadMaestro(solicitud.u_m)
  const uMFinal = unidadMaestro(input.uM) ?? unidadPresupuesto
  if (!uMFinal) {
    throw new Error("El presupuesto no dice en qué unidad va este insumo: elige la unidad antes de aprobar.")
  }
  const agrupacionFinal = (input.agrupacion ?? solicitud.agrupacion)?.trim()
  if (!agrupacionFinal) {
    throw new Error("Elige la agrupación del insumo antes de aprobar.")
  }
  const iva = input.ivaPorcentaje ?? 19
  if (!IVAS_PERMITIDOS.includes(iva)) {
    throw new Error("El IVA tiene que ser 0, 5 o 19 %.")
  }

  const nombreFinal = (input.descripcion ?? solicitud.descripcion).trim().replace(/\s+/g, " ").toUpperCase()
  if (!nombreFinal) throw new Error("Escribe el nombre del insumo antes de aprobar.")
  // Mismo nombre que uno del maestro = duplicado.
  const { data: repetido, error: errorRepetido } = await supabase
    .from("maestro_insumos")
    .select("codigo, descripcion")
    .ilike("descripcion", nombreFinal.replace(/[\\%_]/g, (c: string) => `\\${c}`))
    .limit(1)
  if (errorRepetido) throw new Error(errorRepetido.message)
  if (repetido && repetido.length > 0) {
    throw new Error(
      `Ya existe en el maestro "${repetido[0].descripcion}" (código ${repetido[0].codigo}). Cambia el nombre o rechaza la solicitud.`
    )
  }

  // Líneas del presupuesto que pidieron este insumo en OTRA unidad reconocida
  // (m contra rollo, g contra kg): no pueden entrar con su cantidad tal cual.
  // Las que traen una unidad no reconocida ("Ins") toman la del insumo. Se
  // compara por código (lineaNecesitaConversion), no con unidadMaestro: g, cm,
  // mm y cc no están en la lista del maestro y entraban al APU con factor 1.
  const { data: lineasSolicitud, error: errorLineas } = await supabase
    .from("apu_import_revision")
    .select("id, unidad")
    .eq("solicitud_id", input.solicitudId)
    .is("item_apu_id", null)
  if (errorLineas) throw new Error(errorLineas.message)
  const idsPorConvertir = (lineasSolicitud ?? [])
    .filter((l: { unidad: string | null }) => lineaNecesitaConversion(l.unidad, uMFinal))
    .map((l: { id: string }) => l.id)

  const { data: insumoNuevo, error: errorInsumo } = await supabase
    .from("maestro_insumos")
    .insert({
      descripcion: nombreFinal,
      tipo: tipoFinal,
      vr_unitario: input.vrUnitario,
      iva_porcentaje: iva,
      vr_neto: Math.round(input.vrUnitario * (1 + iva / 100) * 100) / 100,
      u_m: uMFinal,
      agrupacion: agrupacionFinal,
    })
    .select("id, codigo, descripcion, u_m, tipo, vr_unitario")
    .single()

  if (errorInsumo) {
    throw new Error(errorInsumo.message)
  }

  // ANTES de aprobar: soltar de la solicitud las líneas en otra unidad, para
  // que el disparador no las meta al APU. Vuelven a "pendiente" con este
  // insumo y la marca de conversión, y se avisa a quien lo pidió.
  if (idsPorConvertir.length > 0) {
    const { error: errorDevolver } = await supabase.rpc("devolver_lineas_para_conversion", {
      p_solicitud: input.solicitudId,
      p_insumo: insumoNuevo.id,
      p_revision_ids: idsPorConvertir,
    })
    if (errorDevolver) {
      // Sin esto el insumo quedaría en el maestro con la solicitud pendiente.
      await supabase.from("maestro_insumos").delete().eq("id", insumoNuevo.id)
      throw new Error(errorDevolver.message)
    }
  }

  const { error: errorUpdate } = await supabase
    .from("solicitudes_insumos")
    .update({
      estado: "aprobado",
      codigo_maestro_asignado: insumoNuevo.codigo,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", input.solicitudId)

  if (errorUpdate) {
    throw new Error(errorUpdate.message)
  }

  // El UPDATE de arriba ya disparó el trigger sincronizar_apu_import_revision
  // -- si esta solicitud vino de un import (tiene alguna fila en
  // apu_import_revision), el trigger YA agregó el insumo a item_apu con
  // la CANTIDAD REAL del import y recalculó el valor. No hay que
  // duplicarlo acá con el 1 fijo -- ese 1 fijo solo aplica al flujo
  // manual de siempre (solicitud creada desde el editor de APU, sin
  // pasar por un import).
  const { data: filasDeImport } = await supabase
    .from("apu_import_revision")
    .select("id")
    .eq("solicitud_id", input.solicitudId)
    .limit(1)

  const vieneDeImport = (filasDeImport?.length ?? 0) > 0

  // El trigger copió la unidad del Excel a cada línea del APU. Las que
  // entraron están en la unidad del insumo o traían una no reconocida
  // ("Ins"): todas quedan con la del insumo (las de otra unidad reconocida
  // ya se devolvieron para conversión).
  if (vieneDeImport) {
    const { data: revisadas, error: errorRevisadas } = await supabase
      .from("apu_import_revision")
      .select("item_apu_id")
      .eq("solicitud_id", input.solicitudId)
      .not("item_apu_id", "is", null)
    if (errorRevisadas) throw new Error(errorRevisadas.message)
    const ids = (revisadas ?? []).map((r: { item_apu_id: string }) => r.item_apu_id)
    for (const lote of trocear(ids, 200)) {
      const { error } = await supabase.from("item_apu").update({ unidad: normalizarUnidad(uMFinal) }).in("id", lote)
      if (error) throw new Error(error.message)
    }
  }

  // Solicitud hecha a mano desde el editor de APU: la línea entra con la
  // cantidad que se escribió, solo si está en la unidad del insumo. Si se
  // aprobó en otra unidad, el ingeniero lo agrega en el editor con su
  // conversión.
  const manualMismaUnidad = !lineaNecesitaConversion(solicitud.u_m, uMFinal)
  if (!vieneDeImport && solicitud.presupuesto_item_id && manualMismaUnidad) {
    const { data: item, error: errorItem } = await supabase
      .from("presupuesto_items")
      .select("apu_id")
      .eq("id", solicitud.presupuesto_item_id)
      .maybeSingle()

    if (errorItem) throw new Error(errorItem.message)
    if (item?.apu_id) {
      // Insumo recién creado -- por definición no tiene historial de
      // compras todavía, así que su precio efectivo es el mismo
      // input.vrUnitario que se le acaba de asignar. Se congela igual
      // que cualquier otra línea (ver agregarInsumoApu), con IVA y en la
      // unidad de la línea. La cantidad es la que escribió quien lo pidió
      // (las solicitudes viejas, sin cantidad, entran con 1).
      const vrNeto = input.vrUnitario * (1 + iva / 100)
      const { error: errorLinea } = await supabase.from("item_apu").insert({
        apu_id: item.apu_id,
        insumo_id: insumoNuevo.id,
        cantidad: Number(solicitud.cantidad) > 0 ? Number(solicitud.cantidad) : 1,
        rendimiento: 1,
        tipo: tipoFinal,
        unidad: normalizarUnidad(uMFinal),
        factor_unidad: 1,
        precio_unitario_congelado: Math.round(vrNeto * 100) / 100,
      })
      if (errorLinea) throw new Error(errorLinea.message)

      const { error: errorRecalculo } = await supabase.rpc("recalcular_valor_apu", { p_apu_id: item.apu_id })
      if (errorRecalculo) throw new Error(errorRecalculo.message)
    }
  }

  await borrarSolicitudResuelta(supabase, "insumo", input.solicitudId)
  return insumoNuevo
}

/**
 * Resuelve una solicitud con un insumo que YA está en el maestro (lo pidieron
 * como nuevo, o se pidió dos veces). Hace lo mismo que aprobar, sin crear el
 * insumo: las líneas del presupuesto entran al APU con ese insumo (las que
 * vienen en otra unidad vuelven al ingeniero para la conversión) y la
 * requisición en espera sigue sola (_requisicion_espera_sigue_solicitud).
 */
export async function aprobarSolicitudConInsumoExistente(
  solicitudId: string,
  insumoId: string
): Promise<ResultadoAccion<null>> {
  try {
    await requerirScope("admin_insumos")
    const supabase = await createClient()
    const userId = await obtenerUsuarioId()

    const { data: solicitud, error: errorLectura } = await supabase
      .from("solicitudes_insumos")
      .select("id, u_m, presupuesto_item_id, estado, cantidad")
      .eq("id", solicitudId)
      .maybeSingle()
    if (errorLectura) return { ok: false, error: errorLectura.message }
    if (!solicitud) return { ok: false, error: "No se encontró la solicitud." }
    if (solicitud.estado !== "pendiente") return { ok: false, error: "Esta solicitud ya fue resuelta. Actualiza la página." }

    const { data: insumo, error: errorInsumo } = await supabase
      .from("maestro_insumos")
      .select("id, codigo, u_m, tipo")
      .eq("id", insumoId)
      .maybeSingle()
    if (errorInsumo) return { ok: false, error: errorInsumo.message }
    if (!insumo) return { ok: false, error: "El insumo ya no está en el maestro." }
    const uMInsumo: string = insumo.u_m ?? ""

    // Líneas del presupuesto en otra unidad reconocida: vuelven al ingeniero
    // para la conversión, como al aprobar uno nuevo en otra unidad.
    const { data: lineas, error: errorLineas } = await supabase
      .from("apu_import_revision")
      .select("id, unidad")
      .eq("solicitud_id", solicitudId)
      .is("item_apu_id", null)
    if (errorLineas) return { ok: false, error: errorLineas.message }
    const idsPorConvertir = (lineas ?? [])
      .filter((l: { unidad: string | null }) => lineaNecesitaConversion(l.unidad, uMInsumo))
      .map((l: { id: string }) => l.id)
    if (idsPorConvertir.length > 0) {
      const { error } = await supabase.rpc("devolver_lineas_para_conversion", {
        p_solicitud: solicitudId,
        p_insumo: insumo.id,
        p_revision_ids: idsPorConvertir,
      })
      if (error) return { ok: false, error: error.message }
    }

    const { data: aprobada, error: errorUpdate } = await supabase
      .from("solicitudes_insumos")
      .update({
        estado: "aprobado",
        codigo_maestro_asignado: insumo.codigo,
        resuelto_at: new Date().toISOString(),
        resuelto_por: userId ?? null,
      })
      .eq("id", solicitudId)
      .eq("estado", "pendiente")
      .select("id")
    if (errorUpdate) return { ok: false, error: errorUpdate.message }
    if (!aprobada || aprobada.length === 0) {
      return { ok: false, error: "Esta solicitud ya fue resuelta por otra persona. Actualiza la página." }
    }

    // El disparador metió las demás líneas al APU. Quedan en la unidad del
    // insumo y con su precio del presupuesto congelado (como al elegirlo en
    // Revisar pendientes).
    const { data: entradas, error: errorEntradas } = await supabase
      .from("apu_import_revision")
      .select("item_apu_id, apu_id")
      .eq("solicitud_id", solicitudId)
      .not("item_apu_id", "is", null)
    if (errorEntradas) return { ok: false, error: errorEntradas.message }

    const { data: precios, error: errorPrecio } = await supabase.rpc("precios_presupuesto_insumos", {
      p_insumo_ids: [insumo.id],
    })
    if (errorPrecio) return { ok: false, error: errorPrecio.message }
    const info = precios?.[0] as { precio_efectivo: number | null } | undefined
    const precio =
      info?.precio_efectivo != null && !PRECIOS_PLACEHOLDER.includes(Number(info.precio_efectivo))
        ? Math.round(Number(info.precio_efectivo) * 100) / 100
        : null

    const ids = (entradas ?? []).map((r: { item_apu_id: string }) => r.item_apu_id)
    for (const lote of trocear(ids, 200)) {
      const { error } = await supabase
        .from("item_apu")
        .update({
          ...(uMInsumo ? { unidad: normalizarUnidad(uMInsumo) } : {}),
          ...(precio != null ? { precio_unitario_congelado: precio } : {}),
        })
        .in("id", lote)
      if (error) return { ok: false, error: error.message }
    }
    const apus = [...new Set((entradas ?? []).map((r: { apu_id: string | null }) => r.apu_id).filter(Boolean))] as string[]
    for (const apuId of apus) {
      const { error } = await supabase.rpc("recalcular_valor_apu", { p_apu_id: apuId })
      if (error) return { ok: false, error: error.message }
    }

    // Solicitud hecha a mano desde el editor de APU (sin líneas del import):
    // entra con la cantidad que se escribió, si está en la unidad del insumo.
    const vieneDeImport = (lineas?.length ?? 0) > 0 || ids.length > 0
    if (
      !vieneDeImport &&
      solicitud.presupuesto_item_id &&
      precio != null &&
      !lineaNecesitaConversion(solicitud.u_m, uMInsumo)
    ) {
      const { data: item, error: errorItem } = await supabase
        .from("presupuesto_items")
        .select("apu_id")
        .eq("id", solicitud.presupuesto_item_id)
        .maybeSingle()
      if (errorItem) return { ok: false, error: errorItem.message }
      if (item?.apu_id) {
        const { error: errorLinea } = await supabase.from("item_apu").insert({
          apu_id: item.apu_id,
          insumo_id: insumo.id,
          cantidad: Number(solicitud.cantidad) > 0 ? Number(solicitud.cantidad) : 1,
          rendimiento: 1,
          tipo: insumo.tipo,
          unidad: normalizarUnidad(uMInsumo),
          factor_unidad: 1,
          precio_unitario_congelado: precio,
        })
        if (errorLinea) return { ok: false, error: errorLinea.message }
        const { error } = await supabase.rpc("recalcular_valor_apu", { p_apu_id: item.apu_id })
        if (error) return { ok: false, error: error.message }
      }
    }

    await borrarSolicitudResuelta(supabase, "insumo", solicitudId)
    return { ok: true, valor: null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo resolver la solicitud." }
  }
}

export async function rechazarSolicitudInsumo(solicitudId: string, motivo?: string) {
  await requerirScope("admin_insumos")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  // Antes este `motivo` se recibía pero nunca se guardaba en ningún lado
  // -- ahora sí, en solicitudes_insumos.motivo_rechazo. La tabla del
  // presupuesto lo muestra para los ítems en rojo (rechazado), para que
  // el ingeniero sepa qué corregir sin tener que ir a /admin-insumos a
  // buscarlo.
  const { data, error } = await supabase
    .from("solicitudes_insumos")
    .update({
      estado: "rechazado",
      motivo_rechazo: motivo ?? null,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", solicitudId)
    // Solo si sigue pendiente: si otra persona ya la APROBÓ (y el insumo o
    // la categoría ya entró al catálogo y al APU), rechazarla con la
    // pantalla vieja la dejaba marcada como rechazada aunque ya está en uso.
    .eq("estado", "pendiente")
    .select("id")

  if (error) {
    throw new Error(error.message)
  }
  if (!data || data.length === 0) {
    throw new Error("Esta solicitud ya fue resuelta por otra persona. Actualiza la página.")
  }
  await borrarSolicitudResuelta(supabase, "insumo", solicitudId)
}

// ---------------------------------------------------------------------------
// Aprobación de insumos por Excel (lib/excel-precios-insumos)
// ---------------------------------------------------------------------------

export async function contarSolicitudesInsumoPendientes(): Promise<number> {
  await requerirScope("admin_insumos")
  const supabase = await createClient()
  const { count, error } = await supabase
    .from("solicitudes_insumos")
    .select("id", { count: "exact", head: true })
    .eq("estado", "pendiente")
  if (error) throw new Error(error.message)
  return count ?? 0
}

/** Todo lo que necesita el Excel: las solicitudes pendientes y las listas. */
export async function listarSolicitudesInsumoParaPrecio(): Promise<{
  solicitudes: SolicitudParaPrecio[]
  listas: ListasPreciosInsumos
}> {
  await requerirScope("admin_insumos")
  const supabase = await createClient()

  const [filas, agrupaciones] = await Promise.all([
    traerTodo<any>((desde, hasta) =>
      supabase
        .from("solicitudes_insumos")
        .select(
          "id, descripcion, tipo, u_m, agrupacion, cantidad, created_at, " +
            "item:presupuesto_items(codigo, cantidad, presupuestos(proyectos(codigo)))," +
            "lineas:apu_import_revision!apu_import_revision_solicitud_id_fkey(cantidad, presupuesto_items(codigo, cantidad, presupuestos(proyectos(codigo))))"
        )
        .eq("estado", "pendiente")
        .order("descripcion")
        .order("id")
        .range(desde, hasta)
    ),
    listarAgrupacionesInsumos(),
  ])

  const codigoProyecto = (item: any): string | null => item?.presupuestos?.proyectos?.codigo ?? null
  const solicitudes: SolicitudParaPrecio[] = filas.map((s) => {
    const lineas: any[] = s.lineas ?? []
    const proyectos = new Set<string>()
    for (const l of lineas) {
      const codigo = codigoProyecto(l.presupuesto_items)
      if (codigo) proyectos.add(codigo)
    }
    const codigoSolicitud = codigoProyecto(s.item)
    if (codigoSolicitud) proyectos.add(codigoSolicitud)
    // Códigos de los ítems donde se usa (columna informativa del Excel).
    const items: string[] = [...lineas.map((l) => l.presupuesto_items?.codigo), s.item?.codigo].filter(Boolean)
    // Del import: la suma de lo que pide cada línea del presupuesto. Del
    // editor de APU (sin líneas): la cantidad que escribió quien lo pidió.
    const cantidad =
      lineas.length > 0
        ? redondear2(lineas.reduce((n, l) => n + Number(l.cantidad ?? 0), 0))
        : s.cantidad != null
          ? Number(s.cantidad)
          : null
    // Total del presupuesto: cada línea × la cantidad de su ítem (el APU pide
    // por unidad del ítem). Si algún ítem no tiene cantidad, no se calcula.
    const total = (porUnidad: unknown, item: any): number | null =>
      item?.cantidad == null || porUnidad == null ? null : Number(porUnidad) * Number(item.cantidad)
    const partes =
      lineas.length > 0
        ? lineas.map((l) => total(l.cantidad, l.presupuesto_items))
        : s.cantidad != null && s.item
          ? [total(s.cantidad, s.item)]
          : [null]
    const cantidadTotal = partes.some((p) => p == null) ? null : redondear2(partes.reduce((n: number, p) => n + (p as number), 0))
    return {
      id: s.id,
      descripcion: s.descripcion,
      unidadPedida: s.u_m,
      cantidad,
      cantidadTotal,
      proyectos: Array.from(proyectos).sort(),
      items,
      tipo: s.tipo && TIPOS_MAESTRO.has(s.tipo) ? s.tipo : null,
      uM: unidadMaestro(s.u_m),
      agrupacion: s.agrupacion,
    }
  })

  // Las que ya están en el maestro con el mismo nombre no van: no se pueden
  // aprobar como nuevas (se resuelven en la pantalla con "Usar el del maestro").
  const existentes = await insumosExistentesPorNombre(solicitudes.map((s) => s.descripcion))
  const nuevas = solicitudes.filter((s) => !existentes[s.descripcion.trim()])

  return { solicitudes: nuevas, listas: { tipos: Array.from(TIPOS_MAESTRO), agrupaciones } }
}

/**
 * Aprueba una tanda de filas del Excel de precios (cada una con
 * aprobarSolicitudInsumo: mismas validaciones que la pantalla de Aprobación
 * de insumos). Un error en una fila no detiene las demás. El navegador manda
 * tandas chicas para mostrar el avance y no pasar el tiempo máximo.
 */
export async function aprobarSolicitudesInsumoDesdeExcel(
  filas: FilaPrecioInsumo[]
): Promise<{ aprobadas: string[]; errores: { solicitudId: string; mensaje: string }[] }> {
  await requerirScope("admin_insumos")
  if (filas.length > 20) throw new Error("Máximo 20 insumos por tanda.")

  const aprobadas: string[] = []
  const errores: { solicitudId: string; mensaje: string }[] = []
  for (const f of filas) {
    try {
      await aprobarSolicitudInsumo({
        solicitudId: f.solicitudId,
        vrUnitario: f.vrUnitario,
        tipo: f.tipo,
        uM: f.uM,
        agrupacion: f.agrupacion,
        ivaPorcentaje: f.ivaPorcentaje,
        descripcion: f.descripcion,
      })
      aprobadas.push(f.solicitudId)
    } catch (e) {
      errores.push({ solicitudId: f.solicitudId, mensaje: e instanceof Error ? e.message : "No se pudo aprobar." })
    }
  }
  return { aprobadas, errores }
}

const PRECIOS_PLACEHOLDER = [0, 1]

export type ItemApu = {
  id: string
  // Línea de valor fijo por la modalidad del ítem (20270101003900): todo
  // costo o mano de obra por subcontrato / administración. No se edita a mano.
  fijo?: ConceptoFijo
  insumoId: string | null
  manoObraCategoriaId: string | null
  equipoCategoriaId: string | null
  transportePrecioId: string | null
  // true SOLO para la línea calculada de "Herramienta menor" (%
  // sobre mano de obra) -- no tiene fila de catálogo propia (todas las
  // demás IDs de arriba quedan null), así que sin esta bandera no hay
  // forma estructural de distinguirla de un insumo/línea huérfana.
  esHerramientaMenor: boolean
  // Línea marcada "No aplica" en la revisión del import (ej. relleno con
  // material local): queda en el APU por trazabilidad, sin insumo y en $ 0.
  noAplica?: boolean
  codigo: number | null
  descripcion: string
  uM: string | null
  vrUnitario: number | null
  cantidad: number
  rendimiento: number
  tipo: string | null
  // Solo insumos en unidad de uso: "bulto de 50 kg" (la línea está en kg y
  // el precio se dividió por 50).
  presentacion?: string | null
  // Solo insumos: unidad de compra del maestro y factor de la línea
  // (1 unidad de compra = factorUnidad unidades de la línea).
  uMCompra?: string | null
  factorUnidad?: number
  // Solo insumos con desperdicio (20270101003000): cantidad = cantidadBase ×
  // (1 + desperdicioPct / 100).
  cantidadBase?: number
  desperdicioPct?: number
}

export type ApuDeItem = {
  id: string
  codigo: string | null
  descripcion: string | null
  items: ItemApu[]
  usos: number
}

function mapearApu(fila: any, usos: number): ApuDeItem {
  const itemsCrudos: any[] = fila.item_apu ?? []

  // Necesario ANTES del map principal -- "Herramienta menor X%" se
  // calcula sobre el subtotal de mano de obra del MISMO apu (mismo
  // criterio que recalcular_valor_apu en la base), así que hay que
  // sumar las líneas de mano de obra primero para poder mostrarle un
  // valor real a las líneas de herramienta menor.
  //
  // OJO: mano de obra NO multiplica por nada de item_apu -- el valor de
  // la categoría YA ES el precio por unidad del ÍTEM del presupuesto
  // (ej. $15.816 por lavaplatos desmontado), no algo que haya que
  // escalar por la cantidad/rendimiento que traía la línea vieja del
  // Excel detallado. Mismo criterio que recalcular_valor_apu.
  const subtotalManoObra = itemsCrudos.reduce((acc, it) => {
    if (!it.mano_obra_categoria_id || !it.mano_obra_categorias) return acc
    return acc + Number(it.mano_obra_categorias.valor_unitario ?? 0)
  }, 0)

  return {
    id: fila.id,
    codigo: fila.codigo,
    descripcion: fila.descripcion,
    usos,
    items: itemsCrudos.map((it: any) => {
      // Una línea es de insumo, de mano de obra, de equipo, de
      // transporte, O de "herramienta menor" (% de mano de obra) --
      // nunca dos de las cinco (mismo check constraint de la base).
      // "categoria" hace de descripción para mano de obra y equipo;
      // transporte usa su propia descripcion_original (no viene de
      // ningún catálogo); para herramienta menor no hay fila de
      // catálogo, se arma la descripción con el porcentaje guardado.
      const insumo = it.maestro_insumos
      const manoObra = it.mano_obra_categorias
      const equipo = it.equipo_categorias
      const transportePrecio = it.transporte_precios

      if (it.porcentaje_mano_obra != null) {
        const valorLinea = (Number(it.porcentaje_mano_obra) / 100) * subtotalManoObra
        return {
          id: it.id,
          insumoId: null,
          manoObraCategoriaId: null,
          equipoCategoriaId: null,
          transportePrecioId: null,
          esHerramientaMenor: true,
          codigo: null,
          descripcion: `Herramienta menor (${it.porcentaje_mano_obra}% de mano de obra)`,
          uM: null,
          // cantidad/rendimiento se muestran en 1 a propósito -- el
          // valor real NO depende de la cantidad/rendimiento originales
          // del Excel (se ignoran, ver recalcular_valor_apu), así que
          // 1×1×valorLinea reproduce el total correcto en cualquier UI
          // genérica que multiplique esas 3 columnas, sin necesitar un
          // caso especial en la pantalla del editor.
          vrUnitario: valorLinea,
          cantidad: 1,
          rendimiento: 1,
          tipo: it.tipo ?? "EQUIPO",
        }
      }

      if (esConceptoFijo(it.concepto_fijo)) {
        return {
          id: it.id,
          fijo: it.concepto_fijo,
          insumoId: null,
          manoObraCategoriaId: null,
          equipoCategoriaId: null,
          transportePrecioId: null,
          esHerramientaMenor: false,
          codigo: null,
          descripcion: NOMBRE_CONCEPTO_FIJO[it.concepto_fijo as ConceptoFijo],
          uM: null,
          vrUnitario: Number(it.valor_fijo ?? 0),
          cantidad: 1,
          rendimiento: 1,
          tipo: it.tipo ?? null,
        }
      }

      if (it.no_aplica != null) {
        return {
          id: it.id,
          insumoId: null,
          manoObraCategoriaId: null,
          equipoCategoriaId: null,
          transportePrecioId: null,
          esHerramientaMenor: false,
          noAplica: true,
          codigo: null,
          descripcion: it.no_aplica,
          uM: it.unidad ?? null,
          vrUnitario: 0,
          cantidad: Number(it.cantidad),
          rendimiento: Number(it.rendimiento ?? 1),
          tipo: it.tipo ?? null,
        }
      }

      return {
        id: it.id,
        insumoId: it.insumo_id,
        manoObraCategoriaId: it.mano_obra_categoria_id,
        equipoCategoriaId: it.equipo_categoria_id,
        transportePrecioId: it.transporte_precio_id,
        esHerramientaMenor: false,
        codigo: insumo?.codigo ?? null,
        descripcion:
          insumo?.descripcion ?? manoObra?.categoria ?? equipo?.categoria ??
          transportePrecio?.descripcion_original ?? "",
        uM: (insumo ? it.unidad ?? insumo.u_m : null) ?? manoObra?.unidad ?? equipo?.unidad ?? transportePrecio?.unidad ?? null,
        presentacion:
          insumo && Number(it.factor_unidad ?? 1) !== 1
            ? `${nombreUnidad(insumo.u_m) || "unidad"} de ${Number(it.factor_unidad).toLocaleString("es-CO", { maximumFractionDigits: 4 })} ${nombreUnidad(it.unidad)}`
            : null,
        uMCompra: insumo?.u_m ?? null,
        factorUnidad: insumo ? Number(it.factor_unidad ?? 1) : undefined,
        // Para insumo, el precio a mostrar es el CONGELADO en la línea
        // (ver migración congelar_precio_insumo_en_item_apu), no
        // maestro_insumos.vr_unitario en vivo -- si no, la vista previa
        // del APU mostraría un precio distinto al que de verdad se usó
        // para calcular el valor del ítem. Fallback a vr_unitario solo
        // por si alguna línea vieja quedó sin congelar.
        vrUnitario:
          insumo != null
            ? it.precio_unitario_congelado ?? (insumo.vr_neto ?? insumo.vr_unitario) / Number(it.factor_unidad ?? 1)
            : manoObra?.valor_unitario ?? equipo?.valor_unitario ?? transportePrecio?.valor_unitario ?? null,
        // Para mano de obra y transporte, cantidad/rendimiento se
        // muestran en 1 -- igual que arriba con herramienta menor, el
        // valor real NO depende de la cantidad/rendimiento que traía la
        // línea vieja del Excel detallado (se ignoran, ver
        // recalcular_valor_apu -- transporte suma valor_unitario sin
        // multiplicar por nada, mismo criterio que mano de obra).
        // Mostrar el número original ahí sería engañoso -- parecería
        // que participa en el cálculo cuando no es así. Equipo SÍ
        // multiplica por cantidad × rendimiento (fórmula marcada como
        // "revisar después" en el handoff), así que se muestra real.
        cantidad: manoObra || transportePrecio ? 1 : Number(it.cantidad),
        rendimiento: manoObra || transportePrecio ? 1 : Number(it.rendimiento ?? 1),
        tipo: insumo?.tipo ?? it.tipo ?? null,
        ...(insumo && Number(it.desperdicio_pct ?? 0) > 0
          ? { cantidadBase: Number(it.cantidad_base ?? it.cantidad), desperdicioPct: Number(it.desperdicio_pct) }
          : {}),
      }
    }),
  }
}

const SELECT_APU =
  "id, codigo, descripcion, item_apu(id, insumo_id, mano_obra_categoria_id, porcentaje_mano_obra, equipo_categoria_id, transporte_precio_id, cantidad, cantidad_base, desperdicio_pct, rendimiento, tipo, precio_unitario_congelado, unidad, factor_unidad, no_aplica, concepto_fijo, valor_fijo, maestro_insumos(codigo, descripcion, u_m, tipo, vr_unitario, vr_neto, unidad_uso, contenido), mano_obra_categorias(categoria, grupo, unidad, valor_unitario), equipo_categorias(categoria, grupo, unidad, valor_unitario), transporte_precios(descripcion_original, unidad, valor_unitario))"

async function contarUsosDeApu(apuId: string): Promise<number> {
  const supabase = await createClient()
  const { count, error } = await supabase
    .from("presupuesto_items")
    .select("id", { count: "exact", head: true })
    .eq("apu_id", apuId)

  if (error) {
    throw new Error(error.message)
  }
  return count ?? 0
}

export async function previsualizarApu(apuId: string): Promise<ApuDeItem> {
  const supabase = await createClient()

  const { data: apuRow, error } = await supabase
    .from("apu")
    .select(SELECT_APU)
    .eq("id", apuId)
    .single()

  if (error) {
    throw new Error(error.message)
  }

  const usos = await contarUsosDeApu(apuId)
  return mapearApu(apuRow, usos)
}

export type LineaApuExport = {
  itemApuId: string
  tipo: string | null
  codigoInsumo: number
  descripcionInsumo: string
  unidad: string | null
  cantidad: number
  rendimiento: number
  valorUnitario: number | null
  parcial: number
}

export type ApuExport = {
  apuId: string
  codigoApu: string | null
  descripcionApu: string | null
  lineas: LineaApuExport[]
  precioUnitario: number
}

export async function obtenerApusParaExportar(apuIds: string[]): Promise<ApuExport[]> {
  if (apuIds.length === 0) return []

  const supabase = await createClient()

  // ver seleccionarEnLotesPorIds -- con un presupuesto grande, apuIds
  // puede tener cientos de valores.
  const data = await seleccionarEnLotesPorIds(apuIds, 200, async (lote) => {
    const { data, error } = await supabase
      .from("apu")
      .select(
        `
      id,
      codigo,
      descripcion,
      item_apu(
        id,
        cantidad,
        rendimiento,
        tipo,
        insumo_id,
        mano_obra_categoria_id,
        porcentaje_mano_obra,
        equipo_categoria_id,
        transporte_precio_id,
        precio_unitario_congelado,
        unidad,
        factor_unidad,
        no_aplica,
        concepto_fijo,
        valor_fijo,
        maestro_insumos(codigo, descripcion, u_m, vr_unitario, vr_neto, tipo),
        mano_obra_categorias(categoria, grupo, unidad, valor_unitario),
        equipo_categorias(categoria, grupo, unidad, valor_unitario),
        transporte_precios(descripcion_original, unidad, valor_unitario)
      )
    `
      )
      .in("id", lote)

    if (error) throw new Error(error.message)
    return data ?? []
  })

  return (data ?? []).map((apu: any) => {
    const itemsCrudos: any[] = apu.item_apu ?? []

    // Igual que en mapearApu -- "Herramienta menor X%" necesita el
    // subtotal de mano de obra del mismo apu calculado ANTES, para
    // poder mostrar un valor real en el Excel exportado. El valor de la
    // categoría YA ES el precio por unidad del ítem -- no se multiplica
    // por nada de item_apu, mismo criterio que recalcular_valor_apu.
    const subtotalManoObra = itemsCrudos.reduce((acc, it) => {
      if (!it.mano_obra_categoria_id || !it.mano_obra_categorias) return acc
      return acc + Number(it.mano_obra_categorias.valor_unitario ?? 0)
    }, 0)

    const lineas: LineaApuExport[] = itemsCrudos.map((item: any) => {
      const insumo = item.maestro_insumos
      const manoObra = item.mano_obra_categorias
      const equipo = item.equipo_categorias
      const transportePrecio = item.transporte_precios

      if (item.porcentaje_mano_obra != null) {
        const valorLinea = (Number(item.porcentaje_mano_obra) / 100) * subtotalManoObra
        return {
          itemApuId: item.id,
          tipo: item.tipo ?? "EQUIPO",
          codigoInsumo: 0,
          descripcionInsumo: `Herramienta menor (${item.porcentaje_mano_obra}% de mano de obra)`,
          unidad: null,
          cantidad: 1,
          rendimiento: 1,
          valorUnitario: valorLinea,
          parcial: valorLinea,
        }
      }

      if (esConceptoFijo(item.concepto_fijo)) {
        const valor = Number(item.valor_fijo ?? 0)
        return {
          itemApuId: item.id,
          tipo: item.tipo ?? null,
          codigoInsumo: 0,
          descripcionInsumo: NOMBRE_CONCEPTO_FIJO[item.concepto_fijo as ConceptoFijo],
          unidad: null,
          cantidad: 1,
          rendimiento: 1,
          valorUnitario: valor,
          parcial: valor,
        }
      }

      if (item.no_aplica != null) {
        return {
          itemApuId: item.id,
          tipo: item.tipo ?? null,
          codigoInsumo: 0,
          descripcionInsumo: `${item.no_aplica} (${item.tipo === "EQUIPO" ? "herramienta menor" : "No aplica"})`,
          unidad: item.unidad ?? null,
          cantidad: Number(item.cantidad ?? 0),
          rendimiento: Number(item.rendimiento ?? 1),
          valorUnitario: 0,
          parcial: 0,
        }
      }

      // Mano de obra y transporte: cantidad/rendimiento se exportan en
      // 1 -- el valor real no depende de lo que traía la línea vieja
      // del Excel detallado, mostrar ese número ahí sería engañoso
      // (mismo criterio que mapearApu / recalcular_valor_apu). Equipo
      // SÍ multiplica por cantidad × rendimiento.
      const cantidad = manoObra || transportePrecio ? 1 : Number(item.cantidad ?? 0)
      const rendimiento = manoObra || transportePrecio ? 1 : Number(item.rendimiento ?? 1)
      // Insumo: precio CONGELADO en la línea, no vr_unitario en vivo --
      // mismo criterio que mapearApu (ver ese comentario). El Excel
      // exportado debe mostrar el precio que de verdad se usó para
      // calcular, no el precio actual de maestro_insumos.
      const valorUnitario =
        insumo != null
          ? Number(item.precio_unitario_congelado ?? Number(insumo.vr_neto ?? insumo.vr_unitario ?? 0) / Number(item.factor_unidad ?? 1))
          : manoObra?.valor_unitario != null
            ? Number(manoObra.valor_unitario)
            : equipo?.valor_unitario != null
              ? Number(equipo.valor_unitario)
              : transportePrecio?.valor_unitario != null
                ? Number(transportePrecio.valor_unitario)
                : null

      return {
        itemApuId: item.id,
        tipo: insumo?.tipo ?? item.tipo ?? null,
        codigoInsumo: Number(insumo?.codigo ?? 0),
        descripcionInsumo:
          insumo?.descripcion ?? manoObra?.categoria ?? equipo?.categoria ??
          transportePrecio?.descripcion_original ?? "",
        unidad: (insumo ? item.unidad ?? insumo.u_m : null) ?? manoObra?.unidad ?? equipo?.unidad ?? transportePrecio?.unidad ?? null,
        cantidad,
        rendimiento,
        valorUnitario,
        parcial: valorUnitario != null ? cantidad * rendimiento * valorUnitario : 0,
      }
    })

    return {
      apuId: apu.id,
      codigoApu: apu.codigo,
      descripcionApu: apu.descripcion,
      lineas,
      precioUnitario: lineas.reduce((acc, l) => acc + l.parcial, 0),
    }
  })
}

export async function obtenerApuDeItem(presupuestoItemId: string): Promise<ApuDeItem | null> {
  const supabase = await createClient()

  const { data: item, error: errorItem } = await supabase
    .from("presupuesto_items")
    .select("apu_id")
    .eq("id", presupuestoItemId)
    .single()

  if (errorItem) {
    throw new Error(errorItem.message)
  }

  if (!item.apu_id) {
    return null
  }

  const { data: apuRow, error } = await supabase
    .from("apu")
    .select(SELECT_APU)
    .eq("id", item.apu_id)
    .single()

  if (error) {
    throw new Error(error.message)
  }

  const usos = await contarUsosDeApu(item.apu_id)
  return mapearApu(apuRow, usos)
}

export async function crearApuParaItem(
  presupuestoItemId: string,
  codigo: string,
  descripcion: string
): Promise<ApuDeItem> {
  const supabase = await createClient()

  const { data: creado, error: errorCreacion } = await supabase
    .from("apu")
    .insert({ codigo, descripcion })
    .select(SELECT_APU)
    .single()

  if (errorCreacion) {
    throw new Error(errorCreacion.message)
  }

  const { error: errorLink } = await supabase
    .from("presupuesto_items")
    .update({ apu_id: creado.id })
    .eq("id", presupuestoItemId)

  if (errorLink) {
    throw new Error(errorLink.message)
  }

  return mapearApu(creado, 1)
}

export async function copiarApuParaItem(
  apuOrigenId: string,
  presupuestoItemId: string,
  codigo: string,
  descripcion: string
): Promise<ApuDeItem> {
  const supabase = await createClient()

  const { data: origen, error: errorOrigen } = await supabase
    .from("apu")
    .select(`item_apu(${COLUMNAS_COPIA_ITEM_APU})`)
    .eq("id", apuOrigenId)
    .single()

  if (errorOrigen) {
    throw new Error(errorOrigen.message)
  }

  const { data: nuevoApu, error: errorCreacion } = await supabase
    .from("apu")
    .insert({ codigo, descripcion })
    .select("id")
    .single()

  if (errorCreacion) {
    throw new Error(errorCreacion.message)
  }

  // precio_unitario_congelado se copia tal cual -- mismo criterio que
  // crearNuevaVersion (ver esa función para el porqué).
  // La línea fija de una modalidad es del ítem de origen (su precio oficial):
  // no se copia a otro ítem.
  const lineasOrigen = (origen.item_apu ?? []).filter((it: any) => it.concepto_fijo == null)
  if (lineasOrigen.length > 0) {
    const copias = lineasOrigen.map((it: any) => copiaLineaApu(it, nuevoApu.id))

    const { error: errorCopia } = await supabase.from("item_apu").insert(copias)
    if (errorCopia) {
      throw new Error(errorCopia.message)
    }
  }

  const { error: errorLink } = await supabase
    .from("presupuesto_items")
    .update({ apu_id: nuevoApu.id })
    .eq("id", presupuestoItemId)

  if (errorLink) {
    throw new Error(errorLink.message)
  }

  await recalcularValorItemDesdeApu(presupuestoItemId)

  const apu = await obtenerApuDeItem(presupuestoItemId)
  if (!apu) {
    throw new Error("No se pudo copiar el APU.")
  }
  return apu
}

export async function crearApuStandalone(codigo: string, descripcion: string): Promise<ApuDeItem> {
  const supabase = await createClient()

  const { data: creado, error } = await supabase
    .from("apu")
    .insert({ codigo, descripcion })
    .select(SELECT_APU)
    .single()

  if (error) {
    throw new Error(error.message)
  }

  return mapearApu(creado, 0)
}

export async function copiarApuStandalone(
  apuOrigenId: string,
  codigo: string,
  descripcion: string
): Promise<ApuDeItem> {
  const supabase = await createClient()

  const { data: origen, error: errorOrigen } = await supabase
    .from("apu")
    .select(`item_apu(${COLUMNAS_COPIA_ITEM_APU})`)
    .eq("id", apuOrigenId)
    .single()

  if (errorOrigen) {
    throw new Error(errorOrigen.message)
  }

  const { data: nuevoApu, error: errorCreacion } = await supabase
    .from("apu")
    .insert({ codigo, descripcion })
    .select(SELECT_APU)
    .single()

  if (errorCreacion) {
    throw new Error(errorCreacion.message)
  }

  // precio_unitario_congelado se copia tal cual -- mismo criterio que
  // crearNuevaVersion (ver esa función para el porqué).
  // La línea fija de una modalidad es del ítem de origen (su precio oficial):
  // no se copia a otro ítem.
  const lineasOrigen = (origen.item_apu ?? []).filter((it: any) => it.concepto_fijo == null)
  if (lineasOrigen.length > 0) {
    const copias = lineasOrigen.map((it: any) => copiaLineaApu(it, nuevoApu.id))

    const { error: errorCopia } = await supabase.from("item_apu").insert(copias)
    if (errorCopia) {
      throw new Error(errorCopia.message)
    }
  }

  return previsualizarApu(nuevoApu.id)
}

// Presentación (u_m, unidad_uso, contenido) de varios insumos, en tandas
// de 200 ids (ver seleccionarEnLotesPorIds).
async function presentacionesInsumos(insumoIds: string[]): Promise<Map<string, PresentacionInsumo>> {
  const supabase = await createClient()
  const unicos = Array.from(new Set(insumoIds))
  const lotes: string[][] = []
  for (let i = 0; i < unicos.length; i += 200) lotes.push(unicos.slice(i, i + 200))
  // En paralelo: una revisión grande trae más de mil candidatos distintos.
  const filas = (
    await Promise.all(
      lotes.map(async (lote) => {
        const { data, error } = await supabase
          .from("maestro_insumos")
          .select("id, u_m, unidad_uso, contenido")
          .in("id", lote)
        if (error) throw new Error(error.message)
        return data ?? []
      })
    )
  ).flat()
  return new Map(
    filas.map((f: any) => [
      f.id,
      { u_m: f.u_m, unidad_uso: f.unidad_uso, contenido: f.contenido == null ? null : Number(f.contenido) },
    ])
  )
}

/**
 * Unidad y factor con que se guarda una línea de insumo: el precio del
 * insumo (que está en su u_m) se divide por el factor para quedar en la
 * unidad de la línea. Si la unidad de la línea no cuadra con el insumo ni
 * con su presentación, falla -- salvo que el usuario confirme que la
 * cantidad ya está en la unidad del insumo (`confirmarUnidad`).
 */
function unidadDeLinea(
  unidadLinea: string | null | undefined,
  presentacion: PresentacionInsumo,
  confirmarUnidad: boolean,
  // Conversión escrita a mano en el APU: 1 u_m del insumo = `conversion`
  // unidades de la línea (1 caja = 1,44 m²). Gana sobre la del maestro.
  conversion?: number | null
): { unidad: string | null; factor: number } {
  const comp = compararUnidad(unidadLinea, presentacion)
  if (conversion != null && comp.estado !== "igual" && comp.estado !== "sin_dato") {
    if (!(conversion > 0)) throw new Error("La conversión tiene que ser un número mayor que cero.")
    // 1 a 1: la línea queda en la unidad del insumo (si no, parecería una
    // conversión pendiente y no se podría pedir en una requisición).
    if (conversion === 1) return { unidad: presentacion.u_m, factor: 1 }
    return { unidad: normalizarUnidad(unidadLinea), factor: conversion }
  }
  if (comp.estado === "conversion") return { unidad: presentacion.unidad_uso, factor: comp.factor }
  if (comp.estado === "distinta" && !confirmarUnidad) {
    const pres = describirPresentacion(presentacion)
    throw new Error(
      `La línea está en ${nombreUnidad(unidadLinea)} y este insumo se vende por ${nombreUnidad(presentacion.u_m) || "su unidad"}` +
        (pres ? ` (${pres})` : "") +
        `. Escribe la conversión (1 ${nombreUnidad(presentacion.u_m) || "unidad"} = cuántos ${nombreUnidad(unidadLinea)}), ` +
        `confirma que la cantidad ya está en ${nombreUnidad(presentacion.u_m) || "la unidad del insumo"}, o elige otro insumo.`
    )
  }
  return { unidad: presentacion.u_m, factor: 1 }
}

// La primera conversión que se escribe para un insumo queda en la Maestra, para
// las demás líneas, ítems y proyectos (20270101010200). La base no la cambia si
// ya tiene una y no guarda las de 1 o menos. Si falla, la línea ya quedó bien:
// no se frena el guardado.
async function guardarConversionesInsumos(
  lista: { insumoId: string; unidad: string | null | undefined; conversion: number | null | undefined }[]
): Promise<void> {
  const filas = lista
    .filter((c) => c.conversion != null && c.conversion > 1 && normalizarUnidad(c.unidad))
    .map((c) => ({ insumo_id: c.insumoId, unidad: normalizarUnidad(c.unidad), contenido: c.conversion }))
  const porInsumo = new Map(filas.map((f) => [f.insumo_id, f]))
  if (porInsumo.size === 0) return
  const supabase = await createClient()
  const { error } = await supabase.rpc("guardar_conversiones_insumos", { p_conversiones: [...porInsumo.values()] })
  if (error) console.error("No se pudo guardar la conversión en el insumo:", error.message)
}

// Búsqueda de insumos de la revisión: los resultados traen la conversión del
// insumo, para comparar su unidad con la de la línea.
export async function buscarInsumosRevision(termino: string, umbral: number): Promise<InsumoSimilar[]> {
  const encontrados = await buscarInsumosSimilares(termino, umbral)
  const presentaciones = await presentacionesInsumos(encontrados.map((i) => i.id))
  return encontrados.map((i) => {
    const p = presentaciones.get(i.id)
    return p ? { ...i, u_m: p.u_m, unidad_uso: p.unidad_uso, contenido: p.contenido } : i
  })
}

// La conversión que un insumo ya tiene en otras líneas de APU con esa unidad
// (la que más se repite); null si no hay. La revisión la propone.
export async function conversionUsadaInsumo(insumoId: string, unidadLinea: string | null): Promise<number | null> {
  const unidad = normalizarUnidad(unidadLinea)
  if (!unidad) return null
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("item_apu")
    .select("factor_unidad")
    .eq("insumo_id", insumoId)
    .eq("unidad", unidad)
    .neq("factor_unidad", 1)
    .limit(200)
  if (error) throw new Error(error.message)
  const veces = new Map<number, number>()
  for (const l of data ?? []) {
    const n = Number(l.factor_unidad)
    if (n > 0) veces.set(n, (veces.get(n) ?? 0) + 1)
  }
  return [...veces.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null
}

/**
 * Corrige la conversión de una línea de insumo ya guardada (editor de
 * APU): 1 u_m del insumo = `conversion` unidades de la línea. Recalcula el
 * precio congelado con el factor nuevo, sin volver a leer el precio del
 * maestro (el precio de la línea sigue congelado).
 */
export async function actualizarConversionLineaApu(input: {
  itemApuId: string
  unidad: string
  conversion: number
}): Promise<void> {
  let unidad = normalizarUnidad(input.unidad)
  if (!unidad) throw new Error("Falta la unidad de la línea.")
  if (!(input.conversion > 0)) throw new Error("La conversión tiene que ser un número mayor que cero.")
  const supabase = await createClient()
  const { data: linea, error } = await supabase
    .from("item_apu")
    .select("id, apu_id, insumo_id, factor_unidad, precio_unitario_congelado, insumo:maestro_insumos!item_apu_insumo_id_fkey(u_m)")
    .eq("id", input.itemApuId)
    .single()
  if (error) throw new Error(error.message)
  if (!linea.insumo_id) throw new Error("Solo las líneas de insumo tienen conversión.")
  // 1 a 1 = la unidad del insumo: así la línea no queda como "conversión pendiente"
  // (otra unidad con factor 1) y se puede pedir en una requisición.
  const umInsumo = (linea.insumo as unknown as { u_m: string | null } | null)?.u_m ?? null
  if (input.conversion === 1 && umInsumo) unidad = umInsumo
  const factorViejo = Number(linea.factor_unidad ?? 1)
  const congelado =
    linea.precio_unitario_congelado == null
      ? null
      : (Number(linea.precio_unitario_congelado) * factorViejo) / input.conversion
  const { error: errorUpdate } = await supabase
    .from("item_apu")
    .update({ unidad, factor_unidad: input.conversion, precio_unitario_congelado: congelado })
    .eq("id", input.itemApuId)
  if (errorUpdate) throw new Error(errorUpdate.message)
  const { error: errorRecalculo } = await supabase.rpc("recalcular_valor_apus", { p_apu_ids: [linea.apu_id] })
  if (errorRecalculo) throw new Error(errorRecalculo.message)
  await guardarConversionesInsumos([{ insumoId: linea.insumo_id, unidad, conversion: input.conversion }])
}

export async function agregarInsumoApu(input: {
  apuId: string
  insumoId: string
  cantidad: number
  rendimiento?: number
  // Unidad en que viene la cantidad (la del Excel o la elegida en el
  // editor). Sin unidad, la línea queda en la unidad del insumo.
  unidadLinea?: string | null
  // La línea no cuadra en unidad, pero el usuario confirma que la cantidad
  // ya está en la unidad del insumo.
  confirmarUnidad?: boolean
  // Conversión manual (1 u_m = conversion unidades de la línea). La primera
  // del insumo queda también en la Maestra (guardarConversionesInsumos).
  conversion?: number | null
}): Promise<{ id: string }> {
  const supabase = await createClient()

  // Se necesita el tipo de todos modos (para la línea), y el precio
  // EFECTIVO (promedio de compra dinámico si el insumo tiene historial,
  // fallback a vr_unitario si no) -- ver precios_efectivos_insumos. Este
  // precio se CONGELA en la línea (precio_unitario_congelado) en este
  // momento: si el promedio de compra se mueve después, esta línea (y el
  // valor del presupuesto que ya la incluye) no cambia -- decisión
  // confirmada con el usuario, ver migración congelar_precio_insumo_en_item_apu.
  const { data: precios, error: errorPrecio } = await supabase.rpc("precios_presupuesto_insumos", {
    p_insumo_ids: [input.insumoId],
  })
  if (errorPrecio) {
    throw new Error(errorPrecio.message)
  }
  const info = precios?.[0] as { precio_efectivo: number | null; tipo: string | null } | undefined

  if (!info || info.precio_efectivo == null || PRECIOS_PLACEHOLDER.includes(info.precio_efectivo)) {
    throw new Error(
      "Este insumo todavía no tiene precio real -- ingresa el precio antes de agregarlo."
    )
  }

  const presentacion = (await presentacionesInsumos([input.insumoId])).get(input.insumoId)
  if (!presentacion) throw new Error("No se encontró el insumo.")
  const { unidad, factor } = unidadDeLinea(
    input.unidadLinea,
    presentacion,
    !!input.confirmarUnidad,
    input.conversion
  )

  const { data, error } = await supabase
    .from("item_apu")
    .insert({
      apu_id: input.apuId,
      insumo_id: input.insumoId,
      cantidad: input.cantidad,
      rendimiento: input.rendimiento ?? 1,
      tipo: info.tipo,
      unidad,
      factor_unidad: factor,
      // congelado en la unidad de la línea (precio del insumo / factor)
      precio_unitario_congelado: info.precio_efectivo / factor,
    })
    .select("id")
    .single()

  if (error) {
    throw new Error(error.message)
  }
  await guardarConversionesInsumos([{ insumoId: input.insumoId, unidad: input.unidadLinea, conversion: input.conversion }])

  return { id: data.id }
}

/**
 * Análoga a agregarInsumoApu, pero para una línea de mano de obra --
 * inserta con mano_obra_categoria_id en vez de insumo_id. Valida que la
 * categoría ya tenga precio definido (mismo criterio que el precio
 * placeholder de insumos: una categoría sin precio no se puede asignar
 * todavía).
 */
export async function agregarManoObraApu(input: {
  apuId: string
  manoObraCategoriaId: string
  cantidad: number
  rendimiento?: number
}): Promise<{ id: string }> {
  const supabase = await createClient()

  const { data: categoria, error: errorCategoria } = await supabase
    .from("mano_obra_categorias")
    .select("valor_unitario")
    .eq("id", input.manoObraCategoriaId)
    .single()

  if (errorCategoria) {
    throw new Error(errorCategoria.message)
  }

  if (categoria.valor_unitario == null) {
    throw new Error(
      "Esta categoría de mano de obra todavía no tiene precio definido -- ingresa el valor en el catálogo antes de asignarla."
    )
  }

  const { data, error: errorInsert } = await supabase
    .from("item_apu")
    .insert({
      apu_id: input.apuId,
      mano_obra_categoria_id: input.manoObraCategoriaId,
      cantidad: input.cantidad,
      rendimiento: input.rendimiento ?? 1,
      tipo: "MO",
    })
    .select("id")
    .single()

  if (errorInsert) {
    throw new Error(errorInsert.message)
  }

  return { id: data.id }
}

/**
 * Análoga a agregarInsumoApu -- equipo SÍ multiplica por cantidad y
 * rendimiento (a diferencia de mano de obra), así que la firma calca la
 * de agregarInsumoApu, no la de agregarManoObraApu.
 */
export async function agregarEquipoApu(input: {
  apuId: string
  equipoCategoriaId: string
  cantidad: number
  rendimiento?: number
}): Promise<{ id: string }> {
  const supabase = await createClient()

  const { data: categoria, error: errorCategoria } = await supabase
    .from("equipo_categorias")
    .select("valor_unitario")
    .eq("id", input.equipoCategoriaId)
    .single()

  if (errorCategoria) {
    throw new Error(errorCategoria.message)
  }

  if (categoria.valor_unitario == null) {
    throw new Error(
      "Este equipo todavía no tiene precio definido -- ingresa el valor en el catálogo antes de asignarlo."
    )
  }

  const { data, error: errorInsert } = await supabase
    .from("item_apu")
    .insert({
      apu_id: input.apuId,
      equipo_categoria_id: input.equipoCategoriaId,
      cantidad: input.cantidad,
      rendimiento: input.rendimiento ?? 1,
      tipo: "EQUIPO",
    })
    .select("id")
    .single()

  if (errorInsert) {
    throw new Error(errorInsert.message)
  }

  return { id: data.id }
}

// ---------------------------------------------------------------------------
// Solicitudes de CATEGORÍA de mano de obra nueva -- mismo patrón que las
// solicitudes de insumo (crear/listar/aprobar/rechazar), pero contra
// mano_obra_categorias en vez de maestro_insumos, y resuelto por el
// scope admin_mano_obra (distinto de admin_insumos, a propósito).
// ---------------------------------------------------------------------------

export type SolicitudManoObraInput = {
  descripcion: string
  grupoSugerido?: string | null
  valorPropuesto?: number | null
  presupuestoItemId?: string | null
  // Unidad del ítem. Si no viene, se toma del ítem (presupuestoItemId).
  unidad?: string | null
}

// Ámbito de un ítem (igual que public._ambito_item, 20270101002600): si su
// proyecto es de prueba (excluir_de_precios, hoy CAPACITACION), el id del
// proyecto; si no, "real". Las solicitudes solo se juntan dentro del mismo
// ámbito: lo que se prueba en CAPACITACION no se cuelga de lo del Malecón.
function ambitoDeProyecto(proyecto: { id?: string | null; excluir_de_precios?: boolean | null } | null | undefined): string {
  return proyecto?.excluir_de_precios && proyecto.id ? String(proyecto.id) : "real"
}

async function datosItemSolicitud(
  supabase: Awaited<ReturnType<typeof createClient>>,
  itemId: string | null | undefined
): Promise<{ unidad: string | null; ambito: string }> {
  if (!itemId) return { unidad: null, ambito: "real" }
  const { data, error } = await supabase
    .from("presupuesto_items")
    .select("unidad, presupuestos:presupuesto_id(proyectos:proyecto_id(id, excluir_de_precios))")
    .eq("id", itemId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return { unidad: (data as any)?.unidad ?? null, ambito: ambitoDeProyecto((data as any)?.presupuestos?.proyectos) }
}

// Solicitud pendiente con la misma actividad y la misma unidad (2026-11-12),
// en el mismo ámbito (2026-11-13): las líneas que piden lo mismo se cuelgan de
// ella en vez de crear otra. Cada línea conserva su ítem y su cantidad
// (apu_import_revision).
async function solicitudRecursoPendienteIgual(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tabla: "solicitudes_mano_obra" | "solicitudes_equipo",
  descripcion: string,
  unidad: string | null,
  ambito: string
): Promise<any | null> {
  const texto = descripcion.trim().replace(/\s+/g, " ")
  if (!texto) return null
  const { data, error } = await supabase
    .from(tabla)
    .select("*, item:presupuesto_item_id(presupuestos:presupuesto_id(proyectos:proyecto_id(id, excluir_de_precios)))")
    .eq("estado", "pendiente")
    .ilike("descripcion", `${texto.replace(/[\\%_]/g, (c: string) => `\\${c}`).replace(/ /g, "%")}`)
    .order("created_at")
    .order("id")
    .limit(50)
  if (error) throw new Error(error.message)
  const clave = claveActividad(texto)
  const claveU = claveUnidad(unidad)
  const igual = (data ?? []).find(
    (s: any) =>
      claveActividad(s.descripcion) === clave &&
      claveUnidad(s.unidad) === claveU &&
      ambitoDeProyecto(s.item?.presupuestos?.proyectos) === ambito
  )
  if (!igual) return null
  const { item: _item, ...solicitud } = igual
  return solicitud
}

export async function crearSolicitudManoObra(input: SolicitudManoObraInput) {
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  const datosItem = await datosItemSolicitud(supabase, input.presupuestoItemId)
  const unidad = input.unidad ?? datosItem.unidad
  const igual = await solicitudRecursoPendienteIgual(supabase, "solicitudes_mano_obra", input.descripcion, unidad, datosItem.ambito)
  if (igual) return igual

  const { data, error } = await supabase
    .from("solicitudes_mano_obra")
    .insert({
      descripcion: input.descripcion,
      grupo_sugerido: input.grupoSugerido ?? null,
      valor_propuesto: input.valorPropuesto ?? null,
      solicitado_por: userId ?? null,
      presupuesto_item_id: input.presupuestoItemId ?? null,
      unidad,
      estado: "pendiente",
    })
    .select()
    .single()

  if (error) {
    throw new Error(error.message)
  }

  return data
}

export type SolicitudManoObra = {
  id: string
  descripcion: string
  grupoSugerido: string | null
  valorPropuesto: number | null
  solicitadoPor: string | null
  solicitadoPorNombre: string | null
  presupuestoItemId: string | null
  itemCodigo: string | null
  itemDescripcion: string | null
  proyectoNombre: string | null
  estado: "pendiente" | "aprobado" | "rechazado"
  createdAt: string
  categoriaAsignadaId: string | null
  resueltoAt: string | null
  resueltoPor: string | null
  resueltoPorNombre: string | null
  motivoRechazo: string | null
}

// Solo pendientes: las resueltas se borran (ver borrarSolicitudResuelta).
// Completas por páginas: un import grande puede dejar más de 1000.
// Aprobación de mano de obra y equipos: cada solicitud pendiente con los
// ítems que la usan (código, cantidad, unidad, capítulo y proyecto).
export async function listarSolicitudesRecursoParaAprobar(
  tipo: "mano_obra" | "equipo"
): Promise<SolicitudRecursoAprobar[]> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("solicitudes_recurso_por_aprobar", { p_tipo: tipo })
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map(mapSolicitudRecursoAprobar)
}

export async function listarSolicitudesManoObra(): Promise<SolicitudManoObra[]> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const filas = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("solicitudes_mano_obra")
      .select(
        `
        id, descripcion, grupo_sugerido, valor_propuesto, solicitado_por,
        presupuesto_item_id, estado, created_at,
        categoria_asignada_id, resuelto_at, resuelto_por, motivo_rechazo,
        presupuesto_items:presupuesto_item_id (
          codigo, descripcion,
          presupuestos:presupuesto_id (
            proyectos:proyecto_id (nombre)
          )
        )
      `
      )
      .eq("estado", "pendiente")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(desde, hasta)
  )

  const idsPersonas = [
    ...new Set(
      filas
        .flatMap((f: any) => [f.solicitado_por, f.resuelto_por])
        .filter((id): id is string => Boolean(id))
    ),
  ]

  const nombrePorId = new Map<string, string>()
  if (idsPersonas.length > 0) {
    const { data: perfiles, error: errorPerfiles } = await supabase
      .from("perfiles")
      .select("id, nombre")
      .in("id", idsPersonas)

    if (errorPerfiles) {
      throw new Error(errorPerfiles.message)
    }

    for (const p of perfiles ?? []) {
      nombrePorId.set(p.id, p.nombre)
    }
  }

  return filas.map((r: any) => ({
    id: r.id,
    descripcion: r.descripcion,
    grupoSugerido: r.grupo_sugerido,
    valorPropuesto: r.valor_propuesto,
    solicitadoPor: r.solicitado_por,
    solicitadoPorNombre: r.solicitado_por ? nombrePorId.get(r.solicitado_por) ?? null : null,
    presupuestoItemId: r.presupuesto_item_id,
    itemCodigo: r.presupuesto_items?.codigo ?? null,
    itemDescripcion: r.presupuesto_items?.descripcion ?? null,
    proyectoNombre: r.presupuesto_items?.presupuestos?.proyectos?.nombre ?? null,
    estado: r.estado,
    createdAt: r.created_at,
    categoriaAsignadaId: r.categoria_asignada_id,
    resueltoAt: r.resuelto_at,
    resueltoPor: r.resuelto_por,
    resueltoPorNombre: r.resuelto_por ? nombrePorId.get(r.resuelto_por) ?? null : null,
    motivoRechazo: r.motivo_rechazo ?? null,
  }))
}

export type AprobarSolicitudManoObraInput = {
  solicitudId: string
  valorUnitario: number
  grupo?: string | null
  unidad: string
}

// Normaliza para comparar nombres de categoría sin importar
// mayúsculas o espacios extra -- "Retroexcavadora" y "retroexcavadora "
// deben contar como la MISMA categoría.
function normalizarNombreCategoria(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ")
}

// Antes de crear una categoría nueva de mano de obra/equipo, revisa si
// ya existe una con el mismo nombre normalizado -- evita el caso real
// que motivó esto: "Retroexcavadora" terminando 3 veces en el catálogo
// porque 3 solicitudes distintas pidieron básicamente lo mismo con
// mayúsculas/espacios distintos. Solo bloquea coincidencia EXACTA
// normalizada -- "Retroexcavadora 320" y "Retroexcavadora 330" son
// máquinas distintas aunque se parezcan, y el admin ya vio la tabla de
// candidatos (buscarEquipoSimilares/buscarManoObraSimilares) antes de
// decidir que esto era "nuevo" -- este check es la última red de
// seguridad, no un reemplazo de esa revisión, así que no vale la pena
// ponerlo más agresivo (bloquear por similitud en vez de exactitud) y
// arriesgar falsos positivos entre máquinas/actividades parecidas pero
// distintas.
//
// NOTA: maestro_insumos (insumos) NO tiene este mismo check -- solo
// tiene UNIQUE(codigo), que es un código secuencial, no la descripción.
// O sea que insumos tampoco está 100% protegido contra este mismo tipo
// de duplicado -- si quieres el mismo check ahí, es la misma idea,
// avísame y lo agrego en aprobarSolicitudInsumo también.
async function buscarCategoriaExistentePorNombre(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tabla: "mano_obra_categorias" | "equipo_categorias",
  nombre: string
): Promise<{ id: string; categoria: string } | null> {
  const buscado = normalizarNombreCategoria(nombre)
  if (!buscado) return null

  // Antes se traía el catálogo COMPLETO en cada aprobación. Ahora se
  // prefiltra en la base: ILIKE '%palabra1%palabra2%' (usa el índice de
  // trigramas de `categoria`). Todo nombre cuyo normalizado sea igual al
  // buscado contiene esas palabras en ese orden, así que el prefiltro no
  // pierde ningún duplicado; la comparación exacta sigue siendo la de abajo.
  const escaparLike = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`)
  const patron = `%${buscado.split(" ").map(escaparLike).join("%")}%`
  const { data, error } = await supabase.from(tabla).select("id, categoria").ilike("categoria", patron)
  if (error) throw new Error(error.message)

  return (data ?? []).find((c) => normalizarNombreCategoria(c.categoria) === buscado) ?? null
}

export async function aprobarSolicitudManoObra(
  input: AprobarSolicitudManoObraInput
): Promise<{ id: string; categoria: string; grupo: string | null; valorUnitario: number; unidad: string }> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  if (input.valorUnitario == null || input.valorUnitario <= 0) {
    throw new Error("La solicitud necesita un valor real -- no puede quedar en 0 ni vacío.")
  }
  if (!input.unidad || !input.unidad.trim()) {
    throw new Error("Falta la unidad (M2, UN, ML...) -- es importante para saber cómo aplicar el valor.")
  }

  const { data: solicitud, error: errorLectura } = await supabase
    .from("solicitudes_mano_obra")
    .select("id, descripcion, grupo_sugerido, estado")
    .eq("id", input.solicitudId)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }

  if (solicitud.estado !== "pendiente") {
    throw new Error("Esta solicitud ya fue resuelta.")
  }

  const existente = await buscarCategoriaExistentePorNombre(supabase, "mano_obra_categorias", solicitud.descripcion)
  if (existente) {
    throw new Error(
      `Ya existe una categoría de mano de obra llamada "${existente.categoria}" -- rechaza esta ` +
        `solicitud y dile a quien la pidió que use esa en vez de crear una nueva.`
    )
  }

  const { data: categoriaNueva, error: errorCategoria } = await supabase
    .from("mano_obra_categorias")
    .insert({
      categoria: solicitud.descripcion,
      grupo: input.grupo ?? solicitud.grupo_sugerido,
      valor_unitario: input.valorUnitario,
      unidad: input.unidad,
    })
    .select("id, categoria, grupo, valor_unitario, unidad")
    .single()

  if (errorCategoria) {
    throw new Error(errorCategoria.message)
  }

  const { error: errorUpdate } = await supabase
    .from("solicitudes_mano_obra")
    .update({
      estado: "aprobado",
      categoria_asignada_id: categoriaNueva.id,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", input.solicitudId)

  if (errorUpdate) {
    throw new Error(errorUpdate.message)
  }

  // El UPDATE de arriba ya disparó el trigger
  // sincronizar_apu_import_revision_mano_obra -- si esta solicitud vino
  // de un import, el trigger YA agregó la línea a item_apu y recalculó.
  // Si vino del flujo manual (editor de APU, sin import de por medio),
  // acá no hay nada más que hacer -- a diferencia de insumos, mano de
  // obra no tiene un flujo manual de "agregar directo" todavía (todo
  // pasa por el import o por esta solicitud).
  await borrarSolicitudResuelta(supabase, "mano_obra", input.solicitudId)

  // categoriaNueva viene DIRECTO de Supabase, con el nombre de columna
  // tal cual (valor_unitario, snake_case) -- hay que mapearlo a la forma
  // que la función promete devolver (valorUnitario, camelCase), igual
  // que se hace en el resto del archivo. Devolver categoriaNueva tal
  // cual no calzaba con el tipo declarado.
  return {
    id: categoriaNueva.id,
    categoria: categoriaNueva.categoria,
    grupo: categoriaNueva.grupo,
    valorUnitario: categoriaNueva.valor_unitario,
    unidad: categoriaNueva.unidad,
  }
}

export async function rechazarSolicitudManoObra(solicitudId: string, motivo?: string) {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  const { data, error } = await supabase
    .from("solicitudes_mano_obra")
    .update({
      estado: "rechazado",
      motivo_rechazo: motivo ?? null,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", solicitudId)
    // Solo si sigue pendiente: si otra persona ya la APROBÓ (y el insumo o
    // la categoría ya entró al catálogo y al APU), rechazarla con la
    // pantalla vieja la dejaba marcada como rechazada aunque ya está en uso.
    .eq("estado", "pendiente")
    .select("id")

  if (error) {
    throw new Error(error.message)
  }
  if (!data || data.length === 0) {
    throw new Error("Esta solicitud ya fue resuelta por otra persona. Actualiza la página.")
  }
  await borrarSolicitudResuelta(supabase, "mano_obra", solicitudId)
}

// ---------------------------------------------------------------------------
// Solicitudes de CATEGORÍA de equipo nueva -- mismo patrón que las
// solicitudes de mano de obra (crear/listar/aprobar/rechazar), contra
// equipo_categorias. Reusa el scope admin_mano_obra a propósito (decisión
// del usuario: no crear admin_equipo aparte).
// ---------------------------------------------------------------------------

export type SolicitudEquipoInput = {
  descripcion: string
  grupoSugerido?: string | null
  valorPropuesto?: number | null
  presupuestoItemId?: string | null
  // Unidad de la línea del Excel (hora, día...).
  unidad?: string | null
}

export async function crearSolicitudEquipo(input: SolicitudEquipoInput) {
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  const unidad = input.unidad ?? null
  const { ambito } = await datosItemSolicitud(supabase, input.presupuestoItemId)
  const igual = await solicitudRecursoPendienteIgual(supabase, "solicitudes_equipo", input.descripcion, unidad, ambito)
  if (igual) return igual

  const { data, error } = await supabase
    .from("solicitudes_equipo")
    .insert({
      descripcion: input.descripcion,
      grupo_sugerido: input.grupoSugerido ?? null,
      valor_propuesto: input.valorPropuesto ?? null,
      solicitado_por: userId ?? null,
      presupuesto_item_id: input.presupuestoItemId ?? null,
      unidad,
      estado: "pendiente",
    })
    .select()
    .single()

  if (error) {
    throw new Error(error.message)
  }

  return data
}

export type SolicitudEquipo = {
  id: string
  descripcion: string
  grupoSugerido: string | null
  valorPropuesto: number | null
  solicitadoPor: string | null
  solicitadoPorNombre: string | null
  presupuestoItemId: string | null
  itemCodigo: string | null
  itemDescripcion: string | null
  proyectoNombre: string | null
  estado: "pendiente" | "aprobado" | "rechazado"
  createdAt: string
  categoriaAsignadaId: string | null
  resueltoAt: string | null
  resueltoPor: string | null
  resueltoPorNombre: string | null
  motivoRechazo: string | null
}

// Solo pendientes: las resueltas se borran (ver borrarSolicitudResuelta).
// Completas por páginas: un import grande puede dejar más de 1000.
export async function listarSolicitudesEquipo(): Promise<SolicitudEquipo[]> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const filas = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("solicitudes_equipo")
      .select(
        `
        id, descripcion, grupo_sugerido, valor_propuesto, solicitado_por,
        presupuesto_item_id, estado, created_at,
        categoria_asignada_id, resuelto_at, resuelto_por, motivo_rechazo,
        presupuesto_items:presupuesto_item_id (
          codigo, descripcion,
          presupuestos:presupuesto_id (
            proyectos:proyecto_id (nombre)
          )
        )
      `
      )
      .eq("estado", "pendiente")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(desde, hasta)
  )

  const idsPersonas = [
    ...new Set(
      filas
        .flatMap((f: any) => [f.solicitado_por, f.resuelto_por])
        .filter((id): id is string => Boolean(id))
    ),
  ]

  const nombrePorId = new Map<string, string>()
  if (idsPersonas.length > 0) {
    const { data: perfiles, error: errorPerfiles } = await supabase
      .from("perfiles")
      .select("id, nombre")
      .in("id", idsPersonas)

    if (errorPerfiles) {
      throw new Error(errorPerfiles.message)
    }

    for (const p of perfiles ?? []) {
      nombrePorId.set(p.id, p.nombre)
    }
  }

  return filas.map((r: any) => ({
    id: r.id,
    descripcion: r.descripcion,
    grupoSugerido: r.grupo_sugerido,
    valorPropuesto: r.valor_propuesto,
    solicitadoPor: r.solicitado_por,
    solicitadoPorNombre: r.solicitado_por ? nombrePorId.get(r.solicitado_por) ?? null : null,
    presupuestoItemId: r.presupuesto_item_id,
    itemCodigo: r.presupuesto_items?.codigo ?? null,
    itemDescripcion: r.presupuesto_items?.descripcion ?? null,
    proyectoNombre: r.presupuesto_items?.presupuestos?.proyectos?.nombre ?? null,
    estado: r.estado,
    createdAt: r.created_at,
    categoriaAsignadaId: r.categoria_asignada_id,
    resueltoAt: r.resuelto_at,
    resueltoPor: r.resuelto_por,
    resueltoPorNombre: r.resuelto_por ? nombrePorId.get(r.resuelto_por) ?? null : null,
    motivoRechazo: r.motivo_rechazo ?? null,
  }))
}

export type AprobarSolicitudEquipoInput = {
  solicitudId: string
  valorUnitario: number
  grupo?: string | null
  unidad: string
}

export async function aprobarSolicitudEquipo(
  input: AprobarSolicitudEquipoInput
): Promise<{ id: string; categoria: string; grupo: string | null; valorUnitario: number; unidad: string }> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  if (input.valorUnitario == null || input.valorUnitario <= 0) {
    throw new Error("La solicitud necesita un valor real -- no puede quedar en 0 ni vacío.")
  }
  if (!input.unidad || !input.unidad.trim()) {
    throw new Error("Falta la unidad -- es importante para saber cómo aplicar el valor.")
  }

  const { data: solicitud, error: errorLectura } = await supabase
    .from("solicitudes_equipo")
    .select("id, descripcion, grupo_sugerido, estado")
    .eq("id", input.solicitudId)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }

  if (solicitud.estado !== "pendiente") {
    throw new Error("Esta solicitud ya fue resuelta.")
  }

  const existente = await buscarCategoriaExistentePorNombre(supabase, "equipo_categorias", solicitud.descripcion)
  if (existente) {
    throw new Error(
      `Ya existe un equipo llamado "${existente.categoria}" -- rechaza esta solicitud y dile a ` +
        `quien la pidió que use ese en vez de crear uno nuevo.`
    )
  }

  const { data: categoriaNueva, error: errorCategoria } = await supabase
    .from("equipo_categorias")
    .insert({
      categoria: solicitud.descripcion,
      grupo: input.grupo ?? solicitud.grupo_sugerido,
      valor_unitario: input.valorUnitario,
      unidad: input.unidad,
    })
    .select("id, categoria, grupo, valor_unitario, unidad")
    .single()

  if (errorCategoria) {
    throw new Error(errorCategoria.message)
  }

  const { error: errorUpdate } = await supabase
    .from("solicitudes_equipo")
    .update({
      estado: "aprobado",
      categoria_asignada_id: categoriaNueva.id,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", input.solicitudId)

  if (errorUpdate) {
    throw new Error(errorUpdate.message)
  }

  // El UPDATE de arriba ya disparó sincronizar_apu_import_revision_equipo
  // -- si esta solicitud vino de un import, el trigger ya agregó la línea
  // a item_apu y recalculó.
  await borrarSolicitudResuelta(supabase, "equipo", input.solicitudId)
  return {
    id: categoriaNueva.id,
    categoria: categoriaNueva.categoria,
    grupo: categoriaNueva.grupo,
    valorUnitario: categoriaNueva.valor_unitario,
    unidad: categoriaNueva.unidad,
  }
}

// ---------------------------------------------------------------------------
// Aprobar mano de obra o equipo con el nombre que se escriba (2026-11-12).
// Una o varias solicitudes quedan en UNA categoría: si ya hay una con ese
// nombre en el catálogo, se enlazan a ella (misma unidad); si no, se crea.
// Cada solicitud aprobada dispara su sincronizador, que mete la línea en el
// APU de cada ítem (mano de obra: 1 por unidad del ítem).
// ---------------------------------------------------------------------------

export type CategoriaRecursoExistente = {
  id: string
  categoria: string
  grupo: string | null
  unidad: string
  valorUnitario: number | null
}

const TABLA_CATEGORIA: Record<"mano_obra" | "equipo", "mano_obra_categorias" | "equipo_categorias"> = {
  mano_obra: "mano_obra_categorias",
  equipo: "equipo_categorias",
}
const TABLA_SOLICITUD: Record<"mano_obra" | "equipo", "solicitudes_mano_obra" | "solicitudes_equipo"> = {
  mano_obra: "solicitudes_mano_obra",
  equipo: "solicitudes_equipo",
}

async function leerCategoriaRecurso(
  supabase: Awaited<ReturnType<typeof createClient>>,
  tipo: "mano_obra" | "equipo",
  nombre: string
): Promise<CategoriaRecursoExistente | null> {
  const encontrada = await buscarCategoriaExistentePorNombre(supabase, TABLA_CATEGORIA[tipo], nombre)
  if (!encontrada) return null
  const { data, error } = await supabase
    .from(TABLA_CATEGORIA[tipo])
    .select("id, categoria, grupo, unidad, valor_unitario")
    .eq("id", encontrada.id)
    .single()
  if (error) throw new Error(error.message)
  return {
    id: data.id,
    categoria: data.categoria,
    grupo: data.grupo ?? null,
    unidad: data.unidad ?? "",
    valorUnitario: data.valor_unitario == null ? null : Number(data.valor_unitario),
  }
}

/** La categoría del catálogo con ese nombre (sin mayúsculas ni espacios de más), para avisar antes de aprobar. */
export async function categoriaRecursoPorNombre(
  tipo: "mano_obra" | "equipo",
  nombre: string
): Promise<CategoriaRecursoExistente | null> {
  await requerirScope("admin_mano_obra")
  if (!nombre.trim()) return null
  return leerCategoriaRecurso(await createClient(), tipo, nombre)
}

export async function aprobarSolicitudesRecurso(
  tipo: "mano_obra" | "equipo",
  input: {
    solicitudIds: string[]
    nombre: string
    grupo: string | null
    unidad: string
    valorUnitario: number | null
    // Si el nombre ya existe en el catálogo: true = enlazar a esa categoría.
    enlazarSiExiste: boolean
    // Al enlazar, exigir que el valor escrito sea el de la categoría (Excel).
    exigirMismoValor?: boolean
  }
): Promise<{ categoria: string; enlazada: boolean; aprobadas: string[] }> {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()
  const userId = await obtenerUsuarioId()

  const ids = Array.from(new Set(input.solicitudIds))
  if (ids.length === 0) throw new Error("No hay solicitudes para aprobar.")
  // 100 como máximo: los ids van en la URL del .in() y con cientos falla.
  if (ids.length > 100) throw new Error("Máximo 100 actividades a la vez: aprueba por partes.")
  const nombre = input.nombre.trim().replace(/\s+/g, " ")
  if (!nombre) throw new Error("Escribe el nombre de la actividad.")
  const unidad = input.unidad.trim().toUpperCase()
  if (!unidad) throw new Error("Falta la unidad (M2, M3, UND, ML...).")

  const { data: solicitudes, error: errorLectura } = await supabase
    .from(TABLA_SOLICITUD[tipo])
    .select("id, descripcion, unidad, estado, item:presupuesto_item_id(presupuestos:presupuesto_id(proyectos:proyecto_id(id, excluir_de_precios)))")
    .in("id", ids)
  if (errorLectura) throw new Error(errorLectura.message)
  if ((solicitudes ?? []).length !== ids.length || (solicitudes ?? []).some((x: any) => x.estado !== "pendiente")) {
    throw new Error("Alguna de estas solicitudes ya fue resuelta por otra persona. Actualiza la página.")
  }
  // Un proyecto de prueba (CAPACITACION) no se junta con los reales.
  const ambitos = new Set((solicitudes ?? []).map((x: any) => ambitoDeProyecto(x.item?.presupuestos?.proyectos)))
  if (ambitos.size > 1) {
    throw new Error("Estas actividades mezclan un proyecto de prueba con uno real: apruébalas por separado.")
  }
  // Todas en la misma unidad: el valor es por esa unidad.
  const unidades = Array.from(
    new Set((solicitudes ?? []).map((x: any) => normalizarUnidad(x.unidad)).filter((u): u is string => !!u))
  )
  if (unidades.length > 1) {
    throw new Error(`Estas actividades van en unidades distintas (${unidades.join(", ")}): no se pueden juntar en una.`)
  }

  const existente = await leerCategoriaRecurso(supabase, tipo, nombre)
  let categoriaId: string
  let categoria: string
  if (existente) {
    if (!input.enlazarSiExiste) {
      throw new Error(`Ya existe "${existente.categoria}" en el catálogo. Enlázala o cambia el nombre.`)
    }
    if (normalizarUnidad(existente.unidad) !== normalizarUnidad(unidad)) {
      throw new Error(
        `Ya existe "${existente.categoria}" en ${existente.unidad || "otra unidad"} y estas actividades van en ${unidad}: cambia el nombre.`
      )
    }
    if (existente.valorUnitario == null) {
      throw new Error(`"${existente.categoria}" no tiene valor en el catálogo: ponle valor antes de enlazarla.`)
    }
    if (
      input.exigirMismoValor &&
      input.valorUnitario != null &&
      Math.abs(existente.valorUnitario - input.valorUnitario) > 0.005
    ) {
      throw new Error(
        `Ya existe "${existente.categoria}" con valor $${existente.valorUnitario.toLocaleString("es-CO")}: pon ese valor para enlazarla o cambia el nombre.`
      )
    }
    categoriaId = existente.id
    categoria = existente.categoria
  } else {
    if (input.valorUnitario == null || input.valorUnitario <= 0) {
      throw new Error("Escribe el valor: no puede quedar en 0 ni vacío.")
    }
    const { data: nueva, error: errorCategoria } = await supabase
      .from(TABLA_CATEGORIA[tipo])
      .insert({ categoria: nombre, grupo: input.grupo?.trim() || null, valor_unitario: input.valorUnitario, unidad })
      .select("id, categoria")
      .single()
    if (errorCategoria) throw new Error(errorCategoria.message)
    categoriaId = nueva.id
    categoria = nueva.categoria
  }

  // Una por una: cada aprobación mete sus líneas en los APU y recalcula.
  const aprobadas: string[] = []
  for (const id of ids) {
    const { data, error } = await supabase
      .from(TABLA_SOLICITUD[tipo])
      .update({
        estado: "aprobado",
        categoria_asignada_id: categoriaId,
        resuelto_at: new Date().toISOString(),
        resuelto_por: userId ?? null,
      })
      .eq("id", id)
      .eq("estado", "pendiente")
      .select("id")
    if (error) throw new Error(error.message)
    if (data && data.length > 0) {
      aprobadas.push(id)
      await borrarSolicitudResuelta(supabase, tipo, id)
    }
  }
  if (aprobadas.length === 0) throw new Error("Estas solicitudes ya fueron resueltas por otra persona. Actualiza la página.")
  return { categoria, enlazada: !!existente, aprobadas }
}

export async function rechazarSolicitudEquipo(solicitudId: string, motivo?: string) {
  await requerirScope("admin_mano_obra")
  const supabase = await createClient()

  const userId = await obtenerUsuarioId()

  const { data, error } = await supabase
    .from("solicitudes_equipo")
    .update({
      estado: "rechazado",
      motivo_rechazo: motivo ?? null,
      resuelto_at: new Date().toISOString(),
      resuelto_por: userId ?? null,
    })
    .eq("id", solicitudId)
    // Solo si sigue pendiente: si otra persona ya la APROBÓ (y el insumo o
    // la categoría ya entró al catálogo y al APU), rechazarla con la
    // pantalla vieja la dejaba marcada como rechazada aunque ya está en uso.
    .eq("estado", "pendiente")
    .select("id")

  if (error) {
    throw new Error(error.message)
  }
  if (!data || data.length === 0) {
    throw new Error("Esta solicitud ya fue resuelta por otra persona. Actualiza la página.")
  }
  await borrarSolicitudResuelta(supabase, "equipo", solicitudId)
}

export async function eliminarInsumoApu(itemApuId: string) {
  const supabase = await createClient()
  const { error } = await supabase.from("item_apu").delete().eq("id", itemApuId)

  if (error) {
    // 23503 = hay requisiciones apuntando a esta línea del APU (FK). Antes se
    // mostraba el error crudo de Postgres.
    if (error.code === "23503") {
      throw new Error(
        "No se puede quitar este insumo del APU: ya tiene requisiciones. Si ya no se necesita, ajusta su cantidad o cancela las requisiciones primero."
      )
    }
    throw new Error(error.message)
  }
}

// Cantidad de una línea del APU desde el editor: insumos, equipo y "No aplica"
// (las líneas cuyo valor usa la cantidad). En un insumo es la cantidad SIN
// desperdicio: _item_apu_desperdicio le suma el % de la línea. La RLS exige
// editar_presupuestos en un proyecto que la persona ve (si no, 0 filas).
export async function actualizarCantidadItemApu(itemApuId: string, nuevaCantidad: number) {
  if (!Number.isFinite(nuevaCantidad) || nuevaCantidad <= 0) {
    throw new Error("La cantidad tiene que ser un número mayor que cero.")
  }
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("item_apu")
    .update({ cantidad: Math.round(nuevaCantidad * 10000) / 10000 })
    .eq("id", itemApuId)
    .is("mano_obra_categoria_id", null)
    .is("transporte_precio_id", null)
    .is("porcentaje_mano_obra", null)
    .is("concepto_fijo", null)
    .select("id")

  if (error) {
    throw new Error(error.message)
  }
  if (!data || data.length === 0) {
    throw new Error(
      "No se pudo cambiar la cantidad: no tienes permiso para editar este presupuesto o la cantidad de esta línea no cuenta en el valor (mano de obra, transporte o herramienta menor)."
    )
  }
}

export async function actualizarRendimientoItemApu(
  itemApuId: string,
  nuevoRendimiento: number
) {
  const supabase = await createClient()
  const { error } = await supabase
    .from("item_apu")
    .update({ rendimiento: nuevoRendimiento })
    .eq("id", itemApuId)

  if (error) {
    throw new Error(error.message)
  }
}

export type ValorRecalculado = { valorUnitario: number; valorTotal: number | null }

export async function recalcularValorItemDesdeApu(
  presupuestoItemId: string
): Promise<ValorRecalculado> {
  const supabase = await createClient()

  const { data: item, error: errorItem } = await supabase
    .from("presupuesto_items")
    .select("apu_id")
    .eq("id", presupuestoItemId)
    .single()

  if (errorItem) {
    throw new Error(errorItem.message)
  }

  if (!item.apu_id) {
    return { valorUnitario: 0, valorTotal: null }
  }

  const { error: errorRpc } = await supabase.rpc("recalcular_valor_apu", {
    p_apu_id: item.apu_id,
  })

  if (errorRpc) {
    throw new Error(errorRpc.message)
  }

  const { data: actualizado, error: errorLectura } = await supabase
    .from("presupuesto_items")
    .select("valor_unitario, valor_total")
    .eq("id", presupuestoItemId)
    .single()

  if (errorLectura) {
    throw new Error(errorLectura.message)
  }

  return {
    valorUnitario: actualizado.valor_unitario ?? 0,
    valorTotal: actualizado.valor_total,
  }
}

// Versión en lote de recalcularValorItemDesdeApu, para cuando se guardan
// muchos ítems con APU de una vez (handleGuardar en page.tsx). Antes eso
// era un loop secuencial desde el cliente: 1 server action + 3 round-trips
// por ítem. Acá: 1 SELECT de apu_id por tanda de ids, 1 RPC
// recalcular_valor_apus por tanda de hasta 200 APUs (una sola consulta
// agrupada + un solo UPDATE en la base, ver migración
// 20261005000000_rendimiento_funciones.sql), y 1 SELECT final de valores.
// Una tanda que falla no tumba al resto: sus ítems quedan fuera de
// `valores` y se reportan en `fallidos`.
export async function recalcularValoresItemsDesdeApu(presupuestoItemIds: string[]): Promise<{
  valores: Record<string, ValorRecalculado>
  fallidos: string[]
}> {
  if (presupuestoItemIds.length === 0) return { valores: {}, fallidos: [] }

  const supabase = await createClient()
  const TAMANO_LOTE = 200

  const items = await seleccionarEnLotesPorIds(presupuestoItemIds, TAMANO_LOTE, async (lote) => {
    const { data, error } = await supabase
      .from("presupuesto_items")
      .select("id, apu_id")
      .in("id", lote)
    if (error) throw new Error(error.message)
    return data ?? []
  })

  const apuIdsUnicos = Array.from(new Set(items.map((i) => i.apu_id).filter((id): id is string => !!id)))

  const apusFallidos = new Set<string>()
  for (let i = 0; i < apuIdsUnicos.length; i += TAMANO_LOTE) {
    const lote = apuIdsUnicos.slice(i, i + TAMANO_LOTE)
    const { error } = await supabase.rpc("recalcular_valor_apus", { p_apu_ids: lote })
    if (error) {
      console.error(`No se pudo recalcular una tanda de ${lote.length} APU:`, error.message)
      for (const apuId of lote) apusFallidos.add(apuId)
    }
  }

  const fallidos = items.filter((i) => i.apu_id && apusFallidos.has(i.apu_id)).map((i) => i.id)
  const idsALeer = items.filter((i) => !apusFallidos.has(i.apu_id ?? "")).map((i) => i.id)

  const actualizados = await seleccionarEnLotesPorIds(idsALeer, TAMANO_LOTE, async (lote) => {
    const { data, error } = await supabase
      .from("presupuesto_items")
      .select("id, apu_id, valor_unitario, valor_total")
      .in("id", lote)
    if (error) throw new Error(error.message)
    return data ?? []
  })

  const valores: Record<string, ValorRecalculado> = {}
  for (const fila of actualizados) {
    // mismo criterio que recalcularValorItemDesdeApu: sin APU -> 0 / null
    valores[fila.id] = fila.apu_id
      ? { valorUnitario: fila.valor_unitario ?? 0, valorTotal: fila.valor_total }
      : { valorUnitario: 0, valorTotal: null }
  }

  return { valores, fallidos }
}
// Recalcula en lote y NUNCA lanza: para los flujos que antes hacían
// try/catch por ítem y seguían (import, solicitudes en lote). Los ítems que
// fallen quedan con su valor anterior y se registran en consola.
async function recalcularEnLoteSinFallar(presupuestoItemIds: string[]) {
  try {
    const { fallidos } = await recalcularValoresItemsDesdeApu(presupuestoItemIds)
    if (fallidos.length > 0) console.error(`No se pudo recalcular el valor de ${fallidos.length} ítem(s):`, fallidos)
  } catch (e) {
    console.error("No se pudo recalcular el valor de los ítems:", e)
  }
}

// ---------------------------------------------------------------------------
// Import de APU desde Excel (hoja "APU" de la plantilla) -- agregar esto al
// final de actions.ts. NO se reimplementa nada que ya exista: reusa
// crearApuParaItem, agregarInsumoApu, crearSolicitudInsumo y
// recalcularValorItemDesdeApu tal cual están arriba.
//
// IMPORTANTE (decisión de negocio, no técnica): este flujo YA NO
// recomienda APUs completos de otros ítems/proyectos. Se decidió que un
// APU "parecido" puede ser engañoso -- dos ítems con descripción casi
// idéntica pueden necesitar insumos de marca/especificación distinta
// según la entidad (ej. un "bombillo" puede exigir una marca puntual en
// un contrato y otra en otro). Por eso TODO se arma por matching de
// INSUMO individual contra el maestro, ítem por ítem, sin atajos de
// "copiar un APU entero".
//
// Flujo:
//   1. matchearInsumosApuImport -- dedup + matching en lote de TODAS las
//      líneas de insumo de TODOS los ítems del Excel (no hay paso previo
//      de "¿hay un ítem parecido?").
//   2. El usuario revisa/aprueba los matches ambiguos.
//   3. Guardar: para cada ítem, crearApuParaItem + agregarInsumoApu por
//      línea (o crearSolicitudInsumo si no matcheó) +
//      recalcularValorItemDesdeApu -- desde el CLIENTE (page.tsx), sin
//      una mega-función "confirmarImportApu" que reimplemente inserts.
// ---------------------------------------------------------------------------

// LineaApuExcelInput, BloqueApuInput, ResolucionInsumo viven en
// lib/apu-import-types.ts (importados arriba) -- NO se declaran acá para
// que los archivos de cliente puedan importarlos sin arrastrar este
// archivo (y next/headers) a su bundle.

/**
 * Procesa `items` con concurrencia LIMITADA (máximo `tamanoLote` promesas
 * en vuelo a la vez) en vez de lanzar Promise.all sobre TODO de una.
 *
 * Por qué hace falta: con presupuestos grandes (600+ ítems, miles de
 * líneas de insumo), Promise.all sin límite agota el pool de conexiones
 * de Supabase de un solo golpe -- pasó en producción con un presupuesto
 * real ("Timed out acquiring connection from connection pool"), y cuando
 * eso pasa toda la función se cae, dejando cientos de líneas sin resolver
 * sin que el usuario se entere hasta guardar.
 */
async function procesarEnLotes<T, R>(
  items: T[],
  tamanoLote: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const resultados: R[] = []
  for (let i = 0; i < items.length; i += tamanoLote) {
    const lote = items.slice(i, i + tamanoLote)
    const resultadosLote = await Promise.all(lote.map(fn))
    resultados.push(...resultadosLote)
  }
  return resultados
}

/**
 * Para queries con `.in("columna", ids)` donde `ids` puede tener cientos
 * de valores (presupuestos grandes) -- un solo .in() con todo genera una
 * URL demasiado larga y Supabase la rechaza con "Bad Request" (pasó de
 * verdad con 712 ids). Corre la query en tandas SECUENCIALES (no en
 * paralelo como procesarEnLotes -- acá cada tanda ya es una sola query,
 * no hace falta paralelizar) y junta los resultados.
 */
async function seleccionarEnLotesPorIds<T>(
  ids: string[],
  tamanoLote: number,
  fn: (loteIds: string[]) => Promise<T[]>
): Promise<T[]> {
  // Hasta 4 tandas a la vez (antes una tras otra): con 700 ítems eran 4
  // idas seguidas a la base por cada consulta.
  const porLote = await procesarEnLotes(trocear(ids, tamanoLote), 4, fn)
  return porLote.flat()
}

const UMBRAL_AUTO_MATCH = 80 // 0-100, sobre el score de buscarInsumosSimilares

// "Herramienta menor X% M.O." NO es un insumo de catálogo -- es un cargo
// calculado como X% del subtotal de MANO DE OBRA del mismo APU (ya
// confirmado con la math real: 1.22 × $7.026 = $8.572, y $85.721 (mano
// de obra) × 10% = $8.572 -- exacto). Se detecta por texto, se extrae el
// porcentaje, y se guarda en item_apu.porcentaje_mano_obra -- la
// columna y el cálculo en recalcular_valor_apu YA estaban en la base
// antes de este cambio de código, solo faltaba que el import supiera
// reconocer la línea y usarla en vez de buscarla como insumo.
const REGEX_HERRAMIENTA_MENOR = /herramienta\s*menor/i
const REGEX_PORCENTAJE = /(\d+(?:[.,]\d+)?)\s*%/

function extraerPorcentajeHerramientaMenor(descripcion: string): number | null {
  if (!REGEX_HERRAMIENTA_MENOR.test(descripcion)) return null
  const match = descripcion.match(REGEX_PORCENTAJE)
  if (match) {
    const numero = parseFloat(match[1].replace(",", "."))
    if (!Number.isNaN(numero)) return numero
  }
  // "Herramienta menor" casi siempre es 10% en obras colombianas -- si
  // el texto no trae el número explícito (raro, pero pasa con typos del
  // Excel original), se asume 10 en vez de tratarla como un insumo
  // desconocido.
  return 10
}

/**
 * Dedup + matching en lote de TODAS las líneas de insumo de TODOS los
 * ítems del Excel -- ya no hay paso previo de "¿está en auto-escaneo?",
 * cada ítem con bloque de APU pasa por acá directo. Reusa
 * buscarInsumosSimilares (arriba) -- el motor de similitud real, no uno
 * nuevo.
 *
 * El Tipo del Excel (INSUMO/MO/EQUIPO/TRANSPORTE) YA NO se usa como
 * filtro de categoría -- se decidió que pesa demasiado (un Tipo mal
 * puesto en el Excel, o un insumo mal categorizado en el maestro,
 * dejaba la búsqueda sin candidatos). Se busca siempre en todo el
 * maestro por texto solamente.
 *
 * El dedup importa: la misma descripción de insumo puede repetirse en
 * decenas de ítems (ej. "Herramienta menor" en un capítulo típico
 * aparece 60+ veces) -- sin deduplicar, se llamaría a
 * buscarInsumosSimilares una vez POR LÍNEA, no una vez por descripción
 * única, multiplicando queries sin necesidad.
 *
 * Corre en lotes de 15 descripciones únicas a la vez (ver
 * procesarEnLotes) -- con presupuestos grandes puede haber miles de
 * descripciones únicas, y lanzarlas todas de una agota el pool de
 * conexiones (esto pasó de verdad, ver el comentario en procesarEnLotes).
 */
export async function matchearInsumosApuImport(
  bloques: BloqueApuInput[]
): Promise<ResolucionInsumo[]> {
  const unicas = new Map<string, string>() // clave normalizada -> descripción original
  for (const bloque of bloques) {
    for (const linea of bloque.lineas) {
      // Mano de obra NO pasa por acá -- se busca aparte, contra
      // mano_obra_categorias, usando el nombre del ÍTEM (no el texto de
      // esta línea) -- ver matchearManoDeObraApuImport más abajo.
      if (linea.tipo === "MO") continue
      // Equipo TAMPOCO -- se busca aparte, contra equipo_categorias (ver
      // matchearEquipoApuImport más abajo). Antes matcheaba acá como
      // cualquier material -- se sacó a propósito (decisión de negocio).
      if (linea.tipo === "EQUIPO") continue
      // Transporte TAMPOCO -- no tiene catálogo ni matching de ningún
      // tipo, se resuelve por Excel (ver obtenerPendientesTransporte /
      // importarPreciosTransporte más abajo). Antes matcheaba acá como
      // cualquier material -- mismo error que tenía Equipo.
      if (linea.tipo === "TRANSPORTE") continue
      // "Herramienta menor X%" tampoco -- no es un insumo, es un cargo
      // calculado como % de la mano de obra del mismo ítem (ver
      // extraerPorcentajeHerramientaMenor arriba). Buscarla en el
      // maestro no tiene sentido y podría auto-matchear mal contra un
      // insumo real que se llame parecido.
      if (extraerPorcentajeHerramientaMenor(linea.descripcion) !== null) continue
      const clave = linea.descripcion.trim().toLowerCase()
      if (!unicas.has(clave)) {
        unicas.set(clave, linea.descripcion)
      }
    }
  }

  const originales = Array.from(unicas.values())
  const candidatosPorDescripcion = await candidatosInsumoPorTerminos(originales)

  return originales.map((original, i) => {
    const candidatos = candidatosPorDescripcion[i]

    const mejor = candidatos[0]
    const tienePlaceholder =
      !!mejor && (mejor.vr_unitario == null || PRECIOS_PLACEHOLDER.includes(mejor.vr_unitario))
    const score = mejor ? Math.round(mejor.similitud * 100) : 0
    const esAutoMatch = !!mejor && score >= UMBRAL_AUTO_MATCH && !tienePlaceholder

    return {
      descripcionOriginal: original,
      estado: esAutoMatch ? "auto_match" : "requiere_revision",
      insumoIdAsignado: esAutoMatch ? mejor!.id : null,
      candidatosSugeridos: candidatos,
      precioPlaceholder: tienePlaceholder,
    }
  })
}

/**
 * Candidatos del maestro para varias descripciones, con el ranking y el
 * umbral (0.3) del import y el precio efectivo de cada uno. Lo usan el
 * import y "Enviar a aprobación los insumos sin sugerencias".
 *
 * Antes: buscarInsumosSimilares por cada descripción única = 2 viajes a
 * la base por descripción (candidatos + precios). Ahora: candidatos de 50
 * descripciones por llamada (buscar_insumos_candidatos_lote) y UNA pasada
 * de precios para todos los candidatos elegidos. 800 descripciones:
 * ~1.600 viajes -> ~16 + 2.
 */
async function candidatosInsumoPorTerminos(originales: string[]): Promise<InsumoSimilar[][]> {
  const candidatosPorIndice: InsumoSimilar[][] = originales.map(() => [])
  const TERMINOS_POR_LLAMADA = 50
  const tandas: { inicio: number; terminos: string[] }[] = []
  for (let i = 0; i < originales.length; i += TERMINOS_POR_LLAMADA) {
    tandas.push({ inicio: i, terminos: originales.slice(i, i + TERMINOS_POR_LLAMADA) })
  }
  const supabase = await createClient()
  await procesarEnLotes(tandas, 4, async ({ inicio, terminos }) => {
    const { data, error } = await supabase.rpc("buscar_insumos_candidatos_lote", {
      p_terminos: terminos.map((t) => t.trim()),
      p_limite: 50,
    })
    if (error) throw new Error(error.message)
    for (const fila of (data ?? []) as { idx: number; candidatos: any[] }[]) {
      const termino = terminos[fila.idx - 1]
      // mismo corte que buscarInsumosSimilares: términos de menos de 2 letras no buscan
      if (!termino || termino.trim().length < 2) continue
      // `distancia` es solo para ordenar en SQL; no debe terminar guardada en
      // apu_import_revision.candidatos.
      const filas = fila.candidatos.map((c) => {
        const copia = { ...c }
        delete copia.distancia
        return copia
      })
      candidatosPorIndice[inicio + fila.idx - 1] = puntuarCandidatosInsumo(termino, filas, 0.3)
    }
  })

  const conPrecio = await conPreciosEfectivos(candidatosPorIndice.flat())
  const precioPorId = new Map(conPrecio.map((c) => [c.id, c.vr_unitario]))

  return candidatosPorIndice.map((lista) =>
    lista.map((c) => ({ ...c, vr_unitario: precioPorId.get(c.id) ?? c.vr_unitario }))
  )
}

/**
 * Matching de mano de obra -- UNA búsqueda por ÍTEM (no por línea, no
 * por descripción única de línea) -- decisión de negocio: la mano de
 * obra se subcontrata por actividad, así que lo que importa es qué
 * ACTIVIDAD es el ítem completo, no el texto de "Cuadrilla AA-4". NUNCA
 * hay auto_match acá -- toda línea de mano de obra queda pendiente de
 * que el ingeniero confirme la categoría, sin excepción.
 */
export async function matchearManoDeObraApuImport(
  bloques: BloqueApuInput[]
): Promise<ResolucionManoObra[]> {
  const bloquesConManoObra = bloques.filter((b) => b.lineas.some((l) => l.tipo === "MO"))

  if (bloquesConManoObra.length === 0) return []

  // El catálogo es chico (~264 categorías): se trae UNA vez y se compara en
  // memoria. Antes era un RPC por ítem (~400 en el Malecón, ~100 s).
  const supabase = await createClient()
  const catalogo = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("mano_obra_categorias")
      .select("id, grupo, categoria, unidad, valor_unitario")
      .order("id")
      .range(desde, hasta)
  )

  return bloquesConManoObra.map((bloque) => ({
    codigoItem: bloque.codigoItem,
    candidatosSugeridos: rankearManoObra(bloque.nombreItem, catalogo),
  }))
}

/**
 * Matching de equipo -- por DESCRIPCIÓN ÚNICA DE LÍNEA (como insumos),
 * no por ítem (como mano de obra) -- ver nota de diseño en
 * ResolucionEquipo en lib/apu-import-types.ts. Auto-match SÍ permitido,
 * con el mismo umbral que insumos (UMBRAL_AUTO_MATCH). Excluye
 * "Herramienta menor X%" -- comparte tipo "EQUIPO" en el Excel de
 * origen pero es un cargo calculado, no una máquina real (mismo
 * criterio que ya usa matchearInsumosApuImport).
 */
// "Volqueta" viene tipeada como EQUIPO en el Excel de origen (así la
// cargan los ingenieros al armar el APU), pero conceptualmente es
// transporte -- se cobra por distancia/viaje, no por hora de máquina
// como el resto del catálogo de equipo. Decisión de negocio: se
// reclasifica a tipo "TRANSPORTE" ANTES de que corra cualquier
// matching (ver reclasificarVolquetaComoTransporte más abajo) -- así
// cae sola en el mismo pipeline de transporte que ya existe
// (apu_import_revision con tipo "TRANSPORTE", pendiente hasta que se
// suba el Excel con el precio -- ver obtenerPendientesTransporte) en
// vez de necesitar un mecanismo aparte. matchearEquipoApuImport ni se
// entera: para cuando corre, estas líneas ya no tienen tipo "EQUIPO".
const RE_VOLQUETA = /volquet/i

// Devuelve una copia de `bloques` con las líneas de "Volqueta"
// reclasificadas de tipo "EQUIPO" a "TRANSPORTE". NO muta el array
// original -- page.tsx reusa `bloques` para el botón de "reintentar"
// (bloquesParaReintentar) si algo falla a mitad de import, así que
// mutar in-place podría hacer que un reintento ya no reconozca esas
// líneas como las mismas.
function reclasificarVolquetaComoTransporte(bloques: BloqueApuInput[]): BloqueApuInput[] {
  return bloques.map((bloque) => ({
    ...bloque,
    lineas: bloque.lineas.map((linea) =>
      linea.tipo === "EQUIPO" && RE_VOLQUETA.test(linea.descripcion)
        ? { ...linea, tipo: "TRANSPORTE" as const }
        : linea
    ),
  }))
}

export async function matchearEquipoApuImport(bloques: BloqueApuInput[]): Promise<ResolucionEquipo[]> {
  const unicas = new Map<string, string>()
  for (const bloque of bloques) {
    for (const linea of bloque.lineas) {
      if (linea.tipo !== "EQUIPO") continue
      if (extraerPorcentajeHerramientaMenor(linea.descripcion) !== null) continue
      const clave = linea.descripcion.trim().toLowerCase()
      if (!unicas.has(clave)) {
        unicas.set(clave, linea.descripcion)
      }
    }
  }

  return procesarEnLotes(Array.from(unicas.values()), 15, async (original) => {
    const candidatos = await buscarEquipoSimilares(original, 0.3)

    const mejor = candidatos[0]
    const tienePlaceholder = !!mejor && mejor.valorUnitario == null
    const score = mejor ? Math.round(mejor.similitud * 100) : 0
    const esAutoMatch = !!mejor && score >= UMBRAL_AUTO_MATCH && !tienePlaceholder

    return {
      descripcionOriginal: original,
      estado: esAutoMatch ? "auto_match" : "requiere_revision",
      equipoIdAsignado: esAutoMatch ? mejor!.id : null,
      candidatosSugeridos: candidatos,
      precioPlaceholder: tienePlaceholder,
    }
  })
}

// ---------------------------------------------------------------------------
// Guardado inmediato + revisión en pestaña aparte (decisión de negocio:
// ver conversación de diseño). En vez de esperar a que el usuario
// resuelva TODO antes de guardar nada, ahora:
//   1. Se guarda el presupuesto/ítems/APU de una vez, con lo que ya
//      matcheó automático agregado real a item_apu.
//   2. Lo ambiguo NO se agrega a item_apu todavía -- queda registrado en
//      apu_import_revision (estado 'pendiente'), agrupado por
//      lote_import_id, para resolverlo después en una pestaña aparte.
//   3. La tabla del presupuesto pinta de rojo/amarillo los ítems con
//      algo pendiente (ver obtenerItemsConPendientes) -- verde/"LISTO
//      PARA GUARDAR" cuando no les falta nada.
// ---------------------------------------------------------------------------

export type ResultadoGuardarImportApu = {
  loteImportId: string
  itemsConApu: number
  lineasAutoMatch: number
  lineasPendientes: number
}

/**
 * Hace el matching Y guarda todo de una vez, en UNA sola llamada de
 * servidor -- antes eran dos llamadas separadas (matchearInsumosApuImport
 * en el cliente, después guardarImportApuConRevision con el resultado
 * de esa), y eso obligaba a mandar los CANDIDATOS de cada línea (hasta 6
 * por línea, con descripción/precio/similitud) de vuelta al servidor
 * dentro del body de la segunda llamada. Con presupuestos grandes (700+
 * ítems) eso pasaba el límite de 1 MB que Next.js le pone al body de un
 * Server Action ("Body exceeded 1 MB limit"), y tronaba a mitad de
 * guardado. Acá el matching corre y se consume del lado del servidor sin
 * que los candidatos vuelvan a pisar el navegador -- lo único que sube
 * es `bloques` (código/tipo/unidad/cantidad, sin candidatos) y lo único
 * que baja es el resumen (`ResultadoGuardarImportApu`), liviano siempre
 * sin importar el tamaño del presupuesto.
 *
 * `loteImportId` lo genera el CLIENTE (page.tsx) -- así puede abrir la
 * pestaña/diálogo de revisión apuntando a ese id desde el principio.
 * `presupuestoItemIdPorCodigo` lo arma el cliente después de guardar los
 * ítems (AñadirItemPresuouesto) -- ya tiene los ids reales.
 */
export async function matchearYGuardarImportApu(
  loteImportId: string,
  presupuestoItemIdPorCodigo: Record<string, string>,
  bloquesOriginales: BloqueApuInput[]
): Promise<ResultadoGuardarImportApu> {
  // Reclasifica "Volqueta" (EQUIPO -> TRANSPORTE) antes de que arranque
  // cualquier matching -- ver reclasificarVolquetaComoTransporte arriba.
  const bloques = reclasificarVolquetaComoTransporte(bloquesOriginales)
  const [resoluciones, resolucionesManoObra, resolucionesEquipo] = await Promise.all([
    matchearInsumosApuImport(bloques),
    matchearManoDeObraApuImport(bloques),
    matchearEquipoApuImport(bloques),
  ])
  const bloquesConResolucion = combinarBloquesConResoluciones(
    bloques,
    resoluciones,
    resolucionesManoObra,
    resolucionesEquipo
  )
  return guardarImportApuConRevision(loteImportId, presupuestoItemIdPorCodigo, bloquesConResolucion)
}

/**
 * Guarda el APU de cada bloque de una vez -- reusa crearApuParaItem y
 * agregarInsumoApu (arriba) para lo que sí matcheó, y registra en
 * apu_import_revision TODA línea (auto_match y pendiente) para que el
 * diálogo de revisión pueda mostrar y editar ambas, no solo lo ambiguo.
 * Uso interno (ver matchearYGuardarImportApu arriba) -- ya no se llama
 * directo desde el cliente porque `bloques` acá SÍ trae los candidatos
 * completos, y ese es justo el payload que no queremos que cruce la red
 * dos veces.
 */
async function guardarImportApuConRevision(
  loteImportId: string,
  presupuestoItemIdPorCodigo: Record<string, string>,
  bloques: BloqueConResolucion[]
): Promise<ResultadoGuardarImportApu> {
  const supabase = await createClient()

  const bloquesValidos = bloques.filter((b) => {
    const existe = !!presupuestoItemIdPorCodigo[b.codigoItem]
    if (!existe) console.error(`Falta el id guardado del ítem "${b.codigoItem}" -- se omite su APU.`)
    return existe
  })

  if (bloquesValidos.length === 0) {
    return { loteImportId, itemsConApu: 0, lineasAutoMatch: 0, lineasPendientes: 0 }
  }

  // ---- 1. Crear TODOS los apu de una sola vez (1 insert, no 1 por ítem) ----
  const apuRows = bloquesValidos.map((b) => ({ codigo: b.codigoItem, descripcion: b.nombreItem }))
  const { data: apusCreados, error: errorApus } = await supabase.from("apu").insert(apuRows).select("id")
  if (errorApus) throw new Error(errorApus.message)
  if (!apusCreados || apusCreados.length !== bloquesValidos.length) {
    throw new Error("No se crearon todos los APU esperados en el insert masivo.")
  }

  // El RETURNING de un solo INSERT multi-fila respeta el orden de los
  // VALUES insertados -- se puede hacer zip por índice con confianza,
  // sin tener que volver a consultar por código.
  const apuIdPorCodigoItem = new Map<string, string>()
  bloquesValidos.forEach((b, i) => apuIdPorCodigoItem.set(b.codigoItem, apusCreados[i].id))

  // ---- 2. Vincular apu_id -> presupuesto_items, TODO de una sola llamada (RPC) ----
  const vinculos = bloquesValidos.map((b) => ({
    item_id: presupuestoItemIdPorCodigo[b.codigoItem],
    apu_id: apuIdPorCodigoItem.get(b.codigoItem),
  }))
  const { error: errorVinculo } = await supabase.rpc("vincular_apus_masivo", { vinculos })
  if (errorVinculo) throw new Error(errorVinculo.message)

  // ---- 2b. Cuántas líneas trae cada APU en el Excel (para avisar si el APU
  // guardado termina con más o menos). Una consulta por cantidad distinta de
  // líneas, no una por ítem.
  const itemsPorNumeroLineas = new Map<number, string[]>()
  for (const b of bloquesValidos) {
    const ids = itemsPorNumeroLineas.get(b.lineas.length) ?? []
    ids.push(presupuestoItemIdPorCodigo[b.codigoItem])
    itemsPorNumeroLineas.set(b.lineas.length, ids)
  }
  for (const [numero, ids] of itemsPorNumeroLineas) {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await supabase
        .from("presupuesto_items")
        .update({ lineas_apu_oficial: numero })
        .in("id", ids.slice(i, i + 200))
      if (error) throw new Error(error.message)
    }
  }

  // ---- 3. Insertar TODAS las líneas auto_match de una sola vez ----
  type LineaCandidata = {
    apuId: string
    insumoId: string
    cantidad: number
    unidad: string | null
  }
  const candidatasAutoMatch: LineaCandidata[] = []
  for (const b of bloquesValidos) {
    const apuId = apuIdPorCodigoItem.get(b.codigoItem)!
    for (const linea of b.lineas) {
      if (linea.estado === "auto_match" && linea.insumoIdAsignado) {
        candidatasAutoMatch.push({
          apuId,
          insumoId: linea.insumoIdAsignado,
          cantidad: linea.cantidad,
          unidad: linea.unidad ?? null,
        })
      }
    }
  }

  // precio EFECTIVO (promedio de compra dinámico, o vr_unitario si el
  // insumo no tiene historial -- ver precios_efectivos_insumos) + tipo
  // real (de maestro_insumos, NO del Excel -- mismo criterio que ya
  // usaba agregarInsumoApu) de todos los insumos candidatos, en tandas
  // de 200 -- ver seleccionarEnLotesPorIds.
  const insumoIdsUnicos = Array.from(new Set(candidatasAutoMatch.map((c) => c.insumoId)))
  const infoInsumoPorId = new Map<string, { precio_efectivo: number | null; tipo: string | null }>()

  for (let i = 0; i < insumoIdsUnicos.length; i += 200) {
    const lote = insumoIdsUnicos.slice(i, i + 200)
    const { data, error } = await supabase.rpc("precios_presupuesto_insumos", { p_insumo_ids: lote })
    if (error) throw new Error(error.message)
    for (const row of data ?? [])
      infoInsumoPorId.set(row.insumo_id, { precio_efectivo: row.precio_efectivo, tipo: row.tipo })
  }

  const clave = (apuId: string, insumoId: string) => `${apuId}::${insumoId}`
  const candidatasValidas: (LineaCandidata & {
    tipoReal: string | null
    precioEfectivo: number
    unidadGuardada: string | null
    factor: number
  })[] = []
  // Estas líneas caen a "pendiente" en vez de auto_match: insumo sin precio
  // real, o unidad del Excel que no cuadra con el insumo (kg contra un
  // insumo que se vende por unidad y no tiene presentación).
  const clavesConPrecioPlaceholder = new Set<string>()
  const presentacionPorInsumo = await presentacionesInsumos(insumoIdsUnicos)

  for (const c of candidatasAutoMatch) {
    const info = infoInsumoPorId.get(c.insumoId)
    const tienePlaceholder =
      !info || info.precio_efectivo == null || PRECIOS_PLACEHOLDER.includes(info.precio_efectivo)
    const presentacion = presentacionPorInsumo.get(c.insumoId)
    const comp = presentacion ? compararUnidad(c.unidad, presentacion) : null
    if (tienePlaceholder || !presentacion || !comp || comp.estado === "distinta") {
      clavesConPrecioPlaceholder.add(clave(c.apuId, c.insumoId))
      continue
    }
    candidatasValidas.push({
      ...c,
      tipoReal: info!.tipo,
      precioEfectivo: info!.precio_efectivo!,
      unidadGuardada: comp.estado === "conversion" ? presentacion.unidad_uso : presentacion.u_m,
      factor: comp.factor,
    })
  }

  // Insert masivo de item_apu, en tandas de 500 filas (margen prudente
  // de tamaño de payload) -- con .select() se traen los ids insertados
  // DE UNA, sin necesitar un select aparte por línea después (así era
  // antes: 1 insert + 1 select POR LÍNEA). precio_unitario_congelado se
  // fija acá, al momento de crear la línea -- mismo criterio que
  // agregarInsumoApu (ver migración congelar_precio_insumo_en_item_apu).
  const itemApuIdPorClave = new Map<string, string>()
  const TAMANO_LOTE_ITEM_APU = 500

  for (let i = 0; i < candidatasValidas.length; i += TAMANO_LOTE_ITEM_APU) {
    const lote = candidatasValidas.slice(i, i + TAMANO_LOTE_ITEM_APU)
    const filas = lote.map((c) => ({
      apu_id: c.apuId,
      insumo_id: c.insumoId,
      cantidad: c.cantidad,
      rendimiento: 1,
      tipo: c.tipoReal,
      unidad: c.unidadGuardada,
      factor_unidad: c.factor,
      precio_unitario_congelado: c.precioEfectivo / c.factor,
    }))
    const { data: insertadas, error } = await supabase
      .from("item_apu")
      .insert(filas)
      .select("id, apu_id, insumo_id")
    if (error) throw new Error(error.message)
    for (const fila of insertadas ?? []) {
      itemApuIdPorClave.set(clave(fila.apu_id, fila.insumo_id), fila.id)
    }
  }

  // ---- 3c. Insertar TODAS las líneas de EQUIPO auto_match de una vez ----
  // Mismo patrón que el bloque 3 de arriba (insumos), pero contra
  // equipo_categorias. Antes las líneas tipo "EQUIPO" pasaban por el
  // bloque 3 como si fueran insumos -- ahora tienen su propio catálogo.
  type LineaCandidataEquipo = { apuId: string; equipoId: string; cantidad: number; rendimiento: number }
  const candidatasEquipoAutoMatch: LineaCandidataEquipo[] = []
  for (const b of bloquesValidos) {
    const apuId = apuIdPorCodigoItem.get(b.codigoItem)!
    for (const linea of b.lineas) {
      if (linea.tipo === "EQUIPO" && linea.estado === "auto_match" && linea.equipoIdAsignado) {
        candidatasEquipoAutoMatch.push({
          apuId,
          equipoId: linea.equipoIdAsignado,
          cantidad: linea.cantidad,
          rendimiento: linea.rendimiento ?? 1,
        })
      }
    }
  }

  const equipoIdsUnicos = Array.from(new Set(candidatasEquipoAutoMatch.map((c) => c.equipoId)))
  const infoEquipoPorId = new Map<string, { valor_unitario: number | null }>()

  for (let i = 0; i < equipoIdsUnicos.length; i += 200) {
    const lote = equipoIdsUnicos.slice(i, i + 200)
    const { data, error } = await supabase.from("equipo_categorias").select("id, valor_unitario").in("id", lote)
    if (error) throw new Error(error.message)
    for (const row of data ?? []) infoEquipoPorId.set(row.id, { valor_unitario: row.valor_unitario })
  }

  const claveEquipo = (apuId: string, equipoId: string) => `${apuId}::${equipoId}`
  const candidatasEquipoValidas: LineaCandidataEquipo[] = []
  // Catálogo nuevo, sin datos todavía -- cualquier categoría sin
  // valor_unitario cae a "pendiente" en vez de auto_match (no hay
  // convención de "precio placeholder" acá como con insumos, solo null).
  const clavesEquipoConPrecioPlaceholder = new Set<string>()

  for (const c of candidatasEquipoAutoMatch) {
    const info = infoEquipoPorId.get(c.equipoId)
    if (!info || info.valor_unitario == null) {
      clavesEquipoConPrecioPlaceholder.add(claveEquipo(c.apuId, c.equipoId))
      continue
    }
    candidatasEquipoValidas.push(c)
  }

  const itemApuIdPorClaveEquipo = new Map<string, string>()
  for (let i = 0; i < candidatasEquipoValidas.length; i += TAMANO_LOTE_ITEM_APU) {
    const lote = candidatasEquipoValidas.slice(i, i + TAMANO_LOTE_ITEM_APU)
    const filas = lote.map((c) => ({
      apu_id: c.apuId,
      equipo_categoria_id: c.equipoId,
      cantidad: c.cantidad,
      rendimiento: c.rendimiento,
      tipo: "EQUIPO",
    }))
    const { data: insertadas, error } = await supabase
      .from("item_apu")
      .insert(filas)
      .select("id, apu_id, equipo_categoria_id")
    if (error) throw new Error(error.message)
    for (const fila of insertadas ?? []) {
      itemApuIdPorClaveEquipo.set(claveEquipo(fila.apu_id, fila.equipo_categoria_id), fila.id)
    }
  }

  // ---- 3b. Insertar TODAS las líneas de "Herramienta menor X%" de una vez ----
  // Nunca necesitan revisión -- no son insumo ni mano de obra, son un
  // cargo calculado (ver extraerPorcentajeHerramientaMenor arriba). Se
  // guardan igual que un auto_match, directo a item_apu, sin pasar por
  // apu_import_revision como pendientes.
  type LineaHerramientaMenor = { apuId: string; porcentaje: number; cantidad: number }
  const candidatasHerramientaMenor: LineaHerramientaMenor[] = []
  for (const b of bloquesValidos) {
    const apuId = apuIdPorCodigoItem.get(b.codigoItem)!
    for (const linea of b.lineas) {
      const porcentaje = extraerPorcentajeHerramientaMenor(linea.descripcion)
      if (porcentaje !== null) {
        candidatasHerramientaMenor.push({ apuId, porcentaje, cantidad: linea.cantidad })
      }
    }
  }

  // Un solo INSERT multi-fila -- el RETURNING respeta el orden de los
  // VALUES (misma garantía que se usó arriba para el insert de `apu`),
  // así que se puede hacer zip por índice sin tener que inventar una
  // clave de búsqueda (acá no hay insumo_id/mano_obra_categoria_id que
  // sirva de clave, a diferencia de las otras dos tandas de arriba).
  const itemApuIdsHerramientaMenor: string[] = []
  const TAMANO_LOTE_HERRAMIENTA_MENOR = 500
  for (let i = 0; i < candidatasHerramientaMenor.length; i += TAMANO_LOTE_HERRAMIENTA_MENOR) {
    const lote = candidatasHerramientaMenor.slice(i, i + TAMANO_LOTE_HERRAMIENTA_MENOR)
    const filas = lote.map((c) => ({
      apu_id: c.apuId,
      cantidad: c.cantidad,
      rendimiento: 1,
      porcentaje_mano_obra: c.porcentaje,
      tipo: "EQUIPO", // "Herramienta menor" se categoriza como equipo en el Excel de origen
    }))
    const { data: insertadas, error } = await supabase.from("item_apu").insert(filas).select("id")
    if (error) throw new Error(error.message)
    for (const fila of insertadas ?? []) itemApuIdsHerramientaMenor.push(fila.id)
  }
  let cursorHerramientaMenor = 0

  // ---- 4. Armar y guardar TODAS las filas de apu_import_revision de una vez ----
  let lineasAutoMatch = 0
  let lineasPendientes = 0
  const filasRevision: Record<string, unknown>[] = []

  for (const b of bloquesValidos) {
    const apuId = apuIdPorCodigoItem.get(b.codigoItem)!
    const presupuestoItemId = presupuestoItemIdPorCodigo[b.codigoItem]

    for (const linea of b.lineas) {
      let itemApuId: string | null = null
      let estado: "auto_match" | "pendiente" = "pendiente"
      let insumoIdGuardado: string | null = null
      let equipoIdGuardado: string | null = null

      // OJO: este check va PRIMERO, antes de cualquier branch por tipo --
      // "Herramienta menor X%" es un cargo calculado, nunca una línea
      // real de insumo/MO/equipo, sin importar qué tipo traiga la
      // columna del Excel. El bug real (reportado: mano de obra
      // duplicada en TODOS los ítems que la tienen) era que el branch
      // `if (linea.tipo === "MO")` de abajo corría ANTES que este check
      // -- entonces una línea como "Herramienta menor 10% M.O. AA-3"
      // (tipo MO en el Excel, pasa perfectamente el regex de abajo)
      // caía en el branch de MO como si fuera una cuadrilla real,
      // pendiente de que alguien le eligiera categoría. Como mano de
      // obra matchea por NOMBRE DEL ÍTEM (no por texto de línea), esa
      // línea sugería la MISMA categoría que la línea real de mano de
      // obra del mismo ítem -- y si se resolvía, insertaba una SEGUNDA
      // fila real en item_apu con la misma categoría, aunque el 10% ya
      // se había insertado bien en el paso 3b. Resultado visible: la
      // categoría de mano de obra aparecía 2 veces en el APU, en
      // básicamente todos los ítems que traían herramienta menor
      // tipeada como MO en vez de EQUIPO (algo que si pasa en algunos
      // Excels de origen, aunque el comentario original decía que
      // "siempre" era EQUIPO). El check de abajo para EQUIPO y
      // TRANSPORTE ya estaba bien ordenado (percentage-check antes);
      // solo faltaba moverlo antes del branch de MO también.
      const porcentajeHerramientaMenor = extraerPorcentajeHerramientaMenor(linea.descripcion)
      if (porcentajeHerramientaMenor !== null) {
        // Nunca pendiente -- es un cargo calculado (% de la mano de obra
        // del mismo APU), no algo que el ingeniero tenga que elegir. Ya
        // se insertó en item_apu en el paso 3b, acá solo se deja el
        // registro en apu_import_revision (como "auto_match", igual que
        // un insumo que sí matcheó solo) para que quede trazabilidad.
        const itemApuIdHerramienta = itemApuIdsHerramientaMenor[cursorHerramientaMenor++] ?? null
        lineasAutoMatch++
        filasRevision.push({
          lote_import_id: loteImportId,
          presupuesto_item_id: presupuestoItemId,
          apu_id: apuId,
          descripcion_original: linea.descripcion,
          tipo: linea.tipo,
          unidad: linea.unidad,
          cantidad: linea.cantidad,
          candidatos: [],
          estado: "auto_match",
          insumo_id_asignado: null,
          mano_obra_categoria_id_asignado: null,
          equipo_categoria_id_asignado: null,
          item_apu_id: itemApuIdHerramienta,
        })
        continue
      }

      if (linea.tipo === "MO") {
        // Mano de obra NUNCA auto-matchea (decisión de negocio) -- queda
        // pendiente siempre, con los candidatos de CATEGORÍA (calculados
        // por ítem, no por línea) en vez de los candidatos de insumo.
        lineasPendientes++
        filasRevision.push({
          lote_import_id: loteImportId,
          presupuesto_item_id: presupuestoItemId,
          apu_id: apuId,
          descripcion_original: linea.descripcion,
          tipo: linea.tipo,
          unidad: linea.unidad,
          cantidad: linea.cantidad,
          candidatos: b.resolucionManoObra?.candidatosSugeridos ?? [],
          estado: "pendiente",
          insumo_id_asignado: null,
          mano_obra_categoria_id_asignado: null,
          equipo_categoria_id_asignado: null,
          item_apu_id: null,
        })
        continue
      }

      if (linea.tipo === "TRANSPORTE") {
        // Sin candidatos, sin auto-match, sin item_apu -- queda SIEMPRE
        // pendiente hasta que se suba el Excel con el precio (ver
        // obtenerPendientesTransporte/importarPreciosTransporte). No hay
        // "sin precio" que chequear acá porque no hay catálogo del que
        // sacar un precio placeholder -- la única fuente de valor es lo
        // que el ingeniero escriba en el Excel.
        lineasPendientes++
        filasRevision.push({
          lote_import_id: loteImportId,
          presupuesto_item_id: presupuestoItemId,
          apu_id: apuId,
          descripcion_original: linea.descripcion,
          tipo: linea.tipo,
          unidad: linea.unidad,
          cantidad: linea.cantidad,
          candidatos: [],
          estado: "pendiente",
          insumo_id_asignado: null,
          mano_obra_categoria_id_asignado: null,
          equipo_categoria_id_asignado: null,
          item_apu_id: null,
        })
        continue
      }

      if (linea.tipo === "EQUIPO") {
        // Líneas de equipo real (herramienta menor ya se descartó arriba
        // -- comparte tipo "EQUIPO" en el Excel de origen pero se maneja
        // aparte, y "Volqueta" ya se reclasificó a TRANSPORTE más arriba
        // en matchearYGuardarImportApu, así que tampoco llega hasta acá
        // como EQUIPO). Mismo criterio que insumos: si auto-matcheó Y no
        // cayó en la lista de "sin precio", ya está insertado en item_apu
        // (paso 3c) y se marca resuelto de una vez.
        if (linea.estado === "auto_match" && linea.equipoIdAsignado) {
          const claveLineaEquipo = claveEquipo(apuId, linea.equipoIdAsignado)
          const idInsertado = itemApuIdPorClaveEquipo.get(claveLineaEquipo)
          if (idInsertado && !clavesEquipoConPrecioPlaceholder.has(claveLineaEquipo)) {
            itemApuId = idInsertado
            estado = "auto_match"
            equipoIdGuardado = linea.equipoIdAsignado
          }
        }

        if (estado === "auto_match") lineasAutoMatch++
        else lineasPendientes++

        filasRevision.push({
          lote_import_id: loteImportId,
          presupuesto_item_id: presupuestoItemId,
          apu_id: apuId,
          descripcion_original: linea.descripcion,
          tipo: linea.tipo,
          unidad: linea.unidad,
          cantidad: linea.cantidad,
          rendimiento: linea.rendimiento,
          candidatos: linea.candidatosEquipoSugeridos,
          estado,
          insumo_id_asignado: null,
          mano_obra_categoria_id_asignado: null,
          equipo_categoria_id_asignado: equipoIdGuardado,
          item_apu_id: itemApuId,
        })
        continue
      }

      if (linea.estado === "auto_match" && linea.insumoIdAsignado) {
        const claveLinea = clave(apuId, linea.insumoIdAsignado)
        const idInsertado = itemApuIdPorClave.get(claveLinea)
        if (idInsertado && !clavesConPrecioPlaceholder.has(claveLinea)) {
          itemApuId = idInsertado
          estado = "auto_match"
          insumoIdGuardado = linea.insumoIdAsignado
        }
      }

      if (estado === "auto_match") lineasAutoMatch++
      else lineasPendientes++

      filasRevision.push({
        lote_import_id: loteImportId,
        presupuesto_item_id: presupuestoItemId,
        apu_id: apuId,
        descripcion_original: linea.descripcion,
        tipo: linea.tipo,
        unidad: linea.unidad,
        cantidad: linea.cantidad,
        candidatos: linea.candidatosSugeridos,
        estado,
        insumo_id_asignado: insumoIdGuardado,
        mano_obra_categoria_id_asignado: null,
        equipo_categoria_id_asignado: null,
        item_apu_id: itemApuId,
      })
    }
  }

  const TAMANO_LOTE_REVISION = 500
  for (let i = 0; i < filasRevision.length; i += TAMANO_LOTE_REVISION) {
    const lote = filasRevision.slice(i, i + TAMANO_LOTE_REVISION)
    const { error } = await supabase.from("apu_import_revision").insert(lote)
    if (error) throw new Error(`Error guardando revisión: ${error.message}`)
  }

  // ---- 5. Recalcular el valor de todos los ítems EN LOTE ----
  // (antes: una llamada por ítem, de a 20 en paralelo)
  const itemIdsAfectados = bloquesValidos.map((b) => presupuestoItemIdPorCodigo[b.codigoItem])
  await recalcularEnLoteSinFallar(itemIdsAfectados)

  return {
    loteImportId,
    itemsConApu: bloquesValidos.length,
    lineasAutoMatch,
    lineasPendientes,
  }
}

// ---------- Pestaña de revisión: leer y resolver ----------

function mapearFilaRevision(fila: any): FilaRevisionImport {
  // El embed de transporte_precios puede volver como array u objeto
  // según cómo PostgREST infiera la relación 1:1 -- se maneja
  // defensivamente en vez de asumir una forma fija.
  const transportePrecio = Array.isArray(fila.transporte_precios)
    ? fila.transporte_precios[0]
    : fila.transporte_precios

  return {
    id: fila.id,
    loteImportId: fila.lote_import_id,
    presupuestoItemId: fila.presupuesto_item_id,
    apuId: fila.apu_id,
    descripcionOriginal: fila.descripcion_original,
    tipo: fila.tipo,
    unidad: fila.unidad,
    cantidad: Number(fila.cantidad),
    // "MO" trae CategoriaManoObra[], "EQUIPO" trae CategoriaEquipo[],
    // "TRANSPORTE" siempre [], cualquier otro tipo trae CandidatoInsumo[]
    // -- ver el discriminador en FilaRevisionImport.
    candidatos: (fila.candidatos ?? []) as CandidatoInsumo[] | CategoriaManoObra[] | CategoriaEquipo[],
    estado: fila.estado,
    insumoIdAsignado: fila.insumo_id_asignado,
    manoObraCategoriaIdAsignado: fila.mano_obra_categoria_id_asignado,
    equipoCategoriaIdAsignado: fila.equipo_categoria_id_asignado,
    transportePrecioIdAsignado: transportePrecio?.id ?? null,
    valorTransporte: transportePrecio?.valor_unitario ?? null,
    itemApuId: fila.item_apu_id,
    convertirInsumoId: fila.convertir_insumo_id ?? null,
    divididaDe: fila.dividida_de ?? null,
    agregadaPorModalidad: Boolean(fila.agregada_por_modalidad),
    // Lo copia borrar_solicitud_resuelta antes de borrar la solicitud.
    motivoRechazo: fila.motivo_rechazo ?? null,
  }
}

export type LoteRevisionInfo = {
  filas: FilaRevisionImport[]
  // código + descripción del ítem, para mostrar contexto en la pestaña
  // (una fila de apu_import_revision no trae esto directo)
  itemsPorId: Record<string, { codigo: string; descripcion: string; unidad?: string | null }>
  // capítulo (ancestro de nivel 1 en presupuesto_items) de cada ítem --
  // para agrupar/ordenar "Pendientes" por capítulo en el diálogo de
  // revisión (ver revision-apu-dialog.tsx). Se resuelve subiendo la
  // cadena padre_id de cada ítem hasta nivel = 1.
  capitulosPorItemId: Record<string, { id: string; codigo: string; descripcion: string }>
}
 
const SELECT_REVISION_CON_MOTIVO =
  "id, lote_import_id, presupuesto_item_id, apu_id, descripcion_original, tipo, unidad, cantidad, candidatos, estado, insumo_id_asignado, mano_obra_categoria_id_asignado, equipo_categoria_id_asignado, item_apu_id, motivo_rechazo, convertir_insumo_id, dividida_de, agregada_por_modalidad, presupuesto_items(id, codigo, descripcion, unidad, padre_id, nivel), transporte_precios(id, valor_unitario)"
 
export async function listarRevisionLote(loteImportId: string): Promise<LoteRevisionInfo> {
  const supabase = await createClient()
 
  // Paginado: un import grande deja más de 1000 líneas por revisar.
  const data = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("apu_import_revision")
      .select(SELECT_REVISION_CON_MOTIVO)
      .eq("lote_import_id", loteImportId)
      // Las que la modalidad del ítem ya no usa (20270101003900) y las que se
      // dividieron en trabajos (20270101004400) no se revisan.
      .not("estado", "in", "(no_requerido,dividido)")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(desde, hasta)
  )

  return mapearFilasConItems(supabase, data)
}
 
/**
 * Igual que listarRevisionLote, pero por ÍTEMS en vez de por lote de
 * import -- así sirve tanto para el diálogo que se abre justo después de
 * importar como para REABRIRLO más tarde sobre lo que haya quedado
 * pendiente/rechazado (ya no depende de recordar un loteImportId de una
 * sesión anterior).
 */
export async function listarRevisionPorItems(
  presupuestoItemIds: string[],
  // Solo estos estados (ej. las abiertas primero: pendiente / rechazado /
  // solicitud_pendiente). Sin filtro trae todas.
  estados?: FilaRevisionImport["estado"][]
): Promise<LoteRevisionInfo> {
  if (presupuestoItemIds.length === 0) return { filas: [], itemsPorId: {}, capitulosPorItemId: {} }
 
  const supabase = await createClient()
 
  // Tandas de 200 ítems (la URL tiene límite) EN PARALELO: antes iban una
  // tras otra y con presupuestos de 700 ítems eran 4 esperas seguidas.
  const TAMANO_LOTE = 200
  const lotes: string[][] = []
  for (let i = 0; i < presupuestoItemIds.length; i += TAMANO_LOTE) {
    lotes.push(presupuestoItemIds.slice(i, i + TAMANO_LOTE))
  }
  const porLote = await Promise.all(
    lotes.map((lote) =>
      // 200 ítems con varias líneas cada uno pasan de 1000 filas: paginado.
      traerTodo<any>((desde, hasta) => {
        let consulta = supabase
          .from("apu_import_revision")
          .select(SELECT_REVISION_CON_MOTIVO)
          .in("presupuesto_item_id", lote)
        if (estados && estados.length > 0) consulta = consulta.in("estado", estados)
        // Las que la modalidad del ítem ya no usa (20270101003900) y las que se
        // dividieron en trabajos (20270101004400) no se revisan.
        else consulta = consulta.not("estado", "in", "(no_requerido,dividido)")
        return consulta
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(desde, hasta)
      })
    )
  )
 
  return mapearFilasConItems(supabase, porLote.flat())
}
 
type NodoPresupuestoItem = {
  id: string
  padre_id: string | null
  nivel: number
  codigo: string
  descripcion: string
}
 
const TIPOS_REVISION_SIN_INSUMO = new Set(["MO", "EQUIPO", "TRANSPORTE"])

// Marca en cada candidato de insumo si la unidad de la línea cuadra con él
// (misma unidad, convertible por su presentación, o distinta). Se calcula
// al leer, no al importar: así refleja una presentación definida después.
async function anotarUnidadesCandidatos(filas: FilaRevisionImport[]): Promise<void> {
  const ids = new Set<string>()
  for (const f of filas) {
    if (TIPOS_REVISION_SIN_INSUMO.has(f.tipo ?? "")) continue
    for (const c of f.candidatos as CandidatoInsumo[]) ids.add(c.id)
  }
  if (ids.size === 0) return
  const presentaciones = await presentacionesInsumos(Array.from(ids))
  for (const f of filas) {
    if (TIPOS_REVISION_SIN_INSUMO.has(f.tipo ?? "")) continue
    f.candidatos = (f.candidatos as CandidatoInsumo[]).map((c) => {
      const pres = presentaciones.get(c.id)
      if (!pres) return c
      const comp = compararUnidad(f.unidad, pres)
      return {
        ...c,
        u_m: pres.u_m,
        compatUnidad: comp.estado,
        factorUnidad: comp.factor,
        presentacion: describirPresentacion(pres),
      }
    })
  }
}

async function mapearFilasConItems(
  supabase: Awaited<ReturnType<typeof createClient>>,
  data: any[]
): Promise<LoteRevisionInfo> {
  const filas = data.map(mapearFilaRevision)
  await anotarUnidadesCandidatos(filas)
 
  const itemsPorId: Record<string, { codigo: string; descripcion: string; unidad?: string | null }> = {}
  // Nodos que ya trajo el select principal (sin round trip extra) --
  // clave = presupuesto_items.id, que es el mismo valor que
  // apu_import_revision.presupuesto_item_id.
  const nodos = new Map<string, NodoPresupuestoItem>()
  for (const fila of data) {
    const item = fila.presupuesto_items
    if (!item) continue
    itemsPorId[fila.presupuesto_item_id] = { codigo: item.codigo, descripcion: item.descripcion, unidad: item.unidad ?? null }
    nodos.set(item.id, {
      id: item.id,
      padre_id: item.padre_id,
      nivel: item.nivel,
      codigo: item.codigo,
      descripcion: item.descripcion,
    })
  }
 
  // Sube la cadena padre_id hasta nivel 1 para cada ítem -- trae los
  // ancestros que falten en tandas (normalmente 1-2 vueltas).
  let faltantes = new Set<string>()
  for (const nodo of nodos.values()) {
    if (nodo.nivel > 1 && nodo.padre_id && !nodos.has(nodo.padre_id)) faltantes.add(nodo.padre_id)
  }
  while (faltantes.size > 0) {
    const ids = Array.from(faltantes)
    const { data: ancestros, error } = await supabase
      .from("presupuesto_items")
      .select("id, padre_id, nivel, codigo, descripcion")
      .in("id", ids)
    if (error) throw new Error(error.message)
 
    faltantes = new Set()
    for (const nodo of (ancestros ?? []) as NodoPresupuestoItem[]) {
      nodos.set(nodo.id, nodo)
      if (nodo.nivel > 1 && nodo.padre_id && !nodos.has(nodo.padre_id)) faltantes.add(nodo.padre_id)
    }
  }
 
  const capitulosPorItemId: Record<string, { id: string; codigo: string; descripcion: string }> = {}
  for (const itemId of Object.keys(itemsPorId)) {
    let actual = nodos.get(itemId)
    if (!actual) continue
    while (actual.nivel > 1 && actual.padre_id && nodos.has(actual.padre_id)) {
      actual = nodos.get(actual.padre_id)!
    }
    capitulosPorItemId[itemId] = { id: actual.id, codigo: actual.codigo, descripcion: actual.descripcion }
  }
 
  return { filas, itemsPorId, capitulosPorItemId }
}
/**
 * Resuelve una línea PENDIENTE (accion "maestro" agrega el insumo real a
 * item_apu; "solicitud" crea la solicitud de aprobación). Recalcula el
 * valor del ítem al final -- reusa agregarInsumoApu/crearSolicitudInsumo/
 * recalcularValorItemDesdeApu, no reimplementa nada.
 */
export async function resolverLineaRevision(input: {
  revisionId: string
  accion: "maestro" | "solicitud" | "mano_obra" | "solicitud_mano_obra" | "equipo" | "solicitud_equipo" | "no_aplica"
  insumoId?: string
  manoObraCategoriaId?: string
  equipoCategoriaId?: string
  // la unidad del Excel no cuadra con el insumo y el usuario confirma que
  // la cantidad ya está en la unidad del insumo
  confirmarUnidad?: boolean
  // o escribe la conversión (1 u_m = conversion unidades de la línea)
  conversion?: number | null
}): Promise<void> {
  // Elegir insumo, categoría o equipo: mismo camino que "Guardar todos"
  // (precio, unidad, insert y marca de resuelto, con la misma protección
  // contra guardar dos veces la misma línea).
  if (input.accion === "maestro" || input.accion === "mano_obra" || input.accion === "equipo" || input.accion === "no_aplica") {
    const { errores } = await resolverLineasRevisionEnLote([input])
    if (errores.length > 0) throw new Error(errores[0].mensaje)
    return
  }

  const supabase = await createClient()

  const { data: fila, error: errorLectura } = await supabase
    .from("apu_import_revision")
    .select(
      "apu_id, presupuesto_item_id, descripcion_original, tipo, unidad, cantidad, rendimiento, estado, dividida_de, presupuesto_items(descripcion, unidad)"
    )
    .eq("id", input.revisionId)
    .single()

  if (errorLectura) throw new Error(errorLectura.message)
  if (fila.estado === "resuelto") return // ya se resolvió, no repetir

  if (input.accion === "solicitud_mano_obra") {
    // La descripción de la solicitud es el nombre del ÍTEM (lo que de
    // verdad define la categoría de actividad), no descripcion_original
    // (que para mano de obra es el texto de la línea del Excel, ej.
    // "Cuadrilla AA-4" -- no dice nada sobre qué actividad es).
    // Un trabajo de una mano de obra dividida (20270101004400) pide su propio
    // nombre ("Fabricación de loseta"), no el del ítem.
    const nombreItem = (fila as any).dividida_de
      ? fila.descripcion_original
      : (fila as any).presupuesto_items?.descripcion ?? fila.descripcion_original

    const solicitud = await crearSolicitudManoObra({
      descripcion: nombreItem,
      presupuestoItemId: fila.presupuesto_item_id,
      unidad: (fila as any).presupuesto_items?.unidad ?? null,
    })

    const { error: errorUpdate } = await supabase
      .from("apu_import_revision")
      .update({ estado: "solicitud_pendiente", solicitud_mano_obra_id: solicitud.id })
      .eq("id", input.revisionId)
    if (errorUpdate) throw new Error(errorUpdate.message)
  } else if (input.accion === "solicitud_equipo") {
    // A diferencia de mano de obra, la descripción de la solicitud SÍ es
    // descripcion_original (el texto de la línea, ej. "Retroexcavadora
    // 320") -- igual que insumos, porque el matching de equipo también
    // es por texto de línea, no por ítem.
    const solicitud = await crearSolicitudEquipo({
      descripcion: fila.descripcion_original,
      presupuestoItemId: fila.presupuesto_item_id,
      unidad: fila.unidad ?? null,
    })

    const { error: errorUpdate } = await supabase
      .from("apu_import_revision")
      .update({ estado: "solicitud_pendiente", solicitud_equipo_id: solicitud.id })
      .eq("id", input.revisionId)
    if (errorUpdate) throw new Error(errorUpdate.message)
  } else {
    // Se captura el id de la solicitud creada -- el trigger
    // sincronizar_apu_import_revision lo usa para encontrar esta misma
    // fila cuando el admin la apruebe/rechace en /admin-insumos, y
    // agregar el insumo real con la CANTIDAD REAL del import (no el 1
    // fijo que usa el flujo manual de aprobarSolicitudInsumo).
    await asignarSolicitudInsumo([input.revisionId])
  }

  await recalcularValorItemDesdeApu(fila.presupuesto_item_id)
}

function redondear2(n: number): number {
  return Math.round(n * 100) / 100
}

function trocear<T>(lista: T[], tamano: number): T[][] {
  const lotes: T[][] = []
  for (let i = 0; i < lista.length; i += tamano) lotes.push(lista.slice(i, i + tamano))
  return lotes
}

// valor_unitario de las categorías (mano de obra o equipo) elegidas, en una
// sola consulta por tabla.
async function valoresCategorias(
  tabla: "mano_obra_categorias" | "equipo_categorias",
  ids: (string | undefined)[]
): Promise<Map<string, number | null>> {
  const unicos = Array.from(new Set(ids.filter((x): x is string => !!x)))
  if (unicos.length === 0) return new Map()
  const supabase = await createClient()
  const { data, error } = await supabase.from(tabla).select("id, valor_unitario").in("id", unicos)
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map((c: any) => [c.id, c.valor_unitario == null ? null : Number(c.valor_unitario)]))
}

/**
 * Versión en LOTE de resolverLineaRevision -- resuelve varias líneas de
 * una sola llamada al servidor, en vez de una llamada por línea desde el
 * cliente. Esto era el cuello de botella real del botón "Guardar
 * seleccionados" (~40s con 30-40 líneas): cada resolverLineaRevision ya
 * son 4-5 idas y vueltas a Supabase, y encima el cliente las disparaba
 * una por una, secuenciales. Acá:
 *   1. Una sola lectura inicial (.in) para TODAS las filas.
 *   2. El trabajo por línea corre en paralelo (procesarEnLotes, 15 a la
 *      vez) en vez de secuencial.
 *   3. recalcularValorItemDesdeApu se llama UNA VEZ POR APU AFECTADO, no
 *      una vez por línea -- si 5 insumos pendientes son del mismo ítem,
 *      antes se recalculaba el mismo APU 5 veces seguidas.
 * "Mejor esfuerzo": si una línea falla, no aborta las demás -- se
 * devuelven los errores puntuales para que el diálogo los muestre.
 */
export async function resolverLineasRevisionEnLote(
  resoluciones: {
    revisionId: string
    accion: "maestro" | "solicitud" | "mano_obra" | "solicitud_mano_obra" | "equipo" | "solicitud_equipo" | "no_aplica"
    insumoId?: string
    manoObraCategoriaId?: string
    equipoCategoriaId?: string
    confirmarUnidad?: boolean
    conversion?: number | null
  }[]
): Promise<{ errores: { revisionId: string; mensaje: string }[] }> {
  if (resoluciones.length === 0) return { errores: [] }

  const supabase = await createClient()

  // Lectura en tandas de 150 ids, en paralelo: con un solo .in() de todo,
  // "Guardar todos" sobre 650 líneas armaba una URL de 25 KB y Supabase
  // respondía 400 -- no se guardaba nada.
  const ids = Array.from(new Set(resoluciones.map((r) => r.revisionId)))
  const filas = (
    await Promise.all(
      trocear(ids, 150).map(async (lote) => {
        const { data, error } = await supabase
          .from("apu_import_revision")
          .select(
            "id, apu_id, presupuesto_item_id, descripcion_original, tipo, unidad, cantidad, rendimiento, estado, dividida_de, presupuesto_items(descripcion, unidad, presupuesto_id)"
          )
          .in("id", lote)
        if (error) throw new Error(error.message)
        return data ?? []
      })
    )
  ).flat()

  const filaPorId = new Map(filas.map((f) => [f.id, f]))
  const errores: { revisionId: string; mensaje: string }[] = []
  // presupuesto_item_id afectado por resolución exitosa -- clave del
  // dedup para el recalculo (un mismo ítem puede tener varias líneas).
  const itemsAfectados = new Set<string>()

  // Líneas listas para insertar en item_apu, de los tres tipos (insumo,
  // mano de obra, equipo). Antes cada una costaba 4 idas a la base (precio,
  // presentación, insert, update) de 15 en 15; ahora los precios se leen
  // UNA vez por insumo/categoría y los inserts van en bloque.
  const porInsertar: { revisionId: string; presupuestoItemId: string; linea: Record<string, unknown>; asignado: Record<string, unknown> }[] = []

  function filaAbierta(revisionId: string) {
    const fila = filaPorId.get(revisionId)
    if (!fila) {
      errores.push({ revisionId, mensaje: "No se encontró esa línea de revisión." })
      return null
    }
    if (fila.estado === "resuelto") return null // ya resuelta, no repetir
    return fila
  }

  // ---- resoluciones "maestro" (elegir un insumo existente) ----
  const resolucionesMaestro = resoluciones.filter((r) => r.accion === "maestro")
  if (resolucionesMaestro.length > 0) {
    const insumoIds = Array.from(new Set(resolucionesMaestro.map((r) => r.insumoId).filter((x): x is string => !!x)))
    const [{ data: precios, error: errorPrecios }, presentaciones] = await Promise.all([
      supabase.rpc("precios_presupuesto_insumos", { p_insumo_ids: insumoIds }),
      presentacionesInsumos(insumoIds),
    ])
    if (errorPrecios) throw new Error(errorPrecios.message)
    const precioPorInsumo = new Map(
      ((precios ?? []) as { insumo_id: string; precio_efectivo: number | null; tipo: string | null }[]).map((p) => [
        p.insumo_id,
        p,
      ])
    )

    for (const r of resolucionesMaestro) {
      const fila = filaAbierta(r.revisionId)
      if (!fila) continue
      try {
        if (!r.insumoId) throw new Error("Falta el insumo elegido.")
        const info = precioPorInsumo.get(r.insumoId)
        if (!info || info.precio_efectivo == null || PRECIOS_PLACEHOLDER.includes(Number(info.precio_efectivo))) {
          throw new Error("Este insumo todavía no tiene precio real -- ingresa el precio antes de agregarlo.")
        }
        const presentacion = presentaciones.get(r.insumoId)
        if (!presentacion) throw new Error("No se encontró el insumo.")
        const { unidad, factor } = unidadDeLinea(fila.unidad, presentacion, !!r.confirmarUnidad, r.conversion)
        porInsertar.push({
          revisionId: r.revisionId,
          presupuestoItemId: fila.presupuesto_item_id,
          linea: {
            apu_id: fila.apu_id,
            insumo_id: r.insumoId,
            cantidad: Number(fila.cantidad),
            rendimiento: 1,
            tipo: info.tipo,
            unidad,
            factor_unidad: factor,
            // congelado en la unidad de la línea (precio del insumo / factor)
            precio_unitario_congelado: Number(info.precio_efectivo) / factor,
          },
          asignado: { insumo_id_asignado: r.insumoId },
        })
      } catch (e) {
        errores.push({ revisionId: r.revisionId, mensaje: e instanceof Error ? e.message : "No se pudo guardar esta línea." })
      }
    }
  }

  // ---- resoluciones "mano_obra" y "equipo" (elegir categoría) ----
  // OJO: SÍ puede haber más de una línea "MO" por bloque (ver el fix de
  // "Herramienta menor X% M.O." en guardarImportApuConRevision), por eso
  // cada línea guarda el id de SU fila de item_apu, generado acá.
  const resolucionesManoObra = resoluciones.filter((r) => r.accion === "mano_obra")
  const resolucionesEquipo = resoluciones.filter((r) => r.accion === "equipo")
  const [precioManoObra, precioEquipo] = await Promise.all([
    valoresCategorias("mano_obra_categorias", resolucionesManoObra.map((r) => r.manoObraCategoriaId)),
    valoresCategorias("equipo_categorias", resolucionesEquipo.map((r) => r.equipoCategoriaId)),
  ])

  // Mano de obra: UNA línea por ítem y actividad (cantidad 1 por unidad del
  // ítem). Si el ítem ya la tiene, o si otra línea de este mismo guardado la
  // pide, las demás líneas del Excel se enlazan a esa fila.
  const enlazarManoObra: { revisionId: string; presupuestoItemId: string; clave: string; categoriaId: string }[] = []
  const filaManoObraExistente = new Map<string, string>()
  const apusManoObra = Array.from(
    new Set(resolucionesManoObra.map((r) => filaPorId.get(r.revisionId)?.apu_id).filter((x): x is string => !!x))
  )
  for (const lote of trocear(apusManoObra, 150)) {
    const { data, error } = await supabase
      .from("item_apu")
      .select("id, apu_id, mano_obra_categoria_id")
      .in("apu_id", lote)
    if (error) throw new Error(error.message)
    for (const f of (data ?? []) as any[]) {
      if (f.mano_obra_categoria_id) filaManoObraExistente.set(`${f.apu_id}|${f.mano_obra_categoria_id}`, f.id)
    }
  }
  const manoObraEnEsteGuardado = new Set<string>()

  for (const r of resolucionesManoObra) {
    const fila = filaAbierta(r.revisionId)
    if (!fila) continue
    if (!r.manoObraCategoriaId) {
      errores.push({ revisionId: r.revisionId, mensaje: "Falta la categoría elegida." })
      continue
    }
    if (precioManoObra.get(r.manoObraCategoriaId) == null) {
      errores.push({
        revisionId: r.revisionId,
        mensaje:
          "Esta categoría de mano de obra todavía no tiene precio definido -- ingresa el valor en el catálogo antes de asignarla.",
      })
      continue
    }
    const claveMo = `${fila.apu_id}|${r.manoObraCategoriaId}`
    if (filaManoObraExistente.has(claveMo) || manoObraEnEsteGuardado.has(claveMo)) {
      enlazarManoObra.push({ revisionId: r.revisionId, presupuestoItemId: fila.presupuesto_item_id, clave: claveMo, categoriaId: r.manoObraCategoriaId })
      continue
    }
    manoObraEnEsteGuardado.add(claveMo)
    porInsertar.push({
      revisionId: r.revisionId,
      presupuestoItemId: fila.presupuesto_item_id,
      // 1 por unidad del ítem: la mano de obra se contrata por unidad de la
      // actividad (los cálculos ya ignoraban la cantidad; se guarda 1 para que
      // no queden las horas de cuadrilla del Excel). 2026-11-12.
      linea: {
        apu_id: fila.apu_id,
        mano_obra_categoria_id: r.manoObraCategoriaId,
        cantidad: 1,
        rendimiento: 1,
        tipo: "MO",
      },
      asignado: { mano_obra_categoria_id_asignado: r.manoObraCategoriaId },
    })
  }

  for (const r of resolucionesEquipo) {
    const fila = filaAbierta(r.revisionId)
    if (!fila) continue
    if (!r.equipoCategoriaId) {
      errores.push({ revisionId: r.revisionId, mensaje: "Falta el equipo elegido." })
      continue
    }
    if (precioEquipo.get(r.equipoCategoriaId) == null) {
      errores.push({
        revisionId: r.revisionId,
        mensaje: "Este equipo todavía no tiene precio definido -- ingresa el valor en el catálogo antes de asignarlo.",
      })
      continue
    }
    porInsertar.push({
      revisionId: r.revisionId,
      presupuestoItemId: fila.presupuesto_item_id,
      linea: {
        apu_id: fila.apu_id,
        equipo_categoria_id: r.equipoCategoriaId,
        cantidad: Number(fila.cantidad),
        rendimiento: fila.rendimiento != null ? Number(fila.rendimiento) : 1,
        tipo: "EQUIPO",
      },
      asignado: { equipo_categoria_id_asignado: r.equipoCategoriaId },
    })
  }

  // ---- "No aplica": la línea queda en el APU sin insumo y en $ 0 (ej.
  // relleno con material local, que no se compra), por trazabilidad ----
  for (const r of resoluciones.filter((r) => r.accion === "no_aplica")) {
    const fila = filaAbierta(r.revisionId)
    if (!fila) continue
    porInsertar.push({
      revisionId: r.revisionId,
      presupuestoItemId: fila.presupuesto_item_id,
      linea: {
        apu_id: fila.apu_id,
        no_aplica: fila.descripcion_original,
        cantidad: Number(fila.cantidad),
        rendimiento: 1,
        tipo: fila.tipo ?? null,
        unidad: fila.unidad ?? null,
      },
      asignado: {},
    })
  }

  // Inserts en bloques de 300 con el id ya generado (así cada línea de
  // revisión sabe cuál es su fila sin depender del orden de la respuesta),
  // y después el update de cada línea de revisión, 25 a la vez.
  const insertadas: { revisionId: string; presupuestoItemId: string; itemApuId: string; asignado: Record<string, unknown> }[] = []
  const filaItemApu = (p: (typeof porInsertar)[number], id: string) => ({
    // todas las filas con las mismas columnas: en un insert en bloque, una
    // clave que falta queda NULL (no toma el default) y factor_unidad es NOT NULL
    id,
    insumo_id: null,
    mano_obra_categoria_id: null,
    equipo_categoria_id: null,
    unidad: null,
    factor_unidad: 1,
    precio_unitario_congelado: null,
    no_aplica: null,
    ...p.linea,
  })
  await procesarEnLotes(trocear(porInsertar, 300), 4, async (bloque) => {
    const conId = bloque.map((p) => ({ ...p, itemApuId: randomUUID() }))
    const { error } = await supabase.from("item_apu").insert(conId.map((p) => filaItemApu(p, p.itemApuId)))
    if (!error) {
      insertadas.push(...conId)
      return
    }
    // una sola fila mala tumba el bloque entero: se reintenta una por una
    // para que solo esa quede con error
    await procesarEnLotes(conId, 25, async (p) => {
      const { error: errorFila } = await supabase.from("item_apu").insert(filaItemApu(p, p.itemApuId))
      if (errorFila) errores.push({ revisionId: p.revisionId, mensaje: errorFila.message })
      else insertadas.push(p)
    })
  })

  await procesarEnLotes(insertadas, 25, async (p) => {
    // Solo si sigue abierta: si otra pestaña o persona la resolvió mientras
    // tanto, no vuelve nada y la línea que se acaba de insertar sobra.
    const { data, error } = await supabase
      .from("apu_import_revision")
      .update({ estado: "resuelto", item_apu_id: p.itemApuId, ...p.asignado })
      .eq("id", p.revisionId)
      .neq("estado", "resuelto")
      .select("id")
    if (error || !data || data.length === 0) {
      // la línea ya quedó en el APU: se quita para que no quede duplicada
      await supabase.from("item_apu").delete().eq("id", p.itemApuId)
      if (error) errores.push({ revisionId: p.revisionId, mensaje: error.message })
      return
    }
    itemsAfectados.add(p.presupuestoItemId)
  })

  // Conversiones escritas en este guardado (solo de líneas que sí quedaron).
  const guardadas = new Set(insertadas.map((p) => p.revisionId))
  await guardarConversionesInsumos(
    resolucionesMaestro
      .filter((r) => r.insumoId && r.conversion != null && guardadas.has(r.revisionId))
      .map((r) => ({ insumoId: r.insumoId!, unidad: filaPorId.get(r.revisionId)?.unidad, conversion: r.conversion }))
  )

  // Las líneas de mano de obra que se enlazan a una fila que ya existe (o que
  // se acaba de insertar para el mismo ítem y actividad).
  if (enlazarManoObra.length > 0) {
    const apuPorRevision = new Map(porInsertar.map((x) => [x.revisionId, x.linea.apu_id as string]))
    for (const p of insertadas) {
      const cat = (p.asignado as any).mano_obra_categoria_id_asignado
      const apu = apuPorRevision.get(p.revisionId)
      if (cat && apu) filaManoObraExistente.set(`${apu}|${cat}`, p.itemApuId)
    }
  }
  await procesarEnLotes(enlazarManoObra, 25, async (e) => {
    const itemApuId = filaManoObraExistente.get(e.clave)
    if (!itemApuId) {
      errores.push({ revisionId: e.revisionId, mensaje: "No se pudo guardar la mano de obra de este ítem. Intenta otra vez." })
      return
    }
    const { error } = await supabase
      .from("apu_import_revision")
      .update({ estado: "resuelto", item_apu_id: itemApuId, mano_obra_categoria_id_asignado: e.categoriaId })
      .eq("id", e.revisionId)
      .neq("estado", "resuelto")
    if (error) errores.push({ revisionId: e.revisionId, mensaje: error.message })
    else itemsAfectados.add(e.presupuestoItemId)
  })

  // ---- resoluciones "solicitud_equipo" (pedir categoría de equipo nueva) ----
  // DEDUPLICADAS por descripción, igual que "solicitud" (insumo) más
  // abajo -- a diferencia de mano de obra, el mismo equipo SÍ puede
  // repetirse literalmente en muchos ítems (ej. "Retroexcavadora 320" en
  // 30 ítems distintos), así que aplica el mismo criterio de dedup.
  const resolucionesSolicitudEquipo = resoluciones.filter((r) => r.accion === "solicitud_equipo")
  const gruposEquipoPorDescripcion = new Map<string, typeof resolucionesSolicitudEquipo>()

  for (const r of resolucionesSolicitudEquipo) {
    const fila = filaPorId.get(r.revisionId)
    if (!fila || fila.estado === "resuelto") continue
    const clave = `${(fila as any).presupuesto_items?.presupuesto_id ?? ""}|${claveSolicitudRecurso(fila.descripcion_original, fila.unidad)}`
    const grupo = gruposEquipoPorDescripcion.get(clave) ?? []
    grupo.push(r)
    gruposEquipoPorDescripcion.set(clave, grupo)
  }

  await procesarEnLotes(Array.from(gruposEquipoPorDescripcion.values()), 15, async (grupo) => {
    const primeraFila = filaPorId.get(grupo[0].revisionId)!
    try {
      const solicitud = await crearSolicitudEquipo({
        descripcion: primeraFila.descripcion_original,
        presupuestoItemId: primeraFila.presupuesto_item_id,
        unidad: primeraFila.unidad ?? null,
      })

      const idsDelGrupo = grupo.map((r) => r.revisionId)
      const { error: errorUpdate } = await supabase
        .from("apu_import_revision")
        .update({ estado: "solicitud_pendiente", solicitud_equipo_id: solicitud.id })
        .in("id", idsDelGrupo)
      if (errorUpdate) throw new Error(errorUpdate.message)

      for (const r of grupo) {
        const fila = filaPorId.get(r.revisionId)
        if (fila) itemsAfectados.add(fila.presupuesto_item_id)
      }
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : "No se pudo crear la solicitud para este grupo."
      for (const r of grupo) errores.push({ revisionId: r.revisionId, mensaje })
    }
  })

  // ---- resoluciones "solicitud_mano_obra" (pedir categoría nueva) ----
  // Agrupadas por actividad (nombre del ítem) y unidad del ítem: las líneas
  // que piden lo mismo van a UNA solicitud (la pendiente igual, si ya hay),
  // cada una con su ítem y su cantidad (2026-11-12).
  const resolucionesSolicitudManoObra = resoluciones.filter((r) => r.accion === "solicitud_mano_obra")
  const gruposManoObra = new Map<string, typeof resolucionesSolicitudManoObra>()
  for (const r of resolucionesSolicitudManoObra) {
    const fila = filaPorId.get(r.revisionId)
    if (!fila) {
      errores.push({ revisionId: r.revisionId, mensaje: "No se encontró esa línea de revisión." })
      continue
    }
    if (fila.estado === "resuelto") continue
    const item = (fila as any).presupuesto_items
    // Trabajo de una mano de obra dividida: la actividad es su nombre.
    const actividad = (fila as any).dividida_de ? fila.descripcion_original : item?.descripcion ?? fila.descripcion_original
    const clave = `${item?.presupuesto_id ?? ""}|${claveSolicitudRecurso(actividad, item?.unidad ?? null)}`
    const grupo = gruposManoObra.get(clave) ?? []
    grupo.push(r)
    gruposManoObra.set(clave, grupo)
  }

  await procesarEnLotes(Array.from(gruposManoObra.values()), 15, async (grupo) => {
    const fila = filaPorId.get(grupo[0].revisionId)!
    const item = (fila as any).presupuesto_items
    try {
      const solicitud = await crearSolicitudManoObra({
        descripcion: (fila as any).dividida_de ? fila.descripcion_original : item?.descripcion ?? fila.descripcion_original,
        presupuestoItemId: fila.presupuesto_item_id,
        unidad: item?.unidad ?? null,
      })

      const { error: errorUpdate } = await supabase
        .from("apu_import_revision")
        .update({ estado: "solicitud_pendiente", solicitud_mano_obra_id: solicitud.id })
        .in("id", grupo.map((r) => r.revisionId))
      if (errorUpdate) throw new Error(errorUpdate.message)
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : "No se pudo crear la solicitud."
      for (const r of grupo) errores.push({ revisionId: r.revisionId, mensaje })
    }
  })

  // ---- resoluciones "solicitud" (pedir insumo nuevo) ----
  // DEDUPLICADAS por descripción -- si el mismo insumo aparece en 20
  // ítems y los 20 se marcan "no existe", antes se creaban 20
  // solicitudes idénticas (20 aprobaciones manuales para lo mismo). Acá
  // se crea UNA sola solicitud por descripción única, y esa misma
  // solicitud_id se reparte a TODAS las filas de apu_import_revision que
  // comparten esa descripción -- el trigger sincronizar_apu_import_revision
  // ya resuelve TODAS las filas con ese solicitud_id de una vez cuando
  // se apruebe, así que esto no rompe nada más adelante.
  const resolucionesSolicitud = resoluciones.filter((r) => r.accion === "solicitud")
  const gruposPorDescripcion = new Map<string, typeof resolucionesSolicitud>()

  for (const r of resolucionesSolicitud) {
    const fila = filaPorId.get(r.revisionId)
    if (!fila || fila.estado === "resuelto") continue
    // misma clave que asignar_solicitud_insumo (descripción y unidad sin mayúsculas)
    const clave = `${fila.descripcion_original.trim().replace(/\s+/g, " ").toLowerCase()}|${(fila.unidad ?? "").trim().toLowerCase()}`
    const grupo = gruposPorDescripcion.get(clave) ?? []
    grupo.push(r)
    gruposPorDescripcion.set(clave, grupo)
  }

  await procesarEnLotes(Array.from(gruposPorDescripcion.values()), 15, async (grupo) => {
    try {
      await asignarSolicitudInsumo(grupo.map((r) => r.revisionId))

      for (const r of grupo) {
        const fila = filaPorId.get(r.revisionId)
        if (fila) itemsAfectados.add(fila.presupuesto_item_id)
      }
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : "No se pudo crear la solicitud para este grupo."
      for (const r of grupo) errores.push({ revisionId: r.revisionId, mensaje })
    }
  })

  await recalcularEnLoteSinFallar(Array.from(itemsAfectados))

  return { errores }
}

/**
 * Cambia el insumo de una línea que YA quedó en auto_match -- para
 * cuando el usuario revisa el automático y decide que no es el correcto
 * (pedido explícito: "mostrar también el automático para asegurarnos
 * que esté bien"). Borra la línea vieja de item_apu y agrega la nueva.
 */
export async function editarLineaAutoMatch(input: {
  revisionId: string
  nuevoInsumoId: string
  confirmarUnidad?: boolean
  conversion?: number | null
}): Promise<void> {
  const supabase = await createClient()

  const { data: fila, error: errorLectura } = await supabase
    .from("apu_import_revision")
    .select("apu_id, presupuesto_item_id, cantidad, unidad, item_apu_id, insumo_id_asignado")
    .eq("id", input.revisionId)
    .single()

  if (errorLectura) throw new Error(errorLectura.message)

  // "Corregir" al mismo insumo que ya tenía asignado no es una
  // corrección real -- pasa cuando alguien hace click de nuevo sobre la
  // fila ya seleccionada en la tabla de candidatos (bug reportado: eso
  // terminaba agregando el insumo 2 veces). Cortar acá evita el
  // insert+delete innecesario por completo, no solo el síntoma.
  if (fila.insumo_id_asignado === input.nuevoInsumoId) {
    return
  }

  const itemApuIdViejo = fila.item_apu_id

  // 1. Insertar la línea NUEVA primero -- se captura el id DIRECTO del
  // insert (antes se volvía a buscar por apu_id+insumo_id, pero esa
  // consulta es ambigua apenas hay 2 filas con el mismo insumo en el
  // mismo APU -- la vieja que se está por borrar Y la nueva recién
  // insertada) -- y .maybeSingle() fallaba en silencio (el error no se
  // revisaba), dejando item_apu_id en null. La próxima vez que se
  // "corrigiera" esa misma línea, ya no había itemApuIdViejo que borrar
  // -- los duplicados se quedaban para siempre. Usar el id del insert
  // directo elimina la ambigüedad de raíz.
  const { id: idNuevo } = await agregarInsumoApu({
    apuId: fila.apu_id,
    insumoId: input.nuevoInsumoId,
    cantidad: Number(fila.cantidad),
    unidadLinea: fila.unidad,
    confirmarUnidad: input.confirmarUnidad,
    conversion: input.conversion,
  })

  // 2. Mover la referencia de apu_import_revision a la línea nueva ANTES
  // de borrar la vieja -- si no, Postgres rechaza el DELETE con
  // "violates foreign key constraint apu_import_revision_item_apu_id_fkey"
  // porque esta misma fila todavía apunta a la vieja.
  const { error: errorUpdate } = await supabase
    .from("apu_import_revision")
    .update({ insumo_id_asignado: input.nuevoInsumoId, item_apu_id: idNuevo })
    .eq("id", input.revisionId)
  if (errorUpdate) throw new Error(errorUpdate.message)

  // 3. Ahora sí se puede borrar la línea vieja -- ya nada la referencia.
  if (itemApuIdViejo) {
    await eliminarInsumoApu(itemApuIdViejo)
  }

  await recalcularValorItemDesdeApu(fila.presupuesto_item_id)
}

/**
 * Análoga a editarLineaAutoMatch, para corregir un auto_match de equipo
 * (pestaña "Automáticos" de Equipo).
 */
export async function editarLineaAutoMatchEquipo(input: {
  revisionId: string
  nuevoEquipoId: string
}): Promise<void> {
  const supabase = await createClient()

  const { data: fila, error: errorLectura } = await supabase
    .from("apu_import_revision")
    .select("apu_id, presupuesto_item_id, cantidad, item_apu_id, equipo_categoria_id_asignado")
    .eq("id", input.revisionId)
    .single()

  if (errorLectura) throw new Error(errorLectura.message)

  // Mismo guard que editarLineaAutoMatch -- ver comentario ahí.
  if (fila.equipo_categoria_id_asignado === input.nuevoEquipoId) {
    return
  }

  const itemApuIdViejo = fila.item_apu_id

  const { id: idNuevo } = await agregarEquipoApu({
    apuId: fila.apu_id,
    equipoCategoriaId: input.nuevoEquipoId,
    cantidad: Number(fila.cantidad),
  })

  const { error: errorUpdate } = await supabase
    .from("apu_import_revision")
    .update({ equipo_categoria_id_asignado: input.nuevoEquipoId, item_apu_id: idNuevo })
    .eq("id", input.revisionId)
  if (errorUpdate) throw new Error(errorUpdate.message)

  if (itemApuIdViejo) {
    await eliminarInsumoApu(itemApuIdViejo)
  }

  await recalcularValorItemDesdeApu(fila.presupuesto_item_id)
}

/**
 * Para pintar la tabla del presupuesto: qué ítems tienen alguna línea de
 * apu_import_revision sin resolver todavía (estado 'pendiente' o
 * 'solicitud_pendiente'). Un ítem SIN ninguna fila acá, o con todas sus
 * filas en 'auto_match'/'resuelto', está completo.
 */
/**
 * Estado de APU de un ítem, para pintar la tabla del presupuesto -- 3
 * estados (reemplaza el viejo "pendiente sí/no"):
 *   - "rechazado": al menos una línea de apu_import_revision quedó
 *     rechazada (un admin rechazó la solicitud en /admin-insumos) --
 *     rojo, necesita que el ingeniero la revise.
 *   - "pendiente": no hay rechazados, pero al menos una línea sigue sin
 *     resolver (pendiente o solicitud_pendiente, esperando aprobación).
 *   - "listo": todas las líneas de este ítem están en auto_match o
 *     resuelto -- verde, "LISTO PARA SUBIR".
 * Un ítem sin ninguna fila en apu_import_revision no aparece en el mapa
 * de retorno (ni rojo, ni amarillo, ni verde -- no vino de un import).
 */
// ---------------------------------------------------------------------------
// Transporte -- roundtrip por Excel, sin catálogo ni similitud (ver
// diseño acordado con el usuario). obtenerPendientesTransporte arma los
// datos para el Excel que se descarga (incluye el valor ya cargado, si
// lo hay, para que el mismo archivo sirva para corregir);
// importarPreciosTransporte procesa el Excel ya diligenciado.
// ---------------------------------------------------------------------------

export async function obtenerPendientesTransporte(
  presupuestoItemIds: string[]
): Promise<FilaExportTransporte[]> {
  if (presupuestoItemIds.length === 0) return []

  const supabase = await createClient()
  const resultado: FilaExportTransporte[] = []

  for (let i = 0; i < presupuestoItemIds.length; i += 200) {
    const lote = presupuestoItemIds.slice(i, i + 200)
    const { data, error } = await supabase
      .from("apu_import_revision")
      .select(
        `
        id, descripcion_original, unidad, cantidad,
        presupuesto_items!inner (
          codigo, descripcion, unidad, cantidad,
          presupuestos ( proyectos ( nombre ) )
        ),
        transporte_precios ( valor_unitario )
      `
      )
      .eq("tipo", "TRANSPORTE")
      .in("presupuesto_item_id", lote)

    if (error) {
      throw new Error(error.message)
    }

    for (const fila of data ?? []) {
      const item = (fila as any).presupuesto_items
      const transportePrecioRaw = (fila as any).transporte_precios
      const transportePrecio = Array.isArray(transportePrecioRaw) ? transportePrecioRaw[0] : transportePrecioRaw

      resultado.push({
        revisionId: fila.id,
        proyectoNombre: item?.presupuestos?.proyectos?.nombre ?? null,
        itemCodigo: item?.codigo ?? "",
        itemDescripcion: item?.descripcion ?? "",
        itemUnidad: item?.unidad ?? null,
        itemCantidad: item?.cantidad ?? null,
        descripcionTransporte: fila.descripcion_original,
        unidadTransporte: fila.unidad,
        cantidadTransporte: Number(fila.cantidad),
        valorActual: transportePrecio?.valor_unitario ?? null,
      })
    }
  }

  return resultado
}

export type ResultadoEnvioSinSugerencias = {
  // líneas que ahora sí tienen sugerencias (el maestro cambió desde el import):
  // se quedan en "Revisar pendientes"
  lineasConSugerencia: number
  // líneas e insumos enviados a Aprobación de insumos
  lineas: number
  insumos: number
  solicitudesNuevas: number
}

/**
 * Botón "Enviar a aprobación los insumos sin sugerencias" (Presupuestos).
 * 1. Vuelve a buscar en el maestro las líneas de insumo pendientes sin
 *    candidatos de la versión vigente: desde el import pudieron entrar
 *    insumos (aprobados o recuperados). Las que encuentran algo guardan sus
 *    candidatos y se quedan para revisar.
 * 2. Las que siguen sin nada van a Aprobación de insumos con
 *    `enviar_insumos_sin_sugerencias`: una solicitud por insumo
 *    (descripción + unidad), y cada línea conserva su cantidad del Excel.
 */
export async function enviarInsumosSinSugerencias(presupuestoId: string): Promise<ResultadoEnvioSinSugerencias> {
  const supabase = await createClient()

  const { data: presupuesto, error: errorPresupuesto } = await supabase
    .from("presupuestos")
    .select("version_actual_id")
    .eq("id", presupuestoId)
    .maybeSingle()
  if (errorPresupuesto) throw new Error(errorPresupuesto.message)
  if (!presupuesto?.version_actual_id) throw new Error("El presupuesto no tiene versión vigente.")

  const lineas = await traerTodo<{ id: string; descripcion_original: string; candidatos: unknown }>((desde, hasta) =>
    supabase
      .from("apu_import_revision")
      .select("id, descripcion_original, candidatos, presupuesto_items!inner(version_id)")
      .eq("presupuesto_items.version_id", presupuesto.version_actual_id)
      .eq("tipo", "INSUMO")
      .eq("estado", "pendiente")
      .order("id")
      .range(desde, hasta)
  )
  const sinCandidatos = lineas.filter(
    (l) => (!Array.isArray(l.candidatos) || l.candidatos.length === 0) && l.descripcion_original?.trim()
  )

  // Una búsqueda por descripción, no por línea.
  const idsPorDescripcion = new Map<string, { original: string; ids: string[] }>()
  for (const l of sinCandidatos) {
    const clave = l.descripcion_original.trim().toLowerCase()
    const grupo = idsPorDescripcion.get(clave)
    if (grupo) grupo.ids.push(l.id)
    else idsPorDescripcion.set(clave, { original: l.descripcion_original, ids: [l.id] })
  }
  const grupos = Array.from(idsPorDescripcion.values())
  const candidatos = await candidatosInsumoPorTerminos(grupos.map((g) => g.original))

  const conSugerencia = grupos
    .map((g, i) => ({ ids: g.ids, candidatos: candidatos[i] }))
    .filter((g) => g.candidatos.length > 0)
  const tandas = conSugerencia.flatMap((g) => trocear(g.ids, 100).map((ids) => ({ ids, candidatos: g.candidatos })))
  await procesarEnLotes(tandas, 5, async ({ ids, candidatos: lista }) => {
    const { error } = await supabase
      .from("apu_import_revision")
      .update({ candidatos: lista })
      .in("id", ids)
      .eq("estado", "pendiente")
    if (error) throw new Error(error.message)
  })

  const { data, error } = await supabase.rpc("enviar_insumos_sin_sugerencias", { p_presupuesto_id: presupuestoId })
  if (error) throw new Error(error.message)
  const fila = (Array.isArray(data) ? data[0] : data) as
    | { lineas: number; insumos: number; solicitudes_nuevas: number }
    | undefined

  return {
    lineasConSugerencia: conSugerencia.reduce((n, g) => n + g.ids.length, 0),
    lineas: fila?.lineas ?? 0,
    insumos: fila?.insumos ?? 0,
    solicitudesNuevas: fila?.solicitudes_nuevas ?? 0,
  }
}

export async function importarPreciosTransporte(
  filas: FilaImportTransporte[]
): Promise<{ errores: { revisionId: string; mensaje: string }[]; actualizados: number; sinCambios: number }> {
  if (filas.length === 0) return { errores: [], actualizados: 0, sinCambios: 0 }

  const supabase = await createClient()
  const errores: { revisionId: string; mensaje: string }[] = []

  // 1. Validar formato ANTES de tocar la base -- no se adivina ni se
  // deja pasar un valor dudoso (mismo criterio que ErrorFilasInvalidas
  // en el import principal de page.tsx).
  const filasValidas: FilaImportTransporte[] = []
  for (const f of filas) {
    if (!f.revisionId) {
      errores.push({ revisionId: f.revisionId ?? "?", mensaje: "Falta el identificador de la línea (columna oculta del Excel)." })
      continue
    }
    if (typeof f.valorUnitario !== "number" || !Number.isFinite(f.valorUnitario) || f.valorUnitario < 0) {
      errores.push({ revisionId: f.revisionId, mensaje: "El valor no es un número válido (debe ser 0 o mayor)." })
      continue
    }
    filasValidas.push(f)
  }

  if (filasValidas.length === 0) return { errores, actualizados: 0, sinCambios: 0 }

  // 2. Traer las filas de apu_import_revision que el Excel dice resolver
  // -- el ID oculto es la ÚNICA fuente de verdad del match, nunca se
  // vuelve a matchear por texto. Un ID que no exista o no sea de tipo
  // TRANSPORTE se reporta como error explícito, no se ignora en
  // silencio (evita el "happy path bias" de asumir que el Excel subido
  // siempre está bien formado).
  const idsPedidos = filasValidas.map((f) => f.revisionId)
  const filaPorId = new Map<string, any>()
  for (let i = 0; i < idsPedidos.length; i += 200) {
    const lote = idsPedidos.slice(i, i + 200)
    const { data, error } = await supabase
      .from("apu_import_revision")
      .select(
        `
        id, apu_id, presupuesto_item_id, descripcion_original, unidad, tipo,
        presupuesto_items ( presupuestos ( proyecto_id ) )
      `
      )
      .in("id", lote)
    if (error) throw new Error(error.message)
    for (const f of data ?? []) filaPorId.set(f.id, f)
  }

  // 3. Traer los precios YA cargados -- para diffear en memoria y solo
  // escribir lo que de verdad cambió (decisión de diseño: nada de
  // "marcado de cambios" con estado extra, un solo fetch + comparación
  // en memoria alcanza a esta escala).
  const preciosExistentes = new Map<string, { id: string; valor_unitario: number }>()
  for (let i = 0; i < idsPedidos.length; i += 200) {
    const lote = idsPedidos.slice(i, i + 200)
    const { data, error } = await supabase
      .from("transporte_precios")
      .select("id, apu_import_revision_id, valor_unitario")
      .in("apu_import_revision_id", lote)
    if (error) throw new Error(error.message)
    for (const p of data ?? []) preciosExistentes.set(p.apu_import_revision_id, { id: p.id, valor_unitario: p.valor_unitario })
  }

  const userId = await obtenerUsuarioId()

  let sinCambios = 0
  const idsNuevos = new Set<string>() // revisionId sin transporte_precios previo -- necesitan item_apu nuevo
  const filasParaUpsert: {
    apu_import_revision_id: string
    proyecto_id: string | null
    presupuesto_item_id: string
    descripcion_original: string
    valor_unitario: number
    unidad: string | null
    cargado_por: string | null
  }[] = []

  for (const f of filasValidas) {
    const fila = filaPorId.get(f.revisionId)
    if (!fila) {
      errores.push({
        revisionId: f.revisionId,
        mensaje: "No se encontró esa línea -- ¿el Excel es de otro presupuesto o de una versión vieja?",
      })
      continue
    }
    if (fila.tipo !== "TRANSPORTE") {
      errores.push({ revisionId: f.revisionId, mensaje: "Esta línea no es de transporte." })
      continue
    }

    const existente = preciosExistentes.get(f.revisionId)
    if (existente && existente.valor_unitario === f.valorUnitario) {
      sinCambios++
      continue
    }
    if (!existente) idsNuevos.add(f.revisionId)

    filasParaUpsert.push({
      apu_import_revision_id: f.revisionId,
      proyecto_id: fila.presupuesto_items?.presupuestos?.proyecto_id ?? null,
      presupuesto_item_id: fila.presupuesto_item_id,
      descripcion_original: fila.descripcion_original,
      valor_unitario: f.valorUnitario,
      unidad: fila.unidad,
      cargado_por: userId ?? null,
    })
  }

  if (filasParaUpsert.length === 0) return { errores, actualizados: 0, sinCambios }

  // 4. Upsert por lotes -- el UNIQUE constraint en apu_import_revision_id
  // hace que esto sea "insertar si es nuevo, actualizar si ya existía"
  // sin tener que distinguir los dos casos en el UPDATE/INSERT en sí.
  const idPreciosPorRevisionId = new Map<string, string>()
  for (let i = 0; i < filasParaUpsert.length; i += 200) {
    const lote = filasParaUpsert.slice(i, i + 200)
    const { data, error } = await supabase
      .from("transporte_precios")
      .upsert(lote, { onConflict: "apu_import_revision_id" })
      .select("id, apu_import_revision_id")
    if (error) throw new Error(error.message)
    for (const p of data ?? []) idPreciosPorRevisionId.set(p.apu_import_revision_id, p.id)
  }

  // 5. Para las líneas NUEVAS (nunca habían tenido precio) hay que
  // crear el item_apu que las conecta al APU real -- las que ya tenían
  // precio (corrección) reusan el MISMO item_apu de antes, porque
  // apuntan al mismo transporte_precios.id, que solo cambió de valor.
  const filasNuevasParaItemApu = filasParaUpsert
    .filter((f) => idsNuevos.has(f.apu_import_revision_id))
    .map((f) => ({
      apu_id: filaPorId.get(f.apu_import_revision_id).apu_id as string,
      transporte_precio_id: idPreciosPorRevisionId.get(f.apu_import_revision_id)!,
      cantidad: 1,
      rendimiento: 1,
      tipo: "TRANSPORTE",
    }))

  const itemApuIdPorPrecioId = new Map<string, string>()
  const TAMANO_LOTE_ITEM_APU_TRANSPORTE = 500
  for (let i = 0; i < filasNuevasParaItemApu.length; i += TAMANO_LOTE_ITEM_APU_TRANSPORTE) {
    const lote = filasNuevasParaItemApu.slice(i, i + TAMANO_LOTE_ITEM_APU_TRANSPORTE)
    const { data, error } = await supabase.from("item_apu").insert(lote).select("id, transporte_precio_id")
    if (error) throw new Error(error.message)
    for (const row of data ?? []) itemApuIdPorPrecioId.set(row.transporte_precio_id, row.id)
  }

  // 6. Marcar resueltas las filas de apu_import_revision que eran
  // nuevas -- las que ya estaban resueltas (corrección) no cambian de
  // estado, solo su precio subyacente.
  // Cada fila lleva un item_apu_id distinto, así que no cabe en un solo
  // UPDATE -- pero ya no van en serie: de a 15 en paralelo (antes N viajes
  // uno detrás de otro).
  await procesarEnLotes(Array.from(idsNuevos), 15, async (revisionId) => {
    const precioId = idPreciosPorRevisionId.get(revisionId)
    const itemApuId = precioId ? itemApuIdPorPrecioId.get(precioId) : null
    const { error } = await supabase
      .from("apu_import_revision")
      .update({ estado: "resuelto", item_apu_id: itemApuId ?? null })
      .eq("id", revisionId)
    if (error) {
      errores.push({ revisionId, mensaje: `Se guardó el precio pero no se pudo marcar como resuelta: ${error.message}` })
    }
  })

  // 7. Recalcular -- una vez por ÍTEM afectado (no por línea), evita
  // recalcular el mismo APU varias veces si tenía más de una línea de
  // transporte cambiada.
  const itemsAfectados = Array.from(new Set(filasParaUpsert.map((f) => f.presupuesto_item_id)))
  const { fallidos } = await recalcularValoresItemsDesdeApu(itemsAfectados)
  // Igual que antes: si algún recálculo falla, la acción falla (no se
  // reporta éxito con valores viejos).
  if (fallidos.length > 0) throw new Error(`No se pudo recalcular el valor de ${fallidos.length} ítem(s).`)

  return { errores, actualizados: filasParaUpsert.length, sinCambios }
}

export type EstadoApuItem = "rechazado" | "pendiente" | "listo"

export type MotivoRechazoPorItem = { descripcion: string; motivo: string | null }

/**
 * Trae valor_unitario/valor_total ya recalculados de un grupo de ítems --
 * resolver algo en el diálogo de revisión (o cerrarlo) sí dispara
 * recalcularValorItemDesdeApu del lado del servidor (confirmado: el
 * valor en la base queda bien), pero el cliente nunca volvía a pedir ese
 * valor -- solo refrescaba los colores (obtenerEstadoApuPorItem), así
 * que la tabla se quedaba mostrando el precio VIEJO hasta recargar toda
 * la página. Se usa junto con obtenerEstadoApuPorItem, no en vez de.
 */
export async function obtenerValoresItems(
  presupuestoItemIds: string[]
): Promise<Record<string, { valorUnitario: number | null; valorTotal: number | null; apuId: string | null }>> {
  if (presupuestoItemIds.length === 0) return {}

  const supabase = await createClient()
  const resultado: Record<string, { valorUnitario: number | null; valorTotal: number | null; apuId: string | null }> = {}

  const filas = await seleccionarEnLotesPorIds(presupuestoItemIds, 200, async (lote) => {
    const { data, error } = await supabase
      .from("presupuesto_items")
      .select("id, valor_unitario, valor_total, apu_id")
      .in("id", lote)
    if (error) throw new Error(error.message)
    return data ?? []
  })
  for (const fila of filas) {
    resultado[fila.id] = { valorUnitario: fila.valor_unitario, valorTotal: fila.valor_total, apuId: fila.apu_id }
  }

  return resultado
}

// Ítem cuyo APU guardado no tiene el mismo número de líneas que su bloque
// en la hoja APU del Excel oficial. Solo se avisa (no bloquea).
export type DiferenciaLineasApu = { oficial: number; actual: number }

export type EstadoApuItems = {
  estados: Record<string, EstadoApuItem>
  motivosRechazo: Record<string, MotivoRechazoPorItem[]>
  // Líneas del APU guardado contra las del bloque del Excel
  // (presupuesto_items.lineas_apu_oficial), solo en ítems sin nada pendiente.
  diferenciasLineas: Record<string, DiferenciaLineasApu>
  itemIdsTransportePendiente: string[]
}

// UNA consulta (estado_apu_items, 20270101009600). Antes eran más de 12 en
// tandas de 200 ítems, 8 a la vez: en un presupuesto de 700 ítems la base
// tardaba más de 1 segundo en contestarlas.
async function estadoApuItems(filtro: { versionId: string } | { itemIds: string[] }): Promise<EstadoApuItems> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc(
    "estado_apu_items",
    "versionId" in filtro ? { p_version_id: filtro.versionId } : { p_items: filtro.itemIds }
  )
  if (error) throw new Error(error.message)
  const r = (data ?? {}) as any
  return {
    estados: r.estados ?? {},
    motivosRechazo: r.motivos ?? {},
    diferenciasLineas: r.diferencias ?? {},
    itemIdsTransportePendiente: r.transporte ?? [],
  }
}

export async function obtenerEstadoApuPorItem(presupuestoItemIds: string[]): Promise<EstadoApuItems> {
  if (presupuestoItemIds.length === 0)
    return { estados: {}, motivosRechazo: {}, diferenciasLineas: {}, itemIdsTransportePendiente: [] }
  return estadoApuItems({ itemIds: presupuestoItemIds })
}

// ---------------------------------------------------------------------------
// Versiones combinadas -- traen los ítems Y su estado de APU en UNA sola
// llamada de servidor, en vez de dos llamadas secuenciales desde el
// cliente (cargarItemsDePresupuesto, después obtenerEstadoApuPorItem).
// Antes eso causaba un salto visible: la tabla aparecía sin colores, y
// los colores llegaban un momento después en un segundo render. Con esto,
// el cliente recibe todo junto y pinta la tabla YA con sus colores desde
// el primer render.
// ---------------------------------------------------------------------------

export type ItemsConEstadoApu = {
  items: ItemPresupuesto[]
  estados: Record<string, EstadoApuItem>
  motivosRechazo: Record<string, MotivoRechazoPorItem[]>
  diferenciasLineas: Record<string, DiferenciaLineasApu>
  // Ítems con al menos una línea de transporte sin precio -- se trae acá
  // junto con lo demás (no como llamada aparte) para que el banner de
  // transporte pinte bien desde el primer render, mismo motivo por el
  // que estados/motivosRechazo ya viajan juntos con items.
  itemIdsTransportePendiente: string[]
}

export async function cargarItemsConEstadoApu(presupuestoId: string): Promise<ItemsConEstadoApu> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("presupuestos").select("version_actual_id").eq("id", presupuestoId).single()
  if (error) throw new Error(error.message)
  if (!data.version_actual_id)
    return { items: [], estados: {}, motivosRechazo: {}, diferenciasLineas: {}, itemIdsTransportePendiente: [] }
  return cargarVersionConEstadoApu(data.version_actual_id)
}

export async function cargarVersionConEstadoApu(versionId: string): Promise<ItemsConEstadoApu> {
  const [items, estado] = await Promise.all([cargarVersion(versionId), estadoApuItems({ versionId })])
  return { items, ...estado }
}

// Desperdicio de la versión (20270101003700): las líneas de insumo de sus APU
// por texto del Excel, aprobadas y pendientes, para el diálogo "Desperdicio".
export async function listarInsumosDesperdicio(versionId: string): Promise<DatosDesperdicio> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("insumos_para_desperdicio", { p_version_id: versionId })
  if (error) throw new Error(error.message)
  return mapearDatosDesperdicio(data)
}

// Guarda el % general de la versión vigente y sus excepciones por línea del
// Excel (lista completa; 0 = sin desperdicio). La base lo aplica a todas
// las líneas de insumo, también a las que entren después, y recalcula.
export async function fijarDesperdicioPresupuesto(
  versionId: string,
  general: number,
  excepciones: { clave: string; porcentaje: number }[]
): Promise<{ excepciones: number; lineas: number; valorAntes: number; valorDespues: number }> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("fijar_desperdicio_presupuesto", {
    p_version_id: versionId,
    p_general: general,
    p_excepciones: excepciones,
  })
  if (error) throw new Error(error.message)
  const r = (data ?? {}) as Record<string, unknown>
  return {
    excepciones: Number(r.excepciones ?? 0),
    lineas: Number(r.lineas ?? 0),
    valorAntes: Number(r.valor_antes ?? 0),
    valorDespues: Number(r.valor_despues ?? 0),
  }
}

// Versión vigente para compararla con el Excel antes de crear una versión nueva
// (20270101005300; la comparación está en lib/comparar-version.ts).
export async function datosCompararVersion(presupuestoId: string): Promise<ItemVigenteComparar[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("datos_comparar_version", { p_presupuesto_id: presupuestoId })
  if (error) throw new Error(error.message)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data as any[]) ?? []).map((i) => ({
    codigo: String(i.codigo),
    descripcion: String(i.descripcion ?? ""),
    unidad: i.unidad ?? null,
    cantidad: i.cantidad != null ? Number(i.cantidad) : null,
    precioOficial: i.precio_oficial != null ? Number(i.precio_oficial) : null,
    esHoja: Boolean(i.es_hoja),
    tieneApu: Boolean(i.tiene_apu),
    modalidad: i.modalidad ?? null,
    conRequisiciones: Boolean(i.con_requisiciones),
    conContratos: Boolean(i.con_contratos),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    lineas: (Array.isArray(i.lineas) ? i.lineas : []).map((l: any) => ({
      tipo: String(l.tipo ?? ""),
      descripcion: String(l.descripcion ?? ""),
      unidad: l.unidad ?? null,
      cantidad: l.cantidad != null ? Number(l.cantidad) : null,
    })),
  }))
}

// ---------------------------------------------------------------------------
// Conversión de unidad pendiente (20270101005400): líneas de insumo del APU en
// otra unidad que la del insumo y sin conversión. La requisición se pide en la
// unidad de compra, así que esas líneas no se pueden pedir hasta escribirla. Lo
// usa el aviso de Elaboración de presupuestos (al llegar desde Mis pendientes).
// ---------------------------------------------------------------------------

export type LineaConversionPendiente = {
  apuId: string
  insumo: string
  unidadLinea: string | null
  umInsumo: string | null
}

export async function lineasConConversionPendiente(apuIds: string[]): Promise<LineaConversionPendiente[]> {
  const supabase = await createClient()
  const unicos = Array.from(new Set(apuIds.filter(Boolean)))
  const resultado: LineaConversionPendiente[] = []
  for (let i = 0; i < unicos.length; i += 100) {
    const filas = await traerTodo<{
      apu_id: string
      unidad: string | null
      factor_unidad: number | null
      insumo: { descripcion: string | null; u_m: string | null } | null
    }>((desde, hasta) =>
      supabase
        .from("item_apu")
        .select("id, apu_id, unidad, factor_unidad, insumo:maestro_insumos!item_apu_insumo_id_fkey(descripcion, u_m)")
        .in("apu_id", unicos.slice(i, i + 100))
        .not("insumo_id", "is", null)
        .eq("factor_unidad", 1)
        .not("unidad", "is", null)
        .order("id")
        .range(desde, hasta) as never
    )
    for (const f of filas) {
      if (conversionPendiente(f.unidad, f.insumo?.u_m ?? null, Number(f.factor_unidad ?? 1))) {
        resultado.push({ apuId: f.apu_id, insumo: f.insumo?.descripcion ?? "Insumo", unidadLinea: f.unidad, umInsumo: f.insumo?.u_m ?? null })
      }
    }
  }
  return resultado
}

// Versión nueva copiando la vigente y aplicando solo lo que cambió en el Excel
// (20270101005400). Devuelve los ítems nuevos y los que hay que volver a
// importar (su APU cambió), con el APU de la copia.
export type CambiosVersionExcel = {
  quitar: string[]
  cambios: {
    codigo: string
    descripcion: string
    unidad: string | null
    cantidad: number | null
    precio_oficial: number | null
    trae_descripcion: boolean
    trae_unidad: boolean
    trae_cantidad: boolean
    trae_precio: boolean
  }[]
  nuevos: {
    codigo: string
    codigo_padre: string | null
    nivel: number
    descripcion: string
    unidad: string | null
    cantidad: number | null
    precio_oficial: number | null
    es_global: boolean
  }[]
  rehacer: string[]
}

export type ItemRehecho = { codigo: string; itemId: string; apuAnterior: string | null }

export type ResultadoVersionExcel = {
  versionId: string
  quitados: string[]
  noQuitados: { codigo: string; motivo: string }[]
  cambiados: number
  nuevos: Record<string, string>
  rehacer: ItemRehecho[]
  solicitudesCerradas: number
}

export async function crearVersionConDiferencias(
  presupuestoId: string,
  nombre: string,
  cambios: CambiosVersionExcel
): Promise<ResultadoVersionExcel> {
  if (!nombre.trim()) throw new Error("Escribe el nombre de la versión.")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("crear_version_con_diferencias", {
    p_presupuesto_id: presupuestoId,
    p_nombre: nombre.trim(),
    p_cambios: cambios,
  })
  if (error) throw new Error(error.message)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = data as any
  return {
    versionId: String(r.version.id),
    quitados: (r.quitados ?? []).map(String),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    noQuitados: (r.no_quitados ?? []).map((x: any) => ({ codigo: String(x.codigo), motivo: String(x.motivo) })),
    cambiados: Number(r.cambiados ?? 0),
    nuevos: r.nuevos ?? {},
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rehacer: (r.rehacer ?? []).map((x: any) => ({ codigo: String(x.codigo), itemId: String(x.item_id), apuAnterior: x.apu_anterior ?? null })),
    solicitudesCerradas: Number(r.solicitudes_cerradas ?? 0),
  }
}

export type ResultadoReutilizarItems = {
  resueltas: number
  solicitudes: number
  rechazadas: number
  // Líneas puestas a mano en el editor que pasaron al APU nuevo, y las que no
  // pasaron porque el Excel ya trae ese mismo recurso.
  lineasAMano: number
  lineasAManoRepetidas: number
  // Mano de obra dividida en trabajos que se conservó / que se perdió porque el
  // Excel ya no trae mano de obra para el ítem.
  divisiones: number
  divisionesPerdidas: number
  // Líneas de la mano de obra que pide la modalidad que se conservaron.
  moModalidad: number
  modalidades: number
  erroresModalidades: { codigo: string; error: string }[]
  solicitudesCerradas: number
}

// Después de volver a importar el APU de esos ítems: lo decidido en la copia
// pasa al APU nuevo y se vuelve a aplicar la modalidad (20270101005400).
export async function reutilizarDecisionesItems(presupuestoId: string, items: ItemRehecho[]): Promise<ResultadoReutilizarItems> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("reutilizar_decisiones_items", {
    p_presupuesto_id: presupuestoId,
    p_items: items.map((i) => ({ item_id: i.itemId, apu_anterior: i.apuAnterior })),
  })
  if (error) throw new Error(error.message)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = data as any
  return {
    resueltas: Number(r.resueltas ?? 0),
    solicitudes: Number(r.solicitudes ?? 0),
    rechazadas: Number(r.rechazadas ?? 0),
    lineasAMano: Number(r.lineas_a_mano ?? 0),
    lineasAManoRepetidas: Number(r.lineas_a_mano_repetidas ?? 0),
    divisiones: Number(r.divisiones ?? 0),
    divisionesPerdidas: Number(r.divisiones_perdidas ?? 0),
    moModalidad: Number(r.mo_modalidad ?? 0),
    modalidades: Number(r.modalidades ?? 0),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    erroresModalidades: (r.errores_modalidades ?? []).map((e: any) => ({ codigo: String(e.codigo), error: String(e.error) })),
    solicitudesCerradas: Number(r.solicitudes_cerradas ?? 0),
  }
}
