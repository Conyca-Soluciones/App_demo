import { describe, expect, it } from "vitest"
import {
  anticipoEnLetras,
  esNoAplica,
  leerNumero,
  pideValorMensual,
  polizaObligatoria,
  porcentajeEnLetras,
  totalAnexo,
  validarSolicitud,
  validarItemsGlobales,
  sumaItemsGlobales,
  permiteItemsGlobales,
  datosTipoABase,
  datosTipoDesdeBase,
  type ItemPresupuestoContrato,
  type SolicitudContratoForm,
} from "@/lib/contratos"

// Solicitud válida (mano de obra por valores unitarios, $ 25.000.000); cada
// prueba cambia solo lo que le importa.
const base: SolicitudContratoForm = {
  tipo: "mano_obra",
  contratistaId: "c1",
  objeto: "Ejecutar la mampostería del bloque 2",
  anexoTipo: "valores_unitarios",
  valor: "",
  valorMensual: "",
  items: [{ presupuestoItemId: "p1", cantidad: "1.000", valorUnitario: "25.000" }],
  itemsGlobales: [],
  tieneAnticipo: false,
  anticipoPorcentaje: "",
  requierePoliza: true,
  formaPago: "Actas quincenales",
  metodoPago: "transferencia",
  pagoObservaciones: "",
  pseTitularDistinto: false,
  pseTitularNombre: "",
  titularCuenta: null,
  plazoTipo: "fechas",
  fechaInicio: "2026-10-01",
  fechaFin: "2026-12-31",
  duracionCantidad: "",
  duracionUnidad: "meses",
  obligaciones: ["Usar dotación"],
  entregables: ["Acta de entrega"],
  correoNotificacion: "Obras@Contratista.co",
  observaciones: "",
  departamentoDomicilio: "Arauca",
  // mano de obra (plantilla GJ-F-003 versión 04)
  pagoCadaDias: "15",
  retencionGarantia: "no",
  retencionPorcentaje: "",
  inmuebleDireccion: "",
  inmuebleUso: "",
  canonIva: "",
  serviciosIncluidos: "",
  correoFactura: "",
  bienNombre: "",
  actas: "",
  exigeGarantia: "si",
  sobreTopeJustificacion: "",
  manoObraAparte: false,
}

const errores = (f: Partial<SolicitudContratoForm>, catalogo?: Map<string, ItemPresupuestoContrato>) => {
  const r = validarSolicitud({ ...base, ...f }, catalogo)
  return r.ok ? {} : r.errores
}

describe("leerNumero (formato colombiano)", () => {
  it.each([
    ["1.250,5", 1250.5],
    ["38.500", 38500],
    ["1.500.000", 1500000],
    ["2.5", 2.5],
    ["$ 1.000", 1000],
    ["1436,45", 1436.45],
    ["0", 0],
  ])("%s -> %d", (texto, esperado) => {
    expect(leerNumero(texto)).toBe(esperado)
  })

  it.each(["", "  ", "abc", "1,2,3", "-5", "1.2.3,4,5"])("%j no es número", (texto) => {
    expect(leerNumero(texto)).toBeNull()
  })
})

describe("validarSolicitud", () => {
  it("obra y mano de obra no aceptan valor global; los demás tipos sí", () => {
    const global = { anexoTipo: "valor_global" as const, valor: "25.000.000", items: [] }
    expect(errores({ ...global, tipo: "mano_obra" }).items).toMatch(/valores unitarios/)
    expect(errores({ ...global, tipo: "obra", pagoCadaDias: "15", retencionGarantia: "no" }).items).toMatch(/valores unitarios/)
    expect(errores({ ...global, tipo: "suministro_instalacion" }).items).toBeUndefined()
  })
  it("acepta una solicitud completa y limpia los datos", () => {
    const r = validarSolicitud(base)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.datos.valor).toBe(25_000_000)
    expect(r.datos.correoNotificacion).toBe("obras@contratista.co")
    expect(r.datos.valorMensual).toBeNull()
    expect(r.datos.observaciones).toBeNull()
  })

  it("PSE exige la información para pagar en observaciones", () => {
    expect(errores({ metodoPago: "pse", pagoObservaciones: "  " }).pagoObservaciones).toMatch(/PSE/)
    const r = validarSolicitud({ ...base, metodoPago: "pse", pagoObservaciones: " Pagar por el portal del banco " })
    expect(r.ok && r.datos.pagoObservaciones).toBe("Pagar por el portal del banco")
    // En transferencia no se guardan observaciones de pago.
    const t = validarSolicitud({ ...base, pagoObservaciones: "algo" })
    expect(t.ok && t.datos.pagoObservaciones).toBeNull()
  })

  it("PSE con titular distinto exige su nombre; sin la casilla, el titular es el contratista", () => {
    const pse = { metodoPago: "pse" as const, pagoObservaciones: "Portal" }
    expect(errores({ ...pse, pseTitularDistinto: true, pseTitularNombre: " " }).pseTitularNombre).toMatch(/titular/)
    const r = validarSolicitud({ ...base, ...pse, pseTitularDistinto: true, pseTitularNombre: "  Ana   Pérez " })
    expect(r.ok && r.datos.pseTitularNombre).toBe("Ana Pérez")
    const sin = validarSolicitud({ ...base, ...pse, pseTitularDistinto: false, pseTitularNombre: "Ana" })
    expect(sin.ok && sin.datos.pseTitularNombre).toBeNull()
  })

  it("transferencia a otro tercero exige el tercero y su cuenta; en PSE no se guarda", () => {
    const vacio = { terceroId: null, nombre: "", documento: "", cuentaId: null, cuentaTexto: "", cuentaVerificada: false }
    expect(errores({ titularCuenta: vacio }).titularCuenta).toMatch(/titular/)
    expect(errores({ titularCuenta: { ...vacio, terceroId: "t1", nombre: "Ana" } }).titularCuenta).toMatch(/cuenta/)
    const lleno = { ...vacio, terceroId: "t1", nombre: "Ana", cuentaId: "c1" }
    const r = validarSolicitud({ ...base, titularCuenta: lleno })
    expect(r.ok && r.datos.titular).toEqual({ tercero_id: "t1", cuenta_id: "c1" })
    const sin = validarSolicitud({ ...base, titularCuenta: null })
    expect(sin.ok && sin.datos.titular).toBeNull()
    const pse = validarSolicitud({ ...base, metodoPago: "pse", pagoObservaciones: "Portal", titularCuenta: lleno })
    expect(pse.ok && pse.datos.titular).toBeNull()
  })

  it("el objeto debe empezar con un verbo en infinitivo", () => {
    expect(errores({ objeto: "La mampostería del bloque 2" }).objeto).toMatch(/verbo/)
    expect(errores({ objeto: "Suministrar e instalar ventanas" }).objeto).toBeUndefined()
  })

  it("obligaciones y entregables son obligatorios (vale N/A)", () => {
    const e = errores({ obligaciones: [" "], entregables: [] })
    expect(e.obligaciones).toMatch(/N\/A/)
    expect(e.entregables).toMatch(/N\/A/)
    expect(errores({ obligaciones: ["N/A"], entregables: ["No aplica"] })).toEqual({})
  })

  it("quita los renglones vacíos de obligaciones y entregables", () => {
    const r = validarSolicitud({ ...base, obligaciones: ["  a  ", "", "b"] })
    expect(r.ok && r.datos.obligaciones).toEqual(["a", "b"])
  })

  describe("pago mensual", () => {
    it.each(["prestacion_servicios", "alquiler_vehiculo", "arrendamiento"] as const)("es obligatorio en %s", (tipo) => {
      expect(pideValorMensual(tipo)).toBe(true)
      expect(errores({ tipo }).valorMensual).toBeDefined()
      // (arrendamiento y alquiler piden además sus datos de la minuta: aquí solo el pago mensual)
      expect(errores({ tipo, valorMensual: "2.000.000" }).valorMensual).toBeUndefined()
    })

    it("no aplica (ni se guarda) en los demás tipos", () => {
      expect(pideValorMensual("mano_obra")).toBe(false)
      const r = validarSolicitud({ ...base, valorMensual: "999" })
      expect(r.ok && r.datos.valorMensual).toBeNull()
    })

    it("no puede pasar el valor del contrato", () => {
      expect(errores({ tipo: "arrendamiento", valorMensual: "30.000.000" }).valorMensual).toMatch(/mayor/)
    })
  })

  it("póliza: obra y mano de obra siempre; los demás según la casilla", () => {
    const sin = (r: ReturnType<typeof validarSolicitud>) => r.ok && r.datos.requierePoliza
    expect(sin(validarSolicitud({ ...base, requierePoliza: false }))).toBe(true) // mano de obra
    expect(polizaObligatoria("obra")).toBe(true)
    expect(polizaObligatoria("prestacion_servicios")).toBe(false)
  })

  it("anticipo entre 1 y 100 %", () => {
    expect(errores({ tieneAnticipo: true, anticipoPorcentaje: "" }).anticipoPorcentaje).toBeDefined()
    expect(errores({ tieneAnticipo: true, anticipoPorcentaje: "120" }).anticipoPorcentaje).toBeDefined()
    expect(errores({ tieneAnticipo: true, anticipoPorcentaje: "30" })).toEqual({})
  })

  it("plazo por fechas: la de fin no puede ser anterior", () => {
    expect(errores({ fechaInicio: "2026-12-01", fechaFin: "2026-11-01" }).plazo).toMatch(/anterior/)
  })

  it("plazo por duración: número entero", () => {
    expect(errores({ plazoTipo: "duracion", duracionCantidad: "2,5" }).plazo).toBeDefined()
    expect(errores({ plazoTipo: "duracion", duracionCantidad: "3" })).toEqual({})
  })

  it("correo válido", () => {
    expect(errores({ correoNotificacion: "no-es-correo" }).correoNotificacion).toBeDefined()
  })

  describe("valores unitarios contra el presupuesto", () => {
    const catalogo = new Map<string, ItemPresupuestoContrato>([
      ["p1", { id: "p1", codigo: "3.1", descripcion: "Muro", unidad: "m2", cantidad: 100, valorUnitario: 28_000, valorManoObra: 0, contratado: 40, disponible: 60 }],
      ["p3", { id: "p3", codigo: "3.3", descripcion: "Enchape", unidad: "m2", cantidad: 100, valorUnitario: 28_000, valorManoObra: 12_000, contratado: 0, disponible: 100 }],
      ["p2", { id: "p2", codigo: "3.2", descripcion: "Pañete", unidad: "m2", cantidad: 100, valorUnitario: 15_000, valorManoObra: 0, contratado: 0, disponible: 100 }],
    ])
    const unitarios = (cantidad: string, valorUnitario: string): Partial<SolicitudContratoForm> => ({
      anexoTipo: "valores_unitarios",
      valor: "",
      items: [{ presupuestoItemId: "p1", cantidad, valorUnitario }],
    })

    it("el valor es la suma del anexo", () => {
      const r = validarSolicitud({ ...base, ...unitarios("10", "28.000") }, catalogo)
      expect(r.ok && r.datos.valor).toBe(280_000)
    })

    it("pasarse en cantidad pide justificación para Gerencia (20270101010100)", () => {
      const e = errores(unitarios("61", "28.000"), catalogo)
      expect(e.items).toBeUndefined()
      expect(e.sobreTope).toMatch(/Gerencia/)
      expect(errores(unitarios("60", "28.000"), catalogo).sobreTope).toBeUndefined()
      const r = validarSolicitud({ ...base, ...unitarios("61", "28.000"), sobreTopeJustificacion: "Mayor cantidad medida" }, catalogo)
      expect(r.ok && r.datos.valor).toBe(1_708_000)
    })

    it("los demás tipos también se pasan con autorización de Gerencia", () => {
      const e = errores({ ...unitarios("10", "28.001"), tipo: "suministro_instalacion" }, catalogo)
      expect(e.items).toBeUndefined()
      expect(e.sobreTope).toMatch(/Gerencia/)
    })

    it("obra y mano de obra: sobre el tope pide justificación para Gerencia (20270101004200)", () => {
      const e = errores(unitarios("10", "28.001"), catalogo)
      expect(e.items).toBeUndefined()
      expect(e.sobreTope).toMatch(/Gerencia/)
      const r = validarSolicitud({ ...base, ...unitarios("10", "30.000"), sobreTopeJustificacion: "  Precio de  mercado " }, catalogo)
      expect(r.ok && r.datos.sobreTopeJustificacion).toBe("Precio de mercado")
      expect(r.ok && r.datos.valor).toBe(300_000)
      expect(errores({ ...unitarios("10", "30.000"), tipo: "obra" }, catalogo).sobreTope).toMatch(/Gerencia/)
    })

    it("dentro del tope no pide justificación", () => {
      expect(errores(unitarios("10", "28.000"), catalogo).sobreTope).toBeUndefined()
    })

    it("mano de obra: el tope es la mano de obra del APU; sin mano de obra, el ítem completo", () => {
      const mo = (presupuestoItemId: string, valorUnitario: string): Partial<SolicitudContratoForm> => ({
        tipo: "mano_obra",
        anexoTipo: "valores_unitarios",
        valor: "",
        items: [{ presupuestoItemId, cantidad: "1", valorUnitario }],
      })
      expect(errores(mo("p3", "12.000"), catalogo).items).toBeUndefined()
      expect(errores(mo("p3", "12.000"), catalogo).sobreTope).toBeUndefined()
      // Sobre la mano de obra del APU: lo autoriza Gerencia.
      expect(errores(mo("p3", "12.001"), catalogo).sobreTope).toMatch(/Gerencia/)
      expect(errores(mo("p2", "15.000"), catalogo).items).toBeUndefined()
      expect(errores({ ...mo("p3", "28.000"), tipo: "obra" }, catalogo).items).toBeUndefined()
    })

    it("no repite ítems", () => {
      const items = [
        { presupuestoItemId: "p1", cantidad: "1", valorUnitario: "1" },
        { presupuestoItemId: "p1", cantidad: "1", valorUnitario: "1" },
      ]
      expect(errores({ anexoTipo: "valores_unitarios", items }, catalogo).items).toMatch(/repite/)
    })
  })

  describe("mano de obra dividida en trabajos (20270101004400)", () => {
    // Loseta: 15 und; fabricación ya contratada en 10; instalación libre.
    const loseta: ItemPresupuestoContrato = {
      id: "l1", codigo: "4.2", descripcion: "Loseta", unidad: "und", cantidad: 15, valorUnitario: 300_000,
      valorManoObra: 220_000, contratado: 10, disponible: 5,
      trabajos: [
        { categoriaId: "fab", nombre: "Fabricación de loseta", valorTope: 132_000, contratado: 10, disponible: 5 },
        { categoriaId: "ins", nombre: "Instalación de loseta", valorTope: 88_000, contratado: 0, disponible: 15 },
      ],
    }
    const catalogo = new Map([["l1", loseta]])
    const linea = (manoObraCategoriaId: string, cantidad: string, valorUnitario: string) => ({
      presupuestoItemId: "l1", cantidad, valorUnitario, manoObraCategoriaId,
    })
    const anexo = (...items: ReturnType<typeof linea>[]): Partial<SolicitudContratoForm> => ({
      tipo: "mano_obra", anexoTipo: "valores_unitarios", valor: "", items,
    })

    it("cada trabajo usa su propio cupo y su tope", () => {
      const r = validarSolicitud({ ...base, ...anexo(linea("ins", "15", "88.000")) }, catalogo)
      expect(r.ok && r.datos.items[0].manoObraCategoriaId).toBe("ins")
      expect(errores(anexo(linea("fab", "6", "100.000")), catalogo).sobreTope).toMatch(/Gerencia/)
      expect(errores(anexo(linea("fab", "5", "100.000")), catalogo).sobreTope).toBeUndefined()
      expect(errores(anexo(linea("ins", "15", "88.001")), catalogo).sobreTope).toMatch(/Gerencia/)
    })

    it("la mano de obra completa usa lo que queda del ítem", () => {
      expect(errores(anexo(linea("", "6", "200.000")), catalogo).sobreTope).toMatch(/Gerencia/)
      expect(errores(anexo(linea("", "5", "220.000")), catalogo).items).toBeUndefined()
    })

    it("dos trabajos del mismo ítem en un contrato sí; repetir uno o mezclar con completa no", () => {
      expect(errores(anexo(linea("fab", "1", "1"), linea("ins", "1", "1")), catalogo).items).toBeUndefined()
      expect(errores(anexo(linea("ins", "1", "1"), linea("ins", "1", "1")), catalogo).items).toMatch(/repite un trabajo/)
      expect(errores(anexo(linea("", "1", "1"), linea("ins", "1", "1")), catalogo).items).toMatch(/completo y por trabajos/)
    })

    it("un trabajo que ya no está en el ítem pide elegir otro", () => {
      expect(errores(anexo(linea("otro", "1", "1")), catalogo).items).toMatch(/ya no está/)
    })

    it("en otro tipo de contrato el trabajo no cuenta", () => {
      const r = validarSolicitud({ ...base, ...anexo(linea("ins", "5", "100")), tipo: "obra" }, catalogo)
      expect(r.ok && r.datos.items[0].manoObraCategoriaId).toBeNull()
    })
  })
})

describe("totalAnexo", () => {
  it("suma redondeando a centavos e ignora líneas incompletas", () => {
    expect(
      totalAnexo([
        { presupuestoItemId: "a", cantidad: "1,5", valorUnitario: "10.000" },
        { presupuestoItemId: "b", cantidad: "0,333", valorUnitario: "1" },
        { presupuestoItemId: "c", cantidad: "", valorUnitario: "5" },
      ])
    ).toBe(15_000.33)
  })
})

describe("en letras", () => {
  it("porcentajes enteros y con decimales", () => {
    expect(porcentajeEnLetras(30)).toBe("treinta por ciento (30 %)")
    expect(porcentajeEnLetras(12.5)).toBe("doce coma cinco por ciento (12,5 %)")
    expect(porcentajeEnLetras(5.05)).toBe("cinco coma cero cinco por ciento (5,05 %)")
  })

  it("anticipo en número y en letras", () => {
    expect(anticipoEnLetras(30, 30_000_000)).toMatch(/^treinta por ciento \(30 %\) del valor del contrato, es decir NUEVE MILLONES DE PESOS M\/CTE/)
  })

  it.each(["N/A", "n/a", "NA", "No aplica", "no aplica."])("%j cuenta como 'no aplica'", (t) => {
    expect(esNoAplica(t)).toBe(true)
  })

  it("un texto real no cuenta como 'no aplica'", () => {
    expect(esNoAplica("No aplica la póliza de cumplimiento")).toBe(false)
  })
})

describe("domicilio y datos de la minuta según el tipo", () => {
  it("el departamento de domicilio es obligatorio en todos los tipos", () => {
    expect(errores({ departamentoDomicilio: "  " }).departamentoDomicilio).toBeTruthy()
    expect(errores({}).departamentoDomicilio).toBeUndefined()
  })

  it("obra: pago cada X días y retención en garantía", () => {
    const e = errores({ tipo: "obra", pagoCadaDias: "", retencionGarantia: "" })
    expect(e.pagoCadaDias).toBeTruthy()
    expect(e.retencion).toBeTruthy()
    expect(errores({ tipo: "obra", pagoCadaDias: "15.5", retencionGarantia: "no" }).pagoCadaDias).toBeTruthy()
    expect(errores({ tipo: "obra", pagoCadaDias: "15", retencionGarantia: "si", retencionPorcentaje: "" }).retencion).toBeTruthy()
    const r = validarSolicitud({ ...base, tipo: "obra", pagoCadaDias: "15", retencionGarantia: "si", retencionPorcentaje: "5%" })
    expect(r.ok && r.datos.datosTipo).toEqual({ pagoCadaDias: 15, retencionGarantia: true, retencionPorcentaje: 5 })
    const sin = validarSolicitud({ ...base, tipo: "obra", pagoCadaDias: "30", retencionGarantia: "no" })
    expect(sin.ok && sin.datos.datosTipo).toEqual({ pagoCadaDias: 30, retencionGarantia: false })
  })

  it("mano de obra: pago cada X días, retención en garantía y garantías", () => {
    const e = errores({ pagoCadaDias: "", retencionGarantia: "", exigeGarantia: "" })
    expect(e.pagoCadaDias && e.retencion && e.exigeGarantia).toBeTruthy()
    const r = validarSolicitud({ ...base, retencionGarantia: "si", retencionPorcentaje: "5", exigeGarantia: "no" })
    expect(r.ok && r.datos.datosTipo).toEqual({ pagoCadaDias: 15, retencionGarantia: true, retencionPorcentaje: 5, exigeGarantia: false })
    expect(datosTipoABase("mano_obra", { pagoCadaDias: 15, retencionGarantia: false, exigeGarantia: true })).toEqual({
      pago_cada_dias: 15,
      retencion_garantia: false,
      exige_garantia: true,
    })
    // obra no guarda garantías (su plantilla siempre las exige)
    expect(datosTipoABase("obra", { pagoCadaDias: 15, retencionGarantia: false, exigeGarantia: true })).toEqual({ pago_cada_dias: 15, retencion_garantia: false })
  })

  it("arrendamiento: inmueble, uso, IVA, servicios y correo de la factura", () => {
    const e = errores({ tipo: "arrendamiento", valorMensual: "2.000.000" })
    for (const campo of ["inmuebleDireccion", "inmuebleUso", "canonIva", "serviciosIncluidos", "correoFactura"] as const) expect(e[campo]).toBeTruthy()
    const r = validarSolicitud({
      ...base,
      tipo: "arrendamiento",
      valorMensual: "2.000.000",
      inmuebleDireccion: "Calle 1 # 2-3",
      inmuebleUso: "Campamento de obra",
      canonIva: "incluido",
      serviciosIncluidos: "no",
      correoFactura: " Facturas@Conyca.CO ",
    })
    expect(r.ok && r.datos.datosTipo).toEqual({
      inmuebleDireccion: "Calle 1 # 2-3",
      inmuebleUso: "Campamento de obra",
      canonIva: "incluido",
      serviciosIncluidos: false,
      correoFactura: "facturas@conyca.co",
    })
  })

  it("alquiler: nombre corto, actas y garantías", () => {
    const e = errores({ tipo: "alquiler_vehiculo", valorMensual: "1.000.000", exigeGarantia: "" })
    expect(e.bienNombre && e.actas && e.exigeGarantia).toBeTruthy()
    const r = validarSolicitud({ ...base, tipo: "alquiler_vehiculo", valorMensual: "1.000.000", bienNombre: " Volqueta ", actas: "quincenales", exigeGarantia: "si" })
    expect(r.ok && r.datos.datosTipo).toEqual({ bienNombre: "Volqueta", actas: "quincenales", exigeGarantia: true })
  })

  it("los demás tipos no llevan datos extra; ida y vuelta con la base", () => {
    const r = validarSolicitud({ ...base, tipo: "suministro_instalacion" })
    expect(r.ok && r.datos.datosTipo).toEqual({})
    expect(datosTipoABase("obra", { pagoCadaDias: 15, retencionGarantia: false })).toEqual({ pago_cada_dias: 15, retencion_garantia: false })
    expect(datosTipoDesdeBase({ bien_nombre: "Grúa", actas: "otra", exige_garantia: false, raro: 1 })).toEqual({ bienNombre: "Grúa", exigeGarantia: false })
    expect(datosTipoDesdeBase(null)).toEqual({})
  })
})

describe("ítems de un suministro a valor global (20270101006700)", () => {
  const item = (descripcion: string, unidad = "", cantidad = "", valorUnitario = "") => ({ descripcion, unidad, cantidad, valorUnitario })
  const suministro = {
    tipo: "suministro_instalacion" as const,
    anexoTipo: "valor_global" as const,
    valor: "10.000.000",
    items: [],
    pagoCadaDias: "",
    retencionGarantia: "" as const,
    exigeGarantia: "" as const,
  }

  it("solo en suministro e instalación", () => {
    expect(permiteItemsGlobales("suministro_instalacion")).toBe(true)
    for (const t of ["obra", "mano_obra", "prestacion_servicios", "alquiler_vehiculo", "arrendamiento"]) expect(permiteItemsGlobales(t)).toBe(false)
  })

  it("la lista es opcional: sin ítems es global sin desglose", () => {
    const r = validarSolicitud({ ...base, ...suministro, itemsGlobales: [item("", "", "", "")] })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.datos.itemsGlobales).toEqual([])
      expect(r.datos.valor).toBe(10_000_000)
    }
  })

  it("descripción obligatoria; unidad, cantidad y precio opcionales; el valor sigue siendo el global", () => {
    const r = validarSolicitud({
      ...base,
      ...suministro,
      itemsGlobales: [item(" ACPM ", "gal"), item("Gasolina"), item("Resma de papel carta", "und", "20", "18.500")],
    })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.datos.valor).toBe(10_000_000)
      expect(r.datos.itemsGlobales).toEqual([
        { descripcion: "ACPM", unidad: "gal", cantidad: null, valorUnitario: null },
        { descripcion: "Gasolina", unidad: null, cantidad: null, valorUnitario: null },
        { descripcion: "Resma de papel carta", unidad: "und", cantidad: 20, valorUnitario: 18500 },
      ])
    }
    expect(errores({ ...suministro, itemsGlobales: [item("", "gal", "3")] }).itemsGlobales).toMatch(/descripción del ítem 1/)
  })

  it("lo que tiene cantidad × precio no pasa del valor global", () => {
    expect(errores({ ...suministro, valor: "400.000", itemsGlobales: [item("Resma", "und", "20", "18.500")] }).itemsGlobales).toBeUndefined()
    expect(errores({ ...suministro, valor: "400.000", itemsGlobales: [item("Resma", "und", "20", "18.500"), item("Tóner", "und", "1", "80.000")] }).itemsGlobales).toMatch(
      /pasan del valor del contrato/
    )
  })

  it("cantidad o precio en cero o no numéricos, repetidos y más de 50", () => {
    expect(validarItemsGlobales([item("ACPM", "", "0")], 1000)).toEqual({ ok: false, error: expect.stringMatching(/cantidad del ítem 1/) })
    expect(validarItemsGlobales([item("ACPM", "", "", "abc")], 1000)).toEqual({ ok: false, error: expect.stringMatching(/valor unitario del ítem 1/) })
    expect(validarItemsGlobales([item("ACPM"), item("acpm")], 1000)).toEqual({ ok: false, error: expect.stringMatching(/repetido/) })
    expect(validarItemsGlobales(Array.from({ length: 51 }, (_, i) => item(`Ítem ${i}`)), 1000).ok).toBe(false)
  })

  it("la suma solo cuenta los ítems con cantidad y precio", () => {
    expect(sumaItemsGlobales([
      { descripcion: "ACPM", unidad: null, cantidad: null, valorUnitario: 12_000 },
      { descripcion: "Resma", unidad: "und", cantidad: 3, valorUnitario: 18_500.5 },
    ])).toBe(55_501.5)
  })

  it("en otros tipos o en valores unitarios la lista se ignora", () => {
    const r = validarSolicitud({ ...base, itemsGlobales: [item("ACPM")] })
    expect(r.ok && r.datos.itemsGlobales).toEqual([])
  })
})
