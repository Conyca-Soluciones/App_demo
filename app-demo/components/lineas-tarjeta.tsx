// Líneas de un detalle (insumos, actividades) como tarjetas, para las ventanas
// en pantallas angostas: una tabla de 6 u 8 columnas ahí se ve cortada. La
// pantalla pone la tabla y esto dentro de un mismo `@container` y muestra una u
// otra según el ancho que haya.
export type LineaTarjeta = {
  clave: string
  titulo: React.ReactNode
  nota?: React.ReactNode
  campos: { etiqueta: string; valor: React.ReactNode }[]
}

export function LineasTarjeta({ lineas, className = "" }: { lineas: LineaTarjeta[]; className?: string }) {
  return (
    <ul className={`space-y-3 ${className}`}>
      {lineas.map((l) => (
        <li key={l.clave} className="rounded-lg border text-sm">
          <div className="border-b bg-muted/40 px-3 py-2">
            <div className="font-medium break-words">{l.titulo}</div>
            {l.nota && <div className="text-xs break-words text-muted-foreground">{l.nota}</div>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 px-3 py-2">
            {l.campos.map((c) => (
              <div key={c.etiqueta} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{c.etiqueta}</dt>
                <dd className="break-words tabular-nums">{c.valor}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  )
}
