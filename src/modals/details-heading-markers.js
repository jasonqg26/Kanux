const { createElement } = require("../helpers");

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

// Obsidian live-preview markers: a heading shows its literal "#" prefix
// while the caret sits on that line and hides it once the caret leaves
// (Enter, click elsewhere, arrows). The marker is ordinary editable text
// that the serializer skips, so the saved markdown never doubles the "#".
function showHeadingMarker(heading) {
  if (heading.querySelector(":scope > .ot-md-token")) return;
  const token = createElement("span", "ot-md-token", `${"#".repeat(Number(heading.tagName[1]))} `);
  heading.prepend(token);
  // Prepending shifts a caret anchored on the heading element itself (an
  // empty heading right after "# " + Space) to BEFORE the marker, so the
  // next keystroke would land behind the "#". Re-anchor it in a text node
  // right after the marker, where the heading text belongs.
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!range.collapsed || range.startContainer !== heading || range.startOffset > 1) return;
  let textSlot = token.nextSibling;
  if (!textSlot || textSlot.nodeType !== 3) {
    textSlot = document.createTextNode("");
    token.after(textSlot);
  }
  const caret = document.createRange();
  caret.setStart(textSlot, 0);
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
}

function hideHeadingMarker(heading) {
  heading.querySelectorAll(":scope > .ot-md-token").forEach((token) => token.remove());
}

// Rebuilds a block element under a new tag while keeping its children and
// the caret in place - the primitive behind live heading retagging.
function replaceBlockTag(el, tagName) {
  const selection = window.getSelection();
  const caret = selection && selection.rangeCount ? { node: selection.anchorNode, offset: selection.anchorOffset } : null;
  const replacement = document.createElement(tagName);
  while (el.firstChild) replacement.append(el.firstChild);
  el.replaceWith(replacement);
  if (!caret || !replacement.contains(caret.node)) return;
  const limit = caret.node.nodeType === 3 ? caret.node.textContent.length : caret.node.childNodes.length;
  const range = document.createRange();
  range.setStart(caret.node, Math.min(caret.offset, limit));
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

// The marker is ordinary editable text, so "### " can be reworked in
// place: deleting or adding a "#" retags the heading level live, and
// breaking the "#... " shape turns the line back into literal paragraph
// text - the editor never blocks the caret around the markers.
function normalizeEditedHeadingMarkers(ce) {
  ce.querySelectorAll(".ot-md-token").forEach((token) => {
    const heading = token.closest(HEADING_SELECTOR);
    const marker = (token.textContent || "").match(/^(#{1,6})[ \u00a0]$/);
    if (heading && marker) {
      const level = marker[1].length;
      if (Number(heading.tagName[1]) !== level) replaceBlockTag(heading, `h${level}`);
      return;
    }
    if (!heading && marker) {
      token.remove();
      return;
    }
    token.replaceWith(document.createTextNode(token.textContent || ""));
    if (heading) replaceBlockTag(heading, "p");
  });
}

function bindHeadingMarkerControls(blocksHost) {
  const refreshHeadingMarkers = () => {
    const selection = window.getSelection();
    const anchor = selection && selection.rangeCount ? selection.anchorNode : null;
    const el = anchor ? (anchor.nodeType === 1 ? anchor : anchor.parentElement) : null;
    const active = el && blocksHost.contains(el) ? el.closest(HEADING_SELECTOR) : null;
    blocksHost.querySelectorAll(HEADING_SELECTOR).forEach((heading) => {
      if (heading === active) showHeadingMarker(heading);
      else hideHeadingMarker(heading);
    });
  };
  ["keyup", "mouseup", "focusin"].forEach((type) => blocksHost.addEventListener(type, refreshHeadingMarkers));
  blocksHost.addEventListener("focusout", (event) => {
    if (event.relatedTarget && blocksHost.contains(event.relatedTarget)) return;
    blocksHost.querySelectorAll(HEADING_SELECTOR).forEach(hideHeadingMarker);
  });

  return {
    refreshHeadingMarkers,
    normalizeEditedHeadingMarkers,
  };
}

module.exports = {
  bindHeadingMarkerControls,
};
