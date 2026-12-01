-- Borrador de pagos administrativos (decisión del usuario, 2026-12-01).
-- Quien arma un cuadro de pagos o una nómina lo puede guardar y seguir otro día
-- (u otro dispositivo) antes de enviarlo a Gerencia. Un borrador por persona y
-- por tipo (cuadro / nómina): guardar reemplaza el anterior. Solo lo ve su dueño
-- (Gerencia ni A&F lo ven); no crea pagos ni da código PA hasta que se envía.
--
-- `datos` = lo del formulario: { items: [...ItemFormReqAdmin sin el File],
-- mismoProyecto, proyectoComun }. Los soportes ya van subidos al bucket
-- requisiciones_admin (carpeta del usuario), así que al enviar pasan la
-- validación de siempre (_validar_soporte_req_admin / _validar_soporte_nomina).
-- La app borra el borrador al enviar y borra los archivos que ya no usa.
-- Solo agrega (reversa en supabase/reversa/).

begin;
set local lock_timeout = '10s';

create table if not exists public.requisiciones_admin_borradores (
  usuario_id uuid not null references public.perfiles(id) on delete cascade,
  tipo text not null check (tipo in ('cuadro', 'nomina')),
  datos jsonb not null,
  actualizado_at timestamptz not null default now(),
  primary key (usuario_id, tipo)
);

comment on table public.requisiciones_admin_borradores is
  'Borrador del formulario de pagos administrativos (cuadro o nómina) de cada persona; solo lo ve su dueño.';

alter table public.requisiciones_admin_borradores enable row level security;

drop policy if exists requisiciones_admin_borradores_propios on public.requisiciones_admin_borradores;
create policy requisiciones_admin_borradores_propios on public.requisiciones_admin_borradores
  for all to authenticated
  using (usuario_id = (select auth.uid()))
  with check (usuario_id = (select auth.uid()));

revoke all on public.requisiciones_admin_borradores from anon, public;
grant select, insert, update, delete on public.requisiciones_admin_borradores to authenticated;

commit;
