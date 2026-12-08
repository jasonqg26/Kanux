# Board List Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir guardar la estructura de listas de un tablero como plantilla reutilizable en `data.json`, elegirla al crear nuevos tableros con vista previa de columnas y administrarla desde Ajustes.

**Architecture:** Se extiende `DEFAULT_DATA` con `listTemplates` normalizados en `plugin-data.js` y operaciones CRUD/creación en `board-ops.js` siguiendo el mismo patrón de `appearancePresets`. `CreateBoardModal` incorpora un selector de listas iniciales con vista previa de chips, `BoardView` y `KanuxPlugin` exponen la acción para guardar plantillas desde cualquier tablero, y `KanuxSettingTab` permite renombrarlas o eliminarlas.

**Tech Stack:** JavaScript CommonJS (Obsidian Plugin API, `minAppVersion: "1.5.0"`), CSS aislado bajo prefijo `.ot-*`, diccionarios i18n `en`/`es`, suites nativas con `assert` de Node.js.

**Spec:** `kanux-docs/superpowers/specs/2026-12-03-board-list-templates-design.md`

## Global Constraints

- Prohibido usar APIs de Node.js (`fs`, `path`, `os`) en `src/` o editar `main.js` manualmente (`node build.js` lo genera).
- Prohibido usar `!important`, `:has()` o `clip-path` en `styles.css`, ni emojis en textos de interfaz (`AGENTS.md`, Reglas 3 y 5).
- Mantener paridad estricta de claves entre `src/i18n/en.js` y `src/i18n/es.js`.
- Respetar finales de línea actuales por archivo (`LF` vs `CRLF`) sin mezclarlos.
- Conservar el payload `{ name, parentFolder }` en `CreateBoardModal` cuando se usa la opción predeterminada y no añadir `.ot-input` al `<select>` nuevo.

## Review Focus

- Guardar como plantilla un tablero sin listas (`lists: []`) debe rechazarse con aviso accionable sin persistir una plantilla vacía.
- Crear dos tableros desde la misma plantilla debe generar `uid("list")` distintos en cada tablero y conservar `cardIds: []` y `collapsed: false`.
- Sobrescribir una plantilla existente con distinto uso de mayúsculas/minúsculas debe pedir confirmación en el flujo interactivo y actualizar la entrada sin duplicarla.
- Renombrar una plantilla al nombre de otra plantilla distinta debe rechazarse sin sobrescribir la otra en silencio.
- Abrir el menú del tablero desde teclado (`clientX === 0 && clientY === 0`) debe anclar el `Menu` al botón en vez de a `(0, 0)`.

---

### Task 1: Diccionarios i18n, normalización en `plugin-data.js` y operaciones en `board-ops.js`

**Files:**
- Modify: `src/helpers/constants.js`
- Modify: `src/i18n/en.js`
- Modify: `src/i18n/es.js`
- Modify: `src/core/plugin-data.js`
- Modify: `src/core/board-ops.js`
- Test: `tests/plugin.test.js`
- Test: `tests/helpers.test.js`

**Interfaces:**
- Produces:
  - `DEFAULT_DATA.listTemplates: Array<{ id: string, name: string, lists: Array<{ title: string, color: string, wipLimit: number }>, createdAt: string }>`
  - `plugin.normalizeListTemplates(templates) -> Array<ListTemplate>`
  - `plugin.getListTemplates() -> Array<ListTemplate>`
  - `plugin.saveBoardListTemplate(boardId, name) -> Promise<ListTemplate | null>`
  - `plugin.saveBoardListsAsTemplatePrompt(boardId) -> void`
  - `plugin.renameListTemplate(templateId, name) -> Promise<boolean>`
  - `plugin.deleteListTemplate(templateId) -> Promise<boolean>`
  - `plugin.createBoard(name, options?: { parentFolder?: string, listTemplateId?: string, emptyLists?: boolean }) -> Promise<void | null>`

- [ ] **Step 1: Write failing tests in `tests/plugin.test.js`**
  Add unit tests covering:
  - `testLoadPluginDataNormalizesListTemplates()`
  - `testSaveRenameDeleteListTemplatesAndEmptyBoardGuard()`
  - `testCreateBoardFromListTemplateAndEmptyListsOption()`
- [ ] **Step 2: Run tests to verify RED**
  Run: `node tests\plugin.test.js`
  Expected: FAIL (`getListTemplates` / `saveBoardListTemplate` not defined)
- [ ] **Step 3: Add i18n keys (`en.js`, `es.js`), `DEFAULT_DATA.listTemplates`, `normalizeListTemplates`, and `board-ops.js` methods**
- [ ] **Step 4: Run `tests/helpers.test.js` and `tests/plugin.test.js` to verify GREEN**
  Run: `node tests\helpers.test.js; node tests\plugin.test.js`
  Expected: PASS (`helpers tests passed` and `plugin tests passed`)

---

### Task 2: Selector de plantillas de listas y vista previa en `CreateBoardModal`

**Files:**
- Modify: `src/modals/prompt-modals.js`
- Modify: `styles.css`
- Test: `tests/modals.test.js`

**Interfaces:**
- Consumes: `plugin.getListTemplates()`, `plugin.data.seedDefaultLists`
- Produces: `CreateBoardModal` submitting `{ name, parentFolder }` (default), `{ name, parentFolder, emptyLists: true }` (`__empty__`), or `{ name, parentFolder, listTemplateId }` (`tpl:<id>`).

- [ ] **Step 1: Write failing test in `tests/modals.test.js`**
  Add `testCreateBoardModalListTemplateSelectionAndPreview()` testing default chips, empty board selection (`emptyLists: true`), saved template selection (`listTemplateId` + color/WIP chips), and localized strings.
- [ ] **Step 2: Run test to verify RED**
  Run: `node tests\modals.test.js`
  Expected: FAIL (`.ot-board-template-select` not found)
- [ ] **Step 3: Implement `renderListTemplateSection` in `CreateBoardModal` (`src/modals/prompt-modals.js`) and scoped CSS in `styles.css`**
- [ ] **Step 4: Run `tests/modals.test.js` to verify GREEN**
  Run: `node tests\modals.test.js`
  Expected: PASS (`modal tests passed`)

---

### Task 3: Menú del tablero en `BoardView`, comando en `plugin.js` y gestión en `KanuxSettingTab`

**Files:**
- Modify: `src/board/board-view.js`
- Modify: `src/plugin.js`
- Modify: `src/settings/settings-tab.js`
- Modify: `styles.css`
- Modify: `kanux-docs/ARCHITECTURE.md`
- Test: `tests/board-view.test.js`
- Test: `tests/plugin.test.js`

**Interfaces:**
- Consumes: `plugin.saveBoardListsAsTemplatePrompt(boardId)`, `plugin.getListTemplates()`, `plugin.renameListTemplate(id, name)`, `plugin.deleteListTemplate(id)`

- [ ] **Step 1: Write failing tests in `tests/board-view.test.js` and `tests/plugin.test.js`**
  Add tests verifying:
  - `BoardView.prototype.buildBoardToolbarTitle` renders `.ot-toolbar-board-menu` and `showBoardMenu` exposes the save-list-template item anchored safely on keyboard/mouse events.
  - `KanuxPlugin.prototype.registerCommands` registers `save-board-list-template`.
  - `KanuxSettingTab.prototype.renderListTemplatesSetting` renders saved templates and invokes rename/delete.
- [ ] **Step 2: Run tests to verify RED**
  Run: `node tests\board-view.test.js; node tests\plugin.test.js`
  Expected: FAIL
- [ ] **Step 3: Implement UI wiring in `board-view.js`, `plugin.js`, `settings-tab.js`, `styles.css`, and update `kanux-docs/ARCHITECTURE.md`**
- [ ] **Step 4: Build bundle and run full validation suite (`AGENTS.md` Rule 4)**
  Run: `node build.js`, all 4 test suites, `node --check` recursive, `git diff --check`, forbidden-API/CSS check, and line-ending check.
  Expected: All checks pass with exit code 0.
