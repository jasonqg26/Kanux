const {
  CODE_PLACEMENTS,
  CODE_STYLES,
  DEFAULT_CODE_LOOK,
  DEFAULT_LABEL_LOOK,
  LABEL_DISPLAY_MODES,
  LABEL_PLACEMENTS,
  MAX_VISIBLE_LABELS_LIMIT,
} = require("./constants");
const { cleanColor, textLine } = require("./dates-values");

function labelKey(label) {
  return textLine(typeof label === "string" ? label : label && label.name).toLowerCase();
}

function cleanLabelName(label) {
  const name = textLine(typeof label === "string" ? label : label && label.name);
  if (name === "---" || /^(kanban-card-id|kanban-board-id|kanban-list-id|completed|archived|start|due):/i.test(name)) return "";
  return name;
}

/**
 * Reads the compact label frontmatter format: "Name|#color, Name 2|#color".
 */
function parseLabels(raw) {
  return String(raw || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, color] = part.split("|").map((item) => item.trim());
      return { name, color: color || "#d43c35" };
    })
    .filter((label) => label.name);
}

/**
 * Writes labels back to the same compact frontmatter format parseLabels reads.
 */
function labelsToFrontmatter(labels) {
  return (labels || [])
    .map((label) => `${textLine(label.name)}|${textLine(label.color || "#d43c35")}`)
    .join(", ");
}

/** The look with every field filled in; anything unknown falls back to the default. */
function normalizeCodeLook(value) {
  const source = value && typeof value === "object" ? value : {};
  return {
    style: CODE_STYLES.includes(source.style) ? source.style : DEFAULT_CODE_LOOK.style,
    color: cleanColor(source.color).toLowerCase(),
    placement: CODE_PLACEMENTS.includes(source.placement) ? source.placement : DEFAULT_CODE_LOOK.placement,
  };
}

function normalizeLabelLook(value) {
  const source = value && typeof value === "object" ? value : {};
  const rawMax = source.maxVisible;
  const parsedMax = rawMax === null || rawMax === undefined || rawMax === "" ? 0 : Number(rawMax);
  const maxVisible = Number.isFinite(parsedMax) && parsedMax > 0
    ? Math.min(MAX_VISIBLE_LABELS_LIMIT, Math.floor(parsedMax))
    : 0;
  return {
    displayMode: LABEL_DISPLAY_MODES.includes(source.displayMode) ? source.displayMode : DEFAULT_LABEL_LOOK.displayMode,
    placement: LABEL_PLACEMENTS.includes(source.placement) ? source.placement : DEFAULT_LABEL_LOOK.placement,
    maxVisible,
  };
}

function partitionCardLabels(labels, maxVisible) {
  const list = Array.isArray(labels) ? labels : [];
  const limit = Number.isFinite(Number(maxVisible)) && Number(maxVisible) > 0 ? Math.floor(Number(maxVisible)) : 0;
  if (!limit || list.length <= limit) return { visible: list, hidden: [] };
  return { visible: list.slice(0, limit), hidden: list.slice(limit) };
}

module.exports = {
  labelKey,
  cleanLabelName,
  parseLabels,
  labelsToFrontmatter,
  normalizeCodeLook,
  normalizeLabelLook,
  partitionCardLabels,
};
