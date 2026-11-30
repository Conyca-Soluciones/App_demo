"use client"
import { confirmar } from "@/components/ui/confirmar"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { FileUpload } from "@/components/file-upload"
import { PresupuestoTable,excedePresupuestoOriginal } from "@/components/presupuesto-table"
import { PresupuestoTree} from "@/components/presupuesto-tree"
import { ApuEditorDialog } from "@/components/apu-editor-dialog"
import { AgregarItemManualDialog } from "@/components/agregar-item-manual-dialog"
import { DesperdicioDialog } from "@/components/desperdicio-dialog"
import { ModalidadesDialog } from "@/components/modalidades-dialog"
import * as XLSX from "xlsx"
import ExcelJS from "exceljs"
import { Suspense, useEffect, useRef, useState } from "react"
import { useSearchParams, type ReadonlyURLSearchParams } from "next/navigation"
import { useProyectoActual } from "@/components/proyecto-provider"
import { Button } from "@/components/ui/button"
import { ExportTemplateButton } from "@/components/export-template-button"
import { UNIDADES_PLANTILLA } from "@/lib/unidades"

import { calcularNivelDesdeCodigo, nuevoStackNiveles, mensajeError, resolverPadreImport } from "@/lib/calcular-nivel"
import { parseApuSheet, type BloqueApu } from "@/lib/parse-apu-excel"
import { agregarEncabezadoMarca, obtenerBufferLogoConyca } from "@/lib/marca-conyca"
import { RevisionApuDialog } from "@/components/revision-apu-dialog"
import {
  crearPresupuesto,
  verPresupuestoDeProyecto,
  cargarItemsDePresupuesto,
  cargarItemsConEstadoApu,
  cargarVersionConEstadoApu,
  AñadirItemPresuouesto,
  recalcularValoresItemsDesdeApu,
  obtenerApusParaExportar,
  actualizarCantidadPresupuestoItem,
  listarVersiones,
  crearNuevaVersion,
  crearVersionVacia,
  reutilizarDecisionesVersionAnterior,
  actualizarEstadoPresupuesto,
  matchearYGuardarImportApu,
  obtenerEstadoApuPorItem,
  obtenerValoresItems,
  obtenerItemsConTransportePendiente,
  EliminarPresupuesto,
  latidoImportPresupuesto,
  descartarImportAbandonado,
  type ResultadoImportAbandonado,
  type ItemPresupuesto,
  type PresupuestoExistente,
  type VersionPresupuesto,
  type EstadoApuItem,
  type MotivoRechazoPorItem,
  type DiferenciaLineasApu,
  puedeEditarPresupuestos,
  obtenerTopeTodoCosto,
  fijarModalidadesPresupuesto,
  datosCompararVersion,
  lineasConConversionPendiente,
  type LineaConversionPendiente,
  crearVersionConDiferencias,
  reutilizarDecisionesItems,
  type CambiosVersionExcel,
  type ResultadoReutilizarItems,
} from "./actions"
import { ComparacionVersion } from "@/components/comparacion-version"
import { compararVersion, type ItemExcel, type ResultadoComparacion } from "@/lib/comparar-version"
import { nombreUnidad } from "@/lib/unidades"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { formatearFechaSinHora, hoyColombia } from "@/lib/fechas"
import { aplicarItemsGlobales, esUnidadGlobal, idsConHijos, itemSinApu } from "@/lib/items-globales"
import {
  leerModalidad,
  NOMBRE_MODALIDAD,
  MODALIDADES,
  resumenApuParaModalidad,
  validarModalidadesImport,
  type FilaModalidad,
  type ItemModalidadImport,
  type Modalidad,
} from "@/lib/modalidades"

// ---------------------------------------------------------------------------
// El tipo del ítem (ItemPresupuesto) vive en ./actions -- se comparte con
// PresupuestoTable así los dos lados siempre concuerdan. `id` y `padreId`
// son UUIDs generados en el cliente desde el momento en que el ítem se
// crea -- así el guardado es incremental: se puede guardar varias veces,
// solo con los ítems nuevos (guardado === false), sin duplicar nada ni
// romper la jerarquía, aunque el padre ya se haya guardado en una tanda
// anterior.
// ---------------------------------------------------------------------------


// Mismo formato que usa apu-editor-dialog.tsx -- se repite acá en vez de
// importarlo porque ese archivo no lo exporta; si se necesita en un tercer
// lugar, vale la pena moverlo a un helper compartido en /lib.
function formatoCOP(valor: number) {
  return valor.toLocaleString("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  })
}



// El excel debe tener columnas Codigo, descripcion,unidad y cantidad
//Accepta puntos 1/ 1.1/1.2 y 1 /101 / 10101

//Versiones acceptadas por el programa
const ALIAS_COLUMNAS: Record<
  "codigo" | "descripcion" | "unidad" | "cantidad" | "valorUnitarioOficial" | "modalidad" | "manoObraOficial",
  string[]
> = {
  // Modalidad de ejecución del ítem y su mano de obra oficial (SIN
  // herramienta menor), opcionales: ver lib/modalidades.ts.
  modalidad: ["modalidad", "modalidad de ejecucion", "forma de ejecucion"],
  manoObraOficial: ["mano de obra", "mano de obra oficial", "valor mano de obra", "vr mano de obra", "vr. mano de obra"],
  codigo: ["codigo", "código", "item", "ítem", "cod"],
  descripcion: ["descripcion", "descripción", "actividad", "concepto", "detalle"],
  unidad: ["unidad", "um", "un", "u","unidad de medida"],
  cantidad: ["cantidad", "cant", "cant."],
  //valorTotal: ["valor total", "vr total", "vr. total", "total"],
  valorUnitarioOficial: [
    "valor unitario oficial",
    "vr unitario oficial",
    "vr. unitario oficial",
    "precio unitario oficial",
    "valor unitario",
    "vr unitario",
    "vr. unitario",
  ],
}

function normalizarHeader(h: string): string {
  return h
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
}

function detectarColumnas(filas: Record<string, unknown>[]) {
  if (filas.length === 0) {
    throw new Error("El archivo no tiene filas de datos.")
  }
  // OJO: no basta con mirar las keys de filas[0] -- si la primera fila
  // tiene alguna columna vacía (ej. un capítulo sin UM ni Cantidad,
  // como "1 | PRELIMINARES | | "), sheet_to_json puede omitir esa key
  // en ESE objeto puntual, aunque sí exista en filas siguientes. Por
  // eso se juntan las keys de TODAS las filas antes de buscar alias.
  const headersReales = new Set<string>()
  for (const fila of filas) {
    for (const key of Object.keys(fila)) headersReales.add(key)
  }

  const colMap: Partial<Record<keyof typeof ALIAS_COLUMNAS, string>> = {}

  for (const header of headersReales) {
    const h = normalizarHeader(header)
    for (const [campo, alias] of Object.entries(ALIAS_COLUMNAS)) {
      if (alias.includes(h) && !colMap[campo as keyof typeof ALIAS_COLUMNAS]) {
        colMap[campo as keyof typeof ALIAS_COLUMNAS] = header
      }
    }
  }

  if (!colMap.codigo || !colMap.descripcion) {
    throw new Error(
      "No se encontraron las columnas de Código y Descripción en el archivo. " +
        "Verifica que el Excel tenga esas columnas (o Item/Actividad como alias)."
    )
  }

  return colMap
}

// Palabras que identifican una fila de total/subtotal -- puede venir en
// la columna Código o en la de Descripción, según cómo la haya escrito
// el ingeniero (a veces el Excel original trae "TOTAL PRELIMINARES" en
// una sola celda fusionada que cae en cualquiera de las dos columnas al
// leerla). Se compara sin tildes/mayúsculas, con match exacto o al
// inicio del texto, para no descartar por error un ítem real que solo
// mencione la palabra "total" en su descripción (ej. "revoque total del
// muro").
// Versión nueva a la que va un import sobre un presupuesto que ya existe.
type VersionNuevaImport = { presupuestoId: string; nombre: string }

const PALABRAS_TOTAL = ["total", "subtotal", "sub total", "costo directo", "costo indirecto"]

function normalizarTexto(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
}

function esFilaDeTotal(codigoRaw: string, descripcionRaw: string): boolean {
  for (const texto of [codigoRaw, descripcionRaw]) {
    const t = normalizarTexto(texto)
    if (!t) continue
    if (PALABRAS_TOTAL.some((palabra) => t === palabra || t.startsWith(palabra + " "))) {
      return true
    }
  }
  return false
}

//Convierte los numeros al formato leible por excel
function parsearCantidad(valor: unknown): number {
  if (typeof valor === "number") return valor
  const texto = String(valor).trim()
  if (texto === "") return 0
  // quita puntos de miles y cambia la coma decimal por punto
  const normalizado = texto.replace(/\./g, "").replace(",", ".")
  const numero = Number(normalizado)
  return Number.isNaN(numero) ? 0 : numero
}

function parsearValorUnitarioOficial(valor: unknown): number | null {
  if (typeof valor === "number") return valor
  const texto = String(valor ?? "").trim()
  if (texto === "") return null
  const soloNumero = texto.replace(/[^0-9.,-]/g, "")
  if (soloNumero === "") return null
  const normalizado = soloNumero.replace(/\./g, "").replace(",", ".")
  const numero = Number(normalizado)
  return Number.isNaN(numero) ? null : numero
}

// Se lanza cuando alguna fila trae un código en un formato no
// reconocido -- se corta toda la importación (nada se agrega al
// presupuesto) y se muestra este mensaje con el detalle de las filas
// problemáticas, para que el ingeniero corrija el Excel y vuelva a subir.


//ACTUALMENTE NO SE MUESTRA, ENTONCES NO QUIERO QUE CAIGA SILENCIOSAMENTE
class ErrorFilasInvalidas extends Error {
  constructor(detalles: string[]) {
    super(
      `El archivo tiene ${detalles.length} fila(s) con un código que no se pudo interpretar. ` +
        `Corrige el Excel y vuelve a subirlo:\n` +
        detalles.join("\n")
    )
    this.name = "ErrorFilasInvalidas"
  }
}

type OrdenPresupuesto = {
  items: ItemPresupuesto[]
  // null = el Excel no trae la columna Modalidad (todo como antes).
  modalidades: ItemModalidadImport[] | null
}

function procesarOrdenPresupuesto(data: Record<string, unknown>[]): OrdenPresupuesto {
  const colMap = detectarColumnas(data)
  const modalidades: ItemModalidadImport[] = []
  const modalidadesInvalidas: { codigo: string; texto: string }[] = []
  const pilaPadres: { id: string; nivel: number }[] = [] // ítems abiertos, para el padreId (UUID real)
  const stackCodigos = nuevoStackNiveles() // stack de códigos de texto, para resolver el patrón B (dígitos seguidos) por contexto -- ver lib/calcular-nivel.ts
  const items: ItemPresupuesto[] = []
  const filasInvalidas: string[] = []

  data.forEach((fila, index) => {
    const codigoRaw = String(fila[colMap.codigo!] ?? "").trim()
    const descripcionRaw = String(fila[colMap.descripcion!] ?? "").trim()

    if (!codigoRaw && !descripcionRaw) return // fila completamente vacía, se ignora

    // Fila de TOTAL/SUBTOTAL -- puede venir en cualquiera de las dos
    // columnas (Código o Descripción). Se ignora en silencio, no corta
    // la importación.
    if (esFilaDeTotal(codigoRaw, descripcionRaw)) return

    // Fila sin código pero CON descripción y que no es un total
    // reconocido -- también se ignora en silencio (mismo criterio que
    // antes: sin código no hay nada que ubicar en la jerarquía).
    if (!codigoRaw) return

    // Código con decimales guardado como número: Excel muestra "3.10" pero
    // guarda 3.1 (y "5.1" puede verse "5.10"); no se adivina, se corta.
    const valorCodigo = fila[colMap.codigo!]
    if (typeof valorCodigo === "number" && !Number.isInteger(valorCodigo)) {
      const numeroFila = index + 2
      filasInvalidas.push(
        `  Fila ${numeroFila}: "${codigoRaw}" — el código está guardado como número en Excel; ponle formato de texto a la columna Código y escríbelo tal cual (por ejemplo "3.10")` +
          (descripcionRaw ? ` (${descripcionRaw})` : "")
      )
      return
    }

    const resultado = calcularNivelDesdeCodigo(codigoRaw, stackCodigos)
    if (!resultado.ok) {
      const numeroFila = index + 2 // +1 por índice 0-based, +1 por la fila de encabezado
      filasInvalidas.push(
        `  Fila ${numeroFila}: "${codigoRaw}" — ${mensajeError(resultado.razon)}` +
          (descripcionRaw ? ` (${descripcionRaw})` : "")
      )
      return
    }

    const nivel = resultado.nivel
    const id = crypto.randomUUID()
    const padreId = resolverPadreImport(pilaPadres, id, nivel)

    const unidad = colMap.unidad ? fila[colMap.unidad] : null
    const cantidadRaw = colMap.cantidad ? fila[colMap.cantidad] : null
    const cantidad =
      cantidadRaw === null || cantidadRaw === undefined || String(cantidadRaw).trim() === ""
        ? 0 // cantidad faltante -> 0, se completa manualmente después
        : parsearCantidad(cantidadRaw)

    // precioOriginal: snapshot del "Valor total" que trae el Excel --
    // no participa en ningún cálculo de la app (el valor real siempre
    // sale del APU), solo se guarda para comparar después y disparar la
    // alerta si el valor calculado se pasa del original. Si la columna
    // no existe o la celda viene vacía, queda null a propósito (no 0 --
    // 0 significaría "el original es cero", que es un dato distinto de
    // "no sabemos el original").
    //const valorTotalRaw = colMap.valorTotal ? fila[colMap.valorTotal] : null
    const valorUnitarioOficialRaw = colMap.valorUnitarioOficial ? fila[colMap.valorUnitarioOficial] : null

    // const precioOriginal = parsearValorTotalOriginal(valorTotalRaw)
    const precioOriginal = parsearValorUnitarioOficial(valorUnitarioOficialRaw)

    if (colMap.modalidad) {
      const texto = String(fila[colMap.modalidad] ?? "").trim()
      const modalidad = leerModalidad(texto)
      const numeroFila = index + 2
      if (!modalidad) {
        modalidadesInvalidas.push({ codigo: codigoRaw, texto: `  Fila ${numeroFila} (ítem ${codigoRaw}): "${texto}"` })
      } else {
        modalidades.push({
          codigo: codigoRaw,
          fila: numeroFila,
          modalidad,
          manoObraOficial: colMap.manoObraOficial ? parsearValorUnitarioOficial(fila[colMap.manoObraOficial]) : null,
          precioOficial: precioOriginal,
        })
      }
    }

    items.push({
      id,
      padreId,
      nivel,
      codigo: codigoRaw,
      descripcion: descripcionRaw,
      cantidad,
      unidad:
        unidad !== null && unidad !== undefined && String(unidad).trim() !== ""
          ? String(unidad).trim()
          : null,
      precioOriginal,
      guardado: false,
    })
  })

  if (filasInvalidas.length > 0) {
    throw new ErrorFilasInvalidas(filasInvalidas)
  }

  // Una modalidad que no se reconoce corta la importación (en los capítulos
  // la columna se ignora).
  const conHijos = idsConHijos(items)
  const codigosCapitulo = new Set(items.filter((i) => conHijos.has(i.id)).map((i) => i.codigo))
  const invalidas = modalidadesInvalidas.filter((m) => !codigosCapitulo.has(m.codigo))
  if (invalidas.length > 0) {
    throw new Error(
      `El archivo tiene ${invalidas.length} ítem(s) con una Modalidad que no se reconoce. ` +
        `Usa la lista: ${MODALIDADES.map((m) => NOMBRE_MODALIDAD[m]).join(", ")} (vacía = Administración).\n` +
        invalidas.map((m) => m.texto).join("\n")
    )
  }

  return { items, modalidades: colMap.modalidad ? modalidades : null }
}

// Busca en qué fila del Excel están los encabezados reales de columna
// (Código/Descripción/...), en vez de asumir que siempre es la fila 1.
// Necesario porque la plantilla de export ahora trae un bloque de marca
// (logo + título) arriba de la tabla -- ver exportar-plantilla.ts. Si
// no encuentra ninguna fila reconocible en las primeras filas, cae en
// la fila 0 (mismo comportamiento de siempre, compatible con archivos
// que ya se venían usando sin ningún encabezado de marca).
const MAX_FILAS_A_REVISAR_PARA_ENCABEZADO = 20

function encontrarFilaEncabezado(sheet: XLSX.WorkSheet): number {
  // OJO -- SIN blankrows:false. Con header:1, sheet_to_json por defecto
  // ya genera una entrada por cada fila (las filas en blanco quedan
  // como array vacío []), así el índice del array SÍ corresponde 1:1 a
  // la fila real del Excel. Con blankrows:false, SheetJS elimina esas
  // filas en blanco del array -- el índice deja de corresponder a la
  // fila real, y range:i más abajo termina apuntando a una fila
  // equivocada (bug real que rompió el import de la plantilla nueva,
  // que trae 4 filas en blanco entre el título y el encabezado).
  const filasCrudas = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 })
  for (let i = 0; i < Math.min(filasCrudas.length, MAX_FILAS_A_REVISAR_PARA_ENCABEZADO); i++) {
    const fila = filasCrudas[i]
    if (!Array.isArray(fila)) continue
    const normalizados = fila.map((c) => normalizarHeader(String(c ?? "")))
    const tieneCodigo = normalizados.some((h) => ALIAS_COLUMNAS.codigo.includes(h))
    const tieneDescripcion = normalizados.some((h) => ALIAS_COLUMNAS.descripcion.includes(h))
    if (tieneCodigo && tieneDescripcion) return i
  }
  return 0
}

function encontrarHojaApu(workbook: XLSX.WorkBook): string | null {
  return (
    workbook.SheetNames.find((n) => n.trim().toUpperCase() === "APU") ?? null
  )
}

// Devuelve tanto los ítems de la hoja 1 (como antes) como los bloques de
// la hoja 2 "APU" si el archivo la trae -- si no la trae, bloques queda
// vacío y todo el resto del flujo (guardar, etc.) se comporta EXACTAMENTE
// igual que antes de este cambio. La diferencia con antes: ahora se
// distingue "no tiene hoja APU" (aviso, no bloqueante -- puede ser a
// propósito) de "el archivo no se pudo leer" (error, bloqueante -- algo
// realmente falló). Antes ambos casos (y el de "no tiene hoja APU")
// quedaban en silencio total del lado del aviso: la tabla de pendientes
// salía vacía sin ninguna pista de qué pasó.
async function procesarPresupuesto(
  documentoPresupuesto: File
): Promise<{
  items: ItemPresupuesto[]
  bloquesApu: BloqueApu[]
  avisoApu: string | null
  modalidades: ItemModalidadImport[] | null
}> {
  let buffer: ArrayBuffer
  try {
    buffer = await documentoPresupuesto.arrayBuffer()
  } catch {
    throw new Error("No se pudo leer el archivo -- ¿está corrupto o se interrumpió la subida?")
  }

  let workbook: XLSX.WorkBook
  try {
    workbook = XLSX.read(buffer)
  } catch {
    throw new Error(
      "Formato no reconocido -- el archivo no parece ser un Excel válido (.xlsx/.xls). " +
        "¿Seguro que es el archivo correcto?"
    )
  }

  if (workbook.SheetNames.length === 0) {
    throw new Error("El archivo no tiene ninguna hoja -- revisa que sea el Excel correcto.")
  }

  const sheetName = workbook.SheetNames[0]
  const sheet = workbook.Sheets[sheetName]
  const filaEncabezado = encontrarFilaEncabezado(sheet)
  const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { range: filaEncabezado })
  const { items, modalidades } = procesarOrdenPresupuesto(data)

  const nombreHojaApu = encontrarHojaApu(workbook)
  if (!nombreHojaApu) {
    return {
      items: aplicarItemsGlobales(items, new Set(), false).items,
      bloquesApu: [],
      modalidades,
      avisoApu:
        `No se encontró página de APUs -- ninguna hoja de este archivo se llama "APU" ` +
        `(hojas encontradas: ${workbook.SheetNames.join(", ")}). Si el Excel debía traer ` +
        `análisis de precios, revisa que la pestaña se llame exactamente "APU". Si este ` +
        `presupuesto no trae APU a propósito, puedes ignorar este aviso.`,
    }
  }

  const { bloques, erroresEstructura, avisos } = parseApuSheet(workbook, nombreHojaApu)
  if (erroresEstructura.length > 0) {
    throw new Error(
      `La hoja "${nombreHojaApu}" tiene ${erroresEstructura.length} error(es) de estructura:\n` +
        erroresEstructura.join("\n")
    )
  }

  // Lo que se corrigió o conviene revisar, sin cortar la importación (máx. 20 líneas).
  const avisoApu =
    avisos.length > 0
      ? `La hoja "${nombreHojaApu}" tiene ${avisos.length} detalle(s) para revisar:\n` +
        avisos.slice(0, 20).join("\n") +
        (avisos.length > 20 ? `\n… y ${avisos.length - 20} más.` : "")
      : null

  // Ítems globales (GL sin bloque APU): su valor es el Valor unitario del Excel.
  const globales = aplicarItemsGlobales(items, new Set(bloques.map((b) => b.codigoItem)), true)
  if (globales.errores.length > 0) {
    throw new Error(
      `${globales.errores.length} ítem(s) global(es) sin valor: escribe su Valor unitario en la hoja del presupuesto ` +
        `o agrega su bloque en la hoja APU.\n` +
        globales.errores.join("\n")
    )
  }

  return { items: globales.items, bloquesApu: bloques, avisoApu, modalidades }
}

// ---------------------------------------------------------------------------
// Estilos reutilizables para la exportación a Excel
// ---------------------------------------------------------------------------

const ESTILO_ENCABEZADO = {
  font: { bold: true, color: { argb: "FFFFFFFF" }, size: 11 },
  fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF1F4E78" } },
  alignment: { vertical: "middle" as const, horizontal: "center" as const, wrapText: true },
}

const ESTILO_TITULO_APU = {
  font: { bold: true, size: 11, color: { argb: "FFFFFFFF" } },
  fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF2E75B6" } },
  alignment: { vertical: "middle" as const, wrapText: true },
}

const ESTILO_SUBENCABEZADO = {
  font: { bold: true, size: 10 },
  fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFD9E2F3" } },
  alignment: { vertical: "middle" as const, horizontal: "center" as const, wrapText: true },
}

const ESTILO_TOTAL = {
  font: { bold: true, size: 10 },
  fill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF2F2F2" } },
}

const BORDE_FINO = {
  top: { style: "thin" as const, color: { argb: "FFD9D9D9" } },
  left: { style: "thin" as const, color: { argb: "FFD9D9D9" } },
  bottom: { style: "thin" as const, color: { argb: "FFD9D9D9" } },
  right: { style: "thin" as const, color: { argb: "FFD9D9D9" } },
}

const FORMATO_MONEDA = '$ #,##0;[Red]-$ #,##0'

// Antes era un único "#,##0.000" -- forzaba 3 decimales siempre, y en un
// Excel en español (coma decimal) un 1 se veía como "1,000", que se lee
// como mil. Ahora: enteros sin decimales; con decimales, mínimo 2 y hasta
// 6 (rendimientos tipo 0,0152 se ven completos). "#,##0.###" solo no
// sirve: deja la coma colgando en los enteros ("1,").
const FORMATO_CANTIDAD_ENTERA = "#,##0"
const FORMATO_CANTIDAD_DECIMAL = "#,##0.00####"

function formatoCantidadExcel(valor: unknown): string {
  return typeof valor === "number" && !Number.isInteger(valor)
    ? FORMATO_CANTIDAD_DECIMAL
    : FORMATO_CANTIDAD_ENTERA
}

// ---------------------------------------------------------------------------
// Ruta: /presupuestos
// ---------------------------------------------------------------------------

// Suma los resultados de reutilizar_decisiones_items de cada tanda.
function sumarReutilizados(a: ResultadoReutilizarItems, b: ResultadoReutilizarItems): ResultadoReutilizarItems {
  return {
    resueltas: a.resueltas + b.resueltas,
    solicitudes: a.solicitudes + b.solicitudes,
    rechazadas: a.rechazadas + b.rechazadas,
    lineasAMano: a.lineasAMano + b.lineasAMano,
    lineasAManoRepetidas: a.lineasAManoRepetidas + b.lineasAManoRepetidas,
    divisiones: a.divisiones + b.divisiones,
    divisionesPerdidas: a.divisionesPerdidas + b.divisionesPerdidas,
    moModalidad: a.moModalidad + b.moModalidad,
    modalidades: a.modalidades + b.modalidades,
    erroresModalidades: [...a.erroresModalidades, ...b.erroresModalidades],
    solicitudesCerradas: a.solicitudesCerradas + b.solicitudesCerradas,
  }
}

// useSearchParams pide un <Suspense> alrededor (si no, el build falla al
// prerenderizar la ruta), igual que en admin-insumos.
export default function Presupuestos() {
  return (
    <Suspense fallback={null}>
      <PresupuestosConParametros />
    </Suspense>
  )
}

// Lo que piden los enlaces de otras pantallas (?item=, ?apu=1, ?revisar=1,
// ?convertir=, ?conversion=1). Se lee con useSearchParams y no con
// window.location: al llegar con router.push (Mis pendientes, campanita,
// detalle de una requisición) la página se dibuja antes de que cambie la
// dirección del navegador, y window.location todavía decía la pantalla anterior.
function PresupuestosConParametros() {
  // key: al cambiar de proyecto la página empieza de cero (presupuesto,
  // versiones, diálogos y avisos), sin limpiar el estado a mano.
  const { proyecto } = useProyectoActual()
  const parametros = useSearchParams()
  return <PresupuestoDeProyecto key={proyecto?.id ?? "ninguno"} parametros={parametros} />
}

function PresupuestoDeProyecto({ parametros }: { parametros: URLSearchParams | ReadonlyURLSearchParams }) {
  // El proyecto se elige en /inicio (landing) o en la barra de arriba; acá solo se lee.
  const { proyecto: proyectoActual } = useProyectoActual()
  const proyectoId = proyectoActual?.id ?? null
  const [presupuestoDbId, setPresupuestoDbId] = useState<string | null>(null)
  const [presupuesto, setPresupuesto] = useState<ItemPresupuesto[]>([])
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // El error se muestra arriba: si aparece con la página bajada (p. ej. al
  // guardar), se lleva a la vista.
  const errorRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [error])
  // Aviso NO bloqueante para problemas de lectura del Excel que no
  // deberían impedir seguir (ej. no encontró la hoja "APU" -- puede ser
  // a propósito, un presupuesto sin análisis de precios es válido). Se
  // muestra en ámbar, separado de `error` (rojo, bloqueante). Antes
  // este caso quedaba en silencio total: la tabla de pendientes salía
  // vacía sin ninguna pista de por qué.
  const [avisoImportApu, setAvisoImportApu] = useState<string | null>(null)
  const [itemApuAbierto, setItemApuAbierto] = useState<ItemPresupuesto | null>(null)
  // ?conversion=1: viene de Mis pendientes ("Conversión de unidad pendiente",
  // 20270101005400): se listan las líneas sin conversión con su ítem para abrir el APU.
  const [conversionPedida] = useState<boolean>(() =>
    parametros.get("conversion") === "1"
  )
  const [conversionesPendientes, setConversionesPendientes] = useState<LineaConversionPendiente[] | null>(null)
  const [itemResaltadoId, setItemResaltadoId] = useState<string | null>(null)
  // ?item=<código>: viene del detalle de una requisición (Aprobación, Registro):
  // al cargar el presupuesto se va a ese ítem y se resalta. Se lee una vez de la
  // URL (ver PresupuestosConParametros).
  const [itemPedidoCodigo] = useState<string | null>(() =>
    parametros.get("item")
  )
  const itemPedidoHecho = useRef(false)
  // ?apu=1 junto con ?item=: además de ir al ítem, abre su APU (avisos de
  // insumo nuevo aprobado o rechazado, vía /presupuestos/ir).
  const [apuPedido] = useState<boolean>(() =>
    parametros.get("apu") === "1"
  )
  // ?revisar=1: viene del aviso "Insumo aprobado: falta la conversión" (campanita
  // y Mis pendientes): al cargar el presupuesto se abre Revisar pendientes.
  const [revisarPedido] = useState<boolean>(() =>
    parametros.get("revisar") === "1"
  )
  const revisarPedidoHecho = useRef(false)
  // ?convertir=<insumo>: el pendiente es de UN insumo (Mis pendientes, "Insumo
  // aprobado: falta la conversión"): la revisión muestra solo su tarjeta.
  const [convertirPedido] = useState<string | null>(() =>
    parametros.get("convertir")
  )
  const [soloConvertirInsumo, setSoloConvertirInsumo] = useState<string | null>(null)
  // Controla el pliegue del árbol de navegación (PresupuestoTree) desde
  // acá -- así el <aside> que lo envuelve puede achicar su propio ancho
  // cuando se pliega, y el <main> de al lado (flex-1, contenedor
  // SEPARADO, nunca el mismo que el árbol) recupera ese espacio solo.
  const [arbolPlegado, setArbolPlegado] = useState(false)
  const [dialogoAgregarAbierto, setDialogoAgregarAbierto] = useState(false)
  const [exportando, setExportando] = useState(false)

  const [presupuestoExistente, setPresupuestoExistente] = useState<PresupuestoExistente | null>(
    null
  )
  // Con proyecto, la página arranca consultando su presupuesto.
  const [cargandoExistente, setCargandoExistente] = useState(proyectoId !== null)
  // Otro import de este presupuesto sigue vivo (otra pestaña u otro usuario),
  // o uno abandonado todavía no cumple los 2 minutos para descartarse.
  const [importAjenoEnCurso, setImportAjenoEnCurso] = useState(false)
  // Latido del import que corre en ESTA página (ver latidoImportPresupuesto).
  // Vive con el ciclo del import, no con el componente: navegar dentro de la
  // app no detiene el import, así que el latido tampoco debe detenerse.
  const latidoImportRef = useRef<ReturnType<typeof setInterval> | null>(null)
  // Presupuesto con un import a medias desde ESTA página (lo guardado no
  // terminó). Si la pestaña se cierra o recarga, se avisa a la base para que
  // al volver se descarte enseguida (ver el efecto de pagehide).
  const importAMediasRef = useRef<string | null>(null)
  // Modalidades leídas del Excel que se aplican cuando el import termina de
  // guardarse (lib/modalidades.ts, 20270101003900).
  const modalidadesPendientesRef = useRef<FilaModalidad[] | null>(null)
  // Segundos que faltan para descartar un import a medias de otra pestaña
  // (o de una que se cerró sin poder avisar). Null = no hay ninguno.
  const [segundosImportAjeno, setSegundosImportAjeno] = useState<number | null>(null)
  const [cargandoPresupuesto, setCargandoPresupuesto] = useState(false)


  // Sin presupuesto en la base no hay versiones (se deriva; no se limpia en un efecto).
  const [versionesCargadas, setVersiones] = useState<VersionPresupuesto[]>([])
  const [viendoVersionActual, setViendoVersionActual] = useState(true)
  // Sin la acción editar_presupuestos (p. ej. Compras) la página es de solo
  // lectura: sin subir Excel, agregar, editar, versiones ni borrar. Mientras no
  // se sabe, también (no se muestra algo que después desaparece).
  const [puedeEditar, setPuedeEditar] = useState(false)
  useEffect(() => {
    puedeEditarPresupuestos()
      .then(setPuedeEditar)
      .catch(() => setPuedeEditar(false))
  }, [])
  const editable = puedeEditar && viendoVersionActual
  const [dialogoDesperdicioAbierto, setDialogoDesperdicioAbierto] = useState(false)
  const [dialogoModalidadesAbierto, setDialogoModalidadesAbierto] = useState(false)
  const [versionViendoIdEstado, setVersionViendoId] = useState<string | null>(null)
  const versiones = presupuestoDbId ? versionesCargadas : []
  const versionViendoId = presupuestoDbId ? versionViendoIdEstado : null
  const [creandoVersion, setCreandoVersion] = useState(false)
  const [nombreNuevaVersion, setNombreNuevaVersion] = useState("")
  const [estadoPresupuesto, setEstadoPresupuesto] = useState<
    "Borrador" | "En ejecucion" | "Con movimientos"
  >("Borrador")


  const [itemsPendientesDeVersion, setItemsPendientesDeVersion] = useState<
    ItemPresupuesto[] | null
  >(null)
  const [nombreVersionDesdeImport, setNombreVersionDesdeImport] = useState("")
  const [versionPendienteDesdeImport, setVersionPendienteDesdeImport] = useState<{
    nombre: string
  } | null>(null)
  // Bloques de la hoja APU que vinieron junto con itemsPendientesDeVersion
  // -- se guardan aparte porque el flujo de "nombre de versión" es un paso
  // intermedio antes de arrancar el flujo de recomendaciones de APU.
  const [bloquesApuPendientesDeVersion, setBloquesApuPendientesDeVersion] = useState<BloqueApu[]>(
    []
  )
  // Qué cambia frente a la versión vigente (lib/comparar-version.ts), antes de
  // crear la versión nueva. "cargando" mientras llegan los datos de la base.
  const [comparacionVersion, setComparacionVersion] = useState<
    ResultadoComparacion | "cargando" | { error: string } | null
  >(null)

  const [guardandoImportApu, setGuardandoImportApu] = useState(false)

  const [progresoImport, setProgresoImport] = useState<{ procesados: number; total: number } | null>(
    null
  )

  const [estadosApu, setEstadosApu] = useState<Record<string, EstadoApuItem>>({})
  const [motivosRechazo, setMotivosRechazo] = useState<Record<string, MotivoRechazoPorItem[]>>({})
  // Ítems cuyo APU guardado tiene más o menos líneas que el Excel oficial
  // (solo aviso, no bloquea).
  const [diferenciasLineas, setDiferenciasLineas] = useState<Record<string, DiferenciaLineasApu>>({})
  const [dialogoRevisionAbierto, setDialogoRevisionAbierto] = useState(false)
  const [itemIdsParaRevisar, setItemIdsParaRevisar] = useState<string[]>([])
  const [modoGeneralRevision, setModoGeneralRevision] = useState(false)
  // Ítems con al menos una línea de transporte sin precio -- separado de
  // estadosApu (que ya los cuenta como "pendiente" para el color de la
  // fila) porque el banner y el botón de "Revisar" de transporte son
  // específicos: hay que poder abrir el diálogo directo en la pestaña
  // "Transporte", no en la de Insumos.
  const [itemIdsTransportePendiente, setItemIdsTransportePendiente] = useState<string[]>([])
  // Qué pestaña debe abrir el diálogo la próxima vez -- por defecto
  // Insumos (mismo comportamiento de siempre), pero el banner de
  // transporte lo cambia a "transporte" antes de abrir.
  const [tabInicialRevision, setTabInicialRevision] = useState<"insumos" | "mano_obra" | "equipo" | "transporte">(
    "insumos"
  )

  async function refrescarEstadosApu(idsAConsultar: string[]) {
    if (idsAConsultar.length === 0) return
    try {
      const [{ estados, motivosRechazo: motivos, diferenciasLineas: diferencias }, idsTransporte] = await Promise.all([
        obtenerEstadoApuPorItem(idsAConsultar),
        obtenerItemsConTransportePendiente(idsAConsultar),
      ])
      // OJO con el orden: antes esto borraba la clave y la volvía a
      // agregar (delete + spread) -- en JS eso mueve la clave al FINAL
      // del objeto aunque el valor no haya cambiado. Como
      // idsConAlgoPendiente sale de Object.entries(estadosApu), cada vez
      // que se resolvía algo en el diálogo (que refresca TODOS los ids
      // que está mostrando, no solo el que cambió) esto reordenaba todo
      // -- se sentía como que la lista "saltaba" mientras se trabajaba
      // en ella. Ahora se actualiza el valor en el lugar (sin borrar
      // primero) para los que siguen -- en JS eso SÍ conserva la
      // posición original. Solo las claves genuinamente NUEVAS quedan
      // al final, que es justo lo que se quería.
      setEstadosApu((prev) => {
        const nuevo = { ...prev }
        for (const id of idsAConsultar) {
          if (id in estados) nuevo[id] = estados[id]
          else delete nuevo[id] // ya no tiene nada pendiente/rechazado -- se saca de verdad
        }
        return nuevo
      })
      setMotivosRechazo((prev) => {
        const nuevo = { ...prev }
        for (const id of idsAConsultar) {
          if (id in motivos) nuevo[id] = motivos[id]
          else delete nuevo[id]
        }
        return nuevo
      })
      setDiferenciasLineas((prev) => {
        const nuevo = { ...prev }
        for (const id of idsAConsultar) {
          if (id in diferencias) nuevo[id] = diferencias[id]
          else delete nuevo[id]
        }
        return nuevo
      })
      // Mismo criterio de "actualizar en el lugar" que arriba -- se
      // reconstruye solo la porción correspondiente a idsAConsultar, sin
      // tocar el resto de la lista (que puede venir de otra tanda).
      setItemIdsTransportePendiente((prev) => {
        const consultados = new Set(idsAConsultar)
        const conservados = prev.filter((id) => !consultados.has(id))
        return [...conservados, ...idsTransporte]
      })
    } catch (e) {
      console.error("No se pudo cargar el estado de APU de los ítems:", e)
    }
  }


  //Se encarga de que la actualizacion sea en tiempo real, no cuando
  // se recarga la pagina
  async function refrescarValores(idsAConsultar: string[]) {
    if (idsAConsultar.length === 0) return
    try {
      const valores = await obtenerValoresItems(idsAConsultar)
      setPresupuesto((prev) =>
        prev.map((item) => {
          const nuevo = valores[item.id]
          if (!nuevo) return item
          return { ...item, valorUnitario: nuevo.valorUnitario, valorTotal: nuevo.valorTotal, apuId: nuevo.apuId }
        })
      )
    } catch (e) {
      console.error("No se pudieron cargar los valores actualizados:", e)
    }
  }

  // Se llama junto a refrescarEstadosApu en los dos lugares donde el
  // diálogo de revisión avisa que algo cambió (onCambio, y al cerrar) --
  // ver la nota de arriba, colores y precio son dos consultas separadas
  // a propósito (una es liviana, la otra no hace falta pedirla tan
  // seguido), pero SIEMPRE deben refrescarse juntas para no repetir este
  // mismo bug.
  async function refrescarEstadosYValores(idsAConsultar: string[]) {
    await Promise.all([refrescarEstadosApu(idsAConsultar), refrescarValores(idsAConsultar)])
  }

  // Se cambió la modalidad de un ítem (Revisar pendientes o editor de APU):
  // la etiqueta de la tabla y su valor (el APU cambió en la base).
  async function alCambiarModalidad(codigo: string, modalidad: Modalidad) {
    const ids = presupuesto.filter((i) => i.codigo === codigo).map((i) => i.id)
    setPresupuesto((prev) => prev.map((i) => (i.codigo === codigo ? { ...i, modalidad } : i)))
    if (ids.length > 0) await refrescarEstadosYValores(ids)
  }

  // Ítems con algo sin terminar en TODO el presupuesto actual (no solo
  // el último import) -- alimenta el banner de "N pendientes -- Revisar"
  // y el botón de reabrir el diálogo sobre todo lo que falte.
  const idsConAlgoPendiente = Object.entries(estadosApu)
    .filter(([, estado]) => estado !== "listo")
    .map(([id]) => id)

  const idsConPendientes = Object.entries(estadosApu)
    .filter(([, estado]) => estado === "pendiente")
    .map(([id]) => id)
  const idsConRechazados = Object.entries(estadosApu)
    .filter(([, estado]) => estado === "rechazado")
    .map(([id]) => id)


  const conHijosPresupuesto = idsConHijos(presupuesto)
  const cantidadSinApu = presupuesto.filter((item) => itemSinApu(item, conHijosPresupuesto)).length
  // Cuántos ítems y cuánto vale cada modalidad (solo ítems hoja); null si
  // ningún ítem tiene modalidad.
  const resumenModalidades = (() => {
    if (!presupuesto.some((i) => i.modalidad)) return null
    const porModalidad = new Map<Modalidad | "sin", { n: number; valor: number }>()
    for (const i of presupuesto) {
      if (conHijosPresupuesto.has(i.id)) continue
      const clave = i.modalidad ?? "sin"
      const acc = porModalidad.get(clave) ?? { n: 0, valor: 0 }
      acc.n++
      acc.valor += Number(i.valorTotal ?? 0)
      porModalidad.set(clave, acc)
    }
    return [...MODALIDADES, "sin" as const]
      .filter((m) => porModalidad.has(m))
      .map((m) => ({ nombre: m === "sin" ? "Sin modalidad" : NOMBRE_MODALIDAD[m], ...porModalidad.get(m)! }))
  })()
  const idsConSobrecosto = presupuesto
    .filter((item) => excedePresupuestoOriginal(item.valorUnitario, item.precioOriginal))
    .map((item) => item.id)
  // Mientras el diálogo esté abierto en modo general, su lista de ítems
  // sigue a `idsConAlgoPendiente` (se deriva en el render) -- así, si una
  // tanda que sigue procesando en el fondo deja algo nuevo pendiente,
  // aparece solo en el diálogo que ya está abierto, sin que el usuario
  // tenga que cerrarlo y volver a abrirlo. El diálogo mismo (ver
  // revision-apu-dialog.tsx) NO resetea las elecciones ya hechas cuando
  // esto pasa -- solo cuando se abre de nuevo desde cero.
  const idsDialogoRevision = dialogoRevisionAbierto && modoGeneralRevision ? idsConAlgoPendiente : itemIdsParaRevisar

  function handleAbrirRevisionGeneral() {
    setModoGeneralRevision(true)
    setItemIdsParaRevisar(idsConAlgoPendiente)
    setTabInicialRevision("insumos")
    setDialogoRevisionAbierto(true)
  }

  function handleAbrirRevisionDeItem(itemId: string) {
    setModoGeneralRevision(false)
    setItemIdsParaRevisar([itemId])
    setTabInicialRevision("insumos")
    setDialogoRevisionAbierto(true)
  }

  // Banner de transporte -- abre el mismo diálogo, pero directo en la
  // pestaña "Transporte" y acotado a los ítems que de verdad tienen algo
  // pendiente de transporte (no todos los que tienen CUALQUIER pendiente).
  function handleAbrirRevisionTransporte() {
    setModoGeneralRevision(false)
    setItemIdsParaRevisar(itemIdsTransportePendiente)
    setTabInicialRevision("transporte")
    setDialogoRevisionAbierto(true)
  }

  // Cada Guardar del diálogo ya refrescó sus ítems (onCambio): al cerrar
  // no hace falta volver a consultar todo el presupuesto.
  function handleCerrarDialogoRevision() {
    setDialogoRevisionAbierto(false)
    setSoloConvertirInsumo(null)
  }

  useEffect(() => {
    if (!presupuestoDbId) return
    listarVersiones(presupuestoDbId)
      .then((lista: VersionPresupuesto[]) => {
        setVersiones(lista)
        setVersionViendoId(lista.find((v: VersionPresupuesto) => v.esActual)?.id ?? null)
      })
      .catch((e) => console.error("No se pudieron cargar las versiones:", e))
  }, [presupuestoDbId])

  async function handleVerVersion(versionId: string) {
    setCargandoPresupuesto(true)
    setError(null)
    try {
      const { items, estados, motivosRechazo: motivos, diferenciasLineas: diferencias, itemIdsTransportePendiente: transportePendiente } =
        await cargarVersionConEstadoApu(versionId)
      setPresupuesto(items)
      setEstadosApu(estados)
      setMotivosRechazo(motivos)
      setDiferenciasLineas(diferencias)
      setItemIdsTransportePendiente(transportePendiente)
      setVersionViendoId(versionId)
      setViendoVersionActual(versiones.find((v: VersionPresupuesto) => v.id === versionId)?.esActual ?? false)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar esa versión.")
    } finally {
      setCargandoPresupuesto(false)
    }
  }

  async function handleVolverAVersionActual() {
    if (!presupuestoDbId) return
    setCargandoPresupuesto(true)
    setError(null)
    try {
      const { items, estados, motivosRechazo: motivos, diferenciasLineas: diferencias, itemIdsTransportePendiente: transportePendiente } =
        await cargarItemsConEstadoApu(presupuestoDbId)
      setPresupuesto(items)
      setEstadosApu(estados)
      setMotivosRechazo(motivos)
      setDiferenciasLineas(diferencias)
      setItemIdsTransportePendiente(transportePendiente)
      setVersionViendoId(versiones.find((v: VersionPresupuesto) => v.esActual)?.id ?? null)
      setViendoVersionActual(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar la versión actual.")
    } finally {
      setCargandoPresupuesto(false)
    }
  }


  async function handleCrearNuevaVersion() {
    if (!presupuestoDbId || !nombreNuevaVersion.trim()) return
    setCreandoVersion(true)
    setError(null)
    try {
      // crear_nueva_version copia también lo que falta por revisar y las
      // solicitudes pendientes pasan a la versión nueva (20270101005400).
      const nueva = await crearNuevaVersion(presupuestoDbId, nombreNuevaVersion.trim())
      const [{ items, estados, motivosRechazo: motivos, diferenciasLineas: diferencias, itemIdsTransportePendiente: transportePendiente }, listaVersiones] =
        await Promise.all([cargarItemsConEstadoApu(presupuestoDbId), listarVersiones(presupuestoDbId)])
      setPresupuesto(items)
      setEstadosApu(estados)
      setMotivosRechazo(motivos)
      setDiferenciasLineas(diferencias)
      setItemIdsTransportePendiente(transportePendiente)
      setVersiones(listaVersiones)
      setVersionViendoId(nueva.id)
      setViendoVersionActual(true)
      setNombreNuevaVersion("")
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear la nueva versión.")
    } finally {
      setCreandoVersion(false)
    }
  }

  async function handleCambiarEstado(nuevoEstado: "Borrador" | "En ejecucion" | "Con movimientos") {
    if (!presupuestoDbId) return
    setEstadoPresupuesto(nuevoEstado) // optimista -- se revierte si falla
    try {
      await actualizarEstadoPresupuesto(presupuestoDbId, nuevoEstado)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar el estado.")
    }
  }

  // Al elegir proyecto, se resuelve su ÚNICO presupuesto (o null) -- ya
  // no hay lista que traer ni "aviso descartado" que rastrear.
  // La página se monta de nuevo al cambiar de proyecto (key), así que todo
  // empieza vacío y cargandoExistente ya arranca en true.
  useEffect(() => {
    if (!proyectoId) return

    let cancelado = false
    let reintento: ReturnType<typeof setTimeout> | null = null

    // Un import que quedó a medias (alguien salió de la página) se descarta
    // antes de mostrar el presupuesto. Si otro import sigue vivo, se vuelve a
    // revisar cuando venza su plazo, hasta que termine o se descarte.
    async function revisarImport(existente: PresupuestoExistente, primeraVez: boolean) {
      // La revisión es limpieza: si Supabase falla (p. ej. un 504 pasajero),
      // se reintenta una vez y, si vuelve a fallar, el presupuesto se abre igual.
      let r: ResultadoImportAbandonado
      try {
        r = await descartarImportAbandonado(existente.id).catch(() => descartarImportAbandonado(existente.id))
      } catch (e) {
        console.error("No se pudo revisar el import:", e)
        if (cancelado) return
        if (primeraVez) await handleContinuarPresupuesto(existente)
        return
      }
      if (cancelado) return
      if (r.estado === "descartado") {
        setAvisoImportApu(
          `El import de "${r.version}" quedó a medias porque se salió de la página antes de terminar, ` +
            `y se eliminó. Sube el archivo de nuevo.`
        )
        // Lo que se alcanzó a mostrar del import a medias (pendientes,
        // sobrecosto, líneas, transporte) ya no existe.
        setEstadosApu({})
        setMotivosRechazo({})
        setDiferenciasLineas({})
        setItemIdsTransportePendiente([])
        setImportAjenoEnCurso(false)
        setSegundosImportAjeno(null)
        if (r.presupuestoBorrado) {
          setPresupuestoExistente(null)
          setPresupuesto([])
          setPresupuestoDbId(null)
          return
        }
      }
      setImportAjenoEnCurso(r.estado === "en_curso")
      if (r.estado === "en_curso") {
        // Mientras tanto NO se abre el presupuesto: lo que hay es la versión a
        // medias, con avisos de pendientes que no corresponden. Se abre cuando
        // el import termine o se descarte.
        setSegundosImportAjeno(r.segundos)
        reintento = setTimeout(() => {
          revisarImport(existente, false).catch((e) => console.error("No se pudo revisar el import:", e))
        }, (r.segundos + 2) * 1000)
        return
      }
      setSegundosImportAjeno(null)
      await handleContinuarPresupuesto(existente)
    }

    verPresupuestoDeProyecto(proyectoId)
      .then(async (existente) => {
        if (cancelado) return
        setPresupuestoExistente(existente)
        if (existente) await revisarImport(existente, true)
      })
      .catch((e) => console.error("No se pudo consultar el presupuesto existente:", e))
      .finally(() => setCargandoExistente(false))

    return () => {
      cancelado = true
      if (reintento) clearTimeout(reintento)
    }
  }, [proyectoId])

  // Mientras corre un import, salir de la página lo deja a medias y se
  // descarta (ver revisarImport): el navegador pregunta antes de cerrar o
  // recargar. Navegar dentro de la app no lo detiene.
  useEffect(() => {
    if (!guardandoImportApu) return
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", avisar)
    return () => window.removeEventListener("beforeunload", avisar)
  }, [guardandoImportApu])

  // Si la pestaña se cierra o recarga con un import a medias, se avisa a la
  // base (keepalive: el envío sobrevive al cierre) para que al volver se
  // descarte enseguida y no haya que esperar el plazo de 2 minutos.
  useEffect(() => {
    const alSalir = () => {
      const id = importAMediasRef.current
      if (!id) return
      fetch("/presupuestos/import-abandonado", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presupuestoId: id }),
        keepalive: true,
      }).catch(() => {})
    }
    window.addEventListener("pagehide", alSalir)
    return () => window.removeEventListener("pagehide", alSalir)
  }, [])

  // Cuenta regresiva del aviso de import a medias (solo visual; la
  // revisión real la hace revisarImport cuando vence el plazo).
  useEffect(() => {
    if (segundosImportAjeno === null || segundosImportAjeno <= 0) return
    const t = setTimeout(() => setSegundosImportAjeno((s) => (s === null ? null : Math.max(0, s - 1))), 1000)
    return () => clearTimeout(t)
  }, [segundosImportAjeno])

  async function handleContinuarPresupuesto(existente: PresupuestoExistente) {
    setCargandoPresupuesto(true)
    setError(null)
    try {
      const { items, estados, motivosRechazo: motivos, diferenciasLineas: diferencias, itemIdsTransportePendiente: transportePendiente } =
        await cargarItemsConEstadoApu(existente.id)
      setPresupuesto(items)
      setEstadosApu(estados)
      setMotivosRechazo(motivos)
      setDiferenciasLineas(diferencias)
      setItemIdsTransportePendiente(transportePendiente)
      setPresupuestoDbId(existente.id)
      setViendoVersionActual(true)
      if (
        existente.estado === "Borrador" ||
        existente.estado === "En ejecucion" ||
        existente.estado === "Con movimientos"
      ) {
        setEstadoPresupuesto(existente.estado)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cargar el presupuesto.")
    } finally {
      setCargandoPresupuesto(false)
    }
  }

  // -------------------------------------------------------------------
  // Matching + guardado ahora es UNA sola llamada de servidor
  // (matchearYGuardarImportApu) -- antes eran dos pasos separados, y el
  // segundo mandaba los candidatos de matching de vuelta al servidor
  // dentro del body, lo que con presupuestos grandes (700+ ítems) pasaba
  // el límite de 1 MB de los Server Actions de Next.js ("Body exceeded
  // 1 MB limit") y tronaba a mitad de guardado. Ver la nota larga en
  // actions.ts.
  //
  // Los ítems NO se aplican al estado (`setPresupuesto`) hasta que todo
  // el proceso termine -- por eso la tabla no se ve hasta que está listo
  // (ver el spinner condicionado a guardandoImportApu en el render). Si
  // algo falla ANTES de terminar de guardar (validación de códigos), ahí
  // sí se aplican para no perder el progreso.
  // -------------------------------------------------------------------
  const [bloquesParaReintentar, setBloquesParaReintentar] = useState<BloqueApu[] | null>(null)

  // versionNueva: el import va a una versión NUEVA del presupuesto existente.
  // Se pasa explícito (no se lee del estado): handleConfirmarNombreVersion
  // hace setVersionPendienteDesdeImport y llama esto en el mismo evento, y el
  // guardado veía el estado viejo (null) -- los ítems caían en la versión
  // actual, mezclados con los que ya tenía y con códigos repetidos.
  async function iniciarFlujoApu(
    items: ItemPresupuesto[],
    bloques: BloqueApu[],
    modo: "append" | "replace",
    versionNueva?: VersionNuevaImport
  ) {
    // Se puede llamar más de una vez (el import la vuelve a llamar si falla):
    // en "append" no agrega dos veces el mismo ítem.
    const aplicarItemsAlPresupuesto = () => {
      if (modo === "append")
        setPresupuesto((prev) => {
          const yaEstan = new Set(prev.map((i) => i.id))
          return [...prev, ...items.filter((i) => !yaEstan.has(i.id))]
        })
      else setPresupuesto(items)
    }

    if (bloques.length === 0) {
      aplicarItemsAlPresupuesto()
      return
    }

    // Validar ANTES de guardar: el código de cada bloque de la hoja APU
    // debe existir EXACTO en la hoja PRESUPUESTO.
    const codigosPresupuesto = new Set(items.map((i) => i.codigo))
    const codigosSinMatch = bloques
      .map((b) => b.codigoItem)
      .filter((codigo) => !codigosPresupuesto.has(codigo))

    if (codigosSinMatch.length > 0) {
      setError(
        `La hoja APU trae código(s) que no existen tal cual en la hoja PRESUPUESTO: ` +
          `${codigosSinMatch.join(", ")}. Revisa que el Código sea IDÉNTICO en las dos hojas ` +
          `(ej. "1.1" en una hoja y "1.01" en la otra NO son el mismo código).`
      )
      aplicarItemsAlPresupuesto()
      return
    }

    await guardarPresupuestoConApu(items, bloques, aplicarItemsAlPresupuesto, versionNueva)
  }

  async function guardarPresupuestoConApu(
    items: ItemPresupuesto[],
    bloques: BloqueApu[],
    aplicarItemsAlPresupuesto: () => void,
    versionNueva?: VersionNuevaImport
  ) {
    setGuardandoImportApu(true)
    setError(null)
    setBloquesParaReintentar(null)
    setProgresoImport(null)

    const TAMANO_TANDA = 40 // ítems (bloques) por tanda -- balance entre
    // "se actualiza seguido" y "no demasiadas llamadas al servidor"

    try {
      const idPresupuesto = await handleGuardar(items, versionNueva) // items directo -- ver nota en handleGuardar sobre el timing de React
      if (!idPresupuesto) throw new Error("No se pudo guardar el presupuesto.")

      // Versión nueva: lo pendiente de la versión anterior ya no aplica. Sin
      // esto, "Revisar pendientes" mezclaba los ítems de las dos versiones y
      // resolverlos editaba la anterior, que debe quedar congelada.
      if (versionNueva) {
        setEstadosApu({})
        setMotivosRechazo({})
        setDiferenciasLineas({})
        setItemIdsTransportePendiente([])
      }

      // Desde aquí hay datos en la base: si la página se cierra antes de
      // terminar, el latido se detiene y el import se descarta al volver.
      await latidoImportPresupuesto(idPresupuesto, true)
      importAMediasRef.current = idPresupuesto
      if (latidoImportRef.current) clearInterval(latidoImportRef.current)
      latidoImportRef.current = setInterval(() => {
        latidoImportPresupuesto(idPresupuesto, true).catch((e) => console.error("Latido del import:", e))
      }, 10_000)

      // Se aplican los ítems al estado DE UNA (ya no se espera a que
      // termine todo el matching) -- la tabla se ve desde ya, sin
      // colores todavía, y se van pintando tanda por tanda. Así se
      // puede empezar a revisar lo que ya está listo mientras el resto
      // sigue procesando en el fondo -- ya no hay que esperar los 715
      // ítems de una sola vez.
      aplicarItemsAlPresupuesto()
      // Ya están en la base: marcarlos como guardados en la tabla. Si no,
      // "Reintentar" los volvía a insertar (llave duplicada) y no seguía.
      const idsGuardados = new Set(items.map((i) => i.id))
      setPresupuesto((prev) => prev.map((i) => (idsGuardados.has(i.id) && !i.guardado ? { ...i, guardado: true } : i)))

      const idPorCodigo = Object.fromEntries(items.map((i) => [i.codigo, i.id]))
      const loteImportId = crypto.randomUUID()

      for (let i = 0; i < bloques.length; i += TAMANO_TANDA) {
        const tanda = bloques.slice(i, i + TAMANO_TANDA)
        const idPorCodigoTanda = Object.fromEntries(
          tanda.map((b) => [b.codigoItem, idPorCodigo[b.codigoItem]])
        )

        try {
          await matchearYGuardarImportApu(loteImportId, idPorCodigoTanda, tanda)
        } catch (e) {
          // se guarda lo que ya se alcanzó a procesar (tandas
          // anteriores) -- el reintento solo repite lo que falta, no
          // todo desde cero.
          const bloquesRestantes = bloques.slice(i)
          setBloquesParaReintentar(bloquesRestantes)
          throw e
        }

        // Latido también por tanda: en una pestaña en segundo plano el
        // navegador espacia los temporizadores (hasta 1 por minuto) y el
        // setInterval solo podría pasar el plazo; las tandas siguen al ritmo
        // de la red.
        latidoImportPresupuesto(idPresupuesto, true).catch((e) => console.error("Latido del import:", e))
        const idsTanda = tanda.map((b) => idPorCodigo[b.codigoItem])
        await refrescarEstadosApu(idsTanda)
        setProgresoImport({ procesados: Math.min(i + TAMANO_TANDA, bloques.length), total: bloques.length })
      }

      // ya no se abre el diálogo de revisión automático al final -- con
      // el procesamiento por tandas, "el final" ya no es un solo
      // momento. El banner de "N pendientes -- Revisar" (que ya existe,
      // reactivo a estadosApu) aparece solo apenas la primera tanda deje
      // algo pendiente, y se puede usar en cualquier momento, incluso
      // con tandas todavía procesando de fondo.

      // recargar de la base al final -- trae valorUnitario/valorTotal
      // recalculados que el estado local no tiene (más simple y
      // confiable que reconstruirlos a mano tanda por tanda).
      if (latidoImportRef.current) clearInterval(latidoImportRef.current)
      latidoImportRef.current = null
      await latidoImportPresupuesto(idPresupuesto, false)
      importAMediasRef.current = null

      // Versión nueva: lo decidido en la versión anterior se conserva (líneas
      // resueltas con la cantidad nueva, solicitudes pendientes, rechazos,
      // desperdicio y modalidades). La anterior queda congelada.
      if (versionNueva) {
        const r = await reutilizarDecisionesVersionAnterior(idPresupuesto)
        const partes = [
          `${r.resueltas.toLocaleString("es-CO")} línea(s) ya resueltas se conservaron con la cantidad nueva`,
          `${r.solicitudes.toLocaleString("es-CO")} siguen esperando su aprobación (las mismas solicitudes)`,
          r.rechazadas > 0 ? `${r.rechazadas} siguen rechazadas` : null,
          `${r.nuevas.toLocaleString("es-CO")} línea(s) nuevas pasan por la revisión normal`,
          r.quitadas > 0 ? `${r.quitadas.toLocaleString("es-CO")} línea(s) de la versión anterior ya no están` : null,
          r.modalidades > 0 ? `${r.modalidades} ítem(s) conservaron su modalidad` : null,
        ].filter(Boolean)
        let aviso = `Versión nueva: ${partes.join("; ")}.`
        if (r.erroresModalidades.length > 0) {
          aviso += ` Modalidades que no se pudieron pasar: ${r.erroresModalidades
            .map((e) => `${e.codigo ?? "?"} (${e.error})`)
            .join(", ")}.`
        }
        setAvisoImportApu(aviso)
        await refrescarEstadosApu(items.map((i) => i.id))
      }

      // Con todas las líneas del APU ya guardadas (la modalidad decide cuáles
      // dejan de contar).
      await aplicarModalidadesPendientes(idPresupuesto)

      const itemsFrescos = await cargarItemsDePresupuesto(idPresupuesto)
      setPresupuesto(itemsFrescos)

      // "Volqueta" ya no se excluye del import -- se reclasifica a
      // TRANSPORTE del lado del servidor (ver reclasificarVolquetaComoTransporte
      // en actions.ts) y cae sola en el banner de "N pendientes de
      // transporte" que ya existe (reactivo a estadosApu, igual que
      // cualquier otra línea de transporte) -- no necesita un aviso
      // aparte acá.
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar el APU importado.")
      aplicarItemsAlPresupuesto() // por si falló antes de aplicarlos (ej. handleGuardar) -- no se pierde lo que se alcanzó a parsear. Si ya se habían aplicado, llamar de nuevo no hace daño.
    } finally {
      // Si falló, el latido se detiene: con "Reintentar" vuelve a arrancar;
      // si se sale de la página, el import se descarta.
      if (latidoImportRef.current) clearInterval(latidoImportRef.current)
      latidoImportRef.current = null
      setGuardandoImportApu(false)
      setProgresoImport(null)
    }
  }

  async function handleReintentarMatching() {
    if (!bloquesParaReintentar) return
    const bloques = bloquesParaReintentar
    // Los items ya están aplicados en `presupuesto` desde el primer
    // intento -- se toman de ahí, filtrando a los que trajeron bloque en
    // este import, para no re-agregar nada.
    const codigosDelImport = new Set(bloques.map((b) => b.codigoItem))
    const itemsDelImport = presupuesto.filter((i) => codigosDelImport.has(i.codigo))
    await guardarPresupuestoConApu(itemsDelImport, bloques, () => {})
  }

  async function handleFileSelected(file: File) {
    setError(null)
    setAvisoImportApu(null)

    let resultado: Awaited<ReturnType<typeof procesarPresupuesto>>
    try {
      resultado = await procesarPresupuesto(file)
    } catch (e) {
      // Incluye tanto ErrorFilasInvalidas (algún código no se pudo
      // interpretar) como cualquier otro error de lectura del archivo, o
      // un error de estructura en la hoja APU -- en todos los casos NO
      // se agrega nada al presupuesto.
      setError(e instanceof Error ? e.message : "No se pudo procesar el archivo.")
      return
    }

    if (resultado.avisoApu) setAvisoImportApu(resultado.avisoApu)

    // Modalidades: se validan ANTES de guardar nada (con la hoja APU y el %
    // de todo costo del proyecto) y se aplican al terminar el import.
    modalidadesPendientesRef.current = null
    if (resultado.modalidades) {
      let tope: number | null = null
      if (resultado.modalidades.some((m) => m.modalidad === "todo_costo") && proyectoId) {
        try {
          tope = await obtenerTopeTodoCosto(proyectoId)
        } catch (e) {
          setError(e instanceof Error ? e.message : "No se pudo leer el % de todo costo del proyecto.")
          return
        }
      }
      const conHijos = idsConHijos(resultado.items)
      const codigosConHijos = new Set(resultado.items.filter((i) => conHijos.has(i.id)).map((i) => i.codigo))
      const apuPorCodigo = new Map(resultado.bloquesApu.map((b) => [b.codigoItem, resumenApuParaModalidad(b.lineas)]))
      const { filas, errores } = validarModalidadesImport(resultado.modalidades, codigosConHijos, apuPorCodigo, tope)
      if (errores.length > 0) {
        setError(
          `El archivo tiene ${errores.length} ítem(s) a los que les falta algo para su Modalidad. ` +
            `Corrige el Excel y vuelve a subirlo:\n` +
            errores.join("\n")
        )
        return
      }
      modalidadesPendientesRef.current = filas
    }

    // Si el proyecto YA tiene presupuesto, este Excel SIEMPRE es una
    // versión nueva de ESE presupuesto (no puede ser "aparte" -- ya no
    // existe esa opción con la constraint 1:1). Se pide el nombre antes
    // de aplicar.
    if (presupuestoExistente) {
      setItemsPendientesDeVersion(resultado.items)
      setBloquesApuPendientesDeVersion(resultado.bloquesApu)
      // Resumen de lo que cambia frente a la versión vigente (solo se muestra).
      setComparacionVersion("cargando")
      const conHijos = idsConHijos(resultado.items)
      const bloquePorCodigo = new Map(resultado.bloquesApu.map((b) => [b.codigoItem, b]))
      const itemsExcel: ItemExcel[] = resultado.items.map((i) => {
        const bloque = bloquePorCodigo.get(i.codigo)
        const esHoja = !conHijos.has(i.id)
        return {
          codigo: i.codigo,
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad ?? null,
          precioOficial: i.precioOriginal,
          esHoja,
          esGlobal: esHoja && !bloque && esUnidadGlobal(i.unidad),
          lineas: bloque
            ? bloque.lineas.map((l) => ({ tipo: l.tipo, descripcion: l.descripcion, unidad: l.unidad, cantidad: l.cantidad }))
            : null,
        }
      })
      datosCompararVersion(presupuestoExistente.id)
        .then((vigentes) => setComparacionVersion(compararVersion(vigentes, itemsExcel)))
        .catch((e) =>
          setComparacionVersion({ error: e instanceof Error ? e.message : "No se pudo comparar con la versión vigente." })
        )
      return
    }

    await iniciarFlujoApu(resultado.items, resultado.bloquesApu, "append")
  }

  async function handleConfirmarNombreVersion() {
    if (!itemsPendientesDeVersion || !nombreVersionDesdeImport.trim() || !presupuestoExistente)
      return

    const nombreVersion = nombreVersionDesdeImport.trim()
    setPresupuestoDbId(presupuestoExistente.id)
    setVersionPendienteDesdeImport({ nombre: nombreVersion })
    setViendoVersionActual(true)

    const items = itemsPendientesDeVersion
    const bloques = bloquesApuPendientesDeVersion
    const comparacion = comparacionVersion

    setItemsPendientesDeVersion(null)
    setBloquesApuPendientesDeVersion([])
    setNombreVersionDesdeImport("")
    setComparacionVersion(null)

    // Con la comparación lista: copia de la vigente + solo las diferencias
    // (20270101005400). Si la comparación falló, el import completo de siempre.
    if (comparacion && comparacion !== "cargando" && !("error" in comparacion)) {
      await crearVersionAplicandoDiferencias(presupuestoExistente.id, nombreVersion, items, bloques, comparacion)
      return
    }

    // Sin hoja APU el guardado llega después (botón Guardar) y lee
    // versionPendienteDesdeImport del estado; con hoja APU se guarda ya, en
    // este mismo evento, así que la versión va explícita.
    await iniciarFlujoApu(items, bloques, "replace", {
      presupuestoId: presupuestoExistente.id,
      nombre: nombreVersion,
    })
  }

  // Versión nueva copiando la vigente y aplicando solo lo que cambió en el
  // Excel: quita, cambia y agrega ítems en la base de una vez, vuelve a
  // importar solo los APU que cambiaron (y los de los ítems nuevos) y les pasa
  // lo decidido en la copia. Lo que no cambió queda igual, con sus pendientes.
  async function crearVersionAplicandoDiferencias(
    presupuestoId: string,
    nombre: string,
    items: ItemPresupuesto[],
    bloques: BloqueApu[],
    comparacion: ResultadoComparacion
  ) {
    setGuardandoImportApu(true)
    setError(null)
    setAvisoImportApu(null)
    setProgresoImport(null)
    const TAMANO_TANDA = 40
    const TAMANO_TANDA_REUTILIZAR = 25
    try {
      const codigoPorId = new Map(items.map((i) => [i.id, i.codigo]))
      const porCodigo = new Map(items.map((i) => [i.codigo, i]))
      const cambios: CambiosVersionExcel = {
        quitar: comparacion.quitados.filter((q) => !q.conMovimientos).map((q) => q.codigo),
        cambios: comparacion.cambios.map((c) => {
          const e = porCodigo.get(c.codigo)!
          const campos = new Set(c.campos.map((f) => f.campo))
          return {
            codigo: c.codigo,
            descripcion: e.descripcion,
            unidad: e.unidad,
            cantidad: e.cantidad ?? null,
            precio_oficial: e.precioOriginal,
            trae_descripcion: campos.has("descripcion"),
            trae_unidad: campos.has("unidad"),
            trae_cantidad: campos.has("cantidad"),
            trae_precio: campos.has("precioOficial"),
          }
        }),
        nuevos: comparacion.nuevos.map((n) => {
          const e = porCodigo.get(n.codigo)!
          return {
            codigo: n.codigo,
            codigo_padre: e.padreId ? codigoPorId.get(e.padreId) ?? null : null,
            nivel: e.nivel,
            descripcion: e.descripcion,
            unidad: e.unidad,
            cantidad: e.cantidad ?? null,
            precio_oficial: e.precioOriginal,
            es_global: n.esGlobal,
          }
        }),
        rehacer: comparacion.apus.map((a) => a.codigo),
      }
      const r = await crearVersionConDiferencias(presupuestoId, nombre, cambios)
      setPresupuestoDbId(presupuestoId)

      // APU a importar: los que cambiaron y los de los ítems nuevos.
      const idPorCodigo: Record<string, string> = { ...r.nuevos }
      for (const x of r.rehacer) idPorCodigo[x.codigo] = x.itemId
      const bloquesAImportar = bloques.filter((b) => idPorCodigo[b.codigoItem])
      if (bloquesAImportar.length > 0) {
        await latidoImportPresupuesto(presupuestoId, true)
        importAMediasRef.current = presupuestoId
        if (latidoImportRef.current) clearInterval(latidoImportRef.current)
        latidoImportRef.current = setInterval(() => {
          latidoImportPresupuesto(presupuestoId, true).catch((e) => console.error("Latido del import:", e))
        }, 10_000)
        const loteImportId = crypto.randomUUID()
        for (let i = 0; i < bloquesAImportar.length; i += TAMANO_TANDA) {
          const tanda = bloquesAImportar.slice(i, i + TAMANO_TANDA)
          await matchearYGuardarImportApu(
            loteImportId,
            Object.fromEntries(tanda.map((b) => [b.codigoItem, idPorCodigo[b.codigoItem]])),
            tanda
          )
          latidoImportPresupuesto(presupuestoId, true).catch((e) => console.error("Latido del import:", e))
          setProgresoImport({ procesados: Math.min(i + TAMANO_TANDA, bloquesAImportar.length), total: bloquesAImportar.length })
        }
      }
      // Lo decidido en la copia pasa a los APU nuevos por tandas: de una sola vez,
      // 600 ítems pasaban del límite de 8 s de la base (Malecón, 23/11) y no se
      // aplicaba nada.
      let reu: ResultadoReutilizarItems | null = null
      for (let i = 0; i < r.rehacer.length; i += TAMANO_TANDA_REUTILIZAR) {
        const parcial = await reutilizarDecisionesItems(presupuestoId, r.rehacer.slice(i, i + TAMANO_TANDA_REUTILIZAR))
        reu = reu === null ? parcial : sumarReutilizados(reu, parcial)
        latidoImportPresupuesto(presupuestoId, true).catch((e) => console.error("Latido del import:", e))
        setProgresoImport({ procesados: Math.min(i + TAMANO_TANDA_REUTILIZAR, r.rehacer.length), total: r.rehacer.length })
      }
      if (latidoImportRef.current) clearInterval(latidoImportRef.current)
      latidoImportRef.current = null
      if (bloquesAImportar.length > 0) await latidoImportPresupuesto(presupuestoId, false)
      importAMediasRef.current = null

      await aplicarModalidadesPendientes(presupuestoId)

      const [{ items: frescos, estados, motivosRechazo: motivos, diferenciasLineas: diferencias, itemIdsTransportePendiente: transportePendiente }, listaVersiones] =
        await Promise.all([cargarItemsConEstadoApu(presupuestoId), listarVersiones(presupuestoId)])
      setPresupuesto(frescos)
      setEstadosApu(estados)
      setMotivosRechazo(motivos)
      setDiferenciasLineas(diferencias)
      setItemIdsTransportePendiente(transportePendiente)
      setVersiones(listaVersiones)
      setVersionViendoId(r.versionId)
      setViendoVersionActual(true)
      setVersionPendienteDesdeImport(null)

      const fmt = (n: number) => n.toLocaleString("es-CO")
      const partes = [
        `${fmt(Object.keys(r.nuevos).length)} ítem(s) nuevo(s)`,
        `${fmt(r.quitados.length)} quitado(s)`,
        `${fmt(r.cambiados)} con cambios`,
        `${fmt(r.rehacer.length)} APU vuelto(s) a importar`,
        reu ? `${fmt(reu.resueltas)} línea(s) conservaron lo resuelto y ${fmt(reu.solicitudes)} siguen esperando su solicitud` : null,
        r.noQuitados.length > 0
          ? `no se quitaron (tienen requisiciones o contratos): ${r.noQuitados.map((x) => x.codigo).join(", ")}`
          : null,
        reu && reu.lineasAMano > 0 ? `${fmt(reu.lineasAMano)} línea(s) puestas a mano en el editor se conservaron` : null,
        reu && reu.lineasAManoRepetidas > 0
          ? `${fmt(reu.lineasAManoRepetidas)} línea(s) puestas a mano no se pasaron porque el Excel ya trae ese insumo o recurso`
          : null,
        reu && reu.divisiones > 0 ? `${fmt(reu.divisiones)} ítem(s) conservaron su mano de obra dividida en trabajos` : null,
        reu && reu.divisionesPerdidas > 0
          ? `${fmt(reu.divisionesPerdidas)} ítem(s) perdieron su división en trabajos porque el Excel ya no trae mano de obra`
          : null,
        r.solicitudesCerradas + (reu?.solicitudesCerradas ?? 0) > 0
          ? `${fmt(r.solicitudesCerradas + (reu?.solicitudesCerradas ?? 0))} solicitud(es) que ya no hacen falta se cerraron`
          : null,
        reu && reu.erroresModalidades.length > 0
          ? `modalidades que no se pudieron volver a aplicar: ${reu.erroresModalidades.map((e) => `${e.codigo} (${e.error})`).join(", ")}`
          : null,
      ].filter(Boolean)
      setAvisoImportApu(`Versión "${nombre}" creada copiando la vigente: ${partes.join("; ")}. Lo demás quedó igual, con sus pendientes.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear la versión.")
    } finally {
      if (latidoImportRef.current) clearInterval(latidoImportRef.current)
      latidoImportRef.current = null
      setGuardandoImportApu(false)
      setProgresoImport(null)
    }
  }

  function handleAgregarManual(item: ItemPresupuesto) {
    setPresupuesto((prev) => [...prev, item])
  }

  // Elimina un ítem del presupuesto (y sus sub-ítems en cascada, si los
  // tiene). OJO: si el ítem ya estaba guardado en la base de datos
  // (item.guardado === true), esto solo lo quita del estado local -- no
  // borra la fila en Supabase. Si en algún momento hace falta también
  // borrarlo de la base cuando ya está guardado, se puede agregar una
  // server action tipo eliminarItemPresupuesto(id) y llamarla acá.
  function handleEliminarItem(id: string) {
    setPresupuesto((prev) => {
      // Mapa padre -> hijos y recorrido desde `id`: O(n). Antes se repetían
      // pasadas completas sobre la lista hasta que no apareciera ningún hijo
      // nuevo (O(n²) si los ítems venían en orden inverso).
      const hijosPorPadre = new Map<string, string[]>()
      for (const item of prev) {
        if (!item.padreId) continue
        const lista = hijosPorPadre.get(item.padreId) ?? []
        lista.push(item.id)
        hijosPorPadre.set(item.padreId, lista)
      }
      const idsAEliminar = new Set<string>([id])
      const pendientes = [id]
      while (pendientes.length > 0) {
        for (const hijoId of hijosPorPadre.get(pendientes.pop()!) ?? []) {
          if (idsAEliminar.has(hijoId)) continue
          idsAEliminar.add(hijoId)
          pendientes.push(hijoId)
        }
      }
      return prev.filter((item) => !idsAEliminar.has(item.id))
    })
  }

  // itemsOverride: cuando se llama justo después de un setPresupuesto()
  // sin esperar a que React re-renderice (ver guardarPresupuestoConApu),
  // el `presupuesto` de este closure todavía puede ser el ESTADO VIEJO
  // -- pasar los ítems directo evita depender del timing de React. El
  // botón normal "Guardar en base de datos" sigue sin pasar nada, y usa
  // el estado tal cual (comportamiento de siempre).
  // Aplica las modalidades del Excel recién importado. Si algo falla el
  // presupuesto ya quedó guardado: se avisa y no se reintenta solo.
  async function aplicarModalidadesPendientes(idPresupuesto: string): Promise<boolean> {
    const filas = modalidadesPendientesRef.current
    modalidadesPendientesRef.current = null
    if (!filas || filas.length === 0) return false
    try {
      const r = await fijarModalidadesPresupuesto(idPresupuesto, filas, true)
      if (r.errores.length > 0) {
        setError(
          `El presupuesto se guardó, pero no se aplicaron las modalidades (${r.errores.length} error(es)):\n` +
            r.errores.map((e) => `  Ítem ${e.codigo ?? "?"}: ${e.error}`).join("\n")
        )
        return false
      }
      return true
    } catch (e) {
      setError(
        `El presupuesto se guardó, pero no se pudieron aplicar las modalidades: ${e instanceof Error ? e.message : "error desconocido"}`
      )
      return false
    }
  }

  async function handleGuardar(
    itemsOverride?: ItemPresupuesto[],
    versionNuevaExplicita?: VersionNuevaImport
  ): Promise<string | null> {
    if (!proyectoId) return null

    setGuardando(true)
    setError(null)

    try {
      let idPresupuesto = presupuestoDbId
      const versionNueva =
        versionNuevaExplicita ??
        (versionPendienteDesdeImport && presupuestoDbId
          ? { presupuestoId: presupuestoDbId, nombre: versionPendienteDesdeImport.nombre }
          : null)

      if (versionNueva) {
        // "versión nueva del único presupuesto de este proyecto" --
        // primero crear la versión vacía, para que los ítems de este
        // Excel caigan ahí y no se mezclen con lo que ya hubiera en la
        // versión actual (ver crearVersionVacia en actions.ts).
        await crearVersionVacia(versionNueva.presupuestoId, versionNueva.nombre)
        idPresupuesto = versionNueva.presupuestoId
        setVersionPendienteDesdeImport(null)
      } else if (!idPresupuesto) {
        const nombre = `Presupuesto ${proyectoActual?.nombre ?? ""} — ${formatearFechaSinHora(hoyColombia())}`
        const nuevo = await crearPresupuesto(proyectoId, nombre)
        idPresupuesto = nuevo.id
        setPresupuestoDbId(nuevo.id)
      }

      if (!idPresupuesto) {
        throw new Error("No se pudo crear o encontrar el presupuesto.")
      }

      const itemsNuevos = (itemsOverride ?? presupuesto).filter((i) => !i.guardado)

      if (itemsNuevos.length === 0) {
        setGuardando(false)
        return idPresupuesto
      }

      await AñadirItemPresuouesto(idPresupuesto, itemsNuevos)

      const idsGuardados = new Set(itemsNuevos.map((i) => i.id))
      setPresupuesto((prev) =>
        prev.map((i) => (idsGuardados.has(i.id) ? { ...i, guardado: true } : i))
      )

      // se acaba de crear una versión (nueva de import, o "inicial" la
      // primera vez que se guarda algo) -- refrescar la lista para que el
      // selector de versión la muestre de una vez.
      const listaVersiones: VersionPresupuesto[] = await listarVersiones(idPresupuesto)
      setVersiones(listaVersiones)
      setVersionViendoId(listaVersiones.find((v: VersionPresupuesto) => v.esActual)?.id ?? null)

      const idsConApuPendiente = itemsNuevos.filter((i) => i.apuId).map((i) => i.id)
      if (idsConApuPendiente.length > 0) {
        try {
          const { valores, fallidos } = await recalcularValoresItemsDesdeApu(idsConApuPendiente)
          if (fallidos.length > 0) {
            console.error(`No se pudo recalcular el valor de ${fallidos.length} ítem(s):`, fallidos)
          }
          setPresupuesto((prev) =>
            prev.map((i) => (valores[i.id] ? { ...i, ...valores[i.id] } : i))
          )
        } catch (e) {
          console.error("No se pudieron recalcular los valores de los ítems con APU:", e)
        }
      }

      // Import SIN hoja APU: las modalidades se aplican al guardar. Con hoja
      // APU las aplica guardarPresupuestoConApu al terminar (itemsOverride).
      if (!itemsOverride && (await aplicarModalidadesPendientes(idPresupuesto))) {
        setPresupuesto(await cargarItemsDePresupuesto(idPresupuesto))
      }

      return idPresupuesto
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar el presupuesto")
      return null
    } finally {
      setGuardando(false)
    }
  }

  // -------------------------------------------------------------------
  async function handleExportar() {
    if (presupuesto.length === 0) return

    setExportando(true)
    setError(null)

    try {
      // =====================================================
      // 1. MATRIZ
      // =====================================================
      const matriz = presupuesto.map((item) => {
        // Capítulos/subcapítulos llegan del import con cantidad 0 y sin
        // valor unitario -- un "0" ahí se lee como dato real, así que en
        // esos casos la cantidad queda en blanco.
        const tieneCosto = item.valorUnitario != null
        const cantidad = item.cantidad != null ? Number(item.cantidad) : null
        return {
          numero: item.codigo ?? "",
          descripcion: item.descripcion ?? "",
          unidad: item.unidad ?? "",
          cantidad: tieneCosto || (cantidad != null && cantidad !== 0) ? cantidad : null,
          costoDirecto: tieneCosto ? Number(item.valorUnitario) : null,
          // valorTotal tal como está guardado -- es el mismo campo que
          // suma "Valor presupuesto" en pantalla, así el Excel cuadra con
          // lo que el usuario ve.
          valorTotal: item.valorTotal != null ? Number(item.valorTotal) : null,
        }
      })

      // =====================================================
      // 2. APUS DEL PRESUPUESTO ACTUAL, YA AGRUPADOS POR APU
      //    (antes venían en una tabla plana, una fila por insumo con
      //    el código de APU repetido -- ahora cada APU trae sus
      //    propias líneas adentro, para armar un bloque por APU)
      // =====================================================
      const apuIds = [
        ...new Set(presupuesto.map((item) => item.apuId).filter((id): id is string => Boolean(id))),
      ]
      const apusAgrupados = await obtenerApusParaExportar(apuIds)

      // para dar contexto en cada bloque: qué ítem(s) del presupuesto
      // usan este APU (normalmente uno solo, pero un mismo apu_id
      // puede estar en varios si se compartió a propósito)
      const itemsPorApu = new Map<string, ItemPresupuesto[]>()
      for (const item of presupuesto) {
        if (!item.apuId) continue
        const lista = itemsPorApu.get(item.apuId) ?? []
        lista.push(item)
        itemsPorApu.set(item.apuId, lista)
      }

      // Nombre de proyecto -- se necesita antes (para el subtítulo del
      // encabezado de marca) y después (para el nombre del archivo), así
      // que se calcula una sola vez acá arriba.
      const nombreProyecto = proyectoActual?.nombre ?? "proyecto"
      const subtituloMarca = `${nombreProyecto} -- generado el ${formatearFechaSinHora(hoyColombia())}`

      // =====================================================
      // 3. LIBRO
      // =====================================================
      const workbook = new ExcelJS.Workbook()
      workbook.creator = "CONYCA Soluciones SAS"
      workbook.created = new Date()
      workbook.modified = new Date()

      // El logo se pide UNA vez y se reutiliza en las dos hojas (MATRIZ
      // y APU) -- ver obtenerBufferLogoConyca, que ya cachea internamente.
      const bufferLogo = await obtenerBufferLogoConyca()

      // =====================================================
      // 4. HOJA MATRIZ
      // =====================================================
      const wsMatriz = workbook.addWorksheet("MATRIZ")
      // OJO -- sin "header" acá (antes sí lo tenía): con "header" ExcelJS
      // escribe el título de columna DIRECTO en la fila 1, lo que pisaría
      // el bloque de marca. El título real de columna se escribe a mano
      // más abajo, en la fila que agregarEncabezadoMarca diga que está
      // libre.
      wsMatriz.columns = [
        { key: "numero", width: 14 },
        { key: "descripcion", width: 75 },
        { key: "unidad", width: 10 },
        { key: "cantidad", width: 14 },
        { key: "costoDirecto", width: 20 },
        { key: "valorTotal", width: 22 },
      ]

      const filaEncabezadoMatriz = agregarEncabezadoMarca(workbook, wsMatriz, {
        titulo: "Presupuesto",
        subtitulo: subtituloMarca,
        numColumnas: 6,
        bufferLogo,
      })

      const filaTitulosMatriz = wsMatriz.getRow(filaEncabezadoMatriz)
      ;["N°", "DESCRIPCIÓN", "UN", "CANTIDAD", "COSTO DIRECTO", "VALOR TOTAL"].forEach((texto, i) => {
        filaTitulosMatriz.getCell(i + 1).value = texto
      })
      filaTitulosMatriz.height = 28
      filaTitulosMatriz.eachCell((cell) => (cell.style = ESTILO_ENCABEZADO))

      matriz.forEach((fila) => wsMatriz.addRow(fila))

      wsMatriz.eachRow((row, rowNumber) => {
        if (rowNumber <= filaEncabezadoMatriz) return // fila de marca o de títulos, ya con su propio estilo
        row.alignment = { vertical: "middle", wrapText: true }
        row.getCell(1).alignment = { vertical: "middle", horizontal: "center" }
        row.getCell(3).alignment = { vertical: "middle", horizontal: "center" }
        row.getCell(4).alignment = { vertical: "middle", horizontal: "right" }
        row.getCell(4).numFmt = formatoCantidadExcel(row.getCell(4).value)
        for (const col of [5, 6]) {
          row.getCell(col).alignment = { vertical: "middle", horizontal: "right" }
          row.getCell(col).numFmt = FORMATO_MONEDA
        }
        row.height = 30
      })

      wsMatriz.eachRow((row, rowNumber) => {
        if (rowNumber < filaEncabezadoMatriz) return // el bloque de marca no lleva bordes de tabla
        row.eachCell((cell) => (cell.border = BORDE_FINO))
      })

      if (matriz.length > 0) {
        wsMatriz.autoFilter = {
          from: `A${filaEncabezadoMatriz}`,
          to: `F${filaEncabezadoMatriz + matriz.length}`,
        }
      }
      wsMatriz.views = [{ state: "frozen", ySplit: filaEncabezadoMatriz }]

      // =====================================================
      // 5. HOJA APU -- un bloque/tabla POR CADA APU (con su propio
      //    encabezado, sus líneas, y su PRECIO UNITARIO al final),
      //    en vez de una tabla plana con todo mezclado.
      // =====================================================
      const wsApu = workbook.addWorksheet("APU")
      wsApu.columns = [
        { key: "a", width: 16 },
        { key: "b", width: 55 },
        { key: "c", width: 12 },
        { key: "d", width: 14 },
        { key: "e", width: 18 },
        { key: "f", width: 18 },
      ]

      // Igual que en MATRIZ: el bloque de marca se agrega ANTES de
      // cualquier addRow -- como no pisa nada con "header" acá (esta
      // hoja nunca usó ese atajo), addRow sigue agregando filas después
      // del bloque sin que haya que tocar el resto del loop de abajo.
      agregarEncabezadoMarca(workbook, wsApu, {
        titulo: "Análisis de Precios Unitarios (APU)",
        subtitulo: subtituloMarca,
        numColumnas: 6,
        bufferLogo,
      })

      const apusOrdenados = [...apusAgrupados].sort((a, b) =>
        String(a.codigoApu ?? "").localeCompare(String(b.codigoApu ?? ""), "es", { numeric: true })
      )

      for (const apu of apusOrdenados) {
        const itemsQueLoUsan = itemsPorApu.get(apu.apuId) ?? []
        const codigosItems = itemsQueLoUsan.map((i) => i.codigo).join(", ")

        // --- título del bloque: código + descripción + qué ítem(s) del
        // presupuesto lo usan ---
        const filaTitulo = wsApu.addRow([
          `APU ${apu.codigoApu ?? ""}`,
          apu.descripcionApu ?? "",
          "",
          "",
          "",
          codigosItems ? `Ítem(s): ${codigosItems}` : "",
        ])
        wsApu.mergeCells(filaTitulo.number, 2, filaTitulo.number, 4)
        filaTitulo.eachCell((cell) => (cell.style = ESTILO_TITULO_APU))
        filaTitulo.height = 22

        // --- mini-encabezado de la tabla de insumos de este APU ---
        const filaEncabezado = wsApu.addRow([
          "Tipo",
          "Descripción del insumo",
          "Código",
          "Unidad",
          "Cantidad",
          "Vr. Unitario",
        ])
        filaEncabezado.getCell(7).value = "Parcial"
        filaEncabezado.eachCell((cell) => (cell.style = ESTILO_SUBENCABEZADO))
        filaEncabezado.height = 18

        // --- líneas del APU ---
        for (const linea of apu.lineas) {
          const fila = wsApu.addRow([
            linea.tipo ?? "",
            linea.descripcionInsumo,
            linea.codigoInsumo ?? "",
            linea.unidad ?? "",
            linea.cantidad,
            linea.valorUnitario,
            linea.parcial,
          ])
          fila.getCell(1).alignment = { horizontal: "center" }
          fila.getCell(3).alignment = { horizontal: "center" }
          fila.getCell(4).alignment = { horizontal: "center" }
          fila.getCell(5).alignment = { horizontal: "right" }
          fila.getCell(5).numFmt = formatoCantidadExcel(linea.cantidad)
          fila.getCell(6).alignment = { horizontal: "right" }
          fila.getCell(6).numFmt = FORMATO_MONEDA
          fila.getCell(7).alignment = { horizontal: "right" }
          fila.getCell(7).numFmt = FORMATO_MONEDA
          fila.eachCell((cell) => (cell.border = BORDE_FINO))
        }

        if (apu.lineas.length === 0) {
          const filaVacia = wsApu.addRow(["", "Este APU no tiene insumos.", "", "", "", "", ""])
          filaVacia.font = { italic: true, color: { argb: "FF888888" } }
        }

        // --- total del APU, visible de una vez al final del bloque ---
        const filaTotal = wsApu.addRow(["", "PRECIO UNITARIO", "", "", "", "", apu.precioUnitario])
        wsApu.mergeCells(filaTotal.number, 2, filaTotal.number, 6)
        filaTotal.eachCell((cell) => (cell.style = ESTILO_TOTAL))
        filaTotal.getCell(7).alignment = { horizontal: "right" }
        filaTotal.getCell(7).numFmt = FORMATO_MONEDA
        filaTotal.eachCell((cell) => (cell.border = BORDE_FINO))

        // fila en blanco separando este bloque del siguiente APU
        wsApu.addRow([])
      }

      // =====================================================
      // 6. NOMBRE DEL ARCHIVO Y DESCARGA
      // =====================================================
      const nombreArchivoLimpio = `presupuesto-${nombreProyecto}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9\s-]/g, "")
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .toLowerCase()

      const buffer = await workbook.xlsx.writeBuffer()
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = `${nombreArchivoLimpio}.xlsx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (e) {
      console.error("Error exportando presupuesto:", e)
      setError(e instanceof Error ? e.message : "No se pudo exportar el presupuesto.")
    } finally {
      setExportando(false)
    }
  }

  const hayCambiosSinGuardar = presupuesto.some((i) => !i.guardado)

  // Al clickear un nodo en el árbol de navegación (PresupuestoTree): hace
  // scroll hasta esa fila en la tabla principal y la resalta un momento
  // para que sea fácil ubicarla entre cientos de filas. Ver id={`item-...`}
  // en presupuesto-table.tsx.
  function handleSeleccionarEnArbol(id: string) {
    setItemResaltadoId(id)
    document.getElementById(`item-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
    setTimeout(() => {
      setItemResaltadoId((actual) => (actual === id ? null : actual))
    }, 2000)
  }

  // Líneas con conversión pendiente (solo si se pidió en la URL). Se vuelve a
  // revisar al cerrar el editor de APU, para que desaparezca lo ya arreglado.
  useEffect(() => {
    if (!conversionPedida || itemApuAbierto) return
    const apuIds = presupuesto.map((i) => i.apuId).filter((x): x is string => !!x)
    if (apuIds.length === 0) return
    let vigente = true
    lineasConConversionPendiente(apuIds)
      .then((l: LineaConversionPendiente[]) => vigente && setConversionesPendientes(l))
      .catch((e) => console.error("No se pudieron revisar las conversiones:", e))
    return () => {
      vigente = false
    }
  }, [conversionPedida, presupuesto, itemApuAbierto])

  // Ir al ítem pedido en la URL apenas esté en la tabla (una sola vez); el
  // resaltado dura más que el del árbol, porque llega de otra pantalla.
  useEffect(() => {
    if (!itemPedidoCodigo || itemPedidoHecho.current) return
    const item = presupuesto.find((i) => i.codigo === itemPedidoCodigo)
    if (!item) return
    const t = setTimeout(() => {
      itemPedidoHecho.current = true
      setItemResaltadoId(item.id)
      document.getElementById(`item-${item.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
      setTimeout(() => setItemResaltadoId((actual) => (actual === item.id ? null : actual)), 5000)
      if (apuPedido) setItemApuAbierto(item)
      window.history.replaceState(null, "", window.location.pathname)
    }, 300)
    return () => clearTimeout(t)
  }, [presupuesto, itemPedidoCodigo, apuPedido])

  // Abrir Revisar pendientes si lo pide la URL, apenas haya algo pendiente.
  useEffect(() => {
    if (!revisarPedido || revisarPedidoHecho.current || idsConAlgoPendiente.length === 0) return
    revisarPedidoHecho.current = true
    setSoloConvertirInsumo(convertirPedido)
    setModoGeneralRevision(true)
    setItemIdsParaRevisar(idsConAlgoPendiente)
    setTabInicialRevision("insumos")
    setDialogoRevisionAbierto(true)
    window.history.replaceState(null, "", window.location.pathname)
  }, [revisarPedido, idsConAlgoPendiente, convertirPedido])

  // Ítem YA guardado en la base -- necesita su propio round-trip (ver
  // comentario en actualizarCantidadPresupuestoItem, actions.ts) en vez de
  // solo tocar el estado local como con los ítems sin guardar.
  async function handleActualizarCantidadGuardada(id: string, nuevaCantidad: number) {
    try {
      const { cantidad, valorTotal } = await actualizarCantidadPresupuestoItem(
        id,
        nuevaCantidad
      )
      setPresupuesto((prev) =>
        prev.map((item) => (item.id === id ? { ...item, cantidad, valorTotal } : item))
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar la cantidad.")
    }
  }

  // Valor total del presupuesto: suma de valorTotal de los ítems que
  // realmente tienen costo (los capítulos/subcapítulos de estructura no
  // traen cantidad/valorUnitario propios, así que su valorTotal queda
  // null y no se duplica al sumar -- solo entran los ítems con APU).
  const valorTotalPresupuesto = presupuesto.reduce(
    (acc, item) => acc + (item.valorTotal ?? 0),
    0
  )

  return (
    <>
      <EncabezadoPagina
        className="sticky top-[var(--alto-barra)] z-20 bg-background"
        titulo="Elaboración de presupuestos"
        subtitulo="Importa o continúa el presupuesto del proyecto en el que estás trabajando."
      />

      <div className="flex w-full min-w-0 items-start">
      {presupuesto.length > 0 && (
        <aside
          className={`sticky top-[calc(var(--alto-barra)+4.8rem)] h-[calc(100vh-var(--alto-barra)-4.8rem)] shrink-0 overflow-y-auto p-4 transition-[width] ${
            arbolPlegado ? "w-[3.75rem]" : "w-72 border-r"
          }`}
        >
          <PresupuestoTree
            data={presupuesto}
            onSeleccionar={handleSeleccionarEnArbol}
            idSeleccionado={itemResaltadoId}
            plegado={arbolPlegado}
            onTogglePlegado={() => setArbolPlegado((prev) => !prev)}
          />
        </aside>
      )}
      <main className="mx-auto w-full max-w-[1800px] flex-1 min-w-0 space-y-6 p-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            {puedeEditar && (
              <FileUpload
                accept=".xlsx,.xls"
                onFileSelected={handleFileSelected}
                disabled={!proyectoId || guardandoImportApu}
                className="flex-1"
              />
            )}

            <ExportTemplateButton
              columnas={["Código", "Descripción", "Unidad", "Cantidad", "Valor Unitario", "Modalidad", "Mano de obra"]}
              nombreArchivo="plantilla-presupuesto.xlsx"
              listas={{ Unidad: UNIDADES_PLANTILLA, Modalidad: MODALIDADES.map((m) => NOMBRE_MODALIDAD[m]) }}
              nombreHoja="Presupuesto"
              titulo="Plantilla de Presupuesto"
              // Modalidad: vacía = Administración. Mano de obra: valor unitario
              // oficial de la mano de obra del ítem, SIN herramienta menor
              // (la app la suma con el % de su línea en la hoja APU).
              filasEjemplo={[
                ["1", "Preliminares", "", "", "", "", ""],
                ["1.1", "Cerramiento o cerca", "m", "11720", "22372", "Subcontrato mano de obra", "14163"],
              ]}
              hojasAdicionales={[
                {
                  nombreHoja: "APU",
                  titulo: "CONYCA — APU",
                  // Mismas columnas y mayúsculas de Tipo que ya usan los
                  // excels reales de la empresa (Código/Nombre/Tipo/
                  // unidad/Cantidad, Tipo en MO/INSUMO/EQUIPO/TRANSPORTE)
                  // -- ver Test-presupuesto.xlsx, hoja APU.
                  columnas: ["Código", "Nombre", "Tipo", "unidad", "Cantidad"],
                  listas: { unidad: UNIDADES_PLANTILLA },
                  filasEjemplo: [
                    ["1.1", "Cerramiento o cerca en tela verde h=2.10 m", "", "m", ""],
                    ["", "Cuadrilla AA (Albañilería)", "MO", "hr", "0.45"],
                    ["", "Herramienta menor 10% M.O. AA", "EQUIPO", "hr", "0.45"],
                    ["", "Alambre galvanizado No. 12", "INSUMO", "kg", "0.05"],
                    ["", "Volqueta (6 m3)", "EQUIPO", "hr", "0.0152"],
                    ["", "Transporte de materiales - m³", "TRANSPORTE", "m3", "1"],
                  ],
                },
              ]}
              etiqueta="Plantilla"
            />
          </div>

          {!proyectoId && (
            <p className="text-xs text-muted-foreground">
              Elige un proyecto en <a href="/inicio" className="underline">el inicio</a> para habilitar la
              importación.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Use puntos (1, 1.1, 4.1.1.1) o dígitos
            seguidos (1, 101, 10101) para numerar los items del presupuesto. Si el archivo trae una
            hoja &ldquo;APU&rdquo;, se ofrece armar los APU automáticamente al subirlo.
          </p>

          {avisoImportApu && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <span className="whitespace-pre-line">{avisoImportApu}</span>
              <button
                type="button"
                onClick={() => setAvisoImportApu(null)}
                className="shrink-0 text-xs underline underline-offset-2 hover:no-underline"
              >
                Cerrar
              </button>
            </div>
          )}

          {/* El error va arriba, junto a la carga del archivo (no debajo
              de la tabla, donde con un presupuesto largo no se veía). El
              del import que se puede reintentar sale en su propio bloque. */}
          {error && !(bloquesParaReintentar && !guardandoImportApu) && (
            <p
              ref={errorRef}
              className="whitespace-pre-line rounded-lg border border-destructive/50 bg-destructive/5 px-4 py-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </div>

        {/* Excel subido sobre un proyecto que YA tiene presupuesto: solo
            se pide el nombre de la versión nueva -- ya no hay que elegir
            "a cuál" ni preguntar si es "aparte" (un proyecto no puede
            tener más de un presupuesto). */}
        {itemsPendientesDeVersion && presupuestoExistente && (
          <div className="space-y-3 rounded-lg border border-sky-300 bg-sky-50 p-4">
            <p className="text-sm font-medium text-sky-900">
              Este Excel trae {itemsPendientesDeVersion.length} ítems y se guardará como una
              versión nueva de &ldquo;{presupuestoExistente.nombre}&rdquo;.
            </p>

            {comparacionVersion === "cargando" ? (
              <p className="text-xs text-sky-800">Comparando con la versión vigente…</p>
            ) : comparacionVersion && "error" in comparacionVersion ? (
              <p className="text-xs text-destructive">{comparacionVersion.error}</p>
            ) : comparacionVersion ? (
              <>
                <ComparacionVersion comparacion={comparacionVersion} />
                <p className="text-xs text-sky-800">
                  La versión nueva se crea copiando la vigente y aplicando solo estas diferencias: lo que no cambió queda
                  igual, con sus pendientes y solicitudes; solo se vuelven a importar los APU distintos y los de los ítems
                  nuevos.
                </p>
              </>
            ) : null}

            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <label className="text-xs text-sky-800">Nombre de la versión</label>
                <input
                  type="text"
                  placeholder='ej. "Cambio de alcance agosto"'
                  value={nombreVersionDesdeImport}
                  onChange={(e) => setNombreVersionDesdeImport(e.target.value)}
                  className="h-9 w-56 rounded border bg-white px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <Button
                size="sm"
                onClick={handleConfirmarNombreVersion}
                disabled={!nombreVersionDesdeImport.trim() || comparacionVersion === "cargando"}
              >
                Crear versión
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setItemsPendientesDeVersion(null)
                  setBloquesApuPendientesDeVersion([])
                  setComparacionVersion(null)
                  modalidadesPendientesRef.current = null
                }}
              >
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {proyectoId && cargandoExistente && (
          <p className="text-xs text-muted-foreground">Cargando presupuesto…</p>
        )}

        {guardandoImportApu && (
          <div className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 p-3">
            <div className="flex items-center gap-2">
              <span className="animate-spin inline-block h-4 w-4 border-2 border-current border-t-transparent rounded-full" />
              <p className="text-sm text-muted-foreground">
                {progresoImport
                  ? `Procesando insumos… ${progresoImport.procesados} de ${progresoImport.total} ítems. Ya puedes revisar los que estén en amarillo/rojo abajo mientras el resto termina.`
                  : "Leyendo el Excel y guardando los ítems…"}
              </p>
            </div>
            <p className="text-sm font-medium text-amber-900">
              No cierres ni recargues esta página hasta que termine: si lo haces, se pierde el progreso y se
              elimina lo que se haya subido.
            </p>
          </div>
        )}

        {!guardandoImportApu && importAjenoEnCurso && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <span className="animate-spin inline-block h-4 w-4 shrink-0 border-2 border-current border-t-transparent rounded-full" />
            <span>
              Hay un import de este presupuesto sin terminar (en otra pestaña o de otro usuario). Si fuiste tú y
              saliste de la página antes de que terminara, se eliminará
              {segundosImportAjeno && segundosImportAjeno > 0
                ? ` en ${segundosImportAjeno >= 60 ? `${Math.ceil(segundosImportAjeno / 60)} min` : `${segundosImportAjeno} s`}`
                : " en un momento"}{" "}
              y podrás subir el archivo de nuevo. El presupuesto se abre cuando termine o se elimine.
            </span>
          </div>
        )}

        {!guardandoImportApu && error && bloquesParaReintentar && (
          <div className="space-y-2 rounded-lg border border-destructive/50 p-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button size="sm" variant="outline" onClick={handleReintentarMatching}>
              Reintentar
            </Button>
          </div>
        )}

        {puedeEditar && idsConPendientes.length > 0 && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
            <p className="text-sm text-amber-900">
              {idsConPendientes.length} ítem(s) todavía tienen insumos sin resolver 
            </p>
            <Button size="sm" onClick={handleAbrirRevisionGeneral}>
              Revisar pendientes
            </Button>
          </div>
        )}
 
        {resumenModalidades && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-lg border bg-muted/20 px-4 py-3 text-sm">
            <span className="font-medium">Modalidades:</span>
            {resumenModalidades.map((m) => (
              <span key={m.nombre}>
                {m.nombre}: {m.n} ítem(s) · {formatoCOP(m.valor)}
              </span>
            ))}
          </div>
        )}

        {cantidadSinApu > 0 && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900">
            {cantidadSinApu} ítem(s) no tienen APU (marcados en naranja, &ldquo;SIN APU&rdquo;). Ármalos con
            &ldquo;Agregar APU&rdquo; para que su valor no se quede sin análisis.
          </div>
        )}

        {conversionesPendientes && conversionesPendientes.length > 0 && (
          <div className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-medium">
              Conversión de unidad pendiente ({conversionesPendientes.length}{" "}
              {conversionesPendientes.length === 1 ? "línea" : "líneas"})
            </p>
            <p className="text-xs">
              Estos insumos van en otra unidad que la de compra. Abre el APU y pulsa &ldquo;Falta conversión&rdquo; en la
              línea: sin la conversión no se pueden pedir en una requisición.
            </p>
            <ul className="mt-2 space-y-1">
              {(() => {
                const itemDeApu = new Map(presupuesto.filter((i) => i.apuId).map((i) => [i.apuId as string, i]))
                return conversionesPendientes.map((c, k) => {
                  const item = itemDeApu.get(c.apuId)
                  return (
                    <li key={`${c.apuId}-${k}`} className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs">{item?.codigo ?? "—"}</span>
                      <span>{c.insumo}</span>
                      <span className="text-xs">
                        (va en {nombreUnidad(c.unidadLinea) || c.unidadLinea}; se compra por{" "}
                        {nombreUnidad(c.umInsumo) || c.umInsumo})
                      </span>
                      {item && editable && (
                        <Button size="sm" variant="outline" className="h-7" onClick={() => setItemApuAbierto(item)}>
                          Abrir APU
                        </Button>
                      )}
                    </li>
                  )
                })
              })()}
            </ul>
          </div>
        )}
        {conversionPedida && conversionesPendientes?.length === 0 && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            Este presupuesto no tiene conversiones de unidad pendientes.
          </div>
        )}

        {puedeEditar && (idsConRechazados.length > 0 || idsConSobrecosto.length > 0) && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="space-y-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3">
            {idsConRechazados.length > 0 && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-red-900">
                  {idsConRechazados.length} ítem(s) tienen insumos rechazados por un admin
                </p>
                <Button size="sm" onClick={handleAbrirRevisionGeneral}>
                  Revisar rechazados
                </Button>
              </div>
            )}
            {idsConSobrecosto.length > 0 && (
              <p className="text-sm text-red-900">
                {idsConSobrecosto.length} ítem(s) superan el precio unitario oficial 
              </p>
            )}
          </div>
        )}

        {Object.keys(diferenciasLineas).length > 0 && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {Object.keys(diferenciasLineas).length} ítem(s) tienen un APU con más o menos líneas que el Excel
            oficial. Revísalos (etiqueta &ldquo;líneas&rdquo; en la columna APU) por si se perdió o se duplicó algo.
          </div>
        )}

        {puedeEditar && itemIdsTransportePendiente.length > 0 && !dialogoRevisionAbierto && !importAjenoEnCurso && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-sky-300 bg-sky-50 px-4 py-3">
            <p className="text-sm text-sky-900">
              {itemIdsTransportePendiente.length} ítem(s) necesitan precio de transporte -- descarga
              el Excel, complétalo y súbelo de vuelta.
            </p>
            <Button size="sm" onClick={handleAbrirRevisionTransporte}>
              Revisar pendientes
            </Button>
          </div>
        )}

        {proyectoId && editable && (
          <div>
            <Button variant="outline" onClick={() => setDialogoAgregarAbierto(true)}>
              + Agregar ítem manual
            </Button>
            {presupuestoDbId && versionViendoId && (
              <>
                <Button variant="outline" className="ml-2" onClick={() => setDialogoDesperdicioAbierto(true)}>
                  Desperdicio
                </Button>
                <Button variant="outline" className="ml-2" onClick={() => setDialogoModalidadesAbierto(true)}>
                  Modalidades
                </Button>
              </>
            )}
          </div>
        )}

        {presupuesto.length > 0 && (
          <>
            {presupuestoDbId && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Versión</span>
                  <Select
                    value={versionViendoId ?? ""}
                    onValueChange={(id) => id && handleVerVersion(id)}
                    disabled={cargandoPresupuesto}
                  >
                    <SelectTrigger className="h-8 w-52 text-xs">
                      <SelectValue placeholder="Versión..." />
                    </SelectTrigger>
                    <SelectContent>
                      {versiones.map((v) => (
                        <SelectItem key={v.id} value={v.id}>
                          v{v.numero} — {v.nombre}
                          {v.esActual ? " (actual)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {!viendoVersionActual ? null : !puedeEditar ? (
                  <span className="text-xs text-muted-foreground">Solo lectura</span>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Nombre de la nueva versión..."
                      value={nombreNuevaVersion}
                      onChange={(e) => setNombreNuevaVersion(e.target.value)}
                      className="h-8 w-52 rounded border px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={handleCrearNuevaVersion}
                      disabled={creandoVersion || !nombreNuevaVersion.trim()}
                    >
                      {creandoVersion ? "Creando..." : "+ Nueva versión"}
                    </Button>
                  </div>
                )}
                {!viendoVersionActual && (
                  <div className="flex items-center gap-2 rounded bg-amber-50 px-2.5 py-1">
                    <span className="text-xs text-amber-800">
                      Viendo una versión anterior — solo lectura
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-xs"
                      onClick={handleVolverAVersionActual}
                    >
                      Volver a la actual
                    </Button>
                  </div>
                )}

                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Estado</span>
                  <Select
                    value={estadoPresupuesto}
                    disabled={!puedeEditar}
                    onValueChange={(v) =>
                      handleCambiarEstado(v as "Borrador" | "En ejecucion" | "Con movimientos")
                    }
                  >
                    <SelectTrigger className="h-8 w-40 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Borrador">Borrador</SelectItem>
                      <SelectItem value="En ejecucion">En ejecución</SelectItem>
                      <SelectItem value="Con movimientos">Con movimientos</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 rounded-lg bg-gradient-to-r from-primary/90 to-primary px-6 py-4 text-primary-foreground">              <div>
                <p className="text-sm font-medium text-teal-50">Valor presupuesto</p>
                <p className="text-3xl font-semibold tracking-tight">
                  {formatoCOP(valorTotalPresupuesto)}
                </p>
              </div>
              {presupuestoDbId && (
                <a
                  href={`/presupuestos/graficas?presupuestoId=${presupuestoDbId}`}
                  className="ml-auto rounded-md bg-white/15 px-3 py-1.5 text-xs font-medium hover:bg-white/25"
                >
                  Ver gráficas →
                </a>
              )}
            </div>

            <p className="text-sm text-muted-foreground">
              
              {presupuesto.some((i) => i.pendienteAprobacion) &&
                ` · ${presupuesto.filter((i) => i.pendienteAprobacion).length} pendientes de aprobación`}
              {"  Revisar y editar antes de guardar"}
            </p>

            <div className="min-w-0 flex-1 space-y-4">
                <PresupuestoTable
                  data={presupuesto}
                  onChange={setPresupuesto}
                  onEditarApu={editable ? setItemApuAbierto : undefined}
                  onActualizarCantidadGuardada={editable ? handleActualizarCantidadGuardada : undefined}
                  onEliminarItem={editable ? handleEliminarItem : undefined}
                  idResaltado={itemResaltadoId}
                  soloLectura={!editable}
                  estadosApu={estadosApu}
                  motivosRechazo={motivosRechazo}
                  diferenciasLineas={diferenciasLineas}
                  onRevisarItem={puedeEditar ? handleAbrirRevisionDeItem : undefined}
                />

                <div className="flex items-center justify-end gap-3 border-t pt-4">
                  {!hayCambiosSinGuardar && idsConAlgoPendiente.length === 0 && (
                    <p className="mr-auto text-xs text-muted-foreground">
                      Cantidad y APU de ítems ya guardados se guardan solos, apenas
                      los editas -- este botón es solo para ítems nuevos (importados
                      o agregados a mano).
                    </p>
                  )}
                  {idsConAlgoPendiente.length > 0 && (
                    <p className="mr-auto text-xs text-amber-700">
                      {idsConAlgoPendiente.length} ítem(s) todavía no están listos -- aunque ya se
                      guardaron en la base, faltan insumos por aprobar. Usa &quot;Revisar pendientes&quot;
                      arriba.
                    </p>
                  )}
                  {puedeEditar && (
                    <>
                  <Button
                    variant="outline"
                    onClick={async () => {
                      // Si el presupuesto ya está en la base, este botón lo BORRA
                      // completo (todas las versiones): antes lo hacía sin preguntar
                      // y limpiaba la pantalla aunque el borrado fallara.
                      if (presupuestoDbId) {
                        const seguro = await confirmar(
                          "Esto BORRA de la base el presupuesto completo de este proyecto, con todas sus versiones e ítems. No se puede deshacer.\n\n¿Seguro que quieres borrarlo?",
                          { titulo: "Borrar el presupuesto", boton: "Borrar", peligro: true }
                        )
                        if (!seguro) return
                        try {
                          await EliminarPresupuesto(presupuestoDbId)
                        } catch (e) {
                          setError(e instanceof Error ? e.message : "No se pudo borrar el presupuesto.")
                          return
                        }
                      }
                      setPresupuesto([])
                      setPresupuestoDbId(null)
                      setViendoVersionActual(true)
                      setEstadoPresupuesto("Borrador")
                    }}
                    disabled={guardando}
                  >
                    Descartar y cargar otro
                  </Button>
                  <Button
                    onClick={() => handleGuardar()}
                    disabled={guardando || !hayCambiosSinGuardar || idsConAlgoPendiente.length > 0}
                    title={
                      idsConAlgoPendiente.length > 0
                        ? "Ya se guardó en la base, pero todavía faltan insumos por aprobar -- este botón no lo va a decir 'guardado' hasta que estén resueltos."
                        : undefined
                    }
                  >
                    {guardando
                      ? "Guardando..."
                      : idsConAlgoPendiente.length > 0
                        ? `Faltan ${idsConAlgoPendiente.length} por aprobar`
                        : hayCambiosSinGuardar
                          ? "Guardar en base de datos"
                          : "Todo guardado"}
                  </Button>

                    </>
                  )}
                  <Button variant="default" onClick={handleExportar} disabled={exportando}>
                    {exportando ? "Exportando..." : "Exportar"}
                  </Button>
                </div>
              </div>
          </>
        )}
      </main>
      </div>

      {itemApuAbierto && (
        <ApuEditorDialog
          open={!!itemApuAbierto}
          onOpenChange={(abierto) => {
            if (!abierto) setItemApuAbierto(null)
          }}
          presupuestoItemId={itemApuAbierto.id}
          codigo={itemApuAbierto.codigo}
          descripcion={itemApuAbierto.descripcion}
          unidad={itemApuAbierto.unidad}
          guardado={
            presupuesto.find((i) => i.id === itemApuAbierto.id)?.guardado ??
            itemApuAbierto.guardado
          }
          apuIdPendiente={presupuesto.find((i) => i.id === itemApuAbierto.id)?.apuId}
          onModalidadCambiada={alCambiarModalidad}
          onApuIdPendienteCreado={(apuId) => {
            setPresupuesto((prev) =>
              prev.map((i) => (i.id === itemApuAbierto.id ? { ...i, apuId } : i))
            )
          }}
          onValorActualizado={(valorUnitario) => {
          setPresupuesto((prev) =>
            prev.map((i) => {
              if (i.id !== itemApuAbierto.id) return i
              const total =
                i.cantidad != null && valorUnitario != null
                  ? i.cantidad * valorUnitario
                  : undefined
              return { ...i, valorUnitario, valorTotal: total }
            })
          )
        }}
        />
      )}

      {versionViendoId && editable && (
        <DesperdicioDialog
          open={dialogoDesperdicioAbierto}
          onOpenChange={setDialogoDesperdicioAbierto}
          versionId={versionViendoId}
          onGuardado={() => handleVerVersion(versionViendoId)}
        />
      )}
      {versionViendoId && editable && presupuestoDbId && (
        <ModalidadesDialog
          open={dialogoModalidadesAbierto}
          onOpenChange={setDialogoModalidadesAbierto}
          presupuestoId={presupuestoDbId}
          versionId={versionViendoId}
          nombreProyecto={proyectoActual?.codigo || proyectoActual?.nombre || "proyecto"}
          onAplicado={() => handleVerVersion(versionViendoId)}
        />
      )}
      <AgregarItemManualDialog
        open={dialogoAgregarAbierto}
        onOpenChange={setDialogoAgregarAbierto}
        itemsActuales={presupuesto}
        onAgregar={(item) => {
          handleAgregarManual(item)
          setDialogoAgregarAbierto(false)
        }}
      />

      <RevisionApuDialog
        open={dialogoRevisionAbierto}
        itemIds={idsDialogoRevision}
        tabInicial={tabInicialRevision}
        onCerrar={handleCerrarDialogoRevision}
        onCambio={(itemIds) => refrescarEstadosYValores(itemIds)}
        presupuestoId={viendoVersionActual ? presupuestoDbId : null}
        onModalidadCambiada={alCambiarModalidad}
        soloConvertirInsumoId={soloConvertirInsumo}
        onVerTodo={() => setSoloConvertirInsumo(null)}
      />
    </>
  )
}