// Revisión de requisiciones antes de Compras o Gerencia (20270101010600). Archivo
// plano (sin servidor): lo usan las etiquetas, el detalle y la pantalla de revisión.

// null = sin revisión (quien la pidió no tiene revisor) o de antes.
export type RevisionEstado = "por_revisar" | "devuelta" | "revisada" | null

export const leerRevisionEstado = (v: unknown): RevisionEstado =>
  v === "por_revisar" || v === "devuelta" || v === "revisada" ? v : null

const ETAPA_REVISION = {
  por_revisar: { etiqueta: "En revisión", clase: "border-violet-300 bg-violet-50 text-violet-800" },
  devuelta: { etiqueta: "Devuelta para corregir", clase: "border-red-300 bg-red-50 text-red-700" },
} as const

/** Etiqueta mientras la tiene quien la revisa (o está devuelta); null si ya pasó o no tiene revisión. */
export const etapaRevision = (r: { estado: string; revisionEstado?: RevisionEstado }) =>
  r.estado === "pendiente" && (r.revisionEstado === "por_revisar" || r.revisionEstado === "devuelta")
    ? ETAPA_REVISION[r.revisionEstado]
    : null

// Cantidad que escribe quien revisa: entero mayor que cero y, en las normales, sin pasar el máximo.
export function errorCantidadRevision(texto: string, maximo: number | null): string | null {
  const t = texto.trim()
  if (!/^\d+$/.test(t)) return "Escribe un número entero."
  const n = Number(t)
  if (n <= 0) return "Debe ser mayor que cero."
  if (maximo !== null && n > maximo) return `Máximo ${maximo} (lo disponible del presupuesto).`
  return null
}

export type LineaPorRevisar = {
  id: string
  insumoCodigo: number | null
  insumoDescripcion: string
  insumoUm: string | null
  itemCodigo: string
  itemDescripcion: string
  enApu: boolean
  cantidad: number
  maximo: number | null
}

export type RequisicionPorRevisar = {
  id: string
  codigo: string
  extraordinaria: boolean
  proyectoCodigo: string | null
  proyectoNombre: string | null
  solicitanteNombre: string | null
  revisorNombre: string | null
  createdAt: string
  fechaRequerida: string | null
  urgente: boolean
  observaciones: string | null
  justificacion: string | null
  direccionEntrega: string | null
  lineas: LineaPorRevisar[]
}

/* eslint-disable @typescript-eslint/no-explicit-any -- jsonb de listar_requisiciones_por_revisar */
export function mapRequisicionPorRevisar(r: any): RequisicionPorRevisar {
  return {
    id: String(r.id),
    codigo: String(r.codigo ?? ""),
    extraordinaria: r.extraordinaria === true,
    proyectoCodigo: r.proyecto_codigo ?? null,
    proyectoNombre: r.proyecto_nombre ?? null,
    solicitanteNombre: r.solicitante_nombre ?? null,
    revisorNombre: r.revisor_nombre ?? null,
    createdAt: String(r.created_at),
    fechaRequerida: r.fecha_requerida ?? null,
    urgente: r.urgente === true,
    observaciones: r.observaciones ?? null,
    justificacion: r.justificacion ?? null,
    direccionEntrega: r.direccion_entrega ?? null,
    lineas: ((r.lineas ?? []) as any[]).map((l) => ({
      id: String(l.id),
      insumoCodigo: l.insumo_codigo ?? null,
      insumoDescripcion: l.insumo_descripcion ?? "(insumo eliminado)",
      insumoUm: l.insumo_um ?? null,
      itemCodigo: String(l.item_codigo ?? ""),
      itemDescripcion: String(l.item_descripcion ?? ""),
      enApu: l.en_apu === true,
      cantidad: Number(l.cantidad ?? 0),
      maximo: l.maximo == null ? null : Number(l.maximo),
    })),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
