// ---------------------------------------------------------------------------
// Pagos administrativos (A&F; antes "requisiciones administrativas", en la
// base y en el código siguen con ese nombre: requisiciones_admin), formato
// GF-F-018 "Relación de pagos" (20261202000000_requisiciones_administrativas.sql).
// Los hace cualquier usuario; A&F aprueba o rechaza el cuadro completo en
// Aprobación de pagos y, al aprobarse, cada ítem es un pago aprobado en el
// consolidado.
//
// Cada ÍTEM es por transferencia o PSE (20261231800000; antes todo el cuadro
// era de un solo método). Transferencia: el tercero que factura y el titular
// de la cuenta están en Terceros (columnas B-J, L-N y observaciones). PSE: los
// datos se escriben y no lleva banco, tipo ni número de cuenta (H-J).
//
// Se aprueba en Aprobación de pagos como una orden de compra, el cuadro
// completo (20261203000000): cada ítem es un pago (una fila del consolidado),
// pero en Aprobación de pagos la requisición sale en una sola fila.
//
// Archivo plano: tipos, validación y mapeos (los usan las actions y los
// componentes; pruebas en tests/requisiciones-admin.test.ts).
// ---------------------------------------------------------------------------

import { leerNumero } from "@/lib/contratos"
import { formatearFechaSinHora, hoyColombia } from "@/lib/fechas"

export type MetodoReqAdmin = "transferencia" | "pse"
// Del cuadro: el de sus ítems, o "mixto" si tiene de los dos.
export type MetodoCuadroReqAdmin = MetodoReqAdmin | "mixto"
// por_revisar / devuelta (20270101008900): el revisor de quien lo hizo (Subgerencia)
// lo revisa antes de Gerencia; devuelta = el revisor lo devolvió para corregir.
export type EstadoReqAdmin = "por_revisar" | "devuelta" | "por_aprobar" | "aprobada" | "rechazada" | "cancelada"

export const MAX_ITEMS_REQ_ADMIN = 50

export const ETIQUETA_METODO_REQ_ADMIN: Record<MetodoCuadroReqAdmin, string> = {
  transferencia: "Transferencia",
  pse: "PSE",
  mixto: "Transferencia y PSE",
}

export function metodoDelCuadro(items: { metodo: MetodoReqAdmin }[]): MetodoCuadroReqAdmin {
  const hay = new Set(items.map((i) => i.metodo))
  return hay.size > 1 ? "mixto" : hay.has("pse") ? "pse" : "transferencia"
}

export const ETIQUETA_ESTADO_REQ_ADMIN: Record<EstadoReqAdmin, string> = {
  por_revisar: "Por revisar Subgerencia",
  devuelta: "Devuelta por Subgerencia",
  por_aprobar: "Pagos por aprobar",
  aprobada: "Aprobada",
  rechazada: "Rechazada",
  cancelada: "Cancelada",
}

// Mismos colores que el resto de la app.
export const CLASE_ESTADO_REQ_ADMIN: Record<EstadoReqAdmin, string> = {
  por_revisar: "border-sky-300 bg-sky-50 text-sky-700",
  devuelta: "border-orange-300 bg-orange-50 text-orange-700",
  por_aprobar: "border-amber-300 bg-amber-50 text-amber-700",
  aprobada: "border-green-300 bg-green-50 text-green-700",
  rechazada: "border-red-300 bg-red-50 text-red-700",
  cancelada: "border-gray-300 bg-gray-50 text-gray-500",
}

// Lista del formato (columna F) para PSE; en transferencia sale de Terceros.
export const TIPOS_DOCUMENTO_PSE = ["CC", "NIT", "PPT", "CE"] as const


// ---------------------------------------------------------------- opciones
export type EmpresaOpcion = { id: string; razonSocial: string; nit: string | null }
export type ProyectoOpcion = { id: string; codigo: string | null; nombre: string; empresaId: string | null }
export type OpcionesReqAdmin = { empresas: EmpresaOpcion[]; proyectos: ProyectoOpcion[] }

// Solo el código (en CONYCA no se usa el nombre); sin código, el nombre.
export const etiquetaProyecto = (p: Pick<ProyectoOpcion, "codigo" | "nombre">) => p.codigo || p.nombre

export type CuentaReqAdmin = {
  id: string
  banco: string
  tipoCuenta: string
  numeroCuenta: string // enmascarado
  verificada: boolean
}

export const textoCuenta = (c: Pick<CuentaReqAdmin, "banco" | "tipoCuenta" | "numeroCuenta">) =>
  `${c.banco} · ${c.tipoCuenta === "AHORROS" ? "Ahorros" : c.tipoCuenta === "CORRIENTE" ? "Corriente" : c.tipoCuenta} · ${c.numeroCuenta}`

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapOpciones(raw: any): OpcionesReqAdmin {
  return {
    empresas: (Array.isArray(raw?.empresas) ? raw.empresas : []).map((e: any) => ({
      id: String(e.id),
      razonSocial: String(e.razon_social ?? ""),
      nit: e.nit ?? null,
    })),
    proyectos: (Array.isArray(raw?.proyectos) ? raw.proyectos : []).map((p: any) => ({
      id: String(p.id),
      codigo: p.codigo ?? null,
      nombre: String(p.nombre ?? ""),
      empresaId: p.empresa_id ?? null,
    })),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------- ítem del formulario
// Un ítem como se edita en pantalla. En transferencia los datos del tercero
// que factura y del titular se muestran (vienen de Terceros) y la base los
// vuelve a tomar de ahí; en PSE se escriben.
// Soporte de un ítem (factura o cuenta de cobro), ya subido al bucket privado
// requisiciones_admin (<usuario>/<archivo>; 20261212000000). Opcional.
export type TipoSoporteReqAdmin = "factura" | "cuenta_cobro"
export const ETIQUETA_SOPORTE_REQ_ADMIN: Record<TipoSoporteReqAdmin, string> = {
  factura: "Factura",
  cuenta_cobro: "Cuenta de cobro",
}
// Nómina (20270101008500): el soporte es opcional y puede ser también el soporte
// de nómina (planilla o desprendible).
export type TipoSoporteNomina = TipoSoporteReqAdmin | "nomina"
export const ETIQUETA_SOPORTE_NOMINA: Record<TipoSoporteNomina, string> = {
  nomina: "Soporte de nómina",
  ...ETIQUETA_SOPORTE_REQ_ADMIN,
}
// El reembolso de una caja menor lleva como soporte la relación de gastos (PDF
// que genera la app al aprobarlo Líder Financiera; 20270101007400).
export type TipoSoporteItemReqAdmin = TipoSoporteNomina | "relacion_caja_menor"
export const ETIQUETA_SOPORTE_ITEM_REQ_ADMIN: Record<TipoSoporteItemReqAdmin, string> = {
  ...ETIQUETA_SOPORTE_NOMINA,
  relacion_caja_menor: "Relación de caja menor",
}
export type SoporteReqAdmin = { ruta: string; nombre: string; mime: string | null; tamano: number | null; tipo: TipoSoporteItemReqAdmin }

export type SaldoModoReqAdmin = "contraentrega" | "fecha"

export type ItemFormReqAdmin = {
  clave: string // llave de React
  metodo: MetodoReqAdmin
  empresaId: string // B
  terceroFacturaId: string | null // transferencia
  facturaNombre: string // C
  facturaNit: string // D
  titularTerceroId: string | null // transferencia; null = el mismo que factura
  titularNombre: string // E
  titularTipoDocumento: string // F
  titularDocumento: string // G
  cuentaId: string | null // H-J (transferencia)
  cuentaTexto: string
  cuentaVerificada: boolean
  concepto: string // L
  proyectoId: string // M
  valor: string // N, como se escribe ("1.250.000,50")
  // V: anticipos y/o descuentos (20270101001300); total = valor − descuentos.
  descuentos: string
  // Anticipo (20270101009200, solo el cuadro de pagos): ahora se paga el % del
  // total y el saldo va contraentrega o en una fecha.
  conAnticipo: boolean
  anticipoPct: string // como se escribe ("50", "33,5")
  saldoModo: SaldoModoReqAdmin
  saldoFecha: string // AAAA-MM-DD, solo con saldoModo "fecha"
  observaciones: string
  soporte: SoporteReqAdmin | null // el ya subido
  // Archivo elegido que se sube al enviar (solo en el navegador: el formulario
  // lo quita antes de llamar al servidor).
  archivoSoporte?: File | null
  tipoSoporte: TipoSoporteNomina // "nomina" solo en una nómina
}

let contadorClaves = 0
export const nuevaClaveItem = () => `item-${Date.now().toString(36)}-${(contadorClaves++).toString(36)}`

export function itemVacio(metodo: MetodoReqAdmin = "transferencia"): ItemFormReqAdmin {
  return {
    clave: nuevaClaveItem(),
    metodo,
    empresaId: "",
    terceroFacturaId: null,
    facturaNombre: "",
    facturaNit: "",
    titularTerceroId: null,
    titularNombre: "",
    titularTipoDocumento: "",
    titularDocumento: "",
    cuentaId: null,
    cuentaTexto: "",
    cuentaVerificada: false,
    concepto: "",
    proyectoId: "",
    valor: "",
    descuentos: "",
    conAnticipo: false,
    anticipoPct: "",
    saldoModo: "contraentrega",
    saldoFecha: "",
    observaciones: "",
    soporte: null,
    archivoSoporte: null,
    tipoSoporte: "factura",
  }
}

// ---------------------------------------------------------------- nómina
// Tipos de cuadro que se arman con este formulario: el cuadro de pagos de
// siempre y la nómina (20270101008500). La nómina va solo por transferencia
// (EFECTIVO, después), quien factura es una persona de Terceros, el soporte es
// opcional y el concepto viene propuesto.
export type TipoFormReqAdmin = "cuadro" | "nomina"

/** Concepto que propone la app para una nómina: "Nómina - 30/11/2026" (día en Colombia). */
export const conceptoNomina = (fecha: string = hoyColombia()) => `Nómina - ${formatearFechaSinHora(fecha)}`

export function itemVacioNomina(fecha: string = hoyColombia()): ItemFormReqAdmin {
  return { ...itemVacio("transferencia"), concepto: conceptoNomina(fecha), tipoSoporte: "nomina" }
}

// ---------------------------------------------------------------------------
// Borrador (20270101008800): lo que quien arma un cuadro o una nómina guardó
// para seguir después. Uno por persona y tipo; solo lo ve su dueño.
export type DatosBorradorPagoAdmin = {
  items: ItemFormReqAdmin[] // sin el File: los soportes ya van subidos
  mismoProyecto: boolean
  proyectoComun: string
}
export type BorradorPagoAdmin = DatosBorradorPagoAdmin & { actualizadoAt: string }

/** Lo que se guarda: los ítems sin el archivo elegido (ya se subió). */
export function datosParaBorrador(d: DatosBorradorPagoAdmin): DatosBorradorPagoAdmin {
  return {
    items: d.items.map(({ archivoSoporte: _archivo, ...it }) => it),
    mismoProyecto: d.mismoProyecto,
    proyectoComun: d.mismoProyecto ? d.proyectoComun : "",
  }
}

/** Lee el borrador guardado: completa los campos que falten (un borrador viejo
 *  después de un cambio del formulario) y da claves nuevas a los ítems. */
export function leerDatosBorrador(datos: unknown, tipo: TipoFormReqAdmin): DatosBorradorPagoAdmin {
  const d = (datos && typeof datos === "object" ? datos : {}) as Record<string, unknown>
  const items = Array.isArray(d.items) ? d.items : []
  const base = tipo === "nomina" ? itemVacioNomina() : itemVacio()
  return {
    items: items
      .filter((it): it is Record<string, unknown> => Boolean(it) && typeof it === "object")
      .slice(0, MAX_ITEMS_REQ_ADMIN)
      .map((it) => ({ ...base, ...(it as Partial<ItemFormReqAdmin>), clave: nuevaClaveItem(), archivoSoporte: null })),
    mismoProyecto: d.mismoProyecto === true,
    proyectoComun: typeof d.proyectoComun === "string" ? d.proyectoComun : "",
  }
}

/** Rutas de los soportes subidos que usan los ítems. */
export function rutasSoportesItems(items: ItemFormReqAdmin[]): string[] {
  return items.map((it) => it.soporte?.ruta).filter((r): r is string => Boolean(r))
}

// Al cambiar el método del ítem se conservan grupo, proyecto, concepto, valor y
// observaciones; los datos del tercero y la cuenta se vuelven a llenar.
export function itemParaMetodo(item: ItemFormReqAdmin, metodo: MetodoReqAdmin): ItemFormReqAdmin {
  return {
    ...itemVacio(metodo),
    clave: item.clave,
    empresaId: item.empresaId,
    concepto: item.concepto,
    proyectoId: item.proyectoId,
    valor: item.valor,
    descuentos: item.descuentos,
    conAnticipo: item.conAnticipo,
    anticipoPct: item.anticipoPct,
    saldoModo: item.saldoModo,
    saldoFecha: item.saldoFecha,
    observaciones: item.observaciones,
    soporte: item.soporte,
    archivoSoporte: item.archivoSoporte,
    tipoSoporte: item.tipoSoporte,
  }
}

const NIT_VALIDO = /^[0-9]+(-[0-9])?$/

// NIT como lo guarda la base: solo números y, si trae, "-DV" al final.
export function limpiarNit(v: string): string {
  return v.replace(/[^0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "")
}

export const valorItem = (item: Pick<ItemFormReqAdmin, "valor">): number | null => {
  const n = leerNumero(item.valor)
  return n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100
}

/** Anticipos y/o descuentos del ítem: vacío = 0; null si no es un número. */
export const descuentosItem = (item: Pick<ItemFormReqAdmin, "descuentos">): number | null => {
  if (!item.descuentos?.trim()) return 0
  const n = leerNumero(item.descuentos)
  return n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100
}

/** Total del ítem (lo que se paga) = valor documento − anticipos y/o descuentos. */
export const totalItem = (item: Pick<ItemFormReqAdmin, "valor" | "descuentos">): number | null => {
  const v = valorItem(item)
  const d = descuentosItem(item)
  return v == null || d == null ? null : Math.round((v - d) * 100) / 100
}

type ItemConAnticipo = Pick<ItemFormReqAdmin, "valor" | "descuentos"> & Partial<Pick<ItemFormReqAdmin, "conAnticipo" | "anticipoPct">>

/** Porcentaje del anticipo (hasta 2 decimales) o null si no es un número entre 0 y 100 (sin incluirlos). */
export function porcentajeAnticipo(item: { anticipoPct?: string }): number | null {
  const n = leerNumero(item.anticipoPct ?? "")
  if (n == null || !Number.isFinite(n)) return null
  const pct = Math.round(n * 100) / 100
  return pct > 0 && pct < 100 ? pct : null
}

/** Lo que se paga ahora y el saldo de un ítem con anticipo (pesos enteros, como en
 *  Compras y en _guardar_requisicion_admin); null si no lleva o no se puede calcular. */
export function anticipoItem(item: ItemConAnticipo): { porcentaje: number; valor: number; saldo: number } | null {
  if (!item.conAnticipo) return null
  const total = totalItem(item)
  const porcentaje = porcentajeAnticipo(item)
  if (total == null || total <= 0 || porcentaje == null) return null
  const valor = Math.round((total * porcentaje) / 100)
  if (valor <= 0 || valor >= total) return null
  return { porcentaje, valor, saldo: Math.round((total - valor) * 100) / 100 }
}

/** Lo que se paga ahora por el ítem: el anticipo si lleva; si no, el total. */
export const aPagarItem = (item: ItemConAnticipo): number | null => anticipoItem(item)?.valor ?? totalItem(item)

/** "50 %", "33,5 %". */
export const textoPorcentaje = (n: number) => `${n.toLocaleString("es-CO", { maximumFractionDigits: 2 })} %`

/** "contraentrega" / "el 12/12/2026". */
export const textoSaldoModo = (modo: SaldoModoReqAdmin, fecha: string | null) =>
  modo === "fecha" ? `el ${fecha ? formatearFechaSinHora(fecha) : "—"}` : "contraentrega"

// Primer error del ítem (null = completo). Mismas reglas que
// _guardar_requisicion_admin.
export function validarItemReqAdmin(item: ItemFormReqAdmin, tipo: TipoFormReqAdmin = "cuadro"): string | null {
  const nomina = tipo === "nomina"
  if (!item.empresaId) return "Elige el grupo empresarial."
  if (item.metodo !== "transferencia" && item.metodo !== "pse") return "Elige cómo se paga: transferencia o PSE."
  if (nomina && item.metodo !== "transferencia") return "La nómina se paga por transferencia."
  if (item.metodo === "transferencia") {
    if (!item.terceroFacturaId)
      return nomina
        ? "Elige la persona que factura (tiene que estar inscrita en Terceros)."
        : "Elige la empresa que factura (tiene que estar inscrita en Terceros)."
    if (!item.cuentaId) return "Elige la cuenta del titular (registrada en Terceros)."
  } else {
    if (!item.facturaNombre.trim()) return "Escribe la empresa que factura."
    if (!NIT_VALIDO.test(limpiarNit(item.facturaNit)))
      return "El NIT de la empresa que factura solo lleva números (y el dígito de verificación después de un guion)."
    if (!item.titularNombre.trim()) return "Escribe el titular de la cuenta."
    if (!(TIPOS_DOCUMENTO_PSE as readonly string[]).includes(item.titularTipoDocumento))
      return "Elige el tipo de documento del titular: CC, NIT, PPT o CE."
    if (!item.titularDocumento.replace(/\D/g, "")) return "Escribe el NIT o CC del titular."
  }
  if (!item.concepto.trim()) return nomina ? "Escribe el concepto." : "Escribe el concepto de la factura."
  if (!item.proyectoId) return "Elige el código de proyecto."
  const valor = valorItem(item)
  if (valor == null || valor <= 0) return "El valor debe ser mayor que cero."
  const descuentos = descuentosItem(item)
  if (descuentos == null || descuentos < 0) return "Los anticipos y/o descuentos deben ser un número (o vacío)."
  if (descuentos >= valor) return "Los anticipos y/o descuentos deben ser menores que el valor del documento."
  if (item.conAnticipo && !nomina) {
    if (porcentajeAnticipo(item) == null) return "El porcentaje del anticipo debe ser mayor que 0 y menor que 100."
    if (!anticipoItem(item)) return "Con ese porcentaje el anticipo queda en $ 0 o en el total. Cambia el porcentaje."
    if (item.saldoModo === "fecha") {
      if (!item.saldoFecha) return "Elige la fecha en que se paga el saldo."
      if (item.saldoFecha < hoyColombia()) return "La fecha del saldo no puede ser anterior a hoy."
    }
  }
  // En nómina el soporte es opcional.
  if (!nomina && !item.soporte && !item.archivoSoporte) return "Adjunta el soporte (factura o cuenta de cobro)."
  return null
}

export type ErroresItems = { indice: number; mensaje: string }[]

export function validarRequisicionAdmin(items: ItemFormReqAdmin[], tipo: TipoFormReqAdmin = "cuadro"): ErroresItems {
  if (items.length === 0) return [{ indice: -1, mensaje: "Agrega al menos un ítem." }]
  if (items.length > MAX_ITEMS_REQ_ADMIN)
    return [
      {
        indice: -1,
        mensaje: `${tipo === "nomina" ? "Una nómina" : "Un cuadro de pagos"} tiene como máximo ${MAX_ITEMS_REQ_ADMIN} ítems.`,
      },
    ]
  const errores: ErroresItems = []
  items.forEach((it, i) => {
    const e = validarItemReqAdmin(it, tipo)
    if (e) errores.push({ indice: i, mensaje: e })
  })
  return errores
}

// Lo que se paga del cuadro: la suma de los totales (valor − descuentos); de los
// ítems con anticipo, solo el anticipo (el saldo es otro pago, después).
export const totalItems = (items: ItemConAnticipo[]) =>
  Math.round(items.reduce((s, it) => s + (aPagarItem(it) ?? 0), 0) * 100) / 100

// Lo que se manda a crear_requisicion_admin / modificar_requisicion_admin.
export function itemParaGuardar(item: ItemFormReqAdmin) {
  const anticipo = anticipoItem(item)
  const comun = {
    metodo: item.metodo,
    empresa_id: item.empresaId,
    proyecto_id: item.proyectoId,
    concepto: item.concepto.trim(),
    valor: valorItem(item),
    descuentos: descuentosItem(item) ?? 0,
    ...(anticipo
      ? {
          anticipo_porcentaje: anticipo.porcentaje,
          saldo_modo: item.saldoModo,
          saldo_fecha: item.saldoModo === "fecha" ? item.saldoFecha : null,
        }
      : {}),
    observaciones: item.observaciones.trim(),
    soporte: item.soporte
      ? { ruta: item.soporte.ruta, nombre: item.soporte.nombre, mime: item.soporte.mime, tamano: item.soporte.tamano, tipo: item.soporte.tipo }
      : null,
  }
  if (item.metodo === "transferencia") {
    return {
      ...comun,
      tercero_factura_id: item.terceroFacturaId,
      titular_tercero_id: item.titularTerceroId ?? item.terceroFacturaId,
      cuenta_tercero_id: item.cuentaId,
    }
  }
  return {
    ...comun,
    factura_nombre: item.facturaNombre.trim(),
    factura_nit: limpiarNit(item.facturaNit),
    titular_nombre: item.titularNombre.trim(),
    titular_tipo_documento: item.titularTipoDocumento,
    titular_documento: item.titularDocumento.replace(/\D/g, ""),
  }
}

// ---------------------------------------------------------------- lista y detalle
// 'cuadro' = el de siempre; 'caja_menor' = reembolso de una caja menor (lo crea
// la app); 'nomina' = nómina (20270101008500).
export type TipoCuadroReqAdmin = "cuadro" | "caja_menor" | "nomina"
export const ETIQUETA_TIPO_CUADRO_REQ_ADMIN: Record<TipoCuadroReqAdmin, string> = {
  cuadro: "Cuadro de pagos",
  caja_menor: "Caja menor",
  nomina: "Nómina",
}
const leerSaldoModo = (v: unknown): SaldoModoReqAdmin => (v === "fecha" ? "fecha" : "contraentrega")
const leerTipoCuadro = (v: unknown): TipoCuadroReqAdmin => (v === "caja_menor" || v === "nomina" ? v : "cuadro")

export type RequisicionAdminFila = {
  id: string
  numero: number | null
  tipo: TipoCuadroReqAdmin
  metodo: MetodoCuadroReqAdmin
  estado: EstadoReqAdmin
  nItems: number
  valorTotal: number
  creadoPor: string
  creadoPorNombre: string | null
  creadoEn: string
  enviadaEn: string
  resueltaEn: string | null
  resueltaPorNombre: string | null
  motivoRechazo: string | null
  empresas: string | null
  // Código de cada pago del cuadro (PA-001-0001, 20270101000200), en orden.
  codigos: string[]
  // Anticipos (20270101009200): el cuadro es el saldo de uno, o trae ítems con anticipo.
  esSaldo: boolean
  conAnticipo: boolean
}

/** Tipo del cuadro en las listas: "Cuadro de pagos · con anticipo", "Saldo de anticipo". */
export const etiquetaTipoFila = (r: Pick<RequisicionAdminFila, "tipo" | "esSaldo" | "conAnticipo">) =>
  r.esSaldo ? "Saldo de anticipo" : `${ETIQUETA_TIPO_CUADRO_REQ_ADMIN[r.tipo]}${r.conAnticipo ? " · con anticipo" : ""}`

// Anticipo de un ítem ya enviado y cómo va su saldo.
export type AnticipoItemReqAdmin = {
  porcentaje: number
  valor: number // lo que se paga ahora
  saldo: number
  saldoModo: SaldoModoReqAdmin
  saldoFecha: string | null
  // El pago administrativo del saldo, si ya se pidió.
  saldoCodigo: string | null
  saldoEstado: EstadoReqAdmin | null
  cerradoEn: string | null // "No se va a pagar"
  cierreMotivo: string | null
}

export type ItemReqAdmin = {
  id: string
  orden: number
  codigo: string | null // PA-001-0001
  metodo: MetodoReqAdmin
  empresaId: string
  empresaNombre: string
  terceroFacturaId: string | null
  facturaNombre: string
  facturaNit: string
  titularTerceroId: string | null
  titularNombre: string
  titularTipoDocumento: string
  titularDocumento: string
  cuentaId: string | null
  banco: string | null
  tipoCuenta: string | null
  numeroCuenta: string | null
  cuentaVerificada: boolean
  concepto: string
  proyectoId: string
  proyectoCodigo: string | null
  proyectoNombre: string
  valor: number // valor documento
  descuentos: number // anticipos y/o descuentos (total = valor − descuentos)
  anticipo: AnticipoItemReqAdmin | null // se paga ahora un % (20270101009200)
  observaciones: string | null
  soporte: SoporteReqAdmin | null
  // Puede adjuntarlo o cambiarlo quien hizo el cuadro y, en nómina, Recursos Humanos
  // (20270101009800, 20270101009900).
  soporteEditable: boolean
  // Del pago, cuando ya se aprobó.
  pagoItem: string | null // REF del pago
  pagoSemana: number | null
  pagoAnio: number | null
  pagoEstado: string | null
  pagoMotivoRechazo: string | null
}


export type RequisicionAdminDetalle = Omit<RequisicionAdminFila, "empresas"> & {
  // Este cuadro es el saldo de ese anticipo.
  saldoDe: { codigo: string; porcentaje: number; valor: number } | null
  // La legalización de caja menor que originó el cuadro (solo tipo caja_menor).
  cajaMenorLegalizacionId: string | null
  esMia: boolean
  // Quien la hizo la modifica o la cancela mientras A&F no haya aprobado
  // ningún pago (lo calcula la base).
  editable: boolean
  motivoCancelacion: string | null
  // Revisión antes de Gerencia (20270101008900).
  revisorNombre: string | null
  puedeRevisar: boolean // quien consulta es el revisor y está por revisar
  revisadaEn: string | null
  revisadaPorNombre: string | null
  devueltaEn: string | null
  devueltaPorNombre: string | null
  motivoDevolucion: string | null
  items: ItemReqAdmin[]
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapFilaReqAdmin(r: any): RequisicionAdminFila {
  return {
    id: String(r.id),
    numero: r.numero == null ? null : Number(r.numero),
    tipo: leerTipoCuadro(r.tipo),
    metodo: r.metodo === "pse" || r.metodo === "mixto" ? r.metodo : "transferencia",
    estado: r.estado,
    nItems: Number(r.n_items ?? 0),
    valorTotal: Number(r.valor_total ?? 0),
    creadoPor: String(r.creado_por ?? ""),
    creadoPorNombre: r.creado_por_nombre ?? null,
    creadoEn: String(r.creado_en ?? ""),
    enviadaEn: String(r.enviada_en ?? r.creado_en ?? ""),
    resueltaEn: r.resuelta_en ?? null,
    resueltaPorNombre: r.resuelta_por_nombre ?? null,
    motivoRechazo: r.motivo_rechazo ?? null,
    empresas: r.empresas ?? null,
    esSaldo: Boolean(r.es_saldo ?? r.saldo_de),
    conAnticipo: Boolean(r.con_anticipo ?? (Array.isArray(r.items) && r.items.some((i: any) => i.anticipo))),
    codigos: (Array.isArray(r.codigos) ? r.codigos : Array.isArray(r.items) ? r.items.map((i: any) => i.codigo) : [])
      .filter((c: unknown): c is string => typeof c === "string" && c !== ""),
  }
}

/**
 * Nombre de un cuadro de pagos administrativos por sus códigos: "PA-001-0001",
 * "PA-001-0001 y 2 más". Sin códigos (antes de 20270101000200), "N° 3".
 */
export function etiquetaCuadroPa(c: { codigos: string[]; numero: number | null }): string {
  if (c.codigos.length === 0) return c.numero != null ? `N° ${c.numero}` : ""
  return c.codigos.length === 1 ? c.codigos[0] : `${c.codigos[0]} y ${c.codigos.length - 1} más`
}

export function mapDetalleReqAdmin(r: any): RequisicionAdminDetalle {
  const { empresas: _empresas, ...fila } = mapFilaReqAdmin(r)
  return {
    ...fila,
    saldoDe: r.saldo_de
      ? {
          codigo: String(r.saldo_de.codigo ?? ""),
          porcentaje: Number(r.saldo_de.anticipo_porcentaje ?? 0),
          valor: Number(r.saldo_de.anticipo_valor ?? 0),
        }
      : null,
    cajaMenorLegalizacionId: r.caja_menor_legalizacion_id ?? null,
    esMia: Boolean(r.es_mia),
    editable: Boolean(r.editable),
    motivoCancelacion: r.motivo_cancelacion ?? null,
    revisorNombre: r.revisor_nombre ?? null,
    puedeRevisar: Boolean(r.puede_revisar),
    revisadaEn: r.revisada_en ?? null,
    revisadaPorNombre: r.revisada_por_nombre ?? null,
    devueltaEn: r.devuelta_en ?? null,
    devueltaPorNombre: r.devuelta_por_nombre ?? null,
    motivoDevolucion: r.motivo_devolucion ?? null,
    items: (Array.isArray(r.items) ? r.items : []).map((i: any) => ({
      id: String(i.id),
      orden: Number(i.orden),
      codigo: i.codigo ?? null,
      metodo: (i.metodo ?? r.metodo) === "pse" ? "pse" : "transferencia",
      empresaId: String(i.empresa_id),
      empresaNombre: String(i.empresa_nombre ?? ""),
      terceroFacturaId: i.tercero_factura_id ?? null,
      facturaNombre: String(i.factura_nombre ?? ""),
      facturaNit: String(i.factura_nit ?? ""),
      titularTerceroId: i.titular_tercero_id ?? null,
      titularNombre: String(i.titular_nombre ?? ""),
      titularTipoDocumento: String(i.titular_tipo_documento ?? ""),
      titularDocumento: String(i.titular_documento ?? ""),
      cuentaId: i.cuenta_tercero_id ?? null,
      banco: i.banco ?? null,
      tipoCuenta: i.tipo_cuenta ?? null,
      numeroCuenta: i.numero_cuenta ?? null,
      cuentaVerificada: Boolean(i.cuenta_verificada),
      concepto: String(i.concepto ?? ""),
      proyectoId: String(i.proyecto_id),
      proyectoCodigo: i.proyecto_codigo ?? null,
      proyectoNombre: String(i.proyecto_nombre ?? ""),
      valor: Number(i.valor ?? 0),
      descuentos: Number(i.descuentos ?? 0),
      anticipo: i.anticipo
        ? {
            porcentaje: Number(i.anticipo.porcentaje),
            valor: Number(i.anticipo.valor),
            saldo: Math.round((Number(i.valor ?? 0) - Number(i.descuentos ?? 0) - Number(i.anticipo.valor)) * 100) / 100,
            saldoModo: leerSaldoModo(i.anticipo.saldo_modo),
            saldoFecha: i.anticipo.saldo_fecha ?? null,
            saldoCodigo: i.anticipo.saldo?.codigo ?? null,
            saldoEstado: i.anticipo.saldo?.estado ?? null,
            cerradoEn: i.anticipo.cerrado_en ?? null,
            cierreMotivo: i.anticipo.cierre_motivo ?? null,
          }
        : null,
      observaciones: i.observaciones ?? null,
      soporteEditable: i.soporte_editable === true,
      soporte: i.soporte?.ruta
        ? {
            ruta: String(i.soporte.ruta),
            nombre: String(i.soporte.nombre ?? ""),
            mime: i.soporte.mime ?? null,
            tamano: i.soporte.tamano == null ? null : Number(i.soporte.tamano),
            tipo:
              i.soporte.tipo === "cuenta_cobro" || i.soporte.tipo === "relacion_caja_menor" || i.soporte.tipo === "nomina"
                ? i.soporte.tipo
                : "factura",
          }
        : null,
      pagoItem: i.pago_item ?? null,
      pagoSemana: i.pago_semana == null ? null : Number(i.pago_semana),
      pagoAnio: i.pago_anio == null ? null : Number(i.pago_anio),
      pagoEstado: i.pago_estado ?? null,
      pagoMotivoRechazo: i.pago_motivo_rechazo ?? null,
    })),
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// Para "Modificar" / "Corregir y enviar otra vez": el detalle vuelve al
// formulario.
export function itemFormDesdeDetalle(i: ItemReqAdmin): ItemFormReqAdmin {
  return {
    clave: nuevaClaveItem(),
    metodo: i.metodo,
    empresaId: i.empresaId,
    terceroFacturaId: i.terceroFacturaId,
    facturaNombre: i.facturaNombre,
    facturaNit: i.facturaNit,
    titularTerceroId: i.titularTerceroId && i.titularTerceroId !== i.terceroFacturaId ? i.titularTerceroId : null,
    titularNombre: i.titularNombre,
    titularTipoDocumento: i.titularTipoDocumento,
    titularDocumento: i.titularDocumento,
    cuentaId: i.cuentaId,
    cuentaTexto: i.banco && i.tipoCuenta && i.numeroCuenta ? textoCuenta({ banco: i.banco, tipoCuenta: i.tipoCuenta, numeroCuenta: i.numeroCuenta }) : "",
    cuentaVerificada: i.cuentaVerificada,
    concepto: i.concepto,
    proyectoId: i.proyectoId,
    valor: String(i.valor).replace(".", ","),
    descuentos: i.descuentos ? String(i.descuentos).replace(".", ",") : "",
    conAnticipo: i.anticipo != null,
    anticipoPct: i.anticipo ? String(i.anticipo.porcentaje).replace(".", ",") : "",
    saldoModo: i.anticipo?.saldoModo ?? "contraentrega",
    saldoFecha: i.anticipo?.saldoFecha ?? "",
    observaciones: i.observaciones ?? "",
    soporte: i.soporte,
    archivoSoporte: null,
    tipoSoporte: i.soporte?.tipo === "cuenta_cobro" || i.soporte?.tipo === "nomina" ? i.soporte.tipo : "factura",
  }
}

// ---------------------------------------------------------------- saldos de anticipos
// Saldo de un anticipo aprobado que todavía no se pide ni se cierra
// (listar_saldos_req_admin): le sale a quien hizo el cuadro y a quien lo revisó.
export type SaldoReqAdmin = {
  itemId: string
  requisicionId: string
  codigo: string // del anticipo
  facturaNombre: string
  concepto: string
  proyecto: string
  total: number
  porcentaje: number
  anticipo: number
  saldo: number
  saldoModo: SaldoModoReqAdmin
  saldoFecha: string | null
  // Hay que marcarlo "Listo para pagar"; si no, se pide solo 3 días antes de la fecha.
  porMarcar: boolean
  creadoPorNombre: string | null
  esMio: boolean
  anticipoPagado: boolean
  // Quién lo revisa al marcarlo; null = directo a Gerencia.
  revisorNombre: string | null
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapSaldosReqAdmin(raw: any): SaldoReqAdmin[] {
  return (Array.isArray(raw) ? raw : []).map((s: any) => ({
    itemId: String(s.item_id),
    requisicionId: String(s.requisicion_id),
    codigo: String(s.codigo ?? ""),
    facturaNombre: String(s.factura_nombre ?? ""),
    concepto: String(s.concepto ?? ""),
    proyecto: String(s.proyecto ?? ""),
    total: Number(s.total ?? 0),
    porcentaje: Number(s.anticipo_porcentaje ?? 0),
    anticipo: Number(s.anticipo_valor ?? 0),
    saldo: Number(s.saldo ?? 0),
    saldoModo: leerSaldoModo(s.saldo_modo),
    saldoFecha: s.saldo_fecha ?? null,
    porMarcar: Boolean(s.por_marcar),
    creadoPorNombre: s.creado_por_nombre ?? null,
    esMio: Boolean(s.es_mio),
    anticipoPagado: Boolean(s.anticipo_pagado),
    revisorNombre: s.revisor_nombre ?? null,
  }))
}
/* eslint-enable @typescript-eslint/no-explicit-any */
