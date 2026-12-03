-- Caja menor: el responsable revisa lo que envía un encargado (decisión de la usuaria,
-- 2026-12-03). Como la revisión de los pagos administrativos (20270101008900), pero por
-- caja: si la legalización la envía un ENCARGADO, queda 'por_revisar_responsable' y el
-- responsable de la caja la pasa a Financiera o la devuelve con motivo. Si la envía el
-- mismo responsable, va directo a Financiera, como antes.
--
-- * Vale también al corregir y reenviar una devuelta.
-- * enviada_en pasa a la fecha en que el responsable la pasó: es cuando le llega a
--   Financiera y la fecha de su firma en la relación de gastos.
-- * Aviso al responsable (también por correo) y Mis pendientes 'caja_menor_revisar_responsable';
--   a quien la envió se le avisa cuando pasa a Financiera.
-- Los ajustes a funciones vivas son parches por texto exacto. El código va enseguida: el de
-- antes no conoce el estado nuevo (lo muestra "En Financiera"). Reversa en supabase/reversa/.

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

-- ---------------------------------------------------------------- Tabla
alter table public.caja_menor_legalizaciones
  add column if not exists enviada_por uuid references public.perfiles(id),
  add column if not exists responsable_reviso_por uuid references public.perfiles(id),
  add column if not exists responsable_reviso_en timestamptz;
comment on column public.caja_menor_legalizaciones.responsable_reviso_en is
  'Cuándo el responsable pasó a Financiera lo que envió un encargado; null = la envió él mismo o todavía no la revisa.';

alter table public.caja_menor_legalizaciones drop constraint if exists caja_menor_legalizaciones_estado_check;
alter table public.caja_menor_legalizaciones add constraint caja_menor_legalizaciones_estado_check
  check (estado = any (array['borrador', 'por_revisar_responsable', 'por_revisar', 'por_aprobar', 'en_gerencia', 'aprobada', 'devuelta', 'cancelada']));

drop index if exists public.caja_menor_legalizaciones_una_en_curso;
create unique index caja_menor_legalizaciones_una_en_curso on public.caja_menor_legalizaciones (caja_id)
  where (estado = any (array['por_revisar_responsable', 'por_revisar', 'por_aprobar', 'devuelta']));

-- Avisos nuevos, sobre la lista que haya hoy.
do $$
declare
  d text := (select pg_get_constraintdef(oid) from pg_constraint
              where conrelid = 'public.notificaciones'::regclass and conname = 'notificaciones_tipo_check');
begin
  if position('caja_menor_revisar_responsable' in d) = 0 then
    if position('''{' in d) = 0 then
      raise exception 'notificaciones_tipo_check no tiene la forma esperada.';
    end if;
    alter table public.notificaciones drop constraint notificaciones_tipo_check;
    execute 'alter table public.notificaciones add constraint notificaciones_tipo_check '
            || replace(d, '''{', '''{caja_menor_en_financiera,caja_menor_revisar_responsable,');
  end if;
end $$;
update public.ajustes_correo
   set tipos = tipos || array['caja_menor_revisar_responsable']
 where not ('caja_menor_revisar_responsable' = any (tipos));

-- ---------------------------------------------------------------- Enviar
select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$l.estado in ('por_revisar', 'por_aprobar', 'devuelta')$a$,
  $b$l.estado in ('por_revisar_responsable', 'por_revisar', 'por_aprobar', 'devuelta')$b$);
select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$     set estado = 'por_revisar', enviada_en = now(),
         revisada_por = null,$a$,
  $b$     -- Un encargado la manda primero al responsable (20270101009300).
     set estado = case when v_caja.responsable_id = v_uid then 'por_revisar' else 'por_revisar_responsable' end,
         enviada_en = now(), enviada_por = v_uid, responsable_reviso_por = null, responsable_reviso_en = null,
         revisada_por = null,$b$);
select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$  perform public._evento_caja_menor(v_id, case when p_id is null then 'enviada' else 'reenviada' end, null,
                                    jsonb_build_object('gastos', v_l.n_gastos, 'valor', v_l.valor_total));
  perform public._avisar_caja_menor($a$,
  $b$  perform public._evento_caja_menor(v_id, case when p_id is not null then 'reenviada'
                                                when v_l.estado = 'por_revisar' then 'enviada' else 'enviada_responsable' end, null,
                                    jsonb_build_object('gastos', v_l.n_gastos, 'valor', v_l.valor_total));
  if v_l.estado = 'por_revisar_responsable' then
    perform public._avisar_caja_menor(array[v_caja.responsable_id], 'caja_menor_revisar_responsable', v_id,
      'Tu caja menor ' || v_l.codigo || ' por revisar',
      coalesce((select nombre from public.perfiles where id = v_uid), 'Un encargado') || ' la envió (' || v_l.n_gastos || ' gasto(s), '
        || public._fmt_pesos(v_l.valor_total) || '). Revísala y pásala a Financiera o devuélvela.');
    return v_id;
  end if;
  perform public._avisar_caja_menor($b$);

-- ---------------------------------------------------------------- Revisa el responsable
create or replace function public.revisar_caja_menor_responsable(p_id uuid, p_pasar boolean, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_l public.caja_menor_legalizaciones;
  v_nombre text;
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  select * into v_l from public.caja_menor_legalizaciones where id = p_id for update;
  if v_l.id is null or (v_l.responsable_id <> v_uid and not public.es_admin(v_uid)) then
    raise exception 'La legalización no existe o no eres el responsable de la caja.';
  end if;
  if v_l.estado <> 'por_revisar_responsable' then
    raise exception 'Esta legalización ya no está por revisar.';
  end if;
  v_nombre := coalesce((select nombre from public.perfiles where id = v_uid), 'El responsable');
  if not coalesce(p_pasar, false) then
    perform public._devolver_legalizacion_caja_menor(v_l, p_motivo, v_nombre);
    return;
  end if;
  update public.caja_menor_legalizaciones
     set estado = 'por_revisar', responsable_reviso_por = v_uid, responsable_reviso_en = now(), enviada_en = now()
   where id = p_id;
  perform public._evento_caja_menor(p_id, 'revisada_responsable', p_motivo, null);
  perform public._avisar_caja_menor(array(select public._usuarios_con_accion_caja('gestionar_cajas_menores')),
    'caja_menor_por_revisar', p_id, 'Caja menor ' || v_l.codigo || ' por revisar',
    v_nombre || ' revisó la legalización de su caja menor (' || v_l.n_gastos || ' gasto(s)). Revisa los soportes.');
  perform public._avisar_caja_menor(array[v_l.enviada_por], 'caja_menor_en_financiera', p_id,
    'Caja menor ' || v_l.codigo || ' pasó a Financiera',
    v_nombre || ' la revisó y la pasó a Financiera.' || coalesce(' Comentario: ' || nullif(btrim(coalesce(p_motivo, '')), ''), ''));
end;
$$;
revoke all on function public.revisar_caja_menor_responsable(uuid, boolean, text) from public, anon;
grant execute on function public.revisar_caja_menor_responsable(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------- Cancelar y cerrar
select pg_temp._parche('public.cancelar_legalizacion_caja_menor(uuid, text)'::regprocedure,
  $a$v_l.estado not in ('por_revisar', 'devuelta')$a$,
  $b$v_l.estado not in ('por_revisar_responsable', 'por_revisar', 'devuelta')$b$);
select pg_temp._parche('public.cerrar_caja_menor(uuid, text)'::regprocedure,
  $a$l.estado in ('borrador', 'por_revisar', 'por_aprobar', 'devuelta')$a$,
  $b$l.estado in ('borrador', 'por_revisar_responsable', 'por_revisar', 'por_aprobar', 'devuelta')$b$);

-- ---------------------------------------------------------------- Lectura
select pg_temp._parche('public._legalizacion_caja_menor_fila(uuid)'::regprocedure,
  $a$    'enviada_en', l.enviada_en, 'revisada_en', l.revisada_en,$a$,
  $b$    'enviada_en', l.enviada_en,
    -- Revisión del responsable (20270101009300).
    'enviada_por_nombre', (select x.nombre from public.perfiles x where x.id = l.enviada_por),
    'responsable_reviso_en', l.responsable_reviso_en,
    'puede_revisar_responsable', l.estado = 'por_revisar_responsable' and (l.responsable_id = auth.uid() or public.es_admin(auth.uid())),
    'revisada_en', l.revisada_en,$b$);

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  union all
  select 'caja_menor_por_aprobar', 'hacer', l.id, k.proyecto_id,$a$,
  $b$  union all
  -- Lo que envió un encargado, al responsable de la caja (20270101009300).
  select 'caja_menor_revisar_responsable', 'hacer', l.id, null::uuid,
         'Caja menor ' || l.codigo, concat_ws(' · ', pf.nombre, l.n_gastos || ' gasto(s)'),
         l.valor_total, l.enviada_en, l.enviada_por, null::date, '/ayf/pagos-administrativos?caja_menor=' || l.id
    from caja_menor_legalizaciones l
    left join perfiles pf on pf.id = l.enviada_por
   where l.estado = 'por_revisar_responsable' and l.responsable_id = p_uid
  union all
  select 'caja_menor_por_aprobar', 'hacer', l.id, k.proyecto_id,$b$);

commit;
