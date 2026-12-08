const { IMAGE_EXTENSIONS } = require("./constants");
const { getLocale, t } = require("./i18n");

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function textLine(value) {
  return String(value || "").replace(/\r?\n/g, " ").trim();
}

/**
 * Accepts only the storage format used in card frontmatter: YYYY-MM-DD.
 */
function cleanDate(value) {
  const date = textLine(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "";
}

function cleanColor(value) {
  const color = textLine(value).replace(/^["']|["']$/g, "");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "";
}

function dateFromISO(value) {
  const date = cleanDate(value);
  if (!date) return null;

  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function isoFromDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addMonths(date, amount) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function shortDateLabel(value) {
  const date = dateFromISO(value);
  if (!date) return "";

  return new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short" })
    .format(date)
    .replace(/\.$/, "");
}

function fieldDateLabel(value) {
  const date = dateFromISO(value);
  if (!date) return t("dates.emptyPlaceholder");

  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}.${month}.${date.getFullYear()}`;
}

function dateRangeLabel(startDate, dueDate) {
  const start = cleanDate(startDate);
  const due = cleanDate(dueDate);
  if (start && due && start !== due) return `${shortDateLabel(start)} - ${shortDateLabel(due)}`;
  return shortDateLabel(due || start);
}

function parseBoolean(value) {
  const normalized = textLine(value).toLowerCase();
  return ["true", "yes", "1", "x", "done", "si", "sí", "hecho"].includes(normalized);
}

function cleanWipLimit(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1) return 0;
  return Math.floor(num);
}

function matchesDateFilter(card, filter, todayIso) {
  const mode = textLine(filter).toLowerCase() || "all";
  if (mode === "all") return true;

  const due = cleanDate(card && card.dueDate);
  const start = cleanDate(card && card.startDate);
  if (mode === "no-date") return !due && !start;

  const today = cleanDate(todayIso) || isoFromDate(new Date());
  if (mode === "overdue") return !!due && due < today && !(card && card.completed);
  if (mode === "today") return due === today;
  if (mode === "week") {
    if (!due || due < today) return false;
    const base = dateFromISO(today);
    if (!base) return false;
    base.setDate(base.getDate() + 7);
    return due <= isoFromDate(base);
  }
  return true;
}

function cleanKanuxId(value) {
  const id = textLine(value);
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : "";
}

function numberOrNull(value) {
  if (value === undefined || value === "" || Number.isNaN(Number(value))) return null;
  return Number(value);
}

/**
 * Builds a readable vault-safe card filename from a title.
 */
function cardFileBaseName(value) {
  const name = textLine(value || "Card")
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^\.+|\.+$/g, "")
    .trim()
    .slice(0, 80);

  return name || "Card";
}

function tagPart(value) {
  return textLine(value || "item")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "item";
}

function kanuxListTag(boardName, listTitle) {
  return `kanux/${tagPart(boardName)}/${tagPart(listTitle)}`;
}

function imageTarget(raw) {
  return String(raw || "")
    .trim()
    .replace(/^<|>$/g, "")
    .split("|")[0]
    .split("#")[0]
    .split("?")[0]
    .trim();
}

function isImagePath(value) {
  const match = imageTarget(value).toLowerCase().match(/\.([a-z0-9]+)$/);
  return !!(match && IMAGE_EXTENSIONS.includes(match[1]));
}

function imageRefsFromMarkdown(markdown) {
  const text = String(markdown || "");
  const refs = [];
  let match;

  const wikiRe = /!\[\[([^\]]+)\]\]/g;
  while ((match = wikiRe.exec(text))) {
    const target = imageTarget(match[1]);
    if (isImagePath(target)) refs.push({ target, markup: match[0] });
  }

  const mdRe = /!\[[^\]]*]\(([^)]+)\)/g;
  while ((match = mdRe.exec(text))) {
    const target = imageTarget(match[1]);
    if (isImagePath(target) || /^https?:\/\//i.test(target)) refs.push({ target, markup: match[0] });
  }

  return refs;
}

function stripImageEmbeds(markdown) {
  let text = String(markdown || "");
  imageRefsFromMarkdown(text).forEach((ref) => {
    text = text.replace(ref.markup, "");
  });
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

// Resizable embeds store their width in Obsidian's own image-size syntax:
// ![[img.png|300]] for wiki embeds, ![alt|300](url) for markdown embeds — so a
// resized card image renders at the same width when the note opens in Obsidian.
const IMAGE_SIZE_RE = /^(\d+)(x\d+)?$/i;

// Width (px) stored in an image embed's markup, or null when unsized.
function imageSizeFromMarkup(markup) {
  const text = String(markup || "");
  let candidate = null;
  const wiki = text.match(/^!\[\[([^\]]+)\]\]$/);
  if (wiki) {
    const parts = wiki[1].split("|");
    if (parts.length > 1) candidate = parts[parts.length - 1];
  } else {
    const md = text.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (md) candidate = md[1].split("|").pop();
  }
  if (!candidate) return null;
  const match = candidate.trim().match(IMAGE_SIZE_RE);
  return match ? parseInt(match[1], 10) : null;
}

// Returns the embed markup with its size segment set to `width` px; a falsy
// width clears the size so the image renders at its natural/full width. Only
// a trailing size-like segment is touched — aliases and titles survive.
function imageMarkupWithSize(markup, width) {
  const text = String(markup || "");
  const size = width > 0 ? String(Math.round(width)) : "";
  const wiki = text.match(/^!\[\[([^\]]+)\]\]$/);
  if (wiki) {
    const parts = wiki[1].split("|");
    if (parts.length > 1 && IMAGE_SIZE_RE.test(parts[parts.length - 1].trim())) parts.pop();
    if (size) parts.push(size);
    return `![[${parts.join("|")}]]`;
  }
  const md = text.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
  if (md) {
    const parts = md[1].split("|");
    if (IMAGE_SIZE_RE.test(parts[parts.length - 1].trim())) parts.pop();
    const alt = parts.join("|").trim();
    const sized = size ? (alt ? `${alt}|${size}` : size) : alt;
    return `![${sized}](${md[2]})`;
  }
  return text;
}

// Moves an entry that lives in `source` so it lands at `insertionIndex` of
// `target` (which may be the same array). The index is measured before the
// entry is removed, so drag & drop callers can point at the slot they see.
function moveArrayEntry(source, target, entry, insertionIndex) {
  const sourceIndex = source.indexOf(entry);
  if (sourceIndex < 0) return false;
  let nextIndex = insertionIndex;
  source.splice(sourceIndex, 1);
  if (source === target && sourceIndex < nextIndex) nextIndex -= 1;
  nextIndex = Math.max(0, Math.min(nextIndex, target.length));
  target.splice(nextIndex, 0, entry);
  return true;
}

module.exports = {
  clone,
  uid,
  textLine,
  cleanDate,
  cleanColor,
  dateFromISO,
  isoFromDate,
  addMonths,
  shortDateLabel,
  fieldDateLabel,
  dateRangeLabel,
  parseBoolean,
  cleanWipLimit,
  matchesDateFilter,
  cleanKanuxId,
  numberOrNull,
  cardFileBaseName,
  kanuxListTag,
  imageTarget,
  isImagePath,
  imageRefsFromMarkdown,
  stripImageEmbeds,
  imageSizeFromMarkup,
  imageMarkupWithSize,
  moveArrayEntry,
};
