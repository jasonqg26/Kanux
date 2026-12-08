const { Menu, Notice } = require("obsidian");
const { createElement, hasDragType, iconButton, imageMarkupWithSize, t, textLine } = require("../helpers");
const {
  escapeDetailsHtml,
  detailsMdToHtml,
  detailsHtmlToMd,
  autoformatCommandForPrefix,
  inlineAutoformatMatch,
  splitDetailSegments,
} = require("./details-markdown");
const { bindHeadingMarkerControls } = require("./details-heading-markers");
const { IMG_BLOCK_DRAG_TYPE, imageRunAround, imageFilesFromTransfer, isBlankTextBlock } = require("./modal-ui");
const { TextPromptModal } = require("./prompt-modals");
const { VaultNoteSuggestModal } = require("./vault-suggest-modals");
const { applyStoredImageWidth, gridColumnWidth, enableImageResize } = require("./card-detail-images");

// ---- Block editor (Notion/Trello-style WYSIWYG) ----
// Editing splits the markdown into TEXT blocks (contenteditable surfaces
// where bold/italic/lists render LIVE) and IMAGE blocks (real thumbnails
// with a remove chip) - the user never sees raw markdown markers. `blocks`
// is the source of truth while editing; each input serializes its block back
// to markdown (detailsHtmlToMd) and syncDraft() re-joins the whole note into
// the hidden master textarea (`editor`) that finishEditing/saveNow already read.
function mountBlockDetailsEditor({ modal, field, header, heading, editor, imageInput, state }) {
  const { noteMode, fieldTitle, placeholder, makeTool, makeTextTool } = state;
  const blocksHost = createElement("div", "ot-block-editor");
  const { refreshHeadingMarkers, normalizeEditedHeadingMarkers } = bindHeadingMarkerControls(blocksHost);
  let blocks = [];
  let activeText = null; // { block, ce } of the focused text block

  const buildBlocks = (markdown) => {
    const built = [];
    splitDetailSegments(String(markdown || "")).forEach((seg) => {
      if (seg.type === "img") {
        // Guarantee a text slot before an image so there's always somewhere
        // to type between/around pictures.
        if (!built.length || built[built.length - 1].type === "img") built.push({ type: "text", value: "" });
        built.push({ type: "img", target: seg.target, markup: seg.markup || `![[${seg.target}]]` });
        return;
      }
      const value = seg.text.replace(/^\n+/, "").replace(/\n+$/, "");
      if (built.length && built[built.length - 1].type === "text") {
        const prev = built[built.length - 1];
        prev.value = prev.value && value ? `${prev.value}\n${value}` : (prev.value || value);
      } else {
        built.push({ type: "text", value });
      }
    });
    if (!built.length || built[0].type === "img") built.unshift({ type: "text", value: "" });
    if (built[built.length - 1].type === "img") built.push({ type: "text", value: "" });
    return built;
  };

  const joinBlocks = () => {
    const parts = [];
    blocks.forEach((block) => {
      if (block.type === "img") parts.push(block.markup);
      else if (block.value.trim()) parts.push(block.value.replace(/\n{3,}/g, "\n\n"));
    });
    return parts.join("\n\n");
  };

  const syncDraft = () => state.applyDraft(joinBlocks());

  const placeCaret = (ce, atStart) => {
    ce.focus();
    const range = document.createRange();
    range.selectNodeContents(ce);
    range.collapse(!!atStart);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const focusedText = () => {
    if (activeText && blocks.includes(activeText.block) && activeText.ce && activeText.ce.isConnected) return activeText;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (blocks[i].type === "text" && blocks[i]._ce) return { block: blocks[i], ce: blocks[i]._ce };
    }
    return null;
  };

  const syncBlockFromDom = (t) => {
    t.block.value = detailsHtmlToMd(t.ce);
    syncDraft();
    refreshHeadingMarkers();
  };

  // Toolbar commands run against the focused contenteditable via execCommand,
  // so bold/italic/lists render LIVE in the editor (and Enter continues a
  // list natively) instead of inserting raw markdown markers.
  const runCommand = (mutate) => {
    const t = focusedText();
    if (!t) return;
    t.ce.focus();
    mutate(t);
    syncBlockFromDom(t);
  };
  const execCmd = (command, value) => runCommand(() => document.execCommand(command, false, value || null));
  const toggleBlockFormat = (tag) => runCommand(() => {
    const current = String(document.queryCommandValue("formatBlock") || "").toLowerCase();
    document.execCommand("formatBlock", false, current === tag ? "p" : tag);
  });

  // Heading picker: the Obsidian menu steals focus from the contenteditable,
  // so the caret's range is captured before it opens and restored on pick -
  // the same dance insertLink already does.
  const openHeadingMenu = (event) => {
    const t = focusedText();
    if (!t) return;
    const selection = window.getSelection();
    const savedRange = selection && selection.rangeCount && t.ce.contains(selection.anchorNode)
      ? selection.getRangeAt(0).cloneRange()
      : null;
    const applyBlockTag = (tag) => {
      t.ce.focus();
      if (savedRange) {
        const restore = window.getSelection();
        restore.removeAllRanges();
        restore.addRange(savedRange);
      }
      document.execCommand("formatBlock", false, tag);
      syncBlockFromDom(t);
    };
    const menu = new Menu();
    [[t("modals.details.headingN", { level: 1 }), "h1"], [t("modals.details.headingN", { level: 2 }), "h2"], [t("modals.details.headingN", { level: 3 }), "h3"], [t("modals.details.normalText"), "p"]].forEach(([title, tag]) => {
      menu.addItem((item) => item.setTitle(title).onClick(() => applyBlockTag(tag)));
    });
    menu.showAtMouseEvent(event);
  };

  const wrapCode = () => runCommand(() => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) {
      document.execCommand("insertText", false, `\`${t("modals.details.codeWord")}\``);
      return;
    }
    const range = selection.getRangeAt(0);
    try {
      range.surroundContents(document.createElement("code"));
    } catch (error) {
      document.execCommand("insertText", false, `\`${selection.toString()}\``);
    }
  });

  const insertLink = () => {
    const t = focusedText();
    if (!t) return;
    const selection = window.getSelection();
    const hasSelection = !!(selection && selection.rangeCount && !selection.isCollapsed && t.ce.contains(selection.anchorNode));
    const savedRange = hasSelection ? selection.getRangeAt(0).cloneRange() : null;
    new TextPromptModal(modal.app, t("modals.details.linkTitle"), "https://...", "https://", (url) => {
      const target = textLine(url);
      if (!target || target === "https://") return;
      t.ce.focus();
      if (savedRange) {
        const restore = window.getSelection();
        restore.removeAllRanges();
        restore.addRange(savedRange);
        document.execCommand("createLink", false, target);
      } else {
        document.execCommand("insertHTML", false, `<a href="${escapeDetailsHtml(target)}">${escapeDetailsHtml(target)}</a>`);
      }
      syncBlockFromDom(t);
    }).open();
  };

  const insertVaultNote = () => {
    const t = focusedText();
    if (!t) return;
    const selection = window.getSelection();
    const hasSelection = !!(selection && selection.rangeCount && !selection.isCollapsed && t.ce.contains(selection.anchorNode));
    const selectedText = hasSelection ? selection.toString() : "";
    const savedRange = selection && selection.rangeCount && t.ce.contains(selection.anchorNode)
      ? selection.getRangeAt(0).cloneRange()
      : null;
    new VaultNoteSuggestModal(modal.app, (file) => {
      const target = file.path.replace(/\.md$/i, "");
      const label = selectedText || file.basename;
      t.ce.focus();
      if (savedRange) {
        const restore = window.getSelection();
        restore.removeAllRanges();
        restore.addRange(savedRange);
        if (hasSelection) restore.deleteFromDocument();
      }
      document.execCommand(
        "insertHTML",
        false,
        `<a class="internal-link" data-wikilink="true" data-has-alias="${hasSelection ? "true" : "false"}" data-href="${escapeDetailsHtml(target)}" href="${escapeDetailsHtml(target)}">${escapeDetailsHtml(label)}</a>`
      );
      syncBlockFromDom(t);
    }).open();
  };

  const applyGridToBlockRun = (index, columns) => {
    const run = imageRunAround(blocks, index, isBlankTextBlock);
    if (!run.length) return;
    const width = columns ? gridColumnWidth(modal, blocksHost.clientWidth || 640, columns) : 0;
    run.forEach((b) => { b.markup = imageMarkupWithSize(b.markup, width); });
    syncDraft();
    renderBlocks();
  };

  const renderBlocks = () => {
    blocksHost.replaceChildren();
    blocks.forEach((block, index) => {
      if (block.type === "text") {
        appendTextBlock({
          block,
          index,
          blocks,
          blocksHost,
          modal,
          noteMode,
          fieldTitle,
          placeholder,
          state,
          setActiveText: (entry) => { activeText = entry; },
          normalizeEditedHeadingMarkers,
          refreshHeadingMarkers,
          syncDraft,
        });
        return;
      }
      appendImageBlock({
        block,
        blocks,
        blocksHost,
        modal,
        buildBlocks,
        joinBlocks,
        syncDraft,
        renderBlocks,
        applyGridToBlockRun,
      });
    });
  };

  // Clicking the frame's empty space puts the caret in the nearest text block.
  blocksHost.addEventListener("click", (event) => {
    if (event.target !== blocksHost) return;
    const t = focusedText();
    if (t && t.ce) placeCaret(t.ce, false);
  });

  const toolbar = createElement("div", "ot-details-toolbar");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", t("modals.details.formattingAria", { field: fieldTitle }));
  const leftTools = createElement("div", "ot-details-toolbar-group");
  leftTools.append(
    makeTextTool("Tt", t("modals.details.heading"), openHeadingMenu),
    makeTextTool("B", t("modals.details.boldShortcut"), () => execCmd("bold")),
    makeTextTool("I", t("modals.details.italicShortcut"), () => execCmd("italic")),
    makeTextTool("S", t("modals.details.strikethroughShortcut"), () => execCmd("strikeThrough")),
    makeTool("quote", t("modals.details.quote"), () => toggleBlockFormat("blockquote")),
    makeTool("list", t("modals.details.bulletedList"), () => execCmd("insertUnorderedList")),
    makeTool("list-ordered", t("modals.details.numberedList"), () => execCmd("insertOrderedList")),
    makeTool("link", t("modals.details.linkShortcut"), insertLink),
    makeTool("file-text", t("modals.details.linkVaultNote"), insertVaultNote),
    ...(!noteMode ? [makeTool("image", t("modals.details.addImage"), () => imageInput.click())] : []),
    makeTool("minus", t("modals.details.divider"), () => execCmd("insertHorizontalRule"))
  );
  const rightTools = createElement("div", "ot-details-toolbar-group");
  rightTools.append(makeTool("code-2", t("modals.details.inlineCodeShortcut"), wrapCode));
  rightTools.append(makeTool("help-circle", t("modals.details.formattingHelp"), () => new Notice(t("modals.details.blockHelpNotice"))));
  toolbar.append(leftTools, rightTools);

  const editorFrame = createElement("div", "ot-trello-editor ot-block-frame");
  editorFrame.addEventListener("focusout", state.flushOnBlur);
  // The master textarea stays hidden: it only mirrors the joined markdown so
  // finishEditing / insertImageFromFile keep reading the same place as before.
  blocks = buildBlocks(state.getDraft());
  syncDraft();
  renderBlocks();

  // An image pasted/attached while editing lands at the active block's caret,
  // splitting the text so the picture renders inline immediately - the user
  // never sees ![[...]] markup.
  const insertDetailAtCaret = (markup) => {
    const t = focusedText();
    if (!t) return false;
    const at = blocks.indexOf(t.block);
    if (at === -1) return false;
    let beforeText = t.block.value;
    let afterText = "";
    const selection = window.getSelection();
    if (selection && selection.rangeCount && t.ce.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(t.ce);
      beforeRange.setEnd(range.startContainer, range.startOffset);
      const afterRange = document.createRange();
      afterRange.selectNodeContents(t.ce);
      afterRange.setStart(range.endContainer, range.endOffset);
      const beforeHost = document.createElement("div");
      beforeHost.append(beforeRange.cloneContents());
      const afterHost = document.createElement("div");
      afterHost.append(afterRange.cloneContents());
      beforeText = detailsHtmlToMd(beforeHost);
      afterText = detailsHtmlToMd(afterHost);
    }
    const seg = splitDetailSegments(markup).find((s) => s.type === "img");
    blocks.splice(
      at,
      1,
      { type: "text", value: beforeText },
      { type: "img", target: (seg && seg.target) || markup, markup },
      { type: "text", value: afterText }
    );
    syncDraft();
    renderBlocks();
    const nextBlock = blocks[at + 2];
    requestAnimationFrame(() => {
      if (nextBlock && nextBlock._ce) placeCaret(nextBlock._ce, true);
    });
    return true;
  };
  if (!noteMode) modal.insertDetailAtCaret = insertDetailAtCaret;

  const actions = state.buildEditorActions();
  // Keys handled here stop here, so the card modal and Obsidian do not act on them again.
  editorFrame.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.stopPropagation();
      state.finishEditing().catch(console.error);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      state.finishEditing().catch(console.error);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const shortcut = event.shiftKey
        ? (key === "x" ? () => execCmd("strikeThrough") : null)
        : {
          b: () => execCmd("bold"),
          i: () => execCmd("italic"),
          e: wrapCode,
          k: insertLink,
          s: () => state.finishEditing().catch(console.error),
        }[key];
      if (shortcut) {
        event.preventDefault();
        event.stopPropagation();
        shortcut();
      }
    }
  });

  header.append(heading);
  editorFrame.append(toolbar, blocksHost);
  field.append(header, editorFrame, actions, imageInput, editor);
  requestAnimationFrame(() => {
    // Enter should produce clean <p> paragraphs (matches the serializer).
    try { document.execCommand("defaultParagraphSeparator", false, "p"); } catch (error) { /* older engines */ }
    const t = focusedText();
    if (t && t.ce) placeCaret(t.ce, false);
  });
}

// Space right after a line-start markdown trigger ("-", "1.", "#"- "###",
// ">") converts the line into that block. Only plain paragraphs qualify -
// inside lists, quotes, headings, or code the Space stays literal.
function applyAutoformatTrigger(ce) {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const caretNode = range.startContainer;
  if (!ce.contains(caretNode) || caretNode.nodeType !== 3) return false;
  const host = caretNode.parentElement;
  if (!host || host.closest("li, blockquote, h1, h2, h3, h4, h5, h6, code")) return false;
  const lineHost = host.closest("p, div") || ce;
  const beforeCaret = document.createRange();
  beforeCaret.selectNodeContents(lineHost);
  beforeCaret.setEnd(caretNode, range.startOffset);
  const prefix = beforeCaret.toString();
  const trigger = autoformatCommandForPrefix(prefix);
  if (!trigger || range.startOffset < prefix.length) return false;
  const removal = document.createRange();
  removal.setStart(caretNode, range.startOffset - prefix.length);
  removal.setEnd(caretNode, range.startOffset);
  selection.removeAllRanges();
  selection.addRange(removal);
  document.execCommand("delete");
  document.execCommand(trigger.command, false, trigger.value || null);
  return true;
}

// Live inline preview: Space right after a completed **bold**, *italic*,
// ~~strike~~ or `code` run swaps the markers for the real formatting.
function applyInlineAutoformat(ce) {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  const caretNode = range.startContainer;
  if (!ce.contains(caretNode) || caretNode.nodeType !== 3) return false;
  const host = caretNode.parentElement;
  if (!host || host.closest("code")) return false;
  const match = inlineAutoformatMatch(caretNode.textContent.slice(0, range.startOffset));
  if (!match) return false;
  const markerRange = document.createRange();
  markerRange.setStart(caretNode, range.startOffset - match.span.length);
  markerRange.setEnd(caretNode, range.startOffset);
  selection.removeAllRanges();
  selection.addRange(markerRange);
  // The trailing &nbsp; is the consumed Space AND lands the caret outside
  // the new element, so typing continues unformatted; the serializer folds
  // it back into a plain space on save.
  document.execCommand("insertHTML", false, `<${match.tag}>${escapeDetailsHtml(match.content)}</${match.tag}>&nbsp;`);
  return true;
}

function appendTextBlock({
  block,
  index,
  blocks,
  blocksHost,
  modal,
  noteMode,
  fieldTitle,
  placeholder,
  state,
  setActiveText,
  normalizeEditedHeadingMarkers,
  refreshHeadingMarkers,
  syncDraft,
}) {
  // A real WYSIWYG surface: markdown renders as formatted content and
  // serializes back on every input - the user never sees the markers.
  // markdown-rendered pulls the active Obsidian theme's typography, so
  // headings/quotes/code preview live with the vault's own look.
  const ce = createElement("div", "ot-block-text markdown-rendered");
  ce.contentEditable = String(!modal.readOnly);
  ce.spellcheck = true;
  ce.setAttribute("aria-label", t("modals.details.editorAria", { field: fieldTitle }));
  ce.innerHTML = detailsMdToHtml(block.value);
  if (index === 0 && blocks.length === 1) ce.dataset.placeholder = placeholder;
  const refreshEmpty = () => { ce.dataset.empty = ce.textContent.trim() ? "false" : "true"; };
  refreshEmpty();
  // An empty text slot wedged between two images collapses to a slim
  // clickable strip so consecutive images sit side by side like a grid;
  // typing in it expands it back to a full row - matching the read
  // view, where text between two embeds breaks the image flow.
  const betweenImages = !!(blocks[index - 1] && blocks[index - 1].type === "img" && blocks[index + 1] && blocks[index + 1].type === "img");
  const refreshSlim = () => { ce.classList.toggle("ot-block-text--slim", betweenImages && !ce.textContent.trim()); };
  refreshSlim();

  ce.addEventListener("input", () => {
    normalizeEditedHeadingMarkers(ce);
    block.value = detailsHtmlToMd(ce);
    syncDraft();
    refreshEmpty();
    refreshSlim();
  });
  ce.addEventListener("focus", () => setActiveText({ block, ce }));

  const syncAfterStructuralEdit = () => {
    normalizeEditedHeadingMarkers(ce);
    block.value = detailsHtmlToMd(ce);
    syncDraft();
    refreshEmpty();
    refreshHeadingMarkers();
  };

  ce.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === " ") {
      if (applyAutoformatTrigger(ce) || applyInlineAutoformat(ce)) {
        event.preventDefault();
        syncAfterStructuralEdit();
      }
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || !selection.isCollapsed) return;
    const anchor = selection.anchorNode;
    if (!anchor || !ce.contains(anchor)) return;
    const el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
    if (!el) return;

    // Enter inside a heading exits to a normal paragraph (Notion and
    // Obsidian behavior) - Chromium would otherwise continue the same
    // heading forever, leaving every following line big and bold.
    const headingEl = el.closest("h1, h2, h3, h4, h5, h6");
    if (headingEl && ce.contains(headingEl)) {
      event.preventDefault();
      document.execCommand("insertParagraph");
      document.execCommand("formatBlock", false, "p");
      syncAfterStructuralEdit();
      return;
    }
    const listItem = el.closest("li");
    const quote = el.closest("blockquote");
    // "---" + Enter becomes a real divider, matching the markdown shorthand.
    const dividerLine = !listItem && !quote ? el.closest("p, div") : null;
    if (dividerLine && dividerLine !== ce && ce.contains(dividerLine) && /^-{3,}$/.test((dividerLine.textContent || "").trim())) {
      event.preventDefault();
      const lineRange = document.createRange();
      lineRange.selectNodeContents(dividerLine);
      selection.removeAllRanges();
      selection.addRange(lineRange);
      document.execCommand("delete");
      document.execCommand("insertHorizontalRule");
      syncAfterStructuralEdit();
      return;
    }
    if (!listItem && !quote) return;
    // The "current line" must be a wrapper INSIDE the quote - closest()
    // can walk past a structureless quote up to the editor root, whose
    // textContent is the whole block (the escape would never fire there).
    let line = listItem;
    if (!line) {
      const candidate = el.closest("p, div");
      line = candidate && quote.contains(candidate) && candidate !== quote ? candidate : quote;
    }
    if ((line.textContent || "").replace(/\u00a0/g, " ").trim()) return; // line has content - normal Enter
    event.preventDefault();
    document.execCommand("outdent");
    syncAfterStructuralEdit();
  });

  ce.addEventListener("paste", (event) => {
    const images = imageFilesFromTransfer(event.clipboardData);
    if (images.length) {
      event.preventDefault();
      if (!noteMode) state.insertImagesSequentially(images).catch(console.error);
      return;
    }
    // Paste as plain text so foreign HTML styling can't leak into the note.
    const text = event.clipboardData ? event.clipboardData.getData("text/plain") : "";
    event.preventDefault();
    if (text) document.execCommand("insertText", false, text);
  });

  block._ce = ce;
  blocksHost.append(ce);
}

function appendImageBlock({
  block,
  blocks,
  blocksHost,
  modal,
  buildBlocks,
  joinBlocks,
  syncDraft,
  renderBlocks,
  applyGridToBlockRun,
}) {
  const wrap = createElement("div", "ot-block-image");
  const resolved = modal.plugin.resolveCardImage(modal.card, block.target);
  if (resolved && resolved.src) {
    const img = createElement("img", "");
    img.src = resolved.src;
    img.alt = resolved.name || "";
    img.loading = "lazy";
    wrap.append(img);
    applyStoredImageWidth(modal, img, block.markup);
    // Drag-resize rewrites the block's markup in place; joinBlocks picks
    // it up on the next keystroke, and Save persists it like any edit.
    enableImageResize(modal, wrap, img, {
      getMarkup: () => block.markup,
      onCommit: (width) => {
        block.markup = imageMarkupWithSize(block.markup, width);
        syncDraft();
      },
    });
  } else {
    wrap.append(createElement("span", "ot-image-missing", block.target.split("/").pop() || t("modals.details.imageFallback")));
  }

  const remove = iconButton("trash", t("modals.details.removeImage"), (event) => {
    event.preventDefault();
    event.stopPropagation();
    const at = blocks.indexOf(block);
    if (at === -1) return;
    blocks.splice(at, 1);
    // Merge the text blocks the image used to separate.
    if (at > 0 && at < blocks.length && blocks[at - 1].type === "text" && blocks[at].type === "text") {
      const merged = [blocks[at - 1].value, blocks[at].value].filter((part) => part.trim());
      blocks[at - 1].value = merged.join("\n\n");
      blocks.splice(at, 1);
    }
    // The file stays so undo can bring the image back; closing the card
    // trashes it if the saved description no longer uses it.
    syncDraft();
    renderBlocks();
  });
  remove.classList.add("ot-block-image-remove");
  wrap.append(remove);

  // Grid chip: lay the surrounding image run out as 2/3/4 columns.
  const gridChip = iconButton("layout-grid", t("modals.details.arrangeImages"), (event) => {
    event.preventDefault();
    event.stopPropagation();
    const menu = new Menu();
    [2, 3, 4].forEach((columns) => {
      menu.addItem((item) => item.setTitle(t("modals.details.columnsSideBySide", { count: columns })).onClick(() => {
        applyGridToBlockRun(blocks.indexOf(block), columns);
      }));
    });
    menu.addItem((item) => item.setTitle(t("modals.details.fullWidth")).onClick(() => {
      applyGridToBlockRun(blocks.indexOf(block), 0);
    }));
    menu.showAtMouseEvent(event);
  });
  gridChip.classList.add("ot-image-grid-chip");
  wrap.append(gridChip);

  // Move an image by dragging it: drop on another image's left/right half
  // to land before/after it. Structure re-normalizes from the markdown so
  // the text slots around images stay consistent after any move.
  wrap.draggable = true;
  wrap.addEventListener("dragstart", (event) => {
    if (event.target.closest(".ot-img-resize, .ot-block-image-remove, .ot-image-grid-chip")) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.setData(IMG_BLOCK_DRAG_TYPE, String(blocks.indexOf(block)));
    event.dataTransfer.effectAllowed = "move";
    wrap.classList.add("is-dragging");
  });
  wrap.addEventListener("dragend", () => wrap.classList.remove("is-dragging"));
  wrap.addEventListener("dragover", (event) => {
    if (!hasDragType(event, IMG_BLOCK_DRAG_TYPE)) return;
    event.preventDefault();
    const rect = wrap.getBoundingClientRect();
    const before = event.clientX < rect.left + rect.width / 2;
    wrap.classList.toggle("is-img-drop-before", before);
    wrap.classList.toggle("is-img-drop-after", !before);
  });
  wrap.addEventListener("dragleave", () => wrap.classList.remove("is-img-drop-before", "is-img-drop-after"));
  wrap.addEventListener("drop", (event) => {
    if (!hasDragType(event, IMG_BLOCK_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    const before = wrap.classList.contains("is-img-drop-before");
    wrap.classList.remove("is-img-drop-before", "is-img-drop-after");
    const fromIndex = parseInt(event.dataTransfer.getData(IMG_BLOCK_DRAG_TYPE), 10);
    const dragged = blocks[fromIndex];
    if (!dragged || dragged === block || dragged.type !== "img") return;
    blocks.splice(fromIndex, 1);
    let to = blocks.indexOf(block);
    if (to === -1) return;
    if (!before) to += 1;
    blocks.splice(to, 0, dragged);
    const rebuilt = buildBlocks(joinBlocks());
    blocks.splice(0, blocks.length, ...rebuilt);
    syncDraft();
    renderBlocks();
  });

  blocksHost.append(wrap);
}

module.exports = {
  mountBlockDetailsEditor,
};
