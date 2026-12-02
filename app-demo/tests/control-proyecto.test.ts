import { describe, expect, it } from "vitest"
import {
  buscarInsumosPrecios,
  inicioDeMes,
  totalOrden,
  comparacionPrecio,
  indexarPrecios,
  mapControlProyecto,
  gastoPorGrupo,
  mapDetalleGasto,
  totalesControl,
  type PrecioProveedor,
} from "@/lib/control-proyecto"

const base = mapControlProyecto({
  presupuesto: 1000,
  presupuesto_materiales: 400,
  presupuesto_mano_obra: 300,
  compras: 200,
  actas: 100,
  salidas_valor: 100,
  contratado: 250,
  actas_contratadas: 100,
})

describe("totalesControl", () => {
  it("gastado = compras + actas y cada avance contra su propio total", () => {
    const t = totalesControl(base)
    expect(t.gastado).toBe(300)
    expect(t.pctGastado).toBe(30)
    expect(t.pctBodega).toBe(25) // 100 de 400 en materiales
    expect(t.pctActas).toBe(40) // 100 de 250 contratado
    expect(t.disponible).toBe(700) // solo lo aprobado, sin requisiciones
  })

  it("sin base no divide entre cero", () => {
    const t = totalesControl(mapControlProyecto({}))
    expect(t.pctGastado).toBe(0)
    expect(t.pctBodega).toBe(0)
    expect(t.pctActas).toBe(0)
  })
})

describe("gastoPorGrupo", () => {
  const c = mapControlProyecto({
    presupuesto: 1000,
    compras: 200,
    extraordinarias: 150,
    actas: 100,
    administrativo_compras: 50,
    administrativo_pagos: 150,
    administrativo_caja_menor: 10,
    administrativo_nomina: 40,
  })

  it("los renglones suman lo gastado, sin contar dos veces", () => {
    const g = gastoPorGrupo(c)
    expect(totalesControl(c).gastado).toBe(500)
    expect(g.reduce((s, x) => s + x.valor, 0)).toBe(500)
    expect(g.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100)
    const valor = new Map(g.map((x) => [x.grupo, x.valor]))
    expect(valor.get("presupuesto")).toBe(50) // 200 de compras − 150 extraordinarias
    expect(valor.get("pagos")).toBe(100) // 150 − caja menor − nómina
  })

  it("del más alto al más bajo y sin renglones en cero", () => {
    expect(gastoPorGrupo(c)[0].grupo).toBe("extraordinarias")
    expect(gastoPorGrupo(base).map((g) => g.grupo)).toEqual(["presupuesto", "actas"])
    expect(gastoPorGrupo(mapControlProyecto({}))).toEqual([])
  })
})

describe("mapDetalleGasto", () => {
  it("arma el ítem y tolera lo vacío", () => {
    const d = mapDetalleGasto({
      n: 2,
      total: "30",
      filas: [
        { id: "a", grupo: "extraordinarias", titulo: "ANDAMIO", item_codigo: "3.4", item: "Desmonte", cantidad: "10", valor: "20" },
        { id: "b", grupo: "pagos", titulo: null, valor: 10 },
      ],
    })
    expect(d.total).toBe(30)
    expect(d.lineas[0]).toMatchObject({ item: "3.4 · Desmonte", cantidad: 10, valor: 20 })
    expect(d.lineas[1]).toMatchObject({ item: null, cantidad: null, titulo: "(sin descripción)" })
    expect(mapDetalleGasto(null)).toEqual({ n: 0, total: 0, lineas: [] })
  })
})

describe("comparacionPrecio", () => {
  it("encima, debajo o sin referencia", () => {
    expect(comparacionPrecio(110, 100)).toBe("encima")
    expect(comparacionPrecio(100, 100)).toBe("debajo")
    expect(comparacionPrecio(100, null)).toBe("sin_referencia")
    expect(comparacionPrecio(100, 0)).toBe("sin_referencia")
  })
})

describe("precios por proveedor e insumo", () => {
  const p = (proveedorId: string, insumoId: string, descripcion: string, precio: number, valor: number): PrecioProveedor => ({
    proveedorId,
    insumoId,
    codigo: 1,
    descripcion,
    um: "UND",
    cantidad: 1,
    valor,
    precioPromedio: precio,
    ultima: null,
    precioPresupuesto: 100,
  })
  const precios = [p("a", "cem", "Cemento gris", 120, 500), p("b", "cem", "Cemento gris", 90, 300), p("a", "ace", "Acero 1/2", 50, 900)]

  it("indexa en una pasada y ordena", () => {
    const { porProveedor, porInsumo } = indexarPrecios(precios)
    expect(porProveedor.get("a")!.map((x) => x.insumoId)).toEqual(["ace", "cem"])
    expect(porInsumo.get("cem")!.map((x) => x.proveedorId)).toEqual(["b", "a"])
  })

  it("busca sin tildes ni mayúsculas, mínimo 2 letras", () => {
    const { porInsumo } = indexarPrecios(precios)
    expect(buscarInsumosPrecios(porInsumo, "c")).toEqual([])
    const r = buscarInsumosPrecios(porInsumo, "CEMÉNTO")
    expect(r).toHaveLength(1)
    expect(r[0].valor).toBe(800)
    expect(r[0].proveedores).toHaveLength(2)
  })
})

describe("órdenes de compra", () => {
  it("total con descuento e IVA", () => {
    expect(totalOrden([{ cantidad: 10, precio_unitario: 1000, porcentaje_descuento: 10, porcentaje_iva: 19 }])).toBe(10710)
    expect(totalOrden([{ cantidad: "2", precio_unitario: "500", porcentaje_descuento: null, porcentaje_iva: null }])).toBe(1000)
    expect(totalOrden([])).toBe(0)
  })
  it("inicio de mes", () => {
    expect(inicioDeMes("2026-10-15")).toBe("2026-10-01")
  })
})
