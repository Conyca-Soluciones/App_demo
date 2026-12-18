"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { alDobleClic } from "@/components/ventana-detalle"

// Enter (o espacio) sobre la fila/tarjeta enfocada, no sobre un botón de adentro.
const alEnter = (abrir: () => void) => (e: React.KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return
  e.preventDefault()
  abrir()
}

// ---------------------------------------------------------------------------
// Tabla "tipo Excel" compartida (mismo diseño que /almacen/proveedores):
//   * table-fixed + ancho fijo por columna + truncate: los textos nunca se
//     montan; el texto completo queda en `title` (hover).
//   * encabezado azul fijo arriba; columnas `fija` fijas a la izquierda al
//     hacer scroll horizontal.
//   * con poco ANCHO DISPONIBLE (container query, no breakpoint de pantalla)
//     se vuelve una lista de tarjetas.
// Solo presentación: el filtrado, el orden y la paginación los hace quien la
// usa (así cada página conserva su propia lógica de datos).
// ---------------------------------------------------------------------------

export type ColumnaExcel<T> = {
  clave: string
  titulo: string
  ancho: number // px
  alinear?: "right" | "center"
  // Fija a la izquierda. Deben ser las PRIMERAS columnas.
  fija?: boolean
  // Absorbe el espacio sobrante cuando la tabla es más angosta que la
  // página (así el encabezado azul llega hasta el borde). `ancho` pasa a ser
  // su mínimo. Usar en UNA columna de texto largo (ej. Descripción).
  flexible?: boolean
  ordenable?: boolean // default true
  // Texto plano de la celda (para `title`, tarjeta y celda por defecto).
  texto: (fila: T) => string
  // Render propio (badge, botón...). Si no, se muestra `texto` truncado.
  celda?: (fila: T) => React.ReactNode
  claseCelda?: string
  // Valor para ordenar (números, fechas ISO); si no, se ordena por `texto`.
  valorOrden?: (fila: T) => string | number | null
  // Valor para un Excel descargado (pesos como número); si no, `texto`.
  valorExcel?: (fila: T) => string | number | null
}

export type OrdenExcel = { clave: string; dir: "asc" | "desc" }

// Las mismas clases de TablaExcel para tablas hechas a mano con <table> que no
// pueden ser TablaExcel (filas con campos para llenar, de alto variable).
export const CLASE_MARCO_EXCEL = "overflow-auto rounded-lg border"
export const CLASE_TABLA_EXCEL = "w-full border-separate border-spacing-0 text-sm"
export const CLASE_ENCABEZADO_EXCEL =
  "sticky top-0 z-20 border-r border-b border-primary-foreground/15 bg-primary px-3 py-2.5 text-left text-xs font-medium text-primary-foreground last:border-r-0"
export const CLASE_CELDA_EXCEL = "border-r border-b px-3 py-2 align-top last:border-r-0"

type Props<T> = {
  filas: T[]
  columnas: ColumnaExcel<T>[]
  claveFila: (fila: T) => string
  orden?: OrdenExcel | null
  onOrdenar?: (clave: string) => void
  onDobleClickFila?: (fila: T) => void
  tituloFila?: string // tooltip de la fila (ej. "Doble clic para editar")
  tarjeta: {
    titulo: (fila: T) => React.ReactNode
    subtitulo?: (fila: T) => React.ReactNode
    esquina?: (fila: T) => React.ReactNode // arriba a la derecha (badge, botón)
    campos: string[] // claves de `columnas` que se listan en la tarjeta
  }
  // Alto máximo de la tabla (scroll interno con encabezado fijo).
  claseAltoMax?: string
  // Fondo de la fila (ej. urgente en ámbar); reemplaza el fondo normal.
  fondoFila?: (fila: T) => string | undefined
  // Celdas vacías en blanco en vez de "—" (tablas con filas que agrupan,
  // como la vista detallada de órdenes de compra).
  vacioEnBlanco?: boolean
  // Texto en hasta dos líneas en vez de cortado en una (tablas de A&F, 2026-11-13).
  dosLineas?: boolean
  // Alto hasta el final de su contenedor (el mismo margen abajo que a los lados) en vez
  // del alto máximo fijo, con el scroll DENTRO de la tabla (así la fila de títulos queda
  // fija). El contenedor tiene que ser columna flex con alto (flex min-h-0 flex-1 flex-col).
  altoContenedor?: boolean
  // Sin scroll de lado mientras quepa (2026-11-24/25): las columnas `fija` conservan su
  // `ancho` y las demás se reparten el resto en proporción a su `ancho` (se mide el ancho
  // disponible). Se encogen como mucho hasta el 85 % de su `ancho`; si ni así cabe (ventana
  // angosta, filtros abiertos), vuelve el scroll de lado como en las demás tablas.
  // Por debajo de @3xl sigue pasando a tarjetas.
  ajustarAncho?: boolean
  // Ancho disponible hasta el que salen tarjetas: 3xl = 768 px (lo normal), 5xl = 1024 px,
  // portatil = 1216 px (lo que queda en una pantalla de 1280). Para las tablas con botones
  // al final (aprobaciones): en una tablet o un celular que se abre quedaban cortados.
  // La suma de los anchos de las columnas no debe pasar de ese límite.
  tarjetasHasta?: "3xl" | "5xl" | "portatil"
}

const CLASE_TABLA_HASTA = { "3xl": "@3xl:block", "5xl": "@5xl:block", portatil: "@[76rem]:block" }
const CLASE_TARJETAS_HASTA = { "3xl": "@3xl:hidden", "5xl": "@5xl:hidden", portatil: "@[76rem]:hidden" }

// En la tarjeta el dato se ve completo: lo que en la celda se corta en una o dos
// líneas aquí baja de línea, y las filas de botones también.
const CLASE_VALOR_TARJETA =
  "min-w-0 break-words [&_.truncate:not(button_*)]:overflow-visible [&_.truncate:not(button_*)]:whitespace-normal [&_.line-clamp-2]:line-clamp-none [&_div.flex:has(>button)]:flex-wrap"

export function TablaExcel<T>({
  filas,
  columnas,
  claveFila,
  orden,
  onOrdenar,
  onDobleClickFila,
  tituloFila,
  tarjeta,
  claseAltoMax = "max-h-[calc(100svh-19.5rem)]",
  fondoFila,
  vacioEnBlanco = false,
  dosLineas = false,
  altoContenedor = false,
  ajustarAncho = false,
  tarjetasHasta = "3xl",
}: Props<T>) {
  // Offset izquierdo de cada columna fija: suma de los anchos anteriores.
  const izquierda = new Map<string, number>()
  let acumulado = 0
  for (const c of columnas) {
    if (!c.fija) break
    izquierda.set(c.clave, acumulado)
    acumulado += c.ancho
  }
  const ultimaFija = [...izquierda.keys()].at(-1)
  const anchoTabla = columnas.reduce((acc, c) => acc + c.ancho, 0)
  const anchoFijas = columnas.reduce((acc, c) => acc + (c.fija ? c.ancho : 0), 0)
  const anchoResto = Math.max(anchoTabla - anchoFijas, 1)
  // ajustarAncho: ancho real del marco de la tabla (cambia con la ventana y los filtros).
  const marcoRef = useRef<HTMLDivElement>(null)
  const [anchoMarco, setAnchoMarco] = useState<number | null>(null)
  useEffect(() => {
    const el = marcoRef.current
    if (!ajustarAncho || !el) return
    const medir = () => setAnchoMarco(el.clientWidth > 0 ? el.clientWidth : null)
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ajustarAncho])
  const MINIMO_AJUSTE = 0.85
  const factorAjuste = anchoMarco ? Math.max((anchoMarco - anchoFijas) / anchoResto, MINIMO_AJUSTE) : null
  const anchoColumna = (c: ColumnaExcel<T>): number | string =>
    c.fija ? c.ancho : factorAjuste ? Math.floor(c.ancho * factorAjuste) : `${(c.ancho / anchoTabla) * 100}%`
  // Si no cabe ni encogida, la tabla mide la suma (y aparece el scroll de lado).
  const anchoMinimoAjustado = factorAjuste ? anchoFijas + Math.floor(anchoResto * factorAjuste) : undefined
  const columnaPorClave = new Map(columnas.map((c) => [c.clave, c]))

  const alineacion = (a?: "right" | "center") =>
    a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left"

  return (
    <div className={altoContenedor ? "@container flex min-h-0 flex-1 flex-col" : "@container"}>
      {/* ---------- Tabla (cuando hay espacio) ---------- */}
      {/* altoContenedor: alto de sus filas, pero se encoge hasta el espacio que hay
          (min-h-0) y ahí hace scroll por dentro: el encabezado sticky sigue visible. */}
      <div ref={marcoRef} className={`hidden overflow-auto rounded-lg border ${CLASE_TABLA_HASTA[tarjetasHasta]} ${altoContenedor ? "min-h-0" : claseAltoMax}`}>
        {/* Ancho = todo el disponible, nunca menos que la suma de columnas
            (si no cabe, aparece el scroll horizontal). Con table-fixed, la
            columna sin ancho declarado (`flexible`) se queda con el sobrante. */}
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-sm"
          style={ajustarAncho ? (anchoMinimoAjustado ? { minWidth: anchoMinimoAjustado } : undefined) : { minWidth: anchoTabla }}
        >
          <colgroup>
            {columnas.map((c) => (
              <col
                key={c.clave}
                style={
                  ajustarAncho
                    ? { width: anchoColumna(c) }
                    : c.flexible
                      ? undefined
                      : { width: c.ancho }
                }
              />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columnas.map((c) => {
                const izq = izquierda.get(c.clave)
                const activa = orden?.clave === c.clave
                const ordenable = onOrdenar && c.ordenable !== false
                const contenido = (
                  <>
                    <span className="truncate">{c.titulo}</span>
                    {ordenable &&
                      (activa ? (
                        orden!.dir === "asc" ? <ArrowUp className="size-3 shrink-0" /> : <ArrowDown className="size-3 shrink-0" />
                      ) : (
                        <ArrowUpDown className="size-3 shrink-0 opacity-40" />
                      ))}
                  </>
                )
                const claseJustificar =
                  c.alinear === "right" ? "justify-end" : c.alinear === "center" ? "justify-center" : ""
                return (
                  <th
                    key={c.clave}
                    scope="col"
                    aria-sort={activa ? (orden!.dir === "asc" ? "ascending" : "descending") : undefined}
                    style={izq !== undefined ? { left: izq } : undefined}
                    className={`sticky top-0 border-r border-b border-primary-foreground/15 bg-primary p-0 text-xs font-medium text-primary-foreground last:border-r-0 ${
                      izq !== undefined ? "z-30" : "z-20"
                    } ${c.clave === ultimaFija ? "shadow-[2px_0_0_0_var(--border)]" : ""}`}
                  >
                    {ordenable ? (
                      <button
                        type="button"
                        onClick={() => onOrdenar!(c.clave)}
                        className={`flex w-full items-center gap-1 ${ajustarAncho ? "px-2" : "px-3"} py-2.5 ${claseJustificar}`}
                      >
                        {contenido}
                      </button>
                    ) : (
                      <div className={`flex w-full items-center gap-1 ${ajustarAncho ? "px-2" : "px-3"} py-2.5 ${claseJustificar}`}>{contenido}</div>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {filas.map((fila) => (
              <tr
                key={claveFila(fila)}
                className={`group ${onDobleClickFila ? "cursor-pointer focus-visible:outline-2 focus-visible:outline-ring" : ""}`}
                onDoubleClick={onDobleClickFila ? alDobleClic(() => onDobleClickFila(fila)) : undefined}
                // Con teclado: Tab hasta la fila y Enter la abre.
                tabIndex={onDobleClickFila ? 0 : undefined}
                onKeyDown={onDobleClickFila ? alEnter(() => onDobleClickFila(fila)) : undefined}
                title={tituloFila}
              >
                {columnas.map((c) => {
                  const izq = izquierda.get(c.clave)
                  const texto = c.texto(fila)
                  const fondo = fondoFila?.(fila) ?? "bg-background"
                  return (
                    <td
                      key={c.clave}
                      style={izq !== undefined ? { left: izq } : undefined}
                      className={`h-9 max-w-0 border-r border-b ${fondo} p-0 align-middle last:border-r-0 group-hover:bg-muted ${
                        izq !== undefined ? "sticky z-10" : ""
                      } ${c.clave === ultimaFija ? "shadow-[2px_0_0_0_var(--border)]" : ""}`}
                    >
                      {c.celda ? (
                        <div className={`flex min-w-0 items-center py-1 ${ajustarAncho ? "overflow-hidden px-2" : "px-3"} ${alineacion(c.alinear)} ${
                          c.alinear === "right" ? "justify-end" : c.alinear === "center" ? "justify-center" : ""
                        } ${c.claseCelda ?? ""}`}>
                          {c.celda(fila)}
                        </div>
                      ) : (
                        <div
                          className={`${dosLineas ? "line-clamp-2 break-words" : "truncate"} ${ajustarAncho ? "px-2" : "px-3"} py-2 ${alineacion(c.alinear)} ${c.claseCelda ?? ""}`}
                          title={texto || undefined}
                        >
                          {texto || (vacioEnBlanco ? null : <span className="text-muted-foreground/60">—</span>)}
                        </div>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ---------- Tarjetas (poco espacio) ---------- */}
      <ul className={`grid items-start gap-3 @2xl:grid-cols-2 ${CLASE_TARJETAS_HASTA[tarjetasHasta]} ${altoContenedor ? "min-h-0 overflow-auto" : ""}`}>
        {filas.map((fila) => (
          <li
            key={claveFila(fila)}
            className={`overflow-hidden rounded-lg border ${fondoFila?.(fila) ?? ""} ${
              onDobleClickFila ? "cursor-pointer focus-visible:outline-2 focus-visible:outline-ring" : ""
            }`}
            // Las tarjetas salen en pantallas angostas (celular, tablet): ahí el
            // doble toque no es natural, así que un toque las abre.
            onClick={onDobleClickFila ? alDobleClic(() => onDobleClickFila(fila)) : undefined}
            role={onDobleClickFila ? "button" : undefined}
            tabIndex={onDobleClickFila ? 0 : undefined}
            onKeyDown={onDobleClickFila ? alEnter(() => onDobleClickFila(fila)) : undefined}
            title={tituloFila}
          >
            <div className="flex items-start gap-2 border-b bg-muted/40 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-medium break-words">{tarjeta.titulo(fila)}</div>
                {tarjeta.subtitulo && <div className="text-xs text-muted-foreground">{tarjeta.subtitulo(fila)}</div>}
              </div>
              {tarjeta.esquina && <div className="shrink-0">{tarjeta.esquina(fila)}</div>}
            </div>
            <dl className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] text-sm">
              {tarjeta.campos.map((clave) => {
                const c = columnaPorClave.get(clave)
                if (!c) return null
                const texto = c.texto(fila)
                const valor = c.celda ? c.celda(fila) : texto
                // Los botones van abajo, a todo el ancho de la tarjeta (al lado del
                // título no cabían y se cortaban); sin botones no hay fila.
                if (clave === "acciones") {
                  return valor ? (
                    <dd key={clave} className={`col-span-2 px-3 py-2 ${CLASE_VALOR_TARJETA}`}>
                      {valor}
                    </dd>
                  ) : null
                }
                return (
                  <div key={clave} className="contents">
                    <dt className="border-b px-3 py-2 text-xs break-words text-muted-foreground">{c.titulo}</dt>
                    <dd className={`border-b px-3 py-2 ${CLASE_VALOR_TARJETA} ${c.claseCelda ?? ""}`}>
                      {valor || <span className="text-muted-foreground/60">—</span>}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Paginación compartida (mismo estilo en todas las tablas).
export function PaginacionExcel({
  pagina,
  totalPaginas,
  onCambiar,
}: {
  pagina: number
  totalPaginas: number
  onCambiar: (pagina: number) => void
}) {
  if (totalPaginas <= 1) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
      <span className="tabular-nums">
        Página {pagina} de {totalPaginas}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onCambiar(Math.max(1, pagina - 1))}
          disabled={pagina === 1}
          className="rounded-md border px-3 py-1.5 hover:bg-muted disabled:opacity-40"
        >
          Anterior
        </button>
        <button
          type="button"
          onClick={() => onCambiar(Math.min(totalPaginas, pagina + 1))}
          disabled={pagina === totalPaginas}
          className="rounded-md border px-3 py-1.5 hover:bg-muted disabled:opacity-40"
        >
          Siguiente
        </button>
      </div>
    </div>
  )
}

// Orden por columna de lo que ya está en pantalla (la página cargada o una
// lista que se trae completa). Clic en el encabezado: asc -> desc. Las claves
// se calculan una vez por fila (n log n, no n² comparaciones de texto).
export function useOrdenExcel<T>(filas: T[], columnas: ColumnaExcel<T>[], inicial: OrdenExcel | null = null) {
  const [orden, setOrden] = useState<OrdenExcel | null>(inicial)
  const ordenadas = useMemo(() => {
    if (!orden) return filas
    const col = columnas.find((c) => c.clave === orden.clave)
    if (!col) return filas
    const claves = filas.map((f) => {
      const v = col.valorOrden ? col.valorOrden(f) : col.texto(f)
      return typeof v === "string" ? v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase() : v
    })
    const indices = filas.map((_, i) => i)
    const factor = orden.dir === "asc" ? 1 : -1
    indices.sort((a, b) => {
      const x = claves[a]
      const y = claves[b]
      if (x == null || x === "") return y == null || y === "" ? 0 : 1
      if (y == null || y === "") return -1
      return (x < y ? -1 : x > y ? 1 : 0) * factor
    })
    return indices.map((i) => filas[i])
  }, [filas, columnas, orden])
  const ordenar = (clave: string) =>
    setOrden((o) => (o?.clave === clave ? { clave, dir: o.dir === "asc" ? "desc" : "asc" } : { clave, dir: "asc" }))
  return { ordenadas, orden, ordenar }
}
