-- Reversa de 20270101010500_devolver_extraordinaria.sql: quita devolver y corregir
-- extraordinarias y las columnas de la marca. Una requisición devuelta queda como
-- rechazada (sus líneas ya están rechazadas).
begin;
drop function if exists public.corregir_requisicion_extraordinaria(uuid, jsonb, date, boolean, text, text);
drop function if exists public.devolver_requisicion_extraordinaria(uuid, text);
alter table public.requisiciones drop column if exists devuelta_por;
alter table public.requisiciones drop column if exists devuelta_at;
commit;
