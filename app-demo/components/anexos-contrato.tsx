"use client"

import { useEffect, useRef, useState } from "react"
import { Eye, Loader2, Paperclip, Plus, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { confirmar } from "@/components/ui/confirmar"
import { createClient } from "@/lib/supabase/client"
import { formatearFechaSinHora } from "@/lib/fechas"
import {
  ACEPTA_ANEXO_CONTRATO,
  MAX_ANEXOS_CONTRATO,
  MAX_DESCRIPCION_ANEXO,
  anexoSeVeEnVisor,
  descripcionAnexo,
  rutaAnexoContrato,
  tamanoLegible,
  validarAnexoContrato,
  type AnexoContrato,
  type AnexoNuevo,
  type AnexosDeContrato,
} from "@/lib/anexos-contrato"
import {
  agregarAnexoContrato,
  eliminarAnexoContrato,
  enlaceAnexoContrato,
  listarAnexosContrato,
} from "@/app/(app)/contratos/solicitar/actions"

// Anexos adicionales del contrato (20270101009000): uno o más archivos que Jurídica
// pida aparte de los documentos del tipo de contrato.

export type DocumentoEnVisorAnexo = { titulo: string; nombreArchivo: string; mime: string; cargarUrl: () => Promise<string> }

// Sube los anexos a la carpeta del contrato y los registra. Devuelve los errores
// (uno por archivo que no se pudo); los que sí, quedan.
export async function subirAnexosContrato(contratoId: string, anexos: AnexoNuevo[]): Promise<string[]> {
  const supabase = createClient()
  const errores: string[] = []
  for (const { archivo, descripcion } of anexos) {
    const ruta = rutaAnexoContrato(contratoId, archivo, crypto.randomUUID())
    let subido = false
    try {
      const { error } = await supabase.storage.from("contratos").upload(ruta, archivo, { contentType: archivo.type, upsert: false })
      if (error) throw new Error(error.message)
      subido = true
      await agregarAnexoContrato(contratoId, {
        ruta,
        nombreArchivo: archivo.name,
        mime: archivo.type,
        tamano: archivo.size,
        descripcion: descripcionAnexo(descripcion),
      })
    } catch (e) {
      if (subido) await supabase.storage.from("contratos").remove([ruta])
      errores.push(`${archivo.name}: ${e instanceof Error ? e.message : "no se pudo adjuntar"}`)
    }
  }
  return errores
}

// Lista de anexos por subir, con su descripción (formulario y detalle).
function ListaAnexosNuevos({
  anexos,
  onCambio,
  disabled,
}: {
  anexos: AnexoNuevo[]
  onCambio: (anexos: AnexoNuevo[]) => void
  disabled?: boolean
}) {
  if (anexos.length === 0) return null
  return (
    <ul className="space-y-1.5">
      {anexos.map((a, i) => (
        <li key={`${a.archivo.name}-${i}`} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
          <Paperclip className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 max-w-[14rem] truncate" title={a.archivo.name}>
            {a.archivo.name}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{tamanoLegible(a.archivo.size)}</span>
          <Input
            value={a.descripcion}
            maxLength={MAX_DESCRIPCION_ANEXO}
            placeholder="¿Qué es? (opcional)"
            className="h-8 min-w-[10rem] flex-1"
            disabled={disabled}
            onChange={(e) => onCambio(anexos.map((x, k) => (k === i ? { ...x, descripcion: e.target.value } : x)))}
          />
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            disabled={disabled}
            onClick={() => onCambio(anexos.filter((_, k) => k !== i))}
            aria-label={`Quitar ${a.archivo.name}`}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </li>
      ))}
    </ul>
  )
}

// Selector oculto de archivos: valida y avisa por onError.
function useSelectorAnexos(maximo: number, actuales: number, onNuevos: (archivos: File[]) => void, onError: (m: string | null) => void) {
  const ref = useRef<HTMLInputElement>(null)
  const input = (
    <input
      ref={ref}
      type="file"
      multiple
      accept={ACEPTA_ANEXO_CONTRATO}
      className="hidden"
      onChange={(e) => {
        const nuevos = Array.from(e.target.files ?? [])
        e.target.value = ""
        if (nuevos.length === 0) return
        const problema = nuevos.map(validarAnexoContrato).find(Boolean) ?? null
        if (problema) {
          onError(problema)
          return
        }
        if (actuales + nuevos.length > maximo) {
          onError(`Un contrato puede tener máximo ${MAX_ANEXOS_CONTRATO} anexos adicionales.`)
          return
        }
        onError(null)
        onNuevos(nuevos)
      }}
    />
  )
  return { abrir: () => ref.current?.click(), input }
}

// Elegir anexos en el formulario de un contrato nuevo (se suben al guardarlo).
export function CampoAnexosContratoNuevos({
  anexos,
  onCambio,
  disabled,
}: {
  anexos: AnexoNuevo[]
  onCambio: (anexos: AnexoNuevo[]) => void
  disabled?: boolean
}) {
  const [error, setError] = useState<string | null>(null)
  const { abrir, input } = useSelectorAnexos(MAX_ANEXOS_CONTRATO, anexos.length, (n) => onCambio([...anexos, ...n.map((archivo) => ({ archivo, descripcion: "" }))]), setError)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Anexos adicionales (opcional)</p>
        <Button type="button" size="sm" variant="outline" disabled={disabled || anexos.length >= MAX_ANEXOS_CONTRATO} onClick={abrir}>
          <Plus className="mr-1.5 h-4 w-4" /> Adjuntar archivo
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Lo que Jurídica pida aparte de los documentos de arriba. PDF, imagen, Excel o Word; hasta {MAX_ANEXOS_CONTRATO}, de 10 MB
        cada uno.
      </p>
      <ListaAnexosNuevos anexos={anexos} onCambio={onCambio} disabled={disabled} />
      {error && <p className="text-xs text-destructive">{error}</p>}
      {input}
    </div>
  )
}

// Anexos de un contrato que ya existe: ver, añadir (quien pide contratos o Jurídica)
// y quitar (quien lo subió). La base revisa todo otra vez.
export function AnexosContrato({
  contratoId,
  onVer,
  titulo = "Anexos adicionales",
}: {
  contratoId: string
  onVer?: (d: DocumentoEnVisorAnexo) => void
  titulo?: string
}) {
  const [datos, setDatos] = useState<AnexosDeContrato | null>(null)
  const [nuevos, setNuevos] = useState<AnexoNuevo[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function cargar() {
    listarAnexosContrato(contratoId)
      .then((d: AnexosDeContrato) => setDatos(d))
      .catch(() => setDatos({ anexos: [], puedeAgregar: false, puedeQuitar: false }))
  }
  useEffect(() => {
    let vigente = true
    listarAnexosContrato(contratoId)
      .then((d: AnexosDeContrato) => vigente && setDatos(d))
      .catch(() => vigente && setDatos({ anexos: [], puedeAgregar: false, puedeQuitar: false }))
    return () => {
      vigente = false
    }
  }, [contratoId])

  const total = (datos?.anexos.length ?? 0) + nuevos.length
  const { abrir, input } = useSelectorAnexos(
    MAX_ANEXOS_CONTRATO,
    total,
    (n) => setNuevos((prev) => [...prev, ...n.map((archivo) => ({ archivo, descripcion: "" }))]),
    setError
  )

  async function ver(a: AnexoContrato) {
    if (onVer && anexoSeVeEnVisor(a.mime)) {
      onVer({
        titulo: a.descripcion || "Anexo adicional",
        nombreArchivo: a.nombreArchivo,
        mime: a.mime ?? "application/pdf",
        cargarUrl: () => enlaceAnexoContrato(a.id),
      })
      return
    }
    // Excel o Word: se abre aparte (la pestaña antes del enlace, si no el navegador la bloquea).
    const ventana = window.open("", "_blank")
    try {
      const url = await enlaceAnexoContrato(a.id)
      if (ventana) ventana.location.href = url
      else window.open(url, "_blank", "noopener")
    } catch (e) {
      ventana?.close()
      setError(e instanceof Error ? e.message : "No se pudo abrir el anexo.")
    }
  }

  async function guardarNuevos() {
    setOcupado(true)
    setError(null)
    const errores = await subirAnexosContrato(contratoId, nuevos)
    setNuevos([])
    if (errores.length > 0) setError(errores.join("\n"))
    setOcupado(false)
    cargar()
  }

  async function quitar(a: AnexoContrato) {
    if (!(await confirmar(`Se quita el anexo "${a.descripcion || a.nombreArchivo}" del contrato.`, { titulo: "Quitar anexo", boton: "Quitar" }))) return
    setOcupado(true)
    setError(null)
    try {
      await eliminarAnexoContrato(a.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo quitar el anexo.")
    } finally {
      setOcupado(false)
      cargar()
    }
  }

  if (datos === null) {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" /> Cargando anexos…
      </p>
    )
  }
  if (datos.anexos.length === 0 && !datos.puedeAgregar) return null
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase">{titulo}</h3>
        {datos.puedeAgregar && total < MAX_ANEXOS_CONTRATO && (
          <Button type="button" size="sm" variant="outline" className="h-7" disabled={ocupado} onClick={abrir}>
            <Plus className="mr-1.5 h-4 w-4" /> Añadir anexo
          </Button>
        )}
      </div>
      {datos.anexos.length === 0 ? (
        <p className="text-xs text-muted-foreground">Sin anexos adicionales.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {datos.anexos.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="truncate" title={a.descripcion ? `${a.descripcion} · ${a.nombreArchivo}` : a.nombreArchivo}>
                  {a.descripcion ? <span className="font-medium">{a.descripcion}</span> : a.nombreArchivo}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {[a.descripcion ? a.nombreArchivo : null, tamanoLegible(a.tamano), a.subidoPorNombre, formatearFechaSinHora(a.creadoEn)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" onClick={() => ver(a)}>
                <Eye className="size-4" /> Ver
              </Button>
              {datos.puedeQuitar && a.esMio && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 text-destructive hover:text-destructive"
                  disabled={ocupado}
                  onClick={() => quitar(a)}
                >
                  Quitar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {nuevos.length > 0 && (
        <div className="space-y-2 rounded-md border border-dashed p-2">
          <ListaAnexosNuevos anexos={nuevos} onCambio={setNuevos} disabled={ocupado} />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={ocupado} onClick={() => setNuevos([])}>
              Cancelar
            </Button>
            <Button type="button" size="sm" disabled={ocupado} onClick={guardarNuevos}>
              {ocupado ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
              Subir {nuevos.length === 1 ? "anexo" : `${nuevos.length} anexos`}
            </Button>
          </div>
        </div>
      )}
      {error && <p className="whitespace-pre-line text-xs text-destructive">{error}</p>}
      {input}
    </div>
  )
}
