-- ---------------------------------------------------------------------------
-- Contrato de obra con la mano de obra en otro contrato (2026-12-21, decisión
-- del usuario; caso: el suministro de concreto CJ-001-0010 pasa a contrato de
-- obra para que el IVA vaya sobre el AIU, y la mano de obra de sus ítems va en
-- el CJ-001-0011).
--
-- La solicitud de un contrato de OBRA pregunta "¿Se van a montar otros
-- contratos para estos ítems, como uno de mano de obra?"
-- (contratos.mano_obra_aparte). Si sí, el contrato sigue siendo de obra (minuta,
-- documentos, póliza, AIU), pero ante el presupuesto cuenta como los demás
-- tipos (materiales, 20270101011200):
--   * usa el cupo de materiales, no el de mano de obra;
--   * su tope de valor unitario es el ítem menos la mano de obra;
--   * la modalidad del ítem no lo frena (un ítem de subcontrato de mano de obra
--     puede ir en él), como un suministro.
-- Por dentro es el "tipo de cupo" 'obra_materiales' (_tipo_cupo_contrato), que
-- _cupo_usado, _tope_valor_unitario_item y _motivo_item_no_listo ya tratan como
-- "los demás tipos". Sin la casilla, obra sigue a todo costo como antes.
--
-- Cambiar el tipo de un contrato se hace como siempre: quien lo pidió pulsa
-- "Modificar solicitud" y lo corrige en el formulario.
--
-- Parches por texto exacto sobre las funciones vivas (fallan si no lo
-- encuentran). Va ANTES del código (la app manda y lee la columna nueva).
-- Reversa en supabase/reversa/.
-- ---------------------------------------------------------------------------

set local lock_timeout = '10s';

alter table public.contratos add column if not exists mano_obra_aparte boolean not null default false;
comment on column public.contratos.mano_obra_aparte is
  'Contrato de obra cuya mano de obra va en otro contrato: ante el presupuesto cuenta como materiales (20270101011300).';

-- Cómo cuenta un contrato ante el presupuesto (cupo, tope y modalidad).
create or replace function public._tipo_cupo_contrato(p_tipo text, p_mano_obra_aparte boolean)
returns text
language sql
immutable
set search_path = public
as $$
  select case when p_tipo = 'obra' and coalesce(p_mano_obra_aparte, false) then 'obra_materiales' else p_tipo end
$$;
revoke all on function public._tipo_cupo_contrato(text, boolean) from public, anon, authenticated;

-- Lo contratado de un ítem visto desde una línea de un contrato de ese tipo de
-- cupo: una obra con la mano de obra aparte cuenta en materiales.
create or replace function public._contratado_linea(p_presupuesto_id uuid, p_codigo text, p_trabajo uuid, p_tipo text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select case when co.tipo = 'obra' and not co.mano_obra_aparte then 'obra' when co.tipo = 'mano_obra' then 'mo' else 'mat' end as comp,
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

-- Parches por texto. p_veces = cuántas veces debe estar el texto (todas se cambian).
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

-- 1. Solicitud de contrato: guarda la casilla y revisa ítems, topes y cupo con el
--    tipo de cupo.
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$  d jsonb;
begin
  if not public.tiene_accion(auth.uid(), 'solicitar_contratos') then$a$,
  $b$  d jsonb;
  -- Obra con la mano de obra en otro contrato (20270101011300).
  v_mo_aparte boolean := coalesce((p_datos->>'mano_obra_aparte')::boolean, false);
  v_tipo_cupo text;
begin
  if not public.tiene_accion(auth.uid(), 'solicitar_contratos') then$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$    raise exception 'Tipo de contrato no válido.';
  end if;
$a$,
  $b$    raise exception 'Tipo de contrato no válido.';
  end if;
  -- Solo una obra lleva la mano de obra aparte; entonces cuenta como materiales.
  v_mo_aparte := v_mo_aparte and v_tipo = 'obra';
  v_tipo_cupo := public._tipo_cupo_contrato(v_tipo, v_mo_aparte);
$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$public._motivo_linea_no_lista(v_pi.id, v_tipo, $a$,
  $b$public._motivo_linea_no_lista(v_pi.id, v_tipo_cupo, $b$, 2);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$v_tope := public._tope_linea_contrato(v_pi.id, v_tipo, v_trabajo);$a$,
  $b$v_tope := public._tope_linea_contrato(v_pi.id, v_tipo_cupo, v_trabajo);$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo);$a$,
  $b$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo_cupo);$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$public._tope_linea_contrato(pi.id, v_tipo, moc.id),$a$,
  $b$public._tope_linea_contrato(pi.id, v_tipo_cupo, moc.id),$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo), 0)$a$,
  $b$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo_cupo), 0)$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$      datos_tipo = v_datos_tipo,
      enviado_at = now()$a$,
  $b$      datos_tipo = v_datos_tipo,
      mano_obra_aparte = v_mo_aparte,
      enviado_at = now()$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$      correo_notificacion, observaciones, domicilio_departamento, datos_tipo,
      estado, sobre_tope_justificacion
    ) values ($a$,
  $b$      correo_notificacion, observaciones, domicilio_departamento, datos_tipo,
      estado, sobre_tope_justificacion, mano_obra_aparte
    ) values ($b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$      case when v_sobre_tope then 'por_autorizar' else 'pre_aprobacion' end, case when v_sobre_tope then v_justificacion end
    )$a$,
  $b$      case when v_sobre_tope then 'por_autorizar' else 'pre_aprobacion' end, case when v_sobre_tope then v_justificacion end,
      v_mo_aparte
    )$b$);

-- 2. Formulario de la solicitud: lo contratado de cada parte.
select pg_temp._parche('items_presupuesto_para_contrato',
  $a$case when c.tipo = 'obra' then 'obra'$a$,
  $b$case when c.tipo = 'obra' and not c.mano_obra_aparte then 'obra'$b$);

-- 3. Trabajos de la mano de obra: una obra con la mano de obra aparte no les quita cupo.
select pg_temp._parche('trabajos_items_contrato',
  $a$       and c.tipo in ('obra', 'mano_obra')
$a$,
  $b$       and (c.tipo = 'mano_obra' or (c.tipo = 'obra' and not c.mano_obra_aparte))
$b$);

-- 4. Otrosí: lo disponible y el tope según el tipo de cupo del contrato.
select pg_temp._parche('actividades_para_otrosi',
  $a$  select id, proyecto_id, tipo, anexo_tipo into c from contratos where id = p_contrato_id;$a$,
  $b$  select id, proyecto_id, tipo, anexo_tipo, public._tipo_cupo_contrato(tipo, mano_obra_aparte) as tipo_cupo
    into c from contratos where id = p_contrato_id;$b$);
select pg_temp._parche('actividades_para_otrosi',
  $a$case when c2.tipo = 'obra' then 'obra'$a$,
  $b$case when c2.tipo = 'obra' and not c2.mano_obra_aparte then 'obra'$b$);
select pg_temp._parche('actividades_para_otrosi',
  $a$coalesce(sep.valor, 0) > 0, c.tipo)$a$,
  $b$coalesce(sep.valor, 0) > 0, c.tipo_cupo)$b$, 2);
select pg_temp._parche('actividades_para_otrosi',
  $a$'tipo', c.tipo, 'tiene_presupuesto'$a$,
  $b$'tipo', c.tipo, 'tipo_cupo', c.tipo_cupo, 'tiene_presupuesto'$b$, 2);

select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$  select id, proyecto_id, tipo, anexo_tipo into c from contratos where id = p_contrato_id;$a$,
  $b$  select id, proyecto_id, tipo, anexo_tipo, public._tipo_cupo_contrato(tipo, mano_obra_aparte) as tipo_cupo
    into c from contratos where id = p_contrato_id;$b$);
select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$v_tope := public._tope_valor_unitario_item(v_pi.id, c.tipo);$a$,
  $b$v_tope := public._tope_valor_unitario_item(v_pi.id, c.tipo_cupo);$b$);
select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo);$a$,
  $b$public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo_cupo);$b$);
