// ---------------------------------------------------------------------------
// Escribir directamente sobre una cláusula de la minuta (2026-12-15, pedido de
// Jurídica). El texto se guarda igual que siempre (lib/minuta-clausulas.ts: un
// párrafo por línea, {dato}, **negrita**, [[tabla o lista]]); aquí se pasa a
// HTML para editarlo como un documento (components/editor-clausula.tsx) y de
// vuelta. Los datos salen con su valor y las tablas como un bloque: los dos se
// mueven o se borran enteros, no se escriben por dentro. Sin dependencias.
// ---------------------------------------------------------------------------

import { partirTextoClausula, type PiezaTexto } from "@/lib/minuta-clausulas"

const escapar = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// Después de un dato va un espacio de ancho cero: sin él, el navegador no deja
// poner el cursor entre el dato y el final del párrafo. Al leer se quita.
const ANCHO_CERO = "​"

export const CLASE_DATO = "rounded bg-sky-100 px-0.5 text-sky-900"
const CLASE_FIJO = "my-1 block rounded border border-dashed bg-muted/50 px-2 py-1 text-xs text-muted-foreground select-none"

export function htmlDeTexto(t: string, valores: Record<string, string>): string {
  const pieza = (p: PiezaTexto) => {
    const contenido =
      p.tipo === "texto"
        ? escapar(p.texto)
        : `<span data-dato="${escapar(p.clave)}" contenteditable="false" title="Dato de la minuta: cambia con ella. Doble clic para escribirlo a mano." class="${CLASE_DATO}">${escapar(valores[p.clave] || `{${p.clave}}`)}</span>${ANCHO_CERO}`
    return p.negrita ? `<b>${contenido}</b>` : contenido
  }
  const bloques = partirTextoClausula(t).map((b) =>
    b.tipo === "fijo"
      ? `<div data-fijo="${escapar(b.etiqueta)}" contenteditable="false" class="${CLASE_FIJO}">${escapar(b.etiqueta)} (se edita en su sección)</div>`
      : `<div>${b.piezas.map(pieza).join("")}</div>`
  )
  return bloques.join("") || "<div><br></div>"
}

// Lo que se usa de un nodo del navegador (así se prueba sin navegador).
export type NodoTexto = {
  nodeType: number
  nodeName: string
  textContent: string | null
  childNodes: ArrayLike<NodoTexto>
  getAttribute?: (nombre: string) => string | null
}

const BLOQUES = new Set(["DIV", "P", "LI", "UL", "OL", "H1", "H2", "H3", "BLOCKQUOTE"])

function esNegrita(n: NodoTexto): boolean {
  if (n.nodeName === "B" || n.nodeName === "STRONG") return true
  return /font-weight:\s*(bold|[6-9]00)/i.test(n.getAttribute?.("style") ?? "")
}

// Vuelve al formato de la minuta.
export function textoDeNodo(raiz: NodoTexto): string {
  type Trozo = { texto: string; negrita: boolean }
  const lineas: string[] = []
  let actual: Trozo[] = []

  const cerrarLinea = () => {
    // Junta los trozos seguidos con el mismo estilo y deja los espacios fuera de
    // los ** ("**EL CONTRATISTA** no podrá…").
    const juntos: Trozo[] = []
    for (const t of actual) {
      const ultimo = juntos[juntos.length - 1]
      // Un trozo de solo espacios sigue al anterior: no abre ni cierra negrita.
      if (ultimo && (ultimo.negrita === t.negrita || !t.texto.trim())) ultimo.texto += t.texto
      else juntos.push({ ...t })
    }
    const linea = juntos
      .map((t) => {
        const limpio = t.texto.trim()
        return t.negrita && limpio ? t.texto.replace(limpio, () => `**${limpio}**`) : t.texto
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim()
    if (linea) lineas.push(linea)
    actual = []
  }

  const visitar = (n: NodoTexto, negrita: boolean) => {
    if (n.nodeType === 3) {
      const texto = (n.textContent ?? "").split(ANCHO_CERO).join("")
      if (texto) actual.push({ texto, negrita })
      return
    }
    if (n.nodeType !== 1) return
    const dato = n.getAttribute?.("data-dato")
    if (dato) return void actual.push({ texto: `{${dato}}`, negrita })
    const fijo = n.getAttribute?.("data-fijo")
    if (fijo) {
      cerrarLinea()
      lineas.push(`[[${fijo}]]`)
      return
    }
    if (n.nodeName === "BR") return cerrarLinea()
    const bloque = BLOQUES.has(n.nodeName)
    if (bloque) cerrarLinea()
    for (const h of Array.from(n.childNodes)) visitar(h, negrita || esNegrita(n))
    if (bloque) cerrarLinea()
  }
  for (const h of Array.from(raiz.childNodes)) visitar(h, false)
  cerrarLinea()
  return lineas.join("\n")
}
