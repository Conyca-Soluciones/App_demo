-- Mis pendientes › "Insumo aprobado: falta la conversión" (20261231999900): el
-- enlace lleva al insumo, no a la revisión de todo el presupuesto (decisión del
-- usuario, 2026-11-30). /presupuestos?revisar=1&convertir=<insumo> abre Revisar
-- pendientes con solo la tarjeta "Falta conversión" de ese insumo. Parche por
-- texto exacto sobre la versión viva de _pendientes_de. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  p_a := replace(p_a, E'\r\n', E'\n');
  p_b := replace(p_b, E'\r\n', E'\n');
  if position(p_b in d) > 0 then
    return;
  end if;
  if position(p_a in d) = 0 then
    raise exception '% no tiene el texto esperado: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  'null::date, ''/presupuestos?revisar=1''',
  'null::date, ''/presupuestos?revisar=1&convertir='' || m.id');

commit;
