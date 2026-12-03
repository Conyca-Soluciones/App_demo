-- Reversa de 20270101009500_dotacion_sst.sql: las requisiciones administrativas vuelven a ir directo a Subgerencia. No corre
-- si hay dotación en manos de SST. El rol SST se borra solo si nadie lo tiene.

begin;
set local lock_timeout = '10s';

do $$
begin
  if exists (select 1 from public.requisiciones where dotacion_sst and estado = 'pendiente' and sst_estado <> 'aprobada')
     or exists (select 1 from public.requisiciones_admin_espera where dotacion_sst and estado in ('esperando', 'error')) then
    raise exception 'Hay requisiciones de dotación SST sin revisar: resuélvelas o cancélalas antes.';
  end if;
end $$;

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

-- Cambia la lista de parámetros: se borra la función vieja y se crea la nueva (una sola, para
-- que la API no encuentre dos con el mismo nombre). p_app: la llama la app.
create or replace function pg_temp._cambiar_firma(p_vieja text, p_nueva text, p_a text, p_b text, p_app boolean)
returns void
language plpgsql
as $f$
declare
  d text;
begin
  if to_regprocedure(p_vieja) is null then
    return;
  end if;
  d := replace(pg_get_functiondef(to_regprocedure(p_vieja)), E'\r\n', E'\n');
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene los parámetros esperados.', p_vieja;
  end if;
  execute 'drop function ' || p_vieja;
  execute replace(d, p_a, p_b);
  execute 'revoke all on function ' || p_nueva || ' from public, anon, authenticated';
  if p_app then
    execute 'grant execute on function ' || p_nueva || ' to authenticated';
  end if;
end;
$f$;

-- ---------------------------------------------------------------- Mis pendientes
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
$a$     and r.administrativa and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
     and (not r.dotacion_sst or r.sst_estado = 'aprobada')

  -- ------------------------------------------------ Dotación SST por revisar, y devuelta a quien la pidió (20270101009500)
  union all
  select 'dotacion_sst_por_revisar', 'hacer', r.id, r.proyecto_id,
         'Dotación SST ' || r.codigo,
         r.n_lineas || case when r.n_lineas = 1 then ' insumo' else ' insumos' end
           || case when r.urgente then ' · urgente' else '' end,
         null::numeric, r.created_at, r.solicitado_por, r.fecha_requerida, '/ayf/revision-dotacion-sst'
    from requisiciones r
   where (select public.tiene_accion(p_uid, 'revisar_dotacion_sst'))
     and r.estado = 'pendiente' and r.sst_estado = 'por_revisar' and r.proyecto_id = any(v_proys)
  union all
  select 'mi_dotacion_sst_devuelta', 'hacer', r.id, r.proyecto_id,
         'Dotación SST ' || r.codigo, coalesce(r.sst_observaciones, 'Devuelta por SST'),
         null::numeric, r.sst_revisado_at, r.sst_revisado_por, null::date, '/ayf/requisiciones-administrativas?ver=' || r.id
    from requisiciones r
   where r.estado = 'pendiente' and r.sst_estado = 'devuelta' and r.solicitado_por = p_uid
$a$,
$b$     and r.administrativa and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
$b$);

-- ---------------------------------------------------------------- SST ve FUNCIONAMIENTO (como Subgerencia); los demás proyectos, los que tenga asignados
select pg_temp._parche('public.usuario_puede_ver_proyecto(uuid, uuid)'::regprocedure,
$a$             or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')
             or public.tiene_accion(p_usuario_id, 'revisar_dotacion_sst')))$a$,
$b$             or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')))$b$);
select pg_temp._parche('public.proyectos_visibles(uuid)'::regprocedure,
$a$         or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')
         or public.tiene_accion(p_usuario_id, 'revisar_dotacion_sst'))$a$,
$b$         or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas'))$b$);

-- ---------------------------------------------------------------- Lo que ve quien la pidió
select pg_temp._parche('public.listar_requisiciones_administrativas(integer, integer)'::regprocedure,
$a$             'observaciones', r.observaciones, 'created_at', r.created_at,
             'dotacion_sst', r.dotacion_sst, 'sst_estado', r.sst_estado,
$a$,
$b$             'observaciones', r.observaciones, 'created_at', r.created_at,
$b$);
select pg_temp._parche('public.detalle_requisicion_administrativa(uuid)'::regprocedure,
$a$    'direccion_entrega', v_r.direccion_entrega,
    'dotacion_sst', v_r.dotacion_sst, 'sst_estado', v_r.sst_estado, 'sst_observaciones', v_r.sst_observaciones,
    'sst_revisado_at', v_r.sst_revisado_at,
    'sst_revisado_por', (select x.nombre from public.perfiles x where x.id = v_r.sst_revisado_por),
$a$,
$b$    'direccion_entrega', v_r.direccion_entrega,
$b$);

-- ---------------------------------------------------------------- Subgerencia: solo lo que ya pasó por SST
select pg_temp._parche('public.listar_requisiciones_administrativas_aprobacion(text, integer, integer)'::regprocedure,
$a$           'direccion_entrega', pg.direccion_entrega,
           'dotacion_sst', pg.dotacion_sst, 'sst_estado', pg.sst_estado, 'sst_observaciones', pg.sst_observaciones,
           'sst_revisado_at', pg.sst_revisado_at,
           'sst_revisado_por', (select x.nombre from perfiles x where x.id = pg.sst_revisado_por),
$a$,
$b$           'direccion_entrega', pg.direccion_entrega,
$b$);
select pg_temp._parche('public.listar_requisiciones_administrativas_aprobacion(text, integer, integer)'::regprocedure,
$a$     where r.administrativa
       and (not r.dotacion_sst or r.sst_estado = 'aprobada')
       and r.proyecto_id in$a$,
$b$     where r.administrativa
       and r.proyecto_id in$b$);
select pg_temp._parche('public._resolver_requisicion_sin_proyecto(uuid, text, text)'::regprocedure,
$a$      raise exception 'No autorizado -- las requisiciones administrativas las aprueba Subgerencia.';
    end if;
    if v_h.dotacion_sst and v_h.sst_estado is distinct from 'aprobada' then
      raise exception 'Esta requisición es dotación SST: primero la tiene que revisar SST.';
    end if;
$a$,
$b$      raise exception 'No autorizado -- las requisiciones administrativas las aprueba Subgerencia.';
    end if;
$b$);

-- ---------------------------------------------------------------- Modificar o corregir: si es dotación, vuelve a SST
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  if v_dotacion and (v_cambia_proyecto or v_h.sst_estado is distinct from 'por_revisar') then
    perform public._avisar_dotacion_sst(p_id, v_h.sst_estado is not null);
  end if;
  -- Se le quitó la marca antes de que SST la pasara: Subgerencia todavía no la conocía.
  if not v_dotacion and (v_cambia_proyecto or v_reenviada
                         or (v_h.dotacion_sst and v_h.sst_estado is distinct from 'aprobada')) then
    insert$a$,
$b$  if v_cambia_proyecto or v_reenviada then
    insert$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'codigo', coalesce(v_codigo, v_h.codigo), 'dotacion_sst', v_dotacion)));$a$,
$b$'codigo', coalesce(v_codigo, v_h.codigo))));$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'proyecto_id', v_h.proyecto_id, 'codigo', v_h.codigo, 'dotacion_sst', v_h.dotacion_sst)$a$,
$b$'proyecto_id', v_h.proyecto_id, 'codigo', v_h.codigo)$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$    'reenviada', v_reenviada,
    'corregida_sst', v_dotacion and v_h.sst_estado is not distinct from 'devuelta',
$a$,
$b$    'reenviada', v_reenviada,
$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$urgente = v_urgente, observaciones = v_obs, direccion_entrega = v_dir,
         -- Dotación: cualquier cambio vuelve a pasar por SST (20270101009500). La última observación se conserva.
         dotacion_sst = v_dotacion,
         sst_estado = case when v_dotacion then 'por_revisar' end,
         sst_observaciones = case when v_dotacion then sst_observaciones end,
         sst_revisado_por = null, sst_revisado_at = null
   where id = p_id;$a$,
$b$urgente = v_urgente, observaciones = v_obs, direccion_entrega = v_dir
   where id = p_id;$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$     and not v_cambia_proyecto
     and v_dotacion = v_h.dotacion_sst and v_h.sst_estado is distinct from 'devuelta' then
$a$,
$b$     and not v_cambia_proyecto then
$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  v_cambia_proyecto := v_proyecto is distinct from v_h.proyecto_id;
  v_dotacion := coalesce(p_dotacion_sst, v_h.dotacion_sst);$a$,
$b$  v_cambia_proyecto := v_proyecto is distinct from v_h.proyecto_id;$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  v_reenviada boolean := false;
  v_dotacion boolean;
begin$a$,
$b$  v_reenviada boolean := false;
begin$b$);

-- ---------------------------------------------------------------- En espera de insumos nuevos: la marca viaja con la espera
select pg_temp._parche('public.requisiciones_en_espera_proyecto(uuid)'::regprocedure,
$a$'fecha_requerida', e.fecha_requerida, 'urgente', e.urgente, 'dotacion_sst', e.dotacion_sst,$a$,
$b$'fecha_requerida', e.fecha_requerida, 'urgente', e.urgente,$b$);
select pg_temp._parche('public.mis_requisiciones_en_espera()'::regprocedure,
$a$'urgente', e.urgente, 'dotacion_sst', e.dotacion_sst, 'observaciones', e.observaciones,$a$,
$b$'urgente', e.urgente, 'observaciones', e.observaciones,$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$|| v_codigo || ' y pasó a ' || case when e.dotacion_sst then 'revisión de SST.' else 'aprobación de Subgerencia.' end end$a$,
$b$|| v_codigo || ' y pasó a aprobación de Subgerencia.' end$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$' y pasaron a ' || case when e.dotacion_sst then 'revisión de SST' else 'aprobación de Subgerencia' end || '. ' || v_quedan$a$,
$b$' y pasaron a aprobación de Subgerencia. ' || v_quedan$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$e.urgente, e.observaciones, e.direccion_entrega, e.dotacion_sst);$a$,
$b$e.urgente, e.observaciones, e.direccion_entrega);$b$);
select pg_temp._parche('public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$direccion_entrega, dotacion_sst, lineas)
  values (v_uid, p_proyecto_id, p_fecha_requerida, coalesce(p_urgente, false), v_obs, v_dir, coalesce(p_dotacion_sst, false),$a$,
$b$direccion_entrega, lineas)
  values (v_uid, p_proyecto_id, p_fecha_requerida, coalesce(p_urgente, false), v_obs, v_dir,$b$);

-- ---------------------------------------------------------------- Crear: nace en revisión de SST y a Subgerencia todavía no se le avisa
select pg_temp._parche('public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$p_urgente, p_observaciones, p_direccion_entrega, p_dotacion_sst);$a$,
$b$p_urgente, p_observaciones, p_direccion_entrega);$b$);
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  select codigo into v_codigo from public.requisiciones where id = v_id;
  -- Dotación SST: primero la revisa SST (20270101009500).
  if p_dotacion_sst then
    perform public._avisar_dotacion_sst(v_id, false);
    return jsonb_build_object('id', v_id, 'numero', v_numero, 'codigo', v_codigo);
  end if;
  insert into$a$,
$b$  select codigo into v_codigo from public.requisiciones where id = v_id;
  insert into$b$);
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'insumos', v_total, 'administrativa', true,
                       'dotacion_sst', coalesce(p_dotacion_sst, false))$a$,
$b$'insumos', v_total, 'administrativa', true)$b$);
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$fecha_requerida, urgente, observaciones, administrativa, dotacion_sst, sst_estado)
  values (v_id, v_proyecto, v_uid, p_fecha_requerida, coalesce(p_urgente, false), v_obs, true,
          coalesce(p_dotacion_sst, false), case when p_dotacion_sst then 'por_revisar' end)$a$,
$b$fecha_requerida, urgente, observaciones, administrativa)
  values (v_id, v_proyecto, v_uid, p_fecha_requerida, coalesce(p_urgente, false), v_obs, true)$b$);

-- ---------------------------------------------------------------- Parámetros y objetos
select pg_temp._cambiar_firma('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)',
  'public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)',
  'p_observaciones text, p_direccion_entrega text)', false);
select pg_temp._cambiar_firma('public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text, boolean)',
  'public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)',
  'p_observaciones text, p_direccion_entrega text)', true);
select pg_temp._cambiar_firma('public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text, boolean)',
  'public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)',
  'p_observaciones text, p_direccion_entrega text)', true);
select pg_temp._cambiar_firma('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)',
  'public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT NULL::boolean)',
  'p_observaciones text, p_direccion_entrega text)', true);

drop function if exists public.listar_dotacion_sst(text, integer, integer);
drop function if exists public.revisar_dotacion_sst(uuid, boolean, text);
drop function if exists public._avisar_dotacion_sst(uuid, boolean);

drop view public.requisiciones_vista;
create or replace view public.requisiciones_vista with (security_invoker = true) as
select r.id, r.numero, r.proyecto_id, pr.codigo as proyecto_codigo, pr.nombre as proyecto_nombre,
       r.solicitado_por, pf.nombre as solicitante_nombre, r.fecha_requerida, r.urgente, r.observaciones,
       r.soporte_url, r.created_at, r.n_lineas, r.estado, r.estado_compra, r.extraordinaria, r.justificacion,
       r.codigo, public._fecha_estimada_requisicion(r.id) as fecha_estimada, r.direccion_entrega, r.administrativa
  from public.requisiciones r
  left join public.proyectos pr on pr.id = r.proyecto_id
  left join public.perfiles pf on pf.id = r.solicitado_por;
revoke all on public.requisiciones_vista from anon;
grant select on public.requisiciones_vista to authenticated;

delete from public.rol_permisos where permiso in ('tab.ayf.revisar_dotacion_sst', 'accion.revisar_dotacion_sst');
delete from public.roles r where r.clave = 'sst' and not exists (select 1 from public.perfiles p where p.rol_id = r.id);
update public.ajustes_correo set tipos = array_remove(array_remove(tipos, 'dotacion_sst_por_revisar'), 'dotacion_sst_devuelta');

drop index if exists public.requisiciones_sst;
alter table public.requisiciones drop constraint if exists requisiciones_sst_check;
alter table public.requisiciones
  drop column if exists dotacion_sst, drop column if exists sst_estado, drop column if exists sst_observaciones,
  drop column if exists sst_revisado_por, drop column if exists sst_revisado_at;
alter table public.requisiciones_admin_espera drop column if exists dotacion_sst;

commit;
