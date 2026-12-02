"use client"

import { useEffect, useState } from "react"
import { Eye, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { PanelFiltros } from "@/components/panel-filtros"
import { PaginacionSimple } from "@/components/paginacion-simple"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { DetalleRequisicionAdmin, EtiquetaEstadoReqAdmin } from "@/components/detalle-requisicion-admin"
import { formatoMoneda } from "@/lib/pagos"
import { formatearFechaHora } from "@/lib/fechas"
import {
  ETIQUETA_ESTADO_REQ_ADMIN,
  ETIQUETA_METODO_REQ_ADMIN,
  ETIQUETA_TIPO_CUADRO_REQ_ADMIN,
  etiquetaTipoFila,
  etiquetaCuadroPa,
  type EstadoReqAdmin,
  type RequisicionAdminDetalle,
  type RequisicionAdminFila,
  type TipoCuadroReqAdmin,
} from "@/lib/requisiciones-admin"
import type { FiltrosCuadrosPagosAdmin } from "@/lib/requisiciones-admin-db"
import { listarRegistroPagosAdmin, obtenerPagoAdminRegistro } from "@/app/(app)/ayf/registro-pagos-administrativos/actions"

const ESTADOS: EstadoReqAdmin[] = ["por_revisar", "devuelta", "por_aprobar", "rechazada", "aprobada", "cancelada"]
const TIPOS: TipoCuadroReqAdmin[] = ["cuadro", "nomina", "caja_menor"]

// Registro de pagos administrativos (20270101008600): los de todos, solo
// consulta. Nada se trae hasta Consultar; páginas de 50.
export function RegistroPagosAdmin() {
  const [filas, setFilas] = useState<RequisicionAdminFila[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pagina, setPagina] = useState(0)
  const [hayMas, setHayMas] = useState(false)
  const [tipo, setTipo] = useState<TipoCuadroReqAdmin | "todos">("todos")
  const [estado, setEstado] = useState<EstadoReqAdmin | "todas">("todas")
  const [codigo, setCodigo] = useState("")
  const [ultimos, setUltimos] = useState<FiltrosCuadrosPagosAdmin>({})
  const [verId, setVerId] = useState<string | null>(null)

  function cargar(filtros: FiltrosCuadrosPagosAdmin, pag: number) {
    setUltimos(filtros)
    setCargando(true)
    setError(null)
    listarRegistroPagosAdmin(filtros, pag)
      .then((r: { filas: RequisicionAdminFila[]; hayMas: boolean }) => {
        setFilas(r.filas)
        setPagina(pag)
        setHayMas(r.hayMas)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar los pagos administrativos."))
      .finally(() => setCargando(false))
  }

  function consultar(): boolean {
    // "PA-001-0001" busca el cuadro de ese pago; solo dígitos, el número del cuadro (los de antes).
    const texto = codigo.trim()
    const n = Number(texto.replace(/\D/g, ""))
    const esCodigo = /[a-z]/i.test(texto)
    cargar(
      {
        tipos: tipo === "todos" ? undefined : [tipo],
        estado: estado === "todas" ? undefined : estado,
        codigo: esCodigo ? texto : undefined,
        numero: !esCodigo && texto && n > 0 ? n : undefined,
      },
      0
    )
    return true
  }

  const columnas: ColumnaExcel<RequisicionAdminFila>[] = [
    { clave: "numero", titulo: "Código", ancho: 190, fija: true, texto: (r) => etiquetaCuadroPa(r), claseCelda: "tabular-nums" },
    { clave: "tipo", titulo: "Tipo", ancho: 180, texto: (r) => etiquetaTipoFila(r) },
    { clave: "solicita", titulo: "Solicita", ancho: 200, texto: (r) => r.creadoPorNombre ?? "" },
    { clave: "empresas", titulo: "Grupo empresarial", ancho: 240, flexible: true, texto: (r) => r.empresas ?? "" },
    { clave: "metodo", titulo: "Método", ancho: 120, texto: (r) => ETIQUETA_METODO_REQ_ADMIN[r.metodo] },
    { clave: "items", titulo: "Ítems", ancho: 70, alinear: "center", texto: (r) => String(r.nItems) },
    {
      clave: "total",
      titulo: "Total",
      ancho: 150,
      alinear: "right",
      claseCelda: "tabular-nums",
      texto: (r) => formatoMoneda(r.valorTotal),
      valorOrden: (r) => r.valorTotal,
    },
    { clave: "enviada", titulo: "Enviada", ancho: 150, texto: (r) => formatearFechaHora(r.enviadaEn), valorOrden: (r) => r.enviadaEn },
    {
      clave: "estado",
      titulo: "Estado",
      ancho: 240,
      texto: (r) => ETIQUETA_ESTADO_REQ_ADMIN[r.estado],
      celda: (r) => (
        <div className="flex min-w-0 items-center gap-2">
          <EtiquetaEstadoReqAdmin estado={r.estado} />
          {r.estado === "rechazada" && r.motivoRechazo && (
            <span className="truncate text-xs text-muted-foreground" title={r.motivoRechazo}>
              {r.motivoRechazo}
            </span>
          )}
        </div>
      ),
    },
    {
      clave: "acciones",
      titulo: "Acciones",
      ancho: 90,
      ordenable: false,
      texto: () => "",
      celda: (r) => (
        <Button size="sm" variant="outline" className="h-8" onClick={() => setVerId(r.id)}>
          <Eye className="size-4" /> Ver
        </Button>
      ),
    },
  ]

  return (
    <div className="flex h-full min-h-0 gap-4 con-filtros">
      <PanelFiltros
        cargando={cargando}
        onConsultar={consultar}
        onLimpiar={() => {
          setTipo("todos")
          setEstado("todas")
          setCodigo("")
        }}
      >
        <div className="space-y-1.5">
          <Label>Tipo</Label>
          <Select value={tipo} onValueChange={(v) => setTipo((v ?? "todos") as TipoCuadroReqAdmin | "todos")}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos</SelectItem>
              {TIPOS.map((t) => (
                <SelectItem key={t} value={t}>
                  {ETIQUETA_TIPO_CUADRO_REQ_ADMIN[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Estado</Label>
          <Select value={estado} onValueChange={(v) => setEstado((v ?? "todas") as EstadoReqAdmin | "todas")}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas</SelectItem>
              {ESTADOS.map((e) => (
                <SelectItem key={e} value={e}>
                  {ETIQUETA_ESTADO_REQ_ADMIN[e]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="codigo-registro-pa">Código (PA-001-0001)</Label>
          <Input id="codigo-registro-pa" value={codigo} onChange={(e) => setCodigo(e.target.value)} onKeyDown={(e) => e.key === "Enter" && consultar()} />
        </div>
      </PanelFiltros>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</p>}
        {filas === null && !cargando ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            Presiona Consultar para ver los pagos administrativos.
          </div>
        ) : filas === null ? (
          <div className="flex flex-1 items-center justify-center text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando…
          </div>
        ) : filas.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed p-12 text-center text-muted-foreground">
            Ningún pago administrativo coincide con los filtros.
          </div>
        ) : (
          <TablaExcel
            dosLineas
            filas={filas}
            columnas={columnas}
            claveFila={(r) => r.id}
            onDobleClickFila={(r) => setVerId(r.id)}
            tarjeta={{
              titulo: (r) => `${ETIQUETA_TIPO_CUADRO_REQ_ADMIN[r.tipo]} ${etiquetaCuadroPa(r)}`,
              subtitulo: (r) => `${r.creadoPorNombre ?? ""} · ${r.nItems} ítem(s)`,
              esquina: (r) => <EtiquetaEstadoReqAdmin estado={r.estado} />,
              campos: ["total", "empresas", "enviada", "acciones"],
            }}
          />
        )}
        {filas !== null && filas.length > 0 && (
          <PaginacionSimple pagina={pagina} hayMas={hayMas} cargando={cargando} onCambiar={(n) => cargar(ultimos, n)} />
        )}
      </div>

      {verId && <VerPagoAdmin id={verId} onCerrar={() => setVerId(null)} />}
    </div>
  )
}

function VerPagoAdmin({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const [carga, setCarga] = useState<{ id: string; detalle: RequisicionAdminDetalle | null; error: string | null } | null>(null)

  useEffect(() => {
    let vigente = true
    obtenerPagoAdminRegistro(id)
      .then((d: RequisicionAdminDetalle) => vigente && setCarga({ id, detalle: d, error: null }))
      .catch((e) => vigente && setCarga({ id, detalle: null, error: e instanceof Error ? e.message : "No se pudo cargar." }))
    return () => {
      vigente = false
    }
  }, [id])

  const actual = carga?.id === id ? carga : null
  const d = actual?.detalle ?? null

  return (
    <Dialog open onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-6xl overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>
            {d ? `${ETIQUETA_TIPO_CUADRO_REQ_ADMIN[d.tipo]} ${etiquetaCuadroPa(d)}` : "Pago administrativo"}
          </DialogTitle>
          <DialogDescription>Formato GF-F-018 · Relación de pagos</DialogDescription>
        </DialogHeader>
        {!actual ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Cargando…
          </p>
        ) : actual.error ? (
          <p className="text-sm text-destructive">{actual.error}</p>
        ) : d ? (
          <DetalleRequisicionAdmin detalle={d} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
