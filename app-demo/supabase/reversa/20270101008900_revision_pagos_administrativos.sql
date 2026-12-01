-- Reversa de 20270101008900_revision_pagos_administrativos.sql: se quita la revisión
-- de pagos administrativos antes de Gerencia. No corre si hay cuadros por revisar o
-- devueltos por el revisor (resolverlos o cancelarlos antes).

begin;
set local lock_timeout = '10s';

do $$
begin
  if exists (select 1 from public.requisiciones_admin where estado in ('por_revisar', 'devuelta')) then
    raise exception 'Hay pagos administrativos por revisar o devueltos: resuélvelos o cancélalos antes de la reversa.';
  end if;
end $$;

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_b in d) > 0 then
    return;
  end if;
  if position(p_a in d) = 0 then
    raise exception '% no tiene el texto esperado: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

-- Crear y modificar como antes (pagos al enviar, directo a Gerencia).
create or replace function public.crear_requisicion_admin(p_metodo text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  insert into public.requisiciones_admin (metodo, n_items, valor_total, creado_por)
  values (case when p_metodo in ('transferencia', 'pse', 'mixto') then p_metodo else 'transferencia' end, 1, 1, auth.uid())
  returning id into v_id;
  perform public._guardar_requisicion_admin(v_id, p_metodo, p_items);
  update public.requisiciones_admin set numero = nextval('public.requisiciones_admin_numero_seq') where id = v_id;
  perform public._crear_pagos_requisicion_admin(v_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', v_id, 'creada', auth.uid(),
         jsonb_build_object('metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
    from public.requisiciones_admin r where r.id = v_id;
  return v_id;
end;
$$;

create or replace function public.crear_nomina_admin(p_items jsonb)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  insert into public.requisiciones_admin (tipo, metodo, n_items, valor_total, creado_por)
  values ('nomina', 'transferencia', 1, 1, auth.uid())
  returning id into v_id;
  perform public._guardar_requisicion_admin(v_id, 'transferencia', p_items);
  update public.requisiciones_admin set numero = nextval('public.requisiciones_admin_numero_seq') where id = v_id;
  perform public._crear_pagos_requisicion_admin(v_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', v_id, 'creada', auth.uid(),
         jsonb_build_object('tipo', 'nomina', 'metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
    from public.requisiciones_admin r where r.id = v_id;
  return v_id;
end;
$$;

create or replace function public.modificar_requisicion_admin(p_id uuid, p_metodo text, p_items jsonb)
returns void language plpgsql security definer set search_path = public
as $$
declare
  v_r record;
begin
  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or v_r.creado_por is distinct from auth.uid() then
    raise exception 'La requisición no existe o no la hiciste tú.';
  end if;
  if v_r.tipo = 'caja_menor' then
    raise exception 'Este pago es el reembolso de una caja menor: se corrige desde Caja menor.';
  end if;
  if v_r.estado not in ('por_aprobar', 'rechazada') or not public._req_admin_sin_pagos_aprobados(p_id) then
    raise exception 'Ya no se puede modificar: A&F aprobó pagos de esta requisición.';
  end if;
  perform public._anular_pagos_requisicion_admin(p_id, 'Pago administrativo modificado.');
  perform public._guardar_requisicion_admin(p_id, p_metodo, p_items);
  perform public._crear_pagos_requisicion_admin(p_id);
  update public.requisiciones_admin
     set estado = 'por_aprobar', resuelta_por = null, resuelta_en = null, motivo_rechazo = null
   where id = p_id;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', p_id, case when v_r.estado = 'rechazada' then 'reenviada' else 'modificada' end, auth.uid(),
         jsonb_build_object('metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
    from public.requisiciones_admin r where r.id = p_id;
end;
$$;

select pg_temp._parche('public.cancelar_requisicion_admin(uuid, text)'::regprocedure,
  $a$if v_r.estado not in ('por_revisar', 'devuelta', 'por_aprobar', 'rechazada') or$a$,
  $b$if v_r.estado not in ('por_aprobar', 'rechazada') or$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$if v_r.id is null or (v_r.creado_por is distinct from v_uid and not v_ve_ayf and v_r.revisor_id is distinct from v_uid) then$a$,
  $b$if v_r.id is null or (v_r.creado_por is distinct from v_uid and not v_ve_ayf) then$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$'editable', v_r.tipo in ('cuadro', 'nomina') and v_r.estado in ('por_revisar', 'devuelta', 'por_aprobar', 'rechazada') and$a$,
  $b$'editable', v_r.tipo in ('cuadro', 'nomina') and v_r.estado in ('por_aprobar', 'rechazada') and$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$    -- Revisión antes de Gerencia (20270101008900).
    'revisor_nombre', (select nombre from public.perfiles where id = v_r.revisor_id),
    'puede_revisar', v_r.estado = 'por_revisar' and (v_r.revisor_id = v_uid or public.es_admin(v_uid)),
    'revisada_en', v_r.revisada_en,
    'revisada_por_nombre', (select nombre from public.perfiles where id = v_r.revisada_por),
    'devuelta_en', v_r.devuelta_en,
    'devuelta_por_nombre', (select nombre from public.perfiles where id = v_r.devuelta_por),
    'motivo_devolucion', v_r.motivo_devolucion,
$a$, '');
select pg_temp._parche('public.historial_requisicion_admin(uuid)'::regprocedure,
  $a$(r.creado_por = v_uid or r.revisor_id = v_uid or public._ve_requisiciones_admin(v_uid))$a$,
  $b$(r.creado_por = v_uid or public._ve_requisiciones_admin(v_uid))$b$);
select pg_temp._parche('public.listar_usuarios_accesos()'::regprocedure,
  $a$
      'revisor_pagos_admin_id', p.revisor_pagos_admin_id,$a$, '');

-- Mis pendientes: se quitan los dos bloques.
do $$
declare
  d text := replace(pg_get_functiondef('public._pendientes_de(uuid)'::regprocedure), E'\r\n', E'\n');
  i integer;
  j integer;
begin
  i := position('  -- ------------------------------------------------ Pagos administrativos por revisar (20270101008900)' in d);
  j := position('  -- ------------------------------------------------ Pagos aprobados sin tercero o cuenta' in d);
  if i > 0 then d := left(d, i - 1) || substr(d, j); end if;
  i := position('  -- ------------------------------------------------ Lo mío: pago administrativo devuelto por el revisor (20270101008900)' in d);
  j := position('  -- ------------------------------------------------ Contratos vencidos sin liquidar' in d);
  if i > 0 then d := left(d, i - 1) || substr(d, j); end if;
  execute d;
end $$;

drop policy if exists requisiciones_admin_select on public.requisiciones_admin;
create policy requisiciones_admin_select on public.requisiciones_admin
  for select to authenticated
  using (creado_por = (select auth.uid())
         or (select public._ve_requisiciones_admin((select auth.uid())))
         or id in (select g.requisicion_admin_id from public.pagos g));
drop policy if exists requisicion_admin_items_select on public.requisicion_admin_items;
create policy requisicion_admin_items_select on public.requisicion_admin_items
  for select to authenticated
  using (exists (select 1 from public.requisiciones_admin r
                  where r.id = requisicion_admin_items.requisicion_id
                    and (r.creado_por = (select auth.uid()) or (select public._ve_requisiciones_admin((select auth.uid())))))
         or id in (select g.requisicion_admin_item_id from public.pagos g));

drop function if exists public.fijar_revisor_pagos_admin(uuid, uuid);
drop function if exists public.info_revision_pagos_admin();
drop function if exists public.listar_requisiciones_admin_por_revisar(text[]);
drop function if exists public.revisar_requisicion_admin(uuid, boolean, text);
drop function if exists public._enviar_requisicion_admin(uuid);
drop function if exists public._nombre_req_admin(text, integer);
drop function if exists public._revisor_pagos_admin(uuid);

alter table public.requisiciones_admin drop constraint requisiciones_admin_estado_check;
alter table public.requisiciones_admin add constraint requisiciones_admin_estado_check
  check (estado = any (array['por_aprobar', 'aprobada', 'rechazada', 'cancelada']));
drop index if exists public.requisiciones_admin_revisor_idx;
alter table public.requisiciones_admin
  drop column if exists revisor_id, drop column if exists revisada_por, drop column if exists revisada_en,
  drop column if exists devuelta_por, drop column if exists devuelta_en, drop column if exists motivo_devolucion;
alter table public.perfiles drop constraint if exists perfiles_revisor_pagos_admin_check;
alter table public.perfiles drop column if exists revisor_pagos_admin_id;

update public.ajustes_correo
   set tipos = array(select t from unnest(tipos) t where t not in ('requisicion_admin_por_revisar', 'requisicion_admin_devuelta'));
-- notificaciones_tipo_check queda con los tipos nuevos (es NOT VALID; no estorba).

commit;
