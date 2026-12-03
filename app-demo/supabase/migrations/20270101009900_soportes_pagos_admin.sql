-- Cambiar el soporte de un pago administrativo normal ya enviado o aprobado (pedido de la usuaria, 2026-12-03).
--
-- * Lo cambia quien hizo el cuadro de pagos (o la nómina), hasta que Contabilidad liquide ese pago. En nómina sigue además
--   quien tiene la acción cambiar_soportes_nomina (20270101009800). Caja menor no: su soporte es la relación firmada.
-- * Solo cambia el archivo: ni valores ni cuentas, y el cuadro no vuelve a aprobación. Queda en el historial del cuadro y del
--   pago, y como comentario en el pago si Contabilidad lo tiene por liquidar u observado.
-- * guardar_soporte_pago_admin reemplaza a guardar_soporte_nomina, que queda llamándola mientras haya pantallas abiertas.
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
  if position(p_a in d) = 0 and position(p_b in d) > 0 then
    return;
  end if;
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene el texto esperado una sola vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

-- Quién cambia soportes: quien hizo el cuadro o la nómina; en nómina, también Recursos Humanos.
create or replace function public._cambia_soporte_admin(p_uid uuid, p_tipo text, p_creado_por uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid is not null and (
    (p_tipo in ('cuadro', 'nomina') and p_creado_por = p_uid)
    or (p_tipo = 'nomina' and tiene_accion(p_uid, 'cambiar_soportes_nomina')));
$$;
revoke all on function public._cambia_soporte_admin(uuid, text, uuid) from public, anon, authenticated;

-- Por qué no se puede poner o cambiar el soporte de este ítem; null = se puede.
create or replace function public._motivo_soporte_admin_fijo(p_item uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
           when q.tipo not in ('cuadro', 'nomina') then 'El soporte de una caja menor no se cambia.'
           when q.estado not in ('por_revisar', 'por_aprobar', 'aprobada') then 'El cuadro de pagos no está vigente.'
           when q.estado = 'aprobada' and coalesce(g.estado, 'anulado') in ('anulado', 'rechazado') then 'El pago no está vigente.'
           when i.soporte_ruta is not null and (g.liquidacion_estado = 'liquidado' or g.estado = 'dispersado')
             then 'El pago ya se liquidó: su soporte ya no se cambia.'
         end
    from requisicion_admin_items i
    join requisiciones_admin q on q.id = i.requisicion_id
    left join lateral (select x.estado, x.liquidacion_estado from pagos x
                        where x.requisicion_admin_item_id = i.id order by x.creado_en desc limit 1) g on true
   where i.id = p_item;
$$;
revoke all on function public._motivo_soporte_admin_fijo(uuid) from public, anon, authenticated;

-- p_soporte: ruta (bucket requisiciones_admin, carpeta de quien lo sube), nombre, mime, tamano, tipo. Devuelve la ruta del
-- soporte anterior para que la app borre el archivo, o null si lo usa otro ítem (el saldo de un anticipo comparte el suyo).
create or replace function public.guardar_soporte_pago_admin(p_item uuid, p_soporte jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_i record;
  v_pago record;
  v_motivo text;
  v_evento text;
  v_nombre text := btrim(coalesce(p_soporte ->> 'nombre', ''));
  v_datos jsonb;
begin
  select i.id, i.codigo, i.requisicion_id, i.soporte_ruta, i.soporte_nombre, q.tipo, q.creado_por into v_i
    from requisicion_admin_items i join requisiciones_admin q on q.id = i.requisicion_id
   where i.id = p_item for update of i;
  if not found or not _cambia_soporte_admin(v_uid, v_i.tipo, v_i.creado_por) then
    raise exception 'El pago no existe o no puedes cambiar su soporte.';
  end if;
  select g.id, g.estado, g.liquidacion_estado into v_pago
    from pagos g where g.requisicion_admin_item_id = p_item order by g.creado_en desc limit 1 for update;
  v_motivo := _motivo_soporte_admin_fijo(p_item);
  if v_motivo is not null then raise exception '%', v_motivo; end if;
  if nullif(btrim(coalesce(p_soporte ->> 'ruta', '')), '') is null then raise exception 'Adjunta el archivo del soporte.'; end if;
  if v_i.tipo = 'nomina' then
    perform _validar_soporte_nomina(p_soporte, '');
  else
    perform _validar_soporte_req_admin(p_soporte, '');
  end if;

  update requisicion_admin_items
     set soporte_ruta = btrim(p_soporte ->> 'ruta'), soporte_nombre = v_nombre, soporte_mime = p_soporte ->> 'mime',
         soporte_tamano = (p_soporte ->> 'tamano')::bigint, soporte_tipo = p_soporte ->> 'tipo'
   where id = p_item;

  v_evento := case when v_i.tipo = 'nomina' then 'soporte_nomina' else 'soporte' end
              || case when v_i.soporte_ruta is null then '' else '_cambiado' end;
  v_datos := jsonb_build_object('codigo', v_i.codigo, 'archivo', v_nombre, 'anterior', v_i.soporte_nombre);
  perform _anotar_historial('requisicion_admin', v_i.requisicion_id, v_evento, v_datos, null);
  if v_pago.id is not null then
    perform _anotar_historial('pago', v_pago.id, v_evento, v_datos, null);
    -- Contabilidad lo ve en el pago que tiene por liquidar u observado.
    if v_pago.liquidacion_estado in ('por_liquidar', 'observado') then
      insert into pago_comentarios (pago_id, autor_id, texto, tipo)
      values (v_pago.id, v_uid, left((case when v_i.soporte_ruta is null then 'Se adjuntó el soporte: ' else 'Se cambió el soporte: ' end) || v_nombre, 2000), 'comentario');
    end if;
  end if;
  if exists (select 1 from requisicion_admin_items o where o.soporte_ruta = v_i.soporte_ruta) then
    return null;
  end if;
  return v_i.soporte_ruta;
end;
$$;
revoke all on function public.guardar_soporte_pago_admin(uuid, jsonb) from public, anon;
grant execute on function public.guardar_soporte_pago_admin(uuid, jsonb) to authenticated;

create or replace function public.guardar_soporte_nomina(p_item uuid, p_soporte jsonb)
returns text
language sql
security definer
set search_path = public
as $$
  select guardar_soporte_pago_admin(p_item, p_soporte);
$$;

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
$x$               'soporte_editable', v_r.tipo = 'nomina' and public.tiene_accion(v_uid, 'cambiar_soportes_nomina')
                                   and public._motivo_soporte_nomina_fijo(i.id) is null,$x$,
$x$               'soporte_editable', public._cambia_soporte_admin(v_uid, v_r.tipo, v_r.creado_por)
                                   and public._motivo_soporte_admin_fijo(i.id) is null,$x$);

drop function public._motivo_soporte_nomina_fijo(uuid);

commit;
