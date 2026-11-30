import { NextRequest, NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { COOKIE_PROYECTO, DIAS_COOKIE_PROYECTO } from "@/lib/proyecto-actual"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// /presupuestos/ir?presupuesto=<id>&item=<código>: abre el APU de ese ítem
// (avisos de insumo nuevo aprobado o rechazado, lib/notificaciones-rutas.ts).
// Si el presupuesto es de otro proyecto, antes lo deja como proyecto actual
// (misma cookie y misma regla que seleccionarProyecto: solo proyectos que la
// RLS deja ver). Sin acceso, va al presupuesto del proyecto actual.
export async function GET(req: NextRequest) {
  const presupuestoId = req.nextUrl.searchParams.get("presupuesto") ?? ""
  const codigo = req.nextUrl.searchParams.get("item") ?? ""
  const destino = new URL("/presupuestos", req.url)
  if (codigo) {
    destino.searchParams.set("item", codigo)
    destino.searchParams.set("apu", "1")
  }
  const respuesta = NextResponse.redirect(destino, { headers: { "Cache-Control": "no-store" } })
  if (!UUID.test(presupuestoId)) return respuesta

  const supabase = await createClient()
  const { data: presupuesto } = await supabase
    .from("presupuestos")
    .select("proyecto_id")
    .eq("id", presupuestoId)
    .maybeSingle()
  const proyectoId = presupuesto?.proyecto_id as string | null | undefined
  if (!proyectoId) return respuesta
  const { data: proyecto } = await supabase
    .from("proyectos")
    .select("id")
    .eq("id", proyectoId)
    .eq("solo_pagos", false)
    .maybeSingle()
  if (!proyecto) return respuesta

  respuesta.cookies.set(COOKIE_PROYECTO, proyectoId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * DIAS_COOKIE_PROYECTO,
  })
  return respuesta
}
