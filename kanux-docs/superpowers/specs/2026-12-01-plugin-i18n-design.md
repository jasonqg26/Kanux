# Diseño: Selector de Idioma en Kanux (Inglés / Español v1)

**Fecha:** 2026-12-01
**Estado:** Aprobado para planificación
**Enfoque elegido:** Enfoque A — Helper compartido `t(key, params)` en `src/helpers/i18n.js` + diccionarios por clave semántica (`src/i18n/en.js`, `src/i18n/es.js`).

---

## 1. Propósito y Por Qué

Permitir que cualquier usuario de **Kanux** elija el idioma de toda la interfaz del plugin desde **Ajustes → Kanux** entre **Automático (idioma de Obsidian)**, **English** y **Español** en la versión 1, con cambio inmediato sin reiniciar Obsidian.

El diseño aplica `/ponytail` y `/clean-code`: resuelve toda la superficie de usuario con la mínima plomería posible, preserva intacto el formato persistido en disco/sincronización y deja preparada una estructura limpia para incorporar nuevos idiomas añadiendo un único archivo de diccionario en `src/i18n/`.

---

## 2. Objetivos, No-Objetivos y Anti-Objetivos

### Objetivos
- Añadir el ajuste `language` en `data.json` con valores `"auto" | "en" | "es"` (`"auto"` por defecto) y mostrar un selector desplegable al inicio de `KanuxSettingTab` (`src/settings/settings-tab.js`).
- Localizar al 100% la interfaz visible en inglés (`en`) y español (`es`):
  - Pestaña de ajustes (`settings-tab.js`).
  - Vista de tablero, pantalla inicial de tableros, columnas, tarjetas, barra de herramientas, menús contextuales, drag & drop y presencia (`src/board/`).
  - Vista de tabla y barra/popovers de filtros compartidos (`src/board/table-view.js`, `src/board/table-filters.js`).
  - Los 23 módulos de modales en `src/modals/`, incluyendo exportación PDF (`card-pdf-export.js`) y selector de fechas/calendario (`card-dates-modal.js`).
  - Editor Markdown embebido (`src/editor/embedded-editor.js`).
  - Avisos (`Notice`), diálogos de confirmación/texto, tooltips, `aria-label`, `data-placeholder`, paleta de comandos (`addCommand`) y tooltip del icono lateral (`addRibbonIcon`) en `src/plugin.js`.
  - Formato de fechas (`Intl.DateTimeFormat` en `dates-values.js` y `card-dates-modal.js`) según el idioma activo.
  - Nombres iniciales de elementos creados por el usuario desde la UI cuando usa español (por ejemplo, `Por hacer / En curso / Hecho` al crear un tablero nuevo con listas por defecto, sufijo `(copia)` al duplicar una tarjeta o título inicial de nuevos grupos de checklist).

### No-Objetivos (v1)
- Soportar idiomas distintos a inglés (`en`) y español (`es`) en esta primera entrega.
- Traducir o renombrar tableros, listas, tarjetas, etiquetas o notas ya creadas previamente por el usuario.
- Traducir `README.md` (atribuciones/créditos), `NOTICE` o archivos de licencia protegidos por `AGENTS.md` (Regla 7).

### Anti-Objetivos (fallos inaceptables aunque técnicamente funcionen)
- **Jamás traducir el formato persistido en disco ni el protocolo de sincronización**:
  - Claves de frontmatter (`kanban-card-id`, `kanban-board-id`, `kanban-list-id`, `kanux-card-code`, `kanux-list`, `depends-on`, `completed`, `archived`, `start`, `due`, etc.) y prefijo de tags `kanux/<board>/<list>`.
  - Encabezados `## Details` y `## Checklist` al escribir notas de tarjetas o plantillas (`src/core/card-files.js`, `src/core/card-templates.js`).
  - Línea de enlace `Card: [[...]]` en notas de ítems de checklist.
  - `BOARD_INDEX_MARKER`, comentarios `<!--kanux-lists:...-->`, `<!--kanux-item-id:...-->`, `<!--kanux-checklist-...-->` y la línea `- No cards` en los índices de tablero (`src/core/board-index.js`).
  - Marcador, título y cabecera de tabla de `Kanux Members.md` (`# Kanux Members`, `| Name | ID | Color | Avatar |`) en `src/helpers/members.js`.
  - `DEFAULT_CHECKLIST_TITLE = "Checklist"` como respaldo interno del parser/serializador (`src/helpers/constants.js`, `src/helpers/checklists.js`).
  - Valores enum persistidos en `data.json` (`"board"`, `"table"`, `"obsidian"`, `"compact"`, `"all"`, `"overdue"`, `"none"`, `"warn"`, `"block"`, etc.) o el protocolo/namespace `"taskdeck"` de `src/core/sync-deck.js`.
  - *Motivo crítico:* modificar cualquiera de estos tokens al escribir rompería `diskSignatures`, `indexSignatures` y `membersFileSignature`, provocando conflictos falsos y reescrituras infinitas entre dispositivos configurados en distinto idioma.
- **Jamás usar emojis** en diccionarios, `Notice`, diálogos ni respaldos de UI (`AGENTS.md`, Regla 5).
- **Jamás introducir dependencias externas** ni APIs de Node.js (`fs`, `path`, `os`) en `src/`.

---

## 3. Restricciones Técnicas del Repositorio

1. **Bundler propio (`build.js`)**: solo transforma llamadas `require("...")` relativas con **comillas dobles** (`/require\("([^"]+)"\)/g`) hacia archivos `.js`. Todo `require` relativo dentro de `src/` debe usar comillas dobles y extensiones `.js` (sin `import` ESM ni `require` de `.json`).
2. **Compatibilidad (`minAppVersion: "1.5.0"`, `isDesktopOnly: false`) y determinismo en tests**:
   - `obsidian.getLanguage()` se introdujo en Obsidian `1.8.0`. En versiones anteriores (`1.5.0`–`1.7.x`) el idioma se consulta en `window.localStorage.getItem("language")` o `window.moment.locale()`.
   - En entornos Node.js sin ventana ni datos de Obsidian (`tests/*.test.js`), la autodetección **no debe** leer `navigator.language` ni el locale del sistema operativo; debe devolver `"en"` para que las 4 suites de prueba sigan siendo deterministas en cualquier máquina.
3. **Finales de línea (`AGENTS.md`, Regla 6)**:
   - Archivos nuevos (`src/helpers/i18n.js`, `src/i18n/en.js`, `src/i18n/es.js`, documentación en `kanux-docs/`) y archivos existentes en **LF** conservan **LF**.
   - Archivos heredados en **CRLF** (`src/plugin.js`, `src/settings/settings-tab.js`, `styles.css`, `tests/helpers.test.js`, etc.) conservan **CRLF** sin mezclar finales de línea.
4. **Estilos (`styles.css`)**: verificar que el selector `content: attr(data-placeholder)` (`styles.css:5301`) siga alimentándose mediante `data-placeholder` traducido desde JS en `details-block-editor.js`, sin textos literales en CSS ni propiedades prohibidas.

---

## 4. Enfoques Evaluados y Elección

| Enfoque | Descripción | Decisión | Motivo |
| --- | --- | --- | --- |
| **A (Elegido)** | Helper `t(key, params)` + estado de idioma resuelto en `src/helpers/i18n.js` y diccionarios `src/i18n/en.js`, `src/i18n/es.js` | **Elegido** | Evita pasar `plugin` por decenas de constructores de modales y utilidades puras (`shortDateLabel`, `dateRangeLabel`, `TextPromptModal`, `confirmAction`), mantiene claves semánticas sin ambigüedad y permite validar paridad `en`/`es` por test. |
| **B** | Método de instancia `plugin.t(key, params)` inyectado en cada vista, modal y helper | Descartado | Obliga a cambiar las firmas de utilidades puras y modales que hoy solo reciben `app` o primitivos; multiplica la plomería y rompe firmas públicas en `helpers.js`. |
| **C** | Diccionario indexado por frase literal en inglés (`t("Open board")`) | Descartado | Frases idénticas en inglés (`"Open"`, `"Clear"`, `"Board"`) requieren traducciones distintas según contexto; cualquier cambio tipográfico en inglés rompe la traducción en silencio. |

---

## 5. Diseño Detallado

### 5.1 Módulo `src/helpers/i18n.js` y Diccionarios `src/i18n/{en,es}.js`
- `src/i18n/en.js` y `src/i18n/es.js` exportan objetos planos (o agrupados y aplanables) indexados por claves jerárquicas semánticas (`plugin.*`, `settings.*`, `core.*`, `dates.*`, `numbering.*`, `board.*`, `table.*`, `filters.*`, `modals.*`, `editor.*`, `pdf.*`).
- `src/helpers/i18n.js` (re-exportado desde `src/helpers.js` y documentado en `kanux-docs/HELPERS-CATALOG.md`) expone:
  - `SUPPORTED_LANGUAGES = ["auto", "en", "es"]`
  - `LOCALE_DICTIONARIES = { en, es }`
  - `normalizeLanguageSetting(value)` → devuelve `"auto"`, `"en"` o `"es"` (`"auto"` si el valor no es válido).
  - `normalizeLocaleCode(raw)` → devuelve `"es"` si `String(raw || "").trim().toLowerCase()` empieza por `"es"` (`"es"`, `"es-ES"`, `"es-MX"`, `"es-419"`), y `"en"` en cualquier otro caso.
  - `detectObsidianLocale(obsidianGetLanguage)` → prueba en orden:
    1. `obsidianGetLanguage()` si se pasa como función (o `obsidian.getLanguage()` si existe),
    2. `window.localStorage.getItem("language")` (con `try/catch` seguro),
    3. `window.moment.locale()`,
    4. respaldo `"en"`.
  - `resolveLocale(setting, detectedLocale)` → si `setting` es `"en"` o `"es"`, lo devuelve; si es `"auto"`, devuelve `normalizeLocaleCode(detectedLocale)`.
  - `setLocale(locale)` / `getLocale()` → actualiza y consulta el idioma activo (`"en"` o `"es"`).
  - `t(key, params)` → obtiene la plantilla en `LOCALE_DICTIONARIES[activeLocale][key]`, con respaldo a `LOCALE_DICTIONARIES.en[key]` y finalmente `key`. Sustituye `{token}` con `params[token]` tratando `0` y `""` como valores válidos (`params[token] === undefined || params[token] === null ? "" : String(params[token])`).

### 5.2 Persistencia y Cambio en Caliente en `KanuxPlugin` y `KanuxSettingTab`
- `DEFAULT_DATA` (`src/helpers/constants.js`) incorpora `language: "auto"`.
- `loadPluginData()` (`src/core/plugin-data.js`) normaliza `this.data.language = normalizeLanguageSetting(this.data.language)`.
- `KanuxPlugin` (`src/plugin.js`) añade:
  - `resolveActiveLanguage()`: resuelve el locale efectivo combinando `this.data.language` y `detectObsidianLocale(getLanguage)`.
  - `applyLanguageSetting()`: llama a `setLocale(this.resolveActiveLanguage())`.
  - `registerCommands()`: registra los 8 comandos (`open-board`, `add-card-to-first-list`, `undo-last-change`, `switch-board`, `toggle-view-mode`, `quick-add-card`, `create-card-from-current-note`, `open-archived-cards`). Antes de cada `this.addCommand(...)`, ejecuta `if (typeof this.removeCommand === "function") this.removeCommand(id)` para actualizar nombres sin duplicar comandos ni perder los atajos de teclado del usuario (que Obsidian asocia por `kanux:<id>`).
  - `refreshLocalizedChrome()`: actualiza `aria-label` de `this.ribbonIconEl` y ejecuta `this.registerCommands()`.
  - `setLanguage(mode)`: valida con `normalizeLanguageSetting(mode)`, guarda en `this.data.language`, persiste con `await this.saveData(this.data)`, aplica el idioma con `this.applyLanguageSetting()`, llama `this.refreshLocalizedChrome()` y `this.refreshViews()`.
- En `onload()`, `this.applyLanguageSetting()` se ejecuta justo después de `await this.loadPluginData()`, antes de crear el icono del ribbon y registrar los comandos.
- En `KanuxSettingTab.display()` (`src/settings/settings-tab.js`), justo al inicio de la sección general/tablero se coloca el selector desplegable de idioma (`Automático (idioma de Obsidian)`, `English`, `Español`). Al cambiar, llama `await this.plugin.setLanguage(value)` y `this.redisplayPreservingScroll()`.
- **Limpieza (`/ponytail`)**: `KanuxSettingTab.prototype.renderAppearance` (`src/settings/settings-tab.js:262-479`) es código muerto sin ningún llamador en `src/` ni `tests/` (la personalización vive en `BoardAppearanceModal`); se elimina en lugar de traducir 218 líneas obsoletas.

### 5.3 Tablas Estáticas y Parámetros por Defecto
Toda constante de módulo que hoy evalúa texto visible al cargarse el archivo debe pasar a resolución dinámica al momento de renderizar o invocar:
- `CODE_SEPARATORS` (`src/helpers/numbering.js`): convertir `label` en getter enumerable por entrada (`get label() { return t(...); }`) para mantener compatibilidad exacta con consumidores existentes.
- `DEPENDENCY_LEVELS` (`src/modals/dependency-level-picker.js`): convertir `title` y `summary` en getters dinámicos.
- `UNTITLED_CARD` (`src/core/card-dependencies.js`) y `UNTITLED_TEMPLATE` (`src/core/card-templates.js`): reemplazar por funciones/llamadas `t(...)` en cada punto de uso.
- Opciones de filtros/orden (`table-filters.js`), columnas (`table-view.js`), presets/modos de apariencia (`board-appearance-modal.js`), barras de herramientas (`details-embedded-editor.js`, `details-block-editor.js`), formatos PDF (`card-pdf-export.js`) y valores por defecto de `VaultFolderSuggestModal`, `confirmAction` y `alertAction` (`prompt-modals.js`): resolver sus textos por defecto dentro de la función/constructor usando `t(...)`.

### 5.4 Tolerancia de Lectura en Español sin Alterar Escritura Canónica
- `src/helpers/markdown.js` (`CARD_SECTION_HEADINGS` y `parseCardMarkdown`) y `src/core/card-ops.js` (`linkExistingNoteAsCard`) aceptan también encabezados escritos manualmente en español (`Detalles`, `Lista de verificación`, `Lista de tareas`, `Tareas`) al **leer**, manteniendo `## Details` y `## Checklist` al **escribir**.
- `src/helpers/members.js` (`parseMembersNote`) salta cabeceras escritas a mano en español (`Nombre` + `ID`/`Email`/`Correo`) además de las inglesas, manteniendo `serializeMembersNote` canónico.
- `src/helpers/checklists.js` (`stripManagedChecklistHeader`) tolera `Tarjeta: [[...]]` al leer además de `Card: [[...]]`, manteniendo `Card: [[...]]` al escribir.
- `src/helpers/dates-values.js` (`parseBoolean`) puede aceptar `"si"`, `"sí"` y `"hecho"` en lectura manual sin cambiar escritura (`"true"` / `"false"`).

### 5.5 Qué Queda para el Plan de Implementación
La descomposición exacta de claves del diccionario, la lista completa de archivos a modificar por tarea, el orden TDD paso a paso y las pruebas que garantizan paridad `en`/`es`, comportamiento en caliente e integridad del formato Markdown se detallan en `kanux-docs/superpowers/plans/2026-12-01-plugin-i18n.md`.
