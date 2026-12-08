const { Menu, Notice } = require("obsidian");
const { createElement, t, textLine } = require("../helpers");
const { createEmbeddedMarkdownEditor } = require("../editor/embedded-editor");
const { imageFilesFromTransfer } = require("./modal-ui");
const { TextPromptModal } = require("./prompt-modals");
const { VaultNoteSuggestModal } = require("./vault-suggest-modals");

/**
 * Attempts to mount Obsidian's native Live Preview editor (CodeMirror 6).
 * Returns true if mounted, or false when the internal API is unavailable so
 * the caller can fall back to the WYSIWYG block editor.
 */
function mountEmbeddedDetailsEditor({ modal, field, header, heading, editor, imageInput, state }) {
  const { noteMode, sheetKey, fieldTitle, placeholder } = state;
  const draftMarkdown = state.getDraft();
  const embeddedHost = createElement("div", "ot-embedded-editor");
  // A card made from a fill-in-the-gaps template asks for the caret in its
  // first blank; everything else starts at the end, ready to keep writing.
  const caret = !noteMode && typeof modal.focusDetailsAt === "number"
    ? Math.min(modal.focusDetailsAt, draftMarkdown.length)
    : draftMarkdown.length;
  if (!noteMode) modal.focusDetailsAt = null;

  const embeddedEditor = createEmbeddedMarkdownEditor(modal.app, embeddedHost, {
    value: draftMarkdown,
    placeholder,
    cursorLocation: { anchor: caret, head: caret },
    onChange: (value) => state.applyDraft(value),
    onSubmit: () => state.finishEditing().catch(console.error),
    onEscape: () => state.finishEditing().catch(console.error),
    onPaste: (event) => {
      const images = imageFilesFromTransfer(event.clipboardData);
      if (!images.length || noteMode) return false;
      state.insertImagesSequentially(images).catch(console.error);
      return true;
    },
  });
  if (!embeddedEditor) return false;

  modal.trackEmbeddedEditor(embeddedEditor);
  editor.value = draftMarkdown;
  if (!noteMode) {
    modal.insertDetailAtCaret = (markup) => {
      embeddedEditor.insertAtCursor(markup);
      return true;
    };
  }

  const editorFrame = createElement("div", "ot-trello-editor");
  editorFrame.addEventListener("focusout", state.flushOnBlur);
  const toolbar = buildEmbeddedToolbar({ modal, fieldTitle, embeddedEditor, imageInput, noteMode, state });
  editorFrame.append(toolbar, embeddedHost);

  const actions = state.buildEditorActions();
  header.append(heading);
  // With room beside the modal, the editor opens as a page-like side
  // sheet and the card stays fully visible; otherwise it edits inline.
  // Placement is pinned for the whole editing session: a later modal
  // re-render (e.g. opening a checklist description) must not migrate an
  // inline editor into the sheet - the panel would seem to open itself.
  const pinnedInline = !!(sheetKey && modal.sheetPlacements && modal.sheetPlacements.get(sheetKey) === "inline");
  const sheetContent = sheetKey && !pinnedInline ? modal.openDetailsSideSheet(fieldTitle, sheetKey) : null;
  if (sheetKey && modal.sheetPlacements && !sheetContent) modal.sheetPlacements.set(sheetKey, "inline");
  if (sheetContent) {
    editorFrame.classList.add("ot-side-sheet-editor");
    sheetContent.append(editorFrame, actions);
    const sideNote = createElement("div", "ot-side-editing-note", t("modals.details.sidePanelNote"));
    field.append(header, sideNote, imageInput, editor);
  } else {
    field.append(header, editorFrame, actions, imageInput, editor);
  }
  requestAnimationFrame(() => embeddedEditor.focusEditor());
  return true;
}

function buildEmbeddedToolbar({ modal, fieldTitle, embeddedEditor, imageInput, noteMode, state }) {
  const { makeTool, makeTextTool } = state;
  const toolbar = createElement("div", "ot-details-toolbar");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", t("modals.details.formattingAria", { field: fieldTitle }));

  const stripLineMarkers = (text) => text.replace(/^\s*(#{1,6}\s+|[-*]\s+|\d+[.)]\s+|>\s+)/, "");
  const setHeadingLevel = (level) => embeddedEditor.setLinePrefix((text) => `${level ? `${"#".repeat(level)} ` : ""}${stripLineMarkers(text)}`);
  const openCmHeadingMenu = (event) => {
    const menu = new Menu();
    [1, 2, 3].forEach((level) => {
      menu.addItem((item) => item.setTitle(t("modals.details.headingN", { level })).onClick(() => setHeadingLevel(level)));
    });
    menu.addItem((item) => item.setTitle(t("modals.details.normalText")).onClick(() => setHeadingLevel(0)));
    menu.showAtMouseEvent(event);
  };
  const insertCmLink = () => {
    new TextPromptModal(modal.app, t("modals.details.linkTitle"), "https://...", "https://", (url) => {
      const target = textLine(url);
      if (!target || target === "https://") return;
      const label = embeddedEditor.selectionText;
      embeddedEditor.insertAtCursor(`[${label || target}](${target})`);
    }).open();
  };
  const insertCmVaultNote = () => {
    const label = embeddedEditor.selectionText;
    new VaultNoteSuggestModal(modal.app, (file) => {
      const target = file.path.replace(/\.md$/i, "");
      embeddedEditor.insertAtCursor(label ? `[[${target}|${label}]]` : `[[${target}]]`);
    }).open();
  };

  const leftTools = createElement("div", "ot-details-toolbar-group");
  leftTools.append(
    makeTextTool("Tt", t("modals.details.heading"), openCmHeadingMenu),
    makeTextTool("B", t("modals.details.bold"), () => embeddedEditor.wrapSelection("**")),
    makeTextTool("I", t("modals.details.italic"), () => embeddedEditor.wrapSelection("*")),
    makeTextTool("S", t("modals.details.strikethrough"), () => embeddedEditor.wrapSelection("~~")),
    makeTool("quote", t("modals.details.quote"), () => embeddedEditor.setLinePrefix((text) => `> ${text}`)),
    makeTool("list", t("modals.details.bulletedList"), () => embeddedEditor.setLinePrefix((text) => `- ${stripLineMarkers(text)}`)),
    makeTool("list-ordered", t("modals.details.numberedList"), () => embeddedEditor.setLinePrefix((text, index) => `${index + 1}. ${stripLineMarkers(text)}`)),
    makeTool("link", t("modals.details.linkTitle"), insertCmLink),
    makeTool("file-text", t("modals.details.linkVaultNote"), insertCmVaultNote),
    ...(!noteMode ? [makeTool("image", t("modals.details.addImage"), () => imageInput.click())] : []),
    makeTool("minus", t("modals.details.divider"), () => embeddedEditor.insertAtCursor("\n---\n"))
  );
  const rightTools = createElement("div", "ot-details-toolbar-group");
  rightTools.append(makeTool("code-2", t("modals.details.inlineCode"), () => embeddedEditor.wrapSelection("`")));
  rightTools.append(makeTool("help-circle", t("modals.details.formattingHelp"), () => new Notice(t("modals.details.embeddedHelpNotice"))));
  toolbar.append(leftTools, rightTools);
  return toolbar;
}

module.exports = {
  mountEmbeddedDetailsEditor,
};
