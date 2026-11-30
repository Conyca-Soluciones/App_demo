-- Dos cambios pequeños de Pagos administrativos (decisiones de la usuaria, 2026-11-30):
--
-- 1. Crear un tercero desde la NÓMINA sin RUT: crear_tercero acepta
--    p_datos.rut_opcional = true y, si el tercero NO es NIT (persona natural),
--    lo crea sin RUT. Un NIT lo sigue exigiendo; fuera de la nómina, igual que antes.
--
-- 2. A&F › Administrativo › Registro pagos administrativos
--    (/ayf/registro-pagos-administrativos, pestaña
--    ayf.registro_pagos_administrativos): los pagos administrativos de TODOS
--    (cuadros, nóminas y reembolsos de caja menor), de todos los proyectos,
--    solo consulta. _ve_requisiciones_admin acepta la pestaña, así que la lista,
--    el detalle, el historial, la RLS de las tablas y los soportes del bucket la
--    siguen solas. El número de cuenta completo en el detalle sigue solo para
--    Aprobación de pagos y el Administrador (a los demás, enmascarado).
--    La pestaña se da a Gerencia, Auxiliar administrativo, Financiera y Líder
--    Financiera (el Administrador ya tiene todo).
--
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

-- 1. Tercero sin RUT desde la nómina (solo persona natural) -----------------------------

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  '  if jsonb_typeof(p_datos -> ''rut'') is distinct from ''object'' then
    raise exception ''Adjunta el RUT.'';',
  '  -- Desde la nómina (20270101008600) una persona natural se crea sin RUT.
  if jsonb_typeof(p_datos -> ''rut'') is distinct from ''object''
     and not (coalesce((p_datos ->> ''rut_opcional'')::boolean, false) and v_tipo <> ''NIT'') then
    raise exception ''Adjunta el RUT.'';');

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  '  perform public._rut_tercero_nuevo(v_id, p_datos -> ''rut'');',
  '  if jsonb_typeof(p_datos -> ''rut'') = ''object'' then
    perform public._rut_tercero_nuevo(v_id, p_datos -> ''rut'');
  end if;');

-- 2. Registro de pagos administrativos ---------------------------------------------

create or replace function public._ve_requisiciones_admin(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.es_admin(p_uid)
      or public.tiene_pestana(p_uid, 'ayf.aprobacion_pagos')
      -- Registro pagos administrativos (20270101008600): solo consulta.
      or public.tiene_pestana(p_uid, 'ayf.registro_pagos_administrativos')
$$;

-- El número de cuenta completo, solo para quien aprueba pagos (como antes).
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  '                                     when v_ve_ayf then c.numero_cuenta',
  '                                     when public.es_admin(v_uid) or public.tiene_pestana(v_uid, ''ayf.aprobacion_pagos'') then c.numero_cuenta');

insert into public.rol_permisos (rol_id, permiso)
select r.id, 'tab.ayf.registro_pagos_administrativos'
  from public.roles r
 where r.clave in ('gerencia', 'auxiliar_administrativo', 'financiera', 'lider_financiera')
on conflict do nothing;

commit;
