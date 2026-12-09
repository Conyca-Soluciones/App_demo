"use client"

import { useEffect, useState } from "react"
import { TituloPestana } from "@/components/titulo-pestana"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { BadgeCompraRequisicion, BadgeEstadoRequisicion, BadgeExtraordinaria } from "@/components/badge-requisicion"
import { HistorialTimeline } from "@/components/historial-timeline"
import { AnexosRequisicion } from "@/components/anexos-requisicion"
import { SolicitudInsumoDialog } from "@/components/dialogue-nuevo-pedido"
import { SolicitudExtraordinariaDialog } from "@/components/solicitud-extraordinaria-dialog"
import { createClient } from "@/lib/supabase/client"
import { formatearFechaHora, formatearFechaSinHora } from "@/lib/fechas"
import { useProyectoActual } from "@/components/proyecto-provider"
import { seleccionarProyecto } from "@/app/(app)/inicio/actions"
import {
  puedeVerPresupuestos,
  obtenerRequisicion,
  cancelarRequisicion,
  cargarRequisicionParaEditar,
  cargarExtraordinariaParaCorregir,
  type EdicionRequisicion,
  type ExtraordinariaParaCorregir,
  type RequisicionDetalle,
} from "@/app/(app)/almacen/actions"

// Fecha sin hora o marca de tiempo: dd/mm/aaaa en hora de Colombia (lib/fechas).
const formatoFecha = (iso: string) => formatearFechaSinHora(iso)

// onCerrar: si se pasa, la vista va dentro de un diálogo (se cierra con su X) y no
// muestra el botón Volver; sin él es la página completa.
export function RequisicionDetalleView({
  requisicionId,
  onCerrar,
}: {
  requisicionId: string
  onCerrar?: () => void
}) {
  const router = useRouter()
  const [req, setReq] = useState<RequisicionDetalle | null>(null)
  const [usuarioId, setUsuarioId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [procesando, setProcesando] = useState(false)
  // Se cambia al recargar para que el historial vuelva a pedirse.
  const [version, setVersion] = useState(0)

  const [cancelando, setCancelando] = useState(false)
  const [motivo, setMotivo] = useState("")
  const [edicion, setEdicion] = useState<EdicionRequisicion | null>(null)
  const [editando, setEditando] = useState(false)
  // Extraordinaria devuelta por Gerencia: se corrige y se reenvía (20270101010500).
  const [correccion, setCorreccion] = useState<ExtraordinariaParaCorregir | null>(null)
  const { proyecto } = useProyectoActual()
  const [verPresupuesto, setVerPresupuesto] = useState(false)

  function cargar() {
    obtenerRequisicion(requisicionId)
      .then((r: RequisicionDetalle) => {
        setReq(r)
        setVersion((v) => v + 1)
        setError(null)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudo cargar la requisición."))
  }

  useEffect(() => {
    cargar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requisicionId])

  useEffect(() => {
    puedeVerPresupuestos()
      .then(setVerPresupuesto)
      .catch(() => {})
  }, [])

  // Abre Elaboración de presupuestos con el ítem resaltado (?item=<código>: se
  // busca por código en la versión vigente, porque la requisición puede ser de
  // una versión anterior). Si la requisición es de otro proyecto, antes se
  // cambia el proyecto actual (igual que Mis pendientes).
  async function irAlItem(codigo: string) {
    if (!req) return
    try {
      const otro = req.proyectoId !== null && req.proyectoId !== proyecto?.id
      if (otro) await seleccionarProyecto(req.proyectoId!)
      router.push(`/presupuestos?item=${encodeURIComponent(codigo)}`)
      if (otro) router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir el presupuesto.")
    }
  }

  useEffect(() => {
    // getClaims valida el token localmente; getUser hacía una llamada a Supabase Auth.
    createClient()
      .auth.getClaims()
      .then(({ data }) => setUsuarioId(data?.claims?.sub ?? null))
  }, [])

  async function confirmarCancelacion() {
    if (!motivo.trim()) return
    setProcesando(true)
    setError(null)
    try {
      await cancelarRequisicion(requisicionId, motivo.trim())
      // La base ya la canceló: se refleja de una vez (sin botones de modificar
      // ni cancelar) y la recarga completa llega detrás. Antes se esperaba la
      // recarga (~3 s) y mientras tanto seguía diciendo "Pendiente".
      const motivoCancelacion = motivo.trim()
      setReq((r) => (r ? { ...r, estado: "cancelada", motivoCancelacion } : r))
      setCancelando(false)
      setMotivo("")
      cargar()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cancelar la requisición.")
      setCancelando(false)
    } finally {
      setProcesando(false)
    }
  }

  async function abrirEdicion() {
    setProcesando(true)
    setError(null)
    try {
      setEdicion(await cargarRequisicionParaEditar(requisicionId))
      setEditando(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir la edición.")
    } finally {
      setProcesando(false)
    }
  }

  async function abrirCorreccion() {
    setProcesando(true)
    setError(null)
    try {
      setCorreccion(await cargarExtraordinariaParaCorregir(requisicionId))
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo abrir la corrección.")
    } finally {
      setProcesando(false)
    }
  }

  if (!req) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        {error ? (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
            {error}
          </div>
        ) : (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando requisición...
          </>
        )}
      </div>
    )
  }

  // Quien la hizo puede modificarla mientras esté pendiente (extraordinarias) y
  // cancelarla también aprobada, mientras nada esté comprado (la base revisa
  // que no esté en una orden de compra vigente).
  const esDueno = usuarioId !== null && req.solicitanteId === usuarioId
  const puedeEditar = esDueno && req.estado === "pendiente"
  const puedeCancelar =
    puedeEditar || (esDueno && req.estado === "aprobada" && req.lineas.every((l) => l.comprado === 0))
  const mostrarCompra = req.estado === "aprobada"

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <TituloPestana titulo={`Requisición ${req.codigo}`} />
          <h1 className="text-2xl font-semibold">Requisición {req.codigo}</h1>
          <BadgeEstadoRequisicion estado={req.estado} sstEstado={req.sstEstado} revisionEstado={req.revisionEstado} />
          {req.extraordinaria && <BadgeExtraordinaria />}
          {req.urgente && <Badge variant="destructive">Urgente</Badge>}
          {mostrarCompra && (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              Compra: <BadgeCompraRequisicion estadoCompra={req.estadoCompra} />
            </span>
          )}
          {esDueno && (req.devuelta || (req.extraordinaria && req.devueltaRevision)) && (
            <Button disabled={procesando} onClick={abrirCorreccion}>
              Corregir y reenviar
            </Button>
          )}
          {puedeCancelar && (
            <>
              {/* Una administrativa se modifica en Requisiciones administrativas (sin cupo del presupuesto). */}
              {puedeEditar && req.administrativa && (
                <Button
                  variant="outline"
                  disabled={procesando}
                  onClick={() => router.push(`/ayf/requisiciones-administrativas?ver=${req.id}`)}
                >
                  Modificar
                </Button>
              )}
              {/* Una extraordinaria no se modifica: se cancela y se pide otra. */}
              {puedeEditar && !req.extraordinaria && !req.administrativa && (
                <Button variant="outline" disabled={procesando} onClick={abrirEdicion}>
                  Modificar
                </Button>
              )}
              <Button
                variant="outline"
                className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700"
                disabled={procesando}
                onClick={() => {
                  setCancelando(true)
                  setMotivo("")
                }}
              >
                Cancelar requisición
              </Button>
            </>
          )}
        </div>
        {!onCerrar && (
          <Button variant="outline" onClick={() => router.push("/almacen/registro-requisiciones")}>
            Volver
          </Button>
        )}
      </div>

      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {req.estado === "rechazada" &&
        (req.devuelta ? (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            <strong>Devuelta por Gerencia para corregir:</strong> {req.motivoRechazo ?? "(sin motivo)"}
            {esDueno && " Usa «Corregir y reenviar»: no hay que volver a montarla."}
          </div>
        ) : (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
            <strong>Motivo del rechazo:</strong> {req.motivoRechazo ?? "(sin motivo)"}
          </div>
        ))}
      {/* Revisión antes de Compras o Gerencia (20270101010600). */}
      {req.estado === "pendiente" && req.revisionEstado === "devuelta" && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <strong>Devuelta por quien la revisa para corregir:</strong> {req.revisionMotivo ?? "(sin motivo)"}
          {esDueno &&
            (req.extraordinaria
              ? " Usa «Corregir y reenviar»: no hay que volver a montarla."
              : " Usa «Modificar»: al guardar vuelve a revisión.")}
        </div>
      )}
      {req.estado === "pendiente" && req.revisionEstado === "por_revisar" && (
        <div className="rounded-md border border-violet-300 bg-violet-50 px-4 py-2 text-sm text-violet-900">
          En revisión: cuando la pase quien revisa las requisiciones de {req.solicitanteNombre ?? "quien la pidió"}, va a{" "}
          {req.extraordinaria ? "Gerencia" : "Compras"}.
        </div>
      )}
      {req.estado === "cancelada" && req.motivoCancelacion && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          <strong>Motivo de la cancelación:</strong> {req.motivoCancelacion}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-auto lg:grid-cols-[2fr_1fr]">
        <div className="min-h-0 overflow-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cod</TableHead>
                <TableHead>Insumo</TableHead>
                <TableHead>UM</TableHead>
                <TableHead>Ítem del presupuesto</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
                {mostrarCompra && <TableHead className="text-right">En órdenes de compra</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {req.lineas.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="text-muted-foreground">{l.insumoCodigo}</TableCell>
                  <TableCell className="whitespace-normal break-words">
                    {l.insumoDescripcion}
                    {l.rechazadaPorCompras && (
                      <span
                        className={`ml-2 inline-flex h-6 items-center rounded-full px-3 align-middle text-xs font-medium ${
                          l.saldoCerrado ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"
                        }`}
                        title={l.motivoRechazoCompras ?? undefined}
                      >
                        {l.saldoCerrado ? "Saldo cerrado" : "Rechazado por Compras"}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{l.insumoUm ?? "—"}</TableCell>
                  <TableCell className="whitespace-normal break-words">
                    {verPresupuesto ? (
                      <button
                        type="button"
                        onClick={() => irAlItem(l.itemCodigo)}
                        title="Ver este ítem en el presupuesto"
                        className="text-left underline-offset-2 hover:underline"
                      >
                        <span className="font-mono text-primary">{l.itemCodigo}</span> {l.itemDescripcion}
                      </button>
                    ) : (
                      <>
                        <span className="font-mono text-muted-foreground">{l.itemCodigo}</span>{" "}
                        {l.itemDescripcion}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{l.cantidad.toLocaleString("es-CO")}</TableCell>
                  {mostrarCompra && (
                    <TableCell className="text-right">
                      {l.rechazadaPorCompras && !l.saldoCerrado ? (
                        "—"
                      ) : (
                        <span className={l.comprado >= l.cantidad ? "text-emerald-700" : undefined}>
                          {l.comprado.toLocaleString("es-CO")} / {l.cantidad.toLocaleString("es-CO")}
                        </span>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="space-y-4 overflow-auto rounded-lg border bg-card p-4 text-sm">
          <div className="space-y-1">
            <p className="text-muted-foreground">Proyecto</p>
            <p>
              {req.proyectoCodigo ?? "—"} {req.proyectoNombre ? `· ${req.proyectoNombre}` : ""}
            </p>
          </div>
          <div className="space-y-1">
            <p className="text-muted-foreground">Solicitado por</p>
            <p>{req.solicitanteNombre ?? "—"}</p>
          </div>
          <div className="space-y-1">
            <p className="text-muted-foreground">Fecha de solicitud</p>
            <p>{formatoFecha(req.createdAt)}</p>
          </div>
          {req.modificadaAt && (
            <div className="space-y-1">
              <p className="text-muted-foreground">Última modificación</p>
              <p>
                {formatearFechaHora(req.modificadaAt)}
              </p>
            </div>
          )}
          <div className="space-y-1">
            <p className="text-muted-foreground">Fecha requerida</p>
            <p>{req.fechaRequerida ? formatearFechaSinHora(req.fechaRequerida) : "—"}</p>
          </div>
          <div className="space-y-1">
            <p className="text-muted-foreground">Fecha estimada de entrega</p>
            <p>{req.fechaEstimada ? formatearFechaSinHora(req.fechaEstimada) : "—"}</p>
          </div>
          {req.resueltoPorNombre && (
            <div className="space-y-1">
              <p className="text-muted-foreground">
                {req.estado === "rechazada" ? "Rechazada por" : "Aprobada por"}
              </p>
              <p>
                {req.resueltoPorNombre}
                {req.resueltoAt ? ` · ${formatoFecha(req.resueltoAt)}` : ""}
              </p>
            </div>
          )}
          {req.direccionEntrega && (
            <div className="space-y-1">
              <p className="text-muted-foreground">Dirección de entrega</p>
              <p className="whitespace-pre-wrap break-words">{req.direccionEntrega}</p>
            </div>
          )}
          <div className="space-y-1">
            <p className="text-muted-foreground">{req.extraordinaria ? "Justificación (por encima del presupuesto)" : "Observaciones"}</p>
            <p className="whitespace-pre-wrap break-words">{req.observaciones ?? "—"}</p>
          </div>
          {/* Anexos para Compras (20270101006000): quien la hizo los añade o quita. */}
          <AnexosRequisicion
            requisicionId={requisicionId}
            puedeEditar={esDueno && req.estado !== "cancelada" && req.estado !== "rechazada"}
          />
          {req.soporteUrl && (
            <div className="space-y-1">
              <p className="text-muted-foreground">Soporte</p>
              <a href={req.soporteUrl} target="_blank" rel="noreferrer" className="text-primary underline">
                Ver adjunto
              </a>
            </div>
          )}

          <div className="space-y-2 border-t pt-4">
            <p className="font-medium">Historial</p>
            <HistorialTimeline key={version} tipo="requisicion" id={requisicionId} />
          </div>
        </div>
      </div>

      <Dialog
        open={cancelando}
        onOpenChange={(abierto) => {
          if (!abierto) {
            setCancelando(false)
            setMotivo("")
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar requisición {req.codigo}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Se cancela la requisición completa ({req.nLineas}{" "}
            {req.nLineas === 1 ? "insumo" : "insumos"}). Queda registrada como cancelada y las
            cantidades vuelven a estar disponibles en el presupuesto.
          </p>
          <Textarea
            placeholder="Motivo de la cancelación (obligatorio)"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelando(false)}>
              Volver
            </Button>
            <Button
              variant="destructive"
              disabled={!motivo.trim() || procesando}
              onClick={confirmarCancelacion}
            >
              {procesando ? "Cancelando..." : "Cancelar requisición"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {edicion && (
        <SolicitudInsumoDialog
          open={editando}
          onOpenChange={setEditando}
          versionId={edicion.versionId}
          edicion={edicion}
          onPedidoCreado={cargar}
        />
      )}

      {correccion && (
        <SolicitudExtraordinariaDialog
          open
          onOpenChange={(v) => !v && setCorreccion(null)}
          versionId={correccion.versionId}
          edicion={correccion}
          onCreada={() => {
            setCorreccion(null)
            cargar()
          }}
        />
      )}
    </div>
  )
}
