"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { confirmar, pedirTexto } from "@/components/ui/confirmar"
import { CheckCircle2, ChevronDown, ChevronRight, Download, FileText, Loader2, Paperclip, Send, Upload } from "lucide-react"
import * as XLSX from "xlsx"
import { HistorialDialog } from "@/components/historial-timeline"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BuscadorAsync, type OpcionBuscador } from "@/components/buscador-async"
import { PanelFiltros } from "@/components/panel-filtros"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { FiltroSemanas } from "@/components/filtro-semanas"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { AYUDA_DOBLE_CLIC, camposDesdeColumnas } from "@/components/ventana-detalle"
import { DetalleOrigenPago } from "@/components/detalle-origen-pago"
import { EtiquetaEtapa, VentanaPagoLiquidacion } from "@/components/ventana-pago-liquidacion"
import { MarcarPagadosDialog } from "@/components/marcar-pagados-dialog"
import { CambiarEmpresaPagosDialog } from "@/components/cambiar-empresa-pagos-dialog"
import { cuentasParaPagar, deshacerPagoPse } from "@/app/(app)/ayf/realizar-pagos/actions"
import type { CuentaEmpresa } from "@/lib/dispersores/pagos-dispersor"
import {
  abrirSalidaZip,
  descargarConsolidadoZip,
  nombreZipConsolidado,
  type AvanceDescarga,
  type ColumnaDescarga,
} from "@/lib/descarga-consolidado"
import { formatearFechaHora, hoyColombia } from "@/lib/fechas"
import { descargarExcelLiquidacion, leerFilasLiquidacion, type AvisoFilaLiquidacion, type ErrorFilaLiquidacion } from "@/lib/excel-liquidacion"
import { EtiquetasPago, textoEtiquetasPago } from "@/components/etiquetas-pago"
import { VentanaGastoCajaMenor } from "@/components/ventana-gasto-caja-menor"
import {
  conFilasDeGastos,
  esFilaGasto,
  mismaLiquidacionDeGastos,
  paraExcelConGastos,
  rutaSoporteGasto,
  separarFilasDeGastos,
  filasSinRetenciones,
  type GastosDePago,
} from "@/lib/caja-menor-consolidado"
import { valorDe } from "@/lib/caja-menor"
import { gastosCajaMenorDePagos, liquidarGastosCajaMenor } from "@/app/(app)/ayf/cajas-menores/actions"
import {
  asignarTerceroPago,
  buscarTercerosParaPago,
  conteoEtapasConsolidado,
  cuentasDeTercero,
  devolverPagosAPorLiquidar,
  enviarFiltradosALiquidar,
  enviarPagosALiquidar,
  moverPagosSemana,
  devolverPagosAPreparacion,
  liquidarPagos,
  listarConsolidado,
  obtenerPagoConsolidado,
  obtenerAlertasConsolidado,
  pagosParaExcelLiquidacion,
  pagosParaDescarga,
  firmarArchivosDescarga,
  reintentarPagos,
  type AlertasConsolidado,
  type CuentaOpcion,
} from "@/app/(app)/ayf/consolidado/actions"
import {
  CONSOLIDADOS,
  ETAPAS_CONSOLIDADO,
  ETIQUETA_ESTADO_PAGO,
  anticiposOrigen,
  formatoMoneda,
  metodoDePago,
  pagoSinCuenta,
  rutaSoporteDispersor,
  rutaSoportePago,
  textoVerSoporte,
  semanaIso,
  type ClaveConsolidado,
  type ConteoEtapas,
  type EstadoPago,
  type EtapaConsolidado,
  type FiltrosConsolidado,
  type Pago,
  type ResultadoLiquidacion,
  type SoportePago,
} from "@/lib/pagos"

const ESTADOS_FILTRO: EstadoPago[] = ["aprobado", "dispersado", "anulado"]

async function buscarTercerosAdaptado(termino: string): Promise<OpcionBuscador[]> {
  const r = await buscarTercerosParaPago(termino)
  return r.map((t) => ({ id: t.id, etiqueta: t.nombre, subetiqueta: t.documento }))
}

// Columna de pesos: vacía si no hay valor y en gris si es cero.
function columnaPesos(clave: string, titulo: string, valor: (p: Pago) => number | null, fuerte = false): ColumnaExcel<Pago> {
  return {
    clave,
    titulo,
    ancho: fuerte ? 150 : 130,
    alinear: "right",
    texto: (p) => {
      const v = valor(p)
      return v == null ? "" : formatoMoneda(v)
    },
    valorOrden: (p) => valor(p) ?? -1,
    valorExcel: (p) => valor(p),
    celda: (p) => {
      const v = valor(p)
      if (v == null) return <span className="text-muted-foreground/60">—</span>
      return <span className={fuerte ? "font-medium" : v === 0 ? "text-muted-foreground" : undefined}>{formatoMoneda(v)}</span>
    },
    claseCelda: "tabular-nums",
  }
}

const valorAPagarDe = (p: Pago) => p.valorAPagar ?? p.valor

type ReporteSubida = {
  liquidados: number
  // Gastos de caja menor liquidados (20270101007600) y reembolsos que quedaron liquidados.
  gastosLiquidados: number
  reembolsosLiquidados: number
  observados: number
  sinCambios: number
  sinTocar: number
  errores: (ErrorFilaLiquidacion | { fila: number | null; item: string; mensaje: string })[]
  avisos: AvisoFilaLiquidacion[]
}

// Un consolidado por pestaña: la pantalla no nombra a los demás (quien solo
// tiene uno no debe saber que existen) y la base solo le da sus pagos. Cada
// pago pasa por etapas (20261215000000): Financiera lo prepara y lo envía a
// liquidar, Contabilidad lo liquida (aquí o con el Excel) u lo observa, y
// Financiera responde. Una pestaña por etapa, con sus columnas.
export function ConsolidadoPagosView({
  clave,
  puedeGestionar,
  puedeLiquidar,
  puedePagarPse = false,
  etapaInicial = null,
}: {
  clave: ClaveConsolidado
  puedeGestionar: boolean
  puedeLiquidar: boolean
  // Pestaña PSE: marcar los PSE liquidados como pagados (acción pagar_pse).
  puedePagarPse?: boolean
  // Desde Mis pendientes (?etapa=): abre esa pestaña, con todas las semanas y ya consultado.
  etapaInicial?: EtapaConsolidado | null
}) {
  const titulo = CONSOLIDADOS.find((c) => c.clave === clave)?.titulo ?? "Consolidado"
  // null = todavía no se consultó: no se muestra nada hasta presionar Consultar.
  const [pagos, setPagos] = useState<Pago[] | null>(null)
  const [soportes, setSoportes] = useState<Record<string, SoportePago>>({})
  // pago dispersado -> nombre del soporte individual de su dispersor
  const [dispersores, setDispersores] = useState<Record<string, string>>({})
  const [conteo, setConteo] = useState<ConteoEtapas | null>(null)
  // Pestaña PSE: los pagos de la ventana "Marcar como pagado" (null = cerrada) y
  // las cuentas a debitar (se cargan al abrirla la primera vez).
  const [marcarPse, setMarcarPse] = useState<Pago[] | null>(null)
  const [cuentasDebitar, setCuentasDebitar] = useState<CuentaEmpresa[]>([])
  const [cargando, setCargando] = useState(false)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ultimosFiltros, setUltimosFiltros] = useState<FiltrosConsolidado | null>(null)
  // Contabilidad entra directo a lo suyo.
  const [etapa, setEtapa] = useState<EtapaConsolidado>(
    etapaInicial ?? (puedeLiquidar && !puedeGestionar ? "por_liquidar" : "preparacion")
  )
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set())
  // Pagos a los que se les cambia el grupo empresarial (20270101010000).
  const [cambiandoEmpresa, setCambiandoEmpresa] = useState<Pago[] | null>(null)

  const actual = semanaIso()
  const [anios, setAnios] = useState<number[]>(etapaInicial ? [] : [actual.anio])
  const [semanas, setSemanas] = useState<number[]>(etapaInicial ? [] : [actual.semana])
  // Semana de creación del pago: vacía = todas (la de pago es la que se da al aprobar).
  const [aniosCreacion, setAniosCreacion] = useState<number[]>([])
  const [semanasCreacion, setSemanasCreacion] = useState<number[]>([])
  const [estado, setEstado] = useState<EstadoPago | "todos">("todos")
  const [tercero, setTercero] = useState("")
  const [soloConNovedad, setSoloConNovedad] = useState(false)
  // Los anulados no se ven salvo que se pidan (decisión del usuario, 2026-11-25).
  const [mostrarAnulados, setMostrarAnulados] = useState(false)

  const [resolviendo, setResolviendo] = useState<Pago | null>(null)
  const [historialDe, setHistorialDe] = useState<Pago | null>(null)
  const [origenDe, setOrigenDe] = useState<Pago | null>(null)
  const [indiceViendo, setIndiceViendo] = useState<number | null>(null)
  const [alertas, setAlertas] = useState<AlertasConsolidado | null>(null)
  const [reintentando, setReintentando] = useState(false)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [reporte, setReporte] = useState<ReporteSubida | null>(null)
  const archivoRef = useRef<HTMLInputElement>(null)
  // Caja menor (20270101007600): los gastos de cada reembolso de la página, qué
  // reembolsos cambiaron de desplegado (en Por liquidar y Observados salen
  // desplegados) y la fila de gasto que se ve en su ventana.
  const [gastosCaja, setGastosCaja] = useState<Record<string, GastosDePago>>({})
  const [alternados, setAlternados] = useState<Set<string>>(new Set())
  const [gastoViendo, setGastoViendo] = useState<number | null>(null)
  // Descargar (ZIP con el Excel y los soportes, armado en el navegador).
  const [descarga, setDescarga] = useState<AvanceDescarga | null>(null)
  const cancelarDescargaRef = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!descarga) return
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", avisar)
    return () => window.removeEventListener("beforeunload", avisar)
  }, [descarga])

  function cargarGastosCaja(lista: Pago[]) {
    const ids = lista.filter((p) => p.requisicionAdminId).map((p) => p.id)
    if (ids.length === 0) {
      setGastosCaja({})
      return
    }
    gastosCajaMenorDePagos(ids)
      .then((g: Record<string, GastosDePago>) => setGastosCaja(g))
      .catch(() => setGastosCaja({}))
  }

  function cargarAlertas() {
    obtenerAlertasConsolidado(clave)
      .then((a: AlertasConsolidado) => setAlertas(a))
      .catch(() => setAlertas(null))
  }

  useEffect(() => {
    cargarAlertas()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave])

  // Desde Mis pendientes: consulta de una vez la pestaña pedida.
  useEffect(() => {
    if (etapaInicial) cargar(filtrosDelPanel(), 0)
    // Solo al entrar a la página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const opcionesAnios = useMemo(() => {
    const lista: number[] = []
    for (let y = actual.anio; y >= Math.min(2026, actual.anio); y--) lista.push(y)
    return lista
  }, [actual.anio])

  function cargar(filtros: FiltrosConsolidado, pag: number, conConteo = true) {
    setUltimosFiltros(filtros)
    setCargando(true)
    setError(null)
    setSeleccion(new Set())
    listarConsolidado(clave, filtros, pag)
      .then((r: { pagos: Pago[]; hayMas: boolean; soportes: Record<string, SoportePago>; dispersores: Record<string, string> }) => {
        setPagos(r.pagos)
        cargarGastosCaja(r.pagos)
        setSoportes(r.soportes)
        setDispersores(r.dispersores)
        setPagina(pag)
        setHayMas(r.hayMas)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cargar el consolidado."))
      .finally(() => setCargando(false))
    if (conConteo) {
      conteoEtapasConsolidado(clave, filtros)
        .then((c: ConteoEtapas) => setConteo(c))
        .catch(() => setConteo(null))
    }
  }

  function filtrosDelPanel(): FiltrosConsolidado {
    return {
      anios: anios.length === 0 ? undefined : anios,
      semanas: semanas.length === 0 ? undefined : semanas,
      aniosCreacion: aniosCreacion.length === 0 ? undefined : aniosCreacion,
      semanasCreacion: semanasCreacion.length === 0 ? undefined : semanasCreacion,
      estado: estado === "todos" ? undefined : estado,
      tercero: tercero.trim() || undefined,
      soloConNovedad: soloConNovedad || undefined,
      incluirAnulados: mostrarAnulados || undefined,
      etapa,
    }
  }

  function handleConsultar(): boolean {
    setAviso(null)
    cargar(filtrosDelPanel(), 0)
    return true
  }

  function cambiarEtapa(e: EtapaConsolidado) {
    setEtapa(e)
    if (ultimosFiltros) cargar({ ...ultimosFiltros, etapa: e }, 0, false)
  }

  function recargar() {
    if (ultimosFiltros) cargar(ultimosFiltros, pagina)
  }

  function limpiar() {
    setAnios([actual.anio])
    setSemanas([actual.semana])
    setAniosCreacion([])
    setSemanasCreacion([])
    setEstado("todos")
    setTercero("")
    setSoloConNovedad(false)
  }

  // Un pago cambió en la ventana: se actualiza la fila (sigue en la lista
  // aunque ya no sea de esta etapa, para no perder el lugar) y el conteo.
  function cambioDePago(p: Pago) {
    setPagos((lista) => (lista ? lista.map((x) => (x.id === p.id ? p : x)) : lista))
    // Reembolso de caja menor: sus filas de gasto también (se pudieron liquidar desde la ventana del pago).
    if (gastosCaja[p.id]) {
      gastosCajaMenorDePagos([p.id])
        .then((g: Record<string, GastosDePago>) => setGastosCaja((x) => ({ ...x, ...g })))
        .catch(() => undefined)
    }
    if (ultimosFiltros) {
      conteoEtapasConsolidado(clave, ultimosFiltros)
        .then((c: ConteoEtapas) => setConteo(c))
        .catch(() => undefined)
    }
  }

  const pagosQueSuman = pagos ? pagos.filter((p) => p.estado !== "anulado" && p.estado !== "rechazado") : []
  const totalPagina = pagosQueSuman.reduce((acc, p) => acc + valorAPagarDe(p), 0)

  async function handleReintentar() {
    setReintentando(true)
    setError(null)
    setAviso(null)
    try {
      const r = await reintentarPagos()
      setAviso(
        `Se resolvieron ${r.fallosResueltos} ${r.fallosResueltos === 1 ? "orden" : "órdenes"} y se asignó semana a ` +
          `${r.itemsAsignados} ${r.itemsAsignados === 1 ? "pago" : "pagos"}.`
      )
      cargarAlertas()
      recargar()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo reintentar.")
    } finally {
      setReintentando(false)
    }
  }

  async function correr(etiqueta: string, paso: () => Promise<string | null>) {
    setOcupado(etiqueta)
    setError(null)
    setAviso(null)
    try {
      const m = await paso()
      if (m) setAviso(m)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar.")
    } finally {
      setOcupado(null)
    }
  }

  const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
  // Los que no tienen cuenta bancaria (y no son PSE) se quedan en Preparación.
  const textoEnvio = (r: { enviados: number; sinCuenta: number; sinSoporte: number; sinRut: number; sinVerificar: number }) =>
    `${plural(r.enviados, "pago enviado", "pagos enviados")} a liquidar.` +
    (r.sinCuenta > 0
      ? ` ${plural(r.sinCuenta, "pago se quedó", "pagos se quedaron")} en Preparación porque no ${r.sinCuenta === 1 ? "tiene" : "tienen"} cuenta bancaria: asígnala con "Tercero y cuenta" en la ventana del pago.`
      : "") +
    (r.sinSoporte > 0
      ? ` ${plural(r.sinSoporte, "pago de SINCO se quedó", "pagos de SINCO se quedaron")} en Preparación porque falta su soporte (lo adjuntan en Cuadros de SINCO).`
      : "") +
    (r.sinRut > 0
      ? ` ${plural(r.sinRut, "pago de SINCO se quedó", "pagos de SINCO se quedaron")} en Preparación porque falta el RUT de quien factura (súbelo en la ventana del pago).`
      : "") +
    (r.sinVerificar > 0
      ? ` ${plural(r.sinVerificar, "pago se quedó", "pagos se quedaron")} en Preparación porque el titular se escribió a mano y su cuenta no está verificada (Terceros › Cuentas por verificar).`
      : "")

  // ------------------------------------------------------------ acciones en lote
  const enviarSeleccionados = () =>
    correr("enviar", async () => {
      const r = await enviarPagosALiquidar([...seleccion])
      recargar()
      return textoEnvio(r)
    })

  // Pestaña PSE: escoger la cuenta a debitar y marcarlos pagados.
  const abrirMarcarPse = () =>
    correr("cuentas", async () => {
      if (cuentasDebitar.length === 0) setCuentasDebitar(await cuentasParaPagar())
      setMarcarPse((pagos ?? []).filter((p) => seleccion.has(p.id)))
      return null
    })

  const devolverLiquidados = () =>
    correr("devolver_liq", async () => {
      const motivo = await pedirTexto(
        `${plural(seleccion.size, "pago liquidado vuelve", "pagos liquidados vuelven")} a Por liquidar con sus valores y su REF, para corregirlos.`,
        { titulo: "Devolver a Por liquidar", etiqueta: "¿Qué hay que corregir?", boton: "Devolver", minimo: 3 }
      )
      if (motivo === null) return null
      const n = await devolverPagosAPorLiquidar([...seleccion], motivo.trim())
      recargar()
      return `${plural(n, "pago devuelto", "pagos devueltos")} a Por liquidar.`
    })

  const pseNoSalio = () =>
    correr("no_salio", async () => {
      const motivo = await pedirTexto(
        `${plural(seleccion.size, "pago PSE vuelve", "pagos PSE vuelven")} a la pestaña PSE, sin la cuenta a debitar ni el comprobante.`,
        { titulo: "El pago no salió", etiqueta: "¿Por qué no salió?", boton: "Devolver a PSE", minimo: 3 }
      )
      if (motivo === null) return null
      const n = await deshacerPagoPse([...seleccion], motivo.trim())
      recargar()
      return `${plural(n, "pago volvió", "pagos volvieron")} a la pestaña PSE.`
    })

  const moverSeleccionados = (semanas: 1 | -1) =>
    correr(semanas === 1 ? "siguiente" : "anterior", async () => {
      const n = await moverPagosSemana([...seleccion], semanas)
      recargar()
      return `${plural(n, "pago pasado", "pagos pasados")} a la semana ${semanas === 1 ? "siguiente" : "anterior"}.`
    })

  const devolverSeleccionados = () =>
    correr("devolver", async () => {
      const motivo = await pedirTexto(
        `Se devuelven ${plural(seleccion.size, "pago", "pagos")} a Preparación. Conservan su REF.`,
        { titulo: "Devolver a Preparación", etiqueta: "Motivo (opcional)", boton: "Devolver", minimo: 0 }
      )
      if (motivo === null) return null
      const n = await devolverPagosAPreparacion([...seleccion], motivo.trim() || null)
      recargar()
      return `${plural(n, "pago devuelto", "pagos devueltos")} a Preparación.`
    })

  const enviarFiltrados = () =>
    correr("enviar_todos", async () => {
      if (!ultimosFiltros) return null
      if (!(await confirmar(`¿Enviar a liquidar los ${conteo?.preparacion ?? ""} pagos en preparación de estos filtros?`, { titulo: "Enviar todos a liquidar", boton: "Enviar" }))) return null
      const r = await enviarFiltradosALiquidar(clave, ultimosFiltros)
      recargar()
      return textoEnvio(r)
    })

  const sinRetencionesSeleccionados = () =>
    correr("sin", async () => {
      // Reembolsos de caja menor marcados: sus gastos sin liquidar pasan sin
      // retenciones y, con todos liquidados, el reembolso queda liquidado con la suma.
      const cajas = [...seleccion].filter((id) => gastosCaja[id])
      const normales = [...seleccion].filter((id) => !gastosCaja[id])
      let reembolsos = 0
      const fallosCaja: string[] = []
      if (cajas.length > 0) {
        const actuales = await gastosCajaMenorDePagos(cajas)
        for (const pagoId of cajas) {
          const cm = actuales[pagoId]
          const filas = cm ? filasSinRetenciones(cm) : []
          if (filas.length === 0) continue
          const res = await liquidarGastosCajaMenor(pagoId, filas)
          if (!res.ok) fallosCaja.push(`${cm?.codigo ?? "Caja menor"}: ${res.error}`)
          else if (res.valor.pagoLiquidado) reembolsos++
        }
      }
      const r = await liquidarPagos(
        normales.map((id) => ({
          pagoId: id,
          base: null,
          iva: null,
          retefuente: null,
          reteiva: null,
          reteica: null,
          asumidas: null,
          liquidaciones: null,
          anticiposDescuentos: null,
          valorAPagar: null,
          sinRetenciones: true,
          comentario: null,
        }))
      )
      recargar()
      const malos = r.filter((x) => x.resultado === "error")
      const mensajes = [...malos.map((x) => x.mensaje ?? "No se pudo liquidar."), ...fallosCaja]
      return `${plural(r.filter((x) => x.resultado === "liquidado").length + reembolsos, "pago liquidado", "pagos liquidados")} sin retenciones${
        reembolsos > 0 ? ` (${plural(reembolsos, "reembolso de caja menor", "reembolsos de caja menor")} con todos sus gastos)` : ""
      }.${mensajes.length ? ` ${plural(mensajes.length, "no se pudo", "no se pudieron")}: ${mensajes[0]}` : ""}`
    })

  const descargarExcel = () =>
    correr("excel", async () => {
      if (!ultimosFiltros) return null
      const lista = await pagosParaExcelLiquidacion(clave, ultimosFiltros)
      if (lista.length === 0) return "No hay pagos enviados a liquidar con estos filtros."
      // Cada reembolso de caja menor sale como una fila por gasto.
      const gastos = await gastosCajaMenorDePagos(lista.filter((p) => p.requisicionAdminId).map((p) => p.id))
      await descargarExcelLiquidacion(paraExcelConGastos(lista, gastos), titulo)
      return null
    })

  // Descargar: lo que muestra la pestaña con sus filtros (todas las páginas), en un ZIP con
  // el Excel y los soportes. Lo arma el navegador; el servidor solo da tandas de pagos y de
  // enlaces firmados (lib/descarga-consolidado.ts).
  async function descargarZip() {
    if (!ultimosFiltros || descarga) return
    const filtros = ultimosFiltros
    const nombreEtapa = ETAPAS_CONSOLIDADO.find((e) => e.clave === (filtros.etapa ?? "todos"))?.titulo ?? "Todos"
    // Primero el diálogo de guardar: necesita el clic del usuario.
    const salida = await abrirSalidaZip(nombreZipConsolidado(titulo, nombreEtapa, hoyColombia()))
    if (!salida) return
    const control = new AbortController()
    cancelarDescargaRef.current = control
    setError(null)
    setAviso(null)
    setDescarga({ fase: "pagos", hechos: 0, total: 0 })
    const columnasExcel: ColumnaDescarga[] = columnas
      .filter((c) => !["sel", "soporte", "dispersor"].includes(c.clave))
      .map((c) => ({ titulo: c.titulo, ancho: c.ancho, valor: c.valorExcel ?? c.texto, pesos: Boolean(c.valorExcel) }))
    const semanasTexto = [
      filtros.semanas?.length ? `Semana ${filtros.semanas.join(", ")}` : "Todas las semanas",
      filtros.anios?.length ? `de ${filtros.anios.join(", ")}` : "de todos los años",
    ].join(" ")
    try {
      const r = await descargarConsolidadoZip({
        salida,
        traerPagina: (n) => pagosParaDescarga(clave, filtros, n),
        firmar: (lista) => firmarArchivosDescarga(clave, lista),
        columnas: columnasExcel,
        titulo: `${titulo} · ${nombreEtapa}`,
        subtitulo: (n) =>
          `${n} ${n === 1 ? "pago" : "pagos"} · ${semanasTexto}${filtros.tercero ? ` · Tercero: ${filtros.tercero}` : ""} · ` +
          `Descargado el ${formatearFechaHora(new Date().toISOString())}. La columna Soportes abre el archivo después de descomprimir el ZIP.`,
        onAvance: setDescarga,
        signal: control.signal,
      })
      setAviso(
        `Descarga lista: ${plural(r.pagos, "pago", "pagos")} y ${plural(r.archivos, "soporte", "soportes")}.` +
          (r.fallidos > 0 ? ` ${plural(r.fallidos, "soporte no se pudo", "soportes no se pudieron")} descargar (la lista va en el ZIP).` : "")
      )
    } catch (e) {
      await salida.abortar().catch(() => undefined)
      if (e instanceof DOMException && e.name === "AbortError") setAviso("Descarga cancelada.")
      else setError(e instanceof Error ? e.message : "No se pudo descargar.")
    } finally {
      cancelarDescargaRef.current = null
      setDescarga(null)
    }
  }

  async function subirExcel(archivo: File) {
    await correr("subir", async () => {
      const libro = XLSX.read(await archivo.arrayBuffer(), { type: "array" })
      const hoja = libro.Sheets[libro.SheetNames[0]]
      const filas = XLSX.utils.sheet_to_json<unknown[]>(hoja, { header: 1, defval: null })
      const leido = leerFilasLiquidacion(filas)
      // REF y fila de cada pago, para el reporte.
      const filaDe = new Map<string, number>()
      const itemDe = new Map<string, string>()
      const iId = (filas.find((f) => (f ?? []).some((c) => String(c ?? "").toLowerCase().startsWith("id interno"))) ?? []).findIndex((c) =>
        String(c ?? "").toLowerCase().startsWith("id interno")
      )
      filas.forEach((f, i) => {
        const id = f?.[iId]
        if (id) {
          filaDe.set(String(id), i + 1)
          itemDe.set(String(id), String(f?.[0] ?? ""))
        }
      })
      // Filas de gasto de caja menor (20270101007600): se guardan en cada gasto y
      // sus comentarios van como observación del pago del reembolso.
      const separado = separarFilasDeGastos(leido.filas)
      const comentariosReembolso = [...separado.comentariosPorPago].map(([pagoId, textos]) => ({
        pagoId,
        base: null,
        iva: null,
        retefuente: null,
        reteiva: null,
        reteica: null,
        asumidas: null,
        liquidaciones: null,
        anticiposDescuentos: null,
        valorAPagar: null,
        sinRetenciones: false,
        comentario: textos.join(" | "),
      }))
      const filasPagos = [...separado.pagos, ...comentariosReembolso]
      const resultados: ResultadoLiquidacion[] = filasPagos.length > 0 ? await liquidarPagos(filasPagos) : []
      const cuenta = (r: ResultadoLiquidacion["resultado"]) => resultados.filter((x) => x.resultado === r).length
      let gastosLiquidados = 0
      let reembolsosLiquidados = 0
      let gastosSinCambios = 0
      const erroresGastos: { fila: number | null; item: string; mensaje: string }[] = []
      if (separado.gastosPorPago.size > 0) {
        const actuales = await gastosCajaMenorDePagos([...separado.gastosPorPago.keys()])
        for (const [pagoId, grupo] of separado.gastosPorPago) {
          const primera = grupo[0].filaId
          const cm = actuales[pagoId]
          if (cm?.pagoLiquidacionEstado === "liquidado") {
            // Excel de ida y vuelta: un reembolso ya liquidado sin cambios no es error.
            if (mismaLiquidacionDeGastos(grupo.map((x) => x.fila), cm.gastos)) gastosSinCambios += grupo.length
            else
              erroresGastos.push({
                fila: filaDe.get(primera) ?? null,
                item: itemDe.get(primera) ?? "",
                mensaje: "Ese reembolso de caja menor ya está liquidado: para cambiar un gasto, devuelve el pago a Por liquidar.",
              })
            continue
          }
          const r = await liquidarGastosCajaMenor(
            pagoId,
            grupo.map((x) => x.fila)
          )
          if (!r.ok) erroresGastos.push({ fila: filaDe.get(primera) ?? null, item: itemDe.get(primera) ?? "", mensaje: r.error })
          else {
            gastosLiquidados += grupo.length
            if (r.valor.pagoLiquidado) reembolsosLiquidados++
          }
        }
      }
      setReporte({
        liquidados: cuenta("liquidado"),
        gastosLiquidados,
        reembolsosLiquidados,
        observados: cuenta("observado"),
        sinCambios: cuenta("sin_cambios") + gastosSinCambios,
        sinTocar: leido.sinTocar,
        errores: [
          ...leido.errores,
          ...resultados
            .filter((x) => x.resultado === "error")
            .map((x) => ({ fila: filaDe.get(x.pagoId) ?? null, item: itemDe.get(x.pagoId) ?? "", mensaje: x.mensaje ?? "No se pudo guardar." })),
          ...erroresGastos,
        ],
        avisos: leido.avisos,
      })
      recargar()
      return null
    })
  }

  // ------------------------------------------------------------ columnas
  const enPreparacion = etapa === "preparacion"
  const enLiquidacion = etapa === "por_liquidar" || etapa === "observado"
  const enPse = etapa === "pse"
  const enDispersados = etapa === "dispersado"
  const enLiquidados = etapa === "liquidado"
  // Liquidados y PSE: "Devolver a Por liquidar" (Contabilidad o Financiera).
  const puedeDevolverLiquidado = puedeLiquidar || puedeGestionar
  const conSeleccion =
    (enPreparacion && puedeGestionar) ||
    (enLiquidacion && (puedeLiquidar || puedeGestionar)) ||
    (enLiquidados && puedeDevolverLiquidado) ||
    (enPse && (puedePagarPse || puedeDevolverLiquidado)) ||
    (enDispersados && puedePagarPse)
  const seleccionables = (pagos ?? []).filter((p) =>
    enPreparacion
      ? p.estado === "aprobado" && p.liquidacionEstado == null
      : enPse || enLiquidados
        ? p.estado === "aprobado" && p.liquidacionEstado === "liquidado"
        : enDispersados
          ? p.estado === "dispersado" && p.pagadoOtroMedio && p.metodoPago === "pse"
          : p.estado === "aprobado" && (p.liquidacionEstado === "por_liquidar" || p.liquidacionEstado === "observado")
  )
  const idsSeleccionables = new Set(seleccionables.map((p) => p.id))

  const colSeleccion: ColumnaExcel<Pago> = {
    clave: "sel",
    titulo: "",
    ancho: 44,
    fija: true,
    alinear: "center",
    ordenable: false,
    texto: () => "",
    celda: (p) =>
      idsSeleccionables.has(p.id) ? (
        <Checkbox
          checked={seleccion.has(p.id)}
          aria-label="Elegir el pago"
          onCheckedChange={(v) =>
            setSeleccion((s) => {
              const n = new Set(s)
              if (v) n.add(p.id)
              else n.delete(p.id)
              return n
            })
          }
        />
      ) : null,
  }
  // Caja menor: el reembolso se despliega en una fila por gasto (en Por liquidar y
  // Observados sale desplegado).
  const desplegado = (pagoId: string) => (enLiquidacion ? !alternados.has(pagoId) : alternados.has(pagoId))
  const alternar = (pagoId: string) =>
    setAlternados((s) => {
      const n = new Set(s)
      if (n.has(pagoId)) n.delete(pagoId)
      else n.add(pagoId)
      return n
    })
  const colItem: ColumnaExcel<Pago> = {
    clave: "item",
    titulo: "REF",
    ancho: 108,
    fija: true,
    alinear: "center",
    texto: (p) => p.referencia ?? "",
    claseCelda: "font-medium tabular-nums",
    celda: (p) =>
      p.cajaMenor ? (
        <button
          type="button"
          className="inline-flex items-center gap-0.5 hover:underline"
          title={desplegado(p.id) ? "Ocultar los gastos de la caja menor" : `Ver los ${p.cajaMenor.nGastos} gastos de la caja menor`}
          onClick={() => alternar(p.id)}
        >
          {desplegado(p.id) ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          {p.referencia ?? "—"}
        </button>
      ) : p.cajaMenorGasto ? (
        <span className="pl-3 text-xs font-normal text-muted-foreground">↳ gasto {p.cajaMenorGasto.orden}</span>
      ) : (
        (p.referencia ?? "")
      ),
  }
  const colSemana: ColumnaExcel<Pago> = {
    clave: "semana",
    titulo: "Semana",
    ancho: 80,
    alinear: "center",
    texto: (p) => (p.semana != null ? `${p.semana} · ${p.anio}` : ""),
    claseCelda: "tabular-nums",
  }
  const colEmpresa: ColumnaExcel<Pago> = { clave: "empresa", titulo: "Grupo empresarial", ancho: 160, texto: (p) => p.empresaNombre ?? "" }
  const colFactura: ColumnaExcel<Pago> = {
    clave: "tercero",
    titulo: "Empresa que factura",
    ancho: 210,
    flexible: true,
    texto: (p) => p.terceroNombre ?? "",
    celda: (p) => (
      <div className="min-w-0">
        <div className="line-clamp-2 break-words" title={p.terceroNombre ?? undefined}>
          {p.terceroNombre ?? <span className="text-muted-foreground/60">Sin tercero</span>}
        </div>
        {p.terceroDocumento && <div className="truncate text-xs text-muted-foreground">{p.terceroDocumento}</div>}
      </div>
    ),
  }
  const colCuenta: ColumnaExcel<Pago> = {
    clave: "cuenta",
    titulo: "Titular y cuenta",
    ancho: 220,
    texto: (p) =>
      p.metodoPago === "pse"
        ? `PSE${p.cuentaTitular ? ` · titular: ${p.cuentaTitular}` : ""}`
        : p.cuentaTexto
          ? `${p.cuentaTitular ? `Titular: ${p.cuentaTitular} · ` : ""}${p.cuentaTexto}`
          : "",
    celda: (p) =>
      p.metodoPago === "pse" ? (
        <div className="min-w-0">
          <div className="truncate text-xs text-muted-foreground" title={p.cuentaTitular ?? p.terceroNombre ?? undefined}>
            {p.cuentaTitular ?? p.terceroNombre ?? ""}
          </div>
          <div className="truncate">PSE (sin cuenta)</div>
        </div>
      ) : (
      <div className="min-w-0">
        <div className="truncate text-xs text-muted-foreground" title={p.cuentaTitular ?? p.terceroNombre ?? undefined}>
          {p.cuentaTitular ?? p.terceroNombre ?? ""}
        </div>
        <div className={`line-clamp-2 break-words ${p.cuentaTexto && !p.cuentaVerificada ? "text-amber-700" : ""}`} title={p.cuentaTexto ?? undefined}>
          {p.cuentaTexto ?? <span className="text-muted-foreground/60">Sin cuenta</span>}
          {p.cuentaTexto && !p.cuentaVerificada && " (sin verificar)"}
        </div>
        {p.titularManual && (
          <span className="mt-0.5 inline-block rounded border border-amber-400 bg-amber-100 px-1.5 text-[11px] font-medium text-amber-900" title="Titular escrito a mano: verifica la cuenta contra la certificación bancaria antes de enviarlo a liquidar.">
            Titular a mano · verificar
          </span>
        )}
      </div>
      ),
  }
  const colMetodo: ColumnaExcel<Pago> = {
    clave: "metodo",
    titulo: "Método de pago",
    ancho: 110,
    texto: (p) => metodoDePago(p),
    celda: (p) =>
      p.metodoPago === "pse" ? (
        <Badge variant="outline" className="border-violet-300 bg-violet-50 text-violet-800">
          PSE
        </Badge>
      ) : (
        metodoDePago(p)
      ),
  }
  // PSE: de qué es el pago y lo que dejó escrito quien lo pidió (usuario, clave, referencia...).
  const colInfoPse: ColumnaExcel<Pago> = {
    clave: "infoPse",
    titulo: "Concepto y observaciones",
    ancho: 260,
    ordenable: false,
    texto: (p) => [p.concepto, p.pagoObservaciones].filter(Boolean).join("\n"),
    celda: (p) => (
      <div className="min-w-0 whitespace-normal break-words" title={[p.concepto, p.pagoObservaciones].filter(Boolean).join("\n")}>
        <div className="line-clamp-2 text-xs text-muted-foreground">{p.concepto}</div>
        {p.pagoObservaciones && <div className="line-clamp-4 whitespace-pre-line">{p.pagoObservaciones}</div>}
      </div>
    ),
  }
  const colSolicita: ColumnaExcel<Pago> = { clave: "solicita", titulo: "Solicitante", ancho: 140, texto: (p) => p.solicitadoPorNombre ?? "" }
  const colOrigen: ColumnaExcel<Pago> = {
    clave: "origen",
    titulo: "Origen",
    ancho: 160,
    // Fija junto a la REF: siempre a la vista (decisión del usuario, 2026-11-13).
    fija: true,
    texto: (p) => [p.origen, textoEtiquetasPago(p)].filter(Boolean).join(" · "),
    celda: (p) => (
      <div className="min-w-0 leading-tight">
        <div className="line-clamp-2 break-words" title={p.origen}>
          {p.origen}
        </div>
        <EtiquetasPago pago={p} />
      </div>
    ),
  }
  const colProyecto: ColumnaExcel<Pago> = { clave: "proyecto", titulo: "Proyecto", ancho: 130, texto: (p) => p.proyectoCodigo ?? p.proyectoNombre ?? "" }
  const colDocumento = columnaPesos("documento", "Valor documento", (p) => p.valorDocumento ?? p.valor)
  const colValorAPagar = columnaPesos("valor", "Valor a pagar", (p) => (enLiquidacion || etapa === "liquidado" || enPse || enDispersados ? p.valorAPagar : valorAPagarDe(p)), true)
  const colEtapa: ColumnaExcel<Pago> = {
    clave: "etapa",
    titulo: "Etapa",
    ancho: 115,
    alinear: "center",
    texto: (p) => (p.estado === "aprobado" ? "" : ETIQUETA_ESTADO_PAGO[p.estado]),
    celda: (p) => <EtiquetaEtapa pago={p} />,
  }
  const colComentarios: ColumnaExcel<Pago> = {
    clave: "comentarios",
    titulo: "Comentarios",
    ancho: 200,
    ordenable: false,
    texto: (p) => p.ultimoComentario?.texto ?? "",
    celda: (p) =>
      p.ultimoComentario ? (
        <div className="min-w-0" title={p.ultimoComentario.texto}>
          <div className={`line-clamp-2 break-words ${p.ultimoComentario.tipo === "observacion" ? "text-red-700" : ""}`}>{p.ultimoComentario.texto}</div>
          <div className="truncate text-xs text-muted-foreground">
            {p.ultimoComentario.autor ?? ""}
            {p.ultimoComentario.total > 1 ? ` · ${p.ultimoComentario.total} comentarios` : ""}
          </div>
        </div>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      ),
  }
  const colSoporte: ColumnaExcel<Pago> = {
    clave: "soporte",
    titulo: "Soporte",
    ancho: 135,
    ordenable: false,
    texto: (p) => (p.cajaMenorGasto ? p.cajaMenorGasto.soporteNombre : (soportes[p.id]?.nombre ?? "")),
    celda: (p) =>
      p.cajaMenorGasto ? (
        <a
          href={rutaSoporteGasto(p.cajaMenorGasto.gastoId)}
          target="_blank"
          rel="noreferrer"
          title={p.cajaMenorGasto.soporteNombre}
          className={buttonVariants({ size: "sm", variant: "ghost", className: "h-8 gap-1 px-2" })}
        >
          <Paperclip className="h-4 w-4" /> Ver soporte
        </a>
      ) : soportes[p.id] ? (
        <a
          href={rutaSoportePago(p.id)}
          target="_blank"
          rel="noreferrer"
          title={(soportes[p.id].todos ?? [soportes[p.id]]).map((x) => x.nombre).join("\n")}
          className={buttonVariants({ size: "sm", variant: "ghost", className: "h-8 gap-1 px-2" })}
        >
          <Paperclip className="h-4 w-4" /> {textoVerSoporte(soportes[p.id])}
        </a>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      ),
  }
  const colDispersor: ColumnaExcel<Pago> = {
    clave: "dispersor",
    titulo: "Dispersor",
    ancho: 90,
    ordenable: false,
    texto: (p) =>
      dispersores[p.id] ??
      (p.pagadoOtroMedio ? (p.soportePagoManual ?? `Pagado sin dispersor${p.comprobanteOtroMedio ? ` · ${p.comprobanteOtroMedio}` : ""}`) : ""),
    celda: (p) =>
      dispersores[p.id] || p.soportePagoManual || p.comprobanteOtroMedio ? (
        <a
          href={rutaSoporteDispersor(p.id)}
          target="_blank"
          rel="noreferrer"
          title={dispersores[p.id] ?? p.soportePagoManual ?? `Comprobante: ${p.comprobanteOtroMedio}`}
          className={buttonVariants({ size: "sm", variant: "ghost", className: "h-8 gap-1 px-2" })}
        >
          <FileText className="h-4 w-4" /> Ver
        </a>
      ) : p.pagadoOtroMedio ? (
        <span className="text-xs text-muted-foreground">Sin dispersor</span>
      ) : (
        <span className="text-muted-foreground/60">—</span>
      ),
  }
  const colsLiquidacion: ColumnaExcel<Pago>[] = [
    columnaPesos("base", "Base", (p) => p.liqBase ?? p.baseGravable),
    columnaPesos("iva", "IVA", (p) => p.liqIva ?? p.iva),
    columnaPesos("retefuente", "Retefuente", (p) => p.retefuente),
    columnaPesos("reteiva", "Retención de IVA", (p) => p.reteiva),
    columnaPesos("reteica", "Retención de ICA", (p) => p.reteica),
    columnaPesos("asumidas", "Asumidas", (p) => p.asumidas),
    columnaPesos("liquidaciones", "Retegarantías", (p) => p.liquidaciones),
    columnaPesos("anticipos", "Anticipos y/o descuentos", (p) => p.liqAnticiposDescuentos ?? anticiposOrigen(p)),
  ]

  // REF y Origen fijos a la izquierda en todas las pestañas.
  const base = [colItem, colOrigen, colSemana, colEmpresa, colFactura, colMetodo]
  const columnas: ColumnaExcel<Pago>[] = [
    ...(conSeleccion ? [colSeleccion] : []),
    ...(enPreparacion
      ? [...base, colDocumento, colSolicita, colComentarios, colSoporte]
      : enLiquidacion
        ? [...base, colDocumento, colSolicita, ...colsLiquidacion, colValorAPagar, colComentarios, colSoporte]
        : etapa === "liquidado" || enPse
          ? [...base, colCuenta, ...(enPse ? [colInfoPse] : []), colDocumento, ...colsLiquidacion, colValorAPagar, colComentarios, colSoporte]
          : etapa === "dispersado"
            ? [...base, colCuenta, colDocumento, ...colsLiquidacion, colValorAPagar, colComentarios, colSoporte, colDispersor]
          : [...base, colCuenta, colProyecto, colSolicita, colDocumento, colValorAPagar, colEtapa, colSoporte]),
  ]
  const camposTarjeta = columnas.map((c) => c.clave).filter((c) => !["sel", "item", "semana", "empresa", "tercero"].includes(c))
  // La tabla: los pagos y, debajo de cada reembolso de caja menor desplegado, sus gastos.
  const filasTabla = conFilasDeGastos(pagos ?? [], gastosCaja, desplegado)
  const filasGasto = filasTabla.filter(esFilaGasto)
  const filaGastoViendo = gastoViendo != null ? filasGasto[gastoViendo] : null
  // "Liquidar gastos" desde la ventana del reembolso: se despliegan sus gastos en la
  // tabla y se abre el primero en su ventana (como un pago, con Anterior / Siguiente).
  function abrirGastosDe(pagoId: string) {
    setIndiceViendo(null)
    setAlternados((s) => {
      const n = new Set(s)
      if (enLiquidacion) n.delete(pagoId)
      else n.add(pagoId)
      return n
    })
    const filas = conFilasDeGastos(pagos ?? [], gastosCaja, (id) => id === pagoId || desplegado(id)).filter(esFilaGasto)
    const i = filas.findIndex((f) => f.cajaMenorGasto?.pagoId === pagoId)
    setGastoViendo(i >= 0 ? i : null)
  }
  const padreGastoViendo = filaGastoViendo ? (pagos ?? []).find((p) => p.id === filaGastoViendo.cajaMenorGasto?.pagoId) ?? null : null
  const pagoOrigen = origenDe

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row con-filtros">
        <PanelFiltros
          apilarEnCelular
          cargando={cargando}
          onConsultar={handleConsultar}
          onLimpiar={limpiar}
          ayuda="Semana de pago: la que el pago recibe al aprobarlo (en Preparación se puede pasar a la siguiente o devolver a la anterior); por omisión, la actual. La REF se da al enviar a liquidar. Semana de creación: cuando se creó el pago; por omisión, todas. Las semanas valen en cada año elegido."
        >
          <FiltroSemanas
            id="aprobacion-pagos"
            titulo="Semana de pago"
            opcionesAnios={opcionesAnios}
            anios={anios}
            semanas={semanas}
            onAnios={setAnios}
            onSemanas={setSemanas}
          />
          <FiltroSemanas
            id="creacion-pagos"
            titulo="Semana de creación"
            opcionesAnios={opcionesAnios}
            anios={aniosCreacion}
            semanas={semanasCreacion}
            onAnios={setAniosCreacion}
            onSemanas={setSemanasCreacion}
          />

          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select value={estado} onValueChange={(v) => setEstado((v ?? "todos") as EstadoPago | "todos")}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todos">Todos</SelectItem>
                {ESTADOS_FILTRO.map((e) => (
                  <SelectItem key={e} value={e}>
                    {ETIQUETA_ESTADO_PAGO[e]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tercero-consolidado">Empresa que factura</Label>
            <Input
              id="tercero-consolidado"
              placeholder="Nombre o razón social"
              value={tercero}
              onChange={(e) => setTercero(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleConsultar()}
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox checked={soloConNovedad} onCheckedChange={(v) => setSoloConNovedad(v === true)} />
            Solo con novedad
          </label>
        </PanelFiltros>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* Etapas: una pestaña por etapa, con cuántos pagos tiene cada una. */}
          <div className="flex flex-wrap gap-1 border-b">
            {ETAPAS_CONSOLIDADO.map((e) => (
              <button
                key={e.clave}
                type="button"
                onClick={() => cambiarEtapa(e.clave)}
                className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${
                  etapa === e.clave ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {e.titulo}
                {conteo && (
                  <Badge variant="secondary" className={`min-h-5 px-1.5 text-xs ${e.clave === "observado" && conteo.observado > 0 ? "bg-red-100 text-red-700" : ""}`}>
                    {conteo[e.clave]}
                  </Badge>
                )}
              </button>
            ))}
          </div>

          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>
          )}
          {aviso && <div className="rounded-md border border-green-300 bg-green-50 px-4 py-2 text-sm text-green-800">{aviso}</div>}

          {alertas && alertas.fallos > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <p className="min-w-0 flex-1">
                <strong>{alertas.fallos}</strong> {alertas.fallos === 1 ? "orden aprobada no generó" : "órdenes aprobadas no generaron"} sus
                pagos.
              </p>
              {puedeGestionar && (
                <Button size="sm" disabled={reintentando} onClick={handleReintentar}>
                  {reintentando ? "Reintentando..." : "Reintentar"}
                </Button>
              )}
            </div>
          )}

          {/* Acciones de la etapa. */}
          {pagos !== null && (
            <div className="flex flex-wrap items-center gap-2">
              {etapa === "todos" && (
                <label className="mr-2 flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={mostrarAnulados}
                    onCheckedChange={(v) => {
                      const si = v === true
                      setMostrarAnulados(si)
                      if (ultimosFiltros) cargar({ ...ultimosFiltros, incluirAnulados: si || undefined }, 0)
                    }}
                  />
                  Mostrar anulados
                </label>
              )}
              {conSeleccion && seleccionables.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setSeleccion((s) => (s.size === seleccionables.length ? new Set() : new Set(seleccionables.map((p) => p.id))))
                  }
                >
                  {seleccion.size === seleccionables.length ? "Quitar selección" : "Elegir los de la página"}
                </Button>
              )}
              {enPreparacion && puedeGestionar && (
                <>
                  <Button size="sm" disabled={seleccion.size === 0 || ocupado !== null} onClick={enviarSeleccionados}>
                    {ocupado === "enviar" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
                    Enviar a liquidar{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!conteo?.preparacion || ocupado !== null} onClick={enviarFiltrados}>
                    {ocupado === "enviar_todos" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Enviar todos los filtrados{conteo ? ` (${conteo.preparacion})` : ""}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={seleccion.size === 0 || ocupado !== null}
                    onClick={() => moverSeleccionados(1)}
                    title="Pasa los pagos elegidos a la semana siguiente (no han recibido REF)"
                  >
                    {ocupado === "siguiente" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Pasar a la semana siguiente{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={seleccion.size === 0 || ocupado !== null}
                    onClick={() => moverSeleccionados(-1)}
                    title="Devuelve los pagos elegidos a la semana anterior (nunca antes de la actual)"
                  >
                    {ocupado === "anterior" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Devolver a la semana anterior{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={seleccion.size === 0 || ocupado !== null}
                    onClick={() => setCambiandoEmpresa((pagos ?? []).filter((p) => seleccion.has(p.id)))}
                    title="Cambia el grupo empresarial de los pagos elegidos, antes de enviarlos a liquidar"
                  >
                    Cambiar grupo empresarial{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                  </Button>
                </>
              )}
              {enLiquidacion && puedeGestionar && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={seleccion.size === 0 || ocupado !== null}
                  onClick={devolverSeleccionados}
                  title="Los enviados a liquidar u observados (no liquidados) vuelven a Preparación con su misma REF"
                >
                  {ocupado === "devolver" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Devolver a preparación{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                </Button>
              )}
              {enPse && puedePagarPse && (
                <Button size="sm" disabled={seleccion.size === 0 || ocupado !== null} onClick={abrirMarcarPse}>
                  {ocupado === "cuentas" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
                  Marcar como pagados{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                </Button>
              )}
              {(enLiquidados || enPse) && puedeDevolverLiquidado && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={seleccion.size === 0 || ocupado !== null}
                  onClick={devolverLiquidados}
                  title="Para corregir una liquidación: vuelve a Por liquidar con sus valores y su REF"
                >
                  {ocupado === "devolver_liq" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Devolver a Por liquidar{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                </Button>
              )}
              {enDispersados && puedePagarPse && seleccionables.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={seleccion.size === 0 || ocupado !== null}
                  onClick={pseNoSalio}
                  title="Pagos PSE marcados como pagados que no salieron: vuelven a la pestaña PSE"
                >
                  {ocupado === "no_salio" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  El pago PSE no salió{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                </Button>
              )}
              {enLiquidacion && puedeLiquidar && (
                <Button size="sm" disabled={seleccion.size === 0 || ocupado !== null} onClick={sinRetencionesSeleccionados}>
                  {ocupado === "sin" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Liquidar sin retenciones{seleccion.size > 0 ? ` (${seleccion.size})` : ""}
                </Button>
              )}
              <div className="ml-auto flex flex-wrap gap-2">
                {/* Descargar: Excel + soportes de lo que muestra la pestaña (todas las páginas). */}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={descarga !== null || ocupado !== null || pagos.length === 0}
                  onClick={descargarZip}
                  title="Descarga un ZIP con el Excel de esta pestaña (todas las páginas, con los filtros) y los soportes de cada pago"
                >
                  {descarga ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                  Descargar
                </Button>
              {/* Excel de liquidación: solo Contabilidad (liquidar_pagos) y solo en Por liquidar y
                  Observados (decisión del usuario, 2026-11-25). */}
              {enLiquidacion && puedeLiquidar && (
                <>
                  <Button size="sm" variant="outline" disabled={ocupado !== null} onClick={descargarExcel}>
                    {ocupado === "excel" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
                    Descargar Excel de liquidación
                  </Button>
                  <Button size="sm" variant="outline" disabled={ocupado !== null} onClick={() => archivoRef.current?.click()}>
                    {ocupado === "subir" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
                    Subir Excel liquidado
                  </Button>
                  <input
                    ref={archivoRef}
                    type="file"
                    accept=".xlsx"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      e.target.value = ""
                      if (f) subirExcel(f)
                    }}
                  />
                </>
              )}
              </div>
            </div>
          )}

          {descarga && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>
                {descarga.fase === "pagos"
                  ? `Leyendo los pagos… ${descarga.hechos > 0 ? descarga.hechos : ""}`
                  : descarga.fase === "soportes"
                    ? `Descargando soportes: ${descarga.hechos} de ${descarga.total}`
                    : "Armando el Excel…"}
              </span>
              {descarga.fase === "soportes" && descarga.total > 0 && (
                <div className="h-2 w-48 overflow-hidden rounded bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((descarga.hechos / descarga.total) * 100)}%` }} />
                </div>
              )}
              <span className="text-xs text-muted-foreground">No cierres ni recargues la página.</span>
              <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => cancelarDescargaRef.current?.abort()}>
                Cancelar
              </Button>
            </div>
          )}

          {pagos === null && !cargando ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              Elige los filtros que quieras y presiona Consultar para ver el consolidado.
            </div>
          ) : pagos === null ? (
            <div className="flex flex-1 items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando consolidado...
            </div>
          ) : pagos.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
              Ningún pago en esta etapa con los filtros.
            </div>
          ) : (
            <>
              <TablaExcel dosLineas
                // Todos: sin scroll de lado (decisión del usuario, 2026-11-25).
                ajustarAncho={etapa === "todos"}
                filas={filasTabla}
                columnas={columnas}
                claveFila={(p) => p.id}
                onDobleClickFila={(p) =>
                  p.cajaMenorGasto
                    ? setGastoViendo(filasGasto.findIndex((x) => x.id === p.id))
                    : setIndiceViendo(pagos.findIndex((x) => x.id === p.id))
                }
                tituloFila={AYUDA_DOBLE_CLIC}
                // Los anulados (no se pagan) van en gris; sin cuenta bancaria (y no
                // PSE), en rojo; los observados, en rojo suave.
                fondoFila={(p) =>
                  p.cajaMenorGasto
                    ? "bg-sky-50/70"
                    : p.estado === "anulado" || p.estado === "rechazado"
                    ? "bg-muted/60 text-muted-foreground"
                    : pagoSinCuenta(p)
                      ? "bg-red-100/80"
                      : p.liquidacionEstado === "observado"
                      ? "bg-red-50/70"
                      : undefined
                }
                tarjeta={{
                  titulo: (p) => p.terceroNombre ?? "Sin tercero",
                  subtitulo: (p) => `REF ${p.referencia ?? "—"}${p.semana != null ? ` · semana ${p.semana} de ${p.anio}` : ""} · ${p.empresaNombre ?? ""}`,
                  esquina: (p) => <EtiquetaEtapa pago={p} />,
                  campos: camposTarjeta,
                }}
              />
              <div className="flex flex-wrap justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  {pagos.some(pagoSinCuenta) && (
                    <>
                      <span className="mr-1 inline-block h-3 w-3 rounded-sm border border-red-300 bg-red-100 align-middle" /> Sin cuenta bancaria:
                      no pasa a liquidación hasta que tenga una.
                    </>
                  )}
                </span>
                <span>
                {plural(pagos.length, "pago", "pagos")} en esta página · Total{" "}
                <span className="font-medium text-foreground tabular-nums">{formatoMoneda(totalPagina)}</span>
                </span>
              </div>
            </>
          )}

          {pagos !== null && pagos.length > 0 && ultimosFiltros && (
            <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => cargar(ultimosFiltros, n, false)} />
          )}
        </div>
      </div>

      <VentanaGastoCajaMenor
        filas={filasGasto}
        indice={gastoViendo}
        padre={padreGastoViendo}
        puedeLiquidar={puedeLiquidar}
        onIndice={setGastoViendo}
        onCerrar={() => setGastoViendo(null)}
        onGuardado={(pagoId) => {
          // Se recargan los gastos de ese reembolso y el pago (puede quedar liquidado).
          gastosCajaMenorDePagos([pagoId])
            .then((g: Record<string, GastosDePago>) => setGastosCaja((x) => ({ ...x, ...g })))
            .catch(() => undefined)
          obtenerPagoConsolidado(pagoId)
            .then((p: Pago) => cambioDePago(p))
            .catch(() => undefined)
        }}
      />

      <VentanaPagoLiquidacion
        onLiquidarGastosCaja={(d) => abrirGastosDe(d.pago.id)}
        pagos={pagos ?? []}
        indice={indiceViendo}
        soportes={soportes}
        puedeGestionar={puedeGestionar}
        puedeLiquidar={puedeLiquidar}
        onIndice={setIndiceViendo}
        onCerrar={() => setIndiceViendo(null)}
        onCambio={cambioDePago}
        onHistorial={setHistorialDe}
        onTercero={setResolviendo}
        onEmpresa={(p) => setCambiandoEmpresa([p])}
        onOrigen={setOrigenDe}
      />

      <ResolverPagoDialogo
        pago={resolviendo}
        onCerrar={() => setResolviendo(null)}
        onResuelto={(p) => {
          setResolviendo(null)
          cambioDePago(p)
        }}
      />

      <CambiarEmpresaPagosDialog
        pagos={cambiandoEmpresa}
        onCerrar={() => setCambiandoEmpresa(null)}
        onHecho={(n, empresa) => {
          const ids = cambiandoEmpresa ?? []
          setCambiandoEmpresa(null)
          setAviso(`${plural(n, "pago pasó", "pagos pasaron")} a ${empresa}.`)
          // Desde la ventana del pago se refresca solo esa fila, para no perder el lugar.
          if (indiceViendo !== null && ids.length === 1) {
            obtenerPagoConsolidado(ids[0].id)
              .then((p: Pago) => cambioDePago(p))
              .catch(() => recargar())
          } else recargar()
        }}
      />

      <MarcarPagadosDialog
        pagos={
          marcarPse === null
            ? null
            : marcarPse.map((p) => ({
                id: p.id,
                valor: p.valorAPagar ?? p.valor,
                titulo: `${p.terceroNombre ?? "Sin tercero"}${p.referencia ? ` · REF ${p.referencia}` : ""}`,
              }))
        }
        cuentas={cuentasDebitar}
        ayuda={'Si el pago no salió, en Dispersados usa "El pago PSE no salió".'}
        onCerrar={() => setMarcarPse(null)}
        onHecho={(n) => {
          setMarcarPse(null)
          setAviso(`${plural(n, "pago PSE quedó pagado", "pagos PSE quedaron pagados")} con fecha de hoy. Están en Dispersados.`)
          recargar()
        }}
      />

      {/* El documento de donde sale el pago: la OC, el acta o la requisición administrativa. */}
      <DetalleOrigenPago
        pago={pagoOrigen}
        acciones={null}
        camposPago={pagoOrigen ? camposDesdeColumnas(columnas, pagoOrigen, ["sel", "soporte"]) : []}
        onCerrar={() => setOrigenDe(null)}
      />

      <HistorialDialog
        abierto={historialDe !== null}
        tipo="pago"
        id={historialDe?.id ?? null}
        titulo={`Historial del pago${historialDe?.referencia ? ` · REF ${historialDe.referencia}` : ""}`}
        onCerrar={() => setHistorialDe(null)}
      />

      <Dialog open={reporte !== null} onOpenChange={(a) => !a && setReporte(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Excel de liquidación subido</DialogTitle>
          </DialogHeader>
          {reporte && (
            <div className="space-y-3 text-sm">
              <ul className="space-y-1">
                <li>
                  <strong>{reporte.liquidados}</strong> liquidados
                </li>
                {reporte.gastosLiquidados > 0 && (
                  <li>
                    <strong>{reporte.gastosLiquidados}</strong> gastos de caja menor guardados
                    {reporte.reembolsosLiquidados > 0 ? ` (${reporte.reembolsosLiquidados} reembolso(s) quedaron liquidados con la suma)` : ""}
                  </li>
                )}
                <li>
                  <strong>{reporte.observados}</strong> observados (con comentario para Financiera)
                </li>
                <li>
                  <strong>{reporte.sinCambios}</strong> sin cambios
                </li>
                <li>
                  <strong>{reporte.sinTocar}</strong> sin llenar (siguen por liquidar)
                </li>
                <li className={reporte.errores.length > 0 ? "text-destructive" : ""}>
                  <strong>{reporte.errores.length}</strong> con error (no se guardaron)
                </li>
              </ul>
              {reporte.errores.length > 0 && (
                <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2">
                  {reporte.errores.map((e, i) => (
                    <p key={i}>
                      {e.fila != null ? `Fila ${e.fila}` : "Fila"}
                      {e.item ? ` (REF ${e.item})` : ""}: {e.mensaje}
                    </p>
                  ))}
                </div>
              )}
              {reporte.avisos.length > 0 && (
                <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
                  <p className="font-medium">Se guardaron, pero revísalos:</p>
                  {reporte.avisos.map((e, i) => (
                    <p key={i}>
                      Fila {e.fila}
                      {e.item ? ` (REF ${e.item})` : ""}: {e.mensaje}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setReporte(null)}>Listo</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Elegir el tercero y la cuenta de un pago (cuando no se resolvieron solos).
function ResolverPagoDialogo({
  pago,
  onCerrar,
  onResuelto,
}: {
  pago: Pago | null
  onCerrar: () => void
  onResuelto: (p: Pago) => void
}) {
  return (
    <Dialog open={pago !== null} onOpenChange={(abierto) => !abierto && onCerrar()}>
      <DialogContent>
        {pago && <ContenidoResolver key={pago.id} pago={pago} onCerrar={onCerrar} onResuelto={onResuelto} />}
      </DialogContent>
    </Dialog>
  )
}

function ContenidoResolver({
  pago,
  onCerrar,
  onResuelto,
}: {
  pago: Pago
  onCerrar: () => void
  onResuelto: (p: Pago) => void
}) {
  const [tercero, setTercero] = useState<OpcionBuscador | null>(
    pago.terceroId && pago.terceroNombre ? { id: pago.terceroId, etiqueta: pago.terceroNombre } : null
  )
  // Cuentas con el tercero al que corresponden: las de otro tercero no se
  // muestran y mientras no lleguen las del elegido se están cargando.
  const [cargaCuentas, setCargaCuentas] = useState<{ terceroId: string; cuentas: CuentaOpcion[] } | null>(null)
  const cuentas = tercero && cargaCuentas?.terceroId === tercero.id ? cargaCuentas.cuentas : []
  const cargandoCuentas = tercero !== null && cargaCuentas?.terceroId !== tercero.id
  const [cuentaId, setCuentaId] = useState(pago.cuentaId ?? "")
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!tercero) return
    let vigente = true
    cuentasDeTercero(tercero.id)
      .then((c: CuentaOpcion[]) => {
        if (!vigente) return
        setCargaCuentas({ terceroId: tercero.id, cuentas: c })
        // Si el tercero tiene una sola cuenta verificada se propone sola.
        const activas = c.filter((x) => x.estado === "ACTIVO")
        setCuentaId((previa) => (c.some((x) => x.id === previa) ? previa : activas.length === 1 ? activas[0].id : ""))
      })
      .catch((e) => {
        if (!vigente) return
        setError(e instanceof Error ? e.message : "No se pudieron cargar las cuentas.")
        setCargaCuentas({ terceroId: tercero.id, cuentas: [] })
      })
    return () => {
      vigente = false
    }
  }, [tercero])

  async function guardar() {
    if (!tercero) return
    setGuardando(true)
    setError(null)
    try {
      onResuelto(await asignarTerceroPago(pago.id, tercero.id, cuentaId || null))
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Tercero y cuenta del pago {pago.referencia ? `· REF ${pago.referencia}` : ""}</DialogTitle>
      </DialogHeader>
      <p className="text-sm text-muted-foreground">
        {pago.concepto} · {formatoMoneda(pago.valor)}
      </p>
      {pago.novedad && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">{pago.novedad}</p>
      )}
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>
      )}

      <div className="space-y-1.5">
        <Label>Tercero</Label>
        <BuscadorAsync
          placeholder="Buscar por nombre o documento"
          valorSeleccionado={tercero}
          onSeleccionar={(o) => {
            setTercero(o)
            setCuentaId("")
          }}
          buscar={buscarTercerosAdaptado}
        />
      </div>

      <div className="space-y-1.5">
        <Label>Cuenta bancaria</Label>
        <Select value={cuentaId} onValueChange={(v) => setCuentaId(v ?? "")} disabled={!tercero || cargandoCuentas}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={cargandoCuentas ? "Cargando..." : "Escoge la cuenta"} />
          </SelectTrigger>
          <SelectContent>
            {cuentas.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.texto}
                {c.estado === "PENDIENTE" ? " (sin verificar)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {tercero && !cargandoCuentas && cuentas.length === 0 && (
          <p className="text-xs text-amber-700">
            Este tercero no tiene cuentas bancarias: agrégala en A&F → Terceros.
          </p>
        )}
      </div>

      <DialogFooter>
        <Button variant="outline" disabled={guardando} onClick={onCerrar}>
          Cancelar
        </Button>
        <Button disabled={!tercero || guardando} onClick={guardar}>
          {guardando ? "Guardando..." : "Guardar"}
        </Button>
      </DialogFooter>
    </>
  )
}
