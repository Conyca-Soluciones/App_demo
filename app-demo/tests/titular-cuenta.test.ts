import { pagoSinCuenta, puedeIrALiquidacion } from "@/lib/pagos"
import { describe, expect, it } from "vitest"
import {
  TIPOS_DOCUMENTO_TITULAR,
  mapTitularCuenta,
  titularManualVacio,
  titularParaGuardar,
  titularVacio,
  validarTitularManual,
} from "@/lib/titular-cuenta"

describe("titular de la cuenta", () => {
  it("sin casilla = la cuenta de quien factura", () => {
    expect(titularParaGuardar(null)).toEqual({ ok: true, titular: null })
  })

  it("con casilla exige titular y cuenta", () => {
    expect(titularParaGuardar(titularVacio())).toMatchObject({ ok: false, error: expect.stringMatching(/titular/) })
    expect(titularParaGuardar({ ...titularVacio(), terceroId: "t2" })).toMatchObject({ ok: false, error: expect.stringMatching(/cuenta/) })
    expect(titularParaGuardar({ ...titularVacio(), terceroId: "t2", cuentaId: "c2" })).toEqual({
      ok: true,
      titular: { tercero_id: "t2", cuenta_id: "c2" },
    })
  })

  it("lee lo guardado en el acta", () => {
    expect(mapTitularCuenta(null)).toBeNull()
    expect(
      mapTitularCuenta({
        tercero_id: "t2",
        razon_social: "LUIS CARLOS PEREZ",
        tipo_documento: "CC",
        numero_documento: "1234",
        dv: null,
        cuenta_id: "c2",
        banco: "BANCOLOMBIA",
        tipo_cuenta: "AHORROS",
        numero_cuenta: "••8901",
        verificada: true,
      })
    ).toEqual({
      terceroId: "t2",
      nombre: "LUIS CARLOS PEREZ",
      documento: "CC 1234",
      cuentaId: "c2",
      cuentaTexto: "BANCOLOMBIA · Ahorros · ••8901",
      cuentaVerificada: true,
    })
  })
})

describe("titular escrito a mano (Otro, 20270101010800)", () => {
  const base = {
    ...titularManualVacio(),
    tipoDocumento: "CC",
    numeroDocumento: "1.020.304",
    primerNombre: "Ana",
    primerApellido: "Pérez",
    bancoId: "b1",
    tipoCuenta: "AHORROS",
    numeroCuenta: "123-456-789",
  }

  it("persona completa con certificación: sin errores", () => {
    expect(validarTitularManual(base, { existe: false, conCertificacion: true })).toEqual({})
  })

  it("pide primer nombre y primer apellido (los segundos son opcionales)", () => {
    const e = validarTitularManual({ ...base, primerNombre: " ", primerApellido: "" }, { existe: false, conCertificacion: true })
    expect(Object.keys(e).sort()).toEqual(["primerApellido", "primerNombre"])
  })

  it("NIT pide razón social y no los nombres", () => {
    const nit = { ...base, tipoDocumento: "NIT", primerNombre: "", primerApellido: "" }
    expect(Object.keys(validarTitularManual(nit, { existe: false, conCertificacion: true }))).toEqual(["razonSocial"])
    expect(validarTitularManual({ ...nit, razonSocial: "ACME SAS" }, { existe: false, conCertificacion: true })).toEqual({})
  })

  it("si el documento ya está en Terceros no pide tipo ni nombre", () => {
    const e = validarTitularManual({ ...base, tipoDocumento: "", primerNombre: "", primerApellido: "" }, { existe: true, conCertificacion: true })
    expect(e).toEqual({})
  })

  it("banco, tipo, número de cuenta (5 a 17 dígitos) y certificación obligatorios", () => {
    const e = validarTitularManual({ ...base, bancoId: "", tipoCuenta: "", numeroCuenta: "12" }, { existe: false, conCertificacion: false })
    expect(Object.keys(e).sort()).toEqual(["bancoId", "certificacion", "numeroCuenta", "tipoCuenta"])
  })

  it("tipos de documento: no se ofrecen TI ni RC", () => {
    expect(TIPOS_DOCUMENTO_TITULAR).not.toContain("TI")
    expect(validarTitularManual({ ...base, tipoDocumento: "TI" }, { existe: false, conCertificacion: true }).tipoDocumento).toBeTruthy()
  })

  it("un pago con titular a mano sin verificar no pasa a liquidación", () => {
    expect(puedeIrALiquidacion({ metodoPago: "transferencia", cuentaId: "c1", titularManual: true })).toBe(false)
    expect(puedeIrALiquidacion({ metodoPago: "transferencia", cuentaId: "c1", titularManual: false })).toBe(true)
    // Sigue teniendo cuenta: no sale en rojo como "sin cuenta".
    expect(pagoSinCuenta({ metodoPago: "transferencia", cuentaId: "c1", estado: "aprobado" })).toBe(false)
  })
})
