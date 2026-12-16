// ---------------------------------------------------------------------------
// Discriminación del valor de un contrato en AIU e IVA (2026-12-15, pedido de
// Jurídica; caso CJ-001-0003). El valor TOTAL del contrato no cambia: de él se
// saca hacia atrás el costo directo, para que el anexo, las actas y los pagos
// sigan iguales. Solo es información de la minuta. Sin dependencias.
//
//   AIU: total = costo directo + A + I + U + IVA sobre la utilidad
//        (A, I y U son % del costo directo)
//   IVA: total = valor antes de IVA + IVA
// ---------------------------------------------------------------------------

import { leerNumero } from "@/lib/contratos"

export type TipoDesglose = "no" | "aiu" | "iva"

export type DatosDesglose = {
  desglose: TipoDesglose
  desgloseAdministracion: string // %
  desgloseImprevistos: string // %
  desgloseUtilidad: string // %
  desgloseIva: string // %
}

export const DESGLOSE_INICIAL: DatosDesglose = {
  desglose: "no",
  desgloseAdministracion: "",
  desgloseImprevistos: "",
  desgloseUtilidad: "",
  desgloseIva: "19",
}

export const esTipoDesglose = (x: unknown): x is TipoDesglose => x === "no" || x === "aiu" || x === "iva"

export type RenglonDesglose = { concepto: string; porcentaje: number | null; valor: number }
export type ResultadoDesglose = { ok: true; renglones: RenglonDesglose[]; total: number } | { ok: false; error: string }

const centavos = (n: number) => Math.round(n * 100) / 100

// Vacío = 0. null = no es un porcentaje entre 0 y 100.
function leerPorcentajeDesglose(t: string): number | null {
  const limpio = t.replace(/%/g, "").trim()
  if (!limpio) return 0
  const n = leerNumero(limpio)
  return n !== null && n >= 0 && n <= 100 ? n : null
}

// null = la minuta no discrimina el valor. El primer renglón (costo directo o
// valor antes de IVA) absorbe el redondeo: los renglones suman el total exacto.
export function calcularDesglose(d: DatosDesglose, valorTotal: string): ResultadoDesglose | null {
  if (d.desglose === "no") return null
  const total = leerNumero(valorTotal)
  if (total === null || total <= 0) return { ok: false, error: "Falta el valor del contrato." }
  const iva = leerPorcentajeDesglose(d.desgloseIva)
  if (iva === null) return { ok: false, error: "El IVA debe ser un porcentaje entre 0 y 100." }

  if (d.desglose === "iva") {
    if (iva === 0) return { ok: false, error: "Escribe el porcentaje de IVA." }
    const valorIva = centavos(total - total / (1 + iva / 100))
    return {
      ok: true,
      total,
      renglones: [
        { concepto: "Valor antes de IVA", porcentaje: null, valor: centavos(total - valorIva) },
        { concepto: "IVA", porcentaje: iva, valor: valorIva },
      ],
    }
  }

  const a = leerPorcentajeDesglose(d.desgloseAdministracion)
  const i = leerPorcentajeDesglose(d.desgloseImprevistos)
  const u = leerPorcentajeDesglose(d.desgloseUtilidad)
  if (a === null || i === null || u === null) return { ok: false, error: "Administración, imprevistos y utilidad deben ser porcentajes entre 0 y 100." }
  if (a + i + u === 0) return { ok: false, error: "Escribe los porcentajes de administración, imprevistos y utilidad." }
  if (iva > 0 && u === 0) return { ok: false, error: "El IVA va sobre la utilidad: escribe el porcentaje de utilidad, o deja el IVA en 0." }

  const directo = total / (1 + (a + i + u) / 100 + (u / 100) * (iva / 100))
  const utilidad = centavos((directo * u) / 100)
  const partes: RenglonDesglose[] = [
    { concepto: "Administración", porcentaje: a, valor: centavos((directo * a) / 100) },
    { concepto: "Imprevistos", porcentaje: i, valor: centavos((directo * i) / 100) },
    { concepto: "Utilidad", porcentaje: u, valor: utilidad },
    { concepto: "IVA sobre la utilidad", porcentaje: iva, valor: centavos((utilidad * iva) / 100) },
  ].filter((p) => p.porcentaje > 0)
  const suma = partes.reduce((s, p) => s + p.valor, 0)
  return { ok: true, total, renglones: [{ concepto: "Costo directo", porcentaje: null, valor: centavos(total - suma) }, ...partes] }
}

const formatoPct = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 4 })
export const conceptoConPorcentaje = (r: RenglonDesglose) => (r.porcentaje === null ? r.concepto : `${r.concepto} (${formatoPct.format(r.porcentaje)} %)`)

// "costo directo $ 4.480.000; administración (5 %) $ …" para la cláusula del valor.
export function desgloseEnTexto(r: ResultadoDesglose, pesos: (n: number) => string): string {
  if (!r.ok) return "__________"
  const minuscula = (t: string) => (t.startsWith("IVA") ? t : t.charAt(0).toLowerCase() + t.slice(1))
  return r.renglones.map((x) => `${minuscula(conceptoConPorcentaje(x))} $${pesos(x.valor)}`).join("; ")
}
