const { Notice } = require("obsidian");
const { addButtonIcon, createElement, iconButton, t, textButton, textLine } = require("../helpers");
const { DETAILS_AUTOSAVE_MS, setIconSafe, imageFilesFromTransfer } = require("./modal-ui");
const { insertImageFromFile } = require("./card-detail-images");
const { createDetailsPreview } = require("./details-preview");
const { mountEmbeddedDetailsEditor } = require("./details-embedded-editor");
const { mountBlockDetailsEditor } = require("./details-block-editor");

// Builds the card details field: rendered Markdown by default with an
// embedded CodeMirror editor (or WYSIWYG block editor fallback), autosave,
// and attachment handling.
/**
 * Shows rendered Markdown by default, with a rich editor on demand.
 */
function buildDetailsField(modal, options = {}) {
  const noteMode = !!options.noteMode;
  // Identifies this editor as a side-sheet owner; empty means inline only.
  const sheetKey = noteMode ? textLine(options.sheetKey || "") : "details";
  const fieldTitle = textLine(options.title) || t("modals.details.description");
  const placeholder = textLine(options.placeholder) || t("modals.details.writePlaceholder");
  const initialMarkdown = noteMode ? String(options.markdown || "") : modal.localDetails;
  // Moves forward with every autosave, so the status line tells the truth.
  let savedMarkdown = noteMode ? String(options.savedMarkdown ?? initialMarkdown) : modal.localDetails;
  let draftMarkdown = noteMode ? initialMarkdown : modal.detailsDraft;
  // Reset the block-editor caret hook; the edit branch below re-installs it.
  if (!noteMode) modal.insertDetailAtCaret = null;

  const field = createElement("section", "ot-field ot-details-field");
  const header = createElement("div", "ot-details-heading");
  const heading = createElement("div", "ot-details-heading-title");
  const headingIcon = createElement("span", "ot-details-heading-icon");
  setIconSafe(headingIcon, "align-left");
  heading.append(headingIcon, createElement("span", "", fieldTitle));
  const preview = createElement("div", "ot-markdown-preview markdown-rendered");
  const editor = createElement("textarea", "ot-textarea ot-details-editor is-hidden");
  const isEditing = noteMode || modal.shouldEditDetails();

  if (isEditing && !noteMode && !modal.editingDetails) {
    modal.editingDetails = true;
    modal.detailsDraft = modal.localDetails;
    draftMarkdown = modal.detailsDraft;
    if (modal.sheetPlacements) modal.sheetPlacements.delete(sheetKey);
  }

  editor.placeholder = placeholder;
  editor.value = isEditing ? draftMarkdown : modal.localDetails;
  if (!noteMode) {
    modal.detailsTextarea = editor;
    modal.detailsPreview = preview;
  }

  let renderPreview = () => {};
  // Images are saved one at a time so concurrent inserts don't race the caret.
  const insertImagesSequentially = async (images) => {
    for (const file of images) await insertImageFromFile(modal, file);
    // When adding from the read view, re-render so the new image shows inline.
    if (!modal.editingDetails) renderPreview();
  };

  // Hidden file input backing the "Add image" button (works on mobile too).
  const imageInput = createElement("input", "ot-hidden-file-input");
  imageInput.type = "file";
  imageInput.accept = "image/*";
  imageInput.multiple = true;
  imageInput.addEventListener("change", () => {
    const files = Array.from(imageInput.files || []);
    imageInput.value = "";
    if (files.length) insertImagesSequentially(files).catch(console.error);
  });

  // Paste or drop an image straight into the notes: it's saved into the vault
  // (respecting the attachment-folder setting) and embedded compactly.
  const isFileDrag = (event) => {
    const types = event.dataTransfer && Array.from(event.dataTransfer.types || []);
    return !!(types && types.includes("Files"));
  };
  field.addEventListener("dragover", (event) => {
    if (noteMode || modal.readOnly || !isFileDrag(event)) return;
    event.preventDefault();
    field.classList.add("is-image-drag");
  });
  field.addEventListener("dragleave", (event) => {
    if (!field.contains(event.relatedTarget)) field.classList.remove("is-image-drag");
  });
  field.addEventListener("drop", (event) => {
    if (noteMode || modal.readOnly || !isFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    field.classList.remove("is-image-drag");
    const images = imageFilesFromTransfer(event.dataTransfer);
    if (!images.length) {
      new Notice(t("modals.details.onlyImagesNotice"));
      return;
    }
    insertImagesSequentially(images).catch(console.error);
  });

  if (isEditing) {
    const state = createDetailsEditState({
      modal,
      field,
      editor,
      options,
      noteMode,
      sheetKey,
      getSaved: () => savedMarkdown,
      setSaved: (val) => { savedMarkdown = val; },
      getDraft: () => draftMarkdown,
      setDraft: (val) => { draftMarkdown = val; },
      insertImagesSequentially,
      fieldTitle,
      placeholder,
    });
    const mountedEmbedded = mountEmbeddedDetailsEditor({
      modal,
      field,
      header,
      heading,
      editor,
      imageInput,
      state,
    });
    if (!mountedEmbedded) {
      mountBlockDetailsEditor({
        modal,
        field,
        header,
        heading,
        editor,
        imageInput,
        state,
      });
    }
    return field;
  }

  const showEditor = () => {
    if (modal.readOnly) return;
    modal.detailsEditDismissed = false;
    modal.editingDetails = true;
    modal.detailsDraft = modal.localDetails;
    if (modal.sheetPlacements) modal.sheetPlacements.delete(sheetKey);
    modal.render();
  };

  header.append(heading);
  if (!modal.readOnly) header.append(textButton("pencil", t("modals.details.edit"), showEditor, "ot-details-edit-button"));
  renderPreview = createDetailsPreview({ modal, preview, onEdit: showEditor });
  field.append(preview, editor, imageInput);
  field.prepend(header);
  return field;
}

function createDetailsEditState({
  modal,
  field,
  editor,
  options,
  noteMode,
  sheetKey,
  getSaved,
  setSaved,
  getDraft,
  setDraft,
  insertImagesSequentially,
  fieldTitle,
  placeholder,
}) {
  let saveButton = null;
  let editorStatus = null;
  let saving = false;
  let autoSaving = false;
  let autoSaveTimer = null;

  const normalizedMarkdown = (value) => String(value || "").replace(/\r\n/g, "\n").trim();
  const hasUnsavedChanges = () => normalizedMarkdown(getDraft()) !== normalizedMarkdown(getSaved());
  const updateEditorState = (message = "") => {
    const changed = hasUnsavedChanges();
    if (saveButton) saveButton.disabled = saving;
    if (!editorStatus) return;
    editorStatus.textContent = message || (changed ? t("modals.details.saving") : t("modals.details.saved"));
    editorStatus.classList.toggle("is-dirty", changed && !saving && !message);
    editorStatus.classList.toggle("is-error", message === t("modals.details.saveFailed"));
  };

  const cancelAutoSave = () => {
    if (!autoSaveTimer) return;
    window.clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  };

  const autoSave = async () => {
    if (autoSaving || saving || !field.isConnected || !hasUnsavedChanges()) return;
    const pending = getDraft();
    autoSaving = true;
    updateEditorState(t("modals.details.saving"));
    try {
      if (noteMode) await options.onAutoSave(pending);
      else await modal.autoSaveDetails(pending);
      setSaved(pending);
      autoSaving = false;
      updateEditorState();
    } catch (error) {
      autoSaving = false;
      updateEditorState(t("modals.details.saveFailed"));
      throw error;
    }
  };

  const queueAutoSave = () => {
    if (modal.readOnly || !hasUnsavedChanges()) return;
    cancelAutoSave();
    autoSaveTimer = window.setTimeout(() => {
      autoSaveTimer = null;
      autoSave().catch(console.error);
    }, DETAILS_AUTOSAVE_MS);
  };

  const flushOnBlur = (event) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    if (!autoSaveTimer) return;
    cancelAutoSave();
    autoSave().catch(console.error);
  };

  // The single funnel every edit passes through, whichever editor produced it.
  const applyDraft = (value) => {
    setDraft(value);
    if (!noteMode) modal.detailsDraft = value;
    editor.value = value;
    if (noteMode && options.onDraftChange) options.onDraftChange(value);
    updateEditorState();
    queueAutoSave();
  };

  /**
   * Leaves the editing session, writing anything the autosave has not caught
   * up with yet. There is no discard path: what was typed is already on disk.
   */
  const finishEditing = async () => {
    if (saving) return;
    saving = true;
    cancelAutoSave();
    updateEditorState(t("modals.details.saving"));
    try {
      if (noteMode) {
        await options.onSave(getDraft());
        modal.closeSideSheet(sheetKey);
        return;
      }
      await modal.persistDetailsDraft(getDraft());
      modal.render();
    } catch (error) {
      saving = false;
      updateEditorState(t("modals.details.saveFailed"));
      throw error;
    }
  };

  // One "Done" control: everything typed is written as it is typed, so there is
  // nothing left to confirm and nothing to cancel back to.
  const buildEditorActions = () => {
    const actions = createElement("div", "ot-details-actions");
    const actionInfo = createElement("div", "ot-details-action-info");
    editorStatus = createElement("span", "ot-details-status", t("modals.details.saved"));
    editorStatus.setAttribute("aria-live", "polite");
    actionInfo.append(
      editorStatus,
      createElement("span", "ot-details-shortcut", t("modals.details.shortcutHint")),
    );

    const actionButtons = createElement("div", "ot-details-action-buttons");
    saveButton = createElement("button", "mod-cta ot-save-button", t("modals.common.done"));
    addButtonIcon(saveButton, "check");
    saveButton.type = "button";
    saveButton.addEventListener("click", () => finishEditing().catch(console.error));
    actionButtons.append(saveButton);
    actions.append(actionInfo, actionButtons);
    updateEditorState();
    return actions;
  };

  // Toolbar buttons must not steal focus from the contenteditable on mousedown,
  // or the user's selection collapses before the command can format it.
  const keepEditorSelection = (button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault());
    return button;
  };

  const makeTool = (icon, label, onClick) => {
    const button = iconButton(icon, label, (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick(event);
    });
    button.classList.add("ot-details-tool");
    return keepEditorSelection(button);
  };

  const makeTextTool = (label, title, onClick) => {
    const button = createElement("button", "ot-details-tool ot-details-text-tool", label);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick(event);
    });
    return keepEditorSelection(button);
  };

  return {
    noteMode,
    sheetKey,
    fieldTitle,
    placeholder,
    getDraft,
    applyDraft,
    flushOnBlur,
    finishEditing,
    buildEditorActions,
    insertImagesSequentially,
    makeTool,
    makeTextTool,
  };
}

module.exports = {
  buildDetailsField,
};
