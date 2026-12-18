// Obligaciones que ya trae la plantilla de la minuta de cada tipo de contrato, en
// la misma lista donde la minuta suma las obligaciones específicas de la solicitud
// (minutaPorDefecto de cada lib/minuta-*). La solicitud las muestra para que quien
// pide el contrato no las repita y solo escriba las adicionales.
import type { TipoContrato } from "@/lib/contratos"
import { OBLIGACIONES_ESPECIFICAS_MANO_OBRA, OBLIGACIONES_ESPECIFICAS_OBRA } from "@/lib/minuta-obra"
import { OBLIGACIONES_ESPECIFICAS_VEHICULO } from "@/lib/minuta-vehiculo"
import { OBLIGACIONES_CONTRATISTA_SUMINISTRO } from "@/lib/minuta-suministro"
import { OBLIGACIONES_ARRENDADOR } from "@/lib/minuta-arrendamiento"

export type ObligacionesPlantilla = {
  // Cómo llama la plantilla a esa lista.
  titulo: string
  obligaciones: readonly string[]
}

export function obligacionesPlantilla(tipo: TipoContrato | "" | null | undefined): ObligacionesPlantilla | null {
  switch (tipo) {
    case "mano_obra":
      return { titulo: "Obligaciones específicas del contratista (plantilla de mano de obra)", obligaciones: OBLIGACIONES_ESPECIFICAS_MANO_OBRA }
    case "obra":
      return { titulo: "Obligaciones específicas del contratista (plantilla de obra)", obligaciones: OBLIGACIONES_ESPECIFICAS_OBRA }
    case "alquiler_vehiculo":
      return { titulo: "Obligaciones específicas del contratista (plantilla de alquiler de vehículo)", obligaciones: OBLIGACIONES_ESPECIFICAS_VEHICULO }
    case "suministro_instalacion":
      return { titulo: "Obligaciones del contratista (plantilla de suministro e instalación)", obligaciones: OBLIGACIONES_CONTRATISTA_SUMINISTRO }
    case "arrendamiento":
      return { titulo: "Obligaciones del arrendador (plantilla de arrendamiento)", obligaciones: OBLIGACIONES_ARRENDADOR }
    // Prestación de servicios: la plantilla deja las específicas en blanco.
    case "prestacion_servicios":
      return { titulo: "Obligaciones específicas (plantilla de prestación de servicios)", obligaciones: [] }
    default:
      return null
  }
}
