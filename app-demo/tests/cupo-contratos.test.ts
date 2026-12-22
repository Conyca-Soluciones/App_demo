import { describe, expect, it } from "vitest"
import {
  contratadoPara,
  cupoActividad,
  disponibleItem,
  motivoItemNoListo,
  tipoCupo,
  topeValorUnitario,
  validarSolicitud,
  type ItemPresupuestoContrato,
  type SolicitudContratoForm,
} from "@/lib/contratos"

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

// Obra con la mano de obra en otro contrato (20270101011300; caso CJ-001-0010:
// el suministro de concreto pasa a obra y su mano de obra va en el CJ-001-0011).
describe("obra con la mano de obra en otro contrato", () => {
  it("solo una obra cambia de tipo de cupo", () => {
    expect(tipoCupo("obra", true)).toBe("obra_materiales")
    expect(tipoCupo("obra", false)).toBe("obra")
    expect(tipoCupo("mano_obra", true)).toBe("mano_obra")
    expect(tipoCupo("suministro_instalacion", true)).toBe("suministro_instalacion")
  })

  it("cuenta como materiales: mismo cupo y tope que el suministro", () => {
    const item = { ...zapata, contratado: 3, contratadoMateriales: 1, contratadoManoObra: 2 }
    const t = tipoCupo("obra", true)
    expect(contratadoPara(item, t)).toBe(contratadoPara(item, "suministro_instalacion"))
    expect(topeValorUnitario(zapata, t)).toBe(863562.11)
    expect(cupoActividad({ ...zapata, contratadoMateriales: 1 }, t)).toMatchObject({ disponible: 2, tope: 863562.11 })
  })

  it("un ítem de subcontrato de mano de obra puede ir en ella", () => {
    const item = { modalidad: "mano_obra" as const, pendientes: 2 }
    expect(motivoItemNoListo(item, "obra")).toMatch(/subcontrato de mano de obra/)
    expect(motivoItemNoListo(item, tipoCupo("obra", true))).toBeNull()
  })

  it("la solicitud la manda solo en obra y revisa el ítem como materiales", () => {
    const form = {
      tipo: "obra",
      contratistaId: "c1",
      objeto: "Ejecutar el vaciado de concreto",
      anexoTipo: "valores_unitarios",
      valor: "",
      valorMensual: "",
      items: [{ presupuestoItemId: "z", cantidad: "2", valorUnitario: "800.000", manoObraCategoriaId: "" }],
      itemsGlobales: [],
      tieneAnticipo: false,
      anticipoPorcentaje: "",
      requierePoliza: true,
      formaPago: "Actas",
      metodoPago: "transferencia",
      pagoObservaciones: "",
      pseTitularDistinto: false,
      pseTitularNombre: "",
      titularCuenta: null,
      plazoTipo: "fechas",
      fechaInicio: "2026-12-01",
      fechaFin: "2027-03-31",
      duracionCantidad: "",
      duracionUnidad: "meses",
      obligaciones: ["N/A"],
      entregables: ["N/A"],
      correoNotificacion: "obra@contratista.co",
      observaciones: "",
      departamentoDomicilio: "Casanare",
      pagoCadaDias: "15",
      retencionGarantia: "no",
      retencionPorcentaje: "",
      inmuebleDireccion: "",
      inmuebleUso: "",
      canonIva: "",
      serviciosIncluidos: "",
      correoFactura: "",
      bienNombre: "",
      actas: "",
      exigeGarantia: "",
      sobreTopeJustificacion: "",
      manoObraAparte: true,
    } satisfies SolicitudContratoForm
    const catalogo = new Map([["z", { ...zapata, modalidad: "mano_obra" as const, contratado: 1, contratadoMateriales: 1 }]])

    const con = validarSolicitud(form, catalogo)
    expect(con.ok && con.datos.manoObraAparte).toBe(true)
    expect(con.ok && con.datos.sobreTopeJustificacion).toBeNull()

    // A todo costo: la modalidad lo frena.
    const sin = validarSolicitud({ ...form, manoObraAparte: false }, catalogo)
    expect(sin.ok ? null : sin.errores.items).toMatch(/subcontrato de mano de obra/)

    // En otro tipo la casilla no cuenta.
    const otro = validarSolicitud({ ...form, tipo: "suministro_instalacion" }, catalogo)
    expect(otro.ok && otro.datos.manoObraAparte).toBe(false)
  })
})
