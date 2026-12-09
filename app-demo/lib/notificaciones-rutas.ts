// A dónde lleva cada notificación: la campanita al hacer clic y el enlace
// "Abrir en 360" de los correos (/notificaciones/<id>). Archivo plano, sin
// dependencias: lo usan el componente y la ruta del servidor.

export type AvisoParaRuta = { tipo: string; entidadTipo: string; entidadId: string; mensaje?: string | null }

// Código del ítem en el texto de un aviso de insumo nuevo aprobado o rechazado:
// '"<insumo>" (ítem 1.9 de <proyecto>) fue aprobado...' (lo arman
// _notificar_insumo_aprobado / _notificar_insumo_rechazado). Busca desde el
// final, por si el nombre del insumo o del proyecto trae paréntesis. Null si no hay ítem.
export function codigoItemDeAviso(mensaje: string | null | undefined): string | null {
  if (!mensaje) return null
  const marca = "(ítem "
  for (let i = mensaje.lastIndexOf(marca); i >= 0; i = i > 0 ? mensaje.lastIndexOf(marca, i - 1) : -1) {
    const m = /^([^\s()]+)(?: de .*)?\) fue (?:aprobado|rechazado)/.exec(mensaje.slice(i + marca.length))
    if (m) return m[1]
  }
  return null
}

// Ruta que cambia al proyecto del presupuesto y abre el APU del ítem
// (app/(app)/presupuestos/ir/route.ts). Es un route handler: navegar con
// recarga completa, no con router.push.
export const RUTA_IR_APU = "/presupuestos/ir"

// A dónde navega cada tipo de notificación al hacer click: las órdenes de
// compra a su detalle, y las requisiciones al registro de requisiciones.
export function rutaNotificacion(n: AvisoParaRuta): string {
  if (n.entidadTipo === "orden_compra") return `/almacen/ordenes-compra/${n.entidadId}`
  // Cuadro de SINCO: a quien debe adjuntar los soportes (20270101002800).
  if (n.entidadTipo === "cuadro_sinco") return `/cuadros-sinco/${n.entidadId}`
  // Insumo nuevo aprobado sin ítem (lo pidió una requisición administrativa).
  // Insumo nuevo pedido desde una requisición extraordinaria: a Elaboración de
  // requisiciones (20270101005200).
  if (n.entidadTipo === "solicitud_insumo") return "/almacen"
  if ((n.tipo === "insumo_aprobado" || n.tipo === "insumo_rechazado") && n.entidadTipo === "pedido_insumo")
    return "/ayf/requisiciones-administrativas"
  if (n.tipo === "insumo_aprobado" && n.entidadTipo !== "presupuesto") return "/ayf/requisiciones-administrativas"
  // Requisición administrativa en espera de insumos nuevos: a Mis requisiciones.
  if (n.entidadTipo === "requisicion_espera") return "/ayf/requisiciones-administrativas?espera=1"
  // Requisición extraordinaria en espera de insumos nuevos: a Elaboración de requisiciones (20270101005500).
  if (n.entidadTipo === "requisicion_extra_espera") return "/almacen"
  if (n.entidadTipo === "requisicion") {
    // A Subgerencia, su bandeja; a quien pidió una administrativa, sus requisiciones.
    if (n.tipo === "requisicion_administrativa_por_aprobar") return "/almacen/aprobacion-requisiciones-administrativas"
    // Revisión antes de Compras o Gerencia (20270101010600): a quien revisa, su bandeja.
    if (n.tipo === "requisicion_por_revisar") return `/almacen?revisar=${n.entidadId}`
    // Dotación SST (20270101009500): a SST, su bandeja; devuelta, a quien la pidió.
    if (n.tipo === "dotacion_sst_por_revisar") return "/ayf/revision-dotacion-sst"
    if (
      n.tipo === "dotacion_sst_devuelta" ||
      n.tipo === "requisicion_administrativa_aprobada" ||
      n.tipo === "requisicion_administrativa_rechazada" ||
      n.tipo === "requisicion_espera_enviada"
    )
      return `/ayf/requisiciones-administrativas?ver=${n.entidadId}`
    // A Gerencia, la bandeja de extraordinarias; lo demás, al detalle.
    return n.tipo === "requisicion_extraordinaria"
      ? "/almacen/requisiciones-extraordinarias"
      : n.tipo === "requisicion_administrativa"
        ? "/almacen/comprar-pedidos"
        : `/almacen/registro-requisiciones/${n.entidadId}`
  }
  // Contratos: a quien aprueba, a Pre-aprobación; a Gerencia, a Aprobación
  // de minutas; a Jurídica (minuta aprobada o devuelta), a Pre-aprobación; a
  // quien solicitó, a su lista. ?ver= abre el detalle de esa solicitud.
  if (n.entidadTipo === "contrato") {
    if (n.tipo === "minuta_por_revisar") return `/contratos/aprobacion-minutas?ver=${n.entidadId}`
    // Sobre el tope: a Gerencia, a Aprobación de contratos › Sobre el tope (20270101004200).
    if (n.tipo === "contrato_sobre_tope") return `/contratos/aprobacion-minutas?vista=tope&ver=${n.entidadId}`
    // Pólizas: a Jurídica, a Aprobación de pólizas; al ingeniero y al director, a Pólizas.
    if (n.tipo === "poliza_por_revisar") return `/contratos/aprobacion-polizas?ver=${n.entidadId}`
    if (n.tipo === "poliza_pendiente" || n.tipo === "poliza_aprobada" || n.tipo === "poliza_devuelta")
      return `/contratos/polizas?ver=${n.entidadId}`
    // Contrato vencido sin liquidar: a Jurídica, a Pre-aprobación; a quien lo pidió, a su lista.
    return n.tipo === "contrato_por_revisar" ||
      n.tipo === "minuta_aprobada" ||
      n.tipo === "minuta_devuelta" ||
      n.tipo === "contrato_vencido_juridica"
      ? `/contratos/pre-aprobacion?ver=${n.entidadId}`
      : `/contratos/solicitar?ver=${n.entidadId}`
  }
  // Actas aprobadas o rechazadas: a quien la hizo, a Elaboración de actas con el acta abierta.
  if (n.tipo === "autorizacion_tercero_por_revisar") return `/contratos/autorizaciones-terceros?ver=${n.entidadId}`
  if (n.entidadTipo === "acta") return `/contratos/actas?ver=${n.entidadId}`
  // Otrosí: a Jurídica (por revisar, devuelto por Gerencia) y a Gerencia
  // (por aprobar), a Aprobación de otrosí; al ingeniero (devuelto, rechazado,
  // aprobado), a Solicitud de otrosí. "Aprobado" también le llega a quien lo
  // envió desde Jurídica, que tiene las dos pestañas.
  if (n.entidadTipo === "otrosi") {
    const aJuridicaOGerencia =
      n.tipo === "otrosi_por_revisar" || n.tipo === "otrosi_por_aprobar" || n.tipo === "otrosi_devuelto_subgerencia"
    return aJuridicaOGerencia ? `/contratos/aprobacion-otrosi?ver=${n.entidadId}` : `/contratos/otrosi?ver=${n.entidadId}`
  }
  // Caja menor (20270101007400): a Financiera y a Líder Financiera, su bandeja;
  // al responsable, su legalización en Pagos administrativos.
  if (n.entidadTipo === "caja_menor")
    return n.tipo === "caja_menor_por_revisar" || n.tipo === "caja_menor_por_aprobar"
      ? `/ayf/cajas-menores?ver=${n.entidadId}`
      : `/ayf/pagos-administrativos?caja_menor=${n.entidadId}`
  // Requisición administrativa aprobada o rechazada: a quien la hizo.
  if (n.entidadTipo === "requisicion_admin") return `/ayf/pagos-administrativos?ver=${n.entidadId}`
  // Insumo nuevo aprobado o rechazado: al APU del ítem que lo pidió, en el
  // proyecto de ese presupuesto; sin ítem en el aviso, al presupuesto.
  // Aprobado en otra unidad: además abre Revisar pendientes ("Falta conversión").
  if (n.entidadTipo === "presupuesto") {
    if (n.tipo === "insumo_por_convertir") return "/presupuestos?revisar=1"
    const codigo = codigoItemDeAviso(n.mensaje)
    if ((n.tipo === "insumo_aprobado" || n.tipo === "insumo_rechazado") && codigo)
      return `${RUTA_IR_APU}?presupuesto=${encodeURIComponent(n.entidadId)}&item=${encodeURIComponent(codigo)}`
    return "/presupuestos"
  }
  return "/almacen/registro-requisiciones"
}
