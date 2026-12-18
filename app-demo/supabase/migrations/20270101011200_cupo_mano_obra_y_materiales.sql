-- ---------------------------------------------------------------------------
-- Cupo de los contratos: mano de obra y materiales por separado (2026-12-18,
-- decisión de la usuaria; caso: el suministro de concreto CJ-001-0010 tomó toda
-- la cantidad de 68 ítems y la mano de obra de esos ítems quedó sin cupo).
--
-- Antes cada ítem tenía UN cupo de cantidad para todos los tipos de contrato.
-- Ahora, en un ítem con mano de obra en su APU (_tope_mano_obra_item > 0):
--   * contrato de mano de obra -> usa el cupo de mano de obra (con trabajos
--     como hasta ahora: la completa o cada trabajo);
--   * obra (todo costo)        -> usa los dos (lo incluye todo);
--   * los demás tipos          -> usan el cupo de materiales, y su tope de valor
--     unitario es el valor del ítem menos la mano de obra (entre los dos no se
--     pasan del ítem).
-- Un ítem sin mano de obra sigue con un solo cupo para todos, como antes.
-- Pasarse sigue yendo a Gerencia (20270101010100). Los contratos ya hechos no
-- cambian.
--
-- Parches por texto exacto sobre las funciones vivas (fallan si no lo
-- encuentran). items_presupuesto_para_contrato cambia de columnas: se borra y se
-- crea otra vez (va ANTES del código; el código de antes solo lee las columnas
-- que ya tenía). Reversa en supabase/reversa/.
-- ---------------------------------------------------------------------------

set local lock_timeout = '10s';

-- Lo usado del cupo de un ítem según el tipo de contrato. t = obra (todo costo),
-- moc = mano de obra completa, mot = trabajo (el más contratado, o el pedido),
-- mat = los demás tipos, separado = el ítem tiene mano de obra en su APU.
create or replace function public._cupo_usado(t numeric, moc numeric, mot numeric, mat numeric, separado boolean, tipo text)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when not coalesce(separado, false) then t + moc + mot + mat
    when tipo = 'mano_obra' then t + moc + mot
    when tipo = 'obra' then t + greatest(moc + mot, mat)
    else t + mat
  end
$$;
revoke all on function public._cupo_usado(numeric, numeric, numeric, numeric, boolean, text) from public, anon, authenticated;

-- Lo contratado de un ítem (presupuesto + código, cualquier versión) visto desde
-- una línea de un contrato de ese tipo. Igual que _contratado_linea de 3
-- parámetros cuando el ítem no tiene mano de obra.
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

-- Tope de valor unitario: los tipos que no son obra ni mano de obra, sin la mano
-- de obra del ítem.
create or replace function public._tope_valor_unitario_item(p_presupuesto_item_id uuid, p_tipo_contrato text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case when p_tipo_contrato = 'mano_obra' and m.valor > 0 then least(m.valor, pi.valor_unitario)
              when p_tipo_contrato is distinct from 'obra' and p_tipo_contrato is distinct from 'mano_obra' and m.valor > 0
                then greatest(pi.valor_unitario - least(m.valor, pi.valor_unitario), 0)
              else pi.valor_unitario end
    from presupuesto_items pi
    cross join lateral (select public._tope_mano_obra_item(pi.id) as valor) m
   where pi.id = p_presupuesto_item_id
$$;

-- Parches por texto: solicitud de contrato y otrosí usan el cupo de su tipo.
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
  'v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo);',
  'v_disponible := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_trabajo, v_tipo);');
select pg_temp._parche('_guardar_solicitud_contrato',
  'greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id), 0)',
  'greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id, v_tipo), 0)');
select pg_temp._parche('_normalizar_actividades_otrosi',
  'v_disp := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat);',
  'v_disp := v_pi.cantidad - public._contratado_linea(v_presupuesto, v_pi.codigo, v_cat, c.tipo);');

-- Formulario de la solicitud: además de lo contratado de siempre (todo junto),
-- lo de cada parte, para que la app calcule lo disponible según el tipo.
drop function if exists public.items_presupuesto_para_contrato(uuid);
create function public.items_presupuesto_para_contrato(p_proyecto_id uuid)
returns table(presupuesto_item_id uuid, codigo text, descripcion text, unidad text, cantidad numeric, valor_unitario numeric,
              valor_mano_obra numeric, contratado numeric, disponible numeric, modalidad text,
              contratado_obra numeric, contratado_mano_obra numeric, contratado_materiales numeric)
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
  with partes as (
    select p2.codigo,
           case when c.tipo = 'obra' then 'obra' when c.tipo = 'mano_obra' then 'mo' else 'mat' end as comp,
           ai.mano_obra_categoria_id as cat, sum(ai.cantidad - ai.cantidad_reducida) as total
    from contrato_anexo_items ai
    join contratos c on c.id = ai.contrato_id
    join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
    where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
    group by 1, 2, 3
  ),
  contratado as (
    -- Mano de obra: lo completo + el trabajo más contratado (20270101004400).
    select y.codigo,
           coalesce(sum(y.total) filter (where y.comp = 'obra'), 0) as t,
           coalesce(sum(y.total) filter (where y.comp = 'mo' and y.cat is null), 0)
             + coalesce(max(y.total) filter (where y.cat is not null), 0) as mo,
           coalesce(sum(y.total) filter (where y.comp = 'mat'), 0) as mat
    from partes y
    group by y.codigo
  ),
  mo as (
    select pi.id,
           -- Tope sin herramienta menor (20270101006600, igual que _tope_mano_obra_item).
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
         coalesce(c.t + c.mo + c.mat, 0),
         greatest(pi.cantidad - coalesce(c.t + c.mo + c.mat, 0), 0),
         pi.modalidad,
         coalesce(c.t, 0), coalesce(c.mo, 0), coalesce(c.mat, 0)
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

-- Trabajos de la mano de obra: los contratos de materiales ya no les quitan cupo.
select pg_temp._parche('trabajos_items_contrato',
  $a$    select p2.codigo as k_codigo, ai.mano_obra_categoria_id as k_cat, sum(ai.cantidad - ai.cantidad_reducida) as k_total
      from contrato_anexo_items ai
      join contratos c on c.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
     where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
       and p2.codigo in (select c_codigo from candidatos)$a$,
  $b$    select p2.codigo as k_codigo, ai.mano_obra_categoria_id as k_cat, sum(ai.cantidad - ai.cantidad_reducida) as k_total
      from contrato_anexo_items ai
      join contratos c on c.id = ai.contrato_id
      join presupuesto_items p2 on p2.id = ai.presupuesto_item_id
     where p2.presupuesto_id = v_presupuesto and c.estado <> 'rechazada'
       -- Cupo de mano de obra aparte del de materiales (20270101011200).
       and c.tipo in ('obra', 'mano_obra')
       and p2.codigo in (select c_codigo from candidatos)$b$);

-- Otrosí: lo disponible de cada actividad y del catálogo según el tipo del contrato.
select pg_temp._parche('actividades_para_otrosi',
  $a$    with contratado_cat as (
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
    ),$a$,
  $b$    with partes as (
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
    ),$b$);
