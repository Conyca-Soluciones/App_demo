-- Revisión de pagos administrativos antes de Gerencia (decisiones de la usuaria,
-- 2026-12-01). Caso: Angie Campis arma cuadros de pagos y nóminas que Sandra Amaya
-- (Subgerencia) debe revisar antes de que lleguen a Aprobación de pagos.
--
-- * Por PERSONA: perfiles.revisor_pagos_admin_id = quién revisa los pagos
--   administrativos de esa persona (Admin › Usuarios y accesos). Sin revisor, todo
--   sigue igual (directo a Gerencia).
-- * Cuadro de pagos y nómina (no caja menor, que ya tiene su revisión). Al enviar
--   (crear, modificar o corregir) con revisor, queda 'por_revisar' SIN pagos: no sale
--   en Aprobación de pagos ni en los consolidados. El revisor lo pasa a Gerencia (ahí
--   se crean los pagos, por aprobar) o lo devuelve con motivo ('devuelta'): quien lo
--   hizo lo corrige y lo reenvía (vuelve al revisor) o lo cancela. El revisor no edita.
-- * revisor_id del cuadro = el revisor al momento de enviarlo (si cambian el revisor
--   después, lo ya enviado sigue con el de antes).
-- Solo agrega; los ajustes a funciones vivas son parches por texto exacto.
-- Reversa en supabase/reversa/.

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
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) > 1 then
    raise exception '% tiene el texto esperado más de una vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

-- ---------------------------------------------------------------- Columnas
alter table public.perfiles
  add column if not exists revisor_pagos_admin_id uuid references public.perfiles(id) on delete set null;
alter table public.perfiles drop constraint if exists perfiles_revisor_pagos_admin_check;
alter table public.perfiles
  add constraint perfiles_revisor_pagos_admin_check check (revisor_pagos_admin_id is distinct from id);
comment on column public.perfiles.revisor_pagos_admin_id is
  'Quién revisa los pagos administrativos (cuadro y nómina) de esta persona antes de Gerencia; null = van directo.';
-- Sin grant de lectura: se lee por funciones (listar_usuarios_accesos, _revisor_pagos_admin).

alter table public.requisiciones_admin
  add column if not exists revisor_id uuid references public.perfiles(id) on delete set null,
  add column if not exists revisada_por uuid references public.perfiles(id) on delete set null,
  add column if not exists revisada_en timestamptz,
  add column if not exists devuelta_por uuid references public.perfiles(id) on delete set null,
  add column if not exists devuelta_en timestamptz,
  add column if not exists motivo_devolucion text;
create index if not exists requisiciones_admin_revisor_idx
  on public.requisiciones_admin (revisor_id) where estado = 'por_revisar';

alter table public.requisiciones_admin drop constraint requisiciones_admin_estado_check;
alter table public.requisiciones_admin add constraint requisiciones_admin_estado_check
  check (estado = any (array['por_revisar', 'devuelta', 'por_aprobar', 'aprobada', 'rechazada', 'cancelada']));

-- Avisos nuevos.
alter table public.notificaciones drop constraint notificaciones_tipo_check;
alter table public.notificaciones add constraint notificaciones_tipo_check check (tipo = any ('{acta_aprobada,acta_por_facturar,acta_rechazada,autorizacion_tercero_aprobada,autorizacion_tercero_por_revisar,autorizacion_tercero_rechazada,caja_menor_aprobada,caja_menor_devuelta,caja_menor_en_gerencia,caja_menor_por_aprobar,caja_menor_por_revisar,contrato_aprobado,contrato_devuelto,contrato_por_revisar,contrato_rechazado,contrato_sobre_tope,contrato_tope_autorizado,contrato_vencido,contrato_vencido_juridica,cuadro_sinco_soportes,insumo_aprobado,insumo_por_convertir,insumo_rechazado,insumo_requisicion_rechazado,insumo_sobre_presupuesto,minuta_aprobada,minuta_devuelta,minuta_por_revisar,orden_compra_aprobada,orden_compra_devuelta,orden_compra_precio_sobre_efectivo,orden_compra_rechazada,otrosi_aprobado,otrosi_devuelto,otrosi_devuelto_subgerencia,otrosi_por_aprobar,otrosi_por_revisar,otrosi_rechazado,pedido_aprobado,pedido_rechazado,poliza_aprobada,poliza_devuelta,poliza_pendiente,poliza_por_revisar,requisicion_admin_aprobada,requisicion_admin_devuelta,requisicion_admin_por_revisar,requisicion_admin_rechazada,requisicion_admin_revisada,requisicion_administrativa,requisicion_administrativa_aprobada,requisicion_administrativa_por_aprobar,requisicion_administrativa_rechazada,requisicion_comprada,requisicion_espera_enviada,requisicion_espera_error,requisicion_extra_espera_enviada,requisicion_extraordinaria}'::text[])) not valid;

-- Por correo como los demás avisos de pagos administrativos.
update public.ajustes_correo
   set tipos = tipos || array(select t from unnest(array['requisicion_admin_por_revisar', 'requisicion_admin_devuelta']) t
                               where not (t = any (tipos)));

-- ---------------------------------------------------------------- Ayudas
-- Revisor vigente de una persona (null si no tiene o es ella misma).
create or replace function public._revisor_pagos_admin(p_uid uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select nullif(p.revisor_pagos_admin_id, p_uid) from public.perfiles p where p.id = p_uid
$$;
revoke all on function public._revisor_pagos_admin(uuid) from public;

-- "Pago administrativo N° 7" / "Nómina N° 8".
create or replace function public._nombre_req_admin(p_tipo text, p_numero integer)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_tipo when 'nomina' then 'Nómina' else 'Pago administrativo' end || ' N° ' || coalesce(p_numero::text, '')
$$;
revoke all on function public._nombre_req_admin(text, integer) from public;

-- Manda el cuadro: al revisor de quien lo hizo (si tiene) o a Gerencia (crea los
-- pagos). Lo llaman crear, crear nómina y modificar, después de guardar los ítems.
create or replace function public._enviar_requisicion_admin(p_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
  v_revisor uuid;
begin
  select * into v_r from public.requisiciones_admin where id = p_id;
  v_revisor := case when v_r.tipo in ('cuadro', 'nomina') then public._revisor_pagos_admin(v_r.creado_por) end;
  if v_revisor is not null then
    update public.requisiciones_admin
       set estado = 'por_revisar', revisor_id = v_revisor, enviada_en = now(),
           revisada_por = null, revisada_en = null
     where id = p_id;
    insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
    select v_revisor, 'requisicion_admin_por_revisar', 'requisicion_admin', p_id,
           public._nombre_req_admin(v_r.tipo, v_r.numero) || ' por revisar',
           coalesce(pf.nombre, 'Alguien') || ' lo envió (' || v_r.n_items || ' ítem(s), '
             || public._fmt_pesos(v_r.valor_total) || '). Revísalo y pásalo a Gerencia o devuélvelo.'
      from public.perfiles pf where pf.id = v_r.creado_por;
    return 'por_revisar';
  end if;
  perform public._crear_pagos_requisicion_admin(p_id);
  update public.requisiciones_admin set estado = 'por_aprobar', revisor_id = null, enviada_en = now() where id = p_id;
  return 'por_aprobar';
end;
$$;
revoke all on function public._enviar_requisicion_admin(uuid) from public;

-- ---------------------------------------------------------------- Crear
create or replace function public.crear_requisicion_admin(p_metodo text, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_destino text;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  insert into public.requisiciones_admin (metodo, n_items, valor_total, creado_por)
  values (case when p_metodo in ('transferencia', 'pse', 'mixto') then p_metodo else 'transferencia' end, 1, 1, auth.uid())
  returning id into v_id;
  perform public._guardar_requisicion_admin(v_id, p_metodo, p_items);
  update public.requisiciones_admin set numero = nextval('public.requisiciones_admin_numero_seq') where id = v_id;
  v_destino := public._enviar_requisicion_admin(v_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', v_id, 'creada', auth.uid(),
         jsonb_build_object('metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
           || case when v_destino = 'por_revisar'
                   then jsonb_build_object('revisa', (select nombre from public.perfiles where id = r.revisor_id))
                   else '{}'::jsonb end
    from public.requisiciones_admin r where r.id = v_id;
  return v_id;
end;
$$;

create or replace function public.crear_nomina_admin(p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_destino text;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  insert into public.requisiciones_admin (tipo, metodo, n_items, valor_total, creado_por)
  values ('nomina', 'transferencia', 1, 1, auth.uid())
  returning id into v_id;
  perform public._guardar_requisicion_admin(v_id, 'transferencia', p_items);
  update public.requisiciones_admin set numero = nextval('public.requisiciones_admin_numero_seq') where id = v_id;
  v_destino := public._enviar_requisicion_admin(v_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', v_id, 'creada', auth.uid(),
         jsonb_build_object('tipo', 'nomina', 'metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
           || case when v_destino = 'por_revisar'
                   then jsonb_build_object('revisa', (select nombre from public.perfiles where id = r.revisor_id))
                   else '{}'::jsonb end
    from public.requisiciones_admin r where r.id = v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------- Modificar y cancelar
create or replace function public.modificar_requisicion_admin(p_id uuid, p_metodo text, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
  v_destino text;
begin
  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or v_r.creado_por is distinct from auth.uid() then
    raise exception 'La requisición no existe o no la hiciste tú.';
  end if;
  if v_r.tipo = 'caja_menor' then
    raise exception 'Este pago es el reembolso de una caja menor: se corrige desde Caja menor.';
  end if;
  if v_r.estado not in ('por_revisar', 'devuelta', 'por_aprobar', 'rechazada') or not public._req_admin_sin_pagos_aprobados(p_id) then
    raise exception 'Ya no se puede modificar: A&F aprobó pagos de esta requisición.';
  end if;
  perform public._anular_pagos_requisicion_admin(p_id, 'Pago administrativo modificado.');
  perform public._guardar_requisicion_admin(p_id, p_metodo, p_items);
  update public.requisiciones_admin
     set resuelta_por = null, resuelta_en = null, motivo_rechazo = null,
         devuelta_por = null, devuelta_en = null, motivo_devolucion = null
   where id = p_id;
  v_destino := public._enviar_requisicion_admin(p_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', p_id, case when v_r.estado in ('rechazada', 'devuelta') then 'reenviada' else 'modificada' end, auth.uid(),
         jsonb_build_object('metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
           || case when v_destino = 'por_revisar'
                   then jsonb_build_object('revisa', (select nombre from public.perfiles where id = r.revisor_id))
                   else '{}'::jsonb end
    from public.requisiciones_admin r where r.id = p_id;
end;
$$;

select pg_temp._parche('public.cancelar_requisicion_admin(uuid, text)'::regprocedure,
  $a$if v_r.estado not in ('por_aprobar', 'rechazada') or$a$,
  $b$if v_r.estado not in ('por_revisar', 'devuelta', 'por_aprobar', 'rechazada') or$b$);

-- ---------------------------------------------------------------- Revisar
-- El revisor (o el Administrador) pasa el cuadro a Gerencia o lo devuelve.
create or replace function public.revisar_requisicion_admin(p_id uuid, p_pasar boolean, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r record;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_nombre text;
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or (v_r.revisor_id is distinct from v_uid and not public.es_admin(v_uid)) then
    raise exception 'El pago administrativo no existe o no te toca revisarlo.';
  end if;
  if v_r.estado <> 'por_revisar' then
    raise exception 'Este pago administrativo ya no está por revisar.';
  end if;
  v_nombre := public._nombre_req_admin(v_r.tipo, v_r.numero);

  if coalesce(p_pasar, false) then
    perform public._crear_pagos_requisicion_admin(p_id);
    update public.requisiciones_admin
       set estado = 'por_aprobar', revisada_por = v_uid, revisada_en = now(), enviada_en = now()
     where id = p_id;
    insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, motivo)
    values ('requisicion_admin', p_id, 'revisada', v_uid, v_motivo);
    if v_r.creado_por is distinct from v_uid then
      insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
      values (v_r.creado_por, 'requisicion_admin_revisada', 'requisicion_admin', p_id,
              v_nombre || ' pasó a Gerencia',
              coalesce((select nombre from public.perfiles where id = v_uid), 'Subgerencia')
                || ' lo revisó y lo pasó a Aprobación de pagos.' || coalesce(' Comentario: ' || v_motivo, ''));
    end if;
  else
    if v_motivo is null then
      raise exception 'Escribe el motivo de la devolución.';
    end if;
    update public.requisiciones_admin
       set estado = 'devuelta', devuelta_por = v_uid, devuelta_en = now(), motivo_devolucion = v_motivo
     where id = p_id;
    insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, motivo)
    values ('requisicion_admin', p_id, 'devuelta', v_uid, v_motivo);
    if v_r.creado_por is distinct from v_uid then
      insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
      values (v_r.creado_por, 'requisicion_admin_devuelta', 'requisicion_admin', p_id,
              v_nombre || ' devuelto',
              coalesce((select nombre from public.perfiles where id = v_uid), 'Subgerencia')
                || ' lo devolvió: ' || v_motivo || '. Corrígelo y envíalo otra vez.');
    end if;
  end if;
end;
$$;
revoke all on function public.revisar_requisicion_admin(uuid, boolean, text) from public;
grant execute on function public.revisar_requisicion_admin(uuid, boolean, text) to authenticated;

-- Los que le toca revisar a quien consulta (por revisar), del tipo pedido.
create or replace function public.listar_requisiciones_admin_por_revisar(p_tipos text[] default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'numero', r.numero, 'tipo', r.tipo, 'metodo', r.metodo, 'estado', r.estado,
             'n_items', r.n_items, 'valor_total', r.valor_total,
             'creado_por', r.creado_por, 'creado_por_nombre', pf.nombre,
             'creado_en', r.creado_en, 'enviada_en', r.enviada_en,
             'resuelta_en', r.resuelta_en, 'resuelta_por_nombre', null,
             'motivo_rechazo', r.motivo_rechazo,
             'codigos', (select coalesce(jsonb_agg(i.codigo order by i.orden), '[]'::jsonb)
                           from public.requisicion_admin_items i where i.requisicion_id = r.id),
             'empresas', (select string_agg(distinct e.razon_social, ' · ')
                            from public.requisicion_admin_items i join public.empresas e on e.id = i.empresa_id
                           where i.requisicion_id = r.id)
           ) order by r.enviada_en, r.id)
      from public.requisiciones_admin r
      left join public.perfiles pf on pf.id = r.creado_por
     where r.revisor_id = v_uid and r.estado = 'por_revisar'
       and (p_tipos is null or r.tipo = any (p_tipos))
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.listar_requisiciones_admin_por_revisar(text[]) from public;
grant execute on function public.listar_requisiciones_admin_por_revisar(text[]) to authenticated;

-- Para la pantalla: quién revisa mis pagos administrativos (nombre o null) y si yo
-- reviso los de alguien (o tengo alguno por revisar), para mostrar la pestaña.
create or replace function public.info_revision_pagos_admin()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'mi_revisor', (select r.nombre from public.perfiles r where r.id = public._revisor_pagos_admin(auth.uid())),
    'reviso', exists (select 1 from public.perfiles p where p.revisor_pagos_admin_id = auth.uid())
           or exists (select 1 from public.requisiciones_admin r where r.revisor_id = auth.uid() and r.estado = 'por_revisar'))
$$;
revoke all on function public.info_revision_pagos_admin() from public;
grant execute on function public.info_revision_pagos_admin() to authenticated;

-- ---------------------------------------------------------------- Detalle e historial
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$if v_r.id is null or (v_r.creado_por is distinct from v_uid and not v_ve_ayf) then$a$,
  $b$if v_r.id is null or (v_r.creado_por is distinct from v_uid and not v_ve_ayf and v_r.revisor_id is distinct from v_uid) then$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$'editable', v_r.tipo in ('cuadro', 'nomina') and v_r.estado in ('por_aprobar', 'rechazada') and$a$,
  $b$'editable', v_r.tipo in ('cuadro', 'nomina') and v_r.estado in ('por_revisar', 'devuelta', 'por_aprobar', 'rechazada') and$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$    'creado_por_nombre', (select nombre from public.perfiles where id = v_r.creado_por),$a$,
  $b$    -- Revisión antes de Gerencia (20270101008900).
    'revisor_nombre', (select nombre from public.perfiles where id = v_r.revisor_id),
    'puede_revisar', v_r.estado = 'por_revisar' and (v_r.revisor_id = v_uid or public.es_admin(v_uid)),
    'revisada_en', v_r.revisada_en,
    'revisada_por_nombre', (select nombre from public.perfiles where id = v_r.revisada_por),
    'devuelta_en', v_r.devuelta_en,
    'devuelta_por_nombre', (select nombre from public.perfiles where id = v_r.devuelta_por),
    'motivo_devolucion', v_r.motivo_devolucion,
    'creado_por_nombre', (select nombre from public.perfiles where id = v_r.creado_por),$b$);

select pg_temp._parche('public.historial_requisicion_admin(uuid)'::regprocedure,
  $a$where r.id = p_id and (r.creado_por = v_uid or public._ve_requisiciones_admin(v_uid))) then$a$,
  $b$where r.id = p_id and (r.creado_por = v_uid or r.revisor_id = v_uid or public._ve_requisiciones_admin(v_uid))) then$b$);

-- ---------------------------------------------------------------- Lectura (RLS)
-- El revisor lee el cuadro, sus ítems y (por los ítems) sus soportes.
drop policy if exists requisiciones_admin_select on public.requisiciones_admin;
create policy requisiciones_admin_select on public.requisiciones_admin
  for select to authenticated
  using (creado_por = (select auth.uid())
         or revisor_id = (select auth.uid())
         or (select public._ve_requisiciones_admin((select auth.uid())))
         or id in (select g.requisicion_admin_id from public.pagos g));

drop policy if exists requisicion_admin_items_select on public.requisicion_admin_items;
create policy requisicion_admin_items_select on public.requisicion_admin_items
  for select to authenticated
  using (exists (select 1 from public.requisiciones_admin r
                  where r.id = requisicion_admin_items.requisicion_id
                    and (r.creado_por = (select auth.uid())
                         or r.revisor_id = (select auth.uid())
                         or (select public._ve_requisiciones_admin((select auth.uid())))))
         or id in (select g.requisicion_admin_item_id from public.pagos g));

-- ---------------------------------------------------------------- Mis pendientes
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  -- ------------------------------------------------ Pagos aprobados sin tercero o cuenta$a$,
  $b$  -- ------------------------------------------------ Pagos administrativos por revisar (20270101008900)
  union all
  select 'req_admin_por_revisar', 'hacer', ra.id, null::uuid,
         public._nombre_req_admin(ra.tipo, ra.numero),
         concat_ws(' · ', pf.nombre, ra.n_items || ' ítem(s)'),
         ra.valor_total, ra.enviada_en, ra.creado_por, null::date, '/ayf/pagos-administrativos?ver=' || ra.id
    from requisiciones_admin ra
    left join perfiles pf on pf.id = ra.creado_por
   where ra.revisor_id = p_uid and ra.estado = 'por_revisar'

  -- ------------------------------------------------ Pagos aprobados sin tercero o cuenta$b$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  -- ------------------------------------------------ Contratos vencidos sin liquidar$a$,
  $b$  -- ------------------------------------------------ Lo mío: pago administrativo devuelto por el revisor (20270101008900)
  union all
  select 'mi_req_admin_devuelta', 'hacer', ra.id, null::uuid,
         public._nombre_req_admin(ra.tipo, ra.numero),
         coalesce(nullif(ra.motivo_devolucion, ''), 'Devuelto por Subgerencia'),
         ra.valor_total, ra.devuelta_en, ra.devuelta_por, null::date, '/ayf/pagos-administrativos?ver=' || ra.id
    from requisiciones_admin ra
   where ra.creado_por = p_uid and ra.estado = 'devuelta'

  -- ------------------------------------------------ Contratos vencidos sin liquidar$b$);

-- ---------------------------------------------------------------- Admin › Usuarios y accesos
select pg_temp._parche('public.listar_usuarios_accesos()'::regprocedure,
  $a$'rol_id', p.rol_id, 'todos_los_proyectos', p.todos_los_proyectos,$a$,
  $b$'rol_id', p.rol_id, 'todos_los_proyectos', p.todos_los_proyectos,
      'revisor_pagos_admin_id', p.revisor_pagos_admin_id,$b$);

create or replace function public.fijar_revisor_pagos_admin(p_usuario uuid, p_revisor uuid)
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
    raise exception 'Una persona no puede revisar sus propios pagos administrativos.';
  end if;
  if p_revisor is not null and not exists (select 1 from public.perfiles where id = p_revisor) then
    raise exception 'La persona que revisa no existe.';
  end if;
  select revisor_pagos_admin_id into v_antes from public.perfiles where id = p_usuario for update;
  if not found then
    raise exception 'El usuario no existe.';
  end if;
  if v_antes is not distinct from p_revisor then
    return;
  end if;
  update public.perfiles set revisor_pagos_admin_id = p_revisor where id = p_usuario;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('usuario', p_usuario, 'revisor_pagos_admin', auth.uid(),
          jsonb_build_object('de', (select nombre from public.perfiles where id = v_antes),
                             'a', (select nombre from public.perfiles where id = p_revisor)));
end;
$$;
revoke all on function public.fijar_revisor_pagos_admin(uuid, uuid) from public;
grant execute on function public.fijar_revisor_pagos_admin(uuid, uuid) to authenticated;

commit;
