# Desarrollo local

Kanux es un plugin de Obsidian en JavaScript puro: sin `npm`, sin dependencias y sin servidor. Solo necesitás **Node.js** (cualquier versión LTS) y **Obsidian**.

## Cómo está armado

- `src/`: código fuente. Entrada en `src/plugin.js`. El mapa de módulos está en [ARCHITECTURE.md](ARCHITECTURE.md).
- `build.js`: une todo `src/` en un solo `main.js` (el archivo que carga Obsidian) e incrusta `bink.wav` como sonido de completado.
- `main.js`: **generado** y fuera de Git. Nunca se edita a mano. Para publicar, ver [PUBLICACION.md](PUBLICACION.md).
- `styles.css` y `manifest.json`: se usan tal cual.
- `tests/`: cuatro suites con `assert` de Node, sin framework.

## Primera vez: conectar el repo a un vault de prueba

En vez de copiar archivos después de cada cambio, se enlaza la carpeta del plugin en el vault directamente al repo. Así Obsidian siempre carga el último `main.js`.

1. Cerrá Obsidian.
2. Si el vault ya tiene una copia vieja del plugin, guardá su configuración en el repo (está en `.gitignore`) y borrá la copia:

   ```powershell
   Copy-Item "F:\Repositorios\Kanux\Test for Kanux\.obsidian\plugins\Kanux\data.json" "F:\Repositorios\Kanux\Kanux\data.json"
   Remove-Item -Recurse "F:\Repositorios\Kanux\Test for Kanux\.obsidian\plugins\Kanux"
   ```

3. Creá el enlace (un *junction*, no necesita permisos de administrador):

   ```powershell
   New-Item -ItemType Junction -Path "F:\Repositorios\Kanux\Test for Kanux\.obsidian\plugins\kanux" -Target "F:\Repositorios\Kanux\Kanux"
   ```

4. Corré `node build.js`, abrí el vault y activá **Kanux** en **Settings → Community plugins**.

## Ciclo diario

1. Editá en `src/` o `styles.css`.
2. Generá el bundle:

   ```powershell
   node build.js
   ```

3. En Obsidian, recargá con el comando **Reload app without saving** (`Ctrl+R`).
4. Antes de hacer commit, corré el chequeo completo (build, las cuatro suites, sintaxis de todo `src/` y las reglas del proyecto):

   ```powershell
   node check.js
   ```

   Para correr una sola suite mientras trabajás: `node tests/plugin.test.js`.

## Qué cubre cada suite

| Suite | Prueba |
| --- | --- |
| `helpers` | Utilidades puras de `src/helpers/` |
| `modals` | Ciclo de vida de los campos de la card |
| `plugin` | Operaciones de datos (boards, cards, sync con el vault) |
| `board-view` | Geometría del drag and drop |

Un cambio en `src/helpers/` puede romper cualquiera de las cuatro: corré todas.

## Cómo probar cada flujo a mano

- **Board y Table:** crear un board, agregar cards, arrastrarlas, cambiar a Table y filtrar.
- **Card:** abrir una card, editar la descripción, agregar checklist, imagen y fechas; cerrar y volver a abrir para confirmar que se guardó.
- **Notas:** abrir la nota de la card con **Open note**, editarla fuera del board y ver que el board se actualiza.
- **Plantillas:** crear una con numeración y sacar dos cards; revisar que el código avanza.
- **Dependencias:** hacer que una card bloquee a otra e intentar moverla.
- **Idioma:** cambiar entre English y Español en **Settings → Kanux**.
- **Móvil:** Kanux no es solo de escritorio; si tocás algo de Electron, probalo en el vault desde el celular.

## Problemas comunes

| Síntoma | Causa y solución |
| --- | --- |
| No veo mis cambios | Falta `node build.js` o recargar Obsidian (`Ctrl+R`). |
| Kanux no aparece en Community plugins | El enlace no apunta a la carpeta con `manifest.json`, o falta `main.js` (corré `node build.js`). |
| Se perdió la configuración del plugin | Falta `data.json` en la raíz del repo (paso 2 de la primera vez). |
| Una prueba falla con `Module not found` | Un `require` no usa comillas dobles o la ruta no existe; `build.js` solo entiende `require("./ruta")`. |
| Obsidian marca avisos de CSS | Revisá las reglas de estilo en `AGENTS.md` (sin `!important`, `:has()` ni `clip-path`). |
