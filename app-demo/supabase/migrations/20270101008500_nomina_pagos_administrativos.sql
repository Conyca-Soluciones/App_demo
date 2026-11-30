-- Pagos administrativos: tercer tipo, NÓMINA (decisiones de la usuaria, 2026-11-30).
--
-- Es un cuadro de pagos (requisiciones_admin / requisicion_admin_items) con
-- requisiciones_admin.tipo = 'nomina': mismo código PA, envío a Gerencia,
-- aprobación completa en Aprobación de pagos, consolidados y desglose. Cambia:
--   * Cada ítem va SOLO por transferencia: la persona que factura y el titular
--     de la cuenta están en Terceros (como el cuadro). EFECTIVO se dejó para
--     después (decisión de la usuaria); PSE no aplica.
--   * El soporte es OPCIONAL y puede ser también "Soporte de nómina"
--     (soporte_tipo = 'nomina': planilla o desprendible), además de factura o
--     cuenta de cobro.
--   * El concepto lo propone la app ("Nómina - dd/mm/aaaa") y se puede cambiar.
-- Se crea con crear_nomina_admin(items); se modifica, corrige y cancela con las
-- funciones de siempre (modificar_requisicion_admin lee el tipo).
-- listar_requisiciones_admin devuelve el tipo y filtra por tipos (p_tipos).
--
-- Va ANTES del código. Reversa en supabase/reversa/.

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

-- 1. Tipos ---------------------------------------------------------------------------

alter table public.requisiciones_admin drop constraint requisiciones_admin_tipo_check;
alter table public.requisiciones_admin add constraint requisiciones_admin_tipo_check
  check (tipo = any (array['cuadro', 'caja_menor', 'nomina']));

alter table public.requisicion_admin_items drop constraint requisicion_admin_items_soporte_check;
alter table public.requisicion_admin_items add constraint requisicion_admin_items_soporte_check
  check ((soporte_ruta is null and soporte_tipo is null)
         or (soporte_ruta is not null
             and soporte_tipo = any (array['factura', 'cuenta_cobro', 'relacion_caja_menor', 'nomina'])
             and btrim(coalesce(soporte_nombre, '')) <> ''));

-- 2. Soporte de un ítem de nómina: opcional --------------------------------------------

create or replace function public._validar_soporte_nomina(p_soporte jsonb, p_fila text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ruta text := nullif(btrim(coalesce(p_soporte ->> 'ruta', '')), '');
begin
  if v_ruta is null then
    return; -- sin soporte (opcional en nómina)
  end if;
  if coalesce(p_soporte ->> 'tipo', '') not in ('nomina', 'factura', 'cuenta_cobro') then
    raise exception '%el soporte debe ser de nómina, una factura o una cuenta de cobro.', p_fila;
  end if;
  if btrim(coalesce(p_soporte ->> 'nombre', '')) = '' then
    raise exception '%falta el nombre del archivo del soporte.', p_fila;
  end if;
  -- El archivo es de quien guarda (solo quien hizo el cuadro lo modifica).
  if split_part(v_ruta, '/', 1) <> auth.uid()::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'requisiciones_admin' and o.name = v_ruta) then
    raise exception '%no se encontró el archivo del soporte: vuelve a adjuntarlo.', p_fila;
  end if;
end;
$$;
revoke execute on function public._validar_soporte_nomina(jsonb, text) from public;

-- 3. Guardar los ítems: reglas de nómina ---------------------------------------------

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '  v_desc numeric;
begin',
  '  v_desc numeric;
  -- Nómina (20270101008500): solo transferencia y soporte opcional.
  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
begin');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '      raise exception ''%elige cómo se paga: transferencia o PSE.'', v_fila;
    end if;',
  '      raise exception ''%elige cómo se paga: transferencia o PSE.'', v_fila;
    end if;
    if v_tipo = ''nomina'' and v_metodo <> ''transferencia'' then
      raise exception ''%la nómina se paga por transferencia.'', v_fila;
    end if;');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '        raise exception ''%la empresa que factura tiene que estar inscrita en Terceros.'', v_fila;',
  '        raise exception ''%'', v_fila || case when v_tipo = ''nomina'' then ''la persona'' else ''la empresa'' end
                              || '' que factura tiene que estar inscrita en Terceros.'';');

select pg_temp._parche('public._guardar_requisicion_admin(uuid,text,jsonb)'::regprocedure,
  '    perform public._validar_soporte_req_admin(v_it -> ''soporte'', v_fila);',
  '    if v_tipo = ''nomina'' then
      perform public._validar_soporte_nomina(v_it -> ''soporte'', v_fila);
    else
      perform public._validar_soporte_req_admin(v_it -> ''soporte'', v_fila);
    end if;');

-- 4. Crear una nómina ------------------------------------------------------------------

create or replace function public.crear_nomina_admin(p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  insert into public.requisiciones_admin (tipo, metodo, n_items, valor_total, creado_por)
  values ('nomina', 'transferencia', 1, 1, auth.uid())
  returning id into v_id;
  perform public._guardar_requisicion_admin(v_id, 'transferencia', p_items);
  update public.requisiciones_admin set numero = nextval('public.requisiciones_admin_numero_seq') where id = v_id;
  perform public._crear_pagos_requisicion_admin(v_id);
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  select 'requisicion_admin', v_id, 'creada', auth.uid(),
         jsonb_build_object('tipo', 'nomina', 'metodo', r.metodo, 'items', r.n_items, 'valor', r.valor_total)
    from public.requisiciones_admin r where r.id = v_id;
  return v_id;
end;
$$;
revoke execute on function public.crear_nomina_admin(jsonb) from public;
grant execute on function public.crear_nomina_admin(jsonb) to authenticated;

-- 5. La nómina se modifica y avisa como el cuadro --------------------------------------

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  '    ''editable'', v_r.tipo = ''cuadro'' and',
  '    ''editable'', v_r.tipo in (''cuadro'', ''nomina'') and');

select pg_temp._parche('public.aprobar_requisicion_admin(uuid)'::regprocedure,
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo = ''cuadro'' then',
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in (''cuadro'', ''nomina'') then');

select pg_temp._parche('public.rechazar_requisicion_admin(uuid,text)'::regprocedure,
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo = ''cuadro'' then',
  '  if v_r.creado_por is distinct from auth.uid() and v_r.tipo in (''cuadro'', ''nomina'') then');

-- 6. Lista: el tipo de cada cuadro y filtro por tipos ----------------------------------
-- (otra firma: se borra la de antes; p_tipos null = todos).

drop function public.listar_requisiciones_admin(boolean, text, integer, integer, integer);

create function public.listar_requisiciones_admin(
  p_mias boolean,
  p_estado text default null,
  p_numero integer default null,
  p_offset integer default 0,
  p_limite integer default 51,
  p_tipos text[] default null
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
             'id', r.id, 'numero', r.numero, 'tipo', r.tipo, 'metodo', r.metodo, 'estado', r.estado,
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
               and (p_tipos is null or x.tipo = any (p_tipos))
             order by x.enviada_en desc, x.id
             offset greatest(coalesce(p_offset, 0), 0)
             limit least(greatest(coalesce(p_limite, 51), 1), 101)) r
      left join public.perfiles pf on pf.id = r.creado_por
      left join public.perfiles pr on pr.id = r.resuelta_por
  ), '[]'::jsonb);
end;
$$;
revoke execute on function public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[]) from public;
grant execute on function public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[]) to authenticated;

commit;
