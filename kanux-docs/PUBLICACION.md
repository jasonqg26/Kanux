# Publicar una versión

Kanux no tiene servidor: "desplegar" es crear una release en GitHub con `main.js`, `manifest.json` y `styles.css`. Obsidian lee el `manifest.json` de `developer` (la rama por defecto) para saber cuál es la última versión y baja esos tres archivos de la release con el mismo número.

## Pasos

1. En `developer`, subí la versión en dos archivos:
   - `manifest.json`: `"version": "0.5.0"`.
   - `versions.json`: agregá `"0.5.0": "1.5.0"` (la versión mínima de Obsidian, igual que `minAppVersion`).
2. Corré `node check.js`, hacé commit (`chore: release 0.5.0`) y push a `developer`.
3. En GitHub: **Actions → Release → Run workflow** (rama `developer`).

El workflow valida la versión, corre `node check.js`, construye `main.js` y publica la release con notas generadas a partir de los commits. Si querés notas a mano, editá la release después.

## Reglas

- La etiqueta es la versión tal cual, sin `v` (`0.5.0`, no `v0.5.0`): Obsidian lo exige.
- Subí la versión **solo** al publicar. Si `developer` dice `0.5.0` y la release no existe, Obsidian avisa de una actualización que no puede bajar.
- `main.js` no está en Git: lo genera `node build.js` en local y el workflow en cada release.

## Si algo falla

| Error del workflow | Solución |
| --- | --- |
| `versions.json needs ...` | Agregá la línea que pide a `versions.json`, commit y volvé a correrlo. |
| `Release X already exists` | Esa versión ya salió: subí el número. |
| Falla `node check.js` | Corré `node check.js` en local, corregí y volvé a hacer push. |
| El job aparece como omitido | Se corrió desde otra rama; elegí `developer`. |

## Volver atrás

Una release mala se arregla publicando la siguiente versión con el arreglo (o con el commit revertido). No borres la release vieja: hay usuarios que ya la tienen.
