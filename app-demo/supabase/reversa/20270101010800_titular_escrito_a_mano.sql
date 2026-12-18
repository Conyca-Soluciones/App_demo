-- Reversa de 20270101010800_titular_escrito_a_mano.sql. Quita el bloqueo, la función y
-- los disparadores. Las columnas solo_titular / escrita_a_mano se conservan (los terceros
-- y cuentas creados así siguen siendo terceros y cuentas normales, PENDIENTES).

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

select pg_temp._parche('public.enviar_pagos_a_liquidar(uuid[])'::regprocedure,
  $a$         and (g.cuenta_tercero_id is not null or public.pago_es_pse(g))
         -- Titular escrito a mano: hasta que Financiera verifique la cuenta (20270101010800).
         and (g.cuenta_tercero_id is null
              or g.cuenta_tercero_id not in (select c.id from public.terceros_cuentas c
                                              where c.escrita_a_mano and c.estado <> 'ACTIVO'))
         and (g.sinco_fila_id is null$a$,
  $b$         and (g.cuenta_tercero_id is not null or public.pago_es_pse(g))
         and (g.sinco_fila_id is null$b$);

select pg_temp._parche('public.enviar_pagos_a_liquidar_detalle(uuid[])'::regprocedure,
  $a$  select count(*) into v_sin_verificar
    from public.pagos g
    join public.terceros_cuentas c on c.id = g.cuenta_tercero_id and c.escrita_a_mano and c.estado <> 'ACTIVO'
   where g.id = any (coalesce(p_ids, '{}'))
     and g.estado = 'aprobado' and g.liquidacion_estado is null and g.semana is not null
     and (public.tiene_pestana(auth.uid(), 'ayf.aprobacion_pagos')
          or g.consolidado_id in (select public._consolidados_visibles(auth.uid())));
  v_n := public.enviar_pagos_a_liquidar(p_ids);
  return jsonb_build_object('enviados', v_n, 'sin_cuenta', v_sin_cuenta, 'sin_soporte', v_sin_soporte, 'sin_rut', v_sin_rut,
                            'sin_verificar', v_sin_verificar);$a$,
  $b$  v_n := public.enviar_pagos_a_liquidar(p_ids);
  return jsonb_build_object('enviados', v_n, 'sin_cuenta', v_sin_cuenta, 'sin_soporte', v_sin_soporte, 'sin_rut', v_sin_rut);$b$);

select pg_temp._parche('public.enviar_pagos_a_liquidar_detalle(uuid[])'::regprocedure,
  $a$  v_n integer;
  v_sin_verificar integer;
begin$a$,
  $b$  v_n integer;
begin$b$);

select pg_temp._parche('public._pago_novedad(uuid)'::regprocedure,
  $a$then case when c.escrita_a_mano
        then 'Titular escrito a mano: Financiera debe verificar la cuenta contra la certificación bancaria (Terceros › Cuentas por verificar) antes de enviarlo a liquidar.'
        else 'La cuenta bancaria del tercero está pendiente de verificar.' end$a$,
  $b$then 'La cuenta bancaria del tercero está pendiente de verificar.'$b$);

select pg_temp._parche('public.cuentas_por_verificar()'::regprocedure,
  $a$                 'creado_en', c.creado_en, 'creado_por', p.nombre,
                 'escrita_a_mano', c.escrita_a_mano, 'solo_titular', t.solo_titular,
                 'certificacion', case
$a$,
  $b$                 'creado_en', c.creado_en, 'creado_por', p.nombre,
                 'certificacion', case
$b$);

drop trigger if exists trg_proveedor_tercero_completo on public.proveedores;
drop trigger if exists trg_contratista_tercero_completo on public.contratistas;
drop trigger if exists trg_req_admin_item_tercero_completo on public.requisicion_admin_items;
drop trigger if exists trg_tercero_completa_solo_titular on public.terceros;
drop function if exists public._rol_exige_tercero_completo();
drop function if exists public._exigir_tercero_completo(uuid);
drop function if exists public._tercero_completa_solo_titular();
drop function if exists public.crear_titular_cuenta(jsonb, jsonb);

commit;
