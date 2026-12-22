"use client"

import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, FileText, History, Loader2, Paperclip, Send, Undo2, Wrench } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { pedirTexto } from "@/components/ui/confirmar"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { esFormula, leerNumeroOFormula } from "@/lib/formula-numero"
import { RutTercero } from "@/components/rut-tercero"
import { formatearFechaHora } from "@/lib/fechas"
import {
  anticiposOrigen,
  cuadreLiquidacion,
  etiquetaEtapa,
  formatoMoneda,
  puedeIrALiquidacion,
  rutaComprobantePago,
  rutaSoporteDispersor,
  rutaSoportePago,
  textoVerSoporte,
  type ComentarioPago,
  type FilaLiquidacion,
  type Pago,
  type SoportePago,
  type TipoComentarioPago,
} from "@/lib/pagos"
import {
  comentarPago,
  devolverPagosAPorLiquidar,
  enviarPagosALiquidar,
  liquidarPagos,
  listarComentariosPago,
  obtenerPagoConsolidado,
} from "@/app/(app)/ayf/consolidado/actions"
import { generarSoportesPagoManual } from "@/app/(app)/ayf/realizar-pagos/actions"
import { legalizacionDeCuadro } from "@/app/(app)/ayf/cajas-menores/actions"

// ---------------------------------------------------------------------------
// Doble clic en un pago del Consolidado: todo lo del pago en una ventana, para
// trabajar sin salir de la lista (Anterior / Siguiente): sus datos, el
// soporte, la liquidación (Contabilidad), los comentarios con Financiera y los
// botones de la fila (historial, tercero y cuenta, documento de origen).
// ---------------------------------------------------------------------------

const CAMPOS = [
  { clave: "base", titulo: "Base" },
  { clave: "iva", titulo: "IVA" },
  { clave: "retefuente", titulo: "Retefuente" },
  { clave: "reteiva", titulo: "Retención de IVA" },
  { clave: "reteica", titulo: "Retención de ICA" },
  { clave: "asumidas", titulo: "Asumidas" },
  { clave: "liquidaciones", titulo: "Retegarantías" },
  { clave: "anticiposDescuentos", titulo: "Anticipos y/o descuentos" },
  { clave: "valorAPagar", titulo: "Valor a pagar" },
] as const
type ClaveCampo = (typeof CAMPOS)[number]["clave"]

const aTexto = (n: number | null) => (n == null ? "" : String(n).replace(".", ","))

function formularioDe(p: Pago): Record<ClaveCampo, string> {
  return {
    base: aTexto(p.liqBase ?? p.baseGravable),
    iva: aTexto(p.liqIva ?? p.iva),
    retefuente: aTexto(p.retefuente),
    reteiva: aTexto(p.reteiva),
    reteica: aTexto(p.reteica),
    asumidas: aTexto(p.asumidas),
    liquidaciones: aTexto(p.liquidaciones),
    anticiposDescuentos: aTexto(p.liqAnticiposDescuentos ?? anticiposOrigen(p)),
    valorAPagar: aTexto(p.valorAPagar),
  }
}

const CLASE_ETAPA: Record<string, string> = {
  "En preparación": "border-gray-300 bg-gray-50 text-gray-600",
  "Por liquidar": "border-amber-300 bg-amber-50 text-amber-700",
  Observado: "border-red-300 bg-red-50 text-red-700",
  Liquidado: "border-green-300 bg-green-50 text-green-700",
}

export function EtiquetaEtapa({ pago }: { pago: Pick<Pago, "estado" | "liquidacionEstado"> }) {
  const t = etiquetaEtapa(pago)
  return (
    <Badge variant="outline" className={`min-h-6 px-3 text-xs ${CLASE_ETAPA[t] ?? "border-gray-300 bg-gray-50 text-gray-600"}`}>
      {t}
    </Badge>
  )
}

export function VentanaPagoLiquidacion({
  pagos,
  indice,
  soportes,
  puedeGestionar,
  puedeLiquidar,
  onIndice,
  onCerrar,
  onCambio,
  onHistorial,
  onTercero,
  onEmpresa,
  onOrigen,
  onLiquidarGastosCaja,
}: {
  pagos: Pago[]
  indice: number | null
  soportes: Record<string, SoportePago>
  puedeGestionar: boolean
  puedeLiquidar: boolean
  onIndice: (i: number) => void
  onCerrar: () => void
  onCambio: (p: Pago) => void
  onHistorial: (p: Pago) => void
  onTercero: (p: Pago) => void
  onEmpresa: (p: Pago) => void
  onOrigen: (p: Pago) => void
  // Reembolso de caja menor: cierra esta ventana y abre el primer gasto en su
  // ventana (como un pago), con sus filas desplegadas en la tabla.
  onLiquidarGastosCaja: (d: { pago: Pago; legalizacionId: string; editable: boolean }) => void
}) {
  const pago = indice != null ? pagos[indice] ?? null : null
  return (
    <Dialog open={pago !== null} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-4xl overflow-y-auto sm:max-w-4xl">
        {pago && indice != null && (
          <Contenido
            key={`${pago.id}-${pago.liquidacionEstado}-${pago.valorAPagar}`}
            pago={pago}
            soporte={soportes[pago.id] ?? null}
            puedeGestionar={puedeGestionar}
            puedeLiquidar={puedeLiquidar}
            anterior={indice > 0 ? () => onIndice(indice - 1) : null}
            siguiente={indice < pagos.length - 1 ? () => onIndice(indice + 1) : null}
            posicion={`${indice + 1} de ${pagos.length}`}
            onCambio={onCambio}
            onHistorial={() => onHistorial(pago)}
            onTercero={() => onTercero(pago)}
            onEmpresa={() => onEmpresa(pago)}
            onOrigen={() => onOrigen(pago)}
            onLiquidarGastosCaja={onLiquidarGastosCaja}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Dato({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{titulo}</div>
      <div className="truncate text-sm">{children}</div>
    </div>
  )
}

function Contenido({
  pago,
  soporte,
  puedeGestionar,
  puedeLiquidar,
  anterior,
  siguiente,
  posicion,
  onCambio,
  onHistorial,
  onTercero,
  onEmpresa,
  onOrigen,
  onLiquidarGastosCaja,
}: {
  pago: Pago
  soporte: SoportePago | null
  puedeGestionar: boolean
  puedeLiquidar: boolean
  anterior: (() => void) | null
  siguiente: (() => void) | null
  posicion: string
  onCambio: (p: Pago) => void
  onHistorial: () => void
  onTercero: () => void
  onEmpresa: () => void
  onOrigen: () => void
  onLiquidarGastosCaja: (d: { pago: Pago; legalizacionId: string; editable: boolean }) => void
}) {
  const [form, setForm] = useState<Record<ClaveCampo, string>>(() => formularioDe(pago))
  const [comentarios, setComentarios] = useState<ComentarioPago[] | null>(null)
  const [nuevo, setNuevo] = useState("")
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  // Reembolso de caja menor (20270101007600): se liquida gasto por gasto, no aquí.
  const [cajaMenor, setCajaMenor] = useState<{ cuadro: string; legalizacion: string | null } | null>(null)

  useEffect(() => {
    const cuadro = pago.requisicionAdminId
    if (!cuadro) return
    let vigente = true
    legalizacionDeCuadro(cuadro)
      .then((id: string | null) => vigente && setCajaMenor({ cuadro, legalizacion: id }))
      .catch(() => vigente && setCajaMenor({ cuadro, legalizacion: null }))
    return () => {
      vigente = false
    }
  }, [pago.requisicionAdminId])

  useEffect(() => {
    let vigente = true
    listarComentariosPago(pago.id)
      .then((c: ComentarioPago[]) => vigente && setComentarios(c))
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudieron cargar los comentarios."))
    return () => {
      vigente = false
    }
  }, [pago.id])

  const aprobado = pago.estado === "aprobado"
  const enLiquidacion = aprobado && pago.liquidacionEstado != null
  // Ya liquidado: sus valores no se cambian ni se observa (20270101000500).
  const liquidado = pago.liquidacionEstado === "liquidado"
  const legalizacionCaja = cajaMenor && cajaMenor.cuadro === pago.requisicionAdminId ? cajaMenor.legalizacion : null
  // Ya dispersado o pagado: la liquidación se sigue viendo, solo para consulta.
  const dispersado = pago.estado === "dispersado"
  const verLiquidacion = enLiquidacion || (dispersado && pago.liquidacionEstado != null)
  const puedeLiquidarAqui = puedeLiquidar && enLiquidacion && !liquidado
  // El de caja menor no se escribe aquí: sus valores son la suma de los gastos.
  const editable = puedeLiquidarAqui && !legalizacionCaja
  const documento = pago.valorDocumento ?? pago.valor
  const numeros = Object.fromEntries(CAMPOS.map((c) => [c.clave, form[c.clave].trim() === "" ? null : leerNumeroOFormula(form[c.clave])])) as Record<
    ClaveCampo,
    number | null
  >
  const cuadre = cuadreLiquidacion(documento, numeros)

  async function refrescar() {
    const p = await obtenerPagoConsolidado(pago.id)
    onCambio(p)
    return p
  }

  async function correr(etiqueta: string, paso: () => Promise<string | null>, luegoSiguiente = false) {
    setOcupado(etiqueta)
    setError(null)
    setAviso(null)
    try {
      const mensaje = await paso()
      if (mensaje) setAviso(mensaje)
      if (luegoSiguiente && siguiente) siguiente()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.")
    } finally {
      setOcupado(null)
    }
  }

  function fila(sinRetenciones: boolean): FilaLiquidacion {
    for (const c of CAMPOS) {
      const v = numeros[c.clave]
      if (form[c.clave].trim() !== "" && (v == null || v < 0)) throw new Error(`"${c.titulo}" tiene que ser un número mayor o igual a cero.`)
    }
    return {
      pagoId: pago.id,
      base: numeros.base,
      iva: numeros.iva,
      retefuente: numeros.retefuente,
      reteiva: numeros.reteiva,
      reteica: numeros.reteica,
      asumidas: numeros.asumidas,
      liquidaciones: numeros.liquidaciones,
      anticiposDescuentos: numeros.anticiposDescuentos,
      valorAPagar: numeros.valorAPagar,
      sinRetenciones,
      comentario: null,
    }
  }

  async function liquidar(sinRetenciones: boolean, luegoSiguiente: boolean) {
    await correr(
      sinRetenciones ? "sin" : "liquidar",
      async () => {
        const f = fila(sinRetenciones)
        if (!sinRetenciones && f.valorAPagar == null) throw new Error("Escribe el valor a pagar (o usa Liquidar sin retenciones).")
        const [r] = await liquidarPagos([f])
        if (r?.resultado === "error") throw new Error(r.mensaje ?? "No se pudo liquidar.")
        await refrescar()
        return r?.resultado === "sin_cambios" ? "No había cambios." : null
      },
      luegoSiguiente
    )
  }

  async function devolverAPorLiquidar() {
    const motivo = await pedirTexto(
      "El pago vuelve a Por liquidar con sus valores (quedan de borrador) y su REF, para que Contabilidad lo corrija.",
      { titulo: "Devolver a Por liquidar", etiqueta: "¿Qué hay que corregir?", boton: "Devolver", minimo: 3 }
    )
    if (motivo === null) return
    await correr("devolver", async () => {
      const n = await devolverPagosAPorLiquidar([pago.id], motivo.trim())
      if (n === 0) throw new Error("No se pudo devolver: puede que ya se haya dispersado o pagado.")
      await refrescar()
      setComentarios(await listarComentariosPago(pago.id))
      return "Devuelto a Por liquidar."
    })
  }

  async function comentar(tipo: TipoComentarioPago) {
    await correr(tipo, async () => {
      if (!nuevo.trim()) throw new Error("Escribe el comentario.")
      await comentarPago(pago.id, nuevo, tipo)
      setNuevo("")
      setComentarios(await listarComentariosPago(pago.id))
      await refrescar()
      return null
    })
  }

  return (
    <>
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <DialogTitle className="mr-auto">
            {pago.referencia ? `REF ${pago.referencia}` : "Pago"}
            {pago.semana != null ? ` · semana ${pago.semana} de ${pago.anio}` : ""}
          </DialogTitle>
          <EtiquetaEtapa pago={pago} />
          <span className="text-xs text-muted-foreground">{posicion}</span>
          <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={!anterior || ocupado !== null} onClick={() => anterior?.()} aria-label="Pago anterior">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={!siguiente || ocupado !== null} onClick={() => siguiente?.()} aria-label="Pago siguiente">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <DialogDescription className="truncate">{pago.concepto}</DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-3 rounded-md border p-3 sm:grid-cols-4">
        <Dato titulo="Grupo empresarial">
          <span title={pago.empresaNombre ?? undefined}>{pago.empresaNombre ?? "—"}</span>
          {puedeGestionar && aprobado && pago.liquidacionEstado == null && (
            <Button size="sm" variant="outline" className="mt-1 flex h-7 px-2" disabled={ocupado !== null} onClick={onEmpresa}>
              Cambiar
            </Button>
          )}
        </Dato>
        <Dato titulo="Empresa que factura">
          {pago.terceroNombre ?? "Sin tercero"}
          {pago.terceroDocumento && <span className="block text-xs text-muted-foreground">{pago.terceroDocumento}</span>}
          {/* RUT de quien factura: en Preparación Financiera lo sube si falta. */}
          {pago.terceroId && (
            <div className="mt-1">
              <RutTercero
                key={pago.terceroId}
                terceroId={pago.terceroId}
                nombreArchivo={pago.terceroRut}
                puedeSubir={puedeGestionar && aprobado && pago.liquidacionEstado == null}
                onCambio={() => void refrescar()}
              />
            </div>
          )}
        </Dato>
        <Dato titulo="Solicitante">{pago.solicitadoPorNombre ?? "—"}</Dato>
        <Dato titulo="Origen">{pago.origen || "—"}</Dato>
        <Dato titulo="Valor documento">{formatoMoneda(documento)}</Dato>
        <Dato titulo="Base / IVA (del documento)">
          {pago.baseGravable != null ? formatoMoneda(pago.baseGravable) : "—"} / {pago.iva != null ? formatoMoneda(pago.iva) : "—"}
        </Dato>
        <Dato titulo="Anticipos y descuentos del origen">{formatoMoneda(anticiposOrigen(pago))}</Dato>
        <Dato titulo="Valor del pago">{formatoMoneda(pago.valor)}</Dato>
        <div className="col-span-2 min-w-0 sm:col-span-4">
          <div className="text-xs text-muted-foreground">Cuenta</div>
          <div className="text-sm">
            {pago.cuentaTexto ? (
              <>
                {pago.cuentaTitular && <span className="font-medium">Titular: {pago.cuentaTitular} · </span>}
                <span className={pago.cuentaVerificada ? "" : "text-amber-700"}>
                  {pago.cuentaTexto}
                  {pago.cuentaVerificada ? "" : " (sin verificar)"}
                </span>
                {pago.titularManual && (
                  <span className="mt-1 block rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
                    Titular escrito a mano: verifica la cuenta contra la certificación bancaria (Terceros › Cuentas por verificar).
                    No pasa a liquidar hasta que esté verificada.
                  </span>
                )}
              </>
            ) : (
              <span className={aprobado && pago.liquidacionEstado == null && !puedeIrALiquidacion(pago) ? "text-red-700" : "text-muted-foreground"}>
                Sin cuenta
                {aprobado && pago.liquidacionEstado == null && !puedeIrALiquidacion(pago) ? ": no pasa a liquidación hasta que tenga una." : ""}
              </span>
            )}
          </div>
          {pago.novedad && <p className="mt-1 text-xs text-amber-700">{pago.novedad}</p>}
          {pago.pagoObservaciones && (
            <div className="mt-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              <div className="text-xs font-medium">{pago.metodoPago === "pse" ? "Información para pagar por PSE" : "Observaciones del pago"}</div>
              <p className="whitespace-pre-line break-words">{pago.pagoObservaciones}</p>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {soporte ? (
          <a href={rutaSoportePago(pago.id)} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "outline" })} title={soporte.nombre}>
            <Paperclip className="mr-1.5 h-4 w-4" /> {textoVerSoporte(soporte)}
          </a>
        ) : (
          <span className="self-center text-sm text-muted-foreground">Sin soporte</span>
        )}
        {/* Dispersado: el soporte individual de su dispersor (el del intento vigente). */}
        {pago.estado === "dispersado" && (!pago.pagadoOtroMedio || pago.soportePagoManual || pago.comprobanteOtroMedio) && (
          <a
            href={rutaSoporteDispersor(pago.id)}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            <FileText className="mr-1.5 h-4 w-4" />{" "}
            {!pago.pagadoOtroMedio ? "Soporte del dispersor" : pago.soportePagoManual ? "Soporte del pago" : "Comprobante del pago"}
          </a>
        )}
        {pago.estado === "dispersado" && pago.pagadoOtroMedio && pago.soportePagoManual && pago.comprobanteOtroMedio && (
          <a href={rutaComprobantePago(pago.id)} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "outline" })}>
            <Paperclip className="mr-1.5 h-4 w-4" /> Comprobante
          </a>
        )}
        {pago.estado === "dispersado" && pago.pagadoOtroMedio && !pago.soportePagoManual && puedeGestionar && (
          <Button
            size="sm"
            variant="outline"
            disabled={ocupado !== null}
            onClick={() =>
              correr("soporte", async () => {
                const n = await generarSoportesPagoManual([pago.id])
                await refrescar()
                if (n === 0) throw new Error("No se pudo generar el soporte (revisa que tengas permiso para pagar este pago).")
                return null
              })
            }
          >
            {ocupado === "soporte" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />} Generar soporte
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onOrigen}>
          <FileText className="mr-1.5 h-4 w-4" /> Ver {pago.ordenCompraId ? "orden de compra" : pago.actaId ? "acta" : "documento"}
        </Button>
        <Button size="sm" variant="outline" onClick={onHistorial}>
          <History className="mr-1.5 h-4 w-4" /> Historial
        </Button>
        {puedeGestionar && aprobado && (
          <Button size="sm" variant="outline" onClick={onTercero}>
            <Wrench className="mr-1.5 h-4 w-4" /> Tercero y cuenta
          </Button>
        )}
        {puedeGestionar && aprobado && pago.liquidacionEstado == null && (
          <Button
            size="sm"
            className="ml-auto"
            disabled={ocupado !== null || !puedeIrALiquidacion(pago) || (Boolean(pago.sincoFilaId) && (!soporte || !pago.terceroRut))}
            title={
              !puedeIrALiquidacion(pago)
                ? "Sin cuenta bancaria no pasa a liquidación: asígnala con Tercero y cuenta."
                : pago.sincoFilaId && !soporte
                  ? "Falta el soporte del cuadro de SINCO: lo adjuntan en Cuadros de SINCO."
                  : pago.sincoFilaId && !pago.terceroRut
                    ? "Falta el RUT de quien factura: súbelo arriba, junto al tercero."
                    : undefined
            }
            onClick={() =>
              correr(
                "enviar",
                async () => {
                  const r = await enviarPagosALiquidar([pago.id])
                  await refrescar()
                  if (r.sinCuenta > 0) throw new Error("Sin cuenta bancaria no pasa a liquidación: asígnala con Tercero y cuenta.")
                  if (r.sinSoporte > 0) throw new Error("Falta el soporte del cuadro de SINCO: no pasa a liquidación.")
                  if (r.sinRut > 0) throw new Error("Falta el RUT de quien factura: no pasa a liquidación.")
                  if (r.sinVerificar > 0)
                    throw new Error("Titular escrito a mano: verifica primero su cuenta contra la certificación bancaria (Terceros › Cuentas por verificar).")
                  return null
                },
                true
              )
            }
          >
            {ocupado === "enviar" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
            Enviar a liquidar
          </Button>
        )}
      </div>

      {error && <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
      {aviso && <div className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{aviso}</div>}

      {verLiquidacion && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium">Liquidación</h3>
            {!legalizacionCaja && (
            <span className="text-xs text-muted-foreground">
              Esperado según los descuentos: <span className="tabular-nums">{formatoMoneda(cuadre.esperado)}</span>
              {cuadre.diferencia != null && Math.abs(cuadre.diferencia) >= 1 && (
                <span className="ml-2 font-medium text-red-700">No cuadra por {formatoMoneda(cuadre.diferencia)}</span>
              )}
            </span>
            )}
          </div>
          {!legalizacionCaja && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {CAMPOS.map((c) => (
              <label key={c.clave} className="min-w-0 space-y-1">
                <span className="text-xs text-muted-foreground">{c.titulo}</span>
                <Input
                  inputMode="text"
                  title="Puedes escribir una fórmula, como en Excel: =1.000.000*4% o 250000+19000"
                  className={`tabular-nums ${c.clave === "valorAPagar" ? "font-medium" : ""}`}
                  value={form[c.clave]}
                  disabled={!editable || ocupado !== null}
                  onChange={(e) => setForm((f) => ({ ...f, [c.clave]: e.target.value }))}
                  onBlur={() => {
                    // La fórmula se resuelve al salir del campo; si no se entiende, se deja para que la corrijan.
                    const v = form[c.clave]
                    if (!esFormula(v)) return
                    const n = leerNumeroOFormula(v)
                    if (n != null) setForm((f) => ({ ...f, [c.clave]: aTexto(n) }))
                  }}
                  onKeyDown={(e) => e.key === "Enter" && editable && liquidar(false, true)}
                />
              </label>
            ))}
          </div>
          )}
          {legalizacionCaja && (
            // Reembolso de caja menor: no se escriben valores aquí (son la suma de los gastos).
            <div className="space-y-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-3 text-sm text-blue-900">
              <p>
                Reembolso de caja menor: se liquida gasto por gasto. Cuando estén todos, este pago queda liquidado con la suma y
                Financiera lo dispersa como un solo pago.
              </p>
              {liquidado && pago.valorAPagar != null && (
                <p>
                  Valor a pagar del reembolso: <span className="font-semibold tabular-nums">{formatoMoneda(pago.valorAPagar)}</span>
                  {" · "}Retenciones:{" "}
                  <span className="tabular-nums">
                    {formatoMoneda((pago.retefuente ?? 0) + (pago.reteiva ?? 0) + (pago.reteica ?? 0))}
                  </span>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <a
                  href={rutaSoportePago(pago.id)}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ size: "sm", variant: "outline", className: "gap-1.5 bg-white" })}
                >
                  <Paperclip className="h-4 w-4" /> Ver soporte
                </a>
                <Button
                  size="sm"
                  variant={puedeLiquidarAqui ? "default" : "outline"}
                  className={puedeLiquidarAqui ? "" : "bg-white"}
                  disabled={ocupado !== null}
                  onClick={() => onLiquidarGastosCaja({ pago, legalizacionId: legalizacionCaja, editable: puedeLiquidarAqui })}
                >
                  {puedeLiquidarAqui ? "Liquidar gastos" : "Ver liquidación por gasto"}
                </Button>
              </div>
            </div>
          )}
          {liquidado && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {dispersado
                  ? "Ya se pagó: la liquidación es solo de consulta."
                  : "Liquidado: los valores se ven pero no se cambian. Para corregirlos, devuélvelo a Por liquidar."}
              </p>
              {!dispersado && (puedeLiquidar || puedeGestionar) && (
                <Button size="sm" variant="outline" disabled={ocupado !== null} onClick={devolverAPorLiquidar}>
                  {ocupado === "devolver" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1.5 h-4 w-4" />}
                  Devolver a Por liquidar
                </Button>
              )}
            </div>
          )}
          {editable && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" disabled={ocupado !== null} onClick={() => liquidar(true, true)}>
                {ocupado === "sin" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Liquidar sin retenciones
              </Button>
              <Button size="sm" variant="outline" disabled={ocupado !== null} onClick={() => liquidar(false, false)}>
                Guardar liquidación
              </Button>
              <Button size="sm" disabled={ocupado !== null || !siguiente} onClick={() => liquidar(false, true)}>
                {ocupado === "liquidar" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Guardar y siguiente
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2 rounded-md border p-3">
        <h3 className="text-sm font-medium">Comentarios</h3>
        {comentarios === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
          </p>
        ) : comentarios.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin comentarios.</p>
        ) : (
          <ul className="max-h-56 space-y-2 overflow-y-auto">
            {comentarios.map((c) => (
              <li key={c.id} className={`rounded-md px-3 py-2 text-sm ${c.tipo === "observacion" ? "bg-red-50" : c.tipo === "respuesta" ? "bg-blue-50" : "bg-muted/50"}`}>
                <div className="text-xs text-muted-foreground">
                  {c.autor ?? "—"} · {formatearFechaHora(c.creadoEn)}
                  {c.tipo === "observacion" ? " · Observación" : c.tipo === "respuesta" ? " · Devuelto a Contabilidad" : ""}
                </div>
                <div className="whitespace-pre-wrap">{c.texto}</div>
              </li>
            ))}
          </ul>
        )}
        {(puedeLiquidar || puedeGestionar) && aprobado && (
          <>
            <Textarea rows={2} value={nuevo} placeholder="Escribe un comentario…" onChange={(e) => setNuevo(e.target.value)} disabled={ocupado !== null} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" disabled={ocupado !== null || !nuevo.trim()} onClick={() => comentar("comentario")}>
                Solo comentar
              </Button>
              {editable && (
                <Button size="sm" variant="outline" className="text-red-700" disabled={ocupado !== null || !nuevo.trim()} onClick={() => comentar("observacion")}>
                  Observar (a Financiera)
                </Button>
              )}
              {puedeGestionar && pago.liquidacionEstado === "observado" && (
                <Button size="sm" disabled={ocupado !== null || !nuevo.trim()} onClick={() => comentar("respuesta")}>
                  Responder y devolver a Contabilidad
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </>
  )
}
