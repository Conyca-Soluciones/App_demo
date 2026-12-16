-- Reversa de 20270101010900_alquiler_soat_opcional.sql: el alquiler vuelve a exigir
-- SOAT y revisión técnico-mecánica (y lib/contratos.ts también hay que devolverlo).
begin;

create or replace function public.documentos_tipo_contrato(p_tipo text, out obligatorios text[], out permitidos text[])
returns record
language sql
immutable
set search_path to 'public'
as $function$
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
$function$;

commit;
