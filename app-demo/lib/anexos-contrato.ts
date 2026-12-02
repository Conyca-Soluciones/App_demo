// Anexos adicionales de los contratos (20270101009000): uno o más archivos que Jurídica
// pida aparte de los documentos del tipo de contrato. Mismas reglas que la base
// (agregar_anexo_contrato): hasta 20, 10 MB, PDF, imagen, Excel o Word.

import { ACEPTA_ANEXO_REQUISICION, MIME_ANEXO_REQUISICION, TAMANO_MAXIMO_ANEXO } from "@/lib/anexos-requisicion"

export { tamanoLegible } from "@/lib/anexos-requisicion"

export const ACEPTA_ANEXO_CONTRATO = ACEPTA_ANEXO_REQUISICION
export const MAX_ANEXOS_CONTRATO = 20
export const MAX_DESCRIPCION_ANEXO = 200

export type AnexoContrato = {
  id: string
  nombreArchivo: string
  descripcion: string | null
  mime: string | null
  tamano: number | null
  subidoPorNombre: string | null
  esMio: boolean
  creadoEn: string
}

export type AnexosDeContrato = { anexos: AnexoContrato[]; puedeAgregar: boolean; puedeQuitar: boolean }

// Un anexo por subir: el archivo y lo que dice qué es (opcional).
export type AnexoNuevo = { archivo: File; descripcion: string }

/** null = sirve; si no, por qué no. */
export function validarAnexoContrato(archivo: { name: string; type: string; size: number }): string | null {
  if (!(MIME_ANEXO_REQUISICION as readonly string[]).includes(archivo.type)) {
    return `"${archivo.name}": el anexo debe ser PDF, imagen (JPG, PNG), Excel o Word.`
  }
  if (archivo.size > TAMANO_MAXIMO_ANEXO) return `"${archivo.name}" pesa más de 10 MB.`
  if (archivo.size <= 0) return `"${archivo.name}" está vacío.`
  return null
}

/** Ruta en el bucket "contratos": la política exige <contrato>/anexos/. */
export function rutaAnexoContrato(contratoId: string, archivo: { name: string }, aleatorio: string): string {
  const ext = archivo.name.includes(".") ? archivo.name.split(".").pop()!.toLowerCase().replace(/[^a-z0-9]/g, "") : "bin"
  return `${contratoId}/anexos/${aleatorio}.${ext || "bin"}`
}

export function descripcionAnexo(texto: string): string {
  return texto.trim().replace(/\s+/g, " ").slice(0, MAX_DESCRIPCION_ANEXO)
}

// El visor del detalle muestra PDF e imágenes; Excel y Word se abren aparte.
export function anexoSeVeEnVisor(mime: string | null): boolean {
  return mime === "application/pdf" || Boolean(mime?.startsWith("image/"))
}
