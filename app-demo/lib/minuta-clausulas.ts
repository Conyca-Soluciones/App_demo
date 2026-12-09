// ---------------------------------------------------------------------------
// Cláusulas editables de las minutas (2026-12-09, pedido de Jurídica). Cada
// cláusula numerada de la plantilla se puede borrar o reescribir, y se pueden
// añadir cláusulas nuevas en cualquier punto. Lo que cambia se guarda en la
// minuta (`clausulas`, dentro de contratos.minuta_datos) como AJUSTES sobre la
// plantilla: así el texto de la plantilla sigue viviendo en los PDF
// (components/minuta-*-pdf.tsx, cada cláusula envuelta en <Cl>) y una cláusula
// que nadie tocó sale como siempre. La numeración se corre sola al borrar o
// añadir (ordenarClausulas).
//
// Texto de una cláusula reescrita: un párrafo por línea; {dato} se llena con el
// dato de la minuta (el valor, el plazo...: así sigue a la solicitud), lo que
// va entre ** sale en negrita, y una línea [[...]] es una tabla o lista que se
// edita en su sección del editor (partirTextoClausula). Sin dependencias.
// ---------------------------------------------------------------------------

import { ordinalClausula } from "@/lib/minuta-mano-obra"

export type CambioClausula = { borrada?: boolean; titulo?: string; texto?: string }
export type ClausulaNueva = { id: string; despuesDe: string; titulo: string; texto: string }
export type AjustesClausulas = { cambios: Record<string, CambioClausula>; nuevas: ClausulaNueva[] }

// Una nueva antes de la primera cláusula, o después de la última (también las
// "cláusulas adicionales" de antes).
export const DESPUES_INICIO = "inicio"
export const DESPUES_FIN = "fin"

export const sinAjustes = (): AjustesClausulas => ({ cambios: {}, nuevas: [] })

const texto = (x: unknown) => (typeof x === "string" ? x : "")
const esObjeto = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x)

// Lee lo guardado. `adicionalesViejas` = las "cláusulas adicionales" de las
// minutas guardadas antes de esto ({titulo, texto}[], al final): pasan a ser
// cláusulas nuevas después de la última.
export function leerAjustesClausulas(valor: unknown, adicionalesViejas?: unknown): AjustesClausulas {
  const r = sinAjustes()
  if (esObjeto(valor)) {
    if (esObjeto(valor.cambios)) {
      for (const [id, c] of Object.entries(valor.cambios)) {
        if (!esObjeto(c)) continue
        const cambio: CambioClausula = {}
        if (c.borrada === true) cambio.borrada = true
        if (typeof c.titulo === "string") cambio.titulo = c.titulo
        if (typeof c.texto === "string") cambio.texto = c.texto
        r.cambios[id] = cambio
      }
    }
    if (Array.isArray(valor.nuevas)) {
      for (const n of valor.nuevas) {
        if (!esObjeto(n) || typeof n.id !== "string") continue
        r.nuevas.push({ id: n.id, despuesDe: texto(n.despuesDe) || DESPUES_FIN, titulo: texto(n.titulo), texto: texto(n.texto) })
      }
    }
  } else if (Array.isArray(adicionalesViejas)) {
    adicionalesViejas.forEach((a, i) => {
      if (esObjeto(a)) r.nuevas.push({ id: `n${i + 1}`, despuesDe: DESPUES_FIN, titulo: texto(a.titulo), texto: texto(a.texto) })
    })
  }
  return r
}

// Para guardar: sin espacios de más, sin cambios vacíos ni nuevas vacías.
export function limpiarAjustesClausulas(a: AjustesClausulas): AjustesClausulas {
  const cambios: Record<string, CambioClausula> = {}
  for (const [id, c] of Object.entries(a.cambios)) {
    const cambio: CambioClausula = {}
    if (c.borrada) cambio.borrada = true
    if (c.titulo !== undefined && c.titulo.trim()) cambio.titulo = c.titulo.trim()
    if (c.texto !== undefined && c.texto.trim()) cambio.texto = c.texto.replace(/\r\n/g, "\n").trim()
    if (Object.keys(cambio).length > 0) cambios[id] = cambio
  }
  const nuevas = a.nuevas
    .map((n) => ({ ...n, titulo: n.titulo.trim(), texto: n.texto.replace(/\r\n/g, "\n").trim() }))
    .filter((n) => n.titulo || n.texto)
  return { cambios, nuevas }
}

export const hayAjustes = (a: AjustesClausulas) => Object.keys(a.cambios).length > 0 || a.nuevas.length > 0

// Id libre para una cláusula nueva.
export function idNueva(a: AjustesClausulas): string {
  const usados = new Set(a.nuevas.map((n) => n.id))
  let i = a.nuevas.length + 1
  while (usados.has(`n${i}`)) i++
  return `n${i}`
}

// ---------------------------------------------------------------- títulos
const VALOR_ORDINAL: [RegExp, number][] = [
  [/^PRIMER[OA]?$/, 1],
  [/^SEGUND[OA]$/, 2],
  [/^TERCER[OA]?$/, 3],
  [/^CUART[OA]$/, 4],
  [/^QUINT[OA]$/, 5],
  [/^SEXT[OA]$/, 6],
  [/^S[ÉE]PTIM[OA]$/, 7],
  [/^OCTAV[OA]$/, 8],
  [/^NOVEN[OA]$/, 9],
  [/^D[ÉE]CIM[OA]$/, 10],
  [/^UND[ÉE]CIM[OA]$/, 11],
  [/^DUOD[ÉE]CIM[OA]$/, 12],
  [/^VIG[ÉE]SIM[OA]$/, 20],
  [/^TRIG[ÉE]SIM[OA]$/, 30],
  [/^CUADRAG[ÉE]SIM[OA]$/, 40],
]
const valorOrdinal = (palabra: string) => VALOR_ORDINAL.find(([re]) => re.test(palabra))?.[1] ?? null

// Las palabras del ordinal al inicio del título ("DÉCIMA PRIMERA. – OBJETO:").
function partesTitulo(titulo: string): { numero: number | null; nombre: string } {
  let resto = titulo.trim()
  let numero = 0
  for (;;) {
    const m = /^([A-Za-zÁÉÍÓÚÑáéíóúñ]+)(\s*)/.exec(resto)
    const v = m ? valorOrdinal(m[1].toUpperCase()) : null
    if (!m || v === null) break
    numero += v
    resto = resto.slice(m[0].length)
  }
  if (numero === 0) return { numero: null, nombre: titulo.trim() }
  return { numero, nombre: resto.replace(/^[\s.\-–—:]+/, "") }
}

// "DÉCIMA PRIMERA. – OBJETO:" -> 11. null si no empieza por un ordinal.
export const numeroDeTitulo = (titulo: string) => partesTitulo(titulo).numero
// "DÉCIMA PRIMERA. – OBJETO:" -> "OBJETO:".
export const nombreDeTitulo = (titulo: string) => partesTitulo(titulo).nombre

// Título con otro número: (12, "OBJETO:") -> "DÉCIMA SEGUNDA. – OBJETO:".
export function tituloNumerado(n: number, nombre: string): string {
  const limpio = nombre.trim().replace(/^[\s.\-–—:]+/, "").toUpperCase()
  if (!limpio) return `${ordinalClausula(n)}.`
  return `${ordinalClausula(n)}. – ${limpio}${/[:.]$/.test(limpio) ? "" : ":"}`
}

// Id de una cláusula de la plantilla: su número ("c11"); si el título no
// empieza por un ordinal, el título simplificado.
export function idDeTitulo(titulo: string): string {
  const n = numeroDeTitulo(titulo)
  if (n !== null) return `c${n}`
  return (
    "t-" +
    titulo
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40)
  )
}

// ---------------------------------------------------------------- orden y números
export type ClausulaBase = { id: string; titulo: string }

// Una cláusula de la plantilla para el editor: su título y su texto en el
// formato de arriba ({dato}, **negrita**, [[tabla o lista]]).
export type ClausulaParaEditor = { id: string; titulo: string; texto: string; fijos: string[] }
export type ClausulasParaEditor = { clausulas: ClausulaParaEditor[]; valores: Record<string, string> }

export type ClausulaOrdenada =
  | { tipo: "plantilla"; id: string; numero: number; titulo: string; tituloOriginal: string; cambio: CambioClausula | null }
  | { tipo: "nueva"; id: string; numero: number; titulo: string; nueva: ClausulaNueva }

// Las cláusulas como salen en el PDF, con su número. Mientras no se haya
// borrado ni añadido nada antes, cada una conserva su número y su título tal
// como los trae la plantilla (algunas plantillas saltan números). Desde el
// primer cambio, la numeración sigue corrida.
export function ordenarClausulas(base: ClausulaBase[], ajustes: AjustesClausulas): ClausulaOrdenada[] {
  const ids = new Set(base.map((b) => b.id))
  const nuevasTras = new Map<string, ClausulaNueva[]>()
  for (const n of ajustes.nuevas) {
    const donde = n.despuesDe === DESPUES_INICIO || ids.has(n.despuesDe) ? n.despuesDe : DESPUES_FIN
    nuevasTras.set(donde, [...(nuevasTras.get(donde) ?? []), n])
  }
  const salida: ClausulaOrdenada[] = []
  let intacto = true
  let previo = 0
  const agregarNuevas = (donde: string) => {
    for (const n of nuevasTras.get(donde) ?? []) {
      intacto = false
      previo += 1
      salida.push({ tipo: "nueva", id: n.id, numero: previo, titulo: tituloNumerado(previo, n.titulo), nueva: n })
    }
  }
  agregarNuevas(DESPUES_INICIO)
  for (const b of base) {
    const cambio = ajustes.cambios[b.id] ?? null
    if (cambio?.borrada) {
      intacto = false
    } else {
      const original = numeroDeTitulo(b.titulo)
      const numero = intacto && original !== null && original > previo ? original : previo + 1
      if (numero !== original) intacto = false
      const titulo =
        intacto && !cambio?.titulo ? b.titulo : tituloNumerado(numero, cambio?.titulo ?? nombreDeTitulo(b.titulo))
      salida.push({ tipo: "plantilla", id: b.id, numero, titulo, tituloOriginal: b.titulo, cambio })
      previo = numero
    }
    agregarNuevas(b.id)
  }
  agregarNuevas(DESPUES_FIN)
  return salida
}

// ---------------------------------------------------------------- texto reescrito
export type PiezaTexto = { tipo: "texto"; texto: string; negrita: boolean } | { tipo: "dato"; clave: string; negrita: boolean }
export type BloqueTexto = { tipo: "parrafo"; piezas: PiezaTexto[] } | { tipo: "fijo"; etiqueta: string }

const RE_FIJO = /^\s*\[\[(.+?)\]\]\s*$/
const RE_DATO = /\{([A-Za-z][A-Za-z0-9]*)\}/g

function piezasDeLinea(linea: string, negritaInicial: boolean): { piezas: PiezaTexto[]; negrita: boolean } {
  const piezas: PiezaTexto[] = []
  let negrita = negritaInicial
  linea.split("**").forEach((trozo, i) => {
    if (i > 0) negrita = !negrita
    let desde = 0
    for (const m of trozo.matchAll(RE_DATO)) {
      if (m.index! > desde) piezas.push({ tipo: "texto", texto: trozo.slice(desde, m.index), negrita })
      piezas.push({ tipo: "dato", clave: m[1], negrita })
      desde = m.index! + m[0].length
    }
    if (desde < trozo.length) piezas.push({ tipo: "texto", texto: trozo.slice(desde), negrita })
  })
  return { piezas, negrita }
}

// Un párrafo por línea (las vacías no cuentan). La negrita no pasa de una línea
// a otra: un ** sin cerrar termina con la línea.
export function partirTextoClausula(t: string): BloqueTexto[] {
  const bloques: BloqueTexto[] = []
  for (const linea of t.replace(/\r\n/g, "\n").split("\n")) {
    if (!linea.trim()) continue
    const fijo = RE_FIJO.exec(linea)
    if (fijo) {
      bloques.push({ tipo: "fijo", etiqueta: fijo[1].trim() })
      continue
    }
    const { piezas } = piezasDeLinea(linea.trim(), false)
    if (piezas.length > 0) bloques.push({ tipo: "parrafo", piezas })
  }
  return bloques
}

// Tablas o listas ([[...]]) que trae un texto.
export const fijosDeTexto = (t: string) =>
  partirTextoClausula(t).flatMap((b) => (b.tipo === "fijo" ? [b.etiqueta] : []))

// Datos {dato} que trae un texto.
export const datosDeTexto = (t: string) => [...new Set([...t.matchAll(RE_DATO)].map((m) => m[1]))]

// El texto con los {datos} cambiados por su valor y sin los ** (para leerlo en
// el editor).
export function textoConValores(t: string, valores: Record<string, string>): string {
  return t.replace(RE_DATO, (todo, clave: string) => valores[clave] ?? todo).replace(/\*\*/g, "")
}
