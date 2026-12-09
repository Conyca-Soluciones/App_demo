import { describe, expect, it } from "vitest"
import {
  errorCantidadRevision,
  etapaRevision,
  leerRevisionEstado,
  mapRequisicionPorRevisar,
} from "@/lib/revision-requisiciones"

describe("revisión de requisiciones (20270101010600)", () => {
  it("lee el estado de revisión", () => {
    expect(leerRevisionEstado("por_revisar")).toBe("por_revisar")
    expect(leerRevisionEstado("revisada")).toBe("revisada")
    expect(leerRevisionEstado("otra")).toBeNull()
    expect(leerRevisionEstado(null)).toBeNull()
  })

  it("solo muestra la etapa mientras está pendiente y con quien revisa", () => {
    expect(etapaRevision({ estado: "pendiente", revisionEstado: "por_revisar" })?.etiqueta).toBe("En revisión")
    expect(etapaRevision({ estado: "pendiente", revisionEstado: "devuelta" })?.etiqueta).toBe("Devuelta para corregir")
    expect(etapaRevision({ estado: "pendiente", revisionEstado: "revisada" })).toBeNull()
    expect(etapaRevision({ estado: "cancelada", revisionEstado: "por_revisar" })).toBeNull()
    expect(etapaRevision({ estado: "pendiente", revisionEstado: null })).toBeNull()
  })

  it("valida la cantidad que escribe quien revisa", () => {
    expect(errorCantidadRevision("5", 10)).toBeNull()
    expect(errorCantidadRevision(" 10 ", 10)).toBeNull()
    expect(errorCantidadRevision("11", 10)).toMatch(/Máximo 10/)
    expect(errorCantidadRevision("999", null)).toBeNull()
    expect(errorCantidadRevision("0", null)).toMatch(/mayor que cero/)
    expect(errorCantidadRevision("1,5", null)).toMatch(/entero/)
    expect(errorCantidadRevision("", null)).toMatch(/entero/)
  })

  it("lee la lista de la base", () => {
    const r = mapRequisicionPorRevisar({
      id: "a",
      codigo: "RQ-001-0080",
      extraordinaria: false,
      proyecto_codigo: "900-MAL",
      created_at: "2026-12-09T10:00:00Z",
      urgente: true,
      lineas: [{ id: "l1", insumo_descripcion: "Cemento", item_codigo: "1.1", item_descripcion: "Muro", cantidad: 5, maximo: 64606, en_apu: true }],
    })
    expect(r.codigo).toBe("RQ-001-0080")
    expect(r.urgente).toBe(true)
    expect(r.lineas[0]).toMatchObject({ id: "l1", cantidad: 5, maximo: 64606, enApu: true, insumoCodigo: null })
    expect(mapRequisicionPorRevisar({ id: "b", created_at: "x", lineas: [{ id: "l", maximo: null }] }).lineas[0].maximo).toBeNull()
  })
})
