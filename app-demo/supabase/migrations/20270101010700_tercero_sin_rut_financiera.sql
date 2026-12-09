-- Tercero sin RUT, solo Financiera (decisión de la usuaria, 2026-12-09). Al crear un
-- tercero desde Pagos administrativos (cuadro de pagos o nómina), solo quien tiene el
-- rol Financiera, Líder Financiera o Administrador puede marcar
-- "Sin RUT" (p_datos.sin_rut) y crearlo sin el archivo, también si es NIT.
-- Cualquier otra persona que lo mande recibe el error. El RUT se puede subir
-- después en la ficha del tercero. Se anota en terceros.observaciones quién lo creó
-- sin RUT. Reversa en supabase/reversa/.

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

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  $a$  -- Desde la nómina (20270101008600) una persona natural se crea sin RUT.
  if jsonb_typeof(p_datos -> 'rut') is distinct from 'object'
     and not (coalesce((p_datos ->> 'rut_opcional')::boolean, false) and v_tipo <> 'NIT') then
    raise exception 'Adjunta el RUT.';
  end if;$a$,
  $b$  -- Sin RUT: solo los roles Financiera, Líder Financiera y Administrador (20270101010700).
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
  elsif jsonb_typeof(p_datos -> 'rut') is distinct from 'object'
     and not (coalesce((p_datos ->> 'rut_opcional')::boolean, false) and v_tipo <> 'NIT') then
    raise exception 'Adjunta el RUT.';
  end if;$b$);

commit;
