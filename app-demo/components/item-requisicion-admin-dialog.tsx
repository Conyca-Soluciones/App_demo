"use client"

import { useEffect, useState } from "react"
import { Loader2, UserPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { BuscadorAsync, type OpcionBuscador } from "@/components/buscador-async"
import { CampoSoporte } from "@/components/campo-soporte"
import { NuevoTerceroDialogo } from "@/components/tercero-dialogo"
import { AvisoTitularManual, FormularioTitularManual } from "@/components/titular-manual"
import type { TitularCuenta } from "@/lib/titular-cuenta"
import { listarBancos, puedeCrearTerceroSinRut } from "@/app/(app)/ayf/terceros/actions"
import type { Banco, TerceroBasico } from "@/lib/terceros"
import { CampoFecha } from "@/components/ui/campo-fecha"
import { formatoMoneda } from "@/lib/pagos"
import { formatearFechaSinHora, hoyColombia, sumarDiasFecha } from "@/lib/fechas"
import {
  ETIQUETA_SOPORTE_NOMINA,
  ETIQUETA_SOPORTE_REQ_ADMIN,
  TIPOS_DOCUMENTO_PSE,
  etiquetaProyecto,
  anticipoItem,
  itemParaMetodo,
  descuentosItem,
  textoCuenta,
  totalItem,
  validarItemReqAdmin,
  valorItem,
  type CuentaReqAdmin,
  type ItemFormReqAdmin,
  type MetodoReqAdmin,
  type OpcionesReqAdmin,
  type TipoFormReqAdmin,
  type TipoSoporteNomina,
} from "@/lib/requisiciones-admin"
import {
  buscarTercerosRequisicionAdmin,
  cuentasTerceroRequisicionAdmin,
} from "@/app/(app)/ayf/pagos-administrativos/actions"

// Tipo y número de documento desde la subetiqueta del buscador ("NIT 800.123.456-7").
function partesDocumento(sub: string | null | undefined): { tipo: string; numero: string; nit: string } {
  const [tipo = "", ...resto] = (sub ?? "").trim().split(/\s+/)
  const conDv = resto.join("").replace(/\./g, "")
  return { tipo, numero: conDv.split("-")[0].replace(/\D/g, ""), nit: conDv }
}

// El tercero creado (o el que ya existía) como opción del buscador.
function opcionDeTercero(t: TerceroBasico): OpcionBuscador {
  const doc = t.dv ? `${t.numeroDocumento}-${t.dv}` : t.numeroDocumento
  return { id: t.id, etiqueta: t.razonSocial, subetiqueta: `${t.tipoDocumento} ${doc}` }
}

function Campo({ etiqueta, children, ayuda }: { etiqueta: string; children: React.ReactNode; ayuda?: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label>{etiqueta}</Label>
      {children}
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  )
}

// Un ítem (una fila del formato GF-F-018) con su método: en transferencia el
// tercero que factura y el titular salen de Terceros, con la cuenta del
// titular; en PSE se escribe todo y no hay cuenta.
// En una nómina (tipo "nomina", 20270101008500) solo hay transferencia, quien
// factura es una persona de Terceros y el soporte es opcional.
export function ItemRequisicionAdminDialog({
  abierto,
  opciones,
  inicial,
  numero,
  onGuardar,
  onCerrar,
  tipo = "cuadro",
  esSaldo = false,
}: {
  abierto: boolean
  opciones: OpcionesReqAdmin
  inicial: ItemFormReqAdmin
  numero: number
  onGuardar: (item: ItemFormReqAdmin) => void
  onCerrar: () => void
  tipo?: TipoFormReqAdmin
  // El ítem es el saldo de un anticipo: no lleva otro anticipo.
  esSaldo?: boolean
}) {
  const nomina = tipo === "nomina"
  const quienFactura = nomina ? "Persona que factura" : "Empresa que factura"
  const [item, setItem] = useState<ItemFormReqAdmin>(inicial)
  const metodo = item.metodo
  const [error, setError] = useState<string | null>(null)
  // Cuentas del titular, guardadas con el tercero al que pertenecen.
  const [cuentas, setCuentas] = useState<{ terceroId: string; lista: CuentaReqAdmin[] } | null>(null)
  const [errorCuentas, setErrorCuentas] = useState<string | null>(null)
  const [titularDistinto, setTitularDistinto] = useState(Boolean(inicial.titularTerceroId))
  // Tipo de documento del tercero que factura (para volver a ponerlo de titular).
  const [tipoFactura, setTipoFactura] = useState(inicial.titularTerceroId ? "" : inicial.titularTipoDocumento)

  const titularId = metodo !== "transferencia" ? null : titularDistinto ? item.titularTerceroId : item.terceroFacturaId
  const cuentasDelTitular = cuentas && cuentas.terceroId === titularId ? cuentas.lista : null
  const cargandoCuentas = Boolean(titularId) && cuentasDelTitular === null && !errorCuentas

  useEffect(() => {
    if (!titularId) return
    let vigente = true
    cuentasTerceroRequisicionAdmin(titularId)
      .then((lista: CuentaReqAdmin[]) => {
        if (!vigente) return
        setErrorCuentas(null)
        setCuentas({ terceroId: titularId, lista })
        // Una sola cuenta: se elige sola.
        setItem((it) =>
          it.cuentaId || lista.length !== 1
            ? it
            : { ...it, cuentaId: lista[0].id, cuentaTexto: textoCuenta(lista[0]), cuentaVerificada: lista[0].verificada }
        )
      })
      .catch((e) => vigente && setErrorCuentas(e instanceof Error ? e.message : "No se pudieron cargar las cuentas."))
    return () => {
      vigente = false
    }
  }, [titularId])

  const cambiar = (p: Partial<ItemFormReqAdmin>) => setItem((it) => ({ ...it, ...p }))

  // "Crear tercero" (el formulario normal de Terceros): para quien factura o para el titular.
  const [crearPara, setCrearPara] = useState<"factura" | "titular" | null>(null)
  const [bancos, setBancos] = useState<Banco[] | null>(null)
  // Financiera puede crearlo sin RUT (20270101010700).
  const [sinRutPermitido, setSinRutPermitido] = useState(false)
  const [cargandoBancos, setCargandoBancos] = useState(false)
  async function abrirCrearTercero(para: "factura" | "titular") {
    setError(null)
    if (!bancos) {
      setCargandoBancos(true)
      try {
        const [b, sinRut] = await Promise.all([listarBancos(), puedeCrearTerceroSinRut().catch(() => false)])
        setBancos(b)
        setSinRutPermitido(sinRut)
      } catch (e) {
        setError(e instanceof Error ? e.message : "No se pudieron cargar los bancos.")
        return
      } finally {
        setCargandoBancos(false)
      }
    }
    setCrearPara(para)
  }
  function usarTercero(t: TerceroBasico) {
    const o = opcionDeTercero(t)
    if (crearPara === "titular") elegirTitular(o)
    else elegirFactura(o)
    setCrearPara(null)
  }
  const botonCrearTercero = (para: "factura" | "titular") => (
    <Button type="button" variant="outline" size="sm" className="shrink-0" disabled={cargandoBancos} onClick={() => abrirCrearTercero(para)}>
      {cargandoBancos ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <UserPlus className="mr-1.5 size-4" />}
      Crear tercero
    </Button>
  )

  const facturaSeleccionada: OpcionBuscador | null = item.terceroFacturaId
    ? { id: item.terceroFacturaId, etiqueta: item.facturaNombre, subetiqueta: item.facturaNit ? `NIT ${item.facturaNit}` : null }
    : null
  const titularSeleccionado: OpcionBuscador | null = item.titularTerceroId
    ? { id: item.titularTerceroId, etiqueta: item.titularNombre, subetiqueta: `${item.titularTipoDocumento} ${item.titularDocumento}` }
    : null

  function elegirFactura(o: OpcionBuscador | null) {
    const doc = partesDocumento(o?.subetiqueta)
    setTipoFactura(o ? doc.tipo : "")
    setItem((it) => ({
      ...it,
      terceroFacturaId: o?.id ?? null,
      facturaNombre: o?.etiqueta ?? "",
      facturaNit: o ? doc.nit : "",
      // Titular = el mismo, salvo que se haya elegido otro.
      ...(titularDistinto
        ? {}
        : {
            titularNombre: o?.etiqueta ?? "",
            titularTipoDocumento: o ? doc.tipo : "",
            titularDocumento: o ? doc.numero : "",
            cuentaId: null,
            cuentaTexto: "",
            cuentaVerificada: false,
          }),
    }))
  }

  function elegirTitular(o: OpcionBuscador | null) {
    const doc = partesDocumento(o?.subetiqueta)
    setItem((it) => ({
      ...it,
      titularTerceroId: o?.id ?? null,
      titularNombre: o?.etiqueta ?? "",
      titularTipoDocumento: o ? doc.tipo : "",
      titularDocumento: o ? doc.numero : "",
      cuentaId: null,
      cuentaTexto: "",
      cuentaVerificada: false,
    }))
  }

  // "Otro" (20270101010800): el titular escrito a mano, sin RUT ni contacto.
  const [titularManual, setTitularManual] = useState<"escribiendo" | "hecho" | null>(null)
  function usarTitularManual(t: TitularCuenta) {
    const [tipoDoc = "", numeroDoc = ""] = t.documento.split(" ")
    setItem((it) => ({
      ...it,
      titularTerceroId: t.terceroId,
      titularNombre: t.nombre,
      titularTipoDocumento: tipoDoc,
      titularDocumento: numeroDoc.split("-")[0],
      cuentaId: t.cuentaId,
      cuentaTexto: t.cuentaTexto,
      cuentaVerificada: t.cuentaVerificada,
    }))
    setTitularManual(t.escritoAMano ? "hecho" : null)
  }

  function titularEsOtro(otro: boolean) {
    setTitularManual(null)
    if (otro) {
      setItem((it) => ({ ...it, titularTerceroId: null, titularNombre: "", titularTipoDocumento: "", titularDocumento: "", cuentaId: null, cuentaTexto: "" }))
      setTitularDistinto(true)
    } else {
      setTitularDistinto(false)
      setItem((it) => ({
        ...it,
        titularTerceroId: null,
        titularNombre: it.facturaNombre,
        titularTipoDocumento: tipoFactura,
        titularDocumento: it.facturaNit.split("-")[0].replace(/\D/g, ""),
        cuentaId: null,
        cuentaTexto: "",
        cuentaVerificada: false,
      }))
    }
  }
  function elegirProyecto(id: string) {
    const p = opciones.proyectos.find((x) => x.id === id)
    // El grupo empresarial se llena con la empresa del proyecto (se puede cambiar).
    setItem((it) => ({ ...it, proyectoId: id, empresaId: p?.empresaId || it.empresaId }))
  }

  function guardar() {
    const e = validarItemReqAdmin(item, tipo)
    if (e) {
      setError(e)
      return
    }
    onGuardar(item)
  }

  const valor = valorItem(item)
  const descuentos = descuentosItem(item)
  const total = totalItem(item)
  // "Anticipos y/o descuentos" ya no se escribe en el cuadro de pagos: el anticipo va con la
  // casilla. Sale en nómina, en el saldo de un anticipo y en ítems que ya traían un descuento.
  const conDescuentos = nomina || esSaldo || (descuentosItem(inicial) ?? 1) !== 0
  const anticipo = anticipoItem(item)
  const hoy = hoyColombia()

  return (
    <Dialog open={abierto} onOpenChange={(a) => !a && onCerrar()}>
      <DialogContent className="max-h-[94svh] w-[calc(100vw-1rem)] max-w-3xl overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Ítem {numero}</DialogTitle>
          <DialogDescription>
            {nomina
              ? "Pago de nómina por transferencia: la persona que factura y el titular de la cuenta salen de Terceros. Si no existe, créala aquí."
              : metodo === "transferencia"
              ? "Pago por transferencia: el tercero que factura y el titular de la cuenta salen de Terceros. Si no existe, créalo aquí."
              : "Pago por PSE: escribe los datos de quien factura y del titular (no lleva cuenta bancaria)."}
          </DialogDescription>
        </DialogHeader>

        {!nomina && (
        <div className="space-y-1.5">
          <Label>¿Cómo se paga este ítem?</Label>
          <div className="flex gap-1.5 rounded-md border p-0.5">
            {(["transferencia", "pse"] as MetodoReqAdmin[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (m === metodo) return
                  // Se conservan grupo, proyecto, concepto, valor, observaciones y soporte.
                  setItem((it) => itemParaMetodo(it, m))
                  setTitularDistinto(false)
                  setTipoFactura("")
                  setError(null)
                }}
                className={`flex-1 rounded px-3 py-1.5 text-sm ${metodo === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                {m === "transferencia" ? "Transferencia" : "PSE"}
              </button>
            ))}
          </div>
        </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Campo etiqueta="Código de proyecto">
            <Select value={item.proyectoId} onValueChange={(v) => elegirProyecto(String(v ?? ""))}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Elige el proyecto" />
              </SelectTrigger>
              <SelectContent>
                {opciones.proyectos.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {etiquetaProyecto(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
          <Campo etiqueta="Grupo empresarial">
            <Select value={item.empresaId} onValueChange={(v) => cambiar({ empresaId: String(v ?? "") })}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Elige el grupo empresarial" />
              </SelectTrigger>
              <SelectContent>
                {opciones.empresas.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.razonSocial}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Campo>
        </div>

        {metodo === "transferencia" ? (
          <div className="space-y-4 rounded-lg border p-3">
            <Campo
              etiqueta={quienFactura}
              ayuda={
                nomina
                  ? "Busca por nombre o documento. Si no aparece, créala con su cuenta y certificación bancaria (el RUT solo si es NIT)."
                  : "Busca por nombre o NIT. Si no aparece, créala con su cuenta, certificación bancaria y RUT."
              }
            >
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <BuscadorAsync
                    placeholder="Nombre o NIT del tercero"
                    valorSeleccionado={facturaSeleccionada}
                    onSeleccionar={elegirFactura}
                    buscar={buscarTercerosRequisicionAdmin}
                  />
                </div>
                {botonCrearTercero("factura")}
              </div>
            </Campo>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={titularDistinto} onCheckedChange={(v) => titularEsOtro(Boolean(v))} />
              El titular de la cuenta es otro tercero
            </label>
            {titularDistinto && titularManual === "escribiendo" && (
              <Campo etiqueta="Titular de la cuenta (Otro)">
                <FormularioTitularManual onCreado={usarTitularManual} onCancelar={() => setTitularManual(null)} />
              </Campo>
            )}
            {titularDistinto && titularManual !== "escribiendo" && (
              <Campo etiqueta="Titular de la cuenta">
                <div className="flex flex-wrap gap-2">
                  <div className="min-w-0 flex-1">
                    <BuscadorAsync
                      placeholder="Nombre o documento del titular"
                      valorSeleccionado={titularSeleccionado}
                      onSeleccionar={(o) => {
                        setTitularManual(null)
                        elegirTitular(o)
                      }}
                      buscar={buscarTercerosRequisicionAdmin}
                    />
                  </div>
                  {botonCrearTercero("titular")}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => {
                      elegirTitular(null)
                      setTitularManual("escribiendo")
                    }}
                  >
                    Otro
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  «Otro»: escribe solo el documento, el nombre, la cuenta y la certificación bancaria del titular (sin RUT ni contacto).
                </p>
                {titularManual === "hecho" && <AvisoTitularManual />}
              </Campo>
            )}
            {titularId && (
              <Campo etiqueta={`Cuenta de ${item.titularNombre || "el titular"}`}>
                {cargandoCuentas ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Cargando cuentas…
                  </p>
                ) : errorCuentas ? (
                  <p className="text-sm text-destructive">{errorCuentas}</p>
                ) : cuentasDelTitular && cuentasDelTitular.length === 0 ? (
                  <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    Este tercero no tiene cuenta bancaria registrada. A&F se la agrega desde su ficha en Terceros; si el titular es otro, márcalo arriba.
                  </p>
                ) : (
                  <Select
                    value={item.cuentaId ?? ""}
                    onValueChange={(v) => {
                      const c = cuentasDelTitular?.find((x) => x.id === v)
                      if (c) {
                        cambiar({ cuentaId: c.id, cuentaTexto: textoCuenta(c), cuentaVerificada: c.verificada })
                        setTitularManual(null)
                      }
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Elige la cuenta" />
                    </SelectTrigger>
                    <SelectContent>
                      {(cuentasDelTitular ?? []).map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {textoCuenta(c)}
                          {c.verificada ? "" : " (sin verificar)"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {item.cuentaId && !item.cuentaVerificada && (
                  <p className="text-xs text-amber-700">A&F todavía no ha verificado esta cuenta: lo revisará antes de pagar.</p>
                )}
              </Campo>
            )}
          </div>
        ) : (
          <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2">
            <Campo etiqueta="Empresa que factura">
              <Input value={item.facturaNombre} onChange={(e) => cambiar({ facturaNombre: e.target.value })} />
            </Campo>
            <Campo etiqueta="NIT de la empresa que factura" ayuda="Solo números; el dígito de verificación después de un guion.">
              <Input inputMode="numeric" value={item.facturaNit} onChange={(e) => cambiar({ facturaNit: e.target.value })} placeholder="900123456-7" />
            </Campo>
            <div className="sm:col-span-2">
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-xs"
                onClick={() => {
                  const [numero] = item.facturaNit.split("-")
                  cambiar({ titularNombre: item.facturaNombre, titularTipoDocumento: "NIT", titularDocumento: numero.replace(/\D/g, "") })
                }}
                disabled={!item.facturaNombre.trim()}
              >
                El titular es la misma empresa que factura
              </Button>
            </div>
            <Campo etiqueta="Titular de la cuenta">
              <Input value={item.titularNombre} onChange={(e) => cambiar({ titularNombre: e.target.value })} />
            </Campo>
            <div className="grid grid-cols-[7rem_1fr] gap-2">
              <Campo etiqueta="Tipo de documento">
                <Select value={item.titularTipoDocumento} onValueChange={(v) => cambiar({ titularTipoDocumento: String(v ?? "") })}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Tipo" />
                  </SelectTrigger>
                  <SelectContent>
                    {TIPOS_DOCUMENTO_PSE.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Campo>
              <Campo etiqueta="NIT o CC del titular">
                <Input inputMode="numeric" value={item.titularDocumento} onChange={(e) => cambiar({ titularDocumento: e.target.value })} />
              </Campo>
            </div>
          </div>
        )}

        <Campo etiqueta={nomina ? "Concepto" : "Concepto de la factura"}>
          <Input value={item.concepto} onChange={(e) => cambiar({ concepto: e.target.value })} />
        </Campo>
        <div className={`grid gap-4 ${conDescuentos ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <Campo etiqueta="Valor documento" ayuda={valor != null && valor > 0 ? formatoMoneda(valor) : undefined}>
            <Input inputMode="decimal" value={item.valor} onChange={(e) => cambiar({ valor: e.target.value })} placeholder="1.250.000" />
          </Campo>
          {conDescuentos && (
            <Campo
              etiqueta="Anticipos y/o descuentos"
              ayuda={descuentos == null ? "Escribe un número o déjalo vacío." : descuentos > 0 ? formatoMoneda(descuentos) : "Opcional"}
            >
              <Input inputMode="decimal" value={item.descuentos} onChange={(e) => cambiar({ descuentos: e.target.value })} placeholder="0" />
            </Campo>
          )}
          <Campo etiqueta={item.conAnticipo ? "Total" : "Total a pagar"}>
            <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 font-medium tabular-nums">
              {total != null && valor != null && valor > 0 ? formatoMoneda(total) : "—"}
            </div>
          </Campo>
        </div>
        {/* Anticipo (20270101009200), como en Generar OC. */}
        {!nomina && !esSaldo && (
          <div className="space-y-3 rounded-lg border p-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox checked={item.conAnticipo} onCheckedChange={(v) => cambiar({ conAnticipo: v === true })} />
              Tiene anticipo (se paga una parte ahora y el saldo después)
            </label>
            {item.conAnticipo && (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Campo etiqueta="Porcentaje del anticipo (%)">
                    <Input inputMode="decimal" value={item.anticipoPct} onChange={(e) => cambiar({ anticipoPct: e.target.value })} placeholder="Ej. 50" />
                  </Campo>
                  <Campo etiqueta="Se paga ahora">
                    <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 font-medium tabular-nums">
                      {anticipo ? formatoMoneda(anticipo.valor) : "—"}
                    </div>
                  </Campo>
                  <Campo etiqueta="Saldo">
                    <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 tabular-nums">
                      {anticipo ? formatoMoneda(anticipo.saldo) : "—"}
                    </div>
                  </Campo>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Campo etiqueta="¿Cuándo se paga el saldo?">
                    <Select value={item.saldoModo} onValueChange={(v) => cambiar({ saldoModo: v === "fecha" ? "fecha" : "contraentrega" })}>
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="contraentrega">Contraentrega</SelectItem>
                        <SelectItem value="fecha">En una fecha</SelectItem>
                      </SelectContent>
                    </Select>
                  </Campo>
                  {item.saldoModo === "fecha" && (
                    <Campo etiqueta="Fecha de pago del saldo">
                      <CampoFecha min={hoy} value={item.saldoFecha} onChange={(e) => cambiar({ saldoFecha: e.target.value })} />
                    </Campo>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {item.saldoModo === "contraentrega"
                    ? "Cuando se apruebe el anticipo, el saldo queda en tus pendientes y en los de quien revisa tus pagos. Al recibir, lo marcan «Listo para pagar» y sigue a revisión y a Gerencia."
                    : item.saldoFecha
                      ? `El saldo se pide solo 3 días antes (${
                          sumarDiasFecha(item.saldoFecha, -3) <= hoy
                            ? "apenas se apruebe el anticipo"
                            : `el ${formatearFechaSinHora(sumarDiasFecha(item.saldoFecha, -3))}`
                        }) y sigue a revisión y a Gerencia.`
                      : "El saldo se pide solo 3 días antes de la fecha y sigue a revisión y a Gerencia."}
                </p>
              </>
            )}
          </div>
        )}
        <Campo etiqueta="Observaciones (opcional)">
          <Textarea rows={2} value={item.observaciones} onChange={(e) => cambiar({ observaciones: e.target.value })} />
        </Campo>
        {/* El archivo se sube al enviar la requisición. */}
        {nomina ? (
          <CampoSoporte<TipoSoporteNomina>
            etiqueta="Soporte (de nómina, factura o cuenta de cobro)"
            tipos={ETIQUETA_SOPORTE_NOMINA}
            tipo={item.tipoSoporte}
            onTipo={(t) => cambiar({ tipoSoporte: t })}
            archivo={item.archivoSoporte ?? null}
            onArchivo={(f) => cambiar({ archivoSoporte: f })}
            onError={setError}
            actual={item.soporte && !item.archivoSoporte ? { nombreArchivo: item.soporte.nombre } : null}
            onQuitarActual={() => cambiar({ soporte: null })}
          />
        ) : (
          <CampoSoporte
            etiqueta="Soporte (factura o cuenta de cobro)"
            obligatorio
            tipos={ETIQUETA_SOPORTE_REQ_ADMIN}
            tipo={item.tipoSoporte === "nomina" ? "factura" : item.tipoSoporte}
            onTipo={(t) => cambiar({ tipoSoporte: t })}
            archivo={item.archivoSoporte ?? null}
            onArchivo={(f) => cambiar({ archivoSoporte: f })}
            onError={setError}
            actual={item.soporte && !item.archivoSoporte ? { nombreArchivo: item.soporte.nombre } : null}
          />
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onCerrar}>
            Cancelar
          </Button>
          <Button onClick={guardar}>Guardar ítem</Button>
        </DialogFooter>
        {bancos && (
          <NuevoTerceroDialogo
            abierto={crearPara !== null}
            bancos={bancos}
            onCerrar={() => setCrearPara(null)}
            onCreado={usarTercero}
            onExistente={usarTercero}
            textoExistente="Usar este tercero"
            rutOpcional={nomina}
            permitirSinRut={sinRutPermitido}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
