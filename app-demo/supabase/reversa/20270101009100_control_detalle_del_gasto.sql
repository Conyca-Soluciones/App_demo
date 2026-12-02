-- Reversa de 20270101009100_control_detalle_del_gasto.sql: control_proyecto vuelve a no
-- separar las extraordinarias, la caja menor ni la nómina, y se quita el detalle.

begin;
set local lock_timeout = '10s';

drop function if exists public.detalle_gasto_control(uuid, text, uuid);

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  p_a := replace(p_a, E'\r\n', E'\n');
  p_b := replace(p_b, E'\r\n', E'\n');
  if position(p_a in d) = 0 then
    return; -- ya se devolvió
  end if;
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) > 1 then
    raise exception '% tiene el texto esperado más de una vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$select pc.capitulo_id, sum(gi.compras) as compras, sum(gi.actas) as actas, sum(gi.extraordinarias) as extraordinarias
                 from$a$,
  $b$select pc.capitulo_id, sum(gi.compras) as compras, sum(gi.actas) as actas
                 from$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$'compras', coalesce(g.compras, 0), 'actas', coalesce(g.actas, 0),
               'extraordinarias', coalesce(g.extraordinarias, 0))$a$,
  $b$'compras', coalesce(g.compras, 0), 'actas', coalesce(g.actas, 0))$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$    'extraordinarias', coalesce((select sum(costo) from oc_lineas where extraordinaria and not administrativa), 0),
    'administrativo_caja_menor', coalesce((select sum(pg.valor)
                                             from pagos pg
                                             join requisicion_admin_items ri on ri.id = pg.requisicion_admin_item_id
                                             join requisiciones_admin ra on ra.id = ri.requisicion_id
                                            where ri.proyecto_id = p_proyecto_id and ra.tipo = 'caja_menor'
                                              and pg.estado in ('aprobado', 'dispersado')), 0),
    'administrativo_nomina', coalesce((select sum(pg.valor)
                                         from pagos pg
                                         join requisicion_admin_items ri on ri.id = pg.requisicion_admin_item_id
                                         join requisiciones_admin ra on ra.id = ri.requisicion_id
                                        where ri.proyecto_id = p_proyecto_id and ra.tipo = 'nomina'
                                          and pg.estado in ('aprobado', 'dispersado')), 0),
    'administrativo_compras', coalesce($a$,
  $b$    'administrativo_compras', coalesce($b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$    select x.codigo, sum(x.compras) as compras, sum(x.actas) as actas, sum(x.extraordinarias) as extraordinarias
    from (
      select item_codigo as codigo, costo as compras, 0::numeric as actas,
             case when extraordinaria then costo else 0 end as extraordinarias
        from oc_lineas where not administrativa
      union all
      select item_codigo, 0, total, 0 from actas_lineas$a$,
  $b$    select x.codigo, sum(x.compras) as compras, sum(x.actas) as actas
    from (
      select item_codigo as codigo, costo as compras, 0::numeric as actas from oc_lineas where not administrativa
      union all
      select item_codigo, 0, total from actas_lineas$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$coalesce(rq.administrativa, false) as administrativa, coalesce(rq.extraordinaria, false) as extraordinaria,$a$,
  $b$coalesce(rq.administrativa, false) as administrativa,$b$);

commit;
