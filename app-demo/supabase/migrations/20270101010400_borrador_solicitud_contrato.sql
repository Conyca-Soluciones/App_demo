-- Borrador de la solicitud de contrato (Contratos por grupos, 2026-12-09).
-- Quien pide un contrato lo puede guardar y seguir otro día (u otro
-- dispositivo) antes de mandarlo a pre-aprobación. Uno por persona y por
-- proyecto: guardar reemplaza el anterior. Solo lo ve su dueño (Jurídica no lo
-- ve); no crea el contrato ni da número hasta que se envía.
--
-- `contrato_id` = el id que tendrá el contrato al enviarlo: los documentos del
-- borrador ya van subidos al bucket `contratos` en `<contrato_id>/...`, así que
-- al enviar pasan la validación de siempre de _guardar_solicitud_contrato (ruta
-- de la solicitud y archivo existente). `datos` = { form, documentos }.
-- La app borra el borrador al enviar y borra los archivos que ya no usa.
-- Solo agrega (reversa en supabase/reversa/).

begin;
set local lock_timeout = '10s';

create table if not exists public.contratos_borradores (
  usuario_id uuid not null references public.perfiles(id) on delete cascade,
  proyecto_id uuid not null references public.proyectos(id) on delete cascade,
  contrato_id uuid not null,
  datos jsonb not null,
  actualizado_at timestamptz not null default now(),
  primary key (usuario_id, proyecto_id)
);

create index if not exists contratos_borradores_proyecto_idx on public.contratos_borradores (proyecto_id);

comment on table public.contratos_borradores is
  'Borrador de la solicitud de contrato de cada persona en cada proyecto; solo lo ve su dueño.';

alter table public.contratos_borradores enable row level security;

drop policy if exists contratos_borradores_propios on public.contratos_borradores;
create policy contratos_borradores_propios on public.contratos_borradores
  for all to authenticated
  using (usuario_id = (select auth.uid()))
  with check (usuario_id = (select auth.uid()));

revoke all on public.contratos_borradores from anon, public;
grant select, insert, update, delete on public.contratos_borradores to authenticated;

commit;
