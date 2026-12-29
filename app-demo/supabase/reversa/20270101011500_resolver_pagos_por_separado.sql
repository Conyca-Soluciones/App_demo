-- Reversa de 20270101011500_resolver_pagos_por_separado.sql. Primero se devuelve
-- el código. No correr con cuadros resueltos a medias: la versión anterior solo
-- sabe aprobar o rechazar lo que quede, y al rechazar marca todo el cuadro como
-- 'rechazada' aunque tenga pagos aprobados.
begin;
set local lock_timeout = '10s';

do $$
begin
  if exists (select 1 from public.requisiciones_admin r
              where r.estado = 'por_aprobar'
                and exists (select 1 from public.pagos g where g.requisicion_admin_id = r.id
                             and g.estado not in ('solicitado', 'rechazado', 'anulado'))) then
    raise exception 'Hay cuadros aprobados a medias: termina de resolverlos antes de reversar.';
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.aprobar_requisicion_admin(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_r record;
  v_pago record;
  v_n integer := 0;
begin
  if not public.tiene_accion(auth.uid(), 'aprobar_pagos') then
    raise exception 'No autorizado -- no tienes permiso para aprobar pagos.';
  end if;
  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or v_r.estado <> 'por_aprobar' then
    raise exception 'La requisición no existe o ya no está por aprobar.';
  end if;
  for v_pago in
    select g.id from public.pagos g
      join public.requisicion_admin_items i on i.id = g.requisicion_admin_item_id
     where g.requisicion_admin_id = p_id and g.estado = 'solicitado'
     order by i.orden
     for update of g
  loop
    update public.pagos set estado = 'aprobado', aprobado_por = auth.uid(), aprobado_en = now() where id = v_pago.id;
    perform public._pago_asignar_item(v_pago.id);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'La requisición no tiene pagos por aprobar.';
  end if;
  update public.requisiciones_admin
     set estado = 'aprobada', resuelta_por = auth.uid(), resuelta_en = now(), motivo_rechazo = null
   where id = p_id;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('requisicion_admin', p_id, 'aprobada', auth.uid(), jsonb_build_object('pagos', v_n, 'valor', v_r.valor_total));
  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in ('cuadro', 'nomina') then
    insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
    values (v_r.creado_por, 'requisicion_admin_aprobada', 'requisicion_admin', p_id,
            'Pago administrativo N° ' || v_r.numero || ' aprobado',
            'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.');
  end if;
  if exists (select 1 from public.requisicion_admin_items i where i.requisicion_id = p_id and i.saldo_modo = 'fecha') then
    perform public._solicitar_saldos_admin_por_fecha();
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechazar_requisicion_admin(p_id uuid, p_motivo text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_r record;
begin
  if not public.tiene_accion(auth.uid(), 'aprobar_pagos') then
    raise exception 'No autorizado -- no tienes permiso para rechazar pagos.';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then
    raise exception 'El motivo de rechazo es obligatorio.';
  end if;
  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or v_r.estado <> 'por_aprobar' then
    raise exception 'La requisición no existe o ya no está por aprobar.';
  end if;
  update public.pagos
     set estado = 'rechazado', rechazado_por = auth.uid(), rechazado_en = now(), motivo_rechazo = btrim(p_motivo)
   where requisicion_admin_id = p_id and estado = 'solicitado';
  update public.requisiciones_admin
     set estado = 'rechazada', resuelta_por = auth.uid(), resuelta_en = now(), motivo_rechazo = btrim(p_motivo)
   where id = p_id;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, motivo)
  values ('requisicion_admin', p_id, 'rechazada', auth.uid(), btrim(p_motivo));
  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in ('cuadro', 'nomina') then
    insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
    values (v_r.creado_por, 'requisicion_admin_rechazada', 'requisicion_admin', p_id,
            'Pago administrativo N° ' || v_r.numero || ' rechazado',
            'A&F la rechazó: ' || btrim(p_motivo) || '. Corrígela y envíala otra vez.');
  end if;
end;
$function$;

drop function if exists public.resolver_pagos_requisicion_admin(uuid, uuid[], boolean, text);

create or replace function pg_temp._parche(p_fn text, p_a text, p_b text) returns void
language plpgsql as $f$
declare
  v_oid oid;
  v_def text;
begin
  select p.oid into strict v_oid from pg_proc p where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  if (length(v_def) - length(replace(v_def, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene el texto esperado una vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(v_def, p_a, p_b);
end;
$f$;

select pg_temp._parche('_saldos_req_admin_abiertos',
  $a$     and exists (select 1 from public.pagos g where g.requisicion_admin_item_id = i.id and g.estado in ('aprobado', 'dispersado'))
$a$,
  $b$     and r.estado = 'aprobada'
$b$);

select pg_temp._parche('_saldos_req_admin_abiertos',
  $a$r.revisor_id, (select max(g.aprobado_en) from public.pagos g where g.requisicion_admin_item_id = i.id and g.estado in ('aprobado', 'dispersado')),$a$,
  $b$r.revisor_id, r.resuelta_en,$b$);

select pg_temp._parche('_crear_saldo_req_admin',
  $a$  if not exists ($a$,
  $b$  if v_r.estado <> 'aprobada' or not exists ($b$);

select pg_temp._parche('cerrar_saldo_req_admin',
  $a$  if not exists (select 1 from public.pagos g where g.requisicion_admin_item_id = v_i.id and g.estado in ('aprobado', 'dispersado')) then$a$,
  $b$  if not exists (select 1 from public.requisiciones_admin r where r.id = v_i.requisicion_id and r.estado = 'aprobada') then$b$);

select pg_temp._parche('_pendientes_de',
  $a$         x.lineas || case when x.n > 5 then E'\ny ' || (x.n - 5) || ' más' else '' end,
         x.valor, ra.enviada_en, ra.creado_por, null::date, '/ayf/aprobacion-pagos'
    from requisiciones_admin ra
    join lateral (
      select count(*) as n, sum(y.valor) as valor,
             string_agg(y.quien || ': ' || public._fmt_pesos(y.valor) || coalesce(' — ' || y.concepto, ''), E'\n' order by y.pos) filter (where y.pos <= 5) as lineas
        from (select g.valor, coalesce(ri.factura_nombre, t.razon_social, 'Sin tercero') as quien, left(ri.concepto, 120) as concepto,
                     row_number() over (order by g.valor desc, g.id) as pos
                from pagos g
                left join requisicion_admin_items ri on ri.id = g.requisicion_admin_item_id
                left join terceros t on t.id = g.tercero_id
               where g.requisicion_admin_id = ra.id and g.estado = 'solicitado') y
    ) x on x.n > 0
   where v_aprobar_pagos and ra.estado = 'por_aprobar'$a$,
  $b$         concat_ws(' · ', pf.nombre, ra.n_items || ' ítem(s)', case ra.metodo when 'pse' then 'PSE' when 'mixto' then 'Transferencia y PSE' end),
         ra.valor_total, ra.enviada_en, ra.creado_por, null::date, '/ayf/aprobacion-pagos'
    from requisiciones_admin ra
    left join perfiles pf on pf.id = ra.creado_por
   where v_aprobar_pagos and ra.estado = 'por_aprobar'$b$);

commit;
