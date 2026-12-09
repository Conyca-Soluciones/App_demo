// Borrador de la solicitud de contrato (20270101010400): lo que quien pide un
// contrato guardó para seguir después. Uno por persona y proyecto; solo lo ve su
// dueño. Los documentos ya van subidos al bucket `contratos` en la carpeta del
// contrato que se va a crear (`contratoId`), así que al enviar pasan la
// validación de siempre.
import type { SolicitudContratoForm, TipoDocumentoContrato } from "@/lib/contratos"

export type DocumentoBorradorContrato = {
  tipo: TipoDocumentoContrato
  ruta: string
  nombreArchivo: string
  tamano: number
  mime: string
}

export type DatosBorradorContrato = {
  contratoId: string
  form: SolicitudContratoForm
  documentos: DocumentoBorradorContrato[]
}

export type BorradorContrato = DatosBorradorContrato & { actualizadoAt: string }

const esTexto = (v: unknown): v is string => typeof v === "string"
const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Lee el borrador guardado. Completa con el formulario vacío lo que falte (un
 *  borrador viejo después de un cambio del formulario), descarta valores de otro
 *  tipo y deja solo los documentos de la carpeta del contrato. */
export function leerBorradorContrato(
  contratoId: string,
  datos: unknown,
  vacio: SolicitudContratoForm
): DatosBorradorContrato {
  const d = esObjeto(datos) ? datos : {}
  const guardado = esObjeto(d.form) ? d.form : {}
  const form = { ...vacio } as Record<string, unknown>
  for (const [clave, base] of Object.entries(vacio)) {
    const v = guardado[clave]
    if (v === undefined) continue
    if (Array.isArray(base)) {
      if (Array.isArray(v)) form[clave] = v.filter((x) => (esObjeto(x) ? true : esTexto(x)))
    } else if (base === null || esObjeto(base)) {
      if (v === null || esObjeto(v)) form[clave] = v
    } else if (typeof v === typeof base) {
      form[clave] = v
    }
  }

  const documentos = (Array.isArray(d.documentos) ? d.documentos : [])
    .filter(esObjeto)
    .filter((x) => esTexto(x.tipo) && esTexto(x.ruta) && x.ruta.startsWith(`${contratoId}/`) && esTexto(x.nombreArchivo))
    .map((x) => ({
      tipo: x.tipo as TipoDocumentoContrato,
      ruta: x.ruta as string,
      nombreArchivo: x.nombreArchivo as string,
      tamano: typeof x.tamano === "number" ? x.tamano : 0,
      mime: esTexto(x.mime) ? x.mime : "",
    }))
  // Un documento por tipo (el último gana).
  const porTipo = new Map(documentos.map((x) => [x.tipo, x]))
  return { contratoId, form: form as SolicitudContratoForm, documentos: [...porTipo.values()] }
}

export const contratoIdValido = (v: unknown): v is string => esTexto(v) && UUID.test(v)

/** Rutas del borrador anterior que ya no usa el nuevo: se borran del bucket. */
export function rutasQueSobran(antes: string[], ahora: string[]): string[] {
  const enUso = new Set(ahora)
  return antes.filter((r) => !enUso.has(r))
}
