-- Revisión de requisiciones antes de Compras o Gerencia (decisión de la usuaria,
-- 2026-12-09; la misma capa de la revisión de pagos administrativos, 20270101008900).
--
-- * Por PERSONA: perfiles.revisor_requisiciones_id = quién revisa las requisiciones
--   de esa persona (Admin › Usuarios y accesos). Sin revisor, todo igual que antes.
-- * Con revisor, la requisición NORMAL nace con sus líneas pendientes (no aprobadas:
--   Compras no la ve) y la EXTRAORDINARIA no le avisa a Gerencia ni le aparece. Las
--   dos quedan requisiciones.revision_estado = 'por_revisar' con revisor_id.
-- * El revisor (Elaboración de requisiciones › Por revisar, Mis pendientes y aviso) la PASA:
--   la normal queda aprobada y va a Compras; la extraordinaria pasa a Gerencia. O la
--   DEVUELVE con motivo: quien la pidió la corrige (la normal con Modificar, la
--   extraordinaria con Corregir y reenviar) y vuelve al revisor. Antes de pasarla, el
--   revisor puede cambiar cantidades (las normales, sin pasar el cupo) y observaciones.
-- * Las administrativas no cambian (Subgerencia y SST). El cupo no cambia: las
--   líneas en revisión son pendientes y ya cuentan.
--
-- Va ANTES del código. Reversa en supabase/reversa/.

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

-- ---------------------------------------------------------------- Columnas
alter table public.perfiles
  add column if not exists revisor_requisiciones_id uuid references public.perfiles(id) on delete set null;
alter table public.perfiles drop constraint if exists perfiles_revisor_requisiciones_check;
alter table public.perfiles
  add constraint perfiles_revisor_requisiciones_check check (revisor_requisiciones_id is distinct from id);
comment on column public.perfiles.revisor_requisiciones_id is
  'Quién revisa las requisiciones (normales y extraordinarias) de esta persona antes de Compras o Gerencia (20270101010600).';

-- Sin llaves foráneas: requisiciones ya tiene una hacia perfiles (solicitado_por) y
-- otra dejaría ambiguos los embeds sin nombre de llave.
alter table public.requisiciones
  add column if not exists revision_estado text,
  add column if not exists revisor_id uuid,
  add column if not exists revision_motivo text,
  add column if not exists revisada_por uuid,
  add column if not exists revisada_at timestamptz;
alter table public.requisiciones drop constraint if exists requisiciones_revision_estado_check;
alter table public.requisiciones add constraint requisiciones_revision_estado_check
  check (revision_estado is null or revision_estado in ('por_revisar', 'devuelta', 'revisada'));
create index if not exists requisiciones_por_revisar_idx
  on public.requisiciones (revisor_id) where revision_estado = 'por_revisar';

-- El registro y el detalle muestran "En revisión" / "Devuelta para corregir".
create or replace view public.requisiciones_vista with (security_invoker = true) as
 SELECT r.id, r.numero, r.proyecto_id, pr.codigo AS proyecto_codigo, pr.nombre AS proyecto_nombre,
    r.solicitado_por, pf.nombre AS solicitante_nombre, r.fecha_requerida, r.urgente, r.observaciones,
    r.soporte_url, r.created_at, r.n_lineas, r.estado, r.estado_compra, r.extraordinaria, r.justificacion,
    r.codigo, _fecha_estimada_requisicion(r.id) AS fecha_estimada, r.direccion_entrega, r.administrativa,
    r.dotacion_sst, r.sst_estado, r.revision_estado, r.revision_motivo
   FROM requisiciones r
     LEFT JOIN proyectos pr ON pr.id = r.proyecto_id
     LEFT JOIN perfiles pf ON pf.id = r.solicitado_por;

-- ---------------------------------------------------------------- Tipos de aviso
do $$
declare
  v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'notificaciones_tipo_check';
  if position('requisicion_por_revisar' in v_def) = 0 then
    alter table public.notificaciones drop constraint notificaciones_tipo_check;
    execute 'alter table public.notificaciones add constraint notificaciones_tipo_check '
      || replace(replace(v_def, '}''::text[]', ',requisicion_por_revisar,requisicion_revisada,requisicion_devuelta_revision}''::text[]'),
                 ' NOT VALID', '')
      || ' not valid';
  end if;
end;
$$;

update public.ajustes_correo
   set tipos = tipos || array(select t from unnest(array['requisicion_por_revisar', 'requisicion_devuelta_revision']) t
                               where not (t = any (tipos)));

-- ---------------------------------------------------------------- Ayudas
create or replace function public._revisor_requisiciones(p_uid uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select nullif(p.revisor_requisiciones_id, p_uid) from public.perfiles p where p.id = p_uid
$$;
revoke all on function public._revisor_requisiciones(uuid) from public, anon, authenticated;

-- Manda la requisición a revisión si quien la pidió tiene revisor (normal o
-- extraordinaria, no administrativa). Devuelve true si quedó por revisar.
create or replace function public._enviar_requisicion_a_revision(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
  v_revisor uuid;
begin
  select * into v_r from public.requisiciones where id = p_id for update;
  if v_r.id is null or v_r.administrativa then
    return false;
  end if;
  v_revisor := public._revisor_requisiciones(v_r.solicitado_por);
  if v_revisor is null then
    update public.requisiciones set revision_estado = null where id = p_id and revision_estado is not null;
    return false;
  end if;
  update public.requisiciones
     set revision_estado = 'por_revisar', revisor_id = v_revisor, revision_motivo = null
   where id = p_id;
  perform public._evento_requisicion(p_id, 'por_revisar', null,
    jsonb_build_object('revisa', (select nombre from public.perfiles where id = v_revisor)));
  insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  values (v_revisor, 'requisicion_por_revisar', 'requisicion', p_id,
          case when v_r.extraordinaria then 'Requisición extraordinaria por revisar' else 'Requisición por revisar' end,
          coalesce((select nombre from public.perfiles where id = v_r.solicitado_por), 'Alguien')
            || ' envió la requisición ' || v_r.codigo || ' (' || v_r.n_lineas
            || case when v_r.n_lineas = 1 then ' insumo' else ' insumos' end || '). Revísala y pásala a '
            || case when v_r.extraordinaria then 'Gerencia' else 'Compras' end || ' o devuélvela.');
  return true;
end;
$$;
revoke all on function public._enviar_requisicion_a_revision(uuid) from public, anon, authenticated;

-- Aviso a Gerencia de una extraordinaria por aprobar (el mismo de crear_requisicion_extraordinaria).
create or replace function public._avisar_gerencia_extraordinaria(p_id uuid, p_titulo text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  select pf.id, 'requisicion_extraordinaria', 'requisicion', r.id, p_titulo,
         'Requisición extraordinaria ' || r.codigo || ': ' || r.n_lineas
           || case when r.n_lineas = 1 then ' insumo' else ' insumos' end || ' por encima del presupuesto.'
    from public.requisiciones r
    join public.perfiles pf on true
    left join public.roles ro on ro.id = pf.rol_id
   where r.id = p_id
     and pf.id is distinct from r.solicitado_por
     and pf.id is distinct from auth.uid()
     and ro.clave is distinct from 'administrador'
     and public.tiene_accion(pf.id, 'aprobar_requisiciones_extraordinarias')
     and public.usuario_puede_ver_proyecto(pf.id, r.proyecto_id)
$$;
revoke all on function public._avisar_gerencia_extraordinaria(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- Crear
-- Normal: con revisor, las líneas nacen pendientes (sin revisor, aprobadas como siempre).
select pg_temp._parche('public.crear_requisicion(jsonb,date,boolean,text,text)'::regprocedure,
  $a$p_fecha_requerida, coalesce(p_urgente, false), v_obs, p_soporte_url, v_uid, 'aprobado', now()$a$,
  $b$p_fecha_requerida, coalesce(p_urgente, false), v_obs, p_soporte_url, v_uid,
         case when public._revisor_requisiciones(v_uid) is null then 'aprobado' else 'pendiente' end,
         case when public._revisor_requisiciones(v_uid) is null then now() end$b$);

-- Extraordinaria: con revisor, Gerencia no recibe el aviso al crearla (lo recibe al pasarla el revisor).
select pg_temp._parche('public.crear_requisicion_extraordinaria(jsonb,date,boolean,text)'::regprocedure,
  $a$    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto);

  return jsonb_build_object('id', v_id, 'numero', v_numero,$a$,
  $b$    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto)
    and public._revisor_requisiciones(v_uid) is null;

  return jsonb_build_object('id', v_id, 'numero', v_numero,$b$);

-- Los envoltorios que llama la app (y la requisición en espera) la mandan a revisión.
create or replace function public.crear_requisicion_con_direccion(p_lineas jsonb, p_fecha_requerida date, p_urgente boolean,
  p_observaciones text, p_soporte_url text, p_direccion_entrega text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  r := public.crear_requisicion(p_lineas, p_fecha_requerida, p_urgente, p_observaciones, p_soporte_url);
  perform public._fijar_direccion_requisicion((r ->> 'id')::uuid, p_direccion_entrega);
  if public._enviar_requisicion_a_revision((r ->> 'id')::uuid) then
    r := r || jsonb_build_object('revisa', (select pf.nombre from public.requisiciones q join public.perfiles pf on pf.id = q.revisor_id
                                             where q.id = (r ->> 'id')::uuid));
  end if;
  return r;
end;
$$;

create or replace function public.crear_requisicion_extraordinaria_con_direccion(p_lineas jsonb, p_fecha_requerida date,
  p_urgente boolean, p_justificacion text, p_direccion_entrega text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  r := public.crear_requisicion_extraordinaria(p_lineas, p_fecha_requerida, p_urgente, p_justificacion);
  perform public._fijar_direccion_requisicion((r ->> 'id')::uuid, p_direccion_entrega);
  if public._enviar_requisicion_a_revision((r ->> 'id')::uuid) then
    r := r || jsonb_build_object('revisa', (select pf.nombre from public.requisiciones q join public.perfiles pf on pf.id = q.revisor_id
                                             where q.id = (r ->> 'id')::uuid));
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------- Modificar (normal)
-- Devuelta por el revisor y corregida con Modificar: vuelve al revisor.
create or replace function public.modificar_requisicion_con_direccion(p_id uuid, p_lineas jsonb, p_fecha_requerida date,
  p_urgente boolean, p_observaciones text, p_direccion_entrega text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  perform public.modificar_requisicion(p_id, p_lineas, p_fecha_requerida, p_urgente, p_observaciones);
  perform public._fijar_direccion_requisicion(p_id, p_direccion_entrega);
  if (select revision_estado from public.requisiciones where id = p_id) = 'devuelta' then
    perform public._enviar_requisicion_a_revision(p_id);
  end if;
end;
$$;

-- ---------------------------------------------------------------- Corregir (extraordinaria)
-- Devuelta por Gerencia (líneas rechazadas, 20270101010500) o por el revisor (líneas
-- pendientes): se reemplazan las líneas y vuelve al revisor, o a Gerencia si no hay revisor.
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
  v_revisor text;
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
  if not (
       (v_h.devuelta_at is not null
        and not exists (select 1 from pedidos_insumos where grupo_pedido_id = p_id and estado not in ('rechazado', 'cancelado')))
    or (v_h.revision_estado = 'devuelta'
        and not exists (select 1 from pedidos_insumos where grupo_pedido_id = p_id and estado not in ('pendiente', 'cancelado')))
  ) then
    raise exception 'Solo se corrige una requisición extraordinaria devuelta (por Gerencia o por quien la revisa).';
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
     where p.grupo_pedido_id = p_id and p.estado in ('rechazado', 'pendiente')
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

  -- Las líneas devueltas se reemplazan (no están en ninguna orden de compra). El historial las conserva.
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

  -- Con revisor vuelve a revisión; sin revisor, a Gerencia.
  if public._enviar_requisicion_a_revision(p_id) then
    select pf.nombre into v_revisor from public.requisiciones q join public.perfiles pf on pf.id = q.revisor_id where q.id = p_id;
  else
    perform public._avisar_gerencia_extraordinaria(p_id, 'Requisición extraordinaria corregida por aprobar');
  end if;

  return jsonb_build_object('id', p_id, 'numero', v_h.numero, 'codigo', v_h.codigo)
         || case when v_revisor is not null then jsonb_build_object('revisa', v_revisor) else '{}'::jsonb end;
end;
$$;

revoke all on function public.corregir_requisicion_extraordinaria(uuid, jsonb, date, boolean, text, text) from public, anon;
grant execute on function public.corregir_requisicion_extraordinaria(uuid, jsonb, date, boolean, text, text) to authenticated;

-- ---------------------------------------------------------------- Gerencia no la ve en revisión
select pg_temp._parche('public._resolver_requisicion_sin_proyecto(uuid,text,text)'::regprocedure,
  $a$  if not found then raise exception 'La requisición no existe.'; end if;

  if v_h.extraordinaria then$a$,
  $b$  if not found then raise exception 'La requisición no existe.'; end if;

  -- En revisión antes de Compras o Gerencia (20270101010600).
  if v_h.revision_estado in ('por_revisar', 'devuelta') then
    raise exception 'Esta requisición todavía está en revisión: primero la tiene que pasar quien la revisa.';
  end if;

  if v_h.extraordinaria then$b$);

select pg_temp._parche('public.devolver_requisicion_extraordinaria(uuid,text)'::regprocedure,
  $a$  if not v_h.extraordinaria then
    raise exception 'Solo las requisiciones extraordinarias se devuelven para corregir.';
  end if;$a$,
  $b$  if not v_h.extraordinaria then
    raise exception 'Solo las requisiciones extraordinarias se devuelven para corregir.';
  end if;
  if v_h.revision_estado in ('por_revisar', 'devuelta') then
    raise exception 'Esta requisición todavía está en revisión: primero la tiene que pasar quien la revisa.';
  end if;$b$);

select pg_temp._parche('public.listar_requisiciones_extraordinarias(text,uuid,integer,integer)'::regprocedure,
  $a$       and r.proyecto_id in (select public.proyectos_visibles(v_uid))
       and (p_estado is null or r.estado = p_estado)$a$,
  $b$       and r.proyecto_id in (select public.proyectos_visibles(v_uid))
       and (r.revision_estado is null or r.revision_estado = 'revisada')
       and (p_estado is null or r.estado = p_estado)$b$);

-- ---------------------------------------------------------------- Revisar
create or replace function public.revisar_requisicion(
  p_id uuid,
  p_pasar boolean,
  p_motivo text default null,
  p_cantidades jsonb default null,
  p_observaciones text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r record;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_obs text := nullif(btrim(coalesce(p_observaciones, '')), '');
  v_nombre text;
  v_cambios jsonb := '[]'::jsonb;
  v_factor numeric;
  v_max numeric;
  c record;
  l record;
begin
  if v_uid is null then raise exception 'Inicia sesión.'; end if;
  select * into v_r from public.requisiciones where id = p_id for update;
  if v_r.id is null or (v_r.revisor_id is distinct from v_uid and not public.es_admin(v_uid)) then
    raise exception 'La requisición no existe o no te toca revisarla.';
  end if;
  perform 1 from public.pedidos_insumos where grupo_pedido_id = p_id for update;
  if v_r.revision_estado is distinct from 'por_revisar' or v_r.estado <> 'pendiente' then
    raise exception 'Esta requisición ya no está por revisar (la cancelaron o ya la revisaron). Actualiza la página.';
  end if;
  v_nombre := coalesce((select nombre from public.perfiles where id = v_uid), 'Quien la revisa');

  -- Cambios de quien revisa: cantidades (en la unidad de compra) y observaciones.
  if p_cantidades is not null and jsonb_typeof(p_cantidades) = 'array' and jsonb_array_length(p_cantidades) > 0 then
    perform pg_advisory_xact_lock(hashtext('requisicion:' || v_r.proyecto_id::text));
    for c in select * from jsonb_to_recordset(p_cantidades) as x(id uuid, cantidad numeric) loop
      select p.*, mi.descripcion as insumo into l
        from public.pedidos_insumos p left join public.maestro_insumos mi on mi.id = p.insumo_id
       where p.id = c.id and p.grupo_pedido_id = p_id and p.estado = 'pendiente';
      if l.id is null then
        raise exception 'Uno de los insumos ya no está en la requisición. Actualiza la página.';
      end if;
      if c.cantidad is null or c.cantidad <= 0 or c.cantidad <> trunc(c.cantidad) then
        raise exception 'Las cantidades deben ser números enteros mayores que cero (%).', l.insumo;
      end if;
      v_factor := coalesce(nullif(public._factor_pedido(l.presupuesto_item_id, l.item_apu_id, l.insumo_id), 0), 1);
      if c.cantidad * v_factor = l.cantidad then
        continue;
      end if;
      if not v_r.extraordinaria then
        -- Lo disponible del presupuesto ya descuenta esta misma línea.
        v_max := floor((coalesce(public.disponible_insumo_item(l.presupuesto_item_id, l.insumo_id), 0) + l.cantidad) / v_factor);
        if c.cantidad > v_max then
          raise exception 'La cantidad de "%" supera lo disponible del presupuesto (máximo %).', l.insumo, v_max;
        end if;
      end if;
      update public.pedidos_insumos set cantidad = c.cantidad * v_factor where id = l.id;
      v_cambios := v_cambios || jsonb_build_object('insumo', l.insumo,
        'item', (select codigo from public.presupuesto_items where id = l.presupuesto_item_id),
        'de', round(l.cantidad / v_factor, 2), 'a', c.cantidad);
    end loop;
  end if;
  if v_obs is not null and v_obs is distinct from v_r.observaciones then
    update public.requisiciones set observaciones = v_obs where id = p_id;
    update public.pedidos_insumos set observaciones = v_obs where grupo_pedido_id = p_id and estado = 'pendiente';
  end if;
  if jsonb_array_length(v_cambios) > 0 or (v_obs is not null and v_obs is distinct from v_r.observaciones) then
    perform public._evento_requisicion(p_id, 'modificada_revision', null,
      jsonb_build_object('cambios', v_cambios)
        || case when v_obs is not null and v_obs is distinct from v_r.observaciones
                then jsonb_build_object('observaciones', v_obs) else '{}'::jsonb end);
  end if;

  if coalesce(p_pasar, false) then
    update public.requisiciones
       set revision_estado = 'revisada', revisada_por = v_uid, revisada_at = now(), revision_motivo = v_motivo
     where id = p_id;
    perform public._evento_requisicion(p_id, 'revisada', v_motivo, null);
    if v_r.extraordinaria then
      perform public._avisar_gerencia_extraordinaria(p_id, 'Requisición extraordinaria por aprobar');
    else
      -- Normal: queda aprobada y pasa a Compras, como si hubiera nacido sin revisión.
      update public.pedidos_insumos
         set estado = 'aprobado', resuelto_por = v_uid, resuelto_at = now(), comentario_resolucion = v_motivo
       where grupo_pedido_id = p_id and estado = 'pendiente';
    end if;
    perform public.notificar_una(v_r.solicitado_por, 'requisicion_revisada', 'requisicion', p_id,
      'Requisición ' || v_r.codigo || ' revisada',
      v_nombre || ' la revisó y la pasó a ' || case when v_r.extraordinaria then 'Gerencia' else 'Compras' end || '.'
        || case when jsonb_array_length(v_cambios) > 0 then ' Cambió la cantidad de ' || jsonb_array_length(v_cambios)
                || case when jsonb_array_length(v_cambios) = 1 then ' insumo.' else ' insumos.' end else '' end
        || coalesce(' Comentario: ' || v_motivo, ''));
  else
    if v_motivo is null then raise exception 'Escribe qué hay que corregir.'; end if;
    update public.requisiciones set revision_estado = 'devuelta', revision_motivo = v_motivo where id = p_id;
    perform public._evento_requisicion(p_id, 'devuelta_revision', v_motivo, null);
    perform public.notificar_una(v_r.solicitado_por, 'requisicion_devuelta_revision', 'requisicion', p_id,
      'Requisición ' || v_r.codigo || ' devuelta para corregir',
      v_nombre || ' la devolvió: ' || v_motivo || '. Ábrela y usa '
        || case when v_r.extraordinaria then '«Corregir y reenviar»' else '«Modificar»' end
        || ': vuelve a revisión sin montarla otra vez.');
  end if;
end;
$$;
revoke all on function public.revisar_requisicion(uuid, boolean, text, jsonb, text) from public, anon;
grant execute on function public.revisar_requisicion(uuid, boolean, text, jsonb, text) to authenticated;

-- Las que le toca revisar a quien consulta (el Administrador ve todas), con sus
-- líneas en la unidad de compra. SECURITY DEFINER: el revisor puede no ver el proyecto.
create or replace function public.listar_requisiciones_por_revisar()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean;
  v_res jsonb;
begin
  if v_uid is null then raise exception 'Inicia sesión.'; end if;
  v_admin := public.es_admin(v_uid);
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'codigo', r.codigo, 'extraordinaria', r.extraordinaria,
           'proyecto_codigo', py.codigo, 'proyecto_nombre', py.nombre,
           'solicitante_nombre', sol.nombre, 'revisor_nombre', rev.nombre,
           'created_at', r.created_at, 'fecha_requerida', r.fecha_requerida, 'urgente', r.urgente,
           'observaciones', r.observaciones, 'justificacion', r.justificacion, 'direccion_entrega', r.direccion_entrega,
           'lineas', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'id', p.id,
                      'insumo_codigo', mi.codigo, 'insumo_descripcion', mi.descripcion, 'insumo_um', mi.u_m,
                      'item_codigo', pi.codigo, 'item_descripcion', pi.descripcion,
                      'en_apu', p.item_apu_id is not null,
                      'cantidad', round(p.cantidad / f.factor, 2),
                      -- Lo máximo que se puede pedir (normales): lo disponible más lo de esta línea.
                      'maximo', case when not r.extraordinaria
                                     then floor((coalesce(public.disponible_insumo_item(p.presupuesto_item_id, p.insumo_id), 0)
                                                 + p.cantidad) / f.factor) end)
                    order by pi.codigo, mi.descripcion)
               from public.pedidos_insumos p
               join public.presupuesto_items pi on pi.id = p.presupuesto_item_id
               left join public.maestro_insumos mi on mi.id = p.insumo_id
               cross join lateral (select coalesce(nullif(public._factor_pedido(p.presupuesto_item_id, p.item_apu_id, p.insumo_id), 0), 1) as factor) f
              where p.grupo_pedido_id = r.id and p.estado = 'pendiente'), '[]'::jsonb)
         ) order by r.urgente desc, r.created_at), '[]'::jsonb)
    into v_res
    from public.requisiciones r
    left join public.proyectos py on py.id = r.proyecto_id
    left join public.perfiles sol on sol.id = r.solicitado_por
    left join public.perfiles rev on rev.id = r.revisor_id
   where r.revision_estado = 'por_revisar' and r.estado = 'pendiente'
     and (r.revisor_id = v_uid or v_admin);
  return v_res;
end;
$$;
revoke all on function public.listar_requisiciones_por_revisar() from public, anon;
grant execute on function public.listar_requisiciones_por_revisar() to authenticated;

-- Quién revisa mis requisiciones y si yo reviso las de alguien (pestaña Por revisar).
create or replace function public.info_revision_requisiciones()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'mi_revisor', (select r.nombre from public.perfiles r where r.id = public._revisor_requisiciones(auth.uid())),
    'reviso', exists (select 1 from public.perfiles p where p.revisor_requisiciones_id = auth.uid())
           or exists (select 1 from public.requisiciones r where r.revisor_id = auth.uid() and r.revision_estado = 'por_revisar'),
    'por_revisar', (select count(*) from public.requisiciones r
                     where r.revisor_id = auth.uid() and r.revision_estado = 'por_revisar' and r.estado = 'pendiente'))
$$;
revoke all on function public.info_revision_requisiciones() from public, anon;
grant execute on function public.info_revision_requisiciones() to authenticated;

-- ---------------------------------------------------------------- Mis pendientes
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$   where v_aprobar_pedidos and r.estado = 'pendiente' and not r.extraordinaria and not r.administrativa and r.proyecto_id = any(v_proys)$a$,
  $b$   where v_aprobar_pedidos and r.estado = 'pendiente' and not r.extraordinaria and not r.administrativa and r.proyecto_id = any(v_proys)
     and r.revision_estado is null$b$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$     and r.extraordinaria and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)$a$,
  $b$     and r.extraordinaria and r.estado = 'pendiente' and r.proyecto_id = any(v_proys)
     and (r.revision_estado is null or r.revision_estado = 'revisada')$b$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  -- ------------------------------------------------ Requisiciones extraordinarias por aprobar$a$,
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

  -- ------------------------------------------------ Requisiciones extraordinarias por aprobar$b$);

-- ---------------------------------------------------------------- Admin › Usuarios y accesos
select pg_temp._parche('public.listar_usuarios_accesos()'::regprocedure,
  $a$'revisor_pagos_admin_id', p.revisor_pagos_admin_id,$a$,
  $b$'revisor_pagos_admin_id', p.revisor_pagos_admin_id,
      'revisor_requisiciones_id', p.revisor_requisiciones_id,$b$);

create or replace function public.fijar_revisor_requisiciones(p_usuario uuid, p_revisor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes uuid;
begin
  perform public._exigir_administrador();
  if p_revisor is not null and p_revisor = p_usuario then
    raise exception 'Una persona no puede revisar sus propias requisiciones.';
  end if;
  if p_revisor is not null and not exists (select 1 from public.perfiles where id = p_revisor) then
    raise exception 'La persona que revisa no existe.';
  end if;
  select revisor_requisiciones_id into v_antes from public.perfiles where id = p_usuario for update;
  if not found then
    raise exception 'El usuario no existe.';
  end if;
  if v_antes is not distinct from p_revisor then
    return;
  end if;
  update public.perfiles set revisor_requisiciones_id = p_revisor where id = p_usuario;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('usuario', p_usuario, 'revisor_requisiciones', auth.uid(),
          jsonb_build_object('de', (select nombre from public.perfiles where id = v_antes),
                             'a', (select nombre from public.perfiles where id = p_revisor)));
end;
$$;
revoke all on function public.fijar_revisor_requisiciones(uuid, uuid) from public, anon;
grant execute on function public.fijar_revisor_requisiciones(uuid, uuid) to authenticated;

commit;
