import { describe, expect, it } from "vitest"
import { obligacionesPlantilla } from "@/lib/obligaciones-plantilla"
import { TIPOS_CONTRATO } from "@/lib/contratos"
import { OBLIGACIONES_ESPECIFICAS_OBRA } from "@/lib/minuta-obra"

describe("obligaciones de la plantilla en la solicitud de contrato", () => {
  it("cada tipo de contrato tiene su lista (puede estar vacía)", () => {
    for (const t of TIPOS_CONTRATO) expect(obligacionesPlantilla(t.valor)).not.toBeNull()
  })

  it("obra muestra las mismas que pone la minuta", () => {
    expect(obligacionesPlantilla("obra")?.obligaciones).toEqual(OBLIGACIONES_ESPECIFICAS_OBRA)
  })

  it("prestación de servicios no trae ninguna; sin tipo no hay tabla", () => {
    expect(obligacionesPlantilla("prestacion_servicios")?.obligaciones).toHaveLength(0)
    expect(obligacionesPlantilla("")).toBeNull()
  })
})
