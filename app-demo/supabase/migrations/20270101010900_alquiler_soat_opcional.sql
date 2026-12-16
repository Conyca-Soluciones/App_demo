-- Alquiler de vehículo o maquinaria: SOAT y revisión técnico-mecánica opcionales
-- (decisión de la usuaria, 2026-12-10: la maquinaria no siempre los tiene). Siguen
-- obligatorias la tarjeta de propiedad y la licencia de conducción. Cambiar a la vez
-- TIPOS_CONTRATO en lib/contratos.ts. Reversa en supabase/reversa/.

begin;
set local lock_timeout = '10s';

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
    ('alquiler_vehiculo', array['tarjeta_propiedad', 'licencia_conduccion'], array['revision_tecnicomecanica', 'soat']),
    ('prestacion_servicios', array['certificado_eps', 'cotizacion'], array['tarjeta_profesional']),
    ('suministro_instalacion', array[]::text[], array['planilla_seguridad_social', 'certificado_alturas', 'tarjeta_profesional'])
  ) as t(tipo, o, s)
  where t.tipo = p_tipo
$function$;

commit;
