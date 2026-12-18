-- Reversa de 20270101011000_drive_soportes_pagos.sql: deja de copiar los soportes de los pagos
-- en Pagos/Soportes. Lo que ya se copió se queda en Drive (bórralo a mano si hace falta).

begin;
set local lock_timeout = '10s';

drop trigger if exists trg_drive_soportes_pago on public.pagos;
drop trigger if exists trg_drive_soportes_pago_nuevo on public.pagos;
drop trigger if exists trg_drive_soportes_pago on public.orden_compra_soportes;
drop trigger if exists trg_drive_soportes_pago on public.orden_compra_facturas;
drop trigger if exists trg_drive_soportes_pago on public.acta_soportes;
drop trigger if exists trg_drive_soportes_pago on public.requisicion_admin_items;
drop trigger if exists trg_drive_soportes_pago on public.sinco_filas;

-- Las funciones de la cola vuelven a la llave (bucket, ruta) ANTES de cambiar la tabla.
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
    on conflict (bucket, ruta) do update
       set estado = 'pendiente', intentos = 0, siguiente_intento = now(), ultimo_error = null, creado_en = now()
     where public.drive_cola.estado <> 'subiendo';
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
    on conflict (bucket, ruta) do nothing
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
    v := public._drive_destino(r.bucket, r.ruta);
    if v is null then
      if r.creado_en > now() - interval '24 hours' then
        update public.drive_cola set siguiente_intento = now() + interval '15 minutes' where id = r.id;
        continue;
      end if;
      v := public._drive_resultado(null, array['Otros', r.bucket], regexp_replace(r.ruta, '^.*/', ''));
    end if;
    update public.drive_cola set estado = 'subiendo', tomado_en = now(), intentos = intentos + 1 where id = r.id;
    v_salida := v_salida || jsonb_build_array(jsonb_build_object(
      'id', r.id, 'bucket', r.bucket, 'ruta', r.ruta, 'drive_file_id', r.drive_file_id, 'destino', v));
  end loop;
  return v_salida;
end;
$$;

revoke all on function public._drive_encolar_objeto() from public, anon, authenticated;
revoke all on function public.drive_encolar_existentes() from public, anon, authenticated;
revoke all on function public.tomar_drive(integer) from public, anon, authenticated;
grant execute on function public.tomar_drive(integer) to service_role;

drop function if exists public._drive_soportes_pago_trg();
drop function if exists public._drive_encolar_soportes_pagos(uuid[]);
drop function if exists public._drive_destino_soporte_pago(uuid, text, text);
drop function if exists public._drive_archivos_soporte_pago(uuid);

delete from public.drive_cola where pago_id is not null;
alter table public.drive_cola drop constraint if exists drive_cola_bucket_ruta_pago_key;
alter table public.drive_cola add constraint drive_cola_bucket_ruta_key unique (bucket, ruta);
alter table public.drive_cola drop column if exists pago_id;

commit;
