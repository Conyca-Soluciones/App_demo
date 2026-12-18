-- Titular de la cuenta escrito a mano (decisión del usuario, 2026-12-09). Donde se
-- deposita a un titular distinto de quien factura (OC, pagos administrativos, actas,
-- contratos, otrosí), además de buscarlo en Terceros se puede escribir "Otro": tipo y
-- número de documento, nombre (o razón social), banco, tipo y número de cuenta y la
-- certificación bancaria, SIN RUT ni contacto.
-- - crear_titular_cuenta: si el documento no existe crea un tercero "Solo titular"
--   (terceros.solo_titular); si existe, usa ese tercero. La cuenta (si no la tenía) se
--   crea PENDIENTE y marcada terceros_cuentas.escrita_a_mano, con su certificación.
-- - Un pago con una cuenta escrita a mano sin verificar NO pasa a liquidar
--   (enviar_pagos_a_liquidar; el detalle lo cuenta en sin_verificar) y su novedad lo dice.
-- - Un "Solo titular" no puede ser proveedor, contratista ni quien factura en un pago
--   administrativo. Deja de serlo solo cuando tiene RUT, correo, teléfono, dirección y ciudad.
-- Solo agrega; las funciones vivas se parchan por texto exacto. Reversa en supabase/reversa/.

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

alter table public.terceros add column if not exists solo_titular boolean not null default false;
alter table public.terceros_cuentas add column if not exists escrita_a_mano boolean not null default false;

-- Al tener RUT y contacto completos deja de ser "Solo titular".
create or replace function public._tercero_completa_solo_titular()
returns trigger
language plpgsql
as $$
begin
  if new.solo_titular and new.rut_ruta is not null and new.correo is not null and new.telefono is not null
     and new.direccion is not null and new.ciudad is not null then
    new.solo_titular := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_tercero_completa_solo_titular on public.terceros;
create trigger trg_tercero_completa_solo_titular
  before update on public.terceros
  for each row when (new.solo_titular)
  execute function public._tercero_completa_solo_titular();

-- Un "Solo titular" no factura.
create or replace function public._exigir_tercero_completo(p_tercero uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nombre text;
begin
  select t.razon_social into v_nombre from public.terceros t where t.id = p_tercero and t.solo_titular;
  if found then
    raise exception '% está en Terceros solo como titular de una cuenta: Financiera debe completar sus datos (RUT y contacto) antes de que facture.', v_nombre;
  end if;
end;
$$;
grant execute on function public._exigir_tercero_completo(uuid) to authenticated;

create or replace function public._rol_exige_tercero_completo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- tg_argv[0] = la columna del tercero que factura en esa tabla.
  v_nuevo uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if tg_op = 'UPDATE' then
    if v_nuevo is not distinct from (to_jsonb(old) ->> tg_argv[0])::uuid then
      return new;
    end if;
  end if;
  if v_nuevo is not null then
    perform public._exigir_tercero_completo(v_nuevo);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_proveedor_tercero_completo on public.proveedores;
create trigger trg_proveedor_tercero_completo
  before insert or update of tercero_id on public.proveedores
  for each row execute function public._rol_exige_tercero_completo('tercero_id');

drop trigger if exists trg_contratista_tercero_completo on public.contratistas;
create trigger trg_contratista_tercero_completo
  before insert or update of tercero_id on public.contratistas
  for each row execute function public._rol_exige_tercero_completo('tercero_id');

drop trigger if exists trg_req_admin_item_tercero_completo on public.requisicion_admin_items;
create trigger trg_req_admin_item_tercero_completo
  before insert or update of tercero_factura_id on public.requisicion_admin_items
  for each row execute function public._rol_exige_tercero_completo('tercero_factura_id');

-- Crear (o reutilizar) el titular escrito a mano y su cuenta.
create or replace function public.crear_titular_cuenta(p_datos jsonb, p_cuenta jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tipo text := upper(btrim(coalesce(p_datos ->> 'tipo_documento', '')));
  v_numero text := regexp_replace(split_part(coalesce(p_datos ->> 'numero_documento', ''), '-', 1), '\D', '', 'g');
  v_razon text := upper(btrim(regexp_replace(coalesce(p_datos ->> 'razon_social', ''), '\s+', ' ', 'g')));
  v_pn text := nullif(upper(btrim(coalesce(p_datos ->> 'primer_nombre', ''))), '');
  v_sn text := nullif(upper(btrim(coalesce(p_datos ->> 'segundo_nombre', ''))), '');
  v_pa text := nullif(upper(btrim(coalesce(p_datos ->> 'primer_apellido', ''))), '');
  v_sa text := nullif(upper(btrim(coalesce(p_datos ->> 'segundo_apellido', ''))), '');
  v_dv text;
  v_banco uuid := nullif(p_cuenta ->> 'banco_id', '')::uuid;
  v_tipo_cuenta text := upper(btrim(coalesce(p_cuenta ->> 'tipo_cuenta', '')));
  v_num_cuenta text := regexp_replace(coalesce(p_cuenta ->> 'numero_cuenta', ''), '\D', '', 'g');
  v_cert jsonb := p_cuenta -> 'certificacion';
  v_ruta text := v_cert ->> 'ruta';
  v_mime text := v_cert ->> 'mime';
  v_id uuid;
  v_existia boolean;
  v_cuenta uuid;
  v_estado text;
  v_cuenta_nueva boolean := false;
  v_t record;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.';
  end if;
  if v_numero = '' then
    raise exception 'Escribe el número de documento del titular (solo números).';
  end if;
  if length(v_numero) > 15 then
    raise exception 'El documento no puede tener más de 15 dígitos.';
  end if;

  -- Banco y cuenta (siempre).
  if v_banco is null or not exists (select 1 from public.bancos b where b.id = v_banco and b.activo) then
    raise exception 'Escoge el banco.';
  end if;
  if v_tipo_cuenta not in ('AHORROS', 'CORRIENTE') then
    raise exception 'Escoge el tipo de cuenta.';
  end if;
  if length(v_num_cuenta) < 5 or length(v_num_cuenta) > 17 then
    raise exception 'El número de cuenta debe tener entre 5 y 17 dígitos.';
  end if;

  perform pg_advisory_xact_lock(hashtext('tercero_documento:' || v_numero));
  select t.id into v_id from public.terceros t where t.numero_documento = v_numero;
  v_existia := found;

  if not v_existia then
    if v_tipo not in ('CC', 'NIT', 'CE', 'PPT', 'PA') then
      raise exception 'Escoge el tipo de documento del titular.';
    end if;
    if v_tipo = 'NIT' then
      v_dv := public.dv_nit(v_numero)::text;
      if v_razon = '' then
        raise exception 'Escribe la razón social del titular.';
      end if;
      v_pn := null; v_sn := null; v_pa := null; v_sa := null;
    else
      if v_pn is null then
        raise exception 'Escribe el primer nombre del titular.';
      end if;
      if v_pa is null then
        raise exception 'Escribe el primer apellido del titular.';
      end if;
      v_razon := btrim(v_pn || ' ' || coalesce(v_sn, '')) || ' ' || btrim(v_pa || ' ' || coalesce(v_sa, ''));
    end if;
    if length(v_razon) > 150 then
      raise exception 'El nombre es demasiado largo (máximo 150).';
    end if;
  end if;

  if v_existia then
    select c.id, c.estado into v_cuenta, v_estado
      from public.terceros_cuentas c
     where c.tercero_id = v_id and c.banco_id = v_banco and c.tipo_cuenta = v_tipo_cuenta
       and c.numero_cuenta = v_num_cuenta
     order by (c.estado = 'ACTIVO') desc, c.creado_en
     limit 1;
    if v_estado = 'INACTIVO' then
      raise exception 'Esa cuenta está inactiva en Terceros: usa otra.';
    end if;
  end if;

  if v_cuenta is null then
    -- Cuenta nueva: certificación obligatoria.
    if jsonb_typeof(v_cert) is distinct from 'object' then
      raise exception 'Adjunta la certificación bancaria del titular.';
    end if;
    if v_ruta is null or v_ruta not like 'nuevo/' || auth.uid()::text || '/%' then
      raise exception 'La certificación bancaria no se subió bien: vuelve a adjuntarla.';
    end if;
    if coalesce(v_mime, '') not in ('application/pdf', 'image/jpeg', 'image/png') then
      raise exception 'La certificación debe ser PDF, JPG o PNG.';
    end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'terceros' and o.name = v_ruta) then
      raise exception 'No se encontró la certificación subida: vuelve a adjuntarla.';
    end if;

    if not v_existia then
      insert into public.terceros (tipo_documento, numero_documento, dv, razon_social, primer_nombre, segundo_nombre,
                                   primer_apellido, segundo_apellido, solo_titular, observaciones)
      values (v_tipo, v_numero, v_dv, v_razon, v_pn, v_sn, v_pa, v_sa, true,
              'Creado como titular de cuenta escrito a mano por '
              || coalesce((select nombre from public.perfiles where id = auth.uid()), 'un usuario')
              || ' el ' || to_char(now() at time zone 'America/Bogota', 'DD/MM/YYYY') || '.')
      returning id into v_id;
    end if;

    insert into public.terceros_cuentas (tercero_id, banco_id, tipo_cuenta, numero_cuenta, escrita_a_mano,
                                         certificacion_ruta, certificacion_nombre, certificacion_mime,
                                         certificacion_subida_en, certificacion_subida_por)
    values (v_id, v_banco, v_tipo_cuenta, v_num_cuenta, true,
            v_ruta, left(coalesce(nullif(btrim(v_cert ->> 'nombre'), ''), 'certificacion'), 200), v_mime,
            now(), auth.uid())
    returning id, estado into v_cuenta, v_estado;
    v_cuenta_nueva := true;
  end if;

  select t.razon_social, t.tipo_documento, t.numero_documento, t.dv, t.solo_titular into v_t
    from public.terceros t where t.id = v_id;
  return jsonb_build_object(
    'tercero_id', v_id, 'razon_social', v_t.razon_social, 'tipo_documento', v_t.tipo_documento,
    'numero_documento', v_t.numero_documento, 'dv', v_t.dv, 'solo_titular', v_t.solo_titular,
    'tercero_existia', v_existia, 'cuenta_nueva', v_cuenta_nueva,
    'cuenta_id', v_cuenta, 'banco', (select b.nombre from public.bancos b where b.id = v_banco),
    'tipo_cuenta', v_tipo_cuenta,
    'numero_enmascarado', repeat('•', greatest(length(v_num_cuenta) - 4, 0)) || right(v_num_cuenta, 4),
    'verificada', v_estado = 'ACTIVO');
exception
  when unique_violation then
    raise exception 'Ya existe un tercero con el documento %: búscalo en Terceros.', v_numero;
end;
$$;
grant execute on function public.crear_titular_cuenta(jsonb, jsonb) to authenticated;

-- Pagos: no pasan a liquidar con una cuenta escrita a mano sin verificar.
select pg_temp._parche('public.enviar_pagos_a_liquidar(uuid[])'::regprocedure,
  $a$         and (g.cuenta_tercero_id is not null or public.pago_es_pse(g))
$a$,
  $b$         and (g.cuenta_tercero_id is not null or public.pago_es_pse(g))
         -- Titular escrito a mano: hasta que Financiera verifique la cuenta (20270101010800).
         and (g.cuenta_tercero_id is null
              or g.cuenta_tercero_id not in (select c.id from public.terceros_cuentas c
                                              where c.escrita_a_mano and c.estado <> 'ACTIVO'))
$b$);

select pg_temp._parche('public.enviar_pagos_a_liquidar_detalle(uuid[])'::regprocedure,
  $a$  v_n integer;
begin$a$,
  $b$  v_n integer;
  v_sin_verificar integer;
begin$b$);

select pg_temp._parche('public.enviar_pagos_a_liquidar_detalle(uuid[])'::regprocedure,
  $a$  v_n := public.enviar_pagos_a_liquidar(p_ids);
  return jsonb_build_object('enviados', v_n, 'sin_cuenta', v_sin_cuenta, 'sin_soporte', v_sin_soporte, 'sin_rut', v_sin_rut);$a$,
  $b$  select count(*) into v_sin_verificar
    from public.pagos g
    join public.terceros_cuentas c on c.id = g.cuenta_tercero_id and c.escrita_a_mano and c.estado <> 'ACTIVO'
   where g.id = any (coalesce(p_ids, '{}'))
     and g.estado = 'aprobado' and g.liquidacion_estado is null and g.semana is not null
     and (public.tiene_pestana(auth.uid(), 'ayf.aprobacion_pagos')
          or g.consolidado_id in (select public._consolidados_visibles(auth.uid())));
  v_n := public.enviar_pagos_a_liquidar(p_ids);
  return jsonb_build_object('enviados', v_n, 'sin_cuenta', v_sin_cuenta, 'sin_soporte', v_sin_soporte, 'sin_rut', v_sin_rut,
                            'sin_verificar', v_sin_verificar);$b$);

select pg_temp._parche('public._pago_novedad(uuid)'::regprocedure,
  $a$then 'La cuenta bancaria del tercero está pendiente de verificar.'$a$,
  $b$then case when c.escrita_a_mano
        then 'Titular escrito a mano: Financiera debe verificar la cuenta contra la certificación bancaria (Terceros › Cuentas por verificar) antes de enviarlo a liquidar.'
        else 'La cuenta bancaria del tercero está pendiente de verificar.' end$b$);

-- Cuentas por verificar: se marca la escrita a mano (y si el tercero es "Solo titular").
select pg_temp._parche('public.cuentas_por_verificar()'::regprocedure,
  $a$                 'creado_en', c.creado_en, 'creado_por', p.nombre,
$a$,
  $b$                 'creado_en', c.creado_en, 'creado_por', p.nombre,
                 'escrita_a_mano', c.escrita_a_mano, 'solo_titular', t.solo_titular,
$b$);

commit;
