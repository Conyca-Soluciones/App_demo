"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { formatoMoneda, textoAnticipoPa, type Pago } from "@/lib/pagos"

// Cuadro de pagos administrativos con varios pagos (20270101011500): se marca
// cuáles se aprueban o se rechazan. Ninguno viene marcado, para que nadie apruebe
// un pago sin haberlo visto; los que no se marquen siguen por aprobar.
export function ResolverCuadroPagosDialog({
  pago,
  procesando,
  error,
  onResolver,
  onCerrar,
}: {
  pago: Pago
  procesando: boolean
  error: string | null
  onResolver: (pagoIds: string[], aprobar: boolean, motivo: string | null) => void
  onCerrar: () => void
}) {
  const pagos = pago.requisicionAdminLote?.detalle ?? []
  const [marcados, setMarcados] = useState<Set<string>>(() => new Set())
  const [rechazando, setRechazando] = useState(false)
  const [motivo, setMotivo] = useState("")

  const elegidos = pagos.filter((p) => marcados.has(p.pagoId))
  const total = elegidos.reduce((a, p) => a + p.valor, 0)
  const cuantos = `${elegidos.length} ${elegidos.length === 1 ? "pago" : "pagos"} · ${formatoMoneda(total)}`
  const todos = pagos.length > 0 && elegidos.length === pagos.length

  function alternar(id: string) {
    setMarcados((m) => {
      const n = new Set(m)
      if (!n.delete(id)) n.add(id)
      return n
    })
  }

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && !procesando && onCerrar()}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>¿Qué pagos de este cuadro se resuelven?</DialogTitle>
          <DialogDescription>
            Marca los pagos y apruébalos o recházalos. Los que no marques siguen por aprobar.
          </DialogDescription>
        </DialogHeader>

        <label className="flex cursor-pointer items-center gap-3 px-3 text-sm">
          <Checkbox
            checked={todos}
            disabled={procesando || rechazando}
            onCheckedChange={(v) => setMarcados(v === true ? new Set(pagos.map((p) => p.pagoId)) : new Set())}
          />
          Marcar todos ({pagos.length})
        </label>
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto rounded-lg border">
          {pagos.map((p) => {
            const anticipo = textoAnticipoPa(p.tipo, p.anticipoPorcentaje)
            return (
              <li key={p.pagoId}>
                <label className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 ${marcados.has(p.pagoId) ? "bg-emerald-50 dark:bg-emerald-950/40" : ""}`}>
                  <Checkbox
                    className="mt-1"
                    checked={marcados.has(p.pagoId)}
                    disabled={procesando || rechazando}
                    onCheckedChange={() => alternar(p.pagoId)}
                  />
                  <span className="min-w-0 flex-1 break-words">
                    <span className="block font-semibold">{p.factura ?? "Sin tercero"}</span>
                    {p.concepto && <span className="block text-sm">{p.concepto}</span>}
                    <span className="block text-xs text-muted-foreground">
                      {[p.codigo, p.proyecto, anticipo, p.metodo === "pse" ? "PSE" : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{formatoMoneda(p.valor)}</span>
                </label>
              </li>
            )
          })}
        </ul>

        {rechazando && (
          <Textarea
            autoFocus
            placeholder="Motivo del rechazo (obligatorio)"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            disabled={procesando}
            rows={3}
          />
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          {rechazando ? (
            <>
              <Button variant="outline" disabled={procesando} onClick={() => setRechazando(false)}>
                Volver
              </Button>
              <Button
                variant="destructive"
                disabled={procesando || !motivo.trim()}
                onClick={() => onResolver(elegidos.map((p) => p.pagoId), false, motivo.trim())}
              >
                {procesando ? "Rechazando..." : `Rechazar ${cuantos}`}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={procesando} onClick={onCerrar}>
                Cancelar
              </Button>
              <Button
                variant="outline"
                className="border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700"
                disabled={procesando || elegidos.length === 0}
                onClick={() => setRechazando(true)}
              >
                Rechazar marcados
              </Button>
              <Button
                className="bg-emerald-600 text-white hover:bg-emerald-700"
                disabled={procesando || elegidos.length === 0}
                onClick={() => onResolver(elegidos.map((p) => p.pagoId), true, null)}
              >
                {procesando ? "Aprobando..." : elegidos.length === 0 ? "Aprobar marcados" : `Aprobar ${cuantos}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
