import { describe, expect, it } from "vitest"
import { contratadoPara, cupoActividad, disponibleItem, topeValorUnitario, type ItemPresupuestoContrato } from "@/lib/contratos"

// Zapata del Malecón (4.1.1.3): 3 m³, ítem $1.063.562,11, mano de obra $200.000.
// El suministro de concreto tomó los 3 m³ (20270101011200).
const zapata: ItemPresupuestoContrato = {
  id: "z",
  codigo: "4.1.1.3",
  descripcion: "Zapata",
  unidad: "m³",
  cantidad: 3,
  valorUnitario: 1063562.11,
  valorManoObra: 200000,
  contratado: 3,
  disponible: 0,
  contratadoObra: 0,
  contratadoManoObra: 0,
  contratadoMateriales: 3,
}

describe("cupo de mano de obra aparte del de materiales", () => {
  it("el suministro no le quita cupo a la mano de obra", () => {
    expect(disponibleItem(zapata, "mano_obra")).toBe(3)
    expect(disponibleItem(zapata, "suministro_instalacion")).toBe(0)
    expect(disponibleItem(zapata, "obra")).toBe(0)
    expect(cupoActividad(zapata, "mano_obra")).toMatchObject({ disponible: 3, tope: 200000 })
  })

  it("la obra a todo costo usa los dos cupos", () => {
    const item = { ...zapata, contratado: 3, contratadoMateriales: 1, contratadoManoObra: 2 }
    expect(contratadoPara(item, "obra")).toBe(2)
    expect(contratadoPara({ ...item, contratadoObra: 1 }, "mano_obra")).toBe(3)
    expect(contratadoPara({ ...item, contratadoObra: 1 }, "suministro_instalacion")).toBe(2)
  })

  it("sin mano de obra en el APU, un solo cupo para todos", () => {
    const item = { ...zapata, valorManoObra: 0 }
    expect(disponibleItem(item, "mano_obra")).toBe(0)
    expect(topeValorUnitario(item, "suministro_instalacion")).toBe(1063562.11)
  })

  it("sin el desglose de la base, todo junto como antes", () => {
    const { contratadoObra, contratadoManoObra, contratadoMateriales, ...viejo } = zapata
    void contratadoObra; void contratadoManoObra; void contratadoMateriales
    expect(disponibleItem(viejo, "mano_obra")).toBe(0)
  })

  it("tope de valor: los demás tipos, el ítem menos la mano de obra", () => {
    expect(topeValorUnitario(zapata, "suministro_instalacion")).toBe(863562.11)
    expect(topeValorUnitario(zapata, "mano_obra")).toBe(200000)
    expect(topeValorUnitario(zapata, "obra")).toBe(1063562.11)
  })
})
