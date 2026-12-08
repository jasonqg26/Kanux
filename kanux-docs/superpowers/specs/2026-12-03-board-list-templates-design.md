# Diseño: Plantillas de Listas para Tableros

**Fecha:** 2026-12-03
**Tamaño estimado:** Cambio pequeño y acotado
**Estado:** Aprobado
**Enfoque elegido:** Opción 1 — Persistir `listTemplates` en `data.json` siguiendo el patrón de `appearancePresets`.

---

## 1. Propósito y Por Qué

Cuando un usuario gestiona varios proyectos con el mismo flujo de columnas, hoy debe recrear manualmente cada lista, color y límite WIP en cada tablero nuevo. Esta funcionalidad permite guardar la estructura de listas de cualquier tablero existente como plantilla reutilizable y elegirla en un clic al crear nuevos tableros.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

- **Objetivos**:
  - Guardar las listas de un tablero existente como plantilla con nombre (conservando orden, título, color y `wipLimit`, sin tarjetas ni estado plegado).
  - Elegir una plantilla de listas (con vista previa compacta de sus columnas), las listas predeterminadas o un tablero vacío desde `CreateBoardModal`.
  - Gestionar plantillas guardadas (renombrar y eliminar) desde `Ajustes → Tablero`.
  - Soportar localización completa (`en` y `es`) con paridad en `src/i18n/`.
- **No-Objetivos**:
  - Incluir tarjetas iniciales o plantillas de tarjetas (`<board>/templates/`) dentro de la plantilla de listas.
  - Sincronizar plantillas mediante notas Markdown sueltas en la bóveda.
- **Anti-Objetivos**:
  - Reutilizar `id` de listas entre tableros (cada tablero nuevo debe generar `uid("list")` propios para no cruzar referencias).
  - Usar emojis en avisos, menús o diálogos (`AGENTS.md`, Regla 5) o romper firmas de tests existentes.

---

## 3. Restricciones

- Mantener compatibilidad móvil (`isDesktopOnly: false`), sin APIs de Node (`fs`, `path`, `os`) y sin CSS prohibido (`!important`, `:has()`, `clip-path`).
- Respetar finales de línea existentes por archivo (`LF` en archivos nuevos y `LF` existentes; conservar `CRLF` donde el archivo aún esté en `CRLF`, p. ej. `src/core/board-ops.js`, `src/modals/prompt-modals.js`, `src/settings/settings-tab.js`, `styles.css`).
- Conservar la compatibilidad de `CreateBoardModal` con mocks existentes en `tests/modals.test.js` (no añadir `.ot-input` al `<select>` nuevo y mantener el payload `{ name, parentFolder }` cuando se usa la opción predeterminada).

---

## 4. Enfoques Evaluados

| Enfoque | Resumen y compromisos | Decisión |
| --- | --- | --- |
| **1. `listTemplates` en `data.json`** | Mismo patrón que `appearancePresets`: lectura instantánea al crear tablero, mínimo código nuevo y cero archivos extra en la bóveda. Vive en la configuración del plugin. | **Elegido** |
| **2. Nota Markdown en la bóveda** | Similar a `Kanux Members.md`: editable como texto plano, pero añade archivo administrativo visible y lógica extra de parseo y conflictos en `vault-sync.js`. | Descartado |
| **3. Clonar directo de otro tablero vivo** | Sin plantillas con nombre; si el tablero original cambia o se elimina, se pierde el molde base. | Descartado |

---

## 5. Decisiones Cerradas y Decisiones de Implementación

### Acordado con el usuario
- La plantilla guarda únicamente la estructura de columnas (orden, nombre, color y límite WIP), empezando sin tarjetas.
- El almacenamiento vive en `data.json` del plugin.

### Decisiones del implementador (abiertas a ajuste)
1. **Modelo de datos (`src/helpers/constants.js`, `src/core/plugin-data.js`)**:
   - `DEFAULT_DATA.listTemplates = []`.
   - Cada entrada normalizada: `{ id, name, lists: [{ title, color, wipLimit }], createdAt }`, descartando plantillas sin listas válidas.
2. **Operaciones (`src/core/board-ops.js`)**:
   - `getListTemplates()`, `saveBoardListTemplate(boardId, name)` (actualiza si coincide el nombre tras confirmar reemplazo; avisa con `Notice` accionable si el tablero no tiene listas), `renameListTemplate(templateId, name)` y `deleteListTemplate(templateId)`.
   - `saveBoardListsAsTemplatePrompt(boardId)` abre `TextPromptModal` (sugiriendo el nombre del tablero) y confirma antes de sobrescribir si ya existe una plantilla con ese nombre.
   - `createBoard(name, options)` acepta `options.listTemplateId` y `options.emptyLists`:
     - Si `listTemplateId` coincide con una plantilla guardada, crea sus listas con nuevos `uid("list")`, colores limpios (o `defaultListColor(index)`), `wipLimit` limpio y `cardIds: []`.
     - Si `emptyLists === true`, crea el tablero sin listas independientemente de `seedDefaultLists`.
     - En caso contrario, mantiene el comportamiento actual de `seedDefaultLists`.
3. **Superficies de interfaz**:
   - **Guardar plantilla**: opción *"Guardar listas como plantilla…"* en el menú `...` de cada tarjeta de tablero en el inicio (`showBoardMenu` en `src/board/board-view.js`), botón `...` de menú del tablero junto al título en la barra superior del tablero activo (reutilizando `showBoardMenu`) y comando en la paleta (`save-board-list-template` en `src/plugin.js`).
   - **Elegir al crear tablero (`CreateBoardModal` en `src/modals/prompt-modals.js`)**: selector `.ot-board-template-select` debajo del nombre del tablero con opciones *Predeterminado*, *Tablero vacío* (cuando `seedDefaultLists !== false`) y cada plantilla guardada, acompañado de una vista previa compacta de chips (`color dot + nombre + WIP`) con las listas que se crearán.
   - **Gestionar plantillas (`src/settings/settings-tab.js`)**: bloque bajo el ajuste de listas iniciales en la sección *Tablero* para ver las plantillas guardadas con resumen de columnas y botones *Renombrar* / *Eliminar*.
