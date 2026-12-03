import { describe, expect, it } from "vitest"
import { etapaPagoProyecto, etapaRequisicion, mapEsperasProyecto, mapPagosProyecto, textoSaldoAnticipo, tipoPagoProyecto, tipoRequisicion } from "@/lib/seguimiento"

describe("etapaPagoProyecto", () => {
  const etapa = (estado: string, pagoEstado: string | null = null, revisor: string | null = null) =>
    etapaPagoProyecto({ estado: estado as never, pagoEstado, revisor })

  it("sigue el pago desde la revisión hasta que se paga", () => {
    expect(etapa("por_revisar", null, "Ana").etiqueta).toBe("Por revisar: Ana")
    expect(etapa("por_aprobar", "solicitado").etiqueta).toBe("Por aprobar en Gerencia")
    expect(etapa("aprobada", "aprobado").etiqueta).toBe("Aprobado, por pagar")
    expect(etapa("aprobada", "dispersado").etiqueta).toBe("Pagado")
  })
  it("solo lo cancelado y lo anulado se esconde", () => {
    expect(etapa("cancelada").inactivo).toBe(true)
    expect(etapa("aprobada", "anulado")).toMatchObject({ etiqueta: "Anulado", inactivo: true })
    expect(etapa("rechazada", "rechazado").inactivo).toBe(false)
    expect(etapa("devuelta").inactivo).toBe(false)
  })
})

describe("mapPagosProyecto", () => {
  it("lee el anticipo, la nómina y los gastos de la caja", () => {
    const { total, filas } = mapPagosProyecto({
      n: 3,
      filas: [
        { id: "a", tipo: "cuadro", codigo: "PA-1", valor: "500", estado: "aprobada", pago_estado: "aprobado", anticipo: { porcentaje: 50, total: 1000, saldo: 500, saldo_modo: "fecha", saldo_fecha: "2026-12-20" } },
        { id: "nomina:b", tipo: "nomina", codigo: "PA-2 y 12 más", quien: "13 personas", valor: 900, estado: "aprobada" },
        { id: "c", tipo: "caja_menor", codigo: "PA-3", valor: 30, estado: "aprobada", gastos: [{ concepto: "Agua", nombre: "Tienda", valor: "30" }] },
      ],
    })
    expect(total).toBe(3)
    expect(filas.map(tipoPagoProyecto)).toEqual(["Anticipo", "Nómina", "Caja menor"])
    expect(filas[0].valor).toBe(500)
    expect(textoSaldoAnticipo(filas[0].anticipo!, (f) => f)).toBe("se paga el 2026-12-20")
    expect(textoSaldoAnticipo({ ...filas[0].anticipo!, saldoCodigo: "PA-9" }, (f) => f)).toBe("se pidió en PA-9")
    expect(filas[1]).toMatchObject({ conSoporte: false, quien: "13 personas" })
    expect(filas[2].gastos).toEqual([{ fecha: null, nombre: "Tienda", concepto: "Agua", destino: null, valor: 30 }])
  })
  it("sin datos no falla", () => {
    expect(mapPagosProyecto(null)).toEqual({ total: 0, filas: [] })
    expect(mapEsperasProyecto(null)).toEqual([])
  })
})

it("etapa de la requisición: aprobación y compra con nombres distintos", () => {
  const e = (estado: string, estadoCompra: string | null = null) => etapaRequisicion({ estado: estado as never, estadoCompra: estadoCompra as never, sstEstado: null }).etiqueta
  expect(e("pendiente")).toBe("Por aprobar")
  expect(e("aprobada", "pendiente")).toBe("Por comprar")
  expect(e("aprobada", "parcial")).toBe("Comprada en parte")
  expect(e("aprobada", "completa")).toBe("Comprada")
  expect(e("cancelada")).toBe("Cancelada")
  expect(etapaRequisicion({ estado: "pendiente", estadoCompra: null, sstEstado: "por_revisar" }).etiqueta).toBe("En revisión de SST")
})

it("tipo de requisición", () => {
  expect(tipoRequisicion({ extraordinaria: false, administrativa: false })).toBe("Normal")
  expect(tipoRequisicion({ extraordinaria: true, administrativa: false })).toBe("Extraordinaria")
  expect(tipoRequisicion({ extraordinaria: false, administrativa: true })).toBe("Administrativa")
})
