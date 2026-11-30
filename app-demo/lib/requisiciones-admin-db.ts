// Lista de cuadros de pagos administrativos (archivo plano del servidor: recibe
// el cliente de Supabase con la sesión, así la base decide qué se ve). La usan
// "Mis pagos administrativos" (mias = true) y el Registro de pagos
// administrativos (mias = false, 20270101008600).

import { TAMANO_PAGINA, cortarPagina } from "@/lib/paginacion"
import { mapFilaReqAdmin, type EstadoReqAdmin, type RequisicionAdminFila, type TipoCuadroReqAdmin } from "@/lib/requisiciones-admin"

export type FiltrosCuadrosPagosAdmin = {
  estado?: EstadoReqAdmin
  numero?: number
  // Código de un pago (PA-001-0001): el cuadro al que pertenece.
  codigo?: string
  // Tipos de cuadro que se listan (vacío o sin dar = todos).
  tipos?: TipoCuadroReqAdmin[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function listarCuadrosPagosAdmin(
  supabase: any,
  mias: boolean,
  filtros: FiltrosCuadrosPagosAdmin,
  pagina: number
): Promise<{ filas: RequisicionAdminFila[]; hayMas: boolean }> {
  let numero = filtros.numero ?? null
  const codigo = filtros.codigo?.trim().toUpperCase()
  if (codigo) {
    const { data: item, error: e } = await supabase
      .from("requisicion_admin_items")
      .select("cuadro:requisiciones_admin!inner(numero)")
      .eq("codigo", codigo)
      .maybeSingle()
    if (e) throw new Error(e.message)
    const n = (item as { cuadro: { numero: number | null } | null } | null)?.cuadro?.numero
    if (n == null) return { filas: [], hayMas: false }
    numero = n
  }
  const { data, error } = await supabase.rpc("listar_requisiciones_admin", {
    p_mias: mias,
    p_estado: filtros.estado ?? null,
    p_numero: numero,
    p_offset: pagina * TAMANO_PAGINA,
    p_limite: TAMANO_PAGINA + 1,
    p_tipos: filtros.tipos?.length ? filtros.tipos : null,
  })
  if (error) throw new Error(error.message)
  const { filas, hayMas } = cortarPagina((data ?? []) as any[])
  return { filas: filas.map(mapFilaReqAdmin), hayMas }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
