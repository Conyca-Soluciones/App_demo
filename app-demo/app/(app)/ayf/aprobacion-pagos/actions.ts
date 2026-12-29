"use server"

import { after } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { congelarPdfOrdenCompra } from "@/lib/documentos-firmados"
import { obtenerPermisosRol, requerirAccion, requerirPestana } from "@/lib/permisos"
import type { ResultadoAccion } from "@/lib/caja-menor"
import { cortarPagina, rangoPagina } from "@/lib/paginacion"
import { CAMPOS_PAGO, CAMPOS_PAGO_TERCERO_INNER, conProyectos, mapPago } from "@/lib/pagos-db"
import { ESTADOS_PENDIENTES, type FiltrosAprobacionPagos, type Pago } from "@/lib/pagos"
import { mapDetalleReqAdmin, type RequisicionAdminDetalle } from "@/lib/requisiciones-admin"

const PESTANA = "ayf.aprobacion_pagos"

// Una página (50) de pagos. Primero se liberan los saldos "por fecha" que ya
// llegaron a su día (idempotente, usa un índice parcial): así aparecen en
// "Por aprobar" sin necesitar un proceso programado.
export async function listarPagosAprobacion(
  filtros: FiltrosAprobacionPagos = {},
  pagina = 0
): Promise<{ pagos: Pago[]; hayMas: boolean }> {
  await requerirPestana(PESTANA)
  const supabase = await createClient()

  // Saldos con fecha que ya están a 3 días o menos: los pasa a solicitado una
  // tarea de pg_cron cada hora; esto lo adelanta al abrir la pantalla (misma
  // regla, ver 20261102000000_pagos_programados_cron.sql).
  const { error: errorLiberar } = await supabase.rpc("liberar_pagos_programados")
  if (errorLiberar) throw new Error(errorLiberar.message)

  const tercero = filtros.tercero?.trim()
  let query: any = supabase
    .from("pagos")
    .select(tercero ? CAMPOS_PAGO_TERCERO_INNER : CAMPOS_PAGO)
    .order("solicitado_en", { ascending: true, nullsFirst: false })
    .order("id", { ascending: true })

  // Una requisición administrativa sale en UNA fila (el pago de su ítem 1):
  // una por lote. Al resolver solo algunos pagos, lo resuelto pasa a otro lote.
  query = query.or("requisicion_admin_id.is.null,requisicion_admin_principal.eq.true")
  // Saldos de actas con avance que esperan que se decida pagarlos.
  if (filtros.estado === "pendientes") query = query.in("estado", ESTADOS_PENDIENTES)
  else if (filtros.estado === "saldo_acta") query = query.eq("estado", "en_espera").eq("saldo_acta", true).is("aprobado_en", null)
  else if (filtros.estado) query = query.eq("estado", filtros.estado)
  if (tercero) query = query.ilike("tercero.razon_social", `%${tercero}%`)

  const { data, error } = await query.range(...rangoPagina(pagina))
  if (error) throw new Error(error.message)
  const { filas, hayMas } = cortarPagina((data ?? []) as any[])
  return { pagos: await conProyectos(supabase, filas.map(mapPago)), hayMas }
}

async function obtenerPago(id: string): Promise<Pago> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("pagos").select(CAMPOS_PAGO).eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("El pago no existe o no tienes acceso.")
  return (await conProyectos(supabase, [mapPago(data)]))[0]
}

export async function aprobarPago(pagoId: string): Promise<Pago> {
  await requerirAccion("aprobar_pagos")
  const supabase = await createClient()
  const { error } = await supabase.rpc("aprobar_pago", { p_pago_id: pagoId })
  if (error) throw new Error(error.message)
  const pago = await obtenerPago(pagoId)
  // Pago de una OC: la orden queda aprobada y su PDF firmado se congela de una
  // vez (después de responder), así entra solo a la copia en Drive.
  const ordenId = pago.ordenCompraId
  if (ordenId) {
    after(async () => {
      try {
        await congelarPdfOrdenCompra(ordenId)
      } catch (e) {
        console.error(`No se pudo congelar el PDF de la OC ${ordenId}:`, e instanceof Error ? e.message : e)
      }
    })
  }
  return pago
}

// Pago de un acta: aprobar todo (valor null) o un AVANCE (valor menor; lo que
// falta queda como saldo en espera). También "Pagar saldo" sobre un saldo en
// espera. Sin factura del acta, el pago aprobado espera a que la suban
// (aprobar_pago_acta, 20261231999000). Devuelve el pago y el saldo nuevo.
export async function aprobarPagoActa(pagoId: string, valor: number | null): Promise<{ pago: Pago; saldo: Pago | null }> {
  await requerirAccion("aprobar_pagos")
  if (valor != null && (!Number.isFinite(valor) || valor <= 0)) throw new Error("El valor a pagar debe ser mayor que cero.")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("aprobar_pago_acta", { p_pago_id: pagoId, p_valor: valor })
  if (error) throw new Error(error.message)
  const [pago, saldo] = await Promise.all([obtenerPago(pagoId), data ? obtenerPago(data as string) : Promise.resolve(null)])
  return { pago, saldo }
}

export async function rechazarPago(pagoId: string, motivo: string): Promise<Pago> {
  await requerirAccion("aprobar_pagos")
  if (!motivo.trim()) throw new Error("El motivo de rechazo es obligatorio.")
  const supabase = await createClient()
  const { error } = await supabase.rpc("rechazar_pago", { p_pago_id: pagoId, p_motivo: motivo.trim() })
  if (error) throw new Error(error.message)
  return await obtenerPago(pagoId)
}

// Pago de orden de compra rechazado: crea uno nuevo "por aprobar" con los
// mismos datos (el rechazado queda como registro). Acción aprobar_pagos o
// gestionar_pagos; la base lo vuelve a exigir.
// Gerencia devuelve a Compras la orden de un pago ya aprobado (20270101003300): sus pagos
// vivos se anulan y la orden vuelve a por aprobar hasta que Compras la modifique.
export async function devolverOrdenACompras(pagoId: string, ordenId: string, motivo: string): Promise<Pago> {
  await requerirAccion("aprobar_pagos")
  if (motivo.trim().length < 3) throw new Error("Escribe por qué se devuelve la orden.")
  const supabase = await createClient()
  const { error } = await supabase.rpc("devolver_orden_a_compras", { p_orden_id: ordenId, p_motivo: motivo.trim() })
  if (error) throw new Error(error.message)
  return await obtenerPago(pagoId)
}

export async function resolicitarPago(pagoId: string): Promise<Pago> {
  const permisos = await obtenerPermisosRol()
  if (!permisos?.esAdministrador && !permisos?.acciones.some((a) => a === "aprobar_pagos" || a === "gestionar_pagos")) {
    throw new Error("No tienes permiso para volver a solicitar pagos.")
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("resolicitar_pago", { p_pago_id: pagoId })
  if (error) throw new Error(error.message)
  return await obtenerPago(data as string)
}

// Solo el rol Gerencia (la base lo exige): el pago rechazado vuelve a por aprobar
// junto con su cuadro, orden de compra o acta (20270101011400). Devuelve el error
// en vez de lanzarlo: en producción Next.js esconde el mensaje y aquí dice por qué no se puede.
export async function deshacerRechazoPago(pagoId: string): Promise<ResultadoAccion<Pago>> {
  try {
    const permisos = await obtenerPermisosRol()
    if (permisos?.rolClave !== "gerencia") throw new Error("Solo Gerencia puede deshacer el rechazo de un pago.")
    const supabase = await createClient()
    const { error } = await supabase.rpc("deshacer_rechazo_pago", { p_pago_id: pagoId })
    if (error) throw new Error(error.message)
    return { ok: true, valor: await obtenerPago(pagoId) }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo deshacer el rechazo." }
  }
}

// Requisición administrativa de un pago (sus ítems y cuentas, para revisarla
// antes de aprobarla).
export async function obtenerRequisicionAdminAprobacion(id: string): Promise<RequisicionAdminDetalle> {
  await requerirPestana(PESTANA)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("detalle_requisicion_admin", { p_id: id })
  if (error) throw new Error(error.message)
  return mapDetalleReqAdmin(data)
}

// Solo algunos pagos de un cuadro (20270101011500): los demás siguen por aprobar.
export async function resolverPagosRequisicionAdmin(
  requisicionId: string,
  pagoIds: string[],
  aprobar: boolean,
  motivo: string | null
): Promise<void> {
  await requerirAccion("aprobar_pagos")
  if (pagoIds.length === 0) throw new Error("Marca al menos un pago.")
  if (!aprobar && !motivo?.trim()) throw new Error("El motivo de rechazo es obligatorio.")
  const supabase = await createClient()
  const { error } = await supabase.rpc("resolver_pagos_requisicion_admin", {
    p_id: requisicionId,
    p_pagos: pagoIds,
    p_aprobar: aprobar,
    p_motivo: motivo?.trim() || null,
  })
  if (error) throw new Error(error.message)
}

// La requisición completa (todos sus pagos por aprobar a la vez, como una
// orden de compra). Devuelve su fila (el pago principal) actualizada.
export async function aprobarRequisicionAdminPago(pagoId: string, requisicionId: string): Promise<Pago> {
  await requerirAccion("aprobar_pagos")
  const supabase = await createClient()
  const { error } = await supabase.rpc("aprobar_requisicion_admin", { p_id: requisicionId })
  if (error) throw new Error(error.message)
  return await obtenerPago(pagoId)
}

export async function rechazarRequisicionAdminPago(pagoId: string, requisicionId: string, motivo: string): Promise<Pago> {
  await requerirAccion("aprobar_pagos")
  if (!motivo.trim()) throw new Error("El motivo de rechazo es obligatorio.")
  const supabase = await createClient()
  const { error } = await supabase.rpc("rechazar_requisicion_admin", { p_id: requisicionId, p_motivo: motivo.trim() })
  if (error) throw new Error(error.message)
  return await obtenerPago(pagoId)
}
