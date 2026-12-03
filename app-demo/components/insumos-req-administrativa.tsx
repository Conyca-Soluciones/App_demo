import type { LineaReqAdministrativaAprobacion } from "@/lib/req-administrativa-bandeja"

const fmt = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 2 })

// Insumos de una requisición administrativa en las ventanas de Subgerencia y SST.
export function InsumosReqAdministrativa({ lineas }: { lineas: LineaReqAdministrativaAprobacion[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="px-3 py-2 text-left">Insumo</th>
            <th className="px-3 py-2 text-left">Unidad</th>
            <th className="px-3 py-2 text-right">Cantidad</th>
          </tr>
        </thead>
        <tbody>
          {lineas.map((l) => (
            <tr key={l.id} className="border-t">
              <td className="px-3 py-2">
                <span className="text-muted-foreground">{l.insumoCodigo ?? ""}</span> {l.insumoDescripcion}
              </td>
              <td className="px-3 py-2">{l.insumoUm ?? "—"}</td>
              <td className="px-3 py-2 text-right font-medium tabular-nums">{fmt(l.cantidad)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
