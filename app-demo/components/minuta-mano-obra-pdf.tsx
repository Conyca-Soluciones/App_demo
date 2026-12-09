import { Children, Fragment, cloneElement, isValidElement, type ReactNode } from "react"
import { Document, Font, Page, View, Text, Image, StyleSheet } from "@react-pdf/renderer"
import { leerNumero } from "@/lib/contratos"
import { MARCA_FOCO } from "@/lib/minuta-pdf-foco"
import { formatearFechaSinHora, hoyColombia } from "@/lib/fechas"
import {
  POSICION_OBLIGACION_CORRECCION,
  blanco,
  cantidadEnLetras,
  fechaLarga,
  obligacionCorreccion,
  partesFecha,
  pesosSinSimbolo,
  totalItemsMinuta,
  type MinutaManoObra,
} from "@/lib/minuta-mano-obra"
import { LineaFirma } from "@/components/linea-firma-pdf"
import { Cl, ClausulasMinuta, Fijo, TituloClausula } from "@/components/minuta-clausulas-pdf"
import type { FirmaDocumento } from "@/lib/firmas"

// ---------------------------------------------------------------------------
// PDF de la minuta del contrato de mano de obra: el texto de la plantilla
// GJ-F-003 de Jurídica con los campos de la minuta. Se genera en el servidor
// (app/(app)/contratos/pre-aprobacion/[id]/minuta/route.tsx).
// ---------------------------------------------------------------------------

// Sin partir palabras con guion: en un contrato, "CONSTRUC-CIONES" o un
// apellido cortado se ven mal. (Es global de @react-pdf: aplica también a los
// demás PDF que se generen en el mismo proceso.)
Font.registerHyphenationCallback((palabra) => [palabra])

const AZUL = "#3B6EA5"
const BORDE = "#9AA4AE"

// Estilos y piezas compartidas con las demás minutas (arrendamiento...).
export const s = StyleSheet.create({
  page: { paddingTop: 108, paddingBottom: 56, paddingHorizontal: 72, fontSize: 10.5, fontFamily: "Helvetica", lineHeight: 1.35, color: "#111" },
  header: { position: "absolute", top: 28, left: 72, right: 72, flexDirection: "row", borderWidth: 1, borderColor: BORDE },
  headerLogo: { width: 130, padding: 6, justifyContent: "center", alignItems: "center", borderRightWidth: 1, borderColor: BORDE },
  logo: { width: 112, objectFit: "contain" },
  headerTitulo: { flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 6, borderRightWidth: 1, borderColor: BORDE },
  headerTituloTexto: { fontFamily: "Helvetica-Bold", fontSize: 10, textAlign: "center" },
  headerDatos: { width: 100 },
  headerDato: { fontSize: 8.5, paddingVertical: 3, paddingHorizontal: 5, textAlign: "center" },
  headerDatoBorde: { borderTopWidth: 1, borderColor: BORDE },
  footer: { position: "absolute", bottom: 24, left: 72, right: 72, fontSize: 8, color: "#666", textAlign: "center" },
  titulo: { fontFamily: "Helvetica-Bold", fontSize: 11.5, textAlign: "center", marginBottom: 12 },
  p: { textAlign: "justify", marginBottom: 8 },
  b: { fontFamily: "Helvetica-Bold" },
  sub: { fontFamily: "Helvetica-Bold", marginBottom: 4 },
  li: { flexDirection: "row", marginBottom: 4, paddingLeft: 10 },
  liNum: { width: 18 },
  liTexto: { flex: 1, textAlign: "justify" },
  firmas: { flexDirection: "row", marginTop: 50, marginBottom: 18 },
  firma: { flex: 1, paddingRight: 18 },
  firmaLinea: { borderTopWidth: 1, borderColor: "#111", width: "88%", marginBottom: 4 },
  // Tablas
  tabla: { borderWidth: 1, borderColor: BORDE, marginTop: 6 },
  tr: { flexDirection: "row" },
  th: { backgroundColor: AZUL, color: "#fff", fontFamily: "Helvetica-Bold", fontSize: 8.5, padding: 4 },
  td: { fontSize: 8.5, padding: 4, borderTopWidth: 1, borderColor: BORDE },
  celdaBorde: { borderLeftWidth: 1, borderColor: BORDE },
  control: { marginTop: 18 },
  controlTitulo: { fontFamily: "Helvetica-Bold", fontSize: 9, textAlign: "center", marginBottom: 2 },
})

// Fecha del encabezado de las minutas: la de hoy (decisión del usuario,
// 2026-11-12), no la de la versión de la plantilla. Un contrato aprobado sale
// del PDF congelado, con la fecha del día en que se congeló.
export const fechaEncabezadoHoy = () => formatearFechaSinHora(hoyColombia())

export function Encabezado(props: { logo: string | Buffer; formato: string; codigo: string; version: string; fecha: string }) {
  const { logo, formato, codigo, version, fecha } = props
  return (
    <View style={s.header} fixed>
      <View style={s.headerLogo}>
        {/* eslint-disable-next-line jsx-a11y/alt-text */}
        <Image style={s.logo} src={logo} />
      </View>
      <View style={s.headerTitulo}>
        <Text style={s.headerTituloTexto}>SISTEMA INTEGRADO DE GESTIÓN</Text>
        <Text style={s.headerTituloTexto}>{formato}</Text>
      </View>
      <View style={s.headerDatos}>
        <Text style={s.headerDato}>{codigo}</Text>
        <Text style={[s.headerDato, s.headerDatoBorde]}>Versión {version}</Text>
        <Text style={[s.headerDato, s.headerDatoBorde]}>Fecha: {fecha}</Text>
      </View>
    </View>
  )
}

// ---------------------------------------------------------------- dato en edición
// En la vista previa, el dato del campo que Jurídica está editando sale
// resaltado y con una marca invisible delante: la ruta del PDF busca la marca
// para saber en qué página quedó (lib/minuta-pdf-foco.ts) y el visor abre ahí.
// `foco` es la clave del campo ("objeto"), o "lista:posición" para un renglón
// de una lista ("obligacionesContratista:2").
export const AMARILLO_FOCO = "#fde68a"

const ESTILO_MARCA = { fontSize: 1, color: "#ffffff" }
const ESTILO_RESALTADO = { backgroundColor: AMARILLO_FOCO }

// Fragmento (no componente): unirTexto lo aplana dentro de los párrafos.
export function resaltado(contenido: ReactNode): ReactNode {
  return (
    <>
      <Text style={ESTILO_MARCA}>{MARCA_FOCO}</Text>
      <Text style={ESTILO_RESALTADO}>{contenido}</Text>
    </>
  )
}

// res("objeto", blanco(m.objeto)): el contenido, resaltado si ese campo tiene el foco.
export function campoResaltable(foco: string | undefined) {
  // El fragmento con key "campo:<clave>" marca el dato: las cláusulas
  // reescritas lo reutilizan para {clave} (components/minuta-clausulas-pdf.tsx).
  return function resaltar(clave: string, contenido: ReactNode): ReactNode {
    return <Fragment key={`campo:${clave}`}>{foco === clave ? resaltado(contenido) : contenido}</Fragment>
  }
}

// Posición del renglón con foco dentro de una lista ("obligaciones:3" -> 3).
export const renglonConFoco = (foco: string | undefined, lista: string): number | undefined => {
  if (!foco?.startsWith(`${lista}:`)) return undefined
  const n = Number(foco.slice(lista.length + 1))
  return Number.isInteger(n) ? n : undefined
}

export function Lista({ items, marcador, resaltado: renglon }: { items: string[]; marcador: (i: number) => string; resaltado?: number }) {
  return (
    <View style={{ marginBottom: 8 }}>
      {items.map((t, i) => (
        <View key={i} style={s.li} wrap={false}>
          <Text style={s.liNum}>{marcador(i)}</Text>
          <Text style={s.liTexto}>{unirTexto(i === renglon ? resaltado(t) : t)}</Text>
        </View>
      ))}
    </View>
  )
}

// Junta en un solo texto los pedazos seguidos ("COMFIAR" y ". De conformidad"
// son dos nodos en el JSX): si quedan separados, al partir la línea justo entre
// los dos @react-pdf los trata como una palabra cortada y pone un guion.
// Los fragmentos se aplanan; una negrilla (<Text>) con solo texto queda como
// está. Si trae otro <Text> adentro (el dato resaltado), se aplana con los
// estilos sumados: @react-pdf no dibuja texto anidado en tres niveles.
type Estilo = Record<string, unknown> | Record<string, unknown>[]
const mismoEstilo = (a: Estilo[], b: Estilo[]) => a.length === b.length && a.every((x, i) => x === b[i])
const tieneElementos = (children: ReactNode) => Children.toArray(children).some((c) => isValidElement(c))

export function unirTexto(children: ReactNode): ReactNode[] {
  const piezas: ReactNode[] = []
  // Texto con estilo seguido del mismo estilo (una negrilla con un dato
  // adentro): un solo nodo, por lo mismo del guion.
  let ultimoEstilo: { pieza: number; estilo: Estilo[]; texto: string } | null = null
  const agregar = (n: ReactNode, estilo: Estilo[]) => {
    if (n === null || n === undefined || typeof n === "boolean") return
    if (typeof n === "string" || typeof n === "number") {
      if (estilo.length > 0) {
        if (ultimoEstilo && ultimoEstilo.pieza === piezas.length - 1 && mismoEstilo(ultimoEstilo.estilo, estilo)) {
          ultimoEstilo.texto += String(n)
          piezas[ultimoEstilo.pieza] = <Text style={estilo.flat() as never}>{ultimoEstilo.texto}</Text>
          return
        }
        piezas.push(<Text style={estilo.flat() as never}>{String(n)}</Text>)
        ultimoEstilo = { pieza: piezas.length - 1, estilo, texto: String(n) }
        return
      }
      const ultima = piezas[piezas.length - 1]
      if (typeof ultima === "string") piezas[piezas.length - 1] = ultima + String(n)
      else piezas.push(String(n))
    } else if (Array.isArray(n)) {
      n.forEach((x) => agregar(x, estilo))
    } else if (isValidElement(n) && n.type === Fragment) {
      Children.forEach((n.props as { children?: ReactNode }).children, (x) => agregar(x, estilo))
    } else if (isValidElement(n) && n.type === Text) {
      const props = n.props as { style?: Estilo; children?: ReactNode }
      const propio = props.style ? [props.style] : []
      if (tieneElementos(props.children)) Children.forEach(props.children, (x) => agregar(x, [...estilo, ...propio]))
      else piezas.push(estilo.length > 0 ? cloneElement(n, { style: [...estilo, ...propio].flat() } as never) : n)
    } else {
      piezas.push(n)
    }
  }
  Children.forEach(children, (x) => agregar(x, []))
  return piezas.flatMap(partesEnNegrita).map((n, i) => (isValidElement(n) ? cloneElement(n, { key: i }) : n))
}

// Las partes del contrato (decisión del usuario, 2026-11-12): "EL CONTRATISTA",
// "EL CONTRATANTE" (y arrendador / arrendatario) siempre en MAYÚSCULA y
// negrita, con su artículo si lo tiene ("el contratista" -> EL CONTRATISTA;
// "del contratista" -> del CONTRATISTA). La puntuación que sigue va en el
// mismo nodo (ver unirTexto: si no, @react-pdf pone un guion al partir la línea).
const RE_PARTE =
  /\b(?:(el|la|los|las)\s+)?(contratistas?|contratantes?|arrendador(?:es)?|arrendatari[oa]s?)\b([.,;:)]*)/gi
const parteMayuscula = (txt: string) => txt.replace(RE_PARTE, (t) => t.toUpperCase())

function partesEnNegrita(n: ReactNode): ReactNode[] {
  if (typeof n === "string") {
    const salida: ReactNode[] = []
    let desde = 0
    for (const m of n.matchAll(RE_PARTE)) {
      if (m.index! > desde) salida.push(n.slice(desde, m.index))
      salida.push(<Text style={s.b}>{m[0].toUpperCase()}</Text>)
      desde = m.index! + m[0].length
    }
    if (desde < n.length) salida.push(n.slice(desde))
    return salida
  }
  // Texto con estilo (negrita, resaltado...): solo a mayúscula.
  if (isValidElement(n) && n.type === Text) {
    const hijos = (n.props as { children?: ReactNode }).children
    if (typeof hijos === "string" && RE_PARTE.test(hijos)) {
      RE_PARTE.lastIndex = 0
      return [cloneElement(n, {}, parteMayuscula(hijos))]
    }
    RE_PARTE.lastIndex = 0
  }
  return [n]
}

// Párrafo justificado de la minuta.
export function P({ children }: { children: ReactNode }) {
  return <Text style={s.p}>{unirTexto(children)}</Text>
}

export function Clausula({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <P>
      <Text style={s.b}>{titulo} </Text>
      {unirTexto(children)}
    </P>
  )
}

const ENCABEZADO = { formato: "FORMATO CONTRATO DE MANO DE OBRA", codigo: "GJ-F-003", version: "01", fecha: "19/01/2023" }

export function MinutaManoObraPDF({ minuta: m, numero, logo, foco, firmaContratante }: { minuta: MinutaManoObra; numero: string; logo: string | Buffer; foco?: string; firmaContratante?: FirmaDocumento | null }) {
  const res = campoResaltable(foco)
  const r = (lista: string) => renglonConFoco(foco, lista)
  const fecha = partesFecha(m.fechaFirma)
  const juridica = m.contratistaTipoPersona === "juridica"
  const valor = leerNumero(m.valor)
  const pct = (t: string) => `${blanco(t.replace(/%/g, ""))}%`

  const obligacionesContratista = [...m.obligacionesContratista]
  const posicionCorreccion = Math.min(POSICION_OBLIGACION_CORRECCION, obligacionesContratista.length)
  const renglonOriginal = r("obligacionesContratista")
  const renglonContratista = ["plazoSolicitudCorreccion", "plazoAjustes", "plazoSilencio"].includes(foco ?? "")
    ? posicionCorreccion
    : renglonOriginal !== undefined && renglonOriginal >= posicionCorreccion
      ? renglonOriginal + 1
      : renglonOriginal
  obligacionesContratista.splice(Math.min(POSICION_OBLIGACION_CORRECCION, obligacionesContratista.length), 0, obligacionCorreccion(m))

  const lugarFecha = fecha
    ? fecha.dia === 1
      ? `el primer (1) día del mes de ${fecha.mes} de ${fecha.anio}`
      : `a los ${cantidadEnLetras(fecha.dia)} días del mes de ${fecha.mes} de ${fecha.anio}`
    : "a los ____ días del mes de ________ de ____"

  const totalAnexo = totalItemsMinuta(m.items)
  const anchos = { actividad: "46%", unidad: "10%", cantidad: "12%", vu: "16%", total: "16%" }

  return (
    <Document title={`Contrato de mano de obra N° ${numero}`} author={m.contratanteNombre}>
      <Page size="LETTER" style={s.page}>
        <Encabezado logo={logo} {...ENCABEZADO} fecha={fechaEncabezadoHoy()} />
        <Text style={s.footer} fixed render={({ pageNumber, totalPages }) => `Contrato de mano de obra N° ${numero} · Página ${pageNumber} de ${totalPages}`} />

        <Text style={s.titulo}>CONTRATO DE MANO DE OBRA N° {numero}</Text>

        <P>
          En la ciudad de {res("ciudadFirma", blanco(m.ciudadFirma))} {res("fechaFirma", lugarFecha)}, entre los suscritos a saber: {res("contratanteRepresentante", blanco(m.contratanteRepresentante))} mayor de edad,
          identificado con cédula de ciudadanía {res("contratanteRepresentanteCedula", blanco(m.contratanteRepresentanteCedula))} de {res("contratanteRepresentanteExpedida", blanco(m.contratanteRepresentanteExpedida))}, actuando
          en calidad de representante legal de <Text style={s.b}>{res("contratanteNombre", blanco(m.contratanteNombre))}</Text> identificado con Nit. {res("contratanteNit", blanco(m.contratanteNit))}{" "}
          quien para efectos del presente contrato se denominará el <Text style={s.b}>CONTRATANTE</Text>, y{" "}
          {juridica ? (
            <>
              {res("contratistaRepresentante", blanco(m.contratistaRepresentante))}, mayor de edad, identificado con la cédula de ciudadanía Nº. {res("contratistaCedula", blanco(m.contratistaCedula))} de{" "}
              {res("contratistaCedulaExpedida", blanco(m.contratistaCedulaExpedida))} domiciliado y residente en la ciudad de {res("contratistaCiudad", blanco(m.contratistaCiudad))}, actuando en nombre y
              representación legal de <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text> identificada con NIT N° {res("contratistaNit", blanco(m.contratistaNit))} y quien
              para los efectos del presente documento se denominará el <Text style={s.b}>CONTRATISTA</Text>
            </>
          ) : (
            <>
              <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text>, mayor de edad, identificado con la cédula de ciudadanía Nº.{" "}
              {res("contratistaCedula", blanco(m.contratistaCedula))} de {res("contratistaCedulaExpedida", blanco(m.contratistaCedulaExpedida))}, domiciliado y residente en la ciudad de{" "}
              {res("contratistaCiudad", blanco(m.contratistaCiudad))}, actuando en nombre propio y quien para los efectos del presente documento se denominará el{" "}
              <Text style={s.b}>CONTRATISTA</Text>
            </>
          )}
          , acuerdan celebrar el presente negocio jurídico, previo a las siguientes consideraciones:
        </P>

        <ClausulasMinuta ajustes={m.clausulas} foco={foco} datos={m}>
          <Cl titulo="PRIMERA. – OBJETO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                En virtud del presente contrato, EL CONTRATANTE, encarga al CONTRATISTA {res("objeto", blanco(m.objeto))}, para la obra denominada {res("obra", blanco(m.obra))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="SEGUNDA. - OBLIGACIONES DE LAS PARTES">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Text style={s.sub}>El CONTRATANTE se compromete a:</Text>
              <Fijo etiqueta="Lista: obligaciones del contratante"><Lista items={m.obligacionesContratante} resaltado={r("obligacionesContratante")} marcador={(i) => `${i + 1}.`} /></Fijo>
              <Text style={s.sub}>EL CONTRATISTA se compromete a:</Text>
              <Fijo etiqueta="Lista: obligaciones del contratista"><Lista items={obligacionesContratista} resaltado={renglonContratista} marcador={(i) => `${i + 1}.`} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="TERCERA. - DURACIÓN Y ENTREGA DE LA OBRA:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                La realización de las actividades del presente contrato, se llevará a cabo dentro de un plazo {res("plazo", blanco(m.plazo))}. El presente
                contrato vence el {res("vencimiento", fechaLarga(m.vencimiento))}.
              </Clausula>
              <P>
                Una vez finalizado el objeto del contrato y aceptada por EL CONTRATANTE, EL CONTRATISTA deberá hacer entrega formal de las mismas, junto con
                cualquier otra documentación que se haya generado con motivo de este contrato, de tal forma que sólo existirá una copia de la totalidad del
                material relativo al objeto del contrato en poder exclusivo de EL CONTRATANTE.
              </P>
              </>
            )}
          </Cl>

          <Cl titulo="CUARTA. - PRECIO Y FORMA DE PAGO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El valor del presente contrato será por la suma de {res("valorLetras", blanco(m.valorLetras))} (${res("valor", valor !== null ? pesosSinSimbolo(valor) : blanco(m.valor))}) M/CTE,
                incluidos todos los impuestos, gravámenes y demás.
              </Clausula>
              {m.formaPago.trim() && <P>{res("formaPago", m.formaPago.trim())}</P>}
              {m.requisitosPago.length > 0 && (
                <>
                  <P>Para el respectivo pago se requiere:</P>
                  <Fijo etiqueta="Lista: requisitos para el pago"><Lista items={m.requisitosPago} resaltado={r("requisitosPago")} marcador={(i) => `${String.fromCharCode(97 + i)})`} /></Fijo>
                </>
              )}
              </>
            )}
          </Cl>

          <Cl titulo="QUINTA. - LUGAR DE EJECUCIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las actividades objeto del contrato, se desarrollarán en el Municipio de {res("municipioEjecucion", blanco(m.municipioEjecucion))}, donde el contratante ejecuta la obra
                denominada {res("obra", blanco(m.obra))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="SEXTA. - INDEPENDENCIA DEL CONTRATISTA:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El CONTRATISTA actuará por su propia cuenta, con absoluta autonomía y no estará sometido a subordinación laboral con el CONTRATANTE,
                comprometiéndose a realizar con sus propios medios y bajo su responsabilidad esta obra. Por tanto, este contrato no es de carácter laboral y no
                genera prestaciones laborales a su favor.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="SÉPTIMA. - CESIÓN O SUBCONTRATACIÓN DE LAS ACTIVIDADES DE OBRA OBJETO DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El CONTRATISTA no podrá ceder a persona alguna natural o jurídica, Nacional o extranjera, el presente contrato. PARÁGRAFO: Para la cesión del
                presente contrato se requiere de previa autorización por escrito del CONTRATANTE.
              </Clausula>
              <P>
                El CONTRATISTA no podrá subcontratar con persona jurídica o natural la ejecución parcial o total del objeto del presente contrato, salvo
                autorización expresa del CONTRATANTE.
              </P>
              </>
            )}
          </Cl>

          <Cl titulo="OCTAVA. – CLÁUSULA PENAL:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                En caso de incumplimiento de las obligaciones a cargo de alguna de las partes, habrá lugar al pago de una sanción pecuniaria equivalente al{" "}
                {res("clausulaPenalPorcentaje", pct(m.clausulaPenalPorcentaje))} del valor del contrato, suma que se tendrá como pago parcial pero no definitivo de los perjuicios que sufra la
                parte afectada por el incumplimiento. PARÁGRAFO. El valor de la cláusula penal, será descontado de cualquier saldo que resultare a favor del
                CONTRATISTA en razón de este contrato si lo hubiere. En caso contrario se hará efectiva la garantía y si esto no fuere posible, se iniciarán las
                acciones judiciales pertinentes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="NOVENA. - MODIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato podrá modificarse previo acuerdo de las partes el cual deberá reposar por escrito.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA. - CAUSALES DE TERMINACIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Sin perjuicio de lo contemplado en la ley, este contrato se terminará: A) Por vencimiento del término fijado en el presente contrato para la
                ejecución del mismo. B) Por la ejecución del objeto contratado. C) Por grave incumplimiento de las obligaciones del CONTRATISTA o EL
                CONTRATANTE. D) Por mutuo acuerdo de las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA PRIMERA. - CLÁUSULA PENAL PECUNIARIA:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                En caso de incumplimiento de las obligaciones a cargo de alguna de las partes, habrá lugar al pago de una sanción pecuniaria equivalente al{" "}
                {res("clausulaPenalPorcentaje", pct(m.clausulaPenalPorcentaje))} del valor del contrato, suma que se tendrá como pago parcial pero no definitivo de los perjuicios que sufra la
                parte afectada por el incumplimiento. PARÁGRAFO. El valor de la cláusula penal, será descontado de cualquier saldo que resultare a favor del
                CONTRATISTA en razón de este contrato si lo hubiere. En caso contrario, se iniciarán las acciones judiciales pertinentes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SEGUNDA. - DOMICILIO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Para todos los efectos legales, las partes acuerdan como domicilio de este contrato el municipio de {res("domicilioMunicipio", blanco(m.domicilioMunicipio))}, departamento
                de {res("domicilioDepartamento", blanco(m.domicilioDepartamento))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA TERCERA. - DOCUMENTOS DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Forman parte integral del presente contrato los anexos {res("anexos", blanco(m.anexos))}, y todos los documentos que se produzcan durante el desarrollo del
                mismo.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA CUARTA. - CONFIDENCIALIDAD:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las partes se comprometen, con carácter mutuo y recíproco, a tratar como “confidencial” toda la información técnica, comercial o de cualquier
                otra naturaleza comprendida y/o que se derive directa o indirectamente de las indicaciones que la contraparte le haya facilitado para el
                desarrollo del objeto del presente contrato (en adelante “la información confidencial”). En consecuencia, ninguna parte podrá revelar total o
                parcialmente, de palabra, por escrito o de cualquier otra forma, a ninguna persona física o jurídica, ya sea de carácter público o privado, la
                Información Confidencial, sin el consentimiento expreso y por escrito de la contraparte.
              </Clausula>
              <P>
                La misma confidencialidad que se imponen a las partes o a terceros que intervengan en la ejecución, deberá ser impuesta por cada una de las
                partes a sus trabajadores (por cuenta propia o ajena, con relación laboral o mercantil) que de modo directo o indirecto estén relacionados con el
                objeto del contrato. Será obligación de las mismas partes hacer firmar a sus trabajadores un documento vinculante por el que adquieren tal
                obligación.
              </P>
              <P>
                Este compromiso de confidencialidad, tanto entre las partes como de éstas con sus trabajadores y contratistas, permanecerá durante la vigencia
                del presente contrato, así como un año después de la finalización del mismo.
              </P>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA QUINTA. – SOLUCIÓN DE CONTROVERSIAS:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Cualquier disputa o diferencia que surja con ocasión del objeto y obligaciones de este contrato serán arregladas en lo posible mediante la
                negociación y la conciliación entre las partes, para lo cual se contará con un período de treinta (30) días calendario. Sin embargo, en
                cualquier momento las partes podrán llevar cualquier disputa o controversia o reclamo relacionado con este contrato, incluyendo la existencia,
                validez o terminación de éste, ante un Tribunal de Arbitramento. La sede de dicho Tribunal de Arbitramento será la ciudad de{" "}
                {res("ciudadArbitramento", blanco(m.ciudadArbitramento))} y estará conformado por un (1) árbitro que será un abogado o con experiencia laboral no menor a cinco años en
                actividades de obra civil, que fallará en derecho dando aplicación a la ley colombiana. Dicho árbitro será nombrado por el Centro de
                Conciliación y Arbitraje de la Cámara de Comercio.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SEXTA. – GARANTÍA GENERAL DE CUMPLIMIENTO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El contratista podrá presentar póliza de cumplimiento del contrato en cuantía equivalente al {res("polizaPorcentaje", pct(m.polizaPorcentaje))} del valor total del
                mismo con una vigencia igual a la del término del contrato y dos meses más, o cualquiera otra garantía a satisfacción del contratante.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SÉPTIMA. – PERFECCIONAMIENTO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato se perfecciona con la suscripción del mismo por las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA OCTAVA. – NOTIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las partes recibirán notificaciones en: El CONTRATANTE al correo electrónico {res("contratanteCorreo", blanco(m.contratanteCorreo))} y el CONTRATISTA al correo
                electrónico {res("contratistaCorreo", blanco(m.contratistaCorreo))}.
              </Clausula>
              </>
            )}
          </Cl>
        </ClausulasMinuta>

        <P>
          En constancia de lo anterior se firma en la ciudad de {res("ciudadFirma", blanco(m.ciudadFirma))}, {res("fechaFirma", lugarFecha)}.
        </P>

        <View style={s.firmas} wrap={false}>
          <View style={s.firma}>
            <LineaFirma firma={firmaContratante} />
            <Text style={s.b}>{res("contratanteNombre", blanco(m.contratanteNombre))}</Text>
            <Text>{res("contratanteRepresentante", blanco(m.contratanteRepresentante))}</Text>
            <Text>C.C.: {res("contratanteRepresentanteCedula", blanco(m.contratanteRepresentanteCedula))}</Text>
            <Text>NIT. {res("contratanteNit", blanco(m.contratanteNit))}</Text>
            <Text style={s.b}>CONTRATANTE</Text>
          </View>
          <View style={s.firma}>
            <View style={s.firmaLinea} />
            <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text>
            {juridica && <Text>{res("contratistaRepresentante", blanco(m.contratistaRepresentante))}</Text>}
            <Text>C.C.: {res("contratistaCedula", blanco(m.contratistaCedula))}</Text>
            {juridica && <Text>NIT. {res("contratistaNit", blanco(m.contratistaNit))}</Text>}
            <Text style={s.b}>CONTRATISTA</Text>
          </View>
        </View>

        <View style={s.control} wrap={false}>
          <Text style={s.controlTitulo}>APROBACIÓN Y CONTROL DE CAMBIOS DEL DOCUMENTO</Text>
          <View style={s.tabla}>
            {[
              ["", "ELABORÓ", "REVISÓ", "APROBÓ"],
              ["NOMBRE:", "Katherine Hernandez", "Sandra Johanna Amaya", "Luis Carlos Perez"],
              ["CARGO:", "Coordinadora Jurídica", "Subgerente administrativa y financiera", "Gerente General"],
              ["FECHA:", "28 de octubre", "", "19 de enero de 2023"],
            ].map((fila, i) => (
              <View key={i} style={s.tr}>
                {fila.map((c, j) => (
                  <Text key={j} style={[i === 0 ? s.th : s.td, { width: j === 0 ? "16%" : "28%" }, j > 0 ? s.celdaBorde : {}, i > 0 && j === 0 ? s.b : {}]}>
                    {c}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </View>
      </Page>

      <Page size="LETTER" style={s.page}>
        <Encabezado logo={logo} {...ENCABEZADO} fecha={fechaEncabezadoHoy()} />
        <Text style={s.footer} fixed render={({ pageNumber, totalPages }) => `Contrato de mano de obra N° ${numero} · Página ${pageNumber} de ${totalPages}`} />
        <Text style={s.titulo}>ANEXO N° 1 — ACTIVIDADES, CANTIDADES Y VALORES</Text>
        <P>
          Contrato de mano de obra N° {numero} entre {res("contratanteNombre", blanco(m.contratanteNombre))} y {res("contratistaNombre", blanco(m.contratistaNombre))}, para la obra denominada{" "}
          {res("obra", blanco(m.obra))}.
        </P>
        <View style={s.tabla}>
          <View style={s.tr} fixed>
            <Text style={[s.th, { width: anchos.actividad }]}>Actividad</Text>
            <Text style={[s.th, { width: anchos.unidad }]}>Unidad</Text>
            <Text style={[s.th, { width: anchos.cantidad, textAlign: "right" }]}>Cantidad</Text>
            <Text style={[s.th, { width: anchos.vu, textAlign: "right" }]}>Valor unitario</Text>
            <Text style={[s.th, { width: anchos.total, textAlign: "right" }]}>Total</Text>
          </View>
          {m.items.map((it, i) => {
            const c = leerNumero(it.cantidad)
            const v = leerNumero(it.valorUnitario)
            return (
              <View key={i} style={s.tr} wrap={false}>
                <Text style={[s.td, { width: anchos.actividad }]}>{res(`items:${i}`, it.actividad)}</Text>
                <Text style={[s.td, s.celdaBorde, { width: anchos.unidad }]}>{it.unidad}</Text>
                <Text style={[s.td, s.celdaBorde, { width: anchos.cantidad, textAlign: "right" }]}>{it.cantidad}</Text>
                <Text style={[s.td, s.celdaBorde, { width: anchos.vu, textAlign: "right" }]}>{v !== null ? `$ ${pesosSinSimbolo(v)}` : it.valorUnitario}</Text>
                <Text style={[s.td, s.celdaBorde, { width: anchos.total, textAlign: "right" }]}>
                  {c !== null && v !== null ? `$ ${pesosSinSimbolo(Math.round(c * v * 100) / 100)}` : ""}
                </Text>
              </View>
            )
          })}
          <View style={s.tr} wrap={false}>
            <Text style={[s.td, s.b, { width: "84%", textAlign: "right" }]}>TOTAL</Text>
            <Text style={[s.td, s.celdaBorde, s.b, { width: anchos.total, textAlign: "right" }]}>$ {pesosSinSimbolo(totalAnexo)}</Text>
          </View>
        </View>
        <Text style={[s.p, { marginTop: 10, fontSize: 9, color: "#444" }]}>Fecha: {res("fechaFirma", fechaLarga(m.fechaFirma))}.</Text>
      </Page>
    </Document>
  )
}
