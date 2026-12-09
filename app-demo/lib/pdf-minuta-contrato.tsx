import path from "path"
import type { ReactElement } from "react"
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer"
import { buscarClausulasMinuta, clausulasParaEditor } from "@/components/minuta-clausulas-pdf"
import type { ClausulasParaEditor } from "@/lib/minuta-clausulas"
import type { FirmaDocumento } from "@/lib/firmas"
import { limpiarMinuta, mezclarMinuta, minutaVacia, nombreArchivoMinuta } from "@/lib/minuta-mano-obra"
import { MinutaManoObraPDF } from "@/components/minuta-mano-obra-pdf"
import {
  limpiarMinutaArrendamiento,
  mezclarMinutaArrendamiento,
  minutaArrendamientoVacia,
  nombreArchivoMinutaArrendamiento,
} from "@/lib/minuta-arrendamiento"
import { MinutaArrendamientoPDF } from "@/components/minuta-arrendamiento-pdf"
import { limpiarMinutaSuministro, mezclarMinutaSuministro, minutaSuministroVacia, nombreArchivoMinutaSuministro } from "@/lib/minuta-suministro"
import { MinutaSuministroPDF } from "@/components/minuta-suministro-pdf"
import { limpiarMinutaVehiculo, mezclarMinutaVehiculo, minutaVehiculoVacia, nombreArchivoMinutaVehiculo } from "@/lib/minuta-vehiculo"
import { MinutaVehiculoPDF } from "@/components/minuta-vehiculo-pdf"
import { limpiarMinutaServicios, mezclarMinutaServicios, minutaServiciosVacia, nombreArchivoMinutaServicios } from "@/lib/minuta-servicios"
import { MinutaServiciosPDF } from "@/components/minuta-servicios-pdf"
import { esMinutaManoObra04, limpiarMinutaObra, mezclarMinutaObra, minutaObraVacia, nombreArchivoMinutaObra } from "@/lib/minuta-obra"
import { MinutaObraPDF } from "@/components/minuta-obra-pdf"

// ---------------------------------------------------------------------------
// PDF de la minuta de un contrato según su tipo, con los datos de la minuta
// (lo de pantalla o lo guardado). Lo usan la ruta de Pre-aprobación / Aprobación
// de contratos y la de ver el contrato desde Solicitud de otrosí. null = el tipo
// no tiene plantilla. El tipo sale siempre de la base, no del navegador.
// ---------------------------------------------------------------------------

export const LOGO_CONYCA_PATH = path.join(process.cwd(), "public", "logo-conyca.png")

// El documento (sin dibujar) de la minuta según el tipo. null = sin plantilla.
function documentoMinuta(
  tipo: string,
  numero: string,
  datos: unknown,
  foco?: string,
  firmaContratante?: FirmaDocumento | null
): { doc: ReactElement<DocumentProps>; archivo: string } | null {
  // Mano de obra con la plantilla nueva (versión 04): mismo PDF que obra, con
  // su variante. Sin `variante` es una minuta de la plantilla anterior.
  if ((tipo === "obra" || tipo === "mano_obra") && (tipo === "obra" || esMinutaManoObra04(datos))) {
    const minuta = limpiarMinutaObra(mezclarMinutaObra(minutaObraVacia(), datos))
    // El tipo del contrato manda (de la base, no del navegador).
    minuta.variante = tipo === "mano_obra" ? "mano_obra" : "obra"
    return { doc: MinutaObraPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinutaObra(numero, minuta.contratistaNombre, minuta.variante) }
  } else if (tipo === "mano_obra") {
    const minuta = limpiarMinuta(mezclarMinuta(minutaVacia(), datos))
    return { doc: MinutaManoObraPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinuta(numero, minuta.contratistaNombre) }
  } else if (tipo === "arrendamiento") {
    const minuta = limpiarMinutaArrendamiento(mezclarMinutaArrendamiento(minutaArrendamientoVacia(), datos))
    return { doc: MinutaArrendamientoPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinutaArrendamiento(numero, minuta.arrendadorNombre) }
  } else if (tipo === "suministro_instalacion") {
    const minuta = limpiarMinutaSuministro(mezclarMinutaSuministro(minutaSuministroVacia(), datos))
    return { doc: MinutaSuministroPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinutaSuministro(numero, minuta.contratistaNombre) }
  } else if (tipo === "alquiler_vehiculo") {
    const minuta = limpiarMinutaVehiculo(mezclarMinutaVehiculo(minutaVehiculoVacia(), datos))
    return { doc: MinutaVehiculoPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinutaVehiculo(numero, minuta.contratistaNombre) }
  } else if (tipo === "prestacion_servicios") {
    const minuta = limpiarMinutaServicios(mezclarMinutaServicios(minutaServiciosVacia(), datos))
    return { doc: MinutaServiciosPDF({ minuta, numero, logo: LOGO_CONYCA_PATH, foco, firmaContratante }), archivo: nombreArchivoMinutaServicios(numero, minuta.contratistaNombre) }
  }
  return null
}

export async function pdfMinutaContrato(
  tipo: string,
  numero: string, // código del contrato (CJ-001-0001)
  datos: unknown,
  foco?: string,
  // Firma del representante legal de la empresa (minuta aprobada).
  firmaContratante?: FirmaDocumento | null
): Promise<{ buffer: Buffer; archivo: string } | null> {
  const d = documentoMinuta(tipo, numero, datos, foco, firmaContratante)
  if (!d) return null
  return { buffer: await renderToBuffer(d.doc), archivo: d.archivo }
}

// Las cláusulas de la plantilla con su texto (y el valor de cada dato), para
// el editor de cláusulas de Jurídica (lib/minuta-clausulas.ts).
export function clausulasMinutaContrato(tipo: string, datos: unknown): ClausulasParaEditor | null {
  const d = documentoMinuta(tipo, "", datos)
  const hijos = d ? buscarClausulasMinuta(d.doc) : null
  return hijos ? clausulasParaEditor(hijos) : null
}
