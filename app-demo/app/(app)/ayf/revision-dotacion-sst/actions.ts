"use server"

// Revisión de dotación SST (20270101009500): las requisiciones administrativas
// marcadas como dotación pasan por SST antes de Subgerencia. La base revisa el
// permiso, el proyecto y que siga por revisar.

import { createClient } from "@/lib/supabase/server"
import { obtenerPermisosRol, requerirAccion, requerirPestana } from "@/lib/permisos"
import { cortarPagina, TAMANO_PAGINA } from "@/lib/paginacion"
import type { ResultadoAccion } from "@/lib/caja-menor"
import type { SstEstado } from "@/lib/requisiciones-administrativas"
import { mapReqAdministrativaBandeja, type ReqAdministrativaAprobacion } from "@/lib/req-administrativa-bandeja"

// estado null = todas.
export async function listarDotacionSst(estado: SstEstado, pagina = 0): Promise<{ filas: ReqAdministrativaAprobacion[]; hayMas: boolean }> {
  await requerirPestana("ayf.revisar_dotacion_sst")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("listar_dotacion_sst", {
    p_estado: estado,
    p_offset: pagina * TAMANO_PAGINA,
    p_limite: TAMANO_PAGINA + 1,
  })
  if (error) throw new Error(error.message)
  return cortarPagina(((data as unknown[]) ?? []).map(mapReqAdministrativaBandeja))
}

// enviar: pasa a Subgerencia (observaciones opcionales); si no, vuelve a quien la
// pidió con las observaciones (obligatorias). Devuelve el motivo en vez de
// lanzarlo: en producción Next.js esconde el mensaje de un error lanzado.
export async function revisarDotacionSst(id: string, enviar: boolean, observaciones: string): Promise<ResultadoAccion<void>> {
  await requerirAccion("revisar_dotacion_sst")
  const obs = observaciones.trim() || null
  if (!enviar && !obs) return { ok: false, error: "Escribe las observaciones: es lo que debe corregir quien la pidió." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("revisar_dotacion_sst", { p_id: id, p_enviar: enviar, p_observaciones: obs })
  return error ? { ok: false, error: error.message } : { ok: true, valor: undefined }
}

export async function puedeRevisarDotacionSst(): Promise<boolean> {
  const permisos = await obtenerPermisosRol()
  return Boolean(permisos && (permisos.esAdministrador || permisos.acciones.includes("revisar_dotacion_sst")))
}
