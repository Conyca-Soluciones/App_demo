import { describe, expect, it } from "vitest"
import { contratoIdValido, leerBorradorContrato, rutasQueSobran } from "@/lib/contratos-borrador"
import type { SolicitudContratoForm } from "@/lib/contratos"

const ID = "6f1c2a9e-1b2c-4d3e-8f90-123456789abc"

// Lo que importa del formulario vacío para leer un borrador: el tipo de cada campo.
const VACIO = {
  tipo: "",
  contratistaId: "",
  objeto: "",
  valor: "",
  items: [{ presupuestoItemId: "", cantidad: "", valorUnitario: "" }],
  tieneAnticipo: false,
  requierePoliza: true,
  titularCuenta: null,
  obligaciones: [],
} as unknown as SolicitudContratoForm

describe("leerBorradorContrato", () => {
  it("devuelve el formulario guardado y completa lo que falte con el vacío", () => {
    const b = leerBorradorContrato(ID, { form: { tipo: "obra", objeto: "Construir muro", tieneAnticipo: true }, documentos: [] }, VACIO)
    expect(b.contratoId).toBe(ID)
    expect(b.form.tipo).toBe("obra")
    expect(b.form.objeto).toBe("Construir muro")
    expect(b.form.tieneAnticipo).toBe(true)
    expect(b.form.requierePoliza).toBe(true) // no venía: el del vacío
    expect(b.form.items).toEqual(VACIO.items)
  })

  it("ignora valores de otro tipo y campos que el formulario ya no tiene", () => {
    const b = leerBorradorContrato(ID, { form: { valor: 18000000, tieneAnticipo: "si", items: "x", viejo: 1 } }, VACIO)
    expect(b.form.valor).toBe("")
    expect(b.form.tieneAnticipo).toBe(false)
    expect(b.form.items).toEqual(VACIO.items)
    expect("viejo" in b.form).toBe(false)
  })

  it("acepta el titular de la cuenta como objeto o null", () => {
    const titular = { terceroId: "t", nombre: "Ana", documento: "1", cuentaId: "c", cuentaTexto: "***1", cuentaVerificada: true }
    expect(leerBorradorContrato(ID, { form: { titularCuenta: titular } }, VACIO).form.titularCuenta).toEqual(titular)
    expect(leerBorradorContrato(ID, { form: { titularCuenta: "x" } }, VACIO).form.titularCuenta).toBeNull()
  })

  it("solo deja documentos de la carpeta del contrato y uno por tipo", () => {
    const doc = (tipo: string, ruta: string) => ({ tipo, ruta, nombreArchivo: `${tipo}.pdf`, tamano: 10, mime: "application/pdf" })
    const b = leerBorradorContrato(
      ID,
      {
        form: {},
        documentos: [doc("cotizacion", `${ID}/cotizacion-a.pdf`), doc("cotizacion", `${ID}/cotizacion-b.pdf`), doc("soat", "otro/soat.pdf"), "basura"],
      },
      VACIO
    )
    expect(b.documentos.map((d) => d.ruta)).toEqual([`${ID}/cotizacion-b.pdf`])
  })

  it("con datos dañados devuelve el formulario vacío", () => {
    const b = leerBorradorContrato(ID, null, VACIO)
    expect(b.form).toEqual(VACIO)
    expect(b.documentos).toEqual([])
  })
})

describe("ayudas del borrador", () => {
  it("rutasQueSobran: las de antes que ya no se usan", () => {
    expect(rutasQueSobran(["a", "b", "c"], ["b", "d"])).toEqual(["a", "c"])
  })
  it("contratoIdValido", () => {
    expect(contratoIdValido(ID)).toBe(true)
    expect(contratoIdValido("../otro")).toBe(false)
  })
})
