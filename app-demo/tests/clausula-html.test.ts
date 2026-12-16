import { describe, expect, it } from "vitest"
import { htmlDeTexto, textoDeNodo, type NodoTexto } from "@/lib/clausula-html"
import { clausulasMinutaContrato } from "@/lib/pdf-minuta-contrato"

// Árbol de nodos a partir del HTML que arma htmlDeTexto (sin navegador).
const entidades: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' }
const sinEntidades = (t: string) => t.replace(/&(amp|lt|gt|quot);/g, (e) => entidades[e])
type Nodo = NodoTexto & { childNodes: Nodo[] }
function nodos(html: string): Nodo {
  const elemento = (nombre: string, atributos: Record<string, string>): Nodo => ({
    nodeType: 1,
    nodeName: nombre.toUpperCase(),
    textContent: null,
    childNodes: [],
    getAttribute: (a) => atributos[a] ?? null,
  })
  const raiz = elemento("div", {})
  const pila = [raiz]
  for (const m of html.matchAll(/<(\/?)([a-z]+)([^>]*)>|([^<]+)/g)) {
    const padre = pila[pila.length - 1]
    if (m[4] !== undefined) padre.childNodes.push({ nodeType: 3, nodeName: "#text", textContent: sinEntidades(m[4]), childNodes: [] })
    else if (m[1]) pila.pop()
    else {
      const n = elemento(m[2], Object.fromEntries([...m[3].matchAll(/([a-z-]+)="([^"]*)"/g)].map((a) => [a[1], sinEntidades(a[2])])))
      padre.childNodes.push(n)
      if (m[2] !== "br") pila.push(n)
    }
  }
  return raiz
}
const idaYVuelta = (t: string, valores: Record<string, string> = {}) => textoDeNodo(nodos(htmlDeTexto(t, valores)))

describe("escribir sobre una cláusula", () => {
  it("los datos salen con su valor y vuelven como {dato}", () => {
    const html = htmlDeTexto("Por valor de **{valor}** pesos", { valor: "8.000.000" })
    expect(html).toContain(">8.000.000</span>")
    expect(html).not.toContain("{valor}")
    expect(idaYVuelta("Por valor de **{valor}** pesos", { valor: "8.000.000" })).toBe("Por valor de **{valor}** pesos")
  })

  it("párrafos, negrita y tablas", () => {
    const t = "Primer párrafo con **negrita** y texto.\n[[Tabla: amparos de la garantía]]\n**PARÁGRAFO:** otro."
    expect(idaYVuelta(t)).toBe(t)
  })

  it("lo que se escribe no se vuelve HTML", () => {
    const t = 'Menor < 5 & mayor > 2 "comillas" <script>'
    expect(htmlDeTexto(t, {})).not.toContain("<script>")
    expect(idaYVuelta(t)).toBe(t)
  })

  it("lo que arma el navegador al escribir: <br>, <strong> y estilos", () => {
    expect(textoDeNodo(nodos("Uno<br>Dos<div><strong>Tres</strong> y&amp;</div><div><br></div><div><span style=\"font-weight: bold\">Cuatro </span>cinco</div>"))).toBe(
      "Uno\nDos\n**Tres** y&\n**Cuatro** cinco"
    )
  })

  // Abrir una cláusula y tocar una letra no debe cambiar nada más de ella.
  it.each(["obra", "mano_obra", "arrendamiento", "suministro_instalacion", "alquiler_vehiculo", "prestacion_servicios"])(
    "las cláusulas de la plantilla de %s van y vuelven iguales",
    (tipo) => {
      const r = clausulasMinutaContrato(tipo, { variante: "mano_obra", exigeGarantia: "si", garantia: "exige", valor: "1.000", desglose: "iva", amparos: [{ amparo: "A", porcentaje: "5", vigencia: "x" }] })!
      expect(r.clausulas.length).toBeGreaterThan(5)
      for (const c of r.clausulas) expect(idaYVuelta(c.texto, r.valores)).toBe(c.texto)
    }
  )
})
