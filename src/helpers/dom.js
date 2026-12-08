const { getIcon } = require("obsidian");
const { t } = require("./i18n");
const { normalizeCodeLook, normalizeLabelLook, partitionCardLabels } = require("./labels");

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * The chip a card's code is drawn in. `look` is the board's `appearance.codes`;
 * it rides on the element - a class per style and placement, the colour as a
 * variable - so the board, the table, the library and the template editor's
 * preview all draw a code the same way.
 */
function cardCodeChip(code, look) {
  const chip = createElement("span", "ot-card-code", code);
  const clean = normalizeCodeLook(look);
  chip.classList.add(`is-${clean.style}`, `is-${clean.placement}`);
  if (clean.color) chip.style.setProperty("--ot-code-color", clean.color);
  // An identifier, not prose: keep machine translation off it.
  chip.setAttribute("translate", "no");
  return chip;
}

function cardLabelsElement(labels, look) {
  const clean = normalizeLabelLook(look);
  const { visible, hidden } = partitionCardLabels(labels, clean.maxVisible);
  const container = createElement("div", "ot-card-labels");
  if (clean.placement === "bottom") container.classList.add("is-bottom");
  visible.forEach((label) => container.append(buildLabelPill(label, "ot-card-label")));
  if (hidden.length) container.append(buildLabelOverflow(hidden));
  return container;
}

function buildLabelPill(label, className) {
  const pill = createElement("span", className, label.name);
  pill.style.backgroundColor = label.color;
  pill.title = label.name;
  return pill;
}

function buildLabelOverflow(hidden) {
  const names = hidden.map((label) => label.name).join(", ");
  const overflow = createElement("span", "ot-card-labels-overflow");
  overflow.tabIndex = 0;
  overflow.title = names;
  const ariaKey = hidden.length === 1 ? "dom.moreLabel" : "dom.moreLabels";
  overflow.setAttribute("aria-label", t(ariaKey, { count: hidden.length, names }));
  overflow.append(createElement("span", "ot-card-label-more", `+${hidden.length}`));
  const popover = createElement("span", "ot-card-labels-popover");
  popover.setAttribute("role", "tooltip");
  hidden.forEach((label) => popover.append(buildLabelPill(label, "ot-card-label-popover-item")));
  overflow.append(popover);
  return overflow;
}

function hasDragType(event, type) {
  const types = event.dataTransfer && event.dataTransfer.types;
  return !!types && (Array.from(types).includes(type) || (types.contains && types.contains(type)));
}

const ICON_ALIASES = {
  ellipsis: ["ellipsis", "more-horizontal"],
  "check-square": ["square-check", "check-square"],
  "plus-square": ["square-plus", "plus-square"],
  "layout-dashboard": ["layout-dashboard", "panel-top", "grid-2x2"],
  "calendar-days": ["calendar-days", "calendar"],
  pencil: ["pencil", "edit-3", "edit"],
  trash: ["trash-2", "trash"],
  "help-circle": ["circle-help", "help-circle"],
  "alert-triangle": ["triangle-alert", "alert-triangle"],
  unlock: ["lock-open", "unlock"],
};

const DEFAULT_ICON_NAMES = ["circle-help", "help-circle", "circle"];

function renderIcon(element, icon) {
  const candidates = ICON_ALIASES[icon] || [icon];
  const svg = firstAvailableIcon([...candidates, ...DEFAULT_ICON_NAMES]);
  element.replaceChildren(...(svg ? [svg] : []));
}

function firstAvailableIcon(iconNames) {
  for (const iconName of iconNames) {
    const svg = getIcon(iconName);
    if (svg) return svg;
  }
  return null;
}

function iconButton(icon, label, onClick) {
  const button = createElement("button", "ot-icon-button");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  renderIcon(button, icon);
  button.addEventListener("click", onClick);
  return button;
}

function textButton(icon, label, onClick, className = "") {
  const button = createElement("button", `ot-text-button ${className}`.trim());
  button.type = "button";

  const iconSlot = createElement("span", "ot-button-icon");
  renderIcon(iconSlot, icon);

  button.append(iconSlot, createElement("span", "", label));
  button.addEventListener("click", onClick);
  return button;
}

function addButtonIcon(button, icon) {
  const iconSlot = createElement("span", "ot-button-icon");
  renderIcon(iconSlot, icon);
  button.prepend(iconSlot);
  button.classList.add("ot-button-with-icon");
  return button;
}

module.exports = {
  createElement,
  cardCodeChip,
  cardLabelsElement,
  hasDragType,
  renderIcon,
  iconButton,
  textButton,
  addButtonIcon,
};
