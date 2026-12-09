-- Reversa de 20270101010600_revision_requisiciones.sql: quita la revisión de
-- requisiciones. Lo que estaba en revisión sigue su camino: las normales quedan
-- aprobadas (pasan a Compras) y las extraordinarias quedan por aprobar en Gerencia.
begin;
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


update public.pedidos_insumos p set estado = 'aprobado', resuelto_at = now()
  from public.requisiciones r
 where r.id = p.grupo_pedido_id and r.revision_estado in ('por_revisar', 'devuelta')
   and not r.extraordinaria and p.estado = 'pendiente';

select pg_temp._parche('public.listar_usuarios_accesos()'::regprocedure,
  $b$'revisor_pagos_admin_id', p.revisor_pagos_admin_id,
      'revisor_requisiciones_id', p.revisor_requisiciones_id,$b$,
  $a$'revisor_pagos_admin_id', p.revisor_pagos_admin_id,$a$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $b$  -- ------------------------------------------------ Requisiciones por revisar (20270101010600)
  union all
  select 'requisicion_por_revisar', 'hacer', r.id, r.proyecto_id,
         case when r.extraordinaria then 'Requisición extraordinaria ' else 'Requisición ' end || r.codigo,
         concat_ws(' · ', pf.nombre, r.n_lineas || case when r.n_lineas = 1 then ' insumo' else ' insumos' end,
                   case when r.urgente then 'urgente' end),
         null::numeric, r.created_at, r.solicitado_por, r.fecha_requerida, '/almacen?revisar=' || r.id
    from requisiciones r
    left join perfiles pf on pf.id = r.solicitado_por
   where r.revisor_id = p_uid and r.revision_estado = 'por_revisar' and r.estado = 'pendiente'

  -- ------------------------------------------------ Lo mío: requisición devuelta por quien la revisa (20270101010600)
  union all
  select 'mi_requisicion_devuelta', 'hacer', r.id, r.proyecto_id,
         case when r.extraordinaria then 'Requisición extraordinaria ' else 'Requisición ' end || r.codigo,
         coalesce(nullif(r.revision_motivo, ''), 'Devuelta para corregir'),
         null::numeric, r.created_at, r.revisor_id, r.fecha_requerida, '/almacen/registro-requisiciones/' || r.id
    from requisiciones r
   where r.solicitado_por = p_uid and r.revision_estado = 'devuelta' and r.estado = 'pendiente'

  -- ------------------------------------------------ Requisiciones extraordinarias por aprobar$b$,
  $a$  -- ------------------------------------------------ Requisiciones extraordinarias por aprobar$a$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $b$     and r.extraordinaria and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
     and (r.revision_estado is null or r.revision_estado = 'revisada')$b$,
  $a$     and r.extraordinaria and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)$a$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $b$   where v_aprobar_pedidos and r.estado = 'pendiente' and not r.extraordinaria and not r.administrativa and r.proyecto_id = any(v_proys)
     and r.revision_estado is null$b$,
  $a$   where v_aprobar_pedidos and r.estado = 'pendiente' and not r.extraordinaria and not r.administrativa and r.proyecto_id = any(v_proys)$a$);

select pg_temp._parche('public.listar_requisiciones_extraordinarias(text,uuid,integer,integer)'::regprocedure,
  $b$       and r.proyecto_id in (select public.proyectos_visibles(v_uid))
       and (r.revision_estado is null or r.revision_estado = 'revisada')
       and (p_estado is null or r.estado = p_estado)$b$,
  $a$       and r.proyecto_id in (select public.proyectos_visibles(v_uid))
       and (p_estado is null or r.estado = p_estado)$a$);

select pg_temp._parche('public.devolver_requisicion_extraordinaria(uuid,text)'::regprocedure,
  $b$  if not v_h.extraordinaria then
    raise exception 'Solo las requisiciones extraordinarias se devuelven para corregir.';
  end if;
  if v_h.revision_estado in ('por_revisar', 'devuelta') then
    raise exception 'Esta requisición todavía está en revisión: primero la tiene que pasar quien la revisa.';
  end if;$b$,
  $a$  if not v_h.extraordinaria then
    raise exception 'Solo las requisiciones extraordinarias se devuelven para corregir.';
  end if;$a$);

select pg_temp._parche('public._resolver_requisicion_sin_proyecto(uuid,text,text)'::regprocedure,
  $b$  if not found then raise exception 'La requisición no existe.'; end if;

  -- En revisión antes de Compras o Gerencia (20270101010600).
  if v_h.revision_estado in ('por_revisar', 'devuelta') then
    raise exception 'Esta requisición todavía está en revisión: primero la tiene que pasar quien la revisa.';
  end if;

  if v_h.extraordinaria then$b$,
  $a$  if not found then raise exception 'La requisición no existe.'; end if;

  if v_h.extraordinaria then$a$);

select pg_temp._parche('public.crear_requisicion_extraordinaria(jsonb,date,boolean,text)'::regprocedure,
  $b$    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto)
    and public._revisor_requisiciones(v_uid) is null;

  return jsonb_build_object('id', v_id, 'numero', v_numero,$b$,
  $a$    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto);

  return jsonb_build_object('id', v_id, 'numero', v_numero,$a$);

select pg_temp._parche('public.crear_requisicion(jsonb,date,boolean,text,text)'::regprocedure,
  $b$p_fecha_requerida, coalesce(p_urgente, false), v_obs, p_soporte_url, v_uid,
         case when public._revisor_requisiciones(v_uid) is null then 'aprobado' else 'pendiente' end,
         case when public._revisor_requisiciones(v_uid) is null then now() end$b$,
  $a$p_fecha_requerida, coalesce(p_urgente, false), v_obs, p_soporte_url, v_uid, 'aprobado', now()$a$);

create or replace function public.corregir_requisicion_extraordinaria(
  p_id uuid,
  p_lineas jsonb,
  p_fecha_requerida date,
  p_urgente boolean,
  p_justificacion text,
  p_direccion_entrega text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_h record;
  v_just text := nullif(btrim(coalesce(p_justificacion, '')), '');
  v_total int;
  v_proyectos int;
  v_proyecto uuid;
  v_lineas jsonb;
  v_cambios jsonb;
  l record;
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if not public.tiene_pestana(v_uid, 'tecnico.pedidos') then
    raise exception 'No tienes permiso para crear requisiciones (pestaña Elaboración de requisiciones).';
  end if;

  select * into v_h from requisiciones where id = p_id for update;
  if not found then raise exception 'La requisición no existe.'; end if;
  if not v_h.extraordinaria then raise exception 'Esta requisición no es extraordinaria.'; end if;
  if v_h.solicitado_por is distinct from v_uid then
    raise exception 'Solo quien hizo la requisición la puede corregir.';
  end if;
  perform 1 from pedidos_insumos where grupo_pedido_id = p_id for update;
  if v_h.devuelta_at is null
     or exists (select 1 from pedidos_insumos where grupo_pedido_id = p_id and estado not in ('rechazado', 'cancelado')) then
    raise exception 'Solo se corrige una requisición extraordinaria que Gerencia devolvió.';
  end if;

  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  if v_just is null then raise exception 'Escribe por qué se necesita más de lo presupuestado.'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Agrega al menos un insumo a la requisición.';
  end if;
  if jsonb_array_length(p_lineas) > 50 then
    raise exception 'Una requisición puede tener máximo 50 insumos.';
  end if;
  if p_fecha_requerida is null then raise exception 'La fecha requerida es obligatoria.'; end if;
  if p_fecha_requerida < (now() at time zone 'America/Bogota')::date then
    raise exception 'La fecha requerida no puede ser anterior a hoy.';
  end if;

  -- Cada línea con su ítem, su presupuesto y (si está) la línea del APU (igual que al crear).
  select jsonb_agg(jsonb_build_object(
           'presupuesto_item_id', x.presupuesto_item_id, 'insumo_id', x.insumo_id, 'cantidad', x.cantidad,
           'proyecto_id', pr.proyecto_id, 'version_actual_id', pr.version_actual_id, 'version_id', pi.version_id,
           'item_apu_id', (select ia.id from item_apu ia
                            where ia.apu_id = pi.apu_id and ia.insumo_id = x.insumo_id
                            order by ia.id limit 1)))
    into v_lineas
    from jsonb_to_recordset(p_lineas) as x(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric)
    left join presupuesto_items pi on pi.id = x.presupuesto_item_id
    left join presupuestos pr on pr.id = pi.presupuesto_id;

  select count(*)::int, count(distinct proyecto_id)::int, (array_agg(proyecto_id))[1]
    into v_total, v_proyectos, v_proyecto
    from jsonb_to_recordset(v_lineas) as t(proyecto_id uuid);

  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(proyecto_id uuid) where proyecto_id is null) then
    raise exception 'Hay un ítem del presupuesto que no existe.';
  end if;
  if v_proyectos <> 1 or v_proyecto is distinct from v_h.proyecto_id then
    raise exception 'Todos los ítems deben ser del proyecto de la requisición.';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(version_actual_id uuid, version_id uuid)
              where version_id is distinct from version_actual_id) then
    raise exception 'Hay un ítem que no es de la versión vigente del presupuesto.';
  end if;
  if (select count(distinct (insumo_id, presupuesto_item_id))
        from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid)) <> v_total then
    raise exception 'Hay un insumo repetido para el mismo ítem del presupuesto.';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(insumo_id uuid)
              where not exists (select 1 from maestro_insumos mi where mi.id = t.insumo_id)) then
    raise exception 'Hay un insumo que no existe en el maestro.';
  end if;
  for l in select * from jsonb_to_recordset(v_lineas)
             as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid) loop
    if l.cantidad is null or l.cantidad <= 0
       or not public._cantidad_compra_entera(l.cantidad, public._factor_pedido(l.presupuesto_item_id, l.item_apu_id, l.insumo_id)) then
      raise exception 'Todas las cantidades deben ser números enteros mayores que cero, en la unidad de compra del insumo.';
    end if;
    if public._conversion_pendiente(l.presupuesto_item_id, l.item_apu_id, l.insumo_id) then
      raise exception 'Falta la conversión de unidad de "%" en el presupuesto: escríbela en el APU del ítem antes de pedirlo.',
        (select descripcion from public.maestro_insumos where id = l.insumo_id);
    end if;
    if not public.usuario_tiene_acceso_a_item(l.presupuesto_item_id) then
      raise exception 'No tienes acceso al proyecto de este ítem.';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtext('requisicion:' || v_proyecto::text));

  -- Qué cambió frente a lo devuelto (para el historial), en la unidad de compra.
  with antes as (
    select p.insumo_id::text || '|' || p.presupuesto_item_id::text as k, mi.descripcion as insumo, pi.codigo as item,
           round(p.cantidad / nullif(public._factor_pedido(p.presupuesto_item_id, p.item_apu_id, p.insumo_id), 0), 2) as cantidad
      from pedidos_insumos p
      join maestro_insumos mi on mi.id = p.insumo_id
      join presupuesto_items pi on pi.id = p.presupuesto_item_id
     where p.grupo_pedido_id = p_id and p.estado = 'rechazado'
  ), despues as (
    select t.insumo_id::text || '|' || t.presupuesto_item_id::text as k, mi.descripcion as insumo, pi.codigo as item,
           round(t.cantidad / nullif(public._factor_pedido(t.presupuesto_item_id, t.item_apu_id, t.insumo_id), 0), 2) as cantidad
      from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid)
      join maestro_insumos mi on mi.id = t.insumo_id
      join presupuesto_items pi on pi.id = t.presupuesto_item_id
  )
  select jsonb_build_object(
           'agregados', coalesce((select jsonb_agg(jsonb_build_object('insumo', d.insumo, 'item', d.item, 'cantidad', d.cantidad))
                                    from despues d where not exists (select 1 from antes a where a.k = d.k)), '[]'::jsonb),
           'quitados', coalesce((select jsonb_agg(jsonb_build_object('insumo', a.insumo, 'item', a.item, 'cantidad', a.cantidad))
                                   from antes a where not exists (select 1 from despues d where d.k = a.k)), '[]'::jsonb),
           'cambios', coalesce((select jsonb_agg(jsonb_build_object('insumo', d.insumo, 'item', d.item, 'de', a.cantidad, 'a', d.cantidad))
                                  from despues d join antes a on a.k = d.k where a.cantidad is distinct from d.cantidad), '[]'::jsonb))
    into v_cambios;

  -- Las líneas devueltas se reemplazan (no están en ninguna orden de compra: las
  -- devolvió Gerencia antes de pasar a Compras). El historial las conserva.
  delete from pedidos_insumos where grupo_pedido_id = p_id;

  insert into pedidos_insumos
    (grupo_pedido_id, presupuesto_item_id, item_apu_id, insumo_id, cantidad,
     fecha_requerida, urgente, observaciones, solicitado_por)
  select p_id, t.presupuesto_item_id, t.item_apu_id, t.insumo_id, t.cantidad,
         p_fecha_requerida, coalesce(p_urgente, false), v_just, v_uid
    from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid);

  update requisiciones
     set fecha_requerida = p_fecha_requerida, urgente = coalesce(p_urgente, false),
         observaciones = v_just, justificacion = v_just, devuelta_at = null, devuelta_por = null
   where id = p_id;
  perform public._fijar_direccion_requisicion(p_id, p_direccion_entrega);

  perform public._evento_requisicion(p_id, 'modificada', null,
    v_cambios || jsonb_build_object('insumos', v_total, 'reenviada', true, 'extraordinaria', true));

  insert into notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  select pf.id, 'requisicion_extraordinaria', 'requisicion', p_id,
         'Requisición extraordinaria corregida por aprobar',
         'Requisición extraordinaria ' || v_h.codigo || ' corregida: ' || v_total
           || case when v_total = 1 then ' insumo' else ' insumos' end || ' por encima del presupuesto.'
  from perfiles pf
  left join roles r on r.id = pf.rol_id
  where pf.id is distinct from v_uid
    and r.clave is distinct from 'administrador'
    and public.tiene_accion(pf.id, 'aprobar_requisiciones_extraordinarias')
    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto);

  return jsonb_build_object('id', p_id, 'numero', v_h.numero, 'codigo', v_h.codigo);
end;
$$;

create or replace function public.crear_requisicion_con_direccion(p_lineas jsonb, p_fecha_requerida date, p_urgente boolean,
  p_observaciones text, p_soporte_url text, p_direccion_entrega text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  r := public.crear_requisicion(p_lineas, p_fecha_requerida, p_urgente, p_observaciones, p_soporte_url);
  perform public._fijar_direccion_requisicion((r ->> 'id')::uuid, p_direccion_entrega);
  return r;
end;
$$;

create or replace function public.crear_requisicion_extraordinaria_con_direccion(p_lineas jsonb, p_fecha_requerida date,
  p_urgente boolean, p_justificacion text, p_direccion_entrega text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  r := public.crear_requisicion_extraordinaria(p_lineas, p_fecha_requerida, p_urgente, p_justificacion);
  perform public._fijar_direccion_requisicion((r ->> 'id')::uuid, p_direccion_entrega);
  return r;
end;
$$;

create or replace function public.modificar_requisicion_con_direccion(p_id uuid, p_lineas jsonb, p_fecha_requerida date,
  p_urgente boolean, p_observaciones text, p_direccion_entrega text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  perform public.modificar_requisicion(p_id, p_lineas, p_fecha_requerida, p_urgente, p_observaciones);
  perform public._fijar_direccion_requisicion(p_id, p_direccion_entrega);
end;
$$;

drop function if exists public.fijar_revisor_requisiciones(uuid, uuid);
drop function if exists public.listar_requisiciones_por_revisar();
drop function if exists public.revisar_requisicion(uuid, boolean, text, jsonb, text);
drop function if exists public.info_revision_requisiciones();
drop function if exists public._avisar_gerencia_extraordinaria(uuid, text);
drop function if exists public._enviar_requisicion_a_revision(uuid);
drop function if exists public._revisor_requisiciones(uuid);

drop view public.requisiciones_vista;
create view public.requisiciones_vista with (security_invoker = true) as
 SELECT r.id, r.numero, r.proyecto_id, pr.codigo AS proyecto_codigo, pr.nombre AS proyecto_nombre,
    r.solicitado_por, pf.nombre AS solicitante_nombre, r.fecha_requerida, r.urgente, r.observaciones,
    r.soporte_url, r.created_at, r.n_lineas, r.estado, r.estado_compra, r.extraordinaria, r.justificacion,
    r.codigo, _fecha_estimada_requisicion(r.id) AS fecha_estimada, r.direccion_entrega, r.administrativa,
    r.dotacion_sst, r.sst_estado
   FROM requisiciones r
     LEFT JOIN proyectos pr ON pr.id = r.proyecto_id
     LEFT JOIN perfiles pf ON pf.id = r.solicitado_por;
grant all on public.requisiciones_vista to authenticated, service_role;

drop index if exists public.requisiciones_por_revisar_idx;
alter table public.requisiciones drop constraint if exists requisiciones_revision_estado_check;
alter table public.requisiciones
  drop column if exists revisada_at, drop column if exists revisada_por, drop column if exists revision_motivo,
  drop column if exists revisor_id, drop column if exists revision_estado;
alter table public.perfiles drop constraint if exists perfiles_revisor_requisiciones_check;
alter table public.perfiles drop column if exists revisor_requisiciones_id;
-- Los tipos de aviso nuevos se quedan en notificaciones_tipo_check y ajustes_correo (no estorban).
commit;
