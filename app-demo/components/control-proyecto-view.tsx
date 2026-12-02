"use client"

import { useEffect, useMemo, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronUp, Eye, Loader2, Search } from "lucide-react"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { useProyectoActual } from "@/components/proyecto-provider"
import { SinProyecto } from "@/components/sin-proyecto"
import { Input } from "@/components/ui/input"
import { DetalleSolicitudContrato, tituloTipoContrato } from "@/components/detalle-solicitud-contrato"
import { Button } from "@/components/ui/button"
import { formatearFechaSinHora } from "@/lib/fechas"
import {
  buscarInsumosPrecios,
  comparacionPrecio,
  gastoAdministrativo,
  gastoPorGrupo,
  GRUPOS_GASTO,
  indexarPrecios,
  porcentaje,
  totalesControl,
  type ControlProyecto,
  type DetalleGasto,
  type GrupoGasto,
  type LineaGasto,
  type PrecioProveedor,
} from "@/lib/control-proyecto"
import { obtenerControlProyecto, obtenerDetalleGasto } from "@/app/(app)/admin/visualizacion/actions"

// ---------------------------------------------------------------------------
// Control del proyecto: a dónde va la plata del proyecto actual (el de la
// barra de arriba). Pensado primero para celular: cifras en tarjetas, listas en
// renglones (no tablas anchas). Todo sale de control_proyecto (una llamada).
// ---------------------------------------------------------------------------

const pesos = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 })
const numero = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 2 })

// Millones abreviados para las tarjetas ("$1.234 M"); debajo de un millón, completo.
function pesosCortos(v: number) {
  if (Math.abs(v) < 1_000_000) return pesos.format(v)
  return `$${new Intl.NumberFormat("es-CO", { maximumFractionDigits: Math.abs(v) < 10_000_000 ? 1 : 0 }).format(v / 1_000_000)} M`
}
// Con un decimal por debajo de 10 % (al empezar la obra todo saldría "0 %").
const pct = (v: number) => (v > 0 && v < 0.1 ? "< 0,1 %" : `${new Intl.NumberFormat("es-CO", { maximumFractionDigits: v < 10 ? 1 : 0 }).format(v)} %`)
const fecha = (iso: string) => formatearFechaSinHora(iso)

const COLOR: Record<GrupoGasto, string> = {
  presupuesto: "bg-sky-500",
  extraordinarias: "bg-orange-500",
  actas: "bg-emerald-500",
  administrativas: "bg-violet-500",
  pagos: "bg-rose-500",
  caja_menor: "bg-yellow-500",
  nomina: "bg-slate-500",
}

type Pestana = "capitulos" | "proveedores" | "contratos"

export function ControlProyectoView() {
  const { proyecto } = useProyectoActual()
  const proyectoId = proyecto?.id ?? null
  // Resultado con el proyecto al que corresponde: lo de otro proyecto no se
  // muestra (sin setState dentro del efecto, ver CLAUDE.md).
  const [carga, setCarga] = useState<{ proyectoId: string; datos: ControlProyecto | null; error: string | null } | null>(null)
  const vigente = proyectoId != null && carga?.proyectoId === proyectoId ? carga : null
  const datos = vigente?.datos ?? null
  const [pestana, setPestana] = useState<Pestana>("capitulos")

  useEffect(() => {
    if (!proyectoId) return
    let activo = true
    obtenerControlProyecto(proyectoId)
      .then((d: ControlProyecto) => activo && setCarga({ proyectoId, datos: d, error: null }))
      .catch((e) => activo && setCarga({ proyectoId, datos: null, error: e instanceof Error ? e.message : "No se pudo cargar el control del proyecto." }))
    return () => {
      activo = false
    }
  }, [proyectoId])

  return (
    <>
      <EncabezadoPagina titulo="Control del proyecto" subtitulo="En qué se ha gastado lo aprobado, contra el presupuesto, y el avance." />
      <main className="mx-auto w-full max-w-5xl space-y-5 p-4 sm:p-6">
        {!proyecto ? (
          <SinProyecto />
        ) : vigente?.error ? (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{vigente.error}</div>
        ) : !datos ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Cargando el control del proyecto...
          </div>
        ) : !datos.tienePresupuesto ? (
          <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
            Este proyecto todavía no tiene presupuesto cargado.
          </div>
        ) : (
          // key: al cambiar de proyecto se limpian búsqueda y desplegados.
          <div key={proyecto.id} className="space-y-5">
            <Resumen datos={datos} proyectoId={proyecto.id} />
            <div className="flex gap-1 overflow-x-auto border-b" role="tablist" aria-label="Detalle">
              {(
                [
                  ["capitulos", "Capítulos"],
                  ["proveedores", "Proveedores"],
                  ["contratos", "Contratos"],
                ] as const
              ).map(([valor, etiqueta]) => (
                <button
                  key={valor}
                  type="button"
                  role="tab"
                  aria-selected={pestana === valor}
                  onClick={() => setPestana(valor)}
                  className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${
                    pestana === valor ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {etiqueta}
                </button>
              ))}
            </div>
            {pestana === "capitulos" && <Capitulos datos={datos} proyectoId={proyecto.id} />}
            {pestana === "proveedores" && <Proveedores datos={datos} />}
            {pestana === "contratos" && <Contratos datos={datos} />}
          </div>
        )}
      </main>
    </>
  )
}

// ---------------------------------------------------------------- resumen

function Tarjeta({ etiqueta, valor, detalle, aviso }: { etiqueta: string; valor: string; detalle?: string; aviso?: boolean }) {
  return (
    <div className={`rounded-lg p-3 ${aviso ? "bg-amber-50 text-amber-900" : "bg-muted/50"}`}>
      <p className={`text-xs ${aviso ? "text-amber-800" : "text-muted-foreground"}`}>{etiqueta}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums sm:text-2xl">{valor}</p>
      {detalle && <p className={`mt-0.5 text-xs ${aviso ? "text-amber-800" : "text-muted-foreground"}`}>{detalle}</p>}
    </div>
  )
}

function Resumen({ datos, proyectoId }: { datos: ControlProyecto; proyectoId: string }) {
  const t = totalesControl(datos)
  const [verSobre, setVerSobre] = useState(false)

  return (
    <section className="space-y-4">
      {datos.itemsSobre.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900">
          <button type="button" onClick={() => setVerSobre((v) => !v)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="flex-1 font-medium">
              {datos.itemsSobre.length === 1 ? "1 ítem va" : `${datos.itemsSobre.length} ítems van`} sobre presupuesto
            </span>
            {verSobre ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
          {verSobre && (
            <ul className="divide-y divide-amber-200 border-t border-amber-200">
              {datos.itemsSobre.map((i) => (
                <li key={i.codigo} className="px-3 py-2">
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0">
                      <span className="font-medium tabular-nums">{i.codigo}</span> {i.descripcion}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">+{pesosCortos(i.exceso)}</span>
                  </div>
                  <p className="text-xs text-amber-800">
                    {i.capitulo} · gastado {pesosCortos(i.gastado)} de {pesosCortos(i.presupuesto)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tarjeta etiqueta="Presupuesto" valor={pesosCortos(datos.presupuesto)} detalle="Versión vigente" />
        <Tarjeta
          etiqueta="Gastado (aprobado)"
          valor={pesosCortos(t.gastado)}
          detalle={`${pct(t.pctGastado)} del presupuesto · ${t.pctGastado > 100 ? "ya lo supera" : `quedan ${pesosCortos(t.disponible)}`}`}
          aviso={t.pctGastado > 100}
        />
        <Tarjeta
          etiqueta="Avance de bodega"
          valor={pct(t.pctBodega)}
          detalle={`Salió ${pesosCortos(datos.salidasValor)} de ${pesosCortos(datos.presupuestoMateriales)} en materiales`}
        />
        <Tarjeta
          etiqueta="Avance de actas"
          valor={pct(t.pctActas)}
          detalle={
            datos.contratado > 0
              ? `${pesosCortos(datos.actasContratadas)} en actas (bruto) de ${pesosCortos(datos.contratado)} contratado`
              : "Sin contratos aprobados"
          }
        />
      </div>

      <EnQueSeHaGastado datos={datos} proyectoId={proyectoId} />
    </section>
  )
}

// ---------------------------------------------------------------- en qué se ha gastado

// Detalles ya pedidos, por clave (grupo o capítulo): abrir otra vez no consulta.
type EstadoDetalle = { datos: DetalleGasto | null; error: string | null }

function useDetalleGasto(proyectoId: string) {
  const [abierto, setAbierto] = useState<string | null>(null)
  const [detalles, setDetalles] = useState<Record<string, EstadoDetalle>>({})

  function alternar(clave: string, grupo: GrupoGasto | "capitulo", capituloId: string | null = null) {
    if (abierto === clave) return setAbierto(null)
    setAbierto(clave)
    if (detalles[clave]?.datos) return
    const guardar = (e: EstadoDetalle) => setDetalles((d) => ({ ...d, [clave]: e }))
    guardar({ datos: null, error: null })
    obtenerDetalleGasto(proyectoId, grupo, capituloId)
      .then((datos: DetalleGasto) => guardar({ datos, error: null }))
      .catch(() => guardar({ datos: null, error: "No se pudo cargar el detalle. Ciérralo y ábrelo otra vez." }))
  }

  return { abierto, detalles, alternar }
}

function EnQueSeHaGastado({ datos, proyectoId }: { datos: ControlProyecto; proyectoId: string }) {
  const grupos = useMemo(() => gastoPorGrupo(datos), [datos])
  const { abierto, detalles, alternar } = useDetalleGasto(proyectoId)

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-medium">En qué se ha gastado</h2>
      {grupos.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Todavía no hay gasto aprobado.</p>
      ) : (
        <>
          <div className="flex h-4 gap-px overflow-hidden rounded bg-muted" aria-hidden="true">
            {grupos.map((g) => (
              <div key={g.grupo} className={COLOR[g.grupo]} style={{ width: `${g.pct}%` }} />
            ))}
          </div>
          <ul className="divide-y rounded-lg border">
            {grupos.map((g) => (
              <li key={g.grupo}>
                <button
                  type="button"
                  onClick={() => alternar(g.grupo, g.grupo)}
                  aria-expanded={abierto === g.grupo}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40"
                >
                  <span className={`size-2.5 shrink-0 rounded-sm ${COLOR[g.grupo]}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{GRUPOS_GASTO[g.grupo].etiqueta}</span>
                    <span className="block text-xs text-muted-foreground">{GRUPOS_GASTO[g.grupo].ayuda}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-medium tabular-nums">{pesosCortos(g.valor)}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{pct(g.pct)}</span>
                  </span>
                  {abierto === g.grupo ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
                </button>
                {abierto === g.grupo && <Detalle estado={detalles[g.grupo]} />}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Solo lo aprobado, con IVA; las requisiciones sin orden de compra no se descuentan.
        {datos.excedentes > 0 && ` De las compras, ${pesosCortos(datos.excedentes)} son excedentes (se compró más de lo pedido por el redondeo).`}
        {datos.presupuestoManoObra > 0 && ` Contratado: ${pct(totalesControl(datos).pctContratadoMo)} del presupuesto de mano de obra.`}
      </p>
    </div>
  )
}

const PRIMERAS_LINEAS = 10

function Detalle({ estado, conGrupo = false }: { estado: EstadoDetalle | undefined; conGrupo?: boolean }) {
  const [verTodas, setVerTodas] = useState(false)
  if (estado?.error) return <p className="border-t bg-muted/20 px-3 py-2 text-sm text-destructive">{estado.error}</p>
  if (!estado?.datos)
    return (
      <p className="flex items-center border-t bg-muted/20 px-3 py-3 text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Cargando el detalle...
      </p>
    )
  const { lineas, n } = estado.datos
  const visibles = verTodas ? lineas : lineas.slice(0, PRIMERAS_LINEAS)
  return (
    <div className="border-t bg-muted/20 px-3">
      <ul className="divide-y">
        {visibles.map((l) => (
          <LineaDelDetalle key={l.id} l={l} conGrupo={conGrupo} />
        ))}
      </ul>
      {lineas.length === 0 && <p className="py-3 text-sm text-muted-foreground">Sin gastos para mostrar.</p>}
      {lineas.length > PRIMERAS_LINEAS && (
        <button type="button" onClick={() => setVerTodas((v) => !v)} className="w-full border-t py-2 text-left text-sm text-primary hover:underline">
          {verTodas ? "Ver menos" : `Ver los ${lineas.length - PRIMERAS_LINEAS} restantes`}
        </button>
      )}
      {verTodas && n > lineas.length && (
        <p className="border-t py-2 text-xs text-muted-foreground">
          Se muestran los {lineas.length} más altos de {numero.format(n)}.
        </p>
      )}
    </div>
  )
}

function LineaDelDetalle({ l, conGrupo }: { l: LineaGasto; conGrupo: boolean }) {
  const datos = [
    l.quien,
    l.cantidad !== null && `${numero.format(l.cantidad)}${l.um ? ` ${l.um}` : ""}`,
    l.documento,
    l.fecha && fecha(l.fecha),
  ].filter(Boolean)
  return (
    <li className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-sm break-words">
          {l.titulo}
          {conGrupo && l.grupo === "extraordinarias" && (
            <span className="ml-1.5 rounded bg-orange-100 px-1.5 py-0.5 text-xs font-medium text-orange-800">Extraordinaria</span>
          )}
        </p>
        <p className="text-xs break-words text-muted-foreground">{datos.join(" · ")}</p>
        {l.item && <p className="text-xs break-words text-muted-foreground">Ítem {l.item}</p>}
        {l.nota && <p className="line-clamp-2 text-xs break-words text-muted-foreground italic" title={l.nota}>{l.nota}</p>}
      </div>
      <span className="shrink-0 text-sm tabular-nums">{pesos.format(l.valor)}</span>
    </li>
  )
}

// ---------------------------------------------------------------- capítulos

const SIN_ITEM = "sin-item"

function Capitulos({ datos, proyectoId }: { datos: ControlProyecto; proyectoId: string }) {
  const capitulos = useMemo(() => [...datos.capitulos].sort((a, b) => b.compras + b.actas - (a.compras + a.actas) || a.codigo.localeCompare(b.codigo, "es", { numeric: true })), [datos.capitulos])
  const { abierto, detalles, alternar } = useDetalleGasto(proyectoId)
  return (
    <section className="space-y-1">
      <ul className="divide-y rounded-lg border">
        {capitulos.map((c) => {
          const gastado = c.compras + c.actas
          const p = porcentaje(gastado, c.presupuesto)
          const pasado = gastado > c.presupuesto && gastado > 0
          const ancho = (v: number) => ({ width: `${Math.min(porcentaje(v, Math.max(c.presupuesto, gastado)), 100)}%` })
          const partes = [
            c.compras - c.extraordinarias >= 0.5 && `compras ${pesosCortos(c.compras - c.extraordinarias)}`,
            c.extraordinarias > 0 && `extraordinarias ${pesosCortos(c.extraordinarias)}`,
            c.actas > 0 && `actas ${pesosCortos(c.actas)}`,
          ].filter(Boolean)
          const contenido = (
            <>
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 font-medium">
                  <span className="tabular-nums">{c.codigo}</span> · {c.descripcion}
                </span>
                <span className={`shrink-0 tabular-nums ${pasado ? "font-medium text-amber-700" : ""}`}>{pct(p)}</span>
              </span>
              <span className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className={COLOR.presupuesto} style={ancho(c.compras - c.extraordinarias)} />
                <span className={COLOR.extraordinarias} style={ancho(c.extraordinarias)} />
                <span className={COLOR.actas} style={ancho(c.actas)} />
              </span>
              <span className={`mt-1 flex items-center gap-1 text-xs ${pasado ? "text-amber-700" : "text-muted-foreground"}`}>
                <span className="min-w-0 flex-1">{[`${pesosCortos(gastado)} de ${pesosCortos(c.presupuesto)}`, ...partes].join(" · ")}</span>
                {gastado > 0 && (abierto === c.id ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />)}
              </span>
            </>
          )
          return (
            <li key={c.id}>
              {gastado > 0 ? (
                <button
                  type="button"
                  onClick={() => alternar(c.id, "capitulo", c.id)}
                  aria-expanded={abierto === c.id}
                  className="block w-full px-3 py-2.5 text-left hover:bg-muted/40"
                >
                  {contenido}
                </button>
              ) : (
                <div className="px-3 py-2.5">{contenido}</div>
              )}
              {abierto === c.id && <Detalle estado={detalles[c.id]} conGrupo />}
            </li>
          )
        })}
        {datos.sinItem > 0 && (
          <li>
            <button
              type="button"
              onClick={() => alternar(SIN_ITEM, "capitulo", null)}
              aria-expanded={abierto === SIN_ITEM}
              className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/40"
            >
              <span className="min-w-0">
                <span className="block font-medium">Sin capítulo</span>
                <span className="block text-xs text-muted-foreground">Ítems que ya no están en la versión vigente y actas por porcentaje</span>
              </span>
              <span className="flex shrink-0 items-center gap-1 tabular-nums">
                {pesosCortos(datos.sinItem)}
                {abierto === SIN_ITEM ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
              </span>
            </button>
            {abierto === SIN_ITEM && <Detalle estado={detalles[SIN_ITEM]} conGrupo />}
          </li>
        )}
      </ul>
      {gastoAdministrativo(datos) > 0 && (
        <p className="px-1 text-xs text-muted-foreground">
          Además, {pesosCortos(gastoAdministrativo(datos))} en gasto administrativo, que no va contra un capítulo (ver “En qué se ha gastado”).
        </p>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- proveedores

const CLASE_PRECIO = {
  debajo: "bg-emerald-100 text-emerald-800",
  encima: "bg-amber-100 text-amber-800",
  sin_referencia: "bg-muted text-foreground",
}

function PrecioChip({ p }: { p: PrecioProveedor }) {
  const c = comparacionPrecio(p.precioPromedio, p.precioPresupuesto)
  return (
    <span
      className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${CLASE_PRECIO[c]}`}
      title={p.precioPresupuesto ? `Presupuesto: ${pesos.format(p.precioPresupuesto)}` : "Sin precio en el presupuesto"}
    >
      {pesos.format(p.precioPromedio)}
    </span>
  )
}

const PRIMEROS_PROVEEDORES = 5

function Proveedores({ datos }: { datos: ControlProyecto }) {
  const [busqueda, setBusqueda] = useState("")
  const [verTodos, setVerTodos] = useState(false)
  const [abierto, setAbierto] = useState<string | null>(null)
  const indice = useMemo(() => indexarPrecios(datos.precios), [datos.precios])
  const nombreProveedor = useMemo(() => new Map(datos.proveedores.map((p) => [p.id, p.nombre])), [datos.proveedores])
  const encontrados = useMemo(() => buscarInsumosPrecios(indice.porInsumo, busqueda), [indice, busqueda])
  const buscando = busqueda.trim().length >= 2

  if (datos.proveedores.length === 0) {
    return <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Todavía no hay órdenes de compra aprobadas.</p>
  }

  const maximo = datos.proveedores[0]?.total ?? 0
  const visibles = verTodos ? datos.proveedores : datos.proveedores.slice(0, PRIMEROS_PROVEEDORES)
  const resto = datos.proveedores.slice(PRIMEROS_PROVEEDORES)
  const totalResto = resto.reduce((s, p) => s + p.total, 0)

  return (
    <section className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar insumo (cemento, acero...)" className="pl-8" />
      </div>

      {buscando ? (
        encontrados.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Ningún insumo comprado coincide con “{busqueda.trim()}”.</p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Precio promedio de lo comprado a cada proveedor, sin IVA. Verde: igual o por debajo del presupuesto; ámbar: por encima.
            </p>
            {encontrados.map((i) => (
              <div key={i.insumoId} className="rounded-lg border px-3 py-2.5">
                <p className="text-sm font-medium">{i.descripcion}</p>
                <p className="text-xs text-muted-foreground">
                  {i.precioPresupuesto ? `Presupuesto ${pesos.format(i.precioPresupuesto)}` : "Sin precio en el presupuesto"}
                  {i.um && ` / ${i.um}`} · {numero.format(i.cantidad)} comprados
                </p>
                <ul className="mt-1.5 divide-y">
                  {i.proveedores.map((p) => (
                    <li key={p.proveedorId} className="flex items-center justify-between gap-3 py-1.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm">{nombreProveedor.get(p.proveedorId) ?? "(proveedor)"}</p>
                        <p className="text-xs text-muted-foreground">
                          {numero.format(p.cantidad)} · última {p.ultima ? fecha(p.ultima) : "—"}
                        </p>
                      </div>
                      <PrecioChip p={p} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {datos.proveedores.length} {datos.proveedores.length === 1 ? "proveedor" : "proveedores"} · {pesosCortos(datos.compras + datos.administrativoCompras)} en órdenes aprobadas. Toca uno
            para ver sus insumos.
          </p>
          <ul className="divide-y rounded-lg border">
            {visibles.map((p) => {
              const abiertoEste = abierto === p.id
              const insumos = indice.porProveedor.get(p.id) ?? []
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => setAbierto(abiertoEste ? null : p.id)}
                    aria-expanded={abiertoEste}
                    className="w-full px-3 py-2.5 text-left hover:bg-muted/40"
                  >
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium">{p.nombre}</span>
                      <span className="shrink-0 tabular-nums">{pesosCortos(p.total)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                      <div className={`h-full ${COLOR.presupuesto}`} style={{ width: `${porcentaje(p.total, maximo)}%` }} />
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      {p.insumos} {p.insumos === 1 ? "insumo" : "insumos"} · {p.ordenes} {p.ordenes === 1 ? "orden" : "órdenes"}
                      {abiertoEste ? <ChevronUp className="ml-auto size-4" /> : <ChevronDown className="ml-auto size-4" />}
                    </p>
                  </button>
                  {abiertoEste && (
                    <ul className="divide-y border-t bg-muted/20 px-3">
                      {insumos.map((i) => (
                        <li key={i.insumoId} className="flex items-center justify-between gap-3 py-1.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm">{i.descripcion}</p>
                            <p className="text-xs text-muted-foreground">
                              {numero.format(i.cantidad)}
                              {i.um && ` ${i.um}`} · {pesosCortos(i.valor)}
                            </p>
                          </div>
                          <PrecioChip p={i} />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              )
            })}
            {resto.length > 0 && (
              <li>
                <button
                  type="button"
                  onClick={() => setVerTodos((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm text-muted-foreground hover:bg-muted/40"
                >
                  <span>{verTodos ? "Ver menos" : `${resto.length} más`}</span>
                  <span className="flex items-center gap-1 tabular-nums">
                    {!verTodos && pesosCortos(totalResto)}
                    {verTodos ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                  </span>
                </button>
              </li>
            )}
          </ul>
        </>
      )}

    </section>
  )
}

// ---------------------------------------------------------------- contratos

function Contratos({ datos }: { datos: ControlProyecto }) {
  const [viendo, setViendo] = useState<string | null>(null)
  if (datos.contratos.length === 0) {
    return <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Este proyecto no tiene contratos aprobados.</p>
  }
  return (
    <>
      <ul className="divide-y rounded-lg border">
        {datos.contratos.map((c) => {
          const p = porcentaje(c.actasAprobadas, c.valor)
          return (
            <li key={c.id} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 font-medium">{c.numeroContrato ?? c.codigo}</span>
                <span className="ml-auto shrink-0 tabular-nums">{pesosCortos(c.valor)}</span>
                <Button size="sm" variant="outline" onClick={() => setViendo(c.id)}>
                  <Eye className="size-4" /> Ver
                </Button>
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {c.contratista} · {tituloTipoContrato(c.tipo)}
                {!c.minutaAprobada && " · minuta sin aprobar"}
              </p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className={`h-full ${COLOR.actas}`} style={{ width: `${Math.min(p, 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Actas aprobadas (bruto) {pesosCortos(c.actasAprobadas)} ({pct(p)}) · saldo {pesosCortos(Math.max(c.valor - c.actasAprobadas, 0))}
                {c.actasPorAprobar > 0 && ` · ${pesosCortos(c.actasPorAprobar)} por aprobar`}
              </p>
            </li>
          )
        })}
      </ul>
      <DetalleSolicitudContrato id={viendo} onCerrar={() => setViendo(null)} resumen />
    </>
  )
}
