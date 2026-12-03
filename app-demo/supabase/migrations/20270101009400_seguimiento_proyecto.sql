-- Seguimiento del proyecto (pedido de la usuaria, 2026-12-03): el Director de obra ve en una
-- sola pantalla las requisiciones, los pagos administrativos y los contratos del proyecto,
-- de cualquiera que los haya hecho. Solo consulta.
--
-- * Pestaña 'control.seguimiento' (se da al Director de obra).
-- * Requisiciones y contratos salen con las políticas de siempre (Registro de requisiciones y
--   las pestañas de contratos, que el rol ya tiene).
-- * requisiciones_en_espera_proyecto: las que esperan la aprobación de insumos nuevos, de
--   todos. Antes solo las veía quien las hizo.
-- * pagos_admin_proyecto: un renglón por pago del proyecto (no los de otros proyectos del mismo
--   cuadro). La nómina sale en un solo total por cuadro, sin nombres ni sueldos.
-- * soporte_pago_admin_proyecto: la ruta del soporte de un pago que se ve ahí (no nómina); el
--   servidor da el enlace temporal.
-- Solo agrega. Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

insert into public.rol_permisos (rol_id, permiso)
select r.id, 'tab.control.seguimiento' from public.roles r where r.clave = 'director_obra'
on conflict do nothing;

create or replace function public._exigir_seguimiento(p_proyecto_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_proyecto_id is null
     or not public.tiene_pestana(auth.uid(), 'control.seguimiento')
     or not public.usuario_puede_ver_proyecto(auth.uid(), p_proyecto_id) then
    raise exception 'No tienes permiso para ver el seguimiento de este proyecto.';
  end if;
end;
$$;
revoke all on function public._exigir_seguimiento(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- Requisiciones en espera
create or replace function public.requisiciones_en_espera_proyecto(p_proyecto_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._exigir_seguimiento(p_proyecto_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'tipo', e.tipo, 'estado', e.estado, 'error', e.error, 'created_at', e.created_at,
             'solicitante', (select pf.nombre from public.perfiles pf where pf.id = e.solicitado_por),
             'fecha_requerida', e.fecha_requerida, 'urgente', e.urgente,
             'observaciones', coalesce(e.justificacion, e.observaciones), 'direccion_entrega', e.direccion_entrega,
             'lineas', (select coalesce(jsonb_agg(jsonb_build_object(
                           'insumo_id', mi.id, 'codigo', mi.codigo, 'descripcion', mi.descripcion, 'unidad', mi.u_m,
                           'cantidad', (x->>'cantidad')::numeric, 'item_codigo', pi.codigo) order by pi.codigo, mi.descripcion), '[]'::jsonb)
                          from jsonb_array_elements(e.lineas) x
                          join public.maestro_insumos mi on mi.id = (x->>'insumo_id')::uuid
                          left join public.presupuesto_items pi on pi.id = (x->>'presupuesto_item_id')::uuid),
             'nuevos', (select coalesce(jsonb_agg(jsonb_build_object(
                           'id', n.id, 'descripcion', n.descripcion, 'unidad', n.unidad, 'cantidad', n.cantidad,
                           'estado', n.estado, 'motivo_rechazo', n.motivo_rechazo,
                           'item_codigo', (select pi.codigo from public.presupuesto_items pi where pi.id = n.presupuesto_item_id),
                           'codigo', (select mi.codigo from public.maestro_insumos mi where mi.id = n.insumo_id),
                           'requisicion_codigo', (select r.codigo from public.requisiciones r where r.id = n.requisicion_id),
                           'enviado', n.enviado_at is not null) order by n.descripcion), '[]'::jsonb)
                          from public.requisiciones_admin_espera_nuevos n where n.espera_id = e.id),
             'enviadas', (select coalesce(jsonb_agg(distinct r.codigo), '[]'::jsonb)
                            from public.requisiciones r
                           where r.id = e.requisicion_id
                              or r.id in (select n.requisicion_id from public.requisiciones_admin_espera_nuevos n
                                           where n.espera_id = e.id))
           ) order by e.created_at desc)
      from public.requisiciones_admin_espera e
     where e.proyecto_id = p_proyecto_id and e.estado in ('esperando', 'error')), '[]'::jsonb);
end;
$$;
revoke all on function public.requisiciones_en_espera_proyecto(uuid) from public, anon;
grant execute on function public.requisiciones_en_espera_proyecto(uuid) to authenticated;

-- ---------------------------------------------------------------- Pagos administrativos
create or replace function public.pagos_admin_proyecto(p_proyecto_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public._exigir_seguimiento(p_proyecto_id);
  return (
    with base as (
      select i.id, i.requisicion_id, i.orden, i.codigo, i.metodo, i.factura_nombre, i.concepto,
             -- En PSE las observaciones son los datos para pagar: solo las ve A&F.
             case when i.metodo = 'pse' then null else i.observaciones end as observaciones,
             i.valor, coalesce(i.descuentos, 0) as descuentos, i.anticipo_porcentaje, i.anticipo_valor, i.saldo_modo, i.saldo_fecha, i.saldo_cerrado_en,
             coalesce(i.anticipo_valor, i.valor - coalesce(i.descuentos, 0)) as a_pagar,
             i.soporte_ruta is not null as con_soporte, i.soporte_nombre, i.soporte_mime,
             r.tipo, r.estado, r.saldo_de_item_id is not null as es_saldo, r.enviada_en,
             coalesce(r.motivo_devolucion, '') as motivo_devolucion, coalesce(r.motivo_rechazo, '') as motivo_rechazo,
             coalesce(r.motivo_cancelacion, '') as motivo_cancelacion,
             pf.nombre as solicita, rv.nombre as revisor, g.estado as pago_estado, g.referencia, g.dispersado_en
        from public.requisicion_admin_items i
        join public.requisiciones_admin r on r.id = i.requisicion_id
        left join public.perfiles pf on pf.id = r.creado_por
        left join public.perfiles rv on rv.id = r.revisor_id
        left join lateral (select x.estado, x.referencia, x.dispersado_en from public.pagos x
                            where x.requisicion_admin_item_id = i.id order by x.creado_en desc limit 1) g on true
       where i.proyecto_id = p_proyecto_id
    ),
    filas as (
      select b.id::text as id, b.tipo, b.estado, b.codigo, b.concepto, b.factura_nombre as quien, b.solicita, b.revisor, b.enviada_en,
             b.a_pagar as valor, b.metodo, b.observaciones, b.pago_estado, b.referencia, b.dispersado_en, b.es_saldo, b.con_soporte, b.soporte_nombre, b.soporte_mime,
             case b.estado when 'devuelta' then b.motivo_devolucion when 'rechazada' then b.motivo_rechazo
                           when 'cancelada' then b.motivo_cancelacion end as motivo,
             case when b.anticipo_valor is not null then jsonb_build_object(
               'porcentaje', b.anticipo_porcentaje, 'total', b.valor - b.descuentos, 'saldo', b.valor - b.descuentos - b.anticipo_valor,
               'saldo_modo', b.saldo_modo, 'saldo_fecha', b.saldo_fecha, 'cerrado', b.saldo_cerrado_en is not null,
               'saldo_codigo', (select si.codigo from public.requisiciones_admin sc
                                  join public.requisicion_admin_items si on si.requisicion_id = sc.id
                                 where sc.saldo_de_item_id = b.id and sc.estado <> 'cancelada' limit 1)) end as anticipo,
             case when b.tipo = 'caja_menor' then (
               select jsonb_agg(jsonb_build_object('fecha', cg.fecha, 'nombre', cg.nombre, 'concepto', cg.concepto,
                                                   'destino', cg.destino, 'valor', cg.valor) order by cg.orden)
                 from public.caja_menor_legalizaciones l
                 join public.caja_menor_gastos cg on cg.legalizacion_id = l.id
                where l.requisicion_admin_id = b.requisicion_id) end as gastos
        from base b where b.tipo <> 'nomina'
      union all
      -- Nómina: un renglón por cuadro, sin nombres ni sueldos.
      select 'nomina:' || b.requisicion_id, 'nomina', min(b.estado),
             (array_agg(b.codigo order by b.orden))[1] || case when count(*) > 1 then ' y ' || (count(*) - 1) || ' más' else '' end,
             -- El concepto se escribe por persona: solo sale si es el mismo para todas.
             case when count(*) > 1 and count(distinct b.concepto) = 1 then min(b.concepto) else 'Nómina' end,
             count(*) || case when count(*) = 1 then ' persona' else ' personas' end,
             min(b.solicita), min(b.revisor), min(b.enviada_en), sum(b.a_pagar), min(b.metodo), null,
             -- Pagada solo cuando ya salieron todos.
             case when bool_and(b.pago_estado = 'dispersado') then 'dispersado'
                  else coalesce(min(b.pago_estado) filter (where b.pago_estado not in ('dispersado', 'anulado')), min(b.pago_estado)) end,
             null, case when bool_and(b.pago_estado = 'dispersado') then max(b.dispersado_en) end, false, false, null, null,
             null, null, null
        from base b where b.tipo = 'nomina' group by b.requisicion_id
    )
    select jsonb_build_object(
      'n', (select count(*) from filas),
      -- Los 1000 más recientes (la pantalla avisa si hay más).
      'filas', coalesce((select jsonb_agg(to_jsonb(f) order by f.enviada_en desc, f.codigo desc)
                           from (select * from filas order by enviada_en desc, codigo desc limit 1000) f), '[]'::jsonb)));
end;
$$;
revoke all on function public.pagos_admin_proyecto(uuid) from public, anon;
grant execute on function public.pagos_admin_proyecto(uuid) to authenticated;

create or replace function public.soporte_pago_admin_proyecto(p_item_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v record;
begin
  select i.proyecto_id, i.soporte_ruta, r.tipo into v
    from public.requisicion_admin_items i join public.requisiciones_admin r on r.id = i.requisicion_id
   where i.id = p_item_id;
  -- Sin fila, proyecto null: el mismo mensaje que sin permiso.
  perform public._exigir_seguimiento(v.proyecto_id);
  if v.tipo = 'nomina' then
    raise exception 'El soporte de la nómina no se ve desde aquí.';
  end if;
  return v.soporte_ruta;
end;
$$;
revoke all on function public.soporte_pago_admin_proyecto(uuid) from public, anon;
grant execute on function public.soporte_pago_admin_proyecto(uuid) to authenticated;

commit;
