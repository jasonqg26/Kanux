# Publicar una versión

Kanux no tiene servidor: "desplegar" es crear una release en GitHub con `main.js`, `manifest.json` y `styles.css`. Obsidian lee el `manifest.json` de `developer` (la rama por defecto) para saber cuál es la última versión y baja esos tres archivos de la release con el mismo número.

## Pasos

1. Hacé push de tus cambios a `developer` (con `node check.js` pasando).
2. En GitHub: **Actions → Release → Run workflow**, rama `developer`.
3. En **Version** escribí la versión nueva, por ejemplo `0.5.1`, y tocá **Run workflow**.

El workflow sube la versión en `manifest.json` y `versions.json`, corre `node check.js`, hace el commit `chore: release 0.5.1` en `developer` (autor `github-actions[bot]`) y publica la release con `main.js`, `manifest.json` y `styles.css`. Las notas se generan solas; si querés otras, editá la release después.

Si dejás **Version** vacío, publica la versión que ya está en `manifest.json` (útil si la subiste a mano).

## Reglas

- La versión va sin `v` (`0.5.1`, no `v0.5.1`): Obsidian lo exige. El workflow rechaza otro formato.
- Tiene que ser mayor que la de `manifest.json`; no se puede publicar una versión vieja.
- No subas la versión a mano en `developer` sin publicar: Obsidian avisaría de una actualización que no puede bajar.
- `main.js` no está en Git: lo genera `node build.js` en local y el workflow en cada release.
- Después de publicar, hacé `git pull` en local para traer el commit de la versión.

## Si algo falla

| Error del workflow | Solución |
| --- | --- |
| `is not a version like 0.5.1` | Escribí solo números con puntos, sin `v`. |
| `must be newer than ...` | Elegí una versión mayor que la actual. |
| `Release X already exists` | Esa versión ya salió: elegí otra. |
| Falla `node check.js` | Corré `node check.js` en local, corregí, hacé push y volvé a correrlo. No se publicó nada. |
| Falla el push del commit | Alguien subió algo a `developer` mientras corría: volvé a correrlo. |
| El job aparece como omitido | Se corrió desde otra rama; elegí `developer`. |

## Volver atrás

Una release mala se arregla publicando la siguiente versión con el arreglo (o con el commit revertido). No borres la release vieja: hay usuarios que ya la tienen.
