import { describe, expect, it } from "vitest"
import path from "path"
import { isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToBuffer } from "@react-pdf/renderer"
import type { SolicitudContratoDetalle } from "@/lib/contratos"
import {
  DESPUES_FIN,
  leerAjustesClausulas,
  limpiarAjustesClausulas,
  nombreDeTitulo,
  numeroDeTitulo,
  ordenarClausulas,
  partirTextoClausula,
  sinAjustes,
  textoConValores,
  tituloNumerado,
  type AjustesClausulas,
} from "@/lib/minuta-clausulas"
import { minutaSuministroPorDefecto } from "@/lib/minuta-suministro"
import { minutaObraVacia } from "@/lib/minuta-obra"
import { minutaVacia } from "@/lib/minuta-mano-obra"
import { minutaArrendamientoVacia } from "@/lib/minuta-arrendamiento"
import { minutaVehiculoVacia } from "@/lib/minuta-vehiculo"
import { minutaServiciosVacia } from "@/lib/minuta-servicios"
import { MinutaSuministroPDF } from "@/components/minuta-suministro-pdf"
import { MinutaObraPDF } from "@/components/minuta-obra-pdf"
import { MinutaManoObraPDF } from "@/components/minuta-mano-obra-pdf"
import { MinutaArrendamientoPDF } from "@/components/minuta-arrendamiento-pdf"
import { MinutaVehiculoPDF } from "@/components/minuta-vehiculo-pdf"
import { MinutaServiciosPDF } from "@/components/minuta-servicios-pdf"
import { ClausulasMinuta, buscarClausulasMinuta, clausulasParaEditor } from "@/components/minuta-clausulas-pdf"

// Cláusulas editables de las minutas (lib/minuta-clausulas.ts,
// components/minuta-clausulas-pdf.tsx).

describe("títulos de cláusula", () => {
  it.each([
    ["PRIMERA. – OBJETO:", 1, "OBJETO:"],
    ["DÉCIMO SEGUNDA - CESIÓN:", 12, "CESIÓN:"],
    ["VIGÉSIMA SEGUNDA- LUGAR DE EJECUCIÓN:", 22, "LUGAR DE EJECUCIÓN:"],
    ["DÉCIMA NOVENA: NOTIFICACIONES", 19, "NOTIFICACIONES"],
    ["CUARTA-OBLIGACIONES GENERALES DEL CONTRATANTE:", 4, "OBLIGACIONES GENERALES DEL CONTRATANTE:"],
    ["FORMA DE PAGO:", null, "FORMA DE PAGO:"],
  ])("%s", (titulo, numero, nombre) => {
    expect(numeroDeTitulo(titulo)).toBe(numero)
    expect(nombreDeTitulo(titulo)).toBe(nombre)
  })

  it("título con otro número", () => {
    expect(tituloNumerado(12, "cesión")).toBe("DÉCIMA SEGUNDA. – CESIÓN:")
    expect(tituloNumerado(3, "INSPECCIÓN.")).toBe("TERCERA. – INSPECCIÓN.")
  })
})

const base = [
  { id: "c1", titulo: "PRIMERA. OBJETO:" },
  { id: "c2", titulo: "SEGUNDA. PLAZO:" },
  { id: "c3", titulo: "TERCERA. VALOR:" },
  // La plantilla de arrendamiento salta números.
  { id: "c6", titulo: "SEXTA. NOTIFICACIONES:" },
]
const ajustes = (a: Partial<AjustesClausulas>): AjustesClausulas => ({ ...sinAjustes(), ...a })
const titulos = (a: AjustesClausulas) => ordenarClausulas(base, a).map((c) => c.titulo)

describe("orden y numeración", () => {
  it("sin cambios, cada una con su título de siempre (aunque la plantilla salte números)", () => {
    expect(titulos(sinAjustes())).toEqual(base.map((b) => b.titulo))
  })

  it("al borrar una, las siguientes se corren", () => {
    expect(titulos(ajustes({ cambios: { c2: { borrada: true } } }))).toEqual(["PRIMERA. OBJETO:", "SEGUNDA. – VALOR:", "TERCERA. – NOTIFICACIONES:"])
  })

  it("una nueva en medio y otra al final", () => {
    const a = ajustes({
      nuevas: [
        { id: "n1", despuesDe: "c1", titulo: "anticipo", texto: "t" },
        { id: "n2", despuesDe: DESPUES_FIN, titulo: "Pólizas", texto: "t" },
      ],
    })
    expect(titulos(a)).toEqual([
      "PRIMERA. OBJETO:",
      "SEGUNDA. – ANTICIPO:",
      "TERCERA. – PLAZO:",
      "CUARTA. – VALOR:",
      "QUINTA. – NOTIFICACIONES:",
      "SEXTA. – PÓLIZAS:",
    ])
  })

  it("una nueva después de la última sigue el número de la plantilla", () => {
    expect(titulos(ajustes({ nuevas: [{ id: "n1", despuesDe: DESPUES_FIN, titulo: "Otra", texto: "" }] })).at(-1)).toBe("SÉPTIMA. – OTRA:")
  })

  it("cambiar solo el título conserva el número", () => {
    expect(titulos(ajustes({ cambios: { c2: { titulo: "Duración" } } }))[1]).toBe("SEGUNDA. – DURACIÓN:")
  })
})

describe("guardar y leer", () => {
  it("las cláusulas adicionales de antes pasan a ser nuevas al final", () => {
    expect(leerAjustesClausulas(undefined, [{ titulo: "A", texto: "x" }]).nuevas).toEqual([{ id: "n1", despuesDe: DESPUES_FIN, titulo: "A", texto: "x" }])
  })

  it("limpia cambios vacíos y nuevas vacías", () => {
    const a = limpiarAjustesClausulas({
      cambios: { c1: { titulo: " ", texto: "" }, c2: { borrada: true }, c3: { texto: " Hola\r\n" } },
      nuevas: [{ id: "n1", despuesDe: "c1", titulo: " ", texto: " " }],
    })
    expect(a).toEqual({ cambios: { c2: { borrada: true }, c3: { texto: "Hola" } }, nuevas: [] })
  })

  it("ignora basura", () => {
    expect(leerAjustesClausulas({ cambios: { c1: "x", c2: { borrada: "si", texto: 3 } }, nuevas: [null, { titulo: "sin id" }] })).toEqual({
      cambios: { c2: {} },
      nuevas: [],
    })
  })
})

describe("texto reescrito", () => {
  it("párrafos, datos, negrita y tablas", () => {
    expect(partirTextoClausula("El valor es **{valorLetras} (${valor})** M/CTE.\n\n[[Tabla: amparos]]\nOtro párrafo.")).toEqual([
      {
        tipo: "parrafo",
        piezas: [
          { tipo: "texto", texto: "El valor es ", negrita: false },
          { tipo: "dato", clave: "valorLetras", negrita: true },
          { tipo: "texto", texto: " ($", negrita: true },
          { tipo: "dato", clave: "valor", negrita: true },
          { tipo: "texto", texto: ")", negrita: true },
          { tipo: "texto", texto: " M/CTE.", negrita: false },
        ],
      },
      { tipo: "fijo", etiqueta: "Tabla: amparos" },
      { tipo: "parrafo", piezas: [{ tipo: "texto", texto: "Otro párrafo.", negrita: false }] },
    ])
  })

  it("para leer en el editor", () => {
    expect(textoConValores("Plazo de {plazo} y **{otro}**.", { plazo: "treinta (30) días" })).toBe("Plazo de treinta (30) días y {otro}.")
  })
})

// ---------------------------------------------------------------- en el PDF
const detalle = {
  id: "c",
  numero: 12,
  codigo: "CJ-001-0012",
  proyectoId: "p",
  proyectoCodigo: "X",
  proyectoNombre: "COMFIAR",
  tipo: "suministro_instalacion",
  estado: "pre_aprobacion",
  contratistaNombre: "Eléctricos Industriales Ltda",
  contratistaDocumento: "",
  objeto: "Suministrar e instalar las luminarias LED de la bodega.",
  valor: 10_000_000,
  plazoTipo: "duracion",
  fechaInicio: null,
  fechaFin: null,
  duracionCantidad: 30,
  duracionUnidad: "dias",
  solicitadoPorNombre: null,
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
  contratistaId: "k",
  contratistaCorreo: "",
  contratistaTipoPersona: "juridica",
  contratistaDocumentos: [],
  anexoTipo: "valor_global",
  valorMensual: null,
  tieneAnticipo: true,
  anticipoPorcentaje: 30,
  formaPago: "Contra entrega.",
  correoNotificacion: "c@d.co",
  observaciones: null,
  domicilioDepartamento: null,
  datosTipo: {},
  obligaciones: ["Retirar los sobrantes."],
  entregables: [],
  items: [],
  documentos: [],
} as SolicitudContratoDetalle

const extra = {
  proyectoCiudad: "Arauca",
  empresaNombre: "CONYCA SOLUCIONES S.A.S",
  empresaNit: null,
  contratistaTipoDocumento: "NIT",
  contratistaNumeroDocumento: "900999103",
  contratistaDv: 2,
  contratistaRepresentante: "Ricardo Gómez",
  contratistaRepresentanteDocumento: "80990102",
  contratistaRepresentanteTipoDocumento: "CC",
  contratistaCiudad: "Barranquilla",
}

const logo = path.join(process.cwd(), "public", "logo-conyca.png")
const minuta = minutaSuministroPorDefecto(detalle, extra, "2026-10-13")

// Títulos de las cláusulas tal como salen (recorre lo que dibuja ClausulasMinuta).
function titulosDibujados(n: ReactNode, salida: string[] = []): string[] {
  if (Array.isArray(n)) n.forEach((x) => titulosDibujados(x, salida))
  else if (isValidElement(n)) {
    const p = n.props as { titulo?: unknown; children?: ReactNode }
    if (typeof p.titulo === "string") salida.push(p.titulo)
    titulosDibujados(p.children, salida)
  }
  return salida
}
const clausulasDe = (m: typeof minuta) => buscarClausulasMinuta(MinutaSuministroPDF({ minuta: m, numero: "CJ-001-0012", logo }))
const dibujar = (m: typeof minuta) => ClausulasMinuta({ ajustes: m.clausulas, datos: m, children: clausulasDe(m) }) as ReactElement

describe("cláusulas en el PDF de suministro", () => {
  it("el editor recibe todas las cláusulas con su texto, sus datos y sus tablas", () => {
    const { clausulas, valores } = clausulasParaEditor(clausulasDe(minuta))
    expect(clausulas).toHaveLength(18)
    expect(clausulas[0].id).toBe("c1")
    expect(clausulas[0].texto).toContain("{objeto}, para el proyecto {obra}.")
    expect(clausulas[0].texto).toContain("[[Tabla: especificaciones técnicas (ítems)]]")
    expect(clausulas[0].fijos).toEqual(["Tabla: especificaciones técnicas (ítems)"])
    expect(clausulas[1].texto).toContain("**{valorLetras} (${valor}) M/CTE,**")
    // La forma de pago es parte de la segunda.
    expect(clausulas[1].texto).toContain("{formaPago}")
    expect(clausulas[3].texto).toBe("[[Lista: obligaciones del contratante]]")
    expect(valores.valor).toBe("10.000.000")
    expect(valores.plazo).toBe("treinta (30) días calendario")
  })

  it("sin cambios salen igual que siempre", () => {
    expect(titulosDibujados(dibujar(minuta)).slice(0, 4)).toEqual([
      "PRIMERA. – OBJETO:",
      "SEGUNDO. - VALOR Y FORMA DE PAGO:",
      "FORMA DE PAGO:",
      "TERCERA. - PLAZO DEL CONTRATO:",
    ])
  })

  it("borrar, reescribir y añadir: la numeración sigue corrida", () => {
    const m = {
      ...minuta,
      clausulas: {
        cambios: { c2: { borrada: true }, c3: { texto: "Plazo de {plazo}.\nSegundo párrafo." } },
        nuevas: [{ id: "n1", despuesDe: "c3", titulo: "Seguros", texto: "Texto nuevo." }],
      },
    }
    const t = titulosDibujados(dibujar(m))
    expect(t.slice(0, 4)).toEqual(["PRIMERA. – OBJETO:", "SEGUNDA. – PLAZO DEL CONTRATO:", "TERCERA. – SEGUROS:", "CUARTA. – OBLIGACIONES DEL CONTRATANTE:"])
    expect(t).not.toContain("FORMA DE PAGO:")
    expect(t.at(-1)).toBe("DÉCIMA OCTAVA. – NOTIFICACIONES:")
  })
})

describe("las seis plantillas se dibujan con cláusulas cambiadas", () => {
  const cambios: AjustesClausulas = {
    cambios: { c2: { borrada: true }, c3: { texto: "Valor: {valor}. Plazo: {plazo}." } },
    nuevas: [{ id: "n1", despuesDe: "c1", titulo: "Nueva", texto: "**Texto** con {dato}." }],
  }
  it.each([
    ["suministro", () => <MinutaSuministroPDF minuta={{ ...minuta, clausulas: cambios }} numero="X" logo={logo} foco="clausula:c3" />],
    ["obra", () => <MinutaObraPDF minuta={{ ...minutaObraVacia(), clausulas: cambios }} numero="X" logo={logo} />],
    ["mano de obra (anterior)", () => <MinutaManoObraPDF minuta={{ ...minutaVacia(), clausulas: cambios }} numero="X" logo={logo} />],
    ["arrendamiento", () => <MinutaArrendamientoPDF minuta={{ ...minutaArrendamientoVacia(), clausulas: cambios }} numero="X" logo={logo} />],
    ["vehículo", () => <MinutaVehiculoPDF minuta={{ ...minutaVehiculoVacia(), clausulas: cambios }} numero="X" logo={logo} />],
    ["servicios", () => <MinutaServiciosPDF minuta={{ ...minutaServiciosVacia(), clausulas: cambios }} numero="X" logo={logo} />],
  ])("%s", async (_, doc) => {
    const b = await renderToBuffer(doc())
    expect(b.length).toBeGreaterThan(1000)
  }, 60000)
})
