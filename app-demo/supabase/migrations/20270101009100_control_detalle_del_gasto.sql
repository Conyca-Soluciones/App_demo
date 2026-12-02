-- Control del proyecto: en qué se ha gastado (pedido de la usuaria, 2026-12-02).
-- Caso: "Administrativo" mostraba un total alto sin decir en qué, y las requisiciones
-- extraordinarias contaban dentro de "Compras" sin distinguirse.
--
-- * control_proyecto devuelve además (los totales de antes NO cambian):
--     extraordinarias           parte de "compras" que viene de requisiciones extraordinarias
--     administrativo_caja_menor parte de "administrativo_pagos": reembolsos de caja menor
--     administrativo_nomina     parte de "administrativo_pagos": nómina
--     capitulos[].extraordinarias  parte de "compras" de ese capítulo
-- * detalle_gasto_control(proyecto, grupo, capítulo): cada gasto de un renglón, del más
--   alto al más bajo. Mismas reglas que control_proyecto, así que suma lo mismo.
--   Nómina: persona por persona solo para quien ya ve los pagos administrativos
--   (_ve_requisiciones_admin); a los demás (Director de obra), un renglón por nómina.
-- Solo agrega; control_proyecto se parcha por texto exacto. Va ANTES del
-- código (sin ella la pantalla no separa las extraordinarias ni abre el detalle). Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  p_a := replace(p_a, E'\r\n', E'\n');
  p_b := replace(p_b, E'\r\n', E'\n');
  if position(p_b in d) > 0 then
    return;
  end if;
  if position(p_a in d) = 0 then
    raise exception '% no tiene el texto esperado: %', p_fn, left(p_a, 120);
  end if;
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) > 1 then
    raise exception '% tiene el texto esperado más de una vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

-- ---------------------------------------------------------------- control_proyecto
select pg_temp._parche('public.control_proyecto(uuid)',
  $a$coalesce(rq.administrativa, false) as administrativa,$a$,
  $b$coalesce(rq.administrativa, false) as administrativa, coalesce(rq.extraordinaria, false) as extraordinaria,$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$    select x.codigo, sum(x.compras) as compras, sum(x.actas) as actas
    from (
      select item_codigo as codigo, costo as compras, 0::numeric as actas from oc_lineas where not administrativa
      union all
      select item_codigo, 0, total from actas_lineas$a$,
  $b$    select x.codigo, sum(x.compras) as compras, sum(x.actas) as actas, sum(x.extraordinarias) as extraordinarias
    from (
      select item_codigo as codigo, costo as compras, 0::numeric as actas,
             case when extraordinaria then costo else 0 end as extraordinarias
        from oc_lineas where not administrativa
      union all
      select item_codigo, 0, total, 0 from actas_lineas$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$    'administrativo_compras', coalesce($a$,
  $b$    'extraordinarias', coalesce((select sum(costo) from oc_lineas where extraordinaria and not administrativa), 0),
    'administrativo_caja_menor', coalesce((select sum(pg.valor)
                                             from pagos pg
                                             join requisicion_admin_items ri on ri.id = pg.requisicion_admin_item_id
                                             join requisiciones_admin ra on ra.id = ri.requisicion_id
                                            where ri.proyecto_id = p_proyecto_id and ra.tipo = 'caja_menor'
                                              and pg.estado in ('aprobado', 'dispersado')), 0),
    'administrativo_nomina', coalesce((select sum(pg.valor)
                                         from pagos pg
                                         join requisicion_admin_items ri on ri.id = pg.requisicion_admin_item_id
                                         join requisiciones_admin ra on ra.id = ri.requisicion_id
                                        where ri.proyecto_id = p_proyecto_id and ra.tipo = 'nomina'
                                          and pg.estado in ('aprobado', 'dispersado')), 0),
    'administrativo_compras', coalesce($b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$'compras', coalesce(g.compras, 0), 'actas', coalesce(g.actas, 0))$a$,
  $b$'compras', coalesce(g.compras, 0), 'actas', coalesce(g.actas, 0),
               'extraordinarias', coalesce(g.extraordinarias, 0))$b$);

select pg_temp._parche('public.control_proyecto(uuid)',
  $a$select pc.capitulo_id, sum(gi.compras) as compras, sum(gi.actas) as actas
                 from$a$,
  $b$select pc.capitulo_id, sum(gi.compras) as compras, sum(gi.actas) as actas, sum(gi.extraordinarias) as extraordinarias
                 from$b$);

-- ---------------------------------------------------------------- Detalle
-- p_grupo: presupuesto | extraordinarias | administrativas (órdenes de compra),
-- actas, pagos | caja_menor | nomina (pagos administrativos) y capitulo (compras y
-- actas de p_capitulo_id; con null, lo que no tiene ítem en la versión vigente).
create or replace function public.detalle_gasto_control(p_proyecto_id uuid, p_grupo text, p_capitulo_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_resultado jsonb;
  v_ve_nomina boolean;
begin
  if not (public.tiene_pestana(auth.uid(), 'admin.visualizacion')
          and public.usuario_puede_ver_proyecto(auth.uid(), p_proyecto_id)) then
    raise exception 'No tienes permiso para ver el control de este proyecto.';
  end if;
  if p_grupo is null or p_grupo not in
     ('presupuesto', 'extraordinarias', 'administrativas', 'actas', 'pagos', 'caja_menor', 'nomina', 'capitulo') then
    raise exception 'Ese detalle no existe.';
  end if;
  v_ve_nomina := public._ve_requisiciones_admin(auth.uid());

  with recursive
  -- Código -> capítulo de la versión vigente (solo para el detalle de un capítulo).
  items as (
    select pi.id, pi.padre_id, pi.codigo
    from presupuesto_items pi
    join presupuestos p on p.version_actual_id = pi.version_id
    where p.proyecto_id = p_proyecto_id and p_grupo = 'capitulo'
  ),
  arbol as (
    select i.id, i.id as capitulo_id from items i where i.padre_id is null
    union all
    select i.id, a.capitulo_id from items i join arbol a on i.padre_id = a.id
  ),
  por_codigo as (
    select distinct on (i.codigo) i.codigo, a.capitulo_id
    from items i join arbol a on a.id = i.id
    where not exists (select 1 from items h where h.padre_id = i.id)
    order by i.codigo, i.id
  ),
  compras as (
    select 'oc:' || oci.id as id,
           case when coalesce(rq.administrativa, false) then 'administrativas'
                when coalesce(rq.extraordinaria, false) then 'extraordinarias'
                else 'presupuesto' end as grupo,
           coalesce(oc.aprobada_at, oc.created_at) as fecha,
           oc.codigo || coalesce(' · ' || rq.codigo, '') as documento,
           mi.descripcion as titulo, pv.nombre as quien, oci.cantidad, mi.u_m as um,
           case when not coalesce(rq.administrativa, false) then pi.codigo end as item_codigo,
           case when not coalesce(rq.administrativa, false) then pi.descripcion end as item,
           case when coalesce(rq.extraordinaria, false) then rq.justificacion end as nota,
           oci.cantidad * oci.precio_unitario * (1 - coalesce(oci.porcentaje_descuento, 0) / 100.0)
             * (1 + coalesce(oci.porcentaje_iva, 0) / 100.0) as valor
    from ordenes_compra oc
    join ordenes_compra_items oci on oci.orden_compra_id = oc.id
    join pedidos_insumos pe on pe.id = oci.pedido_insumo_id
    left join requisiciones rq on rq.id = pe.grupo_pedido_id
    left join presupuesto_items pi on pi.id = pe.presupuesto_item_id
    left join maestro_insumos mi on mi.id = pe.insumo_id
    left join proveedores pv on pv.unique_id = oc.proveedor_id
    where oc.proyecto_id = p_proyecto_id and oc.estado = 'aprobada'
      and p_grupo in ('presupuesto', 'extraordinarias', 'administrativas', 'capitulo')
  ),
  actas_ap as (
    select a.id, a.valor_bruto, coalesce(a.resuelto_at, a.created_at) as fecha, a.observaciones,
           'Acta ' || case when a.numero < 10 then '0' else '' end || a.numero as acta,
           coalesce(c.numero_contrato, c.codigo) as contrato, c.objeto, k.nombre as contratista
    from actas a
    join contratos c on c.id = a.contrato_id
    join contratistas k on k.id = c.contratista_id
    where c.proyecto_id = p_proyecto_id and a.estado = 'aprobada' and p_grupo in ('actas', 'capitulo')
  ),
  actas_lineas as (
    select 'act:' || x.id as id, x.acta_id, x.actividad as titulo, x.cantidad, x.unidad as um,
           pi.codigo as item_codigo, pi.descripcion as item, x.valor
    from acta_actividades x
    join actas_ap a on a.id = x.acta_id
    left join contrato_anexo_items ca on ca.id = x.contrato_anexo_item_id
    left join presupuesto_items pi on pi.id = ca.presupuesto_item_id
    union all
    select 'actl:' || al.id, al.acta_id, coalesce(al.insumo_descripcion, al.item_descripcion), al.cantidad, al.unidad,
           al.item_codigo, al.item_descripcion, al.total
    from acta_lineas al
    join actas_ap a on a.id = al.acta_id
  ),
  -- Compras y actas con su ítem, para el detalle de un capítulo.
  con_item as (
    select c.id, c.grupo, c.fecha, c.documento, c.titulo, c.quien, c.cantidad, c.um, c.item_codigo, c.item, c.nota, c.valor
    from compras c
    where c.grupo <> 'administrativas'
    union all
    select l.id, 'actas', a.fecha, a.acta || ' · ' || a.contrato, l.titulo, a.contratista, l.cantidad, l.um,
           l.item_codigo, l.item, null, l.valor
    from actas_lineas l join actas_ap a on a.id = l.acta_id
    union all
    -- Acta por % de avance (valor global): no tiene ítem.
    select 'acta:' || a.id, 'actas', a.fecha, a.acta || ' · ' || a.contrato, a.objeto, a.contratista, null, null,
           null, null, 'Acta por porcentaje de avance', a.valor_bruto - coalesce(t.total, 0)
    from actas_ap a
    left join (select acta_id, sum(valor) as total from actas_lineas group by acta_id) t on t.acta_id = a.id
    where a.valor_bruto > coalesce(t.total, 0)
  ),
  pagos_adm as (
    select pg.id, case when ra.tipo in ('caja_menor', 'nomina') then ra.tipo else 'pagos' end as grupo,
           ra.id as cuadro_id, coalesce(pg.aprobado_en, pg.creado_en) as fecha, ri.codigo, ri.concepto,
           ri.factura_nombre, ri.observaciones, pg.valor
    from pagos pg
    join requisicion_admin_items ri on ri.id = pg.requisicion_admin_item_id
    join requisiciones_admin ra on ra.id = ri.requisicion_id
    where ri.proyecto_id = p_proyecto_id and pg.estado in ('aprobado', 'dispersado')
      and p_grupo in ('pagos', 'caja_menor', 'nomina')
  ),
  gastos_caja as (
    select p.id as pago_id, g.id, g.fecha, l.codigo, g.concepto, g.nombre, g.destino, g.valor
    from pagos_adm p
    join caja_menor_legalizaciones l on l.requisicion_admin_id = p.cuadro_id
    join caja_menor_gastos g on g.legalizacion_id = l.id
    where p.grupo = 'caja_menor' and p_grupo = 'caja_menor'
  ),
  todo as (
    select id, grupo, fecha, documento, titulo, quien, cantidad, um, item_codigo, item, nota, valor
    from compras where grupo = p_grupo
    union all
    select ci.id, ci.grupo, ci.fecha, ci.documento, ci.titulo, ci.quien, ci.cantidad, ci.um, ci.item_codigo, ci.item, ci.nota, ci.valor
    from con_item ci
    left join por_codigo pc on pc.codigo = ci.item_codigo
    where p_grupo = 'capitulo' and pc.capitulo_id is not distinct from p_capitulo_id
    union all
    select 'acta:' || a.id, 'actas', a.fecha, a.acta || ' · ' || a.contrato, a.objeto, a.contratista, null, null, null, null,
           a.observaciones, a.valor_bruto
    from actas_ap a where p_grupo = 'actas'
    union all
    select 'pago:' || p.id, p.grupo, p.fecha, p.codigo, p.concepto, p.factura_nombre, null, null, null, null, p.observaciones, p.valor
    from pagos_adm p
    where p.grupo = p_grupo
      and (p_grupo = 'pagos'
           or (p_grupo = 'nomina' and v_ve_nomina)
           -- Reembolso cuyos gastos no se encuentran: sale el reembolso.
           or (p_grupo = 'caja_menor' and not exists (select 1 from gastos_caja g where g.pago_id = p.id)))
    union all
    select 'gasto:' || g.id, 'caja_menor', g.fecha::timestamp at time zone 'America/Bogota', g.codigo, g.concepto, g.nombre,
           null, null, null, null, g.destino, g.valor
    from gastos_caja g
    union all
    select 'nomina:' || p.cuadro_id, 'nomina', max(p.fecha), 'Nómina', min(p.concepto),
           count(*) || case when count(*) = 1 then ' persona' else ' personas' end, null, null, null, null, null, sum(p.valor)
    from pagos_adm p
    where p_grupo = 'nomina' and p.grupo = 'nomina' and not v_ve_nomina
    group by p.cuadro_id
  )
  select jsonb_build_object(
    'n', (select count(*) from todo),
    'total', coalesce((select sum(valor) from todo), 0),
    -- Los 300 más altos (la pantalla dice cuántos faltan).
    'filas', coalesce((select jsonb_agg(to_jsonb(f) order by f.valor desc, f.id)
                         from (select * from todo order by valor desc, id limit 300) f), '[]'::jsonb)
  ) into v_resultado;

  return v_resultado;
end;
$$;
revoke all on function public.detalle_gasto_control(uuid, text, uuid) from public, anon;
grant execute on function public.detalle_gasto_control(uuid, text, uuid) to authenticated;

commit;
