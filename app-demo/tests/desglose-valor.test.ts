import { describe, expect, it } from "vitest"
import { DESGLOSE_INICIAL, calcularDesglose, desgloseEnTexto, type DatosDesglose } from "@/lib/desglose-valor"

const d = (x: Partial<DatosDesglose>): DatosDesglose => ({ ...DESGLOSE_INICIAL, ...x })
const suma = (r: ReturnType<typeof calcularDesglose>) => (r?.ok ? Math.round(r.renglones.reduce((s, x) => s + x.valor, 0) * 100) / 100 : null)

describe("discriminar AIU e IVA", () => {
  it("sin discriminar no hay nada que mostrar", () => {
    expect(calcularDesglose(d({}), "5.025.677,85")).toBeNull()
  })

  it("AIU con IVA sobre la utilidad: el total del contrato no cambia", () => {
    const r = calcularDesglose(d({ desglose: "aiu", desgloseAdministracion: "5", desgloseImprevistos: "1", desgloseUtilidad: "5%" }), "5.025.677,85")
    expect(r?.ok && r.renglones.map((x) => x.concepto)).toEqual(["Costo directo", "Administración", "Imprevistos", "Utilidad", "IVA sobre la utilidad"])
    expect(suma(r)).toBe(5_025_677.85)
    if (!r?.ok) throw new Error("debe salir")
    const [directo, , , utilidad, iva] = r.renglones.map((x) => x.valor)
    expect(utilidad / directo).toBeCloseTo(0.05, 6)
    expect(iva / utilidad).toBeCloseTo(0.19, 6)
  })

  it("cuentas redondas: 1.000.000 con AIU 10/5/5 e IVA 19 % sobre la utilidad", () => {
    const r = calcularDesglose(d({ desglose: "aiu", desgloseAdministracion: "10", desgloseImprevistos: "5", desgloseUtilidad: "5" }), "1.209.500")
    expect(r?.ok && r.renglones.map((x) => x.valor)).toEqual([1_000_000, 100_000, 50_000, 50_000, 9_500])
    expect(r && desgloseEnTexto(r, (n) => String(n))).toBe(
      "costo directo $1000000; administración (10 %) $100000; imprevistos (5 %) $50000; utilidad (5 %) $50000; IVA sobre la utilidad (19 %) $9500"
    )
  })

  it("solo IVA sobre todo el valor", () => {
    const r = calcularDesglose(d({ desglose: "iva" }), "119.000")
    expect(r?.ok && r.renglones.map((x) => x.valor)).toEqual([100_000, 19_000])
  })

  it("el redondeo nunca descuadra el total", () => {
    for (const v of ["1", "999.999,99", "22.740.001,2", "493.851.750", "27.000.000,01"]) {
      const r = calcularDesglose(d({ desglose: "aiu", desgloseAdministracion: "7,33", desgloseImprevistos: "1,11", desgloseUtilidad: "4,56" }), v)
      expect(suma(r)).toBe(r?.ok ? r.total : NaN)
    }
  })

  it("dice qué falta", () => {
    expect(calcularDesglose(d({ desglose: "aiu" }), "100")).toMatchObject({ ok: false })
    expect(calcularDesglose(d({ desglose: "aiu", desgloseAdministracion: "10" }), "100")).toMatchObject({ ok: false, error: expect.stringContaining("utilidad") })
    expect(calcularDesglose(d({ desglose: "aiu", desgloseAdministracion: "10", desgloseIva: "0" }), "100")).toMatchObject({ ok: true })
    expect(calcularDesglose(d({ desglose: "iva", desgloseIva: "abc" }), "100")).toMatchObject({ ok: false })
  })
})
