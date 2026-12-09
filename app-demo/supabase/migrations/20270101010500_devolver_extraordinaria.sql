-- Gerencia devuelve una requisición extraordinaria para corregir (decisión de la
-- usuaria, 2026-12-09). Antes solo podía aprobarla o rechazarla, y una rechazada
-- había que volver a montarla completa.
--
-- devolver_requisicion_extraordinaria(id, motivo): quien aprueba extraordinarias
-- (y ve el proyecto) la devuelve con motivo. Sus líneas pendientes quedan
-- rechazadas (liberan el cupo como un rechazo) y la requisición queda marcada
-- `devuelta_at`. Se avisa a quien la pidió (tipo pedido_rechazado: el mismo del
-- rechazo, así también va por correo si ese aviso va).
--
-- corregir_requisicion_extraordinaria(id, líneas, fecha, urgente, justificación,
-- dirección): quien la pidió la corrige (cambiar cantidades, quitar o agregar
-- insumos del maestro) y la reenvía: se reemplazan sus líneas (las devueltas no
-- están en ninguna orden de compra) y vuelve a "por aprobar" con el MISMO número.
-- Mismas reglas que crear_requisicion_extraordinaria. Evento 'modificada' con
-- reenviada = true y aviso a Gerencia. Rechazar (resolver_requisicion) sigue siendo
-- definitivo: solo lo devuelto se corrige.
--
-- Solo agrega. Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

alter table public.requisiciones add column if not exists devuelta_at timestamptz;
-- Sin llave foránea: requisiciones ya tiene una hacia perfiles (solicitado_por) y
-- otra dejaría ambiguos los embeds sin nombre de llave.
alter table public.requisiciones add column if not exists devuelta_por uuid;

comment on column public.requisiciones.devuelta_at is
  'Extraordinaria devuelta por Gerencia para corregir (20270101010500); null al reenviarla.';

-- 1. Devolver -------------------------------------------------------------------------

create or replace function public.devolver_requisicion_extraordinaria(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_h record;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_n int;
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if v_motivo is null then raise exception 'Escribe qué hay que corregir.'; end if;

  select * into v_h from requisiciones where id = p_id for update;
  if not found then raise exception 'La requisición no existe.'; end if;
  if not v_h.extraordinaria then
    raise exception 'Solo las requisiciones extraordinarias se devuelven para corregir.';
  end if;
  if not public.tiene_accion(v_uid, 'aprobar_requisiciones_extraordinarias') then
    raise exception 'No autorizado -- las requisiciones extraordinarias las aprueba Gerencia.';
  end if;
  if not public.usuario_puede_ver_proyecto(v_uid, v_h.proyecto_id) then
    raise exception 'No tienes acceso al proyecto de esta requisición.';
  end if;

  update pedidos_insumos
     set estado = 'rechazado', resuelto_por = v_uid, resuelto_at = now(), comentario_resolucion = v_motivo
   where grupo_pedido_id = p_id and estado = 'pendiente';
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'Esta requisición ya no está pendiente (la cancelaron o ya fue resuelta). Actualiza la página.';
  end if;

  update requisiciones set devuelta_at = now(), devuelta_por = v_uid where id = p_id;

  perform public._evento_requisicion(p_id, 'devuelta', v_motivo, jsonb_build_object('insumos', v_n));

  perform public.notificar_una(
    v_h.solicitado_por, 'pedido_rechazado', 'requisicion', p_id,
    'Requisición extraordinaria devuelta para corregir',
    'Gerencia devolvió tu requisición extraordinaria ' || v_h.codigo || ' para que la corrijas. Motivo: ' || v_motivo
      || '. Ábrela y usa «Corregir y reenviar»: no hay que volver a montarla.'
  );
end;
$$;

revoke all on function public.devolver_requisicion_extraordinaria(uuid, text) from public, anon;
grant execute on function public.devolver_requisicion_extraordinaria(uuid, text) to authenticated;

-- 2. Corregir y reenviar -------------------------------------------------------------

create or replace function public.corregir_requisicion_extraordinaria(
  p_id uuid,
  p_lineas jsonb,
  p_fecha_requerida date,
  p_urgente boolean,
  p_justificacion text,
  p_direccion_entrega text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_h record;
  v_just text := nullif(btrim(coalesce(p_justificacion, '')), '');
  v_total int;
  v_proyectos int;
  v_proyecto uuid;
  v_lineas jsonb;
  v_cambios jsonb;
  l record;
begin
  if v_uid is null then raise exception 'No autenticado.'; end if;
  if not public.tiene_pestana(v_uid, 'tecnico.pedidos') then
    raise exception 'No tienes permiso para crear requisiciones (pestaña Elaboración de requisiciones).';
  end if;

  select * into v_h from requisiciones where id = p_id for update;
  if not found then raise exception 'La requisición no existe.'; end if;
  if not v_h.extraordinaria then raise exception 'Esta requisición no es extraordinaria.'; end if;
  if v_h.solicitado_por is distinct from v_uid then
    raise exception 'Solo quien hizo la requisición la puede corregir.';
  end if;
  perform 1 from pedidos_insumos where grupo_pedido_id = p_id for update;
  if v_h.devuelta_at is null
     or exists (select 1 from pedidos_insumos where grupo_pedido_id = p_id and estado not in ('rechazado', 'cancelado')) then
    raise exception 'Solo se corrige una requisición extraordinaria que Gerencia devolvió.';
  end if;

  if nullif(btrim(coalesce(p_direccion_entrega, '')), '') is null then
    raise exception 'La dirección de entrega es obligatoria.';
  end if;
  if v_just is null then raise exception 'Escribe por qué se necesita más de lo presupuestado.'; end if;
  if p_lineas is null or jsonb_typeof(p_lineas) <> 'array' or jsonb_array_length(p_lineas) = 0 then
    raise exception 'Agrega al menos un insumo a la requisición.';
  end if;
  if jsonb_array_length(p_lineas) > 50 then
    raise exception 'Una requisición puede tener máximo 50 insumos.';
  end if;
  if p_fecha_requerida is null then raise exception 'La fecha requerida es obligatoria.'; end if;
  if p_fecha_requerida < (now() at time zone 'America/Bogota')::date then
    raise exception 'La fecha requerida no puede ser anterior a hoy.';
  end if;

  -- Cada línea con su ítem, su presupuesto y (si está) la línea del APU (igual que al crear).
  select jsonb_agg(jsonb_build_object(
           'presupuesto_item_id', x.presupuesto_item_id, 'insumo_id', x.insumo_id, 'cantidad', x.cantidad,
           'proyecto_id', pr.proyecto_id, 'version_actual_id', pr.version_actual_id, 'version_id', pi.version_id,
           'item_apu_id', (select ia.id from item_apu ia
                            where ia.apu_id = pi.apu_id and ia.insumo_id = x.insumo_id
                            order by ia.id limit 1)))
    into v_lineas
    from jsonb_to_recordset(p_lineas) as x(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric)
    left join presupuesto_items pi on pi.id = x.presupuesto_item_id
    left join presupuestos pr on pr.id = pi.presupuesto_id;

  select count(*)::int, count(distinct proyecto_id)::int, (array_agg(proyecto_id))[1]
    into v_total, v_proyectos, v_proyecto
    from jsonb_to_recordset(v_lineas) as t(proyecto_id uuid);

  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(proyecto_id uuid) where proyecto_id is null) then
    raise exception 'Hay un ítem del presupuesto que no existe.';
  end if;
  if v_proyectos <> 1 or v_proyecto is distinct from v_h.proyecto_id then
    raise exception 'Todos los ítems deben ser del proyecto de la requisición.';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(version_actual_id uuid, version_id uuid)
              where version_id is distinct from version_actual_id) then
    raise exception 'Hay un ítem que no es de la versión vigente del presupuesto.';
  end if;
  if (select count(distinct (insumo_id, presupuesto_item_id))
        from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid)) <> v_total then
    raise exception 'Hay un insumo repetido para el mismo ítem del presupuesto.';
  end if;
  if exists (select 1 from jsonb_to_recordset(v_lineas) as t(insumo_id uuid)
              where not exists (select 1 from maestro_insumos mi where mi.id = t.insumo_id)) then
    raise exception 'Hay un insumo que no existe en el maestro.';
  end if;
  for l in select * from jsonb_to_recordset(v_lineas)
             as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid) loop
    if l.cantidad is null or l.cantidad <= 0
       or not public._cantidad_compra_entera(l.cantidad, public._factor_pedido(l.presupuesto_item_id, l.item_apu_id, l.insumo_id)) then
      raise exception 'Todas las cantidades deben ser números enteros mayores que cero, en la unidad de compra del insumo.';
    end if;
    if public._conversion_pendiente(l.presupuesto_item_id, l.item_apu_id, l.insumo_id) then
      raise exception 'Falta la conversión de unidad de "%" en el presupuesto: escríbela en el APU del ítem antes de pedirlo.',
        (select descripcion from public.maestro_insumos where id = l.insumo_id);
    end if;
    if not public.usuario_tiene_acceso_a_item(l.presupuesto_item_id) then
      raise exception 'No tienes acceso al proyecto de este ítem.';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtext('requisicion:' || v_proyecto::text));

  -- Qué cambió frente a lo devuelto (para el historial), en la unidad de compra.
  with antes as (
    select p.insumo_id::text || '|' || p.presupuesto_item_id::text as k, mi.descripcion as insumo, pi.codigo as item,
           round(p.cantidad / nullif(public._factor_pedido(p.presupuesto_item_id, p.item_apu_id, p.insumo_id), 0), 2) as cantidad
      from pedidos_insumos p
      join maestro_insumos mi on mi.id = p.insumo_id
      join presupuesto_items pi on pi.id = p.presupuesto_item_id
     where p.grupo_pedido_id = p_id and p.estado = 'rechazado'
  ), despues as (
    select t.insumo_id::text || '|' || t.presupuesto_item_id::text as k, mi.descripcion as insumo, pi.codigo as item,
           round(t.cantidad / nullif(public._factor_pedido(t.presupuesto_item_id, t.item_apu_id, t.insumo_id), 0), 2) as cantidad
      from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid)
      join maestro_insumos mi on mi.id = t.insumo_id
      join presupuesto_items pi on pi.id = t.presupuesto_item_id
  )
  select jsonb_build_object(
           'agregados', coalesce((select jsonb_agg(jsonb_build_object('insumo', d.insumo, 'item', d.item, 'cantidad', d.cantidad))
                                    from despues d where not exists (select 1 from antes a where a.k = d.k)), '[]'::jsonb),
           'quitados', coalesce((select jsonb_agg(jsonb_build_object('insumo', a.insumo, 'item', a.item, 'cantidad', a.cantidad))
                                   from antes a where not exists (select 1 from despues d where d.k = a.k)), '[]'::jsonb),
           'cambios', coalesce((select jsonb_agg(jsonb_build_object('insumo', d.insumo, 'item', d.item, 'de', a.cantidad, 'a', d.cantidad))
                                  from despues d join antes a on a.k = d.k where a.cantidad is distinct from d.cantidad), '[]'::jsonb))
    into v_cambios;

  -- Las líneas devueltas se reemplazan (no están en ninguna orden de compra: las
  -- devolvió Gerencia antes de pasar a Compras). El historial las conserva.
  delete from pedidos_insumos where grupo_pedido_id = p_id;

  insert into pedidos_insumos
    (grupo_pedido_id, presupuesto_item_id, item_apu_id, insumo_id, cantidad,
     fecha_requerida, urgente, observaciones, solicitado_por)
  select p_id, t.presupuesto_item_id, t.item_apu_id, t.insumo_id, t.cantidad,
         p_fecha_requerida, coalesce(p_urgente, false), v_just, v_uid
    from jsonb_to_recordset(v_lineas) as t(presupuesto_item_id uuid, insumo_id uuid, cantidad numeric, item_apu_id uuid);

  update requisiciones
     set fecha_requerida = p_fecha_requerida, urgente = coalesce(p_urgente, false),
         observaciones = v_just, justificacion = v_just, devuelta_at = null, devuelta_por = null
   where id = p_id;
  perform public._fijar_direccion_requisicion(p_id, p_direccion_entrega);

  perform public._evento_requisicion(p_id, 'modificada', null,
    v_cambios || jsonb_build_object('insumos', v_total, 'reenviada', true, 'extraordinaria', true));

  insert into notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
  select pf.id, 'requisicion_extraordinaria', 'requisicion', p_id,
         'Requisición extraordinaria corregida por aprobar',
         'Requisición extraordinaria ' || v_h.codigo || ' corregida: ' || v_total
           || case when v_total = 1 then ' insumo' else ' insumos' end || ' por encima del presupuesto.'
  from perfiles pf
  left join roles r on r.id = pf.rol_id
  where pf.id is distinct from v_uid
    and r.clave is distinct from 'administrador'
    and public.tiene_accion(pf.id, 'aprobar_requisiciones_extraordinarias')
    and public.usuario_puede_ver_proyecto(pf.id, v_proyecto);

  return jsonb_build_object('id', p_id, 'numero', v_h.numero, 'codigo', v_h.codigo);
end;
$$;

revoke all on function public.corregir_requisicion_extraordinaria(uuid, jsonb, date, boolean, text, text) from public, anon;
grant execute on function public.corregir_requisicion_extraordinaria(uuid, jsonb, date, boolean, text, text) to authenticated;

commit;
