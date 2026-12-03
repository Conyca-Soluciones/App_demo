-- Una requisición por solicitud (2026-12-03, pedido de la usuaria). Desde 20270101008100 lo aprobado de una requisición en
-- espera de insumos nuevos sale de una vez; al aprobar de seguido, cada insumo salía en su propia requisición (43 en
-- 6 minutos). Ahora lo que se va aprobando se suma a la requisición de esa misma solicitud mientras siga por aprobar.
-- Si ya la aprobaron o rechazaron (o SST ya la revisó), lo siguiente sale en otra, que recibe lo demás.
-- Vale para administrativas y extraordinarias. No necesita código nuevo. Reversa en supabase/reversa/ (no separa las
-- que aquí se juntan).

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

-- La requisición de esta espera que sigue por aprobar (la más reciente) y a la que todavía se le puede sumar: mismo
-- proyecto y solicitante, nada resuelto, no en corrección de SST ni ya revisada por SST, y hasta 50 insumos.
create or replace function public._requisicion_abierta_de_espera(p_espera uuid, p_nuevas integer)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select r.id into v_id
    from requisiciones_admin_espera e
    join requisiciones r on r.id = e.requisicion_id
                         or r.id in (select n.requisicion_id from requisiciones_admin_espera_nuevos n where n.espera_id = e.id)
   where e.id = p_espera
     and r.estado = 'pendiente' and r.proyecto_id = e.proyecto_id and r.solicitado_por = e.solicitado_por
     and r.extraordinaria = (e.tipo = 'extraordinaria') and r.dotacion_sst = e.dotacion_sst
     and (r.sst_estado is null or r.sst_estado = 'por_revisar')
     and not exists (select 1 from pedidos_insumos p where p.grupo_pedido_id = r.id and p.estado not in ('pendiente', 'cancelado'))
     and r.n_lineas + p_nuevas <= 50
   order by r.created_at desc
   limit 1;
  if v_id is not null then
    perform 1 from requisiciones where id = v_id and estado = 'pendiente' for update;
    if not found then return null; end if;
  end if;
  return v_id;
end;
$$;
revoke all on function public._requisicion_abierta_de_espera(uuid, integer) from public, anon, authenticated;

-- Suma líneas ({insumo_id, cantidad} y presupuesto_item_id en las extraordinarias) a una requisición por aprobar.
create or replace function public._sumar_a_requisicion(p_id uuid, p_lineas jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  l record;
  v_item uuid;
  v_apu uuid;
  v_n integer;
  v_total integer;
  v_agregados jsonb := '[]'::jsonb;
begin
  select * into r from requisiciones where id = p_id for update;
  for l in select * from jsonb_to_recordset(p_lineas) as x(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric) loop
    if not exists (select 1 from maestro_insumos where id = l.insumo_id) then
      raise exception 'Hay un insumo que no existe en el maestro.';
    end if;
    if r.extraordinaria then
      -- Las mismas reglas de crear_requisicion_extraordinaria.
      v_item := l.presupuesto_item_id;
      v_apu := null;
      if not exists (select 1 from presupuesto_items i join presupuestos p on p.id = i.presupuesto_id
                      where i.id = v_item and p.proyecto_id = r.proyecto_id and p.version_actual_id = i.version_id) then
        raise exception 'Hay un ítem que no es de la versión vigente del presupuesto.';
      end if;
      select ia.id into v_apu from presupuesto_items i join item_apu ia on ia.apu_id = i.apu_id and ia.insumo_id = l.insumo_id
       where i.id = v_item order by ia.id limit 1;
      if l.cantidad is null or l.cantidad <= 0
         or not _cantidad_compra_entera(l.cantidad, _factor_pedido(v_item, v_apu, l.insumo_id)) then
        raise exception 'Todas las cantidades deben ser números enteros mayores que cero, en la unidad de compra del insumo.';
      end if;
      if _conversion_pendiente(v_item, v_apu, l.insumo_id) then
        raise exception 'Falta la conversión de unidad de "%" en el presupuesto: escríbela en el APU del ítem antes de pedirlo.',
          (select descripcion from maestro_insumos where id = l.insumo_id);
      end if;
    else
      v_item := _item_requisicion_administrativa(r.proyecto_id);
      v_apu := null;
      if l.cantidad is null or l.cantidad <= 0 or l.cantidad <> trunc(l.cantidad) then
        raise exception 'Todas las cantidades deben ser números enteros mayores que cero.';
      end if;
    end if;

    update pedidos_insumos set cantidad = cantidad + l.cantidad
     where grupo_pedido_id = p_id and estado = 'pendiente' and insumo_id = l.insumo_id and presupuesto_item_id = v_item;
    get diagnostics v_n = row_count;
    if v_n = 0 then
      insert into pedidos_insumos (grupo_pedido_id, presupuesto_item_id, item_apu_id, insumo_id, cantidad,
                                   fecha_requerida, urgente, observaciones, solicitado_por, estado)
      values (p_id, v_item, v_apu, l.insumo_id, l.cantidad, r.fecha_requerida, r.urgente, r.observaciones, r.solicitado_por, 'pendiente');
    end if;
    v_agregados := v_agregados || jsonb_build_object('insumo', (select descripcion from maestro_insumos where id = l.insumo_id),
                                                     'cantidad', l.cantidad);
  end loop;

  perform _evento_requisicion(p_id, 'modificada', null, jsonb_build_object('insumos_aprobados', true, 'agregados', v_agregados));
  perform _contar_en_avisos_requisicion(p_id);
end;
$$;
revoke all on function public._sumar_a_requisicion(uuid, jsonb) from public, anon, authenticated;

-- El aviso sin leer de quien aprueba dice cuántos insumos tiene AHORA (no se manda otro aviso ni otro correo).
create or replace function public._contar_en_avisos_requisicion(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update notificaciones n
     set mensaje = regexp_replace(n.mensaje, '[0-9]+ insumos?', t.total || case when t.total = 1 then ' insumo' else ' insumos' end)
    from (select count(*) as total from pedidos_insumos where grupo_pedido_id = p_id and estado = 'pendiente') t
   where n.entidad_tipo = 'requisicion' and n.entidad_id = p_id and not n.leida
     and n.tipo in ('requisicion_administrativa_por_aprobar', 'requisicion_extraordinaria');
$$;
revoke all on function public._contar_en_avisos_requisicion(uuid) from public, anon, authenticated;

select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  v_rq uuid;
  v_codigo text;
begin
  select * into e$a$,
$b$  v_rq uuid;
  v_codigo text;
  v_sumada boolean := false;
begin
  select * into e$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  begin
    if v_extra then
      v_res :=$a$,
$b$  begin
    -- Lo que ya salió y sigue por aprobar recibe lo nuevo: una requisición por solicitud (20270101009700).
    v_rq := public._requisicion_abierta_de_espera(p_espera, jsonb_array_length(v_lineas));
    if v_rq is not null then
      perform public._sumar_a_requisicion(v_rq, v_lineas);
      v_sumada := true;
    elsif v_extra then
      v_res :=$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$  v_rq := (v_res->>'id')::uuid;
  v_codigo := coalesce(v_res->>'codigo', 'requisición');
$a$,
$b$  if not v_sumada then v_rq := (v_res->>'id')::uuid; end if;
  v_codigo := coalesce((select codigo from requisiciones where id = v_rq), 'requisición');
$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$         error = null
   where id = p_espera;

  if v_extra then
    perform notificar_una(e.solicitado_por, 'requisicion_extra_espera_enviada'$a$,
$b$         error = null
   where id = p_espera;
  -- Se sumó a una que ya se avisó: otro aviso solo cuando salió lo último.
  if v_sumada and v_quedan > 0 then return; end if;

  if v_extra then
    perform notificar_una(e.solicitado_por, 'requisicion_extra_espera_enviada'$b$);

-- ---------------------------------------------------------------- Las que salieron separadas el 2026-12-03
-- Por solicitud, todo lo que sigue por aprobar queda en la primera. Las demás quedan canceladas, sin insumos y con la
-- nota de a cuál pasaron; sus avisos se quitan. No toca nada ya aprobado, rechazado ni con orden de compra.
do $$
declare
  e record;
  o record;
  v_destino uuid;
  v_codigo text;
begin
  for e in
    select x.id, x.solicitado_por from requisiciones_admin_espera x
     where (select count(distinct r.id) from requisiciones_admin_espera_nuevos n join requisiciones r on r.id = n.requisicion_id
             where n.espera_id = x.id and r.estado = 'pendiente' and r.created_at >= '2026-12-03 05:00:00+00') > 1
     order by x.created_at
  loop
    v_destino := null;
    perform set_config('app.requisicion_por', e.solicitado_por::text, true);
    for o in
      select r.id, r.codigo, r.proyecto_id, r.n_lineas
        from requisiciones r
       where r.id in (select n.requisicion_id from requisiciones_admin_espera_nuevos n where n.espera_id = e.id)
         and r.estado = 'pendiente' and r.created_at >= '2026-12-03 05:00:00+00'
         and not exists (select 1 from pedidos_insumos p where p.grupo_pedido_id = r.id and p.estado <> 'pendiente')
       order by r.numero
         for update
    loop
      if v_destino is null then
        v_destino := o.id; v_codigo := o.codigo;
        continue;
      end if;
      if exists (select 1 from pedidos_insumos a join pedidos_insumos b on b.grupo_pedido_id = v_destino and b.insumo_id = a.insumo_id
                                                                      and b.presupuesto_item_id = a.presupuesto_item_id
                  where a.grupo_pedido_id = o.id)
         or (select count(*) from pedidos_insumos where grupo_pedido_id in (v_destino, o.id)) > 50 then
        continue;  -- insumo repetido o más de 50: se deja aparte
      end if;
      update pedidos_insumos p
         set grupo_pedido_id = v_destino, fecha_requerida = d.fecha_requerida, urgente = d.urgente, observaciones = d.observaciones
        from requisiciones d where d.id = v_destino and p.grupo_pedido_id = o.id;
      update requisiciones_admin_espera_nuevos set requisicion_id = v_destino where requisicion_id = o.id;
      update requisiciones_admin_espera set requisicion_id = v_destino where requisicion_id = o.id;
      perform _evento_requisicion(o.id, 'cancelada', 'Sus insumos se juntaron en ' || v_codigo || ', con lo demás de la misma solicitud.', null);
      delete from notificaciones where entidad_tipo = 'requisicion' and entidad_id = o.id;
    end loop;
    if v_destino is not null then
      perform _evento_requisicion(v_destino, 'modificada', null, jsonb_build_object('juntada', true,
        'insumos', (select count(*) from pedidos_insumos where grupo_pedido_id = v_destino)));
      perform _contar_en_avisos_requisicion(v_destino);
    end if;
  end loop;
  perform set_config('app.requisicion_por', '', true);
end $$;

commit;
