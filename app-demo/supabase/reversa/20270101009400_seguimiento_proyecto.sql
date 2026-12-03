-- Reversa de 20270101009400_seguimiento_proyecto.sql: se quita la pestaña Seguimiento del proyecto.

begin;
set local lock_timeout = '10s';

drop function if exists public.soporte_pago_admin_proyecto(uuid);
drop function if exists public.pagos_admin_proyecto(uuid);
drop function if exists public.requisiciones_en_espera_proyecto(uuid);
drop function if exists public._exigir_seguimiento(uuid);
delete from public.rol_permisos where permiso = 'tab.control.seguimiento';

commit;
