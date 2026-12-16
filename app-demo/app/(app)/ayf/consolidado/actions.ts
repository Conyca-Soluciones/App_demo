"use server"

import { createClient } from "@/lib/supabase/server"
import { obtenerPermisosRol, requerirAccion, requerirPestana } from "@/lib/permisos"
import { cortarPagina, rangoPagina } from "@/lib/paginacion"
import { COMODIN_LISTAR, limiteBusqueda, puedeBuscar } from "@/lib/busqueda"
import { CAMPOS_PAGO, CAMPOS_PAGO_TERCERO_INNER, filtrarSemanaCreacion, conProyectos, mapPago, rangosCreacion } from "@/lib/pagos-db"
import { documentoFormateado, soloDigitos } from "@/lib/terceros"
import { traerTodo } from "@/lib/supabase/traer-todo"
import { BUCKET_SOPORTE, buscarSoportesDePagos } from "@/lib/soportes-pagos-db"
import {
  BUCKETS_DESCARGA,
  MAXIMO_PAGOS_DESCARGA,
  TANDA_FIRMAS_DESCARGA,
  TANDA_PAGOS_DESCARGA,
  type ArchivoDescarga,
  type PaginaDescarga,
} from "@/lib/descarga-consolidado"
import type { ResultadoAccion } from "@/lib/caja-menor"
import {
  PESTANA_CONSOLIDADO,
  esClaveConsolidado,
  type ComentarioPago,
  type ConteoEtapas,
  type FilaLiquidacion,
  type FiltrosConsolidado,
  type Pago,
  type ResultadoLiquidacion,
  type SoportePago,
  type TipoComentarioPago,
} from "@/lib/pagos"

// Cada consolidado es su propia pestaña (ayf.consolidado_<clave>). La base
// también lo exige: solo devuelve los pagos de los consolidados que se ven.
async function idConsolidado(clave: string): Promise<string> {
  if (!esClaveConsolidado(clave)) throw new Error("Consolidado no válido.")
  await requerirPestana(PESTANA_CONSOLIDADO(clave))
  const supabase = await createClient()
  const { data, error } = await supabase.from("consolidados").select("id").eq("clave", clave).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("El consolidado no existe o no tienes acceso.")
  return (data as any).id
}

// Años o semanas elegidos: enteros en el rango, sin repetir (como mucho 53).
function enteros(lista: number[] | undefined, min: number, max: number, nombre: string): number[] {
  const unicos = [...new Set(lista ?? [])]
  if (unicos.length > 53 || unicos.some((n) => !Number.isInteger(n) || n < min || n > max)) {
    throw new Error(`El filtro tiene ${nombre}.`)
  }
  return unicos
}

// La consulta del consolidado con los filtros (sin paginar): la usan la lista,
// el Excel de liquidación y "Enviar a liquidar los filtrados". Todo se filtra
// en la base: el consolidado, el año, la semana y la etapa usan los índices;
// el nombre del tercero, un join !inner en la misma consulta.
function consultaConsolidado(supabase: any, consolidadoId: string, filtros: FiltrosConsolidado, campos?: string) {
  const tercero = filtros.tercero?.trim()
  let query: any = supabase.from("pagos").select(campos ?? (tercero ? CAMPOS_PAGO_TERCERO_INNER : CAMPOS_PAGO))

  query = query.eq("consolidado_id", consolidadoId).not("semana", "is", null)
  const anios = enteros(filtros.anios, 2020, 2100, "un año no válido")
  const semanas = enteros(filtros.semanas, 1, 53, "una semana no válida")
  if (anios.length > 0) query = query.in("anio", anios)
  if (semanas.length > 0) query = query.in("semana", semanas)
  query = filtrarSemanaCreacion(query, filtros)
  if (filtros.estado) query = query.eq("estado", filtros.estado)
  else if (!filtros.incluirAnulados) query = query.neq("estado", "anulado")
  if (filtros.soloConNovedad) query = query.not("novedad", "is", null)
  if (tercero) query = query.ilike("tercero.razon_social", `%${tercero}%`)
  // Las etapas son de los pagos aprobados (los anulados o en dispersión, en "Todos").
  if (filtros.etapa === "preparacion") query = query.eq("estado", "aprobado").is("liquidacion_estado", null)
  else if (filtros.etapa === "dispersado") query = query.eq("estado", "dispersado").eq("liquidacion_estado", "liquidado")
  // Liquidados = los que van por dispersor; los PSE liquidados, en su pestaña (20270101000400).
  else if (filtros.etapa === "liquidado") query = query.eq("estado", "aprobado").eq("liquidacion_estado", "liquidado").eq("pago_es_pse", false)
  else if (filtros.etapa === "pse") query = query.eq("estado", "aprobado").eq("liquidacion_estado", "liquidado").eq("pago_es_pse", true)
  else if (filtros.etapa && filtros.etapa !== "todos") query = query.eq("estado", "aprobado").eq("liquidacion_estado", filtros.etapa)

  return query
    .order("anio", { ascending: false, nullsFirst: false })
    .order("semana", { ascending: false, nullsFirst: false })
    .order("referencia", { ascending: true, nullsFirst: false })
    .order("aprobado_en", { ascending: true })
    .order("id", { ascending: true })
}

// Una página (50) del consolidado, con el soporte de cada pago.
export async function listarConsolidado(
  clave: string,
  filtros: FiltrosConsolidado = {},
  pagina = 0
): Promise<{ pagos: Pago[]; hayMas: boolean; soportes: Record<string, SoportePago>; dispersores: Record<string, string> }> {
  const consolidadoId = await idConsolidado(clave)
  const supabase = await createClient()
  const { data, error } = await consultaConsolidado(supabase, consolidadoId, filtros).range(...rangoPagina(pagina))
  if (error) throw new Error(error.message)
  const { filas, hayMas } = cortarPagina((data ?? []) as any[])
  const pagos = await conProyectos(supabase, filas.map(mapPago))
  const dispersados = pagos.filter((p) => p.estado === "dispersado").map((p) => p.id)
  const [soportes, dispersores] = await Promise.all([buscarSoportesDePagos(supabase, pagos), soportesDispersor(supabase, dispersados)])
  return { pagos, hayMas, soportes, dispersores }
}

// El soporte individual del dispersor de cada pago dispersado: pago -> nombre del PDF.
async function soportesDispersor(supabase: any, ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {}
  const { data, error } = await supabase.from("dispersion_pagos").select("pago_id, soporte_nombre").in("pago_id", ids).is("rebotado_en", null)
  if (error) throw new Error(error.message)
  return Object.fromEntries(((data ?? []) as any[]).map((d) => [d.pago_id, d.soporte_nombre]))
}

// Cuántos pagos hay en cada pestaña con los años y semanas elegidos.
export async function conteoEtapasConsolidado(clave: string, filtros: FiltrosConsolidado = {}): Promise<ConteoEtapas> {
  const consolidadoId = await idConsolidado(clave)
  const supabase = await createClient()
  // La semana de creación solo se manda si se eligió (20261219000000).
  const rangos = rangosCreacion(filtros)
  const { data, error } = await supabase.rpc("conteo_etapas_consolidado", {
    p_consolidado_id: consolidadoId,
    p_anios: enteros(filtros.anios, 2020, 2100, "un año no válido"),
    p_semanas: enteros(filtros.semanas, 1, 53, "una semana no válida"),
    ...(rangos.length > 0 ? { p_creado_desde: rangos.map((r) => r.desde), p_creado_hasta: rangos.map((r) => r.hasta) } : {}),
  })
  if (error) throw new Error(error.message)
  const c = (data ?? {}) as Record<string, number>
  // "Todos" sin los anulados, salvo "Mostrar anulados" (2026-11-25): se restan con los mismos filtros.
  if (!filtros.incluirAnulados && filtros.estado !== "anulado" && Number(c.todos ?? 0) > 0) {
    let q: any = supabase
      .from("pagos")
      .select("id", { count: "exact", head: true })
      .eq("consolidado_id", consolidadoId)
      .not("semana", "is", null)
      .eq("estado", "anulado")
    const anios = enteros(filtros.anios, 2020, 2100, "un año no válido")
    const semanas = enteros(filtros.semanas, 1, 53, "una semana no válida")
    if (anios.length > 0) q = q.in("anio", anios)
    if (semanas.length > 0) q = q.in("semana", semanas)
    q = filtrarSemanaCreacion(q, filtros)
    const { count, error: errAnulados } = await q
    if (errAnulados) throw new Error(errAnulados.message)
    c.todos = Math.max(Number(c.todos ?? 0) - (count ?? 0), 0)
  }
  return {
    preparacion: Number(c.preparacion ?? 0),
    por_liquidar: Number(c.por_liquidar ?? 0),
    observado: Number(c.observado ?? 0),
    liquidado: Number(c.liquidado ?? 0),
    pse: Number(c.pse ?? 0),
    dispersado: Number(c.dispersado ?? 0),
    todos: Number(c.todos ?? 0),
  }
}

// Un pago (para refrescar la fila después de una acción).
export async function obtenerPagoConsolidado(pagoId: string): Promise<Pago> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("pagos").select(CAMPOS_PAGO).eq("id", pagoId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("El pago no existe o no tienes acceso.")
  return (await conProyectos(supabase, [mapPago(data)]))[0]
}

// ------------------------------------------------------------ liquidación

// Financiera: los elegidos, o TODOS los que están en preparación con los filtros.
// Los que no tienen cuenta bancaria (y no son PSE) se quedan en Preparación
// (20270101000300): sinCuenta dice cuántos.
// sinVerificar: titular escrito a mano con la cuenta sin verificar (20270101010800).
export type ResultadoEnvioLiquidar = { enviados: number; sinCuenta: number; sinSoporte: number; sinRut: number; sinVerificar: number }

async function enviarLote(supabase: Awaited<ReturnType<typeof createClient>>, ids: string[]): Promise<ResultadoEnvioLiquidar> {
  const { data, error } = await supabase.rpc("enviar_pagos_a_liquidar_detalle", { p_ids: ids })
  if (error) throw new Error(error.message)
  const r = (data ?? {}) as { enviados?: number; sin_cuenta?: number; sin_soporte?: number; sin_rut?: number; sin_verificar?: number }
  return {
    enviados: Number(r.enviados ?? 0),
    sinCuenta: Number(r.sin_cuenta ?? 0),
    sinSoporte: Number(r.sin_soporte ?? 0),
    sinRut: Number(r.sin_rut ?? 0),
    sinVerificar: Number(r.sin_verificar ?? 0),
  }
}

export async function enviarPagosALiquidar(ids: string[]): Promise<ResultadoEnvioLiquidar> {
  await requerirAccion("gestionar_pagos")
  if (ids.length === 0) return { enviados: 0, sinCuenta: 0, sinSoporte: 0, sinRut: 0, sinVerificar: 0 }
  const supabase = await createClient()
  return enviarLote(supabase, ids)
}

// Preparación: pasar a la semana siguiente (1) o devolver a la anterior (-1,
// nunca antes de la actual). 20261231000000.
export async function moverPagosSemana(ids: string[], semanas: 1 | -1): Promise<number> {
  await requerirAccion("gestionar_pagos")
  if (ids.length === 0) return 0
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("mover_pagos_semana", { p_ids: ids, p_semanas: semanas })
  if (error) throw new Error(error.message)
  return Number(data ?? 0)
}

// Grupo empresarial de uno o varios pagos en Preparación (20270101010000).
export type GrupoEmpresarial = { id: string; nombre: string }

export async function gruposEmpresariales(): Promise<GrupoEmpresarial[]> {
  await requerirAccion("gestionar_pagos")
  const supabase = await createClient()
  const { data, error } = await supabase.from("empresas").select("id, razon_social").order("razon_social")
  if (error) throw new Error(error.message)
  return (data ?? []).map((e) => ({ id: String(e.id), nombre: String(e.razon_social) }))
}

export async function cambiarEmpresaPagos(ids: string[], empresaId: string): Promise<ResultadoAccion<number>> {
  try {
    await requerirAccion("gestionar_pagos")
    const supabase = await createClient()
    const { data, error } = await supabase.rpc("cambiar_empresa_pagos", { p_ids: ids, p_empresa_id: empresaId })
    if (error) throw new Error(error.message)
    return { ok: true, valor: Number(data ?? 0) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo cambiar el grupo empresarial." }
  }
}

// Enviados a liquidar u observados (no liquidados) vuelven a Preparación con
// su misma REF.
export async function devolverPagosAPreparacion(ids: string[], motivo: string | null): Promise<number> {
  await requerirAccion("gestionar_pagos")
  if (ids.length === 0) return 0
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("devolver_pagos_a_preparacion", { p_ids: ids, p_motivo: motivo })
  if (error) throw new Error(error.message)
  return Number(data ?? 0)
}

// Un liquidado (no dispersado ni pagado) vuelve a Por liquidar para corregirlo
// (20270101000500): es la única forma de cambiar su liquidación.
export async function devolverPagosAPorLiquidar(ids: string[], motivo: string): Promise<number> {
  const permisos = await obtenerPermisosRol()
  if (!(permisos?.esAdministrador || permisos?.acciones.includes("liquidar_pagos") || permisos?.acciones.includes("gestionar_pagos"))) {
    throw new Error("No tienes permiso para devolver pagos a Por liquidar.")
  }
  if (ids.length === 0) return 0
  if (motivo.trim().length < 3) throw new Error("Escribe por qué se devuelve.")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("devolver_pagos_a_por_liquidar", { p_ids: ids, p_motivo: motivo.trim() })
  if (error) throw new Error(error.message)
  return Number(data ?? 0)
}

export async function enviarFiltradosALiquidar(clave: string, filtros: FiltrosConsolidado): Promise<ResultadoEnvioLiquidar> {
  await requerirAccion("gestionar_pagos")
  const consolidadoId = await idConsolidado(clave)
  const supabase = await createClient()
  const campos = filtros.tercero?.trim() ? "id, tercero:terceros!pagos_tercero_id_fkey!inner(razon_social)" : "id"
  const filas = await traerTodo<{ id: string }>((desde, hasta) =>
    consultaConsolidado(supabase, consolidadoId, { ...filtros, etapa: "preparacion" }, campos).range(desde, hasta)
  )
  const total: ResultadoEnvioLiquidar = { enviados: 0, sinCuenta: 0, sinSoporte: 0, sinRut: 0, sinVerificar: 0 }
  for (let i = 0; i < filas.length; i += 1000) {
    const r = await enviarLote(supabase, filas.slice(i, i + 1000).map((f) => f.id))
    total.enviados += r.enviados
    total.sinCuenta += r.sinCuenta
    total.sinSoporte += r.sinSoporte
    total.sinRut += r.sinRut
    total.sinVerificar += r.sinVerificar
  }
  return total
}

export async function comentarPago(pagoId: string, texto: string, tipo: TipoComentarioPago): Promise<void> {
  if (tipo === "observacion") await requerirAccion("liquidar_pagos")
  else if (tipo === "respuesta") await requerirAccion("gestionar_pagos")
  const supabase = await createClient()
  const { error } = await supabase.rpc("comentar_pago", { p_pago_id: pagoId, p_texto: texto, p_tipo: tipo })
  if (error) throw new Error(error.message)
}

export async function listarComentariosPago(pagoId: string): Promise<ComentarioPago[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("pago_comentarios")
    .select("id, texto, tipo, creado_en, autor:perfiles!pago_comentarios_autor_id_fkey(nombre)")
    .eq("pago_id", pagoId)
    .order("creado_en", { ascending: true })
    .limit(500)
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map((c) => ({
    id: c.id,
    texto: c.texto,
    tipo: c.tipo,
    autor: c.autor?.nombre ?? null,
    creadoEn: c.creado_en,
  }))
}

// Contabilidad: la pantalla (una fila o varias) y el Excel. Tandas de 300.
export async function liquidarPagos(filas: FilaLiquidacion[]): Promise<ResultadoLiquidacion[]> {
  await requerirAccion("liquidar_pagos")
  if (filas.length > 5000) throw new Error("Como mucho 5000 pagos a la vez.")
  const supabase = await createClient()
  const salida: ResultadoLiquidacion[] = []
  for (let i = 0; i < filas.length; i += 300) {
    const { data, error } = await supabase.rpc("liquidar_pagos_lote", {
      p_filas: filas.slice(i, i + 300).map((f) => ({
        pago_id: f.pagoId,
        base: f.base,
        iva: f.iva,
        retefuente: f.retefuente,
        reteiva: f.reteiva,
        reteica: f.reteica,
        asumidas: f.asumidas,
        liquidaciones: f.liquidaciones,
        anticipos_descuentos: f.anticiposDescuentos,
        valor_a_pagar: f.valorAPagar,
        sin_retenciones: f.sinRetenciones,
        comentario: f.comentario,
      })),
    })
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as any[]) {
      salida.push({ pagoId: String(r.pago_id ?? ""), resultado: r.resultado, mensaje: r.mensaje ?? null })
    }
  }
  return salida
}

// Todos los pagos para el Excel de liquidación: los que ya se enviaron a
// liquidar (por liquidar, observados y liquidados), con los filtros de años,
// semanas y tercero. Sin paginar.
export async function pagosParaExcelLiquidacion(clave: string, filtros: FiltrosConsolidado): Promise<Pago[]> {
  const consolidadoId = await idConsolidado(clave)
  const supabase = await createClient()
  const filas = await traerTodo<any>((desde, hasta) =>
    consultaConsolidado(supabase, consolidadoId, { ...filtros, etapa: "todos", estado: "aprobado" })
      .not("liquidacion_estado", "is", null)
      .range(desde, hasta)
  )
  return await conProyectos(supabase, filas.map(mapPago))
}

// ------------------------------------------------------------ Descargar (ZIP armado en el navegador)

// Una tanda (100) de los pagos que muestra la pestaña con sus filtros y los soportes de
// cada uno: los de "Ver soportes" (todos, también la cotización) más las facturas
// registradas de la OC. Sin la constancia del dispersor ni de PSE (decisión del usuario).
export async function pagosParaDescarga(clave: string, filtros: FiltrosConsolidado, pagina: number): Promise<PaginaDescarga> {
  if (!Number.isInteger(pagina) || pagina < 0 || pagina * TANDA_PAGOS_DESCARGA > MAXIMO_PAGOS_DESCARGA) {
    throw new Error(`Como mucho ${MAXIMO_PAGOS_DESCARGA} pagos por descarga.`)
  }
  const consolidadoId = await idConsolidado(clave)
  const supabase = await createClient()
  const desde = pagina * TANDA_PAGOS_DESCARGA
  const { data, error } = await consultaConsolidado(supabase, consolidadoId, filtros).range(desde, desde + TANDA_PAGOS_DESCARGA)
  if (error) throw new Error(error.message)
  const filas = (data ?? []) as any[]
  const pagos = await conProyectos(supabase, filas.slice(0, TANDA_PAGOS_DESCARGA).map(mapPago))
  const ocs = [...new Set(pagos.map((p) => p.ordenCompraId).filter((x): x is string => Boolean(x)))]
  const [soportes, facturas] = await Promise.all([
    buscarSoportesDePagos(supabase, pagos),
    ocs.length
      ? supabase.from("orden_compra_facturas").select("orden_compra_id, ruta, nombre_archivo").in("orden_compra_id", ocs).is("anulada_at", null).order("created_at")
      : Promise.resolve({ data: [], error: null }),
  ])
  if (facturas.error) throw new Error(facturas.error.message)
  const facturasDe = new Map<string, any[]>()
  for (const f of (facturas.data ?? []) as any[]) facturasDe.set(f.orden_compra_id, [...(facturasDe.get(f.orden_compra_id) ?? []), f])

  const archivos: Record<string, ArchivoDescarga[]> = {}
  for (const p of pagos) {
    const s = soportes[p.id]
    const lista: ArchivoDescarga[] = s
      ? (s.todos ?? [s]).map((x) => ({ bucket: BUCKET_SOPORTE[s.origen], ruta: x.ruta, nombre: x.nombre ?? x.ruta.split("/").pop() ?? "soporte", tipo: x.tipo }))
      : []
    for (const f of p.ordenCompraId ? (facturasDe.get(p.ordenCompraId) ?? []) : []) {
      lista.push({ bucket: "ordenes_compra", ruta: f.ruta, nombre: f.nombre_archivo ?? f.ruta.split("/").pop(), tipo: "factura" })
    }
    const vistos = new Set<string>()
    const unicos = lista.filter((a) => a.ruta && !vistos.has(a.ruta) && vistos.add(a.ruta))
    if (unicos.length) archivos[p.id] = unicos
  }
  return { pagos, archivos, hayMas: filas.length > TANDA_PAGOS_DESCARGA }
}

// Enlaces firmados (15 min) de una tanda de soportes, con la sesión de quien descarga: la
// política del bucket decide (lo mismo que abre "Ver soporte"). Clave "<bucket>/<ruta>".
export async function firmarArchivosDescarga(clave: string, archivos: { bucket: string; ruta: string }[]): Promise<Record<string, string | null>> {
  if (archivos.length > TANDA_FIRMAS_DESCARGA) throw new Error(`Como mucho ${TANDA_FIRMAS_DESCARGA} archivos a la vez.`)
  await idConsolidado(clave)
  const supabase = await createClient()
  const porBucket = new Map<string, string[]>()
  for (const a of archivos) {
    if (!(BUCKETS_DESCARGA as readonly string[]).includes(a.bucket) || typeof a.ruta !== "string" || !a.ruta) throw new Error("Soporte no válido.")
    porBucket.set(a.bucket, [...(porBucket.get(a.bucket) ?? []), a.ruta])
  }
  const salida: Record<string, string | null> = {}
  await Promise.all(
    [...porBucket].map(async ([bucket, rutas]) => {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(rutas, 900)
      if (error) {
        for (const r of rutas) salida[`${bucket}/${r}`] = null
        return
      }
      for (const d of data ?? []) if (d.path) salida[`${bucket}/${d.path}`] = d.error ? null : d.signedUrl
    })
  )
  return salida
}

// Aviso de la pantalla: órdenes aprobadas cuyos pagos no se pudieron crear (la
// base solo cuenta las de las empresas de los consolidados que se ven). Los
// pagos sin semana (empresa sin consolidado) no son de ningún consolidado: los
// ve Aprobación de pagos.
export type AlertasConsolidado = { fallos: number }

export async function obtenerAlertasConsolidado(clave: string): Promise<AlertasConsolidado> {
  await idConsolidado(clave)
  const supabase = await createClient()
  const { count, error } = await supabase.from("pagos_fallos").select("id", { count: "exact", head: true }).is("resuelto_en", null)
  if (error) throw new Error(error.message)
  return { fallos: count ?? 0 }
}

export async function reintentarPagos(): Promise<{ fallosResueltos: number; itemsAsignados: number }> {
  await requerirAccion("gestionar_pagos")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("reintentar_pagos")
  if (error) throw new Error(error.message)
  const fila = (Array.isArray(data) ? data[0] : data) as { fallos_resueltos?: number; items_asignados?: number } | null
  return { fallosResueltos: fila?.fallos_resueltos ?? 0, itemsAsignados: fila?.items_asignados ?? 0 }
}

// ---------------------------------------------------- resolver una novedad

export type TerceroOpcion = { id: string; nombre: string; documento: string }

export async function buscarTercerosParaPago(termino: string): Promise<TerceroOpcion[]> {
  await requerirAccion("gestionar_pagos")
  const t = termino.trim()
  if (!puedeBuscar(t)) return []

  const supabase = await createClient()
  let query: any = supabase
    .from("terceros")
    .select("id, tipo_documento, numero_documento, dv, razon_social")
    .order("razon_social", { ascending: true })
    .limit(limiteBusqueda(t))

  if (t !== COMODIN_LISTAR) {
    const digitos = soloDigitos(t)
    // Por documento (empieza por) si escribió solo números; si no, por nombre.
    query = digitos.length >= 2 && digitos === t.replace(/[\s.\-]/g, "")
      ? query.like("numero_documento", `${digitos}%`)
      : query.ilike("razon_social", `%${t}%`)
  }
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []).map((x: any) => ({
    id: x.id,
    nombre: x.razon_social,
    documento: `${x.tipo_documento} ${documentoFormateado({
      tipoDocumento: x.tipo_documento,
      numeroDocumento: x.numero_documento,
      dv: x.dv,
    })}`,
  }))
}

export type CuentaOpcion = { id: string; texto: string; estado: "ACTIVO" | "PENDIENTE" }

// Cuentas con las que se le puede pagar a un tercero (sin las inactivas).
export async function cuentasDeTercero(terceroId: string): Promise<CuentaOpcion[]> {
  await requerirAccion("gestionar_pagos")
  const supabase = await createClient()
  const { data, error } = await supabase
    .from("terceros_cuentas")
    .select("id, tipo_cuenta, numero_cuenta, estado, banco:bancos(nombre)")
    .eq("tercero_id", terceroId)
    .neq("estado", "INACTIVO")
    .order("estado", { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []).map((c: any) => ({
    id: c.id,
    texto: `${c.banco?.nombre ?? ""} · ${c.tipo_cuenta === "AHORROS" ? "Ahorros" : "Corriente"} · ${c.numero_cuenta}`,
    estado: c.estado,
  }))
}

export async function asignarTerceroPago(pagoId: string, terceroId: string, cuentaId: string | null): Promise<Pago> {
  await requerirAccion("gestionar_pagos")
  const supabase = await createClient()
  const { error } = await supabase.rpc("asignar_tercero_pago", {
    p_pago_id: pagoId,
    p_tercero_id: terceroId,
    p_cuenta_id: cuentaId,
  })
  if (error) throw new Error(error.message)

  const { data, error: errorLeer } = await supabase.from("pagos").select(CAMPOS_PAGO).eq("id", pagoId).maybeSingle()
  if (errorLeer) throw new Error(errorLeer.message)
  if (!data) throw new Error("El pago no existe o no tienes acceso.")
  return (await conProyectos(supabase, [mapPago(data)]))[0]
}
