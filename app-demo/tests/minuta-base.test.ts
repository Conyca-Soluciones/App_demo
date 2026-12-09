import { describe, expect, it } from "vitest"
import type { SolicitudContratoDetalle } from "@/lib/contratos"
import type { DatosExtraMinuta } from "@/lib/minuta-mano-obra"
import { limpiarMinutaSuministro, mezclarMinutaSuministro, minutaSuministroPorDefecto } from "@/lib/minuta-suministro"
import { CLAVE_BASE, conBaseSolicitud, nombreDatoMinuta, seguirSolicitud } from "@/lib/minuta-base"

// La minuta sigue a la solicitud (lib/minuta-base.ts): caso del contrato de
// combustible que pasó de $18.000.000 a $8.000.000 y la minuta guardada seguía
// diciendo 18 millones.

const detalle = (cambios: Partial<SolicitudContratoDetalle> = {}): SolicitudContratoDetalle => ({
  id: "c1",
  numero: 31,
  codigo: "CJ-001-0031",
  proyectoId: "p1",
  proyectoCodigo: "P-01",
  proyectoNombre: "Edificio Altos",
  tipo: "suministro_instalacion",
  estado: "pre_aprobacion",
  contratistaNombre: "Vidrios del Norte S.A.S",
  contratistaDocumento: "NIT 900999103-2",
  objeto: "Suministrar e instalar la ventanería del bloque 2.",
  valor: 10_000_000,
  plazoTipo: "duracion",
  fechaInicio: null,
  fechaFin: null,
  duracionCantidad: 30,
  duracionUnidad: "dias",
  solicitadoPorNombre: "Director",
  createdAt: "",
  enviadoAt: "",
  motivoResolucion: null,
  resueltoPorNombre: null,
  resueltoAt: null,
  minutaEstado: null,
  minutaEnviadaAt: null,
  minutaEnviadaPorNombre: null,
  minutaResueltaAt: null,
  minutaResueltaPorNombre: null,
  minutaMotivo: null,
  numeroContrato: null,
  clase: "grupo",
  tipoDetalle: null,
  referencia: null,
  retencionGarantiaPct: 0,
  retencionAnticipoPct: 0,
  retencionFicPct: 0,
  liquidadoAt: null,
  contratistaId: "k1",
  contratistaCorreo: "a@b.co",
  contratistaTipoPersona: "juridica",
  contratistaDocumentos: [],
  anexoTipo: "valores_unitarios",
  valorMensual: null,
  tieneAnticipo: true,
  anticipoPorcentaje: 30,
  formaPago: "Contra entrega de cada piso.",
  correoNotificacion: "ventas@vidrios.co",
  observaciones: null,
  domicilioDepartamento: null,
  datosTipo: {},
  obligaciones: ["Retirar los sobrantes", "N/A"],
  entregables: [],
  items: [{ presupuestoItemId: "i1", codigo: "8.2", actividad: "Ventana corrediza", unidad: "m2", cantidad: 40, valorUnitario: 250_000 }],
  documentos: [],
  ...cambios,
})

const extra: DatosExtraMinuta = {
  proyectoCiudad: "Arauca",
  empresaNombre: null,
  empresaNit: null,
  contratistaTipoDocumento: "NIT",
  contratistaNumeroDocumento: "900999103",
  contratistaDv: 2,
  contratistaRepresentante: "Ricardo Gómez",
  contratistaRepresentanteDocumento: "80990102",
  contratistaRepresentanteTipoDocumento: "CC",
  contratistaCiudad: "Cúcuta",
}

const antes = minutaSuministroPorDefecto(detalle({ valor: 18_000_000, anticipoPorcentaje: 16.67 }), extra, "2026-12-01")
const despues = minutaSuministroPorDefecto(detalle({ valor: 8_000_000, anticipoPorcentaje: 31.25, duracionCantidad: 60 }), extra, "2026-12-09")

// Lo que guarda la acción: la minuta y, aparte, la base de la solicitud.
const guardar = (m: typeof antes) => JSON.parse(JSON.stringify(conBaseSolicitud(limpiarMinutaSuministro(m), limpiarMinutaSuministro(antes))))

describe("la minuta sigue a la solicitud", () => {
  it("lo que Jurídica no tocó toma el valor nuevo de la solicitud", () => {
    const s = seguirSolicitud(guardar(antes), despues)
    const m = mezclarMinutaSuministro(despues, s.guardada)
    expect(m.valor).toBe("8.000.000")
    expect(m.valorLetras).toBe("OCHO MILLONES DE PESOS")
    expect(m.items).toEqual(despues.items)
    expect(m.formaPago).toContain("31,25")
    expect(m.plazo).toBe(despues.plazo)
    expect(s.conflictos).toEqual([])
  })

  it("lo que Jurídica editó a mano se conserva, y si la solicitud también cambió ese dato, avisa", () => {
    const editada = { ...antes, ciudadEjecucion: "Aguazul", formaPago: "Texto de Jurídica." }
    const s = seguirSolicitud(guardar(editada), despues)
    const m = mezclarMinutaSuministro(despues, s.guardada)
    expect(m.ciudadEjecucion).toBe("Aguazul")
    expect(m.formaPago).toBe("Texto de Jurídica.")
    expect(m.valor).toBe("8.000.000")
    expect(s.conflictos).toEqual(["formaPago"])
  })

  it("la fecha de firma guardada no cambia aunque el valor inicial sea hoy", () => {
    const s = seguirSolicitud(guardar(antes), despues)
    expect(mezclarMinutaSuministro(despues, s.guardada).fechaFirma).toBe("2026-12-01")
  })

  it("minuta guardada antes de esto (sin base): lo guardado gana, como siempre", () => {
    const vieja = limpiarMinutaSuministro(antes)
    const s = seguirSolicitud(vieja, despues)
    expect(mezclarMinutaSuministro(despues, s.guardada).valor).toBe("18.000.000")
    expect(s.conflictos).toEqual([])
  })

  it("la base no llega a la minuta y una base parcial solo mueve sus datos", () => {
    const g = { ...limpiarMinutaSuministro(antes), [CLAVE_BASE]: { valor: antes.valor } }
    const s = seguirSolicitud(g, despues)
    expect(CLAVE_BASE in (s.guardada as object)).toBe(false)
    const m = mezclarMinutaSuministro(despues, s.guardada)
    expect(m.valor).toBe("8.000.000")
    expect(m.valorLetras).toBe("DIECIOCHO MILLONES DE PESOS")
  })

  it("nombres legibles para el aviso", () => {
    expect(nombreDatoMinuta("formaPago")).toBe("forma de pago")
    expect(nombreDatoMinuta("domicilioCiudad")).toBe("domicilio ciudad")
  })
})
