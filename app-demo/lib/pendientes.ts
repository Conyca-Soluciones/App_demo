// Bandeja "Mis pendientes" (T1). La base calcula los pendientes de cada persona
// (mis_pendientes, 20261127000000_mis_pendientes.sql) con su permiso en la
// matriz, sus proyectos y lo suyo; aquí van los tipos y cómo se nombra cada
// grupo en pantalla.

export type CategoriaPendiente = "hacer" | "seguimiento"

export type PendienteItem = {
  id: string
  proyectoId: string | null
  proyecto: string | null
  titulo: string
  detalle: string | null
  monto: number | null
  desde: string | null
  deQuien: string | null
  vence: string | null
  vencido: boolean
  url: string
}

export type GrupoPendientes = {
  tipo: string
  categoria: CategoriaPendiente
  total: number
  montoTotal: number | null
  vencidos: number
  masAntiguo: string | null
  items: PendienteItem[] // como mucho 20: los vencidos y los más viejos
}

type DefGrupo = { titulo: string; accion: string; orden: number }

// Orden = el del flujo (lo que más frena va primero dentro de cada etapa).
export const GRUPOS_PENDIENTES: Record<string, DefGrupo> = {
  mi_contrato_devuelto: { titulo: "Mis solicitudes de contrato devueltas", accion: "Corregir", orden: 1 },
  mi_otrosi_devuelto: { titulo: "Mis otrosí devueltos", accion: "Corregir", orden: 2 },
  mi_acta_rechazada: { titulo: "Mis actas rechazadas", accion: "Corregir", orden: 3 },
  mi_acta_por_facturar: { titulo: "Actas aprobadas: subir la factura", accion: "Subir factura", orden: 3.5 },
  mi_firma: { titulo: "Mi firma", accion: "Registrar", orden: 4 },
  mi_poliza_por_subir: { titulo: "Pólizas por subir", accion: "Subir póliza", orden: 5 },
  // 20270101001900: copia firmada por el contratista (sin la del contrato no hay actas).
  mi_contrato_por_firmar: { titulo: "Contratos: subir la copia firmada por el contratista", accion: "Adjuntar", orden: 5.1 },
  mi_otrosi_por_firmar: { titulo: "Otrosí: subir la copia firmada por el contratista", accion: "Adjuntar", orden: 5.2 },
  mi_req_admin_rechazada: { titulo: "Mis pagos administrativos rechazados", accion: "Corregir", orden: 6 },
  // Revisión antes de Gerencia (20270101008900).
  mi_req_admin_devuelta: { titulo: "Mis pagos administrativos devueltos por Subgerencia", accion: "Corregir", orden: 6.1 },
  // Anticipos de pagos administrativos (20270101009200): marcarlo "Listo para pagar".
  saldo_req_admin: { titulo: "Saldos de anticipos por pagar (al recibir, márcalos listos)", accion: "Listo para pagar", orden: 6.3 },
  req_admin_por_revisar: { titulo: "Pagos administrativos por revisar", accion: "Revisar", orden: 40.4 },
  // Caja menor (20270101007400).
  mi_caja_menor_devuelta: { titulo: "Mi caja menor devuelta", accion: "Corregir", orden: 6.2 },
  // Lo que envió un encargado, al responsable de la caja (20270101009300).
  caja_menor_revisar_responsable: { titulo: "Mi caja menor por revisar", accion: "Revisar", orden: 40.1 },
  caja_menor_por_revisar: { titulo: "Cajas menores por revisar (soportes)", accion: "Revisar", orden: 40.2 },
  caja_menor_por_aprobar: { titulo: "Cajas menores por aprobar", accion: "Aprobar", orden: 40.3 },
  // Revisión de requisiciones antes de Compras o Gerencia (20270101010600).
  requisicion_por_revisar: { titulo: "Requisiciones por revisar", accion: "Revisar", orden: 9.8 },
  mi_requisicion_devuelta: { titulo: "Mis requisiciones devueltas para corregir", accion: "Corregir", orden: 9.6 },
  req_por_aprobar: { titulo: "Requisiciones por aprobar", accion: "Aprobar", orden: 10 },
  req_extra_por_aprobar: { titulo: "Requisiciones extraordinarias por aprobar", accion: "Aprobar", orden: 10.5 },
  req_administrativa_por_aprobar: { titulo: "Requisiciones administrativas por aprobar", accion: "Aprobar", orden: 10.6 },
  dotacion_sst_por_revisar: { titulo: "Dotación SST por revisar", accion: "Revisar", orden: 10.4 },
  mi_dotacion_sst_devuelta: { titulo: "Dotación que te devolvió SST", accion: "Corregir", orden: 9.5 },
  insumo_por_aprobar: { titulo: "Insumos nuevos por aprobar", accion: "Revisar", orden: 11 },
  insumo_por_convertir: { titulo: "Insumos aprobados que necesitan conversión", accion: "Confirmar", orden: 11.5 },
  conversion_pendiente: { titulo: "Conversión de unidad pendiente", accion: "Escribir conversión", orden: 11.6 },
  mo_por_aprobar: { titulo: "Mano de obra y equipos por aprobar", accion: "Revisar", orden: 12 },
  req_por_comprar: { titulo: "Requisiciones por comprar", accion: "Comprar", orden: 20 },
  oc_por_recibir: { titulo: "Órdenes de compra por recibir", accion: "Recibir", orden: 22 },
  contrato_por_preaprobar: { titulo: "Contratos por pre-aprobar", accion: "Revisar", orden: 30 },
  minuta_por_elaborar: { titulo: "Minutas por hacer o corregir", accion: "Hacer minuta", orden: 31 },
  contrato_sobre_tope: { titulo: "Contratos por autorizar sobre el tope", accion: "Autorizar", orden: 29.5 },
  minuta_por_aprobar: { titulo: "Minutas por aprobar", accion: "Aprobar", orden: 32 },
  otrosi_por_revisar: { titulo: "Otrosí por revisar", accion: "Revisar", orden: 33 },
  otrosi_por_aprobar: { titulo: "Otrosí por aprobar", accion: "Aprobar", orden: 34 },
  poliza_por_revisar: { titulo: "Pólizas por revisar", accion: "Revisar", orden: 36 },
  contrato_vencido: { titulo: "Contratos vencidos sin liquidar", accion: "Liquidar", orden: 35 },
  pago_por_aprobar: { titulo: "Pagos por aprobar", accion: "Aprobar", orden: 40 },
  req_admin_por_aprobar: { titulo: "Pagos administrativos por aprobar", accion: "Aprobar", orden: 40.5 },
  saldo_acta_por_pagar: { titulo: "Saldos de actas por pagar", accion: "Pagar saldo", orden: 40.7 },
  pago_sin_tercero: { titulo: "Pagos aprobados sin tercero o cuenta", accion: "Resolver", orden: 41 },
  cuenta_por_verificar: { titulo: "Cuentas de terceros por verificar", accion: "Verificar", orden: 42 },
  rut_por_revisar: { titulo: "RUT de terceros por revisar", accion: "Revisar", orden: 42.5 },
  pago_observado: { titulo: "Pagos observados por Contabilidad", accion: "Responder", orden: 43 },
  pago_por_liquidar: { titulo: "Pagos por liquidar", accion: "Liquidar", orden: 44 },
  proveedor_en_revision: { titulo: "Proveedores en revisión (su tercero cambió)", accion: "Revisar", orden: 20.5 },
  contratista_en_revision: { titulo: "Contratistas en revisión (su tercero cambió)", accion: "Revisar", orden: 20.6 },
  pago_semana_anterior: { titulo: "Pagos de semanas anteriores sin pagar", accion: "Revisar", orden: 44.5 },
  soporte_sinco: { titulo: "Soportes de cuadros de SINCO por adjuntar", accion: "Adjuntar", orden: 45 },
  mi_req_atrasada: { titulo: "Mis requisiciones atrasadas", accion: "Ver", orden: 90 },
}

export const defGrupo = (tipo: string): DefGrupo =>
  GRUPOS_PENDIENTES[tipo] ?? { titulo: tipo, accion: "Abrir", orden: 99 }

// Días completos desde una fecha (0 = hoy).
export function diasDesde(iso: string | null, ahora: Date = new Date()): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return Math.max(Math.floor((ahora.getTime() - t) / 86_400_000), 0)
}

export function textoEspera(dias: number | null): string {
  if (dias == null) return ""
  if (dias === 0) return "hoy"
  if (dias === 1) return "hace 1 día"
  return `hace ${dias} días`
}

// Forma del JSON de mis_pendientes.
type ItemCrudo = {
  id: string; proyecto_id: string | null; proyecto: string | null; titulo: string | null; detalle: string | null
  monto: number | string | null; desde: string | null; de_quien: string | null; vence: string | null
  vencido: boolean | null; url: string | null
}
type GrupoCrudo = {
  tipo: string; categoria: string; total: number; monto_total: number | string | null; vencidos: number
  mas_antiguo: string | null; items: ItemCrudo[] | null
}

// Lo que devuelve la base -> tipos de pantalla, ordenado: primero lo que hay
// que hacer (por el orden del flujo), luego el seguimiento.
export function mapGrupos(crudo: unknown): GrupoPendientes[] {
  const lista = (Array.isArray(crudo) ? crudo : []) as GrupoCrudo[]
  return lista
    .map((g): GrupoPendientes => ({
      tipo: String(g.tipo),
      categoria: g.categoria === "seguimiento" ? "seguimiento" : "hacer",
      total: Number(g.total ?? 0),
      montoTotal: g.monto_total == null ? null : Number(g.monto_total),
      vencidos: Number(g.vencidos ?? 0),
      masAntiguo: g.mas_antiguo ?? null,
      items: (Array.isArray(g.items) ? g.items : []).map((i) => ({
        id: String(i.id),
        proyectoId: i.proyecto_id ?? null,
        proyecto: i.proyecto ?? null,
        titulo: String(i.titulo ?? ""),
        detalle: i.detalle ?? null,
        monto: i.monto == null ? null : Number(i.monto),
        desde: i.desde ?? null,
        deQuien: i.de_quien ?? null,
        vence: i.vence ?? null,
        vencido: Boolean(i.vencido),
        url: String(i.url ?? "/inicio"),
      })),
    }))
    .sort((a, b) =>
      a.categoria !== b.categoria ? (a.categoria === "hacer" ? -1 : 1) : defGrupo(a.tipo).orden - defGrupo(b.tipo).orden
    )
}
