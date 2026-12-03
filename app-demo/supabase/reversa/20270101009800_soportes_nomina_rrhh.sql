-- Reversa de 20270101009800_soportes_nomina_rrhh.sql. Los soportes ya puestos se quedan.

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

select pg_temp._parche('public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[])'::regprocedure,
$a$             where (not coalesce(p_mias, true) or x.creado_por = v_uid
                    -- Recursos Humanos ve todas las nóminas (20270101009800).
                    or (x.tipo = 'nomina' and (select public.tiene_accion(v_uid, 'cambiar_soportes_nomina'))))
$a$,
$b$             where (not coalesce(p_mias, true) or x.creado_por = v_uid)
$b$);
select pg_temp._parche('public.historial_requisicion_admin(uuid)'::regprocedure,
$a$or public._ve_requisiciones_admin(v_uid)
                       or (r.tipo = 'nomina' and public.tiene_accion(v_uid, 'cambiar_soportes_nomina')))) then$a$,
$b$or public._ve_requisiciones_admin(v_uid))) then$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
$a$               -- Recursos Humanos adjunta o cambia el soporte de la nómina ya enviada (20270101009800).
               'soporte_editable', v_r.tipo = 'nomina' and public.tiene_accion(v_uid, 'cambiar_soportes_nomina')
                                   and public._motivo_soporte_nomina_fijo(i.id) is null,
               'pago_item', g.item,$a$,
$b$               'pago_item', g.item,$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
$a$and not v_ve_ayf and v_r.revisor_id is distinct from v_uid
                           and not (v_r.tipo = 'nomina' and public.tiene_accion(v_uid, 'cambiar_soportes_nomina'))) then$a$,
$b$and not v_ve_ayf and v_r.revisor_id is distinct from v_uid) then$b$);

alter policy requisiciones_admin_select on public.requisiciones_admin
  using (creado_por = (select auth.uid())
         or revisor_id = (select auth.uid())
         or (select public._ve_requisiciones_admin((select auth.uid())))
         or id in (select g.requisicion_admin_id from public.pagos g));
alter policy requisicion_admin_items_select on public.requisicion_admin_items
  using (exists (select 1 from public.requisiciones_admin r
                  where r.id = requisicion_admin_items.requisicion_id
                    and (r.creado_por = (select auth.uid())
                        or r.revisor_id = (select auth.uid())
                        or (select public._ve_requisiciones_admin((select auth.uid())))))
         or id in (select g.requisicion_admin_item_id from public.pagos g));

drop function if exists public.guardar_soporte_nomina(uuid, jsonb);
drop function if exists public._motivo_soporte_nomina_fijo(uuid);
delete from public.rol_permisos where permiso = 'accion.cambiar_soportes_nomina';

commit;
