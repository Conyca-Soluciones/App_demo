-- Rendimiento (2026-12-03, pedido de la usuaria: la app se siente lenta).
--
-- * estado_apu_items: lo que la tabla del presupuesto necesita de cada ítem (estado del APU, motivos de
--   rechazo, diferencia de líneas con el Excel y transporte sin precio) en UNA consulta. Antes eran más de 12
--   en tandas de 200 ítems, 8 a la vez, que en el Malecón tardaban más de 1 segundo. SECURITY INVOKER: se ve lo
--   mismo que antes (las políticas de siempre).
-- * _pendientes_de: las conversiones de unidad pendientes interpretan cada unidad una vez, no por línea
--   (~250 ms de los ~265 que tardaba el conteo del menú a quien edita presupuestos).
-- Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_a in d) = 0 and position(p_b in d) > 0 then
    return;
  end if;
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene el texto esperado una sola vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

create or replace function public.estado_apu_items(p_version_id uuid default null, p_items uuid[] default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
begin
  return (
    with items as materialized (
      select i.id, i.apu_id, i.apu_guardado_id, i.lineas_apu_oficial
        from presupuesto_items i
       where (p_version_id is not null and i.version_id = p_version_id)
          or (p_version_id is null and i.id = any (p_items))
    ),
    rev as materialized (
      select r.presupuesto_item_id as item,
             case when bool_or(r.estado = 'rechazado') then 'rechazado'
                  when bool_or(r.estado in ('pendiente', 'solicitud_pendiente')) then 'pendiente'
                  else 'listo' end as estado,
             bool_or(r.tipo = 'TRANSPORTE' and r.estado = 'pendiente') as transporte,
             -- Con la mano de obra dividida en trabajos o agregada por la modalidad tiene otras líneas a propósito.
             bool_or(r.estado = 'dividido' or r.agregada_por_modalidad) as otras_lineas,
             jsonb_agg(jsonb_build_object('descripcion', r.descripcion_original, 'motivo', r.motivo_rechazo) order by r.id)
               filter (where r.estado = 'rechazado') as motivos
        from apu_import_revision r
       -- any(array()): siempre por el índice, sin recorrer la tabla completa.
       where r.presupuesto_item_id = any (array(select id from items))
       group by r.presupuesto_item_id
    ),
    dif as (
      select i.id, i.lineas_apu_oficial as oficial,
             (select count(*) from item_apu ia where ia.apu_id = i.apu_id) as actual
        from items i
        left join rev on rev.item = i.id
       where i.lineas_apu_oficial is not null and i.apu_id is not null and i.apu_guardado_id is null
         and coalesce(rev.estado, 'listo') = 'listo' and not coalesce(rev.otras_lineas, false)
    )
    select jsonb_build_object(
      'estados', coalesce((select jsonb_object_agg(item, estado) from rev), '{}'::jsonb),
      'motivos', coalesce((select jsonb_object_agg(item, motivos) from rev where motivos is not null), '{}'::jsonb),
      'diferencias', coalesce((select jsonb_object_agg(id, jsonb_build_object('oficial', oficial, 'actual', actual))
                                 from dif where actual <> oficial), '{}'::jsonb),
      'transporte', coalesce((select jsonb_agg(item) from rev where transporte), '[]'::jsonb)));
end;
$$;
revoke all on function public.estado_apu_items(uuid, uuid[]) from public, anon;
grant execute on function public.estado_apu_items(uuid, uuid[]) to authenticated;

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
$a$    from item_apu ia
    join maestro_insumos m on m.id = ia.insumo_id
    join presupuesto_items pi on pi.apu_id = ia.apu_id
    join presupuestos pr on pr.id = pi.presupuesto_id and pr.version_actual_id = pi.version_id
   where ia.factor_unidad = 1 and ia.unidad is not null and m.u_m is not null
     and upper(btrim(ia.unidad)) <> upper(btrim(m.u_m))
     and public._unidad_reconocida(ia.unidad)
     and public._unidad_normal(m.u_m) is not null
     and public._unidad_normal(ia.unidad) <> public._unidad_normal(m.u_m)
     and (select public.tiene_accion(p_uid, 'editar_presupuestos'))
     and pr.proyecto_id in (select public.proyectos_editables(p_uid))
   group by pr.proyecto_id, m.id, m.descripcion, m.u_m, m.created_at
$a$,
$b$    -- Cada par de unidades se interpreta una vez, no una por línea (20270101009600).
    from (
      with lineas as materialized (
        select l.id, l.unidad, i.id as insumo_id, i.u_m, pre.proyecto_id
          from presupuestos pre
          join presupuesto_items it on it.presupuesto_id = pre.id and it.version_id = pre.version_actual_id
          join item_apu l on l.apu_id = it.apu_id
          join maestro_insumos i on i.id = l.insumo_id
         where l.factor_unidad = 1 and l.unidad is not null and i.u_m is not null
           and upper(btrim(l.unidad)) <> upper(btrim(i.u_m))
           and (select public.tiene_accion(p_uid, 'editar_presupuestos'))
           and pre.proyecto_id in (select public.proyectos_editables(p_uid))
      ),
      pares as materialized (
        select p.unidad, p.u_m
          from (select distinct unidad, u_m from lineas offset 0) p
         where public._unidad_reconocida(p.unidad)
           and public._unidad_normal(p.u_m) is not null
           and public._unidad_normal(p.unidad) <> public._unidad_normal(p.u_m)
      )
      select l.* from lineas l join pares p on p.unidad = l.unidad and p.u_m = l.u_m
    ) ia
    join maestro_insumos m on m.id = ia.insumo_id
    cross join lateral (select ia.proyecto_id) pr
   group by pr.proyecto_id, m.id, m.descripcion, m.u_m, m.created_at
$b$);

commit;
