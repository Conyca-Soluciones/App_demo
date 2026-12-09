"use client"

// Elaboración de requisiciones › Por revisar (20270101010600): las requisiciones
// (normales y extraordinarias) que le tocan a quien consulta como revisor. Como la
// revisión de pagos administrativos: se abre, se pueden cambiar cantidades y
// observaciones, y se pasa (normal a Compras, extraordinaria a Gerencia) o se
// devuelve con el motivo a quien la pidió.

import { useEffect, useMemo, useState } from "react"
import { CornerUpLeft, Eye, Loader2, Send } from "lucide-react"
import { BadgeExtraordinaria } from "@/components/badge-requisicion"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { valorDe } from "@/lib/caja-menor"
import { formatearFechaHora, formatearFechaSinHora } from "@/lib/fechas"
import { errorCantidadRevision, type RequisicionPorRevisar } from "@/lib/revision-requisiciones"
import { listarRequisicionesPorRevisar, revisarRequisicion } from "@/app/(app)/almacen/actions"

const proyecto = (r: RequisicionPorRevisar) => [r.proyectoCodigo, r.proyectoNombre].filter(Boolean).join(" — ")
const destino = (r: RequisicionPorRevisar) => (r.extraordinaria ? "Gerencia" : "Compras")

export function RequisicionesPorRevisar({ abrirId, onCambio }: { abrirId?: string | null; onCambio?: () => void }) {
  const [filas, setFilas] = useState<RequisicionPorRevisar[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  // La que se está revisando; la del enlace (?revisar=) se abre sola al cargar.
  const [verId, setVerId] = useState<string | null>(abrirId ?? null)

  useEffect(() => {
    let vigente = true
    listarRequisicionesPorRevisar()
      .then((f: RequisicionPorRevisar[]) => vigente && setFilas(f))
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudieron cargar."))
    return () => {
      vigente = false
    }
  }, [version])

  const abierta = verId && filas ? (filas.find((f) => f.id === verId) ?? null) : null

  const columnas: ColumnaExcel<RequisicionPorRevisar>[] = [
    {
      clave: "codigo",
      titulo: "REF",
      ancho: 230,
      fija: true,
      texto: (r) => r.codigo,
      celda: (r) => (
        <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
          <span className="font-medium tabular-nums">{r.codigo}</span>
          {r.extraordinaria && <BadgeExtraordinaria />}
          {r.urgente && <Badge variant="destructive">Urgente</Badge>}
        </span>
      ),
    },
    { clave: "proyecto", titulo: "Proyecto", ancho: 200, flexible: true, texto: proyecto },
    { clave: "solicita", titulo: "Solicita", ancho: 170, texto: (r) => r.solicitanteNombre ?? "" },
    { clave: "insumos", titulo: "Insumos", ancho: 90, alinear: "center", texto: (r) => String(r.lineas.length), valorOrden: (r) => r.lineas.length },
    {
      clave: "requerida",
      titulo: "Requerida",
      ancho: 120,
      alinear: "center",
      texto: (r) => (r.fechaRequerida ? formatearFechaSinHora(r.fechaRequerida) : ""),
      valorOrden: (r) => r.fechaRequerida,
      claseCelda: "tabular-nums",
    },
    { clave: "enviada", titulo: "Enviada", ancho: 150, texto: (r) => formatearFechaHora(r.createdAt), valorOrden: (r) => r.createdAt },
    { clave: "va", titulo: "Al pasarla va a", ancho: 130, texto: destino },
    {
      clave: "acciones",
      titulo: "Acciones",
      ancho: 110,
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
        Requisiciones que te enviaron para revisar. Puedes cambiar cantidades y observaciones antes de pasarlas: las
        normales van a Compras y las extraordinarias a Gerencia. Mientras no las pases, no les llegan.
      </p>
      {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</p>}
      {filas === null && !error ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Cargando…
        </p>
      ) : filas && filas.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">No tienes requisiciones por revisar.</div>
      ) : filas ? (
        <TablaExcel
          tarjetasHasta="portatil"
          filas={filas}
          columnas={columnas}
          claveFila={(r) => r.id}
          onDobleClickFila={(r) => setVerId(r.id)}
          fondoFila={(r) => (r.urgente ? "bg-amber-50" : undefined)}
          tarjeta={{
            titulo: (r) => `Requisición ${r.codigo}`,
            subtitulo: (r) => `${proyecto(r)} · ${r.solicitanteNombre ?? "—"}`,
            esquina: (r) => (r.extraordinaria ? <BadgeExtraordinaria /> : null),
            campos: ["insumos", "requerida", "va", "acciones"],
          }}
        />
      ) : null}
      {abierta && (
        <RevisarRequisicionDialog
          key={abierta.id}
          r={abierta}
          onCerrar={() => setVerId(null)}
          onListo={() => {
            setVerId(null)
            setVersion((v) => v + 1)
            onCambio?.()
          }}
        />
      )}
    </div>
  )
}

function RevisarRequisicionDialog({ r, onCerrar, onListo }: { r: RequisicionPorRevisar; onCerrar: () => void; onListo: () => void }) {
  // Cantidades en la unidad de compra, como texto mientras se escriben.
  const [cantidades, setCantidades] = useState<Record<string, string>>(() =>
    Object.fromEntries(r.lineas.map((l) => [l.id, String(l.cantidad)]))
  )
  const [observaciones, setObservaciones] = useState(r.observaciones ?? "")
  // "pasar" pide un comentario opcional; "devolver", el motivo.
  const [paso, setPaso] = useState<"pasar" | "devolver" | null>(null)
  const [motivo, setMotivo] = useState("")
  const [procesando, setProcesando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const errores = useMemo(
    () => new Map(r.lineas.map((l) => [l.id, errorCantidadRevision(cantidades[l.id] ?? "", l.maximo)])),
    [r.lineas, cantidades]
  )
  const hayError = [...errores.values()].some(Boolean)
  const cambiadas = r.lineas
    .filter((l) => !errores.get(l.id) && Number(cantidades[l.id]) !== l.cantidad)
    .map((l) => ({ id: l.id, cantidad: Number(cantidades[l.id]) }))
  const obsCambiadas = observaciones.trim() !== (r.observaciones ?? "").trim() && observaciones.trim() !== ""

  async function confirmar() {
    if (!paso) return
    if (paso === "devolver" && !motivo.trim()) return
    setProcesando(true)
    setError(null)
    try {
      valorDe(
        await revisarRequisicion(
          r.id,
          paso === "pasar",
          motivo,
          paso === "pasar" ? cambiadas : [],
          paso === "pasar" && obsCambiadas ? observaciones : null
        )
      )
      onListo()
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar la revisión.")
    } finally {
      setProcesando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-5xl overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Revisar requisición {r.codigo}
            {r.extraordinaria && <BadgeExtraordinaria />}
            {r.urgente && <Badge variant="destructive">Urgente</Badge>}
          </DialogTitle>
          <DialogDescription>
            {proyecto(r)} · la pidió {r.solicitanteNombre ?? "—"} el {formatearFechaHora(r.createdAt)}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <p>
            <span className="text-muted-foreground">Fecha requerida: </span>
            {r.fechaRequerida ? formatearFechaSinHora(r.fechaRequerida) : "—"}
          </p>
          <p className="sm:col-span-2">
            <span className="text-muted-foreground">Dirección de entrega: </span>
            {r.direccionEntrega ?? "—"}
          </p>
          {r.extraordinaria && (
            <p className="sm:col-span-3">
              <span className="text-muted-foreground">Por qué se necesita más de lo presupuestado: </span>
              {r.justificacion ?? "—"}
            </p>
          )}
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="px-3 py-2 text-left">Insumo</th>
                <th className="px-3 py-2 text-left">Ítem</th>
                <th className="px-3 py-2 text-left">UM</th>
                <th className="w-36 px-3 py-2 text-right">Cantidad</th>
              </tr>
            </thead>
            <tbody>
              {r.lineas.map((l) => {
                const err = errores.get(l.id)
                const cambio = !err && Number(cantidades[l.id]) !== l.cantidad
                return (
                  <tr key={l.id} className="border-t align-top">
                    <td className="px-3 py-2">
                      {l.insumoCodigo != null && <span className="tabular-nums text-muted-foreground">{l.insumoCodigo} · </span>}
                      {l.insumoDescripcion}
                      {r.extraordinaria && !l.enApu && (
                        <span className="ml-1 text-xs text-orange-700">(fuera del APU del ítem)</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span className="tabular-nums">{l.itemCodigo}</span>
                      <span className="block text-xs text-muted-foreground">{l.itemDescripcion}</span>
                    </td>
                    <td className="px-3 py-2">{l.insumoUm ?? ""}</td>
                    <td className="px-3 py-2 text-right">
                      <Input
                        inputMode="numeric"
                        aria-label={`Cantidad de ${l.insumoDescripcion}`}
                        className={`ml-auto h-8 w-28 text-right tabular-nums ${cambio ? "border-violet-400 bg-violet-50" : ""}`}
                        value={cantidades[l.id] ?? ""}
                        disabled={procesando}
                        onChange={(e) => setCantidades((c) => ({ ...c, [l.id]: e.target.value }))}
                      />
                      {err ? (
                        <span className="mt-1 block text-xs text-destructive">{err}</span>
                      ) : cambio ? (
                        <span className="mt-1 block text-xs text-violet-700">Pidió {l.cantidad}</span>
                      ) : l.maximo !== null ? (
                        <span className="mt-1 block text-xs text-muted-foreground">Máximo {l.maximo}</span>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="obs-revision-req">Observaciones de la requisición (las ve Compras)</Label>
          <Textarea
            id="obs-revision-req"
            rows={2}
            value={observaciones}
            disabled={procesando}
            onChange={(e) => setObservaciones(e.target.value)}
          />
        </div>

        {paso && (
          <div className="space-y-2 rounded-md border p-3">
            {paso === "pasar" ? (
              <p className="text-sm">
                Pasa a {destino(r)}
                {cambiadas.length > 0
                  ? ` con ${cambiadas.length} ${cambiadas.length === 1 ? "cantidad cambiada" : "cantidades cambiadas"}`
                  : ""}
                {obsCambiadas ? " y las observaciones nuevas" : ""}. Puedes dejar un comentario (opcional).
              </p>
            ) : (
              <p className="text-sm">
                Vuelve a {r.solicitanteNombre ?? "quien la pidió"} para que la corrija y la envíe otra vez (los cambios que
                hiciste aquí no se guardan).
              </p>
            )}
            <Label htmlFor="motivo-revision-req">{paso === "pasar" ? "Comentario" : "Qué hay que corregir"}</Label>
            <Textarea id="motivo-revision-req" rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setPaso(null)} disabled={procesando}>
                Volver
              </Button>
              <Button
                size="sm"
                variant={paso === "pasar" ? "default" : "destructive"}
                onClick={confirmar}
                disabled={procesando || (paso === "devolver" && !motivo.trim())}
              >
                {procesando && <Loader2 className="size-4 animate-spin" />}
                {paso === "pasar" ? `Pasar a ${destino(r)}` : "Devolver"}
              </Button>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        {!paso && (
          <DialogFooter>
            <Button
              variant="outline"
              className="border-orange-300 text-orange-700 hover:bg-orange-50"
              onClick={() => {
                setMotivo("")
                setPaso("devolver")
              }}
            >
              <CornerUpLeft className="size-4" /> Devolver
            </Button>
            <Button
              disabled={hayError}
              title={hayError ? "Corrige las cantidades marcadas" : undefined}
              onClick={() => {
                setMotivo("")
                setPaso("pasar")
              }}
            >
              <Send className="size-4" /> Pasar a {destino(r)}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
