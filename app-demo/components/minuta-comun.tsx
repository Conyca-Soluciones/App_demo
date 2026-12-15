"use client"

import { CampoFecha } from "@/components/ui/campo-fecha"
import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ExternalLink, Loader2, PencilLine, Plus, RefreshCw, Trash2 } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { leerNumero, pesos } from "@/lib/contratos"
import { formatearFechaSinHora } from "@/lib/fechas"
import { totalItemsMinuta, type ItemAnexoMinuta, type OrigenDato } from "@/lib/minuta-mano-obra"
import type { AmparoGarantia } from "@/lib/minuta-suministro"
import { nombreDatoMinuta } from "@/lib/minuta-base"

// ---------------------------------------------------------------------------
// Piezas comunes de los editores de minuta (mano de obra, arrendamiento...):
// origen de cada dato, campos, listas editables y la
// vista previa del PDF. Cada editor arma sus secciones con esto.
// ---------------------------------------------------------------------------

export const claseCampo =
  "h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
export const claseArea =
  "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"

// Origen de cada dato: plantilla (texto de Jurídica), solicitud (datos de la
// solicitud, el contratista o el proyecto) o falta (rojo). Lo escrito o
// cambiado a mano queda sin color.
export const ORIGEN: Record<OrigenDato, { etiqueta: string; chip: string; borde: string; ayuda: string }> = {
  plantilla: {
    etiqueta: "Plantilla",
    chip: "bg-slate-100 text-slate-700 ring-slate-300",
    borde: "border-l-4 border-l-slate-400",
    ayuda: "Texto que trae la plantilla de Jurídica.",
  },
  solicitud: {
    etiqueta: "Solicitud",
    chip: "bg-sky-100 text-sky-800 ring-sky-300",
    borde: "border-l-4 border-l-sky-500",
    ayuda: "Dato de la solicitud, el contratista o el proyecto.",
  },
  editado: {
    etiqueta: "Editado",
    chip: "",
    borde: "",
    ayuda: "Escrito o cambiado a mano en la minuta (sin color).",
  },
  vacio: {
    etiqueta: "Falta",
    chip: "bg-red-100 text-red-800 ring-red-300",
    borde: "border-l-4 border-l-red-500 bg-red-50/40",
    ayuda: "Falta llenarlo: en el PDF sale como raya.",
  },
}

export function ChipOrigen({ origen }: { origen: OrigenDato }) {
  if (origen === "editado") return null
  const o = ORIGEN[origen]
  return (
    <span title={o.ayuda} className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-[10px] font-medium ring-1 ${o.chip}`}>
      {o.etiqueta}
    </span>
  )
}

export function LeyendaOrigen() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">Origen de cada dato:</span>
      {(["plantilla", "solicitud", "vacio"] as OrigenDato[]).map((o) => (
        <span key={o} className="flex items-center gap-1">
          <ChipOrigen origen={o} /> {ORIGEN[o].ayuda}
        </span>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- cambios sin guardar
// Antes, cerrar el contrato o pasar a la pestaña "Solicitud" desmontaba el
// editor y lo que no se había guardado se perdía sin avisar (2026-12-15). Ahora
// el editor abierto se anota aquí y el detalle del contrato lo guarda antes de
// cerrarse, de cambiar de pestaña o de enviar la minuta. Solo hay un editor a la vez.
let pendiente: { guardar: () => Promise<string | null> } | null = null

// `guardar` devuelve null si guardó, o el mensaje del error.
export function useMinutaSinGuardar(cambios: boolean, guardar: () => Promise<string | null>) {
  useEffect(() => {
    if (!cambios) return
    const mio = { guardar }
    pendiente = mio
    return () => {
      if (pendiente === mio) pendiente = null
    }
  })
  // Cerrar o recargar la página del navegador.
  useEffect(() => {
    if (!cambios) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", avisar)
    return () => window.removeEventListener("beforeunload", avisar)
  }, [cambios])
}

// Guarda lo que esté pendiente. null = nada pendiente o quedó guardado.
export const guardarMinutaPendiente = async (): Promise<string | null> => (pendiente ? pendiente.guardar() : null)

// Abre la sección de cláusulas para escribir en ellas (ClausulasMinutaEditor).
export const EVENTO_ESCRIBIR_CLAUSULAS = "minuta-escribir-clausulas"
export function BotonEscribirClausulas() {
  return (
    <Button type="button" size="sm" variant="outline" onClick={() => window.dispatchEvent(new Event(EVENTO_ESCRIBIR_CLAUSULAS))}>
      <PencilLine className="size-4" /> Escribir en las cláusulas
    </Button>
  )
}

// La solicitud cambió después de guardar la minuta y estos datos Jurídica los
// había editado a mano: no se actualizaron solos (lib/minuta-base.ts).
export function AvisoCambiosSolicitud({ claves }: { claves?: string[] }) {
  if (!claves || claves.length === 0) return null
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      <p className="font-medium">La solicitud cambió después de guardar la minuta.</p>
      <p>
        Los datos que no se habían editado ya se actualizaron. Estos los editaste a mano y se dejaron como estaban: revísalos (debajo de
        cada uno está lo que dice la solicitud y «Usar este»): {claves.map(nombreDatoMinuta).join(", ")}.
      </p>
    </div>
  )
}

export function Seccion({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border bg-background p-4">
      <div>
        <h3 className="text-sm font-semibold">{titulo}</h3>
        {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
      </div>
      {children}
    </section>
  )
}

// Campo de una línea o de varias (filas) con su etiqueta y el chip de origen.
// `data-foco` dice qué dato del PDF es cada campo: el editor lo lee al entrar
// al campo y la vista previa lo resalta (ver useVistaPreviaMinuta).
const focoDeId = (id: string) => id.replace(/^minuta-/, "")

export function CampoMinuta(props: {
  id: string
  foco?: string
  etiqueta: string
  valor: string
  origen: OrigenDato
  onChange: (valor: string) => void
  disabled: boolean
  tipo?: string
  placeholder?: string
  ayuda?: string
  ancho?: boolean
  filas?: number
  // Cómo lo llena la solicitud (o la plantilla): si se editó a mano, sale debajo
  // con «Usar este», para que un cambio de la solicitud no pase desapercibido.
  inicial?: string
}) {
  const { id, foco, etiqueta, valor, origen, onChange, disabled, tipo, placeholder, ayuda, ancho, filas, inicial } = props
  const mostrarInicial = origen === "editado" && Boolean(inicial?.trim()) && inicial!.trim() !== valor.trim()
  return (
    <div className={`min-w-0 space-y-1 ${ancho || filas ? "sm:col-span-2" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
          {etiqueta}
        </label>
        <ChipOrigen origen={origen} />
      </div>
      {filas ? (
        <textarea
          id={id}
          data-foco={foco ?? focoDeId(id)}
          rows={filas}
          value={valor}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={`${claseArea} ${ORIGEN[origen].borde}`}
        />
      ) : tipo === "date" ? (
        // dd/mm/aaaa siempre (el calendario nativo sale en el idioma del navegador).
        <CampoFecha
          id={id}
          data-foco={foco ?? focoDeId(id)}
          value={valor}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          sinEstilo
          className={`${claseCampo} ${ORIGEN[origen].borde}`}
        />
      ) : (
        <input
          id={id}
          data-foco={foco ?? focoDeId(id)}
          type={tipo ?? "text"}
          value={valor}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={`${claseCampo} ${ORIGEN[origen].borde}`}
        />
      )}
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
      {mostrarInicial && (
        <p className="rounded border border-sky-200 bg-sky-50 px-2 py-1 text-xs text-sky-900">
          <span className="font-medium">Según la solicitud o la plantilla:</span> «{tipo === "date" ? formatearFechaSinHora(inicial!) : inicial}»{" "}
          {!disabled && (
            <button type="button" className="font-medium underline underline-offset-2" onClick={() => onChange(inicial!)}>
              Usar este
            </button>
          )}
        </p>
      )}
    </div>
  )
}

// Selector con chip de origen (vacío = "Falta").
export function SelectorMinuta<T extends string>(props: {
  id: string
  foco?: string
  etiqueta: string
  valor: T | ""
  opciones: { valor: T; titulo: string }[]
  origen: OrigenDato
  onChange: (valor: T | "") => void
  disabled: boolean
  ancho?: boolean
}) {
  const { id, foco, etiqueta, valor, opciones, origen, onChange, disabled, ancho } = props
  return (
    <div className={`min-w-0 space-y-1 ${ancho ? "sm:col-span-2" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
          {etiqueta}
        </label>
        <ChipOrigen origen={origen} />
      </div>
      <select id={id} data-foco={foco ?? focoDeId(id)} value={valor} onChange={(e) => onChange(e.target.value as T | "")} disabled={disabled} className={`${claseCampo} ${ORIGEN[origen].borde}`}>
        <option value="">— Elige —</option>
        {opciones.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.titulo}
          </option>
        ))}
      </select>
    </div>
  )
}

// Lista de renglones editables (obligaciones, requisitos, causales...): subir,
// bajar, quitar y agregar.
export function ListaEditable(props: {
  // Clave de la lista en la minuta: cada renglón es "clave:posición".
  foco?: string
  items: string[]
  onChange: (items: string[]) => void
  marcador: (i: number) => string
  origen: (texto: string) => OrigenDato
  textoAgregar: string
  editable: boolean
  guardando: boolean
}) {
  const { foco, items, onChange, marcador, origen, textoAgregar, editable, guardando } = props
  const deshabilitado = !editable || guardando
  const mover = (i: number, d: -1 | 1) => {
    const copia = [...items]
    ;[copia[i], copia[i + d]] = [copia[i + d], copia[i]]
    onChange(copia)
  }
  return (
    <div className="space-y-2">
      {items.map((t, i) => {
        const o = origen(t)
        return (
          <div key={i} className="flex items-start gap-2">
            <div className="flex w-16 shrink-0 flex-col items-end gap-1 pt-1.5">
              <span className="text-xs text-muted-foreground tabular-nums">{marcador(i)}</span>
              <ChipOrigen origen={o} />
            </div>
            <textarea
              rows={2}
              value={t}
              data-foco={foco ? `${foco}:${i}` : undefined}
              aria-label={`${textoAgregar} ${i + 1}`}
              onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
              disabled={deshabilitado}
              className={`${claseArea} flex-1 ${ORIGEN[o].borde}`}
            />
            {editable && (
              <div className="flex flex-col">
                <Button type="button" size="icon-sm" variant="ghost" aria-label="Subir" disabled={guardando || i === 0} onClick={() => mover(i, -1)}>
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label="Bajar" disabled={guardando || i === items.length - 1} onClick={() => mover(i, 1)}>
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label="Quitar" disabled={guardando} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  <Trash2 className="size-3.5 text-destructive" />
                </Button>
              </div>
            )}
          </div>
        )
      })}
      {editable && (
        <Button type="button" size="sm" variant="outline" disabled={guardando} onClick={() => onChange([...items, ""])}>
          <Plus className="size-4" /> {textoAgregar}
        </Button>
      )}
    </div>
  )
}

// Tabla de actividades o ítems con cantidad y valor unitario (anexo de mano
// de obra, especificaciones de suministro). Origen por fila: igual a la
// solicitud, editada o vacía.
export function TablaItemsMinuta(props: {
  items: ItemAnexoMinuta[]
  porDefecto: ItemAnexoMinuta[]
  onChange: (items: ItemAnexoMinuta[]) => void
  editable: boolean
  guardando: boolean
  etiqueta?: string
}) {
  const { items, porDefecto, onChange, editable, guardando, etiqueta = "Actividad" } = props
  const deshabilitado = !editable || guardando
  const totalAnexo = totalItemsMinuta(items)
  const cambiarItem = (i: number, cambio: Partial<ItemAnexoMinuta>) => onChange(items.map((it, j) => (j === i ? { ...it, ...cambio } : it)))
  return (
    <>
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full min-w-[620px] text-sm">
        <thead>
          <tr className="bg-muted/60 text-left text-xs">
            <th className="px-2 py-1.5">{etiqueta}</th>
            <th className="w-20 px-2 py-1.5">Unidad</th>
            <th className="w-24 px-2 py-1.5 text-right">Cantidad</th>
            <th className="w-32 px-2 py-1.5 text-right">Valor unitario</th>
            <th className="w-32 px-2 py-1.5 text-right">Total</th>
            {editable && <th className="w-10" />}
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => {
            const c = leerNumero(it.cantidad)
            const v = leerNumero(it.valorUnitario)
            const original = porDefecto[i]
            const origenFila: OrigenDato =
              !it.actividad.trim() && !it.cantidad.trim()
                ? "vacio"
                : original &&
                    original.actividad === it.actividad &&
                    original.unidad === it.unidad &&
                    original.cantidad === it.cantidad &&
                    original.valorUnitario === it.valorUnitario
                  ? "solicitud"
                  : "editado"
            return (
              <tr key={i} data-foco={`items:${i}`} className={`border-t align-top ${ORIGEN[origenFila].borde}`}>
                <td className="p-1">
                  <div className="px-1 pb-1">
                    <ChipOrigen origen={origenFila} />
                  </div>
                  <textarea
                    rows={2}
                    aria-label={`${etiqueta} ${i + 1}`}
                    value={it.actividad}
                    onChange={(e) => cambiarItem(i, { actividad: e.target.value })}
                    disabled={deshabilitado}
                    className={claseArea}
                  />
                </td>
                <td className="p-1">
                  <input aria-label={`Unidad ${i + 1}`} value={it.unidad} onChange={(e) => cambiarItem(i, { unidad: e.target.value })} disabled={deshabilitado} className={claseCampo} />
                </td>
                <td className="p-1">
                  <input
                    aria-label={`Cantidad ${i + 1}`}
                    inputMode="decimal"
                    value={it.cantidad}
                    onChange={(e) => cambiarItem(i, { cantidad: e.target.value })}
                    disabled={deshabilitado}
                    className={`${claseCampo} text-right tabular-nums ${it.cantidad.trim() && c === null ? "border-destructive" : ""}`}
                  />
                </td>
                <td className="p-1">
                  <input
                    aria-label={`Valor unitario ${i + 1}`}
                    inputMode="decimal"
                    value={it.valorUnitario}
                    onChange={(e) => cambiarItem(i, { valorUnitario: e.target.value })}
                    disabled={deshabilitado}
                    className={`${claseCampo} text-right tabular-nums ${it.valorUnitario.trim() && v === null ? "border-destructive" : ""}`}
                  />
                </td>
                <td className="px-2 py-2.5 text-right tabular-nums">{c !== null && v !== null ? pesos(Math.round(c * v * 100) / 100) : "—"}</td>
                {editable && (
                  <td className="p-1">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Quitar fila"
                      disabled={guardando}
                      onClick={() => onChange(items.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="size-3.5 text-destructive" />
                    </Button>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t bg-muted/40 font-medium">
            <td colSpan={4} className="px-2 py-1.5 text-right">
              Total
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums">{pesos(totalAnexo)}</td>
            {editable && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
    {editable && (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={guardando}
        onClick={() => onChange([...items, { actividad: "", unidad: "", cantidad: "", valorUnitario: "" }])}
      >
        <Plus className="size-4" /> Agregar {etiqueta.toLowerCase()}
      </Button>
    )}
    </>
  )
}

// Tabla de amparos de la garantía (amparo, % y vigencia). Origen por fila:
// igual a la plantilla, editada o incompleta.
export function TablaAmparosMinuta(props: {
  amparos: AmparoGarantia[]
  porDefecto: AmparoGarantia[]
  onChange: (amparos: AmparoGarantia[]) => void
  editable: boolean
  guardando: boolean
}) {
  const { amparos, porDefecto, onChange, editable, guardando } = props
  const deshabilitado = !editable || guardando
  const mismoAmparo = (a: AmparoGarantia, b: AmparoGarantia | undefined) =>
    Boolean(b) && a.amparo === b!.amparo && a.porcentaje === b!.porcentaje && a.vigencia === b!.vigencia
  const cambiarAmparo = (i: number, cambio: Partial<AmparoGarantia>) => onChange(amparos.map((a, j) => (j === i ? { ...a, ...cambio } : a)))
  return (
    <div className="space-y-2">
      {amparos.map((a, i) => {
        const original = porDefecto[i]
        const origen: OrigenDato = !a.amparo.trim() || !a.porcentaje.trim() ? "vacio" : mismoAmparo(a, original) ? "plantilla" : "editado"
        return (
          <div key={i} data-foco={`amparos:${i}`} className={`grid gap-2 rounded-md border p-2 sm:grid-cols-[minmax(0,1.2fr)_6rem_minmax(0,1.5fr)_auto] ${ORIGEN[origen].borde}`}>
            <input
              aria-label={`Amparo ${i + 1}`}
              value={a.amparo}
              onChange={(e) => cambiarAmparo(i, { amparo: e.target.value })}
              disabled={deshabilitado}
              placeholder="Amparo"
              className={claseCampo}
            />
            <input
              aria-label={`Porcentaje del amparo ${i + 1}`}
              inputMode="decimal"
              value={a.porcentaje}
              onChange={(e) => cambiarAmparo(i, { porcentaje: e.target.value })}
              disabled={deshabilitado}
              placeholder="%"
              className={`${claseCampo} text-right`}
            />
            <input
              aria-label={`Vigencia del amparo ${i + 1}`}
              value={a.vigencia}
              onChange={(e) => cambiarAmparo(i, { vigencia: e.target.value })}
              disabled={deshabilitado}
              placeholder="Vigencia"
              className={claseCampo}
            />
            <div className="flex items-center gap-1">
              <ChipOrigen origen={origen} />
              {editable && (
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Quitar amparo"
                  disabled={guardando}
                  onClick={() => onChange(amparos.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-3.5 text-destructive" />
                </Button>
              )}
            </div>
          </div>
        )
      })}
      {editable && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={guardando}
          onClick={() => onChange([...amparos, { amparo: "", porcentaje: "", vigencia: "" }])}
        >
          <Plus className="size-4" /> Agregar amparo
        </Button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- PDF
// El PDF se genera en el servidor con lo que está en pantalla (POST con la
// minuta): la vista previa y la descarga muestran cambios aún sin guardar. La
// ruta elige la plantilla según el tipo del contrato.
export type PdfMinuta = { blob: Blob; pagina: number | null; altura: number | null }

// `foco` (solo la vista previa): el dato que se está editando sale resaltado y
// la ruta dice en qué página y a qué altura quedó.
// `ruta`: otra ruta de PDF con el mismo contrato de entrada y salida (el otrosí).
export async function generarPdfMinuta(id: string, minuta: unknown, signal?: AbortSignal, foco?: string | null, ruta?: string): Promise<PdfMinuta> {
  const r = await fetch(ruta ?? `/contratos/pre-aprobacion/${id}/minuta`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ minuta, ...(foco ? { foco } : {}) }),
    signal,
  })
  const tipo = r.headers.get("Content-Type") ?? ""
  if (!r.ok || !tipo.includes("application/pdf")) {
    const cuerpo = tipo.includes("json") ? await r.json().catch(() => null) : null
    throw new Error(cuerpo?.error ?? "No se pudo generar el PDF.")
  }
  const numero = (h: string) => {
    const n = Number(r.headers.get(h))
    return r.headers.has(h) && Number.isFinite(n) ? n : null
  }
  return { blob: await r.blob(), pagina: numero("X-Minuta-Pagina"), altura: numero("X-Minuta-Altura") }
}

export async function descargarPdfMinuta(id: string, minuta: unknown, nombreArchivo: string, ruta?: string) {
  const { blob } = await generarPdfMinuta(id, minuta, undefined, null, ruta)
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = nombreArchivo
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// Lee el dato de un campo al entrar en él (onFocus del editor): el elemento o
// su contenedor más cercano con data-foco.
export const focoDeEvento = (e: React.FocusEvent) => (e.target as HTMLElement).closest<HTMLElement>("[data-foco]")?.dataset.foco ?? null

// Vista previa: se vuelve a generar un momento después del último cambio, o
// enseguida al pasar a otro campo (`foco`): ese dato sale resaltado y el
// visor abre en su página, ajustada a la página completa. `refrescar` la genera otra vez.
export function useVistaPreviaMinuta(id: string, minuta: unknown, foco?: string | null, ruta?: string) {
  const [vista, setVista] = useState<{ url: string | null; cargando: boolean; error: string | null; pagina: number | null }>({
    url: null,
    cargando: false,
    error: null,
    pagina: null,
  })
  const [vuelta, setVuelta] = useState(0)
  const urlVista = useRef<string | null>(null)
  const minutaAnterior = useRef<unknown>(null)

  useEffect(() => {
    if (!minuta) return
    const control = new AbortController()
    // Si solo cambió el campo, no hay que esperar a que se termine de escribir.
    const espera = minutaAnterior.current === minuta ? 200 : 900
    minutaAnterior.current = minuta
    const t = setTimeout(() => {
      setVista((v) => ({ ...v, cargando: true, error: null }))
      generarPdfMinuta(id, minuta, control.signal, foco, ruta)
        .then(({ blob, pagina }) => {
          const url = URL.createObjectURL(blob)
          if (urlVista.current) URL.revokeObjectURL(urlVista.current)
          urlVista.current = url
          // El visor del navegador abre en la página del dato resaltado,
          // completa (ajustada a la página, sin acercar).
          const destino = pagina ? `#page=${pagina}&view=Fit` : ""
          setVista({ url: url + destino, cargando: false, error: null, pagina })
        })
        .catch((e) => {
          if (control.signal.aborted) return
          setVista((v) => ({ ...v, cargando: false, error: e instanceof Error ? e.message : "No se pudo generar la vista previa." }))
        })
    }, espera)
    return () => {
      clearTimeout(t)
      control.abort()
    }
  }, [minuta, id, vuelta, foco, ruta])

  useEffect(
    () => () => {
      if (urlVista.current) URL.revokeObjectURL(urlVista.current)
    },
    []
  )

  return { vista, refrescar: () => setVuelta((n) => n + 1) }
}

export function PanelVistaPrevia({ vista, refrescar }: ReturnType<typeof useVistaPreviaMinuta>) {
  return (
    <div className="min-w-0">
      <div className="sticky top-0 flex h-[70svh] flex-col overflow-hidden rounded-lg border bg-muted/30 lg:h-[calc(94svh-9rem)]">
        <div className="flex items-center gap-2 border-b bg-background px-3 py-2 text-xs">
          <span className="flex-1 font-medium">
            Vista previa del PDF
            {vista.pagina && <span className="ml-2 font-normal text-muted-foreground">· el dato resaltado está en la página {vista.pagina}</span>}
          </span>
          {vista.cargando && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Actualizando...
            </span>
          )}
          {vista.url && (
            <a href={vista.url} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "ghost" })}>
              <ExternalLink className="size-4" /> Abrir
            </a>
          )}
          <Button size="sm" variant="ghost" aria-label="Actualizar vista previa" onClick={refrescar}>
            <RefreshCw className="size-4" />
          </Button>
        </div>
        {vista.error ? (
          <p className="p-4 text-sm text-destructive">{vista.error}</p>
        ) : vista.url ? (
          <iframe src={vista.url} title="Vista previa de la minuta" className="min-h-0 flex-1 bg-white" />
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Generando vista previa...
          </div>
        )}
      </div>
    </div>
  )
}
