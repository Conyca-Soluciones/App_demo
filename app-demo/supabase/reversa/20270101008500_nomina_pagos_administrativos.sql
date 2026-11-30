-- Reversa de 20270101008500_nomina_pagos_administrativos.sql: quita el tipo
-- Nómina de los pagos administrativos. Falla si ya hay nóminas o soportes de
-- nómina guardados (cancelarlas o borrarlas a mano antes, si de verdad se quiere).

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
  execute replace(d, p_a, p_b);
end;
$f$;

do $$
begin
  if exists (select 1 from public.requisiciones_admin where tipo = 'nomina')
     or exists (select 1 from public.requisicion_admin_items where soporte_tipo = 'nomina') then
    raise exception 'Ya hay nóminas guardadas: no se puede quitar el tipo.';
  end if;
end;
$$;

-- Lista de antes (sin tipo).
drop function public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[]);
create function public.listar_requisiciones_admin(
  p_mias boolean,
  p_estado text default null,
  p_numero integer default null,
  p_offset integer default 0,
  p_limite integer default 51
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  if not coalesce(p_mias, true) and not public._ve_requisiciones_admin(v_uid) then
    raise exception 'No autorizado.';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'numero', r.numero, 'metodo', r.metodo, 'estado', r.estado,
             'n_items', r.n_items, 'valor_total', r.valor_total,
             'creado_por', r.creado_por, 'creado_por_nombre', pf.nombre,
             'creado_en', r.creado_en, 'enviada_en', r.enviada_en,
             'resuelta_en', r.resuelta_en, 'resuelta_por_nombre', pr.nombre,
             'motivo_rechazo', r.motivo_rechazo,
             'codigos', (select coalesce(jsonb_agg(i.codigo order by i.orden), '[]'::jsonb)
                           from public.requisicion_admin_items i where i.requisicion_id = r.id),
             'empresas', (select string_agg(distinct e.razon_social, ' · ')
                            from public.requisicion_admin_items i join public.empresas e on e.id = i.empresa_id
                           where i.requisicion_id = r.id)
           ) order by r.enviada_en desc, r.id)
      from (select * from public.requisiciones_admin x
             where (not coalesce(p_mias, true) or x.creado_por = v_uid)
               and (p_estado is null or x.estado = p_estado)
               and (p_numero is null or x.numero = p_numero)
             order by x.enviada_en desc, x.id
             offset greatest(coalesce(p_offset, 0), 0)
             limit least(greatest(coalesce(p_limite, 51), 1), 101)) r
      left join public.perfiles pf on pf.id = r.creado_por
      left join public.perfiles pr on pr.id = r.resuelta_por
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.listar_requisiciones_admin(boolean, text, integer, integer, integer) from public;
grant execute on function public.listar_requisiciones_admin(boolean, text, integer, integer, integer) to authenticated;

select pg_temp._parche('public.rechazar_requisicion_admin(uuid,text)'::regprocedure,
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in (''cuadro'', ''nomina'') then',
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo = ''cuadro'' then');

select pg_temp._parche('public.aprobar_requisicion_admin(uuid)'::regprocedure,
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in (''cuadro'', ''nomina'') then',
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo = ''cuadro'' then');

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  '    ''editable'', v_r.tipo in (''cuadro'', ''nomina'') and',
  '    ''editable'', v_r.tipo = ''cuadro'' and');

drop function public.crear_nomina_admin(jsonb);

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '    if v_tipo = ''nomina'' then
      perform public._validar_soporte_nomina(v_it -> ''soporte'', v_fila);
    else
      perform public._validar_soporte_req_admin(v_it -> ''soporte'', v_fila);
    end if;
    v_codigo := v_viejos',
  '    perform public._validar_soporte_req_admin(v_it -> ''soporte'', v_fila);
    v_codigo := v_viejos');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '        raise exception ''%'', v_fila || case when v_tipo = ''nomina'' then ''la persona'' else ''la empresa'' end
                              || '' que factura tiene que estar inscrita en Terceros.'';',
  '        raise exception ''%la empresa que factura tiene que estar inscrita en Terceros.'', v_fila;');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '      raise exception ''%elige cómo se paga: transferencia o PSE.'', v_fila;
    end if;
    if v_tipo = ''nomina'' and v_metodo <> ''transferencia'' then
      raise exception ''%la nómina se paga por transferencia.'', v_fila;
    end if;

    v_empresa :=',
  '      raise exception ''%elige cómo se paga: transferencia o PSE.'', v_fila;
    end if;

    v_empresa :=');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '  v_desc numeric;
  -- Nómina (20270101008500): solo transferencia y soporte opcional.
  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
begin',
  '  v_desc numeric;
begin');

drop function public._validar_soporte_nomina(jsonb, text);

alter table public.requisicion_admin_items drop constraint requisicion_admin_items_soporte_check;
alter table public.requisicion_admin_items add constraint requisicion_admin_items_soporte_check
  check ((soporte_ruta is null and soporte_tipo is null)
         or (soporte_ruta is not null
             and soporte_tipo = any (array['factura', 'cuenta_cobro', 'relacion_caja_menor'])
             and btrim(coalesce(soporte_nombre, '')) <> ''));

alter table public.requisiciones_admin drop constraint requisiciones_admin_tipo_check;
alter table public.requisiciones_admin add constraint requisiciones_admin_tipo_check
  check (tipo = any (array['cuadro', 'caja_menor']));

commit;
