-- Reversa de 20270101011300_obra_mano_obra_aparte.sql: una obra vuelve a contar siempre a todo costo. Va ANTES
-- de volver al código anterior (el de ahora manda y lee contratos.mano_obra_aparte). Borra la columna: los
-- contratos de obra que la tenían marcada pasan a consumir los dos cupos (materiales y mano de obra).

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn text, p_a text, p_b text, p_veces integer default 1) returns void
language plpgsql as $f$
declare
  v_oid oid;
  v_def text;
begin
  select p.oid into strict v_oid from pg_proc p where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  if (length(v_def) - length(replace(v_def, p_a, ''))) / length(p_a) <> p_veces then
    raise exception '% no tiene el texto esperado % vez/veces: %', p_fn, p_veces, left(p_a, 120);
  end if;
  execute replace(v_def, p_a, p_b);
end;
$f$;

select pg_temp._parche('_guardar_solicitud_contrato',
  $a$  d jsonb;
  -- Obra con la mano de obra en otro contrato (20270101011300).
  v_mo_aparte boolean := coalesce((p_datos->>'mano_obra_aparte')::boolean, false);
  v_tipo_cupo text;
begin$a$,
  $b$  d jsonb;
begin$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$  -- Solo una obra lleva la mano de obra aparte; entonces cuenta como materiales.
  v_mo_aparte := v_mo_aparte and v_tipo = 'obra';
  v_tipo_cupo := public._tipo_cupo_contrato(v_tipo, v_mo_aparte);
$a$,
  $b$$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$public._motivo_linea_no_lista(v_pi.id, v_tipo_cupo, $a$,
  $b$public._motivo_linea_no_lista(v_pi.id, v_tipo, $b$, 2);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$v_tope := public._tope_linea_contrato(v_pi.id, v_tipo_cupo, v_trabajo);$a$,
  $b$v_tope := public._tope_linea_contrato(v_pi.id, v_tipo, v_trabajo);$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo_cupo);$a$,
  $b$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo);$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$public._tope_linea_contrato(pi.id, v_tipo_cupo, moc.id),$a$,
  $b$public._tope_linea_contrato(pi.id, v_tipo, moc.id),$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo_cupo), 0)$a$,
  $b$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo), 0)$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$      mano_obra_aparte = v_mo_aparte,
$a$,
  $b$$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$      estado, sobre_tope_justificacion, mano_obra_aparte
    ) values ($a$,
  $b$      estado, sobre_tope_justificacion
    ) values ($b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$case when v_sobre_tope then v_justificacion end,
      v_mo_aparte
    )$a$,
  $b$case when v_sobre_tope then v_justificacion end
    )$b$);

select pg_temp._parche('items_presupuesto_para_contrato',
  $a$case when c.tipo = 'obra' and not c.mano_obra_aparte then 'obra'$a$,
  $b$case when c.tipo = 'obra' then 'obra'$b$);

select pg_temp._parche('trabajos_items_contrato',
  $a$       and (c.tipo = 'mano_obra' or (c.tipo = 'obra' and not c.mano_obra_aparte))
$a$,
  $b$       and c.tipo in ('obra', 'mano_obra')
$b$);

select pg_temp._parche('actividades_para_otrosi',
  $a$  select id, proyecto_id, tipo, anexo_tipo, public._tipo_cupo_contrato(tipo, mano_obra_aparte) as tipo_cupo
    into c from contratos where id = p_contrato_id;$a$,
  $b$  select id, proyecto_id, tipo, anexo_tipo into c from contratos where id = p_contrato_id;$b$);
select pg_temp._parche('actividades_para_otrosi',
  $a$case when c2.tipo = 'obra' and not c2.mano_obra_aparte then 'obra'$a$,
  $b$case when c2.tipo = 'obra' then 'obra'$b$);
select pg_temp._parche('actividades_para_otrosi',
  $a$coalesce(sep.valor, 0) > 0, c.tipo_cupo)$a$,
  $b$coalesce(sep.valor, 0) > 0, c.tipo)$b$, 2);
select pg_temp._parche('actividades_para_otrosi',
  $a$'tipo', c.tipo, 'tipo_cupo', c.tipo_cupo, 'tiene_presupuesto'$a$,
  $b$'tipo', c.tipo, 'tiene_presupuesto'$b$, 2);

select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$  select id, proyecto_id, tipo, anexo_tipo, public._tipo_cupo_contrato(tipo, mano_obra_aparte) as tipo_cupo
    into c from contratos where id = p_contrato_id;$a$,
  $b$  select id, proyecto_id, tipo, anexo_tipo into c from contratos where id = p_contrato_id;$b$);
select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$v_tope := public._tope_valor_unitario_item(v_pi.id, c.tipo_cupo);$a$,
  $b$v_tope := public._tope_valor_unitario_item(v_pi.id, c.tipo);$b$);
select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo_cupo);$a$,
  $b$public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo);$b$);

create or replace function public._contratado_linea(p_presupuesto_id uuid, p_codigo text, p_trabajo uuid, p_tipo text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select case when co.tipo = 'obra' then 'obra' when co.tipo = 'mano_obra' then 'mo' else 'mat' end as comp,
           ai.mano_obra_categoria_id as cat, sum(ai.cantidad - ai.cantidad_reducida) as total
      from contrato_anexo_items ai
      join contratos co on co.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
     where p2.presupuesto_id = p_presupuesto_id and p2.codigo = p_codigo
       and co.estado <> 'rechazada'
     group by 1, 2
  )
  select public._cupo_usado(
    coalesce((select sum(total) from c where comp = 'obra'), 0),
    coalesce((select sum(total) from c where comp = 'mo' and cat is null), 0),
    case when p_trabajo is null then coalesce((select max(total) from c where cat is not null), 0)
         else coalesce((select sum(total) from c where cat = p_trabajo), 0) end,
    coalesce((select sum(total) from c where comp = 'mat'), 0),
    coalesce(public._tope_mano_obra_item((
      select pi.id from presupuesto_items pi join presupuestos p on p.version_actual_id = pi.version_id
       where p.id = p_presupuesto_id and pi.codigo = p_codigo order by pi.id limit 1)), 0) > 0,
    p_tipo)
$$;
revoke all on function public._contratado_linea(uuid, text, uuid, text) from public, anon, authenticated;

drop function if exists public._tipo_cupo_contrato(text, boolean);
alter table public.contratos drop column if exists mano_obra_aparte;

commit;
