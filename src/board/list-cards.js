const { Menu, Notice, setIcon } = require("obsidian");

// Board-mode rendering: list columns, cards, composers, badges, avatars, and
// the card/list context menus.
const {
  DEPENDENCY_BLOCK_NONE,
  LIST_DRAG_TYPE,
  addButtonIcon,
  cardCodeChip,
  cardLabelsElement,
  checklistItems,
  checklistStats,
  cleanWipLimit,
  createElement,
  dateRangeLabel,
  firstPlaceholderIndex,
  hasDragType,
  iconButton,
  renderIcon,
  t,
  textButton,
  textLine,
} = require("../helpers");
const {
  CardDatesModal,
  CardModal,
  CardTemplateLibraryModal,
  CardTemplateModal,
  ListColorModal,
  MoveCardToBoardModal,
  TextPromptModal,
  buildMemberAvatarElement,
  confirmAction,
} = require("../modals");

const listCardMethods = {
  /**
   * Renders one column and wires list-level drag/drop targets.
   */
  renderList(list) {
    const board = this.plugin.getBoard();
    const state = board ? this.getTableState(board) : null;
    const filterCount = state ? this.activeFilterCount({ ...state, listId: "all" }) : 0;
    const queryTerms = state ? this.normalizeTableSearch(state.query).split(/\s+/).filter(Boolean) : [];
    const activeCount = list.cardIds.filter((cardId) => {
      const card = this.plugin.data.cards[cardId];
      return card && !card.archived;
    }).length;
    const visibleCards = list.cardIds
      .map((cardId) => this.plugin.data.cards[cardId])
      .filter((card) => {
        if (!card) return false;
        if (!state) return !card.archived;
        return this.tableRowMatches({ card, list }, { ...state, listId: "all" }, queryTerms);
      });
    const wipLimit = cleanWipLimit(list.wipLimit);
    const isWipExceeded = wipLimit > 0 && activeCount > wipLimit;

    const column = createElement("section", "ot-list");
    column.dataset.listId = list.id;
    if (list.collapsed) column.classList.add("is-collapsed");
    if (isWipExceeded) column.classList.add("is-wip-exceeded");
    if (list.color) column.style.setProperty("--ot-list-color", list.color);
    const clearDropState = () => column.classList.remove("is-list-drop-before", "is-list-drop-after", "is-collapsed-card-drop");
    const header = this.buildListHeader(list, column, clearDropState, {
      activeCount,
      visibleCount: visibleCards.length,
      wipLimit,
      filterCount,
    });
    this.bindListDropTarget(column, list, clearDropState);
    column.append(header);
    if (!list.collapsed) {
      const cards = this.buildListCards(list, visibleCards);
      const footer = this.buildListFooter(list);
      column.append(cards);
      if (footer) column.append(footer);
    }
    return column;
  },

  formatListCountText({ activeCount, visibleCount, wipLimit, filterCount }) {
    const base = filterCount > 0 ? `${visibleCount}/${activeCount}` : String(activeCount);
    return wipLimit > 0 ? `${base} / ${wipLimit}` : base;
  },

  buildListHeader(list, column, clearDropState, counts = { activeCount: list.cardIds.length, visibleCount: list.cardIds.length, wipLimit: 0, filterCount: 0 }) {
    const header = createElement("div", "ot-list-header");
    header.draggable = true;
    header.classList.add("ot-list-drag-source");
    header.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData(LIST_DRAG_TYPE, list.id);
      event.dataTransfer.effectAllowed = "move";
      column.classList.add("is-dragging-list");
    });
    header.addEventListener("dragend", () => {
      column.classList.remove("is-dragging-list");
      clearDropState();
    });
    const dragHandle = createElement("span", "ot-list-drag-handle");
    try {
      setIcon(dragHandle, "grip-vertical");
    } catch (error) {
      dragHandle.textContent = "";
    }

    const colorDot = createElement("span", "ot-list-color-dot");
    if (list.color) colorDot.style.backgroundColor = list.color;
    const countBadge = createElement("span", "ot-list-count", this.formatListCountText(counts));
    if (counts.wipLimit > 0) countBadge.title = t("board.list.wipLimit", { limit: counts.wipLimit });
    const collapseButton = iconButton(
      list.collapsed ? "chevron-right" : "chevron-left",
      list.collapsed ? t("board.list.expand") : t("board.list.collapse"),
      (event) => {
        event.stopPropagation();
        this.plugin.toggleListCollapsed(list.id);
      }
    );
    collapseButton.classList.add("ot-list-collapse-toggle");
    header.append(dragHandle, colorDot, createElement("h3", "", list.title), countBadge);
    if (!list.collapsed) header.append(iconButton("ellipsis", t("board.list.menu"), (event) => this.showListMenu(event, list)));
    header.append(collapseButton);
    return header;
  },

  bindListDropTarget(column, list, clearDropState) {
    column.addEventListener("dragover", (event) => {
      if (hasDragType(event, LIST_DRAG_TYPE)) {
        event.preventDefault();
        const rect = column.getBoundingClientRect();
        const after = event.clientX > rect.left + rect.width / 2;
        column.classList.toggle("is-list-drop-before", !after);
        column.classList.toggle("is-list-drop-after", after);
        return;
      }
      if (list.collapsed && this.cardDragState) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        column.classList.add("is-collapsed-card-drop");
      }
    });
    column.addEventListener("dragleave", (event) => {
      if (!column.contains(event.relatedTarget)) clearDropState();
    });
    column.addEventListener("drop", async (event) => {
      if (hasDragType(event, LIST_DRAG_TYPE)) {
        event.preventDefault();
        event.stopPropagation();
        const rect = column.getBoundingClientRect();
        const after = event.clientX > rect.left + rect.width / 2;
        const draggedListId = event.dataTransfer.getData(LIST_DRAG_TYPE);
        clearDropState();
        await this.plugin.moveList(draggedListId, list.id, after);
        return;
      }
      if (list.collapsed && this.cardDragState) {
        event.preventDefault();
        event.stopPropagation();
        const draggedCardId = this.cardDragState.cardId;
        clearDropState();
        this.finishCardDrag(false);
        await this.plugin.moveCard(draggedCardId, list.id);
      }
    });
  },

  buildListCards(list, visibleCards = null) {
    const cards = createElement("div", "ot-cards");
    cards.addEventListener("dragover", (event) => {
      if (!this.cardDragState) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      this.scheduleCardDropPreview(cards, event.clientX, event.clientY);
    });
    cards.addEventListener("drop", async (event) => {
      if (!this.cardDragState) return;
      event.preventDefault();
      event.stopPropagation();
      await this.commitCardDrop(cards, event.clientX, event.clientY);
    });

    if (this.addingCardListId === list.id) {
      cards.append(this.renderCardComposer(list));
    }

    const items = visibleCards || list.cardIds.map((cardId) => this.plugin.data.cards[cardId]).filter(Boolean);
    items.forEach((card) => cards.append(this.renderCard(card)));
    return cards;
  },

  buildListFooter(list) {
    if (this.addingCardListId === list.id) return null;
    const footer = createElement("div", "ot-list-footer");
    footer.append(textButton("plus", t("board.toolbar.addCard"), () => this.showCardComposer(list.id)));
    return footer;
  },

  showCardComposer(listId) {
    this.addingCardListId = listId;
    this.render();
  },

  hideCardComposer() {
    this.addingCardListId = null;
    this.render();
  },

  renderCardComposer(list) {
    const form = createElement("form", "ot-card-composer");
    const input = createElement("input", "ot-inline-card-input");
    input.type = "text";
    input.placeholder = t("board.composer.titlePlaceholder");

    const actions = createElement("div", "ot-card-composer-actions");
    const add = createElement("button", "mod-cta", t("board.composer.add"));
    addButtonIcon(add, "plus");
    const cancel = iconButton("x", t("board.composer.cancel"), () => this.hideCardComposer());
    add.type = "submit";
    actions.append(add, cancel);

    form.append(input, actions);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = textLine(input.value);
      if (!title) {
        input.focus();
        return;
      }

      this.addingCardListId = null;
      await this.plugin.createCard(list.id, title);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.hideCardComposer();
    });

    requestAnimationFrame(() => input.focus());
    return form;
  },

  /**
   * Renders one card, including drag/drop, completion toggle, rename trigger,
   * and compact metadata badges.
   */
  renderCard(card) {
    const element = createElement("article", "ot-card");
    const isRenaming = this.editingCardId === card.id;
    const lockHolder = this.plugin.getCardLockHolder(card.id);
    const lockedByOther = !!lockHolder;
    this.configureCardElement(element, card, { isRenaming, lockedByOther });
    this.bindCardInteractions(element, card);
    const labels = this.buildCardLabels(card);
    const labelsAtBottom = !!(this.labelLook && this.labelLook.placement === "bottom");
    if (labels.childElementCount && !labelsAtBottom) element.append(labels);
    element.append(this.buildCardMain(card, { isRenaming, lockHolder }));

    const footer = this.buildCardFooter(card);
    if (footer) element.append(footer);
    if (labels.childElementCount && labelsAtBottom) element.append(labels);
    if (lockedByOther) element.append(this.buildLockBadge(lockHolder));
    return element;
  },

  configureCardElement(element, card, { isRenaming, lockedByOther }) {
    element.draggable = !isRenaming && !lockedByOther;
    element.dataset.cardId = card.id;
    if (lockedByOther) element.classList.add("is-locked");
    if (card.completed) element.classList.add("is-completed");
    if (card.archived) element.classList.add("is-archived");
    if (card.completed && this.plugin.completedAnimationCardId === card.id) {
      element.classList.add("is-just-completed");
      this.plugin.completedAnimationCardId = null;
      window.setTimeout(() => element.classList.remove("is-just-completed"), 650);
    }
  },

  bindCardInteractions(element, card) {
    element.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) return;
      event.dataTransfer.setData("text/plain", card.id);
      event.dataTransfer.effectAllowed = "move";
      this.startCardDrag(event, element, card.id);
    });
    element.addEventListener("dragend", () => this.finishCardDrag(false));
    element.addEventListener("click", () => new CardModal(this.app, this.plugin, card.id).open());
  },

  buildCardLabels(card) {
    return cardLabelsElement(card.labels, this.labelLook);
  },

  buildCardMain(card, { isRenaming, lockHolder }) {
    const main = createElement("div", "ot-card-main");
    const title = isRenaming ? this.renderCardTitleEditor(card) : this.buildCardTitle(card);
    main.append(this.buildCardCompleteButton(card, lockHolder), title, this.buildCardActions(card, lockHolder));
    return main;
  },

  /**
   * The code reads as a chip beside the name, drawn the way this board's
   * appearance says. It lives in the card's own frontmatter, so renaming the
   * card does not take its identifier with it.
   */
  buildCardTitle(card) {
    const title = createElement("div", "ot-card-title");
    if (card.code) title.append(cardCodeChip(card.code, this.codeLook));
    title.append(createElement("span", "ot-card-title-text", card.title));
    return title;
  },

  buildCardCompleteButton(card, lockHolder) {
    const completeButton = iconButton(card.completed ? "check" : "circle", card.completed ? t("board.card.markIncomplete") : t("board.card.markComplete"), async (event) => {
      event.stopPropagation();
      if (lockHolder) return this.notifyCardLocked(lockHolder);
      await this.plugin.toggleCardCompleted(card.id);
    });
    completeButton.classList.add("ot-card-complete-toggle");
    completeButton.draggable = false;
    completeButton.replaceChildren();
    if (card.completed) completeButton.append(createElement("span", "ot-card-complete-mark", "✓"));
    return completeButton;
  },

  buildCardActions(card, lockHolder) {
    const editButton = iconButton("pencil", t("board.card.edit"), (event) => {
      event.stopPropagation();
      if (lockHolder) return this.notifyCardLocked(lockHolder);
      this.editingCardId = card.id;
      this.showCardMenu(event, card);
      this.render();
    });
    editButton.classList.add("ot-card-action-button");
    editButton.draggable = false;
    const actions = createElement("div", "ot-card-actions");
    actions.append(editButton);
    return actions;
  },

  buildCardFooter(card) {
    const meta = this.renderCardMeta(card);
    const assignees = this.renderCardAssignees(card);
    if (!meta.childElementCount && !assignees.childElementCount) return null;
    const footer = createElement("div", "ot-card-footer");
    footer.append(meta, assignees);
    return footer;
  },

  renderCardAssignees(card) {
    const wrap = createElement("div", "ot-card-assignees");
    const teamMode = !this.plugin || typeof this.plugin.isTeamModeEnabled !== "function" || this.plugin.isTeamModeEnabled();
    if (!teamMode) return wrap;
    const assignees = (card.assignees || []).filter((a) => a && (a.email || a.name));
    const max = 3;
    assignees.slice(0, max).forEach((assignee) => wrap.append(this.buildAvatar(assignee)));
    if (assignees.length > max) {
      const more = createElement("span", "ot-card-avatar is-initials", `+${assignees.length - max}`);
      wrap.append(more);
    }
    return wrap;
  },

  buildAvatar(assignee) {
    return buildMemberAvatarElement(this.plugin, assignee);
  },

  buildLockBadge(holder) {
    const holderName = (holder && holder.name) || t("board.card.someone");
    const badge = createElement("span", "ot-card-lock");
    badge.style.setProperty("--ot-lock-color", (holder && holder.color) || "#f59e0b");
    const icon = createElement("span", "ot-card-lock-icon");
    renderIcon(icon, "lock");
    badge.append(icon, createElement("span", "", holderName));
    badge.title = t("board.card.editingNotice", { name: holderName });
    return badge;
  },

  notifyCardLocked(holder) {
    new Notice(t("board.card.editingNotice", { name: (holder && holder.name) || t("board.card.someone") }));
  },

  /**
   * Inline title editor used by the card edit button.
   */
  renderCardTitleEditor(card) {
    const form = createElement("form", "ot-card-title-form");
    const input = createElement("input", "ot-card-title-input");
    let finished = false;
    input.type = "text";
    input.value = card.title;
    input.placeholder = t("board.composer.titlePlaceholder");

    const finish = async (save) => {
      if (finished) return;
      finished = true;
      const title = textLine(input.value);
      this.editingCardId = null;
      if (save && title && title !== card.title) {
        await this.plugin.updateCard(card.id, { title });
      } else {
        this.render();
      }
    };

    form.addEventListener("click", (event) => event.stopPropagation());
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopPropagation();
      finish(true).catch(console.error);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false).catch(console.error);
      }
    });
    input.addEventListener("blur", () => finish(true).catch(console.error));

    form.append(input);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    return form;
  },

  /**
   * Builds the small date/checklist/details indicators shown on closed cards.
   */
  renderCardMeta(card) {
    const meta = createElement("div", "ot-card-meta");
    const dates = dateRangeLabel(card.startDate, card.dueDate);
    if (dates) meta.append(this.buildCardDateBadge(dates));
    const checklist = checklistItems(card.checklists);
    if (checklist.length) meta.append(this.buildCardChecklistBadge(checklist));
    const dependencies = this.plugin.cardDependencyGate(card);
    if (dependencies.total) meta.append(this.buildCardDependencyBadge(dependencies));
    if (card.details) meta.append(createElement("span", "ot-card-meta-item", "☰"));
    return meta;
  },

  buildCardDateBadge(dates) {
    const badge = createElement("span", "ot-card-meta-item ot-card-date-badge");
    const icon = createElement("span", "ot-card-date-icon");
    try {
      setIcon(icon, "clock");
    } catch (error) {
      icon.textContent = "";
    }
    badge.append(icon, createElement("span", "", dates));
    return badge;
  },

  buildCardChecklistBadge(checklist) {
    const stats = checklistStats(checklist);
    const badge = createElement("span", "ot-card-meta-item ot-card-checklist-badge");
    badge.classList.toggle("is-complete", stats.total > 0 && stats.done === stats.total);
    const icon = createElement("span", "ot-card-checklist-icon");
    try {
      setIcon(icon, "check-square");
    } catch (error) {
      icon.textContent = "☑";
    }
    badge.append(icon, createElement("span", "", `${stats.done}/${stats.total}`));
    return badge;
  },

  // Shows how many dependencies are met, and locks up when one of them still
  // blocks the card from moving on.
  buildCardDependencyBadge(gate) {
    const blocked = gate.mode !== DEPENDENCY_BLOCK_NONE;
    const badge = createElement("span", "ot-card-meta-item ot-card-dependency-badge");
    badge.classList.toggle("is-blocked", blocked);
    badge.title = blocked
      ? (gate.pending.length === 1
        ? t("board.card.blockedByOne")
        : t("board.card.blockedByMany", { count: gate.pending.length }))
      : t("board.card.dependencies");
    const icon = createElement("span", "ot-card-dependency-icon");
    try {
      setIcon(icon, blocked ? "lock" : "link");
    } catch (error) {
      icon.textContent = "";
    }
    badge.append(icon, createElement("span", "", `${gate.met}/${gate.total}`));
    return badge;
  },

  showCardMenu(event, card) {
    event.stopPropagation();
    const menu = new Menu();
    menu.addItem((item) => {
      item
        .setTitle(t("board.card.menu.editDates"))
        .setIcon("calendar-days")
        .onClick(() => new CardDatesModal(this.app, this.plugin, card.id).open());
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.card.menu.moveToBoard"))
        .setIcon("folder-input")
        .onClick(() => new MoveCardToBoardModal(this.app, this.plugin, card.id).open());
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.card.menu.duplicate"))
        .setIcon("copy")
        .onClick(async () => {
          const id = await this.plugin.duplicateCard(card.id);
          if (id) new Notice(t("board.card.notice.duplicated"));
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(card.archived ? t("board.card.menu.unarchive") : t("board.card.menu.archive"))
        .setIcon(card.archived ? "archive-restore" : "archive")
        .onClick(async () => {
          const archived = await this.plugin.toggleCardArchived(card.id);
          new Notice(archived ? t("board.card.notice.archived") : t("board.card.notice.restored"));
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.card.menu.saveTemplate"))
        .setIcon("copy-plus")
        .onClick(() => this.saveCardAsTemplate(card));
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.card.menu.delete"))
        .setIcon("trash")
        .onClick(async () => {
          const confirmed = await confirmAction(this.app, t("board.card.confirmDeleteTitle"), t("board.card.confirmDeleteMessage"));
          if (!confirmed) return;
          await this.plugin.deleteCard(card.id);
        });
    });
    menu.showAtMouseEvent(event);
  },

  saveCardAsTemplate(card) {
    const board = this.plugin.findBoardForCard(card);
    new TextPromptModal(this.app, t("board.card.saveTemplatePromptTitle"), t("board.card.saveTemplatePromptPlaceholder"), card.title, async (name) => {
      try {
        await this.plugin.saveCardTemplate(board, this.plugin.cardAsTemplate(card, name));
        new Notice(t("board.card.notice.templateSaved", { name }));
      } catch (error) {
        console.error(error);
        new Notice(t("board.card.notice.templateSaveFailed"));
      }
    }).open();
  },

  /**
   * Templates are read from the board folder when asked for, so the second menu
   * only opens once they are in hand.
   */
  async showTemplateMenu(anchor, list) {
    const board = this.plugin.getBoard();
    const templates = await this.plugin.listCardTemplates(board);
    const menu = new Menu();
    if (!templates.length) menu.addItem((item) => item.setTitle(t("board.addMenu.noTemplates")).setDisabled(true));
    templates.forEach((template) => {
      menu.addItem((item) => item
        .setTitle(template.title)
        .setIcon("file-text")
        .onClick(() => this.createFromTemplate(template, list.id)));
    });

    // Always offered, so a board with no templates gets a way out of here
    // rather than a line telling it what it cannot do.
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle(t("board.addMenu.newTemplate"))
      .setIcon("copy-plus")
      .onClick(() => new CardTemplateModal(this.app, this.plugin, board).open()));
    menu.addItem((item) => item
      .setTitle(t("board.addMenu.manageTemplates"))
      .setIcon("settings")
      .onClick(() => new CardTemplateLibraryModal(this.app, this.plugin, board).open()));
    menu.showAtPosition(anchor);
  },

  // The card opens on its description with the caret in the first blank, so a
  // fill-in-the-gaps template can be answered without hunting for the spot.
  // Both menus call this from an onClick that cannot await, so it swallows its
  // own failures: an unhandled rejection here would leave the user with no card,
  // no editor and no message.
  async createFromTemplate(template, listId) {
    try {
      const cardId = await this.plugin.createCardFromTemplate(template, listId);
      if (!cardId) return;
      const gap = firstPlaceholderIndex(template.details);
      new CardModal(this.app, this.plugin, cardId, gap >= 0 ? { focusDetailsAt: gap } : {}).open();
    } catch (error) {
      console.error(error);
      new Notice(t("board.card.notice.createFromTemplateFailed", { title: template.title }));
    }
  },

  showListMenu(event, list) {
    const menu = new Menu();
    // The template menu opens where this one did, so the second step lands in
    // the same place however the first was reached.
    const anchor = { x: event.clientX, y: event.clientY };
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.newFromTemplate"))
        .setIcon("copy")
        .onClick(() => this.showTemplateMenu(anchor, list).catch(console.error));
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.rename"))
        .setIcon("pencil")
        .onClick(() => this.plugin.renameList(list.id));
    });
    menu.addItem((item) => {
      item
        .setTitle(list.collapsed ? t("board.list.expand") : t("board.list.collapse"))
        .setIcon(list.collapsed ? "chevrons-left-right" : "chevrons-right-left")
        .onClick(() => this.plugin.toggleListCollapsed(list.id));
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.setWipLimit"))
        .setIcon("gauge")
        .onClick(() => {
          new TextPromptModal(
            this.app,
            t("board.list.setWipLimit"),
            t("board.list.wipPlaceholder"),
            list.wipLimit ? String(list.wipLimit) : "",
            async (value) => {
              await this.plugin.setListWipLimit(list.id, value);
            }
          ).open();
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.archiveCompleted"))
        .setIcon("archive")
        .onClick(async () => {
          const count = await this.plugin.archiveCompletedInList(list.id);
          const msg = !count
            ? t("board.list.noCompletedToArchive")
            : (count === 1 ? t("board.list.archivedOne") : t("board.list.archivedMany", { count }));
          new Notice(msg);
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.changeColor"))
        .setIcon("palette")
        .onClick(() => {
          new ListColorModal(this.app, list.title, list.color, (color) => this.plugin.setListColor(list.id, color)).open();
        });
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.list.delete"))
        .setIcon("trash")
        .onClick(() => this.plugin.deleteList(list.id));
    });
    menu.showAtMouseEvent(event);
  },
};

module.exports = { listCardMethods };
