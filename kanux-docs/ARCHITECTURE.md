# Arquitectura de `src/`

Mapa de módulos para mantener la responsabilidad única al escalar. Antes de crear un archivo nuevo, revisa si la responsabilidad ya tiene módulo.

## Distribución de carpetas

```
src/
  plugin.js          Entrada del bundler: ciclo de vida, comandos, undo y refresco de vistas.
  board-view.js      Barrel → src/board/board-view.js (los tests y consumidores importan aquí).
  modals.js          Barrel → src/modals/ (una sola ruta de import para los modales).
  helpers.js         Barrel → src/helpers/ (constantes y utilidades puras compartidas; ver la tabla de abajo).
  helpers/           Submódulos de helpers por dominio (fechas, etiquetas, miembros, dependencias, numeración, DOM, checklists, markdown, i18n).
  i18n/              Diccionarios de interfaz (`en.js`, `es.js`) consumidos por `helpers/i18n.js`.
  core/              Lógica del plugin: datos, persistencia y sync.
  board/             Vista de tablero/tabla (BoardView).
  modals/            Modales y sus campos.
  editor/            Integración del editor Markdown embebido de Obsidian.
  settings/          Pestaña de ajustes del plugin.
```

`helpers.js`, `modals.js` y `board-view.js` permanecen en la raíz porque son la superficie pública que importan los tests y el resto de módulos.

## Convención de mixins

`KanuxPlugin` y `BoardView` son clases grandes por diseño (una API única para vistas, modales y tests). Cada responsabilidad vive en un módulo que exporta un objeto de métodos (`xxxMethods`), y la clase los mezcla con `Object.assign(Class.prototype, ...)`:

- Los cuerpos de los métodos usan `this` y llaman a otros métodos vía `this.metodo(...)`, así el despacho sigue siendo dinámico (los tests hacen stub de métodos de instancia y debe seguir funcionando).
- Un método vive en exactamente un módulo; no dupliques nombres entre mixins (el último `Object.assign` ganaría en silencio).
- Las constantes de un dominio viven en su módulo, no en el shell.

## Núcleo del plugin (`src/core/`)

Mezclados en `KanuxPlugin.prototype` desde `plugin.js`:

| Módulo | Responsabilidad |
| --- | --- |
| `plugin-data.js` | Carga y normalización de data.json: boards, cards, labels, assignees, `listTemplates` y migraciones. |
| `appearance.js` | Apariencia: normalización, overrides por board, presets integrados/custom y fondos importados. |
| `board-ops.js` | Búsquedas (`getBoard`/`findList`…), CRUD de boards/listas, plantillas de listas (`listTemplates`), límites WIP y plegado local de columnas. |
| `card-dependencies.js` | Dependencias de card y de checklist: resolución del gate, descripción de la card referenciada y la confirmación previa a la acción. |
| `card-ops.js` | CRUD de cards, completado, archivado, duplicado, movimiento entre tableros, vinculación de notas existentes, borrado de labels y snapshots de undo. |
| `card-templates.js` | Plantillas de card: lectura y escritura de las notas de `<board>/templates/`, captura desde una card, creación de cards a partir de ellas, el contador que asigna `kanux-card-code`, y apertura y borrado de la plantilla misma. |
| `card-files.js` | Persistencia de notas de card: rutas, carpeta por defecto (`defaultBoardsFolder`), conservación de carpetas personalizadas, frontmatter/tags, escritura con concurrencia optimista y notas de checklist items. |
| `board-index.js` | Índices generados por board: escritura/adopción, restauración de boards (incluyendo reubicación offline de carpetas) y limpieza. |
| `vault-sync.js` | Reconciliación con el vault: seguimiento de `rename`, relocalización offline por id, import de notas (incluyendo notas movidas fuera del tablero), poda de boards/cards, dedupe y migración de media. |
| `members.js` | Miembros del vault (`Kanux Members.md`), normalización, avatares y fusión con Sync Deck y asignaciones en cards. |
| `sync-deck.js` | Integración Sync Deck: bridge, presencia, locks de card, miembros y límite de boards. |
| `vault-decorations.js` | Colores de listas en el explorador de archivos y grupos de color del grafo. |
| `completion-sound.js` | Sonido de completado embebido (token que `build.js` reemplaza). |

`plugin.js` conserva solo el ciclo de vida (onload/onunload), los comandos de paleta, la pila de undo, `savePluginData`, `refreshViews` y `activateView`.

## Utilidades compartidas (`src/helpers/`)

`src/helpers.js` actúa como barrel público re-exportando todas las constantes y funciones puras desde diez submódulos acíclicos por dominio:

| Módulo | Responsabilidad |
| --- | --- |
| `constants.js` | Constantes globales, paletas de colores, `DEFAULT_APPEARANCE` y `DEFAULT_DATA`. |
| `dates-values.js` | Utilidades base (`clone`, `uid`, `textLine`, `cleanColor`), fechas (`matchesDateFilter`, etc.), rutas e imágenes. |
| `labels.js` | Normalización y formato de etiquetas, y apariencia de etiquetas/códigos (`normalizeCodeLook`, `normalizeLabelLook`). |
| `members.js` | Identificadores de miembros, colores deterministas, lectura/escritura de `Kanux Members.md` e iniciales. |
| `dependencies.js` | Normalización, serialización y resolución de `dependencyGate`. |
| `numbering.js` | Numeración incremental de plantillas, códigos de card y detección de placeholders. |
| `dom.js` | Constructores DOM, chips de código, píldoras de etiquetas, iconos de Obsidian y helpers de arrastre. |
| `checklists.js` | Parseo, normalización, serialización, estadísticas y limpieza de checklists y notas enlazadas. |
| `markdown.js` | Lectura de secciones H2, `parseCardMarkdown`, `encodeListMeta` y `decodeListMeta`. |
| `i18n.js` | Resolución de idioma (`auto` / `en` / `es`), autodetección desde Obsidian y traductor `t(key, params)` sobre `src/i18n/`. |

## Vista de tablero (`src/board/`)

Mezclados en `BoardView.prototype` desde `board/board-view.js`:

| Módulo | Responsabilidad |
| --- | --- |
| `board-view.js` | Shell de la vista: ciclo de vida, orquestación del render, toolbar (incluyendo toggle de filtros en Board), home de boards y selector de modo. |
| `board-appearance.js` | Aplicación de la apariencia activa al root (variables CSS, clases, fondo). |
| `list-cards.js` | Render del modo tablero: columnas plegables, indicadores WIP, cards, composers, badges, avatares y menús contextuales (archivar, duplicar, mover de tablero). |
| `card-drag.js` | Drag & drop de cards: placeholder, auto-scroll, animación de reflow y commit del drop. |
| `table-view.js` | Vista de tabla: columnas configurables, filas, celdas editables inline y composer. |
| `table-filters.js` | Filtros compartidos por Board y Table: estado por board, barra de controles, búsqueda/orden, filtros de miembro/fecha/archivado y popover anclado. |
| `presence.js` | Cursores en vivo (SyncDeck) e insignias de lock por card. |

## Modales (`src/modals/`)

`src/modals.js` es solo un barrel: re-exporta la superficie pública para que los consumidores mantengan una única ruta de import (`require("./modals")`).

| Módulo | Responsabilidad |
| --- | --- |
| `card-modal.js` | Shell del editor de card: estado local, lock colaborativo, ciclo de guardado y cableado de campos. |
| `card-details-field.js` | Orquestador del campo de descripción: estado de borrador, autoguardado, drag/drop de archivos y delegación al editor activo o vista previa. |
| `details-preview.js` | Vista de lectura de detalles: `MarkdownRenderer`, imágenes inline con resize/copia/grid, clamp *Show more* y click-to-edit. |
| `details-heading-markers.js` | Marcadores `#` de live-preview para encabezados en el editor por bloques. |
| `details-embedded-editor.js` | Montaje del editor CodeMirror 6 embebido de Obsidian, su toolbar y colocación inline/panel lateral. |
| `details-block-editor.js` | Editor WYSIWYG por bloques (`contenteditable`), autoformato, atajos, drag-reorder de imágenes e inserción en cursor. |
| `card-detail-images.js` | Imágenes del campo de detalles: tamaño, resize interactivo, portapapeles e inserción de archivos. |
| `card-checklist-field.js` | Campo de checklists: grupos plegables con descripción, dependencias plegadas, drag & drop de items y de grupos (con vista compacta durante el arrastre), sub-lista plegable de completados, notas por item y miembros. |
| `card-dependencies-field.js` | Editor de dependencias compartido por la card y cada grupo de checklist. Avisa a su dueño de cada cambio para que un resumen dibujado fuera del campo siga siendo cierto. |
| `dependency-level-picker.js` | Los tres niveles de bloqueo: cómo se presentan y el popover que los intercambia. |
| `card-picker-modal.js` | Selector de una card del vault, con búsqueda por título y ubicación. |
| `board-list-picker-modal.js` | Selectores rápidos de tablero y lista: `BoardSwitchModal`, `MoveCardToBoardModal` y `QuickAddCardModal`. |
| `archived-cards-modal.js` | Gestor de cards archivadas por board: búsqueda, restauración, apertura y eliminación individual o en lote. |
| `member-picker-popover.js` | Popover anclado para asignar miembros a cards y checklists y renderizar avatares. |
| `card-template-modal.js` | Editor de plantillas de card, con el chrome del modal de card: título, lista destino, etiquetas, miembros, numeración (prefijo, separador, contador y dígitos, con vista previa de la próxima card dibujada con el aspecto del tablero), descripción rellenable y checklists. |
| `card-template-library-modal.js` | Las plantillas del tablero: abrir su nota, reiniciar su numeración, borrarlas y crear una nueva. |
| `card-pdf-export.js` | Export de la card a PDF seguro para el vault. |
| `card-dates-modal.js` | Selector de fechas de inicio/vencimiento. |
| `label-picker-modal.js` | Selección y edición de etiquetas. |
| `list-color-modal.js` | Selector de color compartido por listas y checklists. |
| `board-appearance-modal.js` | Customize: ajustes de apariencia del tablero con una franja de vista previa dibujada por las mismas reglas que el tablero (variables y clases de `board-appearance.js`), secciones por superficie (fondo, cards, códigos de card, columnas, tipografía), commits con debounce para los sliders, foco y scroll conservados al redibujar, y confirmación antes de reemplazar o reiniciar el aspecto. |
| `prompt-modals.js` | Prompts de texto y confirmaciones reutilizables. |
| `vault-suggest-modals.js` | Pickers difusos sobre archivos del vault. |
| `about-modal.js` | Panel de créditos. |
| `details-markdown.js` | Conversión Markdown ↔ HTML del subconjunto WYSIWYG, autoformato y segmentación de detalles (funciones puras). |
| `modal-ui.js` | Utilidades pequeñas de DOM/imagen y constantes de timing compartidas por los modales; incluye `choiceGroup`, un grupo de opciones excluyentes dibujado como botones con semántica y teclado de radio. |

## Editor y ajustes

Módulos independientes, no mixins: cada uno exporta su propia clase.

| Módulo | Responsabilidad |
| --- | --- |
| `editor/embedded-editor.js` | Editor Markdown embebido de Obsidian dentro del campo de descripción: montaje, `Scope` de teclas y desmontaje. Se apoya en APIs internas, así que verifica su disponibilidad en tiempo de ejecución y devuelve `null` para que el llamador use el editor inline. |
| `settings/settings-tab.js` | Pestaña de ajustes del plugin (`PluginSettingTab`): acceso a boards, carpeta por defecto para nuevos boards (`VaultFolderSuggestModal`), miembros del vault, sync, preferencias y versión. Incluye su propio `VaultImageSuggestModal` porque solo lo usa el selector de fondo de esta pestaña; si un segundo consumidor lo necesita, se mueve a `modals/`. |

## Grafo de código (Graphify)

El proyecto usa [Graphify](https://github.com/Graphify-Labs/graphify) para mantener un grafo de conocimiento local en `graphify-out/` (ignorado por Git en `.gitignore` y acotado mediante `.graphifyignore` para excluir `main.js`, `node_modules/` y assets). Tras cambios estructurales, regenera el grafo con `graphify update . --force`.

## Pruebas (`tests/`)

Cuatro suites sin dependencias externas: cada una hace stub del módulo `obsidian` con `Module._load` y corre con `node tests/<archivo>`. **Las cuatro son parte de la validación obligatoria** (ver `AGENTS.md`); un cambio en `helpers.js` puede romper cualquiera.

| Suite | Cubre |
| --- | --- |
| `helpers.test.js` | Utilidades puras de `helpers.js`: round-trips de Markdown, checklists, dependencias, numeración e iconos. |
| `modals.test.js` | Ciclo de vida de los campos de card: borradores de descripción, autoguardado, notas de checklist y formateo Markdown. |
| `plugin.test.js` | Operaciones sobre datos del plugin: rename/borrado de boards, el gate de dependencias en `moveCard` y el contador de plantillas. |
| `board-view.test.js` | Geometría del drag & drop: anclas de drop, auto-scroll en los bordes y selección de la card destino. |

Los stubs de `obsidian` son mínimos por diseño: si una prueba necesita una API nueva, se agrega al stub de esa suite, no a un helper compartido.

## Reglas al escalar

- Un archivo nuevo por responsabilidad nueva; no dejar crecer un módulo por conveniencia.
- Los constructores de campos pesados de `CardModal` viven fuera de la clase como funciones `build*(modal, ...)`; la clase solo conserva delegados de una línea.
- Lógica pura y reutilizable va a `src/helpers/` y se re-exporta en `helpers.js` (con pruebas en `helpers.test.js`); lógica pura exclusiva de los modales va a `src/modals/details-markdown.js` o `modal-ui.js`.
- Nuevos métodos de `KanuxPlugin`/`BoardView` van al mixin de su responsabilidad (o a uno nuevo), nunca de vuelta al shell.
