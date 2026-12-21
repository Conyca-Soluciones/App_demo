"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import { ArrowLeft, FileUp, Loader2, Plus, Save, Search, Send, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownFlotante } from "@/components/dropdown-flotante"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AnexosContrato, CampoAnexosContratoNuevos, subirAnexosContrato } from "@/components/anexos-contrato"
import type { AnexoNuevo } from "@/lib/anexos-contrato"
import { createClient } from "@/lib/supabase/client"
import { valorDe } from "@/lib/caja-menor"
import { formatearFechaHora } from "@/lib/fechas"
import { rutasQueSobran, type BorradorContrato } from "@/lib/contratos-borrador"
import {
  DOCUMENTOS_POR_PERSONA,
  documentoFormateado,
  validarArchivo,
  type Contratista,
} from "@/lib/contratistas"
import {
  OPCIONES_ACTAS,
  TIPOS_CONTRATO,
  TIPO_CONTRATO_POR_VALOR,
  anticipoEnLetras,
  empiezaConVerbo,
  pesosEnLetras,
  pideValorMensual,
  polizaObligatoria,
  soloValoresUnitarios,
  permiteItemsGlobales,
  sumaItemsGlobales,
  validarItemsGlobales,
  ETIQUETA_ANEXO_TIPO,
  MAX_ITEMS_GLOBALES,
  type ItemGlobalForm,
  leerNumero,
  pesos,
  numero,
  sinManoObraEnApu,
  motivoItemNoListo,
  tipoCupo,
  topeValorUnitario,
  disponibleItem,
  cupoActividad,
  tieneTrabajos,
  totalAnexo,
  validarSolicitud,
  type CampoSolicitud,
  type ItemPresupuestoContrato,
  type SolicitudContratoDetalle,
  type ActasPeriodicidad,
  type SolicitudContratoForm,
  type TipoContrato,
  type TipoDocumentoContrato,
} from "@/lib/contratos"
import { listarContratistas } from "@/app/(app)/contratos/contratistas/actions"
import {
  crearSolicitudContrato,
  descartarBorradorContrato,
  guardarBorradorContrato,
  listarItemsPresupuestoContrato,
  reenviarSolicitudContrato,
  type DocumentoContratoSubido,
} from "@/app/(app)/contratos/solicitar/actions"
import { CampoFecha } from "@/components/ui/campo-fecha"
import { MetodoPagoContrato } from "@/components/metodo-pago-contrato"
import { CuentasTercero } from "@/components/cuentas-tercero"
import { obligacionesPlantilla } from "@/lib/obligaciones-plantilla"

// ---------------------------------------------------------------------------
// Formulario de solicitud de contrato. El director elige el tipo (eso define
// qué documentos se piden) y el contratista (sus datos salen del directorio),
// llena las condiciones y lo manda a pre-aprobación.
// ---------------------------------------------------------------------------

const ITEM_VACIO = { presupuestoItemId: "", cantidad: "", valorUnitario: "", manoObraCategoriaId: "" }

export const FORMULARIO_VACIO: SolicitudContratoForm = {
  tipo: "",
  contratistaId: "",
  objeto: "",
  anexoTipo: "valor_global",
  valor: "",
  valorMensual: "",
  items: [{ ...ITEM_VACIO }],
  itemsGlobales: [],
  tieneAnticipo: false,
  anticipoPorcentaje: "",
  requierePoliza: true,
  formaPago: "",
  metodoPago: "transferencia",
  pagoObservaciones: "",
  pseTitularDistinto: false,
  pseTitularNombre: "",
  titularCuenta: null,
  plazoTipo: "fechas",
  fechaInicio: "",
  fechaFin: "",
  duracionCantidad: "",
  duracionUnidad: "meses",
  obligaciones: [],
  entregables: [],
  correoNotificacion: "",
  observaciones: "",
  departamentoDomicilio: "",
  pagoCadaDias: "",
  retencionGarantia: "",
  retencionPorcentaje: "",
  inmuebleDireccion: "",
  inmuebleUso: "",
  canonIva: "",
  serviciosIncluidos: "",
  correoFactura: "",
  bienNombre: "",
  actas: "",
  exigeGarantia: "",
  sobreTopeJustificacion: "",
  manoObraAparte: false,
}

const siNo = (v: boolean | undefined): "" | "si" | "no" => (v === undefined ? "" : v ? "si" : "no")

// Formulario lleno con una solicitud devuelta, para corregirla.
function formularioDesde(d: SolicitudContratoDetalle): SolicitudContratoForm {
  return {
    sobreTopeJustificacion: d.sobreTopeJustificacion ?? "",
    manoObraAparte: d.manoObraAparte === true,
    tipo: d.tipo,
    contratistaId: d.contratistaId,
    objeto: d.objeto,
    // Obra y mano de obra ya no van por valor global: una devuelta así se
    // corrige pasando a valores unitarios.
    anexoTipo: soloValoresUnitarios(d.tipo) ? "valores_unitarios" : d.anexoTipo,
    valor: d.anexoTipo === "valor_global" ? numero(d.valor) : "",
    valorMensual: d.valorMensual !== null ? numero(d.valorMensual) : "",
    items:
      d.items.length > 0
        ? d.items.map((i) => ({
            presupuestoItemId: i.presupuestoItemId,
            cantidad: numero(i.cantidad),
            valorUnitario: numero(i.valorUnitario),
            manoObraCategoriaId: i.manoObraCategoriaId ?? "",
          }))
        : [{ ...ITEM_VACIO }],
    itemsGlobales: (d.itemsGlobales ?? []).map((i) => ({
      descripcion: i.descripcion,
      unidad: i.unidad ?? "",
      cantidad: i.cantidad !== null ? numero(i.cantidad) : "",
      valorUnitario: i.valorUnitario !== null ? numero(i.valorUnitario) : "",
    })),
    tieneAnticipo: d.tieneAnticipo,
    requierePoliza: d.requierePoliza !== false,
    anticipoPorcentaje: d.anticipoPorcentaje !== null ? numero(d.anticipoPorcentaje) : "",
    formaPago: d.formaPago,
    metodoPago: d.metodoPago ?? "transferencia",
    pagoObservaciones: d.pagoObservaciones ?? "",
    pseTitularDistinto: Boolean(d.pseTitularNombre),
    pseTitularNombre: d.pseTitularNombre ?? "",
    titularCuenta: d.metodoPago === "pse" ? null : (d.titularCuenta ?? null),
    plazoTipo: d.plazoTipo,
    fechaInicio: d.fechaInicio ?? "",
    fechaFin: d.fechaFin ?? "",
    duracionCantidad: d.duracionCantidad !== null ? String(d.duracionCantidad) : "",
    duracionUnidad: d.duracionUnidad ?? "meses",
    obligaciones: d.obligaciones,
    entregables: d.entregables,
    correoNotificacion: d.correoNotificacion,
    observaciones: d.observaciones ?? "",
    departamentoDomicilio: d.domicilioDepartamento ?? "",
    pagoCadaDias: d.datosTipo.pagoCadaDias !== undefined ? String(d.datosTipo.pagoCadaDias) : "",
    retencionGarantia: siNo(d.datosTipo.retencionGarantia),
    retencionPorcentaje: d.datosTipo.retencionPorcentaje ? numero(d.datosTipo.retencionPorcentaje) : "",
    inmuebleDireccion: d.datosTipo.inmuebleDireccion ?? "",
    inmuebleUso: d.datosTipo.inmuebleUso ?? "",
    canonIva: d.datosTipo.canonIva ?? "",
    serviciosIncluidos: siNo(d.datosTipo.serviciosIncluidos),
    correoFactura: d.datosTipo.correoFactura ?? "",
    bienNombre: d.datosTipo.bienNombre ?? "",
    actas: d.datosTipo.actas ?? "",
    exigeGarantia: siNo(d.datosTipo.exigeGarantia),
  }
}

// Pregunta de sí / no con dos botones.
function PreguntaSiNo(props: {
  id: string
  etiqueta: string
  valor: "" | "si" | "no"
  onChange: (v: "si" | "no") => void
  disabled: boolean
  conError: boolean
  textoSi?: string
  textoNo?: string
}) {
  const { id, etiqueta, valor, onChange, disabled, conError, textoSi = "Sí", textoNo = "No" } = props
  return (
    <div className="space-y-1">
      <p id={id} className="text-xs font-medium text-muted-foreground">
        {etiqueta}
      </p>
      <div role="radiogroup" aria-labelledby={id} className={`inline-flex gap-1 rounded-md ${conError ? "ring-1 ring-destructive" : ""}`}>
        {(
          [
            ["si", textoSi],
            ["no", textoNo],
          ] as const
        ).map(([v, texto]) => (
          <Button
            key={v}
            type="button"
            size="sm"
            role="radio"
            aria-checked={valor === v}
            variant={valor === v ? "default" : "outline"}
            onClick={() => onChange(v)}
            disabled={disabled}
          >
            {texto}
          </Button>
        ))}
      </div>
    </div>
  )
}

type DocumentoExistente = DocumentoContratoSubido

const claseCampo = (conError = false) =>
  `h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 ${
    conError ? "border-destructive" : ""
  }`
const claseArea = (conError = false) =>
  `w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 ${
    conError ? "border-destructive" : ""
  }`

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()

function extension(archivo: File) {
  const desdeNombre = archivo.name.includes(".") ? archivo.name.split(".").pop()!.toLowerCase() : ""
  if (/^[a-z0-9]{2,5}$/.test(desdeNombre)) return desdeNombre
  return archivo.type === "application/pdf" ? "pdf" : archivo.type === "image/png" ? "png" : "jpg"
}

function Seccion({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border bg-background p-4 sm:p-5">
      <div>
        <h2 className="text-sm font-semibold">{titulo}</h2>
        {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
      </div>
      {children}
    </section>
  )
}

// Obligaciones que ya trae la plantilla de la minuta del tipo elegido (solo lectura).
function TablaObligacionesPlantilla({ tipo }: { tipo: string }) {
  const plantilla = obligacionesPlantilla(tipo as Parameters<typeof obligacionesPlantilla>[0])
  if (!tipo || !plantilla) {
    return <p className="text-xs text-muted-foreground">Elige el tipo de contrato para ver las obligaciones de su plantilla.</p>
  }
  if (plantilla.obligaciones.length === 0) {
    return (
      <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        La plantilla de este tipo de contrato no trae obligaciones específicas: escríbelas abajo.
      </p>
    )
  }
  return (
    <div className="overflow-hidden rounded-md border">
      <table className="w-full table-fixed text-sm">
        <caption className="border-b bg-muted/40 px-3 py-2 text-left text-xs font-medium">
          {plantilla.titulo} · {plantilla.obligaciones.length}
        </caption>
        <thead className="bg-primary text-primary-foreground">
          <tr>
            <th scope="col" className="w-12 px-3 py-1.5 text-right text-xs font-medium">
              N°
            </th>
            <th scope="col" className="px-3 py-1.5 text-left text-xs font-medium">
              Obligación
            </th>
          </tr>
        </thead>
        <tbody>
          {plantilla.obligaciones.map((o, i) => (
            <tr key={i} className="border-t align-top even:bg-muted/30">
              <td className="px-3 py-1.5 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</td>
              <td className="px-3 py-1.5 break-words">{o}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MensajeError({ texto }: { texto?: string }) {
  return texto ? <p className="text-xs text-destructive">{texto}</p> : null
}

const ITEM_GLOBAL_VACIO: ItemGlobalForm = { descripcion: "", unidad: "", cantidad: "", valorUnitario: "" }

// Lista opcional de los ítems que se pueden usar con un contrato de suministro a
// valor global (ACPM, gasolina, papelería...; 20270101006700). Solo la
// descripción es obligatoria; lo que tenga cantidad × precio no pasa del valor.
function ListaItemsGlobales({
  items,
  valor,
  error,
  disabled,
  onChange,
}: {
  items: ItemGlobalForm[]
  valor: number | null
  error?: string
  disabled?: boolean
  onChange: (items: ItemGlobalForm[]) => void
}) {
  const cambiarItem = (i: number, cambio: Partial<ItemGlobalForm>) => onChange(items.map((it, k) => (k === i ? { ...it, ...cambio } : it)))
  // Suma de lo que ya tiene cantidad y precio (para el aviso; la validación la hace validarSolicitud).
  const revision = validarItemsGlobales(items, null)
  const suma = revision.ok ? sumaItemsGlobales(revision.items) : null
  const pasa = suma !== null && valor !== null && valor > 0 && suma > valor
  if (items.length === 0) {
    return (
      <div className="space-y-1">
        <Button type="button" variant="outline" size="sm" onClick={() => onChange([{ ...ITEM_GLOBAL_VACIO }])} disabled={disabled}>
          <Plus className="size-4" /> Especificar ítems del contrato
        </Button>
        <p className="text-xs text-muted-foreground">
          Opcional: la lista de lo que se puede usar con este contrato (por ejemplo ACPM, gasolina o papelería). Sin lista, el
          contrato queda a valor global sin desglose.
        </p>
      </div>
    )
  }
  return (
    <div className="space-y-2" data-error={Boolean(error)}>
      <div>
        <p className="text-sm font-medium">Ítems que se pueden usar con el contrato</p>
        <p className="text-xs text-muted-foreground">
          Solo la descripción es obligatoria. Unidad, cantidad y valor unitario, si se conocen (la gasolina puede ir sin
          cantidad ni precio). El valor del contrato sigue siendo el valor global: lo que tenga cantidad y valor unitario no
          puede sumar más que ese valor.
        </p>
      </div>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="bg-primary text-left text-xs text-primary-foreground">
              <th className="px-2 py-2 font-medium">Descripción *</th>
              <th className="w-28 px-2 py-2 font-medium">Unidad</th>
              <th className="w-28 px-2 py-2 font-medium">Cantidad</th>
              <th className="w-36 px-2 py-2 font-medium">Valor unitario</th>
              <th className="w-32 px-2 py-2 text-right font-medium">Valor</th>
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => {
              const c = leerNumero(it.cantidad)
              const v = leerNumero(it.valorUnitario)
              return (
                <tr key={i} className="border-t align-top">
                  <td className="px-2 py-1.5">
                    <input
                      value={it.descripcion}
                      onChange={(e) => cambiarItem(i, { descripcion: e.target.value })}
                      placeholder="Ej. ACPM"
                      maxLength={300}
                      disabled={disabled}
                      aria-label={`Descripción del ítem ${i + 1}`}
                      className={claseCampo()}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      value={it.unidad}
                      onChange={(e) => cambiarItem(i, { unidad: e.target.value })}
                      placeholder="Ej. gal"
                      maxLength={40}
                      disabled={disabled}
                      aria-label={`Unidad del ítem ${i + 1}`}
                      className={claseCampo()}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      inputMode="decimal"
                      value={it.cantidad}
                      onChange={(e) => cambiarItem(i, { cantidad: e.target.value })}
                      disabled={disabled}
                      aria-label={`Cantidad del ítem ${i + 1}`}
                      className={claseCampo()}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      inputMode="decimal"
                      value={it.valorUnitario}
                      onChange={(e) => cambiarItem(i, { valorUnitario: e.target.value })}
                      disabled={disabled}
                      aria-label={`Valor unitario del ítem ${i + 1}`}
                      className={claseCampo()}
                    />
                  </td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">
                    {c !== null && v !== null && c > 0 && v > 0 ? pesos(Math.round(c * v * 100) / 100) : "—"}
                  </td>
                  <td className="px-2 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => onChange(items.filter((_, k) => k !== i))}
                      disabled={disabled}
                      aria-label={`Quitar el ítem ${i + 1}`}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
          {suma !== null && suma > 0 && (
            <tfoot>
              <tr className="border-t bg-muted/40 font-medium">
                <td colSpan={4} className="px-2 py-2 text-right">
                  Suma de los ítems con precio{valor !== null && valor > 0 ? ` (valor del contrato ${pesos(valor)})` : ""}
                </td>
                <td className={`px-2 py-2 text-right tabular-nums ${pasa ? "text-destructive" : ""}`}>{pesos(suma)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...items, { ...ITEM_GLOBAL_VACIO }])}
        disabled={disabled || items.length >= MAX_ITEMS_GLOBALES}
      >
        <Plus className="size-4" /> Agregar ítem
      </Button>
      <MensajeError texto={error} />
    </div>
  )
}

// Buscador de un ítem del presupuesto (por código o descripción). Muestra
// hasta 10 coincidencias; los ítems sin cantidad disponible salen deshabilitados,
// salvo con `conAgotados` (contrato: se pide y lo autoriza Gerencia).
export function SelectorItemPresupuesto({
  etiqueta,
  catalogo,
  excluir,
  disabled,
  onElegir,
  tipo,
  conAgotados = false,
}: {
  etiqueta: string
  // tipo de contrato: obra y mano de obra no eligen ítems que no están listos
  tipo?: string
  conAgotados?: boolean
  catalogo: ItemPresupuestoContrato[]
  excluir: Set<string>
  disabled: boolean
  onElegir: (item: ItemPresupuestoContrato) => void
}) {
  const [texto, setTexto] = useState("")
  const [abierto, setAbierto] = useState(false)
  const idLista = useId()
  const ancla = useRef<HTMLInputElement>(null)
  const coincidencias = useMemo(() => {
    const q = normalizar(texto.trim())
    const lista = catalogo.filter((c) => !excluir.has(c.id) && (!q || normalizar(`${c.codigo} ${c.descripcion}`).includes(q)))
    return lista.slice(0, 10)
  }, [catalogo, excluir, texto])

  return (
    <div>
      <input
        ref={ancla}
        aria-label={etiqueta}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value)
          setAbierto(true)
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        placeholder="Buscar ítem por código o descripción"
        disabled={disabled}
        className={claseCampo()}
        role="combobox"
        aria-expanded={abierto}
        aria-controls={idLista}
      />
      {/* Fuera de la tabla (portal): dentro quedaba recortado por su scroll. */}
      <DropdownFlotante anchorRef={ancla} abierto={abierto} anchoMinimo={640}>
        <div className="overflow-hidden rounded-md border bg-popover shadow-lg">
          <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_7.5rem_7.5rem] gap-3 border-b bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <span>Código</span>
            <span>Descripción</span>
            <span className="text-right">Disponible</span>
            <span className="text-right">Valor unitario</span>
          </div>
          <ul id={idLista} role="listbox" className="max-h-80 overflow-auto">
            {coincidencias.length === 0 ? (
              <li className="px-3 py-3 text-sm text-muted-foreground">Ningún ítem del presupuesto coincide.</li>
            ) : (
              coincidencias.map((c) => {
                const agotado = c.disponible <= 0
                const noListo = tipo ? motivoItemNoListo(c, tipo) : null
                return (
                  <li key={c.id} role="option" aria-selected={false} aria-disabled={(agotado && !conAgotados) || Boolean(noListo)} className="border-b last:border-b-0">
                    <button
                      type="button"
                      disabled={(agotado && !conAgotados) || Boolean(noListo)}
                      title={noListo ?? undefined}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onElegir(c)
                        setTexto("")
                        setAbierto(false)
                      }}
                      className="grid w-full grid-cols-[4.5rem_minmax(0,1fr)_7.5rem_7.5rem] items-start gap-3 px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="font-medium tabular-nums">{c.codigo}</span>
                      <span className="break-words">
                        {c.descripcion}
                        {noListo && <span className="block text-xs text-amber-700">No se puede contratar todavía: {noListo.toLowerCase()}.</span>}
                      </span>
                      <span className="text-right text-xs tabular-nums">
                        {agotado ? "Todo contratado" : `${numero(c.disponible)} ${c.unidad ?? ""}`}
                      </span>
                      <span className="text-right text-xs tabular-nums">{pesos(c.valorUnitario)}</span>
                    </button>
                  </li>
                )
              })
            )}
          </ul>
          {coincidencias.length === 10 && (
            <p className="border-t px-3 py-1.5 text-xs text-muted-foreground">Se muestran 10. Escribe más para afinar la búsqueda.</p>
          )}
        </div>
      </DropdownFlotante>
    </div>
  )
}

export function SolicitudContratoForm({
  proyectoId,
  proyectoNombre,
  edicion,
  borrador = null,
  onBorrador,
  onCancelar,
  onEnviada,
}: {
  proyectoId: string
  proyectoNombre: string
  // Solicitud DEVUELTA que se corrige y reenvía (mismo número). Sin esto, es nueva.
  edicion?: SolicitudContratoDetalle
  // Borrador (20270101010400): una solicitud nueva se puede guardar para seguir
  // después; llega en `borrador` y se borra al enviar.
  borrador?: BorradorContrato | null
  // Avisa al guardar o descartar el borrador (la lista lo conserva).
  onBorrador?: (b: BorradorContrato | null) => void
  onCancelar: () => void
  // `avisoAnexos`: los anexos adicionales que no se pudieron subir (la solicitud sí quedó).
  onEnviada: (codigo: string, avisoAnexos?: string) => void
}) {
  const conBorrador = !edicion
  const inicial = conBorrador ? borrador : null
  const [f, setF] = useState<SolicitudContratoForm>(() =>
    edicion ? formularioDesde(edicion) : inicial ? inicial.form : FORMULARIO_VACIO
  )
  // Cómo cuenta este contrato ante el presupuesto: una obra con la mano de obra
  // en otro contrato cuenta como materiales (20270101011300).
  const cupoTipo = tipoCupo(f.tipo, f.manoObraAparte)
  // Id del contrato que se va a crear: los documentos del borrador ya van en su carpeta.
  const [contratoNuevoId, setContratoNuevoId] = useState(() => inicial?.contratoId ?? crypto.randomUUID())
  // Borrador guardado: cuándo y qué documentos usa (los que dejen de usarse se borran).
  const [guardado, setGuardado] = useState<{ en: string; rutas: string[] } | null>(() =>
    inicial ? { en: inicial.actualizadoAt, rutas: inicial.documentos.map((d) => d.ruta) } : null
  )
  const [guardandoBorrador, setGuardandoBorrador] = useState(false)
  const [descartar, setDescartar] = useState(false)
  // Documentos que ya tiene la solicitud devuelta: se conservan salvo que se
  // cambien o se quiten.
  const [existentes, setExistentes] = useState<Partial<Record<TipoDocumentoContrato, DocumentoExistente>>>(() =>
    Object.fromEntries(
      (edicion?.documentos ?? inicial?.documentos ?? []).map((d) => [
        d.tipo,
        { tipo: d.tipo, ruta: d.ruta, nombreArchivo: d.nombreArchivo, tamano: d.tamano, mime: d.mime },
      ])
    )
  )
  const [errores, setErrores] = useState<Partial<Record<CampoSolicitud, string>>>({})
  const [archivos, setArchivos] = useState<Partial<Record<TipoDocumentoContrato, File>>>({})
  // Anexos adicionales (20270101009000): en una solicitud nueva se suben al guardarla;
  // al corregir, se manejan directo en la lista de la solicitud.
  const [anexosNuevos, setAnexosNuevos] = useState<AnexoNuevo[]>([])
  const [erroresArchivo, setErroresArchivo] = useState<Partial<Record<TipoDocumentoContrato, string>>>({})
  const [errorGeneral, setErrorGeneral] = useState<string | null>(null)
  const [paso, setPaso] = useState<"subiendo" | "guardando" | null>(null)
  const enviando = paso !== null || guardandoBorrador

  const [contratistas, setContratistas] = useState<Contratista[] | null>(null)
  const [errorContratistas, setErrorContratistas] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState("")
  const [listaAbierta, setListaAbierta] = useState(false)

  // Ítems del presupuesto vigente (para el anexo de valores unitarios).
  const [catalogo, setCatalogo] = useState<ItemPresupuestoContrato[] | null>(null)
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null)
  useEffect(() => {
    listarItemsPresupuestoContrato(proyectoId)
      .then((lista: ItemPresupuestoContrato[]) => setCatalogo(lista))
      .catch((e) => setErrorCatalogo(e instanceof Error ? e.message : "No se pudo cargar el presupuesto del proyecto."))
  }, [proyectoId])
  // Al corregir una devuelta, su propia cantidad todavía figura como
  // contratada en el presupuesto: se suma de vuelta (la base hace lo mismo al
  // reenviar: borra sus líneas antes de revisar los topes).
  // Con trabajos (20270101004400): lo propio completo vuelve al ítem y a cada
  // trabajo; lo propio de un trabajo, a ese trabajo (la base lo revisa igual).
  const catalogoPorId = useMemo(() => {
    const propias = new Map<string, number>()
    const propiasTrabajo = new Map<string, number>()
    for (const i of edicion?.items ?? []) {
      if (i.manoObraCategoriaId) {
        const clave = `${i.presupuestoItemId}|${i.manoObraCategoriaId}`
        propiasTrabajo.set(clave, (propiasTrabajo.get(clave) ?? 0) + i.cantidad)
      } else {
        propias.set(i.presupuestoItemId, (propias.get(i.presupuestoItemId) ?? 0) + i.cantidad)
      }
    }
    return new Map(
      (catalogo ?? []).map((i) => {
        const propia = propias.get(i.id) ?? 0
        const trabajos = i.trabajos?.map((t) => {
          const extra = propia + (propiasTrabajo.get(`${i.id}|${t.categoriaId}`) ?? 0)
          return extra ? { ...t, contratado: t.contratado - extra, disponible: Math.max(i.cantidad - (t.contratado - extra), 0) } : t
        })
        if (!propia) return [i.id, { ...i, trabajos }]
        // Lo propio sale también de la parte de su tipo (20270101011200).
        // Una obra con la mano de obra aparte cuenta en materiales (20270101011300).
        const tipoPropio = edicion ? tipoCupo(edicion.tipo, edicion.manoObraAparte) : ""
        const parte =
          tipoPropio === "obra" ? "contratadoObra" : tipoPropio === "mano_obra" ? "contratadoManoObra" : "contratadoMateriales"
        const ajustado = {
          ...i,
          contratado: i.contratado - propia,
          disponible: Math.max(i.cantidad - (i.contratado - propia), 0),
          trabajos,
          ...(i[parte] !== undefined ? { [parte]: Math.max(i[parte]! - propia, 0) } : {}),
        }
        return [i.id, ajustado]
      })
    )
  }, [catalogo, edicion])
  const catalogoAjustado = useMemo(() => [...catalogoPorId.values()], [catalogoPorId])
  // Ítems ya elegidos: el selector solo sale en filas sin ítem válido, así que
  // un solo Set sirve para todas (antes uno por fila: filas × filas).
  // Un ítem con trabajos (mano de obra dividida) se puede elegir otra vez para
  // otro trabajo mientras ninguna fila lo tenga completo.
  const itemsUsados = useMemo(
    () =>
      new Set(
        f.items
          .filter((x) => {
            if (!x.presupuestoItemId) return false
            const ref = catalogoPorId.get(x.presupuestoItemId)
            return !(ref && tieneTrabajos(ref, f.tipo) && x.manoObraCategoriaId)
          })
          .map((x) => x.presupuestoItemId)
      ),
    [f.items, f.tipo, catalogoPorId]
  )
  // Actividades que se pasan del presupuesto, en valor o en cantidad: las autoriza Gerencia (20270101010100).
  const haySobreTope =
    f.anexoTipo === "valores_unitarios" &&
    f.items.some((it) => {
      const ref = it.presupuestoItemId ? catalogoPorId.get(it.presupuestoItemId) : undefined
      const cupo = ref ? cupoActividad(ref, cupoTipo, it.manoObraCategoriaId) : null
      const v = leerNumero(it.valorUnitario)
      const c = leerNumero(it.cantidad)
      return Boolean(cupo && ((v !== null && v > cupo.tope) || (c !== null && c > cupo.disponible)))
    })

  useEffect(() => {
    listarContratistas()
      .then((lista: Contratista[]) => setContratistas(lista))
      .catch((e) => setErrorContratistas(e instanceof Error ? e.message : "No se pudieron cargar los contratistas."))
  }, [])

  const contratistaPorId = useMemo(() => new Map((contratistas ?? []).map((c) => [c.id, c])), [contratistas])
  const contratista = f.contratistaId ? contratistaPorId.get(f.contratistaId) ?? null : null
  const tipo = f.tipo ? TIPO_CONTRATO_POR_VALOR.get(f.tipo) ?? null : null

  const coincidencias = useMemo(() => {
    if (!contratistas) return []
    const q = normalizar(busqueda.trim())
    const lista = q
      ? contratistas.filter((c) => normalizar(`${c.nombre} ${c.numeroDocumento}`).includes(q))
      : contratistas
    return lista.slice(0, 8)
  }, [contratistas, busqueda])

  const total = f.anexoTipo === "valores_unitarios" ? totalAnexo(f.items) : leerNumero(f.valor)
  // El buscador muestra el tope según el tipo (mano de obra: la del APU).
  const catalogoParaSelector = useMemo(
    () =>
      catalogoAjustado.map((i) => ({
        ...i,
        valorUnitario: topeValorUnitario(i, cupoTipo),
        // Con trabajos, el ítem sigue disponible mientras algún trabajo tenga cupo.
        disponible: tieneTrabajos(i, f.tipo)
          ? Math.max(disponibleItem(i, cupoTipo), ...i.trabajos!.map((t) => t.disponible))
          : disponibleItem(i, cupoTipo),
      })),
    [catalogoAjustado, f.tipo, cupoTipo]
  )

  function cambiar<K extends keyof SolicitudContratoForm>(campo: K, valor: SolicitudContratoForm[K], error?: CampoSolicitud) {
    setF((v) => ({ ...v, [campo]: valor }))
    const clave = error ?? (campo as CampoSolicitud)
    if (errores[clave]) setErrores((e) => ({ ...e, [clave]: undefined }))
  }

  function elegirTipo(valor: TipoContrato) {
    cambiar("tipo", valor)
    // Obra y mano de obra solo por valores unitarios.
    if (soloValoresUnitarios(valor)) cambiar("anexoTipo", "valores_unitarios", "items")
    // Los documentos de otro tipo no aplican (salvo los que se repiten).
    const validos = new Set(TIPO_CONTRATO_POR_VALOR.get(valor)!.documentos.map((d) => d.tipo))
    setArchivos((a) => Object.fromEntries(Object.entries(a).filter(([t]) => validos.has(t as TipoDocumentoContrato))))
    setExistentes((a) => Object.fromEntries(Object.entries(a).filter(([t]) => validos.has(t as TipoDocumentoContrato))))
    setErroresArchivo({})
  }

  function elegirContratista(c: Contratista) {
    setF((v) => ({
      ...v,
      contratistaId: c.id,
      // El correo de notificación se toma del directorio (se puede cambiar
      // para este contrato). Solo se reemplaza si no lo habían editado.
      correoNotificacion:
        !v.correoNotificacion || v.correoNotificacion === contratista?.correo ? c.correo : v.correoNotificacion,
    }))
    setErrores((e) => ({ ...e, contratistaId: undefined, correoNotificacion: undefined }))
    setBusqueda("")
    setListaAbierta(false)
  }

  function elegirArchivo(t: TipoDocumentoContrato, archivo: File | undefined) {
    if (!archivo) return
    const err = validarArchivo(archivo)
    setErroresArchivo((e) => ({ ...e, [t]: err ?? undefined }))
    setArchivos((a) => {
      const sig = { ...a }
      if (err) delete sig[t]
      else sig[t] = archivo
      return sig
    })
  }

  function cambiarLista(campo: "obligaciones" | "entregables", i: number, texto: string) {
    setF((v) => ({ ...v, [campo]: v[campo].map((x, j) => (j === i ? texto : x)) }))
    if (errores[campo]) setErrores((e) => ({ ...e, [campo]: undefined }))
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault()
    setErrorGeneral(null)
    const r = validarSolicitud(f, catalogoPorId)
    const faltan: Partial<Record<TipoDocumentoContrato, string>> = {}
    for (const d of tipo?.documentos ?? []) if (d.obligatorio && !archivos[d.tipo] && !existentes[d.tipo]) faltan[d.tipo] = "Adjunta este documento."
    setErrores(r.ok ? {} : r.errores)
    setErroresArchivo(faltan)
    if (!r.ok || Object.keys(faltan).length > 0) {
      setErrorGeneral("Revisa los campos marcados en rojo.")
      // Lleva al primer error para que no quede escondido más arriba.
      requestAnimationFrame(() => document.querySelector("[data-error='true']")?.scrollIntoView({ behavior: "smooth", block: "center" }))
      return
    }

    const id = edicion?.id ?? contratoNuevoId
    const supabase = createClient()
    const subidos: DocumentoContratoSubido[] = []
    setPaso("subiendo")
    try {
      await Promise.all(
        tipo!.documentos
          .filter((d) => archivos[d.tipo])
          .map(async (d) => {
            const archivo = archivos[d.tipo]!
            // Al corregir, el nombre lleva un sufijo: el archivo anterior del
            // mismo tipo sigue existiendo hasta que la base acepte el cambio.
            // También con borrador: sus documentos ya están en esa carpeta.
            const sufijo = edicion || guardado ? `-${crypto.randomUUID().slice(0, 8)}` : ""
            const ruta = `${id}/${d.tipo}${sufijo}.${extension(archivo)}`
            const { error } = await supabase.storage.from("contratos").upload(ruta, archivo, { contentType: archivo.type, upsert: false })
            if (error) throw new Error(`No se pudo subir "${archivo.name}": ${error.message}`)
            subidos.push({ tipo: d.tipo, ruta, nombreArchivo: archivo.name, tamano: archivo.size, mime: archivo.type })
          })
      )
      // Lo nuevo reemplaza; lo demás que ya tenía, se conserva.
      const nuevosTipos = new Set(subidos.map((x) => x.tipo))
      const conservados = tipo!.documentos
        .filter((d) => !nuevosTipos.has(d.tipo) && existentes[d.tipo])
        .map((d) => existentes[d.tipo]!)
      const documentos = [...subidos, ...conservados]

      setPaso("guardando")
      const numero = edicion
        ? await reenviarSolicitudContrato(id, proyectoId, f, documentos)
        : await crearSolicitudContrato(id, proyectoId, f, documentos)

      // Archivos viejos que ya no usa la solicitud (reemplazados o quitados):
      // se borran; si falla, no afecta la solicitud.
      if (edicion) {
        const enUso = new Set(documentos.map((x) => x.ruta))
        const sobran = edicion.documentos.map((x) => x.ruta).filter((r) => !enUso.has(r))
        if (sobran.length > 0) await supabase.storage.from("contratos").remove(sobran)
      }
      // Ya se envió: el borrador sobra, con los documentos que ya no usa. Si no se
      // puede borrar, no afecta la solicitud (al abrirlo otra vez se descarta solo).
      if (!edicion && guardado) {
        const r = await descartarBorradorContrato(proyectoId)
        if (!r.ok) console.error("No se pudo borrar el borrador después de enviar", r.error)
        const sobran = rutasQueSobran(guardado.rutas, documentos.map((x) => x.ruta))
        if (sobran.length > 0) await supabase.storage.from("contratos").remove(sobran)
        onBorrador?.(null)
      }
      // La solicitud ya quedó: los anexos que fallen se agregan después desde su detalle.
      const erroresAnexos = !edicion && anexosNuevos.length > 0 ? await subirAnexosContrato(id, anexosNuevos) : []
      onEnviada(numero, erroresAnexos.length > 0 ? `No se pudieron subir estos anexos (agrégalos desde la solicitud): ${erroresAnexos.join("; ")}` : undefined)
    } catch (err) {
      // No se guardó (es una sola transacción): se borran los archivos nuevos.
      if (subidos.length > 0) await supabase.storage.from("contratos").remove(subidos.map((s) => s.ruta))
      setErrorGeneral(err instanceof Error ? err.message : "No se pudo mandar la solicitud.")
    } finally {
      setPaso(null)
    }
  }

  // Guarda lo que va del formulario para seguir después: sube los documentos
  // nuevos a la carpeta del contrato y borra los del borrador anterior que ya no usa.
  async function guardarBorrador() {
    setErrorGeneral(null)
    const supabase = createClient()
    const subidos: DocumentoContratoSubido[] = []
    setGuardandoBorrador(true)
    try {
      const docsTipo = tipo?.documentos ?? []
      await Promise.all(
        docsTipo
          .filter((d) => archivos[d.tipo])
          .map(async (d) => {
            const archivo = archivos[d.tipo]!
            const ruta = `${contratoNuevoId}/${d.tipo}-${crypto.randomUUID().slice(0, 8)}.${extension(archivo)}`
            const { error } = await supabase.storage.from("contratos").upload(ruta, archivo, { contentType: archivo.type, upsert: false })
            if (error) throw new Error(`No se pudo subir "${archivo.name}": ${error.message}`)
            subidos.push({ tipo: d.tipo, ruta, nombreArchivo: archivo.name, tamano: archivo.size, mime: archivo.type })
          })
      )
      const nuevosTipos = new Set(subidos.map((x) => x.tipo))
      const conservados = docsTipo.filter((d) => !nuevosTipos.has(d.tipo) && existentes[d.tipo]).map((d) => existentes[d.tipo]!)
      const documentos = [...subidos, ...conservados]
      const en = valorDe(await guardarBorradorContrato(proyectoId, contratoNuevoId, f, documentos))
      const rutas = documentos.map((x) => x.ruta)
      const sobran = rutasQueSobran(guardado?.rutas ?? [], rutas)
      if (sobran.length > 0) await supabase.storage.from("contratos").remove(sobran)
      setExistentes(Object.fromEntries(documentos.map((x) => [x.tipo, x])))
      setArchivos({})
      setGuardado({ en, rutas })
      onBorrador?.({ contratoId: contratoNuevoId, form: f, documentos, actualizadoAt: en })
    } catch (err) {
      if (subidos.length > 0) await supabase.storage.from("contratos").remove(subidos.map((x) => x.ruta))
      setErrorGeneral(err instanceof Error ? err.message : "No se pudo guardar el borrador.")
    } finally {
      setGuardandoBorrador(false)
    }
  }

  async function descartarBorrador() {
    setGuardandoBorrador(true)
    setErrorGeneral(null)
    try {
      valorDe(await descartarBorradorContrato(proyectoId))
      if (guardado && guardado.rutas.length > 0) await createClient().storage.from("contratos").remove(guardado.rutas)
      setF(FORMULARIO_VACIO)
      setExistentes({})
      setArchivos({})
      setAnexosNuevos([])
      setErrores({})
      setErroresArchivo({})
      setGuardado(null)
      setContratoNuevoId(crypto.randomUUID())
      setDescartar(false)
      onBorrador?.(null)
    } catch (err) {
      setErrorGeneral(err instanceof Error ? err.message : "No se pudo descartar el borrador.")
      setDescartar(false)
    } finally {
      setGuardandoBorrador(false)
    }
  }

  const objetoSinVerbo = f.objeto.trim().length > 3 && !empiezaConVerbo(f.objeto)

  return (
    <form onSubmit={enviar} noValidate className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onCancelar} disabled={enviando}>
          <ArrowLeft className="size-4" /> Volver a las solicitudes
        </Button>
        <p className="text-sm text-muted-foreground">
          {edicion ? `Corregir la solicitud ${edicion.codigo} de ` : "Nueva solicitud para "}
          <span className="font-medium text-foreground">{proyectoNombre}</span>
        </p>
      </div>
      {edicion?.motivoResolucion && (
        <div className="rounded-md border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900">
          <p className="font-medium">
            Jurídica la devolvió{edicion.resueltoPorNombre ? ` (${edicion.resueltoPorNombre})` : ""}. Motivo:
          </p>
          <p className="whitespace-pre-line">{edicion.motivoResolucion}</p>
        </div>
      )}

      {/* 1. Tipo de contrato */}
      <Seccion titulo="Tipo de contrato" ayuda="Define qué documentos se piden para este contrato.">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label="Tipo de contrato" data-error={Boolean(errores.tipo)}>
          {TIPOS_CONTRATO.map((t) => {
            const activo = f.tipo === t.valor
            return (
              <button
                key={t.valor}
                type="button"
                role="radio"
                aria-checked={activo}
                disabled={enviando}
                onClick={() => elegirTipo(t.valor)}
                className={`rounded-md border px-3 py-2.5 text-left text-sm transition-colors ${
                  activo ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"
                }`}
              >
                <span className="font-medium">{t.titulo}</span>
                <span className={`block text-xs ${activo ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                  {(() => {
                    const n = t.documentos.filter((d) => d.obligatorio).length
                    return `${n} ${n === 1 ? "documento obligatorio" : "documentos obligatorios"}`
                  })()}
                </span>
              </button>
            )
          })}
        </div>
        {f.tipo === "obra" && (
          <div className="space-y-1 rounded-md border bg-muted/30 p-3">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <Checkbox
                checked={f.manoObraAparte}
                onCheckedChange={(v) => cambiar("manoObraAparte", v === true, "items")}
                disabled={enviando}
                className="mt-0.5"
              />
              ¿Se van a montar otros contratos para estos ítems, como un contrato de mano de obra?
            </label>
            <p className="text-xs text-muted-foreground">
              {f.manoObraAparte
                ? "Sí: este contrato toma solo la parte de materiales de cada ítem (el valor del ítem menos su mano de obra) y la mano de obra queda libre para su propio contrato."
                : "No: es a todo costo; toma el ítem completo (materiales y mano de obra)."}
            </p>
          </div>
        )}
        <MensajeError texto={errores.tipo} />
      </Seccion>

      {/* 2. Contratista */}
      <Seccion titulo="Contratista" ayuda="Sus datos y documentos generales salen del directorio de Contratistas.">
        {errorContratistas && <p className="text-sm text-destructive">{errorContratistas}</p>}
        {contratista ? (
          <div className="space-y-3 rounded-md border bg-muted/30 p-3">
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium break-words">{contratista.nombre}</p>
                <p className="text-sm text-muted-foreground">
                  {contratista.tipoPersona === "juridica" ? "Persona jurídica" : "Persona natural"} · {documentoFormateado(contratista)}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => cambiar("contratistaId", "")} disabled={enviando}>
                Cambiar
              </Button>
            </div>
            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
              {contratista.tipoPersona === "juridica" && (
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Representante legal</dt>
                  <dd className="break-words">
                    {contratista.representanteNombre} · {contratista.representanteTipoDocumento} {contratista.representanteNumeroDocumento}
                  </dd>
                </div>
              )}
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Teléfono</dt>
                <dd>{contratista.telefono}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Dirección</dt>
                <dd className="break-words">
                  {contratista.direccion}, {contratista.ciudad}
                </dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Cuenta (en Terceros)</dt>
                <dd>
                  <CuentasTercero terceroId={contratista.terceroId} />
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-1.5">
              {DOCUMENTOS_POR_PERSONA[contratista.tipoPersona].map((d) => {
                const tiene = contratista.documentos.some((x) => x.tipo === d.tipo)
                if (!tiene && !d.obligatorio) return null
                return (
                  <Badge
                    key={d.tipo}
                    variant="outline"
                    className={tiene ? "border-transparent bg-emerald-100 text-emerald-800" : "border-transparent bg-red-100 text-red-800"}
                  >
                    {tiene ? "✓" : "Falta"} {d.titulo.replace(/ \(si aplica\)$/, "")}
                  </Badge>
                )
              })}
            </div>
          </div>
        ) : (
          <div className="relative" data-error={Boolean(errores.contratistaId)}>
            <Search className="pointer-events-none absolute top-[18px] left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              id="buscar-contratista-contrato"
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value)
                setListaAbierta(true)
              }}
              onFocus={() => setListaAbierta(true)}
              onBlur={() => setTimeout(() => setListaAbierta(false), 150)}
              placeholder={contratistas === null ? "Cargando contratistas..." : "Buscar contratista por nombre o documento"}
              disabled={enviando || contratistas === null}
              className={`${claseCampo(Boolean(errores.contratistaId))} pl-9`}
              role="combobox"
              aria-expanded={listaAbierta}
              aria-controls="lista-contratistas-contrato"
            />
            {listaAbierta && contratistas && (
              <ul
                id="lista-contratistas-contrato"
                role="listbox"
                className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-popover shadow-md"
              >
                {coincidencias.length === 0 ? (
                  <li className="px-3 py-2 text-sm text-muted-foreground">
                    {contratistas.length === 0
                      ? "Todavía no hay contratistas. Créalo primero en Contratos › Contratistas."
                      : "Ningún contratista coincide. Si es nuevo, créalo en Contratos › Contratistas."}
                  </li>
                ) : (
                  coincidencias.map((c) => (
                    <li key={c.id} role="option" aria-selected={false}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => elegirContratista(c)}
                        className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                      >
                        <span className="font-medium">{c.nombre}</span>
                        <span className="block text-xs text-muted-foreground">{documentoFormateado(c)}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
            )}
            <MensajeError texto={errores.contratistaId} />
          </div>
        )}
      </Seccion>

      {/* 3. Objeto */}
      <Seccion titulo="Objeto del contrato" ayuda='Describe las acciones empezando con un verbo en infinitivo: "Desarrollar...", "Ejecutar...", "Suministrar e instalar...".'>
        <div data-error={Boolean(errores.objeto)}>
          <textarea
            id="contrato-objeto"
            rows={3}
            value={f.objeto}
            onChange={(e) => cambiar("objeto", e.target.value)}
            disabled={enviando}
            className={claseArea(Boolean(errores.objeto))}
            placeholder="Ejecutar las obras de mampostería y pañetes del bloque 2..."
          />
          {errores.objeto ? (
            <MensajeError texto={errores.objeto} />
          ) : (
            objetoSinVerbo && <p className="text-xs text-amber-700">Debe empezar con un verbo en infinitivo (terminado en -ar, -er o -ir).</p>
          )}
        </div>
      </Seccion>

      {/* 4. Valor y anexo */}
      <Seccion titulo="Valor y anexo" ayuda="El anexo es el valor del trabajo completo o la tabla de valores unitarios por actividad.">
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Tipo de anexo">
          {(
            [
              ["valor_global", ETIQUETA_ANEXO_TIPO.valor_global],
              ["valores_unitarios", ETIQUETA_ANEXO_TIPO.valores_unitarios],
            ] as const
          )
            .filter(([valor]) => valor === "valores_unitarios" || !soloValoresUnitarios(f.tipo))
            .map(([valor, titulo]) => (
            <Button
              key={valor}
              type="button"
              role="radio"
              aria-checked={f.anexoTipo === valor}
              variant={f.anexoTipo === valor ? "default" : "outline"}
              size="sm"
              onClick={() => cambiar("anexoTipo", valor, "items")}
              disabled={enviando}
            >
              {titulo}
            </Button>
          ))}
        </div>

        {f.anexoTipo === "valor_global" ? (
          <div className="space-y-4">
          <div className="max-w-sm space-y-1" data-error={Boolean(errores.valor)}>
            <label htmlFor="contrato-valor" className="text-xs font-medium text-muted-foreground">
              Valor del contrato (pesos) *
            </label>
            <input
              id="contrato-valor"
              inputMode="decimal"
              value={f.valor}
              onChange={(e) => cambiar("valor", e.target.value)}
              placeholder="Ej. 25.000.000"
              disabled={enviando}
              className={claseCampo(Boolean(errores.valor))}
            />
            {errores.valor ? (
              <MensajeError texto={errores.valor} />
            ) : (
              total !== null && total > 0 && <p className="text-xs text-muted-foreground tabular-nums">{pesosEnLetras(total)}</p>
            )}
          </div>
          {permiteItemsGlobales(f.tipo) && (
            <ListaItemsGlobales
              items={f.itemsGlobales}
              valor={total}
              error={errores.itemsGlobales}
              disabled={enviando}
              onChange={(items) => cambiar("itemsGlobales", items)}
            />
          )}
          </div>
        ) : catalogo === null && !errorCatalogo ? (
          <p className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 size-4 animate-spin" /> Cargando el presupuesto del proyecto...
          </p>
        ) : errorCatalogo || (catalogo && catalogo.length === 0) ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {errorCatalogo ??
              "El proyecto no tiene presupuesto vigente con ítems (cantidad y valor unitario): no se puede contratar a valores unitarios. Usa valor global o carga el presupuesto."}
          </p>
        ) : (
          <div className="space-y-2" data-error={Boolean(errores.items)}>
            <p className="text-xs text-muted-foreground">
              Cada actividad es un ítem del presupuesto vigente. Si la cantidad pasa lo disponible (presupuestado menos lo que ya
              tienen otros contratos) o el valor unitario pasa el del presupuesto, el contrato va primero a Gerencia para que lo
              autorice.
            </p>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="bg-primary text-left text-xs text-primary-foreground">
                    <th className="px-2 py-2 font-medium">Ítem del presupuesto</th>
                    <th className="w-16 px-2 py-2 font-medium">Unidad</th>
                    <th className="w-28 px-2 py-2 text-right font-medium">Cantidad</th>
                    <th className="w-36 px-2 py-2 text-right font-medium">Valor unitario</th>
                    <th className="w-36 px-2 py-2 text-right font-medium">Total</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {f.items.map((it, i) => {
                    const ref = it.presupuestoItemId ? catalogoPorId.get(it.presupuestoItemId) : undefined
                    const c = leerNumero(it.cantidad)
                    const v = leerNumero(it.valorUnitario)
                    const subtotal = c !== null && v !== null ? c * v : null
                    // Cupo de la actividad: la mano de obra completa o un trabajo (20270101004400).
                    const conTrabajos = Boolean(ref && tieneTrabajos(ref, f.tipo))
                    const cupo = ref ? cupoActividad(ref, cupoTipo, it.manoObraCategoriaId) : null
                    // Con trabajos, lo que frena depende del trabajo elegido (20270101007900).
                    const noListo = ref ? motivoItemNoListo(ref, cupoTipo, conTrabajos ? it.manoObraCategoriaId || null : undefined) : null
                    const disponible = cupo?.disponible ?? 0
                    const excedeCantidad = Boolean(cupo && c !== null && c > disponible)
                    const tope = cupo?.tope ?? 0
                    const excedeValor = Boolean(cupo && v !== null && v > tope)
                    const cambiarItem = (cambios: Partial<typeof it>) =>
                      cambiar(
                        "items",
                        f.items.map((x, j) => (j === i ? { ...x, ...cambios } : x)),
                        "items"
                      )
                    return (
                      <tr key={i} className="border-t align-top">
                        <td className="p-1">
                          {ref ? (
                            <div className="flex items-start gap-2 px-1 py-1">
                              <div className="min-w-0 flex-1">
                                <p className="break-words">
                                  <span className="font-medium tabular-nums">{ref.codigo}</span> {ref.descripcion}
                                </p>
                                {conTrabajos && (
                                  <select
                                    aria-label={`Trabajo ${i + 1}`}
                                    value={it.manoObraCategoriaId ?? ""}
                                    onChange={(e) => {
                                      const nuevo = cupoActividad(ref, cupoTipo, e.target.value)
                                      cambiarItem({
                                        manoObraCategoriaId: e.target.value,
                                        valorUnitario: nuevo ? numero(nuevo.tope) : it.valorUnitario,
                                      })
                                    }}
                                    disabled={enviando}
                                    className={`${claseCampo(!cupo)} my-1`}
                                  >
                                    <option value="" disabled={Boolean(motivoItemNoListo(ref, cupoTipo, null))}>
                                      Mano de obra completa (todos los trabajos)
                                    </option>
                                    {ref.trabajos!.map((t, k) =>
                                      t.pendiente ? (
                                        <option key={`pendiente-${k}`} value={`pendiente-${k}`} disabled>
                                          {t.nombre} · en aprobación
                                        </option>
                                      ) : (
                                        <option key={t.categoriaId} value={t.categoriaId}>
                                          {t.nombre} · disponible {numero(t.disponible)}
                                        </option>
                                      )
                                    )}
                                  </select>
                                )}
                                {!cupo ? (
                                  <p className="text-xs text-destructive">El trabajo elegido ya no está en la mano de obra del ítem. Elige otro.</p>
                                ) : (
                                  <p className="text-xs text-muted-foreground tabular-nums">
                                    Disponible {numero(disponible)} de {numero(ref.cantidad)} ·{" "}
                                    {cupo.trabajo
                                      ? `${cupo.trabajo.nombre} ${pesos(tope)} c/u`
                                      : f.tipo === "mano_obra" && !sinManoObraEnApu(ref, f.tipo)
                                        ? `mano de obra ${pesos(tope)} c/u (ítem completo ${pesos(ref.valorUnitario)})`
                                        : `${pesos(ref.valorUnitario)} c/u`}
                                  </p>
                                )}
                                {noListo && (
                                  <p className="text-xs text-destructive">
                                    No se puede contratar todavía: {noListo.toLowerCase()}.
                                  </p>
                                )}
                                {sinManoObraEnApu(ref, f.tipo) && (
                                  <p className="text-xs text-amber-700 dark:text-amber-400">
                                    El APU de este ítem no tiene mano de obra: el tope es el ítem completo y Jurídica lo verá marcado.
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => cambiarItem({ presupuestoItemId: "", cantidad: "", valorUnitario: "", manoObraCategoriaId: "" })}
                                className="shrink-0 text-xs text-primary hover:underline"
                                disabled={enviando}
                              >
                                Cambiar
                              </button>
                            </div>
                          ) : (
                            <>
                            {it.presupuestoItemId && catalogo && (
                              <p className="px-1 pb-1 text-xs text-destructive">
                                Este ítem ya no está en el presupuesto vigente (¿cambió la versión?). Elige otro.
                              </p>
                            )}
                            <SelectorItemPresupuesto
                              etiqueta={`Ítem del presupuesto ${i + 1}`}
                              tipo={cupoTipo}
                              conAgotados
                              catalogo={catalogoParaSelector}
                              excluir={itemsUsados}
                              disabled={enviando}
                              onElegir={(item) => {
                                // Ítem con la mano de obra dividida: se propone el primer
                                // trabajo libre (no usado en otra fila y con disponible).
                                const real = catalogoPorId.get(item.id)
                                let trabajo = ""
                                if (real && tieneTrabajos(real, f.tipo)) {
                                  const usados = new Set(
                                    f.items.filter((x) => x.presupuestoItemId === item.id).map((x) => x.manoObraCategoriaId)
                                  )
                                  const libres = real.trabajos!.filter((t) => !t.pendiente && !usados.has(t.categoriaId))
                                  trabajo = (libres.find((t) => t.disponible > 0) ?? libres[0])?.categoriaId ?? ""
                                }
                                const cupoNuevo = real ? cupoActividad(real, cupoTipo, trabajo) : null
                                cambiarItem({
                                  presupuestoItemId: item.id,
                                  manoObraCategoriaId: trabajo,
                                  // Se propone el tope (mano de obra en mano de obra); pasarlo lo autoriza Gerencia.
                                  valorUnitario: numero(cupoNuevo?.tope ?? item.valorUnitario),
                                })
                              }}
                            />
                            </>
                          )}
                        </td>
                        <td className="px-2 py-2.5">{ref?.unidad ?? "—"}</td>
                        <td className="p-1">
                          <input
                            aria-label={`Cantidad ${i + 1}`}
                            inputMode="decimal"
                            value={it.cantidad}
                            onChange={(e) => cambiarItem({ cantidad: e.target.value })}
                            disabled={enviando || !ref}
                            className={`${claseCampo()} text-right ${excedeCantidad ? "border-violet-400" : ""}`}
                          />
                          {excedeCantidad && (
                            <p className="px-1 text-xs text-violet-700 dark:text-violet-300">Quedan {numero(disponible)}: lo autoriza Gerencia</p>
                          )}
                        </td>
                        <td className="p-1">
                          <input
                            aria-label={`Valor unitario ${i + 1}`}
                            inputMode="decimal"
                            value={it.valorUnitario}
                            onChange={(e) => cambiarItem({ valorUnitario: e.target.value })}
                            disabled={enviando || !ref}
                            className={`${claseCampo()} text-right ${excedeValor ? "border-violet-400" : ""}`}
                          />
                          {excedeValor && (
                            <p className="px-1 text-xs text-violet-700 dark:text-violet-300">Tope {pesos(tope)}: lo autoriza Gerencia</p>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right tabular-nums">{subtotal !== null ? pesos(subtotal) : "—"}</td>
                        <td className="p-1 text-center">
                          <button
                            type="button"
                            onClick={() => cambiar("items", f.items.length > 1 ? f.items.filter((_, j) => j !== i) : [{ ...ITEM_VACIO }], "items")}
                            className="mt-1 rounded p-1 text-muted-foreground hover:text-destructive"
                            aria-label={`Quitar actividad ${i + 1}`}
                            disabled={enviando}
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-muted/40 font-medium">
                    <td colSpan={4} className="px-2 py-2 text-right">
                      Valor del contrato
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{pesos(total ?? 0)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => cambiar("items", [...f.items, { ...ITEM_VACIO }], "items")} disabled={enviando}>
              <Plus className="size-4" /> Agregar actividad
            </Button>
            <MensajeError texto={errores.items} />
            {haySobreTope && (
              <div className="space-y-1 rounded-md border border-violet-300 bg-violet-50 p-3 dark:bg-violet-950/30" data-error={Boolean(errores.sobreTope)}>
                <label htmlFor="contrato-sobre-tope" className="text-sm font-medium text-violet-900 dark:text-violet-200">
                  Justificación para Gerencia *
                </label>
                <p className="text-xs text-violet-800 dark:text-violet-300">
                  Hay actividades que se pasan del presupuesto (en cantidad o en valor unitario). El contrato va primero a
                  Gerencia para que lo autorice; después sigue a pre-aprobación de Jurídica.
                </p>
                <textarea
                  id="contrato-sobre-tope"
                  rows={3}
                  value={f.sobreTopeJustificacion}
                  onChange={(e) => cambiar("sobreTopeJustificacion", e.target.value, "sobreTope")}
                  placeholder="Por qué hay que pasarse del presupuesto (mayores cantidades, precio de mercado, cotizaciones, condiciones de la obra...)"
                  disabled={enviando}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
                <MensajeError texto={errores.sobreTope} />
              </div>
            )}
          </div>
        )}

        {pideValorMensual(f.tipo) && (
          <div className="max-w-sm space-y-1" data-error={Boolean(errores.valorMensual)}>
            <label htmlFor="contrato-valor-mensual" className="text-xs font-medium text-muted-foreground">
              Valor del pago mensual (pesos) *
            </label>
            <input
              id="contrato-valor-mensual"
              inputMode="decimal"
              value={f.valorMensual}
              onChange={(e) => cambiar("valorMensual", e.target.value)}
              placeholder="Ej. 2.500.000"
              disabled={enviando}
              className={claseCampo(Boolean(errores.valorMensual))}
            />
            {errores.valorMensual ? (
              <MensajeError texto={errores.valorMensual} />
            ) : (
              leerNumero(f.valorMensual) !== null && (
                <p className="text-xs text-muted-foreground tabular-nums">{pesosEnLetras(leerNumero(f.valorMensual)!)}</p>
              )
            )}
            <p className="text-xs text-muted-foreground">Obligatorio para {tipo?.titulo.toLowerCase()}, además del valor del contrato.</p>
          </div>
        )}
      </Seccion>

      {/* 5. Forma de pago */}
      <Seccion titulo="Forma de pago">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-4" data-error={Boolean(errores.anticipoPorcentaje)}>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={f.tieneAnticipo}
                onCheckedChange={(v) => {
                  cambiar("tieneAnticipo", v === true, "anticipoPorcentaje")
                  if (v !== true) cambiar("anticipoPorcentaje", "")
                }}
                disabled={enviando}
              />
              Tiene anticipo
            </label>
            {f.tieneAnticipo && (
              <div className="flex items-center gap-2">
                <label htmlFor="contrato-anticipo" className="text-sm text-muted-foreground">
                  Porcentaje
                </label>
                <input
                  id="contrato-anticipo"
                  inputMode="decimal"
                  value={f.anticipoPorcentaje}
                  onChange={(e) => cambiar("anticipoPorcentaje", e.target.value)}
                  disabled={enviando}
                  className={`${claseCampo(Boolean(errores.anticipoPorcentaje))} w-20 text-right`}
                />
                <span className="text-sm">%</span>
                {total !== null && total > 0 && leerNumero(f.anticipoPorcentaje) !== null && (
                  <span className="text-sm text-muted-foreground tabular-nums">
                    = {pesos((total * leerNumero(f.anticipoPorcentaje)!) / 100)}
                  </span>
                )}
              </div>
            )}
          </div>
          {f.tipo && (
            <div className="space-y-1">
              {polizaObligatoria(f.tipo) ? (
                <p className="text-sm text-muted-foreground">
                  Este tipo de contrato siempre requiere póliza: Jurídica la revisa antes de las actas.
                </p>
              ) : f.tieneAnticipo ? (
                // Con anticipo la póliza es obligatoria (amparo de buen manejo del anticipo).
                <p className="text-sm text-muted-foreground">
                  Con anticipo el contrato requiere póliza: Jurídica la revisa antes de las actas.
                </p>
              ) : (
                <>
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={f.requierePoliza}
                      onCheckedChange={(v) => cambiar("requierePoliza", v === true)}
                      disabled={enviando}
                    />
                    Requiere póliza
                  </label>
                  <p className="text-xs text-muted-foreground">
                    {f.requierePoliza
                      ? "Al aprobarse el contrato hay que subir la póliza y Jurídica la aprueba antes de las actas."
                      : "Sin póliza: al aprobarse el contrato se pueden hacer actas de una vez."}
                  </p>
                </>
              )}
            </div>
          )}
          {f.tieneAnticipo && total !== null && total > 0 && leerNumero(f.anticipoPorcentaje) !== null && !errores.anticipoPorcentaje && (
            <p className="rounded-md bg-muted/50 px-3 py-2 text-xs">
              <span className="font-medium">Anticipo en letras: </span>
              {anticipoEnLetras(leerNumero(f.anticipoPorcentaje)!, total)}
            </p>
          )}
          <MensajeError texto={errores.anticipoPorcentaje} />
          <div className="space-y-1" data-error={Boolean(errores.formaPago)}>
            <label htmlFor="contrato-forma-pago" className="text-xs font-medium text-muted-foreground">
              Forma y plazo de pago {f.tieneAnticipo ? "del saldo " : ""}*
            </label>
            <textarea
              id="contrato-forma-pago"
              rows={2}
              value={f.formaPago}
              onChange={(e) => cambiar("formaPago", e.target.value)}
              placeholder="Ej. Actas de avance quincenales, pagaderas a 30 días de radicada la factura."
              disabled={enviando}
              className={claseArea(Boolean(errores.formaPago))}
            />
            <MensajeError texto={errores.formaPago} />
          </div>
          <MetodoPagoContrato
            metodo={f.metodoPago}
            observaciones={f.pagoObservaciones}
            error={errores.pagoObservaciones}
            disabled={enviando}
            claseTexto={claseArea(Boolean(errores.pagoObservaciones))}
            onMetodo={(m) => cambiar("metodoPago", m, "pagoObservaciones")}
            onObservaciones={(t) => cambiar("pagoObservaciones", t)}
            titularDistinto={f.pseTitularDistinto}
            titularNombre={f.pseTitularNombre}
            errorTitular={errores.pseTitularNombre}
            claseTitular={claseCampo(Boolean(errores.pseTitularNombre))}
            onTitularDistinto={(v) => {
              cambiar("pseTitularDistinto", v, "pseTitularNombre")
              if (!v) cambiar("pseTitularNombre", "")
            }}
            onTitularNombre={(t) => cambiar("pseTitularNombre", t)}
            titularCuenta={f.titularCuenta}
            errorTitularCuenta={errores.titularCuenta}
            quienFactura={contratista?.nombre ?? null}
            onTitularCuenta={(v) => cambiar("titularCuenta", v)}
          />
        </div>
      </Seccion>

      {/* 6. Plazo */}
      <Seccion titulo="Plazo del contrato">
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Tipo de plazo">
          {(
            [
              ["fechas", "Por fechas"],
              ["duracion", "Por duración"],
            ] as const
          ).map(([valor, titulo]) => (
            <Button
              key={valor}
              type="button"
              role="radio"
              aria-checked={f.plazoTipo === valor}
              variant={f.plazoTipo === valor ? "default" : "outline"}
              size="sm"
              onClick={() => cambiar("plazoTipo", valor, "plazo")}
              disabled={enviando}
            >
              {titulo}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3" data-error={Boolean(errores.plazo)}>
          <div className="space-y-1">
            <label htmlFor="contrato-inicio" className="text-xs font-medium text-muted-foreground">
              {f.plazoTipo === "fechas" ? "Fecha de inicio *" : "Inicio estimado (opcional)"}
            </label>
            <CampoFecha sinEstilo id="contrato-inicio" value={f.fechaInicio} onChange={(e) => cambiar("fechaInicio", e.target.value, "plazo")} disabled={enviando} className={claseCampo(Boolean(errores.plazo))} />
          </div>
          {f.plazoTipo === "fechas" ? (
            <div className="space-y-1">
              <label htmlFor="contrato-fin" className="text-xs font-medium text-muted-foreground">
                Fecha de fin *
              </label>
              <CampoFecha sinEstilo id="contrato-fin" value={f.fechaFin} min={f.fechaInicio || undefined} onChange={(e) => cambiar("fechaFin", e.target.value, "plazo")} disabled={enviando} className={claseCampo(Boolean(errores.plazo))} />
            </div>
          ) : (
            <div className="space-y-1">
              <label htmlFor="contrato-duracion" className="text-xs font-medium text-muted-foreground">
                Duración *
              </label>
              <div className="flex gap-2">
                <input
                  id="contrato-duracion"
                  inputMode="numeric"
                  value={f.duracionCantidad}
                  onChange={(e) => cambiar("duracionCantidad", e.target.value, "plazo")}
                  placeholder="Ej. 3"
                  disabled={enviando}
                  className={`${claseCampo(Boolean(errores.plazo))} w-24`}
                />
                <select
                  aria-label="Unidad de la duración"
                  value={f.duracionUnidad}
                  onChange={(e) => cambiar("duracionUnidad", e.target.value as "dias" | "meses", "plazo")}
                  disabled={enviando}
                  className={`${claseCampo()} w-28`}
                >
                  <option value="dias">días</option>
                  <option value="meses">meses</option>
                </select>
              </div>
            </div>
          )}
        </div>
        <MensajeError texto={errores.plazo} />
      </Seccion>

      {/* 7. Obligaciones y entregables */}
      {(
        [
          [
            "obligaciones",
            "Obligaciones específicas *",
            "La tabla trae las que ya están en la plantilla del tipo de contrato (van solas en la minuta). Abajo escribe solo las adicionales; si no hay, escribe «N/A» o «No aplica».",
            "Agregar obligación",
          ],
          ["entregables", "Entregables *", "Obligatorio: si de verdad no hay, escribe «N/A» o «No aplica».", "Agregar entregable"],
        ] as const
      ).map(([campo, titulo, ayuda, boton]) => (
        <Seccion key={campo} titulo={titulo} ayuda={ayuda}>
          {campo === "obligaciones" && <TablaObligacionesPlantilla tipo={f.tipo} />}
          {campo === "obligaciones" && f.tipo && <p className="text-sm font-medium">Obligaciones adicionales</p>}
          {f[campo].length > 0 && (
            <ol className="space-y-2">
              {f[campo].map((texto, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-2 w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}.</span>
                  <textarea
                    aria-label={`${titulo} ${i + 1}`}
                    rows={1}
                    value={texto}
                    onChange={(e) => cambiarLista(campo, i, e.target.value)}
                    disabled={enviando}
                    className={`${claseArea()} min-h-9`}
                  />
                  <button
                    type="button"
                    onClick={() => setF((v) => ({ ...v, [campo]: v[campo].filter((_, j) => j !== i) }))}
                    className="mt-1.5 rounded p-1 text-muted-foreground hover:text-destructive"
                    aria-label={`Quitar ${titulo.toLowerCase()} ${i + 1}`}
                    disabled={enviando}
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap gap-2" data-error={Boolean(errores[campo])}>
            <Button type="button" variant="outline" size="sm" onClick={() => setF((v) => ({ ...v, [campo]: [...v[campo], ""] }))} disabled={enviando}>
              <Plus className="size-4" /> {boton}
            </Button>
            {f[campo].every((t) => !t.trim()) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setF((v) => ({ ...v, [campo]: ["No aplica"] }))
                  setErrores((e) => ({ ...e, [campo]: undefined }))
                }}
                disabled={enviando}
              >
                No aplica
              </Button>
            )}
          </div>
          <MensajeError texto={errores[campo]} />
        </Seccion>
      ))}

      {/* 8. Domicilio y datos para la minuta (según el tipo) */}
      <Seccion titulo="Domicilio y datos para la minuta" ayuda="Jurídica los usa para llenar la minuta del contrato.">
        <div className="max-w-md space-y-1" data-error={Boolean(errores.departamentoDomicilio)}>
          <label htmlFor="contrato-departamento" className="text-xs font-medium text-muted-foreground">
            Departamento de domicilio del contrato *
          </label>
          <input
            id="contrato-departamento"
            value={f.departamentoDomicilio}
            onChange={(e) => cambiar("departamentoDomicilio", e.target.value)}
            placeholder="Ej. Arauca"
            disabled={enviando}
            className={claseCampo(Boolean(errores.departamentoDomicilio))}
          />
          <MensajeError texto={errores.departamentoDomicilio} />
        </div>

        {(f.tipo === "obra" || f.tipo === "mano_obra") && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1" data-error={Boolean(errores.pagoCadaDias)}>
              <label htmlFor="contrato-pago-cada" className="text-xs font-medium text-muted-foreground">
                Se pagará cada (días) *
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="contrato-pago-cada"
                  inputMode="numeric"
                  value={f.pagoCadaDias}
                  onChange={(e) => cambiar("pagoCadaDias", e.target.value)}
                  placeholder="Ej. 15"
                  disabled={enviando}
                  className={`${claseCampo(Boolean(errores.pagoCadaDias))} w-24 text-right`}
                />
                <span className="text-sm text-muted-foreground">días</span>
              </div>
              <MensajeError texto={errores.pagoCadaDias} />
            </div>
            <div className="space-y-2" data-error={Boolean(errores.retencion)}>
              <PreguntaSiNo
                id="contrato-retencion"
                etiqueta="¿Hay retención en garantía? *"
                valor={f.retencionGarantia}
                onChange={(v) => cambiar("retencionGarantia", v, "retencion")}
                disabled={enviando}
                conError={Boolean(errores.retencion) && !f.retencionGarantia}
              />
              {f.retencionGarantia === "si" && (
                <div className="flex items-center gap-2">
                  <label htmlFor="contrato-retencion-porcentaje" className="text-sm text-muted-foreground">
                    Porcentaje
                  </label>
                  <input
                    id="contrato-retencion-porcentaje"
                    inputMode="decimal"
                    value={f.retencionPorcentaje}
                    onChange={(e) => cambiar("retencionPorcentaje", e.target.value, "retencion")}
                    placeholder="Ej. 5"
                    disabled={enviando}
                    className={`${claseCampo(Boolean(errores.retencion))} w-20 text-right`}
                  />
                  <span className="text-sm">%</span>
                </div>
              )}
              <MensajeError texto={errores.retencion} />
            </div>
            {f.tipo === "mano_obra" && (
              <div className="space-y-1" data-error={Boolean(errores.exigeGarantia)}>
                <PreguntaSiNo
                  id="contrato-garantia-mano-obra"
                  etiqueta="¿El contrato exige garantías (pólizas)? *"
                  valor={f.exigeGarantia}
                  onChange={(v) => cambiar("exigeGarantia", v)}
                  disabled={enviando}
                  conError={Boolean(errores.exigeGarantia)}
                />
                <MensajeError texto={errores.exigeGarantia} />
              </div>
            )}
          </div>
        )}

        {f.tipo === "arrendamiento" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2" data-error={Boolean(errores.inmuebleDireccion)}>
              <label htmlFor="contrato-inmueble-direccion" className="text-xs font-medium text-muted-foreground">
                Dirección del inmueble *
              </label>
              <input
                id="contrato-inmueble-direccion"
                value={f.inmuebleDireccion}
                onChange={(e) => cambiar("inmuebleDireccion", e.target.value)}
                placeholder="Ej. Calle 21 # 18-45, bodega 3, Arauca"
                disabled={enviando}
                className={claseCampo(Boolean(errores.inmuebleDireccion))}
              />
              <MensajeError texto={errores.inmuebleDireccion} />
            </div>
            <div className="space-y-1 sm:col-span-2" data-error={Boolean(errores.inmuebleUso)}>
              <label htmlFor="contrato-inmueble-uso" className="text-xs font-medium text-muted-foreground">
                Uso del inmueble *
              </label>
              <input
                id="contrato-inmueble-uso"
                value={f.inmuebleUso}
                onChange={(e) => cambiar("inmuebleUso", e.target.value)}
                placeholder="Ej. uso comercial, como almacén de materiales de la obra"
                disabled={enviando}
                className={claseCampo(Boolean(errores.inmuebleUso))}
              />
              <MensajeError texto={errores.inmuebleUso} />
            </div>
            <div className="space-y-1" data-error={Boolean(errores.canonIva)}>
              <PreguntaSiNo
                id="contrato-canon-iva"
                etiqueta="¿El canon incluye el IVA? *"
                valor={f.canonIva === "incluido" ? "si" : f.canonIva === "mas_iva" ? "no" : ""}
                onChange={(v) => cambiar("canonIva", v === "si" ? "incluido" : "mas_iva")}
                disabled={enviando}
                conError={Boolean(errores.canonIva)}
                textoSi="Sí, incluye IVA"
                textoNo="No, más IVA"
              />
              <MensajeError texto={errores.canonIva} />
            </div>
            <div className="space-y-1" data-error={Boolean(errores.serviciosIncluidos)}>
              <PreguntaSiNo
                id="contrato-servicios"
                etiqueta="¿El canon incluye los servicios públicos? *"
                valor={f.serviciosIncluidos}
                onChange={(v) => cambiar("serviciosIncluidos", v)}
                disabled={enviando}
                conError={Boolean(errores.serviciosIncluidos)}
              />
              <MensajeError texto={errores.serviciosIncluidos} />
            </div>
            <div className="max-w-md space-y-1 sm:col-span-2" data-error={Boolean(errores.correoFactura)}>
              <label htmlFor="contrato-correo-factura" className="text-xs font-medium text-muted-foreground">
                Correo al que llega la factura *
              </label>
              <input
                id="contrato-correo-factura"
                inputMode="email"
                value={f.correoFactura}
                onChange={(e) => cambiar("correoFactura", e.target.value)}
                placeholder="Ej. facturacion@conycasoluciones.com"
                disabled={enviando}
                className={claseCampo(Boolean(errores.correoFactura))}
              />
              <MensajeError texto={errores.correoFactura} />
            </div>
          </div>
        )}

        {f.tipo === "alquiler_vehiculo" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1" data-error={Boolean(errores.bienNombre)}>
              <label htmlFor="contrato-bien-nombre" className="text-xs font-medium text-muted-foreground">
                Nombre corto del vehículo o la maquinaria *
              </label>
              <input
                id="contrato-bien-nombre"
                value={f.bienNombre}
                onChange={(e) => cambiar("bienNombre", e.target.value)}
                placeholder="Ej. retroexcavadora"
                disabled={enviando}
                className={claseCampo(Boolean(errores.bienNombre))}
              />
              <MensajeError texto={errores.bienNombre} />
            </div>
            <div className="space-y-1" data-error={Boolean(errores.actas)}>
              <label htmlFor="contrato-actas" className="text-xs font-medium text-muted-foreground">
                Actas parciales *
              </label>
              <select
                id="contrato-actas"
                value={f.actas}
                onChange={(e) => cambiar("actas", e.target.value as "" | ActasPeriodicidad)}
                disabled={enviando}
                className={claseCampo(Boolean(errores.actas))}
              >
                <option value="">— Elige —</option>
                {OPCIONES_ACTAS.map((a) => (
                  <option key={a.valor} value={a.valor}>
                    {a.titulo}
                  </option>
                ))}
              </select>
              <MensajeError texto={errores.actas} />
            </div>
            <div className="space-y-1" data-error={Boolean(errores.exigeGarantia)}>
              <PreguntaSiNo
                id="contrato-garantia"
                etiqueta="¿El contrato tiene garantías (pólizas)? *"
                valor={f.exigeGarantia}
                onChange={(v) => cambiar("exigeGarantia", v)}
                disabled={enviando}
                conError={Boolean(errores.exigeGarantia)}
              />
              <MensajeError texto={errores.exigeGarantia} />
            </div>
          </div>
        )}
      </Seccion>

      {/* 9. Notificación y observaciones */}
      <Seccion titulo="Notificación y observaciones">
        <div className="max-w-md space-y-1" data-error={Boolean(errores.correoNotificacion)}>
          <label htmlFor="contrato-correo" className="text-xs font-medium text-muted-foreground">
            Correo electrónico de notificación *
          </label>
          <input
            id="contrato-correo"
            inputMode="email"
            value={f.correoNotificacion}
            onChange={(e) => cambiar("correoNotificacion", e.target.value)}
            placeholder={contratista ? undefined : "Se llena al elegir el contratista"}
            disabled={enviando}
            className={claseCampo(Boolean(errores.correoNotificacion))}
          />
          <MensajeError texto={errores.correoNotificacion} />
        </div>
        <div className="space-y-1">
          <label htmlFor="contrato-observaciones" className="text-xs font-medium text-muted-foreground">
            Observaciones
          </label>
          <textarea id="contrato-observaciones" rows={3} value={f.observaciones} onChange={(e) => cambiar("observaciones", e.target.value)} disabled={enviando} className={claseArea()} />
        </div>
      </Seccion>

      {/* 10. Documentos del tipo de contrato */}
      <Seccion
        titulo="Documentos del contrato"
        ayuda={tipo ? `Específicos de ${tipo.titulo.toLowerCase()}. PDF, JPG o PNG de hasta 10 MB.` : "Elige primero el tipo de contrato."}
      >
        {tipo && (
          <ul className="divide-y rounded-md border">
            {tipo.documentos.map((d) => {
              const archivo = archivos[d.tipo]
              const existente = existentes[d.tipo]
              const err = erroresArchivo[d.tipo]
              const id = `contrato-archivo-${d.tipo}`
              return (
                <li key={d.tipo} className="flex flex-wrap items-center gap-3 px-3 py-2.5" data-error={Boolean(err)}>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      {d.titulo}
                      {d.obligatorio && <span className="text-destructive"> *</span>}
                    </p>
                    {err ? (
                      <p className="text-xs text-destructive">{err}</p>
                    ) : (
                      (archivo || existente) && (
                        <p
                          className="truncate text-xs text-muted-foreground"
                          title={archivo?.name ?? existente?.nombreArchivo}
                        >
                          {archivo ? archivo.name : `Actual: ${existente!.nombreArchivo}`}
                        </p>
                      )
                    )}
                  </div>
                  <input
                    id={id}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    className="sr-only"
                    disabled={enviando}
                    onChange={(e) => {
                      elegirArchivo(d.tipo, e.target.files?.[0])
                      e.target.value = ""
                    }}
                  />
                  <label
                    htmlFor={id}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm hover:bg-muted ${
                      enviando ? "pointer-events-none opacity-50" : ""
                    } ${err ? "border-destructive" : ""}`}
                  >
                    <FileUp className="size-4" />
                    {archivo || existente ? "Cambiar" : "Adjuntar"}
                  </label>
                  {(archivo || existente) && !d.obligatorio && (
                    <button
                      type="button"
                      onClick={() => {
                        setArchivos((a) => {
                          const sig = { ...a }
                          delete sig[d.tipo]
                          return sig
                        })
                        setExistentes((a) => {
                          const sig = { ...a }
                          delete sig[d.tipo]
                          return sig
                        })
                      }}
                      className="rounded p-1 text-muted-foreground hover:text-foreground"
                      aria-label={`Quitar ${d.titulo}`}
                      disabled={enviando}
                    >
                      <X className="size-4" />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Seccion>

      {/* 11. Anexos adicionales: lo que Jurídica pida aparte (20270101009000). */}
      <Seccion
        titulo="Anexos adicionales"
        ayuda={
          edicion
            ? "Uno o más archivos que Jurídica pida aparte de los documentos del contrato."
            : "Uno o más archivos que Jurídica pida aparte de los documentos del contrato. No se guardan en el borrador: adjúntalos antes de mandar la solicitud."
        }
      >
        {edicion ? (
          <AnexosContrato contratoId={edicion.id} titulo="Anexos de la solicitud" />
        ) : (
          <CampoAnexosContratoNuevos anexos={anexosNuevos} onCambio={setAnexosNuevos} disabled={enviando} />
        )}
      </Seccion>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        {errorGeneral && <p className="mr-auto text-sm text-destructive">{errorGeneral}</p>}
        {conBorrador && guardado && !errorGeneral && (
          <span className="mr-auto text-xs text-muted-foreground">Borrador guardado el {formatearFechaHora(guardado.en)}</span>
        )}
        <Button type="button" variant="outline" onClick={onCancelar} disabled={enviando}>
          Cancelar
        </Button>
        {conBorrador && guardado && (
          <Button type="button" variant="ghost" onClick={() => setDescartar(true)} disabled={enviando}>
            Descartar borrador
          </Button>
        )}
        {conBorrador && (
          <Button type="button" variant="outline" onClick={guardarBorrador} disabled={enviando}>
            {guardandoBorrador ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Guardar borrador
          </Button>
        )}
        <Button type="submit" disabled={enviando}>
          {paso !== null ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {paso === "subiendo"
            ? "Subiendo documentos..."
            : paso === "guardando"
              ? "Enviando..."
              : haySobreTope
                ? "Mandar a Gerencia para autorizar"
                : edicion
                  ? "Reenviar a pre-aprobación"
                  : "Mandar a pre-aprobación"}
        </Button>
      </div>

      <Dialog open={descartar} onOpenChange={(a) => !a && !guardandoBorrador && setDescartar(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Descartar el borrador</DialogTitle>
            <DialogDescription>Se borra lo guardado de la solicitud y sus documentos. No se puede deshacer.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDescartar(false)} disabled={guardandoBorrador}>
              Volver
            </Button>
            <Button type="button" variant="destructive" onClick={descartarBorrador} disabled={guardandoBorrador}>
              {guardandoBorrador && <Loader2 className="size-4 animate-spin" />} Descartar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}
