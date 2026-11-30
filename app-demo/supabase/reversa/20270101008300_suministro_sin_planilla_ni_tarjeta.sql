-- Reversa de 20270101008300_suministro_sin_planilla_ni_tarjeta.sql: el contrato
-- de suministro e instalación vuelve a exigir planilla de seguridad social y
-- tarjeta profesional. Revertir también lib/contratos.ts.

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
    ('suministro_instalacion', array['planilla_seguridad_social', 'tarjeta_profesional'], array['certificado_alturas'])
  ) as t(tipo, o, s)
  where t.tipo = p_tipo
$$;
