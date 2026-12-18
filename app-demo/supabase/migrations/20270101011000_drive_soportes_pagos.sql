-- Drive: soportes de los pagos ya pagados en Pagos/Soportes (decisión del usuario, 2026-12-16).
--
-- Cada pago DISPERSADO (por dispersor, PSE u otro medio; con REF) lleva a
--   Pagos/Soportes/<año> - Semana NN/REF <referencia> - <tercero>/
-- la factura o cuenta de cobro que lo respalda:
--   OC: soportes tipo factura / cuenta de cobro y facturas registradas no anuladas (no la cotización).
--   Acta: sus soportes tipo factura / cuenta de cobro.
--   Pago administrativo: el soporte del ítem (factura, cuenta de cobro, nómina o relación de caja menor).
--   SINCO: el soporte de la fila.
-- La semana es la misma de la constancia: la del dispersor vigente, o la del pago (PSE y otro
-- medio, como Pagos/PSE y otros medios). La constancia NO se copia aquí: ya está en Dispersores / PSE.
--
-- Es una SEGUNDA copia del mismo archivo de Storage (la primera sigue en la carpeta del proyecto),
-- por eso drive_cola guarda ahora pago_id: la llave pasa de (bucket, ruta) a
-- (bucket, ruta, pago_id) con NULLS NOT DISTINCT (pago_id null = la copia de siempre).
-- Se encola al quedar el pago dispersado y cuando a un pago ya dispersado le llega un soporte
-- (factura después de pagar). Si el pago rebota antes de copiarse, la copia queda omitida y se
-- vuelve a encolar al dispersarse otra vez. Como el resto: copia, no espejo.
-- La función de Supabase subir-drive no cambia (recibe el destino ya armado).
-- Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

-- 1. La cola: copias por pago --------------------------------------------------------

alter table public.drive_cola add column if not exists pago_id uuid;
alter table public.drive_cola drop constraint if exists drive_cola_bucket_ruta_key;
alter table public.drive_cola drop constraint if exists drive_cola_bucket_ruta_pago_key;
alter table public.drive_cola add constraint drive_cola_bucket_ruta_pago_key unique nulls not distinct (bucket, ruta, pago_id);

-- 2. Qué archivos son el soporte de un pago pagado ------------------------------------

create or replace function public._drive_archivos_soporte_pago(p_pago_id uuid)
returns table (bucket text, ruta text, nombre text)
language sql
stable
security definer
set search_path = public
as $$
  select distinct on (x.bucket, x.ruta) x.bucket, x.ruta, x.nombre
    from public.pagos p
    cross join lateral (
      select 'ordenes_compra'::text, s.ruta,
             case s.tipo when 'factura' then 'Factura' else 'Cuenta de cobro' end || ' - '
               || coalesce(s.nombre_archivo, regexp_replace(s.ruta, '^.*/', ''))
        from public.orden_compra_soportes s
       where s.orden_compra_id = p.orden_compra_id and s.tipo in ('factura', 'cuenta_cobro')
      union all
      select 'ordenes_compra', f.ruta, 'Factura - ' || coalesce(f.nombre_archivo, regexp_replace(f.ruta, '^.*/', ''))
        from public.orden_compra_facturas f
       where f.orden_compra_id = p.orden_compra_id and f.anulada_at is null
      union all
      select 'actas', s.ruta,
             case s.tipo when 'factura' then 'Factura' else 'Cuenta de cobro' end || ' - '
               || coalesce(s.nombre_archivo, regexp_replace(s.ruta, '^.*/', ''))
        from public.acta_soportes s
       where s.acta_id = p.acta_id and s.tipo in ('factura', 'cuenta_cobro')
      union all
      select 'requisiciones_admin', i.soporte_ruta,
             case i.soporte_tipo when 'factura' then 'Factura' when 'cuenta_cobro' then 'Cuenta de cobro'
                                 when 'nomina' then 'Soporte de nómina' when 'relacion_caja_menor' then 'Relación de caja menor'
                                 else 'Soporte' end || ' - '
               || coalesce(i.soporte_nombre, regexp_replace(i.soporte_ruta, '^.*/', ''))
        from public.requisicion_admin_items i
       where i.id = p.requisicion_admin_item_id and i.soporte_ruta is not null
      union all
      select 'sinco', f.soporte_ruta, 'Factura - ' || coalesce(f.soporte_nombre, regexp_replace(f.soporte_ruta, '^.*/', ''))
        from public.sinco_filas f
       where f.id = p.sinco_fila_id and f.soporte_ruta is not null
    ) x(bucket, ruta, nombre)
   where p.id = p_pago_id and p.estado = 'dispersado' and p.referencia is not null
   order by x.bucket, x.ruta;
$$;

-- 3. A dónde va la copia ----------------------------------------------------------------

create or replace function public._drive_destino_soporte_pago(p_pago_id uuid, p_bucket text, p_ruta text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_nombre text;
  r record;
begin
  select a.nombre into v_nombre
    from public._drive_archivos_soporte_pago(p_pago_id) a
   where a.bucket = p_bucket and a.ruta = p_ruta
   limit 1;
  if v_nombre is null then
    return null;  -- ya no está pagado (rebotó) o el archivo ya no es su soporte
  end if;

  select p.referencia, p.anio, p.semana, p.dispersado_en, t.razon_social, d.anio as d_anio, d.semana as d_semana into r
    from public.pagos p
    left join public.terceros t on t.id = p.tercero_id
    left join public.dispersion_pagos dp on dp.pago_id = p.id and dp.rebotado_en is null
    left join public.dispersiones d on d.id = dp.dispersion_id
   where p.id = p_pago_id;

  return public._drive_resultado(null,
    array['Pagos', 'Soportes',
          case when r.d_anio is not null and r.d_semana is not null then r.d_anio || ' - Semana ' || lpad(r.d_semana::text, 2, '0')
               when r.anio is not null and r.semana is not null then r.anio || ' - Semana ' || lpad(r.semana::text, 2, '0')
               else public._drive_semana(r.dispersado_en) end,
          'REF ' || r.referencia || coalesce(' - ' || nullif(trim(r.razon_social), ''), '')],
    v_nombre);
end;
$$;

-- 4. Encolar las copias de unos pagos -----------------------------------------------------

create or replace function public._drive_encolar_soportes_pagos(p_pagos uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_filas integer;
begin
  insert into public.drive_cola (bucket, ruta, pago_id)
  select a.bucket, a.ruta, x.id
    from (select distinct id from unnest(p_pagos) as u(id) where id is not null) x
    cross join lateral public._drive_archivos_soporte_pago(x.id) a
  on conflict (bucket, ruta, pago_id) do update
     set estado = 'pendiente', intentos = 0, siguiente_intento = now(), ultimo_error = null, creado_en = now()
   where public.drive_cola.estado = 'omitido';  -- rebotó y se volvió a pagar
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;

-- Disparador común: nunca hace fallar el pago ni la subida del soporte.
create or replace function public._drive_soportes_pago_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pagos uuid[];
begin
  begin
    if tg_table_name = 'pagos' then
      v_pagos := array[new.id];
    elsif tg_table_name in ('orden_compra_soportes', 'orden_compra_facturas') then
      select array_agg(p.id) into v_pagos from public.pagos p
       where p.orden_compra_id = new.orden_compra_id and p.estado = 'dispersado';
    elsif tg_table_name = 'acta_soportes' then
      select array_agg(p.id) into v_pagos from public.pagos p
       where p.acta_id = new.acta_id and p.estado = 'dispersado';
    elsif tg_table_name = 'requisicion_admin_items' then
      select array_agg(p.id) into v_pagos from public.pagos p
       where p.requisicion_admin_item_id = new.id and p.estado = 'dispersado';
    elsif tg_table_name = 'sinco_filas' then
      select array_agg(p.id) into v_pagos from public.pagos p
       where p.sinco_fila_id = new.id and p.estado = 'dispersado';
    end if;
    if v_pagos is not null then
      perform public._drive_encolar_soportes_pagos(v_pagos);
    end if;
  exception when others then
    null;  -- la copia a Drive nunca hace fallar nada
  end;
  return null;
end;
$$;

drop trigger if exists trg_drive_soportes_pago on public.pagos;
create trigger trg_drive_soportes_pago
  after update of estado, referencia on public.pagos
  for each row
  when (new.estado = 'dispersado' and (old.estado is distinct from new.estado or old.referencia is distinct from new.referencia))
  execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago_nuevo on public.pagos;
create trigger trg_drive_soportes_pago_nuevo
  after insert on public.pagos
  for each row when (new.estado = 'dispersado')
  execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago on public.orden_compra_soportes;
create trigger trg_drive_soportes_pago
  after insert on public.orden_compra_soportes
  for each row when (new.tipo in ('factura', 'cuenta_cobro'))
  execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago on public.orden_compra_facturas;
create trigger trg_drive_soportes_pago
  after insert on public.orden_compra_facturas
  for each row execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago on public.acta_soportes;
create trigger trg_drive_soportes_pago
  after insert on public.acta_soportes
  for each row when (new.tipo in ('factura', 'cuenta_cobro'))
  execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago on public.requisicion_admin_items;
create trigger trg_drive_soportes_pago
  after update of soporte_ruta on public.requisicion_admin_items
  for each row when (new.soporte_ruta is not null and new.soporte_ruta is distinct from old.soporte_ruta)
  execute function public._drive_soportes_pago_trg();

drop trigger if exists trg_drive_soportes_pago on public.sinco_filas;
create trigger trg_drive_soportes_pago
  after update of soporte_ruta on public.sinco_filas
  for each row when (new.soporte_ruta is not null and new.soporte_ruta is distinct from old.soporte_ruta)
  execute function public._drive_soportes_pago_trg();

-- 5. Funciones de la cola con la llave nueva (cuerpos vivos del 2026-12-16 + lo de las copias) --

create or replace function public._drive_encolar_objeto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.name is not distinct from old.name and new.version is not distinct from old.version then
    return null;
  end if;
  if new.name like '%.emptyFolderPlaceholder' or coalesce(new.is_delete_marker, false) then
    return null;
  end if;
  -- Requisiciones: va el Excel semanal, no cada anexo (20270101007000).
  if new.bucket_id = 'requisiciones' then
    return null;
  end if;
  begin
    insert into public.drive_cola (bucket, ruta) values (new.bucket_id, new.name)
    on conflict (bucket, ruta, pago_id) do update
       set estado = 'pendiente', intentos = 0, siguiente_intento = now(), ultimo_error = null, creado_en = now()
     where public.drive_cola.estado <> 'subiendo';
    -- Sobreescrito: sus copias en Pagos/Soportes también se actualizan (20270101011000).
    update public.drive_cola
       set estado = 'pendiente', intentos = 0, siguiente_intento = now(), ultimo_error = null
     where bucket = new.bucket_id and ruta = new.name and pago_id is not null
       and estado in ('subido', 'error');
  exception when others then
    null;
  end;
  return null;
end;
$$;

create or replace function public.drive_encolar_existentes()
returns integer
language sql
security definer
set search_path = public
as $$
  with nuevos as (
    insert into public.drive_cola (bucket, ruta)
    select o.bucket_id, o.name from storage.objects o
     where o.name not like '%.emptyFolderPlaceholder' and not coalesce(o.is_delete_marker, false)
    on conflict (bucket, ruta, pago_id) do nothing
    returning 1)
  select count(*)::integer from nuevos;
$$;

create or replace function public.tomar_drive(p_limite integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.drive_cola%rowtype;
  v jsonb;
  v_salida jsonb := '[]'::jsonb;
begin
  update public.drive_cola
     set estado = 'error', ultimo_error = coalesce(ultimo_error, 'Sin respuesta de la subida'), siguiente_intento = now()
   where estado = 'subiendo' and tomado_en < now() - interval '15 minutes';

  for r in
    select * from public.drive_cola c
     where c.estado in ('pendiente', 'error') and c.intentos < 5 and c.siguiente_intento <= now()
     order by c.creado_en
     limit least(greatest(coalesce(p_limite, 10), 1), 25)
     for update skip locked
  loop
    if r.pago_id is not null then
      -- Copia del soporte de un pago pagado en Pagos/Soportes (20270101011000).
      v := public._drive_destino_soporte_pago(r.pago_id, r.bucket, r.ruta);
      if v is null then
        update public.drive_cola
           set estado = 'omitido', ultimo_error = 'El pago ya no está pagado o el archivo ya no es su soporte.'
         where id = r.id;
        continue;
      end if;
    else
      v := public._drive_destino(r.bucket, r.ruta);
      if v is null then
        if r.creado_en > now() - interval '24 hours' then
          update public.drive_cola set siguiente_intento = now() + interval '15 minutes' where id = r.id;
          continue;
        end if;
        v := public._drive_resultado(null, array['Otros', r.bucket], regexp_replace(r.ruta, '^.*/', ''));
      end if;
    end if;
    update public.drive_cola set estado = 'subiendo', tomado_en = now(), intentos = intentos + 1 where id = r.id;
    v_salida := v_salida || jsonb_build_array(jsonb_build_object(
      'id', r.id, 'bucket', r.bucket, 'ruta', r.ruta, 'drive_file_id', r.drive_file_id, 'destino', v));
  end loop;
  return v_salida;
end;
$$;

revoke all on function public._drive_archivos_soporte_pago(uuid) from public, anon, authenticated;
revoke all on function public._drive_destino_soporte_pago(uuid, text, text) from public, anon, authenticated;
revoke all on function public._drive_encolar_soportes_pagos(uuid[]) from public, anon, authenticated;
revoke all on function public._drive_soportes_pago_trg() from public, anon, authenticated;
revoke all on function public._drive_encolar_objeto() from public, anon, authenticated;
revoke all on function public.drive_encolar_existentes() from public, anon, authenticated;
revoke all on function public.tomar_drive(integer) from public, anon, authenticated;
grant execute on function public.tomar_drive(integer) to service_role;

-- 6. Los pagos que ya están pagados ----------------------------------------------------------

select public._drive_encolar_soportes_pagos(array(select p.id from public.pagos p where p.estado = 'dispersado'));

commit;
