import { Children, Fragment, isValidElement, type ReactElement, type ReactNode } from "react"
import { Text, View } from "@react-pdf/renderer"
import { blanco } from "@/lib/minuta-mano-obra"
import { MARCA_FOCO } from "@/lib/minuta-pdf-foco"
import {
  idDeTitulo,
  ordenarClausulas,
  partirTextoClausula,
  sinAjustes,
  type AjustesClausulas,
  type BloqueTexto,
  type ClausulaBase,
  type ClausulaParaEditor,
} from "@/lib/minuta-clausulas"
import { AMARILLO_FOCO, Clausula, P, s, campoResaltable } from "@/components/minuta-mano-obra-pdf"

// ---------------------------------------------------------------------------
// Cláusulas editables en los PDF de minuta (lib/minuta-clausulas.ts). Cada
// cláusula numerada de la plantilla va envuelta en <Cl titulo="PRIMERA. ...">
// con su cuerpo como función del título: así su número se puede correr.
// <ClausulasMinuta> las junta y aplica lo que Jurídica cambió (borrar,
// reescribir, añadir). Las tablas y listas de una cláusula van en <Fijo>: no
// son texto, se editan en su sección del editor y en el texto reescrito se
// ubican con una línea [[etiqueta]].
// ---------------------------------------------------------------------------

type CuerpoClausula = (titulo: string) => ReactNode

// Marca de una cláusula de la plantilla (no se dibuja sola: la dibuja ClausulasMinuta).
export function Cl(_props: { titulo: string; id?: string; children: CuerpoClausula }) {
  return null
}

// Tabla o lista dentro de una cláusula.
export function Fijo({ children }: { etiqueta: string; children: ReactNode }) {
  return <>{children}</>
}

// Título suelto (cláusulas que empiezan con una lista).
export function TituloClausula({ titulo }: { titulo: string }) {
  return <Text style={[s.p, s.b]}>{titulo}</Text>
}

type ClausulaPlantilla = ClausulaBase & { cuerpo: CuerpoClausula }

export function clausulasDeHijos(children: ReactNode): ClausulaPlantilla[] {
  const salida: ClausulaPlantilla[] = []
  Children.forEach(children, (n) => {
    if (!isValidElement(n) || n.type !== Cl) return
    const p = n.props as { titulo: string; id?: string; children: CuerpoClausula }
    salida.push({ id: p.id ?? idDeTitulo(p.titulo), titulo: p.titulo, cuerpo: p.children })
  })
  return salida
}

// ---------------------------------------------------------------- recorrer el cuerpo
// Los datos de la minuta van envueltos por campoResaltable en un fragmento con
// key "campo:<clave>".
const claveCampo = (n: ReactElement) => (n.type === Fragment && typeof n.key === "string" && n.key.startsWith("campo:") ? n.key.slice(6) : null)

const hijos = (n: ReactElement) => (n.props as { children?: ReactNode }).children

function esNegrita(estilo: unknown): boolean {
  if (Array.isArray(estilo)) return estilo.some(esNegrita)
  return Boolean(estilo) && typeof estilo === "object" && (estilo as { fontFamily?: string }).fontFamily === "Helvetica-Bold"
}

// Los datos (clave -> lo que sale en el PDF) y las tablas/listas de un cuerpo.
function recorrer(n: ReactNode, datos: Map<string, ReactNode>, fijos: Map<string, ReactNode>) {
  if (Array.isArray(n)) return n.forEach((x) => recorrer(x, datos, fijos))
  if (!isValidElement(n)) return
  const clave = claveCampo(n)
  if (clave) {
    if (!datos.has(clave)) datos.set(clave, n)
    return
  }
  if (n.type === Fijo) {
    const etiqueta = (n.props as { etiqueta: string }).etiqueta
    if (!fijos.has(etiqueta)) fijos.set(etiqueta, n)
  }
  recorrer(hijos(n), datos, fijos)
}

// Texto de un cuerpo, en el formato del editor: un párrafo por línea, {dato},
// **negrita** y [[tabla o lista]].
export function textoDeCuerpo(cuerpo: ReactNode): string {
  const lineas: string[] = []
  const enLinea = (n: ReactNode, negrita: boolean): string => {
    if (n === null || n === undefined || typeof n === "boolean") return ""
    if (typeof n === "string" || typeof n === "number") return String(n)
    if (Array.isArray(n)) return n.map((x) => enLinea(x, negrita)).join("")
    if (!isValidElement(n)) return ""
    const clave = claveCampo(n)
    if (clave) return `{${clave}}`
    if (n.type === Text && !negrita && esNegrita((n.props as { style?: unknown }).style)) {
      const t = enLinea(hijos(n), true)
      const recortado = t.trim()
      return recortado ? t.replace(recortado, `**${recortado}**`) : t
    }
    return enLinea(hijos(n), negrita)
  }
  const bloque = (n: ReactNode) => {
    if (n === null || n === undefined || typeof n === "boolean" || n === "") return
    if (Array.isArray(n)) return n.forEach(bloque)
    if (typeof n === "string" || typeof n === "number") return void lineas.push(String(n))
    if (!isValidElement(n)) return
    if (n.type === Fragment && !claveCampo(n)) return bloque(hijos(n))
    if (n.type === Fijo) return void lineas.push(`[[${(n.props as { etiqueta: string }).etiqueta}]]`)
    if (n.type === TituloClausula) return
    if (n.type === View) return bloque(hijos(n))
    const negrita = n.type === Text && esNegrita((n.props as { style?: unknown }).style)
    // Dos negritas seguidas son una sola ("**A.** **B**" = "**A. B**").
    const t = enLinea(hijos(n), negrita).replace(/\s+/g, " ").replace(/\*\* \*\*/g, " ").trim()
    if (t) lineas.push(negrita ? `**${t}**` : t)
  }
  bloque(cuerpo)
  return lineas.join("\n")
}

// Solo el texto (el valor de un dato).
function textoPlano(n: ReactNode): string {
  if (n === null || n === undefined || typeof n === "boolean") return ""
  if (typeof n === "string" || typeof n === "number") return String(n) === MARCA_FOCO ? "" : String(n)
  if (Array.isArray(n)) return n.map(textoPlano).join("")
  return isValidElement(n) ? textoPlano(hijos(n)) : ""
}

// Lo que necesita el editor de cláusulas: cada cláusula de la plantilla con su
// texto, y el valor de cada dato tal como sale en el PDF.

export function clausulasParaEditor(children: ReactNode): { clausulas: ClausulaParaEditor[]; valores: Record<string, string> } {
  const datos = new Map<string, ReactNode>()
  const clausulas = clausulasDeHijos(children).map((c) => {
    const cuerpo = c.cuerpo(c.titulo)
    const fijos = new Map<string, ReactNode>()
    recorrer(cuerpo, datos, fijos)
    return { id: c.id, titulo: c.titulo, texto: textoDeCuerpo(cuerpo), fijos: [...fijos.keys()] }
  })
  const valores: Record<string, string> = {}
  for (const [clave, nodo] of datos) valores[clave] = textoPlano(hijos(nodo as ReactElement)).replace(/\s+/g, " ").trim()
  return { clausulas, valores }
}

// Busca <ClausulasMinuta> dentro del documento (para el editor).
export function buscarClausulasMinuta(n: ReactNode): ReactNode | null {
  if (Array.isArray(n)) {
    for (const x of n) {
      const r = buscarClausulasMinuta(x)
      if (r) return r
    }
    return null
  }
  if (!isValidElement(n)) return null
  if (n.type === ClausulasMinuta) return hijos(n) ?? null
  return buscarClausulasMinuta(hijos(n))
}

// ---------------------------------------------------------------- dibujar
export function ClausulasMinuta({
  ajustes,
  foco,
  datos,
  children,
}: {
  ajustes?: AjustesClausulas
  foco?: string
  datos?: object
  children: ReactNode
}) {
  const res = campoResaltable(foco)
  const plantilla = clausulasDeHijos(children)
  const porId = new Map(plantilla.map((c) => [c.id, c]))
  const orden = ordenarClausulas(plantilla, ajustes ?? sinAjustes())

  // Datos y tablas de todas las cláusulas (con su título de plantilla), para
  // llenar los textos reescritos.
  const valores = new Map<string, ReactNode>()
  const fijosPorClausula = new Map<string, Map<string, ReactNode>>()
  for (const c of plantilla) {
    const fijos = new Map<string, ReactNode>()
    recorrer(c.cuerpo(c.titulo), valores, fijos)
    fijosPorClausula.set(c.id, fijos)
  }
  const todosLosFijos = new Map<string, ReactNode>()
  for (const f of fijosPorClausula.values()) for (const [k, v] of f) if (!todosLosFijos.has(k)) todosLosFijos.set(k, v)

  const valorDato = (clave: string): ReactNode => {
    const v = valores.get(clave)
    if (v !== undefined) return v
    const crudo = (datos as Record<string, unknown> | undefined)?.[clave]
    if (typeof crudo === "string") return res(clave, blanco(crudo))
    return `{${clave}}`
  }

  const dibujarTexto = (titulo: string, t: string, fijos: Map<string, ReactNode>): ReactNode => {
    const bloques: BloqueTexto[] = partirTextoClausula(t)
    const piezas = (b: Extract<BloqueTexto, { tipo: "parrafo" }>) =>
      b.piezas.map((p, i) => {
        const contenido = p.tipo === "texto" ? p.texto : valorDato(p.clave)
        return p.negrita ? (
          <Text key={i} style={s.b}>
            {contenido}
          </Text>
        ) : (
          <Fragment key={i}>{contenido}</Fragment>
        )
      })
    const salida: ReactNode[] = []
    bloques.forEach((b, i) => {
      if (b.tipo === "fijo") {
        if (i === 0) salida.push(<TituloClausula key="titulo" titulo={titulo} />)
        salida.push(<Fragment key={i}>{fijos.get(b.etiqueta) ?? todosLosFijos.get(b.etiqueta) ?? null}</Fragment>)
      } else if (i === 0) {
        salida.push(
          <Clausula key={i} titulo={titulo}>
            {piezas(b)}
          </Clausula>
        )
      } else {
        salida.push(<P key={i}>{piezas(b)}</P>)
      }
    })
    if (bloques.length === 0) salida.push(<TituloClausula key="titulo" titulo={titulo} />)
    return salida
  }

  return (
    <>
      {orden.map((c) => {
        let contenido: ReactNode
        if (c.tipo === "nueva") {
          contenido = dibujarTexto(c.titulo, c.nueva.texto || blanco(null), new Map())
        } else if (c.cambio?.texto !== undefined) {
          contenido = dibujarTexto(c.titulo, c.cambio.texto, fijosPorClausula.get(c.id) ?? new Map())
        } else {
          contenido = porId.get(c.id)!.cuerpo(c.titulo)
        }
        if (foco === `clausula:${c.id}`) {
          return (
            <View key={c.id} style={{ backgroundColor: AMARILLO_FOCO }}>
              <Text style={{ fontSize: 1, color: "#ffffff" }}>{MARCA_FOCO}</Text>
              {contenido}
            </View>
          )
        }
        return <Fragment key={c.id}>{contenido}</Fragment>
      })}
    </>
  )
}
