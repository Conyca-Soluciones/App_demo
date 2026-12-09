"use client"

import { useEffect, useId, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createClient } from "@/lib/supabase/client"
import { extensionArchivo, revisarArchivoTercero } from "@/lib/archivos-tercero"
import { calcularDvNit } from "@/lib/contratistas"
import { ETIQUETA_TIPO_CUENTA, TIPOS_CUENTA_TERCERO, type Banco, type TerceroBasico } from "@/lib/terceros"
import {
  TIPOS_DOCUMENTO_TITULAR,
  titularManualVacio,
  validarTitularManual,
  type TitularCuenta,
  type TitularManual,
} from "@/lib/titular-cuenta"
import { buscarTerceroPorDocumento, crearTitularCuenta, listarBancos } from "@/app/(app)/ayf/terceros/actions"

// "Otro" (20270101010800): el titular de la cuenta escrito a mano, sin RUT ni
// contacto. Al confirmar se sube la certificación, se crea (o reutiliza) el
// tercero y su cuenta queda pendiente: el pago no pasa a liquidar hasta que
// Financiera la verifique contra la certificación.
export function FormularioTitularManual({
  onCreado,
  onCancelar,
}: {
  onCreado: (t: TitularCuenta) => void
  onCancelar?: () => void
}) {
  const id = useId()
  const [datos, setDatos] = useState<TitularManual>(titularManualVacio())
  const [certificacion, setCertificacion] = useState<File | null>(null)
  const [bancos, setBancos] = useState<Banco[] | null>(null)
  const [errores, setErrores] = useState<Record<string, string | undefined>>({})
  const [error, setError] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [revision, setRevision] = useState<{ numero: string; tercero: TerceroBasico | null } | null>(null)

  const numero = datos.numeroDocumento.replace(/\D/g, "")
  const existente = numero.length >= 3 && revision?.numero === numero ? revision.tercero : null
  const comprobando = numero.length >= 3 && revision?.numero !== numero
  const esNit = datos.tipoDocumento === "NIT"

  useEffect(() => {
    let vigente = true
    listarBancos()
      .then((l: Banco[]) => vigente && setBancos(l))
      .catch(() => vigente && setError("No se pudo cargar la lista de bancos."))
    return () => {
      vigente = false
    }
  }, [])

  useEffect(() => {
    if (numero.length < 3) return
    let vigente = true
    const t = setTimeout(() => {
      buscarTerceroPorDocumento(numero)
        .then((encontrado: TerceroBasico | null) => vigente && setRevision({ numero, tercero: encontrado }))
        .catch(() => vigente && setRevision({ numero, tercero: null }))
    }, 350)
    return () => {
      vigente = false
      clearTimeout(t)
    }
  }, [numero])

  function poner(cambio: Partial<TitularManual>) {
    setDatos((d) => ({ ...d, ...cambio }))
    setError(null)
    setErrores((e) => {
      const n = { ...e }
      for (const k of Object.keys(cambio)) delete n[k]
      return n
    })
  }

  async function confirmar() {
    if (comprobando) return
    const e = validarTitularManual(datos, { existe: Boolean(existente), conCertificacion: Boolean(certificacion) })
    setErrores(e)
    if (Object.keys(e).length > 0) {
      setError("Revisa los datos marcados en rojo.")
      return
    }
    setOcupado(true)
    setError(null)
    const supabase = createClient()
    let ruta: string | null = null
    try {
      const { data: sesion } = await supabase.auth.getUser()
      const uid = sesion.user?.id
      if (!uid) throw new Error("Tu sesión se cerró: vuelve a iniciar sesión.")
      const f = certificacion!
      ruta = `nuevo/${uid}/${crypto.randomUUID()}.${extensionArchivo(f)}`
      const { error: eSubir } = await supabase.storage.from("terceros").upload(ruta, f, { contentType: f.type, upsert: false })
      if (eSubir) {
        ruta = null
        throw new Error(`No se pudo subir la certificación: ${eSubir.message}`)
      }
      const r = await crearTitularCuenta(datos, { ruta, nombre: f.name, mime: f.type })
      if (!r.ok) throw new Error(r.error)
      onCreado(r.valor)
    } catch (err) {
      if (ruta) await supabase.storage.from("terceros").remove([ruta])
      setError(err instanceof Error ? err.message : "No se pudo registrar el titular.")
    } finally {
      setOcupado(false)
    }
  }

  const campoTexto = (clave: keyof TitularManual, etiqueta: string, extra?: { numerico?: boolean }) => (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={`${id}-${clave}`}>{etiqueta}</Label>
      <Input
        id={`${id}-${clave}`}
        inputMode={extra?.numerico ? "numeric" : undefined}
        aria-invalid={!!errores[clave]}
        value={datos[clave]}
        onChange={(e) => poner({ [clave]: extra?.numerico ? e.target.value.replace(/\D/g, "") : e.target.value })}
        disabled={ocupado}
      />
      {errores[clave] && <p className="text-xs text-destructive">{errores[clave]}</p>}
    </div>
  )

  return (
    <div className="@container space-y-3 rounded-md border p-3">
      <p className="text-xs text-muted-foreground">
        Escribe los datos del titular tal como salen en la certificación bancaria. No se piden RUT ni contacto: Financiera
        verificará la cuenta con la certificación antes de pagar.
      </p>

      <div className="grid gap-3 @md:grid-cols-3">
        {!existente && (
          <div className="min-w-0 space-y-1.5">
            <Label>Tipo de documento</Label>
            <Select value={datos.tipoDocumento} onValueChange={(v) => poner({ tipoDocumento: String(v ?? "") })} disabled={ocupado}>
              <SelectTrigger className="w-full" aria-invalid={!!errores.tipoDocumento}>
                <SelectValue placeholder="Escoge" />
              </SelectTrigger>
              <SelectContent>
                {TIPOS_DOCUMENTO_TITULAR.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errores.tipoDocumento && <p className="text-xs text-destructive">{errores.tipoDocumento}</p>}
          </div>
        )}
        {campoTexto("numeroDocumento", "Número de documento", { numerico: true })}
        {!existente && esNit && numero && (
          <div className="min-w-0 space-y-1.5">
            <Label>DV</Label>
            <Input value={String(calcularDvNit(numero))} disabled />
          </div>
        )}
      </div>

      {comprobando && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Buscando el documento en Terceros…
        </p>
      )}
      {existente ? (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          Ya está en Terceros: <span className="font-medium">{existente.razonSocial}</span>. Se usa ese tercero; si la cuenta
          no la tiene registrada, se le agrega pendiente de verificar.
        </p>
      ) : esNit ? (
        campoTexto("razonSocial", "Razón social")
      ) : datos.tipoDocumento ? (
        <div className="grid gap-3 @md:grid-cols-2 @3xl:grid-cols-4">
          {campoTexto("primerNombre", "Primer nombre")}
          {campoTexto("segundoNombre", "Segundo nombre (opcional)")}
          {campoTexto("primerApellido", "Primer apellido")}
          {campoTexto("segundoApellido", "Segundo apellido (opcional)")}
        </div>
      ) : null}

      <div className="grid gap-3 @md:grid-cols-3">
        <div className="min-w-0 space-y-1.5">
          <Label>Banco</Label>
          <Select value={datos.bancoId} onValueChange={(v) => poner({ bancoId: String(v ?? "") })} disabled={ocupado || !bancos}>
            <SelectTrigger className="w-full" aria-invalid={!!errores.bancoId}>
              <SelectValue>
                {bancos ? (bancos.find((b) => b.id === datos.bancoId)?.nombre ?? "Escoge el banco") : "Cargando…"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(bancos ?? []).map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.nombre}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errores.bancoId && <p className="text-xs text-destructive">{errores.bancoId}</p>}
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label>Tipo de cuenta</Label>
          <Select value={datos.tipoCuenta} onValueChange={(v) => poner({ tipoCuenta: String(v ?? "") })} disabled={ocupado}>
            <SelectTrigger className="w-full" aria-invalid={!!errores.tipoCuenta}>
              <SelectValue>
                {ETIQUETA_TIPO_CUENTA[datos.tipoCuenta as keyof typeof ETIQUETA_TIPO_CUENTA] ?? "Escoge"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {TIPOS_CUENTA_TERCERO.map((t) => (
                <SelectItem key={t} value={t}>
                  {ETIQUETA_TIPO_CUENTA[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {errores.tipoCuenta && <p className="text-xs text-destructive">{errores.tipoCuenta}</p>}
        </div>
        {campoTexto("numeroCuenta", "Número de cuenta", { numerico: true })}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-cert`}>Certificación bancaria</Label>
        <input
          id={`${id}-cert`}
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          disabled={ocupado}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null
            const problema = f ? revisarArchivoTercero(f, "La certificación") : null
            if (problema) {
              setErrores((x) => ({ ...x, certificacion: problema }))
              setCertificacion(null)
              e.target.value = ""
              return
            }
            setErrores((x) => ({ ...x, certificacion: undefined }))
            setCertificacion(f)
          }}
          className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm"
        />
        {errores.certificacion && <p className="text-xs text-destructive">{errores.certificacion}</p>}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancelar && (
          <Button type="button" variant="outline" size="sm" onClick={onCancelar} disabled={ocupado}>
            Cancelar
          </Button>
        )}
        <Button type="button" size="sm" onClick={confirmar} disabled={ocupado || comprobando}>
          {ocupado && <Loader2 className="size-4 animate-spin" />} Usar este titular
        </Button>
      </div>
    </div>
  )
}

// Aviso que acompaña a un titular escrito a mano.
export function AvisoTitularManual() {
  return (
    <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      Titular escrito a mano: Financiera verificará la cuenta con la certificación bancaria. Hasta entonces el pago no
      pasa a liquidar.
    </p>
  )
}
