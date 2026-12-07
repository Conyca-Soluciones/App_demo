-- Reversa de 20270101010300_borrar_insumo_y_nombres.sql. Los insumos ya borrados no vuelven (su fila completa queda en
-- historial_eventos, evento 'eliminado', datos->'insumo').

begin;
set local lock_timeout = '10s';
drop function if exists public.eliminar_insumo(uuid);
drop function if exists public.insumos_por_nombre(text[]);
commit;
