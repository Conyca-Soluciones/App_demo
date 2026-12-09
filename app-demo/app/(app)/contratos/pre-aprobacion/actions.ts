"use server"

import { createClient } from "@/lib/supabase/server"
import { traerTodo } from "@/lib/supabase/traer-todo"
import { requerirAccion, requerirAlgunaPestana, requerirPestana } from "@/lib/permisos"
import { SELECT_FILA_CONTRATO, cargarDetalleContrato, mapFilaContrato, type SolicitudContratoFila } from "@/lib/contratos-db"
import { hoyColombia } from "@/lib/fechas"
import { conBaseSolicitud, seguirSolicitud } from "@/lib/minuta-base"
import type { ClausulasParaEditor } from "@/lib/minuta-clausulas"
import { clausulasMinutaContrato } from "@/lib/pdf-minuta-contrato"
import { limpiarMinuta, mezclarMinuta, minutaPorDefecto, type DatosExtraMinuta, type MinutaManoObra } from "@/lib/minuta-mano-obra"
import { mapRepresentante, principalActivo, type RepresentanteLegal } from "@/lib/representantes"
import {
  limpiarMinutaArrendamiento,
  mezclarMinutaArrendamiento,
  minutaArrendamientoPorDefecto,
  minutaArrendamientoVacia,
  type MinutaArrendamiento,
} from "@/lib/minuta-arrendamiento"
import {
  limpiarMinutaSuministro,
  mezclarMinutaSuministro,
  minutaSuministroPorDefecto,
  minutaSuministroVacia,
  type MinutaSuministro,
} from "@/lib/minuta-suministro"
import {
  limpiarMinutaVehiculo,
  mezclarMinutaVehiculo,
  minutaVehiculoPorDefecto,
  minutaVehiculoVacia,
  type MinutaVehiculo,
} from "@/lib/minuta-vehiculo"
import {
  limpiarMinutaServicios,
  mezclarMinutaServicios,
  minutaServiciosPorDefecto,
  minutaServiciosVacia,
  type MinutaServicios,
} from "@/lib/minuta-servicios"
import {
  esMinutaManoObra04,
  limpiarMinutaObra,
  mezclarMinutaObra,
  minutaObraPorDefecto,
  minutaObraVacia,
  usaPlantillaManoObra04,
  type MinutaObra,
} from "@/lib/minuta-obra"

// ---------------------------------------------------------------------------
// Pre-aprobación de contratos: Jurídica revisa las solicitudes de TODOS los
// proyectos que puede ver (no solo el proyecto actual), y las aprueba,
// devuelve o rechaza. La base valida permiso, proyecto y estado
// (resolver_solicitud_contrato, 20261014000000_preaprobacion_contratos.sql).
// ---------------------------------------------------------------------------

// Grupos del filtro de Estado (juntan la solicitud y la minuta, ver
// etapaContrato en lib/contratos.ts). Sin grupo = todas.
export type GrupoPreaprobacion = "por_revisar" | "devueltas" | "en_subgerencia" | "aprobados" | "rechazadas"

export type FiltrosPreaprobacion = {
  grupo?: GrupoPreaprobacion
  proyectoId?: string
}

export async function listarSolicitudesPreaprobacion(filtros: FiltrosPreaprobacion): Promise<SolicitudContratoFila[]> {
  await requerirPestana("contratos.preaprobacion")
  const supabase = await createClient()
  const filas = await traerTodo<any>((desde, hasta) => {
    let q = supabase.from("contratos").select(SELECT_FILA_CONTRATO)
    switch (filtros.grupo) {
      case "por_revisar": // por revisar, o pre-aprobada que nunca se envió a Gerencia
        q = q.or("estado.eq.pre_aprobacion,and(estado.eq.aprobada,minuta_estado.is.null)")
        break
      case "devueltas": // al director, o la minuta por Gerencia
        q = q.or("estado.eq.devuelta,and(estado.eq.aprobada,minuta_estado.eq.devuelta)")
        break
      case "en_subgerencia": // la minuta, o una solicitud sobre el tope por autorizar (20270101004200)
        q = q.or("estado.eq.por_autorizar,and(estado.eq.aprobada,minuta_estado.eq.en_revision)")
        break
      case "aprobados":
        q = q.eq("estado", "aprobada").eq("minuta_estado", "aprobada")
        break
      case "rechazadas":
        q = q.eq("estado", "rechazada")
        break
    }
    if (filtros.proyectoId) q = q.eq("proyecto_id", filtros.proyectoId)
    // Las que esperan revisión: primero las más antiguas (orden de llegada).
    return q
      .order("enviado_at", { ascending: filtros.grupo === "por_revisar" })
      .order("id", { ascending: true })
      .range(desde, hasta)
  })
  return filas.map(mapFilaContrato)
}

export type AccionPreaprobacion = "aprobar" | "devolver" | "rechazar"

export async function resolverSolicitudContrato(id: string, accion: AccionPreaprobacion, motivo?: string): Promise<void> {
  await requerirAccion("aprobar_contratos")
  if ((accion === "devolver" || accion === "rechazar") && !motivo?.trim()) {
    throw new Error("Escribe el motivo.")
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc("resolver_solicitud_contrato", {
    p_id: id,
    p_accion: accion,
    p_motivo: motivo?.trim() || null,
  })
  if (error) throw new Error(error.message)
}

// ---------------------------------------------------------------- minuta
// La minuta se arma con los datos de la solicitud (minutaPorDefecto) y encima
// lo que Jurídica ya guardó (contratos.minuta_datos,
// 20261015000000_minuta_contratos.sql).

export type MinutaContrato = {
  minuta: MinutaManoObra
  porDefecto: MinutaManoObra // solo con los datos de la solicitud (para "Restablecer")
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

export type MinutaContratoArrendamiento = {
  minuta: MinutaArrendamiento
  porDefecto: MinutaArrendamiento
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

export type MinutaContratoSuministro = {
  minuta: MinutaSuministro
  porDefecto: MinutaSuministro
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

export type MinutaContratoVehiculo = {
  minuta: MinutaVehiculo
  porDefecto: MinutaVehiculo
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

export type MinutaContratoServicios = {
  minuta: MinutaServicios
  porDefecto: MinutaServicios
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

export type MinutaContratoObra = {
  minuta: MinutaObra
  porDefecto: MinutaObra
  guardadaAt: string | null
  guardadaPorNombre: string | null
  representantes: RepresentanteLegal[] // de la empresa del proyecto (selector de la minuta)
  // Datos que la solicitud cambió después de guardar la minuta pero Jurídica
  // había editado a mano (lib/minuta-base.ts): no se actualizaron solos.
  cambiosSolicitud: string[]
}

// El principal activo de la empresa, para prellenar la minuta.
function principalParaMinuta(reps: RepresentanteLegal[]): DatosExtraMinuta["empresaRepresentante"] {
  const p = principalActivo(reps)
  return p ? { nombre: p.nombre, documento: p.numeroDocumento, expedidaEn: p.expedidaEn } : null
}

// Lo que necesita cualquier minuta: la solicitud, los datos del contratista y
// el proyecto que no vienen en el detalle, y lo que Jurídica ya guardó.
// También la lee Gerencia (Aprobación de minutas, solo lectura).
async function cargarBaseMinuta(id: string) {
  await requerirAlgunaPestana(["contratos.preaprobacion", "contratos.aprobar_minutas"])
  const supabase = await createClient()
  const [detalle, extra, guardada, representantes] = await Promise.all([
    cargarDetalleContrato(supabase, id),
    supabase
      .from("contratos")
      .select(`
        proyecto:proyectos!contratos_proyecto_id_fkey(ciudad, empresa:empresas(nit, razon_social)),
        contratista:contratistas!contratos_contratista_id_fkey(
          tipo_documento, numero_documento, digito_verificacion, representante_nombre, representante_tipo_documento,
          representante_numero_documento, cedula_expedida_en, ciudad
        )
      `)
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("contratos")
      .select("minuta_datos, minuta_actualizada_at, editor:perfiles!contratos_minuta_actualizada_por_fkey(nombre)")
      .eq("id", id)
      .maybeSingle(),
    // Representantes legales de la empresa (20261201000000; sin la migración
    // la minuta sale como antes).
    supabase.rpc("representantes_de_contrato", { p_contrato_id: id }),
  ])
  if (extra.error) throw new Error(extra.error.message)
  const reps: RepresentanteLegal[] = (Array.isArray(representantes.data) ? representantes.data : []).map(mapRepresentante)
  if (guardada.error) throw new Error(guardada.error.message)

  const x = extra.data as any
  const c = x?.contratista
  const datosExtra: DatosExtraMinuta = {
    proyectoCiudad: x?.proyecto?.ciudad ?? null,
    empresaNombre: x?.proyecto?.empresa?.razon_social ?? null,
    empresaNit: x?.proyecto?.empresa?.nit ?? null,
    contratistaTipoDocumento: c?.tipo_documento ?? null,
    contratistaNumeroDocumento: c?.numero_documento ?? null,
    contratistaDv: c?.digito_verificacion ?? null,
    contratistaRepresentante: c?.representante_nombre ?? null,
    contratistaRepresentanteDocumento: c?.representante_numero_documento ?? null,
    contratistaRepresentanteTipoDocumento: c?.representante_tipo_documento ?? null,
    contratistaCedulaExpedida: c?.cedula_expedida_en ?? null,
    contratistaCiudad: c?.ciudad ?? null,
    empresaRepresentante: principalParaMinuta(reps),
  }
  const g = guardada.data as any
  return {
    detalle,
    datosExtra,
    guardadaDatos: g?.minuta_datos as unknown,
    guardadaAt: (g?.minuta_actualizada_at ?? null) as string | null,
    guardadaPorNombre: (g?.editor?.nombre ?? null) as string | null,
    representantes: reps,
  }
}

// Cómo llenaba la solicitud la minuta al guardarla: se guarda aparte para que,
// si después cambia la solicitud, los datos que Jurídica no tocó se
// actualicen solos (lib/minuta-base.ts).
async function baseSolicitud<T>(id: string, armar: (b: Awaited<ReturnType<typeof cargarBaseMinuta>>) => T): Promise<T> {
  return armar(await cargarBaseMinuta(id))
}

export async function obtenerMinutaContrato(id: string): Promise<MinutaContrato> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  const sigue = seguirSolicitud(base.guardadaDatos, defecto)
  return {
    minuta: mezclarMinuta(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaContrato(id: string, minuta: MinutaManoObra): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const base = await baseSolicitud(id, (b) => limpiarMinuta(minutaPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(limpiarMinuta(minuta), base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- minuta de arrendamiento
// Misma columna (contratos.minuta_datos) y misma función de la base; cambia la
// plantilla (lib/minuta-arrendamiento.ts).

export async function obtenerMinutaArrendamiento(id: string): Promise<MinutaContratoArrendamiento> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaArrendamientoPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  const sigue = seguirSolicitud(base.guardadaDatos, defecto)
  return {
    minuta: mezclarMinutaArrendamiento(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaArrendamiento(id: string, minuta: MinutaArrendamiento): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const datos = limpiarMinutaArrendamiento(mezclarMinutaArrendamiento(minutaArrendamientoVacia(), minuta))
  const base = await baseSolicitud(id, (b) => limpiarMinutaArrendamiento(minutaArrendamientoPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(datos, base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- minuta de suministro
// Solicitudes de "Suministro e instalación" (plantilla lib/minuta-suministro.ts).

export async function obtenerMinutaSuministro(id: string): Promise<MinutaContratoSuministro> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaSuministroPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  const sigue = seguirSolicitud(base.guardadaDatos, defecto)
  return {
    minuta: mezclarMinutaSuministro(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaSuministro(id: string, minuta: MinutaSuministro): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const datos = limpiarMinutaSuministro(mezclarMinutaSuministro(minutaSuministroVacia(), minuta))
  const base = await baseSolicitud(id, (b) => limpiarMinutaSuministro(minutaSuministroPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(datos, base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- minuta de alquiler de vehículo
// Solicitudes de "Alquiler de vehículo" (plantilla lib/minuta-vehiculo.ts).

export async function obtenerMinutaVehiculo(id: string): Promise<MinutaContratoVehiculo> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaVehiculoPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  const sigue = seguirSolicitud(base.guardadaDatos, defecto)
  return {
    minuta: mezclarMinutaVehiculo(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaVehiculo(id: string, minuta: MinutaVehiculo): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const datos = limpiarMinutaVehiculo(mezclarMinutaVehiculo(minutaVehiculoVacia(), minuta))
  const base = await baseSolicitud(id, (b) => limpiarMinutaVehiculo(minutaVehiculoPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(datos, base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- minuta de prestación de servicios
// Solicitudes de "Prestación de servicios" (plantilla lib/minuta-servicios.ts).

export async function obtenerMinutaServicios(id: string): Promise<MinutaContratoServicios> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaServiciosPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  const sigue = seguirSolicitud(base.guardadaDatos, defecto)
  return {
    minuta: mezclarMinutaServicios(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaServicios(id: string, minuta: MinutaServicios): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const datos = limpiarMinutaServicios(mezclarMinutaServicios(minutaServiciosVacia(), minuta))
  const base = await baseSolicitud(id, (b) => limpiarMinutaServicios(minutaServiciosPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(datos, base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- minuta de obra
// Solicitudes de "Obra" (plantilla de obra a todo costo, lib/minuta-obra.ts) y
// de "Mano de obra" con la plantilla nueva (versión 04, misma estructura).

export async function obtenerMinutaObra(id: string): Promise<MinutaContratoObra> {
  const base = await cargarBaseMinuta(id)
  const defecto = minutaObraPorDefecto(base.detalle, base.datosExtra, hoyColombia())
  // Mano de obra con algo guardado en la plantilla vieja: no sirve para la
  // nueva (otros campos, otro texto), se arranca de la solicitud.
  const guardada = base.detalle.tipo === "mano_obra" && !esMinutaManoObra04(base.guardadaDatos) ? null : base.guardadaDatos
  const sigue = seguirSolicitud(guardada, defecto)
  return {
    minuta: mezclarMinutaObra(defecto, sigue.guardada),
    porDefecto: defecto,
    guardadaAt: base.guardadaAt,
    guardadaPorNombre: base.guardadaPorNombre,
    representantes: base.representantes,
    cambiosSolicitud: sigue.conflictos,
  }
}

export async function guardarMinutaObra(id: string, minuta: MinutaObra): Promise<{ guardadaAt: string }> {
  await requerirAccion("aprobar_contratos")
  const supabase = await createClient()
  const datos = limpiarMinutaObra(mezclarMinutaObra(minutaObraVacia(), minuta))
  const base = await baseSolicitud(id, (b) => limpiarMinutaObra(minutaObraPorDefecto(b.detalle, b.datosExtra, hoyColombia())))
  const { error } = await supabase.rpc("guardar_minuta_contrato", { p_id: id, p_datos: conBaseSolicitud(datos, base) })
  if (error) throw new Error(error.message)
  return { guardadaAt: new Date().toISOString() }
}

// ---------------------------------------------------------------- cláusulas
// Las cláusulas de la plantilla con su texto, para que Jurídica las vea y las
// edite (lib/minuta-clausulas.ts). Salen del PDF de la minuta que está en
// pantalla (`minuta`): algunas cambian según los datos (con o sin anticipo...).
// El tipo de contrato sale de la base.
export async function obtenerClausulasMinuta(id: string, minuta: unknown): Promise<ClausulasParaEditor> {
  await requerirAlgunaPestana(["contratos.preaprobacion", "contratos.aprobar_minutas"])
  const supabase = await createClient()
  const { data, error } = await supabase.from("contratos").select("tipo, clase").eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("La solicitud no existe o no tienes acceso.")
  const r = data.clase === "general" ? null : clausulasMinutaContrato(data.tipo, minuta)
  if (!r) throw new Error("Este contrato no tiene cláusulas para editar.")
  return r
}

// Mano de obra: ¿plantilla nueva (versión 04) o la anterior? La anterior solo
// para minutas ya enviadas o aprobadas con ella (usaPlantillaManoObra04).
async function plantillaManoObra04(id: string): Promise<boolean> {
  const supabase = await createClient()
  const { data, error } = await supabase.from("contratos").select("minuta_estado, minuta_datos").eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error("La solicitud no existe o no tienes acceso.")
  return usaPlantillaManoObra04(data.minuta_estado, data.minuta_datos)
}

export async function plantillaMinutaManoObra(id: string): Promise<"04" | "anterior"> {
  await requerirAlgunaPestana(["contratos.preaprobacion", "contratos.aprobar_minutas"])
  return (await plantillaManoObra04(id)) ? "04" : "anterior"
}

// ---------------------------------------------------------------- enviar a Gerencia
// Se envía la minuta GUARDADA, completa (lo calculado de la solicitud + lo
// editado), para que Gerencia apruebe exactamente eso aunque después
// cambien los datos del contratista o del proyecto. La base la guarda y la
// pasa a revisión en una transacción (enviar_minuta_contrato,
// 20261111000000_aprobacion_minutas.sql).
// Minuta completa de la solicitud, lista para enviar (según su tipo).
// La minuta limpia y, aparte, la base de la solicitud (lib/minuta-base.ts).
function paraEnviar<T extends object>(r: { minuta: T; porDefecto: T }, limpiar: (m: T) => T) {
  return conBaseSolicitud(limpiar(r.minuta), limpiar(r.porDefecto))
}

async function minutaParaEnviar(id: string): Promise<unknown> {
  const supabase = await createClient()
  const { data: contrato, error } = await supabase.from("contratos").select("tipo, clase").eq("id", id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!contrato) throw new Error("La solicitud no existe o no tienes acceso.")
  // Contrato general: no tiene minuta; su hoja se arma con los datos de la base.
  if (contrato.clase === "general") return { clase: "general" }

  switch (contrato.tipo) {
    case "mano_obra":
      if (await plantillaManoObra04(id)) {
        return paraEnviar(await obtenerMinutaObra(id), (x) => limpiarMinutaObra(mezclarMinutaObra(minutaObraVacia(), x)))
      }
      return paraEnviar(await obtenerMinutaContrato(id), limpiarMinuta)
    case "arrendamiento":
      return paraEnviar(await obtenerMinutaArrendamiento(id), (x) => limpiarMinutaArrendamiento(mezclarMinutaArrendamiento(minutaArrendamientoVacia(), x)))
    case "suministro_instalacion":
      return paraEnviar(await obtenerMinutaSuministro(id), (x) => limpiarMinutaSuministro(mezclarMinutaSuministro(minutaSuministroVacia(), x)))
    case "alquiler_vehiculo":
      return paraEnviar(await obtenerMinutaVehiculo(id), (x) => limpiarMinutaVehiculo(mezclarMinutaVehiculo(minutaVehiculoVacia(), x)))
    case "prestacion_servicios":
      return paraEnviar(await obtenerMinutaServicios(id), (x) => limpiarMinutaServicios(mezclarMinutaServicios(minutaServiciosVacia(), x)))
    case "obra":
      return paraEnviar(await obtenerMinutaObra(id), (x) => limpiarMinutaObra(mezclarMinutaObra(minutaObraVacia(), x)))
    default:
      throw new Error("Este tipo de contrato todavía no tiene plantilla de minuta.")
  }
}

// La minuta tal como está guardada (completa), para verla solo en PDF
// (Aprobación de contratos, Gerencia).
export async function obtenerMinutaParaRevision(id: string): Promise<unknown> {
  await requerirAlgunaPestana(["contratos.preaprobacion", "contratos.aprobar_minutas"])
  return minutaParaEnviar(id)
}

// Enviar otra vez una minuta devuelta (o una pre-aprobada que nunca se envió).
export async function enviarMinutaGerencia(id: string): Promise<void> {
  await requerirAccion("aprobar_contratos")
  const datos = await minutaParaEnviar(id)
  const supabase = await createClient()
  const { error } = await supabase.rpc("enviar_minuta_contrato", { p_id: id, p_datos: datos })
  if (error) throw new Error(error.message)
}

// Pre-aprobar la solicitud y enviar su minuta a Gerencia en un solo paso
// (una transacción: preaprobar_y_enviar_minuta,
// 20261111100000_preaprobar_y_enviar_minuta.sql).
export async function preaprobarYEnviarMinuta(id: string): Promise<void> {
  await requerirAccion("aprobar_contratos")
  const datos = await minutaParaEnviar(id)
  const supabase = await createClient()
  const { error } = await supabase.rpc("preaprobar_y_enviar_minuta", { p_id: id, p_datos: datos })
  if (error) throw new Error(error.message)
}
