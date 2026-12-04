"use client"

// Revisión de dotación SST (20270101009500): requisiciones administrativas
// marcadas como dotación. SST las envía a Subgerencia o las devuelve con
// observaciones a quien las pidió, que las corrige y vuelven aquí.

import { useEffect, useState } from "react"
import { HardHat, Loader2, Send, Undo2 } from "lucide-react"
import { BadgeEstadoRequisicion } from "@/components/badge-requisicion"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { InsumosReqAdministrativa } from "@/components/insumos-req-administrativa"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { TablaExcel, useOrdenExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { AYUDA_DOBLE_CLIC, VentanaDetalle } from "@/components/ventana-detalle"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { valorDe } from "@/lib/caja-menor"
import { formatearFechaHora, formatearFechaSinHora } from "@/lib/fechas"
import { resumenInsumosBandeja, type ReqAdministrativaAprobacion } from "@/lib/req-administrativa-bandeja"
import { etapaReqAdministrativa, type SstEstado } from "@/lib/requisiciones-administrativas"
import { listarDotacionSst, puedeRevisarDotacionSst, revisarDotacionSst } from "./actions"

const FILTROS: { valor: SstEstado; etiqueta: string }[] = [
  { valor: "por_revisar", etiqueta: "Por revisar" },
  { valor: "devuelta", etiqueta: "Devueltas" },
  { valor: "aprobada", etiqueta: "Enviadas a Subgerencia" },
  { valor: null, etiqueta: "Todas" },
]

type Pagina = { filas: ReqAdministrativaAprobacion[]; hayMas: boolean }
const para = (r: ReqAdministrativaAprobacion) => (r.funcionamiento ? "FUNCIONAMIENTO" : r.proyecto)

// Aquí la compra no se ve: "Aprobada" es que Subgerencia ya la aprobó.
function Estado({ r }: { r: ReqAdministrativaAprobacion }) {
  if (r.estado !== "pendiente") return <BadgeEstadoRequisicion estado={r.estado} />
  const e = etapaReqAdministrativa({ estado: r.estado, estadoCompra: null, sstEstado: r.sst.estado })
  return (
    <Badge variant="outline" className={`min-h-6 px-3 text-xs ${e.clase}`}>
      {e.etiqueta}
    </Badge>
  )
}

export default function RevisionDotacionSst() {
  const [filtro, setFiltro] = useState<SstEstado>("por_revisar")
  const [filas, setFilas] = useState<ReqAdministrativaAprobacion[] | null>(null)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [puedeRevisar, setPuedeRevisar] = useState(false)
  const [abierta, setAbierta] = useState<ReqAdministrativaAprobacion | null>(null)
  // Lo que se está haciendo con una: enviarla o devolverla.
  const [paso, setPaso] = useState<{ r: ReqAdministrativaAprobacion; enviar: boolean } | null>(null)
  const [observaciones, setObservaciones] = useState("")
  const [errorPaso, setErrorPaso] = useState<string | null>(null)
  const [procesando, setProcesando] = useState(false)

  function cargar(f: SstEstado = filtro, pag = pagina) {
    setCargando(true)
    setError(null)
    listarDotacionSst(f, pag)
      .then((r: Pagina) => {
        if (r.filas.length === 0 && pag > 0) return cargar(f, pag - 1)
        setFilas(r.filas)
        setPagina(pag)
        setHayMas(r.hayMas)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar las requisiciones."))
      .finally(() => setCargando(false))
  }

  // Abre con las que esperan.
  useEffect(() => {
    let vigente = true
    puedeRevisarDotacionSst()
      .then((v: boolean) => vigente && setPuedeRevisar(v))
      .catch(() => {})
    listarDotacionSst("por_revisar", 0)
      .then((r: Pagina) => {
        if (!vigente) return
        setFilas(r.filas)
        setHayMas(r.hayMas)
      })
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudieron cargar las requisiciones."))
    return () => {
      vigente = false
    }
  }, [])

  function empezar(r: ReqAdministrativaAprobacion, enviar: boolean) {
    setPaso({ r, enviar })
    setObservaciones("")
    setErrorPaso(null)
  }

  async function confirmar() {
    if (!paso) return
    setProcesando(true)
    setErrorPaso(null)
    try {
      valorDe(await revisarDotacionSst(paso.r.id, paso.enviar, observaciones))
      setPaso(null)
      setAbierta(null)
      cargar()
    } catch (e) {
      setErrorPaso(e instanceof Error ? e.message : "No se pudo guardar la revisión.")
    } finally {
      setProcesando(false)
    }
  }

  function botones(r: ReqAdministrativaAprobacion) {
    if (!puedeRevisar || r.estado !== "pendiente" || r.sst.estado !== "por_revisar") return null
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-8 border-emerald-300 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
          title="Enviar a Subgerencia"
          onClick={() => empezar(r, true)}
        >
          <Send className="size-4" /> Enviar
        </Button>
        <Button size="sm" variant="outline" className="h-8 border-red-300 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => empezar(r, false)}>
          <Undo2 className="size-4" /> Devolver
        </Button>
      </div>
    )
  }

  const columnas: ColumnaExcel<ReqAdministrativaAprobacion>[] = [
    { clave: "codigo", titulo: "REF", ancho: 130, fija: true, texto: (r) => r.codigo, claseCelda: "font-medium tabular-nums" },
    { clave: "proyecto", titulo: "Para", ancho: 150, texto: para },
    { clave: "insumos", titulo: "Insumos", ancho: 230, flexible: true, texto: resumenInsumosBandeja, valorOrden: (r) => r.lineas.length },
    { clave: "solicitante", titulo: "Solicitado por", ancho: 135, texto: (r) => r.solicitanteNombre ?? "" },
    {
      clave: "requerida",
      titulo: "Fecha requerida",
      ancho: 130,
      alinear: "center",
      texto: (r) => (r.fechaRequerida ? formatearFechaSinHora(r.fechaRequerida) : ""),
      valorOrden: (r) => r.fechaRequerida,
      claseCelda: "tabular-nums",
    },
    {
      clave: "estado",
      titulo: "Estado",
      ancho: 200,
      texto: (r) => r.sst.estado ?? r.estado,
      celda: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <Estado r={r} />
          {r.urgente && <Badge variant="destructive">Urgente</Badge>}
        </div>
      ),
    },
    { clave: "acciones", titulo: "Acciones", ancho: 220, ordenable: false, texto: () => "", celda: botones },
    { clave: "creada", titulo: "Fecha", ancho: 110, alinear: "center", texto: (r) => formatearFechaSinHora(r.createdAt), valorOrden: (r) => r.createdAt, claseCelda: "tabular-nums" },
    { clave: "sst", titulo: "Observaciones de SST", ancho: 200, texto: (r) => r.sst.observaciones ?? "" },
  ]
  const { ordenadas, orden, ordenar } = useOrdenExcel(filas ?? [], columnas)

  return (
    <>
      <EncabezadoPagina
        titulo="Revisión de dotación SST"
        subtitulo="Requisiciones administrativas marcadas como dotación. Las que envías pasan a Subgerencia; las que devuelves las corrige quien las pidió."
      />

      <main className="w-full flex-1 space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap gap-2">
          {FILTROS.map((f) => (
            <Button
              key={f.etiqueta}
              size="sm"
              variant={filtro === f.valor ? "default" : "outline"}
              disabled={cargando}
              onClick={() => {
                setFiltro(f.valor)
                cargar(f.valor, 0)
              }}
            >
              {f.etiqueta}
            </Button>
          ))}
        </div>

        {error && <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div>}

        {filas === null ? (
          !error && (
            <div className="flex items-center justify-center p-12 text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" /> Cargando requisiciones...
            </div>
          )
        ) : filas.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            <HardHat className="size-8" />
            No hay dotación {filtro === "por_revisar" ? "por revisar" : "con este filtro"}.
          </div>
        ) : (
          <>
            <TablaExcel
              tarjetasHasta="portatil"
              filas={ordenadas}
              columnas={columnas}
              claveFila={(r) => r.id}
              orden={orden}
              onOrdenar={ordenar}
              onDobleClickFila={setAbierta}
              tituloFila={AYUDA_DOBLE_CLIC}
              fondoFila={(r) => (r.urgente && r.sst.estado === "por_revisar" && r.estado === "pendiente" ? "bg-amber-50" : undefined)}
              tarjeta={{
                titulo: (r) => `Requisición ${r.codigo}`,
                subtitulo: (r) => `${para(r)} · ${r.solicitanteNombre ?? "—"}`,
                esquina: (r) => <Estado r={r} />,
                campos: ["insumos", "requerida", "sst", "acciones"],
              }}
            />
            <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => cargar(filtro, n)} />
          </>
        )}
      </main>

      <VentanaDetalle
        abierta={abierta !== null}
        onCerrar={() => setAbierta(null)}
        titulo={abierta ? `Dotación SST ${abierta.codigo}` : ""}
        subtitulo={abierta ? para(abierta) : undefined}
        campos={
          abierta
            ? [
                { etiqueta: "Solicitado por", valor: abierta.solicitanteNombre ?? "—" },
                { etiqueta: "Fecha de solicitud", valor: formatearFechaHora(abierta.createdAt) },
                { etiqueta: "Fecha requerida", valor: abierta.fechaRequerida ? formatearFechaSinHora(abierta.fechaRequerida) : "—" },
                { etiqueta: "Estado", valor: <Estado r={abierta} /> },
                { etiqueta: "Dirección de entrega", valor: abierta.direccionEntrega ?? "—", ancho: "completo" },
                { etiqueta: "Observaciones de quien la pidió", valor: abierta.observaciones ?? "—", ancho: "completo" },
                ...(abierta.sst.por
                  ? [{ etiqueta: "Revisada por", valor: `${abierta.sst.por}${abierta.sst.at ? ` · ${formatearFechaHora(abierta.sst.at)}` : ""}` }]
                  : []),
                ...(abierta.sst.observaciones
                  ? [
                      {
                        // Corregida y otra vez por revisar: lo que SST había pedido.
                        etiqueta: abierta.sst.estado === "por_revisar" ? "Última observación de SST" : "Observaciones de SST",
                        valor: abierta.sst.observaciones,
                        ancho: "completo" as const,
                      },
                    ]
                  : []),
              ]
            : []
        }
        acciones={abierta ? botones(abierta) : null}
        ancha
      >
        {abierta && <InsumosReqAdministrativa lineas={abierta.lineas} />}
      </VentanaDetalle>

      <Dialog open={paso !== null} onOpenChange={(v) => !v && !procesando && setPaso(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{paso?.enviar ? `¿Enviar ${paso.r.codigo} a Subgerencia?` : `Devolver ${paso?.r.codigo ?? ""}`}</DialogTitle>
            <DialogDescription>
              {paso?.enviar
                ? "Subgerencia la aprueba o la rechaza, y después pasa a Compras."
                : `Vuelve a ${paso?.r.solicitanteNombre ?? "quien la pidió"} con tus observaciones. Cuando la corrija, la revisas otra vez.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="obs-sst">Observaciones {paso?.enviar ? "(opcional)" : "(obligatorias)"}</Label>
            <Textarea
              id="obs-sst"
              rows={4}
              maxLength={1000}
              value={observaciones}
              onChange={(e) => setObservaciones(e.target.value)}
              placeholder={paso?.enviar ? "Las ve Subgerencia y quien la pidió" : "Qué debe corregir: tallas, referencia, cantidad..."}
            />
          </div>
          {errorPaso && <p className="text-sm text-destructive">{errorPaso}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaso(null)} disabled={procesando}>
              Cancelar
            </Button>
            <Button variant={paso?.enviar ? "default" : "destructive"} disabled={procesando || (!paso?.enviar && !observaciones.trim())} onClick={confirmar}>
              {procesando && <Loader2 className="size-4 animate-spin" />} {paso?.enviar ? "Enviar a Subgerencia" : "Devolver"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
