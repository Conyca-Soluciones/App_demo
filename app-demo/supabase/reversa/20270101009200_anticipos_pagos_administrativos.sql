-- Reversa de 20270101009200_anticipos_pagos_administrativos.sql: los pagos administrativos
-- dejan de tener anticipo y saldo. No corre si ya hay anticipos o saldos montados.

begin;
set local lock_timeout = '10s';

do $$
begin
  if exists (select 1 from public.requisicion_admin_items where anticipo_valor is not null)
     or exists (select 1 from public.requisiciones_admin where saldo_de_item_id is not null) then
    raise exception 'Ya hay pagos administrativos con anticipo o saldo: la reversa los perdería.';
  end if;
end $$;

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  p_a := replace(p_a, E'\r\n', E'\n');
  p_b := replace(p_b, E'\r\n', E'\n');
  if position(p_a in d) = 0 then
    return; -- ya se devolvió
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  -- ------------------------------------------------ Saldos de anticipos de pagos administrativos (20270101009200)
  -- A quien hizo el cuadro y a quien lo revisó, hasta que uno lo marque listo para pagar.
  union all
  select 'saldo_req_admin', 'hacer', i.id, null::uuid,
         'Saldo de ' || i.codigo || ' · ' || i.factura_nombre,
         concat_ws(' · ', 'Anticipo ' || public._texto_pct(i.anticipo_porcentaje) || ' aprobado', i.concepto),
         i.valor - i.descuentos - i.anticipo_valor, s.desde, s.creado_por, null::date, '/ayf/pagos-administrativos?saldos=1'
    from public._saldos_req_admin_abiertos() s
    join requisicion_admin_items i on i.id = s.item_id
   where s.por_marcar and (s.creado_por = p_uid or s.revisor_id = p_uid)

  -- ------------------------------------------------ Contratos vencidos sin liquidar$a$,
  $b$  -- ------------------------------------------------ Contratos vencidos sin liquidar$b$);

select pg_temp._parche('public.listar_requisiciones_admin_por_revisar(text[])'::regprocedure,
  $a$             'es_saldo', r.saldo_de_item_id is not null,
             'con_anticipo', exists (select 1 from public.requisicion_admin_items a where a.requisicion_id = r.id and a.anticipo_valor is not null),
             'codigos', (select$a$,
  $b$             'codigos', (select$b$);

select pg_temp._parche('public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[])'::regprocedure,
  $a$             'es_saldo', r.saldo_de_item_id is not null,
             'con_anticipo', exists (select 1 from public.requisicion_admin_items a where a.requisicion_id = r.id and a.anticipo_valor is not null),
             'codigos', (select$a$,
  $b$             'codigos', (select$b$);

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$               'anticipo', case when i.anticipo_valor is null then null else jsonb_build_object(
                 'porcentaje', i.anticipo_porcentaje, 'valor', i.anticipo_valor,
                 'saldo_modo', i.saldo_modo, 'saldo_fecha', i.saldo_fecha,
                 'cerrado_en', i.saldo_cerrado_en, 'cierre_motivo', i.saldo_cierre_motivo,
                 'saldo', (select jsonb_build_object('estado', sc.estado, 'codigo', si.codigo)
                             from public.requisiciones_admin sc
                             join public.requisicion_admin_items si on si.requisicion_id = sc.id
                            where sc.saldo_de_item_id = i.id and sc.estado <> 'cancelada' limit 1)) end,
               'valor', i.valor, 'observaciones', i.observaciones,$a$,
  $b$               'valor', i.valor, 'observaciones', i.observaciones,$b$);

select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$    'tipo', v_r.tipo,
    -- El cuadro es el saldo de un anticipo (20270101009200).
    'saldo_de', (select jsonb_build_object('codigo', a.codigo, 'requisicion_id', a.requisicion_id,
                                           'anticipo_porcentaje', a.anticipo_porcentaje, 'anticipo_valor', a.anticipo_valor)
                   from public.requisicion_admin_items a where a.id = v_r.saldo_de_item_id),
    'caja_menor_legalizacion_id',$a$,
  $b$    'tipo', v_r.tipo,
    'caja_menor_legalizacion_id',$b$);

select pg_temp._parche('public.aprobar_requisicion_admin(uuid)'::regprocedure,
  $a$            'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.');
  end if;
  if exists (select 1 from public.requisicion_admin_items i where i.requisicion_id = p_id and i.saldo_modo = 'fecha') then
    perform public._solicitar_saldos_admin_por_fecha();
  end if;$a$,
  $b$            'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.');
  end if;$b$);

select pg_temp._parche('public._liberar_pagos_programados()'::regprocedure,
  $a$  perform public._liberar_creditos();
  -- Saldos a fecha de los pagos administrativos (20270101009200).
  perform public._solicitar_saldos_admin_por_fecha();$a$,
  $b$  perform public._liberar_creditos();$b$);

select pg_temp._parche('public._enviar_requisicion_admin(uuid)'::regprocedure,
  $a$           case when v_r.saldo_de_item_id is not null
                then 'Es el saldo del anticipo ' || coalesce((select i.codigo from public.requisicion_admin_items i where i.id = v_r.saldo_de_item_id), '')
                     || ' de ' || coalesce(pf.nombre, 'alguien')
                else coalesce(pf.nombre, 'Alguien') || ' lo envió' end || ' (' || v_r.n_items || ' ítem(s), '$a$,
  $b$           coalesce(pf.nombre, 'Alguien') || ' lo envió (' || v_r.n_items || ' ítem(s), '$b$);

select pg_temp._parche('public.lote_requisicion_admin(public.pagos)'::regprocedure,
  $a$                           'metodo', i.metodo,
                           'tipo', g.tipo,
                           'anticipo_porcentaje', i.anticipo_porcentaje,
                           'valor_documento', i.valor - coalesce(i.descuentos, 0)$a$,
  $b$                           'metodo', i.metodo$b$);

select pg_temp._parche('public._crear_pagos_requisicion_admin(uuid)'::regprocedure,
  $a$                  || coalesce(' - Anticipo ' || public._texto_pct(v_it.anticipo_porcentaje), '')
                  || ' - ' || v_it.concepto || ' - ' || v_it.factura_nombre),
            coalesce(v_it.anticipo_valor, v_it.valor - coalesce(v_it.descuentos, 0)), coalesce(v_it.anticipo_valor, v_it.valor),
            case when v_it.anticipo_valor is not null then 0 else coalesce(v_it.descuentos, 0) end, 'solicitado', now())$a$,
  $b$                  || ' - ' || v_it.concepto || ' - ' || v_it.factura_nombre),
            v_it.valor - coalesce(v_it.descuentos, 0), v_it.valor, coalesce(v_it.descuentos, 0), 'solicitado', now())$b$);

select pg_temp._parche('public._crear_pagos_requisicion_admin(uuid)'::regprocedure,
  $a$v_primero,
            case when v_it.anticipo_valor is not null then 'anticipo' when v_r.saldo_de_item_id is not null then 'saldo' else 'unico' end, v_it.proyecto_id,$a$,
  $b$v_primero, 'unico', v_it.proyecto_id,$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    v_total := v_total + coalesce(v_ant, v_valor - v_desc);$a$,
  $b$    v_total := v_total + v_valor - v_desc;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      v_codigo, v_desc, v_pct, v_ant, v_modo, v_fecha);$a$,
  $b$      v_codigo, v_desc);$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      concepto, proyecto_id, valor, observaciones, soporte_ruta, soporte_nombre, soporte_mime, soporte_tamano, soporte_tipo, codigo, descuentos,
      anticipo_porcentaje, anticipo_valor, saldo_modo, saldo_fecha)$a$,
  $b$      concepto, proyecto_id, valor, observaciones, soporte_ruta, soporte_nombre, soporte_mime, soporte_tamano, soporte_tipo, codigo, descuentos)$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      raise exception '%los anticipos y/o descuentos deben ser menores que el valor del documento.', v_fila;
    end if;

    -- Anticipo (20270101009200): se paga el % ahora y el saldo a fecha o contraentrega.
    v_pct := null; v_ant := null; v_modo := null; v_fecha := null;
    if nullif(v_it ->> 'anticipo_porcentaje', '') is not null then
      if v_tipo is distinct from 'cuadro' then
        raise exception '%solo el cuadro de pagos lleva anticipo.', v_fila;
      end if;
      if v_saldo.id is not null then
        raise exception '%este pago es el saldo de un anticipo: no puede llevar otro anticipo.', v_fila;
      end if;
      begin
        v_pct := round((v_it ->> 'anticipo_porcentaje')::numeric, 2);
      exception when others then
        v_pct := null;
      end;
      if v_pct is null or v_pct <= 0 or v_pct >= 100 then
        raise exception '%el porcentaje del anticipo debe ser mayor que 0 y menor que 100.', v_fila;
      end if;
      v_ant := round((v_valor - v_desc) * v_pct / 100.0, 0);
      if v_ant <= 0 or v_ant >= v_valor - v_desc then
        raise exception '%con ese porcentaje el anticipo queda en $ 0 o en el total. Cambia el porcentaje.', v_fila;
      end if;
      v_modo := v_it ->> 'saldo_modo';
      if v_modo is null or v_modo not in ('contraentrega', 'fecha') then
        raise exception '%elige cuándo se paga el saldo: contraentrega o en una fecha.', v_fila;
      end if;
      if v_modo = 'fecha' then
        begin
          v_fecha := nullif(v_it ->> 'saldo_fecha', '')::date;
        exception when others then
          v_fecha := null;
        end;
        if v_fecha is null then
          raise exception '%elige la fecha en que se paga el saldo.', v_fila;
        end if;
        if v_fecha < (now() at time zone 'America/Bogota')::date then
          raise exception '%la fecha del saldo no puede ser anterior a hoy.', v_fila;
        end if;
      end if;
    end if;
    -- El saldo de un anticipo no puede pasar de lo acordado.
    if v_saldo.id is not null then
      if v_proyecto is distinct from v_saldo.proyecto_id or v_empresa is distinct from v_saldo.empresa_id then
        raise exception '%el saldo va con el mismo proyecto y grupo empresarial del anticipo (%).', v_fila, v_saldo.codigo;
      end if;
      if v_desc < v_saldo.anticipo_valor then
        raise exception '%hay que descontar el anticipo de % que ya se pagó (%).', v_fila, public._fmt_pesos(v_saldo.anticipo_valor), v_saldo.codigo;
      end if;
      if v_valor - v_desc > v_saldo.valor - v_saldo.descuentos - v_saldo.anticipo_valor then
        raise exception '%el saldo no puede pasar de %. Si cobran algo más, móntalo en otro pago.', v_fila,
          public._fmt_pesos(v_saldo.valor - v_saldo.descuentos - v_saldo.anticipo_valor);
      end if;
    end if;$a$,
  $b$      raise exception '%los anticipos y/o descuentos deben ser menores que el valor del documento.', v_fila;
    end if;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    elsif not coalesce((v_it -> 'soporte' ->> 'ruta') = any (v_rutas), false) then
      perform public._validar_soporte_req_admin(v_it -> 'soporte', v_fila);$a$,
  $b$    else
      perform public._validar_soporte_req_admin(v_it -> 'soporte', v_fila);$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$  select array_agg(i.soporte_ruta) into v_rutas
    from public.requisicion_admin_items i where i.requisicion_id = p_id and i.soporte_ruta is not null;
  delete from public.requisicion_admin_items where requisicion_id = p_id;$a$,
  $b$  delete from public.requisicion_admin_items where requisicion_id = p_id;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    raise exception 'Un cuadro de pagos tiene como máximo 50 ítems.';
  end if;
  if v_saldo.id is not null and jsonb_array_length(p_items) <> 1 then
    raise exception 'Este pago es el saldo de un anticipo: lleva un solo ítem. Monta los demás pagos en otro cuadro.';
  end if;$a$,
  $b$    raise exception 'Un cuadro de pagos tiene como máximo 50 ítems.';
  end if;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
  -- Anticipo (20270101009200).
  v_pct numeric;
  v_ant numeric;
  v_modo text;
  v_fecha date;
  v_rutas text[];
  v_saldo record; -- el ítem del anticipo, si este cuadro es un saldo
begin
  select i.* into v_saldo
    from public.requisiciones_admin r
    join public.requisicion_admin_items i on i.id = r.saldo_de_item_id
   where r.id = p_id;$a$,
  $b$  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
begin$b$);

drop function if exists public.listar_saldos_req_admin();
drop function if exists public.cerrar_saldo_req_admin(uuid, text);
drop function if exists public.solicitar_saldo_req_admin(uuid, jsonb, text);
drop function if exists public._toca_saldo_req_admin(uuid, uuid);
drop function if exists public._solicitar_saldos_admin_por_fecha();
drop function if exists public._saldos_req_admin_abiertos();
drop function if exists public._crear_saldo_req_admin(uuid, uuid, jsonb, text);
drop function if exists public._texto_pct(numeric);

drop index if exists public.requisiciones_admin_saldo_vivo;
alter table public.requisiciones_admin drop column if exists saldo_de_item_id;
drop index if exists public.requisicion_admin_items_con_saldo;
alter table public.requisicion_admin_items
  drop constraint if exists requisicion_admin_items_anticipo_check,
  drop column if exists anticipo_porcentaje,
  drop column if exists anticipo_valor,
  drop column if exists saldo_modo,
  drop column if exists saldo_fecha,
  drop column if exists saldo_cerrado_en,
  drop column if exists saldo_cerrado_por,
  drop column if exists saldo_cierre_motivo;

commit;
