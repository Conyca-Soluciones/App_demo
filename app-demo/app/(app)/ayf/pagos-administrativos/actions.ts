"use server"

import { createClient } from "@/lib/supabase/server"
import { obtenerUsuarioId, requerirPestana } from "@/lib/permisos"
import { listarCuadrosPagosAdmin, type FiltrosCuadrosPagosAdmin } from "@/lib/requisiciones-admin-db"
import { limiteBusqueda } from "@/lib/busqueda"
import { documentoFormateado } from "@/lib/terceros"
import type { ResultadoAccion } from "@/lib/caja-menor"
import {
  datosParaBorrador,
  itemParaGuardar,
  leerDatosBorrador,
  mapDetalleReqAdmin,
  mapFilaReqAdmin,
  mapOpciones,
  mapSaldosReqAdmin,
  validarRequisicionAdmin,
  metodoDelCuadro,
  type BorradorPagoAdmin,
  type CuentaReqAdmin,
  type DatosBorradorPagoAdmin,
  type ItemFormReqAdmin,
  type OpcionesReqAdmin,
  type RequisicionAdminDetalle,
  type RequisicionAdminFila,
  type SaldoReqAdmin,
  type SoporteReqAdmin,
  type TipoFormReqAdmin,
} from "@/lib/requisiciones-admin"

// Requisiciones administrativas: las hace cualquier usuario con sesión (no hay
// pestaña ni acción en la matriz). Todo pasa por funciones de la base
// (20261202000000), que vuelven a validar y exigen la sesión.

async function clienteConSesion() {
  if (!(await obtenerUsuarioId())) throw new Error("Inicia sesión.")
  return createClient()
}

// Los cuadros de pagos: pestaña ayf.pagos_administrativos de la matriz de
// Roles (20270101001400). El buscador de terceros y las cuentas siguen solo con
// sesión: también los usan Generar OC, actas y contratistas.
async function clienteConPestana() {
  await requerirPestana("ayf.pagos_administrativos")
  return createClient()
}

export async function opcionesRequisicionAdmin(): Promise<OpcionesReqAdmin> {
  const supabase = await clienteConPestana()
  const { data, error } = await supabase.rpc("opciones_requisicion_admin")
  if (error) throw new Error(error.message)
  return mapOpciones(data)
}

// Terceros inscritos (transferencia): por nombre o documento.
export async function buscarTercerosRequisicionAdmin(
  termino: string
): Promise<{ id: string; etiqueta: string; subetiqueta: string }[]> {
  const supabase = await clienteConSesion()
  const { data, error } = await supabase.rpc("buscar_terceros_requisicion_admin", {
    p_q: termino,
    p_limite: limiteBusqueda(termino),
  })
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map((t) => ({
    id: t.id,
    etiqueta: t.razon_social,
    subetiqueta: `${t.tipo_documento} ${documentoFormateado({ tipoDocumento: t.tipo_documento, numeroDocumento: t.numero_documento, dv: t.dv })}`,
  }))
}

export async function cuentasTerceroRequisicionAdmin(terceroId: string): Promise<CuentaReqAdmin[]> {
  const supabase = await clienteConSesion()
  const { data, error } = await supabase.rpc("cuentas_tercero_requisicion_admin", { p_tercero_id: terceroId })
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map((c) => ({
    id: c.id,
    banco: c.banco,
    tipoCuenta: c.tipo_cuenta,
    numeroCuenta: c.numero_cuenta,
    verificada: Boolean(c.verificada),
  }))
}

// Cada ítem lleva su método (transferencia o PSE); el del cuadro es el de sus
// ítems o "mixto" (la base lo vuelve a calcular).
function revisar(items: ItemFormReqAdmin[], tipo: TipoFormReqAdmin = "cuadro") {
  const errores = validarRequisicionAdmin(items, tipo)
  if (errores.length > 0) {
    const e = errores[0]
    throw new Error(e.indice >= 0 ? `Ítem ${e.indice + 1}: ${e.mensaje}` : e.mensaje)
  }
  return { metodo: metodoDelCuadro(items), payload: items.map((it) => itemParaGuardar(it)) }
}

// Las que cambian algo devuelven ResultadoAccion: en producción Next.js esconde el
// mensaje de un error lanzado y no se vería el motivo.
async function resultado<T>(f: () => Promise<T>, porDefecto: string): Promise<ResultadoAccion<T>> {
  try {
    return { ok: true, valor: await f() }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : porDefecto }
  }
}

export async function crearRequisicionAdmin(items: ItemFormReqAdmin[]): Promise<ResultadoAccion<string>> {
  return resultado(async () => {
    const { metodo, payload } = revisar(items)
    const supabase = await clienteConPestana()
    const { data, error } = await supabase.rpc("crear_requisicion_admin", { p_metodo: metodo, p_items: payload })
    if (error) throw new Error(error.message)
    return data as string
  }, "No se pudo enviar el cuadro de pagos.")
}

// Nómina (20270101008500): un cuadro con tipo 'nomina', solo por transferencia
// y con el soporte opcional; después sigue el mismo camino (Gerencia, consolidado).
export async function crearNominaAdmin(items: ItemFormReqAdmin[]): Promise<ResultadoAccion<string>> {
  return resultado(async () => {
    const { payload } = revisar(items, "nomina")
    const supabase = await clienteConPestana()
    const { data, error } = await supabase.rpc("crear_nomina_admin", { p_items: payload })
    if (error) throw new Error(error.message)
    return data as string
  }, "No se pudo enviar la nómina.")
}

// Por aprobar: la modifica. Rechazada: la corrige y vuelve a A&F (mismo número).
// La base lee el tipo del cuadro (cuadro o nómina) y aplica sus reglas.
export async function modificarRequisicionAdmin(
  id: string,
  items: ItemFormReqAdmin[],
  tipo: TipoFormReqAdmin = "cuadro"
): Promise<ResultadoAccion<null>> {
  return resultado(async () => {
    const { metodo, payload } = revisar(items, tipo)
    const supabase = await clienteConPestana()
    const { error } = await supabase.rpc("modificar_requisicion_admin", { p_id: id, p_metodo: metodo, p_items: payload })
    if (error) throw new Error(error.message)
    return null
  }, "No se pudo modificar.")
}

export async function cancelarRequisicionAdmin(id: string, motivo: string): Promise<ResultadoAccion<null>> {
  return resultado(async () => {
    if (!motivo.trim()) throw new Error("El motivo es obligatorio.")
    const supabase = await clienteConPestana()
    const { error } = await supabase.rpc("cancelar_requisicion_admin", { p_id: id, p_motivo: motivo.trim() })
    if (error) throw new Error(error.message)
    return null
  }, "No se pudo cancelar.")
}

// ---------------------------------------------------------------------------
// Saldos de anticipos (20270101009200): los de mis cuadros y los de los cuadros que revisé.

export async function listarSaldosReqAdmin(): Promise<SaldoReqAdmin[]> {
  const supabase = await clienteConPestana()
  const { data, error } = await supabase.rpc("listar_saldos_req_admin")
  if (error) throw new Error(error.message)
  return mapSaldosReqAdmin(data)
}

// Soporte de un pago en un cuadro o nómina ya enviados o aprobados: quien lo hizo y, en
// nómina, Recursos Humanos (20270101009900). El navegador ya subió el archivo. Devuelve
// la ruta del soporte anterior para borrar su archivo (null si otro pago lo usa).
export async function guardarSoportePagoAdmin(itemId: string, soporte: SoporteReqAdmin): Promise<ResultadoAccion<string | null>> {
  return resultado(async () => {
    const supabase = await clienteConPestana()
    const { data, error } = await supabase.rpc("guardar_soporte_pago_admin", { p_item: itemId, p_soporte: soporte })
    if (error) throw new Error(error.message)
    return (data as string | null) ?? null
  }, "No se pudo guardar el soporte.")
}

// "Listo para pagar": crea el pago administrativo del saldo. Sin soporte nuevo va con
// el del anticipo.
export async function solicitarSaldoReqAdmin(
  itemId: string,
  soporte: SoporteReqAdmin | null,
  observaciones: string
): Promise<ResultadoAccion<string>> {
  return resultado(async () => {
    const supabase = await clienteConPestana()
    const { data, error } = await supabase.rpc("solicitar_saldo_req_admin", {
      p_item_id: itemId,
      p_soporte: soporte,
      p_observaciones: observaciones.trim() || null,
    })
    if (error) throw new Error(error.message)
    return data as string
  }, "No se pudo pedir el saldo.")
}

// "No se va a pagar": sale de pendientes, con el motivo en el historial.
export async function cerrarSaldoReqAdmin(itemId: string, motivo: string): Promise<ResultadoAccion<null>> {
  return resultado(async () => {
    if (!motivo.trim()) throw new Error("Escribe por qué no se va a pagar el saldo.")
    const supabase = await clienteConPestana()
    const { error } = await supabase.rpc("cerrar_saldo_req_admin", { p_item_id: itemId, p_motivo: motivo.trim() })
    if (error) throw new Error(error.message)
    return null
  }, "No se pudo cerrar el saldo.")
}

// Mis requisiciones, una página de 50 (la más reciente primero).
export async function listarMisRequisicionesAdmin(
  filtros: FiltrosCuadrosPagosAdmin = {},
  pagina = 0
): Promise<{ filas: RequisicionAdminFila[]; hayMas: boolean }> {
  const supabase = await clienteConPestana()
  return listarCuadrosPagosAdmin(supabase, true, filtros, pagina)
}

// Quien la hizo o A&F / Gerencia (la base lo revisa).
export async function obtenerRequisicionAdmin(id: string): Promise<RequisicionAdminDetalle> {
  const supabase = await clienteConPestana()
  const { data, error } = await supabase.rpc("detalle_requisicion_admin", { p_id: id })
  if (error) throw new Error(error.message)
  return mapDetalleReqAdmin(data)
}

// ---------------------------------------------------------------------------
// Borrador (20270101008800): uno por persona y tipo (cuadro o nómina). La RLS
// deja leer y escribir solo el propio. Las que cambian algo devuelven
// ResultadoAccion (en producción Next.js esconde el mensaje de un error lanzado).

export async function obtenerBorradorPagoAdmin(tipo: TipoFormReqAdmin): Promise<BorradorPagoAdmin | null> {
  const supabase = await clienteConPestana()
  const uid = await obtenerUsuarioId()
  const { data, error } = await supabase
    .from("requisiciones_admin_borradores")
    .select("datos, actualizado_at")
    .eq("usuario_id", uid!)
    .eq("tipo", tipo)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  return { ...leerDatosBorrador(data.datos, tipo), actualizadoAt: data.actualizado_at as string }
}

export async function guardarBorradorPagoAdmin(
  tipo: TipoFormReqAdmin,
  datos: DatosBorradorPagoAdmin
): Promise<ResultadoAccion<string>> {
  try {
    if (datos.items.length === 0) return { ok: false, error: "Agrega al menos un ítem para guardar el borrador." }
    const supabase = await clienteConPestana()
    const uid = await obtenerUsuarioId()
    const actualizadoAt = new Date().toISOString()
    const { error } = await supabase
      .from("requisiciones_admin_borradores")
      .upsert(
        { usuario_id: uid!, tipo, datos: datosParaBorrador(datos), actualizado_at: actualizadoAt },
        { onConflict: "usuario_id,tipo" }
      )
    if (error) return { ok: false, error: error.message }
    return { ok: true, valor: actualizadoAt }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar el borrador." }
  }
}

export async function descartarBorradorPagoAdmin(tipo: TipoFormReqAdmin): Promise<ResultadoAccion<null>> {
  try {
    const supabase = await clienteConPestana()
    const uid = await obtenerUsuarioId()
    const { error } = await supabase
      .from("requisiciones_admin_borradores")
      .delete()
      .eq("usuario_id", uid!)
      .eq("tipo", tipo)
    if (error) return { ok: false, error: error.message }
    return { ok: true, valor: null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo descartar el borrador." }
  }
}

// ---------------------------------------------------------------------------
// Revisión antes de Gerencia (20270101008900): quien tiene revisor (Admin ›
// Usuarios y accesos) manda sus cuadros y nóminas primero a esa persona.

export type InfoRevisionPagosAdmin = {
  miRevisor: string | null // quién revisa lo mío (nombre); null = directo a Gerencia
  reviso: boolean // reviso los de alguien: se muestra la pestaña "Por revisar"
}

export async function infoRevisionPagosAdmin(): Promise<InfoRevisionPagosAdmin> {
  const supabase = await clienteConPestana()
  const { data, error } = await supabase.rpc("info_revision_pagos_admin")
  if (error) throw new Error(error.message)
  const d = (data ?? {}) as { mi_revisor?: string | null; reviso?: boolean }
  return { miRevisor: d.mi_revisor ?? null, reviso: Boolean(d.reviso) }
}

export async function listarRequisicionesAdminPorRevisar(tipo: TipoFormReqAdmin): Promise<RequisicionAdminFila[]> {
  const supabase = await clienteConPestana()
  const { data, error } = await supabase.rpc("listar_requisiciones_admin_por_revisar", {
    p_tipos: tipo === "nomina" ? ["nomina"] : ["cuadro"],
  })
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map(mapFilaReqAdmin)
}

// Pasar a Gerencia (crea los pagos por aprobar) o devolver con motivo.
export async function revisarRequisicionAdmin(id: string, pasar: boolean, motivo: string): Promise<ResultadoAccion<null>> {
  try {
    if (!pasar && !motivo.trim()) return { ok: false, error: "Escribe el motivo de la devolución." }
    const supabase = await clienteConPestana()
    const { error } = await supabase.rpc("revisar_requisicion_admin", {
      p_id: id,
      p_pasar: pasar,
      p_motivo: motivo.trim() || null,
    })
    if (error) return { ok: false, error: error.message }
    return { ok: true, valor: null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar la revisión." }
  }
}
