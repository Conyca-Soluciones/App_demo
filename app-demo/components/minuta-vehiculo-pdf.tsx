import { Document, Page, View, Text } from "@react-pdf/renderer"
import { leerNumero } from "@/lib/contratos"
import { blanco, cantidadEnLetras, partesFecha, pesosSinSimbolo } from "@/lib/minuta-mano-obra"
import { tipoDocumentoArrendador } from "@/lib/minuta-arrendamiento"
import { obligacionOferta, type MinutaVehiculo } from "@/lib/minuta-vehiculo"
import { Clausula, Encabezado, Lista, P, s, campoResaltable, renglonConFoco, fechaEncabezadoHoy } from "@/components/minuta-mano-obra-pdf"
import { LineaFirma } from "@/components/linea-firma-pdf"
import { Cl, ClausulasMinuta, Fijo, TituloClausula } from "@/components/minuta-clausulas-pdf"
import type { FirmaDocumento } from "@/lib/firmas"

// ---------------------------------------------------------------------------
// PDF de la minuta del contrato de alquiler de vehículo o maquinaria: el texto
// de la plantilla de Jurídica (versión 04) con los campos de la minuta. Se
// genera en el servidor (app/(app)/contratos/pre-aprobacion/[id]/minuta/route.tsx).
// ---------------------------------------------------------------------------

// Así viene el encabezado de la plantilla (el código es el mismo de la de mano de obra).
const ENCABEZADO = { formato: "CONTRATO DE ALQUILER DE VEHÍCULO O MAQUINARIA", codigo: "GJ-F-003", version: "04", fecha: "09/05/2025" }

const numero = (i: number) => `${i + 1}.`
const pct = (t: string) => `${blanco(t.replace(/%/g, ""))}%`

export function MinutaVehiculoPDF({ minuta: m, numero: numeroContrato, logo, foco, firmaContratante }: { minuta: MinutaVehiculo; numero: string; logo: string | Buffer; foco?: string; firmaContratante?: FirmaDocumento | null }) {
  const res = campoResaltable(foco)
  const r = (lista: string) => renglonConFoco(foco, lista)
  const fecha = partesFecha(m.fechaFirma)
  const juridica = m.contratistaTipoPersona === "juridica"
  const documento = tipoDocumentoArrendador(m.contratistaTipoDocumento)
  const valor = leerNumero(m.valor)
  const anticipo = leerNumero(m.anticipo)
  const conAnticipo = Boolean(m.anticipo.trim())
  const consecutivo = `No. ${numeroContrato}`
  const lugarFecha = fecha
    ? `a los ${cantidadEnLetras(fecha.dia)} ${fecha.dia === 1 ? "día" : "días"} del mes de ${fecha.mes} del año ${fecha.anio}`
    : "a los ____ días del mes de ________ del año ____"
  const especificas = [...m.obligacionesEspecificas, obligacionOferta(m.ofertaMercantil)]
  const anchosAmparo = { amparo: "40%", porcentaje: "20%", vigencia: "40%" }

  return (
    <Document title={`Contrato de alquiler de vehículo o maquinaria ${consecutivo}`} author={m.contratanteNombre}>
      <Page size="LETTER" style={s.page}>
        <Encabezado logo={logo} {...ENCABEZADO} fecha={fechaEncabezadoHoy()} />
        <Text
          style={s.footer}
          fixed
          render={({ pageNumber, totalPages }) => `Contrato de alquiler de vehículo o maquinaria ${consecutivo} · Página ${pageNumber} de ${totalPages}`}
        />

        <Text style={[s.titulo, { marginBottom: 2 }]}>CONTRATO DE ALQUILER DE VEHÍCULO O MAQUINARIA</Text>
        <Text style={s.titulo}>{consecutivo}</Text>

        <P>
          Entre los suscritos a saber: <Text style={s.b}>{res("contratanteNombre", blanco(m.contratanteNombre))}</Text> con Nit. {res("contratanteNit", blanco(m.contratanteNit))}, representado por{" "}
          {res("contratanteRepresentante", blanco(m.contratanteRepresentante))}, con cédula N° {res("contratanteRepresentanteCedula", blanco(m.contratanteRepresentanteCedula))}, quien para efectos del presente contrato se
          denominará <Text style={s.b}>EL CONTRATANTE,</Text> de una parte y por la otra,{" "}
          {juridica ? (
            <>
              <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text> con Nit. {res("contratistaNit", blanco(m.contratistaNit))}, representado por {res("contratistaRepresentante", blanco(m.contratistaRepresentante))},
              mayor de edad, con {documento.texto} No. {res("contratistaCedula", blanco(m.contratistaCedula))}
            </>
          ) : (
            <>
              <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))},</Text> mayor de edad, con {documento.texto} No. {res("contratistaCedula", blanco(m.contratistaCedula))}, actuando en
              nombre propio
            </>
          )}
          , quien para los efectos del presente documento se denominará <Text style={s.b}>EL CONTRATISTA,</Text> acuerdan celebrar el presente negocio
          jurídico, previo a las siguientes consideraciones:
        </P>

        <ClausulasMinuta ajustes={m.clausulas} foco={foco} datos={m}>
          <Cl titulo="PRIMERA. OBJETO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Entregar en calidad alquiler y poner a disposición de este, para su utilización durante el periodo contratado, {res("bien", blanco(m.bien))} para uso en el
                proyecto {res("obra", blanco(m.obra))}. <Text style={s.b}>PARÁGRAFO.</Text> La maquinaria deberá ser entregada en condiciones óptimas de funcionamiento,
                seguridad, operación y conservación, y deberá ser apta para desarrollar las actividades para las cuales se contrata.{" "}
                <Text style={s.b}>PARÁGRAFO SEGUNDO.</Text> Hacen parte de la maquinaria y serán entregados para su operación los accesorios y componentes
                relacionados en la Oferta Mercantil No. {res("ofertaMercantil", blanco(m.ofertaMercantil))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="SEGUNDA. PLAZO DEL CONTRATO.">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El periodo de operación será de {res("periodo", blanco(m.periodo))} contado a partir de su llegada a la obra
                {m.horasOperacion.trim() ? <>, o {res("horasOperacion", m.horasOperacion.trim())}, lo que ocurra primero</> : ""}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="TERCERA. VALOR DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El valor total del presente contrato es de{" "}
                <Text style={s.b}>
                  {res("valorLetras", blanco(m.valorLetras))} M/CTE (${res("valor", valor !== null ? pesosSinSimbolo(valor) : blanco(m.valor))}),
                </Text>{" "}
                correspondiente a: {res("detalleValor", blanco(m.detalleValor))}
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="CUARTA. ANTICIPO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                {conAnticipo ? (
                  <>
                    EL CONTRATANTE entregará a EL CONTRATISTA, en calidad de anticipo, la suma de{" "}
                    <Text style={s.b}>
                      {res("anticipoLetras", blanco(m.anticipoLetras))} M/CTE (${res("anticipo", anticipo !== null ? pesosSinSimbolo(anticipo) : blanco(m.anticipo))}),
                    </Text>{" "}
                    correspondiente al anticipo pactado entre las partes.
                  </>
                ) : (
                  "EL CONTRATANTE no entregará anticipo a EL CONTRATISTA."
                )}
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="QUINTA. FORMA DE PAGO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                EL CONTRATANTE pagará a el contratista de la siguiente manera: Los pagos se efectuaran mediante actas parciales {res("periodicidadPago", blanco(m.periodicidadPago))}
                {conAnticipo ? " sobre las cuales se realizará la amortización del anticipo de manera proporcional al valor de las actas." : "."}
              </Clausula>
              {m.condicionesPago.trim() && <P>{res("condicionesPago", m.condicionesPago.trim())}</P>}
              </>
            )}
          </Cl>

          <Cl titulo="SEXTA. OBLIGACIONES DEL CONTRATANTE:">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Fijo etiqueta="Lista: obligaciones del contratante"><Lista items={m.obligacionesContratante} resaltado={r("obligacionesContratante")} marcador={numero} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="SÉPTIMA. OBLIGACIONES GENERALES DEL CONTRATISTA:">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Fijo etiqueta="Lista: obligaciones generales del contratista"><Lista items={m.obligacionesGenerales} resaltado={r("obligacionesGenerales")} marcador={numero} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="OCTAVA. OBLIGACIONES ESPECÍFICAS DEL CONTRATISTA:">
            {(t) => (
              <>
              <TituloClausula titulo={t} />
              <Fijo etiqueta="Lista: obligaciones específicas del contratista"><Lista items={especificas} resaltado={r("obligacionesEspecificas")} marcador={numero} /></Fijo>
              </>
            )}
          </Cl>

          <Cl titulo="NOVENA. INDEPENDENCIA DEL CONTRATISTA:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El contratista actuará por su propia cuenta, con absoluta autonomía y no estará sometido a subordinación laboral con el contratante,
                comprometiéndose a realizar con sus propios medios y bajo su responsabilidad esta obra, por tanto, este contrato no es de carácter laboral y no
                genera prestaciones laborales a su favor.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA. CESIÓN O SUBCONTRATACIÓN DEL OBJETO DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El contratista no podrá ceder a persona alguna natural o jurídica, Nacional o extranjera, el presente contrato ni subcontratar el objeto
                contratado. Para la cesión del presente contrato se requiere de previa autorización por escrito del contratante.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA PRIMERA. MANTENIMIENTO Y REPARACIONES.">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El mantenimiento preventivo y correctivo derivado del desgaste normal del vehículo/maquinaria y de su utilización conforme a las especificaciones
                del fabricante estará a cargo de el contratista, salvo pacto escrito en contrario.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SEGUNDA. RESPONSABILIDAD:">
            {(t) => (
              <>
              <Clausula titulo={t}>El Contratista es responsable por el cumplimiento de las obligaciones pactadas en el Contrato.</Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA TERCERA. - MODIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato podrá modificarse previo acuerdo de las partes el cual deberá constar por escrito.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA CUARTA. CAUSALES DE TERMINACIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Sin perjuicio de lo contemplado en la ley, este contrato se terminará: 1. Por vencimiento del término fijado en el presente contrato para la
                ejecución del mismo. 2. Por la ejecución del objeto contratado. 3. Por incumplimiento de las obligaciones del contratista o el contratante. 4. Por
                mutuo acuerdo de las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA QUINTA. GARANTÍAS:">
            {(t) => (
              <>
              {m.garantia === "no_exige" ? (
                <Clausula titulo={t}>Para la ejecución del presente contrato no se exigirá la constitución de garantías.</Clausula>
              ) : m.garantia === "exige" ? (
                <>
                  <Clausula titulo={t}>
                    Para cubrir cualquier hecho constitutivo de incumplimiento, el contratista se compromete a constituir a favor del contratante, una garantía que
                    ampare lo siguiente:
                  </Clausula>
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
                  <P>
                    La garantía deberá estar firmada por el Representante Legal de LA CONTRATISTA, las primas serán de su cargo y deberán estar acompañadas de los
                    recibos de cancelación expedidos por la entidad aseguradora, las mismas deberán ser entregadas para su aprobación al contratante a más tardar
                    tres (3) días después de la suscripción del presente contrato. <Text style={s.b}>PARÁGRAFO PRIMERO:</Text> En caso de ser necesario, el
                    contratista podrá presentar una garantía diferente a la enunciada, siempre que esta sea aceptada por el contratante.
                  </P>
                </>
              ) : (
                <Clausula titulo={t}>__________</Clausula>
              )}
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SEXTA. PERÍODOS ADICIONALES Y PRÓRROGA.">
            {(t) => (
              <>
              <Clausula titulo={t}>
                La utilización de la {res("bienNombre", blanco(m.bienNombre).toUpperCase())} por un período adicional deberá ser solicitada formalmente por el contratante con una
                anticipación mínima de diez (10) días. La solicitud del contratante no genera por sí misma obligación del contratista de aceptar la prórroga o
                período adicional, el cual estará sujeto a la aceptación expresa del contratista.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA SÉPTIMA. DOMICILIO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Para todos los efectos leales, las partes acuerdan como domicilio de este contrato la ciudad de {res("domicilio", blanco(m.domicilio))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA OCTAVA. DOCUMENTOS DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Forma parte integral del presente contrato la Oferta Mercantil No. {res("ofertaMercantil", blanco(m.ofertaMercantil))}, presentada y aceptada por las partes, junto con
                los demás documentos que expresamente se incorporen al negocio jurídico. Las condiciones técnicas, económicas y operativas contenidas en la Oferta
                Mercantil No. {res("ofertaMercantil", blanco(m.ofertaMercantil))} se mantienen vigentes y deberán interpretarse de manera armónica con el presente contrato.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="DÉCIMA NOVENA. SOLUCIÓN DE CONTROVERSIAS:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Cualquier disputa o diferencia que surja con ocasión del objeto y obligaciones de este contrato serán arregladas en lo posible mediante la
                negociación y la conciliación entre las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="VIGÉSIMA. LIQUIDACIÓN DEL CONTRATO:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El término para la liquidación bilateral del contrato será de dos (2) meses siguientes a la expiración del término previsto para la ejecución del
                contrato.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="VIGÉSIMA PRIMERA. SUPERVISIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                La supervisión del presente contrato y del cumplimiento de las obligaciones derivadas del mismo, estarán a cargo del director de Obra o quien haga
                sus veces.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="VIGÉSIMA SEGUNDA- LUGAR DE EJECUCIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las actividades objeto del contrato se desarrollarán en la ciudad de {res("ciudadEjecucion", blanco(m.ciudadEjecucion))} – {res("departamentoEjecucion", blanco(m.departamentoEjecucion))}.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="VIGÉSIMA TERCERA. – REQUISITOS DE PERFECCIONAMIENTO Y EJECUCIÓN:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                El presente contrato se perfecciona con la suscripción de las partes.
              </Clausula>
              </>
            )}
          </Cl>

          <Cl titulo="VIGÉSIMA CUARTA. – NOTIFICACIONES:">
            {(t) => (
              <>
              <Clausula titulo={t}>
                Las partes autorizan recibir notificaciones en las siguientes direcciones El contratante al correo electrónico {res("contratanteCorreo", blanco(m.contratanteCorreo))} y el
                contratista al correo electrónico {res("contratistaCorreo", blanco(m.contratistaCorreo))}.
              </Clausula>
              </>
            )}
          </Cl>
        </ClausulasMinuta>

        <P>
          En constancia de lo anterior, se firma en la ciudad de {res("ciudadFirma", blanco(m.ciudadFirma))} {res("fechaFirma", lugarFecha)}.
        </P>

        <View style={s.firmas} wrap={false}>
          <View style={s.firma}>
            <Text style={[s.b, { marginBottom: 36 }]}>EL CONTRATANTE</Text>
            <LineaFirma firma={firmaContratante} />
            <Text style={s.b}>{res("contratanteNombre", blanco(m.contratanteNombre))}</Text>
            <Text>NIT. {res("contratanteNit", blanco(m.contratanteNit))}</Text>
            <Text>RL. {res("contratanteRepresentante", blanco(m.contratanteRepresentante))}</Text>
            <Text>CC. {res("contratanteRepresentanteCedula", blanco(m.contratanteRepresentanteCedula))}</Text>
          </View>
          <View style={s.firma}>
            <Text style={[s.b, { marginBottom: 36 }]}>EL CONTRATISTA</Text>
            <View style={s.firmaLinea} />
            <Text style={s.b}>{res("contratistaNombre", blanco(m.contratistaNombre))}</Text>
            {juridica && <Text>NIT. {res("contratistaNit", blanco(m.contratistaNit))}</Text>}
            {juridica && <Text>RL. {res("contratistaRepresentante", blanco(m.contratistaRepresentante))}</Text>}
            <Text>
              {documento.firma} {res("contratistaCedula", blanco(m.contratistaCedula))}
            </Text>
          </View>
        </View>
      </Page>
    </Document>
  )
}
