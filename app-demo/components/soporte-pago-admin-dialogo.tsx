"use client"

import { useState } from "react"
import { Loader2, Upload } from "lucide-react"
import { CampoSoporte } from "@/components/campo-soporte"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { valorDe } from "@/lib/caja-menor"
import { ETIQUETA_SOPORTE_NOMINA, ETIQUETA_SOPORTE_REQ_ADMIN, type ItemReqAdmin, type TipoSoporteNomina } from "@/lib/requisiciones-admin"
import { rutaSoporte } from "@/lib/soportes"
import { createClient } from "@/lib/supabase/client"
import { guardarSoportePagoAdmin } from "@/app/(app)/ayf/pagos-administrativos/actions"

// Adjunta o cambia el soporte de un pago en un cuadro o una nómina ya enviados o
// aprobados (20270101009800, 20270101009900). No cambia nada más.
export function SoportePagoAdminDialogo({
  item,
  nomina,
  onCerrar,
  onGuardado,
}: {
  item: ItemReqAdmin
  nomina: boolean
  onCerrar: () => void
  onGuardado: () => void
}) {
  const actual = item.soporte?.tipo
  const [tipo, setTipo] = useState<TipoSoporteNomina>(actual === "factura" || actual === "cuenta_cobro" ? actual : nomina ? "nomina" : "factura")
  const [archivo, setArchivo] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    if (!archivo) return
    setGuardando(true)
    setError(null)
    const supabase = createClient()
    const bucket = supabase.storage.from("requisiciones_admin")
    let ruta: string | null = null
    try {
      const { data } = await supabase.auth.getUser()
      if (!data.user) throw new Error("Tu sesión venció: vuelve a entrar.")
      ruta = rutaSoporte(data.user.id, nomina ? "nomina" : "soporte", archivo)
      const { error: e } = await bucket.upload(ruta, archivo, { contentType: archivo.type })
      if (e) {
        ruta = null
        throw new Error("No se pudo subir el archivo. Inténtalo otra vez.")
      }
      const anterior = valorDe(await guardarSoportePagoAdmin(item.id, { ruta, nombre: archivo.name, mime: archivo.type, tamano: archivo.size, tipo }))
      ruta = null
      // El archivo reemplazado sobra; si lo subió otra persona, Storage no deja borrarlo y se queda.
      if (anterior) await bucket.remove([anterior]).catch(() => {})
      onGuardado()
    } catch (e) {
      if (ruta) await bucket.remove([ruta]).catch(() => {})
      setError(e instanceof Error ? e.message : "No se pudo guardar el soporte.")
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Dialog open onOpenChange={(a) => !a && !guardando && onCerrar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {item.soporte ? "Cambiar" : "Adjuntar"} soporte · {item.facturaNombre}
          </DialogTitle>
          <DialogDescription>
            {item.codigo ? `${item.codigo}. ` : ""}Solo cambia el soporte: {nomina ? "la nómina" : "el cuadro de pagos"} sigue igual y no vuelve a aprobación.
          </DialogDescription>
        </DialogHeader>
        <CampoSoporte<TipoSoporteNomina>
          etiqueta="Soporte"
          obligatorio
          tipos={(nomina ? ETIQUETA_SOPORTE_NOMINA : ETIQUETA_SOPORTE_REQ_ADMIN) as Record<TipoSoporteNomina, string>}
          tipo={tipo}
          onTipo={setTipo}
          archivo={archivo}
          onArchivo={setArchivo}
          onError={setError}
          disabled={guardando}
          actual={item.soporte ? { nombreArchivo: item.soporte.nombre } : null}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar} disabled={guardando}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={guardando || !archivo}>
            {guardando ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Guardar soporte
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
