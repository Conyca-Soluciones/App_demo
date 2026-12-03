"use client"

import { useEffect, useState } from "react"
import { CornerUpLeft, Eye, Loader2, Pencil, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PanelFiltros } from "@/components/panel-filtros"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { DetalleRequisicionAdmin, EtiquetaEstadoReqAdmin } from "@/components/detalle-requisicion-admin"
import { RequisicionAdminForm, type EdicionReqAdmin } from "@/components/requisicion-admin-form"
import { SaldosPagosAdmin } from "@/components/saldos-pagos-admin"
import { CajaMenorResponsable } from "@/components/caja-menor-responsable"
import { formatoMoneda } from "@/lib/pagos"
import { formatearFechaHora } from "@/lib/fechas"
import { valorDe } from "@/lib/caja-menor"
import {
  ETIQUETA_ESTADO_REQ_ADMIN,
  ETIQUETA_METODO_REQ_ADMIN,
  etiquetaTipoFila,
  itemFormDesdeDetalle,
  type BorradorPagoAdmin,
  type EstadoReqAdmin,
  type OpcionesReqAdmin,
  type RequisicionAdminDetalle,
  type RequisicionAdminFila,
  type SaldoReqAdmin,
  type TipoCuadroReqAdmin,
  type TipoFormReqAdmin,
  etiquetaCuadroPa,
} from "@/lib/requisiciones-admin"
import {
  cancelarRequisicionAdmin,
  infoRevisionPagosAdmin,
  listarMisRequisicionesAdmin,
  listarRequisicionesAdminPorRevisar,
  listarSaldosReqAdmin,
  revisarRequisicionAdmin,
  type InfoRevisionPagosAdmin,
  obtenerBorradorPagoAdmin,
  obtenerRequisicionAdmin,
  opcionesRequisicionAdmin,
} from "@/app/(app)/ayf/pagos-administrativos/actions"

type Pestana = "nueva" | "mias" | "revisar"

const ESTADOS: EstadoReqAdmin[] = ["por_revisar", "devuelta", "por_aprobar", "rechazada", "aprobada", "cancelada"]

// Requisiciones administrativas: realizar una (o corregirla) y consultar las
// mías. ?ver=<id> abre una (aviso de la campanita o Mis pendientes).
// Tipo de pago administrativo (20270101007400): el cuadro de pagos de siempre,
// la nómina (20270101008500) o la caja menor. Después vendrán otros (reembolso...).
type TipoPagoAdmin = TipoFormReqAdmin | "caja_menor"

// Los tipos de cuadro que lista cada pestaña: el cuadro sigue mostrando también
// los reembolsos de caja menor (como antes); la nómina, solo las nóminas.
const TIPOS_LISTA: Record<TipoFormReqAdmin, TipoCuadroReqAdmin[]> = {
  cuadro: ["cuadro", "caja_menor"],
  nomina: ["nomina"],
}

const edicionDesdeDetalle = (d: RequisicionAdminDetalle): EdicionReqAdmin => ({
  id: d.id,
  numero: d.numero,
  codigos: d.codigos,
  rechazada: d.estado === "rechazada" || d.estado === "devuelta",
  items: d.items.map(itemFormDesdeDetalle),
  saldoDe: d.saldoDe?.codigo ?? null,
})

export function RequisicionesAdminPagina({
  verInicial,
  cajaMenorInicial = null,
  saldosInicial = false,
}: {
  verInicial: string | null
  cajaMenorInicial?: string | null
  // ?saldos=1 (Mis pendientes): abre "Mis pagos administrativos", donde están los saldos.
  saldosInicial?: boolean
}) {
  const [tipo, setTipo] = useState<TipoPagoAdmin>(cajaMenorInicial ? "caja_menor" : "cuadro")
  // ?ver=<id> se abre una sola vez (en la pestaña del cuadro; la base da el detalle de cualquier tipo).
  const [ver, setVer] = useState<string | null>(verInicial)
  // Corregir una nómina abierta desde la pestaña del cuadro (o al revés): se cambia de pestaña.
  const [edicionPendiente, setEdicionPendiente] = useState<EdicionReqAdmin | null>(null)
  function cambiarTipo(t: TipoPagoAdmin) {
    setTipo(t)
    setVer(null)
    setEdicionPendiente(null)
  }
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Tipo de pago:</span>
        {(
          [
            { valor: "cuadro", etiqueta: "Cuadro de pagos" },
            { valor: "nomina", etiqueta: "Nómina" },
            { valor: "caja_menor", etiqueta: "Caja menor" },
          ] as const
        ).map((t) => (
          <Button
            key={t.valor}
            type="button"
            size="sm"
            variant={tipo === t.valor ? "default" : "outline"}
            onClick={() => cambiarTipo(t.valor)}
          >
            {t.etiqueta}
          </Button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {tipo === "caja_menor" ? (
          <CajaMenorResponsable abrir={cajaMenorInicial} />
        ) : (
          <CuadroDePagos
            key={tipo}
            tipo={tipo}
            verInicial={tipo === "cuadro" ? ver : null}
            saldosInicial={saldosInicial}
            edicionInicial={edicionPendiente}
            onEditarEnOtroTipo={(t, e) => {
              setVer(null)
              setTipo(t)
              setEdicionPendiente(e)
            }}
          />
        )}
      </div>
    </div>
  )
}

function CuadroDePagos({
  tipo,
  verInicial,
  saldosInicial,
  edicionInicial,
  onEditarEnOtroTipo,
}: {
  tipo: TipoFormReqAdmin
  verInicial: string | null
  saldosInicial: boolean
  edicionInicial: EdicionReqAdmin | null
  onEditarEnOtroTipo: (tipo: TipoFormReqAdmin, edicion: EdicionReqAdmin) => void
}) {
  const nomina = tipo === "nomina"
  const [pestana, setPestana] = useState<Pestana>(verInicial || (saldosInicial && !nomina && !edicionInicial) ? "mias" : "nueva")
  const [opciones, setOpciones] = useState<OpcionesReqAdmin | null>(null)
  const [errorOpciones, setErrorOpciones] = useState<string | null>(null)
  const [edicion, setEdicion] = useState<EdicionReqAdmin | null>(edicionInicial)
  // Cambia al enviar: el formulario vuelve a empezar y la lista se recarga.
  const [version, setVersion] = useState(0)
  const [verId, setVerId] = useState<string | null>(verInicial)

  // Borrador guardado de este tipo (20270101008800): undefined = cargando.
  const [borrador, setBorrador] = useState<BorradorPagoAdmin | null | undefined>(undefined)
  // Revisión antes de Gerencia (20270101008900): quién revisa lo mío y si yo reviso a alguien.
  const [revision, setRevision] = useState<InfoRevisionPagosAdmin>({ miRevisor: null, reviso: false })

  useEffect(() => {
    let vigente = true
    Promise.all([
      opcionesRequisicionAdmin(),
      // Si el borrador no se puede leer, el formulario abre vacío (no frena nada).
      obtenerBorradorPagoAdmin(tipo).catch((e: unknown) => {
        console.error("No se pudo leer el borrador", e)
        return null
      }),
      infoRevisionPagosAdmin().catch((e: unknown) => {
        console.error("No se pudo leer la revisión de pagos administrativos", e)
        return { miRevisor: null, reviso: false }
      }),
    ])
      .then(([o, b, r]: [OpcionesReqAdmin, BorradorPagoAdmin | null, InfoRevisionPagosAdmin]) => {
        if (!vigente) return
        setOpciones(o)
        setBorrador(b)
        setRevision(r)
      })
      .catch((e) => vigente && setErrorOpciones(e instanceof Error ? e.message : "No se pudieron cargar las opciones."))
    return () => {
      vigente = false
    }
  }, [tipo])

  // Saldos de anticipos (20270101009200), solo en el cuadro de pagos: los míos y los de
  // los cuadros que revisé. Se recargan al enviar, cancelar o marcar algo.
  const [saldos, setSaldos] = useState<SaldoReqAdmin[]>([])
  const [errorSaldos, setErrorSaldos] = useState<string | null>(null)
  const [versionSaldos, setVersionSaldos] = useState(0)
  useEffect(() => {
    if (nomina) return
    let vigente = true
    listarSaldosReqAdmin()
      .then((l: SaldoReqAdmin[]) => {
        if (!vigente) return
        setSaldos(l)
        setErrorSaldos(null)
      })
      .catch((e) => vigente && setErrorSaldos(e instanceof Error ? e.message : "No se pudieron cargar los saldos de anticipos."))
    return () => {
      vigente = false
    }
  }, [nomina, version, versionSaldos])
  const porMarcar = saldos.filter((s) => s.porMarcar).length

  function editar(d: RequisicionAdminDetalle) {
    // Una nómina se corrige con el formulario de nómina (y un cuadro, con el del cuadro).
    if ((d.tipo === "nomina" || d.tipo === "cuadro") && d.tipo !== tipo) {
      onEditarEnOtroTipo(d.tipo, edicionDesdeDetalle(d))
      return
    }
    setEdicion(edicionDesdeDetalle(d))
    setVerId(null)
    setPestana("nueva")
  }

  function alEnviar(id: string) {
    setEdicion(null)
    setVersion((v) => v + 1)
    setVerId(id)
    setPestana("mias")
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex gap-1.5 border-b">
        {(
          [
            {
              valor: "nueva",
              etiqueta: edicion
                ? `Corregir ${etiquetaCuadroPa(edicion)}`
                : `${nomina ? "Realizar nómina" : "Realizar pago administrativo"}${borrador ? " (borrador)" : ""}`,
            },
            { valor: "mias", etiqueta: nomina ? "Mis nóminas" : `Mis pagos administrativos${porMarcar > 0 ? ` (${porMarcar} por marcar)` : ""}` },
            ...(revision.reviso ? [{ valor: "revisar", etiqueta: "Por revisar" }] : []),
          ] as { valor: Pestana; etiqueta: string }[]
        ).map((p) => (
          <button
            key={p.valor}
            type="button"
            onClick={() => setPestana(p.valor)}
            className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              pestana === p.valor ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {p.etiqueta}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {pestana === "nueva" ? (
          errorOpciones ? (
            <p className="text-sm text-destructive">{errorOpciones}</p>
          ) : !opciones || borrador === undefined ? (
            <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Cargando…
            </p>
          ) : (
            <RequisicionAdminForm
              key={`${edicion?.id ?? "nueva"}-${version}`}
              opciones={opciones}
              tipo={tipo}
              edicion={edicion}
              borrador={borrador}
              onBorrador={setBorrador}
              revisor={revision.miRevisor}
              onEnviada={alEnviar}
              onCancelarEdicion={() => setEdicion(null)}
            />
          )
        ) : pestana === "revisar" ? (
          <PorRevisarPagosAdmin key={version} tipo={tipo} onEditar={editar} />
        ) : (
          <div className="flex min-h-full flex-col gap-4">
            {errorSaldos && <p className="text-sm text-destructive">{errorSaldos}</p>}
            <SaldosPagosAdmin saldos={saldos} onVer={setVerId} onCambio={() => setVersion((v) => v + 1)} />
            <div className="min-h-0 flex-1">
              <MisRequisicionesAdmin
                key={version}
                tipo={tipo}
                verId={verId}
                onCerrarVer={() => setVerId(null)}
                onVer={setVerId}
                onEditar={editar}
                onCambio={() => setVersionSaldos((v) => v + 1)}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function MisRequisicionesAdmin({
  tipo,
  verId,
  onVer,
  onCerrarVer,
  onEditar,
  onCambio,
}: {
  tipo: TipoFormReqAdmin
  verId: string | null
  onVer: (id: string) => void
  onCerrarVer: () => void
  onEditar: (d: RequisicionAdminDetalle) => void
  // Se canceló o revisó uno: puede devolver un saldo a pendientes.
  onCambio: () => void
}) {
  const [filas, setFilas] = useState<RequisicionAdminFila[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [estado, setEstado] = useState<EstadoReqAdmin | "todas">("todas")
  const [numero, setNumero] = useState("")
  const [ultimos, setUltimos] = useState<{ estado?: EstadoReqAdmin; numero?: number; codigo?: string }>({})
  const nomina = tipo === "nomina"

  function cargar(filtros = ultimos, pag = pagina) {
    setUltimos(filtros)
    setCargando(true)
    setError(null)
    listarMisRequisicionesAdmin({ ...filtros, tipos: TIPOS_LISTA[tipo] }, pag)
      .then((r: { filas: RequisicionAdminFila[]; hayMas: boolean }) => {
        setFilas(r.filas)
        setPagina(pag)
        setHayMas(r.hayMas)
      })
      .catch((e) => setError(e instanceof Error ? e.message : `No se pudieron cargar ${nomina ? "las nóminas" : "los pagos administrativos"}.`))
      .finally(() => setCargando(false))
  }

  function consultar(): boolean {
    // "PA-001-0001" busca el cuadro de ese pago; solo dígitos, el número del cuadro (los de antes).
    const texto = numero.trim()
    const n = Number(texto.replace(/\D/g, ""))
    const esCodigo = /[a-z]/i.test(texto)
    cargar(
      {
        estado: estado === "todas" ? undefined : estado,
        codigo: esCodigo ? texto : undefined,
        numero: !esCodigo && texto && n > 0 ? n : undefined,
      },
      0
    )
    return true
  }

  const columnas: ColumnaExcel<RequisicionAdminFila>[] = [
    { clave: "numero", titulo: "Código", ancho: 190, fija: true, texto: (r) => etiquetaCuadroPa(r), claseCelda: "tabular-nums" },
    ...(nomina
      ? []
      : [{ clave: "tipo", titulo: "Tipo", ancho: 180, texto: (r: RequisicionAdminFila) => etiquetaTipoFila(r) }]),
    // Recursos Humanos ve también las nóminas que hizo otra persona (20270101009800).
    ...(nomina ? [{ clave: "hizo", titulo: "La hizo", ancho: 160, texto: (r: RequisicionAdminFila) => r.creadoPorNombre ?? "" }] : []),
    { clave: "metodo", titulo: "Método", ancho: 120, texto: (r) => ETIQUETA_METODO_REQ_ADMIN[r.metodo] },
    { clave: "empresas", titulo: "Grupo empresarial", ancho: 240, flexible: true, texto: (r) => r.empresas ?? "" },
    { clave: "items", titulo: "Ítems", ancho: 70, alinear: "center", texto: (r) => String(r.nItems) },
    { clave: "total", titulo: "Total", ancho: 150, alinear: "right", claseCelda: "tabular-nums", texto: (r) => formatoMoneda(r.valorTotal) },
    { clave: "enviada", titulo: "Enviada", ancho: 150, texto: (r) => formatearFechaHora(r.enviadaEn) },
    {
      clave: "estado",
      titulo: "Estado",
      ancho: 260,
      texto: (r) => ETIQUETA_ESTADO_REQ_ADMIN[r.estado],
      celda: (r) => (
        <div className="flex min-w-0 items-center gap-2">
          <EtiquetaEstadoReqAdmin estado={r.estado} />
          {r.estado === "rechazada" && r.motivoRechazo && (
            <span className="truncate text-xs text-muted-foreground" title={r.motivoRechazo}>
              {r.motivoRechazo}
            </span>
          )}
        </div>
      ),
    },
    {
      clave: "acciones",
      titulo: "Acciones",
      ancho: 90,
      ordenable: false,
      texto: () => "",
      celda: (r) => (
        <Button size="sm" variant="outline" className="h-8" onClick={() => onVer(r.id)}>
          <Eye className="size-4" /> Ver
        </Button>
      ),
    },
  ]

  return (
    <div className="flex h-full min-h-0 gap-4 con-filtros">
      <PanelFiltros
        cargando={cargando}
        onConsultar={consultar}
        onLimpiar={() => {
          setEstado("todas")
          setNumero("")
        }}
      >
        <div className="space-y-1.5">
          <Label>Estado</Label>
          <Select value={estado} onValueChange={(v) => setEstado((v ?? "todas") as EstadoReqAdmin | "todas")}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas</SelectItem>
              {ESTADOS.map((e) => (
                <SelectItem key={e} value={e}>
                  {ETIQUETA_ESTADO_REQ_ADMIN[e]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="numero-req-admin">Código (PA-001-0001)</Label>
          <Input id="numero-req-admin" inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} onKeyDown={(e) => e.key === "Enter" && consultar()} />
        </div>
      </PanelFiltros>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</p>}
        {filas === null && !cargando ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            Presiona Consultar para ver tus {nomina ? "nóminas" : "pagos administrativos"}.
          </div>
        ) : filas === null ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando…
          </div>
        ) : filas.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            {nomina ? "Ninguna nómina coincide" : "Ningún pago administrativo coincide"} con los filtros.
          </div>
        ) : (
          <TablaExcel dosLineas
            filas={filas}
            columnas={columnas}
            claveFila={(r) => r.id}
            onDobleClickFila={(r) => onVer(r.id)}
            tarjeta={{
              titulo: (r) => `${r.tipo === "nomina" ? "Nómina" : "Pago administrativo"} ${etiquetaCuadroPa(r)}`,
              subtitulo: (r) => `${ETIQUETA_METODO_REQ_ADMIN[r.metodo]} · ${r.nItems} ítem(s)`,
              esquina: (r) => <EtiquetaEstadoReqAdmin estado={r.estado} />,
              campos: ["total", "empresas", "enviada", "acciones"],
            }}
          />
        )}
        {filas !== null && filas.length > 0 && (
          <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => cargar(ultimos, n)} />
        )}
      </div>

      {verId && (
        <VerRequisicionAdmin
          id={verId}
          onCerrar={onCerrarVer}
          onEditar={onEditar}
          onCancelada={() => {
            onCerrarVer()
            onCambio()
            if (filas !== null) cargar()
          }}
        />
      )}
    </div>
  )
}

function VerRequisicionAdmin({
  id,
  onCerrar,
  onEditar,
  onCancelada,
}: {
  id: string
  onCerrar: () => void
  onEditar: (d: RequisicionAdminDetalle) => void
  onCancelada: () => void
}) {
  const [carga, setCarga] = useState<{ id: string; detalle: RequisicionAdminDetalle | null; error: string | null } | null>(null)
  const [cancelando, setCancelando] = useState(false)
  const [motivo, setMotivo] = useState("")
  const [procesando, setProcesando] = useState(false)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)
  // Revisión (20270101008900): "pasar" pide confirmación; "devolver", el motivo.
  const [revisando, setRevisando] = useState<"pasar" | "devolver" | null>(null)
  const [motivoRevision, setMotivoRevision] = useState("")

  async function revisar() {
    if (!revisando) return
    if (revisando === "devolver" && !motivoRevision.trim()) return
    setProcesando(true)
    setErrorAccion(null)
    try {
      valorDe(await revisarRequisicionAdmin(id, revisando === "pasar", motivoRevision))
      onCancelada()
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo guardar la revisión.")
    } finally {
      setProcesando(false)
    }
  }

  useEffect(() => {
    let vigente = true
    obtenerRequisicionAdmin(id)
      .then((d: RequisicionAdminDetalle) => vigente && setCarga({ id, detalle: d, error: null }))
      .catch((e) => vigente && setCarga({ id, detalle: null, error: e instanceof Error ? e.message : "No se pudo cargar." }))
    return () => {
      vigente = false
    }
  }, [id])

  // Después de poner un soporte de nómina (Recursos Humanos).
  function recargar() {
    obtenerRequisicionAdmin(id)
      .then((d: RequisicionAdminDetalle) => setCarga({ id, detalle: d, error: null }))
      .catch((e) => setErrorAccion(e instanceof Error ? e.message : "No se pudo actualizar."))
  }

  const actual = carga?.id === id ? carga : null
  const d = actual?.detalle ?? null
  const editable = d ? d.esMia && d.editable : false

  async function cancelar() {
    if (!motivo.trim()) return
    setProcesando(true)
    setErrorAccion(null)
    try {
      valorDe(await cancelarRequisicionAdmin(id, motivo.trim()))
      onCancelada()
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo cancelar.")
    } finally {
      setProcesando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-6xl overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>
            {d?.tipo === "nomina" ? "Nómina" : "Pago administrativo"} {d ? etiquetaCuadroPa(d) : ""}
          </DialogTitle>
          <DialogDescription>Formato GF-F-018 · Relación de pagos</DialogDescription>
        </DialogHeader>
        {!actual ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Cargando…
          </p>
        ) : actual.error ? (
          <p className="text-sm text-destructive">{actual.error}</p>
        ) : d ? (
          <DetalleRequisicionAdmin detalle={d} onSoporte={recargar} />
        ) : null}

        {cancelando && (
          <div className="space-y-2 rounded-md border p-3">
            <Label htmlFor="motivo-cancelar-req-admin">Motivo de la cancelación</Label>
            <Textarea id="motivo-cancelar-req-admin" rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setCancelando(false)} disabled={procesando}>
                Volver
              </Button>
              <Button size="sm" variant="destructive" onClick={cancelar} disabled={procesando || !motivo.trim()}>
                {procesando && <Loader2 className="size-4 animate-spin" />} Cancelar pago administrativo
              </Button>
            </div>
          </div>
        )}
        {revisando && (
          <div className="space-y-2 rounded-md border p-3">
            {revisando === "pasar" ? (
              <p className="text-sm">
                Pasa a Aprobación de pagos (Gerencia) con {d?.nItems ?? 0} {d?.nItems === 1 ? "pago" : "pagos"} por{" "}
                {formatoMoneda(d?.valorTotal ?? 0)}. Puedes dejar un comentario (opcional).
              </p>
            ) : (
              <p className="text-sm">Vuelve a {d?.creadoPorNombre ?? "quien lo hizo"} para que lo corrija y lo envíe otra vez.</p>
            )}
            <Label htmlFor="motivo-revision-req-admin">{revisando === "pasar" ? "Comentario" : "Motivo de la devolución"}</Label>
            <Textarea id="motivo-revision-req-admin" rows={2} value={motivoRevision} onChange={(e) => setMotivoRevision(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setRevisando(null)} disabled={procesando}>
                Volver
              </Button>
              <Button
                size="sm"
                variant={revisando === "pasar" ? "default" : "destructive"}
                onClick={revisar}
                disabled={procesando || (revisando === "devolver" && !motivoRevision.trim())}
              >
                {procesando && <Loader2 className="size-4 animate-spin" />}
                {revisando === "pasar" ? "Pasar a Gerencia" : "Devolver"}
              </Button>
            </div>
          </div>
        )}
        {errorAccion && <p className="text-sm text-destructive">{errorAccion}</p>}

        {d && d.puedeRevisar && !revisando && (
          <DialogFooter>
            <Button
              variant="outline"
              className="border-orange-300 text-orange-700 hover:bg-orange-50"
              onClick={() => {
                setMotivoRevision("")
                setRevisando("devolver")
              }}
            >
              <CornerUpLeft className="size-4" /> Devolver
            </Button>
            <Button
              onClick={() => {
                setMotivoRevision("")
                setRevisando("pasar")
              }}
            >
              <Send className="size-4" /> Pasar a Gerencia
            </Button>
          </DialogFooter>
        )}

        {d && editable && !cancelando && (
          <DialogFooter>
            <Button variant="outline" className="border-red-300 text-red-600 hover:bg-red-50" onClick={() => setCancelando(true)}>
              <X className="size-4" /> Cancelar pago administrativo
            </Button>
            <Button onClick={() => onEditar(d)}>
              <Pencil className="size-4" /> {d.estado === "rechazada" || d.estado === "devuelta" ? "Corregir y enviar otra vez" : "Modificar"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

// Pestaña "Por revisar" (20270101008900): los cuadros o nóminas que le tocan a
// quien consulta como revisor. Abre el mismo detalle, con Pasar a Gerencia y Devolver.
function PorRevisarPagosAdmin({ tipo, onEditar }: { tipo: TipoFormReqAdmin; onEditar: (d: RequisicionAdminDetalle) => void }) {
  const [filas, setFilas] = useState<RequisicionAdminFila[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [verId, setVerId] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const nomina = tipo === "nomina"

  useEffect(() => {
    let vigente = true
    listarRequisicionesAdminPorRevisar(tipo)
      .then((f: RequisicionAdminFila[]) => vigente && setFilas(f))
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudieron cargar."))
    return () => {
      vigente = false
    }
  }, [tipo, version])

  const columnas: ColumnaExcel<RequisicionAdminFila>[] = [
    { clave: "numero", titulo: "Código", ancho: 190, fija: true, texto: (r) => etiquetaCuadroPa(r), claseCelda: "tabular-nums" },
    { clave: "solicita", titulo: "Solicita", ancho: 180, texto: (r) => r.creadoPorNombre ?? "" },
    ...(nomina ? [] : [{ clave: "tipo", titulo: "Tipo", ancho: 180, texto: (r: RequisicionAdminFila) => etiquetaTipoFila(r) }]),
    { clave: "empresas", titulo: "Grupo empresarial", ancho: 240, flexible: true, texto: (r) => r.empresas ?? "" },
    { clave: "items", titulo: "Ítems", ancho: 70, alinear: "center", texto: (r) => String(r.nItems) },
    { clave: "total", titulo: "Total", ancho: 150, alinear: "right", claseCelda: "tabular-nums", texto: (r) => formatoMoneda(r.valorTotal) },
    { clave: "enviada", titulo: "Enviada", ancho: 150, texto: (r) => formatearFechaHora(r.enviadaEn) },
    {
      clave: "acciones",
      titulo: "Acciones",
      ancho: 100,
      ordenable: false,
      texto: () => "",
      celda: (r) => (
        <Button size="sm" variant="outline" className="h-8" onClick={() => setVerId(r.id)}>
          <Eye className="size-4" /> Revisar
        </Button>
      ),
    },
  ]

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {nomina ? "Nóminas" : "Cuadros de pagos"} que te enviaron para revisar. Mientras no los pases, no llegan a Aprobación de pagos.
      </p>
      {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</p>}
      {filas === null && !error ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Cargando…
        </p>
      ) : filas && filas.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          No tienes {nomina ? "nóminas" : "cuadros de pagos"} por revisar.
        </div>
      ) : filas ? (
        <TablaExcel dosLineas
          filas={filas}
          columnas={columnas}
          claveFila={(r) => r.id}
          onDobleClickFila={(r) => setVerId(r.id)}
          tarjeta={{
            titulo: (r) => `${nomina ? "Nómina" : "Pago administrativo"} ${etiquetaCuadroPa(r)}`,
            subtitulo: (r) => r.creadoPorNombre ?? "",
            esquina: (r) => <span className="text-sm font-medium tabular-nums">{formatoMoneda(r.valorTotal)}</span>,
            campos: nomina ? ["empresas", "items", "enviada", "acciones"] : ["tipo", "empresas", "items", "enviada", "acciones"],
          }}
        />
      ) : null}
      {verId && (
        <VerRequisicionAdmin
          id={verId}
          onCerrar={() => setVerId(null)}
          onEditar={onEditar}
          onCancelada={() => {
            setVerId(null)
            setVersion((v) => v + 1)
          }}
        />
      )}
    </div>
  )
}
