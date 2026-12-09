-- Reversa de 20270101010700_tercero_sin_rut_financiera.sql: crear un tercero vuelve a
-- exigir el RUT (salvo una persona natural desde la nómina). Los terceros ya creados
-- sin RUT se quedan así.
begin;

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_b in d) > 0 then
    return;
  end if;
  if position(p_a in d) = 0 then
    raise exception '% no tiene el texto esperado: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  $a$  -- Sin RUT: solo los roles Financiera, Líder Financiera y Administrador (20270101010700).
  if coalesce((p_datos ->> 'sin_rut')::boolean, false) then
    if not exists (select 1 from public.perfiles pf join public.roles ro on ro.id = pf.rol_id
                    where pf.id = auth.uid() and ro.clave in ('financiera', 'lider_financiera', 'administrador')) then
      raise exception 'Solo Financiera puede crear un tercero sin RUT.';
    end if;
    if jsonb_typeof(p_datos -> 'rut') = 'object' then
      raise exception 'Marcaste que no tiene RUT: quita el archivo.';
    end if;
    v_obs := concat_ws(E'\n', v_obs, 'Creado sin RUT por ' || coalesce((select nombre from public.perfiles where id = auth.uid()), 'Financiera')
                                      || ' el ' || to_char(now() at time zone 'America/Bogota', 'DD/MM/YYYY') || '.');
  -- Desde la nómina (20270101008600) una persona natural se crea sin RUT.
  elsif jsonb_typeof(p_datos -> 'rut') is distinct from 'object'$a$,
  $b$  -- Desde la nómina (20270101008600) una persona natural se crea sin RUT.
  if jsonb_typeof(p_datos -> 'rut') is distinct from 'object'$b$);

commit;
