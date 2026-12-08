const { FuzzySuggestModal, Modal, Notice } = require("obsidian");
const { LIST_COLORS, addButtonIcon, cardFileBaseName, cleanColor, cleanWipLimit, createElement, t, textLine } = require("../helpers");

class VaultFolderSuggestModal extends FuzzySuggestModal {
  constructor(app, onChoose, placeholder = "", options = {}) {
    super(app);
    this.onChoose = onChoose;
    this.includeRoot = options.includeRoot !== false;
    this.setPlaceholder(placeholder || t("modals.prompt.chooseFolder"));
  }

  getItems() {
    const includeRoot = this.includeRoot !== false;
    const seen = new Set(includeRoot ? [""] : []);
    const folders = includeRoot ? [""] : [];
    const files = typeof this.app.vault.getAllLoadedFiles === "function"
      ? this.app.vault.getAllLoadedFiles()
      : [];
    files.forEach((item) => {
      if (!item || !Array.isArray(item.children)) return;
      const folderPath = item.path === "/" ? "" : String(item.path || "");
      if (!folderPath && !includeRoot) return;
      if (seen.has(folderPath)) return;
      seen.add(folderPath);
      folders.push(folderPath);
    });
    return folders.sort((a, b) => {
      if (!a) return -1;
      if (!b) return 1;
      return a.localeCompare(b);
    });
  }

  getItemText(folderPath) {
    return folderPath || t("modals.prompt.vaultRoot");
  }

  onChooseItem(folderPath) {
    this.onChoose(folderPath);
  }
}

// Reusable text prompt and confirmation dialogs.
class TextPromptModal extends Modal {
  constructor(app, title, placeholder, initialValue, onSubmit) {
    super(app);
    this.title = title;
    this.placeholder = placeholder;
    this.initialValue = initialValue || "";
    this.onSubmit = onSubmit;
    this.submitting = false;
  }

  onOpen() {
    this.contentEl.replaceChildren();
    this.contentEl.addClass("ot-prompt-modal");

    this.contentEl.append(createElement("h2", "", this.title));

    const input = createElement("input", "ot-input");
    input.type = "text";
    input.placeholder = this.placeholder;
    input.value = this.initialValue;
    this.contentEl.append(input);

    const actions = createElement("div", "ot-modal-actions");
    const cancel = createElement("button", "", t("modals.common.cancel"));
    const save = createElement("button", "mod-cta ot-save-button", t("modals.common.save"));
    addButtonIcon(cancel, "x");
    addButtonIcon(save, "check");
    cancel.type = "button";
    save.type = "button";

    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", () => this.submit(input.value));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        this.submit(input.value);
      }
    });

    actions.append(cancel, save);
    this.contentEl.append(actions);

    requestAnimationFrame(() => input.focus());
  }

  submit(value) {
    if (this.submitting) return;
    const cleanValue = textLine(value);
    if (!cleanValue) {
      new Notice(t("modals.prompt.emptyNameNotice"));
      return;
    }

    this.submitting = true;
    this.close();
    Promise.resolve(this.onSubmit(cleanValue)).catch((error) => {
      console.error(error);
      new Notice(t("modals.prompt.saveFailedNotice"));
    });
  }
}

class ConfirmModal extends Modal {
  /**
   * The defaults describe the destructive confirmation this dialog started as.
   * A caller gating a reversible action (a dependency warning, for example)
   * overrides the confirm button and drops the irreversibility warning.
   */
  constructor(app, title, message, resolve, options = {}) {
    super(app);
    this.title = title;
    this.message = message;
    this.resolve = resolve;
    this.settled = false;
    this.confirmText = textLine(options.confirmText) || t("modals.common.delete");
    this.confirmIcon = textLine(options.confirmIcon) || "trash-2";
    this.confirmClass = options.danger === false ? "mod-cta" : "mod-warning";
    this.warning = options.warning === undefined ? t("modals.confirm.irreversible") : textLine(options.warning);
    // A dialog with nothing to decide (see alertAction) drops the Cancel button.
    this.hideCancel = !!options.hideCancel;
    // Whatever the message introduces, listed one per line: a run-on sentence
    // of quoted names is unreadable past the second one.
    this.details = (Array.isArray(options.details) ? options.details : []).map(textLine).filter(Boolean);
  }

  onOpen() {
    this.modalEl.addClass("ot-confirm-modal-shell");
    this.contentEl.addClass("ot-confirm-modal");
    const heading = createElement("div", "ot-confirm-heading");
    heading.append(createElement("h2", "", this.title));

    const message = createElement("p", "ot-confirm-message", this.message);
    const actions = createElement("div", "ot-confirm-actions");
    const confirm = createElement("button", this.confirmClass, this.confirmText);
    confirm.type = "button";
    addButtonIcon(confirm, this.confirmIcon);
    confirm.addEventListener("click", () => this.finish(true));

    let initialFocus = confirm;
    if (!this.hideCancel) {
      const cancel = createElement("button", "", t("modals.common.cancel"));
      cancel.type = "button";
      addButtonIcon(cancel, "x");
      cancel.addEventListener("click", () => this.finish(false));
      actions.append(cancel);
      initialFocus = cancel;
    }
    actions.append(confirm);

    const warning = this.warning ? createElement("p", "ot-confirm-warning", this.warning) : null;
    this.contentEl.replaceChildren(...[heading, message, this.renderDetails(), warning, actions].filter(Boolean));
    requestAnimationFrame(() => initialFocus.focus());
  }

  renderDetails() {
    if (!this.details.length) return null;
    const list = createElement("ul", "ot-confirm-list");
    this.details.forEach((detail) => list.append(createElement("li", "", detail)));
    return list;
  }

  finish(confirmed) {
    if (this.settled) return;
    this.settled = true;
    this.resolve(confirmed);
    this.close();
  }

  onClose() {
    if (!this.settled) {
      this.settled = true;
      this.resolve(false);
    }
  }
}

function confirmAction(app, title, message, options) {
  if (!app || !app.workspace) return Promise.resolve(true);
  return new Promise((resolve) => new ConfirmModal(app, title, message, resolve, options).open());
}

/**
 * A one-button dialog for something the user has to read rather than decide:
 * the action was already refused, so there is nothing left to confirm.
 */
function alertAction(app, title, message, details) {
  if (!app || !app.workspace) return Promise.resolve();
  return new Promise((resolve) => new ConfirmModal(app, title, message, () => resolve(), {
    details,
    confirmText: t("modals.common.understood"),
    confirmIcon: "check",
    danger: false,
    warning: "",
    hideCancel: true,
  }).open());
}

class CreateBoardModal extends Modal {
  constructor(app, plugin, onSubmit) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
    this.submitting = false;
  }

  onOpen() {
    this.contentEl.replaceChildren();
    this.contentEl.addClass("ot-prompt-modal");
    this.contentEl.append(createElement("h2", "", t("modals.createBoard.title")));

    const nameInput = createElement("input", "ot-input");
    nameInput.type = "text";
    nameInput.placeholder = t("modals.createBoard.namePlaceholder");
    this.contentEl.append(nameInput);

    const { sectionEl, templateSelect } = this.renderListTemplateSection();
    this.contentEl.append(sectionEl);

    const { detailsEl, folderInput, updatePreview } = this.renderAdvancedSection(nameInput);
    this.contentEl.append(detailsEl);

    const actions = createElement("div", "ot-modal-actions");
    const cancel = createElement("button", "", t("modals.createBoard.cancel"));
    const create = createElement("button", "mod-cta ot-save-button", t("modals.createBoard.create"));
    addButtonIcon(cancel, "x");
    addButtonIcon(create, "check");
    cancel.type = "button";
    create.type = "button";

    const handleSubmit = () => this.submit(nameInput.value, folderInput.value, templateSelect.value);
    const submitOnEnter = (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      handleSubmit();
    };

    cancel.addEventListener("click", () => this.close());
    create.addEventListener("click", handleSubmit);
    nameInput.addEventListener("keydown", submitOnEnter);
    folderInput.addEventListener("keydown", submitOnEnter);
    nameInput.addEventListener("input", updatePreview);
    folderInput.addEventListener("input", updatePreview);

    actions.append(cancel, create);
    this.contentEl.append(actions);
    requestAnimationFrame(() => nameInput.focus());
  }

  renderListTemplateSection() {
    const templates = typeof this.plugin.getListTemplates === "function" ? this.plugin.getListTemplates() : [];
    const seedDefault = !(this.plugin.data && this.plugin.data.seedDefaultLists === false);

    const sectionEl = createElement("div", "ot-board-template-section");
    sectionEl.append(createElement("label", "ot-board-advanced-label", t("modals.createBoard.listsLabel")));

    const templateSelect = createElement("select", "dropdown ot-board-template-select");
    const addOption = (value, label) => {
      const option = createElement("option", "", label);
      option.value = value;
      templateSelect.append(option);
    };
    addOption("", seedDefault ? t("modals.createBoard.listsDefault") : t("modals.createBoard.listsDefaultEmpty"));
    if (seedDefault) addOption("__empty__", t("modals.createBoard.listsEmpty"));
    templates.forEach((tpl) => {
      const count = Array.isArray(tpl.lists) ? tpl.lists.length : 0;
      const key = count === 1 ? "modals.createBoard.templateOptionOne" : "modals.createBoard.templateOptionMany";
      addOption(`tpl:${tpl.id}`, t(key, { name: tpl.name, count }));
    });
    templateSelect.value = "";

    const previewEl = createElement("div", "ot-board-template-preview");
    const resolveLists = () => {
      const value = templateSelect.value;
      if (value === "__empty__") return [];
      if (value.startsWith("tpl:")) {
        const id = value.slice(4);
        const found = templates.find((item) => item.id === id);
        return found && Array.isArray(found.lists) ? found.lists : [];
      }
      if (!seedDefault) return [];
      return [
        { title: t("core.defaultList.todo"), color: LIST_COLORS[0], wipLimit: 0 },
        { title: t("core.defaultList.doing"), color: LIST_COLORS[1], wipLimit: 0 },
        { title: t("core.defaultList.done"), color: LIST_COLORS[2], wipLimit: 0 },
      ];
    };

    const renderPreview = () => {
      const lists = resolveLists();
      if (!lists.length) {
        previewEl.replaceChildren(createElement("span", "ot-board-template-empty-hint", t("modals.createBoard.emptyListsPreview")));
        return;
      }
      const chips = lists.map((list, index) => {
        const chip = createElement("span", "ot-board-template-chip");
        const dot = createElement("span", "ot-list-color-dot");
        dot.style.backgroundColor = cleanColor(list && list.color) || LIST_COLORS[index % LIST_COLORS.length];
        const titleEl = createElement("span", "ot-board-template-chip-title", textLine(list && list.title) || t("core.untitledList"));
        chip.append(dot, titleEl);
        const wip = cleanWipLimit(list && list.wipLimit);
        if (wip > 0) chip.append(createElement("span", "ot-board-template-chip-wip", `/${wip}`));
        return chip;
      });
      previewEl.replaceChildren(...chips);
    };

    renderPreview();
    templateSelect.addEventListener("change", renderPreview);

    sectionEl.append(templateSelect, previewEl);
    return { sectionEl, templateSelect };
  }

  renderAdvancedSection(nameInput) {
    const detailsEl = createElement("details", "ot-board-advanced");
    detailsEl.open = false;
    detailsEl.append(createElement("summary", "ot-board-advanced-summary", t("modals.createBoard.advanced")));

    const body = createElement("div", "ot-board-advanced-body");
    body.append(createElement("label", "ot-board-advanced-label", t("modals.createBoard.parentFolder")));

    const folderRow = createElement("div", "ot-board-folder-row");
    const folderInput = createElement("input", "ot-input ot-board-folder-input");
    folderInput.type = "text";
    folderInput.placeholder = t("modals.createBoard.parentPlaceholder");
    folderInput.value = this.plugin.getDefaultBoardsFolder();

    const browse = createElement("button", "ot-board-folder-browse", t("modals.createBoard.browse"));
    browse.type = "button";
    addButtonIcon(browse, "folder");

    folderRow.append(folderInput, browse);
    body.append(folderRow);
    body.append(createElement(
      "p",
      "ot-board-advanced-hint",
      t("modals.createBoard.parentHint"),
    ));

    const previewEl = createElement("div", "ot-board-path-preview");
    const updatePreview = () => {
      previewEl.textContent = t("modals.createBoard.pathPreview", { path: this.previewPath(nameInput.value, folderInput.value) });
    };
    updatePreview();

    browse.addEventListener("click", () => {
      new VaultFolderSuggestModal(
        this.app,
        (folderPath) => {
          folderInput.value = folderPath;
          updatePreview();
        },
        t("modals.createBoard.chooseParentFolder"),
      ).open();
    });

    body.append(previewEl);
    detailsEl.append(body);
    return { detailsEl, folderInput, updatePreview };
  }

  previewPath(nameValue, folderValue) {
    const boardFolder = cardFileBaseName(textLine(nameValue) || t("modals.createBoard.namePlaceholder"));
    const parent = this.plugin.normalizeBoardsFolder(folderValue);
    return parent ? `${parent}/${boardFolder}` : boardFolder;
  }

  submit(nameValue, folderValue, listSelection = "") {
    if (this.submitting) return;
    const cleanName = textLine(nameValue);
    if (!cleanName) {
      new Notice(t("modals.createBoard.emptyNameNotice"));
      return;
    }

    const parentFolder = this.plugin.normalizeBoardsFolder(folderValue);
    const payload = { name: cleanName, parentFolder };
    if (listSelection === "__empty__") {
      payload.emptyLists = true;
    } else if (typeof listSelection === "string" && listSelection.startsWith("tpl:")) {
      payload.listTemplateId = listSelection.slice(4);
    }

    this.submitting = true;
    this.close();
    Promise.resolve(this.onSubmit(payload)).catch((error) => {
      console.error(error);
      new Notice(t("modals.createBoard.createFailedNotice"));
    });
  }
}

module.exports = {
  CreateBoardModal,
  TextPromptModal,
  VaultFolderSuggestModal,
  ConfirmModal,
  alertAction,
  confirmAction,
};
