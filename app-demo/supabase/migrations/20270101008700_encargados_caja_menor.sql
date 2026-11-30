-- Caja menor: ENCARGADOS (decisión de la usuaria, 2026-11-30). Caso: la caja de
-- Edinson también la monta la administradora de Yopal.
--
-- El responsable de la caja NO cambia (sigue siendo de quien es, y a él va la
-- firma de "Responsable" en la relación de gastos y el cuadro del reembolso).
-- Financiera (gestionar_cajas_menores) le agrega a la caja uno o más
-- encargados, que hacen todo lo que hace el responsable: ver la caja y su
-- borrador, guardar el borrador (gastos y soportes), enviarlo, corregir una
-- legalización devuelta y cancelarla. Les llegan los mismos avisos y los
-- mismos pendientes (devuelta, en Gerencia, aprobada).
--
-- Para no tocar lo que ya funciona, las funciones de siempre quedan igual (el
-- responsable las sigue usando) y hay unas nuevas que reciben la caja:
-- mis_cajas_menores(), guardar_borrador_caja_menor(caja, gastos),
-- descartar_borrador_caja_menor(caja), enviar_legalizacion_caja_menor(caja, id,
-- gastos). Las demás solo amplían "es el responsable" a "es el responsable o
-- un encargado". Encargados: fijar_encargados_caja_menor(caja, personas).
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

-- 1. Tabla -------------------------------------------------------------------------------

create table if not exists public.caja_menor_encargados (
  caja_id uuid not null references public.cajas_menores (id) on delete cascade,
  perfil_id uuid not null references public.perfiles (id) on delete cascade,
  agregado_por uuid references public.perfiles (id) on delete set null,
  agregado_en timestamptz not null default now(),
  primary key (caja_id, perfil_id)
);
create index if not exists caja_menor_encargados_perfil_idx on public.caja_menor_encargados (perfil_id);
-- Sin políticas: se lee y escribe solo por funciones.
alter table public.caja_menor_encargados enable row level security;

-- 2. A cargo de quién está cada caja ----------------------------------------------------

-- Cajas que la persona maneja: las suyas (responsable) y donde es encargada.
create or replace function public._cajas_a_cargo(p_uid uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.id from public.cajas_menores c where c.responsable_id = p_uid
  union
  select e.caja_id from public.caja_menor_encargados e where e.perfil_id = p_uid
$$;

create or replace function public._legalizaciones_a_cargo(p_uid uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select l.id from public.caja_menor_legalizaciones l
   where l.caja_id in (select public._cajas_a_cargo(p_uid))
$$;

create or replace function public._a_cargo_de_caja(p_uid uuid, p_caja uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid is not null
     and (exists (select 1 from public.cajas_menores c where c.id = p_caja and c.responsable_id = p_uid)
          or exists (select 1 from public.caja_menor_encargados e where e.caja_id = p_caja and e.perfil_id = p_uid))
$$;

-- El responsable y los encargados de la caja (a quienes van los avisos).
create or replace function public._personas_caja(p_caja uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select c.responsable_id from public.cajas_menores c where c.id = p_caja
  union
  select e.perfil_id from public.caja_menor_encargados e where e.caja_id = p_caja
$$;

revoke execute on function public._cajas_a_cargo(uuid) from public;
revoke execute on function public._legalizaciones_a_cargo(uuid) from public;
revoke execute on function public._a_cargo_de_caja(uuid, uuid) from public;
revoke execute on function public._personas_caja(uuid) from public;
-- Las usan las políticas: se evalúan con los permisos de quien consulta.
grant execute on function public._cajas_a_cargo(uuid) to authenticated;
grant execute on function public._legalizaciones_a_cargo(uuid) to authenticated;

-- 3. Lectura: también el encargado (incluido el borrador) -----------------------------

drop policy cajas_menores_select on public.cajas_menores;
create policy cajas_menores_select on public.cajas_menores for select to authenticated
  using (responsable_id = (select auth.uid())
         or (select public._ve_cajas_menores((select auth.uid())))
         or id in (select public._cajas_a_cargo((select auth.uid()))));

drop policy caja_menor_legalizaciones_select on public.caja_menor_legalizaciones;
create policy caja_menor_legalizaciones_select on public.caja_menor_legalizaciones for select to authenticated
  using (responsable_id = (select auth.uid())
         or (estado <> 'borrador' and (select public._ve_cajas_menores((select auth.uid()))))
         or caja_id in (select public._cajas_a_cargo((select auth.uid()))));

drop policy caja_menor_gastos_select on public.caja_menor_gastos;
create policy caja_menor_gastos_select on public.caja_menor_gastos for select to authenticated
  using (responsable_id = (select auth.uid())
         or (not borrador and (select public._ve_cajas_menores((select auth.uid()))))
         or legalizacion_id in (select public._legalizaciones_a_cargo((select auth.uid()))));

-- 4. Funciones de siempre: "el responsable" pasa a "el responsable o un encargado" ------

-- Soportes subidos por cualquiera de los que manejan la caja (cada uno sube a su carpeta).
select pg_temp._parche('public._guardar_gastos_caja_menor(uuid,uuid,jsonb)'::regprocedure,
  '    if split_part(v_ruta, ''/'', 1) <> p_responsable::text',
  '    if split_part(v_ruta, ''/'', 1) not in (select x::text from public._personas_caja(
         (select l.caja_id from public.caja_menor_legalizaciones l where l.id = p_legalizacion)) x)');

select pg_temp._parche('public._caja_menor_json(uuid)'::regprocedure,
  '                  where l.caja_id = c.id and l.estado = ''borrador'' and c.responsable_id = auth.uid() limit 1))',
  '                  where l.caja_id = c.id and l.estado = ''borrador'' and public._a_cargo_de_caja(auth.uid(), c.id) limit 1),
    -- Encargados (20270101008700).
    ''encargados'', coalesce((select jsonb_agg(jsonb_build_object(''id'', x.perfil_id, ''nombre'', pe.nombre) order by pe.nombre)
                              from public.caja_menor_encargados x
                              join public.perfiles pe on pe.id = x.perfil_id
                             where x.caja_id = c.id), ''[]''::jsonb),
    ''soy_responsable'', c.responsable_id = auth.uid())');

select pg_temp._parche('public._legalizacion_caja_menor_fila(uuid)'::regprocedure,
  '    ''es_mia'', l.responsable_id = auth.uid())',
  '    ''es_mia'', public._a_cargo_de_caja(auth.uid(), l.caja_id))');

select pg_temp._parche('public.detalle_legalizacion_caja_menor(uuid)'::regprocedure,
  '  if v_l.id is null or (v_l.responsable_id is distinct from auth.uid()',
  '  if v_l.id is null or (not public._a_cargo_de_caja(auth.uid(), v_l.caja_id)');

select pg_temp._parche('public.listar_legalizaciones_caja_menor(text,boolean)'::regprocedure,
  '             where (not p_solo_mias or l.responsable_id = v_uid)',
  '             where (not p_solo_mias or l.caja_id in (select public._cajas_a_cargo(v_uid)))');

select pg_temp._parche('public.cancelar_legalizacion_caja_menor(uuid,text)'::regprocedure,
  '  if v_l.id is null or v_l.responsable_id <> auth.uid() then',
  '  if v_l.id is null or not public._a_cargo_de_caja(auth.uid(), v_l.caja_id) then');

select pg_temp._parche('public.legalizacion_de_cuadro(uuid)'::regprocedure,
  '     and (l.responsable_id = auth.uid() or',
  '     and (public._a_cargo_de_caja(auth.uid(), l.caja_id) or');

-- Avisos: al responsable y a los encargados.
select pg_temp._parche('public._devolver_legalizacion_caja_menor(caja_menor_legalizaciones,text,text)'::regprocedure,
  '  perform public._avisar_caja_menor(array[p_l.responsable_id],',
  '  perform public._avisar_caja_menor(array(select public._personas_caja(p_l.caja_id)),');

select pg_temp._parche('public._caja_menor_sigue_cuadro()'::regprocedure,
  '    perform public._avisar_caja_menor(array[v_l.responsable_id],',
  '    perform public._avisar_caja_menor(array(select public._personas_caja(v_l.caja_id)),');

select pg_temp._parche('public.aprobar_legalizacion_caja_menor(uuid,text,text,jsonb)'::regprocedure,
  '  perform public._avisar_caja_menor(array[v_l.responsable_id],',
  '  perform public._avisar_caja_menor(array(select public._personas_caja(v_l.caja_id)),');

-- Mis pendientes: la devuelta también le sale al encargado.
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  '   where l.estado = ''devuelta'' and l.responsable_id = p_uid;',
  '   where l.estado = ''devuelta'' and l.caja_id in (select public._cajas_a_cargo(p_uid));');

-- 5. Funciones nuevas (con la caja) ------------------------------------------------------

-- Las cajas abiertas que la persona maneja: primero las suyas.
create or replace function public.mis_cajas_menores()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(public._caja_menor_json(c.id) order by (c.responsable_id <> auth.uid()), c.numero), '[]'::jsonb)
    from public.cajas_menores c
   where c.estado = 'abierta' and c.id in (select public._cajas_a_cargo(auth.uid()))
$$;

create or replace function public.guardar_borrador_caja_menor(p_caja_id uuid, p_gastos jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_caja public.cajas_menores;
  v_id uuid;
begin
  select * into v_caja from public.cajas_menores where id = p_caja_id and estado = 'abierta' for update;
  if v_caja.id is null or not public._a_cargo_de_caja(v_uid, v_caja.id) then
    raise exception 'La caja menor no está abierta o no la manejas.';
  end if;
  if p_gastos is null or jsonb_typeof(p_gastos) <> 'array' or jsonb_array_length(p_gastos) = 0 then
    delete from public.caja_menor_legalizaciones where caja_id = v_caja.id and estado = 'borrador';
    return null;
  end if;
  v_id := public._borrador_caja_menor(v_caja, true);
  perform public._guardar_gastos_caja_menor(v_id, v_caja.responsable_id, p_gastos);
  update public.caja_menor_gastos set borrador = true where legalizacion_id = v_id;
  -- enviada_en del borrador = última vez que se guardó.
  update public.caja_menor_legalizaciones set enviada_en = now() where id = v_id;
  return v_id;
end;
$$;

create or replace function public.descartar_borrador_caja_menor(p_caja_id uuid)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rutas text[];
begin
  if not public._a_cargo_de_caja(auth.uid(), p_caja_id) then
    raise exception 'La caja menor no existe o no la manejas.';
  end if;
  select array_agg(g.soporte_ruta) into v_rutas
    from public.caja_menor_gastos g
    join public.caja_menor_legalizaciones l on l.id = g.legalizacion_id
   where l.caja_id = p_caja_id and l.estado = 'borrador';
  delete from public.caja_menor_legalizaciones l where l.caja_id = p_caja_id and l.estado = 'borrador';
  return coalesce(v_rutas, '{}');
end;
$$;

create or replace function public.enviar_legalizacion_caja_menor(p_caja_id uuid, p_id uuid, p_gastos jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_caja public.cajas_menores;
  v_l record;
  v_id uuid := p_id;
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  if p_id is null then
    select * into v_caja from public.cajas_menores where id = p_caja_id and estado = 'abierta' for update;
    if v_caja.id is null or not public._a_cargo_de_caja(v_uid, v_caja.id) then
      raise exception 'La caja menor no está abierta o no la manejas.';
    end if;
    if exists (select 1 from public.caja_menor_legalizaciones l
                where l.caja_id = v_caja.id and l.estado in ('por_revisar', 'por_aprobar', 'devuelta')) then
      raise exception 'La caja ya tiene una legalización en curso: espera a que pase a Gerencia (o corrígela si la devolvieron).';
    end if;
    -- Si tiene un borrador, ese es el que se envía; si no, se crea la legalización.
    v_id := public._borrador_caja_menor(v_caja, true);
  else
    select * into v_l from public.caja_menor_legalizaciones where id = p_id for update;
    if v_l.id is null or not public._a_cargo_de_caja(v_uid, v_l.caja_id) then
      raise exception 'La legalización no existe o no la manejas.';
    end if;
    if v_l.estado <> 'devuelta' then
      raise exception 'Solo se corrige una legalización devuelta.';
    end if;
    select * into v_caja from public.cajas_menores where id = v_l.caja_id;
    if v_caja.estado <> 'abierta' then
      raise exception 'La caja menor está cerrada.';
    end if;
  end if;

  perform public._guardar_gastos_caja_menor(v_id, v_caja.responsable_id, p_gastos);
  update public.caja_menor_gastos set borrador = false where legalizacion_id = v_id;
  update public.caja_menor_legalizaciones
     set estado = 'por_revisar', enviada_en = now(),
         revisada_por = null, revisada_en = null, aprobada_por = null, aprobada_en = null
   where id = v_id;
  select * into v_l from public.caja_menor_legalizaciones where id = v_id;
  perform public._evento_caja_menor(v_id, case when p_id is null then 'enviada' else 'reenviada' end, null,
                                    jsonb_build_object('gastos', v_l.n_gastos, 'valor', v_l.valor_total));
  perform public._avisar_caja_menor(array(select public._usuarios_con_accion_caja('gestionar_cajas_menores')),
    'caja_menor_por_revisar', v_id, 'Caja menor ' || v_l.codigo || ' por revisar',
    (select nombre from public.perfiles where id = v_uid)
      || case when v_caja.responsable_id = v_uid then ' envió la legalización de su caja menor ('
              else ' envió la legalización de la caja menor de '
                   || (select nombre from public.perfiles where id = v_caja.responsable_id) || ' (' end
      || v_l.n_gastos || ' gasto(s)). Revisa los soportes.');
  return v_id;
end;
$$;

-- Financiera fija los encargados de una caja (la lista completa; vacía = ninguno).
create or replace function public.fijar_encargados_caja_menor(p_caja_id uuid, p_encargados uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c record;
  v_lista uuid[] := coalesce(p_encargados, '{}');
begin
  if not (public.es_admin(auth.uid()) or public.tiene_accion(auth.uid(), 'gestionar_cajas_menores')) then
    raise exception 'No autorizado -- no tienes permiso para gestionar cajas menores.';
  end if;
  select * into v_c from public.cajas_menores where id = p_caja_id for update;
  if v_c.id is null then
    raise exception 'La caja no existe.';
  end if;
  if v_c.responsable_id = any (v_lista) then
    raise exception 'El responsable ya maneja la caja: no lo agregues como encargado.';
  end if;
  if cardinality(v_lista) > 10 then
    raise exception 'Una caja tiene como máximo 10 encargados.';
  end if;
  if exists (select 1 from unnest(v_lista) x where not exists (select 1 from public.perfiles p where p.id = x)) then
    raise exception 'Alguno de los encargados no existe.';
  end if;
  delete from public.caja_menor_encargados e where e.caja_id = p_caja_id and not (e.perfil_id = any (v_lista));
  insert into public.caja_menor_encargados (caja_id, perfil_id, agregado_por)
  select p_caja_id, x, auth.uid() from (select distinct unnest(v_lista) x) s
  on conflict do nothing;
end;
$$;

revoke execute on function public.mis_cajas_menores() from public;
revoke execute on function public.guardar_borrador_caja_menor(uuid, jsonb) from public;
revoke execute on function public.descartar_borrador_caja_menor(uuid) from public;
revoke execute on function public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb) from public;
revoke execute on function public.fijar_encargados_caja_menor(uuid, uuid[]) from public;
grant execute on function public.mis_cajas_menores() to authenticated;
grant execute on function public.guardar_borrador_caja_menor(uuid, jsonb) to authenticated;
grant execute on function public.descartar_borrador_caja_menor(uuid) to authenticated;
grant execute on function public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb) to authenticated;
grant execute on function public.fijar_encargados_caja_menor(uuid, uuid[]) to authenticated;

commit;
