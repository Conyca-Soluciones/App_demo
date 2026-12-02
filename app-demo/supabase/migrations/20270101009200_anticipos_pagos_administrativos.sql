-- Anticipos en pagos administrativos, como en Compras (decisiones de la usuaria, 2026-12-02).
--
-- * Cada ítem del cuadro de pagos (no nómina) puede llevar ANTICIPO: un % del total del
--   ítem (valor documento − descuentos). Ahora se paga el anticipo; el resto es el saldo.
-- * El saldo es a FECHA (se pide solo 3 días antes, como en Compras) o CONTRAENTREGA
--   (queda pendiente de quien hizo el cuadro y de quien lo revisó, hasta que uno de los
--   dos lo marque "Listo para pagar").
-- * El saldo es un cuadro NUEVO de un solo ítem (requisiciones_admin.saldo_de_item_id),
--   con su código PA: pasa por el revisor, Gerencia y el consolidado como cualquiera.
--   Su valor documento es el total y descuenta el anticipo. Si lo marca listo el mismo
--   revisor, va directo a Gerencia (ya lo revisó).
-- * Un saldo cancelado vuelve a quedar pendiente (aunque sea a fecha: no se pide solo dos
--   veces). "No se va a pagar" lo cierra con motivo.
-- Solo agrega; los ajustes a funciones vivas son parches por texto exacto. Va ANTES que el
-- código (la lista de pagos lee las columnas nuevas). Reversa en supabase/reversa/.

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

-- ---------------------------------------------------------------- Columnas
alter table public.requisicion_admin_items
  add column if not exists anticipo_porcentaje numeric(5, 2),
  add column if not exists anticipo_valor numeric(18, 2),
  add column if not exists saldo_modo text,
  add column if not exists saldo_fecha date,
  add column if not exists saldo_cerrado_en timestamptz,
  add column if not exists saldo_cerrado_por uuid references public.perfiles(id) on delete set null,
  add column if not exists saldo_cierre_motivo text;

alter table public.requisicion_admin_items drop constraint if exists requisicion_admin_items_anticipo_check;
alter table public.requisicion_admin_items add constraint requisicion_admin_items_anticipo_check check (
  (anticipo_porcentaje is null and anticipo_valor is null and saldo_modo is null and saldo_fecha is null and saldo_cerrado_en is null)
  or (anticipo_porcentaje is not null and anticipo_porcentaje > 0 and anticipo_porcentaje < 100
      and anticipo_valor is not null and anticipo_valor > 0 and anticipo_valor < valor - descuentos
      and saldo_modo is not null and saldo_modo in ('contraentrega', 'fecha')
      and (saldo_modo = 'fecha') = (saldo_fecha is not null)));

comment on column public.requisicion_admin_items.anticipo_valor is
  'Lo que se paga ahora (anticipo_porcentaje del total del ítem); el saldo es valor − descuentos − anticipo_valor.';

-- SIN llave foránea a propósito: con ella habría dos relaciones entre las dos tablas y los
-- embeds de la app (requisiciones_admin(...) desde el ítem) quedan ambiguos (PGRST201). El ítem
-- de un anticipo aprobado no se borra: solo se reemplazan los ítems de un cuadro sin aprobar.
alter table public.requisiciones_admin
  add column if not exists saldo_de_item_id uuid;
alter table public.requisiciones_admin drop constraint if exists requisiciones_admin_saldo_de_item_id_fkey;
comment on column public.requisiciones_admin.saldo_de_item_id is
  'Este cuadro es el saldo del anticipo de ese ítem (de otro cuadro ya aprobado).';
-- Un solo saldo vivo por anticipo.
create unique index if not exists requisiciones_admin_saldo_vivo
  on public.requisiciones_admin (saldo_de_item_id) where saldo_de_item_id is not null and estado <> 'cancelada';
-- Anticipos con saldo sin cerrar (pendientes, la tarea de cada hora).
create index if not exists requisicion_admin_items_con_saldo
  on public.requisicion_admin_items (requisicion_id) where anticipo_porcentaje is not null and saldo_cerrado_en is null;

-- ---------------------------------------------------------------- Ayudas
-- 50.00 -> '50 %', 33.50 -> '33,5 %'.
create or replace function public._texto_pct(p numeric)
returns text
language sql
immutable
set search_path = public
as $$
  select replace(trim_scale(p)::text, '.', ',') || ' %'
$$;
revoke all on function public._texto_pct(numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------- Guardar los ítems
select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
begin$a$,
  $b$  v_tipo text := (select r.tipo from public.requisiciones_admin r where r.id = p_id);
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
   where r.id = p_id;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    raise exception 'Un cuadro de pagos tiene como máximo 50 ítems.';
  end if;$a$,
  $b$    raise exception 'Un cuadro de pagos tiene como máximo 50 ítems.';
  end if;
  if v_saldo.id is not null and jsonb_array_length(p_items) <> 1 then
    raise exception 'Este pago es el saldo de un anticipo: lleva un solo ítem. Monta los demás pagos en otro cuadro.';
  end if;$b$);

-- El soporte que ya tenía el cuadro se conserva aunque lo haya subido el revisor
-- (al marcar el saldo listo para pagar).
select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$  delete from public.requisicion_admin_items where requisicion_id = p_id;$a$,
  $b$  select array_agg(i.soporte_ruta) into v_rutas
    from public.requisicion_admin_items i where i.requisicion_id = p_id and i.soporte_ruta is not null;
  delete from public.requisicion_admin_items where requisicion_id = p_id;$b$);
select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    else
      perform public._validar_soporte_req_admin(v_it -> 'soporte', v_fila);$a$,
  $b$    elsif not coalesce((v_it -> 'soporte' ->> 'ruta') = any (v_rutas), false) then
      perform public._validar_soporte_req_admin(v_it -> 'soporte', v_fila);$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      raise exception '%los anticipos y/o descuentos deben ser menores que el valor del documento.', v_fila;
    end if;$a$,
  $b$      raise exception '%los anticipos y/o descuentos deben ser menores que el valor del documento.', v_fila;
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
    end if;$b$);

select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      concepto, proyecto_id, valor, observaciones, soporte_ruta, soporte_nombre, soporte_mime, soporte_tamano, soporte_tipo, codigo, descuentos)$a$,
  $b$      concepto, proyecto_id, valor, observaciones, soporte_ruta, soporte_nombre, soporte_mime, soporte_tamano, soporte_tipo, codigo, descuentos,
      anticipo_porcentaje, anticipo_valor, saldo_modo, saldo_fecha)$b$);
select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$      v_codigo, v_desc);$a$,
  $b$      v_codigo, v_desc, v_pct, v_ant, v_modo, v_fecha);$b$);
select pg_temp._parche('public._guardar_requisicion_admin(uuid, text, jsonb)'::regprocedure,
  $a$    v_total := v_total + v_valor - v_desc;$a$,
  $b$    v_total := v_total + coalesce(v_ant, v_valor - v_desc);$b$);

-- ---------------------------------------------------------------- Pagos del cuadro
-- Anticipo: tipo 'anticipo' por el anticipo (su valor documento es el anticipo, como en
-- las órdenes de compra). Saldo: tipo 'saldo', valor documento completo y el anticipo en
-- "anticipos y/o descuentos".
select pg_temp._parche('public._crear_pagos_requisicion_admin(uuid)'::regprocedure,
  $a$v_primero, 'unico', v_it.proyecto_id,$a$,
  $b$v_primero,
            case when v_it.anticipo_valor is not null then 'anticipo' when v_r.saldo_de_item_id is not null then 'saldo' else 'unico' end, v_it.proyecto_id,$b$);
select pg_temp._parche('public._crear_pagos_requisicion_admin(uuid)'::regprocedure,
  $a$                  || ' - ' || v_it.concepto || ' - ' || v_it.factura_nombre),
            v_it.valor - coalesce(v_it.descuentos, 0), v_it.valor, coalesce(v_it.descuentos, 0), 'solicitado', now())$a$,
  $b$                  || coalesce(' - Anticipo ' || public._texto_pct(v_it.anticipo_porcentaje), '')
                  || ' - ' || v_it.concepto || ' - ' || v_it.factura_nombre),
            coalesce(v_it.anticipo_valor, v_it.valor - coalesce(v_it.descuentos, 0)), coalesce(v_it.anticipo_valor, v_it.valor),
            case when v_it.anticipo_valor is not null then 0 else coalesce(v_it.descuentos, 0) end, 'solicitado', now())$b$);

-- Desglose en Aprobación de pagos: dice qué es anticipo y qué es saldo.
select pg_temp._parche('public.lote_requisicion_admin(public.pagos)'::regprocedure,
  $a$                           'metodo', i.metodo$a$,
  $b$                           'metodo', i.metodo,
                           'tipo', g.tipo,
                           'anticipo_porcentaje', i.anticipo_porcentaje,
                           'valor_documento', i.valor - coalesce(i.descuentos, 0)$b$);

-- ---------------------------------------------------------------- El saldo
-- Crea el cuadro del saldo de un anticipo aprobado y lo manda por el camino de siempre.
-- p_por = quien lo marcó listo (null = lo pidió la app porque llegó la fecha).
create or replace function public._crear_saldo_req_admin(p_item_id uuid, p_por uuid, p_soporte jsonb, p_observaciones text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i record;
  v_r record;
  v_id uuid;
  v_saldo numeric;
  v_revisor uuid;
  v_sop boolean := nullif(btrim(coalesce(p_soporte ->> 'ruta', '')), '') is not null;
begin
  select * into v_i from public.requisicion_admin_items where id = p_item_id for update;
  if v_i.id is null or v_i.anticipo_valor is null then
    raise exception 'El anticipo no existe.';
  end if;
  select * into v_r from public.requisiciones_admin where id = v_i.requisicion_id;
  if v_r.estado <> 'aprobada' or not exists (
       select 1 from public.pagos g where g.requisicion_admin_item_id = v_i.id and g.estado in ('aprobado', 'dispersado')) then
    raise exception 'El anticipo todavía no está aprobado.';
  end if;
  if v_i.saldo_cerrado_en is not null then
    raise exception 'El saldo de % ya se cerró sin pagar.', v_i.codigo;
  end if;
  if exists (select 1 from public.requisiciones_admin s where s.saldo_de_item_id = v_i.id and s.estado <> 'cancelada') then
    raise exception 'El saldo de % ya se pidió.', v_i.codigo;
  end if;

  v_saldo := v_i.valor - v_i.descuentos - v_i.anticipo_valor;
  insert into public.requisiciones_admin (tipo, metodo, n_items, valor_total, creado_por, saldo_de_item_id, numero)
  values ('cuadro', v_i.metodo, 1, v_saldo, v_r.creado_por, v_i.id, nextval('public.requisiciones_admin_numero_seq'))
  returning id into v_id;
  insert into public.requisicion_admin_items (
    requisicion_id, orden, metodo, empresa_id, tercero_factura_id, factura_nombre, factura_nit,
    titular_tercero_id, titular_nombre, titular_tipo_documento, titular_documento, cuenta_tercero_id,
    concepto, proyecto_id, valor, descuentos, observaciones,
    soporte_ruta, soporte_nombre, soporte_mime, soporte_tamano, soporte_tipo, codigo)
  values (
    v_id, 1, v_i.metodo, v_i.empresa_id, v_i.tercero_factura_id, v_i.factura_nombre, v_i.factura_nit,
    v_i.titular_tercero_id, v_i.titular_nombre, v_i.titular_tipo_documento, v_i.titular_documento, v_i.cuenta_tercero_id,
    'Saldo ' || public._texto_pct(100 - v_i.anticipo_porcentaje) || ' de ' || v_i.codigo || ' - ' || v_i.concepto,
    v_i.proyecto_id, v_i.valor, v_i.descuentos + v_i.anticipo_valor,
    coalesce(nullif(btrim(coalesce(p_observaciones, '')), ''), v_i.observaciones),
    case when v_sop then btrim(p_soporte ->> 'ruta') else v_i.soporte_ruta end,
    case when v_sop then btrim(p_soporte ->> 'nombre') else v_i.soporte_nombre end,
    case when v_sop then p_soporte ->> 'mime' else v_i.soporte_mime end,
    case when v_sop then nullif(p_soporte ->> 'tamano', '')::bigint else v_i.soporte_tamano end,
    case when v_sop then p_soporte ->> 'tipo' else v_i.soporte_tipo end,
    public._codigo_pago_admin(v_i.proyecto_id));

  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, datos)
  values ('requisicion_admin', v_r.id, 'saldo_solicitado', p_por,
          jsonb_build_object('codigo', v_i.codigo, 'valor', v_saldo, 'automatico', p_por is null,
                             'saldo', (select i.codigo from public.requisicion_admin_items i where i.requisicion_id = v_id))),
         ('requisicion_admin', v_id, 'creada', p_por,
          jsonb_build_object('metodo', v_i.metodo, 'items', 1, 'valor', v_saldo, 'saldo_de', v_i.codigo, 'automatico', p_por is null));

  v_revisor := public._revisor_pagos_admin(v_r.creado_por);
  if p_por is not null and p_por = v_revisor then
    -- Lo marcó listo quien lo revisa: ya está revisado, sigue a Gerencia.
    perform public._crear_pagos_requisicion_admin(v_id);
    update public.requisiciones_admin
       set estado = 'por_aprobar', revisor_id = v_revisor, revisada_por = p_por, revisada_en = now(), enviada_en = now()
     where id = v_id;
    insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id)
    values ('requisicion_admin', v_id, 'revisada', p_por);
    insert into public.notificaciones (usuario_id, tipo, entidad_tipo, entidad_id, titulo, mensaje)
    values (v_r.creado_por, 'requisicion_admin_revisada', 'requisicion_admin', v_id,
            'Saldo de ' || v_i.codigo || ' pasó a Gerencia',
            coalesce((select nombre from public.perfiles where id = p_por), 'Quien revisa') || ' lo marcó listo para pagar ('
              || public._fmt_pesos(v_saldo) || ') y pasó a Aprobación de pagos.');
  else
    perform public._enviar_requisicion_admin(v_id);
  end if;
  return v_id;
end;
$$;
revoke all on function public._crear_saldo_req_admin(uuid, uuid, jsonb, text) from public, anon, authenticated;

-- El aviso a quien revisa dice que es un saldo.
select pg_temp._parche('public._enviar_requisicion_admin(uuid)'::regprocedure,
  $a$           coalesce(pf.nombre, 'Alguien') || ' lo envió (' || v_r.n_items || ' ítem(s), '$a$,
  $b$           case when v_r.saldo_de_item_id is not null
                then 'Es el saldo del anticipo ' || coalesce((select i.codigo from public.requisicion_admin_items i where i.id = v_r.saldo_de_item_id), '')
                     || ' de ' || coalesce(pf.nombre, 'alguien')
                else coalesce(pf.nombre, 'Alguien') || ' lo envió' end || ' (' || v_r.n_items || ' ítem(s), '$b$);

-- ¿Le toca este saldo? Quien hizo el cuadro, quien lo revisó o el Administrador.
create or replace function public._toca_saldo_req_admin(p_item_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.requisicion_admin_items i
                   join public.requisiciones_admin r on r.id = i.requisicion_id
                  where i.id = p_item_id and i.anticipo_valor is not null
                    and (r.creado_por = p_uid or r.revisor_id = p_uid or public.es_admin(p_uid)))
$$;
revoke all on function public._toca_saldo_req_admin(uuid, uuid) from public, anon, authenticated;

-- "Listo para pagar". El soporte es opcional: sin uno nuevo va con el del anticipo.
create or replace function public.solicitar_saldo_req_admin(p_item_id uuid, p_soporte jsonb default null, p_observaciones text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  if not public._toca_saldo_req_admin(p_item_id, v_uid) then
    raise exception 'El saldo no existe o no te toca.';
  end if;
  if nullif(btrim(coalesce(p_soporte ->> 'ruta', '')), '') is not null then
    perform public._validar_soporte_req_admin(p_soporte, '');
  end if;
  return public._crear_saldo_req_admin(p_item_id, v_uid, p_soporte, p_observaciones);
end;
$$;
revoke all on function public.solicitar_saldo_req_admin(uuid, jsonb, text) from public;
grant execute on function public.solicitar_saldo_req_admin(uuid, jsonb, text) to authenticated;

-- "No se va a pagar": lo saca de pendientes (no entregaron, se arregló de otra forma).
create or replace function public.cerrar_saldo_req_admin(p_item_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_i record;
begin
  if v_uid is null then
    raise exception 'Inicia sesión.';
  end if;
  if not public._toca_saldo_req_admin(p_item_id, v_uid) then
    raise exception 'El saldo no existe o no te toca.';
  end if;
  if btrim(coalesce(p_motivo, '')) = '' then
    raise exception 'Escribe por qué no se va a pagar el saldo.';
  end if;
  select * into v_i from public.requisicion_admin_items where id = p_item_id for update;
  if not exists (select 1 from public.requisiciones_admin r where r.id = v_i.requisicion_id and r.estado = 'aprobada') then
    raise exception 'El anticipo todavía no está aprobado.';
  end if;
  if v_i.saldo_cerrado_en is not null then
    raise exception 'El saldo ya estaba cerrado.';
  end if;
  if exists (select 1 from public.requisiciones_admin s where s.saldo_de_item_id = p_item_id and s.estado <> 'cancelada') then
    raise exception 'El saldo de % ya se pidió: cancela ese pago administrativo primero.', v_i.codigo;
  end if;
  update public.requisicion_admin_items
     set saldo_cerrado_en = now(), saldo_cerrado_por = v_uid, saldo_cierre_motivo = btrim(p_motivo)
   where id = p_item_id;
  insert into public.historial_eventos (entidad_tipo, entidad_id, evento, usuario_id, motivo, datos)
  values ('requisicion_admin', v_i.requisicion_id, 'saldo_cerrado', v_uid, btrim(p_motivo),
          jsonb_build_object('codigo', v_i.codigo, 'valor', v_i.valor - v_i.descuentos - v_i.anticipo_valor));
end;
$$;
revoke all on function public.cerrar_saldo_req_admin(uuid, text) from public;
grant execute on function public.cerrar_saldo_req_admin(uuid, text) to authenticated;

-- Anticipos aprobados con el saldo sin pedir ni cerrar. "por_marcar" = hay que marcarlo a
-- mano: contraentrega, o a fecha si su saldo se canceló (ya no se pide solo).
create or replace function public._saldos_req_admin_abiertos()
returns table (item_id uuid, requisicion_id uuid, creado_por uuid, revisor_id uuid, desde timestamptz, por_marcar boolean)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, r.id, r.creado_por, r.revisor_id, r.resuelta_en,
         i.saldo_modo = 'contraentrega'
           or exists (select 1 from public.requisiciones_admin c where c.saldo_de_item_id = i.id and c.estado = 'cancelada')
    from public.requisicion_admin_items i
    join public.requisiciones_admin r on r.id = i.requisicion_id
   where i.anticipo_porcentaje is not null and i.saldo_cerrado_en is null
     and r.estado = 'aprobada'
     and not exists (select 1 from public.requisiciones_admin s where s.saldo_de_item_id = i.id and s.estado <> 'cancelada')
$$;
revoke all on function public._saldos_req_admin_abiertos() from public, anon, authenticated;

-- Saldos a fecha: se piden 3 días antes (misma regla de las órdenes de compra). Uno que
-- falle no frena los demás ni la tarea de cada hora.
create or replace function public._solicitar_saldos_admin_por_fecha()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v record;
  v_n integer := 0;
begin
  for v in
    select s.item_id
      from public._saldos_req_admin_abiertos() s
      join public.requisicion_admin_items i on i.id = s.item_id
     where not s.por_marcar and i.saldo_fecha <= (now() at time zone 'America/Bogota')::date + 3
     order by i.saldo_fecha, i.id
  loop
    begin
      perform public._crear_saldo_req_admin(v.item_id, null, null, null);
      v_n := v_n + 1;
    exception when others then
      raise warning 'Saldo de pago administrativo %: %', v.item_id, sqlerrm;
    end;
  end loop;
  return v_n;
end;
$$;
revoke all on function public._solicitar_saldos_admin_por_fecha() from public, anon, authenticated;

select pg_temp._parche('public._liberar_pagos_programados()'::regprocedure,
  $a$  perform public._liberar_creditos();$a$,
  $b$  perform public._liberar_creditos();
  -- Saldos a fecha de los pagos administrativos (20270101009200).
  perform public._solicitar_saldos_admin_por_fecha();$b$);

-- Al aprobar el anticipo, si el saldo ya está a 3 días o menos se pide de una vez.
select pg_temp._parche('public.aprobar_requisicion_admin(uuid)'::regprocedure,
  $a$            'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.');
  end if;$a$,
  $b$            'A&F aprobó la requisición: sus ' || v_n || ' pago(s) pasan al consolidado.');
  end if;
  if exists (select 1 from public.requisicion_admin_items i where i.requisicion_id = p_id and i.saldo_modo = 'fecha') then
    perform public._solicitar_saldos_admin_por_fecha();
  end if;$b$);

-- Para "Mis pagos administrativos": los saldos que le tocan a quien consulta (los de sus
-- cuadros y los de los cuadros que revisó).
create or replace function public.listar_saldos_req_admin()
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
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'item_id', i.id, 'requisicion_id', s.requisicion_id, 'codigo', i.codigo,
             'factura_nombre', i.factura_nombre, 'concepto', i.concepto, 'proyecto', coalesce(p.codigo, p.nombre),
             'total', i.valor - i.descuentos, 'anticipo_porcentaje', i.anticipo_porcentaje, 'anticipo_valor', i.anticipo_valor,
             'saldo', i.valor - i.descuentos - i.anticipo_valor,
             'saldo_modo', i.saldo_modo, 'saldo_fecha', i.saldo_fecha, 'por_marcar', s.por_marcar,
             'desde', s.desde, 'creado_por_nombre', pf.nombre, 'es_mio', s.creado_por = v_uid,
             'anticipo_pagado', exists (select 1 from public.pagos g where g.requisicion_admin_item_id = i.id and g.estado = 'dispersado'),
             -- A quién le llega al marcarlo: null = directo a Gerencia.
             'revisor_nombre', case when rv.id = v_uid then null else rv.nombre end
           ) order by s.por_marcar desc, coalesce(i.saldo_fecha, s.desde::date), i.id)
      from public._saldos_req_admin_abiertos() s
      join public.requisicion_admin_items i on i.id = s.item_id
      join public.proyectos p on p.id = i.proyecto_id
      left join public.perfiles pf on pf.id = s.creado_por
      left join public.perfiles rv on rv.id = public._revisor_pagos_admin(s.creado_por)
     where s.creado_por = v_uid or s.revisor_id = v_uid
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.listar_saldos_req_admin() from public;
grant execute on function public.listar_saldos_req_admin() to authenticated;

-- ---------------------------------------------------------------- Detalle y listas
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$    'tipo', v_r.tipo,
    'caja_menor_legalizacion_id',$a$,
  $b$    'tipo', v_r.tipo,
    -- El cuadro es el saldo de un anticipo (20270101009200).
    'saldo_de', (select jsonb_build_object('codigo', a.codigo, 'requisicion_id', a.requisicion_id,
                                           'anticipo_porcentaje', a.anticipo_porcentaje, 'anticipo_valor', a.anticipo_valor)
                   from public.requisicion_admin_items a where a.id = v_r.saldo_de_item_id),
    'caja_menor_legalizacion_id',$b$);
select pg_temp._parche('public.detalle_requisicion_admin(uuid)'::regprocedure,
  $a$               'valor', i.valor, 'observaciones', i.observaciones,$a$,
  $b$               'anticipo', case when i.anticipo_valor is null then null else jsonb_build_object(
                 'porcentaje', i.anticipo_porcentaje, 'valor', i.anticipo_valor,
                 'saldo_modo', i.saldo_modo, 'saldo_fecha', i.saldo_fecha,
                 'cerrado_en', i.saldo_cerrado_en, 'cierre_motivo', i.saldo_cierre_motivo,
                 'saldo', (select jsonb_build_object('estado', sc.estado, 'codigo', si.codigo)
                             from public.requisiciones_admin sc
                             join public.requisicion_admin_items si on si.requisicion_id = sc.id
                            where sc.saldo_de_item_id = i.id and sc.estado <> 'cancelada' limit 1)) end,
               'valor', i.valor, 'observaciones', i.observaciones,$b$);

select pg_temp._parche('public.listar_requisiciones_admin(boolean, text, integer, integer, integer, text[])'::regprocedure,
  $a$             'codigos', (select$a$,
  $b$             'es_saldo', r.saldo_de_item_id is not null,
             'con_anticipo', exists (select 1 from public.requisicion_admin_items a where a.requisicion_id = r.id and a.anticipo_valor is not null),
             'codigos', (select$b$);
select pg_temp._parche('public.listar_requisiciones_admin_por_revisar(text[])'::regprocedure,
  $a$             'codigos', (select$a$,
  $b$             'es_saldo', r.saldo_de_item_id is not null,
             'con_anticipo', exists (select 1 from public.requisicion_admin_items a where a.requisicion_id = r.id and a.anticipo_valor is not null),
             'codigos', (select$b$);

-- ---------------------------------------------------------------- Mis pendientes
select pg_temp._parche('public._pendientes_de(uuid)'::regprocedure,
  $a$  -- ------------------------------------------------ Contratos vencidos sin liquidar$a$,
  $b$  -- ------------------------------------------------ Saldos de anticipos de pagos administrativos (20270101009200)
  -- A quien hizo el cuadro y a quien lo revisó, hasta que uno lo marque listo para pagar.
  union all
  select 'saldo_req_admin', 'hacer', i.id, null::uuid,
         'Saldo de ' || i.codigo || ' · ' || i.factura_nombre,
         concat_ws(' · ', 'Anticipo ' || public._texto_pct(i.anticipo_porcentaje) || ' aprobado', i.concepto),
         i.valor - i.descuentos - i.anticipo_valor, s.desde, s.creado_por, null::date, '/ayf/pagos-administrativos?saldos=1'
    from public._saldos_req_admin_abiertos() s
    join requisicion_admin_items i on i.id = s.item_id
   where s.por_marcar and (s.creado_por = p_uid or s.revisor_id = p_uid)

  -- ------------------------------------------------ Contratos vencidos sin liquidar$b$);

commit;
