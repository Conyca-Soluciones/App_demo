-- Contratos que se pasan del presupuesto, con autorización de Gerencia (pedido de la usuaria, 2026-12-03).
--
-- Antes solo se podía pasar el VALOR UNITARIO y solo en obra y mano de obra (20270101004200); la cantidad se rechazaba siempre.
-- Ahora, en cualquier contrato por valores unitarios del presupuesto, pasarse en valor o en cantidad deja la solicitud por
-- autorizar: pide justificación y va primero a Gerencia (mismo flujo y permiso). El otrosí sigue con sus topes.
-- * contrato_anexo_items.disponible_al_pedir: cuánto quedaba del ítem al pedirlo (lo ve Gerencia). null = de antes.
-- Va ANTES del código (el detalle lee la columna). Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

alter table public.contrato_anexo_items add column if not exists disponible_al_pedir numeric;

create or replace function pg_temp._parche(p_fn regprocedure, p_a text, p_b text)
returns void
language plpgsql
as $f$
declare
  d text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
begin
  if position(p_a in d) = 0 and position(p_b in d) > 0 then
    return;
  end if;
  if (length(d) - length(replace(d, p_a, ''))) / length(p_a) <> 1 then
    raise exception '% no tiene el texto esperado una sola vez: %', p_fn, left(p_a, 120);
  end if;
  execute replace(d, p_a, p_b);
end;
$f$;

select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$      if v_valor_unitario > v_tope and v_tipo in ('obra', 'mano_obra') then
        -- Sobre el tope: lo autoriza Gerencia antes de Pre-aprobación (20270101004200).
        v_sobre_tope := true;
      elsif v_valor_unitario > v_tope then
        if v_tope < v_pi.valor_unitario then
          raise exception 'El valor unitario del ítem % (%) supera el de mano de obra del presupuesto (%).', v_pi.codigo, v_valor_unitario, v_tope;
        end if;
        raise exception 'El valor unitario del ítem % (%) supera el del presupuesto (%).', v_pi.codigo, v_valor_unitario, v_pi.valor_unitario;
      end if;
$a$,
$b$      -- Sobre el tope, en valor o en cantidad: lo autoriza Gerencia antes de
      -- Pre-aprobación (20270101004200, 20270101010100).
      if v_valor_unitario > v_tope then
        v_sobre_tope := true;
      end if;
$b$);
select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$      if v_cantidad > v_disponible then
        raise exception 'La cantidad del ítem % (%) supera lo disponible en el presupuesto (%).', v_pi.codigo, v_cantidad, greatest(v_disponible, 0);
      end if;
$a$,
$b$      if v_cantidad > greatest(v_disponible, 0) then
        v_sobre_tope := true;
      end if;
$b$);
select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$'Hay actividades con valor unitario por encima del tope: escribe la justificación para pedir la autorización de Gerencia.'$a$,
$b$'Hay actividades que se pasan del presupuesto: escribe la justificación para pedir la autorización de Gerencia.'$b$);
select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$sin_mano_obra, tope_valor_unitario,
                                    mano_obra_categoria_id)$a$,
$b$sin_mano_obra, tope_valor_unitario,
                                    mano_obra_categoria_id, disponible_al_pedir)$b$);
select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$         public._tope_linea_contrato(pi.id, v_tipo, moc.id),
         moc.id
$a$,
$b$         public._tope_linea_contrato(pi.id, v_tipo, moc.id),
         moc.id,
         greatest(pi.cantidad - public._contratado_linea(v_presupuesto, pi.codigo, moc.id), 0)
$b$);
select pg_temp._parche('public._guardar_solicitud_contrato(uuid, jsonb, jsonb, jsonb, jsonb, jsonb, boolean)'::regprocedure,
$a$tiene actividades por encima del tope: espera$a$,
$b$se pasa del presupuesto: espera$b$);

commit;
