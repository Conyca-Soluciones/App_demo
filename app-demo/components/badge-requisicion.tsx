import type { EstadoCompra, EstadoRequisicion } from "@/lib/requisiciones-lineas"
import { etapaSst, type SstEstado } from "@/lib/requisiciones-administrativas"
import { etapaRevision, type RevisionEstado } from "@/lib/revision-requisiciones"

const ESTADO: Record<EstadoRequisicion, { etiqueta: string; clase: string }> = {
  pendiente: { etiqueta: "Pendiente", clase: "bg-amber-100 text-amber-800" },
  aprobada: { etiqueta: "Aprobada", clase: "bg-emerald-100 text-emerald-800" },
  rechazada: { etiqueta: "Rechazada", clase: "bg-red-100 text-red-800" },
  cancelada: { etiqueta: "Cancelada", clase: "bg-slate-200 text-slate-700" },
}

const COMPRA: Record<NonNullable<EstadoCompra>, { etiqueta: string; clase: string }> = {
  completa: { etiqueta: "Completa", clase: "bg-emerald-100 text-emerald-800" },
  parcial: { etiqueta: "Compra parcial", clase: "bg-sky-100 text-sky-800" },
  pendiente: { etiqueta: "Pendiente", clase: "bg-amber-100 text-amber-800" },
  rechazada_compras: { etiqueta: "Rechazada por Compras", clase: "bg-red-100 text-red-800" },
}

const base = "inline-flex h-6 items-center whitespace-nowrap rounded-full px-3 align-middle text-xs font-medium"

// Estado de APROBACIÓN de la requisición.
// `sstEstado`: dotación que todavía está en SST (20270101009500).
// `revisionEstado`: en manos de quien revisa sus requisiciones (20270101010600).
export function BadgeEstadoRequisicion({
  estado,
  sstEstado = null,
  revisionEstado = null,
}: {
  estado: EstadoRequisicion
  sstEstado?: SstEstado
  revisionEstado?: RevisionEstado
}) {
  const sst = etapaSst({ estado, sstEstado }) ?? etapaRevision({ estado, revisionEstado })
  if (sst) return <span className={`${base} border ${sst.clase}`}>{sst.etiqueta}</span>
  const e = ESTADO[estado]
  return <span className={`${base} ${e.clase}`}>{e.etiqueta}</span>
}

// Requisición extraordinaria: por encima del presupuesto, la aprueba Gerencia.
export function BadgeExtraordinaria() {
  return (
    <span className={`${base} bg-orange-100 text-orange-800`} title="Por encima del presupuesto; la aprueba Gerencia">
      Extraordinaria
    </span>
  )
}

// Requisición administrativa de dotación: la revisa SST antes de Subgerencia.
// Requisición que está con quien la revisa (o devuelta por él), antes de Compras o Gerencia.
export function BadgeRevision({ estado, revisionEstado }: { estado: string; revisionEstado: RevisionEstado }) {
  const e = etapaRevision({ estado, revisionEstado })
  if (!e) return null
  return <span className={`${base} border ${e.clase}`}>{e.etiqueta}</span>
}

export function BadgeDotacionSst() {
  return (
    <span className={`${base} bg-teal-100 text-teal-800`} title="Dotación: la revisa SST antes de Subgerencia">
      Dotación SST
    </span>
  )
}

// Estado de COMPRA (solo requisiciones aprobadas): Completa = todos sus
// insumos ya están en órdenes de compra; Compra parcial = ya se compró algo y
// falta otra parte; Pendiente = no se ha comprado nada.
export function BadgeCompraRequisicion({ estadoCompra }: { estadoCompra: EstadoCompra }) {
  if (!estadoCompra) return <span className="text-muted-foreground">—</span>
  const e = COMPRA[estadoCompra]
  return <span className={`${base} ${e.clase}`}>{e.etiqueta}</span>
}

export const ETIQUETA_ESTADO_REQUISICION = Object.fromEntries(
  Object.entries(ESTADO).map(([k, v]) => [k, v.etiqueta])
) as Record<EstadoRequisicion, string>
