-- ---------------------------------------------------------------------------
-- Pagos administrativos: aprobar o rechazar cada pago del cuadro por separado
-- (2026-12-29, decisión del usuario). Antes el cuadro se aprobaba completo: una
-- póliza de $156 millones se aprobó junto con unos exámenes médicos sin que
-- Gerencia la notara.
--
-- * resolver_pagos_requisicion_admin(cuadro, pagos, aprobar, motivo): resuelve
--   solo los pagos indicados. El cuadro sigue 'por_aprobar' mientras le quede
--   alguno. Al resolver el último queda 'aprobada' si se aprobó al menos uno,
--   'rechazada' si no se aprobó ninguno.
-- * Lo resuelto se separa en su propio lote (requisicion_admin_lote) con su pago
--   principal: así cada fila de Aprobación de pagos (una por lote) tiene pagos
--   de un solo estado y lo pendiente no desaparece de la lista.
-- * aprobar_/rechazar_requisicion_admin siguen existiendo (el cuadro completo,
--   o lo que le quede) y usan la función nueva.
-- * El saldo de un anticipo depende solo de que ESE anticipo esté aprobado: se
--   puede pedir (o cerrar) aunque los otros pagos del cuadro sigan por aprobar o
--   se rechacen. Antes miraba el estado del cuadro.
-- * Mis pendientes: cada cuadro dice a quién se le paga, cuánto y por qué.
--
-- Va ANTES del código. Reversa en supabase/reversa/.
-- ---------------------------------------------------------------------------

begin;
set local lock_timeout = '10s';

create or replace function public.resolver_pagos_requisicion_admin(
  p_id uuid, p_pagos uuid[], p_aprobar boolean, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r record;
  v_pago record;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_ids uuid[];
  v_n integer;
  v_valor numeric;
  v_quien text;
  v_quedan integer;
  v_aprobados integer;
  v_completo boolean;
  v_lote uuid;
begin
  if p_aprobar is null then
    raise exception 'Indica si se aprueban o se rechazan los pagos.';
  end if;
  if not public.tiene_accion(v_uid, 'aprobar_pagos') then
    raise exception 'No autorizado -- no tienes permiso para % pagos.', case when p_aprobar then 'aprobar' else 'rechazar' end;
  end if;
  if not p_aprobar and v_motivo is null then
    raise exception 'El motivo de rechazo es obligatorio.';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_pagos) x where x is not null;
  if v_ids is null then
    raise exception 'Marca al menos un pago.';
  end if;

  select * into v_r from public.requisiciones_admin where id = p_id for update;
  if v_r.id is null or v_r.estado <> 'por_aprobar' then
    raise exception 'La requisición no existe o ya no está por aprobar.';
  end if;
  perform 1 from public.pagos where requisicion_admin_id = p_id for update;

  -- Todos o ninguno: si alguno ya se resolvió, quien aprueba tiene la lista vieja.
  select count(*), sum(g.valor),
         string_agg(coalesce(i.codigo || ' ', '') || coalesce(i.factura_nombre, 'Sin tercero'), ', ' order by i.orden, g.id)
    into v_n, v_valor, v_quien
    from public.pagos g
    left join public.requisicion_admin_items i on i.id = g.requisicion_admin_item_id
   where g.id = any (v_ids) and g.requisicion_admin_id = p_id and g.estado = 'solicitado';
  if v_n <> cardinality(v_ids) then
    raise exception 'Alguno de los pagos ya no está por aprobar (actualiza la página).';
  end if;

  if p_aprobar then
    for v_pago in
      select g.id from public.pagos g
        left join public.requisicion_admin_items i on i.id = g.requisicion_admin_item_id
       where g.id = any (v_ids)
       order by i.orden, g.id
    loop
      update public.pagos set estado = 'aprobado', aprobado_por = v_uid, aprobado_en = now() where id = v_pago.id;
      perform public._pago_asignar_item(v_pago.id);
    end loop;
  else
    update public.pagos
       set estado = 'rechazado', rechazado_por = v_uid, rechazado_en = now(), motivo_rechazo = v_motivo
     where id = any (v_ids);
  end if;

  select count(*) filter (where estado = 'solicitado'),
         count(*) filter (where estado not in ('solicitado', 'rechazado', 'anulado'))
    into v_quedan, v_aprobados
    from public.pagos where requisicion_admin_id = p_id;

  -- ¿Se resolvió el lote entero de una vez? Si no, lo resuelto pasa a su propio
  -- lote y cada lote queda con un principal (el primero en el orden del cuadro).
  v_completo := not exists (
    select 1 from public.pagos g
     where g.requisicion_admin_id = p_id and not (g.id = any (v_ids))
       and g.requisicion_admin_lote in (select x.requisicion_admin_lote from public.pagos x where x.id = any (v_ids)));
  if not v_completo then
    v_lote := gen_random_uuid();
    update public.pagos set requisicion_admin_lote = v_lote where id = any (v_ids);
    update public.pagos g
       set requisicion_admin_principal = (g.id = o.primero)
      from (select x.id, first_value(x.id) over (partition by x.requisicion_admin_lote order by i.orden, x.id) as primero
              from public.pagos x
              left join public.requisicion_admin_items i on i.id = x.requisicion_admin_item_id
             where x.requisicion_admin_id = p_id
               and (x.requisicion_admin_lote = v_lote or x.estado = 'solicitado')) o
     where g.id = o.id and g.requisicion_admin_principal is distinct from (g.id = o.primero);
  end if;
  -- Completo también exige que no haya habido una resolución parcial antes.
  v_completo := v_completo and v_quedan = 0 and not exists (
    select 1 from public.historial_eventos h
     where h.entidad_tipo = 'requisicion_admin' and h.entidad_id = p_id
       and h.evento in ('pagos_aprobados', 'pagos_rechazados') and h.created_at >= v_r.enviada_en);

  if v_quedan = 0 then
    update public.requisiciones_admin
       set estado = case when v_aprobados > 0 then 'aprobada' else 'rechazada' end,
           resuelta_por = v_uid, resuelta_en = now(),
           motivo_rechazo = case when v_aprobados > 0 then null else v_motivo end
     where id = p_id;
  end if;

  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, motivo, datos)
  values ('requisicion_admin', p_id,
          case when v_completo then case when p_aprobar then 'aprobada' else 'rechazada' end
               else case when p_aprobar then 'pagos_aprobados' else 'pagos_rechazados' end end,
          v_uid, case when p_aprobar then null else v_motivo end,
          case when v_completo and not p_aprobar then null
               else jsonb_build_object('pagos', v_n, 'valor', v_valor)
                    || case when v_completo then '{}'::jsonb else jsonb_build_object('quien', v_quien, 'quedan', v_quedan) end end);

  if v_r.creado_por is distinct from v_uid and v_r.tipo in ('cuadro', 'nomina') then
    insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
    values (v_r.creado_por, case when p_aprobar then 'requisicion_admin_aprobada' else 'requisicion_admin_rechazada' end,
            'requisicion_admin', p_id,
            'Pago administrativo N° ' || v_r.numero
              || case when v_completo then '' else ': ' || v_n || case when v_n = 1 then ' pago' else ' pagos' end end
              || case when p_aprobar then ' aprobado' else ' rechazado' end
              || case when not v_completo and v_n > 1 then 's' else '' end,
            case
              when p_aprobar and v_completo then 'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.'
              when p_aprobar then 'A&F aprobó: ' || left(v_quien, 300) || '. Pasa al consolidado.'
                || case when v_quedan > 0 then ' Quedan ' || v_quedan || ' por aprobar.' else '' end
              when v_completo then 'A&F la rechazó: ' || v_motivo || '. Corrígela y envíala otra vez.'
              else 'A&F rechazó: ' || left(v_quien, 300) || '. Motivo: ' || v_motivo
                || case when v_quedan = 0 and v_aprobados = 0 then '. Corrige el cuadro y envíalo otra vez.'
                        else '. Si se debe pagar, pídelo en un pago administrativo nuevo.' end
            end);
  end if;

  if p_aprobar and exists (select 1 from public.pagos g join public.requisicion_admin_items i on i.id = g.requisicion_admin_item_id
                            where g.id = any (v_ids) and i.saldo_modo = 'fecha') then
    perform public._solicitar_saldos_admin_por_fecha();
  end if;
end;
$$;
revoke all on function public.resolver_pagos_requisicion_admin(uuid, uuid[], boolean, text) from public, anon;
grant execute on function public.resolver_pagos_requisicion_admin(uuid, uuid[], boolean, text) to authenticated;

-- El cuadro completo, o lo que le quede por aprobar.
create or replace function public.aprobar_requisicion_admin(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.resolver_pagos_requisicion_admin(
    p_id, array(select g.id from public.pagos g where g.requisicion_admin_id = p_id and g.estado = 'solicitado'), true, null);
end;
$$;

create or replace function public.rechazar_requisicion_admin(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.resolver_pagos_requisicion_admin(
    p_id, array(select g.id from public.pagos g where g.requisicion_admin_id = p_id and g.estado = 'solicitado'), false, p_motivo);
end;
$$;

-- Parches por texto exacto sobre las funciones vivas (fallan si no lo encuentran).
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

-- El saldo de un anticipo: manda el pago del anticipo, no el estado del cuadro.
select pg_temp._parche('_saldos_req_admin_abiertos',
  $a$     and r.estado = 'aprobada'
$a$,
  $b$     and exists (select 1 from public.pagos g where g.requisicion_admin_item_id = i.id and g.estado in ('aprobado', 'dispersado'))
$b$);
select pg_temp._parche('_saldos_req_admin_abiertos',
  $a$r.revisor_id, r.resuelta_en,$a$,
  $b$r.revisor_id, (select max(g.aprobado_en) from public.pagos g where g.requisicion_admin_item_id = i.id and g.estado in ('aprobado', 'dispersado')),$b$);
select pg_temp._parche('_crear_saldo_req_admin',
  $a$  if v_r.estado <> 'aprobada' or not exists ($a$,
  $b$  if not exists ($b$);
select pg_temp._parche('cerrar_saldo_req_admin',
  $a$  if not exists (select 1 from public.requisiciones_admin r where r.id = v_i.requisicion_id and r.estado = 'aprobada') then$a$,
  $b$  if not exists (select 1 from public.pagos g where g.requisicion_admin_item_id = v_i.id and g.estado in ('aprobado', 'dispersado')) then$b$);

-- Mis pendientes: una línea por pago (los 5 de mayor valor), solo lo que falta por aprobar.
select pg_temp._parche('_pendientes_de',
  $a$         concat_ws(' · ', pf.nombre, ra.n_items || ' ítem(s)', case ra.metodo when 'pse' then 'PSE' when 'mixto' then 'Transferencia y PSE' end),
         ra.valor_total, ra.enviada_en, ra.creado_por, null::date, '/ayf/aprobacion-pagos'
    from requisiciones_admin ra
    left join perfiles pf on pf.id = ra.creado_por
   where v_aprobar_pagos and ra.estado = 'por_aprobar'$a$,
  $b$         x.lineas || case when x.n > 5 then E'\ny ' || (x.n - 5) || ' más' else '' end,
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
   where v_aprobar_pagos and ra.estado = 'por_aprobar'$b$);

commit;
