import { describe, expect, it } from "vitest"
import {
  MAX_ITEMS_REQ_ADMIN,
  itemFormDesdeDetalle,
  itemParaGuardar,
  descuentosItem,
  totalItem,
  itemParaMetodo,
  itemVacio,
  limpiarNit,
  metodoDelCuadro,
  mapDetalleReqAdmin,
  mapFilaReqAdmin,
  etiquetaCuadroPa,
  totalItems,
  validarItemReqAdmin,
  validarRequisicionAdmin,
  valorItem,
  conceptoNomina,
  itemVacioNomina,
  datosParaBorrador,
  leerDatosBorrador,
  rutasSoportesItems,
  anticipoItem,
  aPagarItem,
  etiquetaTipoFila,
  mapSaldosReqAdmin,
  textoPorcentaje,
  textoSaldoModo,
  type ItemFormReqAdmin,
  type OpcionesReqAdmin,
} from "@/lib/requisiciones-admin"
import { COLUMNAS_REQ_ADMIN_PSE as C, leerFilasReqAdminPse } from "@/lib/excel-req-admin-pse"
import { construirModulos, evaluarRuta, type PermisosRol } from "@/lib/pestanas"
import { mapPago } from "@/lib/pagos-db"
import { rutObligatorio } from "@/lib/terceros"

const transferencia = (p: Partial<ItemFormReqAdmin> = {}): ItemFormReqAdmin => ({
  ...itemVacio(),
  empresaId: "e1",
  terceroFacturaId: "t1",
  facturaNombre: "FERRETERIA SAS",
  facturaNit: "800123456-7",
  titularNombre: "FERRETERIA SAS",
  titularTipoDocumento: "NIT",
  titularDocumento: "800123456",
  cuentaId: "c1",
  cuentaTexto: "BANCOLOMBIA · Ahorros · •••••8901",
  cuentaVerificada: true,
  concepto: "Papelería",
  proyectoId: "p1",
  valor: "1.250.000,50",
  soporte: { ruta: "u1/item-1.pdf", nombre: "factura.pdf", mime: "application/pdf", tamano: 1000, tipo: "factura" },
  ...p,
})

const pse = (p: Partial<ItemFormReqAdmin> = {}): ItemFormReqAdmin => ({
  ...itemVacio("pse"),
  empresaId: "e1",
  facturaNombre: "Secretaría de Hacienda",
  facturaNit: "899.999.061-9",
  titularNombre: "Distrito",
  titularTipoDocumento: "NIT",
  titularDocumento: "899.999.061",
  concepto: "Predial",
  proyectoId: "p1",
  valor: "50000",
  soporte: { ruta: "u1/item-1.pdf", nombre: "factura.pdf", mime: "application/pdf", tamano: 1000, tipo: "factura" },
  ...p,
})

describe("validación de ítems", () => {
  it("transferencia completa no tiene errores y exige tercero y cuenta", () => {
    expect(validarItemReqAdmin(transferencia())).toBeNull()
    expect(validarItemReqAdmin(transferencia({ terceroFacturaId: null }))).toMatch(/Terceros/)
    expect(validarItemReqAdmin(transferencia({ cuentaId: null }))).toMatch(/cuenta/)
  })

  it("PSE: datos escritos, sin cuenta; tipo de documento de la lista del formato", () => {
    expect(validarItemReqAdmin(pse())).toBeNull()
    expect(validarItemReqAdmin(pse({ titularTipoDocumento: "PA" }))).toMatch(/CC, NIT, PPT o CE/)
    expect(validarItemReqAdmin(pse({ facturaNit: "abc" }))).toMatch(/NIT/)
    expect(validarItemReqAdmin(pse({ facturaNombre: " " }))).toMatch(/empresa que factura/)
  })

  it("comunes: grupo, concepto, proyecto y valor > 0", () => {
    expect(validarItemReqAdmin(pse({ empresaId: "" }))).toMatch(/grupo empresarial/)
    expect(validarItemReqAdmin(pse({ concepto: "" }))).toMatch(/concepto/)
    expect(validarItemReqAdmin(pse({ proyectoId: "" }))).toMatch(/proyecto/)
    expect(validarItemReqAdmin(pse({ valor: "0" }))).toMatch(/mayor que cero/)
    expect(validarItemReqAdmin(pse({ valor: "abc" }))).toMatch(/mayor que cero/)
    expect(validarItemReqAdmin(pse({ soporte: null }))).toMatch(/soporte/)
    expect(validarItemReqAdmin(pse({ soporte: null, archivoSoporte: new File(["x"], "f.pdf") }))).toBeNull()
  })

  it("cada ítem con su método: un cuadro puede tener de los dos", () => {
    expect(validarRequisicionAdmin([transferencia(), pse()])).toEqual([])
    expect(metodoDelCuadro([transferencia(), pse()])).toBe("mixto")
    expect(metodoDelCuadro([pse(), pse()])).toBe("pse")
    expect(metodoDelCuadro([transferencia()])).toBe("transferencia")
    // Un PSE con los datos de transferencia (sin escribir quién factura) no pasa.
    expect(validarItemReqAdmin(transferencia({ metodo: "pse", facturaNombre: "" }))).toMatch(/empresa que factura/)
  })

  it("cuadro: al menos uno y como mucho 50; errores por ítem", () => {
    expect(validarRequisicionAdmin([])[0].mensaje).toMatch(/al menos un ítem/)
    const muchos = Array.from({ length: MAX_ITEMS_REQ_ADMIN + 1 }, () => pse())
    expect(validarRequisicionAdmin(muchos)[0].mensaje).toMatch(/50/)
    expect(validarRequisicionAdmin(Array.from({ length: 50 }, () => pse()))).toEqual([])
    const errores = validarRequisicionAdmin([pse(), pse({ concepto: "" })])
    expect(errores).toEqual([{ indice: 1, mensaje: "Escribe el concepto de la factura." }])
  })
})

describe("valores y lo que se guarda", () => {
  it("valor en formato colombiano y total", () => {
    expect(valorItem({ valor: "1.250.000,50" })).toBe(1250000.5)
    expect(valorItem({ valor: "38.500" })).toBe(38500)
    expect(totalItems([{ valor: "1.250.000,50", descuentos: "" }, { valor: "49.999,50", descuentos: "" }, { valor: "", descuentos: "" }])).toBe(1300000)
  })

  it("anticipos y/o descuentos: total = valor − descuentos", () => {
    expect(descuentosItem({ descuentos: "" })).toBe(0)
    expect(descuentosItem({ descuentos: "250.000" })).toBe(250000)
    expect(totalItem({ valor: "1.000.000", descuentos: "250.000" })).toBe(750000)
    expect(totalItems([{ valor: "1.000.000", descuentos: "250.000" }, { valor: "500.000", descuentos: "" }])).toBe(1250000)
    expect(validarItemReqAdmin(transferencia({ descuentos: "2.000.000" }))).toMatch(/menores que el valor/)
    expect(validarItemReqAdmin(transferencia({ descuentos: "250.000" }))).toBeNull()
  })

  it("limpia el NIT", () => {
    expect(limpiarNit("899.999.061-9")).toBe("899999061-9")
    expect(limpiarNit(" 900 123 456 ")).toBe("900123456")
  })

  it("transferencia manda ids; el titular por omisión es quien factura", () => {
    const g = itemParaGuardar(transferencia({ observaciones: "  urgente " }))
    expect(g).toEqual({
      metodo: "transferencia",
      empresa_id: "e1",
      proyecto_id: "p1",
      concepto: "Papelería",
      valor: 1250000.5,
      descuentos: 0,
      observaciones: "urgente",
      tercero_factura_id: "t1",
      titular_tercero_id: "t1",
      cuenta_tercero_id: "c1",
      soporte: { ruta: "u1/item-1.pdf", nombre: "factura.pdf", mime: "application/pdf", tamano: 1000, tipo: "factura" },
    })
    expect(itemParaGuardar(transferencia({ titularTerceroId: "t2" }))).toMatchObject({ titular_tercero_id: "t2" })
  })

  it("PSE manda los datos escritos, limpios", () => {
    expect(itemParaGuardar(pse())).toMatchObject({
      factura_nombre: "Secretaría de Hacienda",
      factura_nit: "899999061-9",
      titular_tipo_documento: "NIT",
      titular_documento: "899999061",
    })
  })

  it("cambiar de método conserva grupo, proyecto, concepto, valor y observaciones", () => {
    const it = itemParaMetodo(transferencia({ observaciones: "x" }), "pse")
    expect(it).toMatchObject({ metodo: "pse", empresaId: "e1", proyectoId: "p1", concepto: "Papelería", valor: "1.250.000,50", observaciones: "x" })
    expect(it.terceroFacturaId).toBeNull()
    expect(it.cuentaId).toBeNull()
  })
})

describe("detalle", () => {
  const raw = {
    id: "r1",
    numero: 7,
    metodo: "transferencia",
    estado: "rechazada",
    n_items: 1,
    valor_total: "150000.50",
    creado_por: "u1",
    es_mia: true,
    editable: true,
    creado_en: "2026-10-21T15:00:00Z",
    enviada_en: "2026-10-21T15:00:00Z",
    motivo_rechazo: "Falta la factura",
    items: [
      {
        id: "i1",
        orden: 1,
        empresa_id: "e1",
        empresa_nombre: "CONYCA",
        tercero_factura_id: "t1",
        factura_nombre: "FERRETERIA",
        factura_nit: "800123456-7",
        titular_tercero_id: "t1",
        titular_nombre: "FERRETERIA",
        titular_tipo_documento: "NIT",
        titular_documento: "800123456",
        cuenta_tercero_id: "c1",
        banco: "BANCOLOMBIA",
        tipo_cuenta: "AHORROS",
        numero_cuenta: "•••••8901",
        cuenta_verificada: true,
        concepto: "Papelería",
        proyecto_id: "p1",
        proyecto_codigo: "100-PP",
        proyecto_nombre: "Estuario",
        valor: 150000.5,
        observaciones: null,
        soporte: { ruta: "u1/item-1.pdf", nombre: "factura.pdf", mime: "application/pdf", tamano: 1000, tipo: "factura" },
      },
    ],
  }

  it("mapea el detalle y vuelve al formulario para corregir", () => {
    const d = mapDetalleReqAdmin(raw)
    expect(d).toMatchObject({ numero: 7, estado: "rechazada", valorTotal: 150000.5, esMia: true, editable: true, motivoRechazo: "Falta la factura" })
    const f = itemFormDesdeDetalle(d.items[0])
    // El titular es el mismo que factura: queda como "el mismo" (null).
    expect(f.titularTerceroId).toBeNull()
    expect(f.cuentaTexto).toBe("BANCOLOMBIA · Ahorros · •••••8901")
    expect(valorItem(f)).toBe(150000.5)
    expect(validarItemReqAdmin(f)).toBeNull()
  })
})

const opciones: OpcionesReqAdmin = {
  empresas: [
    { id: "e1", razonSocial: "CONYCA SOLUCIONES SAS", nit: "900" },
    { id: "e2", razonSocial: "VANUR SAS", nit: "901" },
  ],
  proyectos: [
    { id: "p1", codigo: "100-PP-CTG-LOTE68", nombre: "Estuario Casa", empresaId: "e2" },
    { id: "p2", codigo: null, nombre: "Administrativo", empresaId: null },
  ],
}

const ENCABEZADO = [C.grupo, C.factura, C.nit, C.titular, C.tipoDocumento, C.documento, C.concepto, C.proyecto, C.valor, C.observaciones]

describe("plantilla PSE", () => {
  it("lee las filas llenas, salta las vacías y reporta errores por fila", () => {
    const filas: unknown[][] = [
      ["Requisición administrativa · PSE"],
      [],
      ENCABEZADO,
      ["conyca soluciones sas", "Hacienda", "899.999.061-9", "Distrito", "nit", 899999061, "Predial", "100-PP-CTG-LOTE68", 50000.5, "obs"],
      [null, null, null, null, null, null, null, null, null, null],
      ["VANUR SAS", "EPM", "890904996-1", "EPM", "NIT", "890904996", "Energía", "Administrativo", "1.250.000", null],
      ["OTRA SAS", "X", "1", "Y", "CC", "2", "c", "100-PP-CTG-LOTE68", 1, null],
      ["VANUR SAS", "X", "1", "Y", "PA", "2", "c", "100-PP-CTG-LOTE68", 1, null],
      ["VANUR SAS", "X", "1", "Y", "CC", "2", "c", "100-PP-CTG-LOTE68", 0, null],
      ["VANUR SAS", "", "1", "Y", "CC", "2", "c", "100-PP-CTG-LOTE68", 5, null],
    ]
    const r = leerFilasReqAdminPse(filas, opciones)
    expect(r.items).toHaveLength(2)
    expect(r.items[0]).toMatchObject({
      empresaId: "e1",
      facturaNit: "899999061-9",
      titularTipoDocumento: "NIT",
      titularDocumento: "899999061",
      proyectoId: "p1",
      valor: "50000,5",
      observaciones: "obs",
    })
    expect(r.items[1]).toMatchObject({ empresaId: "e2", proyectoId: "p2", valor: "1250000" })
    // Del Excel no viene el soporte: se adjunta en cada ítem.
    for (const it of r.items) expect(validarItemReqAdmin(it)).toMatch(/soporte/)
    expect(r.errores.map((e) => e.fila)).toEqual([7, 8, 9, 10])
    expect(r.errores[0].mensaje).toMatch(/grupo empresarial/)
    expect(r.errores[1].mensaje).toMatch(/tipo de documento/)
    expect(r.errores[2].mensaje).toMatch(/valor/)
    expect(r.errores[3].mensaje).toMatch(/empresa que factura/)
  })

  it("sin la columna de grupo empresarial pide usar la plantilla", () => {
    expect(() => leerFilasReqAdminPse([["Algo"], ["otra"]], opciones)).toThrow(/plantilla/)
  })

  it("la plantilla descargada se puede leer de vuelta", async () => {
    const XLSX = await import("xlsx")
    const { construirPlantillaReqAdminPse } = await import("@/lib/excel-req-admin-pse")
    const libro = await construirPlantillaReqAdminPse(opciones, null)
    const hoja = libro.getWorksheet("Pagos PSE")!
    // Fila de encabezados: la que dice "Grupo empresarial".
    let filaEncabezado = 0
    hoja.eachRow((row, n) => {
      if (row.getCell(1).value === C.grupo) filaEncabezado = n
    })
    expect(filaEncabezado).toBeGreaterThan(0)
    const fila = hoja.getRow(filaEncabezado + 1)
    ;["VANUR SAS", "EPM", "890904996-1", "EPM", "NIT", "890904996", "Energía", "100-PP-CTG-LOTE68", 1000, ""].forEach(
      (v, i) => (fila.getCell(i + 1).value = v)
    )
    const buffer = await libro.xlsx.writeBuffer()
    const leido = XLSX.read(new Uint8Array(buffer as ArrayBuffer), { type: "array" })
    const filas = XLSX.utils.sheet_to_json<unknown[]>(leido.Sheets[leido.SheetNames[0]], { header: 1, defval: null })
    const r = leerFilasReqAdminPse(filas, opciones)
    expect(r.errores).toEqual([])
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ empresaId: "e2", proyectoId: "p1", valor: "1000" })
  })
})

describe("menú y ruta", () => {
  const sinPestanas: PermisosRol = {
    sinRol: false,
    rolId: "r",
    rolClave: "x",
    rolNombre: "X",
    esAdministrador: false,
    pestanas: [],
    acciones: [],
    todosProyectos: false,
  }

  it("Pagos y Requisiciones administrativas son pestañas de la matriz (20270101001400)", () => {
    const sinGrupo = construirModulos(sinPestanas).find((m) => m.clave === "ayf")!.grupos.find((g) => g.titulo === "Administrativo")
    expect(sinGrupo).toBeUndefined()
    const solicitante = { ...sinPestanas, pestanas: ["ayf.pagos_administrativos"] }
    const grupo = construirModulos(solicitante).find((m) => m.clave === "ayf")!.grupos.find((g) => g.titulo === "Administrativo")!
    expect(grupo.items.map((i) => i.url)).toEqual(["/ayf/pagos-administrativos"])
    expect(evaluarRuta("/ayf/pagos-administrativos")).toEqual({ tipo: "pestanas", claves: ["ayf.pagos_administrativos"] })
    expect(evaluarRuta("/ayf/requisiciones-administrativas")).toEqual({ tipo: "pestanas", claves: ["ayf.requisiciones_administrativas"] })
  })

  it("Registro pagos administrativos es su propia pestaña (20270101008600)", () => {
    expect(evaluarRuta("/ayf/registro-pagos-administrativos")).toEqual({
      tipo: "pestanas",
      claves: ["ayf.registro_pagos_administrativos"],
    })
    // No queda tapada por la de Pagos administrativos (otro prefijo).
    expect(evaluarRuta("/ayf/pagos-administrativos")).toEqual({ tipo: "pestanas", claves: ["ayf.pagos_administrativos"] })
    const conRegistro = { ...sinPestanas, pestanas: ["ayf.registro_pagos_administrativos"] }
    const grupo = construirModulos(conRegistro).find((m) => m.clave === "ayf")!.grupos.find((g) => g.titulo === "Administrativo")!
    expect(grupo.items.map((i) => i.url)).toEqual(["/ayf/registro-pagos-administrativos"])
  })
})

describe("tercero sin RUT desde la nómina (20270101008600)", () => {
  it("solo una persona natural y solo si se pide", () => {
    expect(rutObligatorio("CC")).toBe(true)
    expect(rutObligatorio("NIT")).toBe(true)
    expect(rutObligatorio("CC", true)).toBe(false)
    expect(rutObligatorio("CE", true)).toBe(false)
    expect(rutObligatorio("PPT", true)).toBe(false)
    expect(rutObligatorio("NIT", true)).toBe(true)
  })
})

describe("pago de una requisición administrativa", () => {
  it("origen y titular de PSE sin tercero", () => {
    const p = mapPago({
      id: "g1",
      tipo: "unico",
      fuente: "requisicion_admin",
      estado: "aprobado",
      valor: "50000",
      concepto: "REQ",
      requisicion_admin_id: "r4",
      requisicion_admin_principal: true,
      lote: { items: 3, total: "1500.5" },
      req: { numero: 4, metodo: "pse" },
      req_item: { titular_nombre: "Distrito", titular_tipo_documento: "NIT", titular_documento: "899999061" },
      tercero: null,
    })
    expect(p.origen).toBe("Pago admin. N° 4 · PSE")
    expect(p.requisicionAdminId).toBe("r4")
    expect(p.requisicionAdminLote).toEqual({ items: 3, total: 1500.5, detalle: [] })
    // Con código (20270101000200): el origen es el código del pago y el cuadro trae su desglose.
    const c = mapPago({
      id: "g3",
      fuente: "requisicion_admin",
      requisicion_admin_principal: true,
      lote: {
        items: 2,
        total: 300,
        detalle: [
          { pago_id: "g3", codigo: "PA-002-0001", factura: "ACME", concepto: "Papelería", proyecto: "002", valor: "100", metodo: "transferencia" },
          { pago_id: "g4", codigo: "PA-001-0007", factura: "Distrito", concepto: "Impuesto", proyecto: "001", valor: 200, metodo: "pse" },
        ],
      },
      req: { numero: 5, metodo: "mixto" },
      req_item: { codigo: "PA-002-0001", metodo: "transferencia" },
    })
    expect(c.origen).toBe("PA-002-0001")
    expect(c.requisicionAdminLote?.detalle.map((d) => [d.codigo, d.valor])).toEqual([
      ["PA-002-0001", 100],
      ["PA-001-0007", 200],
    ])
    expect(mapPago({ id: "g2", fuente: "requisicion_admin", requisicion_admin_principal: false, lote: { items: 3, total: 1 } }).requisicionAdminLote).toBeNull()
    expect(p.terceroNombre).toBe("Distrito")
    expect(p.terceroDocumento).toBe("NIT 899999061")
  })

  it("en un cuadro mixto vale el método del ítem", () => {
    const base = { id: "g3", fuente: "requisicion_admin", req: { numero: 5, metodo: "mixto" } }
    expect(mapPago({ ...base, req_item: { metodo: "transferencia" } }).origen).toBe("Pago admin. N° 5")
    expect(mapPago({ ...base, req_item: { metodo: "pse" } }).origen).toBe("Pago admin. N° 5 · PSE")
    expect(mapPago({ ...base, req_item: { metodo: "pse" } }).metodoPago).toBe("pse")
  })
})

describe("código de los pagos administrativos", () => {
  it("nombra el cuadro por los códigos de sus pagos", () => {
    expect(etiquetaCuadroPa({ codigos: ["PA-002-0001"], numero: 3 })).toBe("PA-002-0001")
    expect(etiquetaCuadroPa({ codigos: ["PA-002-0001", "PA-001-0004", "PA-002-0002"], numero: 3 })).toBe("PA-002-0001 y 2 más")
    expect(etiquetaCuadroPa({ codigos: [], numero: 3 })).toBe("N° 3")
  })

  it("lee los códigos de la lista o de los ítems del detalle", () => {
    expect(mapFilaReqAdmin({ id: "1", codigos: ["PA-001-0001", null] }).codigos).toEqual(["PA-001-0001"])
    expect(mapFilaReqAdmin({ id: "1", items: [{ codigo: "PA-001-0002" }] }).codigos).toEqual(["PA-001-0002"])
  })
})

describe("nómina (20270101008500)", () => {
  const persona = (p: Partial<ItemFormReqAdmin> = {}): ItemFormReqAdmin => ({
    ...itemVacioNomina("2026-11-30"),
    empresaId: "e1",
    terceroFacturaId: "t9",
    facturaNombre: "JUAN PÉREZ",
    facturaNit: "1020304050",
    titularNombre: "JUAN PÉREZ",
    titularTipoDocumento: "CC",
    titularDocumento: "1020304050",
    cuentaId: "c9",
    cuentaTexto: "BANCOLOMBIA · Ahorros · •••••1234",
    cuentaVerificada: true,
    proyectoId: "p1",
    valor: "1.423.500",
    ...p,
  })

  it("propone el concepto con la fecha en dd/mm/aaaa", () => {
    expect(conceptoNomina("2026-11-30")).toBe("Nómina - 30/11/2026")
    const it = itemVacioNomina("2026-01-05")
    expect(it.concepto).toBe("Nómina - 05/01/2026")
    expect(it.metodo).toBe("transferencia")
    expect(it.tipoSoporte).toBe("nomina")
  })

  it("el soporte es opcional en nómina y obligatorio en el cuadro", () => {
    const sinSoporte = persona()
    expect(validarItemReqAdmin(sinSoporte, "nomina")).toBeNull()
    expect(validarItemReqAdmin(sinSoporte)).toMatch(/soporte/)
    expect(validarRequisicionAdmin([sinSoporte], "nomina")).toEqual([])
  })

  it("solo por transferencia y con la persona que factura en Terceros", () => {
    expect(validarItemReqAdmin(persona({ metodo: "pse" }), "nomina")).toBe("La nómina se paga por transferencia.")
    expect(validarItemReqAdmin(persona({ terceroFacturaId: null }), "nomina")).toMatch(/persona que factura/)
    expect(validarItemReqAdmin(persona({ cuentaId: null }), "nomina")).toMatch(/cuenta/)
  })

  it("el concepto se puede cambiar pero no dejar vacío", () => {
    expect(validarItemReqAdmin(persona({ concepto: "Nómina quincena 2" }), "nomina")).toBeNull()
    expect(validarItemReqAdmin(persona({ concepto: "  " }), "nomina")).toBe("Escribe el concepto.")
  })

  it("lo que se guarda lleva el soporte de nómina (o ninguno)", () => {
    expect(itemParaGuardar(persona()).soporte).toBeNull()
    const conSoporte = persona({ soporte: { ruta: "u1/item-1.pdf", nombre: "planilla.pdf", mime: "application/pdf", tamano: 10, tipo: "nomina" } })
    expect(itemParaGuardar(conSoporte)).toMatchObject({
      metodo: "transferencia",
      tercero_factura_id: "t9",
      cuenta_tercero_id: "c9",
      concepto: "Nómina - 30/11/2026",
      valor: 1423500,
      soporte: { tipo: "nomina", nombre: "planilla.pdf" },
    })
  })

  it("el detalle de una nómina vuelve al formulario con su soporte de nómina", () => {
    const d = mapDetalleReqAdmin({
      id: "n1",
      numero: 12,
      tipo: "nomina",
      metodo: "transferencia",
      estado: "rechazada",
      n_items: 1,
      valor_total: 1423500,
      es_mia: true,
      editable: true,
      items: [
        {
          id: "i1",
          orden: 1,
          codigo: "PA-001-0009",
          metodo: "transferencia",
          empresa_id: "e1",
          tercero_factura_id: "t9",
          factura_nombre: "JUAN PÉREZ",
          factura_nit: "1020304050",
          titular_tercero_id: "t9",
          titular_nombre: "JUAN PÉREZ",
          titular_tipo_documento: "CC",
          titular_documento: "1020304050",
          cuenta_tercero_id: "c9",
          concepto: "Nómina - 30/11/2026",
          proyecto_id: "p1",
          valor: 1423500,
          soporte: { ruta: "u1/x.pdf", nombre: "planilla.pdf", tipo: "nomina" },
        },
      ],
    })
    expect(d.tipo).toBe("nomina")
    expect(d.items[0].soporte?.tipo).toBe("nomina")
    const f = itemFormDesdeDetalle(d.items[0])
    expect(f.tipoSoporte).toBe("nomina")
    expect(validarItemReqAdmin(f, "nomina")).toBeNull()
    expect(mapFilaReqAdmin({ id: "n1", tipo: "nomina", estado: "por_aprobar" }).tipo).toBe("nomina")
    expect(mapFilaReqAdmin({ id: "c1", estado: "por_aprobar" }).tipo).toBe("cuadro")
  })
})

describe("borrador de pagos administrativos", () => {
  it("guarda los ítems sin el archivo elegido y sin proyecto común si no aplica", () => {
    const it0 = { ...itemVacio(), concepto: "Arriendo", archivoSoporte: new File(["x"], "f.pdf") }
    const d = datosParaBorrador({ items: [it0], mismoProyecto: false, proyectoComun: "p1" })
    expect(d.items[0]).not.toHaveProperty("archivoSoporte")
    expect(d.items[0].concepto).toBe("Arriendo")
    expect(d.proyectoComun).toBe("")
  })

  it("lee un borrador: completa campos que falten, claves nuevas y sin archivo", () => {
    const guardado = {
      items: [{ concepto: "Nómina vieja", valor: "1.000", soporte: { ruta: "u/borrador-1.pdf", nombre: "a.pdf", mime: null, tamano: null, tipo: "nomina" } }],
      mismoProyecto: true,
      proyectoComun: "p1",
    }
    const d = leerDatosBorrador(JSON.parse(JSON.stringify(guardado)), "nomina")
    expect(d.items).toHaveLength(1)
    expect(d.items[0].concepto).toBe("Nómina vieja")
    expect(d.items[0].metodo).toBe("transferencia")
    expect(d.items[0].tipoSoporte).toBe("nomina")
    expect(d.items[0].archivoSoporte).toBeNull()
    expect(d.items[0].clave).toMatch(/^item-/)
    expect(d.mismoProyecto).toBe(true)
    expect(d.proyectoComun).toBe("p1")
    expect(rutasSoportesItems(d.items)).toEqual(["u/borrador-1.pdf"])
  })

  it("un borrador dañado se lee vacío", () => {
    expect(leerDatosBorrador(null, "cuadro")).toEqual({ items: [], mismoProyecto: false, proyectoComun: "" })
    expect(leerDatosBorrador({ items: "x" }, "cuadro").items).toEqual([])
  })
})

describe("anticipos (20270101009200)", () => {
  const con = (p: Partial<ItemFormReqAdmin> = {}) => transferencia({ valor: "7.559.375", conAnticipo: true, anticipoPct: "50", ...p })

  it("calcula lo que se paga ahora y el saldo, como la base", () => {
    expect(anticipoItem(con())).toEqual({ porcentaje: 50, valor: 3779688, saldo: 3779687 })
    expect(anticipoItem(con({ descuentos: "559.375", anticipoPct: "33,5" }))).toEqual({ porcentaje: 33.5, valor: 2345000, saldo: 4655000 })
    expect(anticipoItem(transferencia({ anticipoPct: "50" }))).toBeNull() // sin la casilla no lleva
    expect(aPagarItem(con())).toBe(3779688)
    expect(aPagarItem(transferencia({ valor: "100" }))).toBe(100)
  })

  it("el total del cuadro suma solo el anticipo", () => {
    expect(totalItems([con(), transferencia({ valor: "1.000.000" })])).toBe(4779688)
  })

  it("valida el porcentaje y cuándo se paga el saldo", () => {
    expect(validarItemReqAdmin(con())).toBeNull()
    for (const pct of ["", "0", "100", "abc", "-5"]) expect(validarItemReqAdmin(con({ anticipoPct: pct }))).toMatch(/porcentaje del anticipo/)
    expect(validarItemReqAdmin(con({ valor: "1", anticipoPct: "10" }))).toMatch(/queda en \$ 0/)
    expect(validarItemReqAdmin(con({ saldoModo: "fecha" }))).toMatch(/Elige la fecha/)
    expect(validarItemReqAdmin(con({ saldoModo: "fecha", saldoFecha: "2020-01-01" }))).toMatch(/anterior a hoy/)
    expect(validarItemReqAdmin(con({ saldoModo: "fecha", saldoFecha: "2099-01-01" }))).toBeNull()
  })

  it("manda el anticipo solo si lo lleva; la fecha solo si el saldo es a fecha", () => {
    expect(itemParaGuardar(con({ saldoFecha: "2099-01-01" }))).toMatchObject({ anticipo_porcentaje: 50, saldo_modo: "contraentrega", saldo_fecha: null })
    expect(itemParaGuardar(con({ saldoModo: "fecha", saldoFecha: "2099-01-01" }))).toMatchObject({ saldo_modo: "fecha", saldo_fecha: "2099-01-01" })
    expect(itemParaGuardar(transferencia())).not.toHaveProperty("anticipo_porcentaje")
    expect(itemParaMetodo(con(), "pse")).toMatchObject({ conAnticipo: true, anticipoPct: "50" })
  })

  it("detalle: el anticipo, su saldo y de vuelta al formulario", () => {
    const item = { id: "i1", orden: 1, codigo: "PA-001-0029", valor: "7559375.00", descuentos: "0.00" }
    const d = mapDetalleReqAdmin({
      id: "r1",
      estado: "aprobada",
      items: [
        {
          ...item,
          anticipo: { porcentaje: 33.5, valor: 2532391, saldo_modo: "fecha", saldo_fecha: "2026-12-20", saldo: { codigo: "PA-001-0040", estado: "por_revisar" } },
        },
      ],
    })
    expect(d.conAnticipo).toBe(true)
    expect(d.items[0].anticipo).toMatchObject({ saldo: 5026984, saldoCodigo: "PA-001-0040", saldoEstado: "por_revisar" })
    expect(itemFormDesdeDetalle(d.items[0])).toMatchObject({ conAnticipo: true, anticipoPct: "33,5", saldoModo: "fecha", saldoFecha: "2026-12-20" })
    const s = mapDetalleReqAdmin({ id: "r2", items: [item], saldo_de: { codigo: "PA-001-0029", anticipo_porcentaje: 50, anticipo_valor: 100 } })
    expect(s.saldoDe).toEqual({ codigo: "PA-001-0029", porcentaje: 50, valor: 100 })
    expect(etiquetaTipoFila(s)).toBe("Saldo de anticipo")
    expect(etiquetaTipoFila(d)).toBe("Cuadro de pagos · con anticipo")
    expect(itemFormDesdeDetalle(s.items[0]).conAnticipo).toBe(false)
  })

  it("el pago dice que es un anticipo o un saldo", () => {
    const base = { id: "g", fuente: "requisicion_admin", req: { numero: 1, metodo: "transferencia" } }
    expect(mapPago({ ...base, tipo: "anticipo", req_item: { codigo: "PA-001-0029", anticipo_porcentaje: "50.00" } }).origen).toBe("PA-001-0029 · Anticipo 50 %")
    expect(mapPago({ ...base, tipo: "saldo", req_item: { codigo: "PA-001-0040", metodo: "pse" } }).origen).toBe("PA-001-0040 · Saldo · PSE")
  })

  it("textos y lista de saldos", () => {
    expect(textoPorcentaje(33.5)).toBe("33,5 %")
    expect(textoSaldoModo("contraentrega", null)).toBe("contraentrega")
    expect(textoSaldoModo("fecha", "2026-12-20")).toBe("el 20/12/2026")
    expect(mapSaldosReqAdmin(null)).toEqual([])
    expect(mapSaldosReqAdmin([{ item_id: "i", saldo: "10.5", por_marcar: true, saldo_modo: "fecha", es_mio: false }])[0]).toMatchObject({
      saldo: 10.5,
      porMarcar: true,
      saldoModo: "fecha",
      esMio: false,
    })
  })
})
