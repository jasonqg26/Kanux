const { FuzzySuggestModal, Modal, Notice } = require("obsidian");
const { VIEW_TYPE, createElement, t, textLine } = require("../helpers");

function buildBoardListFields(container, plugin, initialBoardId) {
  const boards = (plugin.data && plugin.data.boards ? plugin.data.boards : []).filter((b) => b && b.lists && b.lists.length);
  const boardField = createElement("div", "ot-picker-modal-field");
  boardField.append(createElement("label", "ot-picker-modal-label", t("modals.picker.board")));
  const boardSelect = createElement("select", "ot-picker-modal-select");
  boards.forEach((board) => boardSelect.append(new Option(board.name, board.id)));
  if (initialBoardId && boards.some((b) => b.id === initialBoardId)) boardSelect.value = initialBoardId;
  boardField.append(boardSelect);

  const listField = createElement("div", "ot-picker-modal-field");
  listField.append(createElement("label", "ot-picker-modal-label", t("modals.picker.list")));
  const listSelect = createElement("select", "ot-picker-modal-select");
  listField.append(listSelect);

  const syncLists = () => {
    const selected = boards.find((b) => b.id === boardSelect.value) || boards[0];
    listSelect.replaceChildren();
    if (!selected) return;
    selected.lists.forEach((list) => listSelect.append(new Option(list.title, list.id)));
  };
  syncLists();
  boardSelect.addEventListener("change", syncLists);

  container.append(boardField, listField);
  return { boards, boardSelect, listSelect };
}

class BoardSwitchModal extends FuzzySuggestModal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.setPlaceholder(t("modals.picker.switchPlaceholder"));
  }

  getItems() {
    return (this.plugin.data && this.plugin.data.boards) || [];
  }

  getItemText(board) {
    return board.name || t("core.untitledBoard");
  }

  async onChooseItem(board) {
    if (!board) return;
    this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
      if (leaf.view) leaf.view.showingBoardHome = false;
    });
    await this.plugin.setActiveBoard(board.id);
    await this.plugin.activateView();
  }
}

class MoveCardToBoardModal extends Modal {
  constructor(app, plugin, cardId) {
    super(app);
    this.plugin = plugin;
    this.cardId = cardId;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    const card = this.plugin.data.cards && this.plugin.data.cards[this.cardId];
    if (!card) {
      contentEl.createEl("p", { text: t("modals.picker.cardMissing") });
      return;
    }

    const sourceBoard = this.plugin.findBoardForCard(card);
    contentEl.createEl("h3", { text: t("modals.picker.moveTitle", { title: card.title }) });

    const otherBoard = (this.plugin.data.boards || []).find((b) => sourceBoard && b.id !== sourceBoard.id && b.lists && b.lists.length);
    const { boards, boardSelect, listSelect } = buildBoardListFields(contentEl, this.plugin, otherBoard ? otherBoard.id : (sourceBoard && sourceBoard.id));
    if (!boards.length) {
      contentEl.createEl("p", { text: t("modals.picker.needBoardList") });
      return;
    }

    const insideSourceFolder = !!(sourceBoard && sourceBoard.folderPath && card.filePath && card.filePath.startsWith(`${sourceBoard.folderPath}/`));
    let moveFileCheckbox = null;
    if (insideSourceFolder) {
      const checkRow = createElement("label", "ot-picker-modal-check");
      moveFileCheckbox = createElement("input");
      moveFileCheckbox.type = "checkbox";
      moveFileCheckbox.checked = true;
      checkRow.append(moveFileCheckbox, createElement("span", "", t("modals.picker.moveFile")));
      contentEl.append(checkRow);
    }

    const actions = createElement("div", "ot-picker-modal-actions");
    const cancel = createElement("button", "", t("modals.common.cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const submit = createElement("button", "mod-cta", t("modals.picker.moveSubmit"));
    submit.type = "button";
    // A second click while the move still runs would move the card twice.
    let moving = false;
    submit.addEventListener("click", async () => {
      if (moving) return;
      moving = true;
      try {
        const moved = await this.plugin.moveCardToBoard(this.cardId, boardSelect.value, listSelect.value, {
          moveFile: moveFileCheckbox ? moveFileCheckbox.checked : false,
        });
        if (moved) {
          const targetBoard = this.plugin.findBoard(boardSelect.value);
          new Notice(t("modals.picker.movedNotice", { board: targetBoard ? targetBoard.name : t("modals.picker.boardFallback") }));
        }
        this.close();
      } finally {
        moving = false;
      }
    });
    actions.append(cancel, submit);
    contentEl.append(actions);
  }
}

class QuickAddCardModal extends Modal {
  constructor(app, plugin, existingFile = null) {
    super(app);
    this.plugin = plugin;
    this.existingFile = existingFile;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    const isLinkMode = !!(this.existingFile && this.existingFile.path);
    contentEl.createEl("h3", { text: isLinkMode ? t("modals.picker.addCurrentNoteTitle") : t("modals.picker.quickAddTitle") });

    const activeBoard = this.plugin.getBoard();
    const { boards, boardSelect, listSelect } = buildBoardListFields(contentEl, this.plugin, activeBoard && activeBoard.id);
    if (!boards.length) {
      contentEl.createEl("p", { text: t("modals.picker.needBoardList") });
      return;
    }

    let titleInput = null;
    if (isLinkMode) {
      const noteInfo = createElement("p", "ot-picker-modal-note", t("modals.picker.notePath", { path: this.existingFile.path }));
      contentEl.append(noteInfo);
    } else {
      const titleField = createElement("div", "ot-picker-modal-field");
      titleField.append(createElement("label", "ot-picker-modal-label", t("modals.picker.cardTitle")));
      titleInput = createElement("input", "ot-picker-modal-input");
      titleInput.type = "text";
      titleInput.placeholder = t("modals.picker.cardTitlePlaceholder");
      titleField.append(titleInput);
      contentEl.append(titleField);
    }

    // A second Enter or click while the first add still runs would add the card twice.
    let submitting = false;
    const submitForm = async () => {
      if (submitting) return;
      submitting = true;
      try {
        const listId = listSelect.value;
        if (!listId) return;
        if (isLinkMode) {
          const cardId = await this.plugin.linkExistingNoteAsCard(this.existingFile, listId);
          if (cardId) new Notice(t("modals.picker.addedNoteNotice", { name: this.existingFile.basename }));
          this.close();
          return;
        }
        const title = textLine(titleInput.value);
        if (!title) {
          titleInput.focus();
          return;
        }
        await this.plugin.createCard(listId, title);
        new Notice(t("modals.picker.createdCardNotice", { title }));
        this.close();
      } finally {
        submitting = false;
      }
    };

    if (titleInput) {
      titleInput.addEventListener("keydown", (event) => {
        // Enter that commits IME composition only confirms the typed text.
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          submitForm();
        }
      });
      requestAnimationFrame(() => titleInput.focus());
    }

    const actions = createElement("div", "ot-picker-modal-actions");
    const cancel = createElement("button", "", t("modals.common.cancel"));
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const submit = createElement("button", "mod-cta", isLinkMode ? t("modals.picker.addNote") : t("modals.picker.addCard"));
    submit.type = "button";
    submit.addEventListener("click", submitForm);
    actions.append(cancel, submit);
    contentEl.append(actions);
  }
}

module.exports = {
  BoardSwitchModal,
  MoveCardToBoardModal,
  QuickAddCardModal,
};
