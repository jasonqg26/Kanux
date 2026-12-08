const { Modal, Notice } = require("obsidian");
const { cardCodeChip, createElement, dateRangeLabel, iconButton, t, textButton } = require("../helpers");
const { confirmAction } = require("./prompt-modals");
const { CardModal } = require("./card-modal");

/**
 * Dedicated dialog for browsing, restoring, opening, or deleting archived cards
 * on a board without cluttering the active board columns.
 */
class ArchivedCardsModal extends Modal {
  constructor(app, plugin, boardId = null) {
    super(app);
    this.plugin = plugin;
    this.boardId = boardId;
    this.query = "";
  }

  onOpen() {
    this.modalEl.addClass("ot-archived-modal-shell");
    this.render();
  }

  getBoard() {
    return (this.boardId ? this.plugin.findBoard(this.boardId) : null) || this.plugin.getBoard();
  }

  render() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("ot-archived-modal");

    const board = this.getBoard();
    if (!board) {
      contentEl.createEl("p", { text: t("modals.archived.createBoardFirst") });
      return;
    }

    const archived = this.plugin.getArchivedCards(board.id);
    const header = createElement("div", "ot-archived-modal-header");
    header.append(
      createElement("h3", "", t("modals.archived.title", { board: board.name })),
      createElement("span", "ot-archived-modal-count", t("modals.archived.count", {
        count: archived.length,
        unit: archived.length === 1 ? t("board.home.cardOne") : t("board.home.cardMany"),
      }))
    );

    const controls = createElement("div", "ot-archived-modal-controls");
    const search = createElement("input", "ot-archived-modal-search");
    search.type = "search";
    search.placeholder = t("modals.archived.filterPlaceholder");
    search.setAttribute("aria-label", t("modals.archived.filterAria"));
    search.value = this.query;
    controls.append(search);

    if (archived.length) {
      const deleteAll = textButton("trash", t("modals.archived.deleteAll"), async () => {
        const message = t("modals.archived.deleteAllMessage", {
          count: archived.length,
          unit: archived.length === 1 ? t("board.home.cardOne") : t("board.home.cardMany"),
          board: board.name,
        });
        if (!await confirmAction(this.app, t("modals.archived.deleteAllTitle"), message)) return;
        const count = await this.plugin.deleteArchivedCardsInBoard(board.id);
        new Notice(t("modals.archived.deletedAllNotice", {
          count,
          unit: count === 1 ? t("board.home.cardOne") : t("board.home.cardMany"),
        }));
        this.render();
      }, "mod-warning");
      controls.append(deleteAll);
    }

    const listEl = createElement("div", "ot-archived-modal-list");
    const paintList = () => {
      const term = String(this.query || "").trim().toLocaleLowerCase();
      const filtered = archived.filter(({ card, list }) => {
        if (!term) return true;
        return `${card.code || ""} ${card.title || ""} ${list.title || ""}`.toLocaleLowerCase().includes(term);
      });
      listEl.replaceChildren();
      if (!filtered.length) {
        listEl.append(createElement(
          "p",
          "ot-archived-modal-empty",
          archived.length ? t("modals.archived.emptyFiltered") : t("modals.archived.emptyBoard")
        ));
        return;
      }
      filtered.forEach(({ card, list }) => listEl.append(this.buildRow(board, card, list)));
    };

    search.addEventListener("input", () => {
      this.query = search.value;
      paintList();
    });

    paintList();
    contentEl.append(header, controls, listEl);
    requestAnimationFrame(() => search.focus());
  }

  buildRow(board, card, list) {
    const row = createElement("div", "ot-archived-modal-row");
    const info = createElement("div", "ot-archived-modal-info");
    const titleRow = createElement("div", "ot-archived-modal-title");
    if (card.code) {
      const codeLook = this.plugin.getBoardAppearance
        ? this.plugin.getBoardAppearance(board.id).codes
        : undefined;
      titleRow.append(cardCodeChip(card.code, codeLook));
    }
    titleRow.append(createElement("span", "ot-archived-modal-name", card.title || t("core.untitledCard")));

    const meta = createElement("div", "ot-archived-modal-meta");
    const dot = createElement("span", "ot-list-color-dot");
    if (list.color) dot.style.backgroundColor = list.color;
    meta.append(dot, createElement("span", "", list.title));
    const dateText = dateRangeLabel(card.startDate, card.dueDate);
    if (dateText) meta.append(createElement("span", "ot-archived-modal-date", dateText));

    info.append(titleRow, meta);

    const actions = createElement("div", "ot-archived-modal-actions");
    const restoreBtn = textButton("archive-restore", t("modals.archived.restore"), async () => {
      await this.plugin.toggleCardArchived(card.id);
      new Notice(t("modals.archived.restoredNotice"));
      this.render();
    });
    const openBtn = iconButton("file-text", t("modals.archived.openCard"), () => {
      this.close();
      new CardModal(this.app, this.plugin, card.id).open();
    });
    const deleteBtn = iconButton("trash", t("modals.archived.deleteCard"), async () => {
      const confirmed = await confirmAction(this.app, t("modals.archived.deleteCard"), t("modals.archived.deleteCardMessage", { title: card.title }));
      if (!confirmed) return;
      await this.plugin.deleteCard(card.id);
      new Notice(t("modals.archived.deletedNotice"));
      this.render();
    });
    deleteBtn.classList.add("mod-warning");
    actions.append(restoreBtn, openBtn, deleteBtn);

    row.append(info, actions);
    return row;
  }
}

module.exports = { ArchivedCardsModal };
