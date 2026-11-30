-- Reversa de 20270101008600_registro_pagos_admin_y_rut_nomina.sql: crear un
-- tercero vuelve a exigir el RUT siempre y se quita el Registro de pagos
-- administrativos (pestaña y lectura). Los terceros que ya se crearon sin RUT
-- se quedan así (se les sube en su ficha).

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

delete from public.rol_permisos where permiso = 'tab.ayf.registro_pagos_administrativos';

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  '                                     when public.es_admin(v_uid) or public.tiene_pestana(v_uid, ''ayf.aprobacion_pagos'') then c.numero_cuenta',
  '                                     when v_ve_ayf then c.numero_cuenta');

create or replace function public._ve_requisiciones_admin(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.es_admin(p_uid)
      or public.tiene_pestana(p_uid, 'ayf.aprobacion_pagos')
$$;

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  '  if jsonb_typeof(p_datos -> ''rut'') = ''object'' then
    perform public._rut_tercero_nuevo(v_id, p_datos -> ''rut'');
  end if;

  if p_cuenta is not null then
    insert into public.terceros_cuentas',
  '  perform public._rut_tercero_nuevo(v_id, p_datos -> ''rut'');

  if p_cuenta is not null then
    insert into public.terceros_cuentas');

select pg_temp._parche('public.crear_tercero(jsonb,jsonb)'::regprocedure,
  '  -- Desde la nómina (20270101008600) una persona natural se crea sin RUT.
  if jsonb_typeof(p_datos -> ''rut'') is distinct from ''object''
     and not (coalesce((p_datos ->> ''rut_opcional'')::boolean, false) and v_tipo <> ''NIT'') then
    raise exception ''Adjunta el RUT.'';',
  '  if jsonb_typeof(p_datos -> ''rut'') is distinct from ''object'' then
    raise exception ''Adjunta el RUT.'';');

commit;
