-- Reversa de 20270101011400_deshacer_rechazo_pago.sql. Los rechazos ya deshechos se quedan así.
drop function if exists public.deshacer_rechazo_pago(uuid);
