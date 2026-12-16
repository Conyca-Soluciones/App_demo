// Descargar el Consolidado (pedido del usuario, 2026-12-16): un ZIP con un Excel de lo que
// muestra la pestaña con sus filtros (todas las páginas) y una carpeta `soportes/` con todos
// los soportes de cada pago (factura, cuenta de cobro, cotización, facturas registradas de la
// OC, soporte del pago administrativo o de SINCO; NO la constancia del dispersor o PSE).
//
// Para no cargar el servidor (decisión del usuario): el ZIP se arma en el NAVEGADOR. El
// servidor solo da los pagos en tandas de 100 (`pagosParaDescarga`) y enlaces firmados de
// Storage en tandas de 50 (`firmarArchivosDescarga`); los archivos se bajan directo de
// Storage, 4 a la vez, y se escriben al ZIP sin comprimir (PDF e imágenes ya vienen
// comprimidos). En Chrome y Edge el ZIP se escribe directo al disco (showSaveFilePicker);
// en otros navegadores se arma en memoria y se descarga al final.
//
// Las funciones de nombres son puras (pruebas en tests/descarga-consolidado.test.ts).

import type { Pago } from "@/lib/pagos"

export type ArchivoDescarga = { bucket: string; ruta: string; nombre: string; tipo: string }
export type PaginaDescarga = { pagos: Pago[]; archivos: Record<string, ArchivoDescarga[]>; hayMas: boolean }

export const BUCKETS_DESCARGA = ["ordenes_compra", "actas", "requisiciones_admin", "sinco"] as const
export const MAXIMO_PAGOS_DESCARGA = 1000
export const TANDA_PAGOS_DESCARGA = 100
export const TANDA_FIRMAS_DESCARGA = 50
const DESCARGAS_A_LA_VEZ = 4

const ETIQUETA_TIPO: Record<string, string> = {
  factura: "Factura",
  cuenta_cobro: "Cuenta de cobro",
  cotizacion: "Cotización",
  nomina: "Soporte de nómina",
  relacion_caja_menor: "Relación de caja menor",
}
export const etiquetaTipoSoporte = (tipo: string) => ETIQUETA_TIPO[tipo] ?? "Soporte"

/** Nombre seguro para Windows, Mac y la ruta del ZIP (sin / \ : * ? " < > | # %). */
export function limpiarNombre(texto: string, maximo = 80): string {
  const limpio = texto
    .replace(/[\u0000-\u001f\\/:*?"<>|#%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
  return (limpio.length > maximo ? limpio.slice(0, maximo).trim() : limpio) || "sin nombre"
}

/** "nombre.pdf" -> "nombre (2).pdf" hasta que no se repita (sin distinguir mayúsculas). */
function sinRepetir(nombre: string, usados: Set<string>): string {
  let candidato = nombre
  const punto = nombre.lastIndexOf(".")
  const base = punto > 0 ? nombre.slice(0, punto) : nombre
  const ext = punto > 0 ? nombre.slice(punto) : ""
  for (let n = 2; usados.has(candidato.toLowerCase()); n++) candidato = `${base} (${n})${ext}`
  usados.add(candidato.toLowerCase())
  return candidato
}

/** Carpeta de un pago dentro de soportes/: "REF 001-00045 - EKIPA SAS" (sin REF, su origen). */
export function carpetaDePago(p: Pick<Pago, "referencia" | "origen" | "terceroNombre">): string {
  const cabeza = p.referencia ? `REF ${p.referencia}` : p.origen || "Sin REF"
  return limpiarNombre(p.terceroNombre ? `${cabeza} - ${p.terceroNombre}` : cabeza)
}

export type ArchivoEnZip = ArchivoDescarga & { pagoId: string; rutaZip: string }

/** Ruta dentro del ZIP de cada soporte: soportes/<carpeta del pago>/<Tipo - nombre>. */
export function ubicarArchivos(pagos: Pick<Pago, "id" | "referencia" | "origen" | "terceroNombre">[], archivos: Record<string, ArchivoDescarga[]>) {
  const carpetasUsadas = new Set<string>()
  const porPago: Record<string, { carpeta: string; archivos: ArchivoEnZip[] }> = {}
  const lista: ArchivoEnZip[] = []
  for (const p of pagos) {
    const propios = archivos[p.id] ?? []
    if (propios.length === 0) continue
    const carpeta = sinRepetir(carpetaDePago(p), carpetasUsadas)
    const usados = new Set<string>()
    const ubicados = propios.map((a) => {
      const nombre = sinRepetir(limpiarNombre(`${etiquetaTipoSoporte(a.tipo)} - ${a.nombre}`, 120), usados)
      return { ...a, pagoId: p.id, rutaZip: `soportes/${carpeta}/${nombre}` }
    })
    porPago[p.id] = { carpeta, archivos: ubicados }
    lista.push(...ubicados)
  }
  return { porPago, lista }
}

/** Enlace relativo del Excel al archivo o carpeta dentro del ZIP ya descomprimido. */
export const enlaceRelativo = (ruta: string) => encodeURI(ruta)

export const nombreZipConsolidado = (titulo: string, etapa: string, fecha: string) =>
  `${limpiarNombre(`consolidado ${titulo} ${etapa} ${fecha}`, 120).toLowerCase().replace(/\s+/g, "-")}.zip`

// ------------------------------------------------------------------ Excel

export type ColumnaDescarga = { titulo: string; ancho: number; valor: (p: Pago) => string | number | null; pesos?: boolean }

export async function construirLibroDescarga(
  pagos: Pago[],
  columnas: ColumnaDescarga[],
  soportes: Record<string, { carpeta: string; archivos: ArchivoEnZip[] }>,
  fallidos: Set<string>,
  opciones: { titulo: string; subtitulo: string; bufferLogo: ArrayBuffer | null }
) {
  const { AZUL_MARCA_CONYCA, agregarEncabezadoMarca } = await import("@/lib/marca-conyca")
  const ExcelJS = (await import("exceljs")).default
  const libro = new ExcelJS.Workbook()
  const hoja = libro.addWorksheet("Consolidado")
  const n = columnas.length + 1
  const primera = agregarEncabezadoMarca(libro, hoja, { titulo: opciones.titulo, subtitulo: opciones.subtitulo, numColumnas: n, bufferLogo: opciones.bufferLogo })

  columnas.forEach((c, i) => (hoja.getColumn(i + 1).width = Math.max(10, Math.round(c.ancho / 7))))
  hoja.getColumn(n).width = 40
  const encabezado = hoja.getRow(primera)
  ;[...columnas.map((c) => c.titulo), "Soportes"].forEach((t, i) => {
    const celda = encabezado.getCell(i + 1)
    celda.value = t
    celda.font = { bold: true, color: { argb: "FFFFFFFF" } }
    celda.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_MARCA_CONYCA } }
    celda.alignment = { vertical: "middle", horizontal: "center", wrapText: true }
  })
  encabezado.height = 32

  const suman = pagos.filter((p) => p.estado !== "anulado" && p.estado !== "rechazado")
  pagos.forEach((p, k) => {
    const fila = hoja.getRow(primera + 1 + k)
    columnas.forEach((c, i) => {
      const celda = fila.getCell(i + 1)
      const v = c.valor(p)
      celda.value = v === "" ? null : v
      if (c.pesos) celda.numFmt = "#,##0.00"
      celda.alignment = { vertical: "top", wrapText: !c.pesos }
    })
    const celda = fila.getCell(n)
    const s = soportes[p.id]
    if (!s) {
      celda.value = "Sin soporte"
      celda.font = { italic: true, color: { argb: "FF888888" } }
    } else {
      const fallan = s.archivos.filter((a) => fallidos.has(a.rutaZip)).length
      const destino = s.archivos.length === 1 ? s.archivos[0].rutaZip : `soportes/${s.carpeta}/`
      const texto = s.archivos.length === 1 ? s.archivos[0].rutaZip.split("/").pop()! : `${s.archivos.length} archivos`
      celda.value = { text: fallan ? `${texto} (${fallan} sin descargar)` : texto, hyperlink: enlaceRelativo(destino) }
      celda.font = { color: { argb: fallan ? "FFB42318" : "FF1F5FBF" }, underline: true }
    }
  })

  // Total de las columnas en pesos (sin anulados ni rechazados, como la pantalla).
  const filaTotal = hoja.getRow(primera + 1 + pagos.length)
  filaTotal.getCell(1).value = `Total (${suman.length} ${suman.length === 1 ? "pago" : "pagos"})`
  filaTotal.font = { bold: true }
  columnas.forEach((c, i) => {
    if (!c.pesos) return
    const celda = filaTotal.getCell(i + 1)
    celda.value = suman.reduce((acc, p) => acc + (Number(c.valor(p)) || 0), 0)
    celda.numFmt = "#,##0.00"
  })

  hoja.views = [{ state: "frozen", ySplit: primera }]
  hoja.autoFilter = { from: { row: primera, column: 1 }, to: { row: primera + Math.max(pagos.length, 1), column: n } }
  return libro
}

// ------------------------------------------------------------------ salida (disco o memoria)

export type SalidaZip = { escribir: (b: Uint8Array) => Promise<void>; cerrar: () => Promise<void>; abortar: () => Promise<void> }

type VentanaConGuardar = Window & {
  showSaveFilePicker?: (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{
    createWritable: () => Promise<{ write: (b: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> }>
  }>
}

/**
 * Llamarla ANTES de cualquier await del clic (el diálogo de guardar necesita el gesto del
 * usuario). Devuelve null si el usuario cancela el diálogo.
 */
export async function abrirSalidaZip(nombre: string): Promise<SalidaZip | null> {
  const w = window as VentanaConGuardar
  if (typeof w.showSaveFilePicker === "function") {
    try {
      const archivo = await w.showSaveFilePicker({ suggestedName: nombre, types: [{ description: "Archivo ZIP", accept: { "application/zip": [".zip"] } }] })
      const escritor = await archivo.createWritable()
      return { escribir: (b) => escritor.write(b), cerrar: () => escritor.close(), abortar: () => escritor.abort() }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return null
      // Sin permiso u otro problema del diálogo: se arma en memoria.
    }
  }
  // Partes pequeñas como Blob: el navegador las puede pasar a disco.
  let partes: Blob[] = []
  return {
    escribir: async (b) => {
      partes.push(new Blob([b as BlobPart]))
    },
    cerrar: async () => {
      const url = URL.createObjectURL(new Blob(partes, { type: "application/zip" }))
      const a = document.createElement("a")
      a.href = url
      a.download = nombre
      a.click()
      partes = []
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
    abortar: async () => {
      partes = []
    },
  }
}

// ------------------------------------------------------------------ armar el ZIP

export type AvanceDescarga = { fase: "pagos" | "soportes" | "excel"; hechos: number; total: number }

export async function descargarConsolidadoZip(o: {
  salida: SalidaZip
  traerPagina: (pagina: number) => Promise<PaginaDescarga>
  firmar: (archivos: { bucket: string; ruta: string }[]) => Promise<Record<string, string | null>>
  columnas: ColumnaDescarga[]
  titulo: string
  subtitulo: (pagos: number) => string
  onAvance: (a: AvanceDescarga) => void
  signal: AbortSignal
}): Promise<{ pagos: number; archivos: number; fallidos: number }> {
  const { Zip, ZipPassThrough } = await import("fflate")
  const detener = () => {
    if (o.signal.aborted) throw new DOMException("Descarga cancelada.", "AbortError")
  }

  // 1. Los pagos (como mucho 1.000) y sus soportes, en tandas.
  const pagos: Pago[] = []
  const archivos: Record<string, ArchivoDescarga[]> = {}
  for (let pagina = 0; ; pagina++) {
    detener()
    o.onAvance({ fase: "pagos", hechos: pagos.length, total: 0 })
    const r = await o.traerPagina(pagina)
    pagos.push(...r.pagos)
    Object.assign(archivos, r.archivos)
    if (pagos.length > MAXIMO_PAGOS_DESCARGA) {
      throw new Error(`Son más de ${MAXIMO_PAGOS_DESCARGA.toLocaleString("es-CO")} pagos: filtra por menos semanas y descarga por partes.`)
    }
    if (!r.hayMas) break
  }
  if (pagos.length === 0) throw new Error("No hay pagos con estos filtros.")
  const { porPago, lista } = ubicarArchivos(pagos, archivos)

  // 2. El ZIP: cada pedazo se escribe en orden (la escritura al disco es asíncrona).
  let escritura: Promise<void> = Promise.resolve()
  let errorEscritura: unknown = null
  const zip = new Zip((err, pedazo) => {
    if (err) {
      errorEscritura = err
      return
    }
    escritura = escritura.then(() => o.salida.escribir(pedazo)).catch((e) => {
      errorEscritura = e
    })
  })
  let cola: Promise<void> = Promise.resolve()
  const agregar = (ruta: string, datos: Uint8Array) => {
    cola = cola.then(async () => {
      const archivo = new ZipPassThrough(ruta)
      archivo.mtime = new Date()
      zip.add(archivo)
      archivo.push(datos, true)
      await escritura
      if (errorEscritura) throw errorEscritura
    })
    return cola
  }

  // 3. Los soportes: firmas de 50 en 50 y 4 descargas a la vez.
  const fallidos = new Set<string>()
  let hechos = 0
  o.onAvance({ fase: "soportes", hechos, total: lista.length })
  for (let i = 0; i < lista.length; i += TANDA_FIRMAS_DESCARGA) {
    detener()
    const tanda = lista.slice(i, i + TANDA_FIRMAS_DESCARGA)
    const urls = await o.firmar(tanda.map((a) => ({ bucket: a.bucket, ruta: a.ruta })))
    let siguiente = 0
    const trabajador = async () => {
      while (siguiente < tanda.length) {
        const a = tanda[siguiente++]
        detener()
        const url = urls[`${a.bucket}/${a.ruta}`]
        let datos: Uint8Array | null = null
        if (url) {
          try {
            const r = await fetch(url, { signal: o.signal })
            if (r.ok) datos = new Uint8Array(await r.arrayBuffer())
          } catch (e) {
            if (o.signal.aborted) throw e
          }
        }
        if (datos) await agregar(a.rutaZip, datos)
        else fallidos.add(a.rutaZip)
        o.onAvance({ fase: "soportes", hechos: ++hechos, total: lista.length })
      }
    }
    await Promise.all(Array.from({ length: Math.min(DESCARGAS_A_LA_VEZ, tanda.length) }, trabajador))
  }

  // 4. El Excel y, si algo falló, la lista de lo que no se pudo bajar.
  detener()
  o.onAvance({ fase: "excel", hechos: 0, total: 1 })
  const { obtenerBufferLogoConyca } = await import("@/lib/marca-conyca")
  const libro = await construirLibroDescarga(pagos, o.columnas, porPago, fallidos, {
    titulo: o.titulo,
    subtitulo: o.subtitulo(pagos.length),
    bufferLogo: await obtenerBufferLogoConyca(),
  })
  await agregar("consolidado.xlsx", new Uint8Array((await libro.xlsx.writeBuffer()) as ArrayBuffer))
  if (fallidos.size > 0) {
    const texto = ["No se pudieron descargar estos soportes (no existen o no tienes acceso):", "", ...[...fallidos].sort()].join("\r\n")
    await agregar("LEEME - soportes que no se descargaron.txt", new TextEncoder().encode(texto))
  }
  await cola
  zip.end()
  await escritura
  if (errorEscritura) throw errorEscritura
  await o.salida.cerrar()
  return { pagos: pagos.length, archivos: lista.length - fallidos.size, fallidos: fallidos.size }
}
