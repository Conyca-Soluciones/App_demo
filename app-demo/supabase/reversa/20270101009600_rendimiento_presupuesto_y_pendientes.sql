-- Reversa de 20270101009600_rendimiento_presupuesto_y_pendientes.sql. Publicar antes el código anterior (la app llama estado_apu_items).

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

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
$a$    -- Cada par de unidades se interpreta una vez, no una por línea (20270101009600).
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
$a$,
$b$    from item_apu ia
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
$b$);
drop function if exists public.estado_apu_items(uuid, uuid[]);

commit;
