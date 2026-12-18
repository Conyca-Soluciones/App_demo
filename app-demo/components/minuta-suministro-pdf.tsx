import { Document, Page, View, Text } from "@react-pdf/renderer"
import { leerNumero } from "@/lib/contratos"
import { blanco, cantidadEnLetras, partesFecha, pesosSinSimbolo, totalItemsMinuta } from "@/lib/minuta-mano-obra"
import { tipoDocumentoArrendador } from "@/lib/minuta-arrendamiento"
import { type MinutaSuministro } from "@/lib/minuta-suministro"
import { calcularDesglose, conceptoConPorcentaje, desgloseEnTexto } from "@/lib/desglose-valor"
import { Clausula, Encabezado, Lista, P, s, campoResaltable, renglonConFoco, fechaEncabezadoHoy } from "@/components/minuta-mano-obra-pdf"
import { LineaFirma } from "@/components/linea-firma-pdf"
import { Cl, ClausulasMinuta, Fijo, TituloClausula } from "@/components/minuta-clausulas-pdf"
import type { FirmaDocumento } from "@/lib/firmas"

// ---------------------------------------------------------------------------
// PDF de la minuta del contrato de suministro: el texto de la plantilla
// GJ-F-012 de Jurídica con los campos de la minuta. Se genera en el servidor
// (app/(app)/contratos/pre-aprobacion/[id]/minuta/route.tsx).
// ---------------------------------------------------------------------------

const ENCABEZADO = { formato: "CONTRATO DE SUMINISTRO", codigo: "GJ-F-012", version: "01", fecha: "28/02/2023" }

const letra = (i: number) => `${String.fromCharCode(97 + i)})`
const pct = (t: string) => `${blanco(t.replace(/%/g, ""))}%`

export function MinutaSuministroPDF({ minuta: m, numero, logo, foco, firmaContratante }: { minuta: MinutaSuministro; numero: string; logo: string | Buffer; foco?: string; firmaContratante?: FirmaDocumento | null }) {
  const res = campoResaltable(foco)
  const r = (lista: string) => renglonConFoco(foco, lista)
  const fecha = partesFecha(m.fechaFirma)
  const juridica = m.contratistaTipoPersona === "juridica"
  const documento = tipoDocumentoArrendador(m.contratistaTipoDocumento)
  const valor = leerNumero(m.valor)
  const consecutivo = `No. ${numero}`
  const lugarFecha = fecha
    ? fecha.dia === 1
      ? `el primer (1) día del mes de ${fecha.mes} de ${fecha.anio}`
      : `a los ${cantidadEnLetras(fecha.dia)} días del mes de ${fecha.mes} de ${fecha.anio}`
    : "a los ____ días del mes de ________ de ____"
  const totalItems = totalItemsMinuta(m.items)
  const anchos = { item: "8%", detalle: "40%", und: "9%", cant: "11%", vu: "16%", total: "16%" }
  // AIU e IVA (lib/desglose-valor.ts): el total no cambia.
  const desglose = calcularDesglose(m, m.valor)
  const anchosAmparo = { amparo: "40%", porcentaje: "20%", vigencia: "40%" }

  return (
    <Document title={`Contrato de suministro ${consecutivo}`} author={m.contratanteNombre}>
      <Page size="LETTER" style={s.page}>
        <Encabezado logo={logo} {...ENCABEZADO} fecha={fechaEncabezadoHoy()} />
        <Text style={s.footer} fixed render={({ pageNumber, totalPages }) => `Contrato de suministro ${consecutivo} · Página ${pageNumber} de ${totalPages}`} />

        <Text style={[s.titulo, { marginBottom: 2 }]}>CONTRATO DE SUMINISTRO</Text>
        <Text style={s.titulo}>{consecutivo}</Text>

        <P>
          Entre los suscritos a saber: <Text style={s.b}>{res("contratanteNombre", blanco(m.contratanteNombre))}</Text> identificado con Nit. {res("contratanteNit", blanco(m.contratanteNit))} representado
          legalmente por <Text style={s.b}>{res("contratanteRepresentante", blanco(m.contratanteRepresentante))}</Text> mayor de edad, identificado con cédula de ciudadanía{" "}
          {res("contratanteRepresentanteCedula", blanco(m.contratanteRepresentanteCedula))}, quien para efectos del presente contrato se denominará el CONTRATANTE, y{" "}
          {juridica ? (
            <>
              <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text> identificado con Nit. {res("contratistaNit", blanco(m.contratistaNit))} representada legalmente por{" "}
              <Text style={s.b}>{res("contratistaRepresentante", blanco(m.contratistaRepresentante))},</Text> mayor de edad, identificada con {documento.articulo} {documento.texto} Nº.{" "}
              {res("contratistaCedula", blanco(m.contratistaCedula))} de {res("contratistaCedulaExpedida", blanco(m.contratistaCedulaExpedida))}, domiciliada y residente en la ciudad de {res("contratistaCiudad", blanco(m.contratistaCiudad))}
            </>
          ) : (
            <>
              <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))},</Text> mayor de edad, identificado con {documento.articulo} {documento.texto} Nº. {res("contratistaCedula", blanco(m.contratistaCedula))} de{" "}
              {res("contratistaCedulaExpedida", blanco(m.contratistaCedulaExpedida))}, domiciliado y residente en la ciudad de {res("contratistaCiudad", blanco(m.contratistaCiudad))}, actuando en nombre propio
            </>
          )}{" "}
          y quien para los efectos del presente documento se denominará el CONTRATISTA, acuerdan celebrar el presente negocio jurídico, previo a las
          siguientes consideraciones:
        </P>

        <ClausulasMinuta ajustes={m.clausulas} foco={foco} datos={m}>
          <Cl titulo="PRIMERA. – OBJETO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                {res("objeto", blanco(m.objeto))}, para el proyecto {res("obra", blanco(m.obra))}. De conformidad con el valor dispuesto en la cotización y de acuerdo con las necesidades,
                características y conceptos contenidos en el presente contrato según las siguientes especificaciones técnicas:
              </Clausula>
              <Fijo etiqueta="Tabla: especificaciones técnicas (ítems)">
              <View style={[s.tabla, { marginBottom: 10 }]}>
                <View style={s.tr} fixed>
                  <Text style={[s.th, { width: anchos.item, textAlign: "center" }]}>ÍTEM</Text>
                  <Text style={[s.th, { width: anchos.detalle }]}>DETALLE</Text>
                  <Text style={[s.th, { width: anchos.und, textAlign: "center" }]}>UND</Text>
                  <Text style={[s.th, { width: anchos.cant, textAlign: "right" }]}>CANT</Text>
                  <Text style={[s.th, { width: anchos.vu, textAlign: "right" }]}>VALOR UNIT</Text>
                  <Text style={[s.th, { width: anchos.total, textAlign: "right" }]}>VALOR TOTAL</Text>
                </View>
                {m.items.map((it, i) => {
                  const c = leerNumero(it.cantidad)
                  const v = leerNumero(it.valorUnitario)
                  return (
                    <View key={i} style={s.tr} wrap={false}>
                      <Text style={[s.td, { width: anchos.item, textAlign: "center" }]}>{i + 1}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.detalle }]}>{res(`items:${i}`, it.actividad)}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.und, textAlign: "center" }]}>{it.unidad}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.cant, textAlign: "right" }]}>{it.cantidad}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.vu, textAlign: "right" }]}>{v !== null ? `$ ${pesosSinSimbolo(v)}` : it.valorUnitario}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.total, textAlign: "right" }]}>
                        {c !== null && v !== null ? `$ ${pesosSinSimbolo(Math.round(c * v * 100) / 100)}` : ""}
                      </Text>
                    </View>
                  )
                })}
                {desglose?.ok &&
                  desglose.renglones.map((x) => (
                    <View key={x.concepto} style={s.tr} wrap={false}>
                      <Text style={[s.td, { width: "84%", textAlign: "right" }]}>{conceptoConPorcentaje(x)}</Text>
                      <Text style={[s.td, s.celdaBorde, { width: anchos.total, textAlign: "right" }]}>$ {pesosSinSimbolo(x.valor)}</Text>
                    </View>
                  ))}
                <View style={s.tr} wrap={false}>
                  <Text style={[s.td, s.b, { width: "84%", textAlign: "right" }]}>{m.totalEsValorGlobal ? "VALOR GLOBAL DEL CONTRATO" : "TOTAL"}</Text>
                  <Text style={[s.td, s.celdaBorde, s.b, { width: anchos.total, textAlign: "right" }]}>
                    $ {m.totalEsValorGlobal ? (valor !== null ? pesosSinSimbolo(valor) : blanco(m.valor)) : pesosSinSimbolo(totalItems)}
                  </Text>
                </View>
              </View>
              </Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="SEGUNDO. - VALOR Y FORMA DE PAGO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Para los efectos legales y fiscales, el valor del presente contrato será la suma de{" "}
                <Text style={s.b}>
                  {res("valorLetras", blanco(m.valorLetras))} (${res("valor", valor !== null ? pesosSinSimbolo(valor) : blanco(m.valor))}) M/CTE,
                </Text>{" "}
                incluidos todos los impuestos, gravámenes y demás.
              </Clausula>
              {desglose && (
                <P>
                  <Text style={s.b}>PARÁGRAFO:</Text> El valor del contrato se discrimina de la siguiente manera:{" "}
                  {res("desglose", desgloseEnTexto(desglose, pesosSinSimbolo))}.
                </P>
              )}
              <Clausula titulo="FORMA DE PAGO:">{res("formaPago", blanco(m.formaPago))}</Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="TERCERA. - PLAZO DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El plazo de ejecución será de {res("plazo", blanco(m.plazo))} contados a partir de la aprobación de la garantía general de cumplimiento.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="CUARTA. - OBLIGACIONES DEL CONTRATANTE:">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Fijo etiqueta="Lista: obligaciones del contratante"><Lista items={m.obligacionesContratante} resaltado={r("obligacionesContratante")} marcador={letra} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="QUINTA - OBLIGACIONES DEL CONTRATISTA:">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Fijo etiqueta="Lista: obligaciones del contratista"><Lista items={m.obligacionesContratista} resaltado={r("obligacionesContratista")} marcador={letra} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="SEXTA - SUPERVISIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                La supervisión del presente contrato de suministro será efectuada por el Director de obra o quien haga sus veces, quien tendrá la atribución de
                exigir al CONTRATISTA la ejecución idónea y oportuna del objeto contratado, verificando que se cumpla con las especificaciones descritas en el objeto
                del mismo.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="SÉPTIMA. - LUGAR DE EJECUCIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las actividades objeto del contrato, se desarrollarán en la ciudad de {res("ciudadEjecucion", blanco(m.ciudadEjecucion))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="OCTAVA - SOLUCIÓN DIRECTA DE LAS CONTROVERSIAS CONTRACTUALES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Se considera que las diferencias o discrepancias, surgidas de la actividad contractual, se solucionan de manera ágil, rápida y directa para lo cual
                se acudirá a la conciliación, transacción o cualquier otro mecanismo de solución de controversia contractual previsto en la ley.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="NOVENA - GARANTÍA:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El CONTRATISTA constituirá a favor del CONTRATANTE las garantía que se describen más adelante y que sean aceptables para el contratante, en origen y
                forma, expedidas por una compañía de seguros legalmente establecida en Colombia.
              </Clausula>
              <P>
                La garantía deberá estar firmada por el Representante Legal de LA CONTRATISTA, las primas serán de su cargo y deberán estar acompañadas de los
                recibos de cancelación expedidos por la entidad aseguradora, las mismas deberán ser entregadas para su aprobación al contratante a más tardar tres
                (3) días después de la suscripción del presente contrato; la garantía deberá cubrir los riesgos de:
              </P>
              <Fijo etiqueta="Tabla: amparos de la garantía">
              <View style={[s.tabla, { marginBottom: 10 }]} wrap={false}>
                <View style={s.tr}>
                  <Text style={[s.th, { width: anchosAmparo.amparo }]}>AMPAROS</Text>
                  <Text style={[s.th, { width: anchosAmparo.porcentaje, textAlign: "center" }]}>% DE AMPARO</Text>
                  <Text style={[s.th, { width: anchosAmparo.vigencia }]}>VIGENCIA</Text>
                </View>
                {m.amparos.map((a, i) => (
                  <View key={i} style={s.tr}>
                    <Text style={[s.td, { width: anchosAmparo.amparo }]}>{res(`amparos:${i}`, blanco(a.amparo))}</Text>
                    <Text style={[s.td, s.celdaBorde, { width: anchosAmparo.porcentaje, textAlign: "center" }]}>{pct(a.porcentaje)}</Text>
                    <Text style={[s.td, s.celdaBorde, { width: anchosAmparo.vigencia }]}>{blanco(a.vigencia)}</Text>
                  </View>
                ))}
              </View>
              </Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA. – CLÁUSULA PENAL Y MULTAS:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                En caso de incumplimiento de las obligaciones a cargo de alguna de las partes, habrá lugar al pago de una sanción pecuniaria equivalente al{" "}
                {res("clausulaPenalPorcentaje", pct(m.clausulaPenalPorcentaje))} del valor del contrato, suma que se tendrá como pago parcial pero no definitivo de los perjuicios que sufra la parte
                afectada por el incumplimiento. PARÁGRAFO. El valor de la cláusula penal, será descontado de cualquier saldo que resultare a favor del CONTRATISTA
                en razón de este contrato si lo hubiere. En caso contrario se hará efectiva la garantía y si esto no fuere posible, se iniciarán las acciones
                judiciales pertinentes. El retraso en la entrega de los materiales objeto de suministro en los plazos requeridos dará lugar a multa del{" "}
                {res("multaDiariaPorcentaje", pct(m.multaDiariaPorcentaje))} del valor total del contrato por cada día de retraso, valores que el contratista autoriza a descontarse de los valores
                adeudados.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA PRIMERA. - MODIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato podrá modificarse previo acuerdo de las partes el cual deberá reposar por escrito.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMO SEGUNDA - CESIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                EL CONTRATISTA no podrá ceder ni total, ni parcialmente este contrato, ni subcontratar sin autorización expresa y por escrito del contratante.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA TERCERA. - CAUSALES DE TERMINACIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Sin perjuicio de lo contemplado en la ley, este contrato se terminará: A) Por vencimiento del término fijado en el presente contrato para la
                ejecución del mismo. B) Por la ejecución del objeto contratado. C) Por grave incumplimiento de las obligaciones del CONTRATISTA o EL CONTRATANTE. E)
                Por mutuo acuerdo de las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA CUARTA. - DOMICILIO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Para todos los efectos legales, las partes acuerdan como domicilio de este contrato la Ciudad {res("domicilioCiudad", blanco(m.domicilioCiudad))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA QUINTA. - DOCUMENTOS DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Forman parte integral del presente contrato la cotización presentada por el CONTRATISTA.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SEXTA. - CONFIDENCIALIDAD:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las partes se comprometen, con carácter mutuo y recíproco, a tratar como “confidencial” toda la información técnica, comercial o de cualquier otra
                naturaleza comprendida y/o que se derive directa o indirectamente de las indicaciones que la contraparte le haya facilitado para el desarrollo del
                objeto del presente contrato (en adelante “la información confidencial”). En consecuencia, ninguna parte podrá revelar total o parcialmente, de
                palabra, por escrito o de cualquier otra forma, a ninguna persona física o jurídica, ya sea de carácter público o privado, la Información
                Confidencial, sin el consentimiento expreso y por escrito de la contraparte.
              </Clausula>
              <P>
                La misma confidencialidad que se imponen a las partes o a terceros que intervengan en la ejecución, deberá ser impuesta por cada una de las partes a
                sus trabajadores (por cuenta propia o ajena, con relación laboral o mercantil) que de modo directo o indirecto estén relacionados con el objeto del
                contrato. Será obligación de las mismas partes hacer firmar a sus trabajadores un documento vinculante por el que adquieren tal obligación.
              </P>
              <P>
                Este compromiso de confidencialidad, tanto entre las partes como de éstas con sus trabajadores y contratistas, permanecerá durante la vigencia del
                presente contrato, así como un año después de la finalización del mismo.
              </P>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SÉPTIMA. – PERFECCIONAMIENTO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato se perfecciona con la firma de los de los que intervinieron en el mismo y para su ejecución requiere la constitución y
                aprobación de las Garantías exigidas.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA OCTAVA. – NOTIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las partes recibirán notificaciones en: El CONTRATANTE al correo electrónico {res("contratanteCorreo", blanco(m.contratanteCorreo))} y el CONTRATISTA al correo electrónico{" "}
                {res("contratistaCorreo", blanco(m.contratistaCorreo))}.
              </Clausula>
              </>
            )}
          </Cl>
        </ClausulasMinuta>

        <P>
          En constancia de lo anterior se firma en {res("ciudadFirma", blanco(m.ciudadFirma))}, {res("fechaFirma", lugarFecha)}.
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
            {juridica && <Text>R/L {res("contratistaRepresentante", blanco(m.contratistaRepresentante))}</Text>}
            <Text>
              {documento.firma === "CC." ? "C.C.:" : documento.firma} {res("contratistaCedula", blanco(m.contratistaCedula))}
            </Text>
            {juridica && <Text>NIT. {res("contratistaNit", blanco(m.contratistaNit))}</Text>}
            <Text style={s.b}>CONTRATISTA</Text>
          </View>
        </View>
      </Page>
    </Document>
  )
}
