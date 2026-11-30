-- Contrato de suministro e instalación: la planilla de seguridad social y la
-- tarjeta profesional pasan a "si aplica" (opcionales). Decisión del usuario,
-- 2026-11-30. Los demás tipos no cambian. Misma tabla que TIPOS_CONTRATO en
-- lib/contratos.ts. Reversa en supabase/reversa/.

create or replace function public.documentos_tipo_contrato(p_tipo text, out obligatorios text[], out permitidos text[])
language sql
immutable
set search_path = public
as $$
  select o, o || s
  from (values
    ('mano_obra', array['planilla_seguridad_social'], array['certificado_alturas', 'certificado_competencia_laboral']),
    ('obra', array['cronograma_actividades', 'cotizacion_aprobada'], array['polizas', 'relacion_personal']),
    ('arrendamiento', array['certificado_tradicion_libertad'], array['autorizacion_propietario']),
    ('alquiler_vehiculo', array['tarjeta_propiedad', 'revision_tecnicomecanica', 'soat', 'licencia_conduccion'], array[]::text[]),
    ('prestacion_servicios', array['certificado_eps', 'cotizacion'], array['tarjeta_profesional']),
    ('suministro_instalacion', array[]::text[], array['planilla_seguridad_social', 'certificado_alturas', 'tarjeta_profesional'])
  ) as t(tipo, o, s)
  where t.tipo = p_tipo
$$;
