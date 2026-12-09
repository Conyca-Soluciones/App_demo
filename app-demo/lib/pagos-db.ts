// Consulta y mapeo de un pago (compartido por las actions de Aprobación de
// pagos y del Consolidado). Archivo plano: no es una Server Action.

import { ETIQUETA_TIPO_CUENTA, documentoFormateado } from "@/lib/terceros"
import { textoTipoPagoOC } from "@/lib/tipo-pago-oc"
import { numeroActa } from "@/lib/actas"
import { rangosSemanasIso, semanaIso, textoAnticipoPa, type FiltroCreacion, type Pago } from "@/lib/pagos"

// Los embeds usan el nombre real de cada llave foránea cuando hay más de una
// hacia la misma tabla (perfiles; terceros: el que factura y el titular de la
// cuenta, 20261214000000).
export const CAMPOS_PAGO = `
  id, tipo, fuente, estado, valor, concepto, novedad, fecha_programada, anio, semana, referencia,
  solicitado_en, aprobado_en, motivo_rechazo, proyecto_id, consolidado_id, tercero_id, cuenta_tercero_id, titular_tercero_id,
  orden_compra_id, acta_id, requisicion_admin_item_id, numero_factura, valor_documento, base_gravable, iva,
  descuento_anticipos, retencion_garantia, otros_descuentos,
  liquidacion_estado, liq_base, liq_iva, retefuente, reteiva, reteica, asumidas, liquidaciones,
  liq_anticipos_descuentos, valor_a_pagar, comentario:ultimo_comentario, pagado_manual_por, pago_comprobante_nombre, pago_soporte_nombre,
  requisicion_admin_id, requisicion_admin_principal, lote:lote_requisicion_admin, saldo_acta, sinco_fila_id,
  sinco:sinco_filas(item, solicita, cuadro:sinco_cuadros(numero)),
  orden:ordenes_compra(numero, codigo, tipo_pago, fecha_pago_credito, pago_inmediato, metodo_pago, pago_observaciones, pse_titular_nombre, pse_titular_tipo_documento, pse_titular_documento),
  acta:actas(numero, valor_bruto, contrato:contratos(numero_contrato, metodo_pago, pago_observaciones, pse_titular_nombre)),
  req:requisiciones_admin!pagos_requisicion_admin_id_fkey(numero, metodo),
  req_item:requisicion_admin_items!pagos_requisicion_admin_item_id_fkey(metodo, codigo, anticipo_porcentaje, observaciones, titular_nombre, titular_tipo_documento, titular_documento),
  proyecto:proyectos(codigo, nombre),
  empresa:empresas(razon_social),
  tercero:terceros!pagos_tercero_id_fkey(razon_social, tipo_documento, numero_documento, dv, rut_nombre),
  titular:terceros!pagos_titular_tercero_id_fkey(razon_social),
  cuenta:terceros_cuentas(numero_cuenta, tipo_cuenta, estado, escrita_a_mano, banco:bancos(nombre)),
  aprobador:perfiles!pagos_aprobado_por_fkey(nombre),
  rechazador:perfiles!pagos_rechazado_por_fkey(nombre),
  solicitante:perfiles!pagos_solicitado_por_fkey(nombre)
`

// Igual, pero con el join !inner al tercero (para filtrar por su nombre en la
// misma consulta, sin traer ids para mandarlos en un IN).
export const CAMPOS_PAGO_TERCERO_INNER = CAMPOS_PAGO.replace("tercero:terceros!pagos_tercero_id_fkey(", "tercero:terceros!pagos_tercero_id_fkey!inner(")

// Semana de creación (creado_en): rangos lunes a lunes en hora de Colombia,
// todos en un solo OR. Sin años elegidos valen los de la app (2026 al actual).
export function rangosCreacion(filtros: FiltroCreacion): { desde: string; hasta: string }[] {
  const lista = (l: number[] | undefined, min: number, max: number) => {
    const u = [...new Set(l ?? [])]
    if (u.length > 53 || u.some((n) => !Number.isInteger(n) || n < min || n > max)) throw new Error("El filtro de semana de creación no es válido.")
    return u
  }
  const actual = semanaIso().anio
  const porDefecto: number[] = []
  for (let a = Math.min(2026, actual); a <= actual; a++) porDefecto.push(a)
  return rangosSemanasIso(lista(filtros.aniosCreacion, 2020, 2100), lista(filtros.semanasCreacion, 1, 53), porDefecto)
}

export function filtrarSemanaCreacion(query: any, filtros: FiltroCreacion) {
  const rangos = rangosCreacion(filtros)
  if (rangos.length === 0) return query
  return query.or(rangos.map((r) => `and(creado_en.gte.${r.desde},creado_en.lt.${r.hasta})`).join(","))
}

const num = (v: unknown): number | null => (v == null ? null : Number(v))

// A&F (Financiera, Contabilidad) no tiene proyectos asignados: el embed de
// proyectos le llega vacío por la RLS. Se completa con proyectos_de_pagos
// (20261231300000), que solo da los proyectos de pagos que ya ve. Una consulta.
export async function conProyectos(supabase: any, pagos: Pago[]): Promise<Pago[]> {
  const ids = [...new Set(pagos.filter((p) => p.proyectoId && !p.proyectoCodigo && !p.proyectoNombre).map((p) => p.proyectoId!))]
  if (ids.length === 0) return pagos
  const { data, error } = await supabase.rpc("proyectos_de_pagos", { p_ids: ids })
  if (error) return pagos // sin el nombre se muestra como antes; no se bloquea la lista
  const porId = new Map<string, { codigo: string | null; nombre: string | null }>()
  for (const p of (data ?? []) as any[]) porId.set(p.id, { codigo: p.codigo ?? null, nombre: p.nombre ?? null })
  return pagos.map((p) => {
    const x = p.proyectoId && !p.proyectoCodigo && !p.proyectoNombre ? porId.get(p.proyectoId) : undefined
    return x ? { ...p, proyectoCodigo: x.codigo, proyectoNombre: x.nombre } : p
  })
}

export function mapPago(f: any): Pago {
  const t = f.tercero
  // Orden de compra pagada por PSE: sin cuenta; el titular, si no es el proveedor.
  const ocPse = f.orden?.metodo_pago === "pse"
  // Acta de un contrato por PSE (20261220000000): igual, sin cuenta.
  const actaPse = f.acta?.contrato?.metodo_pago === "pse"
  // Pagos administrativos: el método es de cada ítem (20261231800000).
  const reqPse = (f.req_item?.metodo ?? f.req?.metodo) === "pse"
  const pse = ocPse || actaPse || reqPse
  // Tipo de pago de la OC (20261228400000): de contado, crédito con su fecha o fiducia.
  const tipoOC = textoTipoPagoOC(f.orden?.tipo_pago, f.orden?.fecha_pago_credito)
  return {
    id: f.id,
    tipo: f.tipo,
    estado: f.estado,
    valor: Number(f.valor),
    concepto: f.concepto,
    novedad: f.novedad,
    fechaProgramada: f.fecha_programada,
    anio: f.anio,
    semana: f.semana,
    referencia: f.referencia ?? null,
    solicitadoEn: f.solicitado_en,
    aprobadoEn: f.aprobado_en,
    aprobadoPorNombre: f.aprobador?.nombre ?? null,
    rechazadoPorNombre: f.rechazador?.nombre ?? null,
    motivoRechazo: f.motivo_rechazo,
    ordenNumero: f.orden?.numero ?? null,
    ordenCodigo: f.orden?.codigo ?? null,
    ordenFechaPagoCredito: f.orden?.tipo_pago === "credito" ? (f.orden?.fecha_pago_credito ?? null) : null,
    saldoActa: Boolean(f.saldo_acta),
    ordenTipoPago: f.orden?.tipo_pago ?? null,
    pagoInmediato: Boolean(f.orden?.pago_inmediato),
    ordenCompraId: f.orden_compra_id ?? null,
    actaId: f.acta_id ?? null,
    requisicionAdminItemId: f.requisicion_admin_item_id ?? null,
    sincoFilaId: f.sinco_fila_id ?? null,
    requisicionAdminId: f.requisicion_admin_id ?? null,
    requisicionAdminLote:
      f.requisicion_admin_principal && f.lote
        ? {
            items: Number(f.lote.items ?? 0),
            total: Number(f.lote.total ?? 0),
            detalle: (Array.isArray(f.lote.detalle) ? f.lote.detalle : []).map((d: any) => ({
              pagoId: String(d.pago_id ?? ""),
              codigo: d.codigo ?? null,
              factura: d.factura ?? null,
              concepto: d.concepto ?? null,
              proyecto: d.proyecto ?? null,
              valor: Number(d.valor ?? 0),
              metodo: d.metodo ?? null,
              tipo: d.tipo === "anticipo" || d.tipo === "saldo" ? d.tipo : "unico",
              anticipoPorcentaje: num(d.anticipo_porcentaje),
              valorDocumento: num(d.valor_documento),
            })),
          }
        : null,
    // De dónde sale el pago: una orden de compra, un acta de contrato o una
    // requisición administrativa. Quien
    // no tiene pestañas de Contratos no lee el acta (RLS): entonces "Acta".
    origen: f.orden?.numero != null
      ? `${f.orden.codigo ?? `OC ${f.orden.numero}`}${ocPse ? " · PSE" : ""}${tipoOC ? ` · ${tipoOC}` : ""}`
      : f.acta
        ? `Acta ${numeroActa(f.acta.numero)}${f.acta.contrato?.numero_contrato ? ` · ${f.acta.contrato.numero_contrato}` : ""}${f.saldo_acta ? " · saldo" : ""}${actaPse ? " · PSE" : ""}`
        : f.fuente === "acta"
          ? "Acta"
          : f.fuente === "requisicion_admin"
            ? // El código del pago (PA-001-0001, 20270101000200); los de antes, el número del cuadro.
              f.req_item?.codigo
              ? [f.req_item.codigo, textoAnticipoPa(f.tipo, f.req_item.anticipo_porcentaje), reqPse ? "PSE" : null].filter(Boolean).join(" · ")
              : `Pago admin.${f.req?.numero != null ? ` N° ${f.req.numero}` : ""}${reqPse ? " · PSE" : ""}`
            : f.fuente === "sinco"
              ? `SINCO${f.sinco?.cuadro?.numero != null ? ` N° ${f.sinco.cuadro.numero}` : ""}${f.sinco?.item != null ? ` · ítem ${f.sinco.item}` : ""}`
              : "",
    // Valor bruto del acta (antes de descuentos); el pago es el neto. Null si
    // no es de acta o quien consulta no lee el acta (RLS).
    actaBruto: f.acta?.valor_bruto != null ? Number(f.acta.valor_bruto) : null,
    proyectoId: f.proyecto_id ?? null,
    proyectoCodigo: f.proyecto?.codigo ?? null,
    proyectoNombre: f.proyecto?.nombre ?? null,
    empresaNombre: f.empresa?.razon_social ?? null,
    consolidadoId: f.consolidado_id,
    terceroId: f.tercero_id,
    // PSE (requisición administrativa): el titular escrito, sin tercero en la app.
    terceroNombre: t?.razon_social ?? f.req_item?.titular_nombre ?? null,
    terceroDocumento: t
      ? `${t.tipo_documento} ${documentoFormateado({
          tipoDocumento: t.tipo_documento,
          numeroDocumento: t.numero_documento,
          dv: t.dv,
        })}`
      : f.req_item
        ? `${f.req_item.titular_tipo_documento} ${f.req_item.titular_documento}`
        : null,
    // RUT de quien factura (20270101000300): el nombre del archivo, si lo tiene.
    terceroRut: t?.rut_nombre ?? null,
    // Pagado por PSE u otro medio en Realizar Pagos (sin dispersor).
    pagadoOtroMedio: f.estado === "dispersado" && f.pagado_manual_por != null,
    comprobanteOtroMedio: f.pago_comprobante_nombre ?? null,
    soportePagoManual: f.pago_soporte_nombre ?? null,
    cuentaId: f.cuenta_tercero_id,
    cuentaTexto: ocPse || actaPse
      ? "PSE"
      : f.cuenta
      ? `${f.cuenta.banco?.nombre ?? ""} · ${ETIQUETA_TIPO_CUENTA[f.cuenta.tipo_cuenta as keyof typeof ETIQUETA_TIPO_CUENTA] ?? f.cuenta.tipo_cuenta} · ${f.cuenta.numero_cuenta}`
      : null,
    cuentaVerificada: ocPse || actaPse || f.cuenta?.estado === "ACTIVO",
    titularManual: !ocPse && !actaPse && Boolean(f.cuenta?.escrita_a_mano) && f.cuenta?.estado !== "ACTIVO",
    cuentaTitular: ocPse
      ? f.orden.pse_titular_nombre
        ? `${f.orden.pse_titular_nombre} (${f.orden.pse_titular_tipo_documento ?? ""} ${f.orden.pse_titular_documento ?? ""})`.replace(" ( )", "")
        : null
      : actaPse
        ? (f.acta?.contrato?.pse_titular_nombre ?? null)
        : f.titular_tercero_id
          ? (f.titular?.razon_social ?? "otro tercero")
          : null,
    metodoPago: pse ? "pse" : "transferencia",
    pagoObservaciones: f.orden?.pago_observaciones ?? f.acta?.contrato?.pago_observaciones ?? f.req_item?.observaciones ?? null,
    numeroFactura: f.numero_factura ?? null,
    // Pagos de SINCO: quien lo pidió allá (texto del cuadro).
    solicitadoPorNombre: f.solicitante?.nombre ?? f.sinco?.solicita ?? null,
    valorDocumento: num(f.valor_documento),
    baseGravable: num(f.base_gravable),
    iva: num(f.iva),
    descuentoAnticipos: Number(f.descuento_anticipos ?? 0),
    retencionGarantia: Number(f.retencion_garantia ?? 0),
    otrosDescuentos: Number(f.otros_descuentos ?? 0),
    liquidacionEstado: f.liquidacion_estado ?? null,
    liqBase: num(f.liq_base),
    liqIva: num(f.liq_iva),
    retefuente: num(f.retefuente),
    reteiva: num(f.reteiva),
    reteica: num(f.reteica),
    asumidas: num(f.asumidas),
    liquidaciones: num(f.liquidaciones),
    liqAnticiposDescuentos: num(f.liq_anticipos_descuentos),
    valorAPagar: num(f.valor_a_pagar),
    ultimoComentario: f.comentario?.texto
      ? {
          texto: String(f.comentario.texto),
          tipo: f.comentario.tipo,
          autor: f.comentario.autor ?? null,
          creadoEn: f.comentario.creado_en,
          total: Number(f.comentario.total ?? 1),
        }
      : null,
  }
}
