"use client"
// app/(app)/almacen/page.tsx
import Link from "next/link"
import { EncabezadoPagina } from "@/components/encabezado-pagina"
import { useEffect, useState } from "react"

import { TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FormularioRequisicion } from "@/components/dialogue-nuevo-pedido"
import {
  SolicitudExtraordinariaDialog,
  TITULO_EXTRAORDINARIA,
  type InicialExtraordinaria,
} from "@/components/solicitud-extraordinaria-dialog"
import { useProyectoActual } from "@/components/proyecto-provider"
import { SinProyecto } from "@/components/sin-proyecto"

import { TarjetaEspera } from "@/components/requisiciones-administrativas-pagina"
import type { ReqAdministrativaEspera } from "@/lib/requisiciones-administrativas"

import { RequisicionesPorRevisar } from "@/components/requisiciones-por-revisar"
import {
  buscarPresupuestoActivo,
  infoRevisionRequisiciones,
  listarMisExtraordinariasEnEspera,
  type InfoRevisionRequisiciones,
} from "./actions"
import type { PresupuestoActivo } from "./types"

export default function Almacen() {
  // El proyecto se elige en /inicio (landing); acá solo se lee.
  const { proyecto: proyectoActual } = useProyectoActual()
  // Revisión antes de Compras o Gerencia (20270101010600): quién revisa lo mío y si
  // yo reviso a alguien (pestaña Por revisar, como en Pagos administrativos).
  const [revision, setRevision] = useState<InfoRevisionRequisiciones>({ miRevisor: null, reviso: false, porRevisar: 0 })
  const [pestana, setPestana] = useState<"nueva" | "revisar">("nueva")
  // ?revisar=<id> (Mis pendientes y la campanita) abre esa requisición en Por revisar.
  const [abrirId, setAbrirId] = useState<string | null>(null)

  function cargarRevision(abrirDelEnlace = false) {
    infoRevisionRequisiciones()
      .then((i: InfoRevisionRequisiciones) => {
        setRevision(i)
        if (!abrirDelEnlace) return
        const id = new URLSearchParams(window.location.search).get("revisar")
        if (id && i.reviso) {
          setAbrirId(id)
          setPestana("revisar")
        }
      })
      .catch((e: unknown) => console.error("No se pudo leer la revisión de requisiciones", e))
  }

  useEffect(() => {
    cargarRevision(true)
  }, [])

  return (
    <>
      <EncabezadoPagina
        titulo="Elaboración de requisiciones"
        subtitulo="Haz requisiciones de insumos de almacén para el proyecto en el que estás trabajando."
      />

      {revision.reviso && (
        <div className="flex gap-1 border-b px-4 sm:px-6">
          {(
            [
              { valor: "nueva", etiqueta: "Nueva requisición" },
              { valor: "revisar", etiqueta: `Por revisar${revision.porRevisar > 0 ? ` (${revision.porRevisar})` : ""}` },
            ] as const
          ).map((p) => (
            <button
              key={p.valor}
              type="button"
              onClick={() => setPestana(p.valor)}
              className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                pestana === p.valor ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {p.etiqueta}
            </button>
          ))}
        </div>
      )}

      {pestana === "revisar" && revision.reviso ? (
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-6">
          <RequisicionesPorRevisar abrirId={abrirId} onCambio={() => cargarRevision()} />
        </main>
      ) : (
        <>
          {!proyectoActual && <SinProyecto />}

          {/* key: al cambiar de proyecto se empieza de cero (aviso, error y presupuesto). */}
          {proyectoActual && (
            <Requisiciones
              key={proyectoActual.id}
              proyectoId={proyectoActual.id}
              proyectoNombre={proyectoActual.nombre}
              miRevisor={revision.miRevisor}
            />
          )}
        </>
      )}
    </>
  )
}

function Requisiciones({
  proyectoId,
  proyectoNombre,
  miRevisor,
}: {
  proyectoId: string
  proyectoNombre: string
  miRevisor: string | null
}) {
  // Aviso tras crear: "Requisición N creada" con enlace a su detalle.
  const [creada, setCreada] = useState<{
    requisicionId: string
    numero: number
    codigo: string
    extraordinaria?: boolean
    revisa?: string | null
  } | null>(null)
  // "Solicitar requisición extraordinaria a Gerencia" (requisición extraordinaria): null = cerrado.
  const [extraordinaria, setExtraordinaria] = useState<{ inicial: InicialExtraordinaria | null } | null>(null)
  // Extraordinaria guardada en espera de insumos nuevos (cuántos) y recarga de la lista.
  const [enEspera, setEnEspera] = useState<number | null>(null)
  const [recargaEspera, setRecargaEspera] = useState(0)
  // null = todavía cargando el presupuesto del proyecto.
  const [carga, setCarga] = useState<{ presupuesto: PresupuestoActivo | null; error: string | null } | null>(null)
  const presupuestoActivo = carga?.presupuesto ?? null
  const cargandoPresupuesto = carga === null
  const error = carga?.error ?? null

  useEffect(() => {
    let activo = true
    buscarPresupuestoActivo(proyectoId)
      .then((p) => activo && setCarga({ presupuesto: p, error: null }))
      .catch(
        (e) =>
          activo &&
          setCarga({ presupuesto: null, error: e instanceof Error ? e.message : "No se pudo cargar el presupuesto del proyecto." })
      )
    return () => {
      activo = false
    }
  }, [proyectoId])

  return (
      <main className="mx-auto w-full max-w-[1400px] flex-1 space-y-6 p-6">
        <div className="space-y-2">
          {proyectoId && cargandoPresupuesto && (
            <p className="text-xs text-muted-foreground">Cargando presupuesto del proyecto…</p>
          )}
          {proyectoId && !cargandoPresupuesto && !presupuestoActivo && (
            <p className="text-xs text-amber-700">
              {proyectoNombre} todavía no tiene un presupuesto
              cargado — sube uno desde el módulo de Presupuestos antes de crear requisiciones.
            </p>
          )}
          {creada && (
            <p className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              {creada.revisa
                ? `Requisición ${creada.extraordinaria ? "extraordinaria " : ""}${creada.codigo} enviada a revisión de ${creada.revisa}: cuando la pase, va a ${creada.extraordinaria ? "Gerencia" : "Compras"}.`
                : creada.extraordinaria
                  ? `Requisición extraordinaria ${creada.codigo} enviada a Gerencia.`
                  : `Requisición ${creada.codigo} creada y enviada a Compras.`}{" "}
              <Link
                href={`/almacen/registro-requisiciones/${creada.requisicionId}`}
                className="font-medium underline underline-offset-2"
              >
                Ver detalle
              </Link>
            </p>
          )}
          {enEspera !== null && (
            <p className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              La requisición extraordinaria quedó en espera de {enEspera} {enEspera === 1 ? "insumo nuevo" : "insumos nuevos"}.
              Cuando Aprobación de insumos los apruebe, se crea sola y pasa a Gerencia (te llega un aviso).
            </p>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {miRevisor && (
            <p className="rounded-md border border-violet-300 bg-violet-50 px-3 py-2 text-sm text-violet-900">
              Tus requisiciones pasan primero por revisión de <strong>{miRevisor}</strong>: puede cambiar cantidades y
              observaciones, y la pasa a Compras (o a Gerencia si es extraordinaria) o te la devuelve para corregir.
            </p>
          )}
        </div>

        <ExtraordinariasEnEspera key={recargaEspera} />

        {/* El formulario va directo en la página (sin botón para abrirlo). */}
        {presupuestoActivo && (
          <section className="rounded-lg border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
              <h2 className="text-xl font-semibold">Nueva requisición</h2>
              <Button variant="outline" onClick={() => setExtraordinaria({ inicial: null })}>
                <TriangleAlert className="size-4" />
                {TITULO_EXTRAORDINARIA}
              </Button>
            </div>
            <FormularioRequisicion
              versionId={presupuestoActivo.versionActualId}
              onPedidoCreado={(c) => setCreada(c ?? null)}
              onSolicitarGerencia={(inicial) => setExtraordinaria({ inicial })}
            />
          </section>
        )}

        {presupuestoActivo && (
          <SolicitudExtraordinariaDialog
            open={extraordinaria !== null}
            onOpenChange={(v) => !v && setExtraordinaria(null)}
            versionId={presupuestoActivo.versionActualId}
            inicial={extraordinaria?.inicial ?? null}
            onCreada={(c) => {
              setEnEspera(null)
              setCreada({ ...c, extraordinaria: true })
            }}
            onEnEspera={(n) => {
              setCreada(null)
              setEnEspera(n)
              setRecargaEspera((k) => k + 1)
            }}
          />
        )}
      </main>
  )
}
// Extraordinarias de quien consulta que esperan insumos nuevos (20270101005500):
// cambiar o quitar un insumo rechazado, reintentar o cancelar.
function ExtraordinariasEnEspera() {
  const [esperas, setEsperas] = useState<ReqAdministrativaEspera[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  function cargar() {
    listarMisExtraordinariasEnEspera()
      .then((lista: ReqAdministrativaEspera[]) => {
        setEsperas(lista)
        setError(null)
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No se pudieron cargar las requisiciones en espera."))
  }

  useEffect(() => {
    let vigente = true
    listarMisExtraordinariasEnEspera()
      .then((lista: ReqAdministrativaEspera[]) => vigente && setEsperas(lista))
      .catch((e) => vigente && setError(e instanceof Error ? e.message : "No se pudieron cargar las requisiciones en espera."))
    return () => {
      vigente = false
    }
  }, [])

  if (error) return <p className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</p>
  if (!esperas || esperas.length === 0) return null

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">Requisiciones extraordinarias en espera de insumos nuevos</h2>
      {esperas.map((e) => (
        <TarjetaEspera
          key={e.id}
          espera={e}
          titulo={`Extraordinaria${e.proyecto ? ` · ${e.proyecto}` : ""}`}
          onCambio={cargar}
        />
      ))}
    </section>
  )
}
