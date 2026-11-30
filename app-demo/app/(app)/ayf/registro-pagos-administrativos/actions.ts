"use server"

import { createClient } from "@/lib/supabase/server"
import { requerirPestana } from "@/lib/permisos"
import { listarCuadrosPagosAdmin, type FiltrosCuadrosPagosAdmin } from "@/lib/requisiciones-admin-db"
import { mapDetalleReqAdmin, type RequisicionAdminDetalle, type RequisicionAdminFila } from "@/lib/requisiciones-admin"

// Registro de pagos administrativos (20270101008600): los cuadros de pagos,
// nóminas y reembolsos de caja menor de TODOS, de todos los proyectos. Solo
// consulta. La base lo vuelve a exigir (_ve_requisiciones_admin acepta la pestaña).

const PESTANA = "ayf.registro_pagos_administrativos"

export async function listarRegistroPagosAdmin(
  filtros: FiltrosCuadrosPagosAdmin = {},
  pagina = 0
): Promise<{ filas: RequisicionAdminFila[]; hayMas: boolean }> {
  await requerirPestana(PESTANA)
  return listarCuadrosPagosAdmin(await createClient(), false, filtros, pagina)
}

export async function obtenerPagoAdminRegistro(id: string): Promise<RequisicionAdminDetalle> {
  await requerirPestana(PESTANA)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("detalle_requisicion_admin", { p_id: id })
  if (error) throw new Error(error.message)
  return mapDetalleReqAdmin(data)
}
