-- Borrar un insumo de la Maestra y buscar insumos del maestro por nombre (2026-12-07, pedido de la usuaria).
--
-- 1) insumos_por_nombre(nombres): para cada nombre, el insumo del maestro con el MISMO nombre sin mayúsculas, tildes
--    ni puntuación (_clave_linea_apu). Lo usan Aprobación de insumos ("Ya está en el maestro: usar este") y los
--    formularios de insumos nuevos de las requisiciones (no dejan pedir lo que ya existe). Caso: el 2026-12-07 se
--    pidieron 13 insumos nuevos que ya estaban en el maestro (Pulidora angular industrial de 7", etc.) y no se podían
--    aprobar porque el nombre ya existía.
--
-- 2) eliminar_insumo(id): quien tiene aprobar_insumos (o el Administrador). No borra un insumo que se use en APU,
--    requisiciones, salidas, histórico de compras, requisiciones en espera, solicitudes o la revisión de presupuestos
--    (dice dónde). Lo quita de los candidatos de la revisión y deja el evento "eliminado" en el historial del insumo.

begin;
set local lock_timeout = '10s';

create or replace function public.insumos_por_nombre(p_nombres text[])
returns table (nombre text, id uuid, codigo integer, descripcion text, u_m text)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (
    select distinct n as nombre, public._clave_linea_apu(n) as clave
      from unnest(coalesce(p_nombres, '{}'::text[])) n
     where public._clave_linea_apu(n) <> ''
     limit 300
  )
  select q.nombre, m.id, m.codigo, m.descripcion, m.u_m
    from q
    join public.maestro_insumos m on public._clave_linea_apu(m.descripcion) = q.clave
   order by q.nombre, m.codigo;
$$;

revoke all on function public.insumos_por_nombre(text[]) from public, anon;
grant execute on function public.insumos_por_nombre(text[]) to authenticated;

create or replace function public.eliminar_insumo(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ins maestro_insumos%rowtype;
  v_usos text[] := '{}';
  v_n int;
begin
  if v_uid is null or not public.tiene_accion(v_uid, 'aprobar_insumos') then
    raise exception 'No tienes permiso para borrar insumos.';
  end if;
  select * into v_ins from maestro_insumos where id = p_id for update;
  if not found then
    raise exception 'El insumo ya no existe.';
  end if;

  select count(*) into v_n from item_apu where insumo_id = p_id;
  if v_n > 0 then v_usos := v_usos || format('%s línea(s) de APU', v_n); end if;

  select count(*) into v_n from pedidos_insumos where insumo_id = p_id;
  if v_n > 0 then v_usos := v_usos || format('%s línea(s) de requisiciones', v_n); end if;

  select count(*) into v_n from salidas_insumos where insumo_id = p_id;
  if v_n > 0 then v_usos := v_usos || format('%s salida(s) de almacén', v_n); end if;

  select count(*) into v_n from historico_precios_compra where insumo_id = p_id;
  if v_n > 0 then v_usos := v_usos || format('%s compra(s) del histórico de precios', v_n); end if;

  select count(*) into v_n from requisiciones_admin_espera_nuevos where insumo_id = p_id;
  select v_n + count(*) into v_n
    from requisiciones_admin_espera e
   where e.estado = 'esperando'
     and exists (select 1 from jsonb_array_elements(coalesce(e.lineas, '[]'::jsonb)) l where l->>'insumo_id' = p_id::text);
  if v_n > 0 then v_usos := v_usos || format('%s requisición(es) en espera', v_n); end if;

  select count(*) into v_n from solicitudes_insumos
   where codigo_maestro_asignado = v_ins.codigo and estado = 'pendiente';
  if v_n > 0 then v_usos := v_usos || format('%s solicitud(es) de insumo', v_n); end if;

  select count(*) into v_n from apu_import_revision where insumo_id_asignado = p_id or convertir_insumo_id = p_id;
  if v_n > 0 then v_usos := v_usos || format('%s línea(s) de la revisión de presupuestos', v_n); end if;

  if array_length(v_usos, 1) > 0 then
    raise exception 'No se puede borrar: el insumo se usa en %.', array_to_string(v_usos, ', ');
  end if;

  -- Los candidatos guardados de la revisión no tienen llave: se le quita a cada línea.
  update apu_import_revision r
     set candidatos = coalesce((
           select jsonb_agg(c order by o)
             from jsonb_array_elements(r.candidatos) with ordinality x(c, o)
            where c->>'id' is distinct from p_id::text), '[]'::jsonb)
   where r.candidatos @> jsonb_build_array(jsonb_build_object('id', p_id::text));

  insert into historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('insumo', p_id, 'eliminado', v_uid,
          jsonb_build_object('descripcion', v_ins.codigo::text || ' · ' || v_ins.descripcion,
                             'insumo', to_jsonb(v_ins)));

  delete from maestro_insumos where id = p_id;
end;
$$;

revoke all on function public.eliminar_insumo(uuid) from public, anon;
grant execute on function public.eliminar_insumo(uuid) to authenticated;

commit;
