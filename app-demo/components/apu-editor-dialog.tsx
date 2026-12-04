"use client"

import { puedeBuscar, COMODIN_LISTAR } from "@/lib/busqueda"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  buscarInsumos,
  buscarInsumosSimilares,
  crearSolicitudInsumo,
  listarManoObraCategoriasCompleto,
  agregarManoObraApu,
  crearSolicitudManoObra,
  buscarEquipoSimilares,
  agregarEquipoApu,
  crearSolicitudEquipo,
  obtenerApuDeItem,
  crearApuParaItem,
  crearApuStandalone,
  previsualizarApu,
  agregarInsumoApu,
  // actualizarPrecioInsumo,
  actualizarCantidadItemApu,
  actualizarRendimientoItemApu,
  eliminarInsumoApu,
  actualizarConversionLineaApu,
  recalcularValorItemDesdeApu,
  type InsumoSugerido,
  type InsumoSimilar,
  type ApuDeItem,
  type ItemApu,
} from "@/app/(app)/presupuestos/actions"
import type { CategoriaManoObra, CategoriaEquipo } from "@/lib/apu-import-types"
import { CATEGORIAS_APU } from "@/app/(app)/presupuestos/categorias-apu"
import { DropdownFlotante } from "@/components/dropdown-flotante"
import { DividirManoObraDialog } from "@/components/dividir-mano-obra-dialog"
import { CambiarModalidadItem } from "@/components/cambiar-modalidad-item"
import type { Modalidad } from "@/lib/modalidades"
import { avisoConversionRara, describirPresentacion, nombreUnidad, normalizarUnidad, sugerirPresentacion, UNIDADES_DE_USO, UNIDADES_MAESTRO } from "@/lib/unidades"
import { conversionPendiente } from "@/lib/requisicion-unidades"
import { ArrowLeftRight } from "lucide-react"

// Qué "recurso" real corresponde a cada sección visual de CATEGORIAS_APU
// -- determina qué buscador se muestra en el "+ Agregar" de cada
// sección. "Materiales" y "Otros" siguen siendo insumo (maestro_insumos,
// sin cambios); Mano de Obra y Equipo tienen su propio catálogo
// dedicado; Transporte NO tiene flujo de agregado manual (decisión de
// negocio explícita, ver handoff -- se resuelve solo por el roundtrip de
// Excel, nunca desde este diálogo).
const RECURSO_POR_CATEGORIA: Record<string, "insumo" | "mano_obra" | "equipo" | "transporte"> = {
  Materiales: "insumo",
  "Mano de Obra": "mano_obra",
  "Equipo y Herramienta menor": "equipo",
  Transporte: "transporte",
  Otros: "insumo",
}

const PRECIOS_PLACEHOLDER = [0, 1]

function esPrecioPlaceholder(precio: number | null) {
  return precio == null || PRECIOS_PLACEHOLDER.includes(precio)
}

function formatoCOP(valor: number) {
  return valor.toLocaleString("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  })
}

// pequeños avisos junto a cada sugerencia de INSUMO, para que el
// ingeniero vea POR QUÉ algo no es un match exacto en vez de que quede
// escondido -- puede ser justo la opción correcta con otro tamaño/unidad.
// (Esto es matching de insumo individual -- se mantiene. Lo que se quitó
// es la sugerencia de APU *completo*, ver nota de decisión de negocio
// más abajo.)
function BadgesDiferencia({
  medidaDistinta,
  unidadDistinta,
}: {
  medidaDistinta?: boolean
  unidadDistinta?: boolean
}) {
  if (!medidaDistinta && !unidadDistinta) return null
  return (
    <span className="inline-flex gap-1">
      {medidaDistinta && (
        <span className="rounded-full bg-orange-100 inline-flex h-6 items-center px-3 align-middle text-xs font-medium text-orange-800">
          medida distinta
        </span>
      )}
      {unidadDistinta && (
        <span className="rounded-full bg-orange-100 inline-flex h-6 items-center px-3 align-middle text-xs font-medium text-orange-800">
          unidad distinta
        </span>
      )}
    </span>
  )
}

// A qué categoría (de CATEGORIAS_APU) pertenece una línea del APU.
// Categoriza por ESTRUCTURA (qué columna FK trae la fila en la base),
// no por el string `tipo` -- ese string es el token crudo del Excel de
// origen ("MO", "EQUIPO", "TRANSPORTE") para mano de obra/equipo/
// transporte, y NUNCA coincide con los valores reales de
// maestro_insumos.tipo que usa CATEGORIAS_APU ("HONORARIOS - H",
// "EQUIPO - E", "TRANSPORTE - T", etc.) -- son dos universos de string
// distintos. Comparar contra `tipo` para estas tres categorías es
// frágil (dependía de mantener un mapeo paralelo sincronizado a mano);
// la columna FK poblada es la fuente de verdad real y no puede
// desincronizarse. Solo para insumos de catálogo (maestro_insumos) el
// `tipo` real SÍ es el valor correcto a consultar contra CATEGORIAS_APU.
function categoriaDeItem(it: ItemApu): string {
  // Línea fija de la modalidad del ítem (20270101003900)
  if (it.fijo) return it.fijo === "todo_costo" ? "Otros" : "Mano de Obra"
  // "No aplica" solo se ofrece en líneas de insumo (revisión del import)
  // Una línea de equipo marcada "Es herramienta menor" (motosierra...) va en
  // Equipo; las demás "No aplica" son de materiales.
  if (it.noAplica) return it.tipo === "EQUIPO" ? "Equipo y Herramienta menor" : "Materiales"
  if (it.manoObraCategoriaId) return "Mano de Obra"
  if (it.equipoCategoriaId) return "Equipo y Herramienta menor"
  if (it.transportePrecioId) return "Transporte"
  if (it.esHerramientaMenor) return "Equipo y Herramienta menor"
  if (!it.tipo) return "Otros"
  const cat = CATEGORIAS_APU.find((c) => (c.tipos as readonly string[]).includes(it.tipo as string))
  return cat?.nombre ?? "Otros"
}

// El rendimiento solo participa de verdad en el cálculo para insumo y
// equipo (vrUnitario × cantidad × rendimiento, ver recalcular_valor_apu
// en la base). Para mano de obra, transporte y herramienta menor el
// valor de la línea NO se multiplica por rendimiento -- mapearApu ya
// lo fuerza a 1 al mostrarlo, así que dejarlo editable ahí es engañoso:
// el cambio se guardaría en la base pero nunca se reflejaría en el
// total, ni siquiera en la misma pantalla después de recargar.
function rendimientoEsEditable(it: ItemApu): boolean {
  return !it.manoObraCategoriaId && !it.transportePrecioId && !it.esHerramientaMenor && !it.noAplica && !it.fijo
}

// La cantidad cuenta en el valor solo para insumos y equipo
// (recalcular_valor_apus); "No aplica" vale $ 0 pero la cantidad queda por
// trazabilidad. Mano de obra, transporte, herramienta menor y las líneas fijas
// de la modalidad no la usan.
function cantidadEsEditable(it: ItemApu): boolean {
  return !it.fijo && !it.manoObraCategoriaId && !it.transportePrecioId && !it.esHerramientaMenor
}

// Celda de cantidad editable con doble click -- en toda la tabla del
// APU, SOLO la cantidad se puede tocar así (descripción, unidad y
// precio siguen siendo de solo lectura acá; el precio se cambia desde
// maestro_insumos, no por línea).
function CantidadEditable({
  valor,
  onGuardar,
}: {
  valor: number
  onGuardar: (nuevoValor: number) => void
}) {
  const [editando, setEditando] = useState(false)
  const [valorLocal, setValorLocal] = useState(String(valor))
  // Si el valor cambia desde afuera, el campo lo toma (sin efecto: se compara
  // con el anterior durante el render).
  const [valorPrevio, setValorPrevio] = useState(valor)
  if (valor !== valorPrevio) {
    setValorPrevio(valor)
    setValorLocal(String(valor))
  }

  function confirmar() {
    setEditando(false)
    const num = Number(valorLocal)
    if (!Number.isNaN(num) && num > 0 && num !== valor) {
      onGuardar(num)
    } else {
      setValorLocal(String(valor)) // valor inválido o sin cambio -> revertir
    }
  }

  if (editando) {
    return (
      <input
        type="number"
        autoFocus
        value={valorLocal}
        onChange={(e) => setValorLocal(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key === "Enter") confirmar()
          if (e.key === "Escape") {
            setValorLocal(String(valor))
            setEditando(false)
          }
        }}
        className="w-20 rounded border px-1.5 py-0.5 text-right text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
    )
  }

  return (
    <span
      onDoubleClick={() => setEditando(true)}
      title="Doble click para editar la cantidad"
      className="cursor-pointer rounded px-1.5 py-0.5 hover:bg-muted"
    >
      {valor}
    </span>
  )
}

// clase para que el scroll interno del diálogo se vea siempre (no
// depende de que el sistema operativo muestre la barra por defecto) --
// el "slider" para bajar que se pidió.
const scrollClasses =
  "overflow-y-scroll [scrollbar-gutter:stable] " +
  "[&::-webkit-scrollbar]:w-2.5 [&::-webkit-scrollbar-track]:bg-transparent " +
  "[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30 " +
  "[&::-webkit-scrollbar-thumb:hover]:bg-muted-foreground/50"

export function ApuEditorDialog({
  open,
  onOpenChange,
  presupuestoItemId,
  codigo,
  descripcion,
  unidad,
  guardado,
  apuIdPendiente,
  onValorActualizado,
  onApuIdPendienteCreado,
  onModalidadCambiada,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  presupuestoItemId: string
  codigo: string
  descripcion: string
  // unidad del ítem, para elegir mano de obra en la misma unidad (por
  // unidad vs. por m2, etc.)
  unidad?: string | null
  // false si el ítem todavía no se ha guardado en presupuesto_items --
  // en ese caso el APU se arma "suelto" (standalone) y solo se enlaza
  // al ítem cuando se guarde el presupuesto completo.
  guardado: boolean
  // id del apu ya creado en una sesión anterior de este mismo ítem sin
  // guardar todavía (para poder seguir editándolo si se cierra y se
  // vuelve a abrir el diálogo antes de guardar).
  apuIdPendiente?: string | null
  onValorActualizado?: (valorUnitario: number, valorTotal: number | null) => void
  // avisa al padre que se creó un apu para un ítem SIN guardar, para que
  // lo recuerde en el estado local (item.apuIdPendiente) y lo mande a
  // enlazar cuando se guarde todo.
  onApuIdPendienteCreado?: (apuId: string) => void
  // Se cambió la modalidad del ítem desde aquí (etiqueta y valor en la tabla).
  onModalidadCambiada?: (codigo: string, modalidad: Modalidad) => void | Promise<void>
}) {
  const [apu, setApu] = useState<ApuDeItem | null>(null)
  // Para qué ítem/APU terminó la última carga: mientras no sea el actual, se
  // está cargando (sin setState dentro del efecto). Al cerrar se olvida, así
  // al volver a abrir se recarga.
  const claveCarga = `${presupuestoItemId}|${guardado}|${apuIdPendiente ?? ""}`
  const [cargadoPara, setCargadoPara] = useState<string | null>(null)
  if (!open && cargadoPara !== null) setCargadoPara(null)
  const cargando = open && cargadoPara !== claveCarga
  const [error, setError] = useState<string | null>(null)
  const [categoriaAbierta, setCategoriaAbierta] = useState<string | null>(null)
  // Feedback visual de que un cambio SÍ se guardó -- para ítems ya
  // guardados, cada edición de APU (agregar/quitar insumo, cambiar
  // cantidad) escribe directo a la base de datos apenas pasa, sin pasar
  // por el botón "Guardar en base de datos" de la página (ese botón es
  // solo para ítems nuevos). Sin este aviso, el guardado quedaba
  // silencioso y parecía que "no dejaba guardar".
  const [guardadoReciente, setGuardadoReciente] = useState(false)
  function avisarGuardado() {
    if (!guardado) return // ítems sin guardar sí dependen del botón de la página
    setGuardadoReciente(true)
    setTimeout(() => setGuardadoReciente(false), 1800)
  }

  // Creando el APU nuevo (botón "Crear APU nuevo" cuando el ítem
  // todavía no tiene ninguno) -- antes este mismo estado también
  // cubría "copiando un APU sugerido", ya no aplica (ver decisión de
  // negocio abajo).
  const [creandoApu, setCreandoApu] = useState(false)
  // Dividir la mano de obra en varios trabajos (20270101004400).
  const [dividiendo, setDividiendo] = useState(false)
  // Cambiar la modalidad del ítem (2026-11-19).
  const [cambiandoModalidad, setCambiandoModalidad] = useState(false)

  useEffect(() => {
    if (!open) return
    let vigente = true
    // ítem ya guardado -> el apu (si existe) vive en presupuesto_items.apu_id
    // ítem SIN guardar -> el apu (si existe) es el que se armó suelto antes
    // (apuIdPendiente); si tampoco hay eso, no tiene apu todavía.
    const actual = guardado
      ? obtenerApuDeItem(presupuestoItemId)
      : apuIdPendiente
        ? previsualizarApu(apuIdPendiente)
        : Promise.resolve(null)
    actual
      .then((a) => {
        if (!vigente) return
        setApu(a)
        setError(null)
      })
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudo cargar el APU"))
      .finally(() => vigente && setCargadoPara(claveCarga))
    return () => {
      vigente = false
    }
  }, [open, presupuestoItemId, guardado, apuIdPendiente, claveCarga])

  // ---------------------------------------------------------------------
  // DECISIÓN DE NEGOCIO (no técnica): este editor YA NO sugiere copiar un
  // APU completo de otro ítem/proyecto -- dos ítems con descripción casi
  // idéntica pueden necesitar insumos de marca/especificación distinta
  // según la entidad (ej. un "bombillo" puede exigir una marca puntual en
  // un contrato y otra en otro). Cada APU se arma desde cero, insumo por
  // insumo -- el matching por INSUMO individual (buscarInsumosSimilares,
  // más abajo en BuscadorInsumoCategoria) sigue exactamente igual, solo
  // se quitó el atajo de "copiar un APU entero".
  // ---------------------------------------------------------------------

  async function recargarApu(apuId: string) {
    const actualizado = await previsualizarApu(apuId)
    setApu(actualizado)

    if (guardado) {
      // ítem ya real en la base -> recalcular y guardar el valor de
      // verdad, propagándolo a la tabla del presupuesto.
      try {
        const { valorUnitario, valorTotal } = await recalcularValorItemDesdeApu(presupuestoItemId)
        onValorActualizado?.(valorUnitario, valorTotal)
      } catch (e) {
        console.error("No se pudo recalcular el valor del ítem:", e)
      }
    } else {
      // ítem todavía sin guardar -> el total es solo una vista previa
      // calculada en el navegador (no hay fila real que actualizar
      // todavía). Se recalcula de verdad cuando se guarde el presupuesto.
      const totalLocal = actualizado.items.reduce(
        (acc, it) => acc + (it.vrUnitario ?? 0) * it.cantidad * it.rendimiento,
        0
      )
      onValorActualizado?.(totalLocal, null)
    }
  }

  async function handleCrearApuNuevo() {
    setCreandoApu(true)
    setError(null)
    try {
      if (guardado) {
        const nuevo = await crearApuParaItem(presupuestoItemId, codigo, descripcion)
        setApu(nuevo)
        avisarGuardado()
      } else {
        const nuevo = await crearApuStandalone(codigo, descripcion)
        setApu(nuevo)
        onApuIdPendienteCreado?.(nuevo.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear el APU.")
    } finally {
      setCreandoApu(false)
    }
  }

  async function handleEditarConversion(itemApuId: string, unidad: string, conversion: number) {
    if (!apu) return
    setError(null)
    try {
      await actualizarConversionLineaApu({ itemApuId, unidad, conversion })
      await recargarApu(apu.id)
      avisarGuardado()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cambiar la conversión.")
    }
  }

  async function handleEliminarLinea(itemApuId: string) {
    if (!apu) return
    try {
      await eliminarInsumoApu(itemApuId)
      await recargarApu(apu.id)
      avisarGuardado()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar la línea.")
    }
  }

  async function handleEditarCantidad(itemApuId: string, nuevaCantidad: number) {
    if (!apu) return
    try {
      await actualizarCantidadItemApu(itemApuId, nuevaCantidad)
      await recargarApu(apu.id)
      avisarGuardado()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar la cantidad.")
    }
  }

  async function handleEditarRendimiento(itemApuId: string, nuevoRendimiento: number) {
    if (!apu) return
    try {
      await actualizarRendimientoItemApu(itemApuId, nuevoRendimiento)
      await recargarApu(apu.id)
      avisarGuardado()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo actualizar el rendimiento.")
    }
  }

  const total = apu?.items.reduce((acc, it) => acc + (it.vrUnitario ?? 0) * it.cantidad * it.rendimiento, 0) ?? 0
  // Línea fija de la modalidad del ítem (20270101003900), si la tiene.
  const lineaTodoCosto = apu?.items.find((it) => it.fijo === "todo_costo") ?? null
  const lineaManoObraFija = apu?.items.find((it) => it.fijo && it.fijo !== "todo_costo") ?? null
  // Trabajos de la mano de obra (categorías distintas del catálogo en el APU).
  const trabajosManoObra = new Set(apu?.items.map((it) => it.manoObraCategoriaId).filter(Boolean)).size

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[92vh] w-[95vw] max-w-[1600px] sm:max-w-[1600px] flex-col overflow-hidden p-0"
      >
        <DialogHeader className="border-b px-8 py-5">
          <DialogTitle className="flex items-center gap-2 text-xl">
            APU — {codigo} · {descripcion}
            {unidad && (
              <span className="rounded border bg-muted px-2 py-0.5 text-sm font-semibold">
                Unidad: {nombreUnidad(unidad) || unidad}
              </span>
            )}
            {guardadoReciente && (
              <span className="animate-in fade-in text-sm font-normal text-emerald-600">
                ✓ Guardado
              </span>
            )}
          </DialogTitle>
          {guardado && (
            <p className="text-xs text-muted-foreground">
              Los cambios en este APU se guardan solos, apenas los haces -- no
              necesitas el botón &quot;Guardar en base de datos&quot; de la página.
            </p>
          )}
        </DialogHeader>

        <div className={`flex-1 space-y-5 px-8 py-6 ${scrollClasses}`}>
          {cargando && <p className="text-sm text-muted-foreground">Cargando...</p>}
          {error && <p className="text-sm text-destructive">{error}</p>}

          {/* ítem sin APU todavía -- se arma desde cero, insumo por
              insumo (ya no se ofrece copiar uno parecido) */}
          {!cargando && !apu && (
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-5 py-4">
              <p className="text-sm text-muted-foreground">
                Este ítem todavía no tiene APU. Se arma agregando los insumos uno por uno.
              </p>
              <Button variant="outline" onClick={handleCrearApuNuevo} disabled={creandoApu}>
                {creandoApu ? "Creando..." : "Crear APU nuevo"}
              </Button>
            </div>
          )}

          {guardado && !cargando && (
            <div className="rounded-lg border bg-muted/20 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">
                  Modalidad del ítem: administración, subcontrato todo costo o subcontrato de mano de obra.
                </p>
                <Button variant="outline" size="sm" onClick={() => setCambiandoModalidad((v) => !v)}>
                  {cambiandoModalidad ? "Cerrar" : "Cambiar modalidad"}
                </Button>
              </div>
              {cambiandoModalidad && (
                <div className="mt-3">
                  <CambiarModalidadItem
                    presupuestoItemId={presupuestoItemId}
                    onAplicado={async (cod, modalidad) => {
                      // El APU cambió en la base (líneas guardadas aparte o de vuelta).
                      setApu(await obtenerApuDeItem(presupuestoItemId))
                      await onModalidadCambiada?.(cod, modalidad)
                      avisarGuardado()
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {apu && (
            <div className="space-y-5">
              {apu.usos > 1 && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Este APU se usa en <strong>{apu.usos} ítems</strong> (de este y otros
                  proyectos). Cualquier cambio que hagas aquí se refleja en todos ellos.
                </div>
              )}

              {lineaTodoCosto && (
                <div className="rounded-lg border border-primary/30 bg-accent px-4 py-3 text-sm text-accent-foreground">
                  Este ítem es <strong>subcontrato a todo costo</strong>: vale el % de todo costo del proyecto sobre el
                  precio oficial. Las líneas de su APU oficial quedan guardadas aparte y no cuentan; no se agregan
                  líneas aquí.
                </div>
              )}
              {lineaManoObraFija && (
                <div className="rounded-lg border border-primary/30 bg-accent px-4 py-3 text-sm text-accent-foreground">
                  La mano de obra de este ítem sale de su <strong>modalidad</strong> (
                  {lineaManoObraFija.fijo === "mano_obra_subcontrato" ? "50 %" : "100 %"} de la mano de obra oficial +
                  herramienta menor), no del catálogo.
                </div>
              )}

              {guardado && !lineaTodoCosto && !lineaManoObraFija && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 px-4 py-3 text-sm">
                  <p className="text-muted-foreground">
                    {trabajosManoObra >= 2
                      ? `La mano de obra está dividida en ${trabajosManoObra} trabajos: cada uno se contrata por separado.`
                      : "¿La mano de obra la hacen contratistas distintos (por ejemplo, fabricación e instalación)?"}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setDividiendo(true)}>
                    {trabajosManoObra >= 2 ? "Ver trabajos" : "Dividir en varios trabajos"}
                  </Button>
                </div>
              )}

              {CATEGORIAS_APU.map((cat) => {
                const itemsCategoria = apu.items.filter(
                  (it) => categoriaDeItem(it) === cat.nombre
                )
                // La modalidad decide: a todo costo no se agrega nada; con la
                // mano de obra fija, no se agrega mano de obra del catálogo.
                const bloqueada = lineaTodoCosto != null || (lineaManoObraFija != null && cat.nombre === "Mano de Obra")

                return (
                  <SeccionCategoria
                    key={cat.nombre}
                    nombre={cat.nombre}
                    tipos={cat.tipos as unknown as string[]}
                    items={itemsCategoria}
                    abierta={categoriaAbierta === cat.nombre}
                    onAbrir={() =>
                      setCategoriaAbierta(categoriaAbierta === cat.nombre ? null : cat.nombre)
                    }
                    onEliminarLinea={handleEliminarLinea}
                    onEditarConversion={handleEditarConversion}
                    onEditarCantidad={handleEditarCantidad}
                    onEditarRendimiento={handleEditarRendimiento}
                    onAgregado={async () => {
                      await recargarApu(apu.id)
                      setCategoriaAbierta(null)
                      avisarGuardado()
                    }}
                    apuId={apu.id}
                    presupuestoItemId={presupuestoItemId}
                    bloqueada={bloqueada}
                  />
                )
              })}

              <div className="flex items-center justify-between rounded-lg border bg-muted/30 px-5 py-4 font-medium">
                <span>Precio unitario del APU</span>
                <span className="text-lg">{formatoCOP(total)}</span>
              </div>
            </div>
          )}
        </div>
        {guardado && (
          <DividirManoObraDialog
            open={dividiendo}
            onOpenChange={setDividiendo}
            presupuestoItemId={presupuestoItemId}
            codigo={codigo}
            descripcion={descripcion}
            onCambio={async () => {
              if (apu) await recargarApu(apu.id)
              avisarGuardado()
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Una sección de categoría (Materiales, Mano de Obra, etc.): muestra sus
// líneas actuales y, si está abierta, el buscador para agregar una nueva
// -- filtrado SIEMPRE a los `tipos` reales de esa categoría.
// ---------------------------------------------------------------------------

function SeccionCategoria({
  nombre,
  tipos,
  items,
  abierta,
  onAbrir,
  onEliminarLinea,
  onEditarConversion,
  onEditarCantidad,
  onEditarRendimiento,
  onAgregado,
  apuId,
  presupuestoItemId,
  bloqueada = false,
}: {
  nombre: string
  tipos: string[]
  items: ItemApu[]
  abierta: boolean
  onAbrir: () => void
  // La modalidad del ítem no deja agregar líneas en esta categoría.
  bloqueada?: boolean
  onEliminarLinea: (id: string) => void
  onEditarConversion: (id: string, unidad: string, conversion: number) => void
  onEditarCantidad: (id: string, nuevaCantidad: number) => void
  onEditarRendimiento: (id: string, nuevoRendimiento: number) => void
  onAgregado: () => void
  apuId: string
  presupuestoItemId: string
}) {
  const subtotal = items.reduce((acc, it) => acc + (it.vrUnitario ?? 0) * it.cantidad * it.rendimiento, 0)
  const recurso = RECURSO_POR_CATEGORIA[nombre] ?? "insumo"

  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center justify-between bg-muted/50 px-4 py-3">
        <p className="text-sm font-medium">{nombre}</p>
        <div className="flex items-center gap-4">
          {items.length > 0 && (
            <span className="text-xs text-muted-foreground">{formatoCOP(subtotal)}</span>
          )}
          {bloqueada ? (
            <span className="text-xs text-muted-foreground" title="La modalidad del ítem no deja agregar líneas aquí.">
              Por la modalidad
            </span>
          ) : recurso === "transporte" ? (
            <span className="text-xs text-muted-foreground" title="El transporte no se agrega manualmente acá -- se sube por Excel desde el banner de transporte de la página del presupuesto.">
              Se administra por Excel
            </span>
          ) : (
            <Button size="sm" variant="outline" onClick={onAbrir}>
              {abierta ? "Cerrar" : "+ Agregar"}
            </Button>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-t bg-muted/30 text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-medium">Código</th>
              <th className="px-4 py-2 font-medium">Descripción</th>
              <th className="px-4 py-2 font-medium">Unidad</th>
              <th className="px-4 py-2 font-medium text-right">Cantidad</th>
              <th className="px-4 py-2 font-medium text-right">Rendimiento</th>
              <th className="px-4 py-2 font-medium text-right">Precio unitario</th>
              <th className="px-4 py-2 font-medium text-right">Total</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className="border-t">
                <td className="px-4 py-2.5 text-muted-foreground tabular-nums">{it.codigo ?? ""}</td>
                <td className="px-4 py-2.5">
                  {it.descripcion}
                  {it.fijo && (
                    <span
                      className="ml-2 rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground"
                      title="Sale de la modalidad del ítem (precio oficial del presupuesto), no del catálogo. Cambia si cambia la modalidad."
                    >
                      Modalidad
                    </span>
                  )}
                  {it.noAplica && (
                    <span
                      className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                      title={
                        it.tipo === "EQUIPO"
                          ? "Marcada Es herramienta menor en la revisión: ya está pagada con la herramienta menor. Queda por trazabilidad, en $ 0."
                          : "Marcada No aplica en la revisión: no se compra nada (ej. material local). Queda por trazabilidad, en $ 0."
                      }
                    >
                      {it.tipo === "EQUIPO" ? "Herramienta menor" : "No aplica"}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {it.uM ?? "—"}
                  {it.presentacion && (
                    <span className="block text-[11px] text-emerald-700" title="El precio del insumo se dividió por su contenido">
                      {it.presentacion}
                    </span>
                  )}
                  {it.insumoId && (
                    <EditorConversion
                      linea={it}
                      onGuardar={(unidad, conversion) => onEditarConversion(it.id, unidad, conversion)}
                    />
                  )}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {/* La cantidad se cambia con doble clic (decisión del usuario,
                      2026-11-20) en las líneas cuyo valor la usa: insumos (de
                      cualquier categoría), equipo y "No aplica". En un insumo
                      se escribe SIN desperdicio: la base le suma el % de la
                      línea (_item_apu_desperdicio). Mano de obra (1 por unidad
                      del ítem), transporte (valor por unidad del ítem),
                      herramienta menor (% de la mano de obra) y las líneas
                      fijas de la modalidad no usan la cantidad en el valor. */}
                  {cantidadEsEditable(it) ? (
                    <CantidadEditable
                      valor={it.cantidadBase ?? it.cantidad}
                      onGuardar={(nuevaCantidad) => onEditarCantidad(it.id, nuevaCantidad)}
                    />
                  ) : (
                    <span
                      title="La cantidad viene del APU importado -- no es editable acá"
                      className="px-1.5 py-0.5 text-muted-foreground"
                    >
                      {it.cantidad}
                    </span>
                  )}
                  {it.desperdicioPct != null && it.cantidadBase != null && (
                    <span
                      className="block text-xs text-amber-700"
                      title="Desperdicio de la versión (botón Desperdicio en Presupuestos)"
                    >
                      {it.cantidadBase} + {it.desperdicioPct}% desperdicio
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {rendimientoEsEditable(it) ? (
                    <CantidadEditable
                      valor={it.rendimiento}
                      onGuardar={(nuevoRendimiento) => onEditarRendimiento(it.id, nuevoRendimiento)}
                    />
                  ) : (
                    <span
                      title="El rendimiento no aplica a este tipo de línea -- el valor no se multiplica por él (ver recalcular_valor_apu)"
                      className="px-1.5 py-0.5 text-muted-foreground"
                    >
                      {it.rendimiento}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-right">
                  {it.vrUnitario != null ? formatoCOP(it.vrUnitario) : "—"}
                </td>
                <td className="px-4 py-2.5 text-right font-medium">
                  {formatoCOP((it.vrUnitario ?? 0) * it.cantidad * it.rendimiento)}
                </td>
                <td className="px-3 py-2.5 text-center">
                  {!it.fijo && (
                    <button
                      type="button"
                      onClick={() => onEliminarLinea(it.id)}
                      className="text-xs text-muted-foreground hover:text-destructive"
                    >
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {abierta && recurso === "insumo" && (
        <div className="border-t bg-muted/10 p-4">
          <BuscadorInsumoCategoria
            tipos={tipos}
            categoriaNombre={nombre}
            apuId={apuId}
            presupuestoItemId={presupuestoItemId}
            onAgregado={onAgregado}
          />
        </div>
      )}

      {abierta && recurso === "mano_obra" && (
        <div className="border-t bg-muted/10 p-4">
          <BuscadorManoObraCategoria
            apuId={apuId}
            presupuestoItemId={presupuestoItemId}
            onAgregado={onAgregado}
          />
        </div>
      )}

      {abierta && recurso === "equipo" && (
        <div className="border-t bg-muted/10 p-4">
          <BuscadorEquipoCategoria
            apuId={apuId}
            presupuestoItemId={presupuestoItemId}
            onAgregado={onAgregado}
          />
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Buscador + pattern matching de INSUMO individual, acotado a los
// `tipos` de una sola categoría -- "solo se pueden añadir elementos que
// estén ahí". Este flujo NO cambió -- la decisión de negocio fue quitar
// la sugerencia de APU completo (arriba), no el matching de insumo.
// ---------------------------------------------------------------------------

function BuscadorInsumoCategoria({
  tipos,
  categoriaNombre,
  apuId,
  presupuestoItemId,
  onAgregado,
}: {
  tipos: string[]
  categoriaNombre: string
  apuId: string
  presupuestoItemId: string
  onAgregado: () => void
}) {
  const [busqueda, setBusqueda] = useState("")
  const [sugerenciasEncontradas, setSugerencias] = useState<InsumoSugerido[]>([])
  const [seleccionado, setSeleccionado] = useState<InsumoSugerido | null>(null)
  const [similares, setSimilares] = useState<InsumoSimilar[] | null>(null)
  const [cantidad, setCantidad] = useState("")
  // Insumo con presentación (bulto de 50 kg): la cantidad puede ir en la
  // unidad de compra o en la de uso. Por defecto la de uso, que es como se
  // escriben los APU.
  const [enUnidadDeUso, setEnUnidadDeUso] = useState(true)
  const [rendimiento, setRendimiento] = useState("1")
  const [precioNuevo, setPrecioNuevo] = useState("")
  const [verificando, setVerificando] = useState(false)
  const [mensaje, setMensaje] = useState<string | null>(null)

  // Flujo de "solicitar insumo nuevo": primero corre buscarInsumosSimilares
  // (motor de similitud de INSUMO, se mantiene igual) para evitar
  // duplicados; si de verdad no hay nada parecido, se muestra este
  // formulario corto (tipo, cantidad y unidad, SIN precio -- eso lo pone
  // quien aprueba) y la solicitud queda pendiente en /admin-insumos.
  const [mostrandoFormNuevo, setMostrandoFormNuevo] = useState(false)
  const [uMInsumoNuevo, setUMInsumoNuevo] = useState("")
  const [tipoInsumoNuevo, setTipoInsumoNuevo] = useState(tipos[0] ?? "")
  const [enviandoSolicitud, setEnviandoSolicitud] = useState(false)
  const [solicitudEnviada, setSolicitudEnviada] = useState(false)

  const inputRef = useRef<HTMLDivElement>(null)

  // Lo que se muestra se deriva en el render; el efecto solo busca.
  const sugerencias = !seleccionado && puedeBuscar(busqueda) ? sugerenciasEncontradas : []

  useEffect(() => {
    if (seleccionado || !puedeBuscar(busqueda)) return
    const timeout = setTimeout(() => {
      buscarInsumos(busqueda, tipos).then(setSugerencias).catch(console.error)
    }, 300)
    return () => clearTimeout(timeout)
  }, [busqueda, seleccionado, tipos])

  function elegirSugerencia(insumo: InsumoSugerido) {
    setEnUnidadDeUso(true)
    setSeleccionado(insumo)
    setBusqueda(insumo.descripcion)
    setSugerencias([])
    setSimilares(null)
    setMensaje(null)
  }

  async function handleAgregar() {
    if (!seleccionado) return
    setMensaje(null)

    if (!cantidad || Number(cantidad) <= 0) {
      setMensaje("Ingresa una cantidad válida.")
      return
    }

    try {
      await agregarInsumoApu({
        apuId,
        insumoId: seleccionado.id,
        cantidad: Number(cantidad),
        rendimiento: rendimiento ? Number(rendimiento) : 1,
        unidadLinea: seleccionado.unidad_uso && enUnidadDeUso ? seleccionado.unidad_uso : seleccionado.u_m,
      })

      onAgregado()
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo agregar el insumo.")
    }
  }

  async function handleVerificarNuevo() {
    const texto = busqueda.trim()
    if (texto.length < 2) return

    setVerificando(true)
    setMensaje(null)
    try {
      const parecidos = await buscarInsumosSimilares(texto, 0.4, tipos)
      if (parecidos.length > 0) {
        setSimilares(parecidos)
        return
      }

      // nada parecido -> mostrar el formulario corto para SOLICITARLO
      // (no crearlo directo -- queda pendiente de aprobación)
      setMostrandoFormNuevo(true)
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo verificar el insumo.")
    } finally {
      setVerificando(false)
    }
  }

  async function handleEnviarSolicitud() {
    const texto = busqueda.trim()
    if (texto.length < 2) return

    if (!tipoInsumoNuevo) {
      setMensaje("Elige un tipo para la solicitud.")
      return
    }
    // Cantidad por unidad del ítem: con ella entra la línea al APU al aprobarse.
    if (!cantidad || !(Number(cantidad) > 0)) {
      setMensaje("Escribe la cantidad por unidad del ítem.")
      return
    }
    if (!uMInsumoNuevo) {
      setMensaje("Elige la unidad del insumo.")
      return
    }

    setEnviandoSolicitud(true)
    setMensaje(null)
    try {
      await crearSolicitudInsumo({
        descripcion: texto,
        tipo: tipoInsumoNuevo,
        uM: uMInsumoNuevo || null,
        presupuestoItemId,
        cantidad: Number(cantidad),
      })
      setMostrandoFormNuevo(false)
      setUMInsumoNuevo("")
      setSimilares(null)
      setSolicitudEnviada(true)
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo enviar la solicitud.")
    } finally {
      setEnviandoSolicitud(false)
    }
  }

  return (
    <div className="space-y-3">
      <div ref={inputRef} className="relative">
        <Input
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value)
            setSeleccionado(null)
            setSimilares(null)
            setMensaje(null)
            setSolicitudEnviada(false)
          }}
          placeholder={`Busca un insumo de ${categoriaNombre.toLowerCase()}...`}
          className="h-10"
        />
      </div>
      <DropdownFlotante anchorRef={inputRef} abierto={sugerencias.length > 0 && !seleccionado}>
        <div className="max-h-72 w-full overflow-auto rounded-lg border bg-background shadow-lg">
          {sugerencias.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => elegirSugerencia(s)}
              className="flex w-full flex-col items-start gap-0.5 border-b px-4 py-2.5 text-left text-sm last:border-b-0 hover:bg-muted"
            >
              <span>{s.descripcion}</span>
              <span className="text-xs text-muted-foreground">
                {s.codigo} · {s.u_m ?? "sin unidad"} ·{" "}
                {esPrecioPlaceholder(s.vr_unitario) ? (
                  <span className="text-amber-700">sin precio real</span>
                ) : (
                  formatoCOP(s.vr_unitario as number)
                )}
              </span>
            </button>
          ))}
        </div>
      </DropdownFlotante>

      {seleccionado && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-32 space-y-1.5">
            <label className="text-xs text-muted-foreground">Cantidad</label>
            <Input
              type="number"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              className="h-10"
            />
          </div>

          {seleccionado.unidad_uso && seleccionado.contenido != null && (
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">
                En ({describirPresentacion({
                  u_m: seleccionado.u_m,
                  unidad_uso: seleccionado.unidad_uso,
                  contenido: Number(seleccionado.contenido),
                })})
              </label>
              <select
                value={enUnidadDeUso ? "uso" : "compra"}
                onChange={(e) => setEnUnidadDeUso(e.target.value === "uso")}
                className="h-10 rounded-md border bg-background px-2 text-sm"
              >
                <option value="uso">{nombreUnidad(seleccionado.unidad_uso)}</option>
                <option value="compra">{nombreUnidad(seleccionado.u_m) || "unidad"}</option>
              </select>
            </div>
          )}

          <div className="w-32 space-y-1.5">
            <label className="text-xs text-muted-foreground" title="Multiplicador libre, default 1 -- ej. factor de productividad de mano de obra">
              Rendimiento
            </label>
            <Input
              type="number"
              value={rendimiento}
              onChange={(e) => setRendimiento(e.target.value)}
              className="h-10"
            />
          </div>

          {esPrecioPlaceholder(seleccionado.vr_unitario) && (
            <div className="w-44 space-y-1.5">
              <label className="text-xs text-amber-700">Sin precio real -- ingrésalo</label>
              <Input
                type="number"
                value={precioNuevo}
                onChange={(e) => setPrecioNuevo(e.target.value)}
                className="h-10 border-amber-300"
              />
            </div>
          )}

          <Button onClick={handleAgregar}>Agregar</Button>
        </div>
      )}

      {!seleccionado && puedeBuscar(busqueda) && sugerencias.length === 0 && !solicitudEnviada && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            No hay ningún insumo de {categoriaNombre.toLowerCase()} con ese nombre.
          </p>
          <Button variant="outline" size="sm" onClick={handleVerificarNuevo} disabled={verificando}>
            {verificando ? "Verificando..." : `Solicitar "${busqueda}" como insumo nuevo`}
          </Button>
        </div>
      )}

      {similares && similares.length > 0 && !mostrandoFormNuevo && (
        <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="font-medium text-amber-900">
            Ya existe algo parecido -- ¿es el mismo insumo?
          </p>
          {similares.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3">
              <span>
                {s.descripcion}{" "}
                <span className="text-xs text-muted-foreground">
                  ({s.codigo} · {Math.round(s.similitud * 100)}% similar)
                </span>{" "}
                <BadgesDiferencia
                  medidaDistinta={s.medidaDistinta}
                  unidadDistinta={s.unidadDistinta}
                />
              </span>
              <Button size="sm" variant="outline" onClick={() => elegirSugerencia(s)}>
                Usar este
              </Button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setMostrandoFormNuevo(true)}
            className="text-xs text-amber-800 underline underline-offset-2 hover:text-amber-950"
          >
            No, es un insumo distinto -- solicitarlo de todas formas
          </button>
        </div>
      )}

      {mostrandoFormNuevo && (
        <div className="space-y-3 rounded-lg border border-sky-300 bg-sky-50 p-4">
          <p className="text-sm font-medium text-sky-900">
            Solicitar &quot;{busqueda.trim()}&quot; como insumo nuevo -- queda pendiente
            de aprobación (le asignan precio en el panel de admin).
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40 space-y-1.5">
              <label className="text-xs text-sky-800">Tipo</label>
              {tipos.length > 1 ? (
                <select
                  value={tipoInsumoNuevo}
                  onChange={(e) => setTipoInsumoNuevo(e.target.value)}
                  className="h-10 w-full rounded-md border bg-white px-2 text-sm"
                >
                  {tipos.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex h-10 items-center rounded-md border bg-white px-2 text-sm text-muted-foreground">
                  {tipoInsumoNuevo}
                </div>
              )}
            </div>

            <div className="w-32 space-y-1.5">
              <label className="text-xs text-sky-800">Cantidad</label>
              <Input
                type="number"
                min="0"
                step="any"
                value={cantidad}
                onChange={(e) => setCantidad(e.target.value)}
                className="h-10 bg-white"
                placeholder="por unidad"
              />
            </div>

            <div className="w-56 space-y-1.5">
              <label className="text-xs text-sky-800">Unidad</label>
              <select
                value={uMInsumoNuevo}
                onChange={(e) => setUMInsumoNuevo(e.target.value)}
                className="h-10 w-full rounded-md border bg-white px-2 text-sm"
              >
                <option value="">Elegir...</option>
                {UNIDADES_MAESTRO.map((u) => (
                  <option key={u.codigo} value={u.texto}>
                    {u.texto}
                  </option>
                ))}
              </select>
            </div>

            <Button onClick={handleEnviarSolicitud} disabled={enviandoSolicitud}>
              {enviandoSolicitud ? "Enviando..." : "Enviar solicitud"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setMostrandoFormNuevo(false)
                setUMInsumoNuevo("")
              }}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}

      {solicitudEnviada && (
        <p className="text-sm text-emerald-700">
          ✓ Solicitud enviada -- un admin la revisa en el panel de aprobación y le
          asigna precio. Cuando se apruebe, si este APU ya está armado, el
          insumo se agrega solo con cantidad 1 (puedes ajustarla después).
        </p>
      )}

      {mensaje && <p className="text-sm text-muted-foreground">{mensaje}</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Buscador de MANO DE OBRA -- análogo a BuscadorInsumoCategoria, pero
// contra mano_obra_categorias (buscarManoObraSimilares/agregarManoObraApu).
// Sin rendimiento: mano de obra no lo usa en el cálculo (ver
// recalcular_valor_apu / rendimientoEsEditable más arriba), así que ni
// se pide acá -- pedirlo sería sugerir que sí participa.
// ---------------------------------------------------------------------------

// Normaliza para comparar sin importar acentos/mayúsculas -- "instalacion"
// debe encontrar "Instalación". Suficiente para un filtro local sobre
// ~150 filas; no hace falta el motor de similitud completo acá.
function normalizarTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
}

function BuscadorManoObraCategoria({
  apuId,
  presupuestoItemId,
  onAgregado,
}: {
  apuId: string
  presupuestoItemId: string
  onAgregado: () => void
}) {
  const [busqueda, setBusqueda] = useState("")
  // Catálogo completo, traído UNA vez al abrir esta sección (no en cada
  // tecla) -- ver comentario de listarManoObraCategoriasCompleto en
  // actions.ts. null mientras carga, [] si falló o está vacío.
  const [catalogo, setCatalogo] = useState<CategoriaManoObra[] | null>(null)
  const [seleccionado, setSeleccionado] = useState<CategoriaManoObra | null>(null)
  const [cantidad, setCantidad] = useState("1")
  const [agregando, setAgregando] = useState(false)
  const [enviandoSolicitud, setEnviandoSolicitud] = useState(false)
  const [solicitudEnviada, setSolicitudEnviada] = useState(false)
  const [mensaje, setMensaje] = useState<string | null>(null)

  const inputRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listarManoObraCategoriasCompleto()
      .then(setCatalogo)
      .catch(() => setCatalogo([]))
  }, [])

  // Filtro 100% local, sin red -- de ahí la ganancia de velocidad vs.
  // el roundtrip al servidor por cada pausa al escribir que había antes.
  const sugerencias = useMemo(() => {
    if (!catalogo || seleccionado) return []
    const q = normalizarTexto(busqueda)
    if (busqueda.trim() === COMODIN_LISTAR) return catalogo.slice(0, 50)
    if (q.length < 2) return []
    return catalogo.filter((c) => normalizarTexto(c.categoria).includes(q)).slice(0, 20)
  }, [catalogo, busqueda, seleccionado])

  function elegirSugerencia(categoria: CategoriaManoObra) {
    setSeleccionado(categoria)
    setBusqueda(categoria.categoria)
    setMensaje(null)
  }

  async function handleAgregar() {
    if (!seleccionado) return
    if (!cantidad || Number(cantidad) <= 0) {
      setMensaje("Ingresa una cantidad válida.")
      return
    }
    setAgregando(true)
    setMensaje(null)
    try {
      await agregarManoObraApu({
        apuId,
        manoObraCategoriaId: seleccionado.id,
        cantidad: Number(cantidad),
      })
      onAgregado()
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo agregar la categoría de mano de obra.")
    } finally {
      setAgregando(false)
    }
  }

  async function handleEnviarSolicitud() {
    const texto = busqueda.trim()
    if (texto.length < 2) return
    setEnviandoSolicitud(true)
    setMensaje(null)
    try {
      await crearSolicitudManoObra({ descripcion: texto, presupuestoItemId })
      setSolicitudEnviada(true)
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo enviar la solicitud.")
    } finally {
      setEnviandoSolicitud(false)
    }
  }

  const sinPrecio = seleccionado != null && seleccionado.valorUnitario == null

  return (
    <div className="space-y-3">
      <div ref={inputRef} className="relative">
        <Input
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value)
            setSeleccionado(null)
            setMensaje(null)
            setSolicitudEnviada(false)
          }}
          placeholder="Busca una categoría de mano de obra..."
          className="h-10"
        />
      </div>
      {catalogo === null && <p className="text-xs text-muted-foreground">Cargando catálogo...</p>}
      <DropdownFlotante anchorRef={inputRef} abierto={sugerencias.length > 0 && !seleccionado}>
        <div className="max-h-72 w-full overflow-auto rounded-lg border bg-background shadow-lg">
          {sugerencias.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => elegirSugerencia(s)}
              className="flex w-full flex-col items-start gap-0.5 border-b px-4 py-2.5 text-left text-sm last:border-b-0 hover:bg-muted"
            >
              <span>{s.categoria}</span>
              <span className="text-xs text-muted-foreground">
                {s.grupo ?? "sin grupo"} · {s.unidad} ·{" "}
                {s.valorUnitario == null ? (
                  <span className="text-amber-700">sin precio</span>
                ) : (
                  formatoCOP(s.valorUnitario)
                )}
              </span>
            </button>
          ))}
        </div>
      </DropdownFlotante>

      {seleccionado && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-32 space-y-1.5">
            <label className="text-xs text-muted-foreground">Cantidad</label>
            <Input
              type="number"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              className="h-10"
            />
          </div>

          {sinPrecio ? (
            <p className="text-xs text-amber-700">
              Esta categoría todavía no tiene precio -- pide que se defina en el catálogo de
              mano de obra antes de poder agregarla.
            </p>
          ) : (
            <Button onClick={handleAgregar} disabled={agregando}>
              {agregando ? "Agregando..." : "Agregar"}
            </Button>
          )}
        </div>
      )}

      {!seleccionado && busqueda.trim().length >= 2 && catalogo !== null && sugerencias.length === 0 && !solicitudEnviada && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            No hay ninguna categoría de mano de obra parecida a &quot;{busqueda.trim()}&quot;.
          </p>
          <Button variant="outline" size="sm" onClick={handleEnviarSolicitud} disabled={enviandoSolicitud}>
            {enviandoSolicitud ? "Enviando..." : `Solicitar "${busqueda.trim()}" como categoría nueva`}
          </Button>
        </div>
      )}

      {solicitudEnviada && (
        <p className="text-sm text-emerald-700">
          ✓ Solicitud enviada -- un admin la revisa en /admin-mano-obra y le asigna grupo,
          unidad y valor. Cuando se apruebe, si este APU ya está armado, la categoría se
          agrega sola con cantidad 1 (puedes ajustarla después).
        </p>
      )}

      {mensaje && <p className="text-sm text-muted-foreground">{mensaje}</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Buscador de EQUIPO -- análogo a BuscadorInsumoCategoria, contra
// equipo_categorias (buscarEquipoSimilares/agregarEquipoApu). A
// diferencia de mano de obra, equipo SÍ multiplica por cantidad ×
// rendimiento (fórmula marcada "revisar después" en el handoff), así
// que el formulario sí pide rendimiento -- igual que insumos.
// ---------------------------------------------------------------------------

function BuscadorEquipoCategoria({
  apuId,
  presupuestoItemId,
  onAgregado,
}: {
  apuId: string
  presupuestoItemId: string
  onAgregado: () => void
}) {
  const [busqueda, setBusqueda] = useState("")
  const [sugerenciasEncontradas, setSugerencias] = useState<CategoriaEquipo[]>([])
  const [seleccionado, setSeleccionado] = useState<CategoriaEquipo | null>(null)
  const [cantidad, setCantidad] = useState("")
  const [rendimiento, setRendimiento] = useState("1")
  const [agregando, setAgregando] = useState(false)
  const [enviandoSolicitud, setEnviandoSolicitud] = useState(false)
  const [solicitudEnviada, setSolicitudEnviada] = useState(false)
  const [mensaje, setMensaje] = useState<string | null>(null)

  const inputRef = useRef<HTMLDivElement>(null)

  // Lo que se muestra se deriva en el render; el efecto solo busca.
  const sugerencias = !seleccionado && busqueda.trim().length >= 2 ? sugerenciasEncontradas : []

  useEffect(() => {
    if (seleccionado || busqueda.trim().length < 2) return
    const timeout = setTimeout(() => {
      buscarEquipoSimilares(busqueda).then(setSugerencias).catch(console.error)
    }, 300)
    return () => clearTimeout(timeout)
  }, [busqueda, seleccionado])

  function elegirSugerencia(categoria: CategoriaEquipo) {
    setSeleccionado(categoria)
    setBusqueda(categoria.categoria)
    setSugerencias([])
    setMensaje(null)
  }

  async function handleAgregar() {
    if (!seleccionado) return
    if (!cantidad || Number(cantidad) <= 0) {
      setMensaje("Ingresa una cantidad válida.")
      return
    }
    setAgregando(true)
    setMensaje(null)
    try {
      await agregarEquipoApu({
        apuId,
        equipoCategoriaId: seleccionado.id,
        cantidad: Number(cantidad),
        rendimiento: rendimiento ? Number(rendimiento) : 1,
      })
      onAgregado()
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo agregar el equipo.")
    } finally {
      setAgregando(false)
    }
  }

  async function handleEnviarSolicitud() {
    const texto = busqueda.trim()
    if (texto.length < 2) return
    setEnviandoSolicitud(true)
    setMensaje(null)
    try {
      await crearSolicitudEquipo({ descripcion: texto, presupuestoItemId })
      setSolicitudEnviada(true)
    } catch (e) {
      setMensaje(e instanceof Error ? e.message : "No se pudo enviar la solicitud.")
    } finally {
      setEnviandoSolicitud(false)
    }
  }

  const sinPrecio = seleccionado != null && seleccionado.valorUnitario == null

  return (
    <div className="space-y-3">
      <div ref={inputRef} className="relative">
        <Input
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value)
            setSeleccionado(null)
            setMensaje(null)
            setSolicitudEnviada(false)
          }}
          placeholder="Busca un equipo/maquinaria..."
          className="h-10"
        />
      </div>
      <DropdownFlotante anchorRef={inputRef} abierto={sugerencias.length > 0 && !seleccionado}>
        <div className="max-h-72 w-full overflow-auto rounded-lg border bg-background shadow-lg">
          {sugerencias.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => elegirSugerencia(s)}
              className="flex w-full flex-col items-start gap-0.5 border-b px-4 py-2.5 text-left text-sm last:border-b-0 hover:bg-muted"
            >
              <span>{s.categoria}</span>
              <span className="text-xs text-muted-foreground">
                {s.grupo ?? "sin grupo"} · {s.unidad} ·{" "}
                {s.valorUnitario == null ? (
                  <span className="text-amber-700">sin precio</span>
                ) : (
                  formatoCOP(s.valorUnitario)
                )}
              </span>
            </button>
          ))}
        </div>
      </DropdownFlotante>

      {seleccionado && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-32 space-y-1.5">
            <label className="text-xs text-muted-foreground">Cantidad</label>
            <Input
              type="number"
              value={cantidad}
              onChange={(e) => setCantidad(e.target.value)}
              className="h-10"
            />
          </div>

          <div className="w-32 space-y-1.5">
            <label className="text-xs text-muted-foreground" title="Multiplicador libre, default 1">
              Rendimiento
            </label>
            <Input
              type="number"
              value={rendimiento}
              onChange={(e) => setRendimiento(e.target.value)}
              className="h-10"
            />
          </div>

          {sinPrecio ? (
            <p className="text-xs text-amber-700">
              Este equipo todavía no tiene precio -- pide que se defina en el catálogo de
              equipo antes de poder agregarlo.
            </p>
          ) : (
            <Button onClick={handleAgregar} disabled={agregando}>
              {agregando ? "Agregando..." : "Agregar"}
            </Button>
          )}
        </div>
      )}

      {!seleccionado && puedeBuscar(busqueda) && sugerencias.length === 0 && !solicitudEnviada && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            No hay ningún equipo parecido a &quot;{busqueda.trim()}&quot;.
          </p>
          <Button variant="outline" size="sm" onClick={handleEnviarSolicitud} disabled={enviandoSolicitud}>
            {enviandoSolicitud ? "Enviando..." : `Solicitar "${busqueda.trim()}" como equipo nuevo`}
          </Button>
        </div>
      )}

      {solicitudEnviada && (
        <p className="text-sm text-emerald-700">
          ✓ Solicitud enviada -- un admin la revisa en /admin-mano-obra (selector &quot;Equipo&quot;) y
          le asigna grupo, unidad y valor. Cuando se apruebe, si este APU ya está armado, el
          equipo se agrega solo con cantidad 1 (puedes ajustarla después).
        </p>
      )}

      {mensaje && <p className="text-sm text-muted-foreground">{mensaje}</p>}
    </div>
  )
}
// Conversión de una línea de insumo: 1 unidad de compra del maestro (caja,
// bulto) = N unidades de la línea (m², kg). Cambiarla recalcula el precio de
// la línea sin volver a leer el precio del maestro.
function EditorConversion({
  linea,
  onGuardar,
}: {
  linea: ItemApu
  onGuardar: (unidad: string, conversion: number) => void
}) {
  const [abierto, setAbierto] = useState(false)
  const conFactor = (linea.factorUnidad ?? 1) !== 1
  // Sin conversión todavía: se propone la que dice el nombre ("X 50 M").
  const delNombre = conFactor ? null : sugerirPresentacion(linea.descripcion, linea.uMCompra ?? null)
  const [unidad, setUnidad] = useState(conFactor ? normalizarUnidad(linea.uM) ?? "" : delNombre?.unidadUso ?? "")
  const [conversion, setConversion] = useState(
    conFactor ? String(linea.factorUnidad) : delNombre ? String(delNombre.contenido).replace(".", ",") : ""
  )
  const compra = nombreUnidad(linea.uMCompra) || "unidad"
  const numero = Number(conversion.replace(",", "."))
  const valida = !!unidad && Number.isFinite(numero) && numero > 0

  if (!abierto) {
    // Más a la vista (pedido del usuario, 2026-11-23): la requisición se pide en la
    // unidad de compra, así que una línea en otra unidad sin conversión no se puede
    // pedir y sale en Mis pendientes ("Conversión de unidad pendiente").
    const pendiente = conversionPendiente(linea.uM, linea.uMCompra, linea.factorUnidad ?? 1)
    return pendiente ? (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="mt-1 inline-flex items-center gap-1 rounded-md border border-amber-400 bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-200"
        title={`La línea va en ${nombreUnidad(linea.uM) || "otra unidad"} y el insumo se compra por ${compra}: escribe cuánto trae.`}
      >
        <ArrowLeftRight className="size-3" />
        Falta conversión
      </button>
    ) : (
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="mt-1 inline-flex items-center gap-1 rounded-md border border-primary/40 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
        title="1 unidad de compra del insumo = cuántas unidades de esta línea"
      >
        <ArrowLeftRight className="size-3" />
        {conFactor ? "Cambiar conversión" : "Conversión"}
      </button>
    )
  }
  return (
    <div className="mt-1 space-y-1 rounded-md border bg-background p-2 text-[11px] text-foreground">
      <div className="flex items-center gap-1">
        <span className="shrink-0">1 {compra} =</span>
        <input
          value={conversion}
          onChange={(e) => setConversion(e.target.value)}
          inputMode="decimal"
          className="h-6 w-14 rounded border px-1"
          aria-label="Conversión"
        />
        <select value={unidad} onChange={(e) => setUnidad(e.target.value)} className="h-6 rounded border px-1" aria-label="Unidad de la línea">
          <option value="">…</option>
          {UNIDADES_DE_USO.map((u) => (
            <option key={u.codigo} value={u.codigo}>
              {u.nombre}
            </option>
          ))}
        </select>
      </div>
      <p className="text-muted-foreground">La cantidad de la línea ({linea.cantidad}) queda en esa unidad.</p>
      {delNombre && <p className="text-muted-foreground">Propuesta leída del nombre del insumo; cámbiala si no es así.</p>}
      {valida && avisoConversionRara(numero, compra, nombreUnidad(unidad)) && (
        <p className="font-medium text-red-700">{avisoConversionRara(numero, compra, nombreUnidad(unidad))}</p>
      )}
      <p className="text-muted-foreground">
        La primera conversión del insumo queda en la Maestra para los demás APU. Cambiarla aquí solo cambia esta línea.
      </p>
      <div className="flex gap-1">
        <button
          type="button"
          disabled={!valida}
          onClick={() => {
            onGuardar(unidad, numero)
            setAbierto(false)
          }}
          className="rounded bg-primary px-2 py-0.5 text-primary-foreground disabled:opacity-50"
        >
          Guardar
        </button>
        <button type="button" onClick={() => setAbierto(false)} className="rounded border px-2 py-0.5">
          Cancelar
        </button>
      </div>
    </div>
  )
}
