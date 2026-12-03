"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CheckCircle2, Loader2, PenLine, Undo2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { BadgePolizaContrato } from "@/components/badge-poliza"
import { ETIQUETA_POLIZA_CONTRATO } from "@/lib/polizas"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { DetalleSolicitudContrato, fechaContrato, tituloTipoContrato } from "@/components/detalle-solicitud-contrato"
import { MinutaSoloPdf } from "@/components/minuta-solo-pdf"
import { useProyectoActual } from "@/components/proyecto-provider"
import {
  CLASE_ESTADO_MINUTA,
  ETIQUETA_ESTADO_MINUTA,
  nombreTipoContrato,
  pesos,
  type EstadoMinuta,
  type SolicitudContratoDetalle,
  type SolicitudContratoFila,
} from "@/lib/contratos"
import {
  listarContratosSobreTope,
  listarMinutasGerencia,
  resolverAutorizacionTope,
  resolverMinutaContrato,
  type AccionMinuta,
  type AccionTope,
} from "@/app/(app)/contratos/aprobacion-minutas/actions"
import { firmaRepresentanteContrato } from "@/app/(app)/contratos/representantes/actions"
import { RepresentantesLegalesView } from "@/components/representantes-legales-view"
import { textoFirmaRepresentante, type FirmaRepresentanteContrato } from "@/lib/representantes"

// ---------------------------------------------------------------------------
// Aprobación de contratos (ruta /contratos/aprobacion-minutas): Gerencia
// revisa las minutas que envía Jurídica, de
// todos sus proyectos (no depende del proyecto actual), y las aprueba o las
// devuelve con motivo. Al aprobar, el contrato recibe su número CJ y ya se le
// pueden hacer actas. La minuta se ve solo en PDF (sin el editor de Jurídica).
// ---------------------------------------------------------------------------

// "sobre_tope": solicitudes con actividades por encima del tope que esperan
// la autorización de Gerencia (20270101004200).
type Filtro = EstadoMinuta | "todas" | "sobre_tope"

const FILTROS: { valor: Filtro; etiqueta: string }[] = [
  { valor: "en_revision", etiqueta: "Por aprobar" },
  { valor: "sobre_tope", etiqueta: "Sobre el tope" },
  { valor: "devuelta", etiqueta: "Devueltas" },
  { valor: "aprobada", etiqueta: "Aprobadas" },
  { valor: "todas", etiqueta: "Todas" },
]

type Accion = AccionMinuta | `tope_${AccionTope}`

const TEXTO_ACCION: Record<Accion, { titulo: string; explicacion: string; boton: string; pideMotivo: boolean }> = {
  tope_autorizar: {
    titulo: "Autorizar sobre el tope",
    explicacion: "La solicitud sigue a pre-aprobación de Jurídica con estos valores y cantidades. Quien la pidió recibe una notificación.",
    boton: "Autorizar",
    pideMotivo: false,
  },
  tope_devolver: {
    titulo: "Devolver solicitud",
    explicacion: "Vuelve a quien la pidió con este motivo; la corrige (por ejemplo, ajusta los valores) y la envía otra vez.",
    boton: "Devolver",
    pideMotivo: true,
  },
  tope_rechazar: {
    titulo: "Rechazar solicitud",
    explicacion: "Es definitivo: la solicitud queda rechazada y libera lo que reservaba del presupuesto.",
    boton: "Rechazar",
    pideMotivo: true,
  },
  aprobar: {
    titulo: "Aprobar minuta",
    explicacion: "Es definitivo: el contrato recibe su número y ya se le pueden hacer actas. Jurídica y quien pidió el contrato reciben una notificación.",
    boton: "Aprobar",
    pideMotivo: false,
  },
  devolver: {
    titulo: "Devolver minuta",
    explicacion: "Vuelve a Jurídica con este motivo; la corrige y la envía otra vez.",
    boton: "Devolver",
    pideMotivo: true,
  },
}

const etiquetaMinuta = (s: SolicitudContratoFila) =>
  s.estado === "por_autorizar" ? "Por autorizar (sobre el tope)" : ETIQUETA_ESTADO_MINUTA[s.minutaEstado ?? "elaboracion"]

export function AprobacionMinutasView({
  puedeResolver,
  puedeAutorizarTope = false,
  verInicial,
  vistaInicial = null,
}: {
  puedeResolver: boolean
  puedeAutorizarTope?: boolean
  verInicial: string | null
  vistaInicial?: "sobre_tope" | null
}) {
  const router = useRouter()
  const { proyectos } = useProyectoActual()
  const [filtro, setFiltro] = useState<Filtro>(vistaInicial ?? "en_revision")
  const [proyectoId, setProyectoId] = useState("")
  const [minutas, setMinutas] = useState<SolicitudContratoFila[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [detalleId, setDetalleId] = useState<string | null>(verInicial)
  const [accion, setAccion] = useState<{ tipo: Accion; detalle: SolicitudContratoDetalle } | null>(null)
  const [motivo, setMotivo] = useState("")
  const [procesando, setProcesando] = useState(false)
  const [errorAccion, setErrorAccion] = useState<string | null>(null)

  function cargar() {
    const consulta =
      filtro === "sobre_tope"
        ? listarContratosSobreTope(proyectoId || undefined)
        : listarMinutasGerencia({ estado: filtro === "todas" ? undefined : filtro, proyectoId: proyectoId || undefined })
    consulta
      .then((lista: SolicitudContratoFila[]) => setMinutas(lista))
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar las minutas."))
  }
  useEffect(cargar, [filtro, proyectoId])

  function cambiarFiltro(valor: Filtro) {
    setMinutas(null)
    setError(null)
    setFiltro(valor)
  }
  function cambiarProyecto(valor: string) {
    setMinutas(null)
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
        celda: (s) => (
          <button
            type="button"
            onClick={() => setDetalleId(s.id)}
            title={`Revisar la minuta del contrato ${s.codigo}`}
            className="cursor-pointer rounded-sm font-medium tabular-nums text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-primary"
          >
            {s.codigo}
          </button>
        ),
      },
      { clave: "contrato", titulo: "Contrato", ancho: 120, texto: (s) => s.numeroContrato ?? "" },
      { clave: "proyecto", titulo: "Proyecto", ancho: 150, texto: (s) => s.proyectoCodigo ?? s.proyectoNombre ?? "" },
      { clave: "tipo", titulo: "Tipo", ancho: 190, texto: (s) => (s.clase === "general" ? `General · ${nombreTipoContrato(s)}` : tituloTipoContrato(s.tipo)) },
      { clave: "contratista", titulo: "Contratista", ancho: 200, texto: (s) => s.contratistaNombre },
      { clave: "objeto", titulo: "Objeto", ancho: 240, flexible: true, texto: (s) => s.objeto },
      { clave: "valor", titulo: "Valor", ancho: 150, alinear: "right", texto: (s) => pesos(s.valor), claseCelda: "tabular-nums" },
      {
        clave: "estado",
        titulo: "Minuta",
        ancho: 170,
        alinear: "center",
        texto: etiquetaMinuta,
        celda: (s) => (
          <Badge
            variant="outline"
            className={s.estado === "por_autorizar" ? "border-transparent bg-violet-100 text-violet-800" : CLASE_ESTADO_MINUTA[s.minutaEstado ?? "elaboracion"]}
          >
            {etiquetaMinuta(s)}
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
      // Sobre el tope: la envía el director (todavía no hay minuta).
      {
        clave: "enviadaPor",
        titulo: "Enviada por",
        ancho: 150,
        texto: (s) => (s.estado === "por_autorizar" ? s.solicitadoPorNombre : s.minutaEnviadaPorNombre) ?? "",
      },
      {
        clave: "enviada",
        titulo: "Enviada",
        ancho: 110,
        texto: (s) => {
          const fecha = s.estado === "por_autorizar" ? s.enviadoAt : s.minutaEnviadaAt
          return fecha ? fechaContrato(fecha) : ""
        },
        claseCelda: "tabular-nums",
      },
    ],
    []
  )

  function cerrarDetalle() {
    setDetalleId(null)
    if (verInicial) router.replace("/contratos/aprobacion-minutas")
  }

  // Antes de aprobar: quién firma como representante legal (o qué falta).
  const [firmaRL, setFirmaRL] = useState<{ id: string; firma: FirmaRepresentanteContrato } | null>(null)
  const idAprobar = accion?.tipo === "aprobar" && accion.detalle.clase !== "general" ? accion.detalle.id : null
  useEffect(() => {
    if (!idAprobar) return
    let vigente = true
    firmaRepresentanteContrato(idAprobar)
      .then((firma: FirmaRepresentanteContrato) => vigente && setFirmaRL({ id: idAprobar, firma }))
      // Si no se pudo revisar, se dice (antes no salía ningún aviso); aprobar
      // igual lo vuelve a revisar en la base.
      .catch(() =>
        vigente &&
        setFirmaRL({
          id: idAprobar,
          firma: { estado: "sin_revisar" },
        })
      )
    return () => {
      vigente = false
    }
  }, [idAprobar])
  const avisoFirma = idAprobar && firmaRL?.id === idAprobar ? textoFirmaRepresentante(firmaRL.firma) : null
  // «Adjuntar firma de RL»: la firma de los representantes legales de las empresas.
  const [firmasRL, setFirmasRL] = useState(false)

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
      const n = accion.detalle.codigo
      if (accion.tipo === "aprobar" || accion.tipo === "devolver") {
        await resolverMinutaContrato(accion.detalle.id, accion.tipo, motivo)
        setAviso(accion.tipo === "aprobar" ? `Minuta del contrato ${n} aprobada.` : `Minuta del contrato ${n} devuelta a Jurídica.`)
      } else {
        const accionTope = accion.tipo.replace("tope_", "") as AccionTope
        await resolverAutorizacionTope(accion.detalle.id, accionTope, motivo)
        setAviso(
          accionTope === "autorizar"
            ? `Solicitud ${n} autorizada: sigue a pre-aprobación de Jurídica.`
            : accionTope === "devolver"
              ? `Solicitud ${n} devuelta a quien la pidió.`
              : `Solicitud ${n} rechazada.`
        )
      }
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
      <EncabezadoPagina titulo="Aprobación de contratos" subtitulo="Gerencia: revisa la minuta de los contratos que pre-aprobó Jurídica y apruébala o devuélvela para corregir." />
      <main className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Estado de la minuta">
            {FILTROS.map((f) => (
              <Button key={f.valor} size="sm" role="tab" aria-selected={filtro === f.valor} variant={filtro === f.valor ? "default" : "outline"} onClick={() => cambiarFiltro(f.valor)}>
                {f.etiqueta}
              </Button>
            ))}
          </div>
          {puedeResolver && (
            <Button size="sm" variant="outline" className="order-last ml-auto" onClick={() => setFirmasRL(true)}>
              <PenLine className="size-4" /> Adjuntar firma de RL
            </Button>
          )}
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
          {minutas && (
            <span className="ml-auto text-sm text-muted-foreground tabular-nums">
              {minutas.length} {minutas.length === 1 ? "minuta" : "minutas"}
            </span>
          )}
        </div>

        {aviso && (
          <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
            <CheckCircle2 className="size-4" /> {aviso}
          </div>
        )}
        {error && <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>}

        {minutas === null && !error ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Cargando minutas...
          </div>
        ) : minutas && minutas.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            {filtro === "en_revision"
              ? "No hay minutas por aprobar."
              : filtro === "sobre_tope"
                ? "No hay solicitudes por encima del tope esperando autorización."
                : "No hay minutas con este filtro."}
          </div>
        ) : (
          minutas && (
            <TablaExcel
              filas={minutas}
              columnas={columnas}
              claveFila={(s) => s.id}
              onDobleClickFila={(s) => setDetalleId(s.id)}
              tituloFila="Doble clic para revisar la minuta"
              tarjeta={{
                titulo: (s) => (
                  <button type="button" className="text-left hover:underline" onClick={() => setDetalleId(s.id)}>
                    {s.codigo} · {s.contratistaNombre}
                  </button>
                ),
                subtitulo: (s) => `${tituloTipoContrato(s.tipo)} · ${s.proyectoCodigo ?? s.proyectoNombre ?? ""}`,
                esquina: (s) => columnas.find((c) => c.clave === "estado")!.celda!(s),
                campos: ["objeto", "valor", "enviadaPor", "enviada"],
              }}
            />
          )
        )}
      </main>

      <DetalleSolicitudContrato
        id={detalleId}
        onCerrar={cerrarDetalle}
        // Sobre el tope todavía no hay minuta (va antes de Jurídica).
        minuta={(d) => (d.estado === "por_autorizar" ? null : <MinutaSoloPdf id={d.id} />)}
        acciones={(d) =>
          d.estado === "por_autorizar" && puedeAutorizarTope ? (
            <>
              <Button variant="outline" className="border-red-300 text-red-800 hover:bg-red-50" onClick={() => setAccion({ tipo: "tope_rechazar", detalle: d })}>
                <XCircle className="size-4" /> Rechazar
              </Button>
              <Button variant="outline" className="border-orange-300 text-orange-800 hover:bg-orange-50" onClick={() => setAccion({ tipo: "tope_devolver", detalle: d })}>
                <Undo2 className="size-4" /> Devolver
              </Button>
              <Button onClick={() => setAccion({ tipo: "tope_autorizar", detalle: d })}>
                <CheckCircle2 className="size-4" /> Autorizar
              </Button>
            </>
          ) : d.estado === "aprobada" && d.minutaEstado === "en_revision" && puedeResolver ? (
            <>
              <Button variant="outline" className="border-orange-300 text-orange-800 hover:bg-orange-50" onClick={() => setAccion({ tipo: "devolver", detalle: d })}>
                <Undo2 className="size-4" /> Devolver
              </Button>
              <Button onClick={() => setAccion({ tipo: "aprobar", detalle: d })}>
                <CheckCircle2 className="size-4" /> Aprobar minuta
              </Button>
            </>
          ) : null
        }
      />

      <Dialog open={firmasRL} onOpenChange={(a) => !a && setFirmasRL(false)}>
        <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-4xl overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Adjuntar firma de representante legal</DialogTitle>
          </DialogHeader>
          {firmasRL && <RepresentantesLegalesView puedeEditar />}
        </DialogContent>
      </Dialog>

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
                {accion.detalle.contratistaNombre} · {pesos(accion.detalle.valor)}. {TEXTO_ACCION[accion.tipo].explicacion}
              </p>
              {TEXTO_ACCION[accion.tipo].pideMotivo && (
                <div className="space-y-1">
                  <label htmlFor="motivo-minuta" className="text-xs font-medium text-muted-foreground">
                    Motivo *
                  </label>
                  <textarea
                    id="motivo-minuta"
                    rows={3}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    autoFocus
                    disabled={procesando}
                    placeholder={accion.tipo.startsWith("tope_") ? "Por qué no se autoriza" : "Qué debe corregir Jurídica en la minuta"}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              )}
              {avisoFirma && (
                <p className={`rounded-md border px-3 py-2 text-sm ${avisoFirma.bloquea ? "border-amber-300 bg-amber-50 text-amber-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}>
                  {avisoFirma.texto}
                </p>
              )}
              {errorAccion && <p className="text-sm text-destructive">{errorAccion}</p>}
              <DialogFooter>
                <Button variant="outline" onClick={() => setAccion(null)} disabled={procesando}>
                  Cancelar
                </Button>
                <Button onClick={confirmar} disabled={procesando || (TEXTO_ACCION[accion.tipo].pideMotivo && !motivo.trim()) || Boolean(avisoFirma?.bloquea)}>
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
