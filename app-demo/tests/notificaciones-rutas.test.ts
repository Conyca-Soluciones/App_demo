import { describe, expect, it } from "vitest"
import { codigoItemDeAviso, rutaNotificacion } from "@/lib/notificaciones-rutas"

const PRESUPUESTO = "ececa56c-41d0-4bc9-af37-6ead3827bdbd"

describe("codigoItemDeAviso", () => {
  it("lee el código del ítem de un insumo aprobado", () => {
    expect(
      codigoItemDeAviso(
        '"Estaca de madera h=0.50-0.60m * A= 4-5 cm" (ítem 1.9 de 900-CS-YOP-MALECÓN) fue aprobado con el código 5810. Ya está en el maestro de insumos.'
      )
    ).toBe("1.9")
  })
  it("lee el código de un rechazado y sin proyecto", () => {
    expect(codigoItemDeAviso('"Tela verde" (ítem 1.1) fue rechazado. Motivo: Ya existe')).toBe("1.1")
  })
  it("no se confunde con paréntesis en el nombre del insumo", () => {
    expect(codigoItemDeAviso('"Tubo (ítem 3 de lista)" (ítem 20101 de X (Y)) fue aprobado')).toBe("20101")
    expect(codigoItemDeAviso('"Tubo (ítem 3 de lista)" (ítem 20101 de PROY) fue aprobado')).toBe("20101")
  })
  it("sin ítem devuelve null", () => {
    expect(codigoItemDeAviso('"Pala cuadrada" fue rechazado. Motivo: Ya existe')).toBeNull()
    expect(codigoItemDeAviso(null)).toBeNull()
  })
})

describe("rutaNotificacion de insumos del presupuesto", () => {
  it("aprobado con ítem: al APU del ítem en su proyecto", () => {
    expect(
      rutaNotificacion({
        tipo: "insumo_aprobado",
        entidadTipo: "presupuesto",
        entidadId: PRESUPUESTO,
        mensaje: '"Cemento" (ítem 4.1.2 de P) fue aprobado con el código 1.',
      })
    ).toBe(`/presupuestos/ir?presupuesto=${PRESUPUESTO}&item=4.1.2`)
  })
  it("rechazado con ítem también", () => {
    expect(
      rutaNotificacion({
        tipo: "insumo_rechazado",
        entidadTipo: "presupuesto",
        entidadId: PRESUPUESTO,
        mensaje: '"Tela" (ítem 1.1 de P) fue rechazado.',
      })
    ).toBe(`/presupuestos/ir?presupuesto=${PRESUPUESTO}&item=1.1`)
  })
  it("sin ítem o sin mensaje: al presupuesto", () => {
    expect(rutaNotificacion({ tipo: "insumo_aprobado", entidadTipo: "presupuesto", entidadId: PRESUPUESTO })).toBe(
      "/presupuestos"
    )
  })
  it("falta la conversión sigue abriendo Revisar pendientes", () => {
    expect(
      rutaNotificacion({
        tipo: "insumo_por_convertir",
        entidadTipo: "presupuesto",
        entidadId: PRESUPUESTO,
        mensaje: '"Durmiente" (ítem 1.1 de P) fue aprobado',
      })
    ).toBe("/presupuestos?revisar=1")
  })
})
