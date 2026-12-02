import { describe, expect, it } from "vitest"
import { anexoSeVeEnVisor, descripcionAnexo, rutaAnexoContrato, validarAnexoContrato } from "@/lib/anexos-contrato"

describe("anexos adicionales del contrato", () => {
  it("la ruta va en la carpeta anexos del contrato (la exigen la base y el bucket)", () => {
    expect(rutaAnexoContrato("c1", { name: "Cámara Comercio.PDF" }, "x")).toBe("c1/anexos/x.pdf")
    expect(rutaAnexoContrato("c1", { name: "sin-extension" }, "x")).toBe("c1/anexos/x.bin")
  })

  it("acepta PDF, imagen, Excel y Word de hasta 10 MB", () => {
    expect(validarAnexoContrato({ name: "a.pdf", type: "application/pdf", size: 10 })).toBeNull()
    expect(validarAnexoContrato({ name: "a.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 10 })).toBeNull()
    expect(validarAnexoContrato({ name: "a.zip", type: "application/zip", size: 10 })).toMatch(/PDF/)
    expect(validarAnexoContrato({ name: "a.pdf", type: "application/pdf", size: 11 * 1024 * 1024 })).toMatch(/10 MB/)
    expect(validarAnexoContrato({ name: "a.pdf", type: "application/pdf", size: 0 })).toMatch(/vacío/)
  })

  it("limpia la descripción y sabe qué se ve en el visor", () => {
    expect(descripcionAnexo("  Cámara   de comercio ")).toBe("Cámara de comercio")
    expect(descripcionAnexo("x".repeat(300))).toHaveLength(200)
    expect(anexoSeVeEnVisor("application/pdf")).toBe(true)
    expect(anexoSeVeEnVisor("image/png")).toBe(true)
    expect(anexoSeVeEnVisor("application/msword")).toBe(false)
  })
})
