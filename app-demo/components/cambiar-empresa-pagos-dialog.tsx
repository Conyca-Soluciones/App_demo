"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { valorDe } from "@/lib/caja-menor"
import type { Pago } from "@/lib/pagos"
import { cambiarEmpresaPagos, gruposEmpresariales, type GrupoEmpresarial } from "@/app/(app)/ayf/consolidado/actions"

// Financiera cambia el grupo empresarial de uno o varios pagos en Preparación,
// antes de enviarlos a liquidar (20270101010000).
export function CambiarEmpresaPagosDialog({
  pagos,
  onCerrar,
  onHecho,
}: {
  pagos: Pago[] | null
  onCerrar: () => void
  onHecho: (cambiados: number, empresa: string) => void
}) {
  return (
    <Dialog open={pagos !== null} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent>
        {pagos && <Contenido key={pagos.map((p) => p.id).join()} pagos={pagos} onCerrar={onCerrar} onHecho={onHecho} />}
      </DialogContent>
    </Dialog>
  )
}

function Contenido({
  pagos,
  onCerrar,
  onHecho,
}: {
  pagos: Pago[]
  onCerrar: () => void
  onHecho: (cambiados: number, empresa: string) => void
}) {
  const [empresas, setEmpresas] = useState<GrupoEmpresarial[] | null>(null)
  const [empresaId, setEmpresaId] = useState("")
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let vigente = true
    gruposEmpresariales()
      .then((e: GrupoEmpresarial[]) => vigente && setEmpresas(e))
      .catch(() => vigente && setError("No se pudieron cargar los grupos empresariales."))
    return () => {
      vigente = false
    }
  }, [])

  const actuales = [...new Set(pagos.map((p) => p.empresaNombre ?? "Sin grupo empresarial"))].sort()
  const nueva = empresas?.find((e) => e.id === empresaId) ?? null
  const cambian = nueva ? pagos.filter((p) => p.empresaNombre !== nueva.nombre).length : 0

  async function guardar() {
    if (!nueva) return
    setGuardando(true)
    setError(null)
    try {
      const n = valorDe(
        await cambiarEmpresaPagos(
          pagos.map((p) => p.id),
          nueva.id
        )
      )
      if (n === 0) throw new Error("No se cambió ningún pago: puede que ya se hayan enviado a liquidar.")
      onHecho(n, nueva.nombre)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cambiar el grupo empresarial.")
      setGuardando(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Cambiar grupo empresarial</DialogTitle>
        <DialogDescription>
          {pagos.length === 1 ? (pagos[0].terceroNombre ?? pagos[0].concepto) : `${pagos.length} pagos`}. Hoy: {actuales.join(", ")}.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label>Grupo empresarial nuevo</Label>
        <Select value={empresaId} onValueChange={(v) => setEmpresaId(v ?? "")} disabled={!empresas || guardando}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder={empresas ? "Escoge el grupo empresarial" : "Cargando..."} />
          </SelectTrigger>
          <SelectContent>
            {(empresas ?? []).map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.nombre}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          El pago sale de las cuentas de ese grupo. Después de enviarlo a liquidar ya no se cambia, salvo que lo devuelvas a Preparación.
        </p>
      </div>
      {nueva && cambian === 0 && <p className="text-sm text-amber-700">Ya {pagos.length === 1 ? "tiene" : "tienen"} ese grupo empresarial.</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </Button>
        <Button onClick={guardar} disabled={guardando || cambian === 0}>
          {guardando && <Loader2 className="size-4 animate-spin" />} Cambiar{cambian > 1 ? ` (${cambian})` : ""}
        </Button>
      </DialogFooter>
    </>
  )
}
