-- Reversa de 20270101010000_cambiar_empresa_pagos.sql. Los grupos empresariales ya cambiados se quedan.

begin;
set local lock_timeout = '10s';
drop function if exists public.cambiar_empresa_pagos(uuid[], uuid);
commit;
