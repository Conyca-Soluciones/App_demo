"use client"

import { useState } from "react"
import { CheckCircle2, Clock, Eye, Loader2, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CampoSoporte } from "@/components/campo-soporte"
import { createClient } from "@/lib/supabase/client"
import { rutaSoporte } from "@/lib/soportes"
import { valorDe } from "@/lib/caja-menor"
import { formatoMoneda } from "@/lib/pagos"
import { formatearFechaSinHora, sumarDiasFecha } from "@/lib/fechas"
import {
  ETIQUETA_SOPORTE_REQ_ADMIN,
  textoPorcentaje,
  type SaldoReqAdmin,
  type SoporteReqAdmin,
  type TipoSoporteReqAdmin,
} from "@/lib/requisiciones-admin"
import { cerrarSaldoReqAdmin, solicitarSaldoReqAdmin } from "@/app/(app)/ayf/pagos-administrativos/actions"

// Saldos de anticipos aprobados (20270101009200): los de mis cuadros y los de los
// cuadros que revisé. Los de contraentrega se marcan "Listo para pagar"; los de
// fecha se piden solos 3 días antes.
export function SaldosPagosAdmin({
  saldos,
  onVer,
  onCambio,
}: {
  saldos: SaldoReqAdmin[]
  onVer: (requisicionId: string) => void
  onCambio: () => void
}) {
  const [accion, setAccion] = useState<{ saldo: SaldoReqAdmin; tipo: "listo" | "cerrar" } | null>(null)
  if (saldos.length === 0) return null
  return (
    <section className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3">
      <p className="text-sm font-medium">Saldos de anticipos pendientes ({saldos.length})</p>
      <ul className="max-h-[40svh] space-y-2 overflow-y-auto">
        {saldos.map((s) => (
          <li key={s.itemId} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-background p-3 text-sm">
            <div className="min-w-0 flex-1 basis-64">
              <p className="font-medium">
                <span className="tabular-nums">{s.codigo}</span> · {s.facturaNombre}
              </p>
              <p className="line-clamp-2 text-muted-foreground" title={s.concepto}>
                {s.concepto}
              </p>
              <p className="text-xs text-muted-foreground">
                {s.proyecto} · Anticipo {textoPorcentaje(s.porcentaje)} de {formatoMoneda(s.total)}:{" "}
                {formatoMoneda(s.anticipo)} {s.anticipoPagado ? "ya pagado" : "aprobado"}
                {!s.esMio && s.creadoPorNombre ? ` · lo montó ${s.creadoPorNombre}` : ""}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Saldo</p>
              <p className="font-semibold tabular-nums">{formatoMoneda(s.saldo)}</p>
            </div>
            <Badge variant="outline" className={`min-h-6 px-2 text-xs ${s.porMarcar ? "border-amber-300 bg-amber-50 text-amber-800" : ""}`}>
              {s.porMarcar ? (
                s.saldoModo === "fecha" ? (
                  "Se canceló: márcalo para volver a pedirlo"
                ) : (
                  "Contraentrega"
                )
              ) : (
                <>
                  <Clock className="size-3.5" /> Se paga el {formatearFechaSinHora(s.saldoFecha)} · se pide solo el{" "}
                  {s.saldoFecha ? formatearFechaSinHora(sumarDiasFecha(s.saldoFecha, -3)) : "—"}
                </>
              )}
            </Badge>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="h-8" onClick={() => onVer(s.requisicionId)}>
                <Eye className="size-4" /> Ver
              </Button>
              <Button size="sm" variant="outline" className="h-8" onClick={() => setAccion({ saldo: s, tipo: "cerrar" })}>
                <X className="size-4" /> No se va a pagar
              </Button>
              {s.porMarcar && (
                <Button size="sm" className="h-8" onClick={() => setAccion({ saldo: s, tipo: "listo" })}>
                  <CheckCircle2 className="size-4" /> Listo para pagar
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {accion && (
        <AccionSaldo
          key={`${accion.saldo.itemId}-${accion.tipo}`}
          saldo={accion.saldo}
          tipo={accion.tipo}
          onCerrar={() => setAccion(null)}
          onHecho={() => {
            setAccion(null)
            onCambio()
          }}
        />
      )}
    </section>
  )
}

function AccionSaldo({
  saldo: s,
  tipo,
  onCerrar,
  onHecho,
}: {
  saldo: SaldoReqAdmin
  tipo: "listo" | "cerrar"
  onCerrar: () => void
  onHecho: () => void
}) {
  const listo = tipo === "listo"
  const [texto, setTexto] = useState("")
  const [archivo, setArchivo] = useState<File | null>(null)
  const [tipoSoporte, setTipoSoporte] = useState<TipoSoporteReqAdmin>("factura")
  const [procesando, setProcesando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirmar() {
    if (!listo && !texto.trim()) return
    setProcesando(true)
    setError(null)
    let subida: string | null = null
    try {
      if (listo) {
        let soporte: SoporteReqAdmin | null = null
        if (archivo) {
          const supabase = createClient()
          const { data } = await supabase.auth.getUser()
          if (!data.user) throw new Error("Inicia sesión otra vez para subir el soporte.")
          const ruta = rutaSoporte(data.user.id, "saldo", archivo)
          const { error: e } = await supabase.storage
            .from("requisiciones_admin")
            .upload(ruta, archivo, { contentType: archivo.type, upsert: false })
          if (e) throw new Error(`No se pudo subir el soporte (${e.message}).`)
          subida = ruta
          soporte = { ruta, nombre: archivo.name, mime: archivo.type, tamano: archivo.size, tipo: tipoSoporte }
        }
        valorDe(await solicitarSaldoReqAdmin(s.itemId, soporte, texto))
      } else {
        valorDe(await cerrarSaldoReqAdmin(s.itemId, texto))
      }
      onHecho()
    } catch (e) {
      // El archivo no quedó en ningún pago: se borra.
      if (subida) await createClient().storage.from("requisiciones_admin").remove([subida])
      setError(e instanceof Error ? e.message : "No se pudo guardar.")
      setProcesando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(a) => !a && !procesando && onCerrar()}>
      <DialogContent className="max-h-[94svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{listo ? "Saldo listo para pagar" : "El saldo no se va a pagar"}</DialogTitle>
          <DialogDescription>
            {s.codigo} · {s.facturaNombre} · saldo de {formatoMoneda(s.saldo)}.{" "}
            {listo
              ? s.revisorNombre
                ? `Pasa a revisión de ${s.revisorNombre} y después a Gerencia (Aprobación de pagos).`
                : "Pasa a Gerencia (Aprobación de pagos)."
              : "Sale de los pendientes y no se vuelve a pedir. El anticipo no cambia."}
          </DialogDescription>
        </DialogHeader>
        {listo && (
          <>
            <CampoSoporte
              etiqueta="Factura o cuenta de cobro del saldo"
              tipos={ETIQUETA_SOPORTE_REQ_ADMIN}
              tipo={tipoSoporte}
              onTipo={setTipoSoporte}
              archivo={archivo}
              onArchivo={setArchivo}
              onError={setError}
              disabled={procesando}
            />
            <p className="text-xs text-muted-foreground">Si no adjuntas otro, va con el mismo soporte del anticipo.</p>
          </>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="texto-saldo">{listo ? "Observaciones (opcional)" : "Motivo"}</Label>
          <Textarea id="texto-saldo" rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} disabled={procesando} />
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={procesando}>
            Volver
          </Button>
          <Button variant={listo ? "default" : "destructive"} onClick={confirmar} disabled={procesando || (!listo && !texto.trim())}>
            {procesando && <Loader2 className="size-4 animate-spin" />} {listo ? "Listo para pagar" : "No se va a pagar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
