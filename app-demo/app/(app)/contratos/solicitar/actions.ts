"use server"

import { createClient } from "@/lib/supabase/server"
import { traerTodo } from "@/lib/supabase/traer-todo"
import { obtenerPermisosRol, obtenerUsuarioId, requerirAccion, requerirPestana } from "@/lib/permisos"
import type { AnexoContrato, AnexosDeContrato } from "@/lib/anexos-contrato"
import type { ResultadoAccion } from "@/lib/caja-menor"
import { contratoIdValido, type DocumentoBorradorContrato } from "@/lib/contratos-borrador"
import { MIME_PERMITIDOS, TAMANO_MAXIMO } from "@/lib/contratistas"
import {
  TIPO_CONTRATO_POR_VALOR,
  datosTipoABase,
  validarSolicitud,
  type ItemPresupuestoContrato,
  type TrabajoItemContrato,
  type SolicitudContratoForm,
  type TipoDocumentoContrato,
} from "@/lib/contratos"
import {
  SELECT_FILA_CONTRATO,
  cargarDetalleContrato,
  mapFilaContrato,
  type SolicitudContratoDetalle,
  type SolicitudContratoFila,
} from "@/lib/contratos-db"

// Ver el detalle de una solicitud: quien la pide (Solicitud de contratos),
// quien la revisa (Pre-aprobación), Gerencia (Aprobación de minutas) o
// Gerencia desde Control del proyecto. La base además limita por proyecto.
async function requerirVerContratos() {
  const permisos = await obtenerPermisosRol()
  const ok =
    permisos &&
    (permisos.esAdministrador ||
      ["contratos.solicitar", "contratos.preaprobacion", "contratos.contratos", "contratos.aprobar_minutas", "admin.visualizacion"].some((t) => permisos.pestanas.includes(t)))
  if (!ok) throw new Error("No tienes permiso para ver contratos.")
}

// Solicitudes del proyecto actual (la base filtra además por acceso al proyecto).
export async function listarSolicitudesContrato(proyectoId: string): Promise<SolicitudContratoFila[]> {
  await requerirPestana("contratos.solicitar")
  const supabase = await createClient()
  const filas = await traerTodo<any>((desde, hasta) =>
    supabase
      .from("contratos")
      .select(SELECT_FILA_CONTRATO)
      .eq("proyecto_id", proyectoId)
      .eq("clase", "grupo") // los generales van en Contratos generales
      .order("numero", { ascending: false })
      .range(desde, hasta)
  )
  return filas.map(mapFilaContrato)
}

export async function obtenerSolicitudContrato(id: string): Promise<SolicitudContratoDetalle> {
  await requerirVerContratos()
  const supabase = await createClient()
  return cargarDetalleContrato(supabase, id)
}

export type DocumentoContratoSubido = {
  tipo: TipoDocumentoContrato
  ruta: string
  nombreArchivo: string
  tamano: number
  mime: string
}

// Los archivos ya los subió el navegador a `contratos/<id>/...`. Aquí se
// valida todo otra vez y la base guarda la solicitud en una sola transacción
// (crear_solicitud_contrato / reenviar_solicitud_contrato), en estado
// 'pre_aprobacion'. Devuelve el número.
async function guardarSolicitud(
  modo: "crear" | "reenviar",
  id: string,
  proyectoId: string,
  form: SolicitudContratoForm,
  documentos: DocumentoContratoSubido[]
): Promise<string> {
  await requerirAccion("solicitar_contratos")

  const r = validarSolicitud(form)
  if (!r.ok) throw new Error(Object.values(r.errores)[0] ?? "Revisa los datos de la solicitud.")
  const d = r.datos

  const tipo = TIPO_CONTRATO_POR_VALOR.get(d.tipo)!
  const subidos = new Set(documentos.map((x) => x.tipo))
  const faltan = tipo.documentos.filter((x) => x.obligatorio && !subidos.has(x.tipo))
  if (faltan.length > 0) throw new Error(`Faltan documentos: ${faltan.map((x) => x.titulo).join(", ")}.`)
  for (const doc of documentos) {
    if (!doc.ruta.startsWith(`${id}/`)) throw new Error("La ruta de un documento no corresponde a esta solicitud.")
    if (!MIME_PERMITIDOS.includes(doc.mime) || doc.tamano <= 0 || doc.tamano > TAMANO_MAXIMO) {
      throw new Error(`El archivo "${doc.nombreArchivo}" no es válido (solo PDF, JPG o PNG de hasta 10 MB).`)
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc(modo === "crear" ? "crear_solicitud_contrato" : "reenviar_solicitud_contrato", {
    p_id: id,
    p_datos: {
      proyecto_id: proyectoId,
      contratista_id: d.contratistaId,
      tipo: d.tipo,
      objeto: d.objeto,
      valor: d.valor,
      anexo_tipo: d.anexoTipo,
      valor_mensual: d.valorMensual ?? "",
      tiene_anticipo: d.tieneAnticipo,
      requiere_poliza: d.requierePoliza,
      anticipo_porcentaje: d.anticipoPorcentaje ?? "",
      forma_pago: d.formaPago,
      metodo_pago: d.metodoPago,
      pago_observaciones: d.pagoObservaciones ?? "",
      pse_titular_distinto: d.pseTitularNombre !== null,
      pse_titular_nombre: d.pseTitularNombre ?? "",
      titular: d.titular,
      plazo_tipo: d.plazoTipo,
      fecha_inicio: d.fechaInicio ?? "",
      fecha_fin: d.fechaFin ?? "",
      duracion_cantidad: d.duracionCantidad ?? "",
      duracion_unidad: d.duracionUnidad ?? "",
      correo_notificacion: d.correoNotificacion,
      observaciones: d.observaciones ?? "",
      domicilio_departamento: d.departamentoDomicilio,
      datos_tipo: datosTipoABase(d.tipo, d.datosTipo),
      // Actividades que se pasan del presupuesto: la base decide si hace
      // falta y entonces la exige (20270101004200).
      sobre_tope_justificacion: d.sobreTopeJustificacion ?? "",
      // Obra con la mano de obra en otro contrato: cuenta como materiales (20270101011300).
      mano_obra_aparte: d.manoObraAparte,
      // Lista de ítems de un suministro a valor global (20270101006700).
      ...(d.itemsGlobales.length > 0
        ? {
            items_globales: d.itemsGlobales.map((i) => ({
              descripcion: i.descripcion,
              unidad: i.unidad ?? "",
              cantidad: i.cantidad ?? "",
              valor_unitario: i.valorUnitario ?? "",
            })),
          }
        : {}),
    },
    p_obligaciones: d.obligaciones,
    p_entregables: d.entregables,
    p_items: d.items.map((i) => ({
      presupuesto_item_id: i.presupuestoItemId,
      cantidad: i.cantidad,
      valor_unitario: i.valorUnitario,
      mano_obra_categoria_id: i.manoObraCategoriaId ?? null,
    })),
    p_documentos: documentos.map((x) => ({
      tipo: x.tipo,
      ruta: x.ruta,
      nombre_archivo: x.nombreArchivo,
      tamano: x.tamano,
      mime: x.mime,
    })),
  })
  if (error) throw new Error(error.message)
  // Código del contrato (CJ-001-0001, 20261230000000) para el aviso.
  const { data: fila } = await supabase.from("contratos").select("codigo").eq("id", id).maybeSingle()
  return (fila as { codigo?: string } | null)?.codigo ?? `N° ${Number(data)}`
}

export async function crearSolicitudContrato(
  id: string,
  proyectoId: string,
  form: SolicitudContratoForm,
  documentos: DocumentoContratoSubido[]
): Promise<string> {
  return guardarSolicitud("crear", id, proyectoId, form, documentos)
}

// Corrige una solicitud DEVUELTA y la vuelve a mandar a pre-aprobación (mismo
// número). Reemplaza sus líneas y documentos.
export async function reenviarSolicitudContrato(
  id: string,
  proyectoId: string,
  form: SolicitudContratoForm,
  documentos: DocumentoContratoSubido[]
): Promise<string> {
  return guardarSolicitud("reenviar", id, proyectoId, form, documentos)
}

// Borrador de la solicitud (20270101010400): uno por persona y proyecto. La RLS
// deja leer y escribir solo el propio. Lo lee el formulario con
// leerBorradorContrato (lib/contratos-borrador.ts). Las que cambian algo
// devuelven ResultadoAccion (en producción Next.js esconde el mensaje de un error lanzado).
export async function obtenerBorradorContrato(
  proyectoId: string
): Promise<{ contratoId: string; datos: unknown; actualizadoAt: string } | null> {
  await requerirAccion("solicitar_contratos")
  const supabase = await createClient()
  const uid = await obtenerUsuarioId()
  const { data, error } = await supabase
    .from("contratos_borradores")
    .select("contrato_id, datos, actualizado_at")
    .eq("usuario_id", uid!)
    .eq("proyecto_id", proyectoId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  // Ya se envió (no se pudo borrar al enviar): sobra.
  const { data: enviado } = await supabase.from("contratos").select("id").eq("id", data.contrato_id).maybeSingle()
  if (enviado) {
    await supabase.from("contratos_borradores").delete().eq("usuario_id", uid!).eq("proyecto_id", proyectoId)
    return null
  }
  return { contratoId: data.contrato_id as string, datos: data.datos, actualizadoAt: data.actualizado_at as string }
}

export async function guardarBorradorContrato(
  proyectoId: string,
  contratoId: string,
  form: SolicitudContratoForm,
  documentos: DocumentoBorradorContrato[]
): Promise<ResultadoAccion<string>> {
  try {
    await requerirAccion("solicitar_contratos")
    if (!contratoIdValido(contratoId)) return { ok: false, error: "El borrador no es válido." }
    if (documentos.some((d) => !d.ruta.startsWith(`${contratoId}/`))) {
      return { ok: false, error: "La ruta de un documento no corresponde a este borrador." }
    }
    const supabase = await createClient()
    const uid = await obtenerUsuarioId()
    const actualizadoAt = new Date().toISOString()
    const { error } = await supabase.from("contratos_borradores").upsert(
      {
        usuario_id: uid!,
        proyecto_id: proyectoId,
        contrato_id: contratoId,
        datos: { form, documentos },
        actualizado_at: actualizadoAt,
      },
      { onConflict: "usuario_id,proyecto_id" }
    )
    if (error) return { ok: false, error: error.message }
    return { ok: true, valor: actualizadoAt }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar el borrador." }
  }
}

export async function descartarBorradorContrato(proyectoId: string): Promise<ResultadoAccion<null>> {
  try {
    await requerirAccion("solicitar_contratos")
    const supabase = await createClient()
    const uid = await obtenerUsuarioId()
    const { error } = await supabase
      .from("contratos_borradores")
      .delete()
      .eq("usuario_id", uid!)
      .eq("proyecto_id", proyectoId)
    if (error) return { ok: false, error: error.message }
    return { ok: true, valor: null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo descartar el borrador." }
  }
}

// Ítems del presupuesto vigente del proyecto que se pueden contratar a
// valores unitarios, con lo disponible (vacío si el proyecto no tiene
// presupuesto). Paginado: la API corta en 1000 filas.
export async function listarItemsPresupuestoContrato(proyectoId: string): Promise<ItemPresupuestoContrato[]> {
  await requerirAccion("solicitar_contratos")
  const supabase = await createClient()
  const [filas, pendientes, trabajos] = await Promise.all([
    traerTodo<any>((desde, hasta) =>
      supabase.rpc("items_presupuesto_para_contrato", { p_proyecto_id: proyectoId }).range(desde, hasta)
    ),
    traerTodo<any>((desde, hasta) =>
      supabase.rpc("pendientes_items_contrato", { p_proyecto_id: proyectoId }).range(desde, hasta)
    ),
    // Trabajos de la mano de obra de los ítems divididos (20270101004400).
    traerTodo<any>((desde, hasta) =>
      supabase.rpc("trabajos_items_contrato", { p_proyecto_id: proyectoId }).range(desde, hasta)
    ),
  ])
  const trabajosPorItem = new Map<string, TrabajoItemContrato[]>()
  for (const t of trabajos) {
    const lista = trabajosPorItem.get(t.presupuesto_item_id) ?? []
    lista.push({
      categoriaId: t.mano_obra_categoria_id ?? "",
      nombre: t.nombre,
      valorTope: Number(t.valor_tope ?? 0),
      contratado: Number(t.contratado),
      disponible: Number(t.disponible),
      // Trabajo que espera aprobación (20270101007900): se muestra en gris.
      pendiente: Boolean(t.pendiente),
    })
    trabajosPorItem.set(t.presupuesto_item_id, lista)
  }
  const pendientesPorItem = new Map<string, { pendientes: number; manoObra: boolean; manoObraSinDividir: boolean }>(
    pendientes.map((p) => [
      p.presupuesto_item_id,
      {
        pendientes: Number(p.pendientes),
        manoObra: Boolean(p.mano_obra_pendiente),
        // Sin la columna (base sin 20270101007900) cuenta como antes: toda la mano de obra.
        manoObraSinDividir: p.mano_obra_pendiente_sin_dividir == null ? Boolean(p.mano_obra_pendiente) : Boolean(p.mano_obra_pendiente_sin_dividir),
      },
    ])
  )
  return filas.map((f) => ({
    id: f.presupuesto_item_id,
    codigo: f.codigo,
    descripcion: f.descripcion,
    unidad: f.unidad,
    cantidad: Number(f.cantidad),
    valorUnitario: Number(f.valor_unitario),
    valorManoObra: Number(f.valor_mano_obra ?? 0),
    contratado: Number(f.contratado),
    disponible: Number(f.disponible),
    // Cupo por parte (20270101011200); sin las columnas, todo junto como antes.
    contratadoObra: f.contratado_obra == null ? undefined : Number(f.contratado_obra),
    contratadoManoObra: f.contratado_mano_obra == null ? undefined : Number(f.contratado_mano_obra),
    contratadoMateriales: f.contratado_materiales == null ? undefined : Number(f.contratado_materiales),
    pendientes: pendientesPorItem.get(f.presupuesto_item_id)?.pendientes ?? 0,
    manoObraPendiente: pendientesPorItem.get(f.presupuesto_item_id)?.manoObra ?? false,
    manoObraPendienteSinDividir: pendientesPorItem.get(f.presupuesto_item_id)?.manoObraSinDividir ?? false,
    modalidad: f.modalidad ?? null,
    trabajos: trabajosPorItem.get(f.presupuesto_item_id),
  }))
}

// Enlace temporal (2 minutos) para ver un documento del contrato. Solo con una
// pestaña de Contratos: Visualización ve los datos del contrato pero no sus
// documentos (S1, 20261115100000; la base lo exige también).
export async function enlaceDocumentoContrato(documentoId: string): Promise<string> {
  const permisos = await obtenerPermisosRol()
  const ok =
    permisos &&
    (permisos.esAdministrador ||
      ["contratos.solicitar", "contratos.preaprobacion", "contratos.contratos", "contratos.aprobar_minutas"].some((t) =>
        permisos.pestanas.includes(t)
      ))
  if (!ok) throw new Error("No tienes permiso para ver documentos de contratos.")
  const supabase = await createClient()
  const { data: doc, error } = await supabase.from("contrato_documentos").select("ruta").eq("id", documentoId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!doc) throw new Error("El documento no existe o no tienes acceso.")
  const { data, error: errorUrl } = await supabase.storage.from("contratos").createSignedUrl(doc.ruta, 120)
  if (errorUrl || !data) throw new Error(errorUrl?.message ?? "No se pudo abrir el documento.")
  return data.signedUrl
}

// ---------------------------------------------------------------------------
// Anexos adicionales del contrato (20270101009000). Los ve quien ve los documentos
// del contrato; los agrega quien pide contratos o Jurídica (aprobar_contratos) y los
// quita quien los subió (la base lo revisa todo otra vez).
// ---------------------------------------------------------------------------

export async function listarAnexosContrato(contratoId: string): Promise<AnexosDeContrato> {
  const permisos = await obtenerPermisosRol()
  const verDocumentos =
    permisos &&
    (permisos.esAdministrador ||
      ["contratos.solicitar", "contratos.preaprobacion", "contratos.contratos", "contratos.aprobar_minutas"].some((t) =>
        permisos.pestanas.includes(t)
      ))
  if (!verDocumentos) return { anexos: [], puedeAgregar: false, puedeQuitar: false }
  const supabase = await createClient()
  const [uid, anexos, contrato] = await Promise.all([
    obtenerUsuarioId(),
    supabase
      .from("contrato_anexos")
      .select("id, nombre_archivo, descripcion, mime, tamano, subido_por, created_at, subidor:perfiles!contrato_anexos_subido_por_fkey(nombre)")
      .eq("contrato_id", contratoId)
      .order("created_at", { ascending: true }),
    supabase.from("contratos").select("estado, minuta_estado, liquidado_at").eq("id", contratoId).maybeSingle(),
  ])
  // Sin la migración todavía, el detalle se sigue viendo (sin anexos).
  if (anexos.error || contrato.error || !contrato.data) return { anexos: [], puedeAgregar: false, puedeQuitar: false }
  const c = contrato.data as { estado: string; minuta_estado: string | null; liquidado_at: string | null }
  const conAccion = Boolean(
    permisos!.esAdministrador || permisos!.acciones.includes("solicitar_contratos") || permisos!.acciones.includes("aprobar_contratos")
  )
  const abierto = c.estado !== "rechazada" && !c.liquidado_at
  return {
    anexos: ((anexos.data ?? []) as any[]).map(
      (a): AnexoContrato => ({
        id: a.id,
        nombreArchivo: a.nombre_archivo,
        descripcion: a.descripcion,
        mime: a.mime,
        tamano: a.tamano != null ? Number(a.tamano) : null,
        subidoPorNombre: a.subidor?.nombre ?? null,
        esMio: Boolean(uid) && a.subido_por === uid,
        creadoEn: a.created_at,
      })
    ),
    puedeAgregar: conAccion && abierto,
    puedeQuitar: conAccion && abierto && !(c.estado === "aprobada" && c.minuta_estado === "aprobada"),
  }
}

export async function agregarAnexoContrato(
  contratoId: string,
  anexo: { ruta: string; nombreArchivo: string; mime: string; tamano: number; descripcion: string }
): Promise<void> {
  const supabase = await createClient()
  const { error } = await supabase.rpc("agregar_anexo_contrato", {
    p_contrato: contratoId,
    p_anexo: {
      ruta: anexo.ruta,
      nombre_archivo: anexo.nombreArchivo,
      mime: anexo.mime,
      tamano: anexo.tamano,
      descripcion: anexo.descripcion,
    },
  })
  if (error) throw new Error(error.message)
}

export async function eliminarAnexoContrato(anexoId: string): Promise<void> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("eliminar_anexo_contrato", { p_anexo: anexoId })
  if (error) throw new Error(error.message)
  const ruta = data as string | null
  if (ruta) {
    const { error: e } = await supabase.storage.from("contratos").remove([ruta])
    if (e) console.error("No se pudo borrar el archivo del anexo:", e.message)
  }
}

// Enlace de 2 minutos (la RLS de contrato_anexos y la política del bucket deciden).
export async function enlaceAnexoContrato(anexoId: string): Promise<string> {
  const supabase = await createClient()
  const { data: a, error } = await supabase.from("contrato_anexos").select("ruta").eq("id", anexoId).maybeSingle()
  if (error || !a) throw new Error("El anexo no existe o no tienes acceso.")
  const { data, error: e } = await supabase.storage.from("contratos").createSignedUrl(a.ruta as string, 120)
  if (e || !data) throw new Error("No se pudo abrir el anexo.")
  return data.signedUrl
}
