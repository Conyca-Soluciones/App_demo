-- La conversión queda en el insumo, para todos los proyectos (decisión de la usuaria, 2026-12-04).
--
-- maestro_insumos.unidad_uso / contenido ya existían ("1 u_m trae contenido unidad_uso"): desde noviembre ninguna pantalla los
-- escribía, aunque el import y la revisión los seguían leyendo. Ahora la primera conversión que se escribe para un insumo (en
-- Revisar pendientes o en el editor de APU) queda ahí, y las demás líneas, ítems y proyectos la toman solas.
-- * guardar_conversiones_insumos: solo si el insumo no tiene, la unidad se reconoce y 1 unidad trae MÁS de 1 (una conversión
--   menor que 1 casi siempre está al revés: no se copia a otros proyectos; si es correcta, se pone en la Maestra).
-- * Cambiarla después: Maestra de insumos (aprobar_insumos). Los APU ya hechos no cambian.
-- * Al final, los insumos que ya tienen UNA sola conversión en los presupuestos vigentes la reciben.
-- Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function public.guardar_conversiones_insumos(p_conversiones jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null or not (tiene_accion(v_uid, 'editar_presupuestos') or tiene_accion(v_uid, 'aprobar_insumos')) then
    raise exception 'No tienes permiso para guardar conversiones.';
  end if;
  if jsonb_typeof(p_conversiones) is distinct from 'array' or jsonb_array_length(p_conversiones) > 2000 then
    raise exception 'Conversiones no válidas.';
  end if;
  update maestro_insumos m
     set unidad_uso = c.unidad, contenido = c.contenido
    from (select distinct on (x.insumo_id) x.insumo_id, _unidad_normal(x.unidad) as unidad, round(x.contenido, 4) as contenido
            from jsonb_to_recordset(p_conversiones) as x(insumo_id uuid, unidad text, contenido numeric)
           where x.contenido > 1 and _unidad_reconocida(x.unidad)
           order by x.insumo_id) c
   where m.id = c.insumo_id and m.unidad_uso is null and c.unidad is distinct from _unidad_normal(m.u_m);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.guardar_conversiones_insumos(jsonb) from public, anon;
grant execute on function public.guardar_conversiones_insumos(jsonb) to authenticated;

-- Una conversión a la misma unidad de compra no dice nada (había una: 1 kg = 1 kg).
update public.maestro_insumos set unidad_uso = null, contenido = null
 where unidad_uso is not null and unidad_uso = public._unidad_normal(u_m);

-- Lo ya escrito: insumos que se compran por empaque, con una sola unidad y conversión en los presupuestos vigentes. Quedan por
-- fuera 5855 (su única línea venía en m³ por un error del Excel) y 5862 (tubo de 18" en 5 m, por confirmar con Compras).
update public.maestro_insumos m
   set unidad_uso = u.unidad, contenido = u.factor
  from (select ia.insumo_id, min(public._unidad_normal(ia.unidad)) as unidad, min(ia.factor_unidad) as factor
          from public.item_apu ia
          join public.presupuesto_items pi on pi.apu_id = ia.apu_id
          join public.presupuestos p on p.version_actual_id = pi.version_id
         where ia.insumo_id is not null and ia.factor_unidad > 1 and public._unidad_reconocida(ia.unidad)
         group by ia.insumo_id
        having count(distinct (public._unidad_normal(ia.unidad), ia.factor_unidad)) = 1) u
 where m.id = u.insumo_id and m.unidad_uso is null and m.codigo not in (5855, 5862)
   and public._unidad_normal(m.u_m) in ('UND', 'ROLLO', 'BULTO', 'CUNETE', 'JUEGO')
   and u.unidad <> public._unidad_normal(m.u_m);

commit;
