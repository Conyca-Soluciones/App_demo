-- Reversa de 20270101010200_conversion_en_insumo.sql. Las conversiones ya guardadas se quedan (se quitan en la Maestra).

begin;
set local lock_timeout = '10s';
drop function if exists public.guardar_conversiones_insumos(jsonb);
commit;
