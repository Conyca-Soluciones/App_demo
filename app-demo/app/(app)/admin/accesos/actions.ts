"use server"

import { createClient } from "@/lib/supabase/server"
import { requerirAdmin } from "@/lib/permisos"

// ---------------------------------------------------------------------------
// Usuarios y accesos (solo Administrador): rol general de cada usuario y a
// qué proyectos accede (uno, varios o todos). Las reglas de seguridad (nadie
// se quita su propio Administrador, siempre queda al menos uno) viven en las
// funciones SQL asignar_rol_usuario / establecer_proyectos_usuario.
// ---------------------------------------------------------------------------

export type UsuarioAcceso = {
  id: string
  nombre: string
  email: string | null
  username: string | null
  rolId: string | null
  todosLosProyectos: boolean
  proyectoIds: string[]
  // Quién revisa sus pagos administrativos antes de Gerencia (20270101008900).
  revisorPagosAdminId: string | null
  // Quién revisa sus requisiciones antes de Compras o Gerencia (20270101010600).
  revisorRequisicionesId: string | null
  // Con qué permisos seguía trabajando si NO tiene rol.
  banderasAnteriores: string[]
}

const ETIQUETAS_BANDERAS: Record<string, string> = {
  es_admin: "Admin",
  rol_compras: "Compras",
  admin_insumos: "Insumos",
  admin_proyectos: "Proyectos",
  admin_mano_obra: "Mano de obra",
  admin_usuarios: "Usuarios",
}

export async function listarUsuariosAcceso(): Promise<UsuarioAcceso[]> {
  await requerirAdmin()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("listar_usuarios_accesos")
  if (error) throw new Error(error.message)

  return ((data ?? []) as any[]).map((u) => ({
    id: u.id,
    nombre: u.nombre,
    email: u.email,
    username: u.username,
    rolId: u.rol_id,
    todosLosProyectos: u.todos_los_proyectos,
    proyectoIds: u.proyecto_ids ?? [],
    revisorPagosAdminId: u.revisor_pagos_admin_id ?? null,
    revisorRequisicionesId: u.revisor_requisiciones_id ?? null,
    banderasAnteriores: Object.entries(u.banderas_anteriores ?? {})
      .filter(([, v]) => v === true)
      .map(([k]) => ETIQUETAS_BANDERAS[k] ?? k),
  }))
}

// rolId null = dejar al usuario sin rol (vuelve a sus permisos anteriores).
export async function asignarRolUsuario(usuarioId: string, rolId: string | null) {
  await requerirAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc("asignar_rol_usuario", {
    p_usuario_id: usuarioId,
    p_rol_id: rolId,
  })
  if (error) throw new Error(error.message)
}

export async function establecerProyectosUsuario(
  usuarioId: string,
  todos: boolean,
  proyectoIds: string[]
) {
  await requerirAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc("establecer_proyectos_usuario", {
    p_usuario_id: usuarioId,
    p_todos: todos,
    p_proyectos: proyectoIds,
  })
  if (error) throw new Error(error.message)
}

// Quién revisa los pagos administrativos (cuadro y nómina) de un usuario antes de
// que lleguen a Gerencia (20270101008900). null = van directo a Gerencia.
export async function fijarRevisorPagosAdmin(usuarioId: string, revisorId: string | null) {
  await requerirAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc("fijar_revisor_pagos_admin", {
    p_usuario: usuarioId,
    p_revisor: revisorId,
  })
  if (error) throw new Error(error.message)
}

// Quién revisa las requisiciones (normales y extraordinarias) de un usuario antes de
// Compras o Gerencia (20270101010600). null = van directo como siempre.
export async function fijarRevisorRequisiciones(usuarioId: string, revisorId: string | null) {
  await requerirAdmin()
  const supabase = await createClient()
  const { error } = await supabase.rpc("fijar_revisor_requisiciones", {
    p_usuario: usuarioId,
    p_revisor: revisorId,
  })
  if (error) throw new Error(error.message)
}
