// Seguimiento del proyecto (20270101009400): tipos y etiquetas de los pagos
// administrativos del proyecto y de las requisiciones en espera. Sin servidor.
import { etapaSst, mapReqAdministrativaEspera, type ReqAdministrativaEspera } from "@/lib/requisiciones-administrativas"
import { etapaRevision } from "@/lib/revision-requisiciones"
import { ETIQUETA_TIPO_CUADRO_REQ_ADMIN, type EstadoReqAdmin, type SaldoModoReqAdmin, type TipoCuadroReqAdmin } from "@/lib/requisiciones-admin"
import type { RequisicionResumen } from "@/lib/requisiciones-lineas"

export type EsperaProyecto = ReqAdministrativaEspera & { tipo: "administrativa" | "extraordinaria"; solicitante: string | null }

export function mapEsperasProyecto(raw: any): EsperaProyecto[] {
  return (Array.isArray(raw) ? raw : []).map((r: any) => ({
    ...mapReqAdministrativaEspera(r),
    tipo: r.tipo === "extraordinaria" ? ("extraordinaria" as const) : ("administrativa" as const),
    solicitante: r.solicitante ?? null,
  }))
}

/** Tipo de requisición en una palabra. */
export const tipoRequisicion = (r: { extraordinaria: boolean; administrativa: boolean }) =>
  r.administrativa ? "Administrativa" : r.extraordinaria ? "Extraordinaria" : "Normal"

const AMARILLO = "border-amber-300 bg-amber-50 text-amber-700"
const ROJO = "border-red-300 bg-red-50 text-red-700"
const GRIS = "border-gray-300 bg-gray-50 text-gray-500"
const AZUL = "border-sky-300 bg-sky-50 text-sky-700"
const VERDE = "border-emerald-300 bg-emerald-50 text-emerald-800"

/** En qué va la requisición: junta la aprobación y la compra ("Pendiente" a secas servía para las dos). */
export function etapaRequisicion(
  r: Pick<RequisicionResumen, "estado" | "estadoCompra" | "sstEstado"> & Partial<Pick<RequisicionResumen, "revisionEstado">>
): { etiqueta: string; clase: string } {
  const sst = etapaSst(r) ?? etapaRevision(r)
  if (sst) return sst
  if (r.estado === "pendiente") return { etiqueta: "Por aprobar", clase: AMARILLO }
  if (r.estado === "rechazada") return { etiqueta: "Rechazada", clase: ROJO }
  if (r.estado === "cancelada") return { etiqueta: "Cancelada", clase: GRIS }
  if (r.estadoCompra === "completa") return { etiqueta: "Comprada", clase: VERDE }
  if (r.estadoCompra === "parcial") return { etiqueta: "Comprada en parte", clase: AZUL }
  if (r.estadoCompra === "rechazada_compras") return { etiqueta: "Rechazada por Compras", clase: ROJO }
  return { etiqueta: "Por comprar", clase: AMARILLO }
}

export type GastoCajaProyecto = { fecha: string | null; nombre: string; concepto: string; destino: string | null; valor: number }

export type PagoProyecto = {
  id: string // ítem del cuadro; "nomina:<cuadro>" en la nómina
  tipo: TipoCuadroReqAdmin
  codigo: string
  concepto: string
  quien: string // a quién se le paga ("13 personas" en la nómina)
  solicita: string | null
  revisor: string | null
  enviadaEn: string
  valor: number // lo que se paga (con anticipo, solo el anticipo)
  metodo: string | null
  estado: EstadoReqAdmin
  pagoEstado: string | null
  referencia: string | null
  pagadoEn: string | null
  motivo: string | null
  observaciones: string | null
  esSaldo: boolean
  conSoporte: boolean
  soporteNombre: string | null
  soporteMime: string | null
  anticipo: {
    porcentaje: number
    total: number
    saldo: number
    saldoModo: SaldoModoReqAdmin
    saldoFecha: string | null
    saldoCodigo: string | null
    cerrado: boolean
  } | null
  gastos: GastoCajaProyecto[]
}

export type PagosProyecto = { total: number; filas: PagoProyecto[] }

export function mapPagosProyecto(raw: any): PagosProyecto {
  const filas: PagoProyecto[] = (Array.isArray(raw?.filas) ? raw.filas : []).map((f: any) => ({
    id: String(f.id),
    tipo: f.tipo === "nomina" || f.tipo === "caja_menor" ? f.tipo : "cuadro",
    codigo: String(f.codigo ?? ""),
    concepto: String(f.concepto ?? ""),
    quien: String(f.quien ?? ""),
    solicita: f.solicita ?? null,
    revisor: f.revisor ?? null,
    enviadaEn: String(f.enviada_en ?? ""),
    valor: Number(f.valor ?? 0),
    metodo: f.metodo ?? null,
    estado: f.estado,
    pagoEstado: f.pago_estado ?? null,
    referencia: f.referencia ?? null,
    pagadoEn: f.dispersado_en ?? null,
    motivo: f.motivo || null,
    observaciones: f.observaciones || null,
    esSaldo: Boolean(f.es_saldo),
    conSoporte: Boolean(f.con_soporte),
    soporteNombre: f.soporte_nombre ?? null,
    soporteMime: f.soporte_mime ?? null,
    anticipo: f.anticipo
      ? {
          porcentaje: Number(f.anticipo.porcentaje ?? 0),
          total: Number(f.anticipo.total ?? 0),
          saldo: Number(f.anticipo.saldo ?? 0),
          saldoModo: f.anticipo.saldo_modo === "fecha" ? "fecha" : "contraentrega",
          saldoFecha: f.anticipo.saldo_fecha ?? null,
          saldoCodigo: f.anticipo.saldo_codigo ?? null,
          cerrado: Boolean(f.anticipo.cerrado),
        }
      : null,
    gastos: (Array.isArray(f.gastos) ? f.gastos : []).map((g: any) => ({
      fecha: g.fecha ?? null,
      nombre: String(g.nombre ?? ""),
      concepto: String(g.concepto ?? ""),
      destino: g.destino ?? null,
      valor: Number(g.valor ?? 0),
    })),
  }))
  return { total: Number(raw?.n ?? filas.length), filas }
}

export const tipoPagoProyecto = (p: Pick<PagoProyecto, "tipo" | "esSaldo" | "anticipo">) =>
  p.esSaldo ? "Saldo de anticipo" : p.anticipo ? "Anticipo" : p.tipo === "cuadro" ? "Pago" : ETIQUETA_TIPO_CUADRO_REQ_ADMIN[p.tipo]

/** En qué va el pago, de que se pide a que se paga (junta el cuadro y su pago). */
export function etapaPagoProyecto(p: Pick<PagoProyecto, "estado" | "pagoEstado" | "revisor">): { etiqueta: string; clase: string; inactivo: boolean } {
  switch (p.estado) {
    case "por_revisar":
      return { etiqueta: p.revisor ? `Por revisar: ${p.revisor}` : "Por revisar", clase: AMARILLO, inactivo: false }
    case "devuelta":
      return { etiqueta: "Devuelto para corregir", clase: ROJO, inactivo: false }
    case "por_aprobar":
      return { etiqueta: "Por aprobar en Gerencia", clase: AMARILLO, inactivo: false }
    case "rechazada":
      return { etiqueta: "Rechazado", clase: ROJO, inactivo: false }
    case "cancelada":
      return { etiqueta: "Cancelado", clase: GRIS, inactivo: true }
  }
  if (p.pagoEstado === "anulado") return { etiqueta: "Anulado", clase: GRIS, inactivo: true }
  if (p.pagoEstado === "dispersado") return { etiqueta: "Pagado", clase: VERDE, inactivo: false }
  return { etiqueta: "Aprobado, por pagar", clase: AZUL, inactivo: false }
}

/** Cómo va el saldo de un anticipo. */
export function textoSaldoAnticipo(a: NonNullable<PagoProyecto["anticipo"]>, fecha: (iso: string) => string): string {
  if (a.saldoCodigo) return `se pidió en ${a.saldoCodigo}`
  if (a.cerrado) return "no se va a pagar"
  return a.saldoModo === "fecha" && a.saldoFecha ? `se paga el ${fecha(a.saldoFecha)}` : "se paga contraentrega"
}
