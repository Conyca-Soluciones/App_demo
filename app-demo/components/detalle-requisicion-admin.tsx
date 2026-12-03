"use client"

import { useState } from "react"
import { Paperclip, Upload } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { TablaExcel, type ColumnaExcel } from "@/components/tabla-excel"
import { SoportePagoAdminDialogo } from "@/components/soporte-pago-admin-dialogo"
import { HistorialTimeline } from "@/components/historial-timeline"
import { GastosDeCuadroCajaMenor } from "@/components/gastos-cuadro-caja-menor"
import { CLASE_ESTADO_PAGO, ETIQUETA_ESTADO_PAGO, formatoMoneda, type EstadoPago } from "@/lib/pagos"
import { formatearFechaHora } from "@/lib/fechas"
import {
  CLASE_ESTADO_REQ_ADMIN,
  ETIQUETA_ESTADO_REQ_ADMIN,
  ETIQUETA_METODO_REQ_ADMIN,
  etiquetaTipoFila,
  textoPorcentaje,
  textoSaldoModo,
  type AnticipoItemReqAdmin,
  type EstadoReqAdmin,
  type ItemReqAdmin,
  type MetodoReqAdmin,
  type RequisicionAdminDetalle,
} from "@/lib/requisiciones-admin"

export function EtiquetaEstadoReqAdmin({ estado }: { estado: EstadoReqAdmin }) {
  return (
    <Badge variant="outline" className={`min-h-6 px-3 text-xs ${CLASE_ESTADO_REQ_ADMIN[estado]}`}>
      {ETIQUETA_ESTADO_REQ_ADMIN[estado]}
    </Badge>
  )
}

// " · PA-001-0031 (Por revisar…)" o " · no se va a pagar"; vacío si sigue pendiente.
const textoEstadoSaldo = (a: Partial<AnticipoItemReqAdmin>) =>
  a.saldoCodigo && a.saldoEstado
    ? ` · ${a.saldoCodigo} (${ETIQUETA_ESTADO_REQ_ADMIN[a.saldoEstado]})`
    : a.cerradoEn
      ? ` · no se va a pagar${a.cierreMotivo ? `: ${a.cierreMotivo}` : ""}`
      : ""

const vacio = <span className="text-muted-foreground/60">—</span>

// Columnas del formato GF-F-018 (B-J, L-N y observaciones) + el método de cada
// ítem. Los de PSE no llevan banco, tipo ni número de cuenta.
export function columnasItemsReqAdmin<T>(
  leer: (fila: T) => {
    orden: number
    metodo: MetodoReqAdmin
    empresa: string
    facturaNombre: string
    facturaNit: string
    titularNombre: string
    titularTipoDocumento: string
    titularDocumento: string
    banco: string | null
    tipoCuenta: string | null
    numeroCuenta: string | null
    cuentaVerificada: boolean
    concepto: string
    proyecto: string
    valor: number | null
    // Anticipos y/o descuentos (20270101001300); total = valor − descuentos.
    descuentos?: number | null
    // Anticipo (20270101009200): lo que se paga ahora y cómo va el saldo.
    anticipo?: (Pick<AnticipoItemReqAdmin, "porcentaje" | "valor" | "saldo" | "saldoModo" | "saldoFecha"> & Partial<AnticipoItemReqAdmin>) | null
    observaciones: string | null
    // Código del pago (PA-001-0001); los ítems del formulario todavía no lo tienen.
    codigo?: string | null
    // Factura o cuenta de cobro del ítem; con `ver`, se abre.
    soporte?: { nombre: string; ver?: () => void } | null
  },
  // Nómina (20270101008500): quien factura es una persona.
  { nomina = false, conAnticipo = false, conDescuentos = true }: { nomina?: boolean; conAnticipo?: boolean; conDescuentos?: boolean } = {}
): ColumnaExcel<T>[] {
  const columnas: ColumnaExcel<T>[] = [
    {
      clave: "orden",
      titulo: "Ítem",
      ancho: 120,
      fija: true,
      // El código del pago si ya lo tiene; si no, la posición en el cuadro.
      texto: (f) => leer(f).codigo ?? String(leer(f).orden),
      claseCelda: "tabular-nums",
    },
    {
      clave: "metodo",
      titulo: "Se paga por",
      ancho: 120,
      texto: (f) => ETIQUETA_METODO_REQ_ADMIN[leer(f).metodo],
      celda: (f) => (
        <Badge variant="outline" className={`min-h-6 px-2 text-xs ${leer(f).metodo === "pse" ? "border-sky-300 bg-sky-50 text-sky-800" : ""}`}>
          {ETIQUETA_METODO_REQ_ADMIN[leer(f).metodo]}
        </Badge>
      ),
    },
    { clave: "empresa", titulo: "Grupo empresarial", ancho: 200, texto: (f) => leer(f).empresa },
    { clave: "factura", titulo: nomina ? "Persona que factura" : "Empresa que factura", ancho: 220, texto: (f) => leer(f).facturaNombre },
    { clave: "nit", titulo: nomina ? "Documento de quien factura" : "NIT empresa que factura", ancho: 140, texto: (f) => leer(f).facturaNit },
    { clave: "titular", titulo: "Titular de la cuenta", ancho: 220, texto: (f) => leer(f).titularNombre },
    { clave: "tipoDocumento", titulo: "Tipo de documento", ancho: 100, alinear: "center", texto: (f) => leer(f).titularTipoDocumento },
    { clave: "documento", titulo: "NIT o CC titular", ancho: 130, texto: (f) => leer(f).titularDocumento },
  ]
  {
    columnas.push(
      { clave: "banco", titulo: "Banco", ancho: 150, texto: (f) => leer(f).banco ?? "", celda: (f) => leer(f).banco ?? vacio },
      {
        clave: "tipoCuenta",
        titulo: "Tipo de cuenta",
        ancho: 110,
        texto: (f) => leer(f).tipoCuenta ?? "",
        celda: (f) => leer(f).tipoCuenta ?? vacio,
      },
      {
        clave: "numeroCuenta",
        titulo: "Número de cuenta",
        ancho: 160,
        texto: (f) => leer(f).numeroCuenta ?? "",
        celda: (f) => {
          const l = leer(f)
          if (!l.numeroCuenta) return vacio
          return (
            <span className={l.cuentaVerificada ? "tabular-nums" : "tabular-nums text-amber-700"} title={l.cuentaVerificada ? undefined : "Cuenta sin verificar por A&F"}>
              {l.numeroCuenta}
              {!l.cuentaVerificada && " (sin verificar)"}
            </span>
          )
        },
      }
    )
  }
  columnas.push(
    { clave: "concepto", titulo: nomina ? "Concepto" : "Concepto de la factura", ancho: 260, flexible: true, texto: (f) => leer(f).concepto },
    { clave: "proyecto", titulo: "Código de proyecto", ancho: 170, texto: (f) => leer(f).proyecto },
    {
      clave: "valor",
      titulo: "Valor documento",
      ancho: 140,
      alinear: "right",
      claseCelda: "tabular-nums",
      texto: (f) => {
        const v = leer(f).valor
        return v == null ? "" : formatoMoneda(v)
      },
    },
    {
      clave: "descuentos",
      titulo: "Anticipos y/o descuentos",
      ancho: 150,
      alinear: "right",
      claseCelda: "tabular-nums",
      texto: (f) => {
        const d = leer(f).descuentos
        return d ? formatoMoneda(d) : ""
      },
    },
    {
      clave: "total",
      titulo: "Total",
      ancho: 140,
      alinear: "right",
      claseCelda: "tabular-nums font-medium",
      texto: (f) => {
        const l = leer(f)
        return l.valor == null ? "" : formatoMoneda(l.valor - (l.descuentos ?? 0))
      },
    },
    ...(conAnticipo
      ? ([
          {
            clave: "anticipo",
            titulo: "Se paga ahora",
            ancho: 190,
            alinear: "right",
            claseCelda: "tabular-nums font-medium",
            texto: (f) => {
              const l = leer(f)
              if (l.anticipo) return `Anticipo ${textoPorcentaje(l.anticipo.porcentaje)} · ${formatoMoneda(l.anticipo.valor)}`
              return l.valor == null ? "" : formatoMoneda(l.valor - (l.descuentos ?? 0))
            },
          },
          {
            clave: "saldo",
            titulo: "Saldo",
            ancho: 240,
            texto: (f) => {
              const a = leer(f).anticipo
              return a ? `${formatoMoneda(a.saldo)} ${textoSaldoModo(a.saldoModo, a.saldoFecha)}${textoEstadoSaldo(a)}` : ""
            },
            celda: (f) => {
              const a = leer(f).anticipo
              return a ? `${formatoMoneda(a.saldo)} ${textoSaldoModo(a.saldoModo, a.saldoFecha)}${textoEstadoSaldo(a)}` : vacio
            },
          },
        ] as ColumnaExcel<T>[])
      : []),
    {
      clave: "observaciones",
      titulo: "Observaciones",
      ancho: 200,
      texto: (f) => leer(f).observaciones ?? "",
      celda: (f) => leer(f).observaciones || vacio,
    },
    {
      clave: "soporte",
      titulo: "Soporte",
      ancho: 180,
      ordenable: false,
      texto: (f) => leer(f).soporte?.nombre ?? "",
      celda: (f) => {
        const sop = leer(f).soporte
        if (!sop) return vacio
        return sop.ver ? (
          <Button size="sm" variant="ghost" className="h-7 max-w-full gap-1 px-2" title={sop.nombre} onClick={sop.ver}>
            <Paperclip className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Ver</span>
          </Button>
        ) : (
          <span className="flex min-w-0 items-center gap-1" title={sop.nombre}>
            <Paperclip className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{sop.nombre}</span>
          </span>
        )
      },
    }
  )
  // Sin descuentos en ningún ítem, la columna sobra.
  return conDescuentos ? columnas : columnas.filter((c) => c.clave !== "descuentos")
}

const leerItem = (i: ItemReqAdmin) => ({
  orden: i.orden,
  codigo: i.codigo,
  metodo: i.metodo,
  empresa: i.empresaNombre,
  facturaNombre: i.facturaNombre,
  facturaNit: i.facturaNit,
  titularNombre: i.titularNombre,
  titularTipoDocumento: i.titularTipoDocumento,
  titularDocumento: i.titularDocumento,
  banco: i.banco,
  tipoCuenta: i.tipoCuenta,
  numeroCuenta: i.numeroCuenta,
  cuentaVerificada: i.cuentaVerificada,
  concepto: i.concepto,
  proyecto: i.proyectoCodigo ?? i.proyectoNombre,
  valor: i.valor,
  descuentos: i.descuentos,
  anticipo: i.anticipo,
  observaciones: i.observaciones,
  soporte: i.soporte ? { nombre: i.soporte.nombre, ver: () => verSoporteReqAdmin(i.soporte!.ruta) } : null,
})

// Enlace firmado de 2 minutos (la base solo lo da si se ve el ítem). La pestaña
// se abre antes de pedirlo: si no, el navegador la bloquea.
export async function verSoporteReqAdmin(ruta: string) {
  const ventana = window.open("", "_blank")
  const { data, error } = await createClient().storage.from("requisiciones_admin").createSignedUrl(ruta, 120)
  if (error || !data) {
    ventana?.close()
    window.alert("No se pudo abrir el soporte.")
    return
  }
  if (ventana) ventana.location.href = data.signedUrl
  else window.location.href = data.signedUrl
}

function Dato({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{etiqueta}</p>
      <div className="truncate text-sm font-medium">{children}</div>
    </div>
  )
}

// Detalle de un cuadro de pagos administrativos (quien lo hizo y A&F). Los
// botones los pone cada pantalla. `onSoporte`: donde se puede adjuntar o cambiar
// el soporte de un pago (quien hizo el cuadro; en nómina, también Recursos
// Humanos); recarga el detalle.
export function DetalleRequisicionAdmin({ detalle, onSoporte }: { detalle: RequisicionAdminDetalle; onSoporte?: () => void }) {
  const [soporteDe, setSoporteDe] = useState<ItemReqAdmin | null>(null)
  const conSoportes = Boolean(onSoporte) && detalle.items.some((i) => i.soporteEditable)
  const sinSoporte = detalle.items.filter((i) => !i.soporte).length
  const columnas = columnasItemsReqAdmin<ItemReqAdmin>(leerItem, {
    nomina: detalle.tipo === "nomina",
    conAnticipo: detalle.conAnticipo,
    conDescuentos: detalle.items.some((i) => i.descuentos > 0),
  })
  if (conSoportes) {
    // Junto al nombre y con botones, para no buscarla al final de la tabla.
    const soporte = columnas.splice(columnas.findIndex((c) => c.clave === "soporte"), 1)[0]
    const ver = soporte.celda!
    columnas.splice(columnas.findIndex((c) => c.clave === "factura") + 1, 0, {
      ...soporte,
      ancho: 210,
      celda: (i) => (
        <div className="flex flex-wrap items-center gap-1">
          {i.soporte && ver(i)}
          {i.soporteEditable && (
            <Button size="sm" variant="outline" className="h-7 gap-1 px-2" onClick={() => setSoporteDe(i)}>
              <Upload className="h-3.5 w-3.5" /> {i.soporte ? "Cambiar" : "Adjuntar"}
            </Button>
          )}
        </div>
      ),
    })
  }
  const conAnticipo = detalle.items.filter((i) => i.anticipo)
  // Pago de cada ítem (una fila del consolidado); A&F los aprueba o rechaza
  // juntos, con la requisición.
  columnas.push({
    clave: "pago",
    titulo: "Pago",
    ancho: 200,
    texto: (i) => (i.pagoEstado ? (ETIQUETA_ESTADO_PAGO[i.pagoEstado as EstadoPago] ?? i.pagoEstado) : ""),
    celda: (i) => {
      if (!i.pagoEstado) return vacio
      const estado = i.pagoEstado as EstadoPago
      return (
        <div className="flex min-w-0 items-center gap-1.5">
          <Badge variant="outline" className={`min-h-6 shrink-0 px-2 text-xs ${CLASE_ESTADO_PAGO[estado] ?? ""}`}>
            {ETIQUETA_ESTADO_PAGO[estado] ?? i.pagoEstado}
          </Badge>
          {i.pagoSemana != null && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {i.pagoItem ? `REF ${i.pagoItem} · ` : ""}sem. {i.pagoSemana}
            </span>
          )}
          {estado === "rechazado" && i.pagoMotivoRechazo && (
            <span className="truncate text-xs text-red-700" title={i.pagoMotivoRechazo}>
              {i.pagoMotivoRechazo}
            </span>
          )}
        </div>
      )
    },
  })

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-4">
        <Dato etiqueta="Tipo">{etiquetaTipoFila(detalle)}</Dato>
        <Dato etiqueta="Estado">
          <EtiquetaEstadoReqAdmin estado={detalle.estado} />
        </Dato>
        <Dato etiqueta="Se paga por">{ETIQUETA_METODO_REQ_ADMIN[detalle.metodo]}</Dato>
        <Dato etiqueta="Solicita">{detalle.creadoPorNombre ?? "—"}</Dato>
        <Dato etiqueta="Enviada">{formatearFechaHora(detalle.enviadaEn)}</Dato>
        <Dato etiqueta="Ítems">{detalle.nItems}</Dato>
        <Dato etiqueta={detalle.conAnticipo ? "Se paga ahora" : "Total"}>
          <span className="tabular-nums">{formatoMoneda(detalle.valorTotal)}</span>
        </Dato>
        {detalle.revisorNombre && (
          <Dato etiqueta="Revisa">
            {detalle.revisorNombre}
            {detalle.revisadaEn ? ` · pasó a Gerencia el ${formatearFechaHora(detalle.revisadaEn)}` : ""}
          </Dato>
        )}
        {detalle.resueltaEn && (
          <Dato etiqueta={detalle.estado === "rechazada" ? "Rechazada" : "Aprobada"}>
            {formatearFechaHora(detalle.resueltaEn)}
            {detalle.resueltaPorNombre ? ` · ${detalle.resueltaPorNombre}` : ""}
          </Dato>
        )}
      </div>

      {detalle.estado === "rechazada" && detalle.motivoRechazo && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span className="font-medium">Motivo del rechazo:</span> {detalle.motivoRechazo}
        </p>
      )}
      {detalle.estado === "por_revisar" && (
        <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
          {detalle.puedeRevisar
            ? "Te toca revisarlo: pásalo a Gerencia o devuélvelo con el motivo. Todavía no está en Aprobación de pagos."
            : `Lo está revisando ${detalle.revisorNombre ?? "Subgerencia"}. Todavía no está en Aprobación de pagos.`}
        </p>
      )}
      {detalle.estado === "devuelta" && detalle.motivoDevolucion && (
        <p className="rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">
          <span className="font-medium">Devuelto por {detalle.devueltaPorNombre ?? "Subgerencia"}</span>
          {detalle.devueltaEn ? ` (${formatearFechaHora(detalle.devueltaEn)})` : ""}: {detalle.motivoDevolucion}
        </p>
      )}
      {detalle.estado === "cancelada" && detalle.motivoCancelacion && (
        <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">Cancelada:</span> {detalle.motivoCancelacion}
        </p>
      )}

      {(conAnticipo.length > 0 || detalle.saldoDe) && (
        <div className="space-y-1 rounded-md border border-violet-200 bg-violet-50 px-3 py-2 text-sm text-violet-900">
          {detalle.saldoDe && (
            <p>
              <span className="font-medium">Es el saldo del anticipo {detalle.saldoDe.codigo}</span>: ya se aprobó el {textoPorcentaje(detalle.saldoDe.porcentaje)} (
              {formatoMoneda(detalle.saldoDe.valor)}).
            </p>
          )}
          {conAnticipo.map((i) => (
            <p key={i.id}>
              <span className="font-medium">
                {i.codigo ?? `Ítem ${i.orden}`}: es un anticipo del {textoPorcentaje(i.anticipo!.porcentaje)}.
              </span>{" "}
              Se pagan {formatoMoneda(i.anticipo!.valor)} de {formatoMoneda(i.valor - i.descuentos)}; el saldo de {formatoMoneda(i.anticipo!.saldo)} se paga{" "}
              {textoSaldoModo(i.anticipo!.saldoModo, i.anticipo!.saldoFecha)}
              {textoEstadoSaldo(i.anticipo!)}.
            </p>
          ))}
        </div>
      )}

      {detalle.tipo === "caja_menor" && detalle.cajaMenorLegalizacionId && (
        <GastosDeCuadroCajaMenor legalizacionId={detalle.cajaMenorLegalizacionId} />
      )}

      {conSoportes && (
        <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
          {detalle.tipo !== "nomina"
            ? ""
            : sinSoporte === 0
            ? "Todos tienen soporte. "
            : `${sinSoporte === 1 ? "Falta 1 soporte" : `Faltan ${sinSoporte} soportes`} de ${detalle.items.length}. `}
          Puedes cambiar los soportes hasta que Contabilidad liquide el pago; {detalle.tipo === "nomina" ? "la nómina" : "el cuadro"} no vuelve a aprobación.
        </p>
      )}

      <TablaExcel dosLineas
        filas={detalle.items}
        columnas={columnas}
        claveFila={(i) => i.id}
        claseAltoMax="max-h-[50svh]"
        tarjeta={{
          titulo: (i) => `${i.orden}. ${i.facturaNombre}`,
          subtitulo: (i) => i.concepto,
          esquina: (i) => <span className="text-sm font-medium tabular-nums">{formatoMoneda(i.anticipo?.valor ?? i.valor)}</span>,
          campos: ["metodo", "empresa", "titular", "documento", "banco", "numeroCuenta", "proyecto", "anticipo", "saldo", "observaciones", "soporte", "pago"],
        }}
      />
      <p className="text-right text-sm">
        {detalle.conAnticipo ? "Se paga ahora" : "Total"}: <span className="font-semibold tabular-nums">{formatoMoneda(detalle.valorTotal)}</span>
      </p>

      <div>
        <p className="mb-2 text-sm font-medium">Historial</p>
        {/* key: un soporte nuevo se ve de una vez en el historial. */}
        <HistorialTimeline key={detalle.items.map((i) => i.soporte?.ruta ?? "").join("|")} tipo="requisicion_admin" id={detalle.id} />
      </div>

      {soporteDe && (
        <SoportePagoAdminDialogo
          item={soporteDe}
          nomina={detalle.tipo === "nomina"}
          onCerrar={() => setSoporteDe(null)}
          onGuardado={() => {
            setSoporteDe(null)
            onSoporte?.()
          }}
        />
      )}
    </div>
  )
}
