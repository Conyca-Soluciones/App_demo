"use client"

import { useEffect, useState } from "react"
import { AlertTriangle, Check, History, ListChecks, Loader2, RotateCcw, Split, Undo2, X } from "lucide-react"
import { confirmar, pedirTexto } from "@/components/ui/confirmar"
import { HistorialDialog } from "@/components/historial-timeline"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PanelFiltros } from "@/components/panel-filtros"
import { ConfirmarAprobacion } from "@/components/confirmar-aprobacion"
import { obtenerMiFirma, type MiFirma } from "@/app/(app)/firma/actions"
import { EVENTO_ABRIR_MI_FIRMA, EVENTO_FIRMA_GUARDADA } from "@/lib/firmas"
import { ResolverCuadroPagosDialog } from "@/components/resolver-cuadro-pagos-dialog"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { OrdenCompraDetalleView } from "@/components/orden-compra-detalle-view"
import { DetalleActa } from "@/components/detalle-acta"
import { AYUDA_DOBLE_CLIC, CLASE_BARRA_FIJA, VentanaDetalle, accionesDeFila, camposDesdeColumnas } from "@/components/ventana-detalle"
import {
  aprobarPago,
  aprobarPagoActa,
  aprobarRequisicionAdminPago,
  resolverPagosRequisicionAdmin,
  listarPagosAprobacion,
  obtenerRequisicionAdminAprobacion,
  rechazarPago,
  rechazarRequisicionAdminPago,
  resolicitarPago,
  devolverOrdenACompras,
  deshacerRechazoPago,
} from "@/app/(app)/ayf/aprobacion-pagos/actions"
import {
  ESTADOS_PENDIENTES,
  ETIQUETA_TIPO_PAGO,
  textoAnticipoPa,
  claseEstadoPago,
  esSaldoActaPorPagar,
  esperaFacturaActa,
  etiquetaEstadoPago,
  formatoFechaHora,
  formatoMoneda,
  type EstadoPago,
  type FiltrosAprobacionPagos,
  type Pago,
  textoCuentaPago,
} from "@/lib/pagos"
import { formatearFechaSinHora } from "@/lib/fechas"
import { lunesDeLaSemana } from "@/lib/tipo-pago-oc"
import { DetalleRequisicionAdmin } from "@/components/detalle-requisicion-admin"
import { leerNumero } from "@/lib/contratos"
import { valorDe } from "@/lib/caja-menor"
import { EtiquetasPago, textoEtiquetasPago } from "@/components/etiquetas-pago"
import { etiquetaCuadroPa, type RequisicionAdminDetalle } from "@/lib/requisiciones-admin"

type FiltroEstado = EstadoPago | "saldo_acta" | "pendientes"
const ESTADOS_FILTRO: { valor: FiltroEstado; etiqueta: string }[] = [
  { valor: "pendientes", etiqueta: "Pendientes (por aprobar, programados y en espera)" },
  { valor: "saldo_acta", etiqueta: "Saldos de actas en espera" },
  { valor: "programado", etiqueta: "Programados (esperan entrega o fecha)" },
  { valor: "en_espera", etiqueta: "En espera (crédito o factura del acta)" },
  { valor: "aprobado", etiqueta: "Aprobados" },
  { valor: "rechazado", etiqueta: "Rechazados" },
]

// Una requisición administrativa sale en una fila con el total de lo que tiene
// por resolver. Con varios pagos se marca cuáles se aprueban o se rechazan.
const esCuadroVarios = (p: Pago) => (p.requisicionAdminLote?.items ?? 0) > 1
const textoAnticiposLote = (p: Pago) => {
  const detalle = p.requisicionAdminLote?.detalle ?? []
  const uno = detalle.length === 1 ? textoAnticipoPa(detalle[0].tipo, detalle[0].anticipoPorcentaje) : null
  if (uno) return ` · ${uno}`
  const n = detalle.filter((d) => d.tipo === "anticipo").length
  return n > 0 ? ` · ${n} ${n === 1 ? "anticipo" : "anticipos"}` : ""
}
const valorFila = (p: Pago) => p.requisicionAdminLote?.total ?? p.valor
const tipoFila = (p: Pago) =>
  p.requisicionAdminLote
    ? `Requisición · ${p.requisicionAdminLote.items} ${p.requisicionAdminLote.items === 1 ? "ítem" : "ítems"}${textoAnticiposLote(p)}`
    : p.saldoActa
      ? "Saldo de acta (avance)"
      : ETIQUETA_TIPO_PAGO[p.tipo]
// Origen de la fila de un cuadro de pagos administrativos: el código del primer
// pago y cuántos más (cada pago tiene su código PA-001-0001).
const origenFila = (p: Pago) =>
  p.requisicionAdminLote && p.requisicionAdminLote.items > 1 && p.requisicionAdminLote.detalle.some((d) => d.codigo)
    ? `${p.requisicionAdminLote.detalle.find((d) => d.codigo)?.codigo} y ${p.requisicionAdminLote.items - 1} más`
    : p.origen

// Desglose de un cuadro de pagos administrativos: se ve cada pago. Con <span> (va también dentro del texto de la confirmación).
function DesglosePa({ pago, compacto = false }: { pago: Pago; compacto?: boolean }) {
  const lote = pago.requisicionAdminLote
  if (!lote || lote.detalle.length === 0) return null
  return (
    <span className={`block space-y-0.5 ${compacto ? "pt-1 text-xs" : "pt-2 text-sm"}`}>
      {lote.detalle.map((d) => (
        <span key={d.pagoId || d.codigo} className="flex min-w-0 justify-between gap-3" title={d.concepto ?? undefined}>
          <span className="min-w-0 truncate">
            <span className="font-medium tabular-nums">{d.codigo ?? "—"}</span>
            {d.tipo !== "unico" && (
              <span className="font-medium text-violet-700">
                {` · ${textoAnticipoPa(d.tipo, d.anticipoPorcentaje)}`}
                {d.tipo === "anticipo" && d.valorDocumento != null ? ` de ${formatoMoneda(d.valorDocumento)}` : ""}
              </span>
            )}
            {` · ${d.factura ?? "—"}`}
            {d.concepto && !compacto ? ` · ${d.concepto}` : ""}
            {d.metodo === "pse" ? " · PSE" : ""}
          </span>
          <span className="shrink-0 tabular-nums">{formatoMoneda(d.valor)}</span>
        </span>
      ))}
    </span>
  )
}

const terceroFila = (p: Pago) =>
  p.requisicionAdminLote && p.requisicionAdminLote.items > 1
    ? `${p.terceroNombre ?? "Sin tercero"} y ${p.requisicionAdminLote.items - 1} más`
    : p.terceroNombre

function EtiquetaEstado({ pago }: { pago: Pago }) {
  return (
    <Badge variant="outline" className={`min-h-6 px-3 text-xs ${claseEstadoPago(pago)}`}>
      {etiquetaEstadoPago(pago)}
    </Badge>
  )
}

// Aprobar un avance de un acta o pagar (todo o parte de) un saldo en espera.
type Parcial = { pago: Pago; modo: "avance" | "saldo" }

// Debajo del documento (orden o acta): el pago que se está aprobando y los
// mismos botones de la fila. Un botón abre su propio paso (confirmar,
// motivo...) y el detalle se cierra.
function BarraPago({ pago, acciones, onCerrar }: { pago: Pago; acciones: React.ReactNode; onCerrar: () => void }) {
  return (
    // En el celular solo el pago y los botones: el tercero y las observaciones están
    // en el detalle de arriba y la barra no puede taparlo.
    <div className="flex w-full shrink-0 flex-col gap-x-4 gap-y-2 border-t pt-3 text-sm sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-wrap sm:flex-1 items-center gap-x-4 gap-y-1">
        <span className="font-medium">{tipoFila(pago)}</span>
        <span className="tabular-nums">
          {formatoMoneda(valorFila(pago))}
          {!pago.saldoActa && pago.actaBruto != null && pago.actaBruto !== pago.valor && (
            <span className="text-muted-foreground"> (bruto del acta {formatoMoneda(pago.actaBruto)})</span>
          )}
        </span>
        <EtiquetaEstado pago={pago} />
        <span className="min-w-0 break-words text-muted-foreground max-sm:hidden" title={pago.cuentaTexto ?? undefined}>
          {terceroFila(pago) ?? "Sin tercero"}
          {!pago.requisicionAdminLote && textoCuentaPago(pago) ? ` · ${textoCuentaPago(pago)}` : ""}
        </span>
        {/* En un cuadro de pagos salen por ítem en su detalle. */}
        {pago.pagoObservaciones && !pago.requisicionAdminLote && (
          <span className="min-w-0 basis-full truncate text-muted-foreground max-sm:hidden" title={pago.pagoObservaciones}>
            Observaciones: {pago.pagoObservaciones}
          </span>
        )}
        {pago.novedad && (
          <span className="flex items-center gap-1 text-amber-700">
            <AlertTriangle className="h-4 w-4" /> {pago.novedad}
          </span>
        )}
      </div>
      <div
        className="flex flex-wrap items-center justify-end gap-2"
        // Después del onClick del botón (que abre su paso). Se frena el clic
        // para que no llegue al documento: si llega, la confirmación recién
        // abierta lo toma como un clic afuera y se cierra sola.
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest("button, a")) return
          e.stopPropagation()
          onCerrar()
        }}
      >
        {acciones}
      </div>
    </div>
  )
}

export function AprobacionPagosView({
  puedeAprobar,
  puedeResolicitar,
  puedeDeshacerRechazo,
  estadoInicial,
}: {
  puedeAprobar: boolean
  puedeResolicitar: boolean
  // Solo el rol Gerencia.
  puedeDeshacerRechazo: boolean
  // ?estado=saldo_acta (desde Mis pendientes): abre con ese filtro y ya consultado.
  estadoInicial?: FiltroEstado
}) {
  // null = todavía no se consultó: no se muestra nada hasta presionar Consultar.
  const [pagos, setPagos] = useState<Pago[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ultimosFiltros, setUltimosFiltros] = useState<FiltrosAprobacionPagos>({})

  // "Pendientes" viene marcado: por aprobar, programados y en espera.
  const [estado, setEstado] = useState<FiltroEstado | "todos">(estadoInicial ?? "pendientes")
  const [tercero, setTercero] = useState("")

  const [procesandoId, setProcesandoId] = useState<string | null>(null)
  const [rechazando, setRechazando] = useState<Pago | null>(null)
  // Aprobar un pago pide confirmación (ver ConfirmarAprobacion): es dinero.
  const [porAprobar, setPorAprobar] = useState<Pago | null>(null)
  // Cuadro con varios pagos: se marca cuáles se aprueban o se rechazan.
  const [resolviendo, setResolviendo] = useState<Pago | null>(null)
  const [errorCuadro, setErrorCuadro] = useState<string | null>(null)
  // Aprobar el pago de una OC o un acta la firma con la firma de quien aprueba.
  // Sin firma registrada se aprueba igual (sin la imagen, se completa al
  // registrarla): se avisa antes de confirmar para que no pase en silencio.
  const [sinFirma, setSinFirma] = useState(false)
  useEffect(() => {
    let activo = true
    const revisar = () =>
      obtenerMiFirma()
        .then((f: MiFirma) => activo && setSinFirma(f === null))
        .catch(() => {}) // solo es un aviso
    revisar()
    window.addEventListener(EVENTO_FIRMA_GUARDADA, revisar)
    return () => {
      activo = false
      window.removeEventListener(EVENTO_FIRMA_GUARDADA, revisar)
    }
  }, [])
  const [historialDe, setHistorialDe] = useState<Pago | null>(null)
  // Fila de una requisición administrativa abierta (su detalle con los botones).
  const [requisicionDe, setRequisicionDe] = useState<Pago | null>(null)
  const [viendo, setViendo] = useState<Pago | null>(null)
  const [motivo, setMotivo] = useState("")
  const [parcial, setParcial] = useState<Parcial | null>(null)
  const [valorParcial, setValorParcial] = useState("")
  // Rechazados que ya se volvieron a solicitar en esta pantalla (se oculta el botón).
  const [resolicitados, setResolicitados] = useState<Set<string>>(() => new Set())

  function cargar(filtros: FiltrosAprobacionPagos = ultimosFiltros, pag: number = pagina) {
    setUltimosFiltros(filtros)
    setCargando(true)
    setError(null)
    listarPagosAprobacion(filtros, pag)
      .then((r: { pagos: Pago[]; hayMas: boolean }) => {
        // Si la página quedó vacía (se resolvió el último de la página), se retrocede.
        if (r.pagos.length === 0 && pag > 0) return cargar(filtros, pag - 1)
        setPagos(r.pagos)
        setPagina(pag)
        setHayMas(r.hayMas)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar los pagos."))
      .finally(() => setCargando(false))
  }

  // Desde Mis pendientes llega con el filtro puesto: se consulta de una vez.
  useEffect(() => {
    if (estadoInicial) cargar({ estado: estadoInicial }, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleConsultar(): boolean {
    cargar({ estado: estado === "todos" ? undefined : estado, tercero: tercero.trim() || undefined }, 0)
    return true
  }

  function limpiar() {
    setEstado("pendientes")
    setTercero("")
  }

  // Actualización optimista: el pago resuelto sale de la lista si ya no
  // coincide con el filtro de estado; si no, se actualiza en su sitio.
  const coincide = (p: Pago) =>
    !ultimosFiltros.estado ||
    (ultimosFiltros.estado === "pendientes"
      ? ESTADOS_PENDIENTES.includes(p.estado)
      : ultimosFiltros.estado === "saldo_acta"
        ? esSaldoActaPorPagar(p)
        : ultimosFiltros.estado === p.estado)

  function reflejar(p: Pago, nuevo?: Pago | null) {
    setPagos((actuales) => {
      if (!actuales) return actuales
      const lista = coincide(p) ? actuales.map((x) => (x.id === p.id ? p : x)) : actuales.filter((x) => x.id !== p.id)
      // El saldo que dejó un avance entra justo debajo de su pago, si coincide con el filtro.
      if (!nuevo || !coincide(nuevo)) return lista
      const i = lista.findIndex((x) => x.id === p.id)
      return i < 0 ? [nuevo, ...lista] : [...lista.slice(0, i + 1), nuevo, ...lista.slice(i + 1)]
    })
  }

  // Valor del avance o del saldo a pagar (formato colombiano: "4.000.000").
  const valorEscrito = parcial ? leerNumero(valorParcial) : null
  const errorParcial =
    !parcial || valorParcial.trim() === ""
      ? null
      : valorEscrito == null || valorEscrito <= 0
        ? "Escribe un valor mayor que cero."
        : Math.round(valorEscrito) > parcial.pago.valor
          ? `No puede pasar de ${formatoMoneda(parcial.pago.valor)}.`
          : null

  async function handleParcial() {
    if (!parcial || valorEscrito == null || errorParcial) return
    const p = parcial.pago
    setProcesandoId(p.id)
    setError(null)
    try {
      const r = await aprobarPagoActa(p.id, Math.round(valorEscrito))
      reflejar(r.pago, r.saldo)
      setParcial(null)
      setValorParcial("")
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo aprobar el pago.")
      setParcial(null)
    } finally {
      setProcesandoId(null)
    }
  }

  async function handleAprobar(p: Pago) {
    setProcesandoId(p.id)
    setError(null)
    try {
      if (p.actaId) {
        const r = await aprobarPagoActa(p.id, null)
        reflejar(r.pago, r.saldo)
      } else {
        reflejar(
          p.requisicionAdminLote && p.requisicionAdminId
            ? await aprobarRequisicionAdminPago(p.id, p.requisicionAdminId)
            : await aprobarPago(p.id)
        )
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo aprobar el pago.")
    } finally {
      setProcesandoId(null)
      setPorAprobar(null)
    }
  }

  async function handleResolverCuadro(pagoIds: string[], aprobar: boolean, motivo: string | null) {
    if (!resolviendo?.requisicionAdminId) return
    setProcesandoId(resolviendo.id)
    setErrorCuadro(null)
    try {
      await resolverPagosRequisicionAdmin(resolviendo.requisicionAdminId, pagoIds, aprobar, motivo)
      setResolviendo(null)
      // La fila cambia (total, pagos que quedan): se vuelve a consultar.
      cargar()
    } catch (e) {
      setErrorCuadro(e instanceof Error ? e.message : "No se pudieron resolver los pagos.")
    } finally {
      setProcesandoId(null)
    }
  }

  // Gerencia: la orden de un pago ya aprobado vuelve a Compras para modificarla
  // (sin dispersar; la base revisa el resto).
  async function handleDevolverACompras(p: Pago) {
    if (!p.ordenCompraId) return
    const motivo = await pedirTexto(
      `Se anulan los pagos de ${p.origen || "la orden"} y la orden vuelve a Compras, por aprobar, para que la modifiquen. Al modificarla llega otra vez a Aprobación de pagos.`,
      { titulo: "Devolver a Compras", etiqueta: "¿Qué deben cambiar?", boton: "Devolver a Compras", peligro: true, minimo: 3 }
    )
    if (!motivo) return
    setProcesandoId(p.id)
    setError(null)
    try {
      reflejar(await devolverOrdenACompras(p.id, p.ordenCompraId, motivo))
      setViendo(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo devolver la orden.")
    } finally {
      setProcesandoId(null)
    }
  }
  const puedeDevolver = (p: Pago) =>
    puedeAprobar && p.ordenCompraId != null && (p.estado === "aprobado" || p.estado === "en_espera")

  // El pago rechazado se queda como registro; el nuevo entra "por aprobar".
  async function handleResolicitar(p: Pago) {
    setProcesandoId(p.id)
    setError(null)
    try {
      const nuevo = await resolicitarPago(p.id)
      setResolicitados((prev) => new Set(prev).add(p.id))
      setPagos((actuales) => {
        if (!actuales) return actuales
        const sigue = !ultimosFiltros.estado || ultimosFiltros.estado === nuevo.estado
        return sigue ? [nuevo, ...actuales] : actuales
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo volver a solicitar el pago.")
    } finally {
      setProcesandoId(null)
    }
  }

  // Un cuadro corregido después del rechazo deja sus pagos viejos sin ítem (sin
  // código): ese rechazo ya no se deshace.
  const puedeDeshacer = (p: Pago) =>
    puedeDeshacerRechazo &&
    p.estado === "rechazado" &&
    !resolicitados.has(p.id) &&
    (!p.requisicionAdminLote || p.requisicionAdminLote.detalle.some((d) => d.codigo))

  async function handleDeshacerRechazo(p: Pago) {
    const que = p.requisicionAdminLote ? "El cuadro completo" : p.ordenCompraId ? "El pago y su orden de compra" : "El pago y su acta"
    const ok = await confirmar(
      `${que} (${origenFila(p) || "—"}, ${formatoMoneda(valorFila(p))}) vuelve a quedar por aprobar. Todavía no se aprueba.${
        p.motivoRechazo ? ` Motivo del rechazo: ${p.motivoRechazo}` : ""
      }`,
      { titulo: "¿Deshacer el rechazo?", boton: "Deshacer rechazo" }
    )
    if (!ok) return
    setProcesandoId(p.id)
    setError(null)
    try {
      reflejar(valorDe(await deshacerRechazoPago(p.id)))
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo deshacer el rechazo.")
    } finally {
      setProcesandoId(null)
    }
  }

  async function handleRechazar() {
    if (!rechazando || !motivo.trim()) return
    setProcesandoId(rechazando.id)
    setError(null)
    try {
      reflejar(
        rechazando.requisicionAdminLote && rechazando.requisicionAdminId
          ? await rechazarRequisicionAdminPago(rechazando.id, rechazando.requisicionAdminId, motivo.trim())
          : await rechazarPago(rechazando.id, motivo.trim())
      )
      setRechazando(null)
      setMotivo("")
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo rechazar el pago.")
      setRechazando(null)
    } finally {
      setProcesandoId(null)
    }
  }

  // Cuándo se pidió o cuándo pasa a pago (debajo del estado).
  const textoFechaFila = (p: Pago) =>
    p.estado === "programado" && p.fechaProgramada
      ? `Desde ${formatearFechaSinHora(p.fechaProgramada)}`
      : p.estado === "en_espera" && p.ordenFechaPagoCredito
        ? `Pasa a pago el ${formatearFechaSinHora(lunesDeLaSemana(p.ordenFechaPagoCredito))}`
        : esperaFacturaActa(p)
          ? "Pasa a pago al subir la factura"
          : p.solicitadoEn
            ? `Solicitado ${formatoFechaHora(p.solicitadoEn)}`
            : ""

  const columnas: ColumnaExcel<Pago>[] = [
    {
      clave: "orden",
      titulo: "Origen",
      ancho: 150,
      fija: true,
      texto: (p) => [origenFila(p), textoEtiquetasPago(p)].filter(Boolean).join(" · "),
      // Requisición administrativa: abre su detalle (todos sus ítems, cuentas y pagos).
      celda: (p) => (
        <div className="min-w-0 leading-tight">
          {p.requisicionAdminId ? (
            <button
              type="button"
              className="line-clamp-2 max-w-full break-words text-left text-primary underline-offset-2 hover:underline"
              title="Ver el pago administrativo"
              onClick={() => setRequisicionDe(p)}
            >
              {origenFila(p)}
            </button>
          ) : (
            <span className="line-clamp-2 break-words" title={p.origen}>
              {p.origen}
            </span>
          )}
          <EtiquetasPago pago={p} />
        </div>
      ),
    },
    {
      clave: "tipo",
      titulo: "Pago",
      ancho: 110,
      texto: (p) => tipoFila(p),
      celda: (p) => <span className="line-clamp-2 break-words">{tipoFila(p)}</span>,
    },
    {
      clave: "tercero",
      titulo: "Tercero",
      ancho: 180,
      flexible: true,
      texto: (p) => terceroFila(p) ?? "",
      celda: (p) => (
        <div className="min-w-0">
          {p.requisicionAdminLote && p.requisicionAdminLote.detalle.length > 0 ? (
            // Cuadro de pagos administrativos: cada pago con su código y valor.
            <DesglosePa pago={p} compacto />
          ) : (
            <div className="line-clamp-2 break-words" title={terceroFila(p) ?? undefined}>
              {terceroFila(p) ?? <span className="text-muted-foreground/60">Sin tercero</span>}
            </div>
          )}
          {!p.requisicionAdminLote && p.terceroDocumento && (
            <div className="truncate text-xs text-muted-foreground">{p.terceroDocumento}</div>
          )}
          {!p.requisicionAdminLote && p.metodoPago === "pse" && p.cuentaTitular && (
            <div className="truncate text-xs text-muted-foreground" title={p.cuentaTitular}>
              Titular PSE: {p.cuentaTitular}
            </div>
          )}
        </div>
      ),
    },
    {
      clave: "proyecto",
      titulo: "Proyecto y empresa",
      ancho: 150,
      texto: (p) => [p.proyectoCodigo ?? p.proyectoNombre, p.empresaNombre].filter(Boolean).join(" · "),
      celda: (p) => (
        <div className="min-w-0 leading-tight">
          <div className="line-clamp-2 break-words">{p.proyectoCodigo ?? p.proyectoNombre ?? "—"}</div>
          {p.empresaNombre && <div className="line-clamp-2 break-words text-xs text-muted-foreground">{p.empresaNombre}</div>}
        </div>
      ),
    },
    {
      clave: "valor",
      titulo: "Valor a pagar",
      ancho: 120,
      alinear: "right",
      texto: (p) => formatoMoneda(valorFila(p)),
      celda: (p) => (
        <div className="leading-tight">
          <div>{formatoMoneda(valorFila(p))}</div>
          {!p.saldoActa && p.actaBruto != null && p.actaBruto !== p.valor && (
            <div className="text-xs text-muted-foreground">Bruto del acta {formatoMoneda(p.actaBruto)}</div>
          )}
          {/* Saldo a favor usado en la OC (Paquete C): va en otros descuentos del pago. */}
          {p.ordenCompraId && p.otrosDescuentos > 0 && p.valorDocumento != null && (
            <div className="text-xs text-emerald-700">
              {formatoMoneda(p.valorDocumento)} − saldo a favor {formatoMoneda(p.otrosDescuentos)}
              {p.valor === 0 ? " (se paga con el saldo)" : ""}
            </div>
          )}
        </div>
      ),
      claseCelda: "tabular-nums",
    },
    {
      clave: "estado",
      titulo: "Estado",
      ancho: 130,
      texto: (p) => [etiquetaEstadoPago(p), textoFechaFila(p)].filter(Boolean).join(" · "),
      celda: (p) => (
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-1.5">
            <EtiquetaEstado pago={p} />
            {p.novedad && (
              <span title={p.novedad}>
                <AlertTriangle className="h-4 w-4 text-amber-600" aria-label="Con novedad" />
              </span>
            )}
          </div>
          {textoFechaFila(p) && <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{textoFechaFila(p)}</div>}
        </div>
      ),
    },
    {
      clave: "acciones",
      titulo: "Acciones",
      ancho: 280,
      ordenable: false,
      texto: () => "",
      celda: (p) => (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 w-8 shrink-0 p-0"
            title={p.requisicionAdminLote ? "Historial de la requisición" : "Historial del pago"}
            aria-label={p.requisicionAdminLote ? "Historial de la requisición" : "Historial del pago"}
            onClick={() => setHistorialDe(p)}
          >
            <History className="h-4 w-4" />
          </Button>
          {puedeAprobar && esSaldoActaPorPagar(p) ? (
            <Button
              size="sm"
              className="h-8 shrink-0 bg-orange-600 hover:bg-orange-700"
              disabled={procesandoId === p.id}
              onClick={() => {
                setParcial({ pago: p, modo: "saldo" })
                setValorParcial(Math.round(p.valor).toLocaleString("es-CO"))
              }}
              title="Aprobar el pago de este saldo, completo o una parte"
            >
              <Check className="mr-1.5 h-4 w-4" />
              Pagar saldo
            </Button>
          ) : puedeAprobar && p.estado === "solicitado" && esCuadroVarios(p) ? (
            <Button
              size="sm"
              className="h-8 px-2.5"
              disabled={procesandoId === p.id}
              onClick={() => {
                setErrorCuadro(null)
                setResolviendo(p)
              }}
              title="Aprobar o rechazar cada pago del cuadro"
              aria-label={`Revisar los pagos de ${origenFila(p) || "—"}`}
            >
              <ListChecks className="mr-1.5 h-4 w-4" />
              Revisar {p.requisicionAdminLote?.items} pagos
            </Button>
          ) : puedeAprobar && p.estado === "solicitado" ? (
          <div className="contents">
            <Button
              size="sm"
              className="h-8 px-2.5"
              disabled={procesandoId === p.id}
              onClick={() => setPorAprobar(p)}
              aria-label={`Aprobar el pago de ${p.origen || "—"}`}
            >
              <Check className="mr-1.5 h-4 w-4" />
              Aprobar
            </Button>
            {p.actaId && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-2.5 border-orange-300 text-orange-700 hover:bg-orange-50 hover:text-orange-800"
                disabled={procesandoId === p.id}
                onClick={() => {
                  setParcial({ pago: p, modo: "avance" })
                  setValorParcial("")
                }}
                title="Aprobar el acta pagando solo una parte; el resto queda como saldo en espera"
                aria-label={`Aprobar un avance del pago de ${p.origen || "—"}`}
              >
                <Split className="mr-1.5 h-4 w-4" />
                Avance
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-2.5 border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700"
              disabled={procesandoId === p.id}
              onClick={() => {
                setRechazando(p)
                setMotivo("")
              }}
              aria-label={`Rechazar el pago de ${p.origen || "—"}`}
            >
              <X className="mr-1.5 h-4 w-4" />
              Rechazar
            </Button>
          </div>
        ) : p.estado === "rechazado" ? (
          <div className="flex min-w-0 items-center gap-2">
            {puedeDeshacer(p) && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 shrink-0"
                disabled={procesandoId === p.id}
                onClick={() => handleDeshacerRechazo(p)}
                title="El pago vuelve a quedar por aprobar, sin que nadie tenga que corregirlo ni reenviarlo"
              >
                <Undo2 className="mr-1.5 h-4 w-4" />
                Deshacer rechazo
              </Button>
            )}
            {puedeResolicitar && !puedeDeshacer(p) && p.ordenNumero != null && !resolicitados.has(p.id) && (
              <Button
                size="sm"
                variant="outline"
                className="h-8 shrink-0"
                disabled={procesandoId === p.id}
                onClick={() => handleResolicitar(p)}
                title="Crea un pago nuevo por aprobar con los mismos datos; este queda como registro"
              >
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Volver a solicitar
              </Button>
            )}
            {p.motivoRechazo && (
              <span className="truncate text-xs text-muted-foreground" title={p.motivoRechazo}>
                {p.motivoRechazo}
              </span>
            )}
          </div>
          ) : null}
        </div>
      ),
    },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex min-h-0 flex-1 gap-4 con-filtros">
        <PanelFiltros
          cargando={cargando}
          onConsultar={handleConsultar}
          onLimpiar={limpiar}
          ayuda="Aquí se aprueban las órdenes de compra: aprobar su pago único o su anticipo aprueba la orden y rechazarlo la rechaza (el origen la abre). También los saldos, los pagos de las actas de contratos (aprobar o rechazar el pago aprueba o rechaza el acta) y los pagos administrativos (una fila por cuadro de pagos: si trae varios, marcas cuáles apruebas o rechazas; el origen lo abre)."
        >
          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select value={estado} onValueChange={(v) => setEstado((v ?? "pendientes") as FiltroEstado | "todos")}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ESTADOS_FILTRO.map((e) => (
                  <SelectItem key={e.valor} value={e.valor}>
                    {e.etiqueta}
                  </SelectItem>
                ))}
                <SelectItem value="todos">Todos</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tercero-pago">Tercero</Label>
            <Input
              id="tercero-pago"
              placeholder="Nombre o razón social"
              value={tercero}
              onChange={(e) => setTercero(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleConsultar()}
            />
          </div>
        </PanelFiltros>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {pagos === null && !cargando ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              Presiona Consultar para ver los pagos pendientes.
            </div>
          ) : pagos === null ? (
            <div className="flex flex-1 items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando pagos...
            </div>
          ) : pagos.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              Ningún pago coincide con los filtros.
            </div>
          ) : (
            <TablaExcel dosLineas
              tarjetasHasta="portatil"
              filas={pagos}
              columnas={columnas}
              claveFila={(p) => p.id}
              onDobleClickFila={(p) => (p.requisicionAdminLote ? setRequisicionDe(p) : setViendo(p))}
              // Saldo de un acta con avance: toda la fila en naranja.
              fondoFila={(p) =>
                esSaldoActaPorPagar(p)
                  ? "bg-orange-200 text-orange-950 dark:bg-orange-900/60 dark:text-orange-50"
                  : p.pagoInmediato && p.estado === "solicitado"
                    ? "bg-red-100 dark:bg-red-950/50"
                    : undefined
              }
              tituloFila={AYUDA_DOBLE_CLIC}
              tarjeta={{
                titulo: (p) => (
                  <>
                    {origenFila(p) || "—"}
                    <EtiquetasPago pago={p} />
                  </>
                ),
                subtitulo: tipoFila,
                esquina: (p) => <EtiquetaEstado pago={p} />,
                // El tercero completo: en un cuadro, cada pago con su valor.
                campos: ["tercero", "proyecto", "valor", "estado", "acciones"],
              }}
            />
          )}

          {pagos !== null && pagos.length > 0 && (
            <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => cargar(ultimosFiltros, n)} />
          )}
        </div>
      </div>

      <Dialog
        open={rechazando !== null}
        onOpenChange={(abierto) => {
          if (!abierto) {
            setRechazando(null)
            setMotivo("")
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {rechazando?.requisicionAdminLote ? "Rechazar requisición" : "Rechazar pago"} — {rechazando?.origen} (
              {rechazando ? tipoFila(rechazando) : ""})
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {rechazando && `${terceroFila(rechazando) ?? "Sin tercero"} · ${formatoMoneda(valorFila(rechazando))}`}
            {rechazando?.requisicionAdminLote && ". Vuelve completa a quien la hizo para corregirla."}
          </p>
          <Textarea
            placeholder="Motivo del rechazo (obligatorio)"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRechazando(null)}>
              Volver
            </Button>
            <Button variant="destructive" disabled={!motivo.trim() || procesandoId !== null} onClick={handleRechazar}>
              {procesandoId !== null ? "Rechazando..." : "Rechazar pago"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={parcial !== null}
        onOpenChange={(abierto) => {
          if (!abierto) {
            setParcial(null)
            setValorParcial("")
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {parcial?.modo === "saldo" ? "Pagar saldo del acta" : "Aprobar un avance del acta"} — {parcial?.pago.origen}
            </DialogTitle>
          </DialogHeader>
          {parcial && (
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {terceroFila(parcial.pago) ?? "Sin tercero"} · {parcial.modo === "saldo" ? "saldo en espera" : "pago del acta"} de{" "}
                <span className="font-medium text-foreground">{formatoMoneda(parcial.pago.valor)}</span>.
                {parcial.modo === "avance"
                  ? " El acta queda aprobada. Se paga lo que escribas y el resto queda como saldo en espera, en esta misma lista."
                  : " Escribe cuánto se paga ahora: lo que falte sigue como saldo en espera."}
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="valor-parcial">Valor a pagar ahora</Label>
                <Input
                  id="valor-parcial"
                  inputMode="decimal"
                  autoFocus
                  placeholder="Ej. 4.000.000"
                  value={valorParcial}
                  onChange={(e) => setValorParcial(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleParcial()}
                  onFocus={(e) => e.target.select()}
                />
                {errorParcial ? (
                  <p className="text-xs text-destructive">{errorParcial}</p>
                ) : valorEscrito != null && valorEscrito > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {Math.round(valorEscrito) < parcial.pago.valor
                      ? `Queda en espera: ${formatoMoneda(parcial.pago.valor - Math.round(valorEscrito))}`
                      : "Se paga completo: no queda saldo."}
                  </p>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Si el acta todavía no tiene factura, el pago queda aprobado esperándola y pasa al consolidado cuando la suban.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setParcial(null)}>
              Volver
            </Button>
            <Button
              disabled={valorEscrito == null || valorParcial.trim() === "" || errorParcial !== null || procesandoId !== null}
              onClick={handleParcial}
            >
              {procesandoId !== null ? "Aprobando..." : parcial?.modo === "saldo" ? "Pagar" : "Aprobar avance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {resolviendo && (
        <ResolverCuadroPagosDialog
          pago={resolviendo}
          procesando={procesandoId === resolviendo.id}
          error={errorCuadro}
          onResolver={handleResolverCuadro}
          onCerrar={() => setResolviendo(null)}
        />
      )}

      <ConfirmarAprobacion
        abierta={porAprobar !== null}
        titulo="¿Aprobar este pago?"
        detalle={
          porAprobar ? (
            <>
              <span className="mb-2 block rounded-md border bg-muted/40 px-3 py-2 text-base font-semibold break-words text-foreground">
                {porAprobar.requisicionAdminLote?.detalle[0]?.factura ?? terceroFila(porAprobar) ?? "Sin tercero"}
                <span className="block text-xl tabular-nums">{formatoMoneda(valorFila(porAprobar))}</span>
              </span>
              {[porAprobar.origen, porAprobar.proyectoCodigo, porAprobar.concepto].filter(Boolean).join(" · ")}
              {sinFirma && (porAprobar.ordenCompraId || porAprobar.actaId) && (
                <span className="mt-2 block rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-amber-900">
                  No tienes firma registrada: {porAprobar.actaId ? "el acta" : "la orden de compra"} queda aprobada sin tu firma
                  (se completa cuando la registres).{" "}
                  <button
                    type="button"
                    className="font-medium underline"
                    onClick={() => window.dispatchEvent(new Event(EVENTO_ABRIR_MI_FIRMA))}
                  >
                    Registrar mi firma
                  </button>
                </span>
              )}
            </>
          ) : (
            ""
          )
        }
        procesando={porAprobar !== null && procesandoId === porAprobar.id}
        onConfirmar={() => porAprobar && handleAprobar(porAprobar)}
        onCerrar={() => setPorAprobar(null)}
      />

      {requisicionDe?.requisicionAdminId && (
        <VerRequisicionAdminPago
          id={requisicionDe.requisicionAdminId}
          onCerrar={() => setRequisicionDe(null)}
          acciones={
            <BarraPago pago={requisicionDe} acciones={accionesDeFila(columnas, requisicionDe)} onCerrar={() => setRequisicionDe(null)} />
          }
        />
      )}

      {/* La fila de una requisición administrativa muestra el historial de la
          requisición (total, ítems, rechazos, aprobación), no el del pago de su ítem 1. */}
      {/* Doble clic: el documento de donde sale el pago, completo (la orden de
          compra con sus insumos, o el acta), con el pago y sus botones abajo.
          Sin documento (o sin id), la ventana común con los datos del pago. */}
      <Dialog open={viendo?.ordenCompraId != null} onOpenChange={(abierto) => !abierto && setViendo(null)}>
        <DialogContent className="top-[5vh] left-2 flex h-[90vh] w-[calc(100vw-1rem)] max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden sm:left-[5vw] sm:w-[90vw] sm:max-w-none">
          <DialogTitle className="sr-only">Detalle de la orden de compra del pago</DialogTitle>
          {viendo?.ordenCompraId && (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <OrdenCompraDetalleView ordenId={viendo.ordenCompraId} onCerrar={() => setViendo(null)} />
              </div>
              <BarraPago
                pago={viendo}
                acciones={
                  <>
                    {accionesDeFila(columnas, viendo)}
                    {puedeDevolver(viendo) && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 border-amber-300 text-amber-800 hover:bg-amber-50"
                        disabled={procesandoId === viendo.id}
                        onClick={() => handleDevolverACompras(viendo)}
                        title="La orden vuelve a Compras para modificarla; sus pagos se anulan (solo si no se ha dispersado)"
                      >
                        <Undo2 className="mr-1.5 h-4 w-4" /> Devolver a Compras
                      </Button>
                    )}
                  </>
                }
                onCerrar={() => setViendo(null)}
              />
            </>
          )}
        </DialogContent>
      </Dialog>

      <DetalleActa
        id={viendo?.ordenCompraId == null ? (viendo?.actaId ?? null) : null}
        onCerrar={() => setViendo(null)}
        acciones={() =>
          viendo && <BarraPago pago={viendo} acciones={accionesDeFila(columnas, viendo)} onCerrar={() => setViendo(null)} />
        }
      />

      <VentanaDetalle
        abierta={viendo !== null && viendo.ordenCompraId == null && viendo.actaId == null}
        onCerrar={() => setViendo(null)}
        titulo={viendo ? viendo.concepto : ""}
        subtitulo={viendo ? `${viendo.origen || "—"} · ${ETIQUETA_TIPO_PAGO[viendo.tipo]}` : undefined}
        campos={viendo ? camposDesdeColumnas(columnas, viendo) : []}
        acciones={accionesDeFila(columnas, viendo)}
      />

      <HistorialDialog
        abierto={historialDe !== null}
        tipo={historialDe?.requisicionAdminLote && historialDe.requisicionAdminId ? "requisicion_admin" : "pago"}
        id={
          historialDe?.requisicionAdminLote && historialDe.requisicionAdminId
            ? historialDe.requisicionAdminId
            : (historialDe?.id ?? null)
        }
        titulo={`Historial ${historialDe?.requisicionAdminLote ? "de la requisición" : "del pago"}${historialDe?.origen ? ` — ${historialDe.origen}` : ""}`}
        onCerrar={() => setHistorialDe(null)}
      />
    </div>
  )
}

// Detalle de la requisición administrativa de un pago: sus ítems (con la cuenta
// completa para A&F) y el estado del pago de cada uno. Se aprueban o rechazan
// en la lista.
function VerRequisicionAdminPago({ id, onCerrar, acciones }: { id: string; onCerrar: () => void; acciones?: React.ReactNode }) {
  const [carga, setCarga] = useState<{ id: string; detalle: RequisicionAdminDetalle | null; error: string | null } | null>(null)

  useEffect(() => {
    let vigente = true
    obtenerRequisicionAdminAprobacion(id)
      .then((d: RequisicionAdminDetalle) => vigente && setCarga({ id, detalle: d, error: null }))
      .catch((e) => vigente && setCarga({ id, detalle: null, error: e instanceof Error ? e.message : "No se pudo cargar." }))
    return () => {
      vigente = false
    }
  }, [id])

  const actual = carga?.id === id ? carga : null
  return (
    <Dialog open onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-6xl overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>
            Pago administrativo {actual?.detalle ? etiquetaCuadroPa(actual.detalle) : ""}
          </DialogTitle>
        </DialogHeader>
        {!actual ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Cargando…
          </p>
        ) : actual.error ? (
          <p className="text-sm text-destructive">{actual.error}</p>
        ) : actual.detalle ? (
          <DetalleRequisicionAdmin detalle={actual.detalle} />
        ) : null}
        {acciones && <div className={CLASE_BARRA_FIJA}>{acciones}</div>}
      </DialogContent>
    </Dialog>
  )
}
