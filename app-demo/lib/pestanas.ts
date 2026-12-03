// ---------------------------------------------------------------------------
// Registro de PESTAÑAS y ACCIONES del sistema de roles.
//
// Es la única fuente de verdad de: qué pestañas tiene el menú, a qué rutas
// da acceso cada una, y qué acciones se pueden asignar a un rol. La matriz de
// "Roles y permisos", el menú lateral y el middleware leen todos de acá.
//
// En la base (rol_permisos.permiso) se guardan como 'tab.<clave>' y
// 'accion.<clave>'. Agregar una pestaña o acción nueva = una entrada acá (y,
// si es una acción que valida la base, usarla en tiene_accion).
//
// Sin dependencias de servidor: se importa también desde componentes de
// cliente.
// ---------------------------------------------------------------------------

export type PermisosRol = {
  // true = usuario que todavía no tiene rol asignado: sigue con sus banderas
  // anteriores (es_admin, rol_compras...) y el menú no se filtra.
  sinRol: boolean
  rolId: string | null
  rolClave: string | null
  rolNombre: string | null
  esAdministrador: boolean
  pestanas: string[]
  acciones: string[]
  todosProyectos: boolean
}

// MÓDULOS de la plataforma: AdPro (Administración de Proyectos), A&F
// (Administrativo y Financiero) y Admin (Administrador de la plataforma, solo
// para el rol Administrador; sus pestañas son PESTANAS_SOLO_ADMIN). Una pestaña
// pertenece a un módulo con `modulo` (por omisión, AdPro); las claves de
// permisos ('tab.<clave>') NO cambian al mover pestañas entre módulos.
export type ModuloClave = "adpro" | "ayf" | "admin"

export const MODULOS: { clave: ModuloClave; titulo: string; descripcion: string }[] = [
  { clave: "adpro", titulo: "AdPro", descripcion: "Administración de Proyectos" },
  { clave: "ayf", titulo: "A&F", descripcion: "Administrativo y Financiero" },
  { clave: "admin", titulo: "Admin", descripcion: "Administrador de la plataforma" },
]

export type Pestana = {
  clave: string
  titulo: string
  // Módulo al que pertenece (por omisión AdPro).
  modulo?: ModuloClave
  seccion: string
  // Subgrupo dentro de la sección (p. ej. "Actas" en Contratos): en el menú
  // sale como encabezado sobre sus pestañas. Las pestañas de un subgrupo van
  // seguidas en PESTANAS.
  subseccion?: string
  // A dónde lleva en el menú.
  url: string
  // Rutas (y todo lo que cuelga de ellas) que esta pestaña habilita. Vacío =
  // no restringe ninguna ruta (pestañas todavía sin página propia).
  rutas: string[]
  nota?: string
}

// Orden = orden del menú y de las filas de la matriz. Las claves NO cambian
// aunque se renombre o se mueva una pestaña (en la base están como
// 'tab.<clave>'): solo cambian título y sección.
export const PESTANAS: Pestana[] = [
  // Presupuestos: Elaboración y el subgrupo Insumos y APU (catálogos que usan
  // los APU; antes Maestra y Aprobación de insumos estaban en Compras y
  // Aprobación de mano de obra en Requisiciones).
  { clave: "presupuestos.elaboracion", titulo: "Elaboración de presupuestos", seccion: "Presupuestos", url: "/presupuestos", rutas: ["/presupuestos", "/presupuestos/apu", "/presupuestos/graficas"] },
  { clave: "almacen.insumos", titulo: "Maestra de insumos", seccion: "Presupuestos", subseccion: "Insumos y APU", url: "/presupuestos/insumos", rutas: ["/presupuestos/insumos"] },
  { clave: "almacen.aprobar_insumos", titulo: "Aprobación de insumos", seccion: "Presupuestos", subseccion: "Insumos y APU", url: "/presupuestos/admin-insumos", rutas: ["/presupuestos/admin-insumos"] },
  { clave: "tecnico.aprobar_mano_obra", titulo: "Aprobación de mano de obra y equipos", seccion: "Presupuestos", subseccion: "Insumos y APU", url: "/presupuestos/admin-mo", rutas: ["/presupuestos/admin-mo"] },

  { clave: "tecnico.pedidos", titulo: "Elaboración de requisiciones", seccion: "Requisiciones", url: "/almacen", rutas: ["/almacen"] },
  { clave: "tecnico.registro_pedidos", titulo: "Registro de requisiciones", seccion: "Requisiciones", url: "/almacen/registro-requisiciones", rutas: ["/almacen/registro-requisiciones"] },
  // Lo que se pide por encima del presupuesto ("Solicitar requisición extraordinaria a Gerencia"); la
  // aprueba Gerencia (20261226000000_requisiciones_extraordinarias.sql).
  { clave: "tecnico.aprobar_extraordinarias", titulo: "Aprobación de requisiciones extraordinarias", seccion: "Requisiciones", url: "/almacen/requisiciones-extraordinarias", rutas: ["/almacen/requisiciones-extraordinarias"], nota: "Requisiciones por encima del presupuesto; las aprueba Gerencia." },
  // Requisiciones administrativas (FUNCIONAMIENTO o un proyecto): las aprueba
  // Subgerencia antes de Compras (Paquete A, 20261231999400).
  { clave: "tecnico.aprobar_administrativas", titulo: "Aprobación de requisiciones administrativas", seccion: "Requisiciones", url: "/almacen/aprobacion-requisiciones-administrativas", rutas: ["/almacen/aprobacion-requisiciones-administrativas"], nota: "Las aprueba Subgerencia; aprobadas pasan a Compras." },

  // Compras: subgrupo Requisiciones (lo que falta comprar), subgrupo Órdenes de
  // compra y Proveedores. comprar_pedidos = Requisiciones por comprar,
  // ordenes = Registro de órdenes de compra.
  { clave: "compras.comprar_pedidos", titulo: "Requisiciones por comprar", seccion: "Compras", subseccion: "Requisiciones", url: "/almacen/comprar-pedidos", rutas: ["/almacen/comprar-pedidos", "/almacen/generar-oc"] },
  { clave: "compras.saldos_pendientes", titulo: "Saldos pendientes", seccion: "Compras", subseccion: "Requisiciones", url: "/almacen/saldos-pendientes", rutas: ["/almacen/saldos-pendientes"], nota: "Requisiciones compradas a medias, para cerrar su saldo." },
  { clave: "compras.ordenes", titulo: "Registro de órdenes de compra", seccion: "Compras", subseccion: "Órdenes de compra", url: "/almacen/ordenes-compra", rutas: ["/almacen/ordenes-compra"] },
  { clave: "compras.saldos_favor", titulo: "Saldos a favor", seccion: "Compras", subseccion: "Órdenes de compra", url: "/almacen/saldos-favor", rutas: ["/almacen/saldos-favor"], nota: "Lo que se le pagó de más a un proveedor (orden cerrada con faltante), para usarlo en la siguiente compra o cerrarlo." },
  { clave: "almacen.proveedores", titulo: "Proveedores", seccion: "Compras", url: "/almacen/proveedores", rutas: ["/almacen/proveedores"] },

  // Almacén en el orden en que se trabaja.
  { clave: "almacen.entradas", titulo: "Entradas", seccion: "Almacén", url: "/almacen/entradas", rutas: ["/almacen/entradas"] },
  { clave: "almacen.salidas", titulo: "Salidas", seccion: "Almacén", url: "/almacen/salidas", rutas: ["/almacen/salidas"] },
  { clave: "almacen.inventario", titulo: "Inventario", seccion: "Almacén", url: "/almacen/inventario", rutas: ["/almacen/inventario"] },

  // Contratos: Contratistas, el subgrupo Contratos, el subgrupo Actas e Informes.
  // Claves de antes con nombre nuevo: solicitar = Contratos por grupos,
  // contratos = Contratos generales, preaprobacion = Pre aprobación de contratos,
  // aprobar_minutas = Aprobación de contratos (Gerencia),
  // cortes = Actas por grupos.
  { clave: "contratos.contratistas", titulo: "Contratistas", seccion: "Contratos", url: "/contratos/contratistas", rutas: ["/contratos/contratistas"] },
  { clave: "contratos.solicitar", titulo: "Contratos por grupos", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/solicitar", rutas: ["/contratos/solicitar", "/contratos/otrosi-pdf"] },
  { clave: "contratos.contratos", titulo: "Contratos generales", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/generales", rutas: ["/contratos/generales", "/contratos/otrosi-pdf"] },
  { clave: "contratos.preaprobacion", titulo: "Pre aprobación de contratos", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/pre-aprobacion", rutas: ["/contratos/pre-aprobacion", "/contratos/otrosi-pdf"] },
  { clave: "contratos.aprobar_minutas", titulo: "Aprobación de contratos", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/aprobacion-minutas", rutas: ["/contratos/aprobacion-minutas", "/contratos/otrosi-pdf"] },
  { clave: "contratos.polizas", titulo: "Pólizas", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/polizas", rutas: ["/contratos/polizas", "/contratos/otrosi-pdf", "/contratos/poliza-acta"] },
  { clave: "contratos.aprobar_polizas", titulo: "Aprobación de pólizas", seccion: "Contratos", subseccion: "Contratos", url: "/contratos/aprobacion-polizas", rutas: ["/contratos/aprobacion-polizas", "/contratos/otrosi-pdf", "/contratos/poliza-acta"] },
  // Otrosí (20261119000000_otrosis.sql): el PDF va en una ruta de las dos
  // pestañas; las que ven contratos también la tienen, para abrir el otrosí y
  // el contrato desde el detalle del contrato (PESTANAS_VER_OTROSI).
  { clave: "contratos.solicitar_otrosi", titulo: "Solicitud de otrosí", seccion: "Contratos", subseccion: "Otrosí", url: "/contratos/otrosi", rutas: ["/contratos/otrosi", "/contratos/otrosi-pdf"] },
  { clave: "contratos.aprobar_otrosi", titulo: "Aprobación de otrosí", seccion: "Contratos", subseccion: "Otrosí", url: "/contratos/aprobacion-otrosi", rutas: ["/contratos/aprobacion-otrosi", "/contratos/otrosi-pdf"] },
  { clave: "contratos.cortes", titulo: "Actas por grupos", seccion: "Contratos", subseccion: "Actas", url: "/contratos/actas", rutas: ["/contratos/actas", "/contratos/acta-pdf", "/contratos/otrosi-pdf"] },
  // Las actas de los contratos generales, por % de ejecución (20261225000000).
  { clave: "contratos.actas_generales", titulo: "Actas generales", seccion: "Contratos", subseccion: "Actas", url: "/contratos/actas-generales", rutas: ["/contratos/actas-generales", "/contratos/acta-pdf", "/contratos/otrosi-pdf"] },
  // Jurídica autoriza depositar el pago de un acta a otro tercero (20270101000700).
  { clave: "contratos.autorizar_terceros", titulo: "Autorizaciones de pago a otro tercero", seccion: "Contratos", subseccion: "Actas", url: "/contratos/autorizaciones-terceros", rutas: ["/contratos/autorizaciones-terceros"] },
  { clave: "contratos.aprobar_actas", titulo: "Consulta de actas", seccion: "Contratos", subseccion: "Actas", url: "/contratos/aprobacion-actas", rutas: ["/contratos/aprobacion-actas", "/contratos/acta-pdf", "/contratos/otrosi-pdf"] },
  { clave: "contratos.informes", titulo: "Informes", seccion: "Contratos", url: "/", rutas: [], nota: "Todavía sin página." },

  { clave: "admin.visualizacion", titulo: "Control del proyecto", seccion: "Control", url: "/admin/visualizacion", rutas: ["/admin/visualizacion", "/contratos/otrosi-pdf"] },
  // Requisiciones, pagos administrativos y contratos del proyecto, de todos (20270101009400).
  { clave: "control.seguimiento", titulo: "Seguimiento del proyecto", seccion: "Control", url: "/seguimiento", rutas: ["/seguimiento", "/contratos/otrosi-pdf"], nota: "Solo consulta. Las requisiciones y los contratos salen si el rol también tiene Registro de requisiciones y Contratos por grupos." },

  // A&F (Administrativo y Financiero)
  // Antes eran para todos (sin matriz); desde 20270101001400 se dan por rol.
  { clave: "ayf.pagos_administrativos", titulo: "Pagos administrativos", modulo: "ayf", seccion: "Administrativo", url: "/ayf/pagos-administrativos", rutas: ["/ayf/pagos-administrativos"] },
  // Los pagos administrativos de todos (cuadros, nóminas y caja menor), solo consulta (20270101008600).
  { clave: "ayf.registro_pagos_administrativos", titulo: "Registro pagos administrativos", modulo: "ayf", seccion: "Administrativo", url: "/ayf/registro-pagos-administrativos", rutas: ["/ayf/registro-pagos-administrativos"] },
  { clave: "ayf.requisiciones_administrativas", titulo: "Requisiciones administrativas", modulo: "ayf", seccion: "Administrativo", url: "/ayf/requisiciones-administrativas", rutas: ["/ayf/requisiciones-administrativas"] },
  // Dotación: SST la revisa antes de Subgerencia (20270101009500).
  { clave: "ayf.revisar_dotacion_sst", titulo: "Revisión de dotación SST", modulo: "ayf", seccion: "Administrativo", url: "/ayf/revision-dotacion-sst", rutas: ["/ayf/revision-dotacion-sst"], nota: "Requisiciones administrativas marcadas como dotación SST; de aquí pasan a Subgerencia." },
  // Caja menor (20270101007400): Financiera crea las cajas y revisa las
  // legalizaciones; Líder Financiera da el okay. El responsable sube la suya
  // desde Pagos administrativos.
  { clave: "ayf.cajas_menores", titulo: "Cajas menores", modulo: "ayf", seccion: "Administrativo", url: "/ayf/cajas-menores", rutas: ["/ayf/cajas-menores"] },
  { clave: "ayf.aprobacion_pagos", titulo: "Aprobación de pagos", modulo: "ayf", seccion: "Pagos", url: "/ayf/aprobacion-pagos", rutas: ["/ayf/aprobacion-pagos", "/contratos/acta-pdf", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  // Un consolidado por pestaña (20261210000000): quien solo tiene una no ve los
  // otros (sin subgrupo "Consolidados", para no dar pistas). "/ayf/consolidado"
  // lleva a la primera que tenga.
  { clave: "ayf.consolidado_bogota", titulo: "Consolidado", modulo: "ayf", seccion: "Pagos", url: "/ayf/consolidado/bogota", rutas: ["/ayf/consolidado", "/ayf/consolidado/bogota", "/contratos/acta-pdf", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  { clave: "ayf.consolidado_vanur", titulo: "Consolidado Vanur", modulo: "ayf", seccion: "Pagos", url: "/ayf/consolidado/vanur", rutas: ["/ayf/consolidado", "/ayf/consolidado/vanur", "/contratos/acta-pdf", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  { clave: "ayf.consolidado_otros", titulo: "Consolidado Otros", modulo: "ayf", seccion: "Pagos", url: "/ayf/consolidado/otros", rutas: ["/ayf/consolidado", "/ayf/consolidado/otros", "/contratos/acta-pdf", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  // Los pagos de los tres consolidados, para control de Gerencia (20261212000000).
  { clave: "ayf.consolidado_gerencia", titulo: "Consolidado Gerencia", modulo: "ayf", seccion: "Pagos", url: "/ayf/consolidado-gerencia", rutas: ["/ayf/consolidado-gerencia", "/contratos/acta-pdf", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  // Dispersores (20261217000000): los pagos liquidados de los tres consolidados.
  { clave: "ayf.realizar_pagos", titulo: "Realizar Pagos", modulo: "ayf", seccion: "Pagos", url: "/ayf/realizar-pagos", rutas: ["/ayf/realizar-pagos", "/ayf/soporte-pago", "/ayf/soporte-dispersor"] },
  // Informes de pagos (2026-11-25): por ahora, Dispersores generados (solo el soporte PDF).
  // Lo que se ve lo decide la base (dispersores con algún pago que la persona ve).
  { clave: "ayf.informes", titulo: "Informes", modulo: "ayf", seccion: "Pagos", url: "/ayf/informes", rutas: ["/ayf/informes"] },
  { clave: "ayf.terceros", titulo: "Terceros", modulo: "ayf", seccion: "Terceros", url: "/ayf/terceros", rutas: ["/ayf/terceros"] },
  // Cuadros de pagos de SINCO (20270101002800, temporal). Sin rutas propias:
  // /cuadros-sinco es libre porque también lo abren las personas que Financiera
  // elige para adjuntar soportes (la base decide qué cuadros ve cada quien).
  { clave: "ayf.cuadros_sinco", titulo: "Cuadros de SINCO", modulo: "ayf", seccion: "Pagos", url: "/cuadros-sinco", rutas: [], nota: "Para el menú: la página la abre también quien debe adjuntar soportes." },
  // Balances (20270101001200): saldos de las cuentas a debitar (solo consulta) y
  // registro de saldos de inicio, ingresos, egresos y traslados.
  { clave: "ayf.balances_saldos", titulo: "Saldos bancarios", modulo: "ayf", seccion: "Balances", url: "/ayf/balances/saldos", rutas: ["/ayf/balances/saldos"] },
  { clave: "ayf.balances_movimientos", titulo: "Registrar movimientos", modulo: "ayf", seccion: "Balances", url: "/ayf/balances/movimientos", rutas: ["/ayf/balances/movimientos"] },
]

// Pestañas que SOLO ve el Administrador (no aparecen en la matriz): el módulo
// Admin del menú, con sus secciones.
export const PESTANAS_SOLO_ADMIN: { titulo: string; seccion: string; url: string }[] = [
  { titulo: "Control administrativo", seccion: "Empresas y proyectos", url: "/admin" },
  { titulo: "Bancos", seccion: "Empresas y proyectos", url: "/admin/bancos" },
  { titulo: "Roles y permisos", seccion: "Usuarios y permisos", url: "/admin/roles" },
  { titulo: "Usuarios y accesos", seccion: "Usuarios y permisos", url: "/admin/accesos" },
  { titulo: "Auditoría", seccion: "Usuarios y permisos", url: "/admin/auditoria" },
]
const RUTA_SOLO_ADMIN = "/admin"

export type Accion = {
  clave: string
  titulo: string
  descripcion: string
  seccion: string
}

export const ACCIONES: Accion[] = [
  { clave: "editar_presupuestos", titulo: "Editar presupuestos", descripcion: "Crear y modificar presupuestos, APU y versiones de los proyectos a los que tiene acceso.", seccion: "Presupuestos" },
  { clave: "aprobar_insumos", titulo: "Aprobar insumos nuevos", descripcion: "Aprobar solicitudes de insumos y editar la maestra de insumos.", seccion: "Presupuestos" },
  { clave: "aprobar_mano_obra", titulo: "Aprobar mano de obra y equipos", descripcion: "Resolver las solicitudes de mano de obra y de equipo.", seccion: "Presupuestos" },
  { clave: "aprobar_requisiciones_extraordinarias", titulo: "Aprobar requisiciones extraordinarias", descripcion: "Aprobar o rechazar lo que se pide por encima del presupuesto (\"Solicitar requisición extraordinaria a Gerencia\").", seccion: "Requisiciones" },
  { clave: "aprobar_requisiciones_administrativas", titulo: "Aprobar requisiciones administrativas", descripcion: "Aprobar o rechazar las requisiciones administrativas (FUNCIONAMIENTO o un proyecto) antes de que pasen a Compras.", seccion: "Requisiciones" },
  { clave: "comprar", titulo: "Comprar", descripcion: "Comprar requisiciones y crear órdenes de compra.", seccion: "Compras" },
  { clave: "revisar_proveedores", titulo: "Revisar proveedores", descripcion: "Le llega el pendiente cuando Financiera cambia el tercero de un proveedor y lo marca como revisado (mientras tanto no se le hacen órdenes de compra nuevas).", seccion: "Compras" },
  { clave: "editar_proveedores", titulo: "Editar proveedores", descripcion: "Crear proveedores y corregir sus datos, también desde la tarjeta del proveedor al generar una orden de compra.", seccion: "Compras" },
  { clave: "cambiar_fecha_credito", titulo: "Cambiar la fecha de pago de un crédito", descripcion: "Mover la fecha en que se debe pagar una orden de compra a crédito, mientras su pago no haya pasado a pago (aprobado por Gerencia, el pago espera hasta el lunes de la semana de esa fecha).", seccion: "Compras" },
  { clave: "cancelar_oc", titulo: "Cancelar órdenes de compra", descripcion: "Retirar órdenes pendientes de otros (una aprobada ya no se cancela: su pago ya fue aprobado).", seccion: "Compras" },
  { clave: "gestionar_almacen", titulo: "Gestionar bodega", descripcion: "Registrar, editar y anular entradas y salidas de almacén.", seccion: "Almacén" },
  { clave: "solicitar_contratos", titulo: "Solicitar contratos", descripcion: "Llenar y mandar a pre-aprobación solicitudes de contrato y de otrosí de los proyectos a los que tiene acceso.", seccion: "Contratos" },
  { clave: "aprobar_contratos", titulo: "Pre-aprobar contratos", descripcion: "Pre-aprobar (y enviar la minuta a Gerencia), devolver con motivo o rechazar las solicitudes de contrato de los proyectos a los que tiene acceso. También arma el otrosí y lo envía a Gerencia, lo devuelve o lo rechaza.", seccion: "Contratos" },
  { clave: "aprobar_minutas", titulo: "Aprobar contratos (Gerencia)", descripcion: "Aprobar o devolver con motivo la minuta de los contratos que Jurídica pre-aprueba y envía a Gerencia, de los proyectos a los que tiene acceso. Al aprobar, el contrato recibe su número y ya se le pueden hacer actas. También aprueba o devuelve los otrosí.", seccion: "Contratos" },
  { clave: "autorizar_contratos_sobre_tope", titulo: "Autorizar contratos sobre el tope (Gerencia)", descripcion: "Autorizar, devolver o rechazar las solicitudes de contrato de obra o de mano de obra con actividades por encima del tope (valor del ítem, % de todo costo o mano de obra del presupuesto). Se ven en Aprobación de contratos › Sobre el tope; autorizadas siguen a pre-aprobación de Jurídica.", seccion: "Contratos" },
  { clave: "elaborar_actas", titulo: "Elaborar actas", descripcion: "Crear actas de los contratos con minuta aprobada de los proyectos a los que tiene acceso.", seccion: "Contratos" },
  { clave: "ver_datos_bancarios", titulo: "Ver datos bancarios de contratistas", descripcion: "Ver el banco, la cuenta y la certificación bancaria de los contratistas. Sin esta acción se ven como \"Restringido\".", seccion: "Contratos" },
  { clave: "gestionar_contratistas", titulo: "Gestionar contratistas", descripcion: "Crear contratistas con sus datos y documentos generales.", seccion: "Contratos" },
  { clave: "aprobar_pagos", titulo: "Aprobar pagos", descripcion: "Aprobar o rechazar los pagos pendientes (por ahora, los saldos de órdenes de compra con anticipo).", seccion: "A&F" },
  { clave: "gestionar_pagos", titulo: "Gestionar pagos", descripcion: "Elegir el tercero y la cuenta de un pago cuando no se resolvieron solos, cambiar su grupo empresarial antes de enviarlo a liquidar, generar los pagos de una orden ya aprobada, enviar pagos a liquidar y responder lo que Contabilidad observa.", seccion: "A&F" },
  { clave: "revisar_dotacion_sst", titulo: "Revisar dotación SST", descripcion: "Enviar a Subgerencia o devolver con observaciones las requisiciones administrativas marcadas como dotación SST.", seccion: "A&F" },
  { clave: "cambiar_soportes_nomina", titulo: "Soportes de nómina", descripcion: "En Pagos administrativos › Nómina: ver todas las nóminas (con los valores de cada persona) y adjuntar o cambiar sus soportes, también después de aprobadas y hasta que se liquide el pago.", seccion: "A&F" },
  { clave: "gestionar_cajas_menores", titulo: "Gestionar cajas menores", descripcion: "En Cajas menores: crear, editar y cerrar las cajas (responsable, monto y cuenta del reembolso) y revisar los soportes de las legalizaciones (pasarlas a Líder Financiera o devolverlas).", seccion: "A&F" },
  { clave: "aprobar_cajas_menores", titulo: "Aprobar cajas menores", descripcion: "Dar el okay a las legalizaciones de caja menor que Financiera ya revisó: se crea el cuadro de pago del reembolso, que pasa a Gerencia en Aprobación de pagos. También puede devolverlas.", seccion: "A&F" },
  { clave: "liquidar_pagos", titulo: "Liquidar pagos", descripcion: "Escribir la liquidación de los pagos enviados a liquidar (en la pantalla o con el Excel) y observar los que no se pueden liquidar.", seccion: "A&F" },
  { clave: "generar_dispersores", titulo: "Generar dispersores", descripcion: "En Realizar Pagos: asignar la cuenta a debitar, confirmar cuentas, sacar pagos del dispersor y generar los archivos del banco (los pagos quedan dispersados).", seccion: "A&F" },
  { clave: "pagar_pse", titulo: "Pagar PSE", descripcion: "En el Consolidado, pestaña PSE: escoger la cuenta a debitar y marcar como pagados los pagos por PSE ya liquidados (con el comprobante), o deshacerlo si el pago no salió.", seccion: "A&F" },
  { clave: "cargar_cuadros_sinco", titulo: "Cargar cuadros de SINCO", descripcion: "Subir los cuadros de pagos aprobados en SINCO (los pagos entran a Preparación del Consolidado), elegir quién adjunta los soportes y anular un cuadro mal cargado.", seccion: "A&F" },
  { clave: "registrar_movimientos_bancarios", titulo: "Registrar movimientos bancarios", descripcion: "En Balances: saldos de inicio de las cuentas, ingresos, egresos externos y traslados internos (crear, editar y eliminar).", seccion: "A&F" },
  { clave: "editar_terceros", titulo: "Editar terceros", descripcion: "Corregir terceros y agregar o corregir sus cuentas bancarias (crear un tercero lo puede cualquiera; las cuentas nuevas quedan pendientes de verificar).", seccion: "A&F" },
  { clave: "cambiar_documentos_terceros", titulo: "Cambiar RUT y certificación bancaria", descripcion: "En Terceros: ver y cambiar el RUT del tercero y la certificación bancaria de cada cuenta. Una certificación nueva deja la cuenta pendiente de verificar y un RUT nuevo queda por revisar en Financiera.", seccion: "A&F" },
  { clave: "verificar_terceros", titulo: "Verificar cuentas de terceros", descripcion: "Confirmar que la cuenta bancaria de un tercero es correcta antes de poder pagarle. Ver el historial de cambios.", seccion: "A&F" },
]

export const permisoPestana = (clave: string) => `tab.${clave}`
export const permisoAccion = (clave: string) => `accion.${clave}`

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

export type EvaluacionRuta =
  | { tipo: "libre" }
  | { tipo: "solo_admin" }
  | { tipo: "pestanas"; claves: string[] }

// Gana la ruta más específica: "/almacen/entradas" pertenece a la pestaña
// Entradas y no a Pedidos ("/almacen"), aunque "/almacen" sea prefijo.
export function evaluarRuta(pathname: string): EvaluacionRuta {
  const coincide = (ruta: string) => pathname === ruta || pathname.startsWith(ruta + "/")

  let mejor = -1
  let claves: string[] = []
  let soloAdmin = false

  if (coincide(RUTA_SOLO_ADMIN)) {
    mejor = RUTA_SOLO_ADMIN.length
    soloAdmin = true
  }

  for (const p of PESTANAS) {
    for (const ruta of p.rutas) {
      if (!coincide(ruta)) continue
      if (ruta.length > mejor) {
        mejor = ruta.length
        claves = [p.clave]
        soloAdmin = false
      } else if (ruta.length === mejor && !soloAdmin) {
        claves.push(p.clave)
      }
    }
  }

  if (soloAdmin) return { tipo: "solo_admin" }
  if (claves.length > 0) return { tipo: "pestanas", claves }
  return { tipo: "libre" }
}

// Solo para usuarios CON rol. Los que no tienen rol se validan por sus
// banderas anteriores en el middleware.
export function puedeAccederRuta(permisos: PermisosRol, pathname: string): boolean {
  if (permisos.esAdministrador) return true
  const e = evaluarRuta(pathname)
  if (e.tipo === "libre") return true
  if (e.tipo === "solo_admin") return false
  return e.claves.some((c) => permisos.pestanas.includes(c))
}

// Landing (selección de proyecto): a donde se llega al iniciar sesión y a
// donde se manda a quien no puede ver la ruta que pidió. Es una ruta libre
// (no pertenece a ninguna pestaña), así que nunca se le niega a nadie.
export const RUTA_LANDING = "/inicio"

export function rutaInicio(_permisos?: PermisosRol): string {
  return RUTA_LANDING
}

// A dónde ir DESPUÉS de elegir un proyecto: la primera pestaña a la que el
// rol tiene acceso.
export function rutaPrimeraPestana(permisos: PermisosRol): string {
  if (permisos.esAdministrador || permisos.sinRol) return "/presupuestos"
  const primera = PESTANAS.find((p) => permisos.pestanas.includes(p.clave) && p.url !== "/")
  return primera ? primera.url : "/sin-acceso"
}

// ---------------------------------------------------------------------------
// Menú lateral
// ---------------------------------------------------------------------------

export type GrupoMenu = { titulo: string; items: { titulo: string; url: string; subseccion?: string }[] }

// Secciones y pestañas de UN módulo, filtradas por el rol del usuario.
export function construirMenu(permisos: PermisosRol, modulo: ModuloClave = "adpro"): GrupoMenu[] {
  const veTodo = permisos.esAdministrador || permisos.sinRol
  const grupos = new Map<string, GrupoMenu>()

  // Módulo Admin: solo el Administrador.
  if (modulo === "admin") {
    if (!permisos.esAdministrador) return []
    for (const p of PESTANAS_SOLO_ADMIN) {
      const g = grupos.get(p.seccion) ?? { titulo: p.seccion, items: [] }
      g.items.push({ titulo: p.titulo, url: p.url })
      grupos.set(p.seccion, g)
    }
    return [...grupos.values()]
  }

  for (const p of PESTANAS) {
    if ((p.modulo ?? "adpro") !== modulo) continue
    if (!veTodo && !permisos.pestanas.includes(p.clave)) continue
    // Sin rol y sin ser Administrador: la sección Control no se muestra (sus
    // rutas les están bloqueadas).
    if (permisos.sinRol && !permisos.esAdministrador && p.seccion === "Control") continue
    const g = grupos.get(p.seccion) ?? { titulo: p.seccion, items: [] }
    g.items.push({ titulo: p.titulo, url: p.url, subseccion: p.subseccion })
    grupos.set(p.seccion, g)
  }

  return [...grupos.values()]
}

export type ModuloMenu = {
  clave: ModuloClave
  titulo: string
  descripcion: string
  grupos: GrupoMenu[]
}

// Menú lateral completo: un bloque por módulo, cada uno con sus secciones.
// Un módulo sin pestañas todavía se devuelve con `grupos` vacío; Admin solo
// aparece para el Administrador.
export function construirModulos(permisos: PermisosRol): ModuloMenu[] {
  return MODULOS.filter((m) => m.clave !== "admin" || permisos.esAdministrador).map((m) => ({
    ...m,
    grupos: construirMenu(permisos, m.clave),
  }))
}

// ---------------------------------------------------------------------------
// Permisos de un usuario SIN rol, derivados de las banderas anteriores de
// perfiles. Los usa el middleware y lib/permisos.ts cuando la migración de
// roles todavía no está corrida (la función permisos_rol_usuario no existe).
// ---------------------------------------------------------------------------

export type BanderasPerfil = {
  es_admin?: boolean | null
  admin_insumos?: boolean | null
  admin_proyectos?: boolean | null
  admin_mano_obra?: boolean | null
  rol_compras?: boolean | null
}

export function permisosDesdeBanderas(b: BanderasPerfil | null | undefined): PermisosRol {
  const admin = Boolean(b?.es_admin)
  const acciones: string[] = []
  if (admin || b?.rol_compras) acciones.push("comprar")
  if (admin || b?.admin_insumos) acciones.push("aprobar_insumos", "gestionar_almacen")
  if (admin || b?.admin_proyectos || b?.admin_insumos) {
    acciones.push("aprobar_pedidos", "desaprobar_pedidos", "cancelar_pedidos")
  }
  if (admin || b?.admin_mano_obra) acciones.push("aprobar_mano_obra")
  if (admin) acciones.push("cancelar_oc", "editar_presupuestos")

  return {
    sinRol: true,
    rolId: null,
    rolClave: null,
    rolNombre: null,
    esAdministrador: admin,
    pestanas: [],
    acciones,
    todosProyectos: admin,
  }
}

// Rutas que un usuario SIN rol puede abrir según sus banderas anteriores
// (mismo mapa que tenía el middleware). Todo lo demás bajo /admin exige ser
// Administrador.
const RUTAS_ACCION_SIN_ROL: Record<string, string> = {
  "/almacen/entradas": "gestionar_almacen",
  "/almacen/salidas": "gestionar_almacen",
  "/almacen/proveedores": "comprar",
  "/admin-tecnico": "aprobar_pedidos",
  "/presupuestos/admin-insumos": "aprobar_insumos",
}

export function puedeAccederRutaSinRol(permisos: PermisosRol, pathname: string): boolean {
  if (permisos.esAdministrador) return true

  const exacta = Object.entries(RUTAS_ACCION_SIN_ROL).find(([ruta]) => pathname.startsWith(ruta))
  if (exacta) return permisos.acciones.includes(exacta[1])

  return !pathname.startsWith("/admin")
}
