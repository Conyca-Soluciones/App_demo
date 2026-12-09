-- Reversa de 20270101010400_borrador_solicitud_contrato.sql: se borra la tabla de
-- borradores (con lo guardado). Los documentos que solo usaba un borrador quedan
-- en el bucket contratos sin contrato (quien pide contratos los puede borrar).
begin;
drop table if exists public.contratos_borradores;
commit;
