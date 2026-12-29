# CONYCA — App de presupuestos de construcción

## Stack
Next.js + TypeScript, Supabase (Postgres) como base de datos, Server Actions
para todo el acceso a datos (sin API routes separadas). UI con shadcn/ui
(sobre Base UI, no Radix). Excel import/export client-side con `xlsx` (leer)
y `ExcelJS` (escribir, para poder darle estilos).

### Convención: anotar tipos en `.then()`/callbacks que consumen server actions
Se observó más de una vez que un callback como
`listarVersiones(id).then((lista) => ...)` cae a `lista: any` (TS7006) aunque
la función ya declare `Promise<VersionPresupuesto[]>` -- pasa cuando el
archivo de la llamada no tiene, en ese momento, visibilidad completa del
tipo de retorno (por ejemplo, mientras se edita `actions.ts` en paralelo y
queda una versión parcial/incompleta en el editor, o por cómo Next.js
compila el boundary cliente/servidor de `"use server"` en algunos casos).
Cuando pase, el arreglo rápido y confiable es anotar explícitamente en el
sitio de la llamada (`.then((lista: VersionPresupuesto[]) => ...)`,
`.find((v: VersionPresupuesto) => ...)`) en vez de depender de que la
inferencia viaje sola -- no hace daño dejarlo anotado incluso después de
confirmar que `actions.ts` está completo.

## Pruebas y CI

- **Vitest** (`npm test`, `npm run test:watch`): pruebas de la lógica pura en
  `tests/*.test.ts` (sin base de datos ni navegador). Cubren `lib/contratos`,
  `minuta-mano-obra`, `numero-a-letras`, `calcular-nivel`, `numeros`,
  `ordenes-compra-calculos`, `similitud-texto`, `parse-apu-excel`, fechas,
  búsqueda y paginación. Al tocar una regla de esos archivos, agregar o
  ajustar su prueba. `npm run typecheck` también revisa las pruebas.
- **CI** (`.github/workflows/ci.yml`, en la raíz del repo): en cada push y PR
  corre tipos, pruebas y build (con variables de Supabase de relleno). El
  lint corre pero NO bloquea: hay ~140 errores heredados (sobre todo `any`);
  quitar `continue-on-error` cuando se limpien.
- **Falta**: pruebas de la base (pgTAP: RLS, funciones SECURITY DEFINER,
  topes) -- primero hace falta un volcado del esquema real, porque las
  migraciones no construyen la base desde cero; y pruebas de punta a punta
  (Playwright) contra un Supabase de pruebas.

## Estructura de archivos

```
app/presupuestos/
  page.tsx              -- página principal: import Excel, tabla, export
  actions.ts             -- TODAS las server actions (presupuestos, APU, insumos)
  categorias-apu.ts      -- constante CATEGORIAS_APU (separada de actions.ts
                             porque "use server" solo permite exportar funciones
                             async, no constantes)
app/almacen/
  page.tsx               -- landing de Almacen: hoy es directamente "Pedidos"
                             (selección de proyecto + botón "Crear pedido");
                             otras pestañas de Almacén se añaden después
  actions.ts              -- verProyectos, buscarPresupuestoActivo,
                             buscarInsumos, crearPedido
  types.ts                -- InsumoAgrupado, ItemSeleccionable, PresupuestoActivo
app/admin-tecnico/
  page.tsx                -- panel de aprobación de pedidos de insumos,
                             tabla tipo Excel agrupada por proyecto
  actions.ts               -- verPedidosPendientes, resolverPedido
components/
  presupuesto-table.tsx        -- tabla jerárquica del presupuesto (incluye
                                   botón de eliminar fila por ítem, con
                                   cascada a sub-ítems)
  apu-editor-dialog.tsx        -- editor de APU (buscar insumos, cantidades)
  agregar-item-manual-dialog.tsx -- agregar ítem que no vino del Excel
  dropdown-flotante.tsx        -- portal a document.body para dropdowns
                                   dentro de contenedores con overflow-scroll
  dialogue-nuevo-pedido.tsx    -- diálogo de "Crear pedido" en Almacén
                                   (un solo componente, todos los imports
                                   juntos -- decisión explícita del usuario,
                                   no dividir en subcomponentes)
lib/
  similitud-texto.ts     -- motor de matching de texto (TF-IDF + coseno +
                             Jaccard + Levenshtein), reemplaza al matching
                             por Levenshtein puro en SQL
  calcular-nivel.ts       -- deriva el Nivel de un ítem de presupuesto desde
                             su Código (ver "Import de Excel" abajo)
supabase/migrations/     -- en orden de ejecución, ver abajo
```

## Modelo de datos (Postgres / Supabase)

```
maestro_insumos
  id, codigo (int, unique), descripcion, tipo, u_m, agrupacion,
  vr_unitario, iva_porcentaje, vr_neto, iva_descontable, excluye_iva,
  usuario_modificacion, fecha_modificacion, created_at
  -- Maestro limpio y deduplicado (~5.270 filas), precios promedio de compras.

presupuesto_items
  id, presupuesto_id, padre_id (self-ref, FK a sí misma),
  nivel (int), codigo (text), descripcion, unidad,
  cantidad, valor_unitario, valor_total,
  apu_id (FK -> apu.id, nullable), version_id (FK -> presupuesto_versiones.id)
  -- Jerarquía capítulo -> ítem -> (sub-ítem) por padre_id + nivel.

presupuestos
  id, proyecto_id (UNIQUE), nombre, monto_total, estado, created_at,
  version_actual_id (FK -> presupuesto_versiones.id)
  -- proyecto_id es UNIQUE: un proyecto tiene, como mucho, UN presupuesto
  -- (constraint presupuestos_proyecto_id_unique) -- ver "Presupuesto único
  -- por proyecto" más abajo para por qué se simplificó así.

apu
  id, codigo, descripcion, created_at, updated_at, version
  -- Reutilizable: muchos presupuesto_items pueden apuntar al mismo apu_id
  -- (aunque el flujo normal de la UI copia en vez de compartir -- ver
  -- "Reutilización de APU" más abajo).

item_apu
  id, apu_id (FK), insumo_id (FK -> maestro_insumos.id), cantidad, tipo,
  rendimiento (numeric, default 1)
  -- Una fila por insumo dentro de un APU. `cantidad` es la cantidad de ese
  -- insumo NECESARIA POR UNIDAD del ítem que usa el APU (ej. 0.98 bultos de
  -- cemento por m2 de pañete). `rendimiento` es un multiplicador libre
  -- (ver "Rendimientos" abajo) usado sobre todo para mano de obra y
  -- maquinaria -- NO participa en el cálculo de "cuánto material pedir"
  -- en pedidos_insumos (ver esa tabla abajo): ese cálculo es puramente
  -- cantidad × cantidad del ítem, sin rendimiento.

solicitudes_insumos
  id, descripcion, tipo, u_m, agrupacion, vr_unitario_propuesto,
  solicitado_por (FK -> auth.users, NO migrada a perfiles -- ver nota),
  presupuesto_item_id, estado ('pendiente'|'aprobado'|'rechazado'),
  codigo_maestro_asignado, created_at, resuelto_at, resuelto_por
  -- Cuando alguien agrega un insumo manual que no existe en el maestro
  -- (ni exacto ni similar), queda pendiente de aprobación aquí. Aprobar
  -- fija el precio y lo agrega al maestro; el APU/ítem que lo generó se
  -- actualiza solo. UI de aprobación: implementada (ver "Solicitudes de
  -- insumos" abajo).

pedidos_insumos
  id, grupo_pedido_id (uuid), presupuesto_item_id (FK), insumo_id (FK),
  item_apu_id (FK, nullable), cantidad, fecha_requerida, urgente,
  observaciones, soporte_url, estado ('pendiente'|'aprobado'|'rechazado'),
  solicitado_por (FK -> perfiles.id), created_at,
  resuelto_por (FK -> perfiles.id), resuelto_at, comentario_resolucion
  -- Pedidos de insumos de almacén hechos por un ingeniero contra un
  -- presupuesto. Ver "Pedidos de insumos" abajo para el diseño completo
  -- (por qué grupo_pedido_id, por qué el tope de cantidad, etc.)

perfiles
  id (FK -> auth.users.id), nombre, es_admin, admin_insumos,
  admin_proyectos, admin_usuarios, created_at
  -- Espejo en public de auth.users con nombre y flags de rol. Usarlo como
  -- destino de FK (en vez de auth.users directo) cuando la tabla nueva
  -- necesita mostrar "quién hizo esto" -- ver nota de convención abajo.

proyectos
  id, nombre, cliente, created_at, codigo

grupos, grupo_proyectos, usuario_grupos, usuario_proyectos
  -- Permisos: un grupo puede "ver_todos_proyectos" o tener proyectos
  -- puntuales asignados (grupo_proyectos, con puede_editar); un usuario
  -- puede tener acceso directo (usuario_proyectos) o heredado por grupo
  -- (usuario_grupos -> grupos -> grupo_proyectos). Ver "Login y permisos".
```

### Convención: FKs hacia usuario deben apuntar a `perfiles(id)`, no `auth.users(id)`

`perfiles.id` ya es 1:1 con `auth.users.id` (misma FK), pero vive en el
schema `public` -- PostgREST **sí** puede resolver un embed automático
contra ella (`solicitante:perfiles!mi_fkey(nombre)`), cosa que no puede
hacer contra `auth.users` directamente (no está en su schema cache; el
error típico es `Could not find a relationship between 'x' and
'solicitado_por' in the schema cache`).

`pedidos_insumos.solicitado_por`/`resuelto_por` ya se migraron a
`perfiles(id)`. **`solicitudes_insumos.solicitado_por`/`resuelto_por`
siguen apuntando a `auth.users(id)`** -- decisión explícita del usuario de
no migrar esa tabla todavía, para no tocar dos cosas a la vez. Cualquier
tabla **nueva** que necesite "quién hizo esto" debería apuntar a
`perfiles(id)` desde el diseño inicial, no a `auth.users`.

### RPC de Postgres
- `recalcular_valor_apu(p_apu_id uuid) returns numeric` — suma
  `item_apu.cantidad * item_apu.rendimiento * maestro_insumos.vr_unitario`
  de todo el APU, y propaga ese valor a **todos** los `presupuesto_items`
  que usan ese `apu_id` (multiplicando también por la `cantidad` del ítem
  si existe, para el `valor_total`).
- `buscar_insumos_presupuesto(p_version_id uuid, p_query text, p_limite int)`
  — usada por Pedidos de insumos (ver esa sección). Busca por código de
  insumo, código de ítem, o descripción (substring, índices trigram) dentro
  de la VERSIÓN VIGENTE de un presupuesto, y devuelve por cada
  combinación (ítem × insumo) su `cantidad_disponible` ya calculada:
  `(item_apu.cantidad × presupuesto_items.cantidad) − SUM(pedidos_insumos.cantidad
  WHERE estado IN ('pendiente','aprobado'))`, nunca negativo -- descuenta
  pendiente+aprobado, no solo aprobado (ver "Riesgos resueltos" en
  Pedidos de insumos). Requiere `DROP FUNCTION` antes de recrearla si
  cambian las columnas de retorno (`CREATE OR REPLACE` no puede cambiar
  el tipo `TABLE(...)` de una función existente).
- `disponible_insumo_item(p_presupuesto_item_id uuid, p_insumo_id uuid)
  returns numeric` — misma fórmula que arriba pero para UN insumo en UN
  ítem puntual, sin el JOIN de descubrimiento completo. La usa
  `crearPedido` para revalidar el tope server-side sin traer cientos de
  filas irrelevantes solo para filtrar una en JS.
- `obtener_permisos_usuario(p_usuario_id uuid) returns jsonb` — reemplaza
  los 4 round-trips que hacía `obtenerPermisosUsuario()` en TypeScript
  (perfil → grupos → grupo_proyectos + usuario_proyectos) por un solo
  `.rpc()`. Ver "Rendimiento de permisos y protección de rutas".

### Migraciones (orden de ejecución)
1. `20250810000000_create_maestro_insumos.sql`
2. `20250810100000_solicitudes_insumos_y_similitud.sql` — crea
   `solicitudes_insumos` y la función SQL `buscar_insumos_similares`
   (Levenshtein, **YA NO SE USA** — reemplazada por TS, ver abajo)
3. `20250810110000_apu_por_item_y_maestro_insumos.sql` — versión vieja donde
   `apu` tenía `presupuesto_item_id` único (1 APU = 1 ítem, no reutilizable)
4. `20250811000000_apu_reutilizable.sql` — **FALLÓ en Supabase** (dependía
   de la función `levenshtein()` sin tener la extensión correcta activa)
5. `20250811010000_apu_reutilizable_sin_levenshtein.sql` — la que corrió
   bien, repite el trabajo de la anterior de forma segura (`IF NOT EXISTS`
   en todo), agrega `presupuesto_items.apu_id`, crea `recalcular_valor_apu`,
   y borra las funciones SQL de matching por Levenshtein que ya no se usan.
6. `20250814000000_rendimiento_apu.sql` — agrega `item_apu.rendimiento`.
7. Versiones de presupuesto — agrega `presupuesto_versiones`,
   `presupuesto_items.version_id`, `presupuestos.version_actual_id`, y el
   `check` `not valid` sobre `presupuestos.estado`.
8. Pedidos de insumos — crea `pedidos_insumos` con sus índices y RLS, y la
   función `buscar_insumos_presupuesto`. **Ojo**: en este proyecto la
   primera corrida del `CREATE TABLE` con constraints se aplicó sin
   ninguna FK (causa exacta sin confirmar -- posible fallo silencioso a
   mitad del script); las FKs se agregaron después con `ALTER TABLE ...
   ADD CONSTRAINT` uno por uno. Si se recrea esta tabla desde cero en otro
   entorno, verificar con `pg_constraint` (no `information_schema` --
   da falsos "no rows" con JOINs de varias FKs en la misma tabla) que las
   5 FKs quedaron creadas antes de asumir que todo salió bien.
9. `migracion_presupuesto_unico.sql` — agrega
   `presupuestos_proyecto_id_unique` (UNIQUE sobre `proyecto_id`). Incluye
   una consulta defensiva (`GROUP BY proyecto_id HAVING COUNT(*) > 1`)
   antes del `ALTER TABLE`, para detectar si algún proyecto ya tenía más
   de un presupuesto -- confirmado que no era el caso al aplicarla, pero
   si se vuelve a correr en otro entorno hay que revisar esa consulta
   primero.

## Motor de similitud de texto (`lib/similitud-texto.ts`)

Reemplaza el matching por Levenshtein puro en SQL (que no distinguía bien
"columna 0.25x0.25" de "columna 0.30x0.30" — texto casi idéntico, medida
distinta). Pipeline:

```
normalización → tokenización → stopwords → extraerNumeros
  (solo decimales de 1-2 dígitos, excluye "X.000" para no confundir miles)
  → similitud = TF-IDF+coseno (45%) + Jaccard overlap (30%) + Levenshtein (25%)
  → penalización suave 0.85x si la medida numérica difiere
  → penalización suave 0.85x si la unidad difiere
  (NO filtra resultados, solo baja el ranking -- el usuario los sigue viendo,
   marcados con un badge)
  → top 6 resultados, umbral 0.4
```

Se usa en dos funciones (`actions.ts`):
- `buscarInsumosSimilares` — contra el maestro completo (~5.270 insumos),
  filtra por `tipo` si se especifica.
- `buscarApusSimilares` — contra `presupuesto_items` que ya tienen `apu_id`,
  deduplica por "firma de contenido" (combinación de insumos) del APU.
- En **Pedidos de insumos** (módulo distinto, ver abajo) la búsqueda usa
  una vía diferente (`buscar_insumos_presupuesto` en SQL, con índices
  trigram) porque ahí el universo de búsqueda ya está acotado a un solo
  presupuesto -- no hace falta el motor TF-IDF completo.

## Reutilización de APU

Un `apu` puede en teoría ser usado por muchos `presupuesto_items` (ver
`apu_id` arriba), pero el flujo normal de la UI **copia** el APU en vez de
compartirlo (`copiarApuParaItem`, `copiarApuStandalone`) — así, si alguien
edita el APU de un ítem, no rompe silenciosamente el precio de otro ítem que
por casualidad usaba el mismo `apu_id`. Compartir explícitamente (mismo
`apu_id` a propósito) existe como opción (`vincularApuExistente`), pero no es
el default.

### Flujo de "APU antes de guardar" (ítems que aún no están en la base)
Si el ítem del presupuesto todavía no se guardó (`guardado === false`) y el
usuario abre el editor de APU, la app usa `crearApuStandalone` /
`copiarApuStandalone`: crea el APU real en la base de inmediato (sin
enlazarlo todavía a ningún `presupuesto_item`), y guarda el `apuId` en el
estado local del ítem. Al hacer clic en "Guardar en base de datos", el
INSERT del ítem incluye `apu_id: item.apuId`, enlazando de una vez. La tabla
muestra un badge azul "listo" para estos ítems.

### APUs recomendados
Al abrir el editor de APU para un ítem, se sugieren APUs ya existentes
(usados antes en otros proyectos) que se parezcan al ítem actual, vía
`buscarApusSimilares` (el motor TF-IDF de arriba). El usuario puede aplicar
la recomendación (copia sus insumos/cantidades al ítem actual, sin afectar
el APU original) o armar el suyo desde cero.

## Import / Export de Excel

**Import** (`page.tsx`, `procesarOrdenPresupuesto`): el Excel debe traer 4
columnas -- **Código, Descripción, Unidad, Cantidad** (reconocidas por
alias: Item/Ítem/Cod para Código, Actividad/Concepto/Detalle para
Descripción, UM/UN/U/"Unidad de medida" para Unidad, Cant/"Cant." para
Cantidad). **Ya NO se lee una columna "Nivel"** -- se deriva del propio
Código con `lib/calcular-nivel.ts`, que acepta dos formatos, mezclables en
el mismo archivo:

- **Con puntos o comas** (`1`, `1.1`, `4.1.1.1`, `5,1`=`5.1`): nivel =
  cantidad de segmentos. Sin ambigüedad, cualquier longitud de capítulo.
- **Dígitos seguidos, sin puntos** (`1`, `101`, `10101`, o `10`, `1001`
  para capítulos de 2+ dígitos): se resuelve **por contexto**, procesando
  las filas en orden y manteniendo un stack de qué código está "abierto"
  en cada nivel -- un código es descendiente del ancestro más profundo
  posible del stack si empieza con él y le sobran dígitos en pares (2, 4,
  6...). Esto permite que un capítulo salte directo a un ítem sin
  subcapítulo intermedio (`2` → `20101`, 4 dígitos extra = nivel 3) y evita
  la ambigüedad de longitud fija que rompía con más de 9 capítulos.

Filas sin Código pero con Descripción que empiece con "total", "subtotal",
"costo directo" o "costo indirecto" (en Código O Descripción, sin importar
mayúsculas/tildes) se ignoran en silencio. Cualquier otra fila con Código
en un formato no reconocido **corta toda la importación** (no se sube
nada) y muestra fila + motivo, para corregir el Excel y volver a subir --
decisión explícita: no adivinar ni dejar pasar filas dudosas. Cantidad
faltante se completa como `0` (no queda vacía). Los valores de Cantidad se
parsean tolerando formato colombiano (`11.720,00` y `1436,45` ambos dan el
número correcto).

El botón "Eliminar fila" en `presupuesto-table.tsx` borra un ítem (y sus
sub-ítems en cascada) del estado local -- si el ítem ya estaba guardado en
la base, esto NO lo borra ahí, solo lo saca de pantalla.

**Export** (`obtenerApusParaExportar` en `actions.ts` + `page.tsx`): genera
un Excel con 2 hojas —
- **MATRIZ**: N°, DESCRIPCIÓN, UN, COSTO DIRECTO (una fila por ítem).
- **APU**: un bloque por cada APU usado (no una tabla plana) — título con
  código+descripción+qué ítems lo usan, encabezado, filas de insumos, fila
  de PRECIO UNITARIO total.

## Categorías de insumo (`categorias-apu.ts`)

```
Materiales           -> MATERIAL-M, CONSUMIBLES-C
Mano de Obra         -> HONORARIOS-H, NOMINA-N, SUBCONTRATO-S
Equipo y Herramienta -> EQUIPO-E, MAQUINARIA-B
Transporte           -> TRANSPORTE-T
Otros                -> DOTACION-D, SERVICIOS-Q, SEÑALIZACIÓN-Ñ, ...
```

## Árbol de navegación (`components/presupuesto-tree.tsx`)

Sidebar con buscador, construido 100% desde `presupuesto: ItemPresupuesto[]`
(el mismo estado del cliente que ya usa `PresupuestoTable`) — no hace
ninguna llamada nueva a la base de datos ni al servidor, porque `nivel` y
`padreId` ya alcanzan para reconstruir el árbol completo. Al clickear un
nodo, hace scroll hasta esa fila en la tabla (`id="item-{id}"` en cada
`<TableRow>`) y la resalta un momento (`idResaltado` en
`PresupuestoTable`). La búsqueda filtra por descripción/código y expande
automáticamente el camino hasta cada coincidencia, sin depender del estado
de colapsado/expandido normal del árbol.

## Rendimientos (implementado)

`item_apu.rendimiento numeric(18,4) not null default 1` (migración
`20250814000000_rendimiento_apu.sql`). Confirmado contra una captura real de
Sinco: **no** es "1/productividad" como dice la teoría de libro de texto —
es un multiplicador libre, sin restricción de tipo de insumo:

```
Valor Parcial = Cantidad × Rendimiento × Valor Unitario
```

Con `rendimiento = 1` (el default), el cálculo da exactamente igual que
antes de esta migración — por eso fue seguro correrla sobre datos
existentes sin recalcular nada a mano. `recalcular_valor_apu()` ya
multiplica por `rendimiento`; `copiarApuParaItem`/`copiarApuStandalone`
copian el campo junto con la cantidad al duplicar un APU. Editable con
doble-click en `apu-editor-dialog.tsx` (mismo componente `CantidadEditable`
que ya existía), y expuesto en `obtenerApusParaExportar`/`LineaApuExport`
para el Excel.

`rendimiento` **no** participa en el cálculo de `cantidad_disponible` de
Pedidos de insumos (ver abajo) -- ahí solo importa cuánto material físico
hace falta, y el rendimiento es un multiplicador de mano de obra/maquinaria,
no de cantidad de material.

## Presupuesto único por proyecto (implementado)

Un proyecto tiene, como mucho, **un** presupuesto -- constraint
`presupuestos_proyecto_id_unique` sobre `presupuestos.proyecto_id`. Antes
de esto, un proyecto podía tener varios presupuestos independientes
(pensado para el caso "presupuesto totalmente aparte" al importar un
Excel sobre un proyecto que ya tenía uno), y cada presupuesto a su vez
tenía sus propias `presupuesto_versiones` -- dos niveles de "historial"
superpuestos. Confirmado con el usuario que el caso de presupuestos
paralelos **nunca se usó en la práctica**: todo cambio real era una
evolución del mismo presupuesto, que ya cubre `presupuesto_versiones`.
Se colapsó a un solo nivel: proyecto 1:1 presupuesto 1:N versiones.

Por qué importa para lo que sigue: la **versión actual del único
presupuesto de un proyecto** es ahora una cadena de referencia sin
ambigüedad (`proyecto → presupuesto → version_actual_id`), lo cual es
el ancla natural para comparar contra ejecución cuando exista ese módulo
(ver "Gráfica de composición" y "Pedidos de insumos" -- ambos ya asumían
implícitamente "la versión vigente del presupuesto del proyecto", así
que quedan más simples y más correctos con esta simplificación, no solo
más cortos).

Efectos en código:
- `verPresupuestosDeProyecto` (plural, devolvía una lista) →
  **reemplazada** por `verPresupuestoDeProyecto` (singular), devuelve
  `PresupuestoExistente | null` con `.maybeSingle()`.
- `crearPresupuesto` ahora detecta `error.code === "23505"`
  (unique_violation) y lanza un mensaje claro ("Este proyecto ya tiene un
  presupuesto. Usa 'Crear versión nueva'...") en vez del texto crudo de
  Postgres -- cubre la carrera entre dos pestañas o una llamada directa
  al server action que se salte la UI normal.
- En `page.tsx`, el flujo de "subir Excel a un proyecto que ya tiene
  presupuesto" se simplificó: ya no pregunta "¿es una versión nueva de
  uno de estos, o un presupuesto aparte?" (esa pregunta no tiene sentido
  con 1:1) -- ahora solo pide el nombre de la versión nueva. Se
  eliminaron los estados `presupuestosExistentes` (lista),
  `cargandoExistentes`, `avisoDescartado`, `presupuestoDestinoElegido`,
  y las funciones `handleConfirmarVersionDesdeImport` /
  `handleConfirmarPresupuestoAparte` -- reemplazados por
  `presupuestoExistente: PresupuestoExistente | null` y una sola
  `handleConfirmarNombreVersion`.
- `buscarPresupuestoActivo` (en `app/almacen/actions.ts`) ya no necesita
  `order("created_at desc").limit(1)` -- ese `order/limit` era una
  cobertura defensiva para "podría haber varios"; con la constraint,
  `.maybeSingle()` directo alcanza.

## Versiones y estado (implementado)

Tabla dedicada `presupuesto_versiones` (id, presupuesto_id, numero, nombre,
creado_en) — no un simple contador entero, porque el usuario necesita ver
versiones anteriores **con su nombre**, no solo un número.
`presupuesto_items.version_id` marca a qué versión pertenece cada fila;
`presupuestos.version_actual_id` marca cuál es la versión "viva" (editable)
ahora mismo. Las demás versiones quedan de solo lectura.

`crearNuevaVersion(presupuestoId, nombre)` duplica **todos** los ítems de
la versión actual, y copia el APU de cada uno a un `apu_id` nuevo (mismo
patrón "copiar, no compartir" que ya usa `copiarApuParaItem`) — así la
versión vieja queda como una foto congelada de verdad: si más adelante se
edita un precio en el maestro y se recalcula el APU de la versión nueva,
la vieja no se mueve, porque tiene su propio `apu_id` independiente.

`obtenerOCrearVersionActual` (interna) crea la "Versión inicial" (numero=1)
la primera vez que se guarda algo en un presupuesto nuevo — así un
presupuesto recién creado no necesita un paso aparte para tener versión.

`presupuestos.estado` ya existía (columna de texto libre, sin restricción)
antes de esta sesión — se le agregó un `check` **sin validar filas
existentes** (`not valid`) para no romper datos viejos con un valor
desconocido, exigiendo `borrador` / `en_ejecucion` / `con_movimientos`
solo de acá en adelante.

`components/presupuesto-table.tsx` tiene un prop `soloLectura` que fuerza
el modo de solo-lectura en todas las filas (sin importar `item.guardado`)
cuando se está viendo una versión vieja -- si no, la celda de cantidad
dejaría "editar" visualmente sin que el cambio se guarde en ningún lado.

**Pedidos de insumos filtra por la versión VIGENTE**
(`presupuestos.version_actual_id` → `presupuesto_items.version_id`), no
por `presupuesto_id` directo -- así un pedido nunca se hace contra ítems de
una versión histórica congelada. Ver "Pedidos de insumos" abajo.

## Gráfica de composición (`components/composicion-chart.tsx`)

Barras horizontales (sin librería de gráficas -- por si el proyecto no
tiene recharts/d3 instalado) mostrando qué % del presupuesto es cada
capítulo (ej. "Demolición 20%"). Se calcula 100% en el cliente desde
`presupuesto: ItemPresupuesto[]`, subiendo por `padreId` desde cada ítem
con `valorTotal` hasta encontrar su capítulo ancestro (nivel 2) -- cero
llamadas nuevas al servidor.

**Pendiente real, no solo de UI**: "presupuesto actual vs ejecución" (que
el usuario también pidió) necesita una fuente de gasto real -- compras,
avance de obra -- que hoy no existe en ningún lado del schema. Sería un
módulo aparte (como "Ejecución"/"Control" en Sinco). Cuando exista esa
fuente de datos, la comparación es una extensión directa de esta misma
gráfica (dos series en vez de una). **Pedidos de insumos (ver abajo) es un
primer paso hacia esto** -- una vez existan pedidos aprobados con cantidad,
ya hay una fuente parcial de "consumo real" por ítem, aunque todavía no
está conectada a esta gráfica ni a compras.

## Login y permisos (implementado)

- Login con **email + contraseña**, sin auto-registro -- el admin crea la
  cuenta desde `/admin` y le entrega las credenciales al ingeniero.
- Permisos **granulares por proyecto**, en dos capas:
  - Directo: `usuario_proyectos` (usuario_id, proyecto_id, puede_editar).
  - Por grupo: `usuario_grupos` → `grupos` (con `ve_todos_proyectos` y
    `puede_editar_todos`) → `grupo_proyectos` (proyectos puntuales del
    grupo, con `puede_editar` propio).
- `perfiles` (id, nombre, es_admin, admin_insumos, admin_proyectos,
  admin_usuarios) es el espejo público de `auth.users` -- ver convención
  de FKs arriba.
- El maestro de insumos es de solo lectura para todos salvo
  `admin_insumos`/`es_admin` -- la única vía de edición para el resto es
  el flujo de `solicitudes_insumos` (aprobación).
- Panel `/admin`: crear usuario, asignar proyectos/permisos, activar
  `admin_insumos` para quien deba aprobar solicitudes/pedidos.

## Rendimiento de permisos y protección de rutas (implementado)

Diagnóstico real hecho en sesión: `verProyectos()` tardaba ~900ms solo en
la parte de permisos, porque `obtenerPermisosUsuario()` hacía **4
round-trips secuenciales/paralelos** a Supabase (`perfil` → `grupos` →
`grupo_proyectos` + `usuario_proyectos`), cada uno pagando ~200-430ms de
latencia de red fija -- el trabajo real en Postgres es instantáneo, el
costo estaba en repetir el viaje de ida y vuelta.

### RPC `obtener_permisos_usuario` (un solo round-trip)
Reemplaza toda la lógica de `obtenerPermisosUsuario()` por una función
`plpgsql` que hace los mismos joins **dentro** de Postgres y devuelve un
solo `jsonb`: `{ esAdmin, veTodosProyectos, puedeEditarTodos, proyectos:
{ [proyecto_id]: puede_editar } }`. Mantiene los mismos atajos que la
versión en TS (si `es_admin`, no calcula nada más; si algún grupo tiene
`ve_todos_proyectos`, tampoco arma el mapa de proyectos). El lado
TypeScript queda en una sola llamada `.rpc(...)`, parseando el jsonb de
vuelta al `Map<string, boolean>` que ya esperaba el resto del código.

### `auth.getUser()` se paga varias veces por navegación -- por diseño de Next.js
`auth.getUser()` no lee la cookie directo: hace una llamada de red real a
Supabase Auth para validar el token, cada vez que se invoca. Como
`requerirAdmin()`/`requerirScope()` se llaman al inicio de cada Server
Action, y las páginas de admin llaman varias Server Actions por carga
(ej. `/admin` llama `listarUsuarios`, `listarGrupos`,
`listarProyectosAdmin` desde el cliente, cada una su propio `POST`,
osea su propio request HTTP), se pagaba `auth.getUser()` una vez por
cada una de esas llamadas -- y ADEMÁS otra vez en el middleware, que
también lo necesita para las redirecciones de sesión/rutas protegidas.
`React.cache()` **no ayuda acá**: memoiza dentro de un mismo request de
React, pero estas son Server Actions invocadas desde el cliente vía
`useEffect` -- cada una es su propio request HTTP independiente, no
comparten memoria entre sí.

### Patrón de headers: el middleware verifica una vez, las Server Actions reutilizan
El middleware YA hace `auth.getUser()` (y, en rutas protegidas, la
consulta a `perfiles`) en cada request -- antes de eso, la Server Action
volvía a hacer exactamente lo mismo por su cuenta. Ahora el middleware
inyecta el resultado como headers en el **request** que sigue hacia el
handler (`NextResponse.next({ request: { headers } })`, no
`response.headers.set(...)` -- ese último nunca llega al handler,
diferencia real que costó un bug durante el desarrollo de esto):

- `x-user-id`: el id del usuario autenticado, siempre que haya sesión.
- `x-es-admin`: `"true"` si `perfiles.es_admin`, solo se setea en rutas
  bajo `/admin` o en `RUTAS_POR_SCOPE` (ver abajo).
- `x-scope-{scope}`: `"true"` si el usuario tiene ese scope específico
  (`admin_insumos`, `admin_proyectos`, `admin_usuarios`), en la ruta que
  lo requiera.

`requerirAdmin()`/`requerirScope()` leen estos headers primero (`next/
headers`); si vienen, no hacen ninguna llamada de red -- solo si no
vinieran (una invocación que no pasó por el middleware, ej. un test)
caen al fallback que valida desde cero contra Supabase, exactamente
como antes.

**Detalle de tipos que costó un error real**: un `.select()` con
template string dinámico (`` `es_admin${scope ? `, ${scope}` : ""}` ``)
rompe la inferencia de tipos de Supabase (`ParserError<...>`), porque el
generador de tipos analiza el string literal del `.select()` en tiempo
de compilación y no puede resolver una interpolación de variable. Se
resolvió pidiendo siempre las 4 columnas fijas
(`es_admin, admin_insumos, admin_proyectos, admin_usuarios`) y
decidiendo cuál mirar en JS después (`perfil?.[scope]`), nunca variando
el string del `.select()` en sí.

### Protección de rutas por scope (además de `/admin`)
`middleware.ts` ya redirigía `/admin` a `/presupuestos` si el usuario no
era `es_admin`. Se extendió con un mapa `RUTAS_POR_SCOPE` para rutas que
exigen un scope específico en vez de `es_admin` general:

```ts
const RUTAS_POR_SCOPE = {
  "/admin-tecnico": "admin_proyectos", // TODO: migrar a admin_tecnica cuando exista ese scope
  "/presupuestos/admin-insumos": "admin_insumos",
}
```

Dos cosas no obvias de este mapa:
- Las claves son **rutas exactas tal como aparecen en la URL real**, no
  nombres de página -- `/presupuestos/admin-insumos` está anidada bajo
  `/presupuestos`, NO bajo `/admin`, así que el chequeo de scope no
  puede depender solo de `pathname.startsWith("/admin")` (ese `if`
  nunca se habría disparado para esta ruta). La condición real cubre
  AMBOS casos: rutas que empiezan con `/admin` (siguen exigiendo
  `es_admin` salvo que además tengan scope propio en el mapa), Y
  cualquier ruta que esté en el mapa sin importar su prefijo.
- Sin esta protección, un usuario sin permiso SÍ entraba a la página
  (el middleware no la bloqueaba), y recién ahí el `useEffect` disparaba
  la Server Action, que tardaba (su propio `auth.getUser()` +
  `perfiles`) y fallaba con un 500 -- visible como error crudo en
  pantalla, y percibido como "lentitud" antes de fallar. Ahora
  redirige a `/presupuestos?error=no-autorizado` antes de que la
  página cargue nada.

**Hecho**: hoy el middleware manda a `/inicio?error=no-autorizado` y la
landing muestra "No tienes permiso para abrir esa sección" (`sinPermiso` en
`landing-proyectos.tsx`).

## Pedidos de insumos (implementado)

Módulo nuevo, separado de Presupuestos: un ingeniero pide insumos de
almacén contra un ítem específico del presupuesto de su proyecto. **Por
ahora solo cubre el pedido en sí -- todavía no está conectado a Compras.**

### Modelo (`pedidos_insumos`, ver tabla arriba)
Un pedido que el ingeniero ve como "una sola acción" (ej. "necesito
cemento, repártelo entre estos 3 ítems") se guarda como **una fila por
cada (insumo, presupuesto_item)**, todas compartiendo un `grupo_pedido_id`
para que la UI las reagrupe visualmente. El **estado vive en cada fila, no
en el grupo** -- decisión explícita: el admin puede aprobar una línea del
grupo y rechazar otra por separado.

### Tope de cantidad
No se puede pedir más de lo que el presupuesto contempla para ese
insumo+ítem:

```
cantidad_maxima       = item_apu.cantidad × presupuesto_items.cantidad
cantidad_comprometida = SUM(pedidos_insumos.cantidad) en estado
                         PENDIENTE o APROBADO, para ese mismo insumo + ítem
cantidad_disponible   = GREATEST(cantidad_maxima − cantidad_comprometida, 0)
```

Calculado en `buscar_insumos_presupuesto` (ver RPC arriba) con un
`LEFT JOIN LATERAL` indexado
(`idx_pedidos_insumos_item_insumo_comprometido`, parcial
`WHERE estado IN ('pendiente','aprobado')`) para que sea barato aunque
haya miles de pedidos históricos. **Se descuenta pendiente + aprobado, no
solo aprobado** (cambio hecho después de la auditoría inicial -- ver
"Riesgos resueltos" más abajo, era la forma de cerrar el race condition
sin necesitar un lock transaccional). El diálogo bloquea el botón "Crear
pedido" si cualquier línea excede su disponible, y `crearPedido` (server
action) revalida con una consulta **puntual**
(`disponible_insumo_item(p_presupuesto_item_id, p_insumo_id)`, un insumo
y un ítem a la vez) antes de insertar -- ya no trae `p_limite: 1000` de
`buscar_insumos_presupuesto` solo para filtrar una fila en JS.

### Cancelar pedido
El propio solicitante puede cancelar (DELETE) su pedido mientras siga
`pendiente` -- una vez aprobado o rechazado, ya no se puede (queda como
registro histórico, igual que antes). Cubierto en dos capas: la server
action `cancelarPedido(id)` valida `solicitado_por === usuario actual` y
`estado === 'pendiente'` antes de borrar, y la policy RLS
`pedidos_insumos_delete_propio_pendiente` hace cumplir exactamente lo
mismo del lado de la base de datos (no solo confía en la validación de
la action). Se decidió explícitamente NO permitir editar (cambiar
cantidad/fecha/etc.) un pedido pendiente -- solo cancelar y volver a
crear uno correcto.

### Duplicado exacto
Antes de insertar, `crearPedido` también revisa si ya existe un pedido
**pendiente** con el mismo insumo + mismo ítem + misma cantidad + misma
`fecha_requerida` -- si lo hay, bloquea con un mensaje claro en vez de
crear un duplicado. Pensado para el caso de doble clic o refresh
accidental, no para prevenir pedidos legítimamente parecidos (cambiar
cualquiera de esos 4 campos ya no cuenta como duplicado).

### Búsqueda de insumo
Por código de insumo, código de ítem, o descripción -- las tres como
substring (`ILIKE '%texto%'`), con índices trigram (`pg_trgm`) en los tres
campos para que no degrade a sequential scan. Acotada a la **versión
vigente** del presupuesto del proyecto seleccionado (nunca a versiones
históricas).

### Flujo del ingeniero (`app/almacen/`)
1. Selecciona proyecto (query simple sobre `usuario_proyectos`/grupos, ya
   existente como patrón en `verProyectos`).
2. Se resuelve el `presupuesto_id` + `version_actual_id` del proyecto
   (`buscarPresupuestoActivo`) -- si no hay presupuesto cargado, el botón
   "Crear pedido" queda deshabilitado con un aviso.
3. En el diálogo: busca insumo, marca a qué ítem(s) aplica (si el insumo
   aparece en varios, se preselecciona solo si aparece en uno), cantidad
   por ítem respetando el tope, fecha requerida, urgente, observaciones.
4. `crearPedido` inserta todas las filas del grupo en un solo `.insert()`.
5. Debajo del formulario, **registro de pedidos del proyecto**
   (`verPedidosDeProyecto`): todos los pedidos de todos los solicitantes
   del proyecto seleccionado (no solo los propios -- decisión explícita,
   para coordinar entre varios ingenieros del mismo proyecto), con
   pestañas de filtro por estado. Cada fila propia y pendiente tiene el
   botón "Cancelar".

### Panel de aprobación (`app/admin-tecnico/`)
Tabla tipo Excel, agrupada por proyecto (admin-técnico ve todos los
proyectos, sin restricción de `usuario_proyectos`). Columnas: código
insumo, insumo, UM, cantidad, fecha pedido, fecha requerida, observaciones,
soporte (link), urgente (badge), ítem (link a
`/presupuestos?presupuestoId=X`, sin resaltar el ítem exacto todavía --
pendiente decidir cómo), solicitado por, aprobar/rechazar. Aprobar/rechazar
actúa sobre **una fila**, no sobre todo el grupo. Actualización optimista
(la fila desaparece de la lista al resolver, sin esperar recarga).

### RLS
`pedidos_insumos` tiene RLS con una función helper
(`usuario_tiene_acceso_a_item`) que reutiliza las mismas tablas de
permisos que el resto de la app. INSERT exige que `solicitado_por` sea el
usuario autenticado. UPDATE (aprobar/rechazar) exige `admin_insumos` o
`es_admin`. DELETE está permitido SOLO para el propio solicitante y solo
mientras `estado = 'pendiente'` (ver "Cancelar pedido" arriba) -- fuera de
eso, un pedido resuelto se conserva como registro histórico, sin DELETE
posible.

### Riesgos resueltos (auditoría original, ver historial de esta sesión)
La auditoría inicial identificó 5 riesgos; el usuario decidió cómo
resolver los primeros 3 juntos con un solo cambio de diseño:

- ✅ **Race condition del tope de cantidad**: resuelto descontando
  pendiente+aprobado del disponible (ver "Tope de cantidad" arriba), no
  con un lock transaccional -- en cuanto un pedido entra como pendiente,
  el disponible baja para todos de inmediato. Sigue existiendo una
  ventana teórica de milisegundos si dos INSERTs llegan exactamente
  simultáneos (no es 100% atómico), aceptada explícitamente como
  suficiente.
- ✅ **`resolverPedido` no re-chequeaba el tope al aprobar**: ya no hace
  falta -- si el disponible siempre descontó lo pendiente, dos
  pendientes nunca pudieron sumar más del tope en primer lugar.
- ✅ **`crearPedido` traía hasta 1000 filas para revalidar**: reemplazado
  por `disponible_insumo_item`, consulta puntual (un insumo, un ítem).
- ✅ **Versión de los ítems de una requisición**: `crear_requisicion` exige
  que TODOS sean de la versión vigente (20261228000000).
- ✅ **"No hay forma de cancelar/editar un pedido pendiente"**: resuelto
  con cancelar (no editar, decisión explícita -- ver "Cancelar pedido").

## Identidad visual y UI (implementado)

Rediseño con tono azul de marca (extraído del logo real de CONYCA,
`#3E70A1`, convertido a OKLCH porque el tema usa Tailwind v4 con
`@theme inline` sobre variables OKLCH en `globals.css`):

- `:root`/`.dark` en `globals.css`: `--primary`, `--ring`, `--accent`,
  `--sidebar-primary`, `--sidebar-accent` pasaron de gris puro
  (`oklch(x 0 0)`, cero saturación) a variantes del azul de marca. Se
  propaga solo, sin tocar componente por componente, a botones, focus
  rings, e ítems activos del sidebar en toda la app.
- Logo (`public/logo-conyca.png` completo,
  `public/logo-conyca-icono.png` solo el triángulo) en el header del
  sidebar -- alterna entre logo completo y solo ícono según
  `group-data-[collapsible=icon]`, mismo patrón que ya usaba el sidebar
  para el chevron de los grupos.
- Botón de cerrar sesión: ya no vive suelto arriba del sidebar --
  `handleLogout` se extrajo de `LogoutButton` a una función standalone
  (usa `window.location.href` en vez de `router.push`+`router.refresh`
  porque una función fuera de un componente no tiene acceso al hook
  `useRouter`) e integrado como ícono con tooltip junto al nombre del
  usuario, en el footer del sidebar.
- `SidebarInset` necesitaba `min-w-0` -- sin eso, cualquier página con
  contenido ancho (ej. `PresupuestoTable`) empujaba el layout ENTERO
  fuera del viewport en vez de generar scroll horizontal contenido
  dentro de la página misma (síntoma: "toca cerrar el sidebar para que
  quepa la tabla"). Complementado con `overflow-x-auto` (antes
  `overflow-hidden`) en el wrapper de `PresupuestoTable`.
- `presupuesto-table.tsx`: encabezado pasó de `bg-muted/50` (gris) a
  `bg-primary text-primary-foreground` (azul de marca), igual
  tratamiento que `admin-tecnico`/`admin-insumos`. Acentos hardcodeados
  (`bg-amber-100`, `bg-blue-100`) migrados a variables del tema
  (`bg-accent`) donde tenía sentido -- el badge ámbar de "Pendiente de
  aprobación" se dejó tal cual, porque ámbar-como-advertencia es una
  convención de color independiente del azul de marca.
- `admin-insumos` (`app/(app)/presupuestos/admin-insumos/page.tsx`)
  rediseñada como tabla tipo Excel, mismo patrón visual que
  `admin-tecnico`: pestañas de filtro (Pendientes / Aprobadas /
  Rechazadas) en vez de mostrar solo pendientes fijo. Para
  aprobadas/rechazadas, tabla de solo lectura con trazabilidad: código
  de insumo asignado en el maestro (`codigo_maestro_asignado`), quién
  resolvió (`resuelto_por`, cruzado a mano contra `perfiles` -- misma
  razón que con `solicitado_por`: son FKs paralelas hacia `auth.users`,
  no hay FK directa `solicitudes_insumos → perfiles`) y cuándo
  (`resuelto_at`).
- Proyecto en presupuestos ahora **auto-carga** su presupuesto único al
  seleccionarse (usa "Presupuesto único por proyecto", así que no hay
  ambigüedad de "cuál") -- se eliminó el popup/tarjeta que antes pedía
  clic en "Continuar".

## Selector de proyecto en el encabezado

La landing, la cookie y el provider son los de "Landing de proyecto y menú
reorganizado" (más abajo). Además del botón del sidebar, las páginas que
trabajan sobre un proyecto (Presupuestos, Requisiciones, Inventario, Salidas, Entradas)
tienen `SelectorProyecto` en su encabezado (`components/selector-proyecto.tsx`,
también dentro de `components/encabezado-pagina.tsx`): usa el mismo
mecanismo (`seleccionarProyecto` + `router.refresh()`), es solo un atajo.
Al hacer el merge con `lcpr` se descartó la landing propia de `spr`
(`proyecto-actual-provider.tsx`, `inicio-view.tsx`).
El proyecto se muestra como "001-900-CS-YOP-MALECÓN" (número + código,
`etiquetaProyecto` en `lib/proyecto-actual.ts`; decisión del usuario,
2026-11-09: en CONYCA se usa el código, no el nombre). El nombre solo sale en
la tarjeta de /inicio si es distinto del código.

## Proveedores `/almacen/proveedores` (implementado)

Tabla tipo Excel sobre `proveedores` (~400 filas, se traen todas y se
filtran/ordenan en el cliente) con edición en línea por celda
(`components/proveedores-view.tsx`, validación compartida en
`lib/proveedores.ts`, usada en cliente y otra vez en el servidor).

- Sin textos montados: `table-fixed` + ancho fijo por columna + `truncate`
  con el texto completo en `title`. ID y Proveedor fijos al hacer scroll.
- Tabla o tarjetas se decide con **container query** (`@container` /
  `@3xl:`), no con breakpoint de pantalla: con el sidebar abierto en una
  tablet quedan ~460px y la tabla no sirve.
- Si un valor no valida y el usuario hace clic afuera, se descarta (no se
  retiene el foco -- eso "atrapaba" la celda). El foco tras error se da en
  un efecto porque el input sigue `disabled` justo después del await.
- Permisos: ver = pestaña `almacen.proveedores`; crear y editar = acción
  `editar_proveedores` (o Administrador), en la matriz de Roles; por defecto
  la tiene Líder Compras. Políticas RLS `proveedores_update` /
  `proveedores_insert` con la misma regla
  (`20261006000000_accion_editar_proveedores.sql`). RLS no da error al
  bloquear un UPDATE (0 filas), por eso las actions revisan que vuelva la fila.
- También se editan desde la tarjeta del proveedor en **Generar orden de
  compra** (`components/tarjeta-proveedor-oc.tsx`, action
  `actualizarDatosProveedor`: varios campos en un UPDATE, valida todo antes
  de escribir). Guarda en `proveedores` y actualiza la tarjeta, de donde la
  orden en curso toma teléfono/ciudad/correo; el PDF lee NIT, dirección y
  contacto de `proveedores`. La cuenta bancaria vive en Terceros (20261223000000).
- Sin borrado de proveedores.
- Ojo con los datos: hay nombres con tildes/eñes mal codificados en la base
  (ej. `FERRETERÃA`, `ACUÃ‘A`) -- vienen así de la carga original.

## Tablas tipo Excel y encabezado estándar (implementado)

- `components/tabla-excel.tsx` (`TablaExcel`, `PaginacionExcel`): diseño de
  Proveedores como componente de SOLO presentación (el filtrado/orden/
  paginación los hace cada página). Lo usan Maestro de insumos y el Catálogo
  de MO/equipo (`admin-mo`). Proveedores todavía tiene su propia copia (con
  edición en línea) -- pendiente unificar.
- `components/encabezado-pagina.tsx`: menú + título + subtítulo + (opcional)
  `SelectorProyecto`. Inventario y Salidas ya usan el proyecto del header.
- Nuevo proveedor: `crearProveedor` asigna `PV####` (siguiente número) y
  reintenta si choca con `proveedores_id_prov_key` (UNIQUE, aplicado).

## Rendimiento: índices y hallazgos (2026-09-30)

Detalle completo en `REPORTE-cambios-y-rendimiento.md`. Lo no obvio:
- `ORDER BY col <-> término LIMIT n` (todas las `buscar_*_candidatos`) solo
  usa índices **GiST** de trigramas; los GIN no sirven para ordenar. Se
  agregaron (93 ms -> 5 ms). Cualquier búsqueda nueva por similitud con
  ORDER BY necesita GiST.
- FKs sin índice hacían que borrar en cascada fuera O(padres × hijos); se
  indexaron (`20261004200000_indices_rendimiento.sql`, aplicada).
- Catálogos (resuelto, `20261005100000_seguridad_catalogos.sql`):
  `maestro_insumos` UPDATE exige `aprobar_insumos`; `mano_obra_categorias` /
  `equipo_categorias` se leen con sesión y se escriben con
  `aprobar_mano_obra`. `apu`, `item_apu`, `apu_import_revision` y
  `transporte_precios`: ver "Seguridad de APU" (2026-10-08).
- Ninguna función de `public` es ejecutable sin sesión
  (`20261005200000_funciones_sin_anon.sql`, y otra vez `20261227000000`: 16
  funciones creadas después habían quedado con EXECUTE a PUBLIC). Desde
  `20261227000000` las funciones nuevas nacen sin PUBLIC (`alter default
  privileges for role postgres revoke execute on functions from public`); si
  una función nueva la llama la app, darle `grant execute ... to authenticated`. `test_fase1_compras` (prueba que inserta datos) sin permiso
  para nadie -- pendiente decidir si se borra.
  **Ojo: una función que se usa DENTRO de una política (RLS o Storage) también
  necesita `grant execute ... to authenticated`, aunque empiece por `_`**: la
  política se evalúa con los permisos de quien consulta. Pasó el 2026-11-12:
  `terceros_rut_select` llamaba a `_puede_ver_rut` sin ese permiso y, como las
  políticas de lectura de Storage se juntan para todos los buckets, abrir una
  póliza fallaba con "permission denied for function _puede_ver_rut"
  (arreglado en `20270101001500`). Pasó otra vez el 2026-11-26: `terceros_cuentas_select` empezó a
  llamar a `_puede_revisar_cuentas` y Terceros dejó de abrir (arreglado en `20270101007300`). Antes de
  aplicar una política nueva, revisar `has_function_privilege('authenticated', '<función>', 'execute')`
  de cada función que llame.
- Permisos fallan CERRADO: si `permisos_rol_usuario` falla, el middleware
  niega el acceso (solo rutas libres) y no lo guarda en su caché de 30 s.
- Middleware usa `getClaims()` (JWT ES256 validado localmente), no
  `getUser()`. Las server actions leen el usuario con `obtenerUsuarioId()`.
- **Memoria de la base (2026-11-25, `20270101006300`)**: la base (plan Free,
  ~450 MB) se quedó sin memoria y usó swap: todo lento y consultas canceladas. La
  memoria se iba en PLANEAR políticas anidadas (anexos -> requisiciones -> pedidos
  -> ítems/OC/pagos, cada una con sus políticas): 49 MB para leer los anexos de una
  requisición, 57 MB para abrir CUALQUIER archivo de Storage (las políticas de
  lectura de `storage.objects` se juntan para todos los buckets). Regla: si una
  política lee otra tabla con RLS (sobre todo en `storage.objects`), esa lectura va
  en una función plpgsql `stable security invoker` que devuelve el conjunto
  (`col in (select f())`): no se expande en el plan y, por ser INVOKER, aplica las
  mismas políticas (se ve lo mismo). Medir con
  `explain (analyze, memory, summary)` como `authenticated`. Las demás políticas de
  lectura de Storage (actas, contratos, dispersores, OC, entradas, pólizas, pagos
  administrativos, SINCO, RUT) pasaron igual en `20270101006400`: abrir un archivo
  bajó de 16 MB / 219 ms a 1 MB / 2 ms de plan (29 usuarios, mismos archivos). No probar
  consultas completas con las políticas viejas en horario de oficina: cada una
  tardaba 20-40 s y frenó la app (2026-11-25, 8:15-8:23).
- **Políticas RLS: nada de funciones de permiso por fila.** Lo que no depende
  de la fila va envuelto en `(select f(...))` (se evalúa una vez por consulta)
  y "¿puede ver el proyecto?" se escribe
  `proyecto_id in (select public.proyectos_visibles((select auth.uid())))`, no
  `usuario_puede_ver_proyecto(uid, proyecto_id)` (misma respuesta, verificado).
  Tablas hijas: `exists (select 1 from padre where padre.id = padre_id)` (la
  subconsulta ya aplica la política del padre). "¿Puede editar el proyecto?":
  `proyecto_id in (select public.proyectos_editables((select auth.uid())))`.
  Si la columna admite null (`presupuestos.proyecto_id`), el caso null se
  agrega con la función vieja envuelta: `(select f((select auth.uid()), null::uuid))`.
  Actas (`actas`, `acta_lineas` y el bucket `actas`) pasaron al mismo patrón en
  `20261112400000_rendimiento_rls_actas.sql` (antes `puede_ver_actas` por fila).
  Ya no queda ninguna política por fila en `public` ni `storage`:
  Contratos (`20261012100000_rendimiento_rls_contratos.sql`, 2.000 solicitudes
  2.122 ms -> 8 ms) y todo lo demás (`20261012200000_rendimiento_rls_resto.sql`).
  Medido con 2.000 requisiciones / 6.000 líneas, 1.000 OC, 3.000 salidas
  (admin / usuario con rol de un solo proyecto): `requisiciones_vista` 500
  filas 2,9 s / 12,5 s -> 52 / 70 ms; `pedidos_insumos` 2,3 s / 12 s -> 73 /
  20 ms; órdenes de compra 0,9 s -> 22 / 6 ms; líneas de OC 2,1 s -> 5 ms;
  salidas 1,4 s -> 3 ms. Las mismas filas antes y después, y 1.292
  comparaciones de lectura, UPDATE e INSERT para 19 usuarios reales y
  simulados sin diferencias. `usuario_tiene_acceso_a_item`,
  `usuario_puede_ver_proyecto` y `usuario_puede_editar_proyecto` siguen
  existiendo (las usan RPC como `crear_requisicion` o `inventario_proyecto`, y
  el caso null de presupuestos), pero ninguna política las llama por fila.
- **Pruebas de volumen en transacción revertida (`do $$ ... raise exception`
  con los tiempos): los contadores NO se revierten.** Insertar filas de prueba
  avanza las secuencias/identity aunque se haga rollback (pasó:
  `contratos.numero` saltó a 6001 y hubo que renumerar). Mejor dar `numero` /
  `codigo_consecutivo` explícitos (p. ej. desde 9.000.000) en `requisiciones`,
  `ordenes_compra`, `pedidos_insumos`, `contratos`, `entradas_almacen`; si no,
  guardar el valor de la secuencia y restaurarlo (`setval` / `restart with`).
  Al terminar, revisar que `last_value` = `max(numero)`. Para insertar sin
  disparar triggers ni FKs: `set local session_replication_role = replica`.
- **Límites de la API que fallan en silencio o con listas largas**: cada
  respuesta se corta en 1000 filas (también las RPC que devuelven filas): lo
  que pueda crecer se trae con `traerTodo` (orden que termine en `id`). Y
  `.in("col", ids)` va en la URL: con cientos de ids falla; partir en tandas
  de ~100, o mejor filtrar en la misma consulta (embed `!inner`, como el
  filtro por insumo de requisiciones, `SELECT_REQUISICIONES_CON_INSUMO`).
  Revisión de requisiciones agrupadas: `20261010100000_rendimiento_requisiciones.sql`.
- **Guardar en lote la revisión de APU** (`resolverLineasRevisionEnLote`):
  lecturas en tandas de 150 ids (con 650 en un `.in()` daba 400 y no se
  guardaba nada), precios y presentaciones una vez por insumo, `item_apu` en
  inserts de 300 con el id generado en el servidor (todas las filas con las
  mismas columnas: en un insert en bloque la clave que falta queda NULL y
  `factor_unidad` es NOT NULL), y el update de cada línea de revisión 25 a la
  vez. Prueba con cliente falso en `tests/resolver-revision-lote.test.ts`.

## Reglas transversales (auditoría de casos borde, 2026-10-01)

- **Fechas sin hora** (`date`: fecha_requerida, fecha_entrega...): mostrarlas
  con `formatearFechaSinHora` (`lib/fechas.ts`), nunca con
  `new Date("AAAA-MM-DD").toLocaleDateString()` (en Colombia, UTC-5, salía
  un día antes). "Hoy" = `hoyColombia()`, no `toISOString()`. En SQL la base
  corre en UTC: usar `(now() at time zone 'America/Bogota')::date`, no
  `current_date` (`20261006300000_fechas_colombia.sql`). Lo que se renderiza
  en el servidor (PDF de OC) necesita `timeZone: ZONA_HORARIA`.
- **Fechas siempre dd/mm/aaaa** (decisión del usuario, 2026-10-21). Campos:
  `CampoFecha` (`components/ui/campo-fecha.tsx`), nunca `<Input type="date">`
  (el navegador en inglés lo muestra mm/dd/aaaa). Mismo valor "AAAA-MM-DD" y
  mismo `onChange(e => e.target.value)`; `contenedorClassName` para el ancho,
  `sinEstilo` para formularios con su propia clase; el botón abre el
  calendario del navegador. Para mostrar: `formatearFechaSinHora` y
  `formatearFechaHora` (`lib/fechas.ts`), nunca `toLocaleDateString("es-CO")`
  sin opciones (da "5/10/2026") ni `dateStyle: "short"` (da "5/10/26").
- **Cantidades de requisiciones, órdenes de compra, entradas y salidas: solo
  enteros** (decisión del usuario). Todo el flujo igual, para que nunca
  quede un saldo decimal imposible de recibir o sacar. Campos de texto:
  `leerCantidadEntera` (`lib/numeros.ts`: "1.500" = 1500, "1,5" se rechaza);
  campos numéricos: `step="1"` + `Number.isInteger`. Las server actions lo
  revalidan con `esCantidadEnteraPositiva`. Precios y porcentajes sí admiten
  decimales. Las cantidades del APU (por unidad) también.
- **Generar OC avisa sobrecosto** (decisión del usuario, 2026-11-08; antes
  avisaba con 3 veces el `vr_unitario` del maestro): en cada línea y al crear
  la orden (confirmación) si el precio, por unidad del insumo, pasa más de 10 %
  el precio promedio de compra (`precioPromedio`, de `precios_efectivos_insumos`:
  últimos 6 meses, si no todo el histórico, si no el maestro; sin IVA). Mismo
  umbral que la notificación a quien aprueba pagos
  (`trg_notificar_precio_sobre_efectivo_oc_item`). Ya no avisa precios por debajo.
- **Retirar una OC pendiente**: `cancelar_orden_compra` acepta órdenes
  pendientes de quien las creó o de quien tenga `cancelar_oc`
  (`20261006400000_retirar_oc_pendiente.sql`); en pantalla el botón dice
  "Retirar". Las aprobadas siguen exigiendo `cancelar_oc` y sin entregas.
- **Cambios de estado**: toda acción que resuelve algo (aprobar/rechazar
  requisiciones, rechazo de Compras, rechazar solicitudes de insumo/MO/
  equipo) filtra por el estado esperado en el mismo UPDATE
  (`.eq("estado", "pendiente")`) y revisa que vuelva la fila. Si no, una
  pantalla abierta un rato podía aprobar algo ya cancelado o rechazar algo ya
  aprobado y en uso.
- **"Descartar y cargar otro"** en Presupuestos borra el presupuesto completo:
  pide confirmación, espera el resultado, y `EliminarPresupuesto` se niega si
  hay requisiciones.

## Auditoría de producción (2026-10-02)

- **Corregido**: `cargarVersion` y `crearNuevaVersion` traían solo 1000 ítems
  (presupuestos grandes se veían incompletos y la versión nueva perdía
  ítems); ahora usan `traerTodo`. Igual `listarRevisionLote` y
  `listarRevisionPorItems`.
- **Corregido**: copiar un APU (`crearNuevaVersion`, `copiarApuParaItem`,
  `copiarApuStandalone`) solo copiaba las columnas de insumo: se perdían las
  líneas de mano de obra, equipo, transporte y herramienta menor. Ahora
  copian `COLUMNAS_COPIA_ITEM_APU`.
- **Corregido** (lo encontraron las pruebas): valores en letras. "UNO PESO",
  "VEINTIUNO MIL", "TREINTA Y UNO MILLONES" -> UN / VEINTIÚN / TREINTA Y UN;
  "veintidos/veintitres/veintiseis" sin tilde; desde mil millones salía
  "UNDEFINED MILLONES"; 1,996 daba "100 centavos".
- **Corregido** (`20261017000001_acceso_proyecto_funciones.sql`):
  `resumen_ejecucion_proyecto` y `registrar_salida_almacen` (SECURITY
  DEFINER) no revisaban acceso al proyecto. Envoltura con el nombre de
  siempre + original renombrada con "_" (sin EXECUTE para usuarios).
- **Resuelto (2026-10-08)**: escribir en `apu`, `item_apu`,
  `apu_import_revision` y `transporte_precios` exige `editar_presupuestos`
  (ver "Seguridad de APU"). `crearNuevaVersion` ya es una transacción
  (`crear_nueva_version`, 20261228300000).

## Unidades: presentación de insumos y conversión (2026-10-05)

Problema: el maestro tiene "CEMENTO X 50 KG" con u_m UND y precio del bulto;
un APU con "cemento 8,5 kg" enlazado a ese insumo costaba 8,5 bultos. Y Compras
no podía distinguir 50 m de 50 rollos.

- **Presentación** (`maestro_insumos.unidad_uso` + `contenido`): 1 u_m trae
  `contenido` de `unidad_uso` (1 bulto = 50 KG). u_m sigue siendo la unidad de
  compra y del precio. La define quien aprueba insumos: Maestra de insumos
  (columna, filtro, editor, "Revisar sugerencias" leídas del nombre con
  `sugerirPresentacion`) y Aprobación de insumos (campos "trae").
- **`lib/unidades.ts`**: `normalizarUnidad` ("UNIDAD - UND", "und", "ML",
  "m²"...), `compararUnidad(unidadLinea, insumo)` -> igual / conversion
  (factor = contenido) / distinta / sin_dato, `unidadesDeCompra` (redondea
  hacia arriba). Con pruebas en `tests/unidades.test.ts`.
- **Línea de APU** (`item_apu.unidad`, `factor_unidad`): el precio del insumo
  se divide por el factor; `precio_unitario_congelado` ya se guarda dividido
  (en la unidad de la línea). Todo insumo entra por `agregarInsumoApu`
  (`unidadLinea`, `confirmarUnidad`) o por el insert masivo del import; los
  dos usan `compararUnidad`. Unidad **distinta** = no se guarda: el automático
  queda pendiente y en la revisión el candidato sale "no cuadra" con casilla de
  confirmación ("la cantidad ya está en <u_m>", factor 1). Cambiar la
  presentación después NO toca líneas existentes (como el precio congelado).
- **Aviso de líneas** (`presupuesto_items.lineas_apu_oficial`): cuántas líneas
  traía el bloque del ítem en la hoja APU. Si el APU guardado (sin pendientes)
  tiene otra cantidad: banner ámbar + etiqueta "N de M líneas". No bloquea.
- **Conversión manual en el APU**: si la unidad no cuadra y el maestro no
  tiene presentación, en la revisión se escribe "1 caja = 1,44 m²"
  (`conversion` en `agregarInsumoApu` y resolvedores) y, si quien la escribe
  aprueba insumos, se puede guardar también en el maestro. En el editor de
  APU, "conversión" en cada línea de insumo (`actualizarConversionLineaApu`,
  recalcula el precio congelado con el factor nuevo).
- **Requisiciones y compras** (`20261026000000_unidades_compras.sql`): la
  requisición va en la unidad del presupuesto (ahí vive el cupo); de la OC en
  adelante (proveedor, precio, entradas, inventario, salidas, pagos) todo en
  unidad de compra. `pedidos_insumos.factor_unidad` (trigger, desde la línea
  del APU) es la conversión SUGERIDA; `ordenes_compra_items.factor_unidad` es
  la conversión REAL de cada compra, que Compras puede cambiar en Generar OC
  (columnas Solicitado / Conversión / Cantidad / UM / Equivale a).
  `_comprado_pedido` = Σ cantidad × factor de cada línea de orden (en la
  unidad de la requisición). Del presupuesto se descuenta
  `greatest(pedido, comprado)` (`_comprometido_insumo_item`): se piden 20 kg,
  se compra 1 bulto de 50, cuentan 50 kg. `crear_orden_compra` deja comprar
  hasta `ceil(pendiente / factor)` unidades y rechaza una línea ya completa.
  Completa = comprado ≥ pedido. Sin ampliación de cupo por ahora: si el
  redondeo agota el cupo, se usa lo de bodega o una versión nueva.
  `_resumen_ejecucion_proyecto_base` reporta todo en unidad de compra.
- **Maestro estandarizado al aprobar** (`aprobarSolicitudInsumo`): tipo del
  catálogo (`CATEGORIAS_APU`), u_m con el texto estándar (`unidadMaestro` /
  `UNIDADES_MAESTRO`: "m³" -> "METRO CUBICO - M3"), agrupación obligatoria
  (de las que ya existen, `listarAgrupacionesInsumos`) e IVA 0/5/19
  (`vr_neto` = precio × (1 + IVA)); `vr_unitario` es SIN IVA. Antes entraban
  "INSUMO", "m³", sin agrupación y $1.000 de prueba (19 insumos usados en 283
  líneas de APU). `sugerirPresentacion` ya no toma medidas ("1.22 X 2.44 M",
  "30 X 60 CM") ni días/horas como contenido.
- **Corregido de paso**: la versión de `crear_orden_compra` con anticipo
  (lcpr) volvía a contar órdenes RECHAZADAS como ya compradas (regresión de
  20261006100000); ahora no.

## Sin presentación en el maestro; solicitudes de insumo sin repetir (2026-11-11)

Decisión del usuario: la conversión depende de lo que se compre, no del
insumo (hoy un rollo de 50 m, mañana uno de 100 m), así que el maestro ya no
guarda presentación. Lo de "Presentación" de la sección anterior queda como
historia: `unidad_uso` / `contenido` siguen en la tabla (4 insumos) y
`compararUnidad` todavía los lee, pero ninguna pantalla los escribe.
- **Aprobación de insumos** (pantalla y Excel, decisión final del usuario
  2026-11-11): se elige la UNIDAD DE COMPRA (viene la del presupuesto) y el
  precio es por esa unidad; el nombre debe decir la presentación ("TELA VERDE
  ROLLO X 100 M", "DURMIENTE 5 X 5 X 3 M"). No deja aprobar un nombre que ya
  existe. Si la unidad de compra es otra que la del presupuesto (m contra
  rollo), aprobarSolicitudInsumo llama `devolver_lineas_para_conversion`
  ANTES de aprobar: esas líneas se sueltan de la solicitud (el disparador no
  las mete al APU) y vuelven a "pendiente" con el insumo como único candidato
  y `apu_import_revision.convertir_insumo_id`. El ingeniero las ve en Revisar
  pendientes › "Falta conversión" (amarillo, una tarjeta por insumo, "1 rollo
  = [100] m" leído del nombre) y le llegan la campanita
  (`insumo_por_convertir`) y Mis pendientes (mismo tipo, `/presupuestos?revisar=1`
  abre la revisión). Las líneas con unidad no reconocida ("Ins") toman la
  elegida. Solicitud hecha a mano desde el editor en otra unidad: no se crea
  su línea ni hay aviso (pendiente). Migración `20261231999900` (no se puede
  correr dos veces: el parche de `_pendientes_de` falla la segunda).
  (Ese mismo día se probaron y descartaron: conversión escrita en el nombre al
  aprobar, y unidad fija del presupuesto.)
- **APU** (desde 2026-12-04 también en el insumo, ver "La conversión vive en el insumo"): la conversión vive en la línea (`item_apu.factor_unidad`) y
  solo hace falta con insumos viejos del maestro en otra unidad; el editor y
  la revisión del import la proponen si el nombre dice cuánto trae ("X 50 KG"). Se quitó
  "Guardar también en el maestro". **OC**: sin cambios ("UM disponible").
- **Maestra**: sin columna, filtro, editor ni "Revisar sugerencias" de presentación (editar el insumo sí: ver "Editar un insumo en la Maestra").
- **Solicitudes repetidas**: "No existe — crear solicitud" guardado línea por
  línea creaba una solicitud por línea (Malecón: 24 de "Repisa ordinario
  3 m"). Ahora `solicitudInsumoParaLinea` reutiliza la pendiente con la misma
  descripción y unidad, y `enviar_insumos_sin_sugerencias` igual
  (`20261231999700`). Solo se reutilizan solicitudes que YA tienen líneas del
  import: una hecha a mano desde el editor de APU no tiene líneas y, si se le
  colgaran, al aprobarla no se crearía su línea manual.
- `20261231999500`: el disparador crea una línea de APU por línea del import
  (con SU cantidad) y la enlaza por el id del insert; antes, el mismo insumo
  dos veces en un APU dejaba las dos revisiones enlazadas a la misma fila.
  `20261231999600` junta las repetidas que ya había (va después).

## Editar un insumo en la Maestra (2026-11-27)

`20270101007800_editar_insumo_maestra.sql` (reversa en `supabase/reversa/`), decisiones del usuario. En
`/presupuestos/insumos`, doble clic en un insumo abre la ventana (`VentanaDetalle`) con lo que la tabla no
muestra (valor del maestro sin IVA, IVA, valor con IVA, excluye IVA, IVA descontable, última modificación) y
el botón **Historial**; quien tiene la acción `aprobar_insumos` (o el Administrador) ve además **Editar**
(`components/editar-insumo-dialog.tsx`).
- Se editan nombre, tipo (catálogo `CATEGORIAS_APU`), unidad de compra (`UNIDADES_MAESTRO`), agrupación (de las
  que ya usa el maestro), valor unitario SIN IVA (formato colombiano o fórmula, más de $ 1), IVA 0/5/19, excluye
  IVA e IVA descontable: las mismas reglas que al aprobar un insumo nuevo, en `lib/editar-insumo.ts`
  (`validarEdicionInsumo`, `cambiosInsumo`; pruebas en `tests/editar-insumo.test.ts`), revisadas otra vez en
  `editarInsumoMaestra` (`app/(app)/presupuestos/insumos/actions.ts`, devuelve `ResultadoAccion`), que además
  no deja un nombre igual al de OTRO insumo y manda solo lo que cambió (más `usuario_modificacion` = nombre
  del perfil y `fecha_modificacion`). `vr_neto` lo sigue poniendo `maestro_insumos_vr_neto`.
- **El código no se cambia**: `trg_insumo_codigo_fijo` lo exige en la base.
- **Cambiar el precio no toca los APU**: las líneas con precio congelado siguen igual; las que no lo tienen lo
  toman cuando su APU se recalcula. La tabla sigue mostrando el precio vigente (promedio de compras; el del
  maestro solo sin compras). Cambiar la unidad avisa que las líneas de APU, requisiciones y compras conservan
  su unidad y conversión.
- **Historial** tipo `insumo` (`trg_historial_insumo`, SECURITY DEFINER): `creado` al entrar al maestro y
  `editado` con los campos que cambiaron (sin `vr_neto` ni quién/cuándo); `datos.descripcion` = "código ·
  nombre" da la referencia en Admin › Auditoría. Lo ve quien tiene la Maestra, Aprobación de insumos o
  `aprobar_insumos` (`historial_entidad`, parche por texto).

## Borrar insumos e insumos pedidos que ya existen (2026-12-07)

`20270101010300_borrar_insumo_y_nombres.sql` (reversa en `supabase/reversa/`; va ANTES del código: la lista de Aprobación
de insumos llama `insumos_por_nombre`). Caso: Ricardo pidió como nuevos 13 insumos que ya estaban en el maestro con el
mismo nombre (Pulidora angular industrial de 7"...) y quedaron trabados: no se dejan aprobar con un nombre que ya existe.
- `insumos_por_nombre(nombres)` (INVOKER): el insumo del maestro con el mismo nombre según `_clave_linea_apu` (sin
  mayúsculas, tildes ni puntuación). En TS `insumosExistentesPorNombre`.
- **Aprobación de insumos**: la solicitud que ya existe sale con el aviso y "Usar el del maestro"
  (`aprobarSolicitudConInsumoExistente`): hace lo de aprobar sin crear el insumo (líneas en otra unidad a "Falta
  conversión", las demás al APU con el precio del presupuesto congelado; la requisición en espera sigue sola). Esas
  solicitudes no van en el Excel de precios.
- **Insumos nuevos de requisiciones** (extraordinaria y administrativa): "Agregar" revisa el maestro y no deja pedir lo
  que ya existe.
- **Borrar insumo** (Maestra › Editar, `eliminar_insumo`, acción `aprobar_insumos` o Administrador): no borra si se usa
  en APU, requisiciones, salidas, histórico de compras, requisiciones en espera, solicitudes o la revisión de
  presupuestos (dice dónde); lo quita de los candidatos guardados y deja el evento `eliminado` (con la fila completa) en
  el historial del insumo.

## Requisiciones en la unidad de compra (2026-11-23)

`20270101005400_unidades_requisiciones_y_oc.sql` (reversa en `supabase/reversa/`), decisiones del usuario:
- **La requisición se pide en la unidad de la maestra** (rollos), no en la del APU (metros). La base
  sigue guardando `pedidos_insumos.cantidad` en la unidad del APU y el **tope no cambia**
  (`disponible_insumo_item`, en la unidad del APU). La app convierte (`lib/requisicion-unidades.ts`):
  lo disponible = unidades de compra COMPLETAS hacia abajo (250 m con rollos de 100 = 2 rollos);
  lo pedido = n × `factor_unidad` de la línea del APU (`insumosEnUso` en `almacen/actions.ts`,
  también al modificar y en extraordinarias). La base exige que la cantidad sea un número entero de
  unidades de compra (`_cantidad_compra_entera` + `_factor_pedido`, en `crear_requisicion`,
  `modificar_requisicion` y `crear_requisicion_extraordinaria`). Detalle, Excel del registro y
  Generar OC muestran la cantidad en la unidad de compra (`LineaRequisicion.cantidad`;
  `cantidadUso` = la guardada).
- **Conversión de unidad pendiente**: línea de insumo del APU en una unidad conocida distinta de la
  del insumo y con factor 1 (`conversionPendiente` / `_conversion_pendiente`, mismo criterio que
  `lineaNecesitaConversion`). No se puede pedir; sale en Mis pendientes de quien edita presupuestos
  (`conversion_pendiente`, enlace `/presupuestos?conversion=1`, que lista las líneas con "Abrir APU")
  y en el editor de APU como botón ámbar "Falta conversión" (el de siempre ahora es un botón visible).
  `_unidad_normal` / `_unidad_limpia` / `_unidad_reconocida` = `normalizarUnidad` en SQL (mismos
  sinónimos; si se cambian en `lib/unidades.ts`, cambiarlos también ahí).
- **Cambiar la conversión después de pedir** (`20270101005600`, encontrado en las pruebas): cada
  requisición guarda su cantidad con la conversión con que se pidió. `_comprometido_insumo_item` y el
  `v_previa` de `modificar_requisicion` la pasan a la unidad ACTUAL de la línea (cantidad / su factor ×
  el de hoy); antes, cambiar "1 und" a "1 und = 2 m" dejaba pedir de más. Modificar requisición
  muestra lo pedido con su propia conversión (`LineaRequisicion.cantidad`). Una conversión 1 a 1 deja la
  línea en la unidad del insumo (si no, quedaba como conversión pendiente).
- **Generar OC sin columna Conversión**: un rollo de 50 m y uno de 100 m son insumos distintos. La
  orden usa siempre la conversión de la requisición (`_insertar_lineas_orden` ignora la que manda la
  pantalla). "UM disponible" (presentación) se queda, con su "cuánto trae" dentro de esa celda.

## UM disponible, excedentes de compras y las tres categorías de costo (2026-10-06)

- **UM disponible** (`generar-oc-view.tsx`, `lib/presentacion-compra.ts`,
  `20261029000000_oc_presentacion_compra.sql`): en cada línea de Generar OC,
  Compras elige una presentación (caja, rollo...) distinta de la unidad del insumo
  y escribe cuánto trae (1 caja = 2,08 m²); el sistema calcula las unidades
  completas (hacia arriba). La línea SIGUE guardando `cantidad` y `precio_unitario`
  en la unidad de compra del insumo (de ahí cuelgan Entradas, inventario, pagos y
  el precio promedio de los APU); la presentación va aparte en 5 columnas
  (`um_compra`, `conversion_compra`, `cantidad_compra`, `precio_compra`,
  `cantidad_por_um`). Entradas recibe en la presentación y la base convierte
  (`cantidad_compra` en `_registrar_entrada_almacen` / `_editar_entrada_almacen`).
  Se parchearon las versiones INTERNAS (`_...`): los envoltorios públicos llevan el
  permiso por proyecto (`_exigir_proyecto_almacen`) y no se tocan.
- **Se puede pasar de la requisición solo por el redondeo** a unidades completas
  (`crear_orden_compra`: máximo = ceil(pendiente / lo que trae cada unidad)).
- **Excedentes de compras** (`20261030000000_excedentes_de_compras.sql`): lo
  comprado de más NO se descuenta del cupo (`_comprometido_insumo_item` cuenta lo
  pedido, no `greatest(pedido, comprado)`). El costo se clasifica en tres
  categorías (para la futura pestaña de control y supervisión del proyecto), en
  la vista `v_ordenes_compra_items_costos`: **Compras** = lo pagado en la OC;
  **Requisiciones** = el costo de lo que salió en la requisición (10 m², no 11);
  **Excedentes de compras** = Compras − Requisiciones. Las líneas de un mismo
  pedido se recorren por fecha y cada una cubre lo que le falte al pedido; se
  calcula en el momento. Pago, OC e inventario no cambian (al proveedor se le paga
  todo).
- **Requisiciones compradas a medias** (`20261031000000_cerrar_saldo_requisicion.sql`):
  mientras una requisición esté abierta, el cupo cuenta lo PEDIDO completo (10),
  aunque solo se hayan comprado 8. **Cerrar saldo** (`cerrar_saldo_pedido`, botón
  en Compras > Requisiciones cuando ya hay compra parcial, y en la pestaña
  **Saldos pendientes** `/almacen/saldos-pendientes`) libera lo no comprado: reutiliza
  `rechazado_compras_at/por` (que ya hacen que el cupo cuente solo lo comprado) y
  marca `saldo_cerrado_at/por` para distinguirlo de un rechazo; avisa al ingeniero
  (notificación tipo `pedido_rechazado` con título "Saldo de requisición cerrado").
  `listar_saldos_pendientes` lista las compradas a medias con cuánto falta y los días
  desde la última compra (colores 15/30 días solo visuales; no hay cierre automático).
- **La base viva puede ir por delante de `lcpr`**: otra rama
  (`claude/tender-maxwell-iresrp`) aplica migraciones a Supabase. Antes de
  `create or replace` de una función, leer su `prosrc` vivo (MCP de solo lectura).

## Modificar una orden de compra (2026-11-05)

`20261231400000_modificar_orden_compra.sql` (decisión del usuario). Botón
"Modificar" en el detalle de la OC (acción `comprar` + proyecto) que abre
Generar OC con `?modificar=<id>` (`GenerarOCView ordenId`): agregar insumos de
las MISMAS requisiciones de la orden, quitarlos, cambiar cantidades, precios,
proveedor y datos de pago; soporte nuevo OBLIGATORIO (los de antes se conservan).
- Solo ANTES de que A&F pulse "Enviar a liquidar" en algún pago de la orden:
  `liquidacion_estado`, `enviado_liquidar_en` o `referencia` (la REF queda aunque
  se devuelva a preparación) bloquean; también dispersado o entradas de almacén
  (`_motivo_orden_no_modificable`; `orden_compra_modificable` para la pantalla).
  `modificar_orden_compra` bloquea la orden y sus pagos antes de revisarlo.
- Al guardar, la orden vuelve a POR APROBAR y sus pagos sin liquidar se BORRAN
  (no se anulan, para que no salgan dos veces); se crea el pago nuevo por
  aprobar con el total nuevo. Evento `modificada` en el historial de la OC.
- Las líneas usan las mismas reglas de crear (`_insertar_lineas_orden`, que
  ahora usa `_crear_orden_compra_sin_proyecto`); lo pendiente de cada
  requisición no cuenta lo que compra la misma orden.
- **Devolver a Compras** (`20270101003300_devolver_oc_a_compras.sql`, 2026-11-13): Gerencia
  (`aprobar_pagos`) en Aprobación de pagos, abriendo el pago de una OC aprobada (filtro Todos o
  Aprobados), mientras ningún pago se haya dispersado (y sin entradas, facturas, faltante ni saldo a
  favor). `devolver_orden_a_compras` ANULA sus pagos vivos (aunque estén en liquidación; conservan la
  REF), deja la orden por aprobar SIN pago (bandera `app.devolviendo_oc` para que `_oc_estado_pagos` no
  cree uno) y marcada `devuelta_compras_*`, y avisa a quien la creó (`orden_compra_devuelta`, también
  por correo). Compras la modifica y el pago nuevo quita la marca (`trg_oc_quitar_devuelta`).
- **Soportes después de crear la orden** (`20270101005800`, 2026-11-23, decisión del usuario): en el
  detalle de la OC, Compras (`comprar` + proyecto) tiene "Añadir soporte" (uno más) y "Cambiar" en cada
  soporte (lo borra y deja el nuevo; la app borra el archivo viejo del bucket), sin volver a aprobar ni
  tocar el pago, mientras ningún pago de la orden esté liquidado ni dispersado
  (`_motivo_soportes_orden_fijos`; `soportes_orden_editables` para la pantalla; `agregar_soporte_orden`,
  `cambiar_soporte_orden`; historial `soporte_agregado` / `soporte_cambiado`). "Eliminar"
  (`eliminar_soporte_orden`, `20270101005900`, historial `soporte_eliminado`): mismas reglas y la orden no
  se queda sin soporte (el último se cambia, no se elimina). "Modificar" conserva los
  soportes y el nuevo es opcional (solo se exige si la orden no tiene ninguno). En pagos,
  `SoportePago.todos` trae todos los soportes del documento: con más de uno dice "Ver soportes"
  (`textoVerSoporte`) y `/ayf/soporte-pago/<id>` muestra una página con la lista (`?n=k` abre uno).
- En Generar OC la empresa se llama "Empresa que compra" (antes "que factura"; misma columna `empresa_id`).

## Pruebas de Compras y Contratos (2026-11-06)

- Compras y Líder Compras ven Elaboración de presupuestos en solo lectura
  (`20261231500000`; la página oculta lo que escribe con
  `puedeEditarPresupuestos`, la base exige `editar_presupuestos`).
- Minutas y otrosí los aprueba GERENCIA, no Subgerencia (`20261231600000`):
  la acción `aprobar_minutas` y las pestañas Aprobación de contratos / de otrosí
  salieron de Subgerencia, y los textos dicen "Gerencia". Las claves internas
  (`en_subgerencia`, `devuelta_subgerencia`, eventos `*_subgerencia`) no cambiaron.
- Director de obra ve Terceros. Entradas muestra el código de la OC
  (`listar_ordenes_entradas` / `listar_ordenes_para_entrada` devuelven `codigo`).
- Ojo al cambiar un mensaje para usar `codigo`: `subir_poliza` y
  `_avisar_contratos_vencidos` fallaban porque su `select ... into` no lo traía.

## Paquete C: facturas, cierre con faltante y saldo a favor (2026-11-11)

Decisiones del usuario. Tres migraciones, en orden: `20261231999100`,
`20261231999200`, `20261231999300` (reversas en `supabase/reversa/`). La app en
vivo: solo agregan; los ajustes a funciones vivas son parches por texto exacto.
- **Facturas de la OC** (`orden_compra_facturas` + `_items`, `lib/facturas-oc.ts`,
  `components/facturas-orden.tsx`): en el detalle de la OC aprobada, Compras
  registra una factura total o, con "Factura parcial", varias con los insumos y
  cantidades de cada una (en la unidad que muestra la orden). Archivo, fecha,
  subtotal e IVA obligatorios (total = suma), observaciones opcional; no se
  borran, se anulan con motivo. Lo facturado no pasa del total de la OC. Las ve
  quien ve la orden (también Contabilidad desde el pago). El archivo va al bucket
  `ordenes_compra` (`facturas/<orden>/...`). Una OC con facturas vigentes no se
  modifica.
- **Cerrar con faltante** (`cerrar_orden_con_faltante`, vista previa
  `vista_cierre_faltante`, `components/cerrar-faltante-dialog.tsx`): OC aprobada,
  con alguna entrada y sin entrega completa. Cada línea queda en lo RECIBIDO (lo
  pedido en `ordenes_compra_items.pedido_original`; el CHECK de cantidad acepta 0
  solo así). Por eso, sin tocar otras funciones, lo que faltó vuelve a
  Requisiciones por comprar, la OC queda Entregada y Control cuenta lo recibido.
  El valor no entregado se descuenta de los pagos aún no aprobados (programado,
  solicitado, en espera; primero el saldo); lo ya pagado de más queda como saldo a
  favor. No se modifica después.
- **Saldo a favor** (`proveedor_saldos_favor`, `saldo_favor_aplicaciones`, sin
  acceso directo: solo funciones): del proveedor EN LA EMPRESA del proyecto.
  Disponible = valor − aplicado en órdenes vigentes (cancelar o rechazar la OC
  que lo usó lo devuelve solo). Pantalla Compras › Saldos a favor
  (`compras.saldos_favor`, `/almacen/saldos-favor`): Compras lo cierra con motivo.
- **Usar el saldo** (Generar OC, solo al crear; Compras marca "Usar saldo a
  favor"): `crear_orden_compra_con_saldo` envuelve a `crear_orden_compra_con_soporte`
  (sin saldo se llama la de siempre) y descuenta de los pagos de la orden
  (`pagos.saldo_favor_aplicado`; en el desglose va como otros descuentos y suma
  al valor documento). Pago en $ 0: Gerencia lo aprueba y
  `trg_pago_saldo_favor_cubierto` lo deja liquidado en $ 0 y dispersado, sin REF
  (Realizar Pagos no lo toma). Una OC con saldo aplicado no se modifica (se
  cancela y se crea otra). El PDF muestra el saldo aplicado y el valor a pagar.

## Pagos administrativos: código PA, envío a Gerencia y desglose (2026-11-11)

Decisiones del usuario. `20270101000200_pagos_administrativos_codigo.sql` (reversa en `supabase/reversa/`).
- **Cada pago (ítem del cuadro) tiene código** con el proyecto del ítem:
  `requisicion_admin_items.codigo` = 'PA-001-0001' (`_codigo_pago_admin`, contador
  `contadores_proyecto` tipo 'pago_admin', único). Lo da `_guardar_requisicion_admin`;
  al modificar el cuadro, el ítem en la misma posición y con el mismo proyecto
  conserva su código. Los ítems que ya existían lo recibieron en la migración.
  El cuadro se nombra por sus códigos (`etiquetaCuadroPa`: "PA-001-0001 y 2 más";
  sin códigos, "N° 3"). El origen del pago en Consolidado y Aprobación es el código.
  Mis pagos administrativos busca por código (lleva al cuadro).
- **"Enviar a Gerencia"** (antes "Enviar a A&F"): lo aprueba Gerencia en Aprobación de pagos.
- **Desglose en Aprobación de pagos**: el cuadro se sigue aprobando completo, pero
  `lote_requisicion_admin` trae `detalle` (código, quien factura, concepto, proyecto,
  valor, método) y la fila y la confirmación muestran cada pago (`DesglosePa`).

## Paquete E: A&F (2026-11-12)

Decisiones del usuario. `20270101000300_paquete_e_ayf.sql` (reversa en `supabase/reversa/`); solo agrega, parches por texto exacto.
- **Sin cuenta no pasa a liquidación**: `enviar_pagos_a_liquidar` salta los pagos sin `cuenta_tercero_id`
  salvo PSE (`pago_es_pse(pagos)`, campo calculado: PSE del ítem/cuadro de la requisición administrativa,
  de la OC o del contrato del acta). La app llama `enviar_pagos_a_liquidar_detalle` (dice cuántos se
  quedaron) y la ventana del pago no deja enviarlo (`puedeIrALiquidacion`).
- **Excel de liquidación**: la lista de "Liquidar sin retenciones" dice "Si" (sin tilde); al subir se
  acepta con o sin tilde.
- **Realizar Pagos**: doble clic abre el detalle (soporte del pago, documento de origen, historial,
  soporte del dispersor o comprobante). En Otros pagos pendientes, "Marcar como pagados" (PSE u otro
  medio): se escoge banco y cuenta desde la que se pagó (`cuentas_empresa`) y queda `dispersado` con la
  fecha de hoy (`dispersado_en`), `pagado_manual_por`, la cuenta en `cuenta_debitar_id` y, opcional, el
  comprobante (`pago_comprobante_*`, bucket `dispersores`, carpeta `pse/`; lo ve quien ve el pago).
  Función `marcar_pagos_pagados`, evento `pagado_otro_medio`. Otros pagos pendientes tiene "Por pagar" y
  "Pagados". "Rebotó en el banco" también los devuelve. El enlace fijo `/ayf/soporte-dispersor/<pago>`
  sirve el comprobante cuando no hay dispersor. Antes los PSE de OC y contratos caían en Bloqueados
  (esPse solo miraba la requisición administrativa).
- **RUT del tercero** (`terceros.rut_*`): al crear un tercero son OBLIGATORIOS la cuenta, la
  certificación bancaria y el RUT (`crear_tercero` lo exige; el formulario ya no tiene "Agregar su cuenta
  ahora"). Se suben a `terceros/nuevo/<uid>/` y `_rut_tercero_nuevo` lo pega. Para los que ya existen,
  `RutTercero` (`components/rut-tercero.tsx`): en la ficha (quien edita o verifica) y en la ventana del
  pago en Preparación (`gestionar_pagos`), sube a `terceros/rut/<tercero>/` y llama
  `guardar_rut_tercero`. Lo ven A&F (`_puede_ver_rut`: cuentas, gestionar pagos, algún consolidado,
  Terceros, Aprobación de pagos) con `enlaceRutTercero`.
- **Soporte de los pagos sin dispersor** (`20270101003200_soporte_pagos_pse.sql`, 2026-11-13): al
  marcar pagos como pagados (PSE en el Consolidado u otro medio en Realizar Pagos), `marcarPagosPagados`
  genera un PDF por pago con el mismo diseño del soporte del dispersor (`SoporteDispersorPDF` con
  `titulo`, `meta` y `notas`; nombre `nombreSoportePagoManual`), lo sube a `dispersores/pse/soportes/<pago>/`
  y lo registra con `guardar_soportes_pago_manual` (`pagos.pago_soporte_ruta/_nombre`). Si falla, el pago
  queda pagado y la ventana del pago ofrece "Generar soporte" (`generarSoportesPagoManual`).
  `/ayf/soporte-dispersor/<pago>` da el soporte; `?ver=comprobante`, el comprobante adjunto.
  "El pago no salió" borra la referencia al soporte.
- **"No tiene cuenta bancaria"** (`20270101001100_tercero_sin_cuenta.sql`): casilla en Nuevo tercero que
  quita la cuenta y la certificación (`p_datos.sin_cuenta`); el RUT sigue obligatorio.
- **Más de una cuenta por tercero**: ya existía (ficha del tercero › "Agregar cuenta", `editar_terceros`).
- **PSE en el Consolidado** (`20270101000400_pse_en_consolidado.sql`, mismo día, cambia lo de arriba):
  los PSE ya NO van a Realizar Pagos (`listarRealizarPagos` filtra `pago_es_pse = false`; ahí "Marcar
  como pagados" queda solo para "otro medio"). Liquidados ya no tiene los PSE: van a la pestaña **PSE**
  del Consolidado (`conteo_etapas_consolidado` trae `pse`; filtro por el campo calculado
  `pago_es_pse`). Ahí quien tiene la acción **Pagar PSE** (`pagar_pse`, por omisión Financiera; para
  tesorería) elige pagos, escoge la cuenta a debitar (las de `cuentas_empresa`; su política ya deja
  leerlas con `pagar_pse`) y los marca pagados con `MarcarPagadosDialog`
  (`components/marcar-pagados-dialog.tsx`, compartido con Realizar Pagos). Pagados pasan a Dispersados;
  ahí "El pago PSE no salió" (`deshacer_pago_pse`, con motivo) los devuelve. `marcar_pagos_pagados`: PSE
  con `pagar_pse`, otro medio con `generar_dispersores`.
- **Liquidado = fijo** (`20270101000500_liquidado_fijo.sql`): un pago liquidado se ve pero no se
  cambia (la ventana deshabilita los campos y "Observar"; `liquidar_pagos_lote` da error si cambian los
  valores y deja "sin cambios" si son iguales, así el Excel de ida y vuelta no falla; `comentar_pago` no
  deja observarlo). Para corregirlo: **"Devolver a Por liquidar"** (`devolver_pagos_a_por_liquidar`, con
  motivo; Contabilidad o Financiera; ventana del pago y pestañas Liquidados y PSE), solo si no se ha
  dispersado ni pagado. Conserva valores y REF, quita la cuenta a debitar; evento `devuelto_por_liquidar`.
- **Consolidado**: columna "Método de pago" en todas las pestañas (`metodoDePago`: PSE, o De contado /
  Crédito / Fiducia de la OC, o Transferencia) y fila en rojo si el pago está aprobado sin cuenta y no
  es PSE (`pagoSinCuenta`).

## Correos de 360 (2026-11-12)

`20270101002100_correos.sql` y `20270101002200_correos_preferencias.sql`. Los avisos de la campanita
también salen por correo, al correo con el que inicia sesión cada persona, desde
`notificaciones@conycasoluciones.com` (alias de Google Workspace; API de Gmail con cuenta de servicio y
delegación de dominio, permiso solo `gmail.send`). La llave vive en los secretos de la función de
Supabase **`enviar-correos`** (`supabase/functions/enviar-correos/index.ts`, Deno; se publica desde el
panel con "Verify JWT" apagado; `GMAIL_SA_JSON`, `GMAIL_USUARIO`, `GMAIL_REMITENTE`, `GMAIL_NOMBRE`).
- `trg_correo_notificacion` (AFTER INSERT en `notificaciones`) encola en `correos_salientes` si la
  persona tiene `perfiles.correo_avisos = 'inmediato'` (por omisión `'nunca'`) y el envío general está
  encendido (`ajustes_correo.activo`). Si falla, el aviso se crea igual.
- pg_cron `enviar-correos` cada minuto llama la función por pg_net solo si hay por enviar; la función
  toma con `tomar_correos` y marca con `marcar_correo` (solo service_role); hasta 5 intentos.
- "Abrir en 360" = `ajustes_correo.url_app` + `/notificaciones/<id>` (`app/(app)/notificaciones/[id]/route.ts`:
  marca leída y lleva a `rutaNotificacion`, `lib/notificaciones-rutas.ts`, la misma de la campanita).
- Se configura en la app: Admin › Usuarios y accesos (columna "Correos" y "Envío de correos de 360") y
  cada usuario en su menú ("Recibir avisos por correo"). `encolar_correo_prueba(correo)` para probar.
- **Qué avisos van por correo** (`20270101002300_correos_resumenes.sql`, decisión del usuario): solo los
  tipos de `ajustes_correo.tipos` (contratos, minutas, otrosí, pólizas, actas aprobadas/por facturar/
  rechazadas y autorización a otro tercero, requisiciones compradas/extraordinarias/rechazadas/
  administrativas, OC aprobada o rechazada, pagos administrativos aprobados o rechazados). La campanita
  no cambia. Un tipo nuevo que deba ir por correo se agrega a esa lista.
- Avisos nuevos: `requisicion_comprada` (al aprobarse la OC, a quien pidió cada requisición,
  `trg_avisar_requisiciones_compradas`; ya está en `notificaciones_tipo_check`) y OC aprobada/rechazada
  también a Líder Compras (`trg_avisar_oc_lider_compras`).
- **Sin resúmenes** (decisión del usuario, 2026-11-13): los correos de resumen (diario 12:00 y lunes
  8:00) de 002300 se quitaron en `20270101002700_quitar_resumenes_correo.sql`. Por correo solo salen
  avisos puntuales. `perfiles.correo_resumen` queda sin uso.

## Copia de los archivos en Google Drive (2026-11-25)

`20270101006800_copia_drive.sql` (reversa en `supabase/reversa/`) y la función de Supabase **`subir-drive`**
(`supabase/functions/subir-drive/index.ts`). Decisiones del usuario: Drive es una COPIA (Supabase sigue
siendo donde vive cada archivo; si Drive falla la app no cambia), en una UNIDAD COMPARTIDA de CONYCA, por
proyecto, al momento (cola). Sin pestaña en la app por ahora (la idea es mostrar después la carpeta del
proyecto dentro de la app).
- `trg_drive_encolar` (AFTER INSERT/UPDATE en `storage.objects`) mete cada archivo nuevo o sobreescrito en
  `drive_cola` (nunca hace fallar una subida). `_drive_destino(bucket, ruta)` lo ubica por la tabla donde la
  app lo registró: `Proyectos/<001 - CODIGO>/Contratos/<CJ>/` (documentos, firmado, Pólizas, Otrosí N° n,
  `Actas/<año> - Semana NN/Acta NN/`), `Órdenes de compra/<año> - Semana NN/<PROVEEDOR>/<OC>/` (soportes,
  Facturas, Entradas, PDF firmado), `Requisiciones/<año> - Semana NN/<RQ>/`, `Pagos administrativos/<año> -
  Semana NN/<PA>/`, `SINCO/Cuadro n/`. La semana (`20270101006900`, decisión del usuario) es la ISO en que se
  CREÓ el registro, en hora de Colombia (`_drive_semana`): una factura que llega después queda en la carpeta de
  su OC. Sin proyecto: `Terceros/<NOMBRE - documento>/` con TODOS los documentos del tercero (RUT,
  certificaciones bancarias y los del contratista: cédula, cámara de comercio...), `Pagos/Dispersores/<año> -
  Semana NN/` y `Pagos/PSE y otros medios/<año> - Semana NN/` (semana del pago), `Balances/`. Lo que
  no se ubica en 24 h va a `Otros/<bucket>/` (el navegador sube antes de registrar: se reintenta cada 15 min).
  Un bucket nuevo: agregar su rama en `_drive_destino`.
- pg_cron `subir-drive` cada minuto llama la función solo si `ajustes_drive.activo` y hay algo por subir;
  `tomar_drive` / `marcar_drive` (solo service_role), hasta 5 intentos. Carpetas ya creadas en
  `drive_carpetas` (clave `proyecto:<id>` para la del proyecto: cambiar el código del proyecto no crea otra).
- Es copia, no espejo: cambiar o borrar un soporte en la app no toca Drive; sobreescribir la MISMA ruta sí
  actualiza el archivo en Drive.
- **Requisiciones: Excel semanal, sin anexos** (`20270101007000`, decisión del usuario): los anexos de las
  requisiciones ya no se copian (el disparador salta el bucket `requisiciones`). Cada lunes 00:30 (Colombia),
  pg_cron `informe-requisiciones-drive` llama `subir-drive` con `{"informe": "requisiciones"}` y la función arma
  UN Excel por proyecto con las requisiciones CREADAS la semana anterior (`requisiciones_semana_drive(lunes)`,
  solo service_role): una fila por insumo, columnas del Excel del Registro (cantidad en unidad de compra) más
  Anexos (enlace fijo de la app). Va en `Proyectos/<proyecto>/Requisiciones/<año> - Semana NN/Requisiciones
  <año> - Semana NN.xlsx`; `{"lunes": "AAAA-MM-DD"}` genera otra semana y volver a generarla reemplaza el
  archivo (`drive_informes`). El estado es el del momento en que se genera.
- **PDF de la OC**: antes solo se congelaba (y llegaba a Drive) cuando alguien lo abría. Ahora `aprobarPago`
  (Aprobación de pagos), si el pago es de una OC, llama `congelarPdfOrdenCompra` con `after()`: lo genera con
  la service role (`cargarOrdenCompraDetalle`, `lib/ordenes-compra-detalle.ts`, la misma lectura de
  `obtenerOrdenCompraDetalle` con el cliente que se le pase), para que no salga incompleto cuando quien aprueba
  no ve el proyecto (A&F). Mismo archivo y versión que al abrirlo; sin la firma de quien aprobó no se congela.
- Google: proyecto **CONYCA 360** de Google Cloud, API de Drive habilitada (2026-11-25). La copia va dentro de
  la carpeta **CONYCA ERP** de la unidad compartida que ya tenía CONYCA (`ajustes_drive.unidad_id` = id de esa
  carpeta; también serviría el de una unidad completa). Solo ESA carpeta se comparte con la cuenta de servicio
  de los correos, `correos-360@conyca-360.iam.gserviceaccount.com` (o la de `DRIVE_SA_JSON`), como
  Administrador de contenido: no ve el resto de la unidad. `DRIVE_SUB` solo si se quiere subir a nombre de una
  persona (delegación de dominio). La función se publica con "Verify JWT" apagado.
- **Encendida desde el 2026-11-25** (revisado 2026-12-09: 512 archivos subidos y la cola al día). Nació apagada; se encendió con `update ajustes_drive set unidad_id = '<id de la carpeta CONYCA ERP>', activo = true;` y
  `select drive_encolar_existentes();` para copiar lo que ya había. Ver cómo va: `select estado, count(*) from
  drive_cola group by 1` (y `ultimo_error` de los que fallan).
- **Pagos/Soportes** (`20270101011000`, reversa en `supabase/reversa/`, decisión del usuario 2026-12-16): cada pago
  DISPERSADO (dispersor, PSE u otro medio; con REF) lleva su factura o cuenta de cobro a
  `Pagos/Soportes/<año> - Semana NN/REF <ref> - <tercero>/` (semana = la de la constancia: dispersor vigente, si no
  `pagos.anio/semana` como en `PSE y otros medios`). Archivos (`_drive_archivos_soporte_pago`): OC = soportes tipo
  factura/cuenta de cobro + facturas no anuladas (la cotización NO); acta = sus soportes factura/cuenta de cobro; pago
  administrativo = el soporte del ítem (también nómina y relación de caja menor); SINCO = el de la fila. La constancia
  no se repite (ya está en Dispersores / PSE). Es una SEGUNDA copia del mismo archivo de Storage: `drive_cola.pago_id`
  (null = la copia de siempre) y la llave es `unique nulls not distinct (bucket, ruta, pago_id)` (un `on conflict`
  nuevo sobre `drive_cola` debe usar esas tres columnas). Se encola con `trg_drive_soportes_pago` al quedar el pago
  dispersado y cuando a un pago ya dispersado le llega un soporte (factura de OC, soporte de acta, soporte cambiado
  del ítem o de SINCO). `tomar_drive` arma el destino con `_drive_destino_soporte_pago`; si el pago ya no está
  pagado (rebotó) la copia queda `omitido` y vuelve a encolarse al dispersarse otra vez. Sobreescribir el archivo
  original también reencola sus copias. `subir-drive` no cambió.

## Cuadros de SINCO (2026-11-13, temporal)

`20270101002800_cuadros_sinco.sql` (reversa en `supabase/reversa/`). Decisiones del usuario: los
proyectos que siguen en SINCO (6-8 meses) aprueban allá; Financiera descarga el cuadro GF-F-018 (el de
compras, con varios proyectos separados por filas "PROYECTO: …", o el de un proyecto) y lo sube a 360.
- **Pantallas**: `/cuadros-sinco` (lista) y `/cuadros-sinco/<id>` (el cuadro), ruta LIBRE: la pestaña
  `ayf.cuadros_sinco` solo pone el menú (rutas `[]`), porque también entran las personas elegidas. Qué
  cuadros ve cada quien lo decide `_cuadros_sinco_visibles(uid)` (todos con la acción
  `cargar_cuadros_sinco`, Financiera; si no, los asignados en `sinco_cuadro_usuarios`).
  `components/cuadros-sinco-view.tsx`, `app/(app)/cuadros-sinco/actions.ts`, lector del Excel en
  `lib/cuadros-sinco.ts` (hoja con "CODIGO DE PROYECTO" y "TOTAL"; un pago = ITEMS numérico > 0; arregla
  el texto mal codificado, "ANTIOQUEÃ‘A").
- **Cargar** (`cargar_cuadro_sinco(archivo, filas, usuarios, confirmar)`; con confirmar = false solo
  revisa y devuelve el resumen): si falta un proyecto, total ≤ 0 o el NIT de quien factura, no se carga
  nada. El proyecto se reconoce por código o número-código, sin tildes y con "$" = "&" ("112-900-CS-CUND-C$C
  CUND" = "900-CS-CUND-C&C CUND"); los proyectos de SINCO se crean "solo pagos" con su número de SINCO
  (Admin › Proyectos, Excel con columna Número). Repetida = mismo proyecto, NIT, factura y total con pago
  no anulado: se salta. Terceros por documento (si no existe se crea); la cuenta (del titular) se busca
  o se crea PENDIENTE; banco reconocido con `_norm_banco_sinco` ("APP NEQUI", "BANCO DAVIVIENDA S.A.");
  sin banco o cuenta, el pago queda sin cuenta.
- **Empresa de cada fila** (`20270101003500`, 2026-11-13): el pago lleva la empresa del GRUPO
  EMPRESARIAL de su fila (en el cuadro de compras un proyecto trae filas de varias empresas); si el grupo
  no existe en Empresas, el cuadro no se carga; sin grupo, la del proyecto. Proyectos y empresas se
  comparan con `_clave_sinco` (solo letras y números, sin tildes; los cuadros traen letras perdidas).
- **Pagos**: `pagos.fuente = 'sinco'` con `sinco_fila_id`; nacen APROBADOS (aprobado_por = quien carga)
  en el Consolidado Bogotá con la semana de hoy (Preparación). `_pago_sincronizar_empresa` no los mueve.
  Origen "SINCO N° x · ítem y"; solicitante = el texto SOLICITA del cuadro.
- **Soportes**: el navegador sube a bucket `sinco/<cuadro>/<fila>/...` y `guardar_soporte_sinco` lo deja
  en la fila (se cambia hasta que el pago se liquide; historial `soporte_sinco` /
  `soporte_sinco_cambiado`). Sin soporte: novedad "Falta el soporte…" y `enviar_pagos_a_liquidar` no lo
  envía (`enviar_pagos_a_liquidar_detalle` devuelve `sin_soporte`). El Consolidado lo ve como soporte del
  pago (`lib/soportes-pagos-db.ts`, origen `sinco`; A&F lee la fila por la política de pagos).
- **Personas**: Financiera las elige al cargar y las cambia después (`fijar_usuarios_cuadro_sinco`; a
  las nuevas les llega el aviso). Aviso `cuadro_sinco_soportes` (entidad `cuadro_sinco`) que va por
  correo SIEMPRE, aunque la persona tenga los avisos por correo apagados. Mis pendientes: `soporte_sinco`.
- **Anular** (`anular_cuadro_sinco`, con motivo): anula sus pagos, solo si ninguno se envió a liquidar.
- **RUT obligatorio** (`20270101003400_sinco_exige_rut.sql`, 2026-11-13): la carga crea terceros sin
  RUT (el Excel no lo trae), pero un pago de SINCO cuyo tercero no tenga RUT no pasa a liquidar
  (novedad "Falta el RUT…"; `enviar_pagos_a_liquidar_detalle` devuelve `sin_rut`). Financiera lo sube
  en la ventana del pago; `trg_tercero_rut_novedad_sinco` recalcula la novedad al subirlo. Fuera de
  SINCO, crear un tercero ya exige el RUT (`crear_tercero`, Paquete E).
- Quien adjunta no lee pagos ni proyectos "solo pagos": `listar_cuadros_sinco` y `pagos_cuadro_sinco`
  (SECURITY DEFINER) le dan la lista y la etapa de cada pago.

## Pagos y requisiciones administrativas en la matriz de Roles (2026-11-12)

`20270101001400`: ya no son "para todos" (se quitó `PESTANAS_PARA_TODOS`); son las pestañas
`ayf.pagos_administrativos` y `ayf.requisiciones_administrativas`. La migración se las dio a todos los
roles que existían (al Solicitante de pagos solo la primera). Las acciones de los cuadros exigen la
pestaña; `buscarTercerosRequisicionAdmin` y `cuentasTerceroRequisicionAdmin` siguen solo con sesión
porque también las usan Generar OC, actas y contratistas. Las funciones de la base siguen pidiendo solo sesión.

## Pagos administrativos para proyectos de Google (2026-11-12)

`20270101001300_pagos_admin_google.sql` (reversa en `supabase/reversa/`). `proyectos.solo_pagos`: proyectos
que siguen en Google, solo para pagos (no salen en inicio, selector, almacén, compras ni presupuestos);
Admin › Proyectos los marca y los importa desde Excel (Código, Nombre, Empresa; `lib/proyectos-solo-pagos.ts`).
Rol "Solicitante de pagos" (`solicitante_pagos`, sin pestañas). Cuadro: casilla "¿Todos los pagos son del
mismo proyecto?", el proyecto llena el grupo empresarial (editable), botón "Crear tercero" en el ítem,
anticipos y/o descuentos por ítem (`requisicion_admin_items.descuentos`; el pago sale por el total y lleva
`valor_documento` y `descuento_anticipos`). Proyectos del cuadro: los que la persona ve, más FUNCIONAMIENTO.
Consolidado Gerencia: total de todo lo filtrado (`total_consolidado_gerencia`).

## Caja menor (2026-11-26)

`20270101007400_caja_menor.sql` (reversa en `supabase/reversa/`), procedimiento GF-PR-001 v2. Decisiones del
usuario: solo gastos y reembolso (el desembolso inicial va por fuera); el responsable va guardando sus gastos en un
BORRADOR (en las fechas que quiera) y lo envía cuando quiere legalizar; concepto en texto libre; las reglas del procedimiento (70 % y tope) solo
avisan, nada bloquea; sin recordatorio del corte del 27; las devoluciones vuelven siempre al responsable.
- **Caja** (`cajas_menores`, pestaña `ayf.cajas_menores` › Cajas): Financiera (acción `gestionar_cajas_menores`) la
  crea con responsable (`perfiles`), monto, tercero y cuenta a donde se reembolsa (de Terceros, no inactiva), grupo
  empresarial y proyecto o área (`guardar_caja_menor`; listas con `opciones_caja_menor`, que trae todos los
  proyectos porque Financiera no tiene proyectos asignados). Una abierta por responsable; para cambiar de
  responsable se cierra y se abre otra (`cerrar_caja_menor`, no con una legalización en curso).
- **Legalización** (`caja_menor_legalizaciones` + `caja_menor_gastos`, código `CM-001-0001` = consecutivo del
  proyecto de la caja, contador 'caja_menor'): en Pagos administrativos, selector "Tipo de pago: Cuadro de pagos |
  Caja menor" (`components/caja-menor-responsable.tsx`). Por gasto: fecha, proyecto, solicitado por (el usuario),
  número de factura, NIT o cédula, nombre o razón social, concepto, destino, valor total pagado y soporte
  obligatorio (bucket privado `cajas_menores`, `<uid>/...`). Tabla en pantalla o plantilla de Excel
  (`lib/excel-caja-menor.ts`, lectura en `leerFilasCajaMenor`). **Borrador** (estado `borrador`, uno por caja):
  "Guardar borrador" (`guardar_borrador_caja_menor`, reemplaza todos sus gastos; sin gastos se borra) y "Descartar
  borrador" (`descartar_borrador_caja_menor`, devuelve las rutas de los soportes para borrarlas); Financiera no lo ve
  (RLS por `estado <> 'borrador'` y `caja_menor_gastos.borrador`; listas y detalle lo excluyen); el código CM se da
  al crearlo. `enviar_legalizacion_caja_menor(null, gastos)` envía el borrador (o crea la legalización si no hay);
  con un id, corrige una devuelta. Se puede tener un borrador mientras otra legalización está en curso, pero no
  enviarlo hasta que la anterior pase a Gerencia. `cancelar_legalizacion_caja_menor` (por revisar o devuelta).
- **Flujo**: `por_revisar` (Financiera revisa los soportes, `revisar_legalizacion_caja_menor`) -> `por_aprobar`
  (rol nuevo **Líder Financiera** `lider_financiera` = Financiera + `aprobar_cajas_menores`, para Yesenia López) ->
  `en_gerencia`: `aprobarLegalizacionLider` genera la relación de gastos en PDF (`components/relacion-caja-menor-pdf.tsx`),
  la sube a `requisiciones_admin/<uid>/` y `aprobar_legalizacion_caja_menor` crea un cuadro de pago
  `requisiciones_admin.tipo = 'caja_menor'` con UN ítem (reembolso al tercero de la caja, código PA, soporte tipo
  `relacion_caja_menor`, creado_por = el responsable) -> Gerencia lo aprueba en Aprobación de pagos como cualquier
  cuadro y `trg_caja_menor_sigue_cuadro` deja la legalización `aprobada`; si lo rechaza, vuelve `devuelta`. El
  cuadro de caja menor no se modifica ni se cancela como cuadro (parche a `modificar_requisicion_admin`,
  `cancelar_requisicion_admin`, `detalle_requisicion_admin.editable`); su detalle tiene "Ver gastos y soportes"
  (`GastosDeCuadroCajaMenor`).
- **Liquidación gasto por gasto** (`20270101007600`, decisiones del usuario: todos los gastos se reembolsan, solo
  algunos llevan retenciones; Financiera dispersa UN pago). El reembolso sigue siendo un solo pago, pero no se liquida
  directo (`liquidar_pagos_lote` lo rechaza salvo con la bandera `app.liquidando_caja_menor`; también por Excel). En la
  ventana del pago del Consolidado, "Liquidar gastos" (`components/liquidar-gastos-caja-menor.tsx`,
  `liquidar_gastos_caja_menor(pago, filas)`): base, IVA, retefuente, ReteIVA, ReteICA y valor a pagar de cada gasto
  (`caja_menor_gastos.liq_base`… `valor_a_pagar`), o "Sin retenciones" (valor a pagar = valor del gasto); se puede
  guardar parcial. Con todos liquidados, la función liquida el pago con la SUMA por `liquidar_pagos_lote` (mismas
  reglas) y anota `liquidada` en el historial de la caja. Para cambiar un gasto ya liquidado: "Devolver a Por liquidar".
  **Cada gasto se ve como un pago en el Consolidado** (decisión del usuario): debajo del reembolso sale una fila por
  gasto con las mismas columnas (quien vendió, valor, retenciones, valor a pagar, soporte); en Por liquidar y
  Observados salen desplegadas (flecha en la REF para plegar). Son filas de pantalla, no pagos: id
  `gasto:<pago>:<gasto>` (`lib/caja-menor-consolidado.ts`: `filaDeGasto`, `conFilasDeGastos`; `Pago.cajaMenor` /
  `Pago.cajaMenorGasto`), cargadas con `gastosCajaMenorDePagos` (RLS de quien consulta). Doble clic = ventana del
  gasto con Anterior / Siguiente (`components/ventana-gasto-caja-menor.tsx`). Soporte con enlace fijo
  `/ayf/soporte-pago/gasto/<gasto>`. El total de la página y la dispersión siguen siendo del pago (un solo pago). En el
  **Excel de liquidación** el reembolso se reemplaza por una fila por gasto (`paraExcelConGastos`); al subir,
  `separarFilasDeGastos` las guarda con `liquidar_gastos_caja_menor` (un llamado por reembolso), los comentarios de
  esas filas van como observación del pago, y un reembolso ya liquidado sin cambios cuenta "sin cambios"
  (`mismaLiquidacionDeGastos`).
  **Checkbox + «Liquidar sin retenciones»** también sirve para el reembolso: sus gastos sin liquidar pasan sin
  retenciones (`filasSinRetenciones`; los ya liquidados se dejan) y, con todos, el reembolso queda liquidado.
- **Soporte del reembolso** (2026-11-26, decisiones del usuario): un solo PDF con la relación de gastos, las firmas
  registradas del responsable, de quien revisó en Financiera y de quien aprueba (`firmas_caja_menor`,
  `20270101007700`; sin firma sale el nombre y "Sin firma registrada") y, después, el soporte de cada gasto en el orden
  de la tabla (imágenes como páginas del PDF; los PDF se pegan con `lib/unir-pdfs.ts`, librería `pdf-lib`, y cada
  página pegada lleva arriba la marca "Soporte · Gasto N · …"). Un soporte que no es PDF, JPG ni PNG detiene la
  aprobación con un mensaje. El PDF unido puede pesar hasta 50 MB (tope del bucket `requisiciones_admin`,
  `20270101011100`; con 10 MB una caja de 30 gastos no se podía aprobar).
- **En la ventana del pago** del reembolso no hay campos de liquidación: solo el recuadro azul con «Ver soporte» y
  «Liquidar gastos», que cierra la ventana, despliega los gastos en la tabla y abre el primero en su ventana (la de los
  pagos, con Anterior / Siguiente). Se probó una pantalla completa aparte y se quitó (decisión del usuario: que se vea
  como los demás pagos).
- **Errores visibles**: las acciones de la caja menor que cambian algo DEVUELVEN `ResultadoAccion` (`valorDe` lo
  lanza en el navegador), porque en producción Next.js esconde el mensaje de un error lanzado (pasó al cerrar una caja
  con una legalización devuelta: no se veía el motivo).
- **Quién ve** (`_ve_cajas_menores`, con grant a authenticated porque la usan las políticas): el responsable, las dos
  acciones, Aprobación de pagos y quien ve algún consolidado. Las tablas guardan una copia de `responsable_id` para
  que la RLS no lea otra tabla; los soportes se leen con `_rutas_cajas_menores_visibles` (INVOKER).
- Avisos (entidad `caja_menor`), historial (`historial_eventos`, entidad `caja_menor`, se ve en el detalle), Mis
  pendientes (`caja_menor_por_revisar`, `caja_menor_por_aprobar`, `mi_caja_menor_devuelta`) y Drive (`Proyectos/<proyecto de la caja>/Cajas menores/<semana>/<CM>/`).
- **Encargados de la caja** (`20270101008700`, reversa en `supabase/reversa/`, decisión de la usuaria 2026-11-30; caso: la
  caja de Edinson también la monta la administradora de Yopal). El responsable NO cambia (su firma sigue en la relación
  de gastos y el cuadro del reembolso es suyo); Financiera le agrega a la caja hasta 10 encargados en el diálogo de la
  caja (`caja_menor_encargados`, `fijar_encargados_caja_menor`, sin acceso directo). Los encargados hacen lo mismo que
  el responsable: ven la caja y el borrador, guardan, envían, corrigen y cancelan; les llegan los mismos avisos y la
  devuelta en Mis pendientes. La app usa funciones nuevas que reciben la caja (`mis_cajas_menores`,
  `guardar_borrador_caja_menor(caja, gastos)`, `descartar_borrador_caja_menor(caja)`,
  `enviar_legalizacion_caja_menor(caja, id, gastos)`); las de antes (sin caja, solo el responsable) siguen en la base
  sin uso. Lo demás amplía "es el responsable" con `_a_cargo_de_caja` / `_cajas_a_cargo` / `_personas_caja`
  (políticas de lectura de las tres tablas incluidas). Los gastos siguen guardando `responsable_id` = el responsable
  de la caja; cada quien sube los soportes a su carpeta y `_guardar_gastos_caja_menor` acepta las de todos los que
  manejan la caja. Quien maneja varias cajas las elige arriba en Pagos administrativos › Caja menor. Si dos personas
  editan el mismo borrador a la vez, gana el último que guarda. Un soporte subido por otra persona no se borra del
  bucket al quitar el gasto (la política de borrado es por carpeta).
- **Revisión del responsable** (`20270101009300`, reversa en `supabase/reversa/`, decisión de la usuaria 2026-12-03, como la
  revisión de los pagos administrativos pero por caja): lo que envía (o corrige) un ENCARGADO queda
  `por_revisar_responsable` y el responsable de la caja lo pasa a Financiera o lo devuelve con motivo
  (`revisar_caja_menor_responsable`; botones en Mis legalizaciones, Mis pendientes `caja_menor_revisar_responsable`, aviso
  también por correo). Si la envía el responsable, va directo a Financiera. `enviada_por` = quién la envió;
  `responsable_reviso_en` = cuándo la pasó (y `enviada_en` pasa a esa fecha, la de su firma en la relación). En revisión del
  responsable se puede cancelar y la caja no se cierra.
- `contadores_proyecto_tipo_check` lista los tipos de consecutivo por proyecto: un código nuevo por proyecto
  necesita su tipo ahí (faltó `caja_menor`, se agregó en `20270101007500`).
- Pendiente (no se hizo): arqueos, retenciones (las sigue haciendo Contabilidad al liquidar), que los gastos sumen
  por proyecto en Control del proyecto, y otros tipos de pago administrativo (reembolso ordinario).

## Nómina en Pagos administrativos (2026-11-30)

`20270101008500_nomina_pagos_administrativos.sql` (reversa en `supabase/reversa/`). Decisiones de la usuaria:
tercer tipo del selector "Tipo de pago" de `/ayf/pagos-administrativos` (Cuadro de pagos | Nómina | Caja menor).
- Es un **cuadro de pagos** con `requisiciones_admin.tipo = 'nomina'`: mismos ítems (`requisicion_admin_items`),
  código PA, envío a Gerencia, aprobación completa en Aprobación de pagos, consolidados y desglose; se modifica,
  corrige y cancela con `modificar_requisicion_admin` / `cancelar_requisicion_admin` (la base lee el tipo).
  Se crea con `crear_nomina_admin(items)` (acción `crearNominaAdmin`).
- Cada ítem: proyecto y grupo empresarial (como el cuadro), **persona que factura** de Terceros (botón "Crear
  tercero", `NuevoTerceroDialogo`), titular y cuenta de Terceros. **Solo transferencia**: EFECTIVO se dejó para
  después (decisión de la usuaria, 2026-11-30) y PSE no aplica (`_guardar_requisicion_admin` lo rechaza).
- **Concepto** editable; la app propone "Nómina - dd/mm/aaaa" con el día de Colombia (`conceptoNomina`,
  `itemVacioNomina` en `lib/requisiciones-admin.ts`).
- **Soporte opcional** (`_validar_soporte_nomina`; en el cuadro sigue obligatorio): Soporte de nómina (planilla o
  desprendible, `soporte_tipo = 'nomina'`), factura o cuenta de cobro. `CampoSoporte` tiene `onQuitarActual` para
  quitar el ya guardado.
- Mismo formulario y diálogo del cuadro con `tipo="nomina"` (`RequisicionAdminForm`, `ItemRequisicionAdminDialog`,
  `validarItemReqAdmin(item, tipo)`); sin Excel de PSE. Avisos de aprobada/rechazada igual que el cuadro.
- `listar_requisiciones_admin` tiene `p_tipos` (otra firma, la de antes se borró) y devuelve `tipo`: la pestaña del
  cuadro lista cuadros y reembolsos de caja menor (como antes) con columna Tipo; la de nómina, solo nóminas. Un
  `?ver=` de una nómina se abre en la pestaña del cuadro y "Corregir" pasa a la pestaña Nómina.
- **Soportes después de aprobada** (`20270101009800`, reversa en `supabase/reversa/`, pedido de la usuaria 2026-12-03): la
  acción `cambiar_soportes_nomina` (rol Recursos Humanos) ve TODAS las nóminas en esa pestaña y pone o cambia el soporte de
  cada persona (`components/soporte-pago-admin-dialogo.tsx`, `guardar_soporte_pago_admin`) sin cambiar nada más ni volver a
  aprobación. Si falta, se adjunta en cualquier momento; si ya hay uno, se cambia hasta que el pago se liquide
  (`_motivo_soporte_admin_fijo`, `soporte_editable` en el detalle). Queda en el historial del cuadro y del pago
  (`soporte_nomina`, `soporte_nomina_cambiado`) y como comentario en el pago por liquidar u observado.
  **Cuadros normales** (`20270101009900`, mismo día): quien hizo el cuadro de pagos (o la nómina) cambia sus soportes con las
  mismas reglas (`_cambia_soporte_admin`; eventos `soporte`, `soporte_cambiado`; factura o cuenta de cobro). Caja menor no: su
  soporte es la relación firmada. El archivo anterior se borra salvo que lo use otro ítem (el saldo de un anticipo).
  `guardar_soporte_nomina` queda solo para pantallas viejas abiertas: se puede borrar.
- **Tercero sin RUT desde la nómina** (`20270101008600`): "Crear tercero" en un ítem de nómina deja el RUT
  opcional si el tercero NO es NIT (`NuevoTerceroDialogo rutOpcional`, `rutObligatorio` en `lib/terceros.ts`;
  `crear_tercero` con `p_datos.rut_opcional`). Un NIT lo sigue exigiendo y fuera de la nómina todo sigue igual.
- **Tercero sin RUT, solo Financiera** (`20270101010700`, reversa en `supabase/reversa/`, decisión de la usuaria
  2026-12-09): al crear un tercero desde Pagos administrativos (cuadro o nómina, botón "Crear tercero" del ítem), SOLO
  los roles Financiera, Líder Financiera y Administrador (por la clave del rol) ven la casilla "Crear sin RUT"
  (`NuevoTerceroDialogo permitirSinRut`, `puedeCrearTerceroSinRut`). Sirve también para un NIT. `crear_tercero` acepta
  `p_datos.sin_rut` solo para esas personas y anota en `terceros.observaciones` quién lo creó sin RUT; el RUT se sube
  después en la ficha. Fuera de Pagos administrativos no sale la casilla.
- **Registro pagos administrativos** (`20270101008600`, A&F › Administrativo, pestaña
  `ayf.registro_pagos_administrativos`, `/ayf/registro-pagos-administrativos`, `components/registro-pagos-admin.tsx`):
  los cuadros, nóminas y reembolsos de caja menor de TODOS y de todos los proyectos, solo consulta (filtros tipo,
  estado y código PA; doble clic = detalle). `_ve_requisiciones_admin` acepta la pestaña, así que lista
  (`listar_requisiciones_admin` con `p_mias = false`), detalle, historial, RLS de las tablas y soportes del bucket la
  siguen solas; el número de cuenta completo en el detalle sigue solo para Aprobación de pagos y el Administrador.
  Se dio a Gerencia, Auxiliar administrativo, Financiera y Líder Financiera. La consulta de la lista la comparten
  "Mis pagos administrativos" y el registro (`lib/requisiciones-admin-db.ts`). Los gastos de un reembolso de caja
  menor siguen con su propio permiso (`_ve_cajas_menores`): quien solo tiene el registro no los abre.
- Si se agrega EFECTIVO: el pago no lleva cuenta, así que hay que tocar `_pago_novedad`, `enviar_pagos_a_liquidar`
  (salta pagos sin cuenta salvo PSE), `pago_es_pse` / `fuera_dispersor` (Realizar Pagos › Otros pagos pendientes) y
  `marcar_pagos_pagados`.

## Borrador y revisión de Subgerencia en pagos administrativos (2026-12-01)

Decisiones de la usuaria.
- **Borrador** (`20270101008800`, aplicada): el cuadro de pagos y la nómina NUEVOS se pueden guardar
  ("Guardar borrador" / "Descartar borrador") y seguir otro día. Uno por persona y tipo
  (`requisiciones_admin_borradores`, `datos` jsonb = ítems sin el File + "mismo proyecto"; RLS: solo el
  dueño); guardar reemplaza. No crea pagos ni código PA. Los soportes se suben al guardar (bucket
  `requisiciones_admin`, carpeta del usuario, así pasan la validación al enviar); al guardar otra vez,
  descartar o enviar se borran los que ya no usa ningún ítem. Enviar borra el borrador. Al corregir uno ya
  enviado no hay borrador. Acciones `obtenerBorradorPagoAdmin` / `guardarBorradorPagoAdmin` /
  `descartarBorradorPagoAdmin`; `leerDatosBorrador` / `datosParaBorrador` en `lib/requisiciones-admin.ts`.
- **Revisión antes de Gerencia** (`20270101008900`, reversa en `supabase/reversa/`; caso: Angie arma
  pagos que Sandra Amaya, Subgerencia, revisa). POR PERSONA: `perfiles.revisor_pagos_admin_id`, en Admin ›
  Usuarios y accesos (columna "Revisa sus pagos admin.", `fijar_revisor_pagos_admin`, historial del
  usuario). Sin revisor, todo igual. Con revisor, el cuadro o la nómina (no caja menor) al crearse,
  modificarse o corregirse queda `por_revisar` SIN pagos (`_enviar_requisicion_admin`; no sale en
  Aprobación de pagos ni consolidados) y `revisor_id` = el revisor de ese momento. El revisor (pestaña
  "Por revisar" de Pagos administrativos, Mis pendientes `req_admin_por_revisar`, aviso
  `requisicion_admin_por_revisar`) lo **pasa a Gerencia** (`revisar_requisicion_admin(id, true)`: crea los
  pagos por aprobar, aviso `requisicion_admin_revisada`) o lo **devuelve** con motivo (estado `devuelta`,
  `mi_req_admin_devuelta`, aviso `requisicion_admin_devuelta`, también por correo). El revisor no edita;
  quien lo hizo lo corrige (mismo número y códigos) y vuelve al revisor. El revisor lee el cuadro, sus ítems
  y soportes (RLS e historial por `revisor_id`). El formulario dice "Enviar a revisión"
  (`info_revision_pagos_admin`).

## Anticipos en pagos administrativos (2026-12-02)

`20270101009200_anticipos_pagos_administrativos.sql` (reversa en `supabase/reversa/`; va ANTES del código: la
lista de pagos lee `requisicion_admin_items.anticipo_porcentaje`). Decisiones de la usuaria, como en Compras.
- El campo "Anticipos y/o descuentos" ya no sale al montar un ítem del cuadro (decisión de la usuaria): solo en nómina,
  en el saldo de un anticipo y en ítems que ya traían un descuento. La columna sale si algún ítem lo tiene.
- **Ítem con anticipo** (solo el cuadro de pagos, no nómina): casilla "Tiene anticipo", % del total (valor −
  descuentos; pesos enteros, `anticipoItem` en TS = `_guardar_requisicion_admin`) y cuándo se paga el saldo:
  contraentrega o en una fecha. El cuadro suma y paga solo el anticipo (`pagos.tipo = 'anticipo'`, valor documento
  = el anticipo). Revisor, Gerencia y consolidado ven "Anticipo 50 % de $ X" (`textoAnticipoPa`).
- **El saldo es un cuadro NUEVO de un ítem** (`requisiciones_admin.saldo_de_item_id`, un solo saldo vivo por
  anticipo) con su código PA: valor documento completo y el anticipo en "anticipos y/o descuentos" (`pagos.tipo =
  'saldo'`). Pasa por el revisor, Gerencia y el consolidado como cualquiera; se devuelve, rechaza, corrige y cancela
  igual. Al corregirlo: un ítem, mismo proyecto y grupo empresarial, descuenta el anticipo y no pasa de lo acordado.
  `saldo_de_item_id` va SIN llave foránea: con ella los embeds entre `requisicion_admin_items` y `requisiciones_admin`
  quedan ambiguos. Antes de agregar una llave entre dos tablas ya relacionadas, buscar sus embeds sin nombre de llave.
- **Contraentrega**: aprobado el anticipo queda pendiente de quien hizo el cuadro y de quien lo REVISÓ
  (`revisor_id` del cuadro): Mis pendientes `saldo_req_admin` y arriba de "Mis pagos administrativos"
  (`components/saldos-pagos-admin.tsx`, `listar_saldos_req_admin`). "Listo para pagar" (`solicitar_saldo_req_admin`,
  soporte opcional: si no, el del anticipo) lo manda a revisión; si lo marca el mismo revisor va directo a Gerencia.
- **En una fecha**: la app lo pide sola 3 días antes (`_solicitar_saldos_admin_por_fecha`, en la tarea de cada hora
  `_liberar_pagos_programados` y al aprobar el anticipo) y pasa por revisor y Gerencia. Un saldo cancelado vuelve a
  pendientes y ya no se pide solo. "No se va a pagar" (`cerrar_saldo_req_admin`, con motivo) lo saca de pendientes.
- Crear, modificar y cancelar un cuadro devuelven `ResultadoAccion` (antes lanzaban y en producción no se veía el motivo).
- **Funciones internas nuevas** (nombre con `_`): `revoke all ... from public, anon, authenticated`, salvo las que se
  usan dentro de una política o de una función INVOKER.

## Balances (A&F, 2026-11-12)

`20270101001200_balances.sql` (reversa en `supabase/reversa/`; solo agrega, más un parche a
`eliminar_empresa`). Sección Balances del menú con dos pestañas (Gerencia y Financiera), como los
consolidados en Pagos: **Saldos bancarios** (`ayf.balances_saldos`, `/ayf/balances/saldos`, solo consulta)
y **Registrar movimientos** (`ayf.balances_movimientos`, `/ayf/balances/movimientos`, con los botones).
Leer = cualquiera de las dos (`_ve_balances`); registrar = acción `registrar_movimientos_bancarios` (las
dos; decisión del usuario: Gerencia casi no registra pero la tiene).
- **Cuentas**: las 29 cuentas a debitar (`cuentas_empresa`). Saldo = saldo de inicio
  (`cuentas_saldo_inicial`, con fecha de corte) + ingresos − egresos ± traslados − pagos `dispersado`
  con esa `cuenta_debitar_id` (dispersor, PSE u otro medio), todo desde la fecha de corte; el pago
  cuenta por `trunc(valor_a_pagar)` y la fecha de `dispersado_en` (hora Colombia). Un rebote o "no salió"
  lo devuelve solo. No se guarda saldo: `_lineas_balance` (interna), `saldos_bancarios()`,
  `extracto_cuenta(cuenta, desde, hasta)` (saldo acumulado por línea; "hasta" = saldo a esa fecha).
- **Movimientos** (`movimientos_bancarios`): ingreso `IN-0001`, egreso externo `PE-0001` (pago externo),
  traslado interno `TR-0001` (contador `contadores_balances`, 4 dígitos, sin proyecto). Cuenta (y destino
  en traslados), fecha (no futura), valor, concepto y titular de texto libre (traslado sin titular),
  soporte opcional (bucket `balances`, `<uid>/...`). Se editan (`guardar_movimiento_bancario`, el tipo no
  cambia) y se eliminan con motivo (lógico, `eliminar_movimiento_bancario`); todo cambio de saldo de inicio
  o movimiento queda en `balances_cambios`. Pantalla: `components/balances-view.tsx` (`SaldosBancariosView` con
  doble clic al extracto; `RegistrarMovimientosView`: botones, saldos de inicio y Registros).
- **Consolidado Gerencia**: casillas "Incluir ingresos" e "Incluir egresos externos" (por omisión no);
  `movimientos_consolidado_gerencia` filtra por semana ISO de la fecha, grupo empresarial (empresa de la
  cuenta), tercero = titular, solicitante = quien registró y semana de creación; con filtro de proyecto no
  salen. Van arriba, solo en la primera página, con la etiqueta INGRESO / EGRESO EXTERNO; los traslados no.
- `eliminar_empresa` no borra una empresa cuyas cuentas tengan saldo de inicio o movimientos.

## Eliminar empresa (2026-11-12)

`20270101001000_eliminar_empresa.sql`. Admin › Empresas › Eliminar llama `eliminar_empresa` (solo
Administrador): no borra si hay proyectos, pagos, OC, pagos administrativos, saldos a favor o cuentas a
debitar usadas en pagos o dispersores (dice cuáles); si no, borra sus cuentas a debitar sin uso y la
empresa. Antes casi todas fallaban por `cuentas_empresa` (sin cascada) y el error salía lejos del botón;
ahora sale en una ventana.

## Paquete A: requisiciones administrativas y empresa que factura (2026-11-11)

Decisiones del usuario. Migración `20261231999400_paquete_a_requisiciones.sql`
(reversa en `supabase/reversa/`); solo agrega, parches por texto exacto.
- **Subgerencia aprueba las requisiciones administrativas** (la requisición
  completa): las NUEVAS nacen pendientes (`_crear_requisicion_administrativa`;
  la de 5 parámetros de siempre también). Acción
  `aprobar_requisiciones_administrativas` y pestaña
  `tecnico.aprobar_administrativas` (`/almacen/aprobacion-requisiciones-administrativas`,
  `listar_requisiciones_administrativas_aprobacion`), las dos a Subgerencia.
  Aprueban y rechazan con `resolver_requisicion` (ya no las rechaza):
  `_resolver_requisicion_sin_proyecto` exige la acción para las administrativas,
  avisa a quien la pidió (`requisicion_administrativa_aprobada` / `_rechazada`) y,
  aprobada, a Compras (`requisicion_administrativa`, antes se avisaba al crear).
  Al crear se avisa a Subgerencia (`requisicion_administrativa_por_aprobar`).
  Mis pendientes: `req_administrativa_por_aprobar`. Quien tiene la acción ve
  FUNCIONAMIENTO (`proyectos_visibles`, `usuario_puede_ver_proyecto`). Quien la
  hizo la cancela también por aprobar. Las de antes siguen aprobadas.
- **Insumo nuevo aprobado avisa** (`trg_notificar_insumo_aprobado`, tipo
  `insumo_aprobado`): al presupuesto si vino de un ítem; si no (requisición
  administrativa), a Requisiciones administrativas.
- **Dirección de entrega obligatoria** (`requisiciones.direccion_entrega`,
  también en `requisiciones_vista`): normales, extraordinarias y
  administrativas. Las funciones de siempre no cambian; la app llama
  `crear_requisicion_con_direccion`, `crear_requisicion_extraordinaria_con_direccion`,
  `modificar_requisicion_con_direccion` y `crear_requisicion_administrativa_con_direccion`
  (validan con `_fijar_direccion_requisicion`, máx. 300). El formulario propone
  la última del proyecto (`ultimaDireccionEntrega`, `CampoDireccionEntrega`,
  `lib/direccion-entrega.ts`). Requisiciones por comprar la muestra y Generar OC
  llena "Sitio de entrega" con ella (si las requisiciones tienen varias, deja elegir).
- **Empresa que factura la OC** (`ordenes_compra.empresa_id`; null = la del
  proyecto, órdenes de antes): Compras la elige en Generar OC (por omisión la
  del proyecto; todas las empresas, decisión del usuario: todas tendrán
  consolidado). `crear_orden_compra_empresa` (con el saldo a favor opcional)
  envuelve a `crear_orden_compra_con_soporte`. De ella salen la empresa y el
  consolidado del pago (`_crear_pagos_orden`, `_pago_sincronizar_empresa`), la
  visibilidad desde los consolidados (`_ordenes_de_consolidados_visibles`), el
  saldo a favor (`_aplicar_saldo_favor_orden`, `cerrar_orden_con_faltante`,
  `saldos_favor_proveedor_empresa`) y el encabezado del detalle y del PDF. Al
  modificar la orden se conserva.
- Al unir con la rama de insumos: `20270101000100_avisos_paquete_a_tras_merge.sql` deja la lista completa
  de tipos de aviso (la 999900 la rehacía sin los del Paquete A) y el aviso de insumo aprobado dice
  "Ya puedes hacer la requisición" solo sin ítem (del presupuesto puede faltar la conversión).
  El encabezado de la OC (correo y ciudad de la empresa, rama de compras) sale de la empresa que factura.

## Las OC se aprueban en Aprobación de pagos (2026-10-22)

`20261204000000_oc_se_aprueba_en_pagos.sql` (decisión del usuario). Ya no existe
"Aprobación de órdenes de compra" en AdPro (pestaña `compras.aprobar_oc` y acción
`aprobar_oc` borradas, también de `rol_permisos`).
- Compras genera la OC (pendiente) y `crear_orden_compra_con_soporte` crea en
  el mismo paso su pago único o su anticipo en `solicitado` (el saldo,
  `programado`). Una OC en $ 0 no se deja crear (no tendría pago con que aprobarse).
- A&F aprueba ese pago en Aprobación de pagos (`aprobar_pago`, ITEM y
  consolidado de siempre) y el disparador `trg_oc_sigue_pago` deja la OC
  `aprobada` (aprobada_por = quien aprobó el pago: firma, aviso y historial de la
  OC salen a su nombre) y lista para recibir en almacén. Rechazar ese pago deja
  la OC `rechazada` con el mismo motivo (sus líneas vuelven a la cola de Compras).
- `aprobar_orden_compra` / `rechazar_orden_compra` solo devuelven un error
  (no hay otra forma de aprobar una OC). Desaprobar tampoco existe
  (`20261231500000`: `desaprobar_orden_compra` solo da error y la acción
  `desaprobar_oc` se quitó): para cambiar una OC se usa "Modificar"
  (`20261231400000`). Retirarla o cancelarla anula sus pagos (`_oc_estado_pagos`).
- Mis pendientes ya no tiene "OC por aprobar" (sale como pago por aprobar); los
  avisos de precio alto y de insumo sobre presupuesto van a quien aprueba pagos.
- A&F (pestañas Aprobación de pagos o Consolidado) lee las líneas, requisiciones
  y proveedor de las OC que tienen pago, para ver la orden desde el pago.

## Volumen: listas que se cortaban en 1000 filas (2026-10-06)

`20261101000000_volumen_inventario_y_solicitudes.sql` (falta aplicarla, ANTES
del deploy: el código ya llama las funciones nuevas).
- **Inventario y Visualización** piden `inventario_proyecto_completo` /
  `resumen_ejecucion_proyecto_completo`: el mismo cálculo, devuelto como UN
  jsonb (una fila, no se corta y se calcula una sola vez; `.range` sobre una
  RPC la recalcula entera en cada página). Los totales de Visualización se
  suman en el navegador sobre la lista completa (decisión: no hay tabla de
  control por proyecto mientras el cálculo al vuelo sea rápido). Las órdenes
  del proyecto en Visualización van con `traerTodo`.
- **Solicitudes de insumo / MO / equipo solo existen pendientes** (decisión
  del usuario). Al aprobar o rechazar, la acción llama
  `borrar_solicitud_resuelta(tipo, id)` AL FINAL (no en trigger:
  `aprobarSolicitudInsumo` lee las líneas del import por `solicitud_id`
  después del UPDATE y la FK `on delete set null` las soltaría). El motivo de
  rechazo pasa a `apu_import_revision.motivo_rechazo` (antes se leía de la
  solicitud, y solo el de insumos). No borra si alguna línea del import sigue
  esperándola. Las pantallas de aprobación ya no tienen pestañas
  Aprobadas/Rechazadas.
- **Proyectos cerrados**: el plan es archivarlos (copia local) y bajarlos de la
  plataforma; salidas y entradas solo tienen que existir mientras el proyecto
  esté activo.
- Sin uso en ninguna pantalla (no paginadas): `listarSalidasDelProyecto` y
  `listarOrdenesParaEntrada`. Si se conectan, paginar primero.

## Pagos programados (2026-10-06)

`20261102000000_pagos_programados_cron.sql`: el saldo "en una fecha" de una OC
con anticipo pasa de programado a **solicitado 3 días antes** de la fecha
(decisión del usuario), con una tarea de **pg_cron cada hora** (`5 * * * *`,
`_liberar_pagos_programados`, sin EXECUTE para usuarios). Antes era el mismo
día y solo si alguien abría Aprobación de pagos. La pantalla sigue llamando
`liberar_pagos_programados` (misma regla). Sin anticipo y anticipo: nacen
**por aprobar** (`solicitado`) al CREAR la orden: ver "Las OC se aprueban en
Aprobación de pagos" abajo. Saldo "al ser entregado": lo libera `_oc_entrega_pagos` al quedar la
orden entregada completa (no con entrega parcial).
**Decisión del usuario (2026-10-22): se deja así** que, si después de aprobado
el saldo se anula o se reduce una entrada, el saldo siga aprobado (solo vuelve a
programado si todavía estaba solicitado). En la práctica pedir un reembolso al
proveedor es más complicado que pagar y ajustar después.
Un saldo que NACE con fecha a 3 días o menos (OC aprobada hoy, saldo para
pasado mañana) entra directo como solicitado: disparador BEFORE INSERT
`trg_pago_programado_vencido` (`20261105000000_saldo_programado_inmediato.sql`).
La regla de los 3 días vive en ese disparador y en `_liberar_pagos_programados`.

## Import de presupuesto: tabla grande, versión nueva y abandono (2026-10-07)

Probado con el proyecto de prueba ZZ-PRUEBA-VOLUMEN (1.500 ítems, 8.545
líneas de APU): el import completo tarda ~5,5 min (tandas de 40, ~8 s c/u).
- **Tabla grande**: `DescripcionTextarea` (presupuesto-table.tsx) ya no mide el
  alto con JS (height=auto + scrollHeight en un efecto por fila = recalcular la
  tabla entera por fila, O(n²)): un doble invisible en la misma celda del grid
  le da el alto con CSS. Antes 1.500 ítems congelaban el navegador >3 min.
- **Versión nueva desde Excel con hoja APU**: `handleConfirmarNombreVersion`
  pasa la versión explícita hasta `handleGuardar` (`VersionNuevaImport`).
  Antes el guardado leía `versionPendienteDesdeImport` del estado en el mismo
  evento (todavía null) y metía los ítems en la versión ACTUAL, duplicados.
- **Import abandonado** (`20261103000000_import_presupuesto_abandonado.sql`,
  decisión del usuario: avisar y obligar a reiniciar). El import lo dirige el
  navegador; cerrar o recargar la página lo deja a medias. Mientras corre: aviso
  del navegador (`beforeunload`) y letrero en la página. La página manda un
  latido cada 10 s (`latido_import_presupuesto` ->
  `presupuesto_versiones.import_latido_at`) y lo limpia al terminar. Al abrir el
  presupuesto, `descartar_import_abandonado` borra en una transacción la versión
  con más de 2 min sin latido (ítems, APU, revisión, transporte; si era la única
  versión, el presupuesto completo) y la anterior vuelve a ser la actual. No
  borra si hay requisiciones o contratos sobre esos ítems. Navegar dentro de la
  app no detiene el import (el latido vive con el ciclo, no con el componente).
- Mano de obra nunca hace auto-match en el import (regla de negocio): todas sus
  líneas quedan pendientes.
- Plazo de abandono: **2 minutos** (`20261106000000_import_abandonado_plazo.sql`).
  El latido también se manda al terminar cada tanda: en una pestaña en segundo
  plano Chrome espacia los temporizadores hasta 1 por minuto.
- **Versión nueva desde Excel**: `guardarPresupuestoConApu` limpia
  `estadosApu`/motivos/diferencias/transporte de la versión anterior. Antes
  "Revisar pendientes" mezclaba los ítems de las dos versiones (1.600 = 1.500
  nuevos + 100 viejos) y resolverlos editaba la versión anterior.
- Medido (1.500 ítems): import 5,5-6,2 min; abrir el presupuesto 3,6 s;
  "Revisar pendientes" con ~1.800 líneas pendientes de ~10.000: 4,3 s.

## Anexos de la requisición (2026-11-24)

`20270101006000_anexos_requisicion.sql` (reversa en `supabase/reversa/`), decisión del usuario: al crear una
requisición se pueden adjuntar archivos para Compras (opcionales; hasta 10, 10 MB, PDF, imagen, Excel o Word;
`lib/anexos-requisicion.ts`). Tabla `requisicion_anexos` (la ve quien ve la requisición; se escribe con
`agregar_anexo_requisicion` / `eliminar_anexo_requisicion`, solo quien la hizo y no cancelada ni rechazada;
historial `anexo_agregado` / `anexo_eliminado`) y bucket privado `requisiciones` (carpeta = id de la
requisición). El navegador sube después de crear la requisición (`subirAnexosRequisicion`); si alguno falla, la
requisición queda y se agrega desde el detalle. `components/anexos-requisicion.tsx`: `CampoAnexosNuevos`
(formulario), `AnexosRequisicion` (detalle de la requisición, con Añadir / Quitar para quien la hizo, y la
ventana del insumo en Requisiciones por comprar, solo ver). `requisiciones.soporte_url` sigue sin uso.
**Excel de Requisiciones por comprar** (2026-11-24): botón "Descargar Excel" sobre la tabla
(`lib/exportar-pedidos-compra.ts`, una fila por insumo de lo consultado) con la columna Anexos: enlace fijo
`/almacen/comprar-pedidos/anexos/<requisición>` (route handler bajo la ruta de la pestaña; pide la sesión, la
RLS decide; un anexo redirige a un enlace firmado de 5 min, varios muestran una página con la lista).
**Fecha de aprobación** (2026-12-10, pedido de la usuaria): columna "F. aprob." en la tabla, la ventana y el Excel
(`fechaAprobacionPedido`): `pedidos_insumos.resuelto_at` de la línea (extraordinaria: Gerencia; administrativa:
Subgerencia; con revisor: la revisión); la normal nace aprobada, así que es la del pedido.

## Salidas registradas, confirmar aprobaciones y fechas de requisición (2026-10-07)

- **Salidas** (`/almacen/salidas`, `components/salidas-pagina.tsx`): pestañas
  "Nueva salida" y "Salidas registradas" (`salidas-registradas-view.tsx`):
  filtros (insumo, fechas, ocultar anuladas), páginas de 50
  (`listar_salidas_registradas`, `20261104000000_salidas_registradas.sql`),
  Editar (cantidad, quién retira, observaciones) y Anular con motivo, sobre
  `editar_salida_almacen` / `anular_salida_almacen` que ya existían. Antes no
  había pantalla: una salida equivocada no se podía corregir y bloqueaba anular
  la entrada. `listar_salidas_proyecto` (sin uso, cortaba en 200) sigue en la
  base; su server action se quitó.
- **Aprobar requisiciones y órdenes de compra pide confirmación**
  (`components/confirmar-aprobacion.tsx`): en Aprobación de requisiciones,
  Aprobación de órdenes de compra y el detalle de la orden. Antes era un clic.
- **Fecha de la requisición**: no se modifica. Al modificar, el formulario
  muestra la fecha ORIGINAL (antes mostraba la de hoy) y la última
  modificación; el detalle muestra "Fecha de solicitud" y "Última
  modificación" (fecha y hora). La última modificación sale del evento
  `modificada` del historial (`obtenerRequisicion` -> `modificadaAt`), sin
  columna nueva.
- **Cancelar una requisición** actualiza el detalle apenas responde la base
  (estado y botones); antes esperaba la recarga completa (~3 s) y seguía
  diciendo "Pendiente".

## Seguridad de APU (2026-10-08)

`20261107000000_seguridad_apu.sql` (opción A, decisión del usuario). Antes
`apu`, `item_apu`, `apu_import_revision` y `transporte_precios` tenían una sola
política: cualquier usuario con sesión leía y MODIFICABA todo, de cualquier
proyecto, por la API (mueve el valor del presupuesto y el cupo de requisiciones).
- **Leer**: igual, cualquier usuario con sesión (APU recomendados e import leen
  APU de otros proyectos).
- **Crear / modificar / borrar**: `tiene_accion(uid, 'editar_presupuestos')`
  (hoy: Área Técnica, Líder Técnico, Administrador).
- **`item_apu` insert/update** también con `aprobar_insumos`:
  `aprobarSolicitudInsumo` ajusta la unidad de las líneas del import y agrega la
  línea del insumo nuevo en el flujo manual.
- No pasan por estas políticas los disparadores y funciones SECURITY DEFINER
  (aprobar MO/equipo, `borrar_solicitud_resuelta`, `descartar_import_abandonado`,
  `eliminar_apu_huerfano`). `recalcular_valor_apu(s)` no escriben en estas tablas.
- Una server action nueva que escriba en estas tablas desde otro rol necesita
  que ese rol tenga `editar_presupuestos`, o pasar por una función SECURITY DEFINER.
- **Opción B hecha (2026-10-22, `20261207000000_apu_por_proyecto.sql`)**: además
  de la acción, escribir exige que el APU / ítem / proyecto sea de un proyecto que
  el usuario ve (`_apus_de_proyectos_ajenos`, `_items_de_proyectos_ajenos`,
  conjuntos evaluados una vez por consulta). Un APU recién creado sin ítem no es
  de ningún proyecto y se puede llenar. Antes un Director sin proyectos cambió el
  APU de Malecón y duplicó el cupo de requisición de un ítem.

## Seguridad de documentos de contratos y datos bancarios (2026-10-15)

- **vr_neto automático** (`20261115000000_vr_neto_automatico.sql`): disparador
  `maestro_insumos_vr_neto` calcula `vr_neto = vr_unitario × (1 + iva/100)`
  (redondeado a centavos; = vr_unitario si excluye IVA o 0 %) en todo INSERT y
  en todo UPDATE de precio, IVA o excluye_iva. Lo que se mande en vr_neto se
  ignora.
- **S1** (`20261115100000_...`): la pestaña Control del proyecto
  (`admin.visualizacion`) ve los datos de los contratos, NO sus documentos:
  `contrato_documentos` y el bucket `contratos` exigen una pestaña de Contratos
  (solicitar, preaprobacion, contratos o aprobar_minutas). `enlaceDocumentoContrato`
  lo revisa igual.
- **S2**: banco, tipo y número de cuenta, y la certificación bancaria, solo con
  la acción `ver_datos_bancarios` (por defecto Director de obra, Legal, Líder
  Legal, Gerencia; Administrador siempre). Se leen con
  `datos_bancarios_contratistas(ids)` (SECURITY DEFINER; sin la acción devuelve
  vacío); `SELECT_CONTRATISTA` ya no pide esas columnas y
  `Contratista.datosBancariosVisibles` dice si vinieron. `editar_contratista`
  no cambia los datos bancarios ni la certificación sin la acción.
  `20261115200000_columnas_bancarias.sql` quita el SELECT directo de esas tres
  columnas (permiso por columna, aplicada). Una columna nueva en
  `contratistas` necesita su `grant select (col)` o no se podrá leer.
- **R1** (`20261115300000_control_proyecto_excedentes.sql`): los excedentes de
  `control_proyecto` se calculan dentro de la función solo con las órdenes del
  proyecto (`exc_base` / `exc_lineas`, misma regla que
  `v_ordenes_compra_items_costos`). Antes leía la vista, que hace la ventana
  sobre las órdenes de TODOS los proyectos. Verificado: mismo resultado en los
  3 proyectos y en un caso de prueba con excedente.

## Nombres visibles e historial de pagos, terceros y proveedores (2026-10-19)

Salen de la revisión por roles (`docs/agentes/revisiones/2026-10-19/`, E1).
- **Nombre y rol de cada persona visibles para todos** (decisión del usuario,
  `20261118000000_perfiles_nombre_y_rol_visibles.sql`): `perfiles` se lee en
  todas sus filas, pero solo `id`, `nombre` y `rol_id` (permiso por columna;
  correo, usuario y banderas siguen ocultos y los leen las funciones SECURITY
  DEFINER). `roles` se lee (`id`, `clave`, `nombre`). Antes solo el propio
  usuario, el Administrador y Compras leían perfiles: "Solicitado por" salía "—".
  Una columna nueva de `perfiles` que deban leer las pantallas necesita su
  `grant select (col)`. `obtener_permisos_usuario` usa `es_admin()` en vez de
  leer la columna.
- **Historial** (`20261118100000_historial_pagos_terceros_proveedores.sql`):
  disparadores `trg_historial_pago` (creado, cada cambio de estado, tercero o
  cuenta cambiados, valor cambiado; los pagos viejos reconstruidos) y
  `trg_historial_proveedor` (creado; editado con los campos que cambiaron) en
  `historial_eventos`. Terceros NO escriben nada nuevo: `historial_entidad
  ('tercero', id)` traduce `terceros_auditoria` (que ya existía) a eventos de
  tercero y cuentas. `historial_entidad` devuelve también `usuario_rol`; la
  línea de tiempo muestra "Nombre (Rol)" y "Sistema o carga de datos" sin usuario.
  Botón Historial en Aprobación de pagos, Consolidado, ficha del tercero y
  Proveedores.
- **Fases 3 y 4** (`20261118200000_historial_completo_y_auditoria.sql`, va
  después de la anterior): disparadores en contratistas (creado, editado; los
  datos bancarios solo constan como "(reservado)") y sus documentos (subido /
  reemplazado / quitado: borrar + subir en la misma transacción se junta en un
  "reemplazado"), minuta (`minuta_guardada` con lo que cambió; no cuando el
  guardado es parte de enviar/aprobar), entradas (registrada, editada,
  `linea_editada`, anulada), salidas, solicitudes de insumo/MO/equipo
  (solicitada, aprobada, rechazada: se BORRAN al resolverse, el historial
  queda), presupuestos y versiones (creado, versión creada/descartada,
  descartado), roles y permisos, usuarios (creado, rol, todos los proyectos,
  proyectos asignados/quitados). Lo existente se reconstruye (`reconstruido`).
  Ayudas `_anotar_historial` y `_jsonb_cambios`; `_eventos_terceros_auditoria`
  traduce terceros_auditoria (la usan historial_entidad y la auditoría).
  historial_entidad: rol, usuario, solicitudes y lo ya borrado solo para el
  Administrador.
- **Auditoría** `/admin/auditoria` (solo Administrador, sección Usuarios y
  permisos de Admin): `listar_auditoria(tipo, usuario, desde, hasta, offset,
  limite)` junta historial_eventos y terceros_auditoria, más reciente primero,
  páginas de 50 (índices por fecha) y una referencia legible por tipo calculada
  solo para la página. Etiquetas y detalle = los de la línea de tiempo
  (`definicionEvento`, `detalleEvento`, `quienHizo` en historial-timeline).
  Botón/sección Historial también en Contratistas, Entradas y Salidas
  registradas. Presupuesto, roles y usuarios: por ahora solo en Auditoría.
- Un evento nuevo: agregar su etiqueta en `EVENTOS_POR_TIPO` y, si tiene
  datos, su detalle en `detalleEvento`; un tipo nuevo: también en el CHECK de
  `historial_eventos.entidad_tipo`, en historial_entidad (permiso) y en
  `TipoHistorial` / `NOMBRE_TIPO_HISTORIAL`.
- El documento reemplazado de un contratista se sigue borrando del bucket
  (solo queda su nombre en el historial).
- **Proveedores con el mínimo acceso** (`20261118300000_proveedores_lectura_minima.sql`,
  E2; regla del usuario: acceso a las tablas solo para quien lo necesita):
  todos los proveedores = Comprar, Editar proveedores, pestaña Proveedores o
  Administrador; además, quien tiene Registro de OC, Aprobación de OC o Control
  del proyecto lee SOLO los proveedores de las órdenes que ya puede ver
  (`proveedores_select_de_ordenes`, subconsulta sobre ordenes_compra con su
  RLS). Sin sesión, nada. (`informacion_bancaria` se borró en 20261223000000.)
- **Ningún permiso se salta los proyectos** (`20261118500000_permisos_por_proyecto.sql`,
  E3; va después de las de la auditoría de RLS 20261118400000-430000): Comprar,
  aprobar/rechazar/desaprobar/cancelar OC, Aprobar requisiciones y Aprobar
  insumos valen solo en los proyectos de la persona (asignados, o todos con
  "Todos los proyectos" en Usuarios y accesos). Se quitó
  `proyectos_select_compras`; OC, líneas y requisiciones con Comprar exigen el
  proyecto. Las funciones de escritura de OC y requisiciones se envolvieron
  (`_<nombre>_sin_proyecto` + `_exigir_proyecto`). Siguen globales: catálogos
  (proveedores, maestra, histórico de precios) y A&F. Si se agrega una función
  de escritura sobre OC o requisiciones, debe revisar el proyecto.
- **Cambio de cuenta con pagos en curso** (`20261206000000_cuenta_cambiada_en_pagos.sql`,
  decisión del usuario 2026-10-22: Financiera la puede cambiar sin otra
  aprobación, pero a la vista). Un pago apunta a la cuenta, no copia el número.
  Si la cuenta cambia de banco, tipo o número, `trg_cuenta_tercero_sigue_pagos`
  anota `cuenta_modificada` (de → a, quién) en el historial de cada pago
  programado / solicitado / aprobado / liquidado que la usa y lo marca
  (`pagos.cuenta_modificada`): novedad "La cuenta bancaria cambió…: confírmala
  antes de pagar" hasta que A&F confirme la cuenta del pago en el Consolidado (botón Tercero,
  `asignar_tercero_pago` limpia la marca). Si la cuenta pasa a PENDIENTE o
  INACTIVO, la novedad de sus pagos se recalcula (inactiva tiene su propio texto).
  Quien puede verificar y cambia el número la deja ACTIVA (verificada por él);
  quien no, la devuelve a PENDIENTE.
- **Contratistas -> Terceros** (`20261118700000_contratistas_a_terceros.sql`,
  E5; decisiones del usuario 2026-10-21; **reemplazado por 20261222000000**: el
  contratista ya no tiene datos bancarios, se enlaza al tercero con
  `tercero_id`; lo que sigue sobre banco y cuenta del contratista es historia): el banco del contratista es una lista
  (tabla `bancos`, la misma de Terceros; `trg_contratista_validar_banco` lo
  exige al crear o al cambiarlo) y el documento es solo números (DV aparte).
  Tipo de cuenta: "CUENTA CORRIENTE" / "CUENTA AHORROS" en pantalla
  (`ETIQUETA_TIPO_CUENTA`), en la base siguen `corriente`/`ahorros` y
  `CORRIENTE`/`AHORROS`. Al crear el contratista o cambiar sus datos bancarios,
  `trg_contratista_a_tercero` crea el tercero (si no hay uno con ese
  documento) y le agrega la cuenta SIEMPRE PENDIENTE. `_enlazar_pagos_tercero`
  (disparadores en terceros y terceros_cuentas) pone el tercero a los pagos de
  actas "Sin tercero" con ese documento y la cuenta cuando queda UNA verificada.
  Quien tiene Verificar cuentas de terceros descarga la certificación bancaria
  del contratista desde la ficha del tercero (`certificacion_bancaria_tercero` +
  política `contratistas_certificacion_verificar` del bucket). Admin › Bancos
  (`/admin/bancos`, `guardar_banco` / `listar_bancos_admin`): crear, renombrar
  (actualiza `contratistas.banco`, con la bandera `app.renombrando_banco` para
  que no se valide ni se cree cuenta ni historial) y desactivar. Los
  contratistas de prueba viejos no se convirtieron.
- **Avance anterior de actas por %** (`20261126000000_avance_anterior_actas_sin_porcentaje.sql`,
  E6): en `contrato_para_acta` (`avance_otras`) y `detalle_acta`
  (`avance_anterior`), un acta sin `porcentaje_avance` (de antes de las actas
  sobre el contrato, como el Acta 1 de CJ-14) cuenta lo cobrado como % del
  valor. El tope por saldo ya estaba en `_guardar_acta`; el formulario muestra
  el saldo y el % máximo que queda.
  Comparte número con `20261126000000_polizas.sql`: `20261128000000` junta las
  dos versiones de `contrato_para_acta` (sin `poliza_estado` se bloquean todas las actas).
- **Bruto y neto de actas** (E7, decisión del usuario 2026-10-21): Control del
  proyecto suma el BRUTO (lo que cuesta la obra) y lo dice "(bruto)"; A&F paga
  el NETO ("Valor a pagar") y debajo muestra "Bruto del acta" (`actaBruto`, del
  embed `acta:actas(valor_bruto)`; sale solo si quien consulta lee el acta).
- **Liquidación visible después de liquidar** (2026-12-22, decisión del usuario, para Financiera): Liquidados, PSE y
  Dispersados llevan Valor documento y las columnas de la liquidación (`colsLiquidacion`; por eso también salen en
  Descargar), y la ventana de un pago dispersado muestra el recuadro Liquidación solo para consulta
  (`verLiquidacion`). "Todos" sigue igual: va sin scroll de lado.
- **Descargar el Consolidado** (2026-12-16, decisiones del usuario; sin migración): botón "Descargar" en todas las
  pestañas. Baja un ZIP con `consolidado.xlsx` (las columnas que muestra la pestaña, de TODAS las páginas con los
  filtros, más total y columna Soportes con enlace RELATIVO al archivo o carpeta dentro del ZIP) y
  `soportes/REF <ref> - <tercero>/<Tipo> - <nombre>`: todos los soportes del pago (los de "Ver soportes", también la
  cotización, más las facturas registradas de la OC; NO la constancia del dispersor ni de PSE). Para no cargar el
  servidor el ZIP lo arma el NAVEGADOR (`lib/descarga-consolidado.ts`, librería `fflate`, sin comprimir): el servidor
  solo da `pagosParaDescarga` (tandas de 100, tope 1.000 pagos) y `firmarArchivosDescarga` (enlaces firmados de 15 min,
  tandas de 50, con la sesión de quien descarga: la política del bucket decide); los archivos se bajan directo de
  Storage, 4 a la vez. En Chrome y Edge se escribe al disco mientras baja (`showSaveFilePicker`); en otros navegadores,
  en memoria. Barra de avance y "Cancelar"; lo que no se pudo bajar va en `LEEME - soportes que no se descargaron.txt`.
  Las filas de gasto de caja menor no van (el reembolso lleva su relación con los soportes). Columnas en pesos: la
  columna de la tabla lleva `valorExcel` (`ColumnaExcel`). Ojo: los soportes descargados cuentan en el tráfico de
  salida de Storage del plan de Supabase.
- **Consolidado: varios años y semanas** (decisión del usuario 2026-10-21):
  `FiltrosConsolidado.anios` / `.semanas` (listas; vacías = todos) con `.in()`
  en `listarConsolidado`; las semanas valen en cada año elegido. Selector
  `SelectorNumeros` (`components/selector-numeros.tsx`); por omisión la semana
  actual. La tabla tiene columna Semana junto al ITEM.
- **Semana de aprobación y semana de creación** (decisión del usuario
  2026-10-23): `pagos.anio` / `semana` son la semana en que se APROBÓ el pago
  (la del ITEM, `_pago_asignar_item` usa `aprobado_en`), no la de creación. Los
  consolidados y el Consolidado Gerencia tienen los dos filtros
  (`components/filtro-semanas.tsx`): "Semana de aprobación (ITEM)" (por omisión
  la actual) y "Semana de creación" (`creado_en`, por omisión todas;
  `FiltroCreacion.aniosCreacion` / `semanasCreacion`). La de creación se filtra
  con rangos lunes a lunes en hora de Colombia (`rangosSemanasIso` en
  `lib/pagos.ts`, con pruebas; `filtrarSemanaCreacion` en `lib/pagos-db.ts`, un
  solo `.or`) y el conteo de pestañas los recibe en
  `conteo_etapas_consolidado(..., p_creado_desde, p_creado_hasta)`
  (`20261218000000`; solo se mandan si se eligió el filtro).
- **Mis pendientes** (T1, `/pendientes`, `20261127000000_mis_pendientes.sql`;
  decisiones del usuario 2026-10-21): bandeja POR PERSONA, no por rol; le sale a
  todos los que pueden resolverlo y el primero que lo resuelve lo quita de la
  de todos; solo en la app (sin correo por ahora). No se guarda: `_pendientes_de(uid)`
  (interna, sin grant) lo calcula del estado de cada cosa con tres reglas
  visibles: acción de la matriz (`tiene_accion`), proyectos (`proyectos_visibles`;
  A&F, maestra de insumos y cuentas de terceros son globales como su RLS) y lo
  suyo (contrato/otrosí devuelto, acta rechazada, contrato vencido, requisiciones
  atrasadas = "seguimiento"). `mis_pendientes(p_por_grupo)` agrupa por tipo con
  total, suma, vencidos, el más viejo y como mucho 20 filas; `contar_mis_pendientes()`
  da el número del menú (solo "hacer"). Ambas usan `auth.uid()`. Títulos y
  acción de cada tipo en `lib/pendientes.ts` (`GRUPOS_PENDIENTES`). Es la
  pantalla de entrada después de elegir proyecto y la primera opción del menú;
  abrir un pendiente de otro proyecto cambia antes el proyecto actual. **Si se
  agrega un paso con aprobación, sumarlo en `_pendientes_de` y en
  `GRUPOS_PENDIENTES`.** Pólizas (rama de spr) falta sumarlas al unirlas.
- **Pagos de semanas anteriores sin pagar** (`20270101005300`, 2026-11-23, decisión del usuario): en
  Mis pendientes de Financiera (`gestionar_pagos`, consolidados que ve), tipo `pago_semana_anterior`:
  pago `aprobado` (no dispersado) cuya semana de pago ya pasó, en cualquier etapa. Vence el domingo de
  su semana; el enlace va a la pestaña del Consolidado donde está (liquidados no PSE: Realizar Pagos).
- **Soportes** (T4, `20261202000000_soportes_oc_actas_entradas.sql`, decisiones
  del usuario 2026-10-21; numerada después de las de spr hasta 20261201000000):
  - **Generar OC**: soporte OBLIGATORIO (cotización, cuenta de cobro o factura;
    `orden_compra_soportes`, bucket privado `ordenes_compra`). Se sube primero y
    `crear_orden_compra_con_soporte` crea la orden y lo registra en una
    transacción; `crear_orden_compra` ya NO se puede llamar desde la app (sin
    EXECUTE para usuarios). Se ve en el detalle de la OC (`listarSoportesOrden`,
    `enlaceSoporteOrden`).
  - **Actas**: dos grupos en el formulario, soporte de pago (factura o cuenta de
    cobro, `TIPOS_SOPORTE_PAGO`) y otros (memoria, fotos, otro). Con pago es
    obligatorio el de pago (`_pago_de_acta` acepta factura o `cuenta_cobro`); la
    liquidación con neto $ 0 no tiene pago. El CHECK de `acta_soportes`
    conserva `firmada_contratista` (firmas de spr).
  - **Entradas**: soporte de la remisión, opcional (`entrada_soportes`, bucket
    `entradas`, `guardar_remision_entrada` pone o cambia el archivo). Al
    registrar y al editar; botón "Remisión" en la entrada.
    Se leen por `entradas_almacen_select` (`20261205000000`): pestaña Entradas en
    sus proyectos o quien ve la OC. Antes la tabla no tenía política y nadie las veía.
  - Componente `CampoSoporte` y ayudas en `lib/soportes.ts`.
- **Observaciones del cuadro en el pago** (2026-12-03, pedido de la usuaria, sin migración): `Pago.pagoObservaciones` trae también
  las del ítem del pago administrativo. Salen en la ventana del pago del Consolidado, en la pestaña PSE (columna "Concepto y
  observaciones") y en el detalle de Realizar Pagos. Por PSE suelen traer usuario y clave: NO van en el PDF del soporte de pago
  (se copia a Drive), en los Excel ni en Seguimiento del proyecto.
- **Cambiar el grupo empresarial** (`20270101010000`, 2026-12-03, pedido de la usuaria; caso: una nómina cuyo grupo es otro):
  en Preparación, Financiera (`gestionar_pagos`) cambia la empresa de uno o varios pagos (`cambiar_empresa_pagos`,
  `components/cambiar-empresa-pagos-dialog.tsx`; botón de la lista y en la ventana del pago). El pago pasa al consolidado de la
  empresa nueva; si esa empresa no tiene, se queda en el que está. En pagos administrativos cambia también el ítem del cuadro;
  la OC y el acta conservan la empresa de su documento. Evento `empresa_cambiada` (pago y cuadro). Un pago sin consolidado (su
  empresa no tiene) no lo ve Financiera: solo Aprobación de pagos.
- **REF del pago** (reemplaza al ITEM, `20261231000000`, decisión del usuario
  2026-11-05): al APROBAR el pago recibe solo su semana de pago
  (`_pago_asignar_item`, mismo nombre); al ENVIAR A LIQUIDAR recibe
  `pagos.referencia` = '<número del proyecto>-<consecutivo de 5>' ('001-00001',
  `_pago_asignar_referencia`, contador `contadores_proyecto` tipo 'pago', en
  orden de semana y aprobación), que ya no cambia nunca. Se muestra "REF
  001-00001"; en el archivo del banco va "REF 001 00001" y el soporte del
  dispersor tiene columna REF. En Preparación: "Pasar a la semana siguiente" y
  "Devolver a la semana anterior" (`mover_pagos_semana`, nunca antes de la
  semana actual). "Devolver a preparación" (`devolver_pagos_a_preparacion`):
  enviados a liquidar u observados, no liquidados; CONSERVAN su REF. La columna
  `pagos.item` y `pagos_contadores` quedan sin uso; "tiene semana" es lo que
  antes era "tiene ITEM". El Excel de liquidación tiene columna REF (se
  reconoce cada fila por el id interno).
- **Códigos por proyecto** (`20261230000000`, decisión del usuario
  2026-11-05): `proyectos.numero` (001-999, el siguiente libre al crearlo; se
  cambia en Control administrativo mientras el proyecto no tenga órdenes,
  contratos ni pagos con REF). `ordenes_compra.numero` y `contratos.numero` son
  el consecutivo DEL PROYECTO y `codigo` guarda 'OC-001-0001' / 'CJ-001-0001'
  (disparadores `trg_oc_codigo` y `_asignar_numero_contrato`). El número del
  contrato aprobado (`numero_contrato`) es el mismo código, sin año; las
  minutas imprimen "No. CJ-001-0001". Actas: "Acta 01" (`numeroActa`).
  Requisiciones igual desde `20261231400000`: `requisiciones.numero` es el
  consecutivo del proyecto y `codigo` = 'RQ-001-0001' (`trg_requisicion_codigo`,
  contador tipo 'requisicion'; `requisiciones_vista` lo trae al final). Las
  listas de varios proyectos se ordenan por fecha, no por número.
- **ITEM del consolidado** (ANTES de `20261231000000`): consecutivo por consolidado y semana
  (`pagos_contadores`), se da al aprobar y nunca se reutiliza: un pago anulado
  conserva su ITEM y uno borrado a mano en la base deja el hueco.

## Consolidados separados (2026-10-22)

Decisiones del usuario: hay dos equipos de Contabilidad; uno maneja SOLO el
Consolidado Bogotá (CONYCA) y no debe ver los otros consolidados ni pistas de
que existen; el otro maneja los tres.
- **El de Bogotá se llama solo "Consolidado"** (`20261216000000`, decisión del
  usuario 2026-10-23: ni la pantalla ni el Excel deben dar pistas de que hay
  otros). La clave sigue `bogota`; Vanur y Otros conservan su nombre.
- **Una pestaña por consolidado** (`20261210000000_consolidados_separados.sql`):
  `ayf.consolidado_bogota` / `_vanur` / `_otros` (= `consolidados.clave`),
  rutas `/ayf/consolidado/<clave>` (una sola página, `[clave]`); `/ayf/consolidado`
  lleva a la primera que tenga la persona. Sin subgrupo en el menú y sin
  selector ni columna de consolidado en la pantalla. Los roles que tenían
  `ayf.consolidado` recibieron las tres. Roles de Contabilidad
  (`20261211000000_roles_contabilidad.sql`): **Contabilidad Barranquilla**
  (`contabilidad_barranquilla`, el rol Contabilidad de antes renombrado: los
  tres consolidados + Terceros) y **Contabilidad Bogotá** (`contabilidad_bogota`:
  solo Consolidado Bogotá + Terceros; desde `20270101004000` se llama solo "Contabilidad", sin pistas de
  otros consolidados). Ninguno tiene acciones. Constantes en `lib/pagos.ts` (`CONSOLIDADOS`,
  `PESTANA_CONSOLIDADO`, `esClaveConsolidado`).
- **La base lo exige**: `_consolidados_visibles(uid)` (los de las pestañas que
  tiene), `_ve_algun_consolidado`, `_ve_pago(uid, pago)`. Un pago se lee con
  Aprobación de pagos o con la pestaña de SU consolidado (los pagos sin
  consolidado, solo Aprobación de pagos). Siguen esa regla: `consolidados`,
  `pagos_fallos` (por la empresa del proyecto de la OC), las lecturas "desde un
  pago" de OC / líneas / pedidos / proveedores (subconsulta sobre pagos),
  `actas_select_de_pagos` (y con ella sus soportes y archivos), terceros y
  cuentas (algún consolidado), `historial_entidad('pago')`, `_pendientes_de`
  (pagos sin tercero o cuenta; el enlace va a la pestaña del consolidado),
  `detalle_acta` y `asignar_tercero_pago`. Requisiciones administrativas:
  completas con Aprobación de pagos (`_ve_requisiciones_admin` ya no mira el
  consolidado); desde un consolidado, la cabecera y solo los ítems de sus pagos.
  Las funciones de la rama de spr se parcharon sobre su versión VIVA (reemplazo
  de texto exacto, falla si no lo encuentra): si spr las recrea, tiene que
  conservar estos cambios.
- **Columnas del Consolidado** (decisión del usuario): sin factura, concepto,
  tipo de pago ni estado (los anulados van en gris; el filtro de estado sigue).
  Sin el filtro / aviso de pagos sin ITEM (empresa sin consolidado): esos los
  ve Aprobación de pagos.
- **Doble clic en un pago** (Consolidado y Aprobación de pagos,
  `components/detalle-origen-pago.tsx`): la OC completa, el acta, o el ítem de
  la requisición administrativa (`obtenerRequisicionAdminDePago`), con el pago y
  los botones de la fila abajo (`BarraPago`). `obtenerActa` acepta también esas
  pestañas (la base decide por el pago).

## Consolidado Gerencia `/ayf/consolidado-gerencia` (2026-10-22)

`20261212000000_consolidado_gerencia.sql` (decisión del usuario: control de
Gerencia, junta los tres consolidados; se le agregarán columnas).
- Pestaña `ayf.consolidado_gerencia` (rol Gerencia): `_consolidados_visibles`
  devuelve TODOS los consolidados con ella, así que RLS, embeds y detalles
  funcionan igual que en cada consolidado. Solo consulta.
- Filtros: años / semanas (`SelectorNumeros`), grupo empresarial, tercero
  (texto), proyecto y solicitante (`opciones_consolidado_gerencia()`, solo los
  que tienen pagos con consolidado). Columnas: ITEM, semana/año, grupo
  empresarial, tercero, proyecto, solicitante, valor a pagar y soporte. El ITEM
  se repite entre consolidados (es por consolidado y semana).
- **Soporte** (`soportesDePagos`, tres consultas por página): OC = soporte de
  la orden (factura / cuenta de cobro antes que cotización); acta = su factura
  o cuenta de cobro; requisición administrativa = el del ítem.
- **Soporte de los ítems de requisiciones administrativas** (no existía):
  `requisicion_admin_items.soporte_*` (factura o cuenta de cobro; OBLIGATORIO
  desde `20261213000000`, decisión del usuario: los ítems del Excel de PSE lo
  piden uno por uno),
  bucket privado `requisiciones_admin` (`<uid>/...`). El navegador sube y
  `_guardar_requisicion_admin` lo valida (`_validar_soporte_req_admin`) y lo
  copia al ítem (se conserva al modificar porque viaja en el ítem). Se ve en el
  detalle (`verSoporteReqAdmin`).
- `_pago_desglose_origen` llena ahora `solicitado_por` (quien hizo la
  requisición) y `valor_documento` de los pagos de requisiciones administrativas.
- Parcha sobre la versión VIVA `_guardar_requisicion_admin`,
  `detalle_requisicion_admin` y `_pago_desglose_origen` (texto exacto).

## Titular de la cuenta distinto de quien factura (2026-10-23)

`20261214000000_titular_cuenta_pagos.sql` (decisión del usuario; caso:
CONSTRUCCIÓN SAS factura y la cuenta es de Luis Carlos Pérez). Casilla "El
titular de la cuenta es otro tercero" (`components/campo-titular-cuenta.tsx`,
`lib/titular-cuenta.ts`) en Generar OC y en el formulario del acta; la
requisición administrativa ya la tenía en su ítem. Requisiciones de obra no
(no eligen proveedor).
- El pago sigue siendo DE quien factura (`pagos.tercero_id`: proveedor,
  contratista o quien factura la requisición administrativa; ahí van las
  retenciones) y se consigna en `cuenta_tercero_id`, que es del
  `pagos.titular_tercero_id` (null = del mismo tercero). La requisición
  administrativa antes ponía el titular como tercero: ahora igual que las demás.
- `ordenes_compra` / `actas` guardan `titular_tercero_id` + `cuenta_tercero_id`
  (los dos o ninguno). `crear_orden_compra_con_soporte` tiene `p_titular`
  (`{tercero_id, cuenta_id}`, solo se manda si hay); el acta lo manda en
  `p_datos.titular` (`_fijar_titular_acta` en crear/editar). `_titular_valido`:
  titular en Terceros, cuenta suya y no inactiva; titular = quien factura se
  guarda como sin titular. `_crear_pagos_orden`, `_pago_de_acta`,
  `resolicitar_pago`, `_crear_pagos_requisicion_admin`, `_enlazar_pagos_tercero`
  (no le pone la cuenta del tercero a un pago con titular) y
  `asignar_tercero_pago` (acepta una cuenta del titular y lo conserva) parchados
  sobre su versión viva.
- **pagos tiene dos llaves hacia terceros**: todo embed nombra la llave
  (`terceros!pagos_tercero_id_fkey`, `titular:terceros!pagos_titular_tercero_id_fkey`).
  La migración va ANTES que el código. `Pago.cuentaTitular`: el Consolidado lo
  muestra debajo de la cuenta ("Titular: …"), Aprobación de pagos y el detalle
  dicen "cuenta de …".

**"Otro": titular escrito a mano** (`20270101010800_titular_escrito_a_mano.sql`, reversa en
`supabase/reversa/`; decisión del usuario 2026-12-09). Donde se elige un titular distinto de quien
factura (Generar OC, Contratos y Otrosí con `CampoTitularCuenta`, "Pagar a alguien nuevo" del acta, y el
ítem de Pagos administrativos con su botón "Otro"), además de buscarlo en Terceros se pueden escribir sus
datos (`FormularioTitularManual`, `components/titular-manual.tsx`): tipo (CC, NIT, CE, PPT, PA) y número
de documento, nombres o razón social, banco, tipo y número de cuenta y la certificación bancaria; sin RUT
ni contacto. El navegador sube la certificación a `terceros/nuevo/<uid>/` y `crearTitularCuenta` llama
`crear_titular_cuenta` (cualquier sesión): si el documento ya existe usa ese tercero; si no, lo crea con
`terceros.solo_titular` = true. La cuenta (si no la tenía) queda PENDIENTE con
`terceros_cuentas.escrita_a_mano` = true. Devuelve un `TitularCuenta` normal (`escritoAMano`), así que OC,
actas, contratos, otrosí y pagos administrativos lo guardan como siempre (`_titular_valido`). Un tercero
creado y no usado (se abandonó el formulario) queda en Terceros; se borra con "Eliminar tercero".
- **Bloqueo** (decisión del usuario): un pago cuya cuenta es escrita a mano y no está ACTIVA no pasa a
  liquidar (`enviar_pagos_a_liquidar`; el detalle devuelve `sin_verificar`; `puedeIrALiquidacion` mira
  `Pago.titularManual`). Su novedad lo dice, y el Consolidado y la ventana del pago lo marcan
  ("Titular a mano · verificar"). Al verificarla en Terceros › Cuentas por verificar (marcada "Escrita a
  mano", `cuentas_por_verificar` trae `escrita_a_mano` / `solo_titular`) el pago sigue normal.
- **"Solo titular"**: etiqueta en Terceros y aviso en su ficha. No puede ser proveedor, contratista ni quien
  factura en un pago administrativo (`trg_*_tercero_completo` con `_exigir_tercero_completo`). Deja de serlo
  solo (`trg_tercero_completa_solo_titular`) cuando Financiera le sube el RUT y llena correo, teléfono,
  dirección y ciudad en su ficha: mismo tercero, mismas cuentas e historial.

## Órdenes de compra: Transferencia o PSE (2026-10-23)

`20261219000000_oc_metodo_pago_pse.sql` (decisiones del usuario). En Generar OC,
después del proveedor, "¿Cómo se paga?" (`components/metodo-pago-oc.tsx`,
`lib/metodo-pago-oc.ts`):
- **Transferencia**: la cuenta sale de **Terceros** (la que verifica Financiera),
  ya no de `informacion_bancaria` (el pago nunca la usó; la tarjeta del proveedor
  ya no la muestra). `cuentas_proveedor_oc` (Compras no lee Terceros por RLS):
  con una cuenta se elige sola, con varias se escoge. Sin ninguna (o sin
  tercero) la orden se crea igual (decisión del usuario): el pago llega a A&F
  sin cuenta; cuando A&F inscribe al proveedor en Terceros el pago queda a su
  nombre, y cuando registra y verifica la cuenta el pago la recibe
  (`_enlazar_pagos_tercero`, que antes solo lo hacía con actas). La casilla del titular
  aparte (20261214000000) sigue igual. La cuenta elegida queda en
  `ordenes_compra.cuenta_tercero_id` también sin titular (se relajó
  `ordenes_compra_titular_cuenta_check`) y `_crear_pagos_orden` la usa.
- **PSE**: sin cuenta. Observaciones (`pago_observaciones`) y, con la casilla
  "El titular no es <proveedor>", nombre, tipo (CC, NIT, PPT, CE) y documento
  (`pse_titular_*`; vacío = el proveedor). El pago queda a nombre del proveedor,
  sin cuenta y sin novedad de cuenta (`_pago_novedad`); `_enlazar_pagos_tercero`
  no le pone cuenta después.
- Lo valida `_fijar_pago_orden` (parámetro `p_pago` de
  `crear_orden_compra_con_soporte`; null = código anterior, sin cambios).
- **Pagos**: `mapPago` lee el método de la OC: origen "OC N · PSE", cuenta
  "PSE", el titular PSE en `cuentaTitular` y `pagoObservaciones`
  (`textoCuentaPago`). El detalle de la OC muestra "Forma de pago".
- La migración pasó a Terceros como PENDIENTE las cuentas que solo estaban en
  `informacion_bancaria` (31; se omitió un fondo de Alianza Fiduciaria).
  Estado de las cuentas de proveedores al 2026-10-23:
  `docs/estado-cuentas-proveedores.xlsx` (local, no está en git).

## Contratos: Transferencia o PSE (2026-10-23)

`20261220000000_contrato_metodo_pago_pse.sql` (va después de 20261219000000;
decisión del usuario). En "Forma de pago" de la solicitud (por grupos y
general), "¿Cómo se paga?" (`components/metodo-pago-contrato.tsx`):
Transferencia (cuenta del contratista en Terceros: al crear el contratista ya
se inscribe con la cuenta PENDIENTE, 20261118700000) o PSE, con la información
para pagar en observaciones (obligatoria). `contratos.metodo_pago` /
`pago_observaciones`, guardados por `_fijar_pago_contrato` (en los cuatro
crear/reenviar, como `_fijar_requiere_poliza`; sin `metodo_pago` en p_datos no
cambia nada). Las actas de un contrato PSE: el formulario no ofrece titular
aparte (`contrato_para_acta.metodo_pago`), `_pago_de_acta` crea el pago sin
cuenta ni titular, `_pago_novedad` no pide cuenta y `_enlazar_pagos_tercero`
no le pone cuenta. En Pagos: origen "Acta N · CJ-… · PSE", cuenta "PSE" y las
observaciones del contrato (`mapPago`). El detalle del contrato dice "Se paga por".
Con PSE, la casilla "El titular tiene otro nombre" pide el nombre
(`contratos.pse_titular_nombre`, `20261224000000`; null = el contratista):
lo valida `_fijar_pago_contrato` y A&F lo ve en el pago de cada acta (`cuentaTitular`).
**Depositar a otro tercero** (`20270101000600`, decisión del usuario 2026-11-12):
la casilla de PSE se llama así y también está en Transferencia. En Transferencia
se elige un tercero de Terceros y una de sus cuentas (`CampoTitularCuenta`):
`contratos.titular_tercero_id` / `cuenta_tercero_id` (los dos o ninguno), los
guarda `_fijar_pago_contrato` con `_titular_valido` (`p_datos.titular`; el mismo
contratista = sin titular aparte). Se lee con `titular_de_contrato` (Terceros
solo lo lee A&F): formulario al corregir, detalle ("Se paga por") y el acta
NUEVA, que lo trae por omisión y se puede cambiar; el pago sale del acta como
siempre (actas viejas no cambian). En TS: `titularTransferenciaContrato`.

**Acta: depositar a otro tercero con autorización de Jurídica** (`20270101000700`,
decisión del usuario 2026-11-12). En el acta, `TitularActa`
(`components/titular-acta.tsx`): casilla "Depositar a otro tercero", lista con el
tercero del contrato (marcado al crear) y "Pagar a alguien nuevo" (diálogo:
tercero de Terceros + cuenta + autorización firmada, soporte tipo
`autorizacion_tercero`, obligatorio). Otro tercero que no es el del contrato
(`pideAutorizacionTercero`) deja `actas.autorizacion_estado = 'por_revisar'`
(`_fijar_titular_acta`, que exige el soporte) y avisa a Legal / Líder Legal; el
pago NO llega a A&F (`_pago_de_acta` lo anula o no lo crea) hasta que Jurídica
lo autoriza en **Autorizaciones de pago a otro tercero**
(`/contratos/autorizaciones-terceros`, pestaña `contratos.autorizar_terceros`,
dada a quien tenía Pre aprobación; `resolver_autorizacion_acta`, acción
`aprobar_contratos`). Rechazar deja el acta rechazada (se corrige y reenvía).
Corregir el acta con el mismo tercero y cuenta ya autorizados no la vuelve a pedir.
Política `actas_select_autorizacion` para que Jurídica lea el acta y el archivo.

**Modificar un contrato antes de aprobar la póliza** (`20270101000800`, decisión
del usuario 2026-11-12): botón "Modificar solicitud" (quien la pidió, Contratos
por grupos y generales; `reabrir_solicitud_contrato`: queda devuelta, "Corregir
y reenviar", vuelve a Pre-aprobación y a la aprobación del contrato) y
"Modificar minuta" (Jurídica en Pre-aprobación; `reabrir_minuta_contrato`: la
minuta queda devuelta y se envía otra vez). `components/boton-modificar-contrato.tsx`,
`contrato_modificable` decide si sale: solicitud por revisar o pre-aprobada, póliza
no aprobada, sin liquidar, sin actas ni otrosí (no rechazados). Conserva el número
CJ y la minuta guardada; borra la firma del representante y deja la póliza en
null (se recalcula al aprobar; la por revisar queda devuelta).

## Terceros: el centro de a quién se le paga (2026-10-23)

Decisión del usuario (diseño): `terceros` es TODO aquel a quien CONYCA le
paga (proveedores, contratistas, después empleados). Identidad y cuentas
bancarias viven solo ahí (`terceros_cuentas`, verificadas por A&F); cada rol
tiene su tabla con `tercero_id` y lo propio del rol (contratistas: representante,
contacto, documentos; proveedores: id_prov, tipo, estado; empleados: datos
laborales). Una persona con varios roles es un tercero con una fila en cada
tabla de rol. Se llega por pasos: 1) crear terceros abierto (hecho), 2)
contratistas con `tercero_id` (hecho), 3) proveedores con `tercero_id` (hecho), 4) empleados.
- **Nombre en casillas y contacto en el tercero** (`20270101004300_terceros_nombres_y_contacto.sql`,
  2026-11-17, decisión del usuario). Persona (no NIT): primer nombre y primer apellido obligatorios,
  segundos opcionales (`terceros.primer_nombre`…); `trg_tercero_nombre` arma `razon_social` = nombres +
  apellidos (desde `20270101006500`, decisión del usuario 2026-11-25; antes apellidos + nombres), `nombres`, `apellidos` y `nombre_banco` = nombres + apellidos (40); un NIT
  usa la razón social. Ya no se escribe el nombre para el banco a mano (el dispersor sigue leyendo
  `nombre_banco`); los viejos no cambian hasta que se edite su nombre. Correo, teléfono, dirección (calle
  y número) y ciudad viven en `terceros` (obligatorios en `crear_tercero`, `_validar_contacto_tercero`);
  contratistas y proveedores guardan una COPIA que ponen `_contratista_desde_tercero` /
  `_proveedor_desde_tercero` y que `_tercero_a_*` actualiza al cambiar el tercero. Se cambian con
  `actualizar_contacto_tercero` (uno o varios datos; A&F, `editar_proveedores` o `gestionar_contratistas`):
  los formularios de Contratistas y Proveedores llegan con el contacto del tercero (`TerceroBasico.contacto`)
  y lo guardan allá. Componentes `CamposNombrePersona` y `CamposContacto` en `tercero-dialogo.tsx`.
- **El tercero manda y su proveedor / contratista se revisan** (`20270101006100_revision_por_cambio_de_tercero.sql`,
  2026-11-24, decisiones del usuario). Solo Financiera (`editar_terceros`) y el Administrador cambian el tercero,
  incluido el contacto: `actualizar_contacto_tercero` ya no lo usan quienes editan proveedores o contratistas, y en
  sus formularios el contacto se ve pero no se edita (`ContactoDelTercero`). Compras solo edita lo propio del
  proveedor (estado, tipo, tipo de documento de la OC, nombre de contacto); quien gestiona contratistas, lo propio
  del contratista. Si cambian nombre, tipo o número de documento, DV o contacto del tercero (no cuentas ni RUT),
  `trg_tercero_pide_revision` abre una fila en `revisiones_tercero` (una abierta por proveedor/contratista, con los
  cambios de → a) y anota `en_revision` en su historial. Pendientes: `proveedor_en_revision` a quien tiene la acción
  `revisar_proveedores` (Compras y Líder Compras) y `contratista_en_revision` a quien creó el contratista (sin
  creador, a `gestionar_contratistas`). Mientras esté abierta no se crean OC con ese proveedor
  (`crear_orden_compra_con_soporte`; `modificar_orden_compra` no deja cambiar a él) ni solicitudes de contrato con
  ese contratista (`_guardar_solicitud_contrato`, `_guardar_contrato_general`); lo existente sigue. Se cierra con
  `marcar_revisado_tercero` (botón "Revisado" de `AvisoRevisionTercero`, en la ventana del proveedor, la tarjeta de
  Generar OC y el detalle del contratista; evento `revisado`). `?revisar=<id>` abre el proveedor o contratista. Si
  el tercero deja de ser NIT, el proveedor sigue su tipo nuevo (`_tercero_a_proveedor`).
  **Financiera y el Administrador editan TODO el tercero** (2026-11-24): también tipo, número y DV (el DV del
  NIT se calcula), en la ventana del tercero con confirmación; `actualizarTercero(id, datos)` solo manda lo que
  cambió y avisa si el documento ya es de otro tercero. **Eliminar tercero** (`20270101006200`,
  `eliminar_tercero`, `editar_terceros`): solo si no se usa en pagos, proveedor, contratista, OC, contratos, actas,
  otrosí ni pagos administrativos (si no, dice dónde); borra sus cuentas, deja los archivos en el bucket y queda en
  la Auditoría ("Tercero borrado").
- **Terceros para todos; RUT y certificación los cambia más gente** (`20270101007200`, reversa en
  `supabase/reversa/`, decisiones del usuario 2026-11-26). La pestaña `ayf.terceros` la tienen todos los
  roles. Las cuentas completas solo las lee A&F (`terceros_cuentas_select` = editar o verificar terceros,
  Aprobación de pagos o algún consolidado); los demás las ven ENMASCARADAS con
  `cuentas_terceros_enmascaradas` (`listarTerceros` / `obtenerTercero` lo deciden en el servidor,
  `Tercero.cuentasCompletas`) y sin los filtros por cuenta. Acción **`cambiar_documentos_terceros`**
  ("Cambiar RUT y certificación bancaria"; Compras, Líder Compras, Área Técnica, Líder Técnico, Director de
  obra y Financiera): en la ficha del tercero, "Certificación" / "Cambiar certificación" en cada cuenta
  (`components/certificacion-cuenta.tsx`, `guardar_certificacion_cuenta`) y "Cambiar RUT" (`RutTercero`,
  `guardar_rut_tercero`). Una certificación nueva en una cuenta ACTIVA la deja PENDIENTE (sale en Cuentas
  por verificar y sus pagos quedan con novedad) salvo que la suba quien verifica. Un RUT nuevo subido por
  alguien que no es de A&F queda `terceros.rut_por_revisar`: Mis pendientes `rut_por_revisar` a quien
  verifica (enlace `/ayf/terceros?tercero=<id>`) y botón "Revisado" (`marcar_rut_revisado`); no bloquea las
  cuentas. El archivo anterior se queda en el bucket. Jurídica (con `ver_datos_bancarios`) ve la
  certificación vigente de la cuenta en la solicitud de contrato (`CertificacionesContratista`,
  `components/certificaciones-contratista.tsx`, también en el detalle del contratista), con su estado.
- **Crear es para todos, editar solo A&F** (`20261221000000_terceros_crear_para_todos.sql`):
  `crear_tercero(p_datos, p_cuenta)` (SECURITY DEFINER, cualquier sesión) valida
  lo mismo que `validarTercero` / `validarCuenta`, crea tercero y cuenta en una
  transacción (la cuenta PENDIENTE) y avisa si el documento ya existe
  (`terceros_documento_key`). La RLS no cambió: leer y editar Terceros sigue
  siendo de A&F; el INSERT directo sigue exigiendo `editar_terceros`.
  La acción `crearTercero` usa esa función y devuelve `TerceroCreado` (lo
  básico). El formulario es UNO: `NuevoTerceroDialogo`
  (`components/tercero-dialogo.tsx`), el de A&F, que se reutiliza tal cual en
  otras pantallas; `listarBancos` ya no exige la pestaña de Terceros.
- **Se busca por documento, no por nombre** (decisión del usuario, para no crear
  el mismo dos veces): `tercero_por_documento` (cualquier sesión; acepta
  "901.097.443-4") / `buscarTerceroPorDocumento`. "Nuevo tercero" compara el
  documento mientras se escribe: si ya existe, avisa con el nombre y no deja
  crearlo (`onExistente` agrega "Usar este tercero"; en A&F, "Abrir ese tercero").
  La búsqueda de tercero en Crear contratista (punto 2) también va por documento.
- **Contratistas enlazados** (`20261222000000_contratistas_tercero.sql`):
  `contratistas.tercero_id` (obligatorio, único). Crear contratista empieza por
  "Cédula o NIT" → `buscarTerceroPorDocumento`; si no existe, "Crear tercero" abre
  `NuevoTerceroDialogo` con el documento ya escrito. El tipo de persona sale del
  tercero (NIT = jurídica, `tipoPersonaDeTercero`); TI y RC no sirven
  (`esDocumentoContratista`). Ya NO hay banco, tipo ni número de cuenta en
  `contratistas` (se borraron con `_contratista_a_tercero`,
  `_contratista_validar_banco` y `datos_bancarios_contratistas`): la cuenta se
  ve con `CuentasTercero` (`components/cuentas-tercero.tsx`, números
  enmascarados) en el detalle, el formulario y la solicitud de contrato.
  `ver_datos_bancarios` solo decide si se ve la certificación bancaria.
  Nombre, documento, DV y tipo de persona son una COPIA del tercero que pone
  `contratistas_desde_tercero` (BEFORE INSERT/UPDATE; nadie la edita a mano) y
  que `trg_tercero_a_contratista` actualiza cuando A&F corrige el tercero: las
  funciones y pantallas que leen `contratistas.nombre` / `numero_documento`
  siguen igual. Editar contratista ya no cambia identidad ni cuenta.
  `_pago_de_acta` toma el tercero de `tercero_id`; `certificacion_bancaria_tercero`
  y `listar_bancos_admin` también van por `tercero_id`; `guardar_banco` ya no toca
  contratistas. Los contratistas de prueba se enlazaron (o se les creó el tercero,
  sin cuenta).
- **Proyecto de los pagos para A&F** (`20261231300000`): Financiera y
  Contabilidad no tienen proyectos asignados y la RLS de `proyectos` les dejaba
  el embed vacío (soporte del dispersor "(sin proyecto)", columna Proyecto en
  blanco). `proyectos_de_pagos(ids)` da número, código y nombre solo de
  proyectos de pagos que ya ven (`_ve_pago`); lo usan `conProyectos`
  (`lib/pagos-db.ts`: consolidados, Gerencia, Aprobación de pagos) y
  `completarProyectos` (Realizar Pagos). No toca la RLS de `proyectos` (el
  selector de proyecto de A&F sigue vacío).
- **Cuentas por verificar** (`20261231200000`, decisión del usuario 2026-11-06):
  pestaña en Terceros (`components/terceros-pestanas.tsx`,
  `components/cuentas-por-verificar.tsx`; `?vista=verificar`, a donde lleva
  Mis pendientes). Lista de las PENDIENTES (`cuentas_por_verificar()`, las con
  pagos esperando primero) y, al lado, la certificación de la elegida
  (`url_certificacion_cuenta`: la de la cuenta o, si no tiene, la del
  contratista) con "Verificar y seguir", verificar varias marcadas
  (`verificarCuentas`), subir la certificación (bucket privado `terceros`,
  `guardar_certificacion_cuenta`, columnas `terceros_cuentas.certificacion_*`)
  y Editar (abre `TerceroDialogo`). Solo con `editar_terceros` o
  `verificar_terceros`; Contabilidad ve solo la lista de terceros. Al CREAR un
  tercero (cualquiera) se puede adjuntar la certificación de la cuenta: el
  navegador la sube a `terceros/nuevo/<uid>/` (política del bucket) y
  `crear_tercero` la pega a la cuenta con `_certificacion_tercero_nuevo`
  (`p_cuenta.certificacion`); si falla, se borra el archivo.
- **Proveedores enlazados** (`20261223000000_proveedores_tercero.sql`):
  `proveedores.tercero_id` (único; 393 de 394 enlazados por documento; EQUINORTE
  PV0318 sin documento queda sin tercero). Nuevo proveedor = `SelectorTercero`
  (`components/selector-tercero.tsx`, el mismo de Contratistas) + datos propios.
  Decisiones del usuario: Terceros manda en NOMBRE y NÚMERO (copia que pone
  `proveedores_desde_tercero` y actualiza `trg_tercero_a_proveedor`; los nombres
  pasaron al formato de Terceros, "SAS"); el TIPO que muestra la OC lo decide el
  proveedor (una persona natural que en Terceros es CC puede salir como NIT) y el
  DV se calcula (`dv_nit`) si es NIT. En Proveedores y en la tarjeta de Generar
  OC, nombre, número y DV ya no se editan (`esCampoDeTercero`). Dos documentos
  repetidos sin OC (PV034/PV0235, PV021/PV0266): se enlazó el de más datos y el
  otro quedó INACTIVO sin tercero. `informacion_bancaria` se borró (copia en
  `respaldo_informacion_bancaria_20261023`, sin acceso por la API) con
  `crear_terceros_desde_proveedores`. `_crear_pagos_orden`, `cuentas_proveedor_oc`,
  `_fijar_pago_orden`, `_fijar_titular_orden` y `_enlazar_pagos_tercero` buscan
  por `proveedores.tercero_id`. La ventana del proveedor muestra sus cuentas de
  Terceros.

## Liquidación en el Consolidado (2026-10-23)

`20261215000000_liquidacion_consolidado.sql` (decisiones del usuario: ~300 pagos
por semana, máxima facilidad de uso; pago por pago; en los tres consolidados;
la app NO calcula retenciones, Contabilidad las escribe; dispersores después).
- **Etapas** (`pagos.liquidacion_estado`, solo pagos `aprobado`; el estado del
  pago NO cambia, así no se disparan los seguidores de OC y actas): null =
  preparación (Financiera) → `por_liquidar` → `observado` (Contabilidad comentó
  algo que falta) → `liquidado`. Pestañas del Consolidado con su conteo
  (`conteo_etapas_consolidado`) y sus columnas: Preparación (grupo empresarial,
  quién factura y documento, valor documento, solicitante, origen, comentarios,
  soporte), Por liquidar / Observados (+ base, IVA, Retefuente, ReteIVA,
  ReteICA, asumidas, liquidaciones, anticipos y/o descuentos, valor a pagar),
  Liquidados (titular y cuenta, valor a pagar, comentarios, soporte) y Todos.
  Sin columnas de Novedad ni Acciones (decisión del usuario): la novedad, el
  historial y "Tercero y cuenta" están en la ventana del pago; Soporte al final.
- **Acciones**: `gestionar_pagos` (Financiera; Gerencia ya no lo tiene) = enviar a liquidar
  (elegidos o todos los filtrados, `enviar_pagos_a_liquidar`) y responder
  ("Responder y devolver a Contabilidad"); `liquidar_pagos` (nueva: Contabilidad
  Bogotá y Barranquilla) = liquidar y observar.
- **Liquidar**: `liquidar_pagos_lote(filas)` para la pantalla y el Excel. Con
  comentario nuevo = observado (los valores quedan de borrador); "Liquidar sin
  retenciones" = retenciones en 0 y valor a pagar = valor del pago; con valor
  a pagar = liquidado (vacío = 0); si no, sin cambios. Error por fila sin
  deshacer las demás. Valor a pagar > 0 y ≤ valor documento. Control que NO
  bloquea (`cuadreLiquidacion`): documento − retenciones + asumidas −
  liquidaciones − anticipos/descuentos; "no cuadra" en rojo.
- **Ventana del pago** (doble clic, `components/ventana-pago-liquidacion.tsx`):
  datos, Ver soporte, ver OC/acta, historial, tercero y cuenta, enviar a
  liquidar, la liquidación (Guardar y siguiente, Liquidar sin retenciones) y
  los comentarios (`pago_comentarios`, `comentar_pago`: comentario /
  observación / respuesta), con Anterior / Siguiente por la página.
- **Excel de ida y vuelta** (`lib/excel-liquidacion.ts`): baja todos los pagos
  ya enviados a liquidar de los filtros (`pagosParaExcelLiquidacion`), hoja
  protegida (clave `CONYCA-AYF`, solo contra errores) con las columnas de
  Contabilidad abiertas en amarillo, "Liquidar sin retenciones" (lista Sí),
  "Comentario para Financiera", "Último comentario" y el ID oculto (sin columna
  de diferencia: decisión del usuario; el "no cuadra" sale solo en el reporte de
  la subida). Al subir solo se leen el ID y esas columnas.
- **Retegarantías y fórmulas** (2026-11-17, pedido de Contabilidad): la columna `liquidaciones` se
  llama "Retegarantías" en pantalla y en el Excel (al subir se acepta también el encabezado viejo
  "Liquidaciones"; la columna de la base no cambia). En el Excel "Valor a pagar" sale formulado
  (`=IF(COUNT(M:Q)=0,"",+K+L-M-N-O+P-Q-R)`: base + IVA − retenciones + asumidas − retegarantías −
  anticipos; en blanco sin retenciones para que una fila sin tocar siga por liquidar; se puede escribir
  encima). Las letras salen de `ORDEN`. En la ventana del pago los campos aceptan fórmulas
  ("=1.000.000*4%", `lib/formula-numero.ts`, sin eval) que se resuelven al salir del campo.
- **Celular** (2026-11-17): el menú lateral muestra un nivel a la vez con "Volver" y se cierra al elegir
  una pestaña; en Consolidado y Realizar Pagos los filtros van arriba (`PanelFiltros apilarEnCelular`
  + `flex-col md:flex-row` en la página; las demás pantallas con filtros siguen igual).
- **Pagos › Informes** (`ayf.informes`, `/ayf/informes`, `20270101006600`, 2026-11-25, decisión del usuario):
  se elige el tipo de informe en los filtros; el primero es **Dispersores generados** (una fila por dispersor,
  solo el soporte PDF, no los archivos del banco). Dada a Contabilidad y Contabilidad Barranquilla. No cambió
  permisos de tablas: ven los dispersores con algún pago de sus consolidados (`dispersiones_select`,
  `dispersores_archivos_select`). Ojo: el soporte PDF trae todos los pagos de la tanda.
- **Sin scroll de lado** (2026-11-24/25, decisión del usuario): `TablaExcel ajustarAncho` mide el marco
  (ResizeObserver): las columnas `fija` conservan su `ancho` y las demás se reparten el resto en proporción a
  su `ancho` (el texto que no cabe se corta, completo en el title). Lo usan el Registro de requisiciones, la
  pestaña Todos del Consolidado, el Consolidado Gerencia e Informes. **Mostrar anulados** (Consolidado › Todos, apagado por omisión):
  `FiltrosConsolidado.incluirAnulados`; sin él la lista y el conteo de Todos no traen anulados (salvo
  filtrando el estado Anulado).
- **Filtros plegados encima de la tabla** (2026-11-24, todas las pantallas con panel de filtros): al
  plegarse queda un botón "Filtros" arriba a la izquierda (`FiltrosPlegados`, `data-filtros="plegado"`) y
  el contenedor de la página, con la clase `con-filtros`, se pone en columna (regla en `globals.css`), así
  la tabla usa todo el ancho. Una pantalla nueva con panel de filtros: poner `con-filtros` en el
  contenedor que tiene el panel y la tabla.
- **Soporte con enlace fijo**: `/ayf/soporte-pago/<id>` (route handler; pide la
  sesión, la RLS decide, redirige a un enlace firmado de 5 min). Lo usan la
  tabla, la ventana, el Excel y el Consolidado Gerencia. La ruta está en las
  pestañas de los consolidados, Gerencia y Aprobación de pagos.
  `lib/soportes-pagos-db.ts` busca el soporte de cada pago (tres consultas por
  lote).
- **Tipo de pago de la OC** (`20261228400000`, `lib/tipo-pago-oc.ts`): al
  generar la orden se elige De contado, Crédito o Fiducia (obligatorio); con
  Crédito, la fecha futura en que se debe pagar. Es APARTE del método de pago
  (Transferencia/PSE): columnas `ordenes_compra.tipo_pago` y
  `fecha_pago_credito`, parámetros `p_tipo_pago` / `p_fecha_pago_credito` de
  `crear_orden_compra_con_soporte`, que llama a `_fijar_tipo_pago_orden`
  (valida otra vez). Es informativo: el pago va a Aprobación de pagos como
  siempre. Se ve en el origen del pago ("OC 12 · Crédito · pagar el ..."), en
  el detalle y en el PDF de la orden. Las OC de antes quedan sin tipo.
- **Crédito en espera** (`20261229000000`, decisión del usuario 2026-11-05):
  la OC a crédito va a Aprobación de pagos de una vez; al aprobarla, la orden
  queda aprobada pero su pago queda `en_espera` ("Crédito en espera", sin ITEM,
  fuera del Consolidado; disparador BEFORE `trg_pago_credito_en_espera`). El
  LUNES de la semana de `fecha_pago_credito` pasa a `aprobado` con el ITEM de
  esa semana (`_liberar_creditos`, desde la tarea de cada hora
  `_liberar_pagos_programados`; `pagos.liberado_en` manda en
  `_pago_asignar_item`; historial `en_espera` / `credito_liberado`). Si la
  semana ya llegó al aprobar, pasa directo. Acción `cambiar_fecha_credito`
  (Compras, Líder Compras, Financiera): "Cambiar fecha de pago" en el detalle
  de la OC (`cambiar_fecha_credito_oc`, fecha >= hoy, solo mientras el pago no
  esté aprobado/dispersado; evento `fecha_credito_cambiada` de la OC). Crédito
  no lleva anticipo. `en_espera` cuenta como pago vivo en las listas
  ('programado', 'solicitado', 'en_espera', 'aprobado') de las funciones de
  terceros, cuentas, empresas y anulación con la OC.
- **Mis pendientes** (`20261227000000`): "Pagos observados por Contabilidad"
  (`pago_observado`, acción `gestionar_pagos`, con la última observación) y
  "Pagos por liquidar" (`pago_por_liquidar`, acción `liquidar_pagos`), solo de
  los consolidados que la persona ve. El enlace es
  `/ayf/consolidado/<clave>?etapa=<etapa>`: la página abre esa pestaña con
  todas las semanas y ya consultada (`etapaInicial`).

## Realizar Pagos: dispersores `/ayf/realizar-pagos` (2026-10-23)

`20261217000000_dispersores.sql`. Decisiones del usuario: TODA la consola de
dispersores de Python (`Generar Dispersores/`: servidor.py + nucleo/) dentro de
la app, con los formatos EXACTOS (posiciones, anchos, rellenos, latin-1 + CRLF,
mismos nombres de archivo); una persona (Financiera, acción
`generar_dispersores`, pestaña `ayf.realizar_pagos`) dispersa los pagos de los
tres consolidados.
- **Port exacto** en `lib/dispersores/`: `textos.ts`, `catalogos.ts`,
  `generador.ts` (Bogotá 250, Bancolombia PAB 264, Itaú y Davivienda en Excel).
  Probado: plano de Bogotá byte a byte contra un archivo real
  (`tests/dispersores-regresion.test.ts`, el archivo vive en
  `referencias/dispersores/oro/`, fuera de git) y 1.500 tandas contra el Python
  original (`tests/dispersores-python.test.ts`, `comparacion_python.json`).
  **No cambiar posiciones, anchos ni rellenos.** Soporte PDF:
  `components/soporte-dispersor-pdf.tsx` (copia de `nucleo/soporte.py`).
- **Entran los pagos liquidados** (`liquidacion_estado = 'liquidado'`, aprobados)
  con el valor a pagar truncado al peso. **La cuenta del beneficiario es siempre
  la del pago** (la del titular si se eligió otro): no hay cruce contra
  BASE_TERCEROS. Estados (`conEstado`, `lib/dispersores/pagos-dispersor.ts`):
  Por asignar, Asignados, Confirmar cuenta (cuenta PENDIENTE o que cambió;
  cambiar la cuenta del pago borra la confirmación, `trg_pago_cuenta_sin_confirmar`),
  Bloqueados (sin tercero, sin cuenta, cuenta inactiva), No van por dispersor
  (PSE y lo sacado a mano: pestaña "Otros pagos pendientes") y Ya dispersados.
- **Pasos**: 1 Preparar (confirmar, sacar, devolver), 2 Asignar (banco y cuenta
  a debitar, `cuentas_empresa`; varias por empresa), 3 Confirmar y generar
  (tarjeta por dispersor con total y avisos). Un dispersor = cuenta a debitar +
  año + semana (+ nómina aparte: etiqueta `NOM` en `pagos.etiquetas`, archivo
  `_NOM`). Clase de pago siempre PROVEEDORES (la consola nunca la cambiaba).
- **Generar** (`generarDispersores`, todo o nada como `api_generar`): arma todo
  en memoria, sube a `dispersores/<id>/` (archivos y soporte grupal
  `<base>_soporte_Ronda<N>.pdf`) y `dispersores/<id>/items/` (soporte
  individual `<base>_ITEM<n>_soporte.pdf` de cada pago), y
  `registrar_dispersiones` revisa todo otra vez (pagos, valor, asignación,
  archivos, secuencia `A<n>` por cuenta/año/semana y ronda por nombre/año) y
  deja los pagos `dispersado` (no hay estado "pagado", decisión del usuario).
  Si falla, se borra lo subido. Tablas `dispersiones` y `dispersion_pagos`
  (soporte individual de cada pago). Pestaña "Dispersores generados" con los
  archivos (enlace firmado de 2 min).
- **Consolidado › Dispersados** (`20261218000000`, decisión del usuario): pestaña
  con los pagos `dispersado` (Liquidados sigue con los aprobados) y la columna
  "Dispersor" junto al Soporte: el soporte individual por el enlace fijo
  `/ayf/soporte-dispersor/<pago>` (route handler; RLS de `dispersion_pagos` y
  del bucket). El estado `dispersado` se muestra "Dispersado" (antes "Pagado").
- **Dispersado = liquidado y fijo; "Rebotó en el banco"** (`20261226000000`,
  decisiones del usuario 2026-10-26): CHECK `pagos_dispersado_liquidado` (un
  dispersado siempre está liquidado; "Liquidar sin retenciones" también deja
  liquidado). `trg_pago_dispersado_fijo` impide que un dispersado cambie de
  estado (anular, cancelar la OC...), salvo `redispersar_pagos(ids, motivo)`
  (acción `generar_dispersores`; botón "Rebotó en el banco" en el paso 2 de
  Realizar Pagos, sobre los "Ya dispersados"): el pago vuelve a aprobado +
  liquidado, Por asignar (sin cuenta a debitar), con el mismo ITEM; el intento
  queda en `dispersion_pagos` con `rebotado_en/por` y `motivo_rebote` (ya no
  hay `unique(pago_id)`: solo un intento vigente, índice parcial
  `dispersion_pagos_pago_vigente`) y en el historial (evento `rebotado`, con
  el motivo). La pantalla muestra "Rebotó: <motivo>" en el pago. El soporte del
  dispersor (Consolidado y `/ayf/soporte-dispersor`) es el del intento vigente.
- **Estados del pago** (misma migración): `programado`, `solicitado`,
  `aprobado`, `dispersado`, `rechazado`, `anulado`. Se quitaron `en_dispersion`
  y `liquidado` (nunca se usaron; la liquidación va en `liquidacion_estado`) del
  CHECK, del código y de las funciones que los nombraban.
- La ventana del pago (Consolidado) tiene "Soporte del dispersor" cuando el
  pago está dispersado.
- Soporte de los pagos por PSE: "Marcar como pagados" (Paquete E, 2026-11-12).

## Liquidación de pagos: se quitó (2026-10-22)

Decisión del usuario: liquidar 200+ pagos por semana es más rápido en Excel,
así que la app NO liquida (no calcula retefuente, ReteICA ni ReteIVA). Se hizo y
se probó contra la semana 43 (un motor de sugerencias por RUT, memoria por
tercero y catálogos de Contabilidad) y se quitó completo en
`20261205000000_quitar_liquidacion_pagos.sql`: pantalla `/ayf/liquidacion`,
pestaña `ayf.liquidacion`, acciones `liquidar_pagos` / `gestionar_retenciones`,
tablas (catálogos de retención, UVT, municipios y tarifas ICA, perfiles
tributarios, extracción de RUT, memoria, liquidaciones), `proyectos.municipio_ica_id`
y `pagos.valor_neto` / `liquidacion_id`. Copia de todo en
`respaldo_liquidacion_20261022` (jsonb por tabla, sin acceso por la API).
- **Se conservó**: el desglose de cada pago (`valor_documento`, `base_gravable`,
  `iva`, `descuento_anticipos`, `retencion_garantia`, `otros_descuentos`,
  `solicitado_por`, disparador `trg_pago_desglose_origen`), que el Consolidado
  muestra para liquidar en Excel; el rol Contabilidad (Consolidado y Terceros);
  el estado `liquidado` de pagos (ya era del diseño original de A&F) y los
  eventos de historial ya escritos.
- Si se retoma: el código está en la historia de git (commits 23c8fa7, 02b9537,
  98a49e1, bd09d11). Lo aprendido en la prueba: las retenciones van con quien
  FACTURA (no el titular de la cuenta), sin concepto de retención no hay ICA,
  los anticipos no se retienen, y el IVA hay que tomarlo de la factura (en obra
  con AIU va solo sobre la utilidad).

## Insumos sin sugerencias y aprobación por Excel (2026-10-18)

Decisiones del usuario:
- **Presupuestos: "Enviar a aprobación insumos sin sugerencia"** (botón dentro del
  diálogo de revisión, pestaña Insumos, junto a "Pendientes de resolver"; solo en
  la versión vigente y si hay pendientes sin candidatos; envía directo, sin
  confirmación, decisión del usuario). `enviarInsumosSinSugerencias`
  primero vuelve a buscar candidatos (`candidatosInsumoPorTerminos`, el mismo
  ranking del import) para las líneas INSUMO pendientes sin candidatos: el maestro
  pudo cambiar desde el import; las que encuentran algo guardan sus candidatos y se
  quedan para revisar. Las demás van a `enviar_insumos_sin_sugerencias`
  (`20261117000000`, SECURITY INVOKER): una solicitud por insumo (descripción sin
  mayúsculas ni espacios de más + unidad), todas sus líneas en
  `solicitud_pendiente` con su cantidad del Excel; si ya hay una solicitud pendiente
  igual, se suman a esa. Al aprobar, `sincronizar_apu_import_revision` crea la línea
  de APU de cada una (ya soportaba varias líneas por solicitud).
- **Aprobación de insumos por Excel** (banner en `/presupuestos/admin-insumos`,
  `components/banner-precios-insumos.tsx`, `lib/excel-precios-insumos.ts`): Descargar
  Excel = todas las solicitudes pendientes (insumo, unidad y cantidad pedida,
  proyectos; se llenan tipo, unidad de compra, agrupación, precio SIN IVA, IVA y
  presentación opcional, con listas desplegables desde una hoja oculta; ID interno en
  columna oculta). Junto a Insumo, "Ítem del presupuesto": los códigos de los
  ítems donde se usa (`textoItemsSolicitud`, 2026-11-12, decisión del usuario:
  solo el código); informativo, la subida no lo lee. Subir = cada fila con precio y completa se aprueba con
  `aprobarSolicitudInsumo` (mismas reglas que la pantalla; tandas de 5, 3 a la vez,
  `aprobarSolicitudesInsumoDesdeExcel`); sin precio se deja para después; errores
  por fila. Exige `aprobar_insumos`.
- **Filtros en Aprobación de insumos** (2026-11-20, `20270101004900`, decisión del usuario): filtro
  Proyecto y filtro Origen (presupuesto / requisición administrativa) sobre la lista ya cargada; con filtros
  el Excel baja solo lo filtrado (`BannerPreciosInsumos soloIds`). `solicitudes_insumos.origen` (por omisión
  'presupuesto': el import y las funciones SQL no cambian) y `proyecto_id` (el de la requisición
  administrativa; en las del presupuesto el proyecto sale del ítem). Las crea `crearSolicitudInsumo`
  (`origen`, `proyectoId`) desde Requisiciones administrativas.
- **Recuperados 172 insumos borrados** (`20261117100000`): de los 911 que borró
  `20261114200000`, vuelven los que tenían ≥ 3 compras y ≥ 80 % al 19 % (p. ej.
  CEMENTO X 42.5 KG: 39 de 40 compras al 19 %), con su id, código e historial; IVA
  19 % y vr_unitario = promedio sin IVA de sus compras al 19 % de los 12 meses antes
  de su última compra (`usuario_modificacion = 'recuperado 2026-10-18'`). Las líneas
  de APU y requisiciones borradas con ellos no vuelven. Los otros 739 siguen en
  `respaldo_borrado_20261015`.

## Prueba completa del flujo (2026-10-15)

Probado de punta a punta sobre el proyecto ZZ-PRUEBA-FLUJO (presupuesto, insumo
nuevo, requisiciones, OC, almacén, pagos, contratos, actas, control y 11 roles).
Cambios que salieron de ahí (`20261116000000_insumo_rechazado_y_resolicitar_pago.sql`):
- **Insumo nuevo rechazado avisa** a quien lo pidió (campanita, tipo
  `insumo_rechazado`, entidad `presupuesto` -> /presupuestos), con ítem,
  proyecto y motivo. Disparador `trg_notificar_insumo_rechazado` sobre
  `solicitudes_insumos` (antes la solicitud se borraba y nadie se enteraba). No
  avisa si rechaza quien pidió.
- **Cantidad en la solicitud manual** (`solicitudes_insumos.cantidad`): el
  editor de APU la pide y `aprobarSolicitudInsumo` crea la línea con esa
  cantidad, en la unidad que se escribió (con conversión si la presentación lo
  pide; si no cuadra, no deja aprobar) y revisa los errores. Antes entraba con
  1 y sin unidad. Del import la cantidad ya salía de la línea del Excel.
- **Volver a solicitar un pago de OC rechazado** (`resolicitar_pago`, acción
  `aprobar_pagos` o `gestionar_pagos`; botón en Aprobación de pagos, filtro
  Rechazados): crea un pago NUEVO por aprobar con los mismos datos; el
  rechazado queda como registro. Los pagos de actas no (se corrige el acta). En la práctica solo sirve para el
  SALDO: rechazar el pago único o el anticipo rechaza la orden, y `resolicitar_pago` exige la orden aprobada.
- **Deshacer rechazo** (`20270101011400_deshacer_rechazo_pago.sql`, reversa en `supabase/reversa/`; va ANTES del
  código; decisión del usuario 2026-12-29): botón en Aprobación de pagos › Rechazados, SOLO el rol Gerencia (por la
  clave del rol, ni el Administrador). `deshacer_rechazo_pago` devuelve a por aprobar el MISMO pago y lo que el
  rechazo cambió: el cuadro administrativo completo (y la caja menor a `en_gerencia`), la OC (a
  `pendiente_aprobacion`, con su saldo otra vez programado) o el acta. No se deshace, y dice por qué, si después del
  rechazo se corrigió el cuadro o el acta, los insumos se compraron en otra orden, el saldo a favor se usó o el
  contrato tiene otra acta. Es la única vía por la que una OC rechazada vuelve a estar activa. Evento
  `rechazo_deshecho`; avisa a quien se le avisó el rechazo (mismo tipo de aviso, con otro título).

## IVA en el maestro de insumos (2026-10-15)

Decisión del usuario: el presupuesto va CON IVA (contratos con AIU: el IVA de
materiales es costo; la lista oficial del Malecón ya lo trae en el precio
unitario). El maestro tenía el IVA doble: en casi todos los insumos con
historial (`historico_precios_compra`, Excel de compras sept. 2026),
`vr_unitario` era lo pagado CON IVA y `vr_neto` le sumaba el IVA otra vez
(BROCA 5/16: compra $3.697 + $703 = $4.400 = vr_unitario; vr_neto $5.236).
- **Corregido** (`20261114100000_maestro_iva_doble.sql`, aplicada): desde aquí
  `vr_unitario` = SIN IVA y `vr_neto` = CON IVA una vez. G1 (859, todas las
  compras al 19 % y precio con IVA): iva 19 %, vr_unitario ÷ 1,19. G2 (9, todas
  al 19 % y precio ya sin IVA): iva 19 %, vr_neto × 1,19. G3 (116, compras
  mezcladas con IVA > 0): se quitó el IVA doble con su % de antes; el % queda
  por confirmar. Copia de lo de antes en `maestro_insumos_respaldo_iva_20261015`
  (sin acceso por la API; el comentario de la migración dice cómo deshacer).
- **Borrados los de IVA dudoso** (`20261114200000_borrar_insumos_iva_dudoso.sql`,
  aplicada; decisión del usuario: mejor crear bien un insumo cuando haga falta
  que limpiarlos todos). En el maestro quedan solo los 868 de G1 y G2 (todos al
  19 %, `vr_neto` = `vr_unitario` × 1,19). Se borraron los otros 911 (IVA
  dudoso, mezclas, 0 %, 5 %, precio que no coincide y sin historial) y TODO lo
  que los involucraba: su historial de compras (6.252 filas), 49 líneas de APU
  (Malecón y Estuario Casa, con el valor de sus ítems recalculado), 5 líneas de
  requisición (3 requisiciones quedaron vacías y se borraron), las OC de prueba
  44 y 49 completas con sus 2 entradas y 3 pagos. La revisión del import que
  los tenía asignados volvió a "pendiente" y se quitaron de los candidatos.
  Copia de todo lo borrado (jsonb por tabla) en `respaldo_borrado_20261015`,
  sin acceso por la API. La lista que se había preparado para confirmar está en
  `docs/confirmar-iva-insumos.xlsx` (sirve para saber cuáles se borraron).
- Los precios ya congelados en los APU no cambiaron.
- `precios_efectivos_insumos` promedia también las OC aprobadas de la app, que
  hoy son de prueba: no usarlas para precios mientras sea así.
- **El presupuesto va con IVA** (`20261114000000_presupuesto_con_iva.sql`,
  aplicada): cuando el precio de una línea de insumo sale de la app (maestro o
  promedio de compras) entra con su IVA, vía `precios_presupuesto_insumos`
  (= `precios_efectivos_insumos` × (1 + IVA)); la usan `agregarInsumoApu`, el
  import (`matchearYGuardarImportApu`), la revisión en lote y los buscadores
  (`conPreciosEfectivos`). El insumo nuevo aprobado se congela con IVA. El
  respaldo sin precio congelado usa `vr_neto`. Los precios del Excel oficial no
  cambian (ya traen IVA) y las líneas ya congeladas tampoco.
  `precios_efectivos_insumos` sigue SIN IVA (la usan el aviso de precio de OC y
  la Maestra).
- **Control del proyecto y actas nuevas** (misma migración): las actas se suman
  por `actas.valor_bruto` (las actas sobre el contrato de lcpr no tienen
  `acta_lineas`); por ítem, sus `acta_actividades` cruzadas con el ítem del
  anexo; lo que no tiene ítem (actas por % de avance) va a "sin ítem". Materiales
  y salidas se valoran con IVA.

## Pendientes generales

### Revisión 2026-10-06 (rama `claude/tender-maxwell-iresrp`)
Hecho: limpieza del maestro aplicada en producción (unidades estándar, 18
insumos de $1.000 borrados, sus líneas volvieron a "Revisar pendientes");
`20261027000000_redondeo_valor_total.sql` (total = unitario redondeado ×
cantidad; había 31 ítems descuadrados). Pendiente:
- **Migraciones por correr**, en orden: `20261023000000_ayf_rls_initplan.sql`
  (A&F, solo reescribe políticas), `20261027000000_redondeo_valor_total.sql`,
  `20261028000000_contratos_rls_initplan.sql` y
  `20261028100000_pg_trgm_esquema_extensions.sql` (las dos últimas vienen de
  lcpr, renumeradas al mezclar: chocaban con 20261024/20261025 de esta rama).
  **No correr la versión de lcpr de la de pg_trgm**: mueve la extensión sin
  ajustar el search_path de las `buscar_*_candidatos`, que usan `<->` con
  `search_path = public`, y el import de APU falla ("operator does not exist").
  La de esta rama les agrega `extensions` al search_path en la misma corrida.
  `verificar_migraciones.sql` revisa todas.
- **Región** (2026-12-03, decisión de la usuaria): las funciones de Vercel corren en `pdx1` (Oregón, `vercel.json`), la
  misma región de Supabase (us-west-2). Antes corrían en Washington (`iad1`): el viaje a la base tardaba ~246 ms por
  consulta (p50) aunque la base respondiera en menos de 25 ms, el 78 % de la espera; desde Oregón son ~38 ms. Para medirlo:
  `edge_logs`, `response.origin_time` menos `response.headers.x_envoy_upstream_service_time`, por `request.cf.colo`. Si la
  base cambia de región, cambiar `regions`. El `proxy` (permisos al
  entrar a cada pantalla, caché de 30 s) sigue corriendo en `iad1`.
- **Abrir un presupuesto** (`20270101009600`, 2026-12-03, reversa en `supabase/reversa/`): `estado_apu_items(p_version_id |
  p_items)` (SECURITY INVOKER) da en UNA consulta el estado del APU de cada ítem, motivos de rechazo, diferencia de líneas
  con el Excel y transporte sin precio; `obtenerEstadoApuPorItem`, `cargarVersionConEstadoApu` y `cargarItemsConEstadoApu`
  la usan. Antes eran más de 12 consultas en tandas de 200 ítems, 8 a la vez, que en el Malecón tardaban más de 1 s cada una:
  la base es pequeña y muchas consultas a la vez la atoran. Preferir una función que devuelva un jsonb a varias tandas en
  paralelo. La misma migración hace que `conversion_pendiente` (`_pendientes_de`) interprete cada par de unidades una vez
  (de ~265 a ~50 ms el conteo del menú). Ojo: Postgres junta las subconsultas y vuelve a llamar la función por fila; el
  `offset 0` del `distinct` lo evita.
- **Memoria justa** (2026-12-03): el servidor (plan Free, menos de 0,5 GB) usa swap todo el día. La primera lectura de una
  tabla después de un rato puede tardar 100 veces más que la segunda aunque diga `shared hit` (maestro: 196 ms contra 0,7 ms).
- **Plan Free de Supabase** (2026-11-10): sin respaldos descargables, el
  proyecto se puede pausar tras 7 días de poca actividad y CPU compartida.
  Base 103 MB, Storage 5 MB. Pendiente decidir Pro y respaldo externo
  (`pg_dump` 17 + archivos de Storage, fuera del repo).
- **El repositorio de GitHub es PÚBLICO**: no subir datos ni respaldos (ni
  como artifacts de Actions). `maestro_insumos.csv` y
  `codigos_eliminados.csv` están en el repo.
- **Campanita**: recarga cada 60 s solo con la pestaña a la vista (antes
  también en segundo plano, y cada recarga pagaba además el RPC de permisos
  del middleware, cuyo caché dura 30 s).
- **Import de APU** (~3,5 min el Malecón, 18 tandas de ~6,5 s): mano de obra
  ya trae el catálogo una vez por tanda y compara en memoria
  (`matchearManoDeObraApuImport`, 2026-10-22; antes un RPC por ítem, ~400);
  `buscarSimilares` calcula el Levenshtein solo de los candidatos que por su
  cota pueden entrar al top (mismo resultado, 411 ítems × 264 categorías:
  15,7 s -> 1,9 s); `lineas_apu_oficial` se actualiza en serie (paralelo); precios,
  presentaciones e inserts de insumo/equipo/herramienta van en serie;
  `page.tsx` espera `refrescarEstadosApu` antes de la tanda siguiente.
- **Decisiones del usuario**: quién pone el precio al aprobar un insumo;
  ampliación de cupo. (Seguridad de APU: opción A hecha el 2026-10-08.)
- **Datos**: Guadua 6 m (código 5473) sigue a $1.000 (está en la requisición
  27 y en una OC, no se pudo borrar); 25 ítems nivel ≥ 3 sin APU (valen $0);
  4 pares de duplicados en el maestro (3104/4134, 4561/4564, 2367/3899,
  1581/1582); 125 presentaciones sugeridas por revisar en la Maestra.
- **Supabase**: activar "Leaked password protection" (Auth); políticas de
  presupuestos/ítems/versiones evalúan "ver" y "editar" en cada lectura
  (separar la de editar en insert/update/delete).
- Import y "Crear versión nueva" no son todo-o-nada (ver más abajo).

- **Seguridad APU**: opciones A y B hechas (ver "Seguridad de APU"); la lectura
  sigue abierta a propósito (APU recomendados e import).
- ~~`crearNuevaVersion` atómica~~: hecha (`crear_nueva_version`, SECURITY
  INVOKER, 20261228300000; Malecón 716 ítems en 0,6 s).
- **Resuelto en `20261024000000_requisiciones_y_almacen_por_proyecto.sql`
  (falta aplicarla en producción, junto con el deploy de la app)**:
  (1) usuarios sin INSERT/UPDATE/DELETE en `pedidos_insumos`,
  `ordenes_compra` y `ordenes_compra_items` (todo va por RPCs SECURITY
  DEFINER); el rechazo de Compras pasa a `rechazar_pedido_compras()`.
  (2) Almacén por proyecto: entradas, salidas, inventario y listados exigen
  ver el proyecto (`usuario_puede_ver_proyecto`/`proyectos_visibles`); quien
  tiene "todos los proyectos" los sigue viendo todos. Se borró el
  `listar_ordenes_entradas` viejo. Probada sobre `supabase/esquema/`.
- `crear_orden_compra` acepta líneas rechazadas por compras
  (`rechazado_compras_at`). Tabla sobrante `_tmp_auditoria_buscar` en
  producción. Las migraciones 15/16/17 están aplicadas pero no registradas
  en `schema_migrations`.
- **Esquema real**: `supabase/esquema/` tiene el volcado de producción
  (solo lectura, validado en Postgres 16). Usarlo como referencia en vez de
  las migraciones, que no cuadran con la base.

- ~~Cerrar la race condition del tope de cantidad en Pedidos de
  insumos~~ -- **resuelto** (ver "Riesgos resueltos" en Pedidos de
  insumos: se descuenta pendiente+aprobado del disponible).
- **Separar "quién aprueba" de "quién pone el precio"** en solicitudes
  de insumos -- discusión iniciada, en pausa. El problema real: hoy
  `aprobarSolicitudInsumo` exige que quien tiene `admin_insumos` (que
  decide si el insumo es válido) sea también quien conoce el precio real
  de mercado -- pero esas dos cosas las suele saber gente distinta
  (técnico vs. almacén/compras). Quedó sin decidir cuál de 3 enfoques
  usar: (a) dos roles separados, admin_insumos aprueba y alguien de
  compras pone el precio en un paso aparte; (b) un rol nuevo
  (`admin_compras`) que reemplaza a admin_insumos para este flujo
  específico; (c) un solo aprobador que puede dejar "aprobado sin
  precio" hasta que compras lo complete, y el insumo no entra al
  maestro hasta tener precio. Retomar cuando se decida el enfoque.
- Investigar latencia intermitente al cargar presupuesto/APU (reportada
  por el usuario, "a veces se demora, pocas veces") -- nunca se llegó a
  revisar con logs reales, a diferencia de `/admin` y `verProyectos` que
  sí se diagnosticaron y resolvieron.
- Combinar `listarUsuarios`/`listarGrupos`/`listarProyectosAdmin` (las 3
  llamadas de carga inicial de `/admin`) en una sola Server Action --
  identificado como mejora válida (evitaría pagar `auth.getUser()` 3
  veces en una sola carga de página), el usuario decidió posponerlo
  explícitamente, no es un error.
- Conectar `pedidos_insumos` con Compras (fuera de alcance de esta ronda,
  a propósito).
- Subida de `soporte_url` a Supabase Storage en el diálogo de pedido --
  hoy el campo existe en la tabla pero el flujo de subida no está
  implementado (queda en `null`).
- ~~Resaltar el ítem exacto~~: hecho. En el detalle de una requisición el
  código del ítem abre `/presupuestos?item=<código>` (cambia antes el
  proyecto actual si hace falta; solo con la pestaña Elaboración de
  presupuestos) y la página va a esa fila y la resalta 5 s.
- Migrar `solicitudes_insumos.solicitado_por`/`resuelto_por` a
  `perfiles(id)` -- decidido no hacerlo todavía, solo `pedidos_insumos` se
  migró.
- Definir si `vr_unitario` en `maestro_insumos` es con IVA o sin IVA (no
  confirmado con el usuario todavía).
- Revisar si la tabla vieja `recurso` (que `item_apu` usaba antes de
  apuntar a `maestro_insumos`) sigue teniendo algún uso o se puede eliminar.
- "Presupuesto actual vs ejecución" -- necesita módulo de ejecución real
  (ver "Gráfica de composición" arriba); Pedidos de insumos es un primer
  paso hacia esa fuente de datos, todavía no conectado.


## Import masivo de APU desde Excel (implementado, pendiente de probar a fondo)

Nueva capacidad en `/presupuestos`: si el Excel subido trae una segunda hoja
llamada **"APU"** (además de la hoja de presupuesto de siempre), la app
intenta armar el APU de cada ítem automáticamente en vez de que el
ingeniero lo haga a mano ítem por ítem.

### Flujo (confirmado con el usuario, implementado tal cual)

1. Se parsean las 2 hojas del Excel: la de presupuesto (como siempre) y la
   hoja "APU" (bloques por ítem: capítulo → ítem → líneas de insumo con
   `Tipo` = INSUMO/MO/EQUIPO/TRANSPORTE).
2. **Validación de códigos** (nueva, agregada después de un bug real):
   antes de mostrar cualquier diálogo, se valida que TODO código de la
   hoja APU exista tal cual (string idéntico) en la hoja de presupuesto.
   Si no, se corta ahí con un mensaje claro -- antes esto fallaba en
   silencio (`console.error`) y el ítem simplemente se quedaba sin APU sin
   que el ingeniero se enterara.
3. **Por cada ítem**, se busca primero si hay un APU recomendado ya en la
   base (reusa `buscarApusSimilares`, umbral bajado a **25%** -- antes
   40% por default, se subió la sensibilidad porque el usuario quería ver
   más candidatos posibles). El usuario elige: usar / usar y editar /
   ninguno me sirve.
4. Si no hay recomendado (o el usuario lo rechaza), elige entre
   **auto-escaneo** (matchear los insumos del Excel contra el maestro) o
   **manual** (se deja el ítem sin APU, como si nunca hubiera traído
   desglose).
5. Los ítems en auto-escaneo pasan por matching en lote: se deduplican
   las descripciones de insumo (la misma línea puede repetirse en decenas
   de ítems -- ej. "Herramienta menor"), y cada descripción única se
   busca **una sola vez** contra el maestro (`buscarInsumosSimilares`,
   filtrado por categoría según el `Tipo` del Excel). Umbral de
   auto-match: **80%** (se bajó de 90% a pedido del usuario). Si el
   filtro por categoría no encuentra nada (Tipo mal puesto en el Excel o
   insumo mal categorizado), cae a buscar en todo el maestro sin el
   filtro -- pero en ese caso **nunca** hace auto-match, siempre manda a
   revisión.
6. Insumos con precio placeholder en el maestro (`vr_unitario` en `[0,
   1]`) nunca se auto-aprueban, aunque el score sea altísimo -- van a
   revisión con una advertencia visible.
7. Al confirmar: se guarda el presupuesto/versión/ítems con el flujo
   normal (`AñadirItemPresuouesto`, sin reinventar nada), y después, por
   cada ítem según su decisión, se llama a `copiarApuParaItem` (para
   recomendados) o `crearApuParaItem` + `agregarInsumoApu` por línea +
   `recalcularValorItemDesdeApu` (para auto-escaneo) -- todas funciones
   que ya existían, no se duplicó ninguna lógica de guardado.

### Archivos nuevos

```
lib/parse-apu-excel.ts       -- parser de la hoja "APU" (bloques capítulo/ítem/insumo)
lib/apu-import-types.ts       -- tipos compartidos (ResolucionInsumo, FilaRevisionImport, etc.)
components/revision-apu-dialog.tsx  -- revisión de líneas pendientes del import
```

**Nota (2026-09-30)**: el flujo descrito en esta sección quedó
desactualizado -- hoy el matching y el guardado corren del lado del
servidor en `matchearYGuardarImportApu`, por tandas de 40 ítems desde
`page.tsx`. `lib/apu-item-flow.ts`, `lib/matching-apu-import.ts`,
`components/revision-import-apu-dialog.tsx` y `buscarApusSimilares` se
eliminaron (no se usaban).

`app/presupuestos/actions.ts` y `app/presupuestos/page.tsx` se
extendieron (no se reescribieron desde cero) con las funciones nuevas
`buscarApusRecomendadosParaItems` y `matchearInsumosApuImport`, y la
orquestación del flujo en `handleFileSelected` /
`handleConfirmarNombreVersion` / `handleConfirmarApu`.

### Bug de arquitectura ya encontrado y arreglado: boundary cliente/servidor

`lib/apu-item-flow.ts` y el diálogo importaban tipos (`import type`)
directo desde `actions.ts` (archivo `"use server"`). Con Next 16 +
Turbopack, esto terminó arrastrando `lib/supabase/server.ts` (que usa
`next/headers`) al bundle de cliente, tumbando la página completa con
`Compiling...` sin terminar nunca. **Regla que hay que mantener**:
ningún archivo sin `"use client"`/`"use server"` debe importar NADA
--ni siquiera tipos-- directo de `actions.ts`. Los tipos compartidos van
en `lib/apu-import-types.ts`, que no importa nada de `actions.ts` (los
tipos que se solapan, como `InsumoSimilar`, están duplicados ahí a
propósito en vez de importados).

### 🔴 Elementos que necesitan testing fuerte (no probados a fondo todavía)

- **Umbrales (25% recomendado de APU, 80% auto-match de insumo)**: son
  valores puestos a ojo en una sesión de diseño, no calibrados contra
  datos reales de varios proyectos. Alto riesgo de falsos positivos
  (auto-match de algo que no es) o falsos negativos (manda a revisión
  todo, cero ahorro de tiempo). Probar con un presupuesto real completo,
  no solo 2 ítems de ejemplo.
- **`CATEGORIAS_REALES_POR_TIPO`** (mapeo INSUMO/MO/EQUIPO/TRANSPORTE →
  categorías reales del maestro tipo `MATERIAL-M`, `NOMINA-N`, etc.): es
  una suposición mía basada en el CLAUDE.md viejo, **nunca confirmada
  contra `categorias-apu.ts` real**. Si los códigos no coinciden, el
  filtro por tipo siempre cae al fallback sin filtro, y el auto-match de
  insumos NUNCA se activa (todo va a revisión) -- fallaría en silencio
  como "funciona pero nunca auto-matchea nada".
- **Sin transaccionalidad en el guardado** (`handleConfirmarApu`): si
  falla a la mitad de la lista de ítems (ej. ítem 12 de 20), los primeros
  11 ya quedaron con `apu_id` creado en la base, pero no hay rollback.
  Queda un presupuesto a medio armar sin aviso claro de cuáles ítems sí
  y cuáles no se alcanzaron a procesar.
- **Rendimiento con presupuestos grandes**: `buscarApusRecomendadosParaItems`
  hace ~3 queries por ítem (aunque en paralelo con `Promise.all`) --
  nunca se probó con un presupuesto de 100+ ítems real, solo con 15-70 de
  prueba. Puede sentirse lento o incluso golpear límites de conexiones
  concurrentes de Supabase.
- **Validación de códigos duplicados dentro de la misma hoja APU**: si
  dos bloques de la hoja APU tienen el mismo código (no debería pasar,
  pero ya vimos casos reales de esto exacto en los archivos de capítulos
  -- ver el hallazgo de códigos duplicados en Cap 5/8/13), no hay
  chequeo explícito acá -- probablemente el segundo bloque simplemente
  sobreescribe el `apu_id` del ítem sin avisar.
- **Flujo completo de "usar y editar recomendado"**: la UI ya distingue
  "usar" de "usar y editar", pero el guardado hace exactamente lo mismo
  para ambos (copia el APU) -- el "abrir el editor después de guardar"
  para el caso "editar" **no está conectado todavía**. Falta enganchar
  eso con `ApuEditorDialog`.
- **Interacción con el bug preexistente de `{error}` oculto** (el
  `<p>{error}</p>` que solo se muestra si `presupuesto.length > 0`): se
  evitó para el caso de códigos que no cuadran (los ítems ya están en el
  estado antes de validar), pero no se arregló de raíz -- sigue latente
  para otros casos de error tempranos.

### Riesgos generales a tener en cuenta

- El "Tipo" que trae el Excel es información no confiable (typos,
  mayúsculas raras, y en la práctica alguien puede poner cualquier cosa)
  -- el fallback sin filtro ayuda, pero no hay ninguna validación de que
  el `Tipo` escrito sea uno de los 4 válidos antes de llegar al matching.
- Mezclar "cantidad de líneas procesadas exitosamente" vs "cantidad de
  líneas que fallaron" no se reporta al usuario al final -- si algo falla
  silenciosamente en el loop de `handleConfirmarApu` (try/catch por
  ítem no implementado, solo hay try/catch alrededor de TODO el loop),
  un solo error tumba el resto del guardado sin decir cuáles ítems sí se
  alcanzaron a guardar.
- No se ha probado el camino de "solicitud de insumo" end-to-end dentro
  de este flujo nuevo (se creó la solicitud, pero no se confirmó que el
  ítem quede en un estado visualmente coherente en la tabla mientras la
  solicitud sigue pendiente).

### Pendientes para la próxima sesión

- Explicar a fondo cómo queda armado todo el flujo (pedido explícito del
  usuario) y ver juntos qué optimizar.
- Confirmar `categorias-apu.ts` real para corregir
  `CATEGORIAS_REALES_POR_TIPO` si hace falta.
- Probar con un presupuesto real completo (no solo el capítulo 11 de
  prueba) para calibrar los umbrales con casos reales.
- Decidir si vale la pena envolver `handleConfirmarApu` en algo más
  transaccional, o si un reporte claro de "qué se guardó y qué no" al
  final del proceso es suficiente por ahora.

## Roles y permisos (implementado)

Reemplaza el esquema de banderas en `perfiles` + grupos. Un usuario tiene
**un rol general** (`perfiles.rol_id`) y **una lista de proyectos**
(`usuario_proyectos`, o `perfiles.todos_los_proyectos`).

- **Tablas**: `roles` (clave, nombre, es_sistema, orden), `rol_permisos`
  (rol_id, permiso). El permiso es `'tab.<clave>'` (una pestaña del menú) o
  `'accion.<clave>'` (algo que se puede hacer dentro). El rol
  `administrador` siempre tiene todo y no se edita. Roles base: Compras,
  Líder Compras, Área Técnica, Líder Técnico, Gerencia, Administrador,
  Legal, Líder Legal; se pueden crear más desde la página.
- **`lib/pestanas.ts`**: única fuente de verdad de pestañas, rutas que cada
  una habilita y acciones. La matriz, el menú lateral y el middleware leen de
  ahí. Gana la ruta más específica (`/almacen/entradas` es de Entradas, no de
  Pedidos aunque `/almacen` sea prefijo). Agregar una pestaña = una entrada.
- **Páginas (solo Administrador)**: `/admin/roles` (matriz rol × permiso, se
  guarda al instante) y `/admin/accesos` (rol y proyectos de cada usuario).
- **Middleware** (`lib/supabase/middleware.ts`): en cada request llama UNA vez
  a `permisos_rol_usuario`, protege la ruta y deja los permisos en el header
  `x-permisos`. Las Server Actions (`requerirAdmin`, `requerirAccion`,
  `requerirPestana`, `requerirScope` en `lib/permisos.ts`) los leen de ahí.
  **Seguridad**: el middleware borra siempre `x-user-id`, `x-permisos`,
  `x-es-admin` y `x-scope-*` si vienen del cliente. Antes se copiaban y solo
  se sobrescribían en algunas rutas, así que un usuario con sesión podía
  mandar `x-es-admin: true` a una Server Action y pasar `requerirAdmin`
  (que además usa la llave de servicio).
- **Base de datos**: `tiene_accion(uid, accion)` decide las acciones. Las
  funciones de ayuda (`es_admin`, `rol_compras`, `admin_insumos`,
  `admin_proyectos`, `admin_usuarios`, `usuario_puede_ver_proyecto`,
  `usuario_puede_editar_proyecto`, `usuario_tiene_acceso_a_item`,
  `obtener_permisos_usuario`) conservan nombre y firma, así que las ~35
  políticas RLS que las usan no cambiaron. `rol_compras()` = acción
  `comprar`, `admin_insumos()` = `aprobar_insumos`, `admin_proyectos()` =
  `aprobar_pedidos`. Editar presupuesto es la acción `editar_presupuestos` +
  ver el proyecto (el proyecto asignado solo da acceso).
- **Compatibilidad**: un usuario con `rol_id` NULL sigue con las banderas
  anteriores y los grupos, idéntico a antes. `20261001100000_migrar_usuarios_a_roles.sql`
  (se corre aparte, cuando la matriz esté lista) asigna rol según las
  banderas: es_admin -> Administrador, rol_compras -> Compras,
  admin_insumos/admin_proyectos/admin_mano_obra -> Líder Técnico.
  Si `permisos_rol_usuario` falla, el middleware y `lib/permisos.ts` niegan el
  acceso (fallan cerrado); ya no caen a las banderas.
- **Acciones**: `editar_presupuestos`, `aprobar_pedidos`, `aprobar_mano_obra`,
  `aprobar_insumos`, `gestionar_almacen` (entradas/salidas),
  `comprar`, `aprobar_oc`, `desaprobar_oc`, `cancelar_oc`.
- `apu`, `item_apu`, `transporte_precios` y `apu_import_revision`: escribir
  exige `editar_presupuestos` (ver "Seguridad de APU"); `maestro_insumos` y
  los catálogos de MO/equipo ya se cerraron antes.


## Desaprobar y cancelar órdenes de compra (implementado)

Migración `20261002000000_desaprobar_cancelar_oc.sql`. Acciones del rol
`desaprobar_oc` y `cancelar_oc` (se dan en Roles y permisos); la base valida el
permiso y las reglas, la pantalla solo decide si muestra el botón
(`sePuedeDesaprobar` / `sePuedeCancelar` en `lib/ordenes-compra-estado.ts`).

- **Desaprobar**: QUITADO el 2026-11-05 (`20261231500000`); se reemplazó por
  "Modificar". Lo que sigue es historia.
  aprobada -> pendiente_aprobacion. Solo si `enviada = false` y
  `estado_entrega = 'sin_entregar'`. Motivo obligatorio
  (`motivo_desaprobacion`); se limpian `aprobada_por/aprobada_at`.
- **Cancelar** (botón en Órdenes de compra y en el detalle): aprobada ->
  cancelada. Solo si `estado_entrega = 'sin_entregar'` y sin entradas vigentes
  (Entrega parcial y Entregada NO se cancelan). Puede estar enviada: el check
  `ordenes_compra_enviada_requiere_aprobada` ahora permite
  `enviada` con estado `aprobada` o `cancelada`, para conservar el dato de que
  ya se había enviado al proveedor. Motivo obligatorio (`motivo_cancelacion`).
- **`enviada`** es una casilla manual: Compras pulsa "Marcar como enviada"
  (`marcar_orden_enviada`). El sistema no envía nada ni guarda quién/cuándo.
- **Liberar requisiciones al cancelar o rechazar**: las líneas de órdenes
  **canceladas o rechazadas** no cuentan como "ya comprado" en
  `crear_orden_compra`, `desaprobar_pedido`, `cancelar_pedido` (SQL) ni en
  `mapPedidoParaComprar` (cola de Compras y Generar OC). Antes las rechazadas
  seguían contando y la cantidad quedaba bloqueada para siempre
  (`20261006100000_liberar_ordenes_rechazadas.sql`). Es seguro porque una
  orden rechazada solo vuelve a activarse con `deshacer_rechazo_pago`, que revisa que nadie
  haya comprado sus insumos. Si se agrega un estado de
  orden nuevo, revisar estos 4 lugares.
- **Cantidad comprometida de una requisición** (tope del presupuesto): una
  sola función, `_comprometido_insumo_item`, la usan `disponible_insumo_item`
  y `buscar_insumos_presupuesto`
  (`20261006200000_cantidades_consistentes.sql`). Reglas:
  pendiente + aprobada; de una **rechazada por Compras** solo cuenta lo que
  ya está en órdenes vigentes; y se suman las requisiciones del **mismo ítem
  en cualquier versión** (mismo presupuesto + mismo código), porque
  `crearNuevaVersion` copia los ítems con ids nuevos. Si el código de un ítem
  cambia entre versiones, sus requisiciones viejas dejan de contar.
- `verificar_salida_no_supera_disponible` (trigger de salidas) ignora las
  salidas anuladas; antes las contaba y lo anulado no se podía volver a sacar.
- **Notificaciones de aprobación/rechazo** (campanita): las generan
  `trg_notificar_resolucion_pedido` y `trg_notificar_resolucion_oc`
  (`20261007000000`), con el motivo. Los triggers viejos que hacían lo mismo
  se quitaron (`20261007100000_quitar_notificaciones_duplicadas.sql`): cada
  rechazo llegaba dos veces. No agregar otro trigger de notificación sobre
  esas tablas sin revisar estos.
- `cancelar_pedido` en la base no coincidía con su migración (una versión
  aplicada a mano solo dejaba cancelar al solicitante con la requisición
  pendiente; el botón de los aprobadores fallaba siempre). La misma migración
  la restauró. Las migraciones de lcpr se aplicaron desde el editor SQL y no
  aparecen en el registro de Supabase: verificar contra la base, no solo
  contra los archivos.


## Historial y pedidos: desaprobar / cancelar / modificar (implementado)

Migración `20261003000000_historial_y_pedidos.sql`.

- **`historial_eventos`** (entidad_tipo `orden_compra`|`pedido`, entidad_id,
  evento, usuario_id, motivo, datos, created_at): registro **inmutable** de
  quién hizo qué y cuándo. Lo escriben DISPARADORES sobre `ordenes_compra`
  (`trg_historial_orden_compra`) y `pedidos_insumos` (`trg_historial_pedido`),
  así que cubre cualquier camino y no depende de las pantallas. Sin policies
  (nadie edita ni borra); se lee con `historial_entidad(tipo, id)`, que valida
  que quien pregunta pueda ver la orden/pedido. Eventos de órdenes: creada,
  aprobada, rechazada, desaprobada, cancelada, marcada_enviada,
  entrega_actualizada. De pedidos: creado, modificado (antes/después),
  aprobado, rechazado, desaprobado, cancelado, rechazado_por_compras. La
  historia previa a la migración se reconstruyó (creación y aprobación/rechazo,
  marcada `reconstruido`); lo que no se guardaba (quién marcó "enviada") no se
  pudo recuperar.
- **UI**: `components/historial-timeline.tsx` (línea de tiempo + diálogo). Se
  ve en el detalle de la orden de compra, en Pedidos (botón Historial) y en
  Aprobación de pedidos.
- **Pedidos**: nuevo estado `cancelado` (la cantidad vuelve a estar disponible
  porque `buscar_insumos_presupuesto`/`disponible_insumo_item` solo cuentan
  pendiente+aprobado). Cancelar ya **no borra** la fila (se quitó la policy
  `pedidos_insumos_delete_propio_pendiente`).
  - `modificar_pedido`: solo quien lo hizo, solo pendiente; cambia cantidad,
    fecha requerida, urgente y observaciones (no insumo ni ítem); el tope es
    lo disponible + la cantidad actual del mismo pedido.
  - `cancelar_pedido(id, motivo)`: solo quien lo hizo y solo pendiente
    (`20261006150000_cancelar_pedido_solo_propio.sql`, decisión de lcpr). La
    acción `cancelar_pedidos` ya no da nada en la base; el botón de
    aprobadores se quitó.
  - `desaprobar_pedido(id, motivo)`: acción `desaprobar_pedidos`; aprobado ->
    pendiente, mismas condiciones sobre órdenes de compra. Limpia
    `resuelto_*`; el rastro queda en el historial.
  - Aprobar / rechazar sigue siendo la acción `aprobar_pedidos`.
- **Acciones nuevas en la matriz**: `desaprobar_pedidos`, `cancelar_pedidos`
  (el Líder Técnico las recibe en la migración).
- Nota: el parser `pglast` no puede validar funciones de disparador (falla con
  cualquiera, incluso `return new;`): esas se revisan leyendo el SQL.


## Landing de proyecto y menú reorganizado (implementado)

- **El proyecto se elige UNA sola vez**, en `/inicio` (landing): a donde se llega
  al iniciar sesión (login, `/` y `/login` ya autenticado redirigen ahí) y a
  donde se manda a quien no puede ver la ruta que pidió
  (`?error=no-autorizado`). Es una ruta libre: no pertenece a ninguna pestaña.
  Al elegir un proyecto se va a la primera pestaña del rol
  (`rutaPrimeraPestana`).
- **Dónde vive**: cookie `proyecto_actual` (httpOnly, 30 días) que fija la
  acción `seleccionarProyecto` (`app/(app)/inicio/actions.ts`). No da acceso a
  nada: `layout.tsx` la valida contra `listarMisProyectos()` (RLS de
  `proyectos`) y la ignora si el proyecto ya no es accesible. El layout la
  entrega a las pantallas con `ProyectoProvider` /
  `useProyectoActual()` (`components/proyecto-provider.tsx`). Cambiar de
  proyecto = `seleccionarProyecto` + `router.refresh()`: las pantallas que
  dependen de `proyecto.id` se recargan solas. Sin proyecto elegido, las
  pantallas muestran `components/sin-proyecto.tsx` (enlace al landing).
- **Ya no hay selector de proyecto** en: Elaboración de requisiciones
  (`almacen/page.tsx`), Inventario, Salidas, Entradas, Compras > Requisiciones (panel de
  filtros), Elaboración de presupuestos y Visualización. El cambio se hace
  desde el botón "Cambiar proyecto" del menú lateral o, como atajo, desde el
  `SelectorProyecto` del encabezado de esas páginas.
- **No filtran por proyecto actual** (siguen viendo todos los proyectos que el
  usuario tiene): Aprobación de requisiciones, Órdenes de compra, Aprobación
  de órdenes de compra.
- **Entradas sí filtra por el proyecto actual** (selector en el encabezado,
  como Inventario y Salidas): `listar_ordenes_para_entrada(p_incluir_entregadas,
  p_proyecto_id)` filtra en la base y valida el acceso al proyecto
  (`20261010200000_entradas_por_proyecto.sql`). La vista se remonta con
  `key={proyectoId}` al cambiar de proyecto.
- **Menú** (`lib/pestanas.ts`): Presupuestos / Requisiciones / Almacén /
  Compras / Contratos / Control / Administrador. "Pedidos" pasó a llamarse
  **Requisiciones** en pantalla; las rutas (`/almacen`, `/admin-tecnico`,
  `/almacen/comprar-pedidos`...), las tablas (`pedidos_insumos`), las
  funciones SQL y las CLAVES de permisos (`tecnico.pedidos`,
  `compras.comprar_pedidos`, acciones `aprobar_pedidos`...) NO cambiaron, para
  no romper nada ni perder los permisos guardados. Solo cambian títulos y
  secciones. "Elaboración de actas" es la pestaña `contratos.cortes` (antes
  "Cortes de proyectos"); "Informes" se quitó del menú.
- Los mensajes de error que lanza la base (`raise exception '... pedido ...'`)
  todavía dicen "pedido": cambiarlos requiere recrear las funciones SQL.


## Control administrativo (simplificado)

`/admin` ahora solo tiene dos pestañas:
- **Proyectos**: crear y editar proyectos (código, nombre, empresa, ciudad),
  sin cambios respecto a antes.
- **Empresas**: crear, editar y eliminar (`crearEmpresa`, `editarEmpresa`,
  `eliminarEmpresa` en `admin/actions.ts`). Solo NIT y razón social. No se
  puede eliminar una empresa que tenga proyectos (se cuenta antes y se avisa)
  ni una con datos asociados (error 23503 -> mensaje legible); NIT repetido
  (23505) también tiene mensaje propio. La lista de empresas se comparte con
  la pestaña Proyectos: lo que se cambie se ve al instante en su dropdown.

Se quitaron las pestañas **Usuarios** y **Grupos** (las reemplazan Roles y
permisos y Usuarios y accesos) y las acciones que solo ellas usaban (banderas
de `perfiles`, grupos, asignación de proyectos por grupo). Las tablas
`grupos`, `grupo_proyectos`, `usuario_grupos` siguen en la base (las leen las
funciones de compatibilidad para usuarios sin rol) pero ya no hay pantalla
para editarlas.

**Crear usuarios y cambiar contraseñas** eran exclusivos de la pestaña
Usuarios: se pasaron a **Usuarios y accesos** (botón "Nuevo usuario" con rol
opcional, y el ícono de llave en cada fila). `crearUsuario` ahora recibe
`{ nombre, email, password, rolId? }`; usa la llave de servicio y sigue sin
haber auto-registro.

## Requisiciones agrupadas (implementado)

Una **requisición** es una cabecera con **número** (Requisición 1, 2...) que agrupa
cualquier cantidad de insumos, como las órdenes de compra. Migración
`20261008000000_requisiciones.sql`.

- Tabla `requisiciones` (id = `pedidos_insumos.grupo_pedido_id`, así lo que ya
  existía quedó agrupado sin tocar sus líneas). Las **líneas** siguen siendo las
  filas de `pedidos_insumos` (una por insumo + ítem): de ahí salen el cupo del
  presupuesto, las órdenes de compra, el inventario y la visualización.
- El **estado se guarda** en `requisiciones` (`n_lineas`, `estado`,
  `estado_compra`) desde `20261108100000_estado_requisiciones_guardado.sql`: lo
  mantienen triggers por sentencia sobre `pedidos_insumos`,
  `ordenes_compra_items` y `ordenes_compra` (cambio de estado), que llaman a
  `_recalcular_estado_requisiciones`; la regla vive en `_estado_requisiciones`.
  `estado_compra` = completa | **parcial** (ya hay compra de alguna línea pero
  falta algo; `20261231998000`, decisión del usuario 2026-11-10) | pendiente
  (nada comprado) | rechazada_compras. "Por comprar" = pendiente o parcial
  (filtro de Compras, `_pendientes_de`).
  `requisiciones_vista` solo lee esas columnas. Si se agrega otra cosa que cambie
  el estado de una requisición, tiene que pasar por esas tablas o llamar a
  `_recalcular_estado_requisiciones`. `estado` = pendiente | aprobada | rechazada | cancelada;
  `estado_compra` (solo aprobadas) = completa (todas sus líneas ya en órdenes de
  compra vigentes) | pendiente | rechazada_compras.
- **Cupo**: sin cambios. Cada línea cuenta como comprometida mientras esté
  pendiente o aprobada (`_comprometido_insumo_item`); cancelar o rechazar la
  requisición pasa todas sus líneas a cancelado/rechazado y el cupo vuelve solo.
  `modificar_requisicion` revalida cada línea contra el cupo (disponible + lo que
  esa misma línea ya tenía reservado).
- **Funciones** (todas sobre la requisición entera): `crear_requisicion`,
  `resolver_requisicion` (aprobar/rechazar), `desaprobar_requisicion`,
  `cancelar_requisicion` y `modificar_requisicion` (solo quien la hizo, solo
  pendiente; agregar/quitar/cambiar insumos, cantidades, fecha, urgencia y
  observaciones). Registran eventos en `historial_eventos` con
  `entidad_tipo = 'requisicion'` y notifican una sola vez por requisición.
- **Compras** sigue comprando y rechazando **por línea**: la pantalla las agrupa
  por requisición (puede elegir solo algunos insumos de una requisición para una
  orden de compra y el resto para otra). Una requisición queda "Completa" cuando
  todas sus líneas están en órdenes de compra.
- Pantallas: Aprobación de requisiciones (por requisición), Registro de
  requisiciones (lista con filtros, incluido Número de requisición) y su detalle
  `/almacen/registro-requisiciones/[id]` (insumos, solicitante, fechas, proyecto,
  historial; Modificar y Cancelar si es el dueño y está pendiente).
- **Descargar Excel** en el Registro (2026-10-14): botón junto al conteo, después
  de Consultar. Baja TODO lo que cumple la última consulta (todas las páginas,
  no solo la de pantalla), una fila por insumo: N° requisición, proyecto,
  solicitado por, insumo (código - descripción), unidad, cantidad, fecha de
  requisición, fecha requerida, estado (de la requisición) y estado de la
  compra (como la columna "Compra" del registro; vacío si no aplica). La
  cantidad sale sin punto si es entera ("96") y con hasta dos decimales si no
  (formato por celda, `formatoCantidadExcel`). Sin texto debajo del título
  (decisión del usuario). Con filtro de insumo, solo las líneas de ese insumo. Servidor: `exportarRequisiciones` (usa
  la misma `consultaRequisiciones` que la lista, con el acceso por proyecto);
  archivo: `lib/exportar-requisiciones.ts` (exceljs en el navegador, encabezado
  con logo, filtro de Excel y encabezados fijos).
- **Maestra de insumos: Descargar Excel** (2026-10-14, `/presupuestos/insumos`):
  baja los insumos de la búsqueda y los filtros (todas las páginas, en el orden
  de la tabla) con las columnas de la tabla; la presentación solo si está
  confirmada (las sugeridas no). Se arma en el navegador con lo ya cargado
  (`lib/exportar-maestro-insumos.ts`); el botón espera a los valores unitarios.
- **Órdenes de compra: vista y Excel** (2026-10-14, `/almacen/ordenes-compra`):
  filtro **Vista** = resumida (una fila por orden + **Valor total**) o detallada
  (cada orden con todos sus insumos: UM, cantidad, precio, descuento, IVA y valor,
  y una fila "Total de la orden"). Cambiar la vista no vuelve a consultar: el
  listado ya trae las líneas de cada orden (`consultaOrdenesCompra` embebe
  `ordenes_compra_items`; el total = suma de `calcularLinea`, igual que el PDF y
  el detalle). Cantidad, UM y precio van en la presentación de compra si la línea
  la tiene (como el PDF). **Descargar Excel** baja TODAS las órdenes de la
  consulta en la vista elegida (`exportarOrdenesCompra` +
  `lib/exportar-ordenes-compra.ts`, mismo formato que el de requisiciones; la
  detallada, una fila por insumo).
- **Fecha estimada de entrega** (decisión del usuario, 2026-11-09,
  `20261231996000`): es `ordenes_compra.fecha_entrega` (Generar OC, OBLIGATORIA
  y no antes de hoy al crear; la revisan la pantalla y `validarDatosOrden`; en
  pantalla y PDF "Fecha estimada de entrega"). El Registro de
  requisiciones (columna, detalle y Excel) muestra la MÁS TARDÍA de las
  órdenes vigentes (pendientes o aprobadas) de la requisición:
  `requisiciones_vista.fecha_estimada` por `_fecha_estimada_requisicion`
  (SECURITY DEFINER: el ingeniero no lee órdenes de compra).
- Las funciones por línea anteriores (`cancelar_pedido`, `modificar_pedido`,
  `desaprobar_pedido`) siguen en la base pero la app ya no las usa.

## Requisiciones técnicas sin aprobación (2026-11-07)

`20261231960000_requisiciones_sin_aprobacion.sql` (decisión del usuario). La
requisición normal NACE APROBADA (`crear_requisicion` inserta las líneas en
'aprobado') y pasa de una vez a Requisiciones por comprar; el control queda en
la OC (Aprobación de pagos). Se quitó la pestaña Aprobación de requisiciones
(`tecnico.aprobar_pedidos`, de `PESTANAS` y de `rol_permisos`); las acciones
`aprobar_pedidos` / `desaprobar_pedidos` se dejaron porque `aprobar_pedidos`
también da lectura en políticas. Quien la hizo la cancela mientras ninguna línea
esté en una OC vigente (`cancelar_requisicion`). Modificar sigue solo para
pendientes, o sea que ya no aplica: se cancela y se pide otra. Las
extraordinarias no cambiaron (las aprueba Gerencia).

## Revisión de requisiciones antes de Compras o Gerencia (2026-12-09)

`20270101010600_revision_requisiciones.sql` (reversa en `supabase/reversa/`; va ANTES del código: el registro lee
`revision_estado`). Decisión de la usuaria: la misma capa de la revisión de pagos administrativos (20270101008900), para
requisiciones normales y extraordinarias (caso: las de Ricardo las revisa el director o supervisor).
- **Por persona**: `perfiles.revisor_requisiciones_id`, en Admin › Usuarios y accesos (columna "Revisa sus
  requisiciones", `fijar_revisor_requisiciones`, historial del usuario). Sin revisor, todo igual que antes. Las
  administrativas no cambian (Subgerencia y SST).
- Con revisor, la NORMAL nace con sus líneas pendientes (no aprobadas: Compras no la ve) y la EXTRAORDINARIA no le avisa a
  Gerencia. Las dos quedan `requisiciones.revision_estado = 'por_revisar'` con `revisor_id` (sin llave foránea: la tabla ya
  tiene una hacia perfiles). Lo hacen los envoltorios `crear_requisicion_con_direccion` /
  `crear_requisicion_extraordinaria_con_direccion` (`_enviar_requisicion_a_revision`), así también las que salen de una
  espera de insumos nuevos. El cupo no cambia: las líneas en revisión son pendientes y ya cuentan.
- **Quien revisa**: Elaboración de requisiciones › pestaña **Por revisar** (solo si revisa a alguien,
  `info_revision_requisiciones`; `components/requisiciones-por-revisar.tsx`), Mis pendientes `requisicion_por_revisar`
  (`/almacen?revisar=<id>` abre la ventana) y aviso `requisicion_por_revisar` (también por correo). En la ventana puede
  **cambiar cantidades** (en la unidad de compra; las normales sin pasar lo disponible del presupuesto) y las
  **observaciones** (las ve Compras), y la **pasa** (`revisar_requisicion(id, true, comentario, cantidades, observaciones)`:
  la normal queda aprobada y va a Compras; la extraordinaria pasa a Gerencia con su aviso) o la **devuelve** con el motivo
  (sus cambios no se guardan). Historial `por_revisar`, `modificada_revision` (de → a), `revisada`, `devuelta_revision`;
  `listar_requisiciones_por_revisar` es SECURITY DEFINER (el revisor puede no ver el proyecto).
- **Devuelta**: sigue pendiente; quien la pidió la corrige sin montarla otra vez (la normal con Modificar, la
  extraordinaria con Corregir y reenviar, `corregir_requisicion_extraordinaria` también la acepta) y vuelve al revisor
  (Mis pendientes `mi_requisicion_devuelta`, aviso `requisicion_devuelta_revision`). Si Gerencia devuelve una
  extraordinaria ya revisada, al corregirla vuelve a pasar por el revisor.
- Mientras está en revisión, Gerencia no la ve (`listar_requisiciones_extraordinarias`, `_pendientes_de`) ni la puede
  resolver o devolver (`_resolver_requisicion_sin_proyecto`, `devolver_requisicion_extraordinaria`). Etiqueta "En
  revisión" / "Devuelta para corregir" en el registro, el detalle y Seguimiento (`lib/revision-requisiciones.ts`).

## Requisiciones extraordinarias (2026-11-05)

`20261226000000_requisiciones_extraordinarias.sql` (decisión del usuario). Lo que
el ingeniero necesita POR ENCIMA del presupuesto se pide con "Solicitar
requisición extraordinaria a Gerencia" en Elaboración de requisiciones (botón
general, o el enlace en un ítem sin cupo o con una cantidad que lo supera):
`components/solicitud-extraordinaria-dialog.tsx`, acción
`crearRequisicionExtraordinaria` -> `crear_requisicion_extraordinaria(p_lineas, ...)`.
- Es una requisición normal (número, `pedidos_insumos`, Compras, almacén) con
  `requisiciones.extraordinaria = true` y `justificacion` (obligatoria; también
  va en observaciones). Uno o varios insumos (máx. 50), cada uno en un ítem de
  la versión vigente. El insumo se busca en TODO el maestro
  (`buscarInsumosMaestro`) y el ítem en la versión vigente
  (`buscarItemsPresupuesto`): si el insumo no está en el APU del ítem (se rompió
  algo y hay que comprar pego para un ítem que no lo tenía), la línea va sin
  `item_apu_id` (unidad del maestro; el resto del flujo ya acepta null) y
  Gerencia la ve "fuera del APU". `insumoEnItem` dice si está en el APU, con lo
  presupuestado y disponible.
- No revisa el cupo (se puede pedir por encima), pero SÍ lo descuenta como
  cualquier requisición mientras esté pendiente o aprobada (decisión del
  usuario: si se usa por error cuando todavía había cupo, el cupo debe bajar);
  `_comprometido_insumo_item` cuenta todas (20261227000000 deshizo la exclusión
  que traía la primera versión aplicada de 20261226000000). No se modifica (se cancela y se pide otra).
- Lo COMPRADO sí cuenta en Control del proyecto: `control_proyecto` y
  `precios_control_proyecto` suman toda línea de OC aprobada del proyecto, sin
  mirar el tipo de requisición ni el APU. No filtrar por `extraordinaria` ahí.
- **Insumo que no está en el maestro** (`20270101005200`, 2026-11-20): en "Pedir insumo que no está en el
  presupuesto", "No está en el maestro: solicitar insumo nuevo" lo pide a Aprobación de insumos con origen
  `requisicion_extraordinaria` y el proyecto, SIN ítem (con ítem, al aprobarlo entraría al APU). Al aprobarlo o
  rechazarlo el aviso lleva a Elaboración de requisiciones (entidad `solicitud_insumo`); el rechazo de los de
  requisiciones administrativas ahora lleva a esa pantalla (entidad `pedido_insumo`).
- **En espera de insumos nuevos** (`20270101005500`, 2026-11-23, decisión del usuario; reemplaza lo de arriba: la
  solicitud suelta no se veía en ningún lado y había que armar la extraordinaria otra vez). "No está en el maestro:
  agregar insumos nuevos" pone el insumo (nombre, unidad, cantidad) como línea de la requisición en el ítem
  escogido. Con insumos nuevos, "Guardar en espera" la guarda en `requisiciones_admin_espera` con `tipo =
  'extraordinaria'`, `justificacion` y líneas con su ítem; cada nuevo en `requisiciones_admin_espera_nuevos`
  (`presupuesto_item_id`) con su solicitud (origen `requisicion_extraordinaria`, sin ítem). Al aprobarse el último
  nuevo, `_enviar_requisicion_espera` crea la extraordinaria con `crear_requisicion_extraordinaria_con_direccion` a
  nombre de quien la pidió (`app.requisicion_por`; el acceso al proyecto se revisa para esa persona) y pasa a
  Gerencia. Rechazado: se cambia por uno del maestro (con la conversión del ítem) o se quita. Se ve arriba de
  Elaboración de requisiciones (`mis_extraordinarias_en_espera`, `TarjetaEspera` compartida con las
  administrativas). Avisos `requisicion_extra_espera_enviada` y entidad `requisicion_extra_espera` (lleva a
  `/almacen`). Las 30 solicitudes sueltas que había (de Ricardo, 20/11) siguen como antes.
- La aprueba Gerencia en **Aprobación de requisiciones extraordinarias**
  (`/almacen/requisiciones-extraordinarias`, pestaña `tecnico.aprobar_extraordinarias`,
  acción `aprobar_requisiciones_extraordinarias`), con `listar_requisiciones_extraordinarias`
  (SECURITY DEFINER; por línea: en APU o no, presupuestado, ya pedido en el
  ítem en normales y extraordinarias anteriores, total pedido del insumo en el
  proyecto). `resolver_requisicion` / `desaprobar_requisicion` exigen la acción
  según el tipo: `aprobar_pedidos` ya NO aprueba extraordinarias, y Aprobación
  de requisiciones las excluye. A Gerencia se le quitaron la pestaña Aprobación
  de requisiciones y las acciones aprobar/desaprobar requisiciones.
- Registro de requisiciones: etiqueta "Extraordinaria", filtro Tipo
  (`FiltrosRequisiciones.tipo`) y columna Tipo en el Excel.
- Aviso `requisicion_extraordinaria` a quienes tienen la acción y ven el
  proyecto; Mis pendientes `req_extra_por_aprobar` (parche sobre `_pendientes_de`).
- **Devolver para corregir** (`20270101010500`, reversa en `supabase/reversa/`, decisión de la usuaria
  2026-12-09): en Aprobación de requisiciones extraordinarias, Gerencia tiene Aprobar, **Devolver** y Rechazar.
  `devolver_requisicion_extraordinaria(id, motivo)` (acción `aprobar_requisiciones_extraordinarias` + ve el
  proyecto): sus líneas pendientes quedan rechazadas (liberan el cupo), `requisiciones.devuelta_at/_por` (sin
  llave foránea) y aviso a quien la pidió (tipo `pedido_rechazado`). En el detalle de la requisición, quien la
  pidió ve "Devuelta por Gerencia para corregir" y **Corregir y reenviar**: abre la misma ventana de la
  extraordinaria con lo que tenía (`cargarExtraordinariaParaCorregir`; sin insumos nuevos, solo del maestro) y
  `corregir_requisicion_extraordinaria` reemplaza sus líneas (las devueltas no están en ninguna OC), la deja por
  aprobar con el MISMO número, anota `modificada` con `reenviada`, `extraordinaria` y lo agregado, quitado y
  cambiado (en unidad de compra), y avisa a Gerencia. Rechazar sigue siendo definitivo. En la lista de Gerencia
  las devueltas salen en "Rechazadas"; el detalle las distingue por el evento `devuelta` del historial
  (`RequisicionDetalle.devuelta`).

## Precios: sin compras de proyectos de prueba (2026-11-12)

`20270101001600_precios_sin_proyectos_de_prueba.sql` (decisión del usuario).
`precios_efectivos_insumos` ya no promedia las OC de proyectos con
`proyectos.excluir_de_precios = true` (marcado: CAPACITACION). Antes las
compras de prueba (concreto, alambre a $20, tela verde a $1.000) se metían en
el precio de todos los proyectos y se congelaron en APU del Malecón. Arreglo de
datos el mismo día: se borraron los insumos 5500 (Tabla chapa 0.30 m) y 5501
(Concreto 4000 psi), creados con precio de prueba, con OC-002-0001, OC-002-0004,
RQ-002-0001 y la línea de tabla de RQ-002-0003 (CAPACITACION); sus 117 líneas
del Malecón y 115 de CAPACITACION volvieron a "Revisar pendientes" con su
cantidad; la línea de alambre (5502) del ítem 1.1 del Malecón se congeló otra
vez a $7.500/kg. Otro proyecto de prueba: `update proyectos set
excluir_de_precios = true where codigo = '...'` (no hay pantalla).

## Aprobación de mano de obra y equipos rediseñada (2026-11-12)

`20270101002400_mano_obra_por_unidad_del_item.sql` (decisiones del usuario).
- **Mano de obra = 1 por unidad del ítem** (se contrata por unidad de la
  actividad; total del ítem = valor × cantidad del ítem). Los cálculos YA lo
  hacían (`recalcular_valor_apus`, `_valor_mano_obra_item`, `control_proyecto`,
  el editor y el Excel de APU ignoran `item_apu.cantidad` de la mano de obra);
  lo que cambió es que el aprobador (`sincronizar_apu_import_revision_mano_obra`)
  y "Guardar" de Revisar pendientes guardan 1 en vez de las horas de cuadrilla
  del Excel, y UNA línea por APU y actividad (dos líneas sumaban el valor dos
  veces; las demás líneas del Excel se enlazan a esa fila). Las 52 líneas con
  horas que ya había no se tocaron: no cambian ningún valor. Equipo sigue con
  su cantidad del Excel.
- **Solicitudes iguales = una**: misma actividad (`_clave_actividad`, nombre sin
  mayúsculas ni espacios de más) y misma unidad (`_clave_unidad`, "m²" = "m2").
  `solicitudes_mano_obra.unidad` (la del ítem) y `solicitudes_equipo.unidad`
  (la de la línea). `crearSolicitudManoObra` / `crearSolicitudEquipo` reutilizan
  la pendiente igual (`solicitudRecursoPendienteIgual`) y "Guardar" agrupa antes
  de crear. Cada línea conserva su ítem y su cantidad (`apu_import_revision`).
  La migración juntó las 237 pendientes del Malecón en 105. `20270101002500`
  (revisión del día) completó la unidad de 120 que creó la versión anterior
  mientras se publicaba la nueva, juntó 7 repetidas y fijó el search_path de
  `_clave_unidad`, `_clave_actividad` y `_fmt_pesos`. `aprobarSolicitudesRecurso`
  acepta hasta 100 a la vez (los ids van en la URL del `.in()`).
- **Proyectos de prueba aparte** (`20270101002600`, 2026-11-13): las
  solicitudes solo se juntan dentro del mismo ámbito (`_ambito_item` en la
  base, `ambitoDeProyecto` en la app): un proyecto con
  `proyectos.excluir_de_precios` (CAPACITACION) es su propio ámbito; los
  reales comparten uno. Al probar en CAPACITACION, sus líneas se habían
  colgado de las del Malecón; la migración las separó. `aprobarSolicitudesRecurso`
  no deja juntar prueba con real. Pantalla: filtro por proyecto (el Excel
  baja solo lo filtrado y "Juntar seleccionadas" solo lo visible). El catálogo
  de mano de obra es UNO para todos: al probar, nombres que empiecen por
  "PRUEBA" y borrarlos al terminar. **No volver a correr 20270101002400 ni
  20270101002500** (juntan sin mirar el ámbito).
- **Revisión del 2026-11-12** (todo lo del día, de los dos): sin funciones sin
  permiso en políticas, RPC, disparadores ni columnas; los errores del día ya
  estaban corregidos. Lecciones: aplicar la migración ANTES de publicar el
  código (saldos_bancarios dio 404) y fuera de horario o con `lock_timeout`
  (dos deadlocks con la app en uso).
- **Pantalla** (`admin-mo/page.tsx`): una fila por actividad con casilla,
  Capítulo, Actividad (nombre EDITABLE: con él entra al catálogo), Ítems
  (cuántos y sus códigos; sin cantidades, decisión del usuario: en el APU es 1
  por unidad), Grupo (viene el capítulo sin número, lista con los grupos del
  catálogo), Unidad (la del ítem), Valor y Aprobar / Rechazar. Filtro por
  capítulo. Datos de `solicitudes_recurso_por_aprobar(tipo)`
  (`listarSolicitudesRecursoParaAprobar`, con la RLS de quien consulta). Sin
  "parecida en el catálogo" (decisión del usuario). Lógica pura en
  `lib/solicitudes-recurso.ts`.
- **Varias actividades en una categoría** (ej. las tres talas = "TALA DE
  ARBOL"): `aprobarSolicitudesRecurso(tipo, {solicitudIds, nombre, grupo,
  unidad, valor, enlazarSiExiste, exigirMismoValor})` aprueba una o varias
  solicitudes con UNA categoría: si el nombre ya existe en el catálogo
  (`categoriaRecursoPorNombre`, sin mayúsculas ni espacios de más) la pantalla
  pregunta y las enlaza a esa (misma unidad; toma su valor); si no, la crea.
  Todas deben ir en la misma unidad. "Juntar seleccionadas" (casillas) pide
  nombre, grupo, unidad y valor una vez. Sin migración: aprobar = asignar
  `categoria_asignada_id` y el sincronizador mete las líneas en los APU.
  `aprobarSolicitudManoObra` / `aprobarSolicitudEquipo` quedan sin uso en esta
  pantalla.
- **Excel** (`lib/excel-aprobacion-recursos.ts`, `components/excel-aprobacion-recursos.tsx`):
  una fila por actividad; se llenan Actividad (nombre), Grupo, Unidad y Valor
  (aprueba) o "Rechazar: motivo" (rechaza). Las filas con el mismo nombre y
  unidad (`agruparAprobaciones`) quedan en una categoría; con valores distintos
  no se aprueban. Basta el valor en UNA de ellas (2026-11-13): las filas sin
  valor ni motivo con el mismo nombre y unidad (`sinValor`) entran al grupo con
  ese valor; si ninguna trae valor, se dejan para después. Si el nombre ya existe en el catálogo se enlazan solo si el
  valor es el mismo (`exigirMismoValor`). 3 trabajos a la vez. ID interno
  oculto. Instrucciones arriba de la tabla (`INSTRUCCIONES_EXCEL_RECURSOS`:
  llenar los amarillos, motivo solo para rechazar, mismo nombre = conectadas).
  Pruebas en `tests/excel-aprobacion-recursos.test.ts`.
- **IVA**: los precios de mano de obra son SIN IVA (Excel de origen en
  `docs/fuentes-precios/`: costos directos de ISVIMED y contrato de Pesquera,
  ninguno con IVA). El presupuesto suma IVA solo a insumos.

## Desperdicio en el presupuesto (2026-11-13)

`20270101003000`, `20270101003500` y `20270101003700_desperdicio_por_linea_del_excel.sql`
(decisiones del usuario: el desperdicio es de la CANTIDAD, no del insumo del maestro;
infla la cantidad, sube el valor y el cupo de requisiciones; un % GENERAL de la versión
que se aplica solo, para que Técnica lo maneje en cualquier presupuesto sin Claude).
- Botón "Desperdicio" junto a "Agregar ítem manual" (versión vigente,
  `components/desperdicio-dialog.tsx`, lógica en `lib/desperdicio.ts`): % general
  (`presupuesto_versiones.desperdicio_pct`; propone 5) y TODAS las líneas de insumo del
  Excel agrupadas por su texto, aprobadas o esperando aprobación (`insumos_para_desperdicio`).
  Desmarcar = esa línea sin desperdicio; otro % = su %. La primera vez llegan desmarcadas
  las que dicen "desperdicio" (concretos, morteros); no hay exclusión automática en la base.
  `fijar_desperdicio_presupuesto(versión, general, excepciones[{clave, porcentaje}])`
  guarda, aplica y recalcula (historial `desperdicio`).
- Cada línea del APU tiene `item_apu.desperdicio_clave` (texto normalizado con
  `_clave_actividad`): el del Excel si vino del import (`trg_revision_desperdicio` lo pone
  al enlazar la revisión), si no el nombre del insumo. % de la línea = excepción de su
  clave (`presupuesto_desperdicios(version_id, clave)`) o el general.
- `item_apu.cantidad` = `cantidad_base` × (1 + `desperdicio_pct` / 100); null en
  `cantidad_base` = sin desperdicio. `recalcular_valor_apus`, el cupo de requisiciones y
  Control salen inflados sin tocarlos.
- Se aplica solo: `trg_item_apu_desperdicio` (línea nueva toma su %; escribir `cantidad`
  cambia la BASE, nunca escribir la cantidad inflada como si fuera base), `presupuesto_items`
  al enlazar un APU, y la revisión del import al enlazarse (línea pendiente que se aprueba).
- Copiar un APU (`copiaLineaApu`) copia la BASE; `crear_nueva_version` copia el % general,
  las excepciones, la clave y las dos columnas. El editor de APU muestra "base + X% desperdicio".
- Las migraciones van ANTES del código.

**Contratos solo con ítems listos** (`20270101003600_contratos_solo_items_listos.sql`,
decisión del usuario): mano de obra no contrata un ítem con la MANO DE OBRA del APU pendiente;
obra (todo costo) no contrata un ítem con CUALQUIER línea del APU sin resolver ('pendiente',
'solicitud_pendiente', 'rechazado'). Antes el tope salía del valor incompleto del ítem (Malecón:
229 ítems con pendientes se podían contratar). `_motivo_item_no_listo` (lo exige
`_guardar_solicitud_contrato`, parche), `pendientes_items_contrato` (formulario:
`motivoItemNoListo` en `lib/contratos.ts`, el selector deja esos ítems en gris con el motivo).
Las actividades nuevas de un otrosí todavía no lo revisan.

**Borrar una categoría de mano de obra o equipo** (`20270101003800_borrar_categoria_devuelve_pendientes.sql`):
no hay pantalla para borrarlas (se borran a mano en la base). `item_apu` tiene `on delete cascade`
hacia las categorías y antes la revisión del import quedaba "resuelto" sin línea (pasó con 1,7 de
CAPACITACION). Ahora `trg_mo_categoria_borrada` / `trg_equipo_categoria_borrada` devuelven esas
revisiones a 'pendiente' (sin categoría), borran las líneas y recalculan esos APU.

**Recalcular al editar el catálogo** (`20270101003400_recalcular_al_editar_catalogo.sql`):
mano de obra y equipo NO congelan precio en el APU (toman `valor_unitario` del
catálogo al recalcular), pero editar el catálogo no recalculaba: en el Malecón
el compresor pasó de $450.000 a $56.250/h y 3.6, 3.9, 3.10, 3.12 y 3.17 seguían
con el valor viejo ($2.683 millones de más). Disparadores por sentencia en
`mano_obra_categorias` / `equipo_categorias` (si cambia `valor_unitario`)
recalculan los APU que las usan (y su herramienta menor) SOLO en la versión
vigente; la migración recalcula una vez todos los APU vigentes. Revisado contra
los APU oficiales del Malecón (528 hojas, 2026-11-13): cantidades de insumos y
horas de equipo iguales al Excel, herramienta menor = mismo % de la mano de obra
y la mano de obra una vez por unidad del ítem; lo que difiere son los precios
(los de CONYCA) y las líneas pendientes.

## Modalidades de ejecución del presupuesto (2026-11-16, pasos 1 a 4 de 6)

`20270101003900_modalidades_presupuesto.sql` (reversa en `supabase/reversa/`; probada en un
Postgres local con las funciones vivas). Decisiones del usuario: cada ítem hoja tiene una
modalidad (`presupuesto_items.modalidad`; null = como antes):
- **todo_costo**: valor = `proyectos.tope_todo_costo_pct` (lo fija el Administrador; Malecón
  42 %) × precio oficial. Del APU no se resuelve nada. Tope del contrato de OBRA = ese valor.
- **mano_obra** (subcontrato): sin insumos en el APU (el equipo NO cuenta como material),
  mano de obra = 50 % × (`mano_obra_oficial` + herramienta menor del ítem, 5 o 10 %); con
  insumos, todo como hoy (catálogo). Equipo y transporte como hoy. Tope del contrato de MANO
  DE OBRA = la mano de obra del ítem; los insumos van por Compras.
- **administracion**: insumos de la maestra; mano de obra = 100 % × (`mano_obra_oficial` +
  herramienta menor); sin contrato de obra ni de mano de obra (nómina).
- Herramienta menor: `presupuesto_items.herramienta_menor_pct` o, si es null, la línea
  `porcentaje_mano_obra` del APU. `mano_obra_oficial` va SIN herramienta menor.

Cómo se guarda:
- El valor que no sale del catálogo es una **línea de valor fijo** del APU
  (`item_apu.concepto_fijo` = todo_costo | mano_obra_subcontrato | mano_obra_administracion,
  `valor_fijo` por unidad del ítem). `recalcular_valor_apus`, `_valor_mano_obra_item`,
  `items_presupuesto_para_contrato` y `control_proyecto` (presupuesto de mano de obra) la
  suman; así el valor, los topes y el cupo salen sin preguntar por la modalidad. No se copia
  a otro ítem (`copiarApuParaItem`/`copiarApuStandalone`); sí a la versión nueva.
- Lo que la modalidad no usa **no se borra**: se mueve a un APU guardado del ítem
  (`presupuesto_items.apu_guardado_id`, no cuenta en nada; `crear_nueva_version` lo copia y
  borrar el ítem lo borra). Sus líneas de revisión pendientes quedan `no_requerido` (fuera de
  Revisar pendientes y de los avisos de contratos). Cambiar otra vez la modalidad devuelve
  todo. Las solicitudes pendientes que SOLO servían a líneas `no_requerido` se borran; aprobar
  o rechazar una solicitud ya no toca las líneas `no_requerido` (parche a los tres
  `sincronizar_apu_import_revision*`).
- Un ítem con requisiciones o contratos (por código, cualquier versión) no cambia de modalidad.
- Un ítem global (GL sin APU) a todo costo recibe un APU con la línea fija; si vuelve a no
  tener modalidad, recupera su valor oficial sin APU.
- `_motivo_item_no_listo` exige el contrato que corresponde: todo costo solo obra,
  subcontrato de mano de obra solo mano de obra, administración ninguno de los dos.
- **`fijar_modalidades_presupuesto(versión, filas, confirmar)`** (editar_presupuestos + ver el
  proyecto, solo versión vigente): filas `[{codigo, modalidad, mano_obra_oficial?,
  herramienta_menor_pct?}]`. Valida todo primero (código, capítulo, movimientos, falta % del
  proyecto, precio oficial o mano de obra oficial); con un error no aplica nada y devuelve los
  errores. Con `confirmar = false` aplica dentro de un bloque que se deshace y devuelve el
  resumen (cuántos cambian, por modalidad, líneas guardadas, líneas no requeridas,
  solicitudes cerradas, valor antes/después). Filas sin cambios se saltan. Historial
  `modalidades` del presupuesto.
- En TS: `lib/modalidades.ts` (mismo cálculo, `leerModalidad` para el Excel: vacía =
  Administración; `porcentajeHerramientaMenor` lee "Herramienta menor 10% M.O."), pruebas en
  `tests/modalidades.test.ts`. El editor de APU muestra la línea fija con la etiqueta
  "Modalidad" y sin botón de quitar; el Excel exportado la incluye.
- **Excel (paso 2)**: la plantilla de Presupuestos trae en la hoja Presupuesto las columnas
  **Modalidad** (lista desplegable; vacía = Administración) y **Mano de obra** (valor unitario
  oficial, SIN herramienta menor). Las dos son opcionales: un Excel sin la columna Modalidad
  se importa como siempre (sin modalidad). Al subir (`handleFileSelected`): una modalidad que
  no se reconoce corta la importación (en capítulos se ignora); después
  `validarModalidadesImport` revisa cada ítem hoja contra su bloque de la hoja APU
  (`resumenApuParaModalidad`: con o sin insumos, el equipo no cuenta, % de herramienta menor
  del nombre de la línea) y el % de todo costo del proyecto (`obtenerTopeTodoCosto`), y un
  error también corta antes de guardar nada. Las filas válidas se aplican con
  `fijarModalidadesPresupuesto` (action sobre la RPC) al TERMINAR el import con hoja APU
  (`guardarPresupuestoConApu`, después de las tandas) o, sin hoja APU, al pulsar Guardar
  (`handleGuardar` sin `itemsOverride`). Si la base devuelve errores el presupuesto queda
  guardado sin modalidades y se avisa.
- **Pantallas (paso 3, `20270101004000`, reversa en `supabase/reversa/`)**:
  - Admin › Proyectos: el % de todo costo se escribe al editar el proyecto ("% TC") y se ve en
    la lista. Cambiarlo recalcula los ítems a todo costo de la versión vigente SIN
    requisiciones ni contratos (disparador `trg_proyecto_tope_todo_costo`); los que ya tienen
    se quedan con el valor de antes. Quitarlo con ítems a todo costo da error.
  - Tabla del presupuesto: etiqueta de la modalidad en cada ítem (`cargarVersion` lee
    `modalidad`) y, si algún ítem la tiene, una línea "Modalidades:" con ítems y valor de cada
    una (solo ítems hoja).
  - Editor de APU: avisa la modalidad; a todo costo no deja agregar líneas y con la mano de
    obra fija no deja agregar mano de obra del catálogo ("Por la modalidad").
  - Contratos: `items_presupuesto_para_contrato` devuelve `modalidad` (se borró y se creó otra
    vez: cambió el tipo de retorno) y `motivoItemNoListo` (lib/contratos.ts) pone en gris los
    ítems que no van en ese tipo de contrato, igual que `_motivo_item_no_listo`.
  - Revisar pendientes › Equipo: botón **"Es herramienta menor"** por grupo (todos los ítems
    con ese equipo, p. ej. motosierra). Usa la misma resolución que "No aplica": la línea queda
    en el APU sin recurso y en $ 0, con tipo EQUIPO; el editor la muestra en Equipo con la
    etiqueta "Herramienta menor" y el Excel exportado dice "(herramienta menor)". Igual que
    "No aplica", no tiene botón para deshacerla.
- **Excel de modalidades sobre el presupuesto actual (paso 4, `20270101004100`)**: botón
  "Modalidades" junto a "Desperdicio" (versión vigente, quien edita presupuestos;
  `components/modalidades-dialog.tsx`). 1) Descargar: `info_modalidades_version` trae los ítems
  hoja con modalidad, mano de obra oficial, si tienen insumos o mano de obra, % de herramienta
  menor del APU y si ya tienen requisiciones o contratos; `lib/excel-modalidades.ts` arma el
  Excel con en amarillo Modalidad (lista) y Mano de obra. Instrucción (decisión del usuario):
  con Administración o Subcontrato mano de obra se escribe siempre la mano de obra oficial
  (vacía solo si el ítem no tiene mano de obra); ya no hay columna "¿Pide mano de obra?". Los
  ítems con requisiciones o contratos traen una nota en Modalidad y, al subir, se saltan si se
  dejaron como estaban (Modalidad vacía o la misma; `filasParaAplicar`); solo da error si se
  les pone otra. El error "falta la mano de obra oficial" con la Modalidad vacía aclara que
  vacía cuenta como Administración (`mensajeErrorModalidad`). 2) Subir: `leerFilasModalidades` (vacía = Administración; la mano de
  obra solo se manda si la celda tiene algo, si no se deja la del ítem) y
  `fijarModalidadesPresupuesto(..., false)` muestra el resumen o los errores con su fila del
  Excel, sin cambiar nada. 3) Aplicar (`true`); si algo cambió entre medio, sale el error. Se
  puede subir las veces que haga falta: solo cambian los ítems distintos. Pruebas en
  `tests/excel-modalidades.test.ts` (incluye ida y vuelta del Excel). La misma migración hace
  que una línea "Es herramienta menor" (No aplica de EQUIPO) ya no cuente como insumo en
  `_info_modalidad_item`.
- **Carga parcial y ítems sin APU** (2026-11-20, `20270101004800`, decisión del usuario): las filas con
  error del Excel de modalidades ya no frenan las demás: el diálogo quita las filas con error, revisa otra
  vez las buenas, muestra la lista de errores junto al resumen y "Aplicar los N que sí se pueden"; después
  sigue abierto con la lista para corregir el Excel y subirlo otra vez (solo cambian los ítems distintos).
  Un ítem hoja SIN APU (ni APU guardado) que no sea global GL solo puede ir a todo costo: otra modalidad da
  "no tiene APU" (antes Administración lo dejaba en $ 0 sin aviso).
- **Cambiar la modalidad de UN ítem** (2026-11-19, sin migración): en el editor de APU ("Cambiar modalidad",
  el ítem fijo, `infoModalidadesDeItem`) y en Revisar pendientes ("Cambiar la modalidad de un ítem" arriba de
  las pestañas, buscando el ítem con `infoModalidadesPresupuesto`); solo versión vigente
  (`components/cambiar-modalidad-item.tsx`; la tabla se actualiza con `alCambiarModalidad` en page.tsx).
  Del ítem se elige la modalidad (subcontrato de mano de obra
  desactivado si el ítem no tiene mano de obra; la mano de obra oficial se pide para administración con mano
  de obra o subcontrato sin insumos, `pideManoObraOficial`), "Revisar cambio" muestra el total del presupuesto
  antes y después (`fijar_modalidades_presupuesto` sin confirmar) y "Aplicar" lo aplica. Ítems con
  requisiciones o contratos no cambian.
- **Pendiente (pasos 5 y 6)**: Malecón (42 %, mano de obra oficial, Excel de modalidades,
  pendientes, totales); prueba completa en un proyecto de prueba.

## Contratos por encima del tope con autorización de Gerencia (2026-11-17)

`20270101004200_contratos_sobre_tope.sql` (reversa en `supabase/reversa/`; decisiones del usuario).
En un contrato de **obra** o de **mano de obra**, una actividad con valor unitario por encima del
tope (obra: valor del ítem, a todo costo el % del proyecto; mano de obra: la mano de obra del ítem,
`_tope_valor_unitario_item`) ya no se rechaza: el formulario la marca en violeta ("Tope $X: lo
autoriza Gerencia"), pide una **Justificación para Gerencia** (`sobreTopeJustificacion`;
`validarSolicitud` en `lib/contratos.ts`) y el botón dice "Mandar a Gerencia
para autorizar". El otrosí sigue con el tope de siempre (decisión: el otrosí después).
- **También en cantidad y en todos los tipos** (`20270101010100`, reversa en `supabase/reversa/`, decisión de la usuaria
  2026-12-03): en cualquier contrato por valores unitarios del presupuesto, pasarse de lo disponible del ítem o del valor
  unitario ya no se rechaza, va a Gerencia con el mismo flujo. Se puede elegir un ítem ya todo contratado (solo en la solicitud de
  contrato: `conAgotados` de `SelectorItemPresupuesto`; en el otrosí no). `contrato_anexo_items.disponible_al_pedir` = lo que
  quedaba al pedirlo; el detalle le muestra a Gerencia cuánta cantidad y cuánta plata van de más. Los ítems no listos (APU
  pendiente, modalidad) siguen sin contratarse. Los contratos a valor global no se comparan con el presupuesto.
- **Base**: `contratos.estado = 'por_autorizar'` (antes de `pre_aprobacion`; reserva el cupo
  igual), `sobre_tope_justificacion`, `sobre_tope_autorizado_at/_por`, y
  `contrato_anexo_items.tope_valor_unitario` (el tope al pedirlo; el detalle muestra cuánto se
  pasa). `_guardar_solicitud_contrato` se parchó por texto: con alguna actividad sobre el tope exige
  la justificación, deja la solicitud por autorizar y avisa a Gerencia en vez de a Jurídica.
- **Gerencia** (acción nueva `autorizar_contratos_sobre_tope`, dada a los roles con
  `aprobar_minutas`): Aprobación de contratos › filtro **Sobre el tope**
  (`listarContratosSobreTope`; `?vista=tope` lo abre). En el detalle: **Autorizar** (sigue a
  Pre-aprobación de Jurídica, que recibe el aviso de siempre), **Devolver** (vuelve al director como
  devuelta, con motivo) o **Rechazar** (`resolver_autorizacion_tope`). Historial `tope_autorizado`,
  `tope_devuelto`, `tope_rechazado`. Si el director corrige y sigue sobre el tope, vuelve a Gerencia.
- Avisos: `contrato_sobre_tope` (a Gerencia, también por correo) y `contrato_tope_autorizado` (a
  quien lo pidió); devolver/rechazar usan `contrato_devuelto` / `contrato_rechazado`. Mis
  pendientes: `contrato_sobre_tope`. En Pre-aprobación, el filtro "En Gerencia" las incluye.
- La migración va ANTES del código (el detalle lee las columnas nuevas).

## Cupo de mano de obra aparte del de materiales (2026-12-18)

`20270101011200_cupo_mano_obra_y_materiales.sql` (reversa en `supabase/reversa/`; va ANTES del código), decisión de la
usuaria. Caso: el suministro de concreto CJ-001-0010 (Inversora Furatena) tomó toda la cantidad de 68 ítems y la mano de
obra de esos ítems quedó sin cupo. Antes cada ítem tenía UN cupo de cantidad para todos los tipos de contrato.
- En un ítem con mano de obra en su APU (`_tope_mano_obra_item` > 0): un contrato de **mano de obra** usa el cupo de mano
  de obra (completa o por trabajo, como antes); **obra** (todo costo) usa los dos; los **demás tipos** (suministro,
  alquiler...) el de materiales, y su tope de valor unitario es el valor del ítem MENOS la mano de obra
  (`_tope_valor_unitario_item`), para que entre los dos no se pasen del ítem. Un ítem sin mano de obra sigue con un solo
  cupo para todos.
- La regla vive en `_cupo_usado(t, moc, mot, mat, separado, tipo)` (t = obra, moc = mano de obra completa, mot = trabajo,
  mat = demás tipos) y `_contratado_linea(presupuesto, código, trabajo, tipo)` (la de 3 parámetros sigue: todo junto). La
  usan `_guardar_solicitud_contrato`, `_normalizar_actividades_otrosi`, `actividades_para_otrosi` (según el tipo del
  contrato) y `trabajos_items_contrato` (los materiales no le quitan cupo a un trabajo).
  `items_presupuesto_para_contrato` devuelve además `contratado_obra`, `contratado_mano_obra` y `contratado_materiales`;
  en TS `contratadoPara` / `disponibleItem` (lib/contratos.ts, pruebas en `tests/cupo-contratos.test.ts`) dan lo
  disponible según el tipo del formulario. Pasarse sigue yendo a Gerencia. Los contratos ya hechos no cambian.

## Obra con la mano de obra en otro contrato (2026-12-21)

`20270101011300_obra_mano_obra_aparte.sql` (reversa en `supabase/reversa/`; va ANTES del código: la app lee y manda
`contratos.mano_obra_aparte`), decisión del usuario. Caso: el contratista del concreto (CJ-001-0010, suministro) pidió
pasar a contrato de obra para que el IVA vaya sobre el AIU; Gerencia lo autorizó, pero la plataforma no dejaba: sus 67
ítems son subcontrato de mano de obra (no van en obra) y la obra a todo costo toma también el cupo de mano de obra que
usa el CJ-001-0011.
- **Cambiar el tipo** de un contrato ya era posible y se sigue haciendo igual: quien lo pidió pulsa "Modificar
  solicitud" (vuelve a devuelta) y en "Corregir y reenviar" elige otro tipo. Al pasar a obra se piden los documentos,
  la póliza y los datos de pago de obra.
- En un contrato de **obra** la solicitud pregunta "¿Se van a montar otros contratos para estos ítems, como un contrato
  de mano de obra?" (casilla en la sección Tipo de contrato; el detalle lo muestra). Si sí, el contrato sigue siendo de
  obra (minuta, documentos, póliza, AIU), pero ante el presupuesto cuenta como los demás tipos (materiales,
  20270101011200): cupo de materiales, tope = ítem menos su mano de obra y sin la regla de la modalidad (como un
  suministro). Sin la casilla, obra sigue a todo costo.
- Por dentro es el tipo de cupo `'obra_materiales'`: `_tipo_cupo_contrato(tipo, mano_obra_aparte)` en SQL y
  `tipoCupo` en `lib/contratos.ts`; se le pasa a `_cupo_usado`, `_tope_valor_unitario_item`/`_tope_linea_contrato`,
  `_motivo_linea_no_lista` y en TS a `contratadoPara`, `topeValorUnitario`, `cupoActividad` y `motivoItemNoListo` en vez
  del tipo. Lo contratado de un contrato así cuenta en la parte de materiales (`_contratado_linea`,
  `items_presupuesto_para_contrato`, `actividades_para_otrosi`; `trabajos_items_contrato` no lo cuenta). El otrosí usa
  el mismo tope (`actividades_para_otrosi` devuelve `tipo_cupo`). Pruebas en `tests/cupo-contratos.test.ts`.
- Probada sobre la base viva en una transacción deshecha (CJ-001-0010): como obra sin la casilla, 67 ítems no listos y
  el cupo de mano de obra de 20 ítems cambia; con la casilla, 0 no listos y cupo y tope iguales a los del suministro en
  los 68 ítems.
- La plantilla de la minuta de obra dice "ejecutar a todo costo" en la primera cláusula: con la casilla, Jurídica la
  ajusta en "Cláusulas" (no se cambió la plantilla).

## Mano de obra dividida en trabajos (2026-11-19)

`20270101004400_trabajos_mano_obra.sql` (reversa en `supabase/reversa/`; decisiones del usuario). Caso:
la Loseta (15 und) necesita un contrato de FABRICACIÓN y otro de INSTALACIÓN, pero el Excel solo trae
"Cuadrilla AA" (o el nombre del ítem).
- **Dividir** (`components/dividir-mano-obra-dialog.tsx`, botón en el editor de APU y en Revisar
  pendientes › Mano de obra; `dividir_mano_obra_item(item, nombres[])`, quien edita presupuestos,
  versión vigente): la mano de obra del ítem se reemplaza por 2 a 15 trabajos de nombre libre. Cada
  trabajo es una línea nueva de `apu_import_revision` (tipo MO, `dividida_de` = texto del Excel). Mientras
  se escribe salen sugerencias del catálogo (cualquier unidad, primero la del ítem); la categoría elegida se
  enlaza directo, y sin elegir, si el nombre es igual a uno del catálogo en la unidad del ítem también.
  Antes de enviar, la ventana muestra las categorías más parecidas de lo que no se eligió (para elegir
  una) y solo con "Ninguno: enviarlo a aprobación" va a Aprobación de mano de obra (reutiliza la
  solicitud pendiente igual del mismo ámbito) (`20270101004500`, `dividir_mano_obra_item(item, jsonb
  [{nombre, categoria_id}])`; dos trabajos no pueden quedar con la misma categoría). Si una solicitud
  se rechaza, en Revisar pendientes "Ninguna calza" pide la nueva con el nombre del trabajo. Las
  líneas del Excel quedan en estado `dividido` (no se revisan) y las líneas de mano de obra del APU se
  borran (también las agregadas a mano en el editor). Cada trabajo cuenta 1 por unidad del ítem; la
  herramienta menor sobre la suma. Solo ítems con insumos cuya mano de obra sale del catálogo
  (subcontrato de mano de obra con insumos o sin modalidad todavía); no administración, todo costo ni
  subcontrato sin insumos (50 % fijo); no con contratos sobre el ítem (`info_division_mano_obra` da
  el motivo). **"Juntar otra vez"** (`juntar_mano_obra_item`, sin contratos): borra los trabajos y
  sus solicitudes pendientes, y las líneas del Excel vuelven como estaban (con su categoría si ya la
  tenían, si no pendientes). Historial `mano_obra_dividida` / `mano_obra_juntada` del presupuesto.
  "N de M líneas" no compara ítems divididos.
- **Contratos**: un ítem con 2 o más categorías de mano de obra en su APU tiene TRABAJOS
  (`_trabajos_item`). En un contrato de mano de obra cada actividad es un trabajo
  (`contrato_anexo_items.mano_obra_categoria_id`) o la mano de obra completa (null, como antes). La
  actividad se guarda "<ítem> — <trabajo>" (minuta, PDF y actas sin cambios). Cupo por cantidad
  (`_contratado_linea`): trabajo X = cantidad − (completa + X); completa = cantidad − (completa + el
  trabajo más contratado); `_contratado_item` es la vista desde la completa. Tope por und de un
  trabajo (`_tope_linea_contrato`): su valor del catálogo (sin herramienta menor desde `20270101008000`), sin
  pasar del valor del ítem; por encima, la autorización de Gerencia de siempre. En un contrato pueden
  ir varios trabajos del mismo ítem, pero no completa y trabajos a la vez. Formulario: selector de
  trabajo en la actividad (`trabajos_items_contrato`, `cupoActividad` / `tieneTrabajos` en
  `lib/contratos.ts`); al elegir el ítem propone el primer trabajo libre.
- **Un trabajo aprobado se contrata aunque falten otros** (`20270101007900`, 2026-11-27, decisión del
  usuario; caso: Loseta 5.3.2 del Malecón, Fabricación aprobada e Instalación en aprobación). Un ítem
  dividido tiene trabajos aunque solo uno esté aprobado (`_trabajos_item`). En un contrato de mano de obra,
  `_motivo_linea_no_lista(item, tipo, trabajo)` (la usa `_guardar_solicitud_contrato` en vez de
  `_motivo_item_no_listo`) no cuenta la mano de obra pendiente de los OTROS trabajos; la mano de obra completa
  sigue esperando a todos, y otra mano de obra pendiente fuera de la división sigue frenando todo.
  `trabajos_items_contrato` trae también los trabajos pendientes (`pendiente`, sin categoría ni cupo: en gris
  en el formulario) y `pendientes_items_contrato` trae `mano_obra_pendiente_sin_dividir`. En TS:
  `motivoItemNoListo(item, tipo, trabajoId?)` (undefined = el ítem en el buscador, "" / null = completa).
- **Tope sin herramienta menor** (`20270101008000`, 2026-11-27, decisión del usuario): en TODO contrato de
  mano de obra (completa, por trabajo y actividades nuevas de otrosí) el tope es el valor aprobado de la mano
  de obra del catálogo (`_tope_mano_obra_item`), sin el % de herramienta menor del APU. Excepción (decisión
  del usuario): subcontrato de mano de obra SIN insumos sigue con su línea fija completa, 50 % del precio
  oficial de mano de obra + herramienta menor. El valor del ítem y `_valor_mano_obra_item` (Control) siguen con ella.
  Al escribirla no había contratos de mano de obra; en el Malecón bajaron 32 topes (ninguno subió).
- **Otrosí**: la adición a una actividad de un trabajo usa el cupo de ese trabajo y la nueva fila
  conserva el trabajo; las actividades nuevas son siempre la mano de obra completa.
- Versión nueva del presupuesto: copia las líneas de mano de obra (los trabajos ya aprobados siguen);
  las pendientes no se copian (como todas las de revisión).
- Pendiente (decisión del usuario): regla "un ítem sin modalidad no se contrata", para encender
  después de que el Malecón suba su Excel de modalidades.

## La conversión vive en el insumo (2026-12-04)

`20270101010200_conversion_en_insumo.sql` (reversa en `supabase/reversa/`; va ANTES del código). Decisión de la usuaria; cambia lo
de 2026-11-11 ("sin presentación en el maestro"): desde el 23/11 un rollo de 50 m y uno de 100 m son insumos distintos.
- `maestro_insumos.unidad_uso` / `contenido` (1 u_m trae `contenido` de `unidad_uso`): la PRIMERA conversión que se escribe para un
  insumo (Revisar pendientes, editor de APU) queda ahí con `guardar_conversiones_insumos` (editar_presupuestos o aprobar_insumos;
  no pisa la que haya ni guarda las de 1 o menos) y la toman solas las demás líneas, ítems y proyectos, también en el import
  (`compararUnidad` = 'conversion'). Cada línea de APU sigue guardando la suya: cambiar la del insumo no toca las hechas.
- Se ve y se corrige en la Maestra (ventana del insumo › Editar; historial del insumo). Cambiarla en una línea del editor de APU
  solo cambia esa línea. `avisoConversionRara` avisa (no bloquea) si 1 unidad trae menos de 1.
- La migración la puso en los insumos con una sola conversión en los presupuestos vigentes, menos 5855 y 5862.

## Insumos rechazados en Revisar pendientes (2026-12-04, sin migración)

Caso: "Tabla burra ordinaria 0.25 m" rechazada "porque ya existe" en 32 ítems. Al elegir el insumo con el buscador, la
pantalla no pedía la conversión (solo se comparaba la unidad de los candidatos guardados) y al guardar daba error. Ahora el
insumo encontrado entra como un candidato más, con su unidad comparada; las rechazadas de insumos salen agrupadas por insumo,
unidad y motivo (`gruposRechazados`, mismo `GrupoInsumoPendiente` de las pendientes) y la conversión se escribe una vez.
`AvisoUnidad` propone la que el insumo ya tiene en otros APU con esa unidad (`conversionUsadaInsumo`, la que más se repite).
"Guardar" de una línea va por el lote, que devuelve el motivo del error (uno lanzado no se ve en producción).

## Versión nueva desde el Excel sin perder lo decidido (2026-11-20)

Caso: el Malecón con los APU recompuestos y los precios ajustados a la propuesta (plantilla V2).
- **`20270101004700`** (`reutilizar_decisiones_version(presupuesto)`): subir el Excel a un proyecto que
  ya tiene presupuesto crea la versión nueva y el import arma sus APU desde cero; al terminar,
  `guardarPresupuestoConApu` (page.tsx) la llama y muestra el resumen. Cada línea del APU nuevo que ya
  estaba en la versión anterior (mismo código de ítem, `_clave_actividad` del nombre de la línea, mismo
  tipo y, si se repite, el mismo orden) toma lo decidido: resuelta (o automática que ahora no salió) =
  la misma línea del APU (insumo / categoría / equipo / "No aplica", unidad, conversión, precio
  congelado) con la CANTIDAD NUEVA del Excel (la mano de obra sigue en 1); esperando aprobación = la
  MISMA solicitud, que se suelta de la versión anterior (al aprobarla entra a la nueva); rechazada =
  rechazada con su motivo. Las líneas nuevas quedan como las dejó el import. Pasan el desperdicio y las
  modalidades (`fijar_modalidades_presupuesto`). La versión anterior queda congelada (historial
  `decisiones_reutilizadas`); una sola vez por versión (`presupuesto_versiones.decisiones_reutilizadas_at`).
  Probado con el Malecón completo simulado: 319 resueltas, 1.868 solicitudes, 1 rechazada.
- **Códigos guardados como número en Excel**: Excel muestra "3.10" y guarda 3.1 (y "5.1" puede verse
  "5.10"). El import de las dos hojas (page.tsx y `parse-apu-excel.ts`) corta con un mensaje si el
  código tiene decimales y es número: hay que ponerle formato de texto. La plantilla V2 del Malecón
  traía así los capítulos 1 a 3; la copia corregida (`docs/PLANTILLA PRESUPUESTO V2 - codigos como
  texto.xlsx`, fuera de git) tiene los códigos como en la base, el capítulo 15.10 y el bloque de la
  Bomba jockey de la hoja APU con su código real (9.7.25, venía 9.7.26).
- **`20270101004600`**: subcontrato de mano de obra en un ítem SIN mano de obra pero con insumos
  (suministro e instalación) agrega al APU una línea de mano de obra pendiente
  (`apu_import_revision.agregada_por_modalidad`, "Mano de obra (la pide la modalidad)") para elegirla
  del catálogo en Revisar pendientes (con candidatos por el nombre del ítem,
  `candidatosManoObraAgregada`). No cuenta como mano de obra del Excel (`_info_modalidad_item`): en
  administración no pide mano de obra oficial y se guarda aparte; vuelve si regresa a subcontrato; se
  puede dividir (los trabajos heredan la marca). El Excel de modalidades también actualiza el **precio
  oficial** (columna "Precio oficial", ahora amarilla): `fijar_modalidades_presupuesto` acepta
  `precio_oficial`, lo actualiza antes de aplicar la modalidad (todo costo sale de él), la vista previa
  dice cuántos cambian y el historial `modalidades` guarda cada uno (antes, después). Corrige el código
  del capítulo "ESTRUCTURA MODULAR METALICA" del Malecón ("15.1" repetido → "15.10").

## Comparar el Excel con la versión vigente (2026-11-23, paso 1)

Paso 1 de "versión nueva desde el Excel aplicando solo las diferencias" (decisión del usuario). Al subir el
Excel a un proyecto que ya tiene presupuesto, antes de "Crear versión" la página muestra qué cambia frente a
la versión vigente (`components/comparacion-version.tsx`): ítems nuevos, que ya no vienen (y si tienen
requisiciones o contratos), cantidad / descripción / unidad / precio oficial distintos, APU distintos (líneas
nuevas, que ya no vienen o con otra cantidad) y alertas (pierde o gana APU, baja la cantidad de un ítem con
movimientos, capítulo que pasa a ítem). Solo muestra: crear la versión sigue igual (import completo +
`reutilizar_decisiones_version`).
- `lib/comparar-version.ts` (pruebas en `tests/comparar-version.test.ts`): las líneas del APU se emparejan
  por texto (`_clave_actividad`) y orden entre iguales, SIN el tipo (el import reclasifica: una "Volqueta"
  EQUIPO del Excel queda TRANSPORTE). Cantidad vacía = 0 (el import guarda 0).
- `datos_comparar_version(presupuesto)` (`20270101005300`, solo lectura): ítems de la vigente con sus líneas
  de `apu_import_revision` (sin trabajos de una división ni la mano de obra agregada por la modalidad) y si
  tienen requisiciones o contratos (por código). ~0,7 s y ~540 KB en el Malecón.
- Probado: la versión 20/11 contra su propio Excel = 716 sin cambios; contra la plantilla del 11/11 = 589
  APU distintos (las cantidades corridas que se corrigieron) y 1 ítem nuevo.
- **Paso 2 (`20270101005400`)**: "Crear versión" con la comparación lista ya NO reimporta todo:
  `crear_version_con_diferencias(presupuesto, nombre, cambios)` copia la vigente y, en la misma
  transacción, quita los ítems que ya no vienen (con sus hijos; los que tienen requisiciones o contratos
  se dejan y se reportan), cambia descripción / unidad / cantidad / precio oficial (recalcula el total;
  un global sin APU vale su precio; a todo costo se vuelve a aplicar la modalidad) y agrega los nuevos
  (colgados del padre por código, en orden de nivel). Devuelve los ítems cuyo APU cambia (`rehacer`):
  la app importa solo esos bloques y los nuevos (`crearVersionAplicandoDiferencias` en page.tsx, tandas
  de 40 con latido) y llama `reutilizar_decisiones_items`, que empareja cada línea nueva con la de la
  copia (texto, tipo y orden) y toma lo decidido (línea resuelta con la cantidad nueva, la misma
  solicitud o el rechazo), borra el APU de la copia y vuelve a aplicar la modalidad del ítem. También pasan al APU nuevo
  (decisión del usuario: que solo salga lo que el Excel quitó) las líneas puestas a mano en el editor
  (con su cantidad; si el Excel ya trae ese mismo recurso no se repiten), la mano de obra dividida en
  trabajos (si el Excel sigue trayendo mano de obra; sus líneas quedan 'dividido') y la mano de obra
  que pide la modalidad con su categoría o solicitud (si el Excel sigue sin mano de obra). Las solicitudes
  pendientes que ya ninguna línea usa se borran (`_borrar_solicitudes_sin_lineas`).
  `crear_nueva_version` (también "Crear versión nueva" a secas) ahora copia todas las líneas de
  `apu_import_revision` con los ids nuevos y les pasa las solicitudes pendientes (la versión vieja se
  suelta): al aprobarlas el insumo entra a la versión nueva. Probado en el Malecón sin guardar:
  3.100 líneas de revisión copiadas, quitar el capítulo 15 cerró 65 solicitudes, el 1.1 rehecho
  conservó 5 resueltas y 2 solicitudes.
- **Texto de las líneas sin tildes** (`20270101005600`, 2026-11-23, decisión del usuario): las líneas del APU se
  emparejan con `_clave_linea_apu` (en TS `claveLinea`): sin mayúsculas ni tildes, ³ = 3, ² = 2 y sin
  puntuación. Antes "Volqueta (6 m3)" contra "(6 m³)" o "albañilería" contra "albañileria" (78 líneas del Excel
  del 23/11) volvían a pendientes. Lo usan `reutilizar_decisiones_items`, `reutilizar_decisiones_version` y
  `_desperdicio_de_linea` (la excepción de desperdicio de "kg/cm2" vale para "kg/cm²"). `_clave_actividad` no
  cambia.

## Paquete H (2026-11-12, sin migraciones)

- **Anticipo sin póliza**: la app no paga el anticipo de los contratos (solo lo
  amortiza en las actas, que exigen póliza aprobada o "no aplica"). Con
  anticipo, la solicitud ya no deja quitar la póliza (`validarSolicitud`).
- **Otrosí con nuevo valor**: el PDF agrega la cláusula "VALOR DEL CONTRATO"
  con el valor total en letras y números (`OtrosiPDF nuevoValor`).
- **Firmas**: Aprobación de pagos avisa antes de aprobar el pago de una OC o
  un acta si quien aprueba no tiene firma registrada (se aprueba igual, sin la
  imagen; `trg_completar_firmas_pendientes` la completa al registrarla).
  Aprobación de contratos dice "No se pudo revisar la firma" si falla la
  revisión previa (antes no salía nada; estado `sin_revisar`).
- **Acta: "¿A qué cuenta se deposita?"** (`TitularActa`): una lista que
  arranca en la cuenta que estipula el contrato (o la del contratista) y, al
  lado, "Pagar a alguien nuevo".

## Lint (2026-10-14)

`npx eslint .` quedó solo con `@typescript-eslint/no-explicit-any` (134, en
las acciones de servidor que leen filas de Supabase; casi la mitad en
`presupuestos/actions.ts`). Lo demás se arregló: `"_nombre"` = sin usar a
propósito (regla configurada en `eslint.config.mjs`), y nada de setState
dentro de efectos. Patrones usados para esto último:
- Estado que sigue a una prop: comparar con el valor anterior durante el
  render (`const [previo, setPrevio] = useState(x); if (x !== previo) {...}`).
- Carga por clave: guardar el resultado con la clave para la que se cargó
  (`{ proyectoId, datos }` o `cargadoPara`); "cargando" = la clave no es la
  actual. El efecto solo hace setState dentro del `.then`.
- Cambio de proyecto: remontar la vista con `key={proyecto.id}` en vez de
  limpiar el estado a mano (Presupuestos, Inventario, Salidas, Comprar
  requisiciones, Elaboración de requisiciones).
- Buscadores: lo que se muestra con un término corto se deriva en el render.
Quitar los `any` de verdad pide tipar el cliente de Supabase con los tipos de
la base (`generate_typescript_types`): sin eso supabase-js deduce mal los
embebidos (los toma como listas) y por eso el código usa `any`.

## Control del proyecto `/admin/visualizacion` (2026-10-15)

Reemplaza la vieja "Estado de obra" (pestaña `admin.visualizacion`, misma ruta).
Para Gerencia: a dónde va la plata del proyecto actual (barra de arriba), una
página por proyecto, pensada para celular. Todo sale de UNA función,
`control_proyecto(p_proyecto_id)` (`20261112000000_control_proyecto.sql`, un
jsonb; valida pestaña y acceso al proyecto). Tipos y cálculos puros en
`lib/control-proyecto.ts` (pruebas en `tests/control-proyecto.test.ts`); vista
en `components/control-proyecto-view.tsx`.

Decisiones del usuario:
- **Gastado = solo lo aprobado**: órdenes de compra aprobadas (con descuento e
  IVA) + actas aprobadas. Disponible = presupuesto − gastado: las requisiciones
  sin orden de compra NO se descuentan (pueden no aprobarse o cambiar).
- **Pestaña Órdenes de compra**: filtro Desde/Hasta (por defecto el mes en
  curso, fecha de creación, hora Colombia; se consulta al pulsar Consultar),
  todas las órdenes del rango con su estado y el total de las aprobadas; cada
  una abre su detalle en un diálogo (`OrdenCompraDetalleView`, el mismo de
  Órdenes de compra) (`listarOrdenesControl`).
- **Contratos › Ver**: `DetalleSolicitudContrato` con `resumen` (datos
  generales, objeto y alcance, valor y pago, historial; sin documentos). Para
  que quien solo tiene `admin.visualizacion` lo pueda leer,
  `20261112100000_visualizacion_ver_contratos.sql` suma esa pestaña a
  `contratos_select`, `contratistas_select` e `historial_entidad` (solo
  lectura, solo sus proyectos; no a los documentos).
- **Gasto por capítulo**: línea de OC -> línea de requisición -> su ítem; las
  actas tienen su ítem. Se cruza por CÓDIGO contra la versión vigente; lo que
  no cuadra sale como "sin ítem". Capítulo = ítem raíz (`padre_id` null).
  Presupuesto = suma de `valor_total` de las hojas.
- **Dos avances globales, cada uno contra su propio total** (no por ítem):
  bodega = salidas valoradas al precio PROMEDIO de compra del proyecto (sin
  IVA; sin compras, al del maestro) ÷ presupuesto de materiales (líneas de
  insumo de los APU: cantidad × rendimiento × precio congelado); actas = actas
  aprobadas ÷ valor de los contratos con minuta aprobada. Se muestra además
  "contratado: X % del presupuesto de mano de obra".
- **Proveedores sin tabla grande**: ranking de los 5 primeros + "N más"; tocar
  uno abre sus insumos. Buscar un insumo muestra cada proveedor con su precio
  PROMEDIO (sin IVA) en verde (≤ presupuesto) o ámbar (> presupuesto).
- Aviso de ítems sobre presupuesto (gastado > `valor_total` del ítem), los 50
  con más exceso.
- Ojo: el gastado incluye IVA y el presupuesto es el de los APU (sin IVA), así
  que el % gastado se infla un poco por el IVA.
- La función vieja `resumen_ejecucion_proyecto_completo` ya no la usa ninguna
  pantalla (sigue en la base).

**En qué se ha gastado** (2026-12-02, `20270101009100_control_detalle_del_gasto.sql`, reversa en
`supabase/reversa/`; caso: un "Administrativo" alto sin decir en qué). Reemplaza la barra
"Distribución": la barra ahora es la composición de lo GASTADO (contra el presupuesto no se veía) y cada
renglón se abre con cada gasto, del más alto al más bajo: compras del presupuesto, compras
extraordinarias, actas, compras administrativas, pagos administrativos, caja menor (gasto por gasto) y
nómina (`gastoPorGrupo` en `lib/control-proyecto.ts`; suman exactamente lo gastado). Las extraordinarias
siempre contaron dentro de `compras` y en su ítem y capítulo; ahora `control_proyecto` las separa
(`extraordinarias`, también por capítulo). Los capítulos con gasto también se abren.
`detalle_gasto_control(proyecto, grupo, capítulo)` usa las mismas reglas que `control_proyecto`: si se
cambia qué cuenta como gasto, cambiar las dos. Nómina persona por persona solo para quien tiene
`_ve_requisiciones_admin`; a los demás (Director de obra) les sale un renglón por nómina. Máximo 300
líneas por detalle.

## Seguimiento del proyecto `/seguimiento` (2026-12-03)

`20270101009400_seguimiento_proyecto.sql` (reversa en `supabase/reversa/`), pedido de la usuaria: el Director de
obra necesita ver fácil todo lo del proyecto, lo haya hecho quien lo haya hecho. Pestaña `control.seguimiento`
(Control; dada a `director_obra`), del proyecto actual, solo consulta y SIN botón Consultar
(`components/seguimiento-proyecto-view.tsx`, `lib/seguimiento.ts`, `app/(app)/seguimiento/actions.ts`).
- **Requisiciones**: `listarRequisiciones` (de todos, páginas de 50; canceladas solo con la casilla,
  `sinCanceladas`) con un solo estado que junta aprobación y compra (`etapaRequisicion`), y arriba las que están EN
  ESPERA de insumos nuevos (`requisiciones_en_espera_proyecto`; antes solo las veía quien las pidió) con
  `TarjetaEspera soloLectura`.
- **Pagos administrativos**: `pagos_admin_proyecto`, un renglón por pago DEL PROYECTO (no los de otros proyectos del
  mismo cuadro): cuadro, anticipo, saldo y reembolso de caja menor con sus gastos (`etapaPagoProyecto`). La nómina va
  en un total por cuadro, sin nombres ni soporte. Las observaciones de un pago por PSE no salen (son los datos para pagar). El soporte lo firma el servidor (`soporte_pago_admin_proyecto`).
- **Contratos**: por grupos y generales, con estado, otrosí y póliza; el detalle de siempre.
- Requisiciones y contratos siguen con sus políticas: el rol necesita también Registro de requisiciones y Contratos
  por grupos (el Director de obra los tiene). El Registro de pagos administrativos es otra cosa: TODOS los proyectos y
  la nómina persona por persona.

## Regla de rendimiento: todo en tiempo lineal

La app va a manejar mucho volumen, así que ningún cambio puede ser O(n²):
indexar con `Map`/`Set` antes de recorrer (nada de `.find()`/`.filter()`/
`.includes()` dentro de un bucle sobre colecciones grandes), agrupar en una
sola pasada, y en la base usar consultas por lotes (`in`, joins, RPC) en vez de
una consulta por fila; acotar los listados con filtros y `limit` del lado del
servidor.


## Contratistas `/contratos/contratistas` (implementado)

Primera pieza del módulo de Contratos (plan revisado con Jurídica). Directorio
de personas naturales y jurídicas con los **documentos generales** que exige
Jurídica para todo contrato; los que dependen del tipo de contrato (planilla de
seguridad social, SOAT, cotización...) van con el contrato, después.

- **Tablas** (`20261011000000_contratistas.sql`): `contratistas` (tipo de
  persona, documento + DV, nombre/razón social, representante legal si es
  jurídica, contacto, datos bancarios; `created_by` -> `perfiles`) y
  `contratista_documentos` (un documento vigente por tipo, con su ruta en
  Storage). Documento único por (tipo, número). Jurídica = NIT; el DV se valida
  con el algoritmo de la DIAN (`dv_nit` en la base, `calcularDvNit` en
  `lib/contratistas.ts`; probado contra 380 NIT de proveedores, 379 cuadran).
- **Obligatorio para crear**: todos los datos y los documentos obligatorios
  (catálogo en `DOCUMENTOS_POR_PERSONA`; hoja de vida es opcional). No hay
  contratista "a medias": `crear_contratista` (SECURITY DEFINER) valida todo,
  comprueba que cada archivo exista en Storage e inserta datos + documentos en
  una transacción.
- **Archivos**: primer uso de Supabase Storage en el proyecto. Bucket PRIVADO
  `contratistas` (PDF/JPG/PNG, 10 MB), ruta `<contratista_id>/<tipo>-<n>.<ext>`.
  El navegador sube con la sesión del usuario (políticas de `storage.objects`
  exigen la acción) y luego llama la Server Action; si algo falla, borra lo que
  subió (la política de DELETE solo deja borrar archivos que todavía no son
  documento de nadie). Para ver un documento: enlace firmado de 2 minutos
  (`enlaceDocumentoContratista`).
- **Permisos**: pestaña `contratos.contratistas` (ver) y acción
  `gestionar_contratistas` (crear). `tiene_pestana(uid, clave)` es nueva (la
  usan las políticas, igual que `tiene_accion`). Por defecto ven Gerencia,
  Legal, Líder Legal y Director de obra; crean Legal, Líder Legal y Director
  de obra.
- **Rol "Director de obra"** (`director_obra`, de sistema,
  `20261011100000_rol_director_obra.sql`): arranca solo con ver y crear
  contratistas; el resto se asigna en la matriz. El aviso de contrato vencido
  sin acta de liquidación lo va a buscar por esta clave.
- **Ver documentos**: se abren dentro del mismo diálogo de detalle
  (`components/visor-documento.tsx`: PDF en iframe, imagen en img, con "Abrir
  aparte"), igual en Solicitud de contratos. Funciona porque los enlaces
  firmados de Storage no traen X-Frame-Options ni `Content-Disposition:
  attachment` (revisado).
- Editar datos: botón Editar (`editarContratista` -> `editar_contratista`), solo
  los datos; los documentos de un contratista que ya existe NO se cambian ahí.
- **Documentos desde el detalle** (`20270101007100`, decisiones del usuario
  2026-11-26; reversa en `supabase/reversa/`): en la ventana del contratista
  (doble clic), quien tiene `gestionar_contratistas` tiene "Reemplazar" /
  "Adjuntar" en cada documento y "Quitar" solo en los opcionales (hoja de vida;
  `documentoQuitable`). Cada cambio se guarda solo, sin el formulario completo
  (un dato de contacto que falte en el tercero ya no lo frena):
  `guardarDocumentoContratista` -> `guardar_documento_contratista` y
  `quitarDocumentoContratista` -> `quitar_documento_contratista`. El historial lo
  escribe el disparador de siempre (subido / reemplazado / quitado).
  **Mismo tipo de archivo = misma ruta** (`rutaDocumentoNuevo`): el navegador
  sobrescribe con `upsert` (política `contratistas_archivos_update`, sin leer
  tablas) para que la copia de Google Drive se actualice en vez de crear otra;
  `subir-drive` también le pone el nombre nuevo al archivo de Drive (hay que
  volver a publicar la función). Con otra extensión (PDF -> JPG) va a una ruta
  nueva, el viejo se borra del bucket y en Drive queda la copia anterior. Si el
  guardado falla después de sobrescribir, el archivo nuevo ya quedó y volver a
  intentar corrige sus datos.
- **La certificación bancaria vive solo en Terceros** (misma migración): ya no
  es documento del contratista (`DOCUMENTOS_POR_PERSONA` no la trae;
  `crear_contratista` no la pide y ni crear ni editar la aceptan). Se cambia en
  la cuenta del tercero (Terceros, acción `cambiar_documentos_terceros`,
  `20270101007200`) y la nueva queda pendiente de verificar en Financiera. El detalle muestra, a quien tiene
  `ver_datos_bancarios`, la de cada cuenta (`certificaciones_contratista`; el
  bucket `terceros` solo lo lee A&F, así que `enlaceCertificacionContratista`
  firma con la service role) y, como historia, la que el contratista tenía antes.
- **Pendiente**: vencimientos (p. ej. cámara de comercio con más de 30 días).


## Solicitud de contratos `/contratos/solicitar` (implementado)

El director de obra arma la solicitud para el proyecto actual (selector del
encabezado) y la manda a **pre-aprobación**; la minuta se hará en "Elaboración
de contratos" (pestaña `contratos.contratos`, todavía sin página).

- **Formulario** (`components/solicitud-contrato-form.tsx`): tipo de contrato
  (define los documentos que se piden), contratista (buscador sobre el
  directorio; muestra sus datos y documentos generales y llena el correo de
  notificación, editable), objeto (debe empezar por verbo en infinitivo:
  `empiezaConVerbo` / CHECK en la base), valor y anexo (valor global, o tabla de
  valores unitarios cuyo total ES el valor), anticipo (casilla + %), forma y
  plazo de pago (texto libre por ahora), plazo (por fechas o por duración en
  días/meses con inicio estimado opcional), obligaciones específicas,
  entregables, observaciones y documentos del tipo.
- **Tipos y documentos** (tabla de Jurídica): `TIPOS_CONTRATO` en
  `lib/contratos.ts` y `documentos_tipo_contrato()` en la base -- cambiar los
  dos a la vez. Son 6 tipos (la imagen de Jurídica); "si aplica" = opcional.
  Alquiler de vehículo o maquinaria: SOAT y revisión técnico-mecánica opcionales
  (`20270101010900`, 2026-12-10: la maquinaria no siempre los tiene).
- **Tablas** (`20261012000000_solicitud_contratos.sql`): `contratos`
  (`numero` identity, `estado` solo 'pre_aprobacion' por ahora),
  `contrato_obligaciones`, `contrato_entregables`, `contrato_anexo_items`,
  `contrato_documentos`. Bucket privado `contratos`, ruta
  `<contrato_id>/<tipo>.<ext>`. `crear_solicitud_contrato` guarda todo en una
  transacción, verifica archivos y documentos obligatorios, y con valores
  unitarios CALCULA el valor desde el anexo (no confía en la suma del navegador).
- **Valores unitarios = ítems del presupuesto vigente**
  (`20261013000000_contratos_anexo_presupuesto.sql`): cada actividad del anexo
  es un `presupuesto_item` (`contrato_anexo_items.presupuesto_item_id`); la
  descripción y la unidad se copian del presupuesto. Topes, revisados en el
  formulario y otra vez en `crear_solicitud_contrato` (con bloqueo de los
  ítems para que dos solicitudes simultáneas no pasen juntas): cantidad <=
  presupuestada menos lo ya contratado, y valor unitario <= el del
  presupuesto. **Mano de obra** (`20261124000000`, decisión del usuario):
  el tope es la mano de obra del APU (desde `20270101008000`, 2026-11-27,
  SIN herramienta menor: el valor aprobado; `_tope_mano_obra_item`, `_tope_valor_unitario_item`; en TS
  `topeValorUnitario`), porque el ítem completo incluye materiales y
  equipos; si el APU no tiene mano de obra (2026-10-20: solo 11 de 184 ítems
  del presupuesto vigente la tienen), el tope es el ítem completo y la
  actividad queda marcada `contrato_anexo_items.sin_mano_obra` (aviso en el
  detalle para Jurídica). Los demás tipos (obra todo costo...) siguen con el
  ítem completo. Lo contratado se suma por presupuesto + código (como las
  requisiciones), así sigue contando en versiones nuevas. Hoy cuentan TODOS
  los contratos; cuando existan estados rechazado/anulado, excluirlos en
  `_contratado_item` e `items_presupuesto_para_contrato`. Un ítem del
  presupuesto con contratos no se puede borrar (FK).
- **Obra y mano de obra solo por valores unitarios** (`20261231970000`, decisión
  del usuario 2026-11-08): con valor global no había control de precio contra el
  presupuesto. El formulario no ofrece "Valor global" para esos tipos (una
  devuelta se corrige pasando a valores unitarios); `soloValoresUnitarios` en
  `lib/contratos.ts` y `_guardar_solicitud_contrato` lo exigen. Los contratos ya
  creados no cambian.
- **Ítems de un suministro a valor global** (`20270101006700`, reversa en
  `supabase/reversa/`, decisión del usuario 2026-11-25; caso: contrato de ACPM,
  gasolina y papelería, que no son ítems del presupuesto). En Suministro e
  instalación con "Valor global" hay una lista OPCIONAL de los ítems que se
  pueden usar con el contrato ("Especificar ítems del contrato",
  `ListaItemsGlobales` en el formulario): descripción obligatoria y, si se
  conocen, unidad, cantidad y valor unitario (la gasolina puede ir sin cantidad
  ni precio). El valor del contrato sigue siendo el global escrito a mano; lo que
  tiene cantidad × precio no puede sumar más que ese valor
  (`validarItemsGlobales` en TS, `_validar_items_globales` en la base). Sin lista
  = global sin desglose. Tabla `contrato_items_globales` (se escribe solo por
  `_guardar_solicitud_contrato`, parchado por texto: `p_datos.items_globales`;
  se lee con `_ids_contratos_visibles()`). Solo suministro
  (`permiteItemsGlobales`); actas (por % de avance), otrosí y Control del
  proyecto no cambian. El detalle del contrato los muestra y la minuta de
  suministro los pone en la tabla de especificaciones con el TOTAL = valor
  global (`MinutaSuministro.totalEsValorGlobal`). En pantalla, "Valores
  unitarios" se llama ahora "Valores unitarios del presupuesto"
  (`ETIQUETA_ANEXO_TIPO`). La migración va ANTES del código (el detalle embebe
  la tabla).
- **Números** en formato colombiano con `leerNumero` (`lib/contratos.ts`):
  "1.250,5" = 1250,5; "38.500" = 38500; "2.5" = 2,5.
- **Permisos**: pestaña `contratos.solicitar` (ver las del proyecto) y acción
  `solicitar_contratos` (mandar). Ver = esa pestaña o la de Elaboración, y
  acceso al proyecto (`puede_ver_contrato`). Quien solicita también puede leer
  contratistas (para elegir uno). Por defecto: Director de obra solicita;
  Gerencia, Legal y Líder Legal ven.
- **Obligatorios extra** (`20261016000001_solicitud_valor_mensual.sql`, que
  recrea `_guardar_solicitud_contrato`; igual en `validarSolicitud`):
  obligaciones específicas y entregables, al menos uno cada uno (si no hay, se
  escribe "N/A" o "No aplica"; `esNoAplica` evita copiarlos a la minuta); y
  **valor de pago mensual** (`contratos.valor_mensual`, <= valor) en
  prestación de servicios, alquiler de vehículo y arrendamiento
  (`TIPOS_CON_PAGO_MENSUAL`). Sin CHECK en la tabla, para no romper las
  solicitudes viejas al aprobarlas. El anticipo y los valores se muestran
  también en letras (`anticipoEnLetras`, `pesosEnLetras`).
- **Borrador** (`20270101010400`, 2026-12-09): una solicitud NUEVA se guarda ("Guardar borrador" /
  "Descartar borrador") y se sigue otro día. Uno por persona y proyecto (`contratos_borradores`, RLS solo el
  dueño; `datos` = { form, documentos }); guardar reemplaza. No crea el contrato ni da número. Guarda el id
  que tendrá el contrato (`contrato_id`): los documentos se suben al guardar a `contratos/<contrato_id>/` y al
  enviar pasan la validación de siempre; los que dejan de usarse se borran del bucket. Los anexos adicionales
  NO se guardan (se adjuntan antes de enviar). Enviar borra el borrador; si no se pudo, al abrirlo otra vez se
  descarta solo (`obtenerBorradorContrato` ve que el contrato ya existe). La lista avisa del borrador y el
  botón dice "Seguir el borrador". Lectura en `lib/contratos-borrador.ts` (`leerBorradorContrato`). Los
  documentos de un borrador llegan a la cola de Drive y, como no son de ningún contrato, a las 24 h quedan
  en `Otros/contratos/`. Contratos generales: sin borrador.
- **Pendiente**: pantalla
  de pre-aprobación/minutas, opciones fijas de forma/plazo de pago cuando
  Jurídica las defina, y el 7.º tipo de contrato si existe.


## Pre-aprobación de contratos `/contratos/pre-aprobacion` (implementado)

Jurídica revisa las solicitudes de TODOS los proyectos que puede ver (no usa el
proyecto actual; filtro por estado y proyecto) y las **pre-aprueba**,
**devuelve** con motivo o **rechaza** con motivo
(`20261014000000_preaprobacion_contratos.sql`).

- **Estados** de `contratos`: `pre_aprobacion` -> `aprobada` | `devuelta` |
  `rechazada`. Una **devuelta** la corrige el director: "Corregir y reenviar"
  abre el mismo formulario lleno (`edicion`), con los documentos actuales
  (se conservan o se cambian), y vuelve a `pre_aprobacion` con el MISMO número
  (`reenviar_solicitud_contrato`). Rechazada es definitiva.
- **Presupuesto**: devuelta sigue reservando su cantidad; rechazada deja de
  contar (`_contratado_item` e `items_presupuesto_para_contrato` excluyen
  `rechazada`). Al reenviar, la base borra las líneas propias ANTES de revisar
  topes, y el formulario suma lo propio al disponible (si no, la solicitud
  competiría contra sí misma).
- **Lógica común**: `_guardar_solicitud_contrato(..., p_existente)` hace crear
  y reenviar; `resolver_solicitud_contrato(id, accion, motivo)` resuelve
  (bloquea la fila y exige estado `pre_aprobacion`: dos personas no resuelven
  la misma).
- **Historial** (`historial_eventos`, entidad `contrato`): creada, reenviada,
  aprobada, devuelta, rechazada; se ve en el detalle (`HistorialTimeline
  tipo="contrato"`). **Notificaciones**: solo a usuarios con rol **Legal** o
  **Líder Legal** (que además tengan `aprobar_contratos` y vean el proyecto)
  cuando llega o vuelve una solicitud -- NO a los Administradores (decisión
  del usuario, `20261014100000_notificar_solo_legal.sql`); al solicitante
  cuando se resuelve. La campanita lleva a
  `?ver=<id>` en Pre-aprobación o en Solicitud de contratos.
- **Detalle compartido**: `components/detalle-solicitud-contrato.tsx` (datos,
  anexo, documentos del contrato y documentos generales del contratista con el
  visor, motivo y historial); cada pantalla pone sus botones. Consultas
  compartidas en `lib/contratos-db.ts` (servidor); los tipos van en
  `lib/contratos.ts` para que los componentes no importen nada que toque el
  servidor.
- **Permisos**: pestaña `contratos.preaprobacion` (Legal, Líder Legal,
  Gerencia) y acción `aprobar_contratos` (Legal, Líder Legal). Quien tiene la
  pestaña también ve contratistas y sus documentos.
- **Minuta** (pestaña "Minuta" del detalle, que en Pre-aprobación es un
  diálogo grande): plantilla GJ-F-003 de mano de obra. Todos los campos que la
  plantilla deja en "XXX" (partes, objeto, obligaciones, plazos, valor y forma
  de pago, domicilio, arbitramento, porcentajes, anexo N° 1) se editan en
  `components/minuta-mano-obra-editor.tsx`; vienen prellenados de la
  solicitud, el contratista y el proyecto (`minutaPorDefecto` en
  `lib/minuta-mano-obra.ts`). El texto fijo de las cláusulas vive en
  `components/minuta-mano-obra-pdf.tsx`. El PDF lo genera
  `POST /contratos/pre-aprobacion/[id]/minuta` con la minuta en pantalla (la
  vista previa y la descarga muestran cambios sin guardar). Guardar =
  `guardar_minuta_contrato` -> `contratos.minuta_datos` (jsonb, acción
  `aprobar_contratos`, no en rechazadas;
  `20261015000000_minuta_contratos.sql`). Al leer, lo guardado gana campo por
  campo sobre lo calculado (`mezclarMinuta`). Editar el anexo en la minuta NO
  cambia lo reservado del presupuesto. Otros tipos de contrato: sin plantilla
  todavía. El editor marca el origen de cada dato (`origenCampo` /
  `origenRenglon`): Plantilla (texto de la GJ-F-003), Solicitud (solicitud,
  contratista o proyecto), Falta (rojo); lo editado a mano queda sin color. Tiene vencimiento (sale en
  la tercera) y cláusulas adicionales (`clausulasAdicionales`, numeradas
  después de la décima octava con `ordinalClausula`).
- **Minuta de arrendamiento** (2026-10-08, plantilla GJ-F-014): mismo
  funcionamiento, en `lib/minuta-arrendamiento.ts`,
  `components/minuta-arrendamiento-editor.tsx` y
  `components/minuta-arrendamiento-pdf.tsx`. Las partes van AL REVÉS que en
  mano de obra: el contratista es el ARRENDADOR (propietario) y la empresa del
  proyecto el ARRENDATARIO. Canon = `valor_mensual` de la solicitud; término y
  fecha de inicio salen del plazo; las obligaciones específicas se suman a las
  del arrendador. IVA (más / incluido) y servicios públicos (los paga el
  arrendatario / incluidos en el canon) son selectores; el parágrafo de
  propiedad horizontal es editable. Número: "No. CJ-<numero>-<año de firma>" (la plantilla decía "Nº CJ-<numero> DE <año>"; unificado a pedido del usuario, 2026-10-20).
  La ruta del PDF elige la plantilla por `contratos.tipo` (de la base, no del
  navegador); misma columna `minuta_datos` y misma `guardar_minuta_contrato`
  (sin migración). Las piezas de UI comunes a las dos minutas (origen de cada
  dato, listas, cláusulas adicionales, vista previa) están en
  `components/minuta-comun.tsx`; el encabezado y los estilos del PDF se
  exportan de `minuta-mano-obra-pdf.tsx`. Para otra plantilla: un `lib/`, un
  editor y un PDF nuevos, y una rama más en la ruta y en
  `preaprobacion-contratos-view.tsx`.
- **Minuta de suministro** (2026-10-08, plantilla GJ-F-012, tipo
  `suministro_instalacion`): `lib/minuta-suministro.ts`,
  `components/minuta-suministro-{editor,pdf}.tsx`. Empresa = CONTRATANTE,
  contratista = CONTRATISTA (natural o jurídica, con tipo de documento como en
  arrendamiento). Tabla de especificaciones = ítems de la solicitud (o una
  línea GL con el objeto); forma de pago = texto de la plantilla + anticipo +
  la de la solicitud; plazo en días calendario; tabla de amparos editable (el
  de buen manejo de anticipo solo si hay anticipo); cláusula penal 10 % y
  multa diaria 0,2 % editables. Número "No. CJ-<numero>-<año>" (unificado 2026-10-20). La tabla de
  ítems del editor es `TablaItemsMinuta` (minuta-comun, también la usa mano de
  obra).
- **PDF de minutas: texto en un solo nodo.** `P` y `Clausula`
  (minuta-mano-obra-pdf) juntan los pedazos de texto seguidos con `unirTexto`:
  si un valor y la puntuación que lo sigue quedan en nodos distintos
  (`{blanco(m.obra)}.`), al partir la línea entre los dos @react-pdf pone un
  guion ("COMFIAR-" / ". De conformidad"). Los párrafos nuevos van con `<P>`;
  dentro de una negrilla, la puntuación va dentro del mismo `<Text>`.
- **Minuta de alquiler de vehículo o maquinaria** (2026-10-13, plantilla
  versión 04; su encabezado trae el código GJ-F-003, igual que mano de obra):
  `lib/minuta-vehiculo.ts`, `components/minuta-vehiculo-{editor,pdf}.tsx`,
  tipo `alquiler_vehiculo`. Lo que la plantilla traía de un contrato real se
  volvió campo: número de la oferta mercantil (primera, octava 7.ª y décima
  octava), nombre corto del bien (décima sexta, decía "AUTOHORMIGONERA") y
  domicilio (décima séptima, por defecto "Barranquilla – Atlántico"). El bien
  sale del objeto sin el verbo inicial (`bienDesdeObjeto`). Anticipo = % de la
  solicitud × valor; vacío = la cuarta dice que no hay anticipo y la quinta
  no habla de amortización. Garantía (décima quinta): selector entre las dos
  opciones de la plantilla; con "se exige" sale la tabla de amparos
  (`TablaAmparosMinuta`, minuta-comun, también la usa suministro).
- **Minuta de prestación de servicios** (2026-10-13, plantilla GJ-F-020
  versión 02): `lib/minuta-servicios.ts`,
  `components/minuta-servicios-{editor,pdf}.tsx`, tipo `prestacion_servicios`.
  La plantilla es para persona natural; también se arma para jurídica. El
  servicio sale del objeto sin "Prestar los servicios profesionales como"
  (`servicioDesdeObjeto`). Obligaciones específicas (la tercera, que la
  plantilla deja en blanco) = obligaciones de la solicitud + sus entregables
  ("Entregar: …"). "Los pagos se realizarán de manera …" = valor mensual,
  anticipo y forma de pago de la solicitud.
- **Minuta de obra** (2026-10-13, plantilla "CONTRATO DE OBRA TC" versión 04,
  a todo costo; encabezado con código GJ-F-003): `lib/minuta-obra.ts`,
  `components/minuta-obra-{editor,pdf}.tsx`, tipo `obra`. Anexo N° 1 con los
  ítems de la solicitud (`TablaItemsMinuta`, página aparte en el PDF);
  anticipo = %, monto, letras y amortización (cambiar el % recalcula el
  monto; vacío = la cuarta dice que no hay anticipo); garantía obligatoria
  con tabla de amparos; retención en garantía (parágrafo tercero de la
  quinta). Obligaciones específicas: las 17 de la plantilla (que salta los
  números 3, 8 y 17; aquí van seguidas) + las de la solicitud y sus
  entregables. Domicilio por defecto "Arauca" (venía fijo en la plantilla).
  Plantilla actualizada (2026-10-20): el parágrafo tercero de la quinta dice
  "Se le hará retención en garantía del (X) de cada factura o cuenta de cobro
  de acta parcial… acta de liquidación del contrato".
- **Obligaciones de la plantilla en la solicitud** (2026-12-09, decisión del usuario): en "Obligaciones
  específicas" de la solicitud, una tabla de solo lectura con las que ya trae la plantilla del tipo elegido
  (`obligacionesPlantilla`, `lib/obligaciones-plantilla.ts`: mano de obra y obra = `OBLIGACIONES_ESPECIFICAS_*`,
  vehículo = `OBLIGACIONES_ESPECIFICAS_VEHICULO`, suministro = las del contratista, arrendamiento = las del
  arrendador, servicios = ninguna). Debajo, "Obligaciones adicionales" (las de la solicitud, como antes; la
  minuta las suma después de las de la plantilla). Si se cambia una lista en `lib/minuta-*`, la tabla cambia sola.
- **Minuta de mano de obra, plantilla GJ-F-003 versión 04** (2026-10-20):
  mismas 27 cláusulas que obra TC, así que usa el MISMO lib/editor/PDF
  (`lib/minuta-obra.ts`, `components/minuta-obra-{editor,pdf}.tsx`) con
  `variante: "mano_obra"` (la calcula `minutaObraPorDefecto` del tipo). Cambia:
  encabezado "CONTRATO DE MANO DE OBRA", primera ("proyecto cuyo objeto es"),
  cuarta, quinta, décima primera/cuarta, décima octava (puede decir "no se
  exigirá la constitución de garantías": `exigeGarantia`), vigésima tercera a
  sexta, cierre "se firma en…", firmas con el contratante primero y las listas
  `OBLIGACIONES_*_MANO_OBRA` (8 / 11 / 23). El anexo N° 1 se conserva aunque
  la plantilla no lo nombra. **Contratos viejos**: las minutas de mano de obra
  sin `variante` que ya están en revisión o aprobadas siguen con la plantilla
  anterior (`lib/minuta-mano-obra.ts`, `usaPlantillaManoObra04` /
  `esMinutaManoObra04`; `plantillaMinutaManoObra` elige el editor y la ruta del
  PDF elige el componente); las devueltas o sin enviar pasan a la nueva.
  Solicitud de mano de obra (migración `20261118000000`): pide lo mismo que
  obra (pago cada X días, retención en garantía y %) + "¿exige garantías?"
  (`datos_tipo.exige_garantia`), todo obligatorio.
  **Objeto en la primera cláusula** (2026-12-10, caso CJ-001-0003): en mano de obra
  "…al proyecto cuyo objeto es: “…”" lleva `objetoContrato` (por omisión el objeto de
  la solicitud, sin punto final); antes salía `obra` (el nombre del proyecto). `obra`
  sigue siendo el proyecto del pie de página y el de "proyecto denominado" en obra a
  todo costo.
- **Dato en edición resaltado en la vista previa** (2026-10-13): al entrar a
  un campo del editor, la vista previa se regenera con ese dato en amarillo y
  el visor abre en su página y altura. Cada campo lleva `data-foco` (clave del
  campo; en listas y tablas "clave:posición", p. ej.
  "obligacionesContratista:2", "items:0", "amparos:1"); el editor lo lee en
  `onFocus` (`focoDeEvento`) y `useVistaPreviaMinuta(id, m, foco)` lo manda a
  la ruta. Los PDF envuelven cada dato con `res("clave", …)` y las listas con
  `resaltado={r("clave")}` (`campoResaltable` / `renglonConFoco` en
  minuta-mano-obra-pdf). @react-pdf no dice en qué página queda un texto: el
  resaltado lleva delante una marca invisible ("~~~~~~", blanco, 1 pt) y
  `buscarMarcaEnPdf` (lib/minuta-pdf-foco.ts) la busca en el PDF ya generado
  (descomprime el contenido de cada página; en párrafos justificados la marca
  sale partida en `[<7e> -289 <7e> …] TJ`) y calcula la altura siguiendo
  q/Q/cm/Tm. La ruta lo devuelve en `X-Minuta-Pagina` / `X-Minuta-Altura` y el
  visor del navegador abre con `#page=N&view=Fit`, la página completa (la
  altura no se usa: con `view=FitH,Y` el visor se acercaba siempre igual).
  El fragmento tiene que
  ir en la URL nueva del blob; cambiar solo el `#` no mueve el visor). La
  descarga no manda foco. Si el dato sale varias veces, abre en la primera.
  `unirTexto` además aplana un `<Text>` con otros `<Text>` adentro: @react-pdf
  no dibuja texto anidado en tres niveles (negrilla con el dato resaltado
  dentro de un párrafo).
- **Las 6 plantillas están hechas**; qué editor sale según el tipo está en
  `components/minuta-segun-tipo.tsx` (lo usan Pre-aprobación y Aprobación de
  minutas); la rama final solo aplica a un tipo nuevo.
- **Pendiente**: la pantalla de minutas para las `aprobada` (Elaboración de
  contratos).


## Cláusulas editables y la minuta sigue a la solicitud (2026-12-09)

Pedidos de la usuaria (Jurídica). Sin migración.
- **Cláusulas** (`lib/minuta-clausulas.ts`, `components/minuta-clausulas-pdf.tsx`,
  `components/minuta-clausulas-editor.tsx`): en el editor de cualquier minuta (las 6 plantillas), la sección
  "Cláusulas" se abre con un clic y muestra TODAS las cláusulas con su texto; cada una se borra (se puede
  restaurar), se modifica (título y texto) o se añade otra en cualquier punto. Se guarda en
  `minuta_datos.clausulas` como AJUSTES sobre la plantilla (`cambios[id] = {borrada, titulo, texto}`,
  `nuevas[] = {id, despuesDe, titulo, texto}`; id = "c<número de la plantilla>"); lo que nadie tocó sale
  con el texto de siempre. El texto de la plantilla sigue en los PDF: cada cláusula va en
  `<Cl titulo="…">{(t) => …}</Cl>` dentro de `<ClausulasMinuta>`, y las tablas y listas en
  `<Fijo etiqueta="…">`. **Una cláusula nueva en una plantilla: envolverla igual** (si no, no sale en el
  editor). Numeración: mientras no se borre ni añada nada antes, cada cláusula conserva su título (algunas
  plantillas saltan números); desde el primer cambio, corrida (`ordenarClausulas`). Texto reescrito: un
  párrafo por línea, `{dato}` = el dato de la minuta tal como sale en el PDF (así sigue a la solicitud;
  `campoResaltable` marca cada dato con un fragmento de key "campo:<clave>"), `**negrita**`, y `[[…]]` =
  la tabla o lista de la cláusula (se edita en su sección; si se borra la línea, no sale). El editor pide
  los textos al servidor (`obtenerClausulasMinuta`: lee el árbol del PDF sin dibujarlo). Las "cláusulas
  adicionales" guardadas antes pasan a nuevas al final (`leerAjustesClausulas`). Otrosí y hoja del contrato
  general: sin cambios (el otrosí ya se redacta cláusula por cláusula).
- **La minuta sigue a la solicitud** (`lib/minuta-base.ts`; caso CJ-001-0002, combustible: la solicitud
  pasó de $18.000.000 a $8.000.000 y la minuta guardada seguía en 18). Al guardar o enviar la minuta se
  guarda también `minuta_datos.__base` = cómo la llenaba la solicitud en ese momento. Al abrirla, cada dato
  igual a esa base toma el valor de la solicitud de hoy (`seguirSolicitud`); lo que Jurídica cambió a mano
  se conserva y, si la solicitud también lo cambió, el editor lo avisa en ámbar (`cambiosSolicitud`). No
  siguen: fecha de firma y cláusulas. Minutas guardadas antes (sin base): lo guardado gana, como antes.
  `mezclar…` ignora `__base` y el historial no lo muestra.

## Minutas: escribir en las cláusulas, AIU e IVA, garantías y cambios sin guardar (2026-12-15)

Pedidos de la usuaria (casos CJ-001-0003 y CJ-001-0005). Sin migración: todo vive en `contratos.minuta_datos`.
- **Escribir directamente** (`components/editor-clausula.tsx`, `lib/clausula-html.ts`): en "Cláusulas", un clic en el
  texto y se escribe encima (contentEditable). Reemplaza el cuadro con `{valor}` y `**`; lo guardado sigue en ese
  formato. Los datos salen en azul con su valor y siguen a la minuta; doble clic = texto a mano. `htmlDeTexto` /
  `textoDeNodo` tienen que ir y volver iguales para todas las plantillas (`tests/clausula-html.test.ts`). Botón
  "Escribir en las cláusulas" arriba de cada minuta.
- **Los cambios se guardan al salir** (`useMinutaSinGuardar`, `guardarMinutaPendiente` en minuta-comun): antes, cerrar
  el contrato o pasar a la pestaña Solicitud desmontaba el editor y se perdían sin avisar. Ahora se guardan al cerrar,
  al cambiar de pestaña y antes de pre-aprobar, enviar o devolver. Un editor nuevo debe llamar el hook y su `guardar`
  devolver null o el mensaje del error.
- **Lo que dice la solicitud, a la vista**: un dato editado a mano muestra debajo "Según la solicitud o la plantilla: …
  Usar este" (`CampoMinuta inicial`). El aviso de "la solicitud cambió" solo sale hasta que se guarda la minuta.
- **AIU e IVA** (`lib/desglose-valor.ts`, minutas de obra y mano de obra): AIU (% de administración, imprevistos y
  utilidad, con IVA sobre la utilidad) o solo IVA. El valor TOTAL no cambia: el costo directo se saca hacia atrás y
  absorbe el redondeo. Sale en un parágrafo de la tercera y en el anexo. No toca actas, pagos ni el presupuesto.
- **Garantías en prestación de servicios**: la GJ-F-020 no trae la cláusula; con póliza o anticipo sale al final
  (VIGÉSIMA, id `garantias`) con la tabla de amparos. En mano de obra y alquiler, con anticipo la minuta siempre exige
  garantía, diga lo que diga la casilla. Arrendamiento sigue sin cláusula de garantías.

## Aprobación de contratos por Subgerencia `/contratos/aprobacion-minutas` (2026-10-13)

En el menú: **Pre aprobación de contratos** (`contratos.preaprobacion`, Jurídica)
y **Aprobación de contratos** (`contratos.aprobar_minutas`, Subgerencia). La
ruta y las claves siguen diciendo "minutas".

Subgerencia aprueba las minutas que arma Jurídica
(`20261111000000_aprobacion_minutas.sql`; decisiones del usuario: Jurídica la
envía, Subgerencia aprueba o devuelve, rol nuevo, actas solo con minuta
aprobada).

- **Estado aparte**: `contratos.minuta_estado` (null = Jurídica la arma |
  `en_revision` | `devuelta` | `aprobada`), con `minuta_enviada_at/por`,
  `minuta_resuelta_at/por` y `minuta_motivo`. `contratos.estado` no cambia
  (sigue `aprobada` = solicitud pre-aprobada).
- **Pre-aprobar = enviar** (decisión del usuario, 2026-10-14): el botón
  "Pre-aprobar y enviar a Subgerencia" (`preaprobarYEnviarMinuta` ->
  `preaprobar_y_enviar_minuta`, `20261111100000_preaprobar_y_enviar_minuta.sql`)
  pre-aprueba la solicitud y envía su minuta en UNA transacción (llama
  `resolver_solicitud_contrato` y `enviar_minuta_contrato`). Ya no hay paso
  intermedio "pre-aprobada sin enviar"; "Enviar otra vez a Subgerencia" queda
  solo para una minuta devuelta (o una pre-aprobada de antes que nunca se envió).
- **Enviar** (Jurídica, acción `aprobar_contratos`): `minutaParaEnviar` arma la minuta GUARDADA completa (lo
  calculado + lo editado, igual que la ve Jurídica) y `enviar_minuta_contrato`
  la guarda en `minuta_datos` y la pasa a `en_revision` en una transacción: lo
  que aprueba Subgerencia no cambia aunque después cambien el contratista o el
  proyecto. Lo que esté en pantalla sin guardar NO se envía (el diálogo lo avisa).
- **Estado en Pre aprobación** (`etapaContrato` en `lib/contratos.ts`, junta la
  solicitud y la minuta): Por revisar, Devuelta al director, Pre-aprobada sin
  enviar, En Subgerencia, Devuelta por Subgerencia, Aprobado, Rechazada. El
  filtro "Devueltas" trae las dos devueltas; "Por revisar" incluye las
  pre-aprobadas sin enviar (`listarSolicitudesPreaprobacion`, `grupo`). El
  detalle muestra la misma etiqueta.
- **Subgerencia ve la minuta solo en PDF** (`components/minuta-solo-pdf.tsx`,
  `obtenerMinutaParaRevision`), sin el editor de Jurídica.
- **Editar**: `guardar_minuta_contrato` se niega en `en_revision` y `aprobada`;
  los editores quedan en solo lectura (`minutaEditable` en `lib/contratos.ts`).
  Devuelta: Jurídica corrige y la envía otra vez (evento `minuta_reenviada`).
- **Resolver** (acción `aprobar_minutas`): `resolver_minuta_contrato(id,
  'aprobar' | 'devolver', motivo)`; bloquea la fila y exige `en_revision`.
  Devolver pide motivo. Subgerencia ve la minuta en solo lectura con su PDF (la
  ruta del PDF y `cargarBaseMinuta` aceptan las dos pestañas).
- **Número de contrato y actas**: el número CJ ahora se asigna al APROBAR LA
  MINUTA (año de `minuta_resuelta_at`), y `buscar_contratos_para_acta`,
  `buscar_contratistas_para_acta`, `crear_acta` y `editar_acta` exigen
  `minuta_estado = 'aprobada'`. Los 2 contratos que ya estaban aprobados con
  número (CJ-10 y CJ-14, este con un acta) quedaron con la minuta aprobada.
- **Avisos**: al enviar, a quienes tienen `aprobar_minutas` y ven el proyecto,
  menos los Administradores (`minuta_por_revisar` -> Aprobación de minutas).
  Al resolver, a quien la envió (`minuta_aprobada` / `minuta_devuelta` ->
  Pre-aprobación); al aprobar, también al director que la pidió
  (`contrato_aprobado` -> Contratos por grupos).
- **Permisos**: pestaña `contratos.aprobar_minutas` y acción `aprobar_minutas`,
  del rol de sistema **Subgerencia** (`subgerencia`). La pestaña también deja ver
  los contratos, los contratistas y sus documentos (RLS e
  `historial_entidad`), como la de Pre-aprobación.


## Anexos adicionales y documentos del tercero en los contratos (2026-12-02)

`20270101009000_anexos_contratos.sql` (reversa en `supabase/reversa/`), decisiones de la usuaria. Caso: Jurídica
devolvió CJ-001-0002 y CJ-001-0003 pidiendo cámara de comercio, consulta de Oficial de Cumplimiento y certificado
bancario, y no tenía dónde verlos ni el ingeniero dónde subirlos.
- **Anexos adicionales** (`contrato_anexos`, `components/anexos-contrato.tsx`, `lib/anexos-contrato.ts`): en TODOS
  los contratos (por grupos y generales), uno o más archivos que Jurídica pida aparte de los documentos del tipo,
  con descripción opcional; hasta 20, 10 MB, PDF, imagen, Excel o Word. En el formulario nuevo
  (`CampoAnexosContratoNuevos`, se suben después de crear; si alguno falla, el aviso lo dice y se agrega desde el
  detalle), al corregir y en el detalle (`AnexosContrato`, sube al momento). Agregan quien pide contratos
  (`solicitar_contratos`) o Jurídica (`aprobar_contratos`) si ven el proyecto, mientras el contrato no esté rechazado
  ni liquidado (`agregar_anexo_contrato`); quita solo quien lo subió y hasta que se apruebe la minuta
  (`eliminar_anexo_contrato`). Los ve quien ve los documentos del contrato (misma RLS que `contrato_documentos`).
  Archivo en el bucket `contratos`, carpeta `<contrato>/anexos/` (políticas `contratos_anexos_insert` /
  `_delete`; `contratos_archivos_delete` ya no toca esa carpeta; el bucket ahora acepta también WEBP, Excel y
  Word). Historial `anexo_agregado` / `anexo_eliminado`; Drive `Contratos/<CJ>/Anexos/`.
- **Documentos del contratista y su tercero** en el detalle de la solicitud (también en los generales, que antes no
  mostraban ninguno): los que pide su tipo de persona (Falta / No aplica), cualquier otro documento guardado que su
  tipo ya no pide, el RUT y los datos del tercero en Terceros (`tercero_de_contratista`, enlace firmado con la
  service role porque el bucket `terceros` solo lo lee A&F) y la certificación bancaria de sus cuentas (como antes,
  solo con `ver_datos_bancarios`).

## Contratos generales `/contratos/generales` (2026-10-15)

Pestaña `contratos.contratos` (`20261113000000_contratos_generales.sql`). Como
el "Contrato General" de Sinco: contrato sin ítems del presupuesto. Decisiones
del usuario: mismo camino que por grupos; solo valor global; el documento es la
hoja PDF (no minuta larga); actas generales después.
- **Misma tabla** `contratos` con `clase` ('grupo' | 'general'); columnas nuevas
  `referencia`, `retencion_garantia_pct`, `retencion_anticipo_pct`,
  `retencion_fic_pct`. La descripción del general va en `objeto` y NO necesita
  empezar por verbo (`contratos_objeto_check` lo exige solo a 'grupo').
  Plazo siempre por fechas; sin anticipo, obligaciones, entregables ni anexo.
- **Tipo y documentos** (`20261113100000_contratos_generales_tipo.sql`,
  decisión del usuario: "son solo un papelito con info y observaciones"): el
  tipo de un general es Servicios u Otro (`contratos.tipo` = 'servicios' |
  'otro'; con 'otro', `tipo_detalle` dice cuál) y NO lleva documentos.
  `nombreTipoContrato` lo muestra.
- **Guardar**: `crear_contrato_general` / `reenviar_contrato_general` (sobre
  `_guardar_contrato_general`): valida todo, notifica a Jurídica, historial
  (`p_documentos` se acepta y se ignora). TS: `validarContratoGeneral` en
  `lib/contratos.ts`; formulario `components/contrato-general-form.tsx` (mismo
  buscador de contratistas que por grupos); vista
  `components/contratos-generales-view.tsx`.
- **Flujo**: llega a Pre aprobación y a Aprobación de contratos marcado
  "· General". "Pre-aprobar y enviar" manda `{clase: "general"}` como minuta
  (`minutaParaEnviar`); la pestaña "Hoja en PDF" (`MinutaSegunTipo` ->
  `MinutaSoloPdf`) y la ruta del PDF arman la hoja desde la base
  (`lib/contrato-general-hoja.ts`, `components/contrato-general-pdf.tsx`):
  empresa, número (CJ al aprobarse), contratista, datos, descripción,
  observaciones y elaboró / pre-aprobó / aprobó con fecha y hora.
- Contratos por grupos solo lista 'grupo'; Actas por grupos solo busca 'grupo'
  (`buscar_*_para_acta`).
- **Descargar contrato** (decisión del usuario, 2026-11-10): Contratos por
  grupos y Contratos generales tienen columna "PDF" y botón en el detalle
  (`components/descargar-contrato.tsx`) SOLO cuando lo aprobaron todas las
  partes (`estado = 'aprobada'` y `minuta_estado = 'aprobada'`). Usa la ruta
  `/contratos/otrosi-pdf/contrato/[id]` (`contrato_para_ver_otrosi`, que exige
  lo mismo): la minuta firmada y congelada, o la hoja si es general.
- La campanita y Mis pendientes llevan a `/contratos/solicitar?ver=`: si el
  contrato es general, esa página redirige a `/contratos/generales?ver=`.
- **Pendiente**: la tabla `empresas` no tiene dirección ni teléfono (la hoja
  muestra razón social, NIT y la ciudad del proyecto).

## Otrosí `/contratos/otrosi` y `/contratos/aprobacion-otrosi` (2026-10-20)

`20261119000000_otrosis.sql`, plantilla "OTROSÍ" versión 04 (9/05/2025; su
código dice solo "GJ-F"). Decisiones del usuario:
- **Documento + prórroga y nuevo valor opcionales**
  (`20261123000000_otrosi_prorroga_y_valor.sql`): el otrosí NO cambia el
  anexo ni el texto del contrato; lo que cambie se escribe en la redacción de
  la cláusula nueva. Lo que sí aplica en el sistema, solo cuando el otrosí
  queda APROBADO (cuenta el último por número):
  - **Bajar cantidades** (20261228100000_otrosi_bajar_cantidades.sql): columna
    "Bajar" junto a "Aumentar" en cada actividad del contrato; hasta lo que falta
    por cobrar en actas no rechazadas; total negativo (baja el valor). Al
    aprobarse suma en `contrato_anexo_items.cantidad_reducida` (la fila del
    contrato firmado no cambia) y la cantidad que vale es cantidad −
    cantidad_reducida en: actas (`_guardar_acta`, `contrato_para_acta`,
    `detalle_acta`), lo contratado del ítem (`_contratado_item`,
    `items_presupuesto_para_contrato`, `actividades_para_otrosi`). Una función
    nueva que lea la cantidad de una actividad del contrato debe restar
    `cantidad_reducida`.
  - **Prórroga**: check "¿Se va a extender la fecha?" con la nueva fecha
    (`otrosis.nueva_fecha_fin`). `_fecha_fin_contrato` devuelve la del último
    otrosí aprobado con prórroga (o la inicial, `_fecha_fin_inicial_contrato`):
    actas (vencido), aviso de vencido, contratos abiertos para otrosí y el
    detalle usan la fecha extendida. `_validar_prorroga_otrosi`: posterior al
    fin vigente y a hoy.
  - **Nuevo valor**: check "¿Cambia el valor total?" con el valor
    (`otrosis.nuevo_valor`). `_valor_contrato(contrato, hasta)` = el del
    último otrosí aprobado que lo cambió (o `contratos.valor`, que no se
    toca). Es el tope de las actas (`contrato_para_acta` devuelve `valor`
    vigente y `valor_inicial`; `_guardar_acta`) y lo que muestran
    `detalle_acta` (el vigente cuando se hizo o editó el acta: las actas
    viejas no cambian), `listar_actas_aprobacion`,
    `buscar_contratos_para_acta` y `contratos_para_otrosi`. El anticipo sigue
    sobre el valor INICIAL (`InfoContratoActa.valorInicial`). Valor global con
    valor cambiado: el % de avance es sobre el vigente y lo cobrado cuenta
    como bruto / valor vigente. Valores unitarios: cada actividad sigue
    limitada a su cantidad del anexo; para cobrar más van actividades
    (abajo).
    `_validar_valor_otrosi`: distinto del vigente y no menor que lo cobrado
    en actas no rechazadas. Control de proyecto ("contratado" y lista de
    contratos) usa el valor vigente desde `20261125000000_control_proyecto_valor_vigente.sql`.
  Las dos se revisan al crear, reenviar, enviar a Subgerencia y aprobar.
  - **Actividades** (`20261124000000_tope_mano_obra_y_actividades_otrosi.sql`,
    solo contratos por valores unitarios): `otrosis.actividades` = adiciones
    de cantidad a actividades del contrato (a su valor pactado) y actividades
    nuevas del presupuesto vigente que el contrato no tenga (precio con el
    mismo tope del tipo de contrato). Cantidad hasta lo disponible en el
    presupuesto. Con actividades el valor sube solo: `nuevo_valor` = vigente
    + lo que suman (lo pone la base; al enviar y aprobar se exige que siga
    cuadrando: si otro otrosí cambió el valor, hay que devolverlo y
    reenviarlo). Al aprobar se agregan como filas nuevas de
    `contrato_anexo_items` con `otrosi_id` y actividad "... (Otrosí N° n)" /
    "... (adición Otrosí N° n)": el anexo del contrato firmado no cambia (el
    detalle del contrato filtra `otrosi_id`), las actas las cobran con su
    propio tope y `_contratado_item` las cuenta. `detalle_acta` muestra las de
    un otrosí solo en actas hechas o editadas después de aprobarlo. Funciones:
    `actividades_para_otrosi` (formulario), `_normalizar_actividades_otrosi`,
    `_valor_con_actividades_otrosi`, `_revisar_valor_y_actividades_otrosi`.
    En TS: `leerActividadesOtrosi` (`lib/otrosi.ts`).
- **No hay otrosí si el plazo vigente ya pasó** (`_fecha_fin_contrato` < hoy
  Colombia; sin fecha fin, p. ej. duración sin inicio, no vence). Se revisa al
  crear, reenviar, enviar a Subgerencia y aprobar
  (`_exigir_contrato_para_otrosi`, que además exige contrato aprobado con
  minuta aprobada y sin liquidar, y bloquea la fila del contrato).
- **Flujo**: el ingeniero lo pide (`por_revisar`) -> Jurídica lo arma y lo
  envía a Subgerencia (`en_revision`), o lo devuelve al ingeniero (`devuelta`,
  lo corrige y reenvía) o lo rechaza (`rechazada`) -> Subgerencia lo aprueba
  (`aprobada`, recibe su número: Otrosí N° max+1 de ese contrato, en el orden
  en que se aprueban) o se lo devuelve a Jurídica (`devuelta_subgerencia`).
  Acciones de siempre: pedir = `solicitar_contratos`, Jurídica =
  `aprobar_contratos`, Subgerencia = `aprobar_minutas`.
- **Tabla** `otrosis` (contrato, proyecto, número, estado, `modificaciones`
  jsonb [{clausula, redaccion}] 1-20, justificación, motivo de la última
  devolución, `minuta_datos`, quién/cuándo). Todo por funciones SECURITY
  DEFINER (`contratos_para_otrosi`, `crear_otrosi`, `reenviar_otrosi`,
  `guardar_minuta_otrosi`, `resolver_otrosi`, `listar_otrosis`,
  `detalle_otrosi`, `historial_otrosi`): el ingeniero puede no tener las
  pestañas que dejan leer `contratos`. Al reenviar se quitan las cláusulas del
  documento guardado por Jurídica (salen otra vez de lo corregido).
- **Pantallas**: Solicitud de otrosí (`contratos.solicitar_otrosi`,
  `components/solicitud-otrosi-view.tsx`): lista con su estado y "Solicitar
  otrosí": contratista (los que tienen contratos abiertos en los proyectos que
  ve) -> contrato abierto -> cláusulas (cuál y cómo queda) y justificación.
  Aprobación de otrosí (`contratos.aprobar_otrosi`,
  `components/aprobacion-otrosi-view.tsx`): tabla como Aprobación de contratos
  y diálogo (`components/detalle-otrosi.tsx`) con la pestaña Solicitud y la
  pestaña Otrosí (editor + vista previa, `components/otrosi-editor.tsx`;
  Subgerencia lo ve en solo lectura). El ingeniero ve el PDF cuando se aprueba.
- **Documento**: `lib/otrosi.ts` (`minutaOtrosiPorDefecto`: empresa del
  proyecto y contratista del directorio, pero lo que ya estaba en la minuta
  aprobada del contrato gana; ciudad del proyecto; fecha de hoy) y
  `components/otrosi-pdf.tsx`. Una cláusula por modificación ("Modificar la
  cláusula X, la cual quedará así:" + redacción), luego cláusulas no
  modificadas y perfeccionamiento, numeradas seguidas (la plantilla saltaba de
  SEGUNDA a SEXTO). PDF: `POST /contratos/otrosi-pdf/[id]` (ruta de las dos
  pestañas); lo de pantalla solo cuenta en `por_revisar` /
  `devuelta_subgerencia`, después siempre sale lo guardado.
  `useVistaPreviaMinuta` / `generarPdfMinuta` / `descargarPdfMinuta` aceptan
  `ruta` para esto.
- **Avisos** (`notificaciones`, entidad `otrosi`): por revisar -> Legal y Líder
  Legal; por aprobar -> Subgerencia; devuelto / rechazado / aprobado -> quien
  lo pidió; devuelto por Subgerencia y aprobado -> quien lo envió desde
  Jurídica. Historial con entidad `otrosi`.
- **Permisos**: la migración da `tab.contratos.solicitar_otrosi` a los roles
  con `tab.contratos.solicitar` y `tab.contratos.aprobar_otrosi` a los que
  tienen Pre aprobación o Aprobación de contratos.
- Probada en un Postgres local con las funciones reales de permisos (flujo
  completo, vencido, liquidado, numeración); las escrituras por el MCP de
  Supabase se cortan a los 60 s.
- **Ver contrato** (`20261120000000_ver_contrato_otrosi.sql`, pedido del
  usuario): botón "Ver" en la tabla de contratos abiertos y "Ver contrato" al
  corregir y en el detalle del otrosí (`components/ver-contrato-otrosi.tsx`).
  Muestra la minuta GUARDADA del contrato aprobado (o la hoja del general) por
  `POST /contratos/otrosi-pdf/contrato/[id]` con `contrato_para_ver_otrosi`
  (pestaña de otrosí + ve el proyecto + minuta aprobada). El PDF por tipo de
  contrato vive en `lib/pdf-minuta-contrato.tsx` (`pdfMinutaContrato`), que usa
  también la ruta de Pre-aprobación. Contratos aprobados sin minuta guardada
  (CJ-14) dicen que no la tienen.
- **Rastro en el contrato** (`20261121000000_otrosis_en_contrato.sql`, pedido
  del usuario): el detalle de cualquier contrato aprobado (Contratos por
  grupos, generales, Pre-aprobación, Aprobación de contratos, Control del
  proyecto) y la ficha del contrato en Actas por grupos muestran sus otrosí
  (aprobados con su número y los que están en trámite) con "Ver" para abrir el
  PDF (`components/otrosis-del-contrato.tsx`, `otrosis_de_contrato`). Las
  listas de contratos tienen la columna "Otrosí" con los aprobados (columna
  calculada `otrosis_aprobados(contratos)` en `SELECT_FILA_CONTRATO`: **la
  migración tiene que estar antes que el código**, si no las listas fallan).
  `_puede_ver_otrosis` (solo lectura) incluye ahora las pestañas que ven
  contratos (`PESTANAS_VER_OTROSI` en TS) y esas pestañas tienen
  `/contratos/otrosi-pdf` en sus rutas.
- **Historial del contrato con sus otrosí**
  (`20261122000000_historial_otrosis_en_contrato.sql`, pedido del usuario):
  `historial_otrosis_de_contrato` devuelve los eventos de los otrosí del
  contrato con prefijo `otrosi_` (creado, devuelto, enviado a Subgerencia,
  aprobado...) y en `datos` el número del otrosí y sus cláusulas;
  `obtenerHistorial("contrato")` los junta por fecha con los del contrato (si
  esa parte falla, sale el historial del contrato solo). `historial_entidad`
  no se tocó.

## Pólizas `/contratos/polizas` y `/contratos/aprobacion-polizas` (2026-10-21)

`20261126000000_polizas.sql`. Decisiones del usuario: todos los contratos
aprobados piden póliza; solo el archivo (sin número ni vigencia); sin póliza
aprobada no hay actas; los contratos ya aprobados quedan pendientes y se avisa.
- **Estado aparte** `contratos.poliza_estado` (null | `pendiente` | `recibida`
  | `aprobada`); `estado` y `minuta_estado` no cambian. El disparador
  `trg_poliza_al_aprobar_minuta` (BEFORE UPDATE OF minuta_estado) lo pone en
  `pendiente` cuando Subgerencia aprueba la minuta (no liquidados);
  `trg_avisar_poliza_pendiente` (AFTER UPDATE, de null a pendiente) avisa al
  director que pidió el contrato (`poliza_pendiente` -> Pólizas).
- **Tabla** `contrato_polizas` (una fila por subida: ruta, archivo, estado
  `por_revisar` | `aprobada` | `devuelta`, motivo, quién/cuándo; una sola por
  revisar por contrato). Bucket privado `polizas` (PDF/JPG/PNG, 10 MB), ruta
  `<contrato_id>/<marca>.<ext>`: el navegador sube y luego `subir_poliza`
  registra (revisa archivo, ruta y estado; contrato -> `recibida`; avisa a
  Jurídica `poliza_por_revisar`); si falla se borra el archivo (la política
  solo deja borrar archivos que no son póliza: `_ruta_poliza_registrada`).
  Ver = enlace firmado (`enlacePoliza`) con la RLS de la tabla.
- **Jurídica** (`resolver_poliza`, pestaña `contratos.aprobar_polizas` +
  acción `aprobar_contratos`): aprobar (contrato -> `aprobada`) o devolver con
  motivo (-> `pendiente`, se sube otra). Avisa a quien la subió y al director.
  Historial del contrato: `poliza_subida`, `poliza_aprobada`, `poliza_devuelta`.
- **Pantallas**: Pólizas (`components/polizas-view.tsx`: buscar contratista o
  contrato como en Actas, incluidos los generales; estado, subir, pólizas
  subidas y "Ver contrato") y Aprobación de pólizas
  (`components/aprobacion-polizas-view.tsx`: tabla por estado y diálogo con
  pestañas Póliza, Contrato (PDF, ruta de otrosí) y Contrato y contratista).
  Funciones: `buscar_contratistas_para_poliza`, `buscar_contratos_para_poliza`,
  `polizas_de_contrato`, `listar_polizas_aprobacion`, `detalle_poliza`.
- **Actas**: `contrato_para_acta` devuelve `poliza_estado` y `_guardar_acta`
  se niega sin póliza aprobada; en TS `tiposPermitidos` /
  `motivoSinActasPorPoliza` (`lib/polizas.ts`).
- Las listas y el detalle de contratos muestran el estado de la póliza
  (`components/badge-poliza.tsx`, `poliza_estado` en `SELECT_FILA_CONTRATO`).
- **Permisos**: la migración da `tab.contratos.polizas` a los roles con
  Contratos por grupos o Actas por grupos, y `tab.contratos.aprobar_polizas` a
  los que tienen Pre aprobación. Las dos pestañas entran en
  `_puede_ver_otrosis` / `PESTANAS_VER_OTROSI` (ver el PDF del contrato).
- Probada en el Postgres local (flujo completo, devolución, bloqueo de actas,
  backfill dos veces).
- **Póliza según la solicitud** (`20261208000000_poliza_segun_solicitud.sql`,
  decisión del usuario 2026-10-22; cambia "todos piden póliza"): Obra y Mano de
  obra SIEMPRE piden póliza (el "¿exige garantías?" de mano de obra solo cambia
  la minuta). Los demás tipos y los contratos generales tienen la casilla
  "Requiere póliza" en la solicitud (`contratos.requiere_poliza`, por omisión
  true; la fijan crear/reenviar con `_fijar_requiere_poliza`; en TS
  `polizaObligatoria`). Sin póliza, al aprobar la minuta queda
  `poliza_estado = 'no_aplica'`: `_guardar_acta` deja hacer actas, no sale en
  Pólizas y `subir_poliza` lo rechaza. El detalle muestra "Requiere póliza".
  **La migración va antes que el código** (el detalle lee `requiere_poliza`).
  CJ-10-2026 (alquiler) y CJ-1-2026 (arrendamiento), ya aprobados, pasaron a "no
  aplica" (`20261209100000`, decisión del usuario; la póliza subida del CJ-1 quedó
  devuelta con el motivo, evento `poliza_no_aplica`).
- **Acta de aprobación** (`20261127000000_acta_poliza.sql`, plantilla GJ-F-013
  versión 03 de Jurídica): en Aprobación de pólizas la pestaña "Póliza y acta"
  muestra lado a lado la póliza y el acta (`components/acta-poliza-editor.tsx`:
  Llenar / Vista previa, Guardar, PDF). Se llena sola (`actaPolizaPorDefecto`,
  `lib/acta-poliza.ts`, con `datos_acta_poliza`): número y objeto del contrato,
  empresa, contratista, supervisor = director que pidió el contrato y su correo
  (de `auth.users`), amparos de la minuta del contrato (valor = % × valor
  vigente), fecha de hoy y quien aprueba; aseguradora y certificado de pago se
  escriben. Cada dato marca su origen y se edita. Guardar =
  `guardar_acta_poliza` (`contrato_polizas.acta_datos`, solo por revisar);
  aprobar manda el acta de pantalla (`resolver_poliza(..., p_acta)`, que exige
  aseguradora y un amparo con `_validar_acta_poliza`) y queda fija. PDF:
  `POST /contratos/poliza-acta/[id]` (`components/acta-poliza-pdf.tsx`; los
  huecos de "pegar amparos / soporte de pago" son una tabla y un texto; página
  de control de cambios fija; "BORRADOR" sin aprobar). El ingeniero ve el acta
  de las aprobadas en Pólizas ("Acta").

## Pólizas sin PDF, documentos del contrato y copia firmada (2026-11-12)

Decisiones del usuario. Migraciones `20270101001700`, `20270101001800`,
`20270101001900`, `20270101002000` (todas aplicadas; van ANTES del código:
`SELECT_FILA_CONTRATO` lee `firmado_*`).
- **Póliza sin acta en PDF** (1700): Jurídica llena los mismos datos del acta
  GJ-F-013 (aseguradora al aprobar, amparos, certificado...) y quedan guardados
  con la póliza (`contrato_polizas.acta_datos`); ya no se genera ni congela el
  PDF ni se firma (se quitó `trg_firmar_poliza_aprobada`; `ActaPolizaEditor` es
  solo el formulario). El ingeniero ve los datos con "Datos" (`DatosPoliza`).
  Antes de que Jurídica la revise, el ingeniero puede cambiar el archivo
  (`reemplazar_poliza`, evento `poliza_reemplazada`). La ruta
  `/contratos/poliza-acta/[id]` quedó sin uso desde las pantallas.
- **Documentos del contrato**: el detalle de un contrato aprobado (doble clic,
  `components/documentos-del-contrato.tsx`, después del anexo) agrupa copia
  firmada, póliza (ver y datos) y otrosí (PDF y su copia firmada). Las actas NO
  (decisión del usuario: se quedan en su módulo). La 1800 (actas visibles con
  las pestañas de contratos) se aplicó y la deshizo `20270101002000`: la
  lectura de actas quedó como antes.
- **Copia firmada por el contratista** (1900): `contratos.firmado_*` y
  `otrosis.firmado_*`, archivo en el bucket `contratos` carpeta
  `<contrato>/firmado/`. Se sube con la pestaña Pólizas (o Administrador):
  columna "Firmado" en las listas de contratos (`columnaFirmado`) y botones en
  el detalle (`components/copia-firmada.tsx`, `subir_contrato_firmado` /
  `subir_otrosi_firmado`; reemplazar = subir otra). Sin la del contrato no hay
  actas (`_guardar_acta`; también los contratos de antes) y es pendiente del
  ingeniero que lo pidió (`mi_contrato_por_firmar`). La del otrosí no bloquea
  nada, solo es pendiente (`mi_otrosi_por_firmar`). `_puede_ver_firmado` y
  `_ruta_firmado_registrada` las usan políticas de Storage: tienen EXECUTE para
  authenticated.
- **Plantilla de presupuesto** (Paquete J, sin migración): columna Unidad (hoja
  Presupuesto) y unidad (hoja APU) con lista desplegable (`UNIDADES_PLANTILLA`
  en `lib/unidades.ts`, hoja oculta "Listas"; `listas` en
  `exportarPlantillaExcel`). Otro valor se acepta con aviso.

## Firmas electrónicas, fase 1 (2026-10-21, `20261129000000_firmas.sql`)

Decisiones: cada usuario registra su firma (dibujada o foto con el fondo
limpio); al aprobar se estampa firma + nombre + cargo + fecha y hora; el PDF
aprobado se congela con SHA-256; el contratista firma en papel (copia
escaneada). Empieza con el acta de póliza y las actas de obra; luego minutas y
otrosí.

- **Mi firma** (menú del nombre en la barra de arriba, `components/mi-firma-dialog.tsx`):
  Dibujar (canvas con puntero/dedo/lápiz, curvas por puntos medios, presión
  del lápiz) o Subir foto (Otsu sobre la luminancia + punto medio del rango
  vacío, tinta azul oscuro y fondo transparente, control "menos/más tinta").
  Se recorta al trazo y se escala a 600×240 máx. (`lib/firmas.ts`, funciones
  puras con tests). PNG en data URL en `firmas_usuario` (≤ 300.000 caracteres,
  una por usuario; solo la lee su dueño; `guardar_mi_firma` / `borrar_mi_firma`).
- **Al aprobar** la base copia la firma en `documento_firmas` (nombre, cargo =
  nombre del rol, imagen, fecha y hora, código de 12 caracteres): cambiar la
  firma después no cambia documentos firmados. Disparadores:
  `trg_firmar_acta_aprobada` (acta → "elaboró" = quien la creó, "aprobó" =
  quien aprobó el pago en A&F; NO exige firma: sin ella sale solo el nombre,
  para no trabar pagos) y `trg_firmar_poliza_aprobada` ("jurídica"; SÍ exige
  firma: sin ella `resolver_poliza` falla con el mensaje de dónde registrarla).
- **PDF congelado** (`lib/documentos-firmados.tsx`, solo servidor): un
  documento aprobado CON firmas se congela la primera vez que se genera: se
  sube a `documentos_firmados/<entidad>/<id>.pdf` (bucket privado, solo
  service role) y se registra en `documentos_firmados` (sha256). Después sale
  siempre ese archivo (se revisa la huella al leerlo). El contenido lo arma la
  base con la sesión del usuario; la service role solo guarda/lee. La póliza
  se congela justo al aprobarse (`after()` en `resolverPoliza`); el acta, la
  primera vez que alguien con acceso abre su PDF (A&F aprueba el pago pero
  puede no ver actas). Actas aprobadas antes de esta fase no tienen firmas y
  no se congelan. Sin `SUPABASE_SERVICE_ROLE_KEY` sale el PDF sin congelar.
  Las rutas mandan `X-Documento-Sha256`.
- **Verificar documento** (menú del nombre): subir el PDF (SHA-256 en el
  navegador contra `documentos_firmados`) o escribir el código impreso bajo la
  firma (`verificar_documento`; dice qué documento es y quién firmó, no su
  contenido).
- **Contratista**: acta aprobada → "Copia firmada por el contratista" en el
  detalle del acta (quien elabora actas): soporte tipo `firmada_contratista`
  (`subir_acta_firmada_contratista`; una por acta, reemplaza la anterior;
  evento `firmada_contratista` en el historial). No se ofrece al elaborar.
- **Órdenes de compra** (`20261130100000_firmas_ordenes_compra.sql`): al
  aprobar una OC se copian las firmas de quien la elaboró (`created_by`) y quien
  la aprobó (`trg_firmar_oc_aprobada`; no exige firma). Desaprobar y volver a
  aprobar renueva fecha y código: el PDF congelado lleva el código de la firma
  de quien aprobó en su ruta (`<entidad>/<id>-<código>.pdf`), así que se congela
  otra vez y el registro se reemplaza (la huella vieja ya no verifica). La
  migración firma las OC y actas aprobadas después de que quien aprobó registró
  su firma. "Registra tu firma" también para Comprar y Aprobar OC.
- **Mis pendientes** (`20261130000000_pendientes_firma_y_polizas.sql`, recrea
  `_pendientes_de` de main): `mi_firma` le sale a quien elabora o aprueba
  documentos (elaborar_actas, aprobar_pagos, aprobar_contratos,
  aprobar_minutas, solicitar_contratos) y no tiene firma; su url `#mi-firma`
  abre el diálogo de la barra (eventos `EVENTO_ABRIR_MI_FIRMA` /
  `EVENTO_FIRMA_GUARDADA` en `lib/firmas.ts`: guardar quita el pendiente y
  recuenta el número del menú). También `mi_poliza_por_subir` (director, póliza
  pendiente o devuelta) y `poliza_por_revisar` (Jurídica con la pestaña).
  OJO: quien vuelva a recrear `_pendientes_de` debe conservar estos bloques.
- **Representantes legales** (`20261201000000_representantes_legales.sql`,
  decisiones del usuario 2026-10-21): `empresa_representantes` (un principal y
  un suplente activos por empresa; documento, expedición, `perfil_id` si usa la
  app, `imagen_firma` si no). Los DATOS se registran en Admin › Empresas
  (botón "Representantes", `components/representantes-empresa-dialog.tsx`,
  `guardar_representantes_empresa`, solo Administrador): mismo documento =
  corregir datos y conservar la firma; otro documento = el anterior queda
  inactivo y entra el nuevo (o vuelve uno anterior con ese documento, con su
  firma; el intercambio principal <-> suplente también conserva las firmas).
  La FIRMA se adjunta ahí mismo ("Adjuntar firma" debajo de cada empresa) o,
  para Subgerencia (acción `aprobar_minutas`), con el botón «Adjuntar firma de
  RL» de Aprobación de contratos (diálogo con
  `components/representantes-legales-view.tsx`; `FirmaRepresentanteDialog` lo
  usan los dos; `guardar_firma_representante` = aprobar_minutas o
  Administrador; dibujada o subida con el editor de Mi firma, y el usuario si
  usa la app). No hay pestaña aparte.
  Sin políticas: todo por funciones (`listar_representantes_legales`,
  `representantes_de_contrato` sin la imagen). La minuta trae al principal (`DatosExtraMinuta.empresaRepresentante`
  en `cargarBaseMinuta`) y Jurídica lo cambia por un suplente con
  `SelectorRepresentante` (en los 6 editores). Al aprobar la minuta,
  `trg_firmar_representante_contrato` copia la firma del representante CUYA
  CÉDULA ESTÁ EN LA MINUTA (`_representante_que_firma`; arrendamiento usa
  `arrendatarioCedula`): primero su Mi firma, si no la subida. Empresa sin
  representantes = se aprueba sin firma; con representantes y otra cédula, o
  sin firma = no deja aprobar (Aprobación de contratos lo avisa antes con
  `representante_que_firma`). Los 6 PDF de minuta la dibujan sobre la línea del
  contratante (`components/linea-firma-pdf.tsx`, posición absoluta: no mueve el
  texto) y el contrato aprobado se congela (`pdfContratoFirmado`, en la ruta de
  Pre-aprobación y la de ver contrato desde otrosí). `_puede_ver_contrato_rl` =
  la regla de `contratos_select` (en producción no existe `puede_ver_contrato`).
  El acta de liquidación ya firmaba (mismo disparador y PDF que las demás
  actas; si sale aprobada sola por neto $ 0, "Aprobó" es quien la creó).
  **Otrosí** (20261228200000_firmas_otrosi.sql): al aprobarlo Subgerencia se
  copia la firma del representante de la cédula del documento del otrosí
  (`_representante_que_firma_otrosi`, misma regla que el contrato; disparador
  `trg_firmar_representante_otrosi`), se dibuja sobre "EL CONTRATANTE" y el
  PDF aprobado se congela (`pdfOtrosiFirmado`, entidad 'otrosi'). El documento
  toma por omisión al representante principal de la empresa si la minuta del
  contrato no trae uno, y el editor del otrosí tiene `SelectorRepresentante`.
- PDF: `components/firma-pdf.tsx` (bloque de firma con leyenda "Firmado
  electrónicamente el … · Código …"); `acta-pdf.tsx` y `acta-poliza-pdf.tsx`
  la usan. Probada en Postgres local (guardar, reemplazar, aprobar sin/con
  firma, verificar por código y huella, copia del contratista, correr dos veces).

## Requisiciones administrativas de Compras `/ayf/requisiciones-administrativas` (2026-11-06)

`20261231900000_requisiciones_administrativas.sql` (decisiones del usuario). Pedidos
de insumos que compra Compras sin presupuesto: cualquiera las hace (A&F ›
Administrativo, `PESTANAS_PARA_TODOS`), con el formulario de las técnicas (fecha
requerida, insumos del maestro o solicitud de insumo nuevo, urgente,
observaciones) y eligiendo **FUNCIONAMIENTO o uno de sus proyectos con
presupuesto** (`proyectos_requisicion_administrativa`). (Desde el Paquete A las aprueba Subgerencia: ver esa sección.) Antes nadie las aprobaba: nacían
aprobadas (`requisiciones.administrativa`) y van a Requisiciones por comprar
(etiqueta "Admin."); `resolver_requisicion` / `desaprobar_requisicion` las
rechazan. Quien la hizo la cancela mientras no haya OC vigente.
- **FUNCIONAMIENTO**: `proyectos.funcionamiento`, código 000, número 0, Conyca
  Soluciones SAS. Compras y Almacén (acciones `comprar` / `gestionar_almacen`) lo
  ven sin asignárselo (`proyectos_visibles`, `usuario_puede_ver_proyecto`).
- **Ítem oculto**: `pedidos_insumos` exige un ítem, así que cada presupuesto tiene
  uno "000" con `version_id` NULL (`_item_requisicion_administrativa`, se crea al
  primer uso): no sale en la tabla del presupuesto ni se copia a versiones nuevas,
  no tiene cupo y en Control del proyecto lo comprado sale "sin ítem". Un
  proyecto sin presupuesto no puede recibirlas.
- Avisa a quien tiene `comprar` y ve el proyecto (`requisicion_administrativa`).
  Sus compras entran al precio dinámico como cualquier OC aprobada.

- **Insumos nuevos dentro de la requisición** (`20270101005000`, 2026-11-20, decisión del usuario): en el
  formulario, "No está: agregar insumo nuevo" pone el insumo como una línea más (nombre, unidad, cantidad).
  Con insumos nuevos la requisición se guarda EN ESPERA (`requisiciones_admin_espera` + `_nuevos`, solo por
  funciones: `crear_requisicion_administrativa_en_espera`, que crea una solicitud de insumo por cada uno con
  origen `requisicion_administrativa`). `trg_requisicion_espera_sigue_solicitud` sigue cada solicitud: al
  aprobarse guarda el insumo creado y, si no falta ninguno, `_enviar_requisicion_espera` crea la requisición de
  siempre a nombre de quien la pidió (`app.requisicion_por`, que leen `_crear_requisicion_administrativa` y
  `_evento_requisicion`) y pasa a Subgerencia; el número RQ se da ahí (fecha requerida pasada = hoy). Rechazado:
  aviso con el motivo; en Mis requisiciones se cambia por uno del maestro o se quita
  (`resolver_insumo_rechazado_espera`). Si no se puede crear al final queda en "error" (reintentar o cancelar).
  Avisos `requisicion_espera_enviada`, `insumo_requisicion_rechazado`, `requisicion_espera_error` (también por
  correo); los de siempre de insumo aprobado/rechazado no salen para estas solicitudes.

- **Lo aprobado sale de una vez** (`20270101008100`, 2026-11-28, decisión del usuario; cambia lo de arriba y el
  "en espera" de las extraordinarias): cada vez que se aprueba un insumo nuevo (o se cambia un rechazado por uno del
  maestro), `_enviar_requisicion_espera` crea una requisición con lo que falta por enviar (las líneas del maestro la
  primera vez y los nuevos aprobados sin enviar) y la manda a Subgerencia (o a Gerencia, extraordinaria); lo pendiente
  o rechazado sigue en espera y la espera queda `enviada` cuando ya no queda nada. Automático aunque, si se aprueban de
  a uno, salgan varias requisiciones pequeñas. `requisiciones_admin_espera_nuevos.enviado_at` / `requisicion_id`;
  `requisiciones_admin_espera.lineas` = lo del maestro que falta, `lineas_enviadas` = lo que salió, `requisicion_id` =
  la primera. La tarjeta de la espera dice "Salió en RQ-…" por insumo y "Cancelar lo que falta" (lo que ya salió
  sigue). Caso: la de Ricardo del 22/11 (11 de 14 aprobados) no salía en Requisiciones.
- **Una requisición por solicitud** (`20270101009700`, 2026-12-03, pedido de la usuaria; cambia lo de arriba): al aprobar de
  seguido, cada insumo salía en su propia requisición (43 en 6 minutos). Ahora `_enviar_requisicion_espera` SUMA lo aprobado a
  la requisición de esa misma espera mientras siga por aprobar (`_requisicion_abierta_de_espera`, `_sumar_a_requisicion`;
  hasta 50 insumos; si es dotación, solo mientras SST no la haya revisado). Si ya la resolvieron, sale otra, que recibe lo
  siguiente. A quien aprueba no le llega otro aviso ni correo: el que no ha leído se actualiza con el total
  (`_contar_en_avisos_requisicion`). Vale para administrativas y extraordinarias.
- **Corregir una administrativa rechazada** (`20270101008200`, 2026-11-28, decisión del usuario): quien la hizo
  también la modifica si Subgerencia la RECHAZÓ (todas sus líneas rechazadas o canceladas): botón "Corregir y
  reenviar" del detalle; el formulario llega con los insumos rechazados y el motivo. Al guardar, las líneas vuelven a
  pendiente (sin quién/cuándo/motivo; el rechazo queda en el historial), la requisición vuelve a por aprobar con el
  MISMO número y Subgerencia recibe "Requisición administrativa corregida por aprobar"; se puede reenviar sin cambios.
  El evento `modificada` lleva `reenviada`. `modificarRequisicionAdministrativa` devuelve `ResultadoAccion` (antes
  lanzaba y en producción no se veía el motivo). Caso: RQ-001-0023.
- **Dotación SST** (`20270101009500_dotacion_sst.sql`, reversa en `supabase/reversa/`, pedido de la usuaria 2026-12-03):
  casilla "Es dotación SST" en el formulario. Con ella la requisición pasa SÍ O SÍ por SST antes de Subgerencia:
  `requisiciones.dotacion_sst` y `sst_estado` (`por_revisar` | `devuelta` | `aprobada`; null = no es dotación). El estado
  de la requisición sigue `pendiente` mientras la tiene SST, así que modificar y cancelar funcionan igual. Rol nuevo **SST**
  (`sst`), pestaña `ayf.revisar_dotacion_sst` (`/ayf/revision-dotacion-sst`, `listar_dotacion_sst`) y acción
  `revisar_dotacion_sst`: `revisar_dotacion_sst(id, enviar, observaciones)` la envía a Subgerencia (observaciones
  opcionales) o la devuelve a quien la pidió (obligatorias), que la corrige y vuelve a SST con el mismo número. Cualquier
  cambio posterior, también corregir un rechazo de Subgerencia, vuelve a pasar por SST. Subgerencia no la ve ni la puede
  resolver antes (`_resolver_requisicion_sin_proyecto`). Con insumos nuevos, la marca viaja en la espera y pasa por SST al
  salir. Quitar la casilla la manda directo a Subgerencia (queda en el historial). SST ve FUNCIONAMIENTO sin asignárselo y,
  de los demás, los proyectos asignados. Avisos `dotacion_sst_por_revisar` / `dotacion_sst_devuelta` (también por correo);
  Mis pendientes `dotacion_sst_por_revisar` y `mi_dotacion_sst_devuelta`. `sst_revisado_por` va sin llave foránea. Las
  funciones de crear y modificar reciben `p_dotacion_sst` (opcional). Si nadie tiene el rol SST, solo el Administrador puede
  revisarlas.
- **Modificar una administrativa** (`20270101005100`, 2026-11-20, decisión del usuario): quien la hizo,
  mientras Subgerencia no la haya resuelto (`modificable` en `detalle_requisicion_administrativa`). Mis
  requisiciones › Modificar abre el mismo formulario lleno (sin insumos nuevos): insumos del maestro,
  cantidades, proyecto, fechas, urgente, observaciones y dirección (`modificar_requisicion_administrativa`,
  evento `modificada`). Si cambia el proyecto, sus líneas pasan al ítem oculto del proyecto nuevo, recibe el
  siguiente número RQ de ese proyecto (el de antes queda en el historial) y se avisa a Subgerencia del proyecto
  nuevo. En el Registro de requisiciones, "Modificar" de una administrativa lleva a esa pantalla (el flujo de
  las técnicas no sirve: sin versión del presupuesto).

## Ítems globales y gasto administrativo (2026-11-06)

Decisiones del usuario (sin AIU en el presupuesto):
- **Ítem global**: ítem hoja con unidad GL / GLB / GLOBAL **sin bloque en la hoja
  APU** (`lib/items-globales.ts`, `aplicarItemsGlobales` en `procesarPresupuesto`).
  Su valor es el Valor unitario del Excel (la columna que ya se leía como
  `precioOriginal`); no tiene APU ni pasa por la revisión de insumos. Ej.:
  certificados RETIE/RETILAP, PMA, PMT, PGIO/SST, compensación ambiental. Un GL
  con bloque APU sigue con su APU. Con hoja APU, un global sin valor unitario
  corta el import. Se contrata con contratos por grupos (cantidad = proporción
  del GL) y se compra con requisiciones extraordinarias sobre el ítem.
- **Excel de transporte** (decisión del usuario, 2026-11-09): se escribe lo que
  cuesta el transporte para hacer 1 unidad del ítem (viaje de $350.000 que lleva
  7 m³ = $50.000), no el precio del viaje ni el total del ítem. La app lo suma
  tal cual al precio unitario (no usa "Cantidad transporte"). Se probó pedir el
  total del ítem y dividir, y se descartó.
- **Línea "No aplica" en la revisión de insumos** (decisión del usuario,
  2026-11-09; `20261231995000_apu_linea_no_aplica.sql`): botón "No aplica"
  junto a "No existe — crear solicitud" para líneas de insumo que no se compran
  (ej. relleno con material local). Queda en el APU por trazabilidad: fila de
  `item_apu` sin recurso, con `no_aplica` = descripción del Excel, cantidad y
  unidad, en $ 0 (el CHECK `item_apu_recurso_unico_check` acepta cero recursos
  solo con `no_aplica`). La revisión queda `resuelto` (acción `no_aplica` de
  `resolverLineasRevisionEnLote`). Se copia en versiones nuevas
  (`crear_nueva_version`, `COLUMNAS_COPIA_ITEM_APU`), cuenta en "N de M
  líneas", sale en el editor de APU (Materiales, etiqueta "No aplica") y en el
  Excel exportado. Requisiciones y control no la ven (cruzan por insumo).
- **Ítems sin APU en naranja** (decisión del usuario, 2026-11-09): en la tabla
  del presupuesto, todo ítem hoja sin `apu_id` que no sea global (GL con valor)
  sale en naranja con la etiqueta "SIN APU", y arriba un aviso con cuántos son
  (`itemSinApu` / `idsConHijos` en `lib/items-globales.ts`). Solo avisa, no
  bloquea guardar.
- **Gasto administrativo** (`20261231950000`): `control_proyecto` devuelve
  `administrativo_compras` (OC aprobadas de requisiciones administrativas, que ya
  no cuentan en `compras` ni en "sin ítem") y `administrativo_pagos` (pagos
  administrativos aprobados/dispersados cuyo ítem es del proyecto). Gastado =
  compras + actas + administrativo (`gastoAdministrativo`). Las extraordinarias
  NO son administrativas: cuentan en su ítem.

## Pagos administrativos `/ayf/pagos-administrativos` (antes "requisiciones administrativas", 2026-10-21)

**Renombrado el 2026-11-06** (`20261231800000`): en pantalla son "Pagos
administrativos" / "cuadro de pagos"; tablas y funciones conservan el nombre
`requisiciones_admin` / `*_requisicion_admin`. Cada ÍTEM elige transferencia o
PSE (`requisicion_admin_items.metodo`); el cuadro queda `transferencia`, `pse` o
`mixto`. Lo de abajo describe el diseño original.


`20261202000000_requisiciones_administrativas.sql` +
`20261203000000_requisiciones_admin_aprobacion_conjunta.sql`, formato GF-F-018
"Relación de pagos" (el Excel de A&F). Flujo DISTINTO de las requisiciones de
obra (decisiones del usuario):
- **Las hace cualquiera**: no hay pestaña ni acción en la matriz. El menú las
  muestra a todos desde `PESTANAS_PARA_TODOS` (`lib/pestanas.ts`: A&F ›
  Requisiciones › Realizar requisiciones administrativas) y la ruta es libre.
  Las funciones solo exigen sesión.
- **Se aprueba como una orden de compra** (2026-10-22: "no hay aprobación de
  la requisición sola" y "deben ser aprobadas como las órdenes de compra,
  porque es un cuadro junto"): al enviarla, cada ítem es un pago `solicitado`
  (el consolidado necesita una fila por ítem, cada uno con su titular y
  cuenta), todos del mismo lote (`pagos.requisicion_admin_lote`). En
  Aprobación de pagos (misma lista, sin pestaña aparte) la requisición sale en
  UNA fila: el pago del ítem 1 (`requisicion_admin_principal`; la lista filtra
  `requisicion_admin_id is null or requisicion_admin_principal`) con el total y
  los ítems del lote (columna calculada `lote_requisicion_admin(pagos)`,
  `Pago.requisicionAdminLote`). Aprobar / Rechazar en esa fila llaman
  `aprobar_requisicion_admin` / `rechazar_requisicion_admin` (acción
  `aprobar_pagos`): todos los que queden a la vez. **Con varios pagos se resuelven
  por separado** (20270101011500, `ResolverCuadroPagosDialog`, ninguno marcado):
  `resolver_pagos_requisicion_admin(cuadro, pagos, aprobar, motivo)`. Lo resuelto
  pasa a otro lote con su principal (un lote = un solo estado); el cuadro sigue
  `por_aprobar` hasta el último y queda `aprobada` si se aprobó al menos uno. Un
  pago rechazado de un cuadro aprobado se pide en un cuadro nuevo. El saldo de un
  anticipo depende solo de que su anticipo esté aprobado, no del resto del cuadro; aprobar da el ITEM a cada uno en
  el orden de los ítems. `aprobar_pago` / `rechazar_pago` no aceptan un ítem
  suelto. La columna Origen ("Req. admin. N° X" + "· PSE") abre el detalle
  (`obtenerRequisicionAdminAprobacion`). `resolver_requisicion_admin` se borró.
- **Estados**: `por_aprobar` | `aprobada` | `rechazada` | `cancelada`. Aviso a
  quien la hizo al aprobarla o rechazarla.
- **Modificar / corregir / cancelar**: solo quien la hizo, por aprobar o
  rechazada (el detalle trae `editable`). Modificar anula sus pagos por aprobar
  y crea un lote nuevo (mismo número); los rechazados quedan como registro sin
  ítem (FK `on delete set null`) y su fila sigue en "Rechazados". Cancelar
  anula los pagos por aprobar.
- **Métodos**: transferencia = el tercero que factura y el titular de la cuenta
  (por omisión el mismo) inscritos en Terceros, con una cuenta no inactiva del
  titular (B-J, L-N y observaciones; los nombres y documentos los toma la base
  de Terceros). PSE = se escriben empresa que factura, NIT, titular, tipo (CC,
  NIT, PPT, CE) y documento, sin banco/tipo/número (H-J); "Subir Excel" con la
  plantilla (`lib/excel-req-admin-pse.ts`, listas desplegables) para muchos
  pagos. Máximo 50 ítems. Código de proyecto = proyectos de la app; grupo
  empresarial = `empresas` (se propone la del proyecto).
- **Tablas** `requisiciones_admin` (número consecutivo que se da al final de
  crear: un intento fallido no gasta número) y `requisicion_admin_items`. Se
  escribe solo por funciones; leer = quien la hizo o las pestañas de pagos
  (`_ve_requisiciones_admin`). Para pantallas: `opciones_requisicion_admin`,
  `buscar_terceros_requisicion_admin`, `cuentas_tercero_requisicion_admin`
  (número enmascarado), `listar_requisiciones_admin`, `detalle_requisicion_admin`
  (número de cuenta completo solo para A&F; pago de cada ítem con su estado,
  ITEM y motivo), `historial_requisicion_admin`.
- **Pagos** (`pagos.fuente = 'requisicion_admin'`, `requisicion_admin_id` /
  `requisicion_admin_item_id`): la empresa y el consolidado salen del GRUPO
  EMPRESARIAL del ítem (`_pago_sincronizar_empresa` no toca estos pagos y
  `_pago_asignar_item` toma el consolidado de su empresa). PSE: sin tercero ni
  cuenta en la app; `_pago_novedad` no lo marca como novedad y no sale en
  "Pagos aprobados sin tercero"; el tercero que se muestra es el titular
  escrito (`mapPago`). **El embed de pagos (`CAMPOS_PAGO`) pide estas tablas:
  la migración tiene que estar antes que el código.**
- **Pendientes**: A&F, `req_admin_por_aprobar` (una por requisición; sus
  pagos no salen sueltos en "Pagos por aprobar"); quien la hizo,
  `mi_req_admin_rechazada`. Historial con
  entidad `requisicion_admin`.
- **Con la rama lcpr** (merge 2026-10-22): lcpr tiene `20261202000000_soportes_oc_actas_entradas`
  y `20261203000000_liquidacion_pagos` con los MISMOS números que las de aquí
  (nombres distintos; todas aplicadas). Ninguna recrea las funciones de pagos
  de la otra. La liquidación se quitó después (`20261205000000_quitar_liquidacion_pagos`).
  **Pendiente**: `_pago_desglose_origen` no llena valor documento ni
  "solicitado por" para la fuente `requisicion_admin`.
- `_guardar_requisicion_admin` de 20261202000000 fallaba en la primera
  requisición PSE de una conexión (leía `v_fac.id` sin asignar); la corrige
  20261203000000.
- Pantallas: `components/requisiciones-admin-pagina.tsx` (Realizar / Mis
  requisiciones, `?ver=<id>`), `requisicion-admin-form.tsx`,
  `item-requisicion-admin-dialog.tsx`, `detalle-requisicion-admin.tsx`.
  Lógica pura en `lib/requisiciones-admin.ts` (pruebas en
  `tests/requisiciones-admin.test.ts`). Probadas las dos migraciones en un
  Postgres local con las columnas de producción (crear, permisos, ítem suelto
  bloqueado, rechazar y corregir, aprobar con ITEM, PSE, cancelar, correr dos
  veces).

## Menú de Contratos (2026-10-14)

La sección Contratos queda: **Contratistas**; subgrupo **Contratos** (Contratos
por grupos = `contratos.solicitar`, Contratos generales = `contratos.contratos`
(`/contratos/generales`), Pre aprobación de contratos = `contratos.preaprobacion`, Aprobación
de contratos = `contratos.aprobar_minutas` (Subgerencia), Pólizas =
`contratos.polizas` y Aprobación de pólizas = `contratos.aprobar_polizas`
(2026-10-21)); subgrupo
**Otrosí** (Solicitud de otrosí = `contratos.solicitar_otrosi`, Aprobación de
otrosí = `contratos.aprobar_otrosi`, 2026-10-20); subgrupo
**Actas** (Actas por grupos = `contratos.cortes`, Actas generales =
`contratos.actas_generales` (`/contratos/actas-generales`), Aprobación de actas =
`contratos.aprobar_actas`); e **Informes** (`contratos.informes`, sin página).
Los subgrupos son `subseccion` en `PESTANAS` (encabezado en la tercera columna
del menú y "Subgrupo › Pestaña" en la matriz de roles). Las claves y las rutas
no cambiaron; solo títulos (también el título de cada página). Los textos de
dentro (botón "Pre-aprobar", avisos de la base) siguen diciendo
pre-aprobación.

## Menú de AdPro reorganizado (2026-10-14)

Mismo método que Contratos (secciones con `subseccion`; claves y rutas sin
cambios, solo títulos, orden y sección; también el título de cada página):
- **Presupuestos**: Elaboración de presupuestos; subgrupo **Insumos y APU**:
  Maestra de insumos, Aprobación de insumos (antes en Compras) y Aprobación de
  mano de obra y equipos (`tecnico.aprobar_mano_obra`, antes en Requisiciones).
- **Requisiciones**: Elaboración, Registro y Aprobación de requisiciones.
- **Compras**: subgrupo **Requisiciones** (Requisiciones por comprar =
  `compras.comprar_pedidos`, Saldos pendientes); subgrupo **Órdenes de compra**
  (Registro de órdenes de compra = `compras.ordenes`, Aprobación de órdenes de
  compra); Proveedores.
- **Almacén**: Entradas, Salidas, Inventario (orden de trabajo).
- **Control**: Control del proyecto (`admin.visualizacion`, antes "Visualización").
- Acciones de la matriz en el mismo orden de secciones; `aprobar_insumos` y
  `aprobar_mano_obra` pasaron a Presupuestos.
- Efecto: la primera pestaña del rol (a donde se llega al elegir proyecto) sale
  del orden de `PESTANAS`; Compras y Líder Compras llegan ahora a Maestra de
  insumos (antes Inventario).

## Elaboración de actas `/contratos/actas` (2026-10-14)

Pestaña `contratos.cortes` (`20261110000000_actas_contratos.sql`).
**OJO: desde `20261112000000_actas_sobre_contrato.sql` el acta ya NO usa
líneas de ítem + insumo del APU (lo que describen los puntos "Contrato",
"Precio e IVA" y "Guardar" de abajo): ver "Actas sobre el contrato" más
abajo.** `acta_lineas` queda solo para las actas viejas.

- **Número de contrato**: `contratos.numero_contrato` = "CJ-<número de la
  solicitud>-<año>" (el que imprimen las minutas). Lo pone el trigger
  `contratos_numero_contrato` cuando Subgerencia aprueba la minuta (ver
  "Aprobación de minutas"; antes era al pre-aprobar la solicitud).
- **Buscar**: dos campos, Contratista y Contrato, sobre todos los proyectos que
  el usuario ve (no usa el proyecto actual) y solo contratos `aprobada` con
  la minuta aprobada.
  Contratista con un contrato -> se escoge solo; con varios -> lista
  desplegable. Escoger un contrato llena el contratista. Funciones
  `buscar_contratistas_para_acta` y `buscar_contratos_para_acta` (con
  `p_contratista_id` lista los de ese contratista).
- **Contrato**: tabla con contratista, número, valor, tipo, proyecto y objeto,
  y la lista de actas (`actas_de_contrato`). "Crear acta nueva" abre la tabla
  del acta (hasta 20 líneas): Ítem (buscador sobre el presupuesto vigente del
  proyecto del contrato, ítems con APU: `items_para_acta`), Insumo (lista de
  las líneas del APU: `insumos_item_para_acta`), Cantidad (formato
  colombiano), Precio, Base IVA, IVA %, Total y el total del acta.
- **Precio e IVA**: `_lineas_apu_para_acta`. Precio = el del APU (congelado, o
  el de la maestra dividido por el factor de unidad; mano de obra, equipo y
  transporte con el valor de su categoría); IVA % = el de la maestra de
  insumos (0 para lo que no es insumo). Sin "herramienta menor %". Base =
  cantidad × precio, IVA = base × %, total = base + IVA, cada uno redondeado a
  centavos (`calcularLinea` en `lib/actas.ts`, igual en la base).
- **Guardar**: `crear_acta(contrato, lineas)` (acción `elaborar_actas`):
  bloquea el contrato (número del acta = máximo + 1), exige contrato
  aprobado, 1 a 20 líneas sin repetir ítem + insumo, ítem del presupuesto
  vigente e insumo de su APU, y pone precio e IVA ella misma. Copia código,
  descripción, unidad y precios en `acta_lineas` (el acta no cambia si se
  edita el presupuesto). El acta nace `pendiente` ("Por aprobar").
- **Permisos**: ver = pestaña `contratos.cortes` + acceso al proyecto
  (`puede_ver_actas`, RLS de `actas` y `acta_lineas`); crear = acción
  `elaborar_actas`. Por defecto el Director de obra tiene las dos.
- `BuscadorAsync` tiene `flotante` (la lista sale en portal, para usarlo
  dentro de tablas con scroll).
- **Cupo del contrato** (`20261110100000_aprobacion_actas.sql`): las actas no
  pueden sumar más que el valor del contrato. Consumen cupo las actas por
  aprobar y las aprobadas; rechazar una lo devuelve
  (`_consumido_actas_contrato`; en TS `consumidoActas` / `saldoContrato`).
  `crear_acta` lo revisa con el contrato bloqueado; la pantalla muestra "Valor
  en actas" y "Saldo del contrato", no deja crear acta sin saldo y no deja
  guardar si el total lo supera.
- **Detalle de un acta** (`components/detalle-acta.tsx`, función
  `detalle_acta`): contrato, cupo (valor, otras actas, esta acta, saldo) y
  líneas. Se abre desde la lista de actas en Elaboración y en Aprobación.
- **Editar** (`20261110200000_editar_actas_avisos.sql`, `editar_acta`): un
  acta que no esté aprobada (por aprobar o rechazada) se corrige con la acción
  `elaborar_actas` (botón "Editar" en la lista y en el detalle; en una
  rechazada, "Corregir y enviar otra vez"). Se reemplazan las líneas (precio e
  IVA otra vez desde el APU: al abrir el formulario cada fila cambia el
  insumo guardado por el de hoy), el cupo se revisa sin contar el acta misma y
  vuelve a "por aprobar" con el MISMO número, sin motivo de rechazo
  (`actas.editada_at` / `editada_por`, se ve en el detalle). Crear y editar
  comparten `_llenar_acta`. **Solo la edita quien la creó**
  (`20261110300000_editar_acta_solo_creador.sql`: `editar_acta` lo exige;
  `actas_de_contrato` y `detalle_acta` devuelven `es_mio` para mostrar el
  botón; `actaEditable({estado, esMio})`).
- **Avisos**: `resolver_acta` notifica a quien creó el acta (si no fue él
  quien la resolvió): `acta_aprobada` / `acta_rechazada` (con el motivo),
  entidad `acta`. La campanita lleva a `/contratos/actas?ver=<id>`, que escoge
  el contratista y el contrato del acta y la abre.
- **Pendiente**: el PDF del acta; aviso a quien aprueba cuando llega un acta.


## Aprobación de actas `/contratos/aprobacion-actas` (2026-10-14)

Pestaña `contratos.aprobar_actas` y acción `aprobar_actas`
(`20261110100000_aprobacion_actas.sql`; por defecto Gerencia).

- Lista de las actas de TODOS los proyectos que el usuario ve (no usa el
  proyecto actual): filtro Por aprobar / Aprobadas / Rechazadas / Todas y por
  proyecto (`listar_actas_aprobacion`, más antiguas primero). Igual que
  Pre-aprobación de contratos: el número del acta es enlace y doble clic en la
  fila también abre el detalle.
- En el detalle: **Aprobar** o **Rechazar** con motivo obligatorio
  (`resolver_acta`: bloquea el acta y exige estado `pendiente`, así dos
  personas no la resuelven a la vez). Rechazar devuelve el valor al saldo del
  contrato; quien la hizo puede corregirla y mandarla otra vez.
- `puede_ver_actas` acepta cualquiera de las dos pestañas (cortes o
  aprobar_actas) más el acceso al proyecto.

## Actas sobre el contrato (2026-10-14, `20261112000000_actas_sobre_contrato.sql`)

Decisiones del usuario: el acta cobra lo PACTADO, muestra todas las
actividades del contrato y se llenan las ejecutadas; descuentos; período,
observaciones y soportes; PDF propio; pago en A&F; historial; acta final y de
liquidación; contrato vencido = sin actas de avance + aviso.

- **Lo ejecutado**: contrato a valores unitarios -> las actividades del anexo
  (`contrato_anexo_items`) con su valor unitario pactado; se guardan en
  `acta_actividades` solo las que tienen cantidad. Tope por actividad:
  acumulado de las actas no rechazadas + esta <= cantidad contratada.
  Contrato a valor global -> `actas.porcentaje_avance` (acumulado <= 100 %),
  bruto = % × valor. El bruto de todas las actas sigue sin pasar del valor del
  contrato (`actas.total` = `valor_bruto`).
- **Descuentos**: amortización del anticipo (% del anticipo de la solicitud
  sobre el bruto, sin pasar de lo que falte; la final amortiza todo lo que
  falte), retención en garantía (% de la solicitud de obra,
  `_retencion_porcentaje_contrato`, de `datos_tipo`) y otros escritos a mano
  (`acta_descuentos`: retefuente, ICA...). Neto = bruto − amortización −
  retención − otros (no negativo). Los % quedan copiados en el acta.
- **Tipos** (`actas.tipo`): parcial, final (después de una final no hay más de
  avance), liquidación (sin actividades: devuelve la retención APROBADA y
  descuenta el anticipo que falte por amortizar; su neto puede ser negativo =
  saldo a favor de la empresa, sin pago; exige que no haya actas por aprobar).
  Aprobar la liquidación pone `contratos.liquidado_at`: no recibe más actas.
- **Vencido** (`_fecha_fin_contrato`: fecha fin, o inicio + duración; sin
  inicio no vence; con otrosí aprobado con prórroga, su nueva fecha): no
  recibe actas de avance, solo la de liquidación. pg_cron diario
  `avisar-contratos-vencidos` (6:10 a. m. Colombia, `_avisar_contratos_vencidos`):
  una sola vez por contrato (`contratos.aviso_vencido_at`) a quien lo pidió
  (`contrato_vencido` -> Contratos por grupos) y a Legal / Líder Legal que vean
  el proyecto (`contrato_vencido_juridica` -> Pre aprobación).
  El detalle del contrato (a donde lleva el aviso) muestra arriba "Contrato
  vencido el ..." con la misma regla en TS (`fechaFinContrato` /
  `contratoVencido` en `lib/contratos.ts`, pruebas en
  `tests/contrato-vencido.test.ts`; la fila trae `liquidado_at`).
- **Funciones**: `contrato_para_acta(contrato, excluir_acta)` (todo lo que la
  pantalla necesita: actividades con acumulado, anticipo, retención, vencido,
  final, liquidación...), `_guardar_acta` (común a crear y editar; la base
  vuelve a calcular todo), `crear_acta(acta_id, contrato, datos, soportes)`
  (el id lo genera el navegador para subir los soportes antes),
  `editar_acta(acta, datos, soportes_nuevos, soportes_quitar)` (devuelve las
  rutas quitadas para borrarlas), `resolver_acta`, `detalle_acta`,
  `actas_de_contrato`, `listar_actas_aprobacion`. Se borraron las del formato
  APU (`_llenar_acta`, `items_para_acta`, `insumos_item_para_acta`,
  `_lineas_apu_para_acta`). En TS el mismo cálculo está en `calcularActa` /
  `validarActa` / `tiposPermitidos` (`lib/actas.ts`, con pruebas).
- **Soportes**: bucket privado `actas` (PDF, JPG, PNG, XLSX; 10 MB), ruta
  `<acta_id>/<tipo>-<marca>-<n>.<ext>`, tabla `acta_soportes` (factura,
  memoria de cantidades, fotos, otro). Mismo esquema que contratistas: subir,
  luego guardar; si falla se borran; el borrado solo deja quitar archivos que
  ya no son soporte de nada.
- **Pago**: al aprobar un acta con neto (redondeado) > 0, `resolver_acta`
  crea el pago (`pagos.fuente = 'acta'`, `pagos.acta_id`, tipo único,
  aprobado, con ITEM de la semana; tercero = documento del contratista, cuenta
  si tiene una sola verificada), igual que una OC. En A&F la columna "Origen"
  (`Pago.origen`) dice "OC 26" o "Acta 1 · CJ-14-2026". No se crea pago del
  anticipo del contrato (pendiente decidir).
- **Historial**: `historial_eventos` con entidad `acta` (creada, editada,
  reenviada, aprobada con el pago, rechazada); `historial_entidad` acepta
  `acta`. Se ve en el detalle.
- **PDF**: `GET /contratos/acta-pdf/[id]` (`components/acta-pdf.tsx`), ruta
  aparte para que la abran Actas por grupos y Aprobación de actas (las dos
  pestañas tienen `/contratos/acta-pdf` en sus rutas). Encabezado de las
  minutas con código "por definir" (no hay plantilla de Jurídica), datos del
  contrato, todas las actividades con acumulados, estado del contrato, resumen
  con neto en letras, observaciones y firmas: Elaboró (quien la creó),
  Contratista (o su representante) y Aprobó. Sin aprobar dice "BORRADOR".
- **El acta se aprueba con su PAGO** (`20261112100000_actas_aprobacion_por_pago.sql`,
  decisión del usuario; reemplaza lo de `resolver_acta` de arriba): al crear o
  editar un acta, `_pago_de_acta` crea o actualiza su pago en estado
  `solicitado` en Aprobación de pagos (A&F). El disparador
  `trg_acta_sigue_pago` (AFTER UPDATE de `pagos.estado`) aprueba el acta cuando
  A&F aprueba el pago (`aprobar_pago`; la liquidación deja el contrato
  liquidado) y la rechaza cuando A&F lo rechaza (`rechazar_pago`, con el motivo
  y aviso a quien la hizo, que la corrige y reenvía: pago nuevo). Neto
  redondeado <= 0: no hay pago y el acta se aprueba sola. `resolver_acta`
  quedó lanzando un error; la acción `aprobar_actas` se quitó de la matriz.
  "Aprobación de actas" es solo CONSULTA (en pantalla "Consulta de actas" desde 20261231990000; la clave `contratos.aprobar_actas` no cambió). Estado "pendiente" se muestra como
  "Pago por aprobar". Neto negativo de la liquidación: se deja así (lo maneja
  la aseguradora del contratista, decisión del usuario).
- **Prueba completa (2026-10-14)** con CJ-17-2026 (valores unitarios, anticipo
  20 %), CJ-14 (valor global) y CJ-19 (vencido): tope por actividad y por saldo,
  pago por aprobar, editar con pago pendiente, rechazo y reenvío (pago nuevo),
  aprobación con ITEM, acta final (amortiza lo que falte), liquidación con neto
  $ 0 (se aprueba sola y liquida), vencido (solo liquidación), PDF.
  Arreglado: la 20261112100000_visualizacion_ver_contratos de main recreó
  `historial_entidad` sin 'acta' y `detalle_acta` contaba en "otras actas" las
  actas POSTERIORES (el estado del contrato de un acta aprobada y su PDF
  cambiaban): `20261112200000_historial_actas_otra_vez.sql`. Ahora es "Actas
  anteriores". OJO: main tiene 20261112000000 y 20261112100000 con los mismos
  números que las de lcpr (otros nombres): al mezclar no chocan como archivos,
  pero cualquier función que las dos toquen hay que juntarla a mano.
- **Factura obligatoria** (`20261112300000_acta_exige_factura.sql`, decisión
  del usuario): un acta con pago (neto redondeado > 0) necesita al menos un
  soporte tipo `factura`; lo revisa el formulario y `_pago_de_acta` (al final
  de crear/editar). La liquidación con neto $ 0 no la pide. Decisiones del
  usuario: se permiten períodos que se cruzan entre actas; la liquidación se
  puede hacer sin actas de avance (terminación anticipada); no se bloquea una
  solicitud con fecha de fin ya pasada.
- **Pendiente**: (otrosí: no cambia precios de actividades del contrato; bajar
  cantidades ya se puede, 20261228100000),
  retención en garantía en mano de obra (cuando el usuario tenga la minuta),
  pago del anticipo al aprobar la minuta, código del formato del acta (lo
  define el usuario), firmas digitales, AIU.

## Actas generales `/contratos/actas-generales` (2026-10-23)

`20261225000000_actas_generales.sql` (decisión del usuario: "igual que actas
por grupos pero para contratos generales", por % de ejecución también el
pago). Va después de las de la rama de Sofia (`20261217000000`-`20261224000000`, todas en main).
- **La misma pantalla y las mismas funciones** que Actas por grupos:
  `ActasContratosView` con `clase="general"` (`lib/actas-clase.ts`:
  `PESTANA_ACTAS`, `RUTA_ACTAS`, `TITULO_ACTAS`). Las acciones de
  `contratos/actas/actions.ts` reciben la clase; `buscar_contratos_para_acta` y
  `buscar_contratistas_para_acta` tienen `p_clase` ('grupo' por omisión) y cada
  clase pide su pestaña. Lo demás (contrato_para_acta, crear/editar, pago en
  A&F con `_pago_de_acta`, PDF, historial, soportes, firmas, Aprobación de
  actas) no cambió: vale para las dos con cualquiera de las dos pestañas
  (`puede_ver_actas`, `actas_select`, `_puede_ver_otrosis`, ruta del PDF,
  `PESTANAS_ELABORAR_ACTAS`).
- Los contratos generales son de valor global: el acta es por **% de
  ejecución** (acumulado <= 100 %) y su pago es el neto. Retención en garantía
  = `contratos.retencion_garantia_pct` del general (0 = sin retención,
  `_retencion_porcentaje_contrato`); sin anticipo. `retencion_anticipo_pct` y
  `retencion_fic_pct` NO se descuentan solos (van como "otros descuentos").
- La pestaña se dio a los roles que tenían Actas por grupos. Los avisos y Mis
  pendientes siguen llevando a `/contratos/actas?ver=`: esa página redirige a
  Actas generales cuando el acta es de un contrato general.

---

# TRASPASO DE SESIÓN (2026-10-02) — leer esto primero

Resumen para quien (Claude o persona) retome el trabajo. Rama de trabajo: **`lcpr`**
(Sofia trabaja en paralelo en `spr` y se mezcla por pull request: antes de empezar,
`git fetch` y revisar si hay commits nuevos; las migraciones pueden chocar de número).

## Preferencias del usuario (Luis)
- **Español** en todo (UI, comentarios, mensajes de commit, respuestas).
- **Rendimiento lineal siempre**: nada O(n²). Indexar con `Map`/`Set` antes de
  recorrer, consultas por lotes (`in`, joins, RPC) en vez de una por fila, listados
  con filtros y paginación **en el servidor**. La app va a manejar mucho volumen.
- **Commit y push directos a `lcpr`** tras cada cambio (nunca a `main`). Las
  migraciones SQL las ejecuta él a mano en Supabase: avisarle cuáles faltan.
- Antes de dar por hecho un cambio: `npx tsc --noEmit`. No hay acceso a la base de
  datos desde aquí: decir siempre que no se probó contra Supabase.
- Quiere cambios **pedidos tal cual**, sin agregar extras; si hay una decisión de
  producto dudosa, la deja anotada al final de la respuesta, no la decide sola.

## Convenciones de interfaz (ya aplicadas en toda la app)
- **Encabezado estándar** de página: `EncabezadoPagina` / `MarcoPagina`
  (`components/encabezado-pagina.tsx`): botón del menú + título (+ subtítulo,
  + selector de proyecto). Misma altura y margen (`px-4 sm:px-6`) en todas.
- **Listados con panel de filtros a la izquierda** (`components/panel-filtros.tsx`;
  para requisiciones `filtros-requisiciones.tsx`): ningún filtro es obligatorio,
  **no se muestra nada hasta presionar Consultar**, el panel **se minimiza al
  consultar**, "Limpiar filtros" lo vacía. Casillas por defecto marcadas donde
  aplica ("Solo por Aprobar", "Solo por Recibir", "Solo pendientes por comprar").
- **Paginación de 50** (`lib/paginacion.ts` + `components/paginacion-simple.tsx`):
  se pide una fila de más para saber si hay página siguiente, sin conteo total.
- **Acciones de tabla**: botón **Ver** que abre el detalle en un diálogo encima de
  la lista (no al hacer clic en la fila); columna Acciones con dos casillas de
  ancho fijo (Ver + Aprobar/Rechazar/Desaprobar/Cancelar) para que quede alineada.
- **Buscadores**: `_` lista todas las opciones (`lib/busqueda.ts`), mínimo 2 letras.
- **Etiquetas de estado**: tamaño `h-6 px-3 text-xs`, centradas en la fila.
  Requisiciones: Pendiente (amarillo), Aprobada (verde), Rechazada (rojo),
  Cancelada (gris). Órdenes de compra: igual. Entradas: Entrega Pendiente (rojo),
  Entrega Parcial (amarillo), Entrega Completa (verde).
- **`Select`** (`components/ui/select.tsx`) arma solo las etiquetas desde los
  `SelectItem`: no mostrar el valor interno ("todos") en el botón.
- **Barra fija de arriba** (2026-10-14, `components/barra-superior.tsx`): a
  todo el ancho, siempre visible: logo (lleva a /inicio), **selector de
  proyecto** (muestra el código; la lista, código y nombre), campanita y
  usuario (iniciales, nombre, rol, cerrar sesión). Es el ÚNICO lugar para
  cambiar de proyecto (además de /inicio): ya no hay selector en el
  encabezado de las páginas (`EncabezadoPagina` perdió `conProyecto`). Alto =
  `--alto-barra` (3,5rem, en `app-shell`): el menú lateral empieza debajo
  (`ui/sidebar.tsx`, `top-[var(--alto-barra,0px)]`), el contenido lleva
  `pt-[var(--alto-barra)]` y lo sticky de la página va en
  `top-[var(--alto-barra)]`. Las alturas `calc(100svh-Xrem)` suman esos
  3,5rem. Usar `[var(--x)]`, no `(--x)`: con la sintaxis corta Tailwind no
  generó la clase. La columna de módulos quedó de 8rem (ancho + 1px por el
  borde, si no sale scroll horizontal).
- **Menú lateral por módulos** (`lib/pestanas.ts`: `MODULOS`, `construirModulos`):
  **AdPro**, **A&F** y **Admin** (2026-10-14: "Administrador de la plataforma",
  solo para el rol Administrador; secciones Empresas y proyectos = Control
  administrativo, y Usuarios y permisos = Roles y permisos + Usuarios y accesos,
  desde `PESTANAS_SOLO_ADMIN`; antes era la sección Administrador dentro de
  AdPro. Se llama "Admin" porque "Administrador" no cabe en la columna de 8rem). Tres
  columnas que se abren a la derecha (módulos → secciones → pestañas), se minimiza
  al elegir una pestaña, y una flecha en la orilla lo abre en la ruta actual.
  Para una pestaña nueva de A&F: entrada en `PESTANAS` con `modulo: "ayf"`.
- **Columnas de tablas en Aprobación**: sin columna de estado de compras.
- **Un solo lenguaje de tablas** (decisión del usuario, 2026-10-21: "mantener el
  lenguaje de diseño homogéneo en toda la app"). Toda LISTA de registros usa
  `TablaExcel` (encabezado azul, columnas marcadas, flechas para ordenar,
  tarjetas en pantallas angostas, número como texto, no como enlace). Orden:
  `useOrdenExcel(filas, columnas)` ordena lo que está en pantalla (la página
  cargada); `valorOrden` para números y fechas; `fondoFila` para resaltar
  (urgente en ámbar, sobrecosto en rojo, total en gris); `vacioEnBlanco` para
  filas que agrupan (vista detallada de OC). Las tablas que no son listas
  (líneas de un formulario o detalle) toman el mismo aspecto solas: estilo base
  de `components/ui/table.tsx` y una regla en `app/globals.css` (capa base)
  para todo `<table>` (encabezado azul y bordes; lo que la tabla ponga con
  clases gana; `data-tabla-libre` la excluye). Ojo: si un `<th>` del
  encabezado pone su propio fondo claro, también debe poner el color del texto
  (la regla lo deja blanco). Tablas con campos en cada fila (Aprobación de
  insumos y de MO): `CLASE_MARCO_EXCEL`, `CLASE_TABLA_EXCEL`,
  `CLASE_ENCABEZADO_EXCEL`, `CLASE_CELDA_EXCEL` de tabla-excel.
- **Pantallas pequeñas** (2026-12-04, probado a 375, 466, 626, 890, 1180 y 1280 px): nada cortado.
  `DialogContent` usa `grid-cols-[minmax(0,1fr)]` (una tabla ancha hace scroll en su marco y no ensancha la
  ventana). En las tarjetas de `TablaExcel` el dato baja de línea completo y la columna `acciones` va abajo a todo
  el ancho. Listas con botones en la fila: `tarjetasHasta="portatil"` y que sus anchos no sumen más de 1216 px.
  Botones de una ventana con scroll: `CLASE_BARRA_FIJA` (`ventana-detalle.tsx`), siempre a la vista. Líneas de un
  detalle: tabla donde cabe y `LineasTarjeta` donde no, dentro del mismo `@container`. El detalle de un pago
  administrativo tiene 8 columnas con todo adentro (`columnasDetalle`); las 17 del GF-F-018 quedan en el formulario.
- **Doble clic abre el detalle en TODAS las listas** (decisión del usuario,
  2026-10-21; reemplaza "botón Ver que abre el detalle, no al hacer clic en la
  fila"): ventana común `VentanaDetalle` (`components/ventana-detalle.tsx`) con
  la información FIJA, "Editar" arriba a la derecha solo donde se puede editar
  y abajo los mismos botones de la fila (que también se quedan en la fila;
  tocar uno cierra la ventana y sigue su paso). Ayudas: `camposDesdeColumnas` y
  `accionesDeFila` (tablas `TablaExcel`), `alDobleClic` (no abre si el doble
  clic es sobre un botón o campo de la fila), `AYUDA_DOBLE_CLIC`,
  `CLASE_FILA_DOBLE_CLIC`. Donde ya había un detalle propio (OC, requisición,
  acta, entradas, contratos) el doble clic abre ese. Proveedores ya no se edita
  en la tabla: la ventana tiene "Editar", que vuelve editables sus campos. En
  Aprobación de insumos y de mano de obra la ventana solo muestra la solicitud
  (los datos para aprobar se llenan en la fila). Una lista nueva: usar
  `VentanaDetalle` y `alDobleClic`.
- **Contratistas** (`/contratos/contratistas`): panel de filtros estándar
  (Nombre o documento, Ciudad, Tipo de persona; vacíos = todos), nada se trae
  hasta Consultar, páginas de 50 ordenadas en la base
  (`listarContratistasPagina`). `listarContratistas` (todos) sigue para los
  formularios de solicitud.

## Reglas de negocio vigentes (resumen; el detalle está arriba en este archivo)
- Requisiciones agrupadas con número; aprobar/rechazar/cancelar/modificar actúan
  sobre la requisición completa; el cupo del presupuesto sale de las líneas
  (pendiente o aprobada = comprometida). Compras compra y rechaza **por línea**.
- Cancelar una requisición: solo quien la creó y solo si está pendiente.
- Órdenes de compra: estados visibles solo Pendiente/Aprobada/Rechazada/Cancelada;
  **ya no existe "enviada"** (columna `enviada` queda sin usar). Desaprobar o
  cancelar una orden: no se permite si ya hay entradas de almacén.
- Entradas/salidas: no se puede editar ni anular una entrada si el inventario del
  insumo quedaría negativo (lo valida la base, con candado por proyecto).
- Cantidades siempre **enteras**.

## Migraciones de la última sesión (orden de ejecución)
`20261004050000` logo de empresas · `20261006050000` pestaña Registro de
Requisiciones · `20261006150000` cancelar solo propio · `20261007000000`
notificaciones · `20261007100000` quitar duplicadas · `20261008000000`
requisiciones · `20261009000000` quitar enviada · `20261010000000` entradas por
orden · `20261010100000` rendimiento (Sofia) · `20261011000000` revisión de
seguridad/rendimiento · `20261012000000` lista de entradas en SQL.
Después: `20261108000000` cupo una vez por fila en la búsqueda de insumos de
la requisición · `20261108100000` estado de requisiciones guardado ·
`20261117000000` enviar insumos sin sugerencias · `20261117100000` recuperar
insumos borrados · `20261118000000` solicitud de mano de obra
(plantilla 04) · `20261119000000` otrosí · `20261120000000` ver contrato
desde otrosí · `20261121000000` otrosí en el contrato ·
`20261122000000` historial del contrato con sus otrosí ·
`20261123000000` prórroga y nuevo valor del otrosí ·
`20261124000000` tope de mano de obra y actividades por otrosí ·
`20261125000000` control de proyecto con el valor vigente de los contratos ·
`20261126000000` pólizas · `20261127000000` acta de aprobación de pólizas ·
`20261128000000` junta `contrato_para_acta` de pólizas + avance sin % (lcpr) ·
`20261129000000` firmas electrónicas (fase 1) ·
`20261130000000` Mis pendientes con firma y pólizas (después de `20261127000000_mis_pendientes`) ·
`20261130100000` firmas en órdenes de compra ·
`20261201000000` representantes legales y su firma en el contrato ·
`20261202000000` requisiciones administrativas (A&F) ·
`20261203000000` requisiciones administrativas: se aprueban completas en Aprobación de pagos ·
`20261204000000` las OC se aprueban en A&F (Aprobación de pagos), sin pantalla en AdPro ·
`20261205000000` remisiones de las entradas visibles (`entradas_almacen` no tenía política de lectura) ·
`20261205000000_quitar_liquidacion_pagos` (lcpr, mismo número que la anterior: quita la liquidación de pagos; ya aplicada) ·
`20261206000000` cambio de cuenta de un tercero con pagos en curso: novedad y evento en cada pago ·
`20261207000000` APU: escribir solo en los proyectos de cada quien (opción B) ·
`20261208000000` póliza según la solicitud (obra y mano de obra siempre) ·
`20261209000000` crear requisición exige la pestaña Elaboración de requisiciones ·
`20261209100000` CJ-10 y CJ-1 pasan a "sin póliza" (datos, decisión del usuario) ·
`20261212000000` Consolidado Gerencia y soporte de requisiciones administrativas ·
`20261213000000` soporte obligatorio en requisiciones administrativas ·
`20261214000000` titular de la cuenta en OC, actas y pagos ·
`20261215000000` liquidación en el Consolidado (etapas, comentarios, Excel) ·
`20261216000000` el Consolidado Bogotá se llama "Consolidado" ·
`20261217000000` dispersores (Realizar Pagos) ·
`20261218000000` pestaña Dispersados del Consolidado y filtro por semana de creación ·
(mismos números, otra rama:) 
`20261217000000` una OC con el pago aprobado no se cancela ·
`20261218000000` quién retira obligatorio en salidas ·
`20261219000000` OC por transferencia (cuenta de Terceros) o PSE ·
`20261220000000` contratos por transferencia o PSE (después de la anterior) ·
`20261221000000` crear terceros abierto a todos (editar sigue en A&F) ·
`20261222000000` contratistas enlazados al tercero (sin datos bancarios propios) ·
`20261223000000` proveedores enlazados al tercero (se borra informacion_bancaria) ·
`20261224000000` contrato por PSE: titular con otro nombre ·
`20261225000000` actas generales (después de las de la otra rama) ·
`20261226000000` rebote del dispersor, dispersado fijo y estados del pago ·
`20261227000000` funciones sin acceso anónimo y Mis pendientes de liquidación ·
(mismos números, otra rama; las dos parchan `_pendientes_de` por texto y conviven:)
`20261226000000` requisiciones extraordinarias (Solicitar a Gerencia) ·
`20261227000000` las extraordinarias descuentan del cupo (la primera versión aplicada de la anterior las excluía) ·
`20261228000000` crear requisición: todos los ítems de la versión vigente ·
`20261228100000` otrosí: bajar cantidades (`cantidad_reducida`) ·
`20261228200000` firma del representante legal en el otrosí ·
`20261228300000` crear versión nueva del presupuesto en una transacción ·
`20261228400000` tipo de pago de la OC (de contado, crédito con fecha, fiducia) ·
`20261229000000` crédito en espera hasta la semana de su fecha y cambiar esa fecha ·
`20261230000000` número del proyecto y códigos OC-001-0001 / CJ-001-0001 ·
`20261231000000` REF de los pagos al enviar a liquidar, mover de semana y devolver a preparación ·
`20261231100000` campanita: no leídas arriba y borrar notificaciones propias ·
`20261231200000` Terceros › Cuentas por verificar (tabla, certificación por cuenta) ·
`20261231300000` proyecto de los pagos para A&F (soporte del dispersor y columnas Proyecto) ·
`20261231400000` requisiciones con código RQ-001-0001 ·
`20261231500000` avisos e historial que quedaban con el número viejo (requisición, OC) ·
`20261231700000` firmas que faltaban al registrar Mi firma y fin vigente del contrato ·
`20261231800000` pagos administrativos con método por ítem ·
`20261231900000` requisiciones administrativas (FUNCIONAMIENTO o proyecto) ·
`20261231950000` Control del proyecto: gasto administrativo aparte ·
`20261231960000` requisiciones técnicas sin aprobación (nacen aprobadas).
`20261231970000` contratos de obra y mano de obra solo por valores unitarios.
`20261231995000` línea del APU "No aplica" (sin insumo, en $ 0).
`20261231996000` fecha estimada de entrega en el registro de requisiciones.
`20261231997000` índice de pólizas por proyecto.
`20261231998000` estado de compra "parcial" de la requisición.
`20270101003000` desperdicio del presupuesto.
`20270101003400` recalcular el presupuesto al editar el catálogo de mano de obra o equipo.
`20270101003500` desperdicio como % general de la versión.
`20270101003600` contratos de obra y mano de obra solo con ítems listos.
`20270101003700` desperdicio por línea del Excel (también las pendientes).
`20270101003800` borrar una categoría devuelve sus líneas a Revisar pendientes.
`20270101003900` modalidades de ejecución del presupuesto (todo costo, subcontrato de mano de obra, administración).
`20270101004000` modalidades: la modalidad en los ítems para contratos y recalcular al cambiar el % de todo costo.
`20270101004100` modalidades: datos del Excel de modalidades y la herramienta menor no cuenta como insumo.
`20270101004200` contratos de obra y mano de obra por encima del tope con autorización de Gerencia.
`20270101004400` mano de obra dividida en trabajos y contratos por trabajo.
`20270101004500` dividir: elegir la categoría del catálogo antes de enviar a aprobación.
`20270101004600` subcontrato de mano de obra sin mano de obra en el APU, precio oficial en el Excel de modalidades y código 15.10 del Malecón.
`20270101004700` versión nueva desde el Excel reutilizando lo decidido en la anterior.
`20270101004800` modalidades: un ítem sin APU solo puede ir a todo costo.
`20270101004900` solicitudes de insumo con origen y proyecto (filtros de Aprobación de insumos).
`20270101005000` requisición administrativa en espera de insumos nuevos.
`20270101005100` modificar una requisición administrativa (también el proyecto).
`20270101005200` solicitar insumo nuevo desde la requisición extraordinaria.
`20270101005300` datos de la versión vigente para compararla con el Excel.
`20270101005400` versión nueva desde el Excel aplicando solo las diferencias (y copia de las líneas pendientes).
`20270101005400_unidades_requisiciones_y_oc` (otra rama, mismo número) requisiciones en la unidad de compra.
`20270101005500` requisición extraordinaria en espera de insumos nuevos.
`20270101005600` líneas del APU iguales aunque cambie la tilde o el superíndice.
`20270101007900` contratar un trabajo aprobado de la mano de obra dividida aunque falten otros.
`20270101008000` tope de los contratos de mano de obra sin la herramienta menor (va después de 007900).
`20270101008100` requisición en espera de insumos nuevos: lo aprobado sale de una vez.
`20270101008200` corregir una requisición administrativa rechazada y reenviarla a Subgerencia.
`20270101008500` nómina en pagos administrativos (tipo `nomina`, soporte opcional).
`20270101008600` registro de pagos administrativos y tercero sin RUT desde la nómina.
`20270101008700` encargados de caja menor.
`20270101008800` borrador de pagos administrativos.
`20270101008900` revisión de Subgerencia antes de Gerencia en pagos administrativos.
`20270101009000` anexos adicionales de los contratos y documentos del tercero para Jurídica.
`20270101009100` Control del proyecto: separa las extraordinarias y da el detalle de cada gasto.
`20270101009200` anticipos y saldos en pagos administrativos.
`20270101009300` caja menor: el responsable revisa lo que envía un encargado antes de Financiera.
`20270101009400` seguimiento del proyecto (requisiciones, pagos administrativos y contratos para el Director de obra).
`20270101009500` dotación SST: revisión de SST antes de Subgerencia en las requisiciones administrativas.
`20270101009600` rendimiento: estado del presupuesto en una consulta y conversiones pendientes más rápidas.
`20270101009700` lo aprobado de una requisición en espera se junta en una sola mientras siga por aprobar.
`20270101009800` Recursos Humanos adjunta o cambia los soportes de la nómina ya aprobada.
`20270101009900` quien hizo un cuadro de pagos administrativos cambia sus soportes después de aprobado.
`20270101010000` Financiera cambia el grupo empresarial de un pago antes de enviarlo a liquidar.
`20270101010100` contratos que se pasan del presupuesto (cantidad o valor, todos los tipos) con autorización de Gerencia.
`20270101010200` la conversión del insumo queda en la Maestra para todos los proyectos.
`20270101010300` borrar insumos de la Maestra e insumos pedidos que ya existen (`insumos_por_nombre`).
`20270101010400` borrador de la solicitud de contrato (`contratos_borradores`).
`20270101010500` Gerencia devuelve una requisición extraordinaria y quien la pidió la corrige y la reenvía.
`20270101010600` revisión de requisiciones (normales y extraordinarias) antes de Compras o Gerencia.
`20270101010700` Financiera crea terceros sin RUT desde Pagos administrativos.
`20270101010900` alquiler de vehículo o maquinaria: SOAT y técnico-mecánica opcionales.
`20270101011000` Drive: factura o cuenta de cobro de cada pago pagado en Pagos/Soportes/<semana>/REF - tercero.
`20270101011100` relación de gastos de caja menor hasta 50 MB (bucket `requisiciones_admin`).
`20270101011200` cupo de mano de obra aparte del de materiales en los contratos.
`20270101011300` contrato de obra con la mano de obra en otro contrato (cuenta como materiales).
`20270101011400` Gerencia deshace el rechazo de un pago (`deshacer_rechazo_pago`).
`20270101011500` aprobar o rechazar por separado los pagos de un cuadro administrativo; Mis pendientes dice a quién se le paga.
`20270101006300` permisos de requisiciones, anexos y pedidos sin árboles anidados (memoria de la base).
`20270101006400` permisos de lectura de Storage sin árboles anidados.
`20270101007400` caja menor (cajas, legalizaciones, rol Líder Financiera, cuadro de pago tipo caja_menor).
`20270101007500` contador de proyecto tipo caja_menor (faltaba en el CHECK; sin ella, enviar la legalización falla).
`20270101007600` caja menor: Contabilidad liquida gasto por gasto y el pago del reembolso queda liquidado con la suma.
`20270101007700` firmas en el soporte de la caja menor (`firmas_caja_menor`).
`20270101006700` ítems opcionales de un contrato de suministro a valor global.
`20270101006800` copia de los archivos de la app en Google Drive (nace apagada).
`20270101006900` Drive: carpetas por semana (OC, requisiciones, pagos administrativos, actas, PSE), por proveedor (OC) y por tercero (sus documentos juntos).
`20270101007000` Drive: Excel semanal de requisiciones por proyecto; los anexos de requisiciones ya no se copian.
`20270101007100` documentos del contratista desde el detalle (reemplazar, agregar, quitar opcionales) y certificación bancaria solo en Terceros.
`20270101007200` Terceros para todos (cuentas enmascaradas fuera de A&F) y acción para cambiar RUT y certificación bancaria.
`20270101007300` permiso de ejecución de `_puede_revisar_cuentas` (lo usa la política de cuentas de terceros).
`20270101007800` editar insumos en la Maestra: código fijo e historial de insumos.
**Para saber cuáles faltan: correr `supabase/verificar_migraciones.sql` en el SQL
Editor de Supabase** (solo consulta; `aplicada = true` en todas = nada pendiente).

## Pendientes conocidos (no hechos)
- ~~Paquete H: lo que necesitaba migración~~: hecho el 2026-11-13 en
  `20270101002900_otrosi_titular_poliza_anticipo_firma.sql` (aplicada).
  (1) **Otrosí "Depositar a otro tercero"**: `otrosis.titular_tercero_id` /
  `cuenta_tercero_id`; la app llama `crear_otrosi_con_titular` /
  `reenviar_otrosi_con_titular` (envoltorios de las de siempre +
  `_fijar_titular_otrosi` con `_titular_valido`; PSE no aplica); al aprobarse,
  el disparador `trg_otrosi_titular_a_contrato` pasa el tercero y la cuenta a
  `contratos.titular_*` (evento `titular_otrosi` del contrato) y las actas
  nuevas lo traen. Formulario: `CampoTitularCuenta` en Solicitud de otrosí;
  detalle: `titular_de_otrosi`. Sin casilla, el contrato no cambia (no hay
  "volver a la cuenta del contratista" desde un otrosí). (2) **Póliza
  obligatoria con anticipo** en `_fijar_requiere_poliza`. (3) **Aviso de firma
  del representante** antes de aprobar un otrosí:
  `representante_que_firma_otrosi` + `textoFirmaRepresentante(f, "otrosi")`.
- **Versiones del presupuesto** (2026-11-11, en pausa por decisión del usuario).
  `crear_nueva_version` copia ítems, APU y precios congelados, pero NO las
  líneas de `apu_import_revision` pendientes ni las que esperan solicitud: se
  pierden en la versión nueva y, al aprobarse la solicitud, el insumo entra al
  APU de la versión VIEJA (Malecón hoy: 2.323 pendientes y 14 esperando
  solicitud). Subir el Excel como versión nueva no reutiliza lo elegido a mano
  (mano de obra, "No aplica", insumos) y vuelve a tomar precios del día. Y
  "Agregar ítem manual" agrega un INSUMO del maestro como ítem (código y
  descripción del insumo), no sirve para ítems del presupuesto oficial.
  Propuestas: que `crear_nueva_version` copie las líneas de revisión con los
  ids nuevos, y "agregar ítems desde Excel a la versión vigente" (solo los
  códigos nuevos, con su bloque APU). Falta saber si los ítems nuevos traen APU.
- **Ítems completos enviados como insumo** (2026-10-18, decisión del usuario:
  dejarlo así por ahora). En el Excel del Malecón ~106 ítems tienen en la hoja
  APU UNA sola línea tipo INSUMO que es el ítem mismo ("Ballena vilde o
  similar. Suministro e instal.", bancas, motobombas, puertas). "Enviar a
  aprobación insumos sin sugerencia" los manda como insumo nuevo. Opciones
  pendientes: dejarlos (aprobar con tipo SUBCONTRATO - S), que el botón no los
  mande y devolverlos a pendientes, o mandarlos con tipo SUBCONTRATO ya puesto.
- ~~Compras → requisiciones: "Solo pendientes por comprar" en JS~~: ahora la
  base trae solo líneas de requisiciones con `estado_compra = 'pendiente'`
  (embed `!inner`); el filtro por línea en JS sigue para las ya completas.
- Funciones por línea antiguas siguen en la base sin uso: `cancelar_pedido`,
  `modificar_pedido`, `desaprobar_pedido` (decisión: dejarlas por ahora).
- La matriz de Roles y permisos no agrupa por módulo todavía.
- A&F es visible para todos los usuarios aunque esté vacío.

## Notas de herramientas
- Desde Windows/Git Bash, los scripts de edición largos con comillas fallan en
  heredoc: escribir el script con el editor a un archivo `.py` y ejecutarlo.
- Un archivo `"use server"` solo puede exportar funciones async (ni constantes ni
  re-exportar tipos): los tipos/helpers compartidos van en `lib/`.
