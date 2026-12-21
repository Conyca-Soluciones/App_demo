-- Verifica en Supabase (SQL Editor) cuáles migraciones recientes ya están aplicadas.
-- No modifica nada: solo consulta. Cada fila dice si el objeto que crea (o quita)
-- esa migración existe en la base. `aplicada = true` en todas = no falta ninguna.
--
-- Las migraciones se ejecutan a mano (no hay registro en una tabla), por eso la
-- verificación mira los objetos: tablas, columnas, funciones y triggers.

select * from (
  select '20261004050000_logo_empresas' as migracion,
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'empresas' and column_name = 'logo_url') as aplicada
  union all
  select '20261006050000_registro_requisiciones_tab (necesita algún rol con la pestaña Elaboración de requisiciones)',
         exists (select 1 from public.rol_permisos where permiso = 'tab.tecnico.registro_pedidos')
  union all
  select '20261006150000_cancelar_pedido_solo_propio',
         exists (select 1 from pg_proc where proname = 'cancelar_pedido'
                 and pg_get_functiondef(oid) like '%solicitado_por is distinct from auth.uid()%')
  union all
  select '20261007000000_notificaciones_aprobacion_rechazo',
         exists (select 1 from pg_proc where proname = 'notificar_una')
         and exists (select 1 from pg_trigger where tgname = 'trg_notificar_resolucion_oc')
  union all
  select '20261007100000_quitar_notificaciones_duplicadas (los triggers viejos ya no deben existir)',
         not exists (select 1 from pg_trigger
                     where tgname in ('trg_notificar_pedido_rechazado', 'trg_notificar_pedido_rechazado_tecnico',
                                      'trg_notificar_orden_compra_rechazada'))
  union all
  select '20261008000000_requisiciones',
         exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'requisiciones')
         and exists (select 1 from information_schema.views where table_schema = 'public' and table_name = 'requisiciones_vista')
         and exists (select 1 from pg_proc where proname = 'crear_requisicion')
         and exists (select 1 from pg_proc where proname = 'resolver_requisicion')
         and exists (select 1 from pg_proc where proname = 'modificar_requisicion')
  union all
  select '20261009000000_quitar_enviada (marcar_orden_enviada ya no debe existir)',
         not exists (select 1 from pg_proc where proname = 'marcar_orden_enviada')
  union all
  select '20261010000000_entradas_por_orden',
         exists (select 1 from pg_proc where proname = 'entradas_por_orden')
  union all
  select '20261010100000_rendimiento_requisiciones (de Sofia)',
         exists (select 1 from pg_proc where proname = 'insumos_presupuesto_por_ids')
  union all
  select '20261011000000_revision_requisiciones (candado de cupo + comprado_pedidos con RLS)',
         exists (select 1 from pg_proc where proname = 'crear_requisicion'
                 and pg_get_functiondef(oid) like '%pg_advisory_xact_lock%')
         and exists (select 1 from pg_proc where proname = 'comprado_pedidos' and prosecdef = false)
  union all
  select '20261012000000_listar_ordenes_entradas',
         exists (select 1 from pg_proc where proname = 'listar_ordenes_entradas')
  union all
  select '20261015000000_minuta_contratos',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'contratos' and column_name = 'minuta_datos')
  union all
  select '20261016000001_solicitud_valor_mensual',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'contratos' and column_name = 'valor_mensual')
  union all
  select '20261017000001_acceso_proyecto_funciones',
         exists (select 1 from pg_proc where proname = '_resumen_ejecucion_proyecto')
         and exists (select 1 from pg_proc where proname = '_registrar_salida_almacen')
  union all
  select '20261024000000_requisiciones_y_almacen_por_proyecto (aplicar junto con el deploy)',
         exists (select 1 from pg_proc where proname = 'rechazar_pedido_compras')
         and exists (select 1 from pg_proc where proname = '_inventario_proyecto')
  union all
  select '20261025000000_unidades_presentacion',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'item_apu' and column_name = 'factor_unidad')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'maestro_insumos' and column_name = 'contenido')
  union all
  select '20261026000000_unidades_compras',
         exists (select 1 from pg_trigger where tgname = 'trg_pedido_unidad_desde_apu')
  union all
  select '20261023000000_ayf_rls_initplan',
         exists (select 1 from pg_policies where tablename = 'terceros' and policyname = 'terceros_update'
                 and qual like '%( SELECT auth.uid() AS uid)%')
  union all
  select '20261027000000_redondeo_valor_total',
         exists (select 1 from pg_proc where proname = 'recalcular_valor_apus'
                 and pg_get_functiondef(oid) like '%round(t.total * pi.cantidad, 2)%')
  union all
  select '20261028000000_contratos_rls_initplan',
         exists (select 1 from pg_policies where tablename = 'contratistas' and policyname = 'contratistas_select'
                 and qual like '%( SELECT auth.uid() AS uid)%')
  union all
  select '20261028100000_pg_trgm_esquema_extensions (y las búsquedas con extensions en el search_path)',
         exists (select 1 from pg_extension e join pg_namespace n on n.oid = e.extnamespace
                 where e.extname = 'pg_trgm' and n.nspname = 'extensions')
         and exists (select 1 from pg_proc where proname = 'buscar_insumos_candidatos_lote'
                     and array_to_string(proconfig, ',') like '%extensions%')
  union all
  select '20261101000000_volumen_inventario_y_solicitudes',
         exists (select 1 from pg_proc where proname = 'inventario_proyecto_completo')
         and exists (select 1 from pg_proc where proname = 'borrar_solicitud_resuelta')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'apu_import_revision' and column_name = 'motivo_rechazo')
  union all
  select '20261102000000_pagos_programados_cron',
         exists (select 1 from pg_proc where proname = '_liberar_pagos_programados')
         and exists (select 1 from pg_extension where extname = 'pg_cron')
  union all
  select '20261103000000_import_presupuesto_abandonado',
         exists (select 1 from pg_proc where proname = 'descartar_import_abandonado')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'presupuesto_versiones' and column_name = 'import_latido_at')
  union all
  select '20261104000000_salidas_registradas',
         exists (select 1 from pg_proc where proname = 'listar_salidas_registradas')
  union all
  select '20261105000000_saldo_programado_inmediato',
         exists (select 1 from pg_trigger where tgname = 'trg_pago_programado_vencido')
  union all
  select '20261106000000_import_abandonado_plazo',
         exists (select 1 from pg_proc where proname = 'descartar_import_abandonado'
                 and prosrc like '%2 minutes%')
  union all
  select '20261107000000_seguridad_apu',
         exists (select 1 from pg_policies where tablename = 'item_apu' and policyname = 'item_apu_insert')
         and not exists (select 1 from pg_policies where tablename = 'apu'
                         and policyname = 'autenticados leen y modifican apu')
  union all
  select '20261108000000_buscar_insumos_presupuesto_rapido',
         exists (select 1 from pg_proc where proname = 'buscar_insumos_presupuesto'
                 and prosrc like '%offset 0%')
  union all
  select '20261108100000_estado_requisiciones_guardado',
         exists (select 1 from pg_trigger where tgname = 'estado_req_pedidos_upd')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'requisiciones' and column_name = 'estado_compra')
  union all
  select '20261109000000_datos_minuta_solicitud',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'contratos' and column_name = 'datos_tipo')
         and exists (select 1 from pg_proc where proname = 'crear_contratista' and prosrc like '%cedula_expedida_en%')
         and exists (select 1 from pg_proc where proname = '_guardar_solicitud_contrato' and prosrc like '%domicilio_departamento%')
  union all
  select '20261109100000_editar_contratista',
         exists (select 1 from pg_proc where proname = 'editar_contratista')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'contratistas' and column_name = 'updated_by')
  union all
  select '20261110000000_actas_contratos',
         exists (select 1 from pg_proc where proname = 'crear_acta')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'contratos' and column_name = 'numero_contrato')
  union all
  select '20261110100000_aprobacion_actas',
         -- (crear_acta se reescribió después: se mira lo que esta migración crea)
         exists (select 1 from pg_proc where proname = '_consumido_actas_contrato')
         and exists (select 1 from pg_proc where proname = 'listar_actas_aprobacion')
  union all
  select '20261110200000_editar_actas_avisos',
         -- (el aviso pasó de resolver_acta a _aprobar_acta en 20261112100000)
         exists (select 1 from pg_proc where proname = 'editar_acta')
         and exists (select 1 from pg_proc where proname in ('resolver_acta', '_aprobar_acta')
                     and prosrc like '%acta_aprobada%')
  union all
  select '20261110300000_editar_acta_solo_creador',
         exists (select 1 from pg_proc where proname = 'editar_acta' and prosrc like '%Solo quien hizo el acta%')
  union all
  select '20261111000000_aprobacion_minutas',
         exists (select 1 from pg_proc where proname = 'resolver_minuta_contrato')
         -- (la regla de minuta aprobada vive ahora en contrato_para_acta)
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'contratos' and column_name = 'minuta_estado')
         and exists (select 1 from roles where clave = 'subgerencia')
  union all
  select '20261111100000_preaprobar_y_enviar_minuta',
         exists (select 1 from pg_proc where proname = 'preaprobar_y_enviar_minuta')
  union all
  select '20261112000000_actas_sobre_contrato',
         exists (select 1 from pg_proc where proname = 'contrato_para_acta')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'pagos' and column_name = 'acta_id')
  union all
  select '20261112100000_actas_aprobacion_por_pago',
         exists (select 1 from pg_trigger where tgname = 'trg_acta_sigue_pago')
  union all
  select '20261112200000_historial_actas_otra_vez',
         position('''acta''' in pg_get_functiondef('public.historial_entidad(text,uuid)'::regprocedure)) > 0
         and position('o.id <> v.id' in pg_get_functiondef('public.detalle_acta(uuid)'::regprocedure)) = 0
  union all
  select '20261112300000_acta_exige_factura',
         position('exige.' in pg_get_functiondef('public._pago_de_acta(uuid)'::regprocedure)) > 0
  union all
  select '20261112400000_rendimiento_rls_actas',
         exists (select 1 from pg_policies where tablename = 'actas' and policyname = 'actas_select'
                 and qual like '%proyectos_visibles%' and qual not like '%puede_ver_actas%')
  union all
  select '20261112000000_control_proyecto',
         exists (select 1 from pg_proc where proname = 'control_proyecto')
  union all
  select '20261112100000_visualizacion_ver_contratos',
         exists (select 1 from pg_policies where policyname = 'contratos_select' and qual like '%admin.visualizacion%')
  union all
  select '20261113000000_contratos_generales',
         exists (select 1 from pg_proc where proname = 'crear_contrato_general')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'contratos' and column_name = 'clase')
  union all
  select '20261113100000_contratos_generales_tipo',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'contratos' and column_name = 'tipo_detalle')
  union all
  select '20261114000000_presupuesto_con_iva',
         exists (select 1 from pg_proc where proname = 'precios_presupuesto_insumos')
  union all
  select '20261114100000_maestro_iva_doble',
         exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'maestro_insumos_respaldo_iva_20261015')
  union all
  select '20261114200000_borrar_insumos_iva_dudoso',
         exists (select 1 from information_schema.tables
                 where table_schema = 'public' and table_name = 'respaldo_borrado_20261015')
  union all
  select '20261115000000_vr_neto_automatico',
         exists (select 1 from pg_trigger where tgname = 'maestro_insumos_vr_neto')
  union all
  select '20261115100000_seguridad_documentos_y_datos_bancarios',
         exists (select 1 from pg_proc where proname = 'datos_bancarios_contratistas')
         and exists (select 1 from pg_policies where policyname = 'contrato_documentos_select'
                     and qual like '%contratos.aprobar_minutas%')
  union all
  select '20261115200000_columnas_bancarias',
         not has_column_privilege('authenticated', 'public.contratistas', 'numero_cuenta', 'select')
  union all
  select '20261115300000_control_proyecto_excedentes',
         position('exc_lineas' in pg_get_functiondef('public.control_proyecto(uuid)'::regprocedure)) > 0
  union all
  select '20261116000000_insumo_rechazado_y_resolicitar_pago',
         exists (select 1 from pg_trigger where tgname = 'trg_notificar_insumo_rechazado')
         and exists (select 1 from pg_proc where proname = 'resolicitar_pago')
         and exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'solicitudes_insumos' and column_name = 'cantidad')
  union all
  select '20261117000000_enviar_insumos_sin_sugerencias',
         exists (select 1 from pg_proc where proname = 'enviar_insumos_sin_sugerencias')
  union all
  select '20261117100000_recuperar_insumos_borrados',
         exists (select 1 from public.maestro_insumos where usuario_modificacion = 'recuperado 2026-10-18')
  union all
  select '20261118000000_perfiles_nombre_y_rol_visibles',
         exists (select 1 from pg_policies where tablename = 'perfiles' and policyname = 'perfiles_select_nombre_rol')
         and not has_column_privilege('authenticated', 'public.perfiles', 'email', 'select')
         and exists (select 1 from pg_policies where tablename = 'roles' and policyname = 'roles_select_autenticados')
  union all
  select '20261118100000_historial_pagos_terceros_proveedores',
         exists (select 1 from pg_trigger where tgname = 'trg_historial_pago')
         and exists (select 1 from pg_trigger where tgname = 'trg_historial_proveedor')
         and position('usuario_rol' in pg_get_functiondef('public.historial_entidad(text,uuid)'::regprocedure)) > 0
  union all
  select '20261118200000_historial_completo_y_auditoria',
         exists (select 1 from pg_proc where proname = 'listar_auditoria')
         and exists (select 1 from pg_trigger where tgname = 'trg_historial_contratista')
         and exists (select 1 from pg_trigger where tgname = 'trg_historial_usuario')
         and position('''contratista''' in pg_get_functiondef('public.historial_entidad(text,uuid)'::regprocedure)) > 0
  union all
  select '20261118300000_proveedores_lectura_minima',
         exists (select 1 from pg_policies where tablename = 'proveedores' and policyname = 'proveedores_select_de_ordenes')
         and not has_table_privilege('anon', 'public.proveedores', 'select')
  union all
  select '20261118400000_rls_minima_compras_almacen',
         exists (select 1 from pg_policies where tablename = 'ordenes_compra' and policyname = 'ordenes_compra_select_de_pagos')
  union all
  select '20261118410000_rls_minima_presupuestos_apu',
         exists (select 1 from pg_policies where tablename = 'presupuesto_items' and policyname = 'presupuesto_items_select_de_contratos')
         and not exists (select 1 from pg_policies where tablename = 'maestro_insumos' and policyname = 'autenticados leen y crean insumos')
  union all
  select '20261118420000_rls_minima_ayf_empresas',
         exists (select 1 from pg_policies where tablename = 'empresas_cuentas_bancarias'
                 and policyname = 'empresas_cuentas_bancarias_select' and qual like '%es_admin%')
  union all
  select '20261118430000_tablas_sin_anon',
         not has_table_privilege('anon', 'public.pagos', 'select')
  union all
  select '20261118500000_permisos_por_proyecto',
         not exists (select 1 from pg_policies where tablename = 'proyectos' and policyname = 'proyectos_select_compras')
         and exists (select 1 from pg_proc where proname = '_crear_orden_compra_sin_proyecto')
         and exists (select 1 from pg_proc where proname = '_exigir_proyecto')
  union all
  select '20261118600000_item_apu_por_proyecto_para_requisiciones',
         exists (select 1 from pg_policies where tablename = 'item_apu' and policyname = 'item_apu_select_de_requisiciones')
  union all
  select '20261118700000_contratistas_a_terceros',
         exists (select 1 from pg_trigger where tgname = 'trg_contratista_a_tercero')
         and exists (select 1 from pg_proc where proname = 'guardar_banco')
         and exists (select 1 from pg_policies where policyname = 'contratistas_certificacion_verificar')
  union all
  select '20261202000000_soportes_oc_actas_entradas',
         to_regclass('public.orden_compra_soportes') is not null
         and to_regclass('public.entrada_soportes') is not null
         and exists (select 1 from pg_proc where proname = 'crear_orden_compra_con_soporte')
         and not has_function_privilege('authenticated', 'public.crear_orden_compra(uuid,uuid,text,date,text,text,text,text,text,text,jsonb,numeric,text,date)', 'execute')
         and position('cuenta_cobro' in pg_get_functiondef('public._pago_de_acta(uuid)'::regprocedure)) > 0
  union all
  select '20261127000000_mis_pendientes',
         exists (select 1 from pg_proc where proname = 'mis_pendientes')
         and exists (select 1 from pg_proc where proname = 'contar_mis_pendientes')
         and not has_function_privilege('authenticated', 'public._pendientes_de(uuid)', 'execute')
  union all
  select '20261126000000_avance_anterior_actas_sin_porcentaje',
         position('coalesce(a.porcentaje_avance' in pg_get_functiondef('public.contrato_para_acta(uuid,uuid)'::regprocedure)) > 0
         and position('coalesce(o.porcentaje_avance' in pg_get_functiondef('public.detalle_acta(uuid)'::regprocedure)) > 0
  union all
  select '20261118000000_solicitud_mano_obra_plantilla_04',
         position('in (''obra'', ''mano_obra'')' in pg_get_functiondef(
           'public._guardar_solicitud_contrato(uuid,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)'::regprocedure)) > 0
  union all
  select '20261119000000_otrosis',
         to_regclass('public.otrosis') is not null
         and exists (select 1 from pg_proc where proname = 'resolver_otrosi')
         and exists (select 1 from public.rol_permisos where permiso = 'tab.contratos.aprobar_otrosi')
  union all
  select '20261120000000_ver_contrato_otrosi',
         exists (select 1 from pg_proc where proname = 'contrato_para_ver_otrosi')
  union all
  select '20261121000000_otrosis_en_contrato',
         exists (select 1 from pg_proc where proname = 'otrosis_de_contrato')
         and exists (select 1 from pg_proc where proname = 'otrosis_aprobados')
  union all
  select '20261122000000_historial_otrosis_en_contrato',
         exists (select 1 from pg_proc where proname = 'historial_otrosis_de_contrato')
  union all
  select '20261123000000_otrosi_prorroga_y_valor',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'otrosis' and column_name = 'nueva_fecha_fin')
         and exists (select 1 from pg_proc where proname = '_validar_prorroga_otrosi')
         and exists (select 1 from pg_proc where proname = '_valor_contrato')
  union all
  select '20261124000000_tope_mano_obra_y_actividades_otrosi',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'otrosis' and column_name = 'actividades')
         and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contrato_anexo_items' and column_name = 'otrosi_id')
         and exists (select 1 from pg_proc where proname = 'actividades_para_otrosi')
  union all
  select '20261125000000_control_proyecto_valor_vigente',
         exists (select 1 from pg_proc where proname = 'control_proyecto'
                  and pg_get_functiondef(oid) like '%_valor_contrato(c.id)%')
  union all
  select '20261126000000_polizas',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratos' and column_name = 'poliza_estado')
         and exists (select 1 from pg_proc where proname = 'resolver_poliza')
         and exists (select 1 from pg_trigger where tgname = 'trg_poliza_al_aprobar_minuta')
         and exists (select 1 from pg_proc where proname = 'contrato_para_acta'
                  and pg_get_functiondef(oid) like '%poliza_estado%')
  union all
  select '20261127000000_acta_poliza',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contrato_polizas' and column_name = 'acta_datos')
         and exists (select 1 from pg_proc where proname = 'guardar_acta_poliza')
  union all
  select '20261128000000_contrato_para_acta_poliza_y_avance',
         position('poliza_estado' in pg_get_functiondef('public.contrato_para_acta(uuid,uuid)'::regprocedure)) > 0
         and position('coalesce(a.porcentaje_avance' in pg_get_functiondef('public.contrato_para_acta(uuid,uuid)'::regprocedure)) > 0
  union all
  select '20261129000000_firmas',
         to_regclass('public.firmas_usuario') is not null
         and to_regclass('public.documentos_firmados') is not null
         and exists (select 1 from pg_trigger where tgname = 'trg_firmar_poliza_aprobada')
         and exists (select 1 from pg_proc where proname = 'subir_acta_firmada_contratista')
         and exists (select 1 from storage.buckets where id = 'documentos_firmados')
  union all
  select '20261130000000_pendientes_firma_y_polizas',
         exists (select 1 from pg_proc where proname = '_pendientes_de'
                  and pg_get_functiondef(oid) like '%mi_firma%' and pg_get_functiondef(oid) like '%poliza_por_revisar%')
  union all
  select '20261130100000_firmas_ordenes_compra',
         exists (select 1 from pg_trigger where tgname = 'trg_firmar_oc_aprobada')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and pg_get_functiondef(oid) like '%or public.tiene_accion(p_uid, ''aprobar_oc'')%')
  union all
  select '20261201000000_representantes_legales',
         to_regclass('public.empresa_representantes') is not null
         and exists (select 1 from pg_trigger where tgname = 'trg_firmar_representante_contrato')
         and exists (select 1 from pg_proc where proname = 'guardar_firma_representante')
  union all
  select '20261202000000_requisiciones_administrativas',
         to_regclass('public.requisiciones_admin') is not null
         and exists (select 1 from pg_proc where proname = 'listar_requisiciones_admin')
         and exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'pagos' and column_name = 'requisicion_admin_item_id')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and pg_get_functiondef(oid) like '%req_admin_por_aprobar%')
  union all
  select '20261203000000_requisiciones_admin_aprobacion_conjunta',
         exists (select 1 from pg_proc where proname = 'aprobar_requisicion_admin')
         and exists (select 1 from pg_proc where proname = 'lote_requisicion_admin')
         and not exists (select 1 from pg_proc where proname = 'resolver_requisicion_admin')
         and position('requisicion_admin_id is not null' in pg_get_functiondef('public.aprobar_pago(uuid)'::regprocedure)) > 0
  union all
  select '20261204000000_oc_se_aprueba_en_pagos',
         exists (select 1 from pg_trigger where tgname = 'trg_oc_sigue_pago')
         and position('A&F' in pg_get_functiondef('public.aprobar_orden_compra(uuid)'::regprocedure)) > 0
         and not exists (select 1 from public.rol_permisos where permiso in ('accion.aprobar_oc', 'tab.compras.aprobar_oc'))
  union all
  select '20261205000000_remisiones_entradas_visibles',
         exists (select 1 from pg_policy where polname = 'entradas_almacen_select')
  union all
  select '20261206000000_cuenta_cambiada_en_pagos',
         exists (select 1 from pg_trigger where tgname = 'trg_cuenta_tercero_sigue_pagos')
         and exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'pagos' and column_name = 'cuenta_modificada')
  union all
  select '20261207000000_apu_por_proyecto',
         exists (select 1 from pg_proc where proname = '_apus_de_proyectos_ajenos')
         and exists (select 1 from pg_policy where polname = 'item_apu_update'
                      and pg_get_expr(polqual, polrelid) like '%_apus_de_proyectos_ajenos%')
  union all
  select '20261208000000_poliza_segun_solicitud',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratos' and column_name = 'requiere_poliza')
         and position('no_aplica' in pg_get_functiondef('public._guardar_acta(uuid,uuid,jsonb)'::regprocedure)) > 0
  union all
  select '20261209000000_requisicion_exige_pestana',
         position('tecnico.pedidos' in pg_get_functiondef('public.crear_requisicion(jsonb,date,boolean,text,text)'::regprocedure)) > 0
  union all
  select '20261209100000_contratos_sin_poliza_existentes',
         not exists (select 1 from public.contratos
                      where numero_contrato in ('CJ-10-2026', 'CJ-1-2026') and poliza_estado in ('pendiente', 'recibida'))
  union all
  -- 20261203000000/20261203100000/20261204000000 (liquidación de pagos) los
  -- deshace 20261205000000: cuentan como aplicadas si ya se quitaron.
  select '20261205000000_quitar_liquidacion_pagos',
         exists (select 1 from information_schema.tables
                  where table_schema = 'public' and table_name = 'respaldo_liquidacion_20261022')
         and not exists (select 1 from pg_proc where proname = 'liquidar_pago')
  union all
  select '20261210000000_consolidados_separados',
         exists (select 1 from pg_proc where proname = '_consolidados_visibles')
         and not exists (select 1 from public.rol_permisos where permiso = 'tab.ayf.consolidado')
  union all
  select '20261211000000_roles_contabilidad',
         exists (select 1 from public.roles where clave = 'contabilidad_bogota')
         and exists (select 1 from public.roles where clave = 'contabilidad_barranquilla')
  union all
  select '20261212000000_consolidado_gerencia',
         exists (select 1 from pg_proc where proname = 'opciones_consolidado_gerencia')
         and exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'requisicion_admin_items' and column_name = 'soporte_ruta')
         and exists (select 1 from storage.buckets where id = 'requisiciones_admin')
  union all
  select '20261213000000_soporte_req_admin_obligatorio',
         exists (select 1 from pg_proc where proname = '_validar_soporte_req_admin'
                    and prosrc like '%adjunta el soporte%')
  union all
  select '20261214000000_titular_cuenta_pagos',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'pagos' and column_name = 'titular_tercero_id')
         and exists (select 1 from pg_proc where proname = 'crear_orden_compra_con_soporte'
                        and pg_get_function_identity_arguments(oid) like '%p_titular%')
         and exists (select 1 from pg_proc where proname = 'crear_acta' and prosrc like '%_fijar_titular_acta%')
  union all
  select '20261215000000_liquidacion_consolidado',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'pagos' and column_name = 'liquidacion_estado')
         and exists (select 1 from pg_proc where proname = 'liquidar_pagos_lote')
         and exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'pago_comentarios')
  union all
  select '20261216000000_consolidado_nombre',
         exists (select 1 from public.consolidados where clave = 'bogota' and nombre = 'Consolidado')
  union all
  select '20261217000000_dispersores',
         exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'dispersion_pagos')
         and exists (select 1 from pg_proc where proname = 'registrar_dispersiones')
         and exists (select 1 from storage.buckets where id = 'dispersores')
         and exists (select 1 from pg_trigger where tgname = 'trg_pago_cuenta_sin_confirmar')
  union all
  select '20261218000000_consolidado_dispersados',
         exists (select 1 from pg_proc where proname = 'conteo_etapas_consolidado' and prosrc like '%''dispersado''%'
                    and pg_get_function_identity_arguments(oid) like '%p_creado_desde%')
  union all
  select '20261217000000_oc_no_cancelar_con_pago_aprobado',
         exists (select 1 from pg_proc where proname = '_cancelar_orden_compra_sin_proyecto'
                    and prosrc like '%ya fue aprobado en Aprobación de pagos%')
  union all
  select '20261218000000_salida_quien_retira_obligatorio',
         exists (select 1 from pg_proc where proname = 'registrar_salida_almacen'
                    and prosrc like '%quién retira%')
         and exists (select 1 from pg_proc where proname = 'editar_salida_almacen'
                        and prosrc like '%quién retira%')
  union all
  select '20261219000000_oc_metodo_pago_pse',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'ordenes_compra' and column_name = 'metodo_pago')
         and exists (select 1 from pg_proc where proname = 'crear_orden_compra_con_soporte'
                        and pg_get_function_identity_arguments(oid) like '%p_pago%')
         and exists (select 1 from pg_proc where proname = '_pago_novedad' and prosrc like '%oc.metodo_pago%')
  union all
  select '20261220000000_contrato_metodo_pago_pse',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratos' and column_name = 'metodo_pago')
         and exists (select 1 from pg_proc where proname = 'crear_solicitud_contrato' and prosrc like '%_fijar_pago_contrato%')
         and exists (select 1 from pg_proc where proname = '_pago_de_acta' and prosrc like '%c.metodo_pago%')
  union all
  select '20261221000000_terceros_crear_para_todos',
         exists (select 1 from pg_proc where proname = 'crear_tercero')
         and exists (select 1 from pg_proc where proname = 'tercero_por_documento')
  union all
  select '20261222000000_contratistas_tercero',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratistas' and column_name = 'tercero_id')
         and not exists (select 1 from information_schema.columns
                          where table_schema = 'public' and table_name = 'contratistas' and column_name = 'banco')
  union all
  select '20261223000000_proveedores_tercero',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'proveedores' and column_name = 'tercero_id')
         and to_regclass('public.informacion_bancaria') is null
  union all
  select '20261224000000_contrato_pse_titular',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratos' and column_name = 'pse_titular_nombre')
  union all
  select '20261225000000_actas_generales',
         exists (select 1 from pg_proc where proname = 'buscar_contratos_para_acta'
                    and pg_get_function_identity_arguments(oid) like '%p_clase%')
         and exists (select 1 from pg_proc where proname = 'puede_ver_actas' and prosrc like '%actas_generales%')
  union all
  select '20261226000000_redispersar_y_estados_pago',
         exists (select 1 from pg_proc where proname = 'redispersar_pagos')
         and exists (select 1 from pg_trigger where tgname = 'trg_pago_dispersado_fijo')
         and exists (select 1 from pg_constraint where conname = 'pagos_dispersado_liquidado')
         and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%en_dispersion%')
  union all
  select '20261227000000_seguridad_y_pendientes_liquidacion',
         not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                      and has_function_privilege('anon', oid, 'execute'))
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%pago_por_liquidar%')
  union all
  select '20261226000000_requisiciones_extraordinarias',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'requisiciones' and column_name = 'extraordinaria')
         and exists (select 1 from pg_proc where proname = 'listar_requisiciones_extraordinarias')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%req_extra_por_aprobar%')
  union all
  select '20261227000000_extraordinarias_descuentan_cupo',
         exists (select 1 from pg_proc where proname = '_comprometido_insumo_item' and prosrc not like '%extraordinaria%')
  union all
  select '20261228000000_requisicion_items_version_vigente',
         exists (select 1 from pg_proc where proname = 'crear_requisicion' and prosrc like '%versión vigente%')
  union all
  select '20261228100000_otrosi_bajar_cantidades',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contrato_anexo_items' and column_name = 'cantidad_reducida')
         and exists (select 1 from pg_proc where proname = '_normalizar_actividades_otrosi' and prosrc like '%reduccion%')
         and exists (select 1 from pg_proc where proname = '_guardar_acta' and prosrc like '%cantidad_reducida%')
  union all
  select '20261228200000_firmas_otrosi',
         exists (select 1 from pg_trigger where tgname = 'trg_firmar_representante_otrosi')
         and exists (select 1 from pg_proc where proname = 'verificar_documento' and prosrc like '%otrosi%')
  union all
  select '20261228300000_crear_nueva_version',
         exists (select 1 from pg_proc where proname = 'crear_nueva_version')
  union all
  select '20261228400000_oc_tipo_pago',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'ordenes_compra' and column_name = 'tipo_pago')
         and exists (select 1 from pg_proc where proname = 'crear_orden_compra_con_soporte'
                      and prosrc like '%_fijar_tipo_pago_orden%')
         and (select count(*) from pg_proc where proname = 'crear_orden_compra_con_soporte') = 1
  union all
  select '20261229000000_credito_en_espera',
         exists (select 1 from pg_trigger where tgname = 'trg_pago_credito_en_espera')
         and exists (select 1 from pg_proc where proname = '_liberar_pagos_programados' and prosrc like '%_liberar_creditos%')
         and exists (select 1 from pg_proc where proname = '_pago_asignar_item' and prosrc like '%liberado_en%')
         and exists (select 1 from pg_proc where proname = 'cambiar_fecha_credito_oc')
         and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                          and prosrc like '%''programado'', ''solicitado'', ''aprobado'')%')
  union all
  select '20261230000000_codigos_por_proyecto',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'proyectos' and column_name = 'numero')
         and exists (select 1 from pg_trigger where tgname = 'trg_oc_codigo')
         and exists (select 1 from pg_proc where proname = '_asignar_numero_contrato' and prosrc like '%new.codigo%')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%o.codigo%')
  union all
  select '20261231000000_referencia_pagos',
         exists (select 1 from pg_proc where proname = 'mover_pagos_semana')
         and exists (select 1 from pg_proc where proname = 'devolver_pagos_a_preparacion')
         and exists (select 1 from pg_proc where proname = 'enviar_pagos_a_liquidar' and prosrc like '%_pago_asignar_referencia%')
         and not exists (select 1 from pg_proc where proname = '_pago_asignar_item' and prosrc like '%pagos_contadores%')
  union all
  select '20261231100000_notificaciones_borrar',
         exists (select 1 from pg_policy where polname = 'notificaciones_delete_propias')
  union all
  select '20261231200000_cuentas_por_verificar',
         exists (select 1 from pg_proc where proname = 'cuentas_por_verificar')
         and exists (select 1 from storage.buckets where id = 'terceros')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%vista=verificar%')
         and exists (select 1 from pg_proc where proname = 'crear_tercero' and prosrc like '%_certificacion_tercero_nuevo%')
  union all
  select '20261231300000_proyectos_de_pagos',
         exists (select 1 from pg_proc where proname = 'proyectos_de_pagos')
  union all
  select '20261231400000_codigo_requisiciones',
         exists (select 1 from pg_trigger where tgname = 'trg_requisicion_codigo')
         and exists (select 1 from information_schema.columns
                      where table_schema = 'public' and table_name = 'requisiciones_vista' and column_name = 'codigo')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%r.codigo%')
  union all
  select '20261231500000_codigos_textos_restantes',
         exists (select 1 from pg_proc where proname = '_resolver_requisicion_sin_proyecto' and prosrc like '%v_h.codigo%')
         and exists (select 1 from pg_proc where proname = '_historial_entrada' and prosrc like '%o.codigo%')
  union all
  select '20261231200000_import_abandonado_al_cerrar',
         exists (select 1 from pg_proc where proname = 'abandonar_import_presupuesto')
  union all
  select '20261231300000_compras_aprueba_insumos',
         exists (select 1 from rol_permisos rp join roles r on r.id = rp.rol_id
                  where r.clave = 'compras' and rp.permiso = 'accion.aprobar_insumos')
  union all
  select '20261231400000_modificar_orden_compra',
         exists (select 1 from pg_proc where proname = 'modificar_orden_compra')
         and exists (select 1 from pg_proc where proname = 'orden_compra_modificable')
         and exists (select 1 from pg_proc where proname = 'titular_de_orden')
         and exists (select 1 from pg_proc where proname = '_crear_orden_compra_sin_proyecto' and prosrc like '%_insertar_lineas_orden%')
  union all
  select '20261231500000_compras_permisos_oc_y_presupuestos',
         not exists (select 1 from rol_permisos where permiso = 'accion.desaprobar_oc')
         and exists (select 1 from pg_proc where proname = 'desaprobar_orden_compra' and prosrc like '%no se desaprueban%')
  union all
  select '20261231600000_codigos_polizas_y_gerencia',
         exists (select 1 from pg_proc where proname = 'subir_poliza' and prosrc like '%numero_contrato, codigo, poliza_estado%')
         and exists (select 1 from pg_proc where proname = 'listar_ordenes_entradas' and pg_get_function_result(oid) like '%codigo text%')
         and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%Subgerencia%')
  union all
  select '20261231700000_firmas_pendientes_y_fin_vigente',
         exists (select 1 from pg_trigger where tgname = 'trg_completar_firmas_pendientes')
         and exists (select 1 from pg_proc where proname = 'fecha_fin_vigente')
  union all
  select '20261231800000_pagos_administrativos_metodo_por_item',
         exists (select 1 from information_schema.columns where table_name = 'requisicion_admin_items' and column_name = 'metodo')
  union all
  select '20261231900000_requisiciones_administrativas',
         exists (select 1 from proyectos where funcionamiento)
         and exists (select 1 from pg_proc where proname = 'proyectos_requisicion_administrativa')
         and exists (select 1 from pg_proc where proname = 'crear_requisicion_administrativa' and pronargs = 5)
  union all
  select '20261231950000_control_gasto_administrativo',
         exists (select 1 from pg_proc where proname = 'control_proyecto' and prosrc like '%administrativo_pagos%')
  union all
  select '20261231960000_requisiciones_sin_aprobacion',
         exists (select 1 from pg_proc where proname = 'crear_requisicion' and prosrc like '%''aprobado'', now()%')
         and not exists (select 1 from rol_permisos where permiso = 'tab.tecnico.aprobar_pedidos')
  union all
  select '20261231970000_obra_mano_obra_solo_valores_unitarios',
         exists (select 1 from pg_proc where proname = '_guardar_solicitud_contrato' and prosrc like '%van por valores unitarios (ítems del presupuesto)%')
  union all
  select '20261231998000_requisicion_compra_parcial',
         exists (select 1 from pg_proc where proname = '_estado_requisiciones' and prosrc like '%''parcial''%')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%in (''pendiente'', ''parcial'')%')
  union all
  select '20261231997000_indice_polizas_proyecto',
         exists (select 1 from pg_indexes where indexname = 'idx_contrato_polizas_proyecto')
  union all
  select '20261231996000_fecha_estimada_requisicion',
         exists (select 1 from information_schema.columns where table_name = 'requisiciones_vista' and column_name = 'fecha_estimada')
  union all
  select '20261231995000_apu_linea_no_aplica',
         exists (select 1 from information_schema.columns where table_name = 'item_apu' and column_name = 'no_aplica')
         and exists (select 1 from pg_proc where proname = 'crear_nueva_version' and prosrc like '%ia.no_aplica%')
  union all
  select '20270101000600_contrato_titular_transferencia',
         exists (select 1 from information_schema.columns where table_name = 'contratos' and column_name = 'cuenta_tercero_id')
         and exists (select 1 from pg_proc where proname = 'titular_de_contrato')
         and exists (select 1 from pg_proc where proname = '_fijar_pago_contrato' and prosrc like '%_titular_valido%')
  union all
  select '20270101001600_precios_sin_proyectos_de_prueba',
         exists (select 1 from information_schema.columns where table_name = 'proyectos' and column_name = 'excluir_de_precios')
         and exists (select 1 from pg_proc where proname = 'precios_efectivos_insumos' and prosrc like '%excluir_de_precios%')
  union all
  select '20270101000700_acta_autorizacion_tercero',
         exists (select 1 from information_schema.columns where table_name = 'actas' and column_name = 'autorizacion_estado')
         and exists (select 1 from pg_proc where proname = 'resolver_autorizacion_acta')
         and exists (select 1 from pg_proc where proname = '_pago_de_acta' and prosrc like '%autorizacion_estado%')
  union all
  select '20270101000800_modificar_contrato_antes_poliza',
         exists (select 1 from pg_proc where proname = 'reabrir_solicitud_contrato')
         and exists (select 1 from pg_proc where proname = 'reabrir_minuta_contrato')
         and exists (select 1 from pg_proc where proname = 'contrato_modificable')
  union all
  select '20270101001700_polizas_sin_acta_pdf',
         exists (select 1 from pg_proc where proname = 'reemplazar_poliza')
         and not exists (select 1 from pg_trigger where tgname = 'trg_firmar_poliza_aprobada')
  union all
  -- 1800 (actas visibles desde el contrato) la deshizo 2000: se revisa la reversa.
  select '20270101002000_revertir_actas_visibles_desde_contrato',
         exists (select 1 from pg_proc where proname = 'puede_ver_actas' and prosrc like '%actas_generales%' and prosrc not like '%contratos.solicitar%')
         and exists (select 1 from pg_policies where tablename = 'actas' and policyname = 'actas_select' and qual not like '%contratos.solicitar%')
  union all
  select '20270101001900_contrato_firmado_contratista',
         exists (select 1 from information_schema.columns where table_name = 'contratos' and column_name = 'firmado_ruta')
         and exists (select 1 from information_schema.columns where table_name = 'otrosis' and column_name = 'firmado_ruta')
         and exists (select 1 from pg_proc where proname = 'firmados_de_contrato')
         and exists (select 1 from pg_proc where proname = '_guardar_acta' and prosrc like '%Falta subir el contrato firmado%')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%mi_contrato_por_firmar%')
  union all
  select '20270101002400_mano_obra_por_unidad_del_item',
         exists (select 1 from information_schema.columns where table_name = 'solicitudes_mano_obra' and column_name = 'unidad')
         and exists (select 1 from pg_proc where proname = 'solicitudes_recurso_por_aprobar')
         and exists (select 1 from pg_proc where proname = 'sincronizar_apu_import_revision_mano_obra' and prosrc like '%new.categoria_asignada_id, 1, 1%')
  union all
  select '20270101002500_ajustes_revision_2026_11_12',
         exists (select 1 from pg_proc where proname = '_clave_unidad' and proconfig is not null)
         and exists (select 1 from pg_proc where proname = '_fmt_pesos' and proconfig is not null)
  union all
  select '20270101002600_mano_obra_proyectos_prueba',
         exists (select 1 from pg_proc where proname = '_ambito_item')
  union all
  select '20270101002900_otrosi_titular_poliza_anticipo_firma',
         exists (select 1 from information_schema.columns where table_name = 'otrosis' and column_name = 'titular_tercero_id')
         and exists (select 1 from pg_proc where proname = 'crear_otrosi_con_titular')
         and exists (select 1 from pg_proc where proname = 'representante_que_firma_otrosi')
         and exists (select 1 from pg_trigger where tgname = 'trg_otrosi_titular_a_contrato')
         and exists (select 1 from pg_proc where proname = '_fijar_requiere_poliza' and prosrc like '%tiene_anticipo%')
  union all
  select '20270101003000_desperdicio_presupuesto',
         exists (select 1 from information_schema.columns where table_name = 'item_apu' and column_name = 'desperdicio_pct')
         and exists (select 1 from pg_proc where proname = 'fijar_desperdicio_presupuesto')
         and exists (select 1 from pg_trigger where tgname = 'trg_item_apu_desperdicio')
         and exists (select 1 from pg_proc where proname = 'crear_nueva_version' and prosrc like '%ia.desperdicio_pct%')
  union all
  select '20270101003400_recalcular_al_editar_catalogo',
         exists (select 1 from pg_trigger where tgname = 'trg_catalogo_mo_recalcular')
         and exists (select 1 from pg_trigger where tgname = 'trg_catalogo_equipo_recalcular')
  union all
  select '20270101003500_desperdicio_general_version',
         exists (select 1 from information_schema.columns where table_name = 'presupuesto_versiones' and column_name = 'desperdicio_pct')
         and exists (select 1 from pg_trigger where tgname = 'trg_revision_desperdicio')
         and exists (select 1 from pg_proc where proname = 'fijar_desperdicio_presupuesto' and pronargs = 3)
  union all
  select '20270101003600_contratos_solo_items_listos',
         exists (select 1 from pg_proc where proname = 'pendientes_items_contrato')
         and exists (select 1 from pg_proc where proname = '_guardar_solicitud_contrato'
                       and (prosrc like '%_motivo_item_no_listo%' or prosrc like '%_motivo_linea_no_lista%'))
  union all
  select '20270101003700_desperdicio_por_linea_del_excel',
         exists (select 1 from information_schema.columns where table_name = 'item_apu' and column_name = 'desperdicio_clave')
         and exists (select 1 from information_schema.columns where table_name = 'presupuesto_desperdicios' and column_name = 'clave')
         and exists (select 1 from pg_proc where proname = 'crear_nueva_version' and prosrc like '%ia.desperdicio_clave%')
  union all
  select '20270101003800_borrar_categoria_devuelve_pendientes',
         exists (select 1 from pg_trigger where tgname = 'trg_mo_categoria_borrada')
         and exists (select 1 from pg_trigger where tgname = 'trg_equipo_categoria_borrada')
  union all
  select '20270101007800_editar_insumo_maestra',
         exists (select 1 from pg_trigger where tgname = 'trg_historial_insumo')
         and exists (select 1 from pg_trigger where tgname = 'trg_insumo_codigo_fijo')
         and exists (select 1 from pg_proc where proname = 'historial_entidad' and prosrc like '%p_tipo = ''insumo''%')
  union all
  select '20270101007900_contratar_trabajo_aprobado',
         exists (select 1 from pg_proc where proname = '_motivo_linea_no_lista')
         and exists (select 1 from pg_proc where proname = '_guardar_solicitud_contrato' and prosrc like '%_motivo_linea_no_lista%')
         and exists (select 1 from pg_proc where proname = 'pendientes_items_contrato'
                       and pg_get_function_result(oid) like '%mano_obra_pendiente_sin_dividir%')
  union all
  select '20270101008000_tope_mano_obra_sin_herramienta',
         exists (select 1 from pg_proc where proname = '_tope_mano_obra_item')
         and exists (select 1 from pg_proc where proname = '_tope_valor_unitario_item' and prosrc like '%_tope_mano_obra_item%')
         and exists (select 1 from pg_proc where proname = 'items_presupuesto_para_contrato' and prosrc like '%20270101006600%')
         and exists (select 1 from pg_proc where proname = '_normalizar_actividades_otrosi' and prosrc like '%20270101006600%')
  union all
  select '20270101008100_requisicion_espera_envio_parcial',
         exists (select 1 from information_schema.columns where table_name = 'requisiciones_admin_espera_nuevos' and column_name = 'enviado_at')
         and exists (select 1 from information_schema.columns where table_name = 'requisiciones_admin_espera' and column_name = 'lineas_enviadas')
         and exists (select 1 from pg_proc where proname = '_enviar_requisicion_espera' and prosrc like '%enviado_at%')
  union all
  select '20270101008200_reenviar_req_admin_rechazada',
         exists (select 1 from pg_proc where proname = 'modificar_requisicion_administrativa' and prosrc like '%v_reenviada%')
         and exists (select 1 from pg_proc where proname = 'detalle_requisicion_administrativa' and prosrc like '%20270101008200%')
  union all
  select '20270101008300_suministro_sin_planilla_ni_tarjeta',
         exists (select 1 from pg_proc where proname = 'documentos_tipo_contrato'
                   and prosrc like '%(''suministro_instalacion'', array[]::text[]%')
  union all
  select '20270101008400_pendiente_conversion_por_insumo',
         exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%revisar=1&convertir=%')
  union all
  select '20270101008500_nomina_pagos_administrativos',
         exists (select 1 from pg_proc where proname = 'crear_nomina_admin')
         and exists (select 1 from pg_proc where proname = '_guardar_requisicion_admin' and prosrc like '%_validar_soporte_nomina%')
         and exists (select 1 from pg_proc where proname = 'listar_requisiciones_admin'
                       and pg_get_function_identity_arguments(oid) like '%p_tipos text[]%')
  union all
  select '20270101008600_registro_pagos_admin_y_rut_nomina',
         exists (select 1 from pg_proc where proname = 'crear_tercero' and prosrc like '%rut_opcional%')
         and exists (select 1 from pg_proc where proname = '_ve_requisiciones_admin' and prosrc like '%ayf.registro_pagos_administrativos%')
  union all
  select '20270101008700_encargados_caja_menor',
         exists (select 1 from information_schema.tables where table_name = 'caja_menor_encargados')
         and exists (select 1 from pg_proc where proname = 'mis_cajas_menores')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%_cajas_a_cargo(p_uid)%')
  union all
  select '20270101008800_borrador_pagos_administrativos',
         exists (select 1 from information_schema.tables where table_name = 'requisiciones_admin_borradores')
  union all
  select '20270101008900_revision_pagos_administrativos',
         exists (select 1 from pg_proc where proname = 'revisar_requisicion_admin')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%req_admin_por_revisar%')
  union all
  select '20270101009000_anexos_contratos',
         exists (select 1 from information_schema.tables where table_name = 'contrato_anexos')
         and exists (select 1 from pg_proc where proname = 'tercero_de_contratista')
         and exists (select 1 from pg_proc where proname = '_drive_destino' and prosrc like '%contrato_anexos%')
  union all
  select '20270101009100_control_detalle_del_gasto',
         exists (select 1 from pg_proc where proname = 'detalle_gasto_control')
         and exists (select 1 from pg_proc where proname = 'control_proyecto' and prosrc like '%administrativo_caja_menor%')
  union all
  select '20270101009200_anticipos_pagos_administrativos',
         exists (select 1 from information_schema.columns where table_name = 'requisicion_admin_items' and column_name = 'anticipo_valor')
         and exists (select 1 from pg_proc where proname = 'solicitar_saldo_req_admin')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%saldo_req_admin%')
  union all
  select '20270101009300_caja_menor_revisa_responsable',
         exists (select 1 from pg_proc where proname = 'revisar_caja_menor_responsable')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%caja_menor_revisar_responsable%')
  union all
  select '20270101009400_seguimiento_proyecto',
         exists (select 1 from pg_proc where proname = 'pagos_admin_proyecto')
         and exists (select 1 from pg_proc where proname = 'requisiciones_en_espera_proyecto')
  union all
  select '20270101009500_dotacion_sst',
         exists (select 1 from pg_proc where proname = 'revisar_dotacion_sst')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%dotacion_sst_por_revisar%')
  union all
  select '20270101009600_rendimiento_presupuesto_y_pendientes',
         exists (select 1 from pg_proc where proname = 'estado_apu_items')
         and exists (select 1 from pg_proc where proname = '_pendientes_de' and prosrc like '%pares as materialized%')
  union all
  select '20270101009700_requisicion_espera_agrupada',
         exists (select 1 from pg_proc where proname = '_sumar_a_requisicion')
         and exists (select 1 from pg_proc where proname = '_enviar_requisicion_espera' and prosrc like '%_requisicion_abierta_de_espera%')
  union all
  select '20270101009800_soportes_nomina_rrhh',
         exists (select 1 from pg_proc where proname = 'guardar_soporte_nomina')
         and exists (select 1 from pg_proc where proname = 'detalle_requisicion_admin' and prosrc like '%soporte_editable%')
  union all
  select '20270101009900_soportes_pagos_admin',
         exists (select 1 from pg_proc where proname = 'guardar_soporte_pago_admin')
         and exists (select 1 from pg_proc where proname = 'detalle_requisicion_admin' and prosrc like '%_cambia_soporte_admin%')
  union all
  select '20270101010000_cambiar_empresa_pagos',
         exists (select 1 from pg_proc where proname = 'cambiar_empresa_pagos')
  union all
  select '20270101010100_contratos_sobre_presupuesto',
         exists (select 1 from information_schema.columns where table_name = 'contrato_anexo_items' and column_name = 'disponible_al_pedir')
         and exists (select 1 from pg_proc where proname = '_guardar_solicitud_contrato' and prosrc like '%disponible_al_pedir%')
  union all
  select '20270101010200_conversion_en_insumo',
         exists (select 1 from pg_proc where proname = 'guardar_conversiones_insumos')
  union all
  select '20270101010300_borrar_insumo_y_nombres',
         exists (select 1 from pg_proc where proname = 'eliminar_insumo')
         and exists (select 1 from pg_proc where proname = 'insumos_por_nombre')
  union all
  select '20270101010400_borrador_solicitud_contrato',
         exists (select 1 from information_schema.tables where table_name = 'contratos_borradores')
  union all
  select '20270101010500_devolver_extraordinaria',
         exists (select 1 from pg_proc where proname = 'devolver_requisicion_extraordinaria')
         and exists (select 1 from pg_proc where proname = 'corregir_requisicion_extraordinaria')
  union all
  select '20270101010600_revision_requisiciones',
         exists (select 1 from pg_proc where proname = 'revisar_requisicion')
         and exists (select 1 from information_schema.columns
                      where table_name = 'perfiles' and column_name = 'revisor_requisiciones_id')
  union all
  select '20270101010700_tercero_sin_rut_financiera',
         position('sin_rut' in pg_get_functiondef('public.crear_tercero(jsonb,jsonb)'::regprocedure)) > 0
  union all
  select '20270101010900_alquiler_soat_opcional',
         not ('soat' = any ((public.documentos_tipo_contrato('alquiler_vehiculo')).obligatorios))
  union all
  select '20270101011200_cupo_mano_obra_y_materiales',
         exists (select 1 from pg_proc where proname = '_cupo_usado')
  union all
  select '20270101011300_obra_mano_obra_aparte',
         exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'contratos' and column_name = 'mano_obra_aparte')
         and position('v_tipo_cupo' in pg_get_functiondef(
               'public._guardar_solicitud_contrato(uuid,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)'::regprocedure)) > 0
) t
order by 1;
