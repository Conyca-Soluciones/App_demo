"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, ChevronRight, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Trash2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { confirmar } from "@/components/ui/confirmar"
import { EVENTO_ESCRIBIR_CLAUSULAS, claseCampo } from "@/components/minuta-comun"
import { EditorClausula } from "@/components/editor-clausula"
import {
  DESPUES_FIN,
  DESPUES_INICIO,
  datosDeTexto,
  fijosDeTexto,
  hayAjustes,
  idNueva,
  nombreDeTitulo,
  ordenarClausulas,
  textoConValores,
  type AjustesClausulas,
  type CambioClausula,
  type ClausulaNueva,
  type ClausulasParaEditor,
} from "@/lib/minuta-clausulas"
import { obtenerClausulasMinuta } from "@/app/(app)/contratos/pre-aprobacion/actions"

// ---------------------------------------------------------------------------
// "Cláusulas" del editor de minuta (lib/minuta-clausulas.ts): al abrirlo se ven
// todas las cláusulas de la minuta, cada una con su texto, y Jurídica puede
// borrarla, reescribirla o añadir otra en cualquier punto. La numeración del
// PDF se corre sola. Subgerencia y las minutas en revisión: solo lectura.
// ---------------------------------------------------------------------------

type Props = {
  contratoId: string
  minuta: { clausulas: AjustesClausulas }
  onChange: (ajustes: AjustesClausulas) => void
  editable: boolean
  guardando: boolean
}

const AYUDA =
  "Haz clic en el texto de una cláusula y escribe encima, como en un documento. Lo que sale en azul es un dato de la minuta (valor, plazo, nombres…): cambia solo si cambia la solicitud; con doble clic lo escribes a mano. Las tablas y listas se editan en su sección."

export function ClausulasMinutaEditor({ contratoId, minuta, onChange, editable, guardando }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [datos, setDatos] = useState<ClausulasParaEditor | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editando, setEditando] = useState<Set<string>>(new Set())
  // Cambia al volver al texto de la plantilla: el texto en edición se monta otra vez.
  const [vuelta, setVuelta] = useState(0)
  const raiz = useRef<HTMLDivElement>(null)
  const ajustes = minuta.clausulas
  const deshabilitado = !editable || guardando

  async function cargar() {
    setCargando(true)
    setError(null)
    try {
      setDatos(await obtenerClausulasMinuta(contratoId, minuta))
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar las cláusulas.")
    } finally {
      setCargando(false)
    }
  }

  function alternar() {
    const abrir = !abierto
    setAbierto(abrir)
    if (abrir) void cargar()
  }

  // Botón «Escribir en las cláusulas» de arriba de la minuta.
  const abrir = useRef(() => {})
  useEffect(() => {
    abrir.current = () => {
      if (!abierto) alternar()
      raiz.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  })
  useEffect(() => {
    const oir = () => abrir.current()
    window.addEventListener(EVENTO_ESCRIBIR_CLAUSULAS, oir)
    return () => window.removeEventListener(EVENTO_ESCRIBIR_CLAUSULAS, oir)
  }, [])

  // Cambió un dato de la minuta (por ejemplo, ahora exige garantías): las
  // cláusulas abiertas se vuelven a traer un momento después.
  const datosMinuta = JSON.stringify({ ...minuta, clausulas: null })
  const datosCargados = useRef(datosMinuta)
  useEffect(() => {
    if (!abierto || datosCargados.current === datosMinuta) return
    const t = setTimeout(() => {
      datosCargados.current = datosMinuta
      void cargar()
    }, 1200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo si cambian los datos
  }, [abierto, datosMinuta])

  const editar = (id: string, si: boolean) =>
    setEditando((prev) => {
      const n = new Set(prev)
      if (si) n.add(id)
      else n.delete(id)
      return n
    })

  function cambiar(id: string, cambio: Partial<CambioClausula>) {
    const actual: CambioClausula = { ...(ajustes.cambios[id] ?? {}), ...cambio }
    for (const k of Object.keys(actual) as (keyof CambioClausula)[]) if (actual[k] === undefined || actual[k] === false) delete actual[k]
    const cambios = { ...ajustes.cambios }
    if (Object.keys(actual).length > 0) cambios[id] = actual
    else delete cambios[id]
    onChange({ ...ajustes, cambios })
  }

  function cambiarNueva(id: string, cambio: Partial<ClausulaNueva>) {
    onChange({ ...ajustes, nuevas: ajustes.nuevas.map((n) => (n.id === id ? { ...n, ...cambio } : n)) })
  }

  function anadir(despuesDe: string) {
    const id = idNueva(ajustes)
    onChange({ ...ajustes, nuevas: [...ajustes.nuevas, { id, despuesDe, titulo: "", texto: "" }] })
    editar(id, true)
  }

  async function quitarNueva(n: ClausulaNueva) {
    if ((n.titulo.trim() || n.texto.trim()) && !(await confirmar("¿Quitar esta cláusula nueva?", { boton: "Quitar" }))) return
    onChange({ ...ajustes, nuevas: ajustes.nuevas.filter((x) => x.id !== n.id) })
  }

  const base = datos?.clausulas ?? []
  const valores = datos?.valores ?? {}
  const orden = ordenarClausulas(base, ajustes)
  const numeroDe = new Map(orden.map((c) => [c.id, c]))
  const nuevasTras = (donde: string) => ajustes.nuevas.filter((n) => n.despuesDe === donde)
  const idsBase = new Set(base.map((b) => b.id))
  const nuevasSueltas = ajustes.nuevas.filter((n) => n.despuesDe !== DESPUES_INICIO && !idsBase.has(n.despuesDe))

  const resumen = (() => {
    const editadas = Object.values(ajustes.cambios).filter((c) => !c.borrada && (c.texto !== undefined || c.titulo !== undefined)).length
    const borradas = Object.values(ajustes.cambios).filter((c) => c.borrada).length
    const partes = [
      editadas && `${editadas} modificada${editadas === 1 ? "" : "s"}`,
      borradas && `${borradas} borrada${borradas === 1 ? "" : "s"}`,
      ajustes.nuevas.length && `${ajustes.nuevas.length} nueva${ajustes.nuevas.length === 1 ? "" : "s"}`,
    ].filter(Boolean)
    return partes.length ? partes.join(", ") : "como las trae la plantilla"
  })()

  const botonAnadir = (despuesDe: string, texto: string) =>
    editable && (
      <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" disabled={guardando} onClick={() => anadir(despuesDe)}>
        <Plus className="size-3.5" /> {texto}
      </Button>
    )

  function tarjetaNueva(n: ClausulaNueva) {
    const c = numeroDe.get(n.id)
    const abiertaEdicion = editable && editando.has(n.id)
    return (
      <div key={n.id} data-foco={`clausula:${n.id}`} className="space-y-2 rounded-md border border-l-4 border-l-emerald-500 p-3">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-xs font-semibold">{c?.titulo ?? "Cláusula nueva"}</p>
          <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-px text-[10px] font-medium text-emerald-800 ring-1 ring-emerald-300">Nueva</span>
          {editable && !abiertaEdicion && (
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Modificar cláusula" disabled={guardando} onClick={() => editar(n.id, true)}>
              <Pencil className="size-3.5" />
            </Button>
          )}
          {editable && (
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Quitar cláusula" disabled={guardando} onClick={() => quitarNueva(n)}>
              <Trash2 className="size-3.5 text-destructive" />
            </Button>
          )}
        </div>
        {abiertaEdicion ? (
          <>
            <input
              aria-label="Título de la cláusula nueva"
              value={n.titulo}
              onChange={(e) => cambiarNueva(n.id, { titulo: e.target.value })}
              placeholder="Título (sin el número): por ejemplo, PÓLIZAS"
              disabled={deshabilitado}
              className={claseCampo}
            />
            <EditorClausula
              etiqueta="Texto de la cláusula nueva"
              texto={n.texto}
              valores={valores}
              onChange={(texto) => cambiarNueva(n.id, { texto })}
              disabled={deshabilitado}
            />
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="outline" onClick={() => editar(n.id, false)}>
                Listo
              </Button>
            </div>
          </>
        ) : (
          <TextoClausula texto={textoConValores(n.texto, valores) || "Sin texto."} alEditar={editable && !guardando ? () => editar(n.id, true) : undefined} />
        )}
      </div>
    )
  }

  function tarjetaPlantilla(b: (typeof base)[number]) {
    const cambio = ajustes.cambios[b.id] ?? null
    const borrada = Boolean(cambio?.borrada)
    const c = numeroDe.get(b.id)
    const texto = cambio?.texto ?? b.texto
    const modificada = cambio?.texto !== undefined || cambio?.titulo !== undefined
    const abiertaEdicion = editable && !borrada && editando.has(b.id)
    const fijosQuitados = cambio?.texto !== undefined ? b.fijos.filter((f) => !fijosDeTexto(cambio.texto!).includes(f)) : []
    const datosSinValor = cambio?.texto !== undefined ? datosDeTexto(cambio.texto).filter((d) => !(d in valores) && !(d in minuta)) : []

    if (borrada) {
      return (
        <div key={b.id} className="flex items-center gap-2 rounded-md border border-dashed p-3 opacity-70">
          <p className="min-w-0 flex-1 text-xs line-through">{b.titulo}</p>
          <span className="shrink-0 rounded bg-red-100 px-1.5 py-px text-[10px] font-medium text-red-800 ring-1 ring-red-300">Borrada</span>
          {editable && (
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" disabled={guardando} onClick={() => cambiar(b.id, { borrada: undefined })}>
              <Undo2 className="size-3.5" /> Restaurar
            </Button>
          )}
        </div>
      )
    }

    return (
      <div key={b.id} data-foco={`clausula:${b.id}`} className={`space-y-2 rounded-md border p-3 ${modificada ? "border-l-4 border-l-amber-500" : "border-l-4 border-l-slate-300"}`}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-xs font-semibold">{c?.titulo ?? b.titulo}</p>
          <span
            className={`shrink-0 rounded px-1.5 py-px text-[10px] font-medium ring-1 ${modificada ? "bg-amber-100 text-amber-900 ring-amber-300" : "bg-slate-100 text-slate-700 ring-slate-300"}`}
          >
            {modificada ? "Modificada" : "Plantilla"}
          </span>
          {editable && !abiertaEdicion && (
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Modificar cláusula" disabled={guardando} onClick={() => editar(b.id, true)}>
              <Pencil className="size-3.5" />
            </Button>
          )}
          {editable && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Borrar cláusula"
              disabled={guardando}
              onClick={async () => {
                if (await confirmar(`¿Borrar la cláusula «${nombreDeTitulo(b.titulo)}» de esta minuta? Las demás se vuelven a numerar. Se puede restaurar.`, { boton: "Borrar" }))
                  cambiar(b.id, { borrada: true })
              }}
            >
              <Trash2 className="size-3.5 text-destructive" />
            </Button>
          )}
        </div>
        {abiertaEdicion ? (
          <>
            <input
              aria-label="Título de la cláusula"
              value={cambio?.titulo ?? nombreDeTitulo(b.titulo)}
              onChange={(e) => cambiar(b.id, { titulo: e.target.value === nombreDeTitulo(b.titulo) ? undefined : e.target.value })}
              placeholder="Título (sin el número)"
              disabled={deshabilitado}
              className={claseCampo}
            />
            <EditorClausula
              key={vuelta}
              etiqueta="Texto de la cláusula"
              texto={texto}
              valores={valores}
              onChange={(nuevo) => cambiar(b.id, { texto: nuevo === b.texto ? undefined : nuevo })}
              disabled={deshabilitado}
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {modificada && (
                <Button type="button" size="sm" variant="ghost" disabled={guardando} onClick={() => {
                    cambiar(b.id, { texto: undefined, titulo: undefined })
                    setVuelta((v) => v + 1)
                  }}>
                  <RotateCcw className="size-3.5" /> Volver al texto de la plantilla
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => editar(b.id, false)}>
                Listo
              </Button>
            </div>
          </>
        ) : (
          <TextoClausula texto={textoConValores(texto, valores)} alEditar={editable && !guardando ? () => editar(b.id, true) : undefined} />
        )}
        {fijosQuitados.length > 0 && (
          <p className="text-xs text-amber-800">Quitaste {fijosQuitados.map((f) => `[[${f}]]`).join(", ")}: no saldrá en la minuta.</p>
        )}
        {datosSinValor.length > 0 && (
          <p className="text-xs text-amber-800">
            {datosSinValor.map((d) => `{${d}}`).join(", ")} no es un dato de la minuta: saldrá tal cual.
          </p>
        )}
      </div>
    )
  }

  return (
    <div ref={raiz} className="scroll-mt-4 space-y-3">
      <button
        type="button"
        onClick={alternar}
        className="flex w-full items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-left text-sm font-medium hover:bg-muted"
        aria-expanded={abierto}
      >
        {abierto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        <span className="flex-1">Cláusulas</span>
        <span className="text-xs font-normal text-muted-foreground">{resumen}</span>
      </button>

      {abierto && (
        <div className="space-y-2">
          <div className="flex items-start gap-2">
            <p className="flex-1 text-xs text-muted-foreground">
              {editable ? AYUDA : "Solo lectura."} {hayAjustes(ajustes) && editable ? "Los cambios se guardan con el botón Guardar de la minuta." : ""}
            </p>
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Volver a cargar las cláusulas" disabled={cargando} onClick={() => void cargar()}>
              <RefreshCw className={`size-3.5 ${cargando ? "animate-spin" : ""}`} />
            </Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {cargando && !datos && (
            <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Cargando cláusulas...
            </p>
          )}
          {datos && (
            <>
              {botonAnadir(DESPUES_INICIO, "Añadir cláusula al inicio")}
              {nuevasTras(DESPUES_INICIO).map(tarjetaNueva)}
              {base.map((b) => (
                <div key={b.id} className="space-y-2">
                  {tarjetaPlantilla(b)}
                  {nuevasTras(b.id).map(tarjetaNueva)}
                  {botonAnadir(b.id, "Añadir cláusula aquí")}
                </div>
              ))}
              {nuevasSueltas.map(tarjetaNueva)}
              {base.length === 0 && botonAnadir(DESPUES_FIN, "Añadir cláusula")}
            </>
          )}
        </div>
      )}
    </div>
  )
}

// Texto completo de una cláusula; un clic empieza a escribir en ella.
function TextoClausula({ texto, alEditar }: { texto: string; alEditar?: () => void }) {
  if (!alEditar) return <p className="whitespace-pre-line text-sm leading-relaxed">{texto}</p>
  return (
    <button
      type="button"
      onClick={alEditar}
      title="Clic para escribir"
      className="block w-full cursor-text rounded-sm text-left text-sm leading-relaxed whitespace-pre-line hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
    >
      {texto}
    </button>
  )
}
