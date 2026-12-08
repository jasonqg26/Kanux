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
// Headings Kanux itself writes (plus legacy Turkish ones from upstream).
const CARD_SECTION_HEADINGS = ["Details", "Detaylar", "Checklist", "Yapılacaklar", "Kontrol listesi"];
// Spanish headings a person writes by hand. They only count outside the card's own sections
// (see honouredHeadings), so a "## Tareas" written inside Details never cuts it short.
const SPANISH_SECTION_HEADINGS = ["Detalles", "Lista de verificación", "Lista de tareas", "Tareas"];

// Where the first of these headings has a line of its own in the note, or -1.
function headingIndex(markdown, headings) {
  return String(markdown || "").search(new RegExp(`^## (?:${headings.join("|")})[ \\t\\r]*$`, "m"));
}

/**
 * Reads a second-level Markdown section body, stopping before the next H2.
 */
function getSection(markdown, heading, boundaries) {
  // Whole-line match, so "### Checklist" inside Details is not taken for the section.
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^## ${escaped}[ \\t\\r]*$`, "m").exec(String(markdown || ""));
  if (!match) return "";

  const body = String(markdown).slice(match.index + match[0].length);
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

const DETAILS_HEADINGS = ["Details", "Detaylar", "Detalles"];
const CHECKLIST_HEADINGS = ["Checklist", "Yapılacaklar", "Kontrol listesi", "Lista de verificación", "Lista de tareas", "Tareas"];

// The section headings this note has as a Kanux card: the canonical ones, and "## Detalles" when
// "## Details" was renamed to it by hand (such a card still has its "## Checklist").
function ownHeadings(markdown) {
  const renamedDetails = headingIndex(markdown, CARD_SECTION_HEADINGS) !== -1 && headingIndex(markdown, ["Details", "Detaylar"]) === -1;
  return renamedDetails ? [...CARD_SECTION_HEADINGS, "Detalles"] : CARD_SECTION_HEADINGS;
}

// The headings that count as card sections in this note: its own, and the Spanish ones written
// above every one of its own, where no section of the card can contain them. A note written by
// hand has none of its own, so all of its Spanish headings count.
function honouredHeadings(markdown) {
  const text = String(markdown || "");
  const own = ownHeadings(text);
  const firstOwn = headingIndex(text, own);
  const above = firstOwn === -1 ? text : text.slice(0, firstOwn);
  return [...own, ...SPANISH_SECTION_HEADINGS.filter((heading) => headingIndex(above, [heading]) !== -1)];
}

// The first of `headings` that has text in this note, with that text.
function findSection(markdown, headings) {
  const own = ownHeadings(markdown);
  const honoured = honouredHeadings(markdown);
  for (const heading of headings) {
    if (!honoured.includes(heading)) continue;
    // One of the card's own sections only ends at another: a Spanish heading inside it is text.
    const body = getSection(markdown, heading, own.includes(heading) ? own : honoured);
    if (body) return { heading, body };
  }
  return { heading: "", body: "" };
}

function getSectionAny(markdown, headings) {
  return findSection(markdown, headings).body;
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
    details: getSectionAny(document, DETAILS_HEADINGS),
    checklists: parseChecklists(getSectionAny(document, CHECKLIST_HEADINGS)),
  };
}

// Every frontmatter key writeCardFile writes itself; anything else belongs to the user.
const WRITTEN_CARD_KEYS = new Set([...CARD_METADATA_KEYS, "tags", "kanux-board", "kanux-list-color"]);

/**
 * Frontmatter blocks (key line plus its indented or "- " lines) that Kanux does not
 * write, such as aliases or cssclasses, so rewriting a card note keeps them.
 */
function extraFrontmatterLines(markdown) {
  const frontmatter = String(markdown || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatter) return [];
  const kept = [];
  let keep = false;
  let blankLines = [];
  for (const line of frontmatter[1].split(/\r?\n/)) {
    if (!line.trim()) {
      blankLines.push(line);
      continue;
    }
    const key = line.match(/^([^\s#-][^:]*):/);
    if (key) keep = !WRITTEN_CARD_KEYS.has(key[1].trim());
    // A blank line is part of a value only when the value goes on below it (a "|" block).
    if (keep) kept.push(...(key ? [] : blankLines), line);
    blankLines = [];
  }
  return kept;
}

/**
 * The text of a note that was not written by Kanux, to keep as card details:
 * everything after the frontmatter and the title, minus the one section
 * parseCardMarkdown reads as the checklist and the heading lines the written
 * note cannot hold inside Details.
 */
function foreignNoteDetails(markdown) {
  let body = String(markdown || "").replace(/\r\n/g, "\n");
  const frontmatter = body.match(/^---\n[\s\S]*?\n---\n*/);
  if (frontmatter) body = body.slice(frontmatter[0].length);
  body = body.replace(/^#\s+.+\n{0,2}/, "");

  const honoured = honouredHeadings(markdown);
  const parsedChecklist = `## ${findSection(markdown, CHECKLIST_HEADINGS).heading}`;
  // The writer adds "## Details" itself, and a canonical heading left inside Details would be read back as a section.
  const unwritable = new Set(
    [...CARD_SECTION_HEADINGS, ...DETAILS_HEADINGS.filter((heading) => honoured.includes(heading))].map((heading) => `## ${heading}`),
  );
  const kept = [];
  let inParsedChecklist = false;
  let checklistSeen = false;
  for (const line of body.split("\n")) {
    if (/^##\s/.test(line)) {
      inParsedChecklist = !checklistSeen && line.trimEnd() === parsedChecklist;
      checklistSeen = checklistSeen || inParsedChecklist;
    }
    if (inParsedChecklist || unwritable.has(line.trimEnd())) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

module.exports = {
  getSection,
  getSectionAny,
  extraFrontmatterLines,
  foreignNoteDetails,
  parseCardMarkdown,
  encodeListMeta,
  decodeListMeta,
};
