"use server"

import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { requerirPestana } from "@/lib/permisos"
import { traerTodo } from "@/lib/supabase/traer-todo"
import { mapFilaContrato, SELECT_FILA_CONTRATO } from "@/lib/contratos-db"
import type { SolicitudContratoFila } from "@/lib/contratos"
import { mapEsperasProyecto, mapPagosProyecto, type EsperaProyecto, type PagosProyecto } from "@/lib/seguimiento"

// Seguimiento del proyecto (20270101009400), solo consulta. Las requisiciones
// salen de listarRequisiciones (almacen/actions), con su acceso por proyecto.

export async function requisicionesEnEsperaProyecto(proyectoId: string): Promise<EsperaProyecto[]> {
  await requerirPestana("control.seguimiento")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("requisiciones_en_espera_proyecto", { p_proyecto_id: proyectoId })
  if (error) throw new Error(error.message)
  return mapEsperasProyecto(data)
}

export async function pagosAdminProyecto(proyectoId: string): Promise<PagosProyecto> {
  await requerirPestana("control.seguimiento")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("pagos_admin_proyecto", { p_proyecto_id: proyectoId })
  if (error) throw new Error(error.message)
  return mapPagosProyecto(data)
}

// Por grupos y generales (la RLS de contratos filtra por acceso).
export async function contratosDelProyecto(proyectoId: string): Promise<SolicitudContratoFila[]> {
  await requerirPestana("control.seguimiento")
  const supabase = await createClient()
  const filas = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("contratos")
      .select(SELECT_FILA_CONTRATO)
      .eq("proyecto_id", proyectoId)
      .order("numero", { ascending: false })
      .order("id")
      .range(desde, hasta)
  )
  return filas.map(mapFilaContrato)
}

// Enlace temporal (2 minutos). La base dice si puede verlo (no la nómina); el
// archivo lo firma el servidor porque el bucket solo lo lee quien hizo el pago y A&F.
export async function enlaceSoportePagoProyecto(itemId: string): Promise<string> {
  await requerirPestana("control.seguimiento")
  const supabase = await createClient()
  const { data: ruta, error } = await supabase.rpc("soporte_pago_admin_proyecto", { p_item_id: itemId })
  if (error) throw new Error(error.message)
  if (!ruta || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("No se pudo abrir el soporte.")
  const { data, error: errorUrl } = await createAdminClient().storage.from("requisiciones_admin").createSignedUrl(ruta as string, 120)
  if (errorUrl || !data) {
    console.error("enlaceSoportePagoProyecto:", errorUrl?.message)
    throw new Error("No se pudo abrir el soporte.")
  }
  return data.signedUrl
}
