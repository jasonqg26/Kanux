const { numberOrNull, textLine } = require("./dates-values");
const { t } = require("./i18n");

/**
 * Where the caret belongs in a template description: inside the first blank of
 * "As a [ ] I want [ ] so that [ ]". A pair of brackets that is all a list
 * marker carries is a task checkbox rather than a blank, so it is skipped.
 * Returns -1 when the text has nothing to fill in.
 */
function firstPlaceholderIndex(markdown) {
  const text = String(markdown || "");
  const gap = /\[[ \t]*\]/g;
  for (let match = gap.exec(text); match; match = gap.exec(text)) {
    const lineStart = text.lastIndexOf("\n", match.index) + 1;
    if (!/^\s*[-*+]\s*$/.test(text.slice(lineStart, match.index))) return match.index + 1;
  }
  return -1;
}

/* ---- Template numbering ---- */
// A template can stamp every card it makes with a running code - BUG-014 - so
// a card can be named out loud. The counter lives in the template note, so it
// survives a reload and syncs with the vault like everything else.
const NUMBERING_KEYS = {
  prefix: "kanux-id-prefix",
  separator: "kanux-id-separator",
  next: "kanux-id-next",
  pad: "kanux-id-pad",
};
const MAX_NUMBER_PAD = 8;

// What sits between the prefix and the number, stored by name rather than as
// the character itself: a bare "-" is a YAML list marker and a bare "#" opens
// a comment, so neither can be written into a note's frontmatter as it is.
function separatorEntry(id, char, labelKey) {
  return {
    id,
    char,
    get label() {
      return t(labelKey);
    },
  };
}

const CODE_SEPARATORS = [
  separatorEntry("dash", "-", "numbering.sep.dash"),
  separatorEntry("dot", ".", "numbering.sep.dot"),
  separatorEntry("slash", "/", "numbering.sep.slash"),
  separatorEntry("hash", "#", "numbering.sep.hash"),
  separatorEntry("underscore", "_", "numbering.sep.underscore"),
  separatorEntry("none", "", "numbering.sep.none"),
];
const DEFAULT_SEPARATOR = "dash";

/** A separator's id from its name or its literal character; the dash when it is neither. */
function cleanSeparator(value) {
  const text = textLine(value);
  const match = CODE_SEPARATORS.find((separator) => separator.id === text.toLowerCase() || (separator.char && separator.char === text));
  return match ? match.id : DEFAULT_SEPARATOR;
}

function separatorChar(id) {
  const match = CODE_SEPARATORS.find((separator) => separator.id === id);
  return match ? match.char : "-";
}

/** Numbering is on when the note carries a next number; nothing else is required. */
function parseTemplateNumbering(markdown) {
  const read = (key) => {
    const match = String(markdown || "").match(new RegExp(`(?:^|\\r?\\n)[ \\t]*${key}[ \\t]*:(.*)`));
    return match ? textLine(match[1]) : "";
  };
  const next = numberOrNull(read(NUMBERING_KEYS.next));
  if (next === null) return null;
  return normalizeNumbering({
    prefix: read(NUMBERING_KEYS.prefix),
    separator: read(NUMBERING_KEYS.separator),
    next,
    pad: numberOrNull(read(NUMBERING_KEYS.pad)),
  });
}

function normalizeNumbering(numbering) {
  if (!numbering) return null;
  const next = Math.max(0, Math.floor(numberOrNull(numbering.next) || 0));
  const pad = Math.min(MAX_NUMBER_PAD, Math.max(1, Math.floor(numberOrNull(numbering.pad) || 1)));
  // No spaces in a prefix: the code is stored as one token, so a space typed
  // here would make the preview and the stored code disagree.
  return {
    prefix: textLine(numbering.prefix).replace(/\s+/g, ""),
    separator: cleanSeparator(numbering.separator),
    next,
    pad,
  };
}

/** The code a card would carry: "BUG-014", or "014" when there is no prefix. */
function formatCardCode(numbering, value) {
  const clean = normalizeNumbering(numbering);
  if (!clean) return "";
  const number = numberOrNull(value);
  const counter = number === null ? clean.next : Math.max(0, Math.floor(number));
  const digits = String(counter).padStart(clean.pad, "0");
  return clean.prefix ? `${clean.prefix}${separatorChar(clean.separator)}${digits}` : digits;
}

/**
 * Rewrites just the numbering keys of a template note, leaving the rest of the
 * file alone. A template is a note people edit by hand, so re-serializing it
 * from the parsed model would quietly drop anything the parser does not carry.
 * Passing null turns numbering off. Returns the text unchanged when the note
 * has no frontmatter to write into.
 */
function withNumbering(markdown, numbering) {
  const text = String(markdown || "");
  const block = text.match(/^(---\r?\n)([\s\S]*?)(^---[ \t]*$)/m);
  if (!block) return text;

  const ending = text.includes("\r\n") ? "\r\n" : "\n";
  const keys = Object.values(NUMBERING_KEYS);
  const kept = block[2]
    .split(/\r?\n/)
    .filter((line) => !keys.some((key) => new RegExp(`^[ \\t]*${key}[ \\t]*:`).test(line)));
  while (kept.length && !kept[kept.length - 1].trim()) kept.pop();

  const clean = normalizeNumbering(numbering);
  if (clean) {
    kept.push(`${NUMBERING_KEYS.prefix}: ${clean.prefix}`);
    kept.push(`${NUMBERING_KEYS.separator}: ${clean.separator}`);
    kept.push(`${NUMBERING_KEYS.next}: ${clean.next}`);
    kept.push(`${NUMBERING_KEYS.pad}: ${clean.pad}`);
  }

  return text.slice(0, block.index) + block[1] + kept.join(ending) + ending + block[3] + text.slice(block.index + block[0].length);
}

/**
 * A card's code as it is stored: one token, no spaces. The code identifies the
 * card, so it must survive a round trip through frontmatter unchanged.
 */
function cleanCardCode(value) {
  return textLine(value).replace(/\s+/g, "");
}

/**
 * The number inside a card's code - 14 for "BUG-014" - or -1 when the code did
 * not come from this template. The prefix is matched literally, so a template
 * prefixed "A.B" cannot claim the cards of one prefixed "AXB".
 */
function cardCodeNumber(code, numbering) {
  const clean = normalizeNumbering(numbering);
  if (clean === null) return -1;
  const head = clean.prefix ? `${clean.prefix}${separatorChar(clean.separator)}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  const match = cleanCardCode(code).match(new RegExp(`^${head}(\\d+)$`));
  return match ? Number(match[1]) : -1;
}

module.exports = {
  NUMBERING_KEYS,
  MAX_NUMBER_PAD,
  CODE_SEPARATORS,
  cleanSeparator,
  separatorChar,
  parseTemplateNumbering,
  normalizeNumbering,
  formatCardCode,
  withNumbering,
  cleanCardCode,
  cardCodeNumber,
  firstPlaceholderIndex,
};
