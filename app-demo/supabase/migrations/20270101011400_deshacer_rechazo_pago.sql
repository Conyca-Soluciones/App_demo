-- Deshacer el rechazo de un pago (decisión del usuario, 2026-12-29): SOLO el rol Gerencia.
-- El MISMO pago vuelve a "por aprobar" y con él lo que el rechazo cambió:
--   * pago administrativo: el cuadro completo (y la caja menor, si es un reembolso);
--   * orden de compra: la orden vuelve a por aprobar y su saldo a programado;
--   * acta: vuelve a pendiente.
-- Si después del rechazo alguien ya siguió (corrigió el cuadro o el acta, compró los insumos
-- en otra orden, usó el saldo a favor...), no se deshace y dice por qué.
-- Solo agrega una función. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function public.deshacer_rechazo_pago(p_pago_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v record;
  v_r record;
  v_l record;
  v_oc record;
  v_a record;
  v_x record;
  v_contrato uuid;
  v_otros numeric;
  v_unidad numeric;
  v_n integer;
  v_motivo text;
begin
  if not exists (select 1 from perfiles p join roles r on r.id = p.rol_id
                  where p.id = v_uid and r.clave = 'gerencia') then
    raise exception 'Solo Gerencia puede deshacer el rechazo de un pago.';
  end if;

  -- Se leen los datos y se bloquea primero el documento (mismo orden que aprobar y rechazar un cuadro).
  select * into v from pagos where id = p_pago_id;
  if not found then
    raise exception 'El pago no existe.';
  end if;
  if v.estado <> 'rechazado' then
    raise exception 'Este pago ya no está rechazado (actualiza la página).';
  end if;
  v_motivo := v.motivo_rechazo;

  if v.requisicion_admin_id is not null then
    ---------------------------------------------------------------- cuadro de pagos administrativos
    select * into v_r from requisiciones_admin where id = v.requisicion_admin_id for update;
    -- El rechazo pone la misma hora en el cuadro y en sus pagos: si no coincide, es un envío anterior.
    if v_r.id is null or v_r.estado <> 'rechazada' or v_r.resuelta_en is distinct from v.rechazado_en then
      raise exception 'Este rechazo ya no se puede deshacer: el pago administrativo se corrigió, se reenvió o se canceló después.';
    end if;

    if v_r.tipo = 'caja_menor' then
      select * into v_l from caja_menor_legalizaciones where requisicion_admin_id = v_r.id for update;
      if v_l.id is null or v_l.estado <> 'devuelta' or v_l.devuelta_en is distinct from v_r.resuelta_en then
        raise exception 'Este rechazo ya no se puede deshacer: la caja menor ya se corrigió o se canceló.';
      end if;
      update caja_menor_legalizaciones
         set estado = 'en_gerencia', devuelta_por = null, devuelta_en = null, motivo_devolucion = null
       where id = v_l.id;
      perform public._evento_caja_menor(v_l.id, 'rechazo_deshecho', null, jsonb_build_object('motivo_rechazo', v_motivo));
      -- Mismo tipo del aviso del rechazo: llega por los mismos medios y abre lo mismo.
      perform public._avisar_caja_menor(array(select public._personas_caja(v_l.caja_id)), 'caja_menor_devuelta', v_l.id,
        'Caja menor ' || v_l.codigo || ': rechazo deshecho',
        'Gerencia deshizo el rechazo: el reembolso está otra vez por aprobar. No tienes que corregirla.');
    end if;

    update pagos
       set estado = 'solicitado', rechazado_por = null, rechazado_en = null, motivo_rechazo = null
     where requisicion_admin_id = v_r.id and requisicion_admin_item_id is not null
       and estado = 'rechazado' and rechazado_en = v_r.resuelta_en;
    get diagnostics v_n = row_count;
    if v_n <> v_r.n_items then
      raise exception 'No se puede deshacer: el cuadro tiene % ítem(s) y se encontraron % pago(s) rechazados.', v_r.n_items, v_n;
    end if;
    update requisiciones_admin
       set estado = 'por_aprobar', resuelta_por = null, resuelta_en = null, motivo_rechazo = null
     where id = v_r.id;
    perform public._pago_actualizar_novedad(g.id) from pagos g
      where g.requisicion_admin_id = v_r.id and g.estado = 'solicitado';
    insert into historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
    values ('requisicion_admin', v_r.id, 'rechazo_deshecho', v_uid, jsonb_build_object('motivo_rechazo', v_motivo));
    if v_r.tipo in ('cuadro', 'nomina') and v_r.creado_por is not null and v_r.creado_por is distinct from v_uid then
      perform public.notificar_una(v_r.creado_por, 'requisicion_admin_rechazada', 'requisicion_admin', v_r.id,
        'Pago administrativo N° ' || v_r.numero || ': rechazo deshecho',
        'Gerencia deshizo el rechazo: está otra vez por aprobar. No tienes que corregirlo.');
    end if;
    return;
  end if;

  if v.orden_compra_id is not null then
    ---------------------------------------------------------------- orden de compra
    select * into v_oc from ordenes_compra where id = v.orden_compra_id for update;
    if v_oc.estado = 'rechazada' and v.tipo in ('unico', 'anticipo') then
      if exists (select 1 from pagos where orden_compra_id = v_oc.id and estado not in ('anulado', 'rechazado')) then
        raise exception 'La orden % ya tiene otro pago en curso.', v_oc.codigo;
      end if;

      -- Al rechazarla, sus insumos volvieron a Compras: tienen que seguir sin comprar
      -- (misma regla de _insertar_lineas_orden, con el redondeo a unidades completas).
      for v_x in
        select p.id, p.estado, p.cantidad as pedido, p.rechazado_compras_at, i.cantidad, i.factor_unidad,
               coalesce(i.cantidad_por_um, 1) as por_um, coalesce(mi.descripcion, 'Un insumo') as insumo
          from ordenes_compra_items i
          join pedidos_insumos p on p.id = i.pedido_insumo_id
          left join maestro_insumos mi on mi.id = p.insumo_id
         where i.orden_compra_id = v_oc.id
         order by p.id
           for update of p
      loop
        if v_x.estado <> 'aprobado' or v_x.rechazado_compras_at is not null then
          raise exception 'No se puede deshacer: % ya no está por comprar (la requisición se canceló o Compras la cerró).', v_x.insumo;
        end if;
        v_otros := public._comprado_pedido(v_x.id);  -- no cuenta órdenes rechazadas
        v_unidad := v_x.factor_unidad * v_x.por_um;
        if v_otros >= v_x.pedido
           or v_x.cantidad / v_x.por_um > ceil((v_x.pedido - v_otros) / v_unidad - 0.000001) + 0.000001 then
          raise exception 'No se puede deshacer: % ya se compró en otra orden.', v_x.insumo;
        end if;
      end loop;

      if coalesce(v_oc.saldo_favor_aplicado, 0) > 0 then
        perform 1 from proveedor_saldos_favor s
          where s.id in (select a.saldo_id from saldo_favor_aplicaciones a where a.orden_compra_id = v_oc.id)
          order by s.created_at, s.id for update;
        if exists (select 1 from saldo_favor_aplicaciones a
                    where a.orden_compra_id = v_oc.id
                    group by a.saldo_id
                   having sum(a.valor) > public._saldo_favor_disponible(a.saldo_id)) then
          raise exception 'No se puede deshacer: el saldo a favor que usaba la orden % ya se usó o se cerró.', v_oc.codigo;
        end if;
      end if;

      -- La bandera evita que _oc_estado_pagos cree pagos nuevos: vuelven los mismos.
      perform set_config('app.devolviendo_oc', 'on', true);
      update ordenes_compra
         set estado = 'pendiente_aprobacion', aprobada_por = null, aprobada_at = null, motivo_rechazo = null
       where id = v_oc.id;
      perform set_config('app.devolviendo_oc', '', true);

      if v.tipo = 'anticipo' then
        -- El saldo se anuló en el mismo momento del rechazo.
        update pagos set estado = 'programado', anulado_en = null, motivo_anulacion = null
         where orden_compra_id = v_oc.id and tipo = 'saldo' and estado = 'anulado' and anulado_en = v.rechazado_en;
        get diagnostics v_n = row_count;
        if v_n <> 1 then
          raise exception 'No se puede deshacer: no se encontró el saldo de la orden %.', v_oc.codigo;
        end if;
        perform public._pago_actualizar_novedad(g.id) from pagos g
          where g.orden_compra_id = v_oc.id and g.tipo = 'saldo' and g.estado = 'programado';
      end if;
      insert into historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
      values ('orden_compra', v_oc.id, 'rechazo_deshecho', v_uid, jsonb_build_object('motivo_rechazo', v_motivo));
      -- A quienes se les avisó el rechazo: quien la creó y Líder Compras del proyecto.
      for v_x in
        select v_oc.created_by as usuario where v_oc.created_by is not null
        union
        select p.id from perfiles p join roles r on r.id = p.rol_id
         where r.clave = 'lider_compras' and v_oc.proyecto_id in (select public.proyectos_visibles(p.id))
      loop
        perform public.notificar_una(v_x.usuario, 'orden_compra_rechazada', 'orden_compra', v_oc.id,
          'Orden de compra ' || v_oc.codigo || ': rechazo deshecho',
          'Gerencia deshizo el rechazo: la orden está otra vez por aprobar. No hay que volver a hacerla.');
      end loop;
    elsif v_oc.estado = 'aprobada' then
      if exists (select 1 from pagos where orden_compra_id = v_oc.id and tipo = v.tipo and estado not in ('anulado', 'rechazado')) then
        raise exception 'Este pago ya se volvió a solicitar: la orden % tiene otro igual en curso.', v_oc.codigo;
      end if;
    else
      raise exception 'Este rechazo ya no se puede deshacer: la orden % cambió después.', v_oc.codigo;
    end if;

  elsif v.acta_id is not null then
    ---------------------------------------------------------------- acta (se bloquea primero el contrato, como al editarla)
    select a.contrato_id into v_contrato from actas a where a.id = v.acta_id;
    perform 1 from contratos where id = v_contrato for update;
    select * into v_a from actas where id = v.acta_id for update;
    if v_a.estado <> 'rechazada' or v_a.resuelto_at is distinct from v.rechazado_en
       or exists (select 1 from pagos where acta_id = v_a.id and estado not in ('anulado', 'rechazado')) then
      raise exception 'Este rechazo ya no se puede deshacer: el acta se corrigió o cambió después.';
    end if;
    if exists (select 1 from contratos where id = v_contrato and liquidado_at is not null)
       or exists (select 1 from actas o where o.contrato_id = v_contrato and o.id <> v_a.id and o.estado <> 'rechazada'
                     and (o.numero > v_a.numero or o.editada_at > v.rechazado_en)) then
      raise exception 'No se puede deshacer: el contrato ya tiene otra acta hecha o corregida después, o está liquidado.';
    end if;
    update actas set estado = 'pendiente', resuelto_por = null, resuelto_at = null, motivo_resolucion = null
     where id = v_a.id;
    insert into historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
    values ('acta', v_a.id, 'rechazo_deshecho', v_uid, jsonb_build_object('motivo_rechazo', v_motivo));
    if v_a.creado_por is not null and v_a.creado_por is distinct from v_uid then
      perform public.notificar_una(v_a.creado_por, 'acta_rechazada', 'acta', v_a.id,
        'Acta ' || v_a.numero || ': rechazo deshecho',
        'Gerencia deshizo el rechazo del pago: el acta está otra vez por aprobar. No tienes que corregirla.');
    end if;
  else
    raise exception 'El rechazo de este pago no se puede deshacer.';
  end if;

  -- Orden de compra o acta: el mismo pago vuelve a por aprobar.
  update pagos
     set estado = 'solicitado', rechazado_por = null, rechazado_en = null, motivo_rechazo = null
   where id = p_pago_id and estado = 'rechazado';
  if not found then
    raise exception 'Este pago ya no está rechazado (actualiza la página).';
  end if;
  perform public._pago_actualizar_novedad(p_pago_id);
  insert into historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('pago', p_pago_id, 'rechazo_deshecho', v_uid, jsonb_build_object('motivo_rechazo', v_motivo));
end;
$$;

revoke all on function public.deshacer_rechazo_pago(uuid) from public, anon;
grant execute on function public.deshacer_rechazo_pago(uuid) to authenticated;

commit;
