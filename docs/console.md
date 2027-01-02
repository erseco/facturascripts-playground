# Consola fsdev

El boton **Console** de la barra (o Ctrl + acento grave) abre una consola debajo del
sitio. Ejecuta [fsdev](https://github.com/elguitarraverde/fsdev), la linea de comandos
de FacturaScripts, contra la instancia abierta en la pestaña.

```text
about
plugin:list
plugin:disable MiPlugin
cache:clear
app:reconstruir
```

- `list` muestra todos los comandos y `help plugin:enable` los argumentos de uno. El
  `fsdev` o `php vendor/bin/fsdev` inicial es opcional.
- Enter ejecuta, Tab completa la sugerencia, las flechas recorren las sugerencias o el
  historial y Escape cierra las sugerencias.
- Ctrl + acento grave funciona si el foco esta fuera de la pagina del sitio.
- Cuando un comando marcado con "changes the site" termina con codigo 0, se recarga la
  pagina del sitio. Si su direccion lleva una accion, como la de activar un plugin,
  se recarga sin ella para no repetirla.
- No hay shell: las comillas y la barra invertida funcionan, pero `|`, `;`, `>` y `$()`
  son texto normal.
- El historial y la salida solo estan en memoria, y se borran al recargar.

## Limites

- **Los cambios en los plugins duran hasta la siguiente recarga.** La carpeta `Plugins/`
  no se guarda: cada arranque instala otra vez los plugins del blueprint, con su estado.
  Pasa lo mismo con la pagina de plugins de FacturaScripts.
- No se ejecutan `db:wipe`, `config:generate`, `plugin:install`, `plugins:install` ni
  `scaffold`, y la consola dice por que.
- Un comando en marcha no se puede cancelar, y las paginas esperan a que termine.

## Como funciona

| Parte | Fichero |
| --- | --- |
| Interfaz | `src/shell/fsdev-console.js`, `src/styles/console.css` |
| Comandos permitidos y analisis de la linea escrita | `src/shared/fsdev-commands.js` |
| Cola y resultado | `runFsdev()` en `php-worker.js` |
| PHP que arranca fsdev | `src/runtime/fsdev-script.js` |
| Copia de fsdev en el bundle | `scripts/copy-fsdev.sh` |

El shell manda `run-fsdev` con un ID al worker PHP a traves de `remote.html`, y el worker
contesta en el canal del shell con `fsdev-result`. El worker aplica la lista de comandos
permitidos, espera su turno en la cola de peticiones y ejecuta fsdev en el PHP del sitio.
Las sugerencias salen de `fsdev list --format=json`.

Despues de activar o desactivar plugins, el worker borra la cache de FacturaScripts en otra
ejecucion de PHP, como hace la pagina de plugins. Con `plugins:enable` y `plugins:disable`
tambien reconstruye `Dinamic` y el menu: dentro del comando, PHP conserva las paginas de
los plugins que encontro al empezar.

La consola viene de la de
[Nextcloud Playground](https://github.com/ateeducacion/nextcloud-playground/pull/198).

### Version de fsdev

`make bundle` incluye fsdev, con sus dependencias, en `fsdev/` dentro del core. Sale de la
rama `playground` de [erseco/fsdev](https://github.com/erseco/fsdev/tree/playground), que
reune los cambios enviados a upstream (`elguitarraverde/fsdev`, PR 2 a 5), y esta fijado a
un commit en `scripts/copy-fsdev.sh`.

Para cambiar de version, cambia `COMMIT` y ejecuta `make bundle`. Un comando nuevo no se
ejecuta hasta que se añade a `READ_COMMANDS` o `WRITE_COMMANDS`: antes, pruebalo una vez y
comprueba que no espera una respuesta ni deja el sitio sin funcionar.

### Tests

```bash
node --test tests/fsdev-commands.test.mjs tests/fsdev-console.test.mjs \
  tests/fsdev-script.test.mjs tests/php-worker-request-pipeline.test.mjs
npx playwright test tests/e2e/console.spec.mjs
```
