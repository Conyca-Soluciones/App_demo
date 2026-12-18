-- Reversa de 20270101011100: vuelve al tope de 10 MB (no borra archivos).
update storage.buckets set file_size_limit = 10485760 where id = 'requisiciones_admin';
