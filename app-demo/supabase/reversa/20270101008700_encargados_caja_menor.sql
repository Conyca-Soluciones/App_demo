-- Reversa de 20270101008700_encargados_caja_menor.sql: se quitan los encargados de
-- caja menor (la tabla con su contenido), las funciones nuevas y lo que se amplió;
-- todo vuelve a "solo el responsable". Lo que un encargado ya envió queda (es de la caja).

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

drop function public.fijar_encargados_caja_menor(uuid, uuid[]);
drop function public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb);
drop function public.descartar_borrador_caja_menor(uuid);
drop function public.guardar_borrador_caja_menor(uuid, jsonb);
drop function public.mis_cajas_menores();

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  '   where l.estado = ''devuelta'' and l.caja_id in (select public._cajas_a_cargo(p_uid));',
  '   where l.estado = ''devuelta'' and l.responsable_id = p_uid;');

select pg_temp._parche('public.aprobar_legalizacion_caja_menor(uuid,text,text,jsonb)'::regprocedure,
  '  perform public._avisar_caja_menor(array(select public._personas_caja(v_l.caja_id)),',
  '  perform public._avisar_caja_menor(array[v_l.responsable_id],');

select pg_temp._parche('public._caja_menor_sigue_cuadro()'::regprocedure,
  '    perform public._avisar_caja_menor(array(select public._personas_caja(v_l.caja_id)),',
  '    perform public._avisar_caja_menor(array[v_l.responsable_id],');

select pg_temp._parche('public._devolver_legalizacion_caja_menor(caja_menor_legalizaciones,text,text)'::regprocedure,
  '  perform public._avisar_caja_menor(array(select public._personas_caja(p_l.caja_id)),',
  '  perform public._avisar_caja_menor(array[p_l.responsable_id],');

select pg_temp._parche('public.legalizacion_de_cuadro(uuid)'::regprocedure,
  '     and (public._a_cargo_de_caja(auth.uid(), l.caja_id) or',
  '     and (l.responsable_id = auth.uid() or');

select pg_temp._parche('public.cancelar_legalizacion_caja_menor(uuid,text)'::regprocedure,
  '  if v_l.id is null or not public._a_cargo_de_caja(auth.uid(), v_l.caja_id) then',
  '  if v_l.id is null or v_l.responsable_id <> auth.uid() then');

select pg_temp._parche('public.listar_legalizaciones_caja_menor(text,boolean)'::regprocedure,
  '             where (not p_solo_mias or l.caja_id in (select public._cajas_a_cargo(v_uid)))',
  '             where (not p_solo_mias or l.responsable_id = v_uid)');

select pg_temp._parche('public.detalle_legalizacion_caja_menor(uuid)'::regprocedure,
  '  if v_l.id is null or (not public._a_cargo_de_caja(auth.uid(), v_l.caja_id)',
  '  if v_l.id is null or (v_l.responsable_id is distinct from auth.uid()');

select pg_temp._parche('public._legalizacion_caja_menor_fila(uuid)'::regprocedure,
  '    ''es_mia'', public._a_cargo_de_caja(auth.uid(), l.caja_id))',
  '    ''es_mia'', l.responsable_id = auth.uid())');

select pg_temp._parche('public._caja_menor_json(uuid)'::regprocedure,
  '                  where l.caja_id = c.id and l.estado = ''borrador'' and public._a_cargo_de_caja(auth.uid(), c.id) limit 1),
    -- Encargados (20270101008700).
    ''encargados'', coalesce((select jsonb_agg(jsonb_build_object(''id'', x.perfil_id, ''nombre'', pe.nombre) order by pe.nombre)
                              from public.caja_menor_encargados x
                              join public.perfiles pe on pe.id = x.perfil_id
                             where x.caja_id = c.id), ''[]''::jsonb),
    ''soy_responsable'', c.responsable_id = auth.uid())',
  '                  where l.caja_id = c.id and l.estado = ''borrador'' and c.responsable_id = auth.uid() limit 1))');

select pg_temp._parche('public._guardar_gastos_caja_menor(uuid,uuid,jsonb)'::regprocedure,
  '    if split_part(v_ruta, ''/'', 1) not in (select x::text from public._personas_caja(
         (select l.caja_id from public.caja_menor_legalizaciones l where l.id = p_legalizacion)) x)',
  '    if split_part(v_ruta, ''/'', 1) <> p_responsable::text');

drop policy caja_menor_gastos_select on public.caja_menor_gastos;
create policy caja_menor_gastos_select on public.caja_menor_gastos for select to authenticated
  using (responsable_id = (select auth.uid())
         or (not borrador and (select public._ve_cajas_menores((select auth.uid())))));

drop policy caja_menor_legalizaciones_select on public.caja_menor_legalizaciones;
create policy caja_menor_legalizaciones_select on public.caja_menor_legalizaciones for select to authenticated
  using (responsable_id = (select auth.uid())
         or (estado <> 'borrador' and (select public._ve_cajas_menores((select auth.uid())))));

drop policy cajas_menores_select on public.cajas_menores;
create policy cajas_menores_select on public.cajas_menores for select to authenticated
  using (responsable_id = (select auth.uid())
         or (select public._ve_cajas_menores((select auth.uid()))));

drop function public._personas_caja(uuid);
drop function public._a_cargo_de_caja(uuid, uuid);
drop function public._legalizaciones_a_cargo(uuid);
drop function public._cajas_a_cargo(uuid);
drop table public.caja_menor_encargados;

commit;
