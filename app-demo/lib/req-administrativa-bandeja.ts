// Requisición administrativa en las bandejas que la revisan: Aprobación de
// requisiciones administrativas (Subgerencia) y Revisión de dotación SST.
import type { EstadoRequisicion } from "@/lib/requisiciones-lineas"
import { mapRevisionSst, type RevisionSst } from "@/lib/requisiciones-administrativas"

export type LineaReqAdministrativaAprobacion = {
  id: string
  insumoCodigo: number | null
  insumoDescripcion: string
  insumoUm: string | null
  cantidad: number
}

export type ReqAdministrativaAprobacion = {
  id: string
  codigo: string
  proyecto: string
  funcionamiento: boolean
  solicitanteNombre: string | null
  createdAt: string
  fechaRequerida: string | null
  urgente: boolean
  estado: EstadoRequisicion
  observaciones: string | null
  direccionEntrega: string | null
  motivoResolucion: string | null
  resueltoAt: string | null
  resueltoPorNombre: string | null
  // Dotación SST (20270101009500): la revisión de SST.
  dotacionSst: boolean
  sst: RevisionSst
  lineas: LineaReqAdministrativaAprobacion[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapReqAdministrativaBandeja(f: any): ReqAdministrativaAprobacion {
  return {
    id: String(f.id),
    codigo: String(f.codigo ?? ""),
    proyecto: [f.proyecto_codigo, f.proyecto_nombre].filter(Boolean).join(" - "),
    funcionamiento: f.funcionamiento === true,
    solicitanteNombre: f.solicitante_nombre ?? null,
    createdAt: String(f.created_at ?? ""),
    fechaRequerida: f.fecha_requerida ?? null,
    urgente: f.urgente === true,
    estado: f.estado,
    observaciones: f.observaciones ?? null,
    direccionEntrega: f.direccion_entrega ?? null,
    motivoResolucion: f.motivo_resolucion ?? null,
    resueltoAt: f.resuelto_at ?? null,
    resueltoPorNombre: f.resuelto_por_nombre ?? null,
    dotacionSst: f.dotacion_sst === true,
    sst: mapRevisionSst(f),
    lineas: (Array.isArray(f.lineas) ? f.lineas : []).map((l: any) => ({
      id: String(l.id),
      insumoCodigo: l.insumo_codigo == null ? null : Number(l.insumo_codigo),
      insumoDescripcion: String(l.insumo_descripcion ?? "(insumo eliminado)"),
      insumoUm: l.insumo_um ?? null,
      cantidad: Number(l.cantidad ?? 0),
    })),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const fmt = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 2 })

export function resumenInsumosBandeja(r: Pick<ReqAdministrativaAprobacion, "lineas">): string {
  const primero = r.lineas[0]
  if (!primero) return ""
  const mas = r.lineas.length - 1
  return `${primero.insumoDescripcion} × ${fmt(primero.cantidad)}${mas > 0 ? ` y ${mas} más` : ""}`
}
