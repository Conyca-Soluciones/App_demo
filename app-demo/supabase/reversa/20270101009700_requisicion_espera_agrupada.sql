-- Reversa de 20270101009700_requisicion_espera_agrupada.sql: cada insumo aprobado vuelve a salir en su propia requisición. No separa las que se juntaron.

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

select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$         error = null
   where id = p_espera;
  -- Se sumó a una que ya se avisó: otro aviso solo cuando salió lo último.
  if v_sumada and v_quedan > 0 then return; end if;

  if v_extra then
    perform notificar_una(e.solicitado_por, 'requisicion_extra_espera_enviada'$a$,
$b$         error = null
   where id = p_espera;

  if v_extra then
    perform notificar_una(e.solicitado_por, 'requisicion_extra_espera_enviada'$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  if not v_sumada then v_rq := (v_res->>'id')::uuid; end if;
  v_codigo := coalesce((select codigo from requisiciones where id = v_rq), 'requisición');
$a$,
$b$  v_rq := (v_res->>'id')::uuid;
  v_codigo := coalesce(v_res->>'codigo', 'requisición');
$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  begin
    -- Lo que ya salió y sigue por aprobar recibe lo nuevo: una requisición por solicitud (20270101009700).
    v_rq := public._requisicion_abierta_de_espera(p_espera, jsonb_array_length(v_lineas));
    if v_rq is not null then
      perform public._sumar_a_requisicion(v_rq, v_lineas);
      v_sumada := true;
    elsif v_extra then
      v_res :=$a$,
$b$  begin
    if v_extra then
      v_res :=$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  v_rq uuid;
  v_codigo text;
  v_sumada boolean := false;
begin
  select * into e$a$,
$b$  v_rq uuid;
  v_codigo text;
begin
  select * into e$b$);

drop function if exists public._requisicion_abierta_de_espera(uuid, integer);
drop function if exists public._sumar_a_requisicion(uuid, jsonb);
drop function if exists public._contar_en_avisos_requisicion(uuid);

commit;
