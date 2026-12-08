const { cleanDate, cleanWipLimit, numberOrNull, parseBoolean, textLine } = require("./dates-values");
const { parseChecklists } = require("./checklists");
const { parseDependencies } = require("./dependencies");
const { parseLabels } = require("./labels");
const { parseAssignees } = require("./members");
const { cleanCardCode } = require("./numbering");

// The real section headings in a card note. A "## ..." line only ends a section
// when it's one of these AND outside a fenced code block - so a user can write a
// "## " heading (or a "## " comment inside a ``` block) in Details without the
// text after it being silently truncated.
const CARD_SECTION_HEADINGS = [
  "Details",
  "Detalles",
  "Detaylar",
  "Checklist",
  "Lista de verificación",
  "Lista de tareas",
  "Tareas",
  "Yapılacaklar",
  "Kontrol listesi",
];

/**
 * Reads a second-level Markdown section body, stopping before the next H2.
 */
function getSection(markdown, heading, boundaries) {
  const marker = `## ${heading}`;
  const start = String(markdown || "").indexOf(marker);
  if (start === -1) return "";

  const body = String(markdown).slice(start + marker.length);
  const boundarySet = Array.isArray(boundaries) && boundaries.length
    ? new Set(boundaries.map((h) => `## ${h}`))
    : null;

  const kept = [];
  let inFence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) { // opening/closing code fence
      inFence = !inFence;
      kept.push(line);
      continue;
    }
    if (!inFence) {
      const isBoundary = boundarySet
        ? boundarySet.has(line.trim())
        : /^##\s/.test(line.trimStart());
      if (isBoundary) break;
    }
    kept.push(line);
  }
  return kept.join("\n").trim();
}

function getSectionAny(markdown, headings) {
  for (const heading of headings) {
    const section = getSection(markdown, heading, CARD_SECTION_HEADINGS);
    if (section) return section;
  }
  return "";
}

const CARD_METADATA_KEYS = new Set([
  "kanban-card-id",
  "kanban-board-id",
  "kanban-list-id",
  "kanux-card-code",
  "kanux-list",
  "position",
  "labels",
  "assignees",
  "completed",
  "archived",
  "start",
  "due",
  "depends-on",
]);

function readCardMetadata(markdown) {
  const metadata = {};
  for (const line of String(markdown || "").split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 1) continue;

    const key = line.slice(0, separator);
    if (!CARD_METADATA_KEYS.has(key) || Object.prototype.hasOwnProperty.call(metadata, key)) continue;
    metadata[key] = textLine(line.slice(separator + 1));
  }
  return metadata;
}

function optionalMetadata(metadata, key, parser) {
  if (!Object.prototype.hasOwnProperty.call(metadata, key)) return null;
  return parser(metadata[key]);
}

// The list structure (id/title/color/order) is embedded in the board index file
// as a base64 JSON blob inside an HTML comment, so it syncs across devices and
// survives Markdown/YAML quirks (titles can be any UTF-8 text).
const LIST_META_RE = /<!--kanux-lists:([A-Za-z0-9+/=]*)-->/;

function encodeListMeta(lists, deleted) {
  const data = {
    l: (Array.isArray(lists) ? lists : []).map((l) => {
      const entry = {
        i: l.id,
        t: l.title == null ? "" : String(l.title),
        c: l.color || "",
      };
      const wip = cleanWipLimit(l && l.wipLimit);
      if (wip > 0) entry.w = wip;
      return entry;
    }),
    // Sorted so an identical tombstone SET encodes to identical bytes on every
    // device - otherwise two devices that deleted lists in a different order
    // would produce different index content and churn forever.
    d: (Array.isArray(deleted) ? deleted.filter(Boolean) : []).slice().sort(),
  };
  try {
    return btoa(unescape(encodeURIComponent(JSON.stringify(data))));
  } catch (error) {
    return "";
  }
}

// Returns { lists: [{i,t,c,w?}], deleted: [ids] } or null. Tolerates the older
// bare-array form ([{i,t,c}]) as { lists, deleted: [] }.
function decodeListMeta(markdown) {
  const match = String(markdown || "").match(LIST_META_RE);
  if (!match || !match[1]) return null;
  try {
    const obj = JSON.parse(decodeURIComponent(escape(atob(match[1]))));
    if (Array.isArray(obj)) return { lists: obj, deleted: [] };
    if (obj && typeof obj === "object") {
      return { lists: Array.isArray(obj.l) ? obj.l : [], deleted: Array.isArray(obj.d) ? obj.d : [] };
    }
    return null;
  } catch (error) {
    return null;
  }
}

/**
 * Parses a Kanux card note into the in-memory card fields.
 *
 * The parser is intentionally forgiving because users may edit these files by
 * hand. Missing frontmatter fields return empty strings or nulls so callers can
 * keep existing saved values when appropriate.
 */
function parseCardMarkdown(markdown) {
  const document = String(markdown || "");
  const metadata = readCardMetadata(document);
  const titleMatch = document.match(/^#\s+(.+)$/m);

  return {
    id: metadata["kanban-card-id"] || "",
    boardId: metadata["kanban-board-id"] || "",
    listId: metadata["kanban-list-id"] || "",
    listTitle: metadata["kanux-list"] || "",
    code: optionalMetadata(metadata, "kanux-card-code", cleanCardCode),
    position: numberOrNull(metadata.position),
    title: titleMatch ? titleMatch[1].trim() : "",
    labels: optionalMetadata(metadata, "labels", parseLabels) || [],
    assignees: optionalMetadata(metadata, "assignees", parseAssignees),
    dependencies: optionalMetadata(metadata, "depends-on", parseDependencies),
    completed: optionalMetadata(metadata, "completed", parseBoolean),
    archived: optionalMetadata(metadata, "archived", parseBoolean),
    startDate: optionalMetadata(metadata, "start", cleanDate),
    dueDate: optionalMetadata(metadata, "due", cleanDate),
    details: getSectionAny(document, ["Details", "Detalles", "Detaylar"]),
    checklists: parseChecklists(getSectionAny(document, ["Checklist", "Lista de verificación", "Lista de tareas", "Tareas", "Yapılacaklar", "Kontrol listesi"])),
  };
}

module.exports = {
  getSection,
  getSectionAny,
  parseCardMarkdown,
  encodeListMeta,
  decodeListMeta,
};
