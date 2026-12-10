// ---------------------------------------------------------------------------
// La minuta sigue a la solicitud (2026-12-09). Al guardar una minuta se guarda
// también, aparte (clave "__base"), cómo la llenaba la solicitud en ese
// momento. Al abrirla otra vez, cada dato que Jurídica dejó igual a esa base
// toma el valor que da la solicitud HOY: si el director corrige el valor, el
// anticipo o el plazo y reenvía, la minuta se actualiza sola. Lo que Jurídica
// cambió a mano (distinto de la base) se conserva. Minutas guardadas antes de
// esto (sin base): lo guardado gana, como siempre. Sin dependencias de servidor.
// ---------------------------------------------------------------------------

export const CLAVE_BASE = "__base"

// Datos que nunca siguen a la solicitud: la versión del formato, la fecha de
// firma (su valor inicial es "hoy") y las cláusulas (las redacta Jurídica).
const NO_SIGUEN = new Set(["v", "fechaFirma", "clausulas", "clausulasAdicionales", "variante"])

const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const esObjeto = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && !Array.isArray(x)

export type MinutaConSolicitud = {
  // Lo guardado, con los datos que no se tocaron cambiados por los de la
  // solicitud de hoy (se pasa a mezclar... como antes).
  guardada: unknown
  // Datos que la solicitud cambió después de guardar pero Jurídica había
  // editado a mano: se conservan y el editor avisa.
  conflictos: string[]
}

// `defecto` = la minuta llenada con la solicitud de hoy.
export function seguirSolicitud(guardada: unknown, defecto: object): MinutaConSolicitud {
  if (!esObjeto(guardada)) return { guardada, conflictos: [] }
  const base = guardada[CLAVE_BASE]
  const resto: Record<string, unknown> = { ...guardada }
  delete resto[CLAVE_BASE]
  if (!esObjeto(base)) return { guardada: resto, conflictos: [] }
  const actual = defecto as Record<string, unknown>
  const conflictos: string[] = []
  for (const clave of Object.keys(base)) {
    if (NO_SIGUEN.has(clave) || !(clave in actual)) continue
    if (!(clave in resto) || igual(resto[clave], base[clave])) resto[clave] = actual[clave]
    else if (!igual(base[clave], actual[clave]) && !igual(resto[clave], actual[clave])) conflictos.push(clave)
  }
  return { guardada: resto, conflictos }
}

// Lo que se guarda: la minuta y, aparte, la base (la minuta llenada con la
// solicitud de hoy, ya limpia como la minuta).
export function conBaseSolicitud<T extends object>(minuta: T, base: object): T & { [CLAVE_BASE]: object } {
  return { ...minuta, [CLAVE_BASE]: base }
}

// Nombre legible de un dato de la minuta para el aviso del editor.
const NOMBRES: Record<string, string> = {
  valor: "valor del contrato",
  valorLetras: "valor en letras",
  valorMensual: "valor mensual",
  canon: "canon",
  canonLetras: "canon en letras",
  formaPago: "forma de pago",
  plazo: "plazo",
  vencimiento: "vencimiento",
  items: "tabla de ítems",
  objeto: "objeto",
  obra: "proyecto",
  objetoContrato: "objeto",
  anticipoPorcentaje: "porcentaje del anticipo",
  anticipoValor: "valor del anticipo",
  anticipoLetras: "anticipo en letras",
  amparos: "amparos de la garantía",
  obligacionesContratista: "obligaciones del contratista",
  obligacionesEspecificas: "obligaciones específicas",
  fechaInicio: "fecha de inicio",
  contratistaNombre: "nombre del contratista",
  contratistaCorreo: "correo del contratista",
}

export function nombreDatoMinuta(clave: string): string {
  return (
    NOMBRES[clave] ??
    clave
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
  )
}
