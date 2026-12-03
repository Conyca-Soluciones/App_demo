"use server"

// Aprobación de requisiciones administrativas (Subgerencia, Paquete A,
// 20261231999400). La lista sale de listar_requisiciones_administrativas_aprobacion
// (exige la pestaña y los proyectos que ve quien consulta; FUNCIONAMIENTO lo ve
// quien tiene la acción). Aprobar y rechazar usan resolver_requisicion, que para
// estas exige la acción aprobar_requisiciones_administrativas.

import { createClient } from "@/lib/supabase/server"
import { obtenerPermisosRol, requerirAccion, requerirPestana } from "@/lib/permisos"
import { cortarPagina, TAMANO_PAGINA } from "@/lib/paginacion"
import type { EstadoRequisicion } from "@/lib/requisiciones-lineas"
import { mapReqAdministrativaBandeja, type ReqAdministrativaAprobacion } from "@/lib/req-administrativa-bandeja"

export async function listarReqAdministrativasAprobacion(
  estado: EstadoRequisicion | null,
  pagina = 0
): Promise<{ filas: ReqAdministrativaAprobacion[]; hayMas: boolean }> {
  await requerirPestana("tecnico.aprobar_administrativas")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("listar_requisiciones_administrativas_aprobacion", {
    p_estado: estado,
    p_offset: pagina * TAMANO_PAGINA,
    p_limite: TAMANO_PAGINA + 1,
  })
  if (error) throw new Error(error.message)
  const { filas, hayMas } = cortarPagina(((data as unknown[]) ?? []).map(mapReqAdministrativaBandeja))
  return { filas, hayMas }
}

// La requisición completa (decisión del usuario). Motivo obligatorio al rechazar.
export async function resolverReqAdministrativa(id: string, estado: "aprobado" | "rechazado", comentario?: string) {
  await requerirAccion("aprobar_requisiciones_administrativas")
  const motivo = comentario?.trim() || null
  if (estado === "rechazado" && !motivo) throw new Error("Escribe el motivo del rechazo.")
  const supabase = await createClient()
  const { error } = await supabase.rpc("resolver_requisicion", { p_id: id, p_estado: estado, p_comentario: motivo })
  if (error) throw new Error(error.message)
}

export async function puedeAprobarReqAdministrativas(): Promise<boolean> {
  const permisos = await obtenerPermisosRol()
  if (!permisos) return false
  return permisos.esAdministrador || permisos.acciones.includes("aprobar_requisiciones_administrativas")
}
