"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2, Send, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { BadgePolizaContrato } from "@/components/badge-poliza"
import { ETIQUETA_POLIZA_CONTRATO } from "@/lib/polizas"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { DetalleSolicitudContrato, fechaContrato, tituloTipoContrato } from "@/components/detalle-solicitud-contrato"
import { useProyectoActual } from "@/components/proyecto-provider"
import { BotonModificarContrato } from "@/components/boton-modificar-contrato"
import { guardarMinutaPendiente } from "@/components/minuta-comun"
import { MinutaSegunTipo } from "@/components/minuta-segun-tipo"
import {
  CLASE_ETAPA_CONTRATO,
  ETIQUETA_ETAPA_CONTRATO,
  TIPOS_CON_MINUTA,
  etapaContrato,
  minutaEditable,
  nombreTipoContrato,
  pesos,
  type SolicitudContratoDetalle,
  type SolicitudContratoFila,
} from "@/lib/contratos"
import {
  enviarMinutaGerencia,
  listarSolicitudesPreaprobacion,
  preaprobarYEnviarMinuta,
  resolverSolicitudContrato,
  type AccionPreaprobacion,
  type GrupoPreaprobacion,
} from "@/app/(app)/contratos/pre-aprobacion/actions"

// ---------------------------------------------------------------------------
// Pre-aprobación: Jurídica revisa solicitudes de todos sus proyectos (no
// depende del proyecto actual) y las devuelve, rechaza o pre-aprueba. Pre-aprobar
// envía también la minuta a Gerencia (Aprobación de contratos) en el mismo
// paso; una minuta devuelta se corrige y se envía otra vez.
// ---------------------------------------------------------------------------

// Devueltas junta las devueltas al director y las minutas devueltas por
// Gerencia; la columna Estado dice cuál es cuál.
const FILTROS: { valor: GrupoPreaprobacion | "todas"; etiqueta: string }[] = [
  { valor: "por_revisar", etiqueta: "Por revisar" },
  { valor: "devueltas", etiqueta: "Devueltas" },
  { valor: "en_subgerencia", etiqueta: "En Gerencia" },
  { valor: "aprobados", etiqueta: "Aprobados" },
  { valor: "rechazadas", etiqueta: "Rechazadas" },
  { valor: "todas", etiqueta: "Todas" },
]

type AccionVista = AccionPreaprobacion | "enviar"

const TEXTO_ACCION: Record<AccionVista, { titulo: string; explicacion: string; boton: string; pideMotivo: boolean }> = {
  aprobar: {
    titulo: "Pre-aprobar y enviar a Gerencia",
    explicacion:
      "La solicitud queda pre-aprobada y su minuta pasa a Gerencia (Aprobación de contratos). Revisa antes la pestaña Minuta: se envía como está ahí (los cambios se guardan solos). Mientras Gerencia la revisa no se puede editar.",
    boton: "Pre-aprobar y enviar",
    pideMotivo: false,
  },
  devolver: {
    titulo: "Devolver para corregir",
    explicacion: "Vuelve al director con este motivo; la corrige y la reenvía con el mismo código. Mientras tanto sigue reservando su cantidad del presupuesto.",
    boton: "Devolver",
    pideMotivo: true,
  },
  rechazar: {
    titulo: "Rechazar solicitud",
    explicacion: "Es definitivo: la solicitud se cierra y su cantidad vuelve a estar disponible en el presupuesto.",
    boton: "Rechazar",
    pideMotivo: true,
  },
  enviar: {
    titulo: "Enviar minuta otra vez a Gerencia",
    explicacion:
      "Se envía la minuta como está en pantalla (los cambios se guardan solos). Mientras Gerencia la revisa no se puede editar; si la devuelve, la corriges y la envías otra vez.",
    boton: "Enviar",
    pideMotivo: false,
  },
}

// El contrato general no reserva presupuesto ni tiene pestaña Minuta: su hoja es la minuta.
const EXPLICACION_GENERAL: Partial<Record<AccionVista, string>> = {
  aprobar:
    "El contrato queda pre-aprobado y pasa a Gerencia (Aprobación de contratos). Mientras Gerencia lo revisa no se puede editar.",
  devolver: "Vuelve al director con este motivo; lo corrige y lo reenvía con el mismo código.",
  rechazar: "Es definitivo: el contrato se cierra.",
  enviar: "Mientras Gerencia lo revisa no se puede editar; si lo devuelve, lo corriges y lo envías otra vez.",
}

export function PreaprobacionContratosView({ puedeResolver, verInicial }: { puedeResolver: boolean; verInicial: string | null }) {
  const router = useRouter()
  const { proyectos } = useProyectoActual()
  const [filtro, setFiltro] = useState<GrupoPreaprobacion | "todas">("por_revisar")
  const [proyectoId, setProyectoId] = useState("")
  const [solicitudes, setSolicitudes] = useState<SolicitudContratoFila[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [detalleId, setDetalleId] = useState<string | null>(verInicial)
  const [accion, setAccion] = useState<{ tipo: AccionVista; detalle: SolicitudContratoDetalle } | null>(null)
  const [motivo, setMotivo] = useState("")
  const [procesando, setProcesando] = useState(false)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)

  function cargar() {
    listarSolicitudesPreaprobacion({ grupo: filtro === "todas" ? undefined : filtro, proyectoId: proyectoId || undefined })
      .then((lista: SolicitudContratoFila[]) => setSolicitudes(lista))
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar las solicitudes."))
  }
  useEffect(cargar, [filtro, proyectoId])

  // Al cambiar un filtro se vacía la lista (muestra "Cargando...") y el
  // efecto de arriba vuelve a consultar.
  function cambiarFiltro(valor: GrupoPreaprobacion | "todas") {
    setSolicitudes(null)
    setError(null)
    setFiltro(valor)
  }
  function cambiarProyecto(valor: string) {
    setSolicitudes(null)
    setError(null)
    setProyectoId(valor)
  }

  const columnas: ColumnaExcel<SolicitudContratoFila>[] = useMemo(
    () => [
      {
        clave: "numero",
        titulo: "Contrato",
        ancho: 120,
        fija: true,
        texto: (s) => s.codigo,
        // Enlace: abre la solicitud con un clic (la fila sigue abriendo con doble clic).
        celda: (s) => (
          <button
            type="button"
            onClick={() => setDetalleId(s.id)}
            title={`Revisar la solicitud ${s.codigo}`}
            className="cursor-pointer rounded-sm font-medium tabular-nums text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-primary"
          >
            {s.codigo}
          </button>
        ),
      },
      { clave: "proyecto", titulo: "Proyecto", ancho: 150, texto: (s) => s.proyectoCodigo ?? s.proyectoNombre ?? "" },
      { clave: "tipo", titulo: "Tipo", ancho: 190, texto: (s) => (s.clase === "general" ? `General · ${nombreTipoContrato(s)}` : tituloTipoContrato(s.tipo)) },
      { clave: "contratista", titulo: "Contratista", ancho: 200, texto: (s) => s.contratistaNombre },
      { clave: "objeto", titulo: "Objeto", ancho: 240, flexible: true, texto: (s) => s.objeto },
      { clave: "valor", titulo: "Valor", ancho: 150, alinear: "right", texto: (s) => pesos(s.valor), claseCelda: "tabular-nums" },
      {
        clave: "estado",
        titulo: "Estado",
        ancho: 190,
        alinear: "center",
        texto: (s) => ETIQUETA_ETAPA_CONTRATO[etapaContrato(s)],
        celda: (s) => (
          <Badge variant="outline" className={CLASE_ETAPA_CONTRATO[etapaContrato(s)]}>
            {ETIQUETA_ETAPA_CONTRATO[etapaContrato(s)]}
          </Badge>
        ),
      },
      {
        clave: "otrosi",
        titulo: "Otrosí",
        ancho: 80,
        alinear: "center",
        texto: (s) => (s.otrosisAprobados ? String(s.otrosisAprobados) : ""),
        celda: (s) =>
          s.otrosisAprobados ? (
            <Badge variant="outline" className="border-transparent bg-violet-100 text-violet-800" title="Otrosí aprobados: ábrelo para verlos">
              {s.otrosisAprobados}
            </Badge>
          ) : null,
      },
      {
        clave: "poliza",
        titulo: "Póliza",
        ancho: 150,
        alinear: "center",
        texto: (s) => (s.polizaEstado ? ETIQUETA_POLIZA_CONTRATO[s.polizaEstado] : ""),
        celda: (s) => <BadgePolizaContrato estado={s.polizaEstado} />,
      },
      { clave: "solicitante", titulo: "Solicitado por", ancho: 150, texto: (s) => s.solicitadoPorNombre ?? "" },
      { clave: "enviada", titulo: "Enviada", ancho: 110, texto: (s) => fechaContrato(s.enviadoAt), claseCelda: "tabular-nums" },
    ],
    []
  )

  function cerrarDetalle() {
    setDetalleId(null)
    if (verInicial) router.replace("/contratos/pre-aprobacion")
  }

  async function confirmar() {
    if (!accion) return
    const texto = TEXTO_ACCION[accion.tipo]
    if (texto.pideMotivo && !motivo.trim()) {
      setErrorAccion("Escribe el motivo.")
      return
    }
    setProcesando(true)
    setErrorAccion(null)
    try {
      // Lo que esté en pantalla sin guardar se guarda antes de enviarla.
      if (accion.tipo !== "rechazar") {
        const problema = await guardarMinutaPendiente()
        if (problema) throw new Error(`No se pudo guardar la minuta: ${problema}`)
      }
      if (accion.tipo === "enviar") await enviarMinutaGerencia(accion.detalle.id)
      else if (accion.tipo === "aprobar") await preaprobarYEnviarMinuta(accion.detalle.id)
      else await resolverSolicitudContrato(accion.detalle.id, accion.tipo, motivo)
      const n = accion.detalle.codigo
      setAviso(
        accion.tipo === "enviar"
          ? `Minuta del contrato ${n} enviada a Gerencia.`
          : accion.tipo === "aprobar"
          ? `Solicitud ${n} pre-aprobada y enviada a Gerencia.`
          : accion.tipo === "devolver"
            ? `Solicitud ${n} devuelta al director.`
            : `Solicitud ${n} rechazada.`
      )
      setAccion(null)
      setMotivo("")
      cerrarDetalle()
      cargar()
    } catch (e) {
      setErrorAccion(e instanceof Error ? e.message : "No se pudo completar la acción.")
    } finally {
      setProcesando(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <EncabezadoPagina
        titulo="Pre aprobación de contratos"
        subtitulo="Revisa las solicitudes de los directores: pre-aprueba y envía a Gerencia, devuelve para corregir o rechaza."
      />
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Estado">
            {FILTROS.map((f) => (
              <Button key={f.valor} size="sm" role="tab" aria-selected={filtro === f.valor} variant={filtro === f.valor ? "default" : "outline"} onClick={() => cambiarFiltro(f.valor)}>
                {f.etiqueta}
              </Button>
            ))}
          </div>
          <select
            aria-label="Proyecto"
            value={proyectoId}
            onChange={(e) => cambiarProyecto(e.target.value)}
            className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <option value="">Todos los proyectos</option>
            {proyectos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.codigo ? `${p.codigo} — ${p.nombre}` : p.nombre}
              </option>
            ))}
          </select>
          {solicitudes && (
            <span className="ml-auto text-sm text-muted-foreground tabular-nums">
              {solicitudes.length} {solicitudes.length === 1 ? "solicitud" : "solicitudes"}
            </span>
          )}
        </div>

        {aviso && (
          <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <CheckCircle2 className="size-4" /> {aviso}
          </div>
        )}
        {error && <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>}

        {solicitudes === null && !error ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Cargando solicitudes...
          </div>
        ) : solicitudes && solicitudes.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            {filtro === "por_revisar" ? "No hay solicitudes por revisar." : "No hay solicitudes con este filtro."}
          </div>
        ) : (
          solicitudes && (
            <TablaExcel
              filas={solicitudes}
              columnas={columnas}
              claveFila={(s) => s.id}
              onDobleClickFila={(s) => setDetalleId(s.id)}
              tituloFila="Doble clic para revisar la solicitud"
              tarjeta={{
                titulo: (s) => (
                  <button type="button" className="text-left hover:underline" onClick={() => setDetalleId(s.id)}>
                    {s.codigo} · {s.contratistaNombre}
                  </button>
                ),
                subtitulo: (s) => `${tituloTipoContrato(s.tipo)} · ${s.proyectoCodigo ?? s.proyectoNombre ?? ""}`,
                esquina: (s) => columnas.find((c) => c.clave === "estado")!.celda!(s),
                campos: ["objeto", "valor", "solicitante", "enviada"],
              }}
            />
          )
        )}
      </main>

      <DetalleSolicitudContrato
        id={detalleId}
        onCerrar={cerrarDetalle}
        minuta={(d) => <MinutaSegunTipo detalle={d} puedeEditar={puedeResolver && minutaEditable(d)} />}
        acciones={(d) =>
          d.estado === "pre_aprobacion" && puedeResolver ? (
            <>
              <Button variant="outline" className="border-red-300 text-red-700 hover:bg-red-50" onClick={() => setAccion({ tipo: "rechazar", detalle: d })}>
                <XCircle className="size-4" /> Rechazar
              </Button>
              <Button variant="outline" className="border-orange-300 text-orange-800 hover:bg-orange-50" onClick={() => setAccion({ tipo: "devolver", detalle: d })}>
                <Undo2 className="size-4" /> Devolver
              </Button>
              <Button onClick={() => setAccion({ tipo: "aprobar", detalle: d })}>
                <CheckCircle2 className="size-4" /> Pre-aprobar y enviar a Gerencia
              </Button>
            </>
          ) : d.estado === "aprobada" && puedeResolver && minutaEditable(d) && (d.clase === "general" || TIPOS_CON_MINUTA.has(d.tipo)) ? (
            <Button onClick={() => setAccion({ tipo: "enviar", detalle: d })}>
              <Send className="size-4" /> {d.minutaEstado === "devuelta" ? "Enviar otra vez a Gerencia" : "Enviar a Gerencia"}
            </Button>
          ) : d.estado === "aprobada" && puedeResolver && (d.minutaEstado === "en_revision" || d.minutaEstado === "aprobada") ? (
            // Antes de aprobar la póliza (20270101000800): la minuta vuelve a Jurídica.
            <BotonModificarContrato
              contratoId={d.id}
              parte="minuta"
              onReabierto={() => {
                cerrarDetalle()
                setAviso(`${d.numeroContrato ?? d.codigo}: minuta reabierta. Ábrela, edítala y envíala otra vez a Gerencia.`)
                cargar()
              }}
            />
          ) : null
        }
      />

      <Dialog
        open={accion !== null}
        onOpenChange={(abierto) => {
          if (!abierto && !procesando) {
            setAccion(null)
            setMotivo("")
            setErrorAccion(null)
          }
        }}
      >
        <DialogContent>
          {accion && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {TEXTO_ACCION[accion.tipo].titulo} · {accion.detalle.codigo}
                </DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">
                {accion.detalle.contratistaNombre} · {pesos(accion.detalle.valor)}.{" "}
                {(accion.detalle.clase === "general" && EXPLICACION_GENERAL[accion.tipo]) || TEXTO_ACCION[accion.tipo].explicacion}
              </p>
              {TEXTO_ACCION[accion.tipo].pideMotivo && (
                <div className="space-y-1">
                  <label htmlFor="motivo-preaprobacion" className="text-xs font-medium text-muted-foreground">
                    Motivo *
                  </label>
                  <textarea
                    id="motivo-preaprobacion"
                    rows={3}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    autoFocus
                    disabled={procesando}
                    placeholder={accion.tipo === "devolver" ? "Qué debe corregir el director" : "Por qué se rechaza"}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              )}
              {errorAccion && <p className="text-sm text-destructive">{errorAccion}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setAccion(null)} disabled={procesando}>
                  Cancelar
                </Button>
                <Button
                  variant={accion.tipo === "rechazar" ? "destructive" : "default"}
                  onClick={confirmar}
                  disabled={procesando || (TEXTO_ACCION[accion.tipo].pideMotivo && !motivo.trim())}
                >
                  {procesando && <Loader2 className="size-4 animate-spin" />}
                  {TEXTO_ACCION[accion.tipo].boton}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
