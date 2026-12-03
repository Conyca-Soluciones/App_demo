-- Reversa de 20270101009300_caja_menor_revisa_responsable.sql: lo que envía un encargado
-- vuelve a ir directo a Financiera. No corre si hay legalizaciones por revisar del responsable.

begin;
set local lock_timeout = '10s';

do $$
begin
  if exists (select 1 from public.caja_menor_legalizaciones where estado = 'por_revisar_responsable') then
    raise exception 'Hay legalizaciones de caja menor por revisar del responsable: resuélvelas o cancélalas antes.';
  end if;
end $$;

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_a in d) = 0 then
    return; -- ya se devolvió
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  union all
  -- Lo que envió un encargado, al responsable de la caja (20270101009300).
  select 'caja_menor_revisar_responsable', 'hacer', l.id, null::uuid,
         'Caja menor ' || l.codigo, concat_ws(' · ', pf.nombre, l.n_gastos || ' gasto(s)'),
         l.valor_total, l.enviada_en, l.enviada_por, null::date, '/ayf/pagos-administrativos?caja_menor=' || l.id
    from caja_menor_legalizaciones l
    left join perfiles pf on pf.id = l.enviada_por
   where l.estado = 'por_revisar_responsable' and l.responsable_id = p_uid
  union all
  select 'caja_menor_por_aprobar', 'hacer', l.id, k.proyecto_id,$a$,
  $b$  union all
  select 'caja_menor_por_aprobar', 'hacer', l.id, k.proyecto_id,$b$);

select pg_temp._parche('public._legalizacion_caja_menor_fila(uuid)'::regprocedure,
  $a$    'enviada_en', l.enviada_en,
    -- Revisión del responsable (20270101009300).
    'enviada_por_nombre', (select x.nombre from public.perfiles x where x.id = l.enviada_por),
    'responsable_reviso_en', l.responsable_reviso_en,
    'puede_revisar_responsable', l.estado = 'por_revisar_responsable' and (l.responsable_id = auth.uid() or public.es_admin(auth.uid())),
    'revisada_en', l.revisada_en,$a$,
  $b$    'enviada_en', l.enviada_en, 'revisada_en', l.revisada_en,$b$);

select pg_temp._parche('public.cerrar_caja_menor(uuid, text)'::regprocedure,
  $a$l.estado in ('borrador', 'por_revisar_responsable', 'por_revisar', 'por_aprobar', 'devuelta')$a$,
  $b$l.estado in ('borrador', 'por_revisar', 'por_aprobar', 'devuelta')$b$);

select pg_temp._parche('public.cancelar_legalizacion_caja_menor(uuid, text)'::regprocedure,
  $a$v_l.estado not in ('por_revisar_responsable', 'por_revisar', 'devuelta')$a$,
  $b$v_l.estado not in ('por_revisar', 'devuelta')$b$);

select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$  perform public._evento_caja_menor(v_id, case when p_id is not null then 'reenviada'
                                                when v_l.estado = 'por_revisar' then 'enviada' else 'enviada_responsable' end, null,
                                    jsonb_build_object('gastos', v_l.n_gastos, 'valor', v_l.valor_total));
  if v_l.estado = 'por_revisar_responsable' then
    perform public._avisar_caja_menor(array[v_caja.responsable_id], 'caja_menor_revisar_responsable', v_id,
      'Tu caja menor ' || v_l.codigo || ' por revisar',
      coalesce((select nombre from public.perfiles where id = v_uid), 'Un encargado') || ' la envió (' || v_l.n_gastos || ' gasto(s), '
        || public._fmt_pesos(v_l.valor_total) || '). Revísala y pásala a Financiera o devuélvela.');
    return v_id;
  end if;
  perform public._avisar_caja_menor($a$,
  $b$  perform public._evento_caja_menor(v_id, case when p_id is null then 'enviada' else 'reenviada' end, null,
                                    jsonb_build_object('gastos', v_l.n_gastos, 'valor', v_l.valor_total));
  perform public._avisar_caja_menor($b$);

select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$     -- Un encargado la manda primero al responsable (20270101009300).
     set estado = case when v_caja.responsable_id = v_uid then 'por_revisar' else 'por_revisar_responsable' end,
         enviada_en = now(), enviada_por = v_uid, responsable_reviso_por = null, responsable_reviso_en = null,
         revisada_por = null,$a$,
  $b$     set estado = 'por_revisar', enviada_en = now(),
         revisada_por = null,$b$);

select pg_temp._parche('public.enviar_legalizacion_caja_menor(uuid, uuid, jsonb)'::regprocedure,
  $a$l.estado in ('por_revisar_responsable', 'por_revisar', 'por_aprobar', 'devuelta')$a$,
  $b$l.estado in ('por_revisar', 'por_aprobar', 'devuelta')$b$);

drop function if exists public.revisar_caja_menor_responsable(uuid, boolean, text);

drop index if exists public.caja_menor_legalizaciones_una_en_curso;
create unique index caja_menor_legalizaciones_una_en_curso on public.caja_menor_legalizaciones (caja_id)
  where (estado = any (array['por_revisar', 'por_aprobar', 'devuelta']));
alter table public.caja_menor_legalizaciones drop constraint if exists caja_menor_legalizaciones_estado_check;
alter table public.caja_menor_legalizaciones add constraint caja_menor_legalizaciones_estado_check
  check (estado = any (array['borrador', 'por_revisar', 'por_aprobar', 'en_gerencia', 'aprobada', 'devuelta', 'cancelada']));
alter table public.caja_menor_legalizaciones
  drop column if exists enviada_por,
  drop column if exists responsable_reviso_por,
  drop column if exists responsable_reviso_en;

-- Los dos tipos de aviso se quedan en la lista (puede haber avisos guardados); el correo se quita.
update public.ajustes_correo set tipos = array_remove(tipos, 'caja_menor_revisar_responsable');

commit;
