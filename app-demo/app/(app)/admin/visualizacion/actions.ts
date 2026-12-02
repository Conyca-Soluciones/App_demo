"use server"

import { createClient } from "@/lib/supabase/server"
import { requerirPestana } from "@/lib/permisos"
import { mapControlProyecto, mapDetalleGasto, type ControlProyecto, type DetalleGasto, type GrupoGasto } from "@/lib/control-proyecto"

// ---------------------------------------------------------------------------
// Control del proyecto (Control › Visualización): a dónde va la plata de un
// proyecto. Todo sale de UNA función de la base, control_proyecto
// (20261112000000_control_proyecto.sql), que valida la pestaña
// admin.visualizacion y el acceso al proyecto y devuelve un solo jsonb. Las
// definiciones (gastado, avance de bodega y de actas, precio promedio) están
// en el encabezado de esa migración.
// ---------------------------------------------------------------------------

export async function obtenerControlProyecto(proyectoId: string): Promise<ControlProyecto> {
  await requerirPestana("admin.visualizacion")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("control_proyecto", { p_proyecto_id: proyectoId })
  if (error) throw new Error(error.message)
  return mapControlProyecto(data)
}

// Cada gasto de un renglón ("En qué se ha gastado") o de un capítulo
// (detalle_gasto_control, 20270101009100; capituloId null = lo que no tiene
// ítem en la versión vigente).
export async function obtenerDetalleGasto(
  proyectoId: string,
  grupo: GrupoGasto | "capitulo",
  capituloId: string | null = null
): Promise<DetalleGasto> {
  await requerirPestana("admin.visualizacion")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("detalle_gasto_control", {
    p_proyecto_id: proyectoId,
    p_grupo: grupo,
    p_capitulo_id: capituloId,
  })
  if (error) throw new Error(error.message)
  return mapDetalleGasto(data)
}
