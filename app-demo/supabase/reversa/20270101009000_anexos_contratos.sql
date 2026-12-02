-- Reversa de 20270101009000_anexos_contratos.sql: quita los anexos adicionales de los
-- contratos (la tabla con su contenido; los archivos quedan en el bucket), la función
-- tercero_de_contratista y el destino de Drive; el bucket vuelve a PDF, JPG y PNG.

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

select pg_temp._parche('public._drive_destino(text,text)'::regprocedure,
$a$    -- Anexos adicionales (20270101009000).
    select c.proyecto_id, c.id as contrato_id, a.descripcion, a.nombre_archivo into r
      from public.contrato_anexos a join public.contratos c on c.id = a.contrato_id where a.ruta = p_ruta limit 1;
    if found then
      return public._drive_resultado(r.proyecto_id, array['Contratos', public._drive_carpeta_contrato(r.contrato_id), 'Anexos'],
                                     coalesce(r.descripcion || ' - ', '') || coalesce(r.nombre_archivo, v_archivo));
    end if;
$a$, '');

drop function public.tercero_de_contratista(uuid);
drop function public.eliminar_anexo_contrato(uuid);
drop function public.agregar_anexo_contrato(uuid, jsonb);
drop function public._exigir_anexos_contrato(uuid, boolean);

drop policy if exists contratos_anexos_insert on storage.objects;
drop policy if exists contratos_anexos_delete on storage.objects;
drop policy if exists contratos_archivos_delete on storage.objects;
create policy contratos_archivos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'contratos'
         and (select public.tiene_accion((select auth.uid()), 'solicitar_contratos'))
         and not (exists (select 1 from public.contrato_documentos d where d.ruta = objects.name)));

drop function public._ruta_anexo_contrato_registrada(text);
drop table public.contrato_anexos;

update storage.buckets set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'] where id = 'contratos';

commit;
