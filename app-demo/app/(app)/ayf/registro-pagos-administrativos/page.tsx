import { MarcoPagina } from "@/components/encabezado-pagina"
import { RegistroPagosAdmin } from "@/components/registro-pagos-admin"

// Registro de pagos administrativos (20270101008600): pestaña
// ayf.registro_pagos_administrativos (middleware). Los de todos, solo consulta.
export default function RegistroPagosAdministrativosPage() {
  return (
    <MarcoPagina titulo="Registro pagos administrativos" subtitulo="Cuadros de pagos, nóminas y reembolsos de caja menor de todos">
      <RegistroPagosAdmin />
    </MarcoPagina>
  )
}
