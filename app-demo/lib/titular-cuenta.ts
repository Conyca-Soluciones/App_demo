// Titular de la cuenta distinto de quien factura (OC y actas, 20261214000000).
// El pago es de quien factura (proveedor o contratista); se consigna en la
// cuenta de este titular, inscrito en Terceros. La requisición administrativa
// tiene lo mismo dentro de su ítem.

export type TitularCuenta = {
  terceroId: string | null // null = falta elegirlo (la casilla está marcada)
  nombre: string
  documento: string
  cuentaId: string | null
  cuentaTexto: string
  cuentaVerificada: boolean
  // Escrito a mano con "Otro" (20270101010800): la cuenta espera verificación.
  escritoAMano?: boolean
}

// ---------------------------------------------------------------------------
// "Otro": titular escrito a mano (20270101010800). Sin RUT ni contacto: si el
// documento no está en Terceros se crea como "Solo titular"; la cuenta queda
// PENDIENTE y el pago no pasa a liquidar hasta que Financiera la verifique.
// ---------------------------------------------------------------------------
export const TIPOS_DOCUMENTO_TITULAR = ["CC", "NIT", "CE", "PPT", "PA"] as const

export type TitularManual = {
  tipoDocumento: string
  numeroDocumento: string
  razonSocial: string
  primerNombre: string
  segundoNombre: string
  primerApellido: string
  segundoApellido: string
  bancoId: string
  tipoCuenta: string
  numeroCuenta: string
}

export const titularManualVacio = (): TitularManual => ({
  tipoDocumento: "",
  numeroDocumento: "",
  razonSocial: "",
  primerNombre: "",
  segundoNombre: "",
  primerApellido: "",
  segundoApellido: "",
  bancoId: "",
  tipoCuenta: "",
  numeroCuenta: "",
})

const digitos = (s: string) => s.replace(/\D/g, "")

// Errores por campo. `existe` = el documento ya está en Terceros (no se piden tipo ni nombre).
export function validarTitularManual(
  t: TitularManual,
  opciones: { existe: boolean; conCertificacion: boolean }
): Partial<Record<keyof TitularManual | "certificacion", string>> {
  const e: Partial<Record<keyof TitularManual | "certificacion", string>> = {}
  const doc = digitos(t.numeroDocumento)
  if (!doc) e.numeroDocumento = "Escribe el número de documento (solo números)."
  else if (doc.length > 15) e.numeroDocumento = "Máximo 15 dígitos."
  if (!opciones.existe) {
    if (!(TIPOS_DOCUMENTO_TITULAR as readonly string[]).includes(t.tipoDocumento)) e.tipoDocumento = "Escoge el tipo de documento."
    if (t.tipoDocumento === "NIT") {
      if (!t.razonSocial.trim()) e.razonSocial = "Escribe la razón social."
    } else if (t.tipoDocumento) {
      if (!t.primerNombre.trim()) e.primerNombre = "Escribe el primer nombre."
      if (!t.primerApellido.trim()) e.primerApellido = "Escribe el primer apellido."
    }
  }
  if (!t.bancoId) e.bancoId = "Escoge el banco."
  if (t.tipoCuenta !== "AHORROS" && t.tipoCuenta !== "CORRIENTE") e.tipoCuenta = "Escoge el tipo de cuenta."
  const cuenta = digitos(t.numeroCuenta)
  if (cuenta.length < 5 || cuenta.length > 17) e.numeroCuenta = "Entre 5 y 17 dígitos."
  if (!opciones.conCertificacion) e.certificacion = "Adjunta la certificación bancaria."
  return e
}

export const titularVacio = (): TitularCuenta => ({
  terceroId: null,
  nombre: "",
  documento: "",
  cuentaId: null,
  cuentaTexto: "",
  cuentaVerificada: false,
})

// null = la cuenta es del mismo que factura. Error si la casilla está marcada
// y falta el titular o su cuenta.
export function titularParaGuardar(
  t: TitularCuenta | null
): { ok: true; titular: { tercero_id: string; cuenta_id: string } | null } | { ok: false; error: string } {
  if (!t) return { ok: true, titular: null }
  if (!t.terceroId) return { ok: false, error: "Elige el titular de la cuenta (inscrito en Terceros) o quita la casilla." }
  if (!t.cuentaId) return { ok: false, error: "Elige la cuenta del titular." }
  return { ok: true, titular: { tercero_id: t.terceroId, cuenta_id: t.cuentaId } }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Lo que devuelve titular_de_acta (null = sin titular aparte).
export function mapTitularCuenta(raw: any): TitularCuenta | null {
  if (!raw?.tercero_id) return null
  const tipo = raw.tipo_cuenta === "AHORROS" ? "Ahorros" : raw.tipo_cuenta === "CORRIENTE" ? "Corriente" : String(raw.tipo_cuenta ?? "")
  return {
    terceroId: String(raw.tercero_id),
    nombre: String(raw.razon_social ?? ""),
    documento: `${raw.tipo_documento ?? ""} ${raw.numero_documento ?? ""}${raw.dv ? `-${raw.dv}` : ""}`.trim(),
    cuentaId: raw.cuenta_id ? String(raw.cuenta_id) : null,
    cuentaTexto: raw.cuenta_id ? `${raw.banco ?? ""} · ${tipo} · ${raw.numero_cuenta ?? ""}` : "",
    cuentaVerificada: Boolean(raw.verificada),
  }
}
