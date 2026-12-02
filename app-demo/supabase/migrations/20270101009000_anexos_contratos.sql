-- Anexos adicionales de los contratos y documentos del tercero para Jurídica (2026-12-02,
-- decisiones de la usuaria).
--
-- 1. Anexos adicionales (contrato_anexos): en TODOS los contratos (por grupos y generales)
--    se pueden adjuntar uno o más archivos que Jurídica pida aparte de los documentos del
--    tipo de contrato. Hasta 20 por contrato, 10 MB, PDF, imagen, Excel o Word, con una
--    descripción opcional. Los agrega quien solicita contratos (solicitar_contratos) o
--    Jurídica (aprobar_contratos), si ve el proyecto, mientras el contrato no esté
--    rechazado ni liquidado. Los quita quien los subió, hasta que se apruebe la minuta.
--    Los ve quien ve los documentos del contrato (misma regla que contrato_documentos).
--    Archivo en el bucket "contratos", carpeta <contrato>/anexos/. Historial del contrato:
--    anexo_agregado / anexo_eliminado. Copia en Drive: Contratos/<CJ>/Anexos.
-- 2. tercero_de_contratista(p_id): los datos del tercero del contratista y su RUT (Terceros),
--    para que Jurídica vea en la solicitud todo lo que se subió. Misma regla de acceso que
--    certificaciones_contratista, sin exigir ver_datos_bancarios (el RUT no es bancario).
--
-- Solo agrega (más el parche del destino en Drive y el borrado de archivos del bucket).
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
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% tiene el texto esperado más de una vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

-- ------------------------------------------------------------ Tabla
create table if not exists public.contrato_anexos (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  ruta text not null unique,
  nombre_archivo text not null,
  descripcion text,
  mime text,
  tamano bigint,
  subido_por uuid references public.perfiles(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_contrato_anexos_contrato on public.contrato_anexos (contrato_id);
create index if not exists idx_contrato_anexos_subido_por on public.contrato_anexos (subido_por);

alter table public.contrato_anexos enable row level security;
drop policy if exists contrato_anexos_select on public.contrato_anexos;
create policy contrato_anexos_select on public.contrato_anexos for select to authenticated
  using ((exists (select 1 from public.contratos c where c.id = contrato_anexos.contrato_id))
         and ((select public.tiene_pestana((select auth.uid()), 'contratos.solicitar'))
              or (select public.tiene_pestana((select auth.uid()), 'contratos.preaprobacion'))
              or (select public.tiene_pestana((select auth.uid()), 'contratos.contratos'))
              or (select public.tiene_pestana((select auth.uid()), 'contratos.aprobar_minutas'))));
revoke all on public.contrato_anexos from anon, authenticated;
grant select on public.contrato_anexos to authenticated;

-- ------------------------------------------------------------ Bucket y Storage
-- El bucket "contratos" solo aceptaba PDF, JPG y PNG: los anexos también aceptan WEBP,
-- Excel y Word (los demás documentos siguen revisando su tipo en la app y la base).
update storage.buckets
   set allowed_mime_types = array[
     'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
     'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
     'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
 where id = 'contratos';

-- ¿La ruta ya es un anexo registrado? (SECURITY DEFINER: la política de Storage no lee
-- contrato_anexos con su RLS, que la haría planear políticas anidadas.)
create or replace function public._ruta_anexo_contrato_registrada(p_ruta text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from contrato_anexos where ruta = p_ruta)
$$;
revoke all on function public._ruta_anexo_contrato_registrada(text) from public, anon;
grant execute on function public._ruta_anexo_contrato_registrada(text) to authenticated;

-- Subir: en la carpeta anexos de un contrato que la persona ve, con la acción de pedir
-- contratos o la de Jurídica.
drop policy if exists contratos_anexos_insert on storage.objects;
create policy contratos_anexos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'contratos'
              and (storage.foldername(name))[2] = 'anexos'
              and (storage.foldername(name))[1] in (select public._ids_contratos_visibles())
              and ((select public.tiene_accion((select auth.uid()), 'solicitar_contratos'))
                   or (select public.tiene_accion((select auth.uid()), 'aprobar_contratos'))));

-- Borrar: lo que subió la persona y ya no es anexo (si guardar falla, o al quitarlo).
drop policy if exists contratos_anexos_delete on storage.objects;
create policy contratos_anexos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'contratos'
         and (storage.foldername(name))[2] = 'anexos'
         and owner_id = (select auth.uid())::text
         and not public._ruta_anexo_contrato_registrada(name));

-- El borrado general del bucket (quien pide contratos) no debe tocar anexos registrados.
drop policy if exists contratos_archivos_delete on storage.objects;
create policy contratos_archivos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'contratos'
         and (select public.tiene_accion((select auth.uid()), 'solicitar_contratos'))
         and not (exists (select 1 from public.contrato_documentos d where d.ruta = objects.name))
         and (storage.foldername(name))[2] is distinct from 'anexos');

-- Ver: la política de siempre (contratos_archivos_select) ya cubre la carpeta del contrato.

-- ------------------------------------------------------------ Funciones
create or replace function public._exigir_anexos_contrato(p_contrato uuid, p_quitar boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_c record;
begin
  if v_uid is null then
    raise exception 'No autenticado.';
  end if;
  select id, proyecto_id, estado, minuta_estado, liquidado_at into v_c from contratos where id = p_contrato for update;
  if not found then
    raise exception 'El contrato no existe.';
  end if;
  if not (public.tiene_accion(v_uid, 'solicitar_contratos') or public.tiene_accion(v_uid, 'aprobar_contratos')) then
    raise exception 'No tienes permiso para cambiar los anexos del contrato.';
  end if;
  if v_c.proyecto_id is not null and not public.usuario_puede_ver_proyecto(v_uid, v_c.proyecto_id) then
    raise exception 'No tienes acceso al proyecto de este contrato.';
  end if;
  if v_c.estado = 'rechazada' then
    raise exception 'El contrato está rechazado: ya no se cambian sus anexos.';
  end if;
  if v_c.liquidado_at is not null then
    raise exception 'El contrato está liquidado: ya no se cambian sus anexos.';
  end if;
  if p_quitar and v_c.estado = 'aprobada' and v_c.minuta_estado = 'aprobada' then
    raise exception 'El contrato ya está aprobado: sus anexos no se quitan.';
  end if;
end;
$$;

create or replace function public.agregar_anexo_contrato(p_contrato uuid, p_anexo jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ruta text := nullif(trim(coalesce(p_anexo->>'ruta', '')), '');
  v_mime text := p_anexo->>'mime';
  v_nombre text := left(coalesce(nullif(trim(p_anexo->>'nombre_archivo'), ''), 'anexo'), 200);
  v_desc text := left(nullif(regexp_replace(trim(coalesce(p_anexo->>'descripcion', '')), '\s+', ' ', 'g'), ''), 200);
  v_id uuid;
begin
  perform public._exigir_anexos_contrato(p_contrato);
  if (select count(*) from contrato_anexos where contrato_id = p_contrato) >= 20 then
    raise exception 'Un contrato puede tener máximo 20 anexos adicionales.';
  end if;
  if v_ruta is null or v_ruta not like p_contrato::text || '/anexos/%' then
    raise exception 'La ruta del archivo no es de este contrato.';
  end if;
  if coalesce(v_mime, '') not in (
    'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    raise exception 'El anexo debe ser PDF, imagen, Excel o Word.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'contratos' and o.name = v_ruta) then
    raise exception 'No se encontró el archivo. Vuelve a adjuntarlo.';
  end if;
  insert into contrato_anexos (contrato_id, ruta, nombre_archivo, descripcion, mime, tamano, subido_por)
  values (p_contrato, v_ruta, v_nombre, v_desc, v_mime, nullif(p_anexo->>'tamano', '')::bigint, auth.uid())
  returning id into v_id;
  perform public._anotar_historial('contrato', p_contrato, 'anexo_agregado',
    jsonb_strip_nulls(jsonb_build_object('archivo', v_nombre, 'descripcion', v_desc)), null);
  return v_id;
end;
$$;

create or replace function public.eliminar_anexo_contrato(p_anexo uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a contrato_anexos%rowtype;
begin
  select * into v_a from contrato_anexos where id = p_anexo;
  if not found then
    raise exception 'El anexo no existe.';
  end if;
  perform public._exigir_anexos_contrato(v_a.contrato_id, true);
  if v_a.subido_por is distinct from auth.uid() then
    raise exception 'Solo quien subió el anexo lo puede quitar.';
  end if;
  delete from contrato_anexos where id = p_anexo;
  perform public._anotar_historial('contrato', v_a.contrato_id, 'anexo_eliminado',
    jsonb_strip_nulls(jsonb_build_object('archivo', v_a.nombre_archivo, 'descripcion', v_a.descripcion)), null);
  return v_a.ruta;
end;
$$;

revoke all on function public._exigir_anexos_contrato(uuid, boolean) from public, anon, authenticated;
revoke all on function public.agregar_anexo_contrato(uuid, jsonb) from public, anon;
revoke all on function public.eliminar_anexo_contrato(uuid) from public, anon;
grant execute on function public.agregar_anexo_contrato(uuid, jsonb) to authenticated;
grant execute on function public.eliminar_anexo_contrato(uuid) to authenticated;

-- Datos y RUT del tercero del contratista (para Jurídica en la solicitud).
create or replace function public.tercero_de_contratista(p_id uuid)
returns table(tercero_id uuid, tipo_documento text, numero_documento text, dv text, razon_social text,
              correo text, telefono text, direccion text, ciudad text,
              rut_ruta text, rut_nombre text, rut_mime text, rut_subido_en timestamptz, rut_por_revisar boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not (public.tiene_pestana(v_uid, 'contratos.contratistas')
          or public.tiene_pestana(v_uid, 'contratos.preaprobacion')
          or public.tiene_pestana(v_uid, 'contratos.aprobar_minutas')
          or public.tiene_accion(v_uid, 'solicitar_contratos')
          or public.tiene_accion(v_uid, 'gestionar_contratistas')) then
    raise exception 'No tienes permiso para ver los contratistas.';
  end if;
  return query
    select t.id, t.tipo_documento, t.numero_documento, t.dv, t.razon_social,
           t.correo, t.telefono, t.direccion, t.ciudad,
           t.rut_ruta, t.rut_nombre, t.rut_mime, t.rut_subido_en, coalesce(t.rut_por_revisar, false)
      from public.contratistas k
      join public.terceros t on t.id = k.tercero_id
     where k.id = p_id;
end;
$$;
revoke all on function public.tercero_de_contratista(uuid) from public, anon;
grant execute on function public.tercero_de_contratista(uuid) to authenticated;

-- ------------------------------------------------------------ Copia en Drive
select pg_temp._parche('public._drive_destino(text,text)'::regprocedure,
$a$    select c.proyecto_id, c.id as contrato_id into r from public.contratos c where c.firmado_ruta = p_ruta limit 1;$a$,
$b$    -- Anexos adicionales (20270101009000).
    select c.proyecto_id, c.id as contrato_id, a.descripcion, a.nombre_archivo into r
      from public.contrato_anexos a join public.contratos c on c.id = a.contrato_id where a.ruta = p_ruta limit 1;
    if found then
      return public._drive_resultado(r.proyecto_id, array['Contratos', public._drive_carpeta_contrato(r.contrato_id), 'Anexos'],
                                     coalesce(r.descripcion || ' - ', '') || coalesce(r.nombre_archivo, v_archivo));
    end if;
    select c.proyecto_id, c.id as contrato_id into r from public.contratos c where c.firmado_ruta = p_ruta limit 1;$b$);

commit;
