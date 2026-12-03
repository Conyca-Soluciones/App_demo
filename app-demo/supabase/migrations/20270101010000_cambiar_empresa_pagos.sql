-- Financiera cambia el grupo empresarial de un pago antes de enviarlo a liquidar (pedido de la usuaria, 2026-12-03).
--
-- * cambiar_empresa_pagos(ids, empresa): uno o varios pagos en Preparación (aprobados y sin enviar a liquidar), de los
--   consolidados que se ven. Acción gestionar_pagos. Enviado a liquidar: primero "Devolver a preparación".
-- * El pago pasa al consolidado de la empresa nueva; si esa empresa no tiene consolidado, se queda en el que está.
-- * Pago administrativo (cuadro, nómina, caja menor): también cambia en el ítem del cuadro. Orden de compra y acta conservan
--   la empresa de su documento. Queda en el historial del pago y del cuadro.
-- Va ANTES del código. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

create or replace function public.cambiar_empresa_pagos(p_ids uuid[], p_empresa_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_e record;
  v record;
  v_datos jsonb;
  v_n integer := 0;
begin
  if not tiene_accion(v_uid, 'gestionar_pagos') then
    raise exception 'No autorizado -- no tienes permiso para gestionar pagos.';
  end if;
  if coalesce(array_length(p_ids, 1), 0) > 2000 then
    raise exception 'Como mucho 2000 pagos a la vez.';
  end if;
  select id, razon_social, consolidado_id into v_e from empresas where id = p_empresa_id;
  if not found then
    raise exception 'El grupo empresarial no existe.';
  end if;
  for v in
    select g.id, g.requisicion_admin_id, g.requisicion_admin_item_id, g.empresa_id, e.razon_social, i.codigo
      from pagos g
      left join empresas e on e.id = g.empresa_id
      left join requisicion_admin_items i on i.id = g.requisicion_admin_item_id
     where g.id = any (coalesce(p_ids, '{}'))
       and g.estado = 'aprobado' and g.liquidacion_estado is null
       and g.empresa_id is distinct from p_empresa_id
       and (tiene_pestana(v_uid, 'ayf.aprobacion_pagos')
            or g.consolidado_id in (select _consolidados_visibles(v_uid)))
     order by g.id
     for update of g
  loop
    update pagos
       set empresa_id = v_e.id, consolidado_id = coalesce(v_e.consolidado_id, consolidado_id), cuenta_debitar_id = null
     where id = v.id;
    v_datos := jsonb_build_object('codigo', v.codigo, 'de', v.razon_social, 'a', v_e.razon_social);
    if v.requisicion_admin_item_id is not null then
      update requisicion_admin_items set empresa_id = v_e.id where id = v.requisicion_admin_item_id;
      perform _anotar_historial('requisicion_admin', v.requisicion_admin_id, 'empresa_cambiada', v_datos, null);
    end if;
    perform _anotar_historial('pago', v.id, 'empresa_cambiada', v_datos, null);
    -- Sin semana todavía (su empresa no tenía consolidado): la recibe ahora.
    perform _pago_asignar_item(v.id);
    perform _pago_actualizar_novedad(v.id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.cambiar_empresa_pagos(uuid[], uuid) from public, anon;
grant execute on function public.cambiar_empresa_pagos(uuid[], uuid) to authenticated;

commit;
