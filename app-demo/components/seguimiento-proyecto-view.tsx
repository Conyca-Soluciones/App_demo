"use client"

import { useEffect, useMemo, useState } from "react"
import { Eye, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { BadgePolizaContrato } from "@/components/badge-poliza"
import { DetalleSolicitudContrato } from "@/components/detalle-solicitud-contrato"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { useProyectoActual } from "@/components/proyecto-provider"
import { RequisicionDetalleView } from "@/components/requisicion-detalle-view"
import { TarjetaEspera } from "@/components/requisiciones-administrativas-pagina"
import { SinProyecto } from "@/components/sin-proyecto"
import { TablaExcel, useOrdenExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { AYUDA_DOBLE_CLIC, VentanaDetalle, type CampoDetalle } from "@/components/ventana-detalle"
import { VisorDocumento } from "@/components/visor-documento"
import { CLASE_ETAPA_CONTRATO, ETIQUETA_ETAPA_CONTRATO, etapaContrato, nombreTipoContrato, pesos, plazoTexto, type SolicitudContratoFila } from "@/lib/contratos"
import { formatearFechaSinHora } from "@/lib/fechas"
import { formatoMoneda } from "@/lib/pagos"
import { ETIQUETA_POLIZA_CONTRATO } from "@/lib/polizas"
import { textoPorcentaje } from "@/lib/requisiciones-admin"
import { etapaReqEspera } from "@/lib/requisiciones-administrativas"
import type { RequisicionResumen } from "@/lib/requisiciones-lineas"
import {
  etapaPagoProyecto,
  etapaRequisicion,
  textoSaldoAnticipo,
  tipoPagoProyecto,
  tipoRequisicion,
  type EsperaProyecto,
  type PagoProyecto,
  type PagosProyecto,
} from "@/lib/seguimiento"
import { listarRequisiciones, type FiltrosRequisiciones } from "@/app/(app)/almacen/actions"
import { FiltrosRequisicionesPanel } from "@/components/filtros-requisiciones"
import { contratosDelProyecto, enlaceSoportePagoProyecto, pagosAdminProyecto, requisicionesEnEsperaProyecto } from "@/app/(app)/seguimiento/actions"

// ---------------------------------------------------------------------------
// Seguimiento del proyecto (pedido de la usuaria, 2026-12-03): lo que se ha
// pedido, pagado y contratado en el proyecto actual, lo haya hecho quien lo haya
// hecho. Abre ya consultado (sin filtros) y es solo consulta; el doble clic abre
// el detalle de siempre.
// ---------------------------------------------------------------------------

const PESTANAS = [
  { clave: "requisiciones", titulo: "Requisiciones" },
  { clave: "pagos", titulo: "Pagos administrativos" },
  { clave: "contratos", titulo: "Contratos" },
] as const
type ClavePestana = (typeof PESTANAS)[number]["clave"]

export function SeguimientoProyectoView() {
  const proyecto = useProyectoActual().proyecto
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <EncabezadoPagina titulo="Seguimiento del proyecto" subtitulo="Requisiciones, pagos administrativos y contratos del proyecto, de todas las personas." />
      {proyecto ? (
        // key: al cambiar de proyecto se carga todo otra vez.
        <Seguimiento key={proyecto.id} proyectoId={proyecto.id} />
      ) : (
        <div className="p-4 sm:p-6">
          <SinProyecto />
        </div>
      )}
    </div>
  )
}

function Seguimiento({ proyectoId }: { proyectoId: string }) {
  const [activa, setActiva] = useState<ClavePestana>("requisiciones")
  // Cada pestaña carga la primera vez que se abre y se queda cargada.
  const [vistas, setVistas] = useState<Set<ClavePestana>>(new Set(["requisiciones"]))

  return (
    <main className="min-h-0 flex-1 space-y-4 overflow-auto p-4 sm:p-6">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Qué ver del proyecto">
        {PESTANAS.map((p) => (
          <Button
            key={p.clave}
            size="sm"
            role="tab"
            aria-selected={activa === p.clave}
            variant={activa === p.clave ? "default" : "outline"}
            onClick={() => {
              setActiva(p.clave)
              setVistas((v) => new Set(v).add(p.clave))
            }}
          >
            {p.titulo}
          </Button>
        ))}
      </div>
      {vistas.has("requisiciones") && (
        <div hidden={activa !== "requisiciones"}>
          <Requisiciones proyectoId={proyectoId} />
        </div>
      )}
      {vistas.has("pagos") && (
        <div hidden={activa !== "pagos"}>
          <Pagos proyectoId={proyectoId} />
        </div>
      )}
      {vistas.has("contratos") && (
        <div hidden={activa !== "contratos"}>
          <Contratos proyectoId={proyectoId} />
        </div>
      )}
    </main>
  )
}

// ------------------------------------------------------------------ piezas comunes
const mensajeError = (e: unknown, texto: string) => (e instanceof Error ? e.message : texto)

function Aviso({ texto }: { texto: string }) {
  return <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{texto}</p>
}
function Cargando() {
  return (
    <p className="flex items-center justify-center p-12 text-sm text-muted-foreground">
      <Loader2 className="mr-2 size-4 animate-spin" /> Cargando...
    </p>
  )
}
function Vacio({ texto }: { texto: string }) {
  return <p className="rounded-lg border bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground">{texto}</p>
}
function Casilla({ texto, marcada, onCambiar }: { texto: string; marcada: boolean; onCambiar: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-primary" checked={marcada} onChange={(e) => onCambiar(e.target.checked)} /> {texto}
    </label>
  )
}

// ------------------------------------------------------------------ requisiciones
const EstadoRequisicionFila = ({ r }: { r: RequisicionResumen }) => {
  const e = etapaRequisicion(r)
  return (
    <Badge variant="outline" className={e.clase}>
      {e.etiqueta}
    </Badge>
  )
}

const COLUMNAS_REQUISICIONES: ColumnaExcel<RequisicionResumen>[] = [
  {
    clave: "codigo",
    titulo: "REF",
    ancho: 200,
    fija: true,
    texto: (r) => r.codigo,
    celda: (r) => (
      <span className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="font-medium tabular-nums">{r.codigo}</span>
        {r.urgente && <Badge variant="destructive">Urgente</Badge>}
      </span>
    ),
  },
  { clave: "tipo", titulo: "Tipo", ancho: 130, texto: tipoRequisicion },
  { clave: "solicitante", titulo: "Solicitado por", ancho: 160, texto: (r) => r.solicitanteNombre ?? "" },
  { clave: "creada", titulo: "Creada", ancho: 110, alinear: "center", texto: (r) => formatearFechaSinHora(r.createdAt), valorOrden: (r) => r.createdAt, claseCelda: "tabular-nums" },
  {
    clave: "requerida",
    titulo: "Requerida",
    ancho: 110,
    alinear: "center",
    texto: (r) => (r.fechaRequerida ? formatearFechaSinHora(r.fechaRequerida) : ""),
    valorOrden: (r) => r.fechaRequerida,
    claseCelda: "tabular-nums",
  },
  {
    clave: "estimada",
    titulo: "Entrega estimada",
    ancho: 140,
    alinear: "center",
    texto: (r) => (r.fechaEstimada ? formatearFechaSinHora(r.fechaEstimada) : ""),
    valorOrden: (r) => r.fechaEstimada,
    claseCelda: "tabular-nums",
  },
  { clave: "insumos", titulo: "Insumos", ancho: 90, alinear: "center", texto: (r) => String(r.nLineas), valorOrden: (r) => r.nLineas },
  {
    clave: "estado",
    titulo: "Estado",
    ancho: 190,
    alinear: "center",
    texto: (r) => etapaRequisicion(r).etiqueta,
    celda: (r) => <EstadoRequisicionFila r={r} />,
  },
]

function Requisiciones({ proyectoId }: { proyectoId: string }) {
  const [esperas, setEsperas] = useState<EsperaProyecto[]>([])
  const [filas, setFilas] = useState<RequisicionResumen[] | null>(null)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [canceladas, setCanceladas] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorEsperas, setErrorEsperas] = useState<string | null>(null)
  const [abiertaId, setAbiertaId] = useState<string | null>(null)
  // Los del panel (los mismos del Registro de requisiciones, sin Proyecto: es el actual).
  const [filtros, setFiltros] = useState<FiltrosRequisiciones>({})

  function pedir(pag: number, conCanceladas: boolean, f: FiltrosRequisiciones = filtros) {
    // "Mostrar canceladas" solo cuenta si no se eligió un estado en los filtros.
    return listarRequisiciones({ ...f, proyectoId, sinCanceladas: !f.estado && !conCanceladas }, pag)
      .then((r: { filas: RequisicionResumen[]; hayMas: boolean }) => {
        setFilas(r.filas)
        setHayMas(r.hayMas)
        setPagina(pag)
        setError(null)
      })
      .catch((e) => setError(mensajeError(e, "No se pudieron cargar las requisiciones.")))
  }
  function consultar(pag: number, conCanceladas: boolean, f: FiltrosRequisiciones = filtros) {
    setCargando(true)
    pedir(pag, conCanceladas, f).finally(() => setCargando(false))
  }
  const conFiltros = Object.values(filtros).some((v) => v !== undefined)
  useEffect(() => {
    pedir(0, false)
    requisicionesEnEsperaProyecto(proyectoId)
      .then((l: EsperaProyecto[]) => setEsperas(l))
      .catch((e) => setErrorEsperas(mensajeError(e, "No se pudieron cargar las requisiciones en espera.")))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez por proyecto (la vista se remonta con key)
  }, [proyectoId])

  const { ordenadas, orden, ordenar } = useOrdenExcel(filas ?? [], COLUMNAS_REQUISICIONES)
  const cerrar = () => {
    setAbiertaId(null)
    // Pudo cancelarse desde el detalle.
    consultar(pagina, canceladas)
  }

  return (
    <div className="space-y-3">
      {errorEsperas && <Aviso texto={errorEsperas} />}
      {esperas.length > 0 && (
        <section className="space-y-2">
          <p className="text-sm font-medium">
            En espera de insumos nuevos ({esperas.length})
            <span className="font-normal text-muted-foreground"> · salen cuando se aprueben sus insumos</span>
          </p>
          {esperas.map((e) => {
            const etapa = etapaReqEspera(e)
            const n = e.lineas.length + e.nuevos.length
            return (
              <details key={e.id} className="rounded-lg border border-sky-200 bg-sky-50/40 text-sm">
                <summary className="cursor-pointer px-3 py-2">
                  <span className="font-medium">{e.solicitante ?? "Sin nombre"}</span> · {tipoRequisicion({ extraordinaria: e.tipo === "extraordinaria", administrativa: e.tipo === "administrativa" })} · {n}{" "}
                  {n === 1 ? "insumo" : "insumos"} · hecha el {formatearFechaSinHora(e.createdAt)}{" "}
                  <Badge variant="outline" className={etapa.clase}>
                    {etapa.etiqueta}
                  </Badge>
                </summary>
                <div className="px-3 pb-3">
                  <TarjetaEspera espera={e} titulo={e.solicitante ?? "Requisición"} onCambio={() => {}} soloLectura />
                </div>
              </details>
            )
          })}
        </section>
      )}

      {/* Los filtros del Registro de requisiciones, sin Proyecto (es el actual). */}
      <div className="flex w-full gap-4 con-filtros">
        <FiltrosRequisicionesPanel
          conTipo
          sinProyecto
          cargando={cargando}
          onError={setError}
          onConsultar={(f) => {
            setFiltros(f)
            consultar(0, canceladas, f)
          }}
        />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{filas && filas.length > 0 ? "De la más reciente a la más antigua. Doble clic en una para ver su detalle." : ""}</p>
            <Casilla
              texto="Mostrar canceladas"
              marcada={canceladas}
              onCambiar={(v) => {
                setCanceladas(v)
                consultar(0, v)
              }}
            />
          </div>
          {error && <Aviso texto={error} />}
          {filas === null ? (
            !error && <Cargando />
          ) : filas.length === 0 ? (
            <Vacio texto={conFiltros ? "Ninguna requisición del proyecto coincide con los filtros." : "Este proyecto no tiene requisiciones."} />
          ) : (
            <>
              <TablaExcel
                filas={ordenadas}
                columnas={COLUMNAS_REQUISICIONES}
                claveFila={(r) => r.id}
                orden={orden}
                onOrdenar={ordenar}
                onDobleClickFila={(r) => setAbiertaId(r.id)}
                tituloFila={AYUDA_DOBLE_CLIC}
                ajustarAncho
                tarjeta={{
                  titulo: (r) => r.codigo,
                  subtitulo: (r) => `${tipoRequisicion(r)} · ${r.solicitanteNombre ?? "—"}`,
                  esquina: (r) => <EstadoRequisicionFila r={r} />,
                  campos: ["creada", "requerida", "estimada", "insumos"],
                }}
              />
              <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => consultar(n, canceladas)} />
            </>
          )}
        </div>
      </div>

      <Dialog open={abiertaId !== null} onOpenChange={(v) => !v && cerrar()}>
        <DialogContent className="top-[5vh] left-[5vw] flex h-[90vh] w-[90vw] max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden sm:max-w-none">
          <DialogTitle className="sr-only">Detalle de la requisición</DialogTitle>
          {abiertaId && <RequisicionDetalleView requisicionId={abiertaId} onCerrar={cerrar} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ------------------------------------------------------------------ pagos administrativos
const BadgeEtapaPago = ({ p }: { p: PagoProyecto }) => {
  const e = etapaPagoProyecto(p)
  return (
    <Badge variant="outline" className={e.clase} title={p.motivo ?? undefined}>
      {e.etiqueta}
    </Badge>
  )
}

const COLUMNAS_PAGOS: ColumnaExcel<PagoProyecto>[] = [
  { clave: "codigo", titulo: "Código", ancho: 175, fija: true, texto: (p) => p.codigo, claseCelda: "font-medium tabular-nums" },
  { clave: "tipo", titulo: "Tipo", ancho: 130, texto: tipoPagoProyecto },
  { clave: "quien", titulo: "A quién se le paga", ancho: 210, texto: (p) => p.quien },
  { clave: "concepto", titulo: "Concepto", ancho: 260, texto: (p) => p.concepto },
  { clave: "solicita", titulo: "Solicitado por", ancho: 140, texto: (p) => p.solicita ?? "" },
  { clave: "fecha", titulo: "Enviado", ancho: 110, alinear: "center", texto: (p) => formatearFechaSinHora(p.enviadaEn), valorOrden: (p) => p.enviadaEn, claseCelda: "tabular-nums" },
  { clave: "valor", titulo: "Valor", ancho: 130, alinear: "right", texto: (p) => formatoMoneda(p.valor), valorOrden: (p) => p.valor, claseCelda: "tabular-nums" },
  { clave: "estado", titulo: "Estado", ancho: 200, alinear: "center", texto: (p) => etapaPagoProyecto(p).etiqueta, celda: (p) => <BadgeEtapaPago p={p} /> },
]

function Pagos({ proyectoId }: { proyectoId: string }) {
  const [pagos, setPagos] = useState<PagosProyecto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [canceladas, setCanceladas] = useState(false)
  const [abierto, setAbierto] = useState<PagoProyecto | null>(null)
  const [soporteDe, setSoporteDe] = useState<PagoProyecto | null>(null)

  useEffect(() => {
    pagosAdminProyecto(proyectoId)
      .then((p: PagosProyecto) => setPagos(p))
      .catch((e) => setError(mensajeError(e, "No se pudieron cargar los pagos administrativos.")))
  }, [proyectoId])

  const visibles = useMemo(() => (pagos?.filas ?? []).filter((p) => canceladas || !etapaPagoProyecto(p).inactivo), [pagos, canceladas])
  const { ordenadas, orden, ordenar } = useOrdenExcel(visibles, COLUMNAS_PAGOS)

  if (error) return <Aviso texto={error} />
  if (!pagos) return <Cargando />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {visibles.length} {visibles.length === 1 ? "pago" : "pagos"}. Doble clic en uno para ver su detalle y su soporte.
          {pagos.total > pagos.filas.length && ` Se muestran los ${pagos.filas.length} más recientes de ${pagos.total}.`}
        </p>
        <Casilla texto="Mostrar cancelados y anulados" marcada={canceladas} onCambiar={setCanceladas} />
      </div>
      {visibles.length === 0 ? (
        <Vacio texto="Este proyecto no tiene pagos administrativos." />
      ) : (
        <TablaExcel
          filas={ordenadas}
          columnas={COLUMNAS_PAGOS}
          claveFila={(p) => p.id}
          orden={orden}
          onOrdenar={ordenar}
          onDobleClickFila={setAbierto}
          tituloFila={AYUDA_DOBLE_CLIC}
          ajustarAncho
          tarjeta={{
            titulo: (p) => `${p.codigo} · ${formatoMoneda(p.valor)}`,
            subtitulo: (p) => p.quien,
            esquina: (p) => <BadgeEtapaPago p={p} />,
            campos: ["tipo", "concepto", "solicita", "fecha"],
          }}
        />
      )}

      {abierto && (
        <DetallePago
          pago={abierto}
          onCerrar={() => setAbierto(null)}
          onSoporte={() => setSoporteDe(abierto)}
        />
      )}
      <Dialog open={soporteDe !== null} onOpenChange={(v) => !v && setSoporteDe(null)}>
        <DialogContent className="flex h-[90svh] flex-col sm:max-w-4xl">
          <DialogTitle className="sr-only">Soporte del pago</DialogTitle>
          {soporteDe && (
            // pt: que "Abrir aparte" no quede debajo de la X del diálogo.
            <div className="min-h-0 flex-1 overflow-auto pt-6">
              <VisorDocumento
                titulo={`Soporte de ${soporteDe.codigo}`}
                nombreArchivo={soporteDe.soporteNombre ?? "soporte"}
                mime={soporteDe.soporteMime ?? "application/pdf"}
                cargarUrl={() => enlaceSoportePagoProyecto(soporteDe.id)}
                onVolver={() => setSoporteDe(null)}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function DetallePago({ pago: p, onCerrar, onSoporte }: { pago: PagoProyecto; onCerrar: () => void; onSoporte: () => void }) {
  const campos: CampoDetalle[] = [
    { etiqueta: "Estado", valor: <BadgeEtapaPago p={p} /> },
    { etiqueta: "Tipo", valor: tipoPagoProyecto(p) },
    { etiqueta: "A quién se le paga", valor: p.quien },
    { etiqueta: "Valor", valor: formatoMoneda(p.valor) },
    ...(p.anticipo
      ? [
          { etiqueta: "Anticipo", valor: `${textoPorcentaje(p.anticipo.porcentaje)} de ${formatoMoneda(p.anticipo.total)}` },
          { etiqueta: "Saldo", valor: `${formatoMoneda(p.anticipo.saldo)}, ${textoSaldoAnticipo(p.anticipo, formatearFechaSinHora)}` },
        ]
      : []),
    { etiqueta: "Concepto", valor: p.concepto, ancho: "completo" },
    { etiqueta: "Solicitado por", valor: p.solicita },
    { etiqueta: "Enviado", valor: formatearFechaSinHora(p.enviadaEn) },
    ...(p.revisor ? [{ etiqueta: "Revisor", valor: p.revisor }] : []),
    ...(p.pagadoEn ? [{ etiqueta: "Pagado el", valor: formatearFechaSinHora(p.pagadoEn) }] : []),
    ...(p.referencia ? [{ etiqueta: "REF del pago", valor: p.referencia }] : []),
    ...(p.observaciones ? [{ etiqueta: "Observaciones", valor: p.observaciones, ancho: "completo" as const }] : []),
    ...(p.motivo ? [{ etiqueta: "Motivo", valor: <span className="text-red-700">{p.motivo}</span>, ancho: "completo" as const }] : []),
  ]
  return (
    <VentanaDetalle
      abierta
      onCerrar={onCerrar}
      titulo={p.codigo}
      campos={campos}
      acciones={
        p.conSoporte ? (
          <Button variant="outline" onClick={onSoporte}>
            <Eye className="size-4" /> Ver soporte
          </Button>
        ) : undefined
      }
    >
      {p.tipo === "nomina" && <p className="text-sm text-muted-foreground">La nómina se muestra en un solo total, sin el detalle de cada persona.</p>}
      {p.gastos.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">Gastos de la caja menor ({p.gastos.length})</p>
          <ul className="divide-y rounded-lg border text-sm">
            {p.gastos.map((g, i) => (
              <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0 break-words">
                  {g.concepto}
                  <span className="block text-xs text-muted-foreground">
                    {[g.fecha && formatearFechaSinHora(g.fecha), g.nombre, g.destino].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{formatoMoneda(g.valor)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </VentanaDetalle>
  )
}

// ------------------------------------------------------------------ contratos
const BadgeEtapaContrato = ({ c }: { c: SolicitudContratoFila }) => (
  <Badge variant="outline" className={CLASE_ETAPA_CONTRATO[etapaContrato(c)]} title={c.motivoResolucion ?? undefined}>
    {ETIQUETA_ETAPA_CONTRATO[etapaContrato(c)]}
  </Badge>
)

const COLUMNAS_CONTRATOS: ColumnaExcel<SolicitudContratoFila>[] = [
  { clave: "codigo", titulo: "Contrato", ancho: 130, fija: true, texto: (c) => c.codigo, claseCelda: "font-medium tabular-nums" },
  { clave: "tipo", titulo: "Tipo", ancho: 130, texto: (c) => nombreTipoContrato(c) },
  { clave: "contratista", titulo: "Contratista", ancho: 170, texto: (c) => c.contratistaNombre },
  { clave: "estado", titulo: "Estado", ancho: 190, alinear: "center", texto: (c) => ETIQUETA_ETAPA_CONTRATO[etapaContrato(c)], celda: (c) => <BadgeEtapaContrato c={c} /> },
  { clave: "objeto", titulo: "Objeto", ancho: 160, texto: (c) => c.objeto },
  { clave: "valor", titulo: "Valor", ancho: 130, alinear: "right", texto: (c) => pesos(c.valor), valorOrden: (c) => c.valor, claseCelda: "tabular-nums" },
  { clave: "plazo", titulo: "Plazo", ancho: 150, texto: (c) => plazoTexto(c, formatearFechaSinHora) },
  { clave: "solicitante", titulo: "Solicitado por", ancho: 135, texto: (c) => c.solicitadoPorNombre ?? "" },
  { clave: "otrosi", titulo: "Otrosí", ancho: 85, alinear: "center", texto: (c) => (c.otrosisAprobados ? String(c.otrosisAprobados) : "") },
  {
    clave: "poliza",
    titulo: "Póliza",
    ancho: 130,
    alinear: "center",
    texto: (c) => (c.polizaEstado ? ETIQUETA_POLIZA_CONTRATO[c.polizaEstado] : ""),
    celda: (c) => <BadgePolizaContrato estado={c.polizaEstado} />,
  },
]

function Contratos({ proyectoId }: { proyectoId: string }) {
  const [contratos, setContratos] = useState<SolicitudContratoFila[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [abiertoId, setAbiertoId] = useState<string | null>(null)

  useEffect(() => {
    contratosDelProyecto(proyectoId)
      .then((l: SolicitudContratoFila[]) => setContratos(l))
      .catch((e) => setError(mensajeError(e, "No se pudieron cargar los contratos.")))
  }, [proyectoId])

  const { ordenadas, orden, ordenar } = useOrdenExcel(contratos ?? [], COLUMNAS_CONTRATOS)

  if (error) return <Aviso texto={error} />
  if (!contratos) return <Cargando />
  return (
    <div className="space-y-3">
      {contratos.length === 0 ? (
        <Vacio texto="Este proyecto no tiene contratos." />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {contratos.length} {contratos.length === 1 ? "contrato" : "contratos"}. Doble clic en uno para ver su detalle.
          </p>
          <TablaExcel
            filas={ordenadas}
            columnas={COLUMNAS_CONTRATOS}
            claveFila={(c) => c.id}
            orden={orden}
            onOrdenar={ordenar}
            onDobleClickFila={(c) => setAbiertoId(c.id)}
            tituloFila={AYUDA_DOBLE_CLIC}
            ajustarAncho
            tarjeta={{
              titulo: (c) => `${c.codigo} · ${c.contratistaNombre}`,
              subtitulo: (c) => nombreTipoContrato(c),
              esquina: (c) => <BadgeEtapaContrato c={c} />,
              campos: ["objeto", "valor", "plazo", "solicitante", "otrosi", "poliza"],
            }}
          />
        </>
      )}
      <DetalleSolicitudContrato id={abiertoId} onCerrar={() => setAbiertoId(null)} />
    </div>
  )
}
