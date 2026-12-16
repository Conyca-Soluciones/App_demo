import { describe, expect, it } from "vitest"
import {
  carpetaDePago,
  descargarConsolidadoZip,
  enlaceRelativo,
  limpiarNombre,
  nombreZipConsolidado,
  ubicarArchivos,
  type PaginaDescarga,
  type SalidaZip,
} from "@/lib/descarga-consolidado"
import { unzipSync, strFromU8 } from "fflate"
import type { Pago } from "@/lib/pagos"

const pago = (id: string, referencia: string | null, terceroNombre: string | null, origen = "OC-001-0001") =>
  ({ id, referencia, terceroNombre, origen, estado: "dispersado" }) as unknown as Pago

describe("limpiarNombre", () => {
  it("quita lo que Windows no acepta y el % y # que rompen el enlace", () => {
    expect(limpiarNombre('A/B\\C:D*E?"F<G>H|I#J%K')).toBe("A B C D E F G H I J K")
  })
  it("no deja puntos ni espacios al final ni nombre vacío", () => {
    expect(limpiarNombre("factura.  ")).toBe("factura")
    expect(limpiarNombre("///")).toBe("sin nombre")
  })
  it("corta los nombres largos", () => {
    expect(limpiarNombre("x".repeat(200), 80)).toHaveLength(80)
  })
})

describe("carpetaDePago", () => {
  it("usa la REF y el tercero", () => {
    expect(carpetaDePago(pago("1", "001-00045", "EKIPA SAS"))).toBe("REF 001-00045 - EKIPA SAS")
  })
  it("sin REF usa el origen", () => {
    expect(carpetaDePago(pago("1", null, null, "PA-001-0003"))).toBe("PA-001-0003")
  })
})

describe("ubicarArchivos", () => {
  it("una carpeta por pago, nombres con el tipo y sin repetir", () => {
    const pagos = [pago("a", "001-1", "ACME"), pago("b", "001-1", "ACME"), pago("c", "001-2", "SIN SOPORTE")]
    const { porPago, lista } = ubicarArchivos(pagos, {
      a: [
        { bucket: "ordenes_compra", ruta: "x/1.pdf", nombre: "f.pdf", tipo: "factura" },
        { bucket: "ordenes_compra", ruta: "x/2.pdf", nombre: "f.pdf", tipo: "factura" },
        { bucket: "ordenes_compra", ruta: "x/3.pdf", nombre: "c.pdf", tipo: "cotizacion" },
      ],
      b: [{ bucket: "actas", ruta: "y/1.pdf", nombre: "cc.pdf", tipo: "cuenta_cobro" }],
    })
    expect(lista.map((a) => a.rutaZip)).toEqual([
      "soportes/REF 001-1 - ACME/Factura - f.pdf",
      "soportes/REF 001-1 - ACME/Factura - f (2).pdf",
      "soportes/REF 001-1 - ACME/Cotización - c.pdf",
      "soportes/REF 001-1 - ACME (2)/Cuenta de cobro - cc.pdf",
    ])
    expect(porPago.c).toBeUndefined()
    expect(porPago.b.carpeta).toBe("REF 001-1 - ACME (2)")
  })
})

describe("enlaces y nombre del ZIP", () => {
  it("el enlace relativo codifica espacios y tildes", () => {
    expect(enlaceRelativo("soportes/REF 1 - ÑANDÚ/Factura - a.pdf")).toBe("soportes/REF%201%20-%20%C3%91AND%C3%9A/Factura%20-%20a.pdf")
  })
  it("nombre del ZIP", () => {
    expect(nombreZipConsolidado("Consolidado Vanur", "Por liquidar", "2026-12-16")).toBe("consolidado-vanur-por-liquidar-2026-12-16.zip")
  })
})

describe("descargarConsolidadoZip", () => {
  const memoria = () => {
    const partes: Uint8Array[] = []
    let cerrado = false
    const salida: SalidaZip = {
      escribir: async (b) => {
        partes.push(b.slice())
      },
      cerrar: async () => {
        cerrado = true
      },
      abortar: async () => undefined,
    }
    const bytes = () => {
      const total = partes.reduce((n, p) => n + p.length, 0)
      const out = new Uint8Array(total)
      let i = 0
      for (const p of partes) {
        out.set(p, i)
        i += p.length
      }
      return out
    }
    return { salida, bytes, cerrado: () => cerrado }
  }

  it("arma el ZIP con el Excel, los soportes y la lista de los que fallaron", async () => {
    const m = memoria()
    const paginas: PaginaDescarga[] = [
      {
        pagos: [pago("a", "001-1", "ACME")],
        archivos: { a: [{ bucket: "actas", ruta: "a.pdf", nombre: "a.pdf", tipo: "factura" }] },
        hayMas: true,
      },
      {
        pagos: [pago("b", "001-2", "BETA")],
        archivos: { b: [{ bucket: "actas", ruta: "b.pdf", nombre: "b.pdf", tipo: "factura" }] },
        hayMas: false,
      },
    ]
    const original = globalThis.fetch
    globalThis.fetch = (async (url: string) => new Response(new TextEncoder().encode(`contenido ${url}`))) as typeof fetch
    try {
      const r = await descargarConsolidadoZip({
        salida: m.salida,
        traerPagina: async (n) => paginas[n],
        firmar: async (lista) => Object.fromEntries(lista.map((a) => [`${a.bucket}/${a.ruta}`, a.ruta === "b.pdf" ? null : `https://x/${a.ruta}`])),
        columnas: [{ titulo: "REF", ancho: 100, valor: (p) => p.referencia }],
        titulo: "Prueba",
        subtitulo: () => "",
        onAvance: () => undefined,
        signal: new AbortController().signal,
      })
      expect(r).toEqual({ pagos: 2, archivos: 1, fallidos: 1 })
    } finally {
      globalThis.fetch = original
    }
    expect(m.cerrado()).toBe(true)
    const zip = unzipSync(m.bytes())
    expect(Object.keys(zip).sort()).toEqual([
      "LEEME - soportes que no se descargaron.txt",
      "consolidado.xlsx",
      "soportes/REF 001-1 - ACME/Factura - a.pdf",
    ])
    expect(strFromU8(zip["soportes/REF 001-1 - ACME/Factura - a.pdf"])).toBe("contenido https://x/a.pdf")
    expect(strFromU8(zip["LEEME - soportes que no se descargaron.txt"])).toContain("REF 001-2 - BETA/Factura - b.pdf")
  })

  it("no deja pasar más de 1.000 pagos", async () => {
    const muchos = Array.from({ length: 101 }, (_, i) => pago(String(i), `R${i}`, null))
    await expect(
      descargarConsolidadoZip({
        salida: memoria().salida,
        traerPagina: async () => ({ pagos: muchos, archivos: {}, hayMas: true }),
        firmar: async () => ({}),
        columnas: [],
        titulo: "",
        subtitulo: () => "",
        onAvance: () => undefined,
        signal: new AbortController().signal,
      })
    ).rejects.toThrow(/más de 1.000 pagos/)
  })
})
