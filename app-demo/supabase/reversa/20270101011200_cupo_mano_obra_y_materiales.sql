-- Reversa de 20270101011200_cupo_mano_obra_y_materiales.sql: vuelve un solo cupo por ítem para todos los
-- tipos de contrato y el tope de antes. Va ANTES de volver al código anterior (el de ahora lee las columnas
-- nuevas de items_presupuesto_para_contrato y sin ellas cuenta todo junto). Los contratos ya pedidos no cambian.

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn text, p_a text, p_b text) returns void
language plpgsql as $f$
declare
  v_oid oid;
  v_def text;
begin
  select p.oid into strict v_oid from pg_proc p where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  if (length(v_def) - length(replace(v_def, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene el texto esperado una sola vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(v_def, p_a, p_b);
end;
$f$;

select pg_temp._parche('_guardar_solicitud_contrato',
  $a$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo);$a$,
  $b$v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo);$b$);
select pg_temp._parche('_guardar_solicitud_contrato',
  $a$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo), 0)$a$,
  $b$greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id), 0)$b$);
select pg_temp._parche('_normalizar_actividades_otrosi',
  $a$v_disp := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo);$a$,
  $b$v_disp := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat);$b$);
select pg_temp._parche('trabajos_items_contrato',
  $a$    select p2.codigo as k_codigo, ai.mano_obra_categoria_id as k_cat, sum(ai.cantidad - ai.cantidad_reducida) as k_total
      from contrato_anexo_items ai
      join contratos c on c.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
     where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
       -- Cupo de mano de obra aparte del de materiales (20270101011200).
       and c.tipo in ('obra', 'mano_obra')
       and p2.codigo in (select c_codigo from candidatos)$a$,
  $b$    select p2.codigo as k_codigo, ai.mano_obra_categoria_id as k_cat, sum(ai.cantidad - ai.cantidad_reducida) as k_total
      from contrato_anexo_items ai
      join contratos c on c.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
     where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
       and p2.codigo in (select c_codigo from candidatos)$b$);
select pg_temp._parche('actividades_para_otrosi',
  $a$    with partes as (
      select p2.codigo,
             case when c2.tipo = 'obra' then 'obra' when c2.tipo = 'mano_obra' then 'mo' else 'mat' end as comp,
             ai.mano_obra_categoria_id as cat, sum(ai.cantidad - ai.cantidad_reducida) as total
        from contrato_anexo_items ai
        join contratos c2 on c2.id = ai.contrato_id
        join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
       where p2.presupuesto_id = v_presupuesto and c2.estado <> 'rechazada'
       group by 1, 2, 3
    ),
    contratado_cat as (
      select codigo, cat, sum(total) as total from partes group by codigo, cat
    ),
    sumas as (
      select codigo,
             coalesce(sum(total) filter (where comp = 'obra'), 0) as t,
             coalesce(sum(total) filter (where comp = 'mo' and cat is null), 0) as moc,
             coalesce(max(total) filter (where cat is not null), 0) as mot,
             coalesce(sum(total) filter (where comp = 'mat'), 0) as mat
        from partes
       group by codigo
    ),
    -- Cupo de mano de obra aparte del de materiales (20270101011200): visto desde
    -- el tipo de este contrato. "completa" = lo que le quita a un trabajo, sin él.
    contratado as (
      select s.codigo,
             public._cupo_usado(s.t, s.moc, s.mot, s.mat, coalesce(sep.valor, 0) > 0, c.tipo) as total,
             public._cupo_usado(s.t, s.moc, 0, s.mat, coalesce(sep.valor, 0) > 0, c.tipo) as completa
        from sumas s
        left join lateral (
          select public._tope_mano_obra_item(pi.id) as valor from presupuesto_items pi
           where pi.version_id = v_version and pi.codigo = s.codigo order by pi.id limit 1) sep on true
    ),$a$,
  $b$    with contratado_cat as (
      select p2.codigo, ai.mano_obra_categoria_id as cat, sum(ai.cantidad - ai.cantidad_reducida) as total
        from contrato_anexo_items ai
        join contratos c2 on c2.id = ai.contrato_id
        join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
       where p2.presupuesto_id = v_presupuesto and c2.estado <> 'rechazada'
       group by p2.codigo, ai.mano_obra_categoria_id
    ),
    contratado as (
      select codigo,
             coalesce(sum(total) filter (where cat is null), 0) + coalesce(max(total) filter (where cat is not null), 0) as total,
             coalesce(sum(total) filter (where cat is null), 0) as completa
        from contratado_cat
       group by codigo
    ),$b$);

create or replace function public._tope_valor_unitario_item(p_presupuesto_item_id uuid, p_tipo_contrato text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case when p_tipo_contrato = 'mano_obra' and m.valor > 0 then least(m.valor, pi.valor_unitario)
              else pi.valor_unitario end
    from presupuesto_items pi
    cross join lateral (select public._tope_mano_obra_item(pi.id) as valor) m
   where pi.id = p_presupuesto_item_id
$$;

drop function if exists public.items_presupuesto_para_contrato(uuid);
create function public.items_presupuesto_para_contrato(p_proyecto_id uuid)
returns table(presupuesto_item_id uuid, codigo text, descripcion text, unidad text, cantidad numeric, valor_unitario numeric,
              valor_mano_obra numeric, contratado numeric, disponible numeric, modalidad text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_presupuesto uuid;
  v_version uuid;
begin
  if not public.tiene_accion(auth.uid(), 'solicitar_contratos') then
    raise exception 'No tienes permiso para solicitar contratos.';
  end if;
  if not public.usuario_puede_ver_proyecto(auth.uid(), p_proyecto_id) then
    raise exception 'No tienes acceso a este proyecto.';
  end if;

  select p.id, p.version_actual_id into v_presupuesto, v_version
  from presupuestos p where p.proyecto_id = p_proyecto_id;
  if v_version is null then
    return;
  end if;

  return query
  with contratado as (
    select y.codigo,
           coalesce(sum(y.total) filter (where y.cat is null), 0)
             + coalesce(max(y.total) filter (where y.cat is not null), 0) as total
    from (
      select p2.codigo, ai.mano_obra_categoria_id as cat, sum(ai.cantidad - ai.cantidad_reducida) as total
      from contrato_anexo_items ai
      join contratos c on c.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
      where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
      group by p2.codigo, ai.mano_obra_categoria_id
    ) y
    group by y.codigo
  ),
  mo as (
    select pi.id,
           round(coalesce(sum(moc.valor_unitario), 0)
             + coalesce(sum(case when ia.concepto_fijo in ('mano_obra_subcontrato', 'mano_obra_administracion')
                              then ia.valor_fijo end), 0), 2) as valor
    from presupuesto_items pi
    join item_apu ia on ia.apu_id = pi.apu_id
    left join mano_obra_categorias moc on moc.id = ia.mano_obra_categoria_id
    where pi.version_id = v_version
    group by pi.id
  )
  select pi.id, pi.codigo, pi.descripcion, pi.unidad, pi.cantidad, pi.valor_unitario,
         least(coalesce(mo.valor, 0), pi.valor_unitario),
         coalesce(c.total, 0),
         greatest(pi.cantidad - coalesce(c.total, 0), 0),
         pi.modalidad
  from presupuesto_items pi
  left join contratado c on c.codigo = pi.codigo
  left join mo on mo.id = pi.id
  where pi.version_id = v_version
    and pi.cantidad > 0
    and pi.valor_unitario > 0
  order by pi.codigo, pi.id;
end;
$$;
revoke all on function public.items_presupuesto_para_contrato(uuid) from public, anon;
grant execute on function public.items_presupuesto_para_contrato(uuid) to authenticated;

drop function if exists public._contratado_linea(uuid, text, uuid, text);
drop function if exists public._cupo_usado(numeric, numeric, numeric, numeric, boolean, text);

commit;
