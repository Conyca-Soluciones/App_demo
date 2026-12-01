-- Reversa de 20270101008800_borrador_pagos_administrativos.sql: se borra la tabla
-- de borradores (con lo guardado). Los soportes que solo usaba un borrador quedan
-- en el bucket requisiciones_admin sin ítem (su dueño los puede borrar).
begin;
drop table if exists public.requisiciones_admin_borradores;
commit;
