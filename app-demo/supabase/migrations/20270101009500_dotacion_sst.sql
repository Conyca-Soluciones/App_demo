-- Dotación SST en las requisiciones administrativas (pedido de la usuaria, 2026-12-03).
--
-- * Casilla "Es dotación SST" al pedir una requisición administrativa. Con ella la requisición
--   pasa SÍ O SÍ por SST antes de Subgerencia: SST la envía a Subgerencia o la devuelve con
--   observaciones a quien la pidió, que la corrige y vuelve a SST. Cualquier cambio posterior
--   (también la corrección de un rechazo de Subgerencia) vuelve a pasar por SST.
-- * requisiciones.sst_estado: por_revisar | devuelta | aprobada (null = no es dotación). El estado de
--   la requisición sigue siendo 'pendiente' mientras SST la tiene.
-- * Rol nuevo SST, pestaña ayf.revisar_dotacion_sst y acción revisar_dotacion_sst.
-- * Las funciones de crear y modificar reciben p_dotacion_sst (opcional: el código anterior sigue
--   funcionando). Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_b in d) > 0 and position(p_a in replace(d, p_b, '')) = 0 then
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

-- ---------------------------------------------------------------- Datos
-- sst_revisado_por va sin llave foránea: una segunda llave hacia perfiles dejaría ambiguos los embeds.
alter table public.requisiciones
  add column if not exists dotacion_sst boolean not null default false,
  add column if not exists sst_estado text,
  add column if not exists sst_observaciones text,
  add column if not exists sst_revisado_por uuid,
  add column if not exists sst_revisado_at timestamptz;
alter table public.requisiciones drop constraint if exists requisiciones_sst_check;
alter table public.requisiciones add constraint requisiciones_sst_check
  check (case when dotacion_sst then administrativa and sst_estado in ('por_revisar', 'devuelta', 'aprobada') and sst_estado is not null
              else sst_estado is null end);
create index if not exists requisiciones_sst on public.requisiciones (sst_estado, created_at) where dotacion_sst;
alter table public.requisiciones_admin_espera add column if not exists dotacion_sst boolean not null default false;

create or replace view public.requisiciones_vista with (security_invoker = true) as
select r.id, r.numero, r.proyecto_id, pr.codigo as proyecto_codigo, pr.nombre as proyecto_nombre,
       r.solicitado_por, pf.nombre as solicitante_nombre, r.fecha_requerida, r.urgente, r.observaciones,
       r.soporte_url, r.created_at, r.n_lineas, r.estado, r.estado_compra, r.extraordinaria, r.justificacion,
       r.codigo, public._fecha_estimada_requisicion(r.id) as fecha_estimada, r.direccion_entrega, r.administrativa, r.dotacion_sst, r.sst_estado
  from public.requisiciones r
  left join public.proyectos pr on pr.id = r.proyecto_id
  left join public.perfiles pf on pf.id = r.solicitado_por;

-- ---------------------------------------------------------------- Rol SST
insert into public.roles (clave, nombre, es_sistema, orden)
select 'sst', 'SST', true, 125
where not exists (select 1 from public.roles where clave = 'sst');
-- Las tres pestañas de A&F son las que tienen todos los roles.
insert into public.rol_permisos (rol_id, permiso)
select r.id, p.permiso
  from public.roles r
 cross join (values ('tab.ayf.revisar_dotacion_sst'), ('accion.revisar_dotacion_sst'),
                    ('tab.ayf.requisiciones_administrativas'), ('tab.ayf.pagos_administrativos'), ('tab.ayf.terceros')) p(permiso)
 where r.clave = 'sst'
on conflict do nothing;

-- ---------------------------------------------------------------- Avisos (también por correo)
do $$
declare
  d text := (select pg_get_constraintdef(oid) from pg_constraint
              where conrelid = 'public.notificaciones'::regclass and conname = 'notificaciones_tipo_check');
begin
  if position('dotacion_sst_por_revisar' in d) = 0 then
    if position('''{' in d) = 0 then
      raise exception 'notificaciones_tipo_check no tiene la forma esperada.';
    end if;
    alter table public.notificaciones drop constraint notificaciones_tipo_check;
    execute 'alter table public.notificaciones add constraint notificaciones_tipo_check '
            || replace(d, '''{', '''{dotacion_sst_por_revisar,dotacion_sst_devuelta,');
  end if;
end $$;
update public.ajustes_correo
   set tipos = tipos || array['dotacion_sst_por_revisar', 'dotacion_sst_devuelta']
 where not ('dotacion_sst_por_revisar' = any (tipos));

-- A quienes revisan dotación y ven el proyecto.
create or replace function public._avisar_dotacion_sst(p_id uuid, p_corregida boolean)
returns void
language sql
security definer
set search_path = public
as $$
  insert into notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  select pf.id, 'dotacion_sst_por_revisar', 'requisicion', rq.id,
         'Dotación SST' || case when rq.urgente then ' URGENTE' else '' end || case when p_corregida then ' corregida' else '' end || ' por revisar',
         'Requisición ' || rq.codigo || ' (' || coalesce(py.codigo || ' - ', '') || py.nombre || '), pedida por '
           || coalesce(sol.nombre, 'sin nombre') || ', para el ' || to_char(rq.fecha_requerida, 'DD/MM/YYYY')
           || '. Revísala y envíala a Subgerencia o devuélvela.'
    from requisiciones rq
    join proyectos py on py.id = rq.proyecto_id
    left join perfiles sol on sol.id = rq.solicitado_por
    cross join perfiles pf
    left join roles r on r.id = pf.rol_id
   where rq.id = p_id
     and pf.id is distinct from rq.solicitado_por
     and r.clave is distinct from 'administrador'
     and tiene_accion(pf.id, 'revisar_dotacion_sst')
     and usuario_puede_ver_proyecto(pf.id, rq.proyecto_id);
$$;
revoke all on function public._avisar_dotacion_sst(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- Revisión de SST
create or replace function public.revisar_dotacion_sst(p_id uuid, p_enviar boolean, p_observaciones text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r record;
  v_obs text := nullif(btrim(coalesce(p_observaciones, '')), '');
  v_proyecto text;
begin
  if v_uid is null or not tiene_accion(v_uid, 'revisar_dotacion_sst') then
    raise exception 'No tienes permiso para revisar la dotación SST.';
  end if;
  if p_enviar is null then raise exception 'Elige enviar a Subgerencia o devolver.'; end if;
  if not p_enviar and v_obs is null then
    raise exception 'Escribe las observaciones: es lo que debe corregir quien la pidió.';
  end if;
  if length(v_obs) > 1000 then raise exception 'Las observaciones pueden tener máximo 1.000 caracteres.'; end if;

  select * into v_r from requisiciones where id = p_id for update;
  if not found or not v_r.dotacion_sst or not usuario_puede_ver_proyecto(v_uid, v_r.proyecto_id) then
    raise exception 'La requisición no existe, no es dotación SST o no tienes acceso a su proyecto.';
  end if;
  if v_r.estado <> 'pendiente' or v_r.sst_estado <> 'por_revisar' then
    raise exception 'Esta requisición ya no está por revisar (la revisaron, la cancelaron o la están corrigiendo). Actualiza la página.';
  end if;

  update requisiciones
     set sst_estado = case when p_enviar then 'aprobada' else 'devuelta' end,
         sst_observaciones = v_obs, sst_revisado_por = v_uid, sst_revisado_at = now()
   where id = p_id;
  perform _evento_requisicion(p_id, case when p_enviar then 'sst_revisada' else 'sst_devuelta' end, v_obs, null);

  if not p_enviar then
    perform notificar_una(v_r.solicitado_por, 'dotacion_sst_devuelta', 'requisicion', p_id,
      'SST devolvió tu requisición ' || v_r.codigo,
      'Observaciones de SST: ' || v_obs || ' Corrígela en Requisiciones administrativas y vuelve a SST con el mismo número.');
    return;
  end if;

  select coalesce(codigo || ' - ', '') || nombre into v_proyecto from proyectos where id = v_r.proyecto_id;
  insert into notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  select pf.id, 'requisicion_administrativa_por_aprobar', 'requisicion', p_id,
         case when v_r.urgente then 'Requisición administrativa URGENTE por aprobar' else 'Requisición administrativa por aprobar' end,
         'Requisición ' || v_r.codigo || ' (' || v_proyecto || '), dotación revisada por SST: ' || v_r.n_lineas
           || case when v_r.n_lineas = 1 then ' insumo' else ' insumos' end || ' para el ' || to_char(v_r.fecha_requerida, 'DD/MM/YYYY') || '.'
    from perfiles pf
    left join roles r on r.id = pf.rol_id
   where pf.id is distinct from v_uid
     and r.clave is distinct from 'administrador'
     and tiene_accion(pf.id, 'aprobar_requisiciones_administrativas')
     and usuario_puede_ver_proyecto(pf.id, v_r.proyecto_id);
end;
$$;
revoke all on function public.revisar_dotacion_sst(uuid, boolean, text) from public, anon;
grant execute on function public.revisar_dotacion_sst(uuid, boolean, text) to authenticated;

-- Bandeja de SST. p_estado: por_revisar | devuelta | aprobada (las que SST envió) | null = todas.
create or replace function public.listar_dotacion_sst(p_estado text default null, p_offset integer default 0, p_limite integer default 51)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or not tiene_pestana(v_uid, 'ayf.revisar_dotacion_sst') then
    raise exception 'No tienes acceso a Revisión de dotación SST.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', pg.id, 'codigo', pg.codigo, 'proyecto_codigo', pr.codigo, 'proyecto_nombre', pr.nombre,
             'funcionamiento', coalesce(pr.funcionamiento, false),
             'solicitante_nombre', (select x.nombre from perfiles x where x.id = pg.solicitado_por),
             'created_at', pg.created_at, 'fecha_requerida', pg.fecha_requerida, 'urgente', pg.urgente, 'estado', pg.estado,
             'observaciones', pg.observaciones, 'direccion_entrega', pg.direccion_entrega,
             'dotacion_sst', true, 'sst_estado', pg.sst_estado, 'sst_observaciones', pg.sst_observaciones,
             'sst_revisado_at', pg.sst_revisado_at,
             'sst_revisado_por', (select x.nombre from perfiles x where x.id = pg.sst_revisado_por),
             'lineas', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'id', p.id, 'insumo_codigo', mi.codigo, 'insumo_descripcion', mi.descripcion,
                                 'insumo_um', mi.u_m, 'cantidad', p.cantidad, 'estado', p.estado) order by p.created_at, p.id), '[]'::jsonb)
                          from pedidos_insumos p left join maestro_insumos mi on mi.id = p.insumo_id
                         where p.grupo_pedido_id = pg.id)
           ) order by pg.ord)
      from (select r.*, row_number() over (order by
                     case when p_estado = 'por_revisar' then r.urgente end desc nulls last,
                     case when p_estado = 'por_revisar' then r.created_at end asc,
                     r.created_at desc, r.id) as ord
              from requisiciones r
             where r.dotacion_sst
               and r.proyecto_id in (select proyectos_visibles(v_uid))
               and (p_estado is null or (r.sst_estado = p_estado and (p_estado = 'aprobada' or r.estado = 'pendiente')))
             order by ord
            offset greatest(coalesce(p_offset, 0), 0)
             limit least(greatest(coalesce(p_limite, 51), 1), 201)) pg
      join proyectos pr on pr.id = pg.proyecto_id), '[]'::jsonb);
end;
$$;
revoke all on function public.listar_dotacion_sst(text, integer, integer) from public, anon;
grant execute on function public.listar_dotacion_sst(text, integer, integer) to authenticated;

-- ---------------------------------------------------------------- p_dotacion_sst en crear y modificar
select pg_temp._cambiar_firma('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text)',
  'public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)',
  'p_observaciones text, p_direccion_entrega text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)', false);
select pg_temp._cambiar_firma('public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text)',
  'public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text, boolean)',
  'p_observaciones text, p_direccion_entrega text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)', true);
select pg_temp._cambiar_firma('public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text)',
  'public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text, boolean)',
  'p_observaciones text, p_direccion_entrega text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT false)', true);
select pg_temp._cambiar_firma('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text)',
  'public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)',
  'p_observaciones text, p_direccion_entrega text)',
  'p_observaciones text, p_direccion_entrega text, p_dotacion_sst boolean DEFAULT NULL::boolean)', true);

-- ---------------------------------------------------------------- Crear: nace en revisión de SST y a Subgerencia todavía no se le avisa
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$fecha_requerida, urgente, observaciones, administrativa)
  values (v_id, v_proyecto, v_uid, p_fecha_requerida, coalesce(p_urgente, false), v_obs, true)$a$,
$b$fecha_requerida, urgente, observaciones, administrativa, dotacion_sst, sst_estado)
  values (v_id, v_proyecto, v_uid, p_fecha_requerida, coalesce(p_urgente, false), v_obs, true,
          coalesce(p_dotacion_sst, false), case when p_dotacion_sst then 'por_revisar' end)$b$);
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'insumos', v_total, 'administrativa', true)$a$,
$b$'insumos', v_total, 'administrativa', true,
                       'dotacion_sst', coalesce(p_dotacion_sst, false))$b$);
select pg_temp._parche('public._crear_requisicion_administrativa(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  select codigo into v_codigo from public.requisiciones where id = v_id;
  insert into$a$,
$b$  select codigo into v_codigo from public.requisiciones where id = v_id;
  -- Dotación SST: primero la revisa SST (20270101009500).
  if p_dotacion_sst then
    perform public._avisar_dotacion_sst(v_id, false);
    return jsonb_build_object('id', v_id, 'numero', v_numero, 'codigo', v_codigo);
  end if;
  insert into$b$);
select pg_temp._parche('public.crear_requisicion_administrativa_con_direccion(uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$p_urgente, p_observaciones, p_direccion_entrega);$a$,
$b$p_urgente, p_observaciones, p_direccion_entrega, p_dotacion_sst);$b$);

-- ---------------------------------------------------------------- En espera de insumos nuevos: la marca viaja con la espera
select pg_temp._parche('public.crear_requisicion_administrativa_en_espera(uuid, jsonb, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$direccion_entrega, lineas)
  values (v_uid, p_proyecto_id, p_fecha_requerida, coalesce(p_urgente, false), v_obs, v_dir,$a$,
$b$direccion_entrega, dotacion_sst, lineas)
  values (v_uid, p_proyecto_id, p_fecha_requerida, coalesce(p_urgente, false), v_obs, v_dir, coalesce(p_dotacion_sst, false),$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$e.urgente, e.observaciones, e.direccion_entrega);$a$,
$b$e.urgente, e.observaciones, e.direccion_entrega, e.dotacion_sst);$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$' y pasaron a aprobación de Subgerencia. ' || v_quedan$a$,
$b$' y pasaron a ' || case when e.dotacion_sst then 'revisión de SST' else 'aprobación de Subgerencia' end || '. ' || v_quedan$b$);
select pg_temp._parche('public._enviar_requisicion_espera(uuid)'::regprocedure,
$a$|| v_codigo || ' y pasó a aprobación de Subgerencia.' end$a$,
$b$|| v_codigo || ' y pasó a ' || case when e.dotacion_sst then 'revisión de SST.' else 'aprobación de Subgerencia.' end end$b$);
select pg_temp._parche('public.mis_requisiciones_en_espera()'::regprocedure,
$a$'urgente', e.urgente, 'observaciones', e.observaciones,$a$,
$b$'urgente', e.urgente, 'dotacion_sst', e.dotacion_sst, 'observaciones', e.observaciones,$b$);
select pg_temp._parche('public.requisiciones_en_espera_proyecto(uuid)'::regprocedure,
$a$'fecha_requerida', e.fecha_requerida, 'urgente', e.urgente,$a$,
$b$'fecha_requerida', e.fecha_requerida, 'urgente', e.urgente, 'dotacion_sst', e.dotacion_sst,$b$);

-- ---------------------------------------------------------------- Modificar o corregir: si es dotación, vuelve a SST
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  v_reenviada boolean := false;
begin$a$,
$b$  v_reenviada boolean := false;
  v_dotacion boolean;
begin$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  v_cambia_proyecto := v_proyecto is distinct from v_h.proyecto_id;$a$,
$b$  v_cambia_proyecto := v_proyecto is distinct from v_h.proyecto_id;
  v_dotacion := coalesce(p_dotacion_sst, v_h.dotacion_sst);$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$     and not v_cambia_proyecto then
$a$,
$b$     and not v_cambia_proyecto
     and v_dotacion = v_h.dotacion_sst and v_h.sst_estado is distinct from 'devuelta' then
$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$urgente = v_urgente, observaciones = v_obs, direccion_entrega = v_dir
   where id = p_id;$a$,
$b$urgente = v_urgente, observaciones = v_obs, direccion_entrega = v_dir,
         -- Dotación: cualquier cambio vuelve a pasar por SST (20270101009500). La última observación se conserva.
         dotacion_sst = v_dotacion,
         sst_estado = case when v_dotacion then 'por_revisar' end,
         sst_observaciones = case when v_dotacion then sst_observaciones end,
         sst_revisado_por = null, sst_revisado_at = null
   where id = p_id;$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$    'reenviada', v_reenviada,
$a$,
$b$    'reenviada', v_reenviada,
    'corregida_sst', v_dotacion and v_h.sst_estado is not distinct from 'devuelta',
$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'proyecto_id', v_h.proyecto_id, 'codigo', v_h.codigo)$a$,
$b$'proyecto_id', v_h.proyecto_id, 'codigo', v_h.codigo, 'dotacion_sst', v_h.dotacion_sst)$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$'codigo', coalesce(v_codigo, v_h.codigo))));$a$,
$b$'codigo', coalesce(v_codigo, v_h.codigo), 'dotacion_sst', v_dotacion)));$b$);
select pg_temp._parche('public.modificar_requisicion_administrativa(uuid, uuid, jsonb, date, boolean, text, text, boolean)'::regprocedure,
$a$  if v_cambia_proyecto or v_reenviada then
    insert$a$,
$b$  if v_dotacion and (v_cambia_proyecto or v_h.sst_estado is distinct from 'por_revisar') then
    perform public._avisar_dotacion_sst(p_id, v_h.sst_estado is not null);
  end if;
  -- Se le quitó la marca antes de que SST la pasara: Subgerencia todavía no la conocía.
  if not v_dotacion and (v_cambia_proyecto or v_reenviada
                         or (v_h.dotacion_sst and v_h.sst_estado is distinct from 'aprobada')) then
    insert$b$);

-- ---------------------------------------------------------------- Subgerencia: solo lo que ya pasó por SST
select pg_temp._parche('public._resolver_requisicion_sin_proyecto(uuid, text, text)'::regprocedure,
$a$      raise exception 'No autorizado -- las requisiciones administrativas las aprueba Subgerencia.';
    end if;
$a$,
$b$      raise exception 'No autorizado -- las requisiciones administrativas las aprueba Subgerencia.';
    end if;
    if v_h.dotacion_sst and v_h.sst_estado is distinct from 'aprobada' then
      raise exception 'Esta requisición es dotación SST: primero la tiene que revisar SST.';
    end if;
$b$);
select pg_temp._parche('public.listar_requisiciones_administrativas_aprobacion(text, integer, integer)'::regprocedure,
$a$     where r.administrativa
       and r.proyecto_id in$a$,
$b$     where r.administrativa
       and (not r.dotacion_sst or r.sst_estado = 'aprobada')
       and r.proyecto_id in$b$);
select pg_temp._parche('public.listar_requisiciones_administrativas_aprobacion(text, integer, integer)'::regprocedure,
$a$           'direccion_entrega', pg.direccion_entrega,
$a$,
$b$           'direccion_entrega', pg.direccion_entrega,
           'dotacion_sst', pg.dotacion_sst, 'sst_estado', pg.sst_estado, 'sst_observaciones', pg.sst_observaciones,
           'sst_revisado_at', pg.sst_revisado_at,
           'sst_revisado_por', (select x.nombre from perfiles x where x.id = pg.sst_revisado_por),
$b$);

-- ---------------------------------------------------------------- Lo que ve quien la pidió
select pg_temp._parche('public.detalle_requisicion_administrativa(uuid)'::regprocedure,
$a$    'direccion_entrega', v_r.direccion_entrega,
$a$,
$b$    'direccion_entrega', v_r.direccion_entrega,
    'dotacion_sst', v_r.dotacion_sst, 'sst_estado', v_r.sst_estado, 'sst_observaciones', v_r.sst_observaciones,
    'sst_revisado_at', v_r.sst_revisado_at,
    'sst_revisado_por', (select x.nombre from public.perfiles x where x.id = v_r.sst_revisado_por),
$b$);
select pg_temp._parche('public.listar_requisiciones_administrativas(integer, integer)'::regprocedure,
$a$             'observaciones', r.observaciones, 'created_at', r.created_at,
$a$,
$b$             'observaciones', r.observaciones, 'created_at', r.created_at,
             'dotacion_sst', r.dotacion_sst, 'sst_estado', r.sst_estado,
$b$);

-- ---------------------------------------------------------------- SST ve FUNCIONAMIENTO (como Subgerencia); los demás proyectos, los que tenga asignados
select pg_temp._parche('public.proyectos_visibles(uuid)'::regprocedure,
$a$         or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas'))$a$,
$b$         or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')
         or public.tiene_accion(p_usuario_id, 'revisar_dotacion_sst'))$b$);
select pg_temp._parche('public.usuario_puede_ver_proyecto(uuid, uuid)'::regprocedure,
$a$             or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')))$a$,
$b$             or public.tiene_accion(p_usuario_id, 'aprobar_requisiciones_administrativas')
             or public.tiene_accion(p_usuario_id, 'revisar_dotacion_sst')))$b$);

-- ---------------------------------------------------------------- Mis pendientes
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
$a$     and r.administrativa and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
$a$,
$b$     and r.administrativa and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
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
$b$);

commit;
