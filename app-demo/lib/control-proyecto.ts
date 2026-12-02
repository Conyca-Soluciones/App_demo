// ---------------------------------------------------------------------------
// Control del proyecto (Control › Visualización): tipos y cálculos puros sobre
// lo que devuelve control_proyecto (20261112000000_control_proyecto.sql). Va
// en lib/ para que la vista no importe nada del servidor y para probarlo sin
// base de datos (tests/control-proyecto.test.ts).
// ---------------------------------------------------------------------------

export type CapituloControl = {
  id: string
  codigo: string
  descripcion: string
  presupuesto: number
  compras: number
  extraordinarias: number // parte de compras
  actas: number
}

export type ItemSobrePresupuesto = {
  codigo: string
  descripcion: string
  capitulo: string
  presupuesto: number
  gastado: number
  exceso: number
}

export type ProveedorControl = { id: string; nombre: string; total: number; ordenes: number; insumos: number }

// Lo comprado de UN insumo a UN proveedor en el proyecto.
export type PrecioProveedor = {
  proveedorId: string
  insumoId: string
  codigo: number | null
  descripcion: string
  um: string | null
  cantidad: number
  valor: number // con IVA
  precioPromedio: number // sin IVA, con descuento
  ultima: string | null
  precioPresupuesto: number | null // maestro, sin IVA
}

export type ContratoControl = {
  id: string
  numero: number
  codigo: string // CJ-001-0001
  numeroContrato: string | null
  tipo: string
  contratista: string
  valor: number
  minutaAprobada: boolean
  actasAprobadas: number
  actasPorAprobar: number
}

export type ControlProyecto = {
  tienePresupuesto: boolean
  presupuesto: number
  presupuestoMateriales: number
  presupuestoManoObra: number
  compras: number // de obra (sin las requisiciones administrativas)
  extraordinarias: number // parte de compras: requisiciones extraordinarias (20270101009100)
  actas: number
  // Gasto administrativo del proyecto (20261231950000): OC de requisiciones
  // administrativas y pagos administrativos aprobados. No va contra un ítem.
  administrativoCompras: number
  administrativoPagos: number
  administrativoCajaMenor: number // parte de administrativoPagos
  administrativoNomina: number // parte de administrativoPagos
  excedentes: number
  salidasValor: number
  contratado: number
  actasContratadas: number
  sinItem: number
  capitulos: CapituloControl[]
  itemsSobre: ItemSobrePresupuesto[]
  proveedores: ProveedorControl[]
  precios: PrecioProveedor[]
  contratos: ContratoControl[]
}

type Fila = Record<string, unknown>

const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v))
const nn = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const t = (v: unknown) => (v === null || v === undefined ? "" : String(v))
const tn = (v: unknown) => (v === null || v === undefined ? null : String(v))
const filas = (v: unknown) => (Array.isArray(v) ? (v as Fila[]) : [])

export function mapControlProyecto(datos: unknown): ControlProyecto {
  const r = (datos ?? {}) as Fila
  return {
    tienePresupuesto: Boolean(r.tiene_presupuesto),
    presupuesto: n(r.presupuesto),
    presupuestoMateriales: n(r.presupuesto_materiales),
    presupuestoManoObra: n(r.presupuesto_mano_obra),
    compras: n(r.compras),
    extraordinarias: n(r.extraordinarias),
    actas: n(r.actas),
    administrativoCompras: n(r.administrativo_compras),
    administrativoPagos: n(r.administrativo_pagos),
    administrativoCajaMenor: n(r.administrativo_caja_menor),
    administrativoNomina: n(r.administrativo_nomina),
    excedentes: n(r.excedentes),
    salidasValor: n(r.salidas_valor),
    contratado: n(r.contratado),
    actasContratadas: n(r.actas_contratadas),
    sinItem: n(r.sin_item),
    capitulos: filas(r.capitulos).map((c) => ({
      id: t(c.id),
      codigo: t(c.codigo),
      descripcion: t(c.descripcion),
      presupuesto: n(c.presupuesto),
      compras: n(c.compras),
      extraordinarias: n(c.extraordinarias),
      actas: n(c.actas),
    })),
    itemsSobre: filas(r.items_sobre).map((i) => ({
      codigo: t(i.codigo),
      descripcion: t(i.descripcion),
      capitulo: t(i.capitulo),
      presupuesto: n(i.presupuesto),
      gastado: n(i.gastado),
      exceso: n(i.exceso),
    })),
    // De mayor a menor valor (decisión del usuario, 2026-11-13).
    proveedores: filas(r.proveedores)
      .map((p) => ({
        id: t(p.id),
        nombre: t(p.nombre) || "(sin nombre)",
        total: n(p.total),
        ordenes: n(p.ordenes),
        insumos: n(p.insumos),
      }))
      .sort((a, b) => b.total - a.total),
    precios: filas(r.precios).map((p) => ({
      proveedorId: t(p.proveedor_id),
      insumoId: t(p.insumo_id),
      codigo: nn(p.codigo),
      descripcion: t(p.descripcion),
      um: tn(p.um),
      cantidad: n(p.cantidad),
      valor: n(p.valor),
      precioPromedio: n(p.precio_promedio),
      ultima: tn(p.ultima),
      precioPresupuesto: nn(p.precio_presupuesto),
    })),
    contratos: filas(r.contratos).map((c) => ({
      id: t(c.id),
      numero: n(c.numero),
      codigo: tn(c.codigo) ?? `N° ${n(c.numero)}`,
      numeroContrato: tn(c.numero_contrato),
      tipo: t(c.tipo),
      contratista: t(c.contratista),
      valor: n(c.valor),
      minutaAprobada: Boolean(c.minuta_aprobada),
      actasAprobadas: n(c.actas_aprobadas),
      actasPorAprobar: n(c.actas_por_aprobar),
    })),
  }
}

// Porcentaje entero seguro (0 si no hay base).
export const porcentaje = (parte: number, total: number) => (total > 0 ? (parte / total) * 100 : 0)

export const gastoAdministrativo = (c: ControlProyecto) => c.administrativoCompras + c.administrativoPagos

export function totalesControl(c: ControlProyecto) {
  const gastado = c.compras + c.actas + gastoAdministrativo(c)
  return {
    gastado,
    pctGastado: porcentaje(gastado, c.presupuesto),
    pctBodega: porcentaje(c.salidasValor, c.presupuestoMateriales),
    pctActas: porcentaje(c.actasContratadas, c.contratado),
    pctContratadoMo: porcentaje(c.contratado, c.presupuestoManoObra),
    disponible: Math.max(c.presupuesto - gastado, 0),
  }
}

// ---------------------------------------------------------------- en qué se ha gastado
// Cada renglón del gasto aprobado. Juntos suman exactamente lo gastado
// (totalesControl) y cada uno se abre con detalle_gasto_control.
export type GrupoGasto = "presupuesto" | "extraordinarias" | "actas" | "administrativas" | "pagos" | "caja_menor" | "nomina"

export const GRUPOS_GASTO: Record<GrupoGasto, { etiqueta: string; ayuda: string }> = {
  presupuesto: { etiqueta: "Compras del presupuesto", ayuda: "Órdenes de compra de insumos que están en el presupuesto" },
  extraordinarias: { etiqueta: "Compras extraordinarias", ayuda: "Insumos por encima o fuera del presupuesto, autorizados por Gerencia" },
  actas: { etiqueta: "Actas de contratistas", ayuda: "Valor bruto, antes de anticipo, retención en garantía y retenciones" },
  administrativas: { etiqueta: "Compras administrativas", ayuda: "Dotación, seguridad, oficina: no van contra un ítem" },
  pagos: { etiqueta: "Pagos administrativos", ayuda: "Pólizas, servicios, viáticos y demás cuadros de pago" },
  caja_menor: { etiqueta: "Caja menor", ayuda: "Gastos ya reembolsados o aprobados para reembolso" },
  nomina: { etiqueta: "Nómina", ayuda: "Nómina aprobada del proyecto" },
}

export type GastoGrupo = { grupo: GrupoGasto; valor: number; pct: number }

// Los renglones con gasto, del más alto al más bajo; pct = parte de lo gastado.
export function gastoPorGrupo(c: ControlProyecto): GastoGrupo[] {
  const { gastado } = totalesControl(c)
  const valores: Record<GrupoGasto, number> = {
    presupuesto: c.compras - c.extraordinarias,
    extraordinarias: c.extraordinarias,
    actas: c.actas,
    administrativas: c.administrativoCompras,
    pagos: c.administrativoPagos - c.administrativoCajaMenor - c.administrativoNomina,
    caja_menor: c.administrativoCajaMenor,
    nomina: c.administrativoNomina,
  }
  return (Object.keys(valores) as GrupoGasto[])
    .map((grupo) => ({ grupo, valor: valores[grupo], pct: porcentaje(valores[grupo], gastado) }))
    .filter((g) => g.valor >= 0.5) // menos de un peso es redondeo
    .sort((a, b) => b.valor - a.valor)
}

// Un gasto del detalle (una línea de orden de compra, un pago, un acta...).
export type LineaGasto = {
  id: string
  grupo: GrupoGasto
  fecha: string | null
  documento: string // "OC-001-0004 · RQ-001-0018", "PA-001-0004"
  titulo: string // insumo, concepto o actividad
  quien: string // proveedor, quien factura o contratista
  cantidad: number | null
  um: string | null
  item: string | null // "3.4 · Desmonte cubiertas"
  nota: string | null // justificación u observaciones
  valor: number
}

export type DetalleGasto = { n: number; total: number; lineas: LineaGasto[] }

export function mapDetalleGasto(datos: unknown): DetalleGasto {
  const r = (datos ?? {}) as Fila
  return {
    n: n(r.n),
    total: n(r.total),
    lineas: filas(r.filas).map((f) => ({
      id: t(f.id),
      grupo: t(f.grupo) as GrupoGasto,
      fecha: tn(f.fecha),
      documento: t(f.documento),
      titulo: t(f.titulo) || "(sin descripción)",
      quien: t(f.quien),
      cantidad: nn(f.cantidad),
      um: tn(f.um),
      item: f.item_codigo ? [t(f.item_codigo), t(f.item)].filter(Boolean).join(" · ") : null,
      nota: tn(f.nota),
      valor: n(f.valor),
    })),
  }
}

// Comparación del precio promedio contra el del presupuesto (maestro):
// 'debajo' (o igual), 'encima', o 'sin_referencia'.
export function comparacionPrecio(promedio: number, presupuesto: number | null): "debajo" | "encima" | "sin_referencia" {
  if (presupuesto === null || presupuesto <= 0) return "sin_referencia"
  return promedio > presupuesto ? "encima" : "debajo"
}

// Índices en una sola pasada: insumos de cada proveedor (de mayor a menor
// valor) y, por insumo, sus proveedores (del precio más bajo al más alto).
export function indexarPrecios(precios: PrecioProveedor[]) {
  const porProveedor = new Map<string, PrecioProveedor[]>()
  const porInsumo = new Map<string, PrecioProveedor[]>()
  for (const p of precios) {
    const a = porProveedor.get(p.proveedorId)
    if (a) a.push(p)
    else porProveedor.set(p.proveedorId, [p])
    const b = porInsumo.get(p.insumoId)
    if (b) b.push(p)
    else porInsumo.set(p.insumoId, [p])
  }
  // Lo de cada proveedor, de mayor a menor valor.
  for (const lista of porProveedor.values()) lista.sort((x, y) => y.valor - x.valor)
  for (const lista of porInsumo.values()) lista.sort((x, y) => x.precioPromedio - y.precioPromedio)
  return { porProveedor, porInsumo }
}

const normalizar = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")

// Insumos que coinciden con la búsqueda (descripción o código), con sus
// proveedores. Mínimo 2 letras; los que más se han comprado primero.
export function buscarInsumosPrecios(porInsumo: Map<string, PrecioProveedor[]>, texto: string) {
  const q = normalizar(texto.trim())
  if (q.length < 2) return []
  const resultado: { insumoId: string; descripcion: string; codigo: number | null; um: string | null; precioPresupuesto: number | null; cantidad: number; valor: number; proveedores: PrecioProveedor[] }[] = []
  for (const [insumoId, lista] of porInsumo) {
    const p = lista[0]
    if (!normalizar(p.descripcion).includes(q) && !(p.codigo !== null && String(p.codigo).includes(q))) continue
    let cantidad = 0
    let valor = 0
    for (const x of lista) {
      cantidad += x.cantidad
      valor += x.valor
    }
    resultado.push({ insumoId, descripcion: p.descripcion, codigo: p.codigo, um: p.um, precioPresupuesto: p.precioPresupuesto, cantidad, valor, proveedores: lista })
  }
  return resultado.sort((a, b) => b.valor - a.valor)
}

// ---------------------------------------------------------------- órdenes de compra
export type OrdenControl = {
  id: string
  numero: number
  codigo: string // OC-001-0001
  estado: "pendiente_aprobacion" | "aprobada" | "rechazada" | "cancelada"
  fecha: string // creación
  proveedor: string
  total: number // con descuento e IVA
  lineas: number
}

type LineaOrden = { cantidad: unknown; precio_unitario: unknown; porcentaje_descuento: unknown; porcentaje_iva: unknown }

// Total de una orden: cantidad × precio, menos descuento, más IVA (la misma
// fórmula que control_proyecto y que el resto de la app).
export function totalOrden(lineas: LineaOrden[]): number {
  let total = 0
  for (const l of lineas) {
    total += n(l.cantidad) * n(l.precio_unitario) * (1 - n(l.porcentaje_descuento) / 100) * (1 + n(l.porcentaje_iva) / 100)
  }
  return Math.round(total * 100) / 100
}

// Primer día del mes de una fecha AAAA-MM-DD.
export const inicioDeMes = (fecha: string) => `${fecha.slice(0, 7)}-01`
