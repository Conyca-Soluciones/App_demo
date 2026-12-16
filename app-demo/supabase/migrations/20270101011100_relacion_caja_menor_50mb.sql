-- La relación de gastos de caja menor es UN PDF con los soportes de todos los
-- gastos: con 30 gastos pasó de 10 MB y Líder Financiera no podía aprobar
-- ("The object exceeded the maximum allowed size", CM-001-0002, 2026-12-16).
-- Solo cambia el tope del bucket; los soportes que sube cada persona siguen en
-- 10 MB (lo revisa la app). 50 MB es el máximo por archivo del plan Free.
update storage.buckets set file_size_limit = 52428800 where id = 'requisiciones_admin';
