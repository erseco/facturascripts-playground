# Development

## Flujo recomendado

El flujo mas seguro para cambios en este repositorio es:

1. localizar la capa afectada
2. hacer el cambio minimo necesario
3. ejecutar las comprobaciones mas cercanas al cambio
4. validar manualmente el arranque y la navegacion si tocaste runtime o routing
5. actualizar documentacion si cambian comportamiento, configuracion o build

## Comandos de desarrollo

```bash
make deps
make prepare
make bundle
make test
make test-e2e
make lint
make serve
```

`make test-mutation` ejecuta la suite de pruebas de mutación (StrykerJS) en modo
incremental. Es lenta, opcional y no forma parte de CI; consulta
[mutation testing](mutation-testing.md).

Comprobaciones de sintaxis utiles:

```bash
node --check src/shell/main.js
node --check sw.js
node --check php-worker.js
node --check src/runtime/bootstrap.js
node --check src/runtime/addons.js
node --check src/runtime/crash-recovery.js
node --check src/runtime/manifest.js
node --check src/runtime/networking.js
node --check src/runtime/php-compat.js
node --check src/runtime/php-loader.js
node --check src/runtime/wizard-script.js
node --check src/runtime/vfs.js
node --check src/shared/blueprint.js
node --check src/shared/config.js
node --check src/shared/paths.js
node --check src/shared/storage.js
```

## El Build ID

Cada build se sella con un **Build ID** que identifica un artefacto desplegado
concreto:

```text
20260816T065012Z-9e39f37d
└─ hora UTC del build ─┘ └ commit ┘
```

Deliberadamente **no** es una versión semántica: el playground publica en
*rolling release*. Como la marca de tiempo es la del *build* (no la del commit),
reconstruir un commit sin cambios genera un ID nuevo. Esto importa especialmente
aquí: `pages.yml` se ejecuta cada noche (`cron: "23 4 * * *"`) y vuelve a
desplegar el mismo commit cuando upstream publica un core nuevo.

```text
20260816T065012Z-9e39f37d   # reconstruccion nocturna
20260817T042301Z-9e39f37d   # mismo codigo, artefacto distinto
```

Un build local anade `-dirty` si el arbol de trabajo tiene cambios sin commitear.
Los builds de CI nunca son *dirty*.

Generarlo en local — `make prepare` y `make test` ya lo hacen por ti:

```bash
npm run build:version                                 # escribe los ficheros de metadatos
node scripts/write-build-version.mjs --print-version  # imprime solo el ID
BUILD_VERSION=20260816T065012Z-9e39f37d npm run build:version   # fija un ID exacto
```

Donde consultarlo:

| Donde | Que obtienes |
|-------|--------------|
| Panel Info → **Runtime → Playground build** | El build en ejecucion; clic para copiar. |
| Log de runtime | Una linea `Playground build …` al arrancar. |
| `assets/build-version.json` | `buildVersion`, `generatedAt`, `gitSha`, `dirty`. |
| `src/generated/build-version.js` | `BUILD_VERSION` para el codigo de la app. |
| Sentry | El `release` del issue. |

Ambos ficheros generados estan en `.gitignore`: ningun identificador se mantiene a
mano. Esto sustituye al esquema anterior, en el que `scripts/esbuild.worker.mjs`
escribia un hash de contenido del worker bundle en un `src/generated/build-version.js`
**versionado en git** — ese valor no distinguia dos builds del mismo codigo y
ensuciaba el historial.

El workflow `Deploy Pages` calcula el ID una sola vez y lo exporta por
`$GITHUB_ENV`, de modo que todos los pasos posteriores reutilizan ese valor exacto y
el artefacto de GitHub Pages y el despliegue en Cloudflare Pages del mismo `_site`
reportan el mismo build.

El Build ID es ademas la version de cache: da nombre a la cache `fs-dist-…` del
Service Worker (al activarse elimina las generaciones anteriores), al registro
`sw.js?v=…` y a la URL versionada del worker. **No** versiona los datos persistentes
del usuario: desplegar invalida la cache de codigo sin borrar el sitio de quien
visita.

Al actualizar MySQL SQLite Bridge cambia la suma del paquete aunque la versión
de FacturaScripts siga igual. En ese caso el arranque conserva el fichero
`facturascripts.mysql.sqlite` y la clave del blueprint instalado. Así se vuelven
a cargar los plugins sin sobrescribir los datos ni los ajustes del usuario.
`resetOnVersionMismatch` sigue aplicándose al cambiar de versión de FacturaScripts.

## Bundles y fuente de FacturaScripts

El bundle readonly se genera con `scripts/build-facturascripts-bundle.sh`.

El workflow de Pages publica dos canales oficiales: `stable`, desde el ZIP de
`facturascripts.com`, y `dev`, desde la rama `master` de `NeoRazorX/facturascripts`.
Publica un manifiesto por versión junto a `assets/manifests/versions.json`. Los
manifiestos se nombran por versión, así que si ambos canales tienen la misma solo se
publica `stable`.

Variables de entorno soportadas:

- `FS_CHANNEL`: canal a construir, `stable` (por defecto, el ZIP oficial) o `dev` (`master`)
- `FS_REF`: otro repositorio git de FacturaScripts. Tiene prioridad sobre `FS_CHANNEL`
- `FS_REF_BRANCH`: rama a usar de `FS_REF` o de `dev` (por defecto, `master`)
- `WORK_DIR`: directorio temporal del build
- `DIST_DIR`: salida del bundle
- `MANIFEST_DIR`: salida del manifiesto

Ejemplo:

```bash
FS_REF=https://github.com/<org>/facturascripts.git FS_REF_BRANCH=<branch> make bundle
```

## Mantenimiento de la documentacion

La fuente de la documentacion vive en `docs/` y la configuracion de MkDocs en `mkdocs.yml`.

### Preview local

```bash
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-docs.txt
mkdocs serve
```

### Build local

```bash
mkdocs build --strict
```

## Publicacion en GitHub Pages

El workflow de `.github/workflows/pages.yml`:

1. instala dependencias Node, PHP y Python
2. prepara el runtime
3. construye el bundle de FacturaScripts
4. genera la documentacion con MkDocs en `dist/docs`
5. publica app y docs juntas

El proyecto esta preparado para desplegarse como sitio estatico, tanto en raiz como en subdirectorio.

## Tests

`make test` ejecuta la suite de `node --test` en `tests/*.test.mjs`. Hoy cubre helpers puros de `src/shared/` y `src/runtime/`, mas el generador del wizard.

`make test-e2e` ejecuta Playwright contra una instancia local levantada con `make up`. Estas pruebas cubren el shell, los paneles laterales y la persistencia basica de la UI.

`make test-mutation` ejecuta las pruebas de mutación con StrykerJS y el runner
TAP sobre los mismos ficheros de test. Es un flujo local e incremental: no se
ejecuta en CI y no impone un umbral de puntuación. El informe HTML queda en
`reports/mutation/index.html`; el alcance y los criterios de triaje están en
[mutation testing](mutation-testing.md).

Cuando cambies runtime, routing o almacenamiento, usa esa suite como primer filtro y complementala con verificacion manual en navegador.

## OPcache (cache de bytecode PHP)

`src/runtime/php-loader.js` configura la cache en disco de OPcache
(`opcache.file_cache_only=1` en `/internal/shared/opcache`; no se persiste, se
reconstruye en cada sesion). Lo que hace realmente depende de la version de PHP:

- **PHP 8.1-8.4**: OPcache no arranca bajo el nombre de SAPI `wasm` de php-wasm
  (lista blanca de php-src), asi que la cache esta inerte salvo que el worker
  declare otro nombre de SAPI (ver abajo).
- **PHP 8.5**: php-src elimino la lista blanca y la cache funciona siempre.
- **Activado por defecto**: `"opcache": true` en `playground.config.json` (o
  `?opcache=1` en la URL; `?opcache=0` lo desactiva para esa sesion) hace que el
  worker declare el SAPI `uwsgi` antes de la primera peticion y OPcache arranque
  tambien en 8.1-8.4. Ningun `php_sapi_name()`/`PHP_SAPI` del nucleo ni de
  `vendor/` distingue ese nombre (todos comparan con `cli`). En Moodle
  Playground la navegacion fue 2-3,5 veces mas rapida en Chromium, Firefox y
  WebKit, sin cambios en instalacion ni recarga y sin mas memoria pico del
  navegador (ateeducacion/moodle-playground#353). La casilla «OPcache file cache» del panel
  Info escribe ese mismo parametro en la URL (`history.replaceState`) y recarga
  solo el iframe del runtime (nuevo worker, mismo scope): no es un reset, los
  datos de `/persist` se conservan. Antes de cambiar el iframe, el shell pide al
  worker que vuelque el journal (`flush-persistence`, respuesta
  `persistence-flushed`, maximo 60 s) para no perder el ultimo lote pendiente
  del debounce; `flushNow()` espera ademas a un volcado ya en curso antes de
  devolver. Pulsar «Apply & Reload» con el cambio
  pendiente aplica; cambiar ademas la version de PHP o del nucleo vuelve al
  flujo destructivo de siempre («Apply & Reset»). Un F5 o el boton de reinicio
  siguen sin volcar el journal antes de recargar.

Con la cache activa se cumple siempre:

- Se validan las marcas de tiempo (`validate_timestamps=1`,
  `revalidate_freq=0`): un fichero PHP reescrito en la sesion (`Plugins::deploy`
  regenerando `Dinamic/`, instalacion de plugins) se recompila en la siguiente
  peticion. La comparacion es por `mtime` en segundos enteros; los 2 s de
  `file_update_protection` por defecto evitan cachear un fichero recien escrito.
- `/internal/eval.php`, la ruta que reutiliza cada `php.run({ code })`, esta en
  `opcache.blacklist_filename` y nunca se cachea.
- `opcache_reset()` y `opcache_invalidate()` no hacen nada en modo solo-fichero;
  la unica invalidacion es la de `mtime`.
- El bytecode **no** se journaliza. Hasta octubre de 2026 `fs-persistence.js`
  copiaba `/internal/shared/opcache` al almacen de IndexedDB
  `facturascripts-opcache:<php>:<sha256 del bundle>`; como la extraccion del
  bundle da a cada fichero el `mtime` del arranque, ningun `.bin` restaurado
  pasaba la validacion y con la cache activa el journal solo costaba escrituras
  (Nextcloud Playground midio +10 s por arranque limpio). El almacen se elimino;
  cada arranque borra las bases `facturascripts-opcache:*` que dejaran sesiones
  anteriores.

Decision y auditoria del nombre de SAPI en
[CHANGELOG-TECHNICAL.md](https://github.com/erseco/facturascripts-playground/blob/main/CHANGELOG-TECHNICAL.md).
Origen: Moodle Playground
[ADR-0038](https://github.com/ateeducacion/moodle-playground/blob/main/docs/architecture/adr/ADR-0038-opcache-file-cache-timestamp-validation.md)
y [ADR-0039](https://github.com/ateeducacion/moodle-playground/blob/main/docs/architecture/adr/ADR-0039-experimental-opcache-via-sapi-name.md).

## Base de datos

FacturaScripts usa su motor MySQL sin modificar (`MysqlEngine`), el mismo que las
instalaciones reales. No hay servidor: los datos estan en un fichero SQLite,
`/persist/mutable/db/facturascripts.mysql.sqlite`. Los enlaces antiguos con `?db=mysql` siguen
funcionando: el parametro ya no hace nada.

- `scripts/copy-mysql-sqlite-bridge.sh` copia la libreria
  [MySQL SQLite Bridge](https://github.com/erseco/mysql-sqlite-bridge), que es el paquete npm
  `@erseco/mysql-sqlite-bridge`, y la deja en `/www/facturascripts/mysql-shim`.
  Dependabot abre una PR con cada version nueva. Para usar una copia local:
  `MYSQL_SQLITE_BRIDGE_DIR=../mysql-sqlite-bridge make bundle`.
- `/www/facturascripts/mysql-shim/SOURCE.json` dice que version lleva un bundle, con una
  suma de comprobacion de los ficheros PHP de la libreria.
- `mysqli.php`, de esa libreria, define la clase global `mysqli`, que PHP WASM no trae.
  El prepend de PHP la carga en cada peticion. Recibe la ruta del fichero
  como host (`FS_DB_HOST`).
- El prepend activa `mysql_collations`. La clave única de productos considera
  equivalentes `CAFÉ-01` y `cafe-01`. Al arrancar, antes del despliegue, las
  tablas guardadas se migran en una sola transacción. Si dos claves entran
  en conflicto se conservan ambas filas y las reglas de comparación anteriores.
  Revisa el aviso del registro, cambia una de las referencias y recarga para
  reintentar la migración.
- Los `INSERT` de mas de 32 KB se ejecutan por tandas: analizar entera la semilla de
  ciudades agotaba los 256 MB de PHP 8.1.

Limites:

- En las columnas de texto habituales, `LIKE`, `ORDER BY`, `GROUP BY` y `DISTINCT`
  ignoran mayúsculas y acentos. Al comparar dos textos, `=`, `IN` y las claves
  únicas solo ignoran las mayúsculas ASCII.
- En un `SELECT`, `referencia = 1` encuentra los productos `0001`, `01` y `1`.
  Usa `referencia = '1'` para buscar solo ese código y poder aprovechar el índice.
- Solo existe la parte de `mysqli` que implementa la libreria: no hay sentencias
  preparadas (`prepare`) ni las funciones `mysqli_*`.

Consulta las demás diferencias con MySQL en la
[documentación de la librería](https://github.com/erseco/mysql-sqlite-bridge/blob/main/docs/known-differences.md).

`tests/e2e/mysql-shim.spec.mjs` comprueba que FacturaScripts funciona con la libreria con
la que se genero el bundle, y que una factura guarda los importes, los impuestos y el
asiento que da MySQL. Para probar la libreria antes de publicarla:

```bash
export MYSQL_SQLITE_BRIDGE_DIR=../mysql-sqlite-bridge
make bundle
npx playwright test --browser=all tests/e2e/mysql-shim.spec.mjs
```

En CI lo hace el job `mysql-shim` en las pull requests.

## Cuando debes actualizar docs

Actualiza la documentacion en la misma PR si tocas:

- `playground.config.json`
- `assets/blueprints/default.blueprint.json`
- el flujo de arranque en `src/runtime/bootstrap.js`
- el modelo de almacenamiento o manifiesto
- el proceso de build del bundle
- la navegacion de la shell o el routing del service worker
