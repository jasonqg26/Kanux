const { ItemView, Menu, Notice, setIcon } = require("obsidian");

// View shell: lifecycle, render orchestration, toolbar, and the board home.
// Rendering details live in the sibling modules mixed into the prototype below.
const {
  KANUX_ICON,
  VIEW_TYPE,
  createElement,
  iconButton,
  t,
  textButton,
} = require("../helpers");
const { AboutModal, ArchivedCardsModal, BoardAppearanceModal, CardTemplateLibraryModal, CardTemplateModal } = require("../modals");
const { boardAppearanceMethods } = require("./board-appearance");
const { cardDragMethods } = require("./card-drag");
const { listCardMethods } = require("./list-cards");
const { presenceMethods } = require("./presence");
const { tableFilterMethods } = require("./table-filters");
const { tableViewMethods } = require("./table-view");

/**
 * Obsidian view for the task board.
 *
 * This class owns rendering and short-lived UI state only. Persistent changes
 * are delegated back to the plugin so board data and card notes remain synced.
 */
class BoardView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.addingCardListId = null;
    this.editingCardId = null;
    this.showingBoardHome = false;
    this.tableStates = new Map();
    this.cardDragState = null;
    this.cardDragFrameId = null;
    this.cardReflowAnimations = new WeakMap();
    this.cardDropRefreshBlockedUntil = 0;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return "Kanux";
  }

  getIcon() {
    return KANUX_ICON;
  }

  async onOpen() {
    this.render();
  }

  async onClose() {
    this.finishCardDrag(false);
    this.stopPresence();
    this.closeTablePopover();
  }

  render() {
    this.finishCardDrag(false);
    const board = this.plugin.getBoard();
    this.stopPresence();
    this.prepareBoardRoot();
    if (!board || this.showingBoardHome) {
      this.renderBoardHome();
      return;
    }
    this.renderActiveBoard(board);
  }

  prepareBoardRoot() {
    this.contentEl.replaceChildren();
    this.contentEl.addClass("ot-board-root");
    this.applyAppearance();
  }

  renderActiveBoard(board) {
    const mode = this.getViewMode(board);
    const toolbar = this.buildBoardToolbar(board, mode);
    if (mode === "table") {
      this.contentEl.append(toolbar, this.renderTable(board));
      return;
    }
    const state = this.getTableState(board);
    const scroller = createElement("div", "ot-board-scroll");
    const renderColumns = () => {
      scroller.replaceChildren(...board.lists.map((list) => this.renderList(list)));
    };
    renderColumns();
    const children = [toolbar];
    if (state.boardFiltersOpen || this.activeFilterCount(state) > 0) {
      children.push(this.buildBoardFilterBar(board, () => {
        renderColumns();
        this.syncBoardFilterToolbarButton(board);
      }));
    }
    children.push(scroller);
    this.contentEl.append(...children);
    this.startPresence(board);
  }

  syncBoardFilterToolbarButton(board) {
    const btn = this.boardFilterToolbarButton;
    if (!btn || !board) return;
    const state = this.getTableState(board);
    const count = this.activeFilterCount(state);
    btn.classList.toggle("is-active", !!(state.boardFiltersOpen || count > 0));
    const badge = btn.querySelector(".ot-filter-count-badge");
    if (badge) {
      badge.textContent = count ? String(count) : "";
      badge.hidden = !count;
    }
  }

  // Creating a board belongs to the boards home, where you are choosing between
  // them; from inside one the useful actions are about its own contents.
  buildBoardToolbar(board, mode) {
    const toolbar = createElement("div", "ot-toolbar");
    toolbar.append(this.buildBoardToolbarTitle(board, mode));
    const primaryActions = createElement("div", "ot-toolbar-primary");
    if (board.lists.length) {
      primaryActions.append(textButton("plus", t("board.toolbar.addCard"), (event) => {
        this.showAddCardMenu(event.currentTarget, board).catch(console.error);
      }, "ot-toolbar-cta"));
    }
    primaryActions.append(textButton("plus-square", t("board.toolbar.addList"), () => this.plugin.addList()));
    if (mode !== "table") {
      const filterBtn = textButton("filter", t("board.toolbar.filters"), () => {
        const state = this.getTableState(board);
        state.boardFiltersOpen = !state.boardFiltersOpen;
        this.render();
      }, "ot-board-filter-toggle");
      const badge = createElement("span", "ot-filter-count-badge");
      badge.hidden = true;
      filterBtn.append(badge);
      this.boardFilterToolbarButton = filterBtn;
      this.syncBoardFilterToolbarButton(board);
      primaryActions.append(filterBtn);
    } else {
      this.boardFilterToolbarButton = null;
    }
    toolbar.append(primaryActions, this.buildBoardToolbarActions(board));
    return toolbar;
  }

  /**
   * The toolbar is shared by both view modes, but only the board mode has a
   * per-list composer to open. In table mode the composer is already on screen,
   * so this hands the caret to it instead of setting a flag the table ignores.
   */
  startBlankCard(board) {
    if (this.getViewMode(board) !== "table") {
      this.showCardComposer(board.lists[0].id);
      return;
    }
    if (!this.focusTableComposer()) new Notice(t("board.notice.addListBeforeCard"));
  }

  /**
   * Adding a card asks what kind first: an empty one, or one of the board's
   * templates. A template goes to the list it was saved for, since the toolbar
   * has no list of its own to mean.
   */
  async showAddCardMenu(button, board) {
    const templates = await this.plugin.listCardTemplates(board);
    const fallbackListId = board.lists[0].id;
    const menu = new Menu();
    menu.addItem((item) => item
      .setTitle(t("board.addMenu.blankCard"))
      .setIcon("plus")
      .onClick(() => this.startBlankCard(board)));

    if (templates.length) menu.addSeparator();
    templates.forEach((template) => {
      menu.addItem((item) => item
        .setTitle(template.title)
        .setIcon("copy")
        .onClick(() => this.createFromTemplate(template, template.listId || fallbackListId)));
    });

    // Templates are made and managed where they are listed, the way labels are
    // from the picker that offers them. Both stay put whether the board has
    // templates or not: with none, this menu is the only place to make one.
    menu.addSeparator();
    menu.addItem((item) => item
      .setTitle(t("board.addMenu.newTemplate"))
      .setIcon("copy-plus")
      .onClick(() => new CardTemplateModal(this.app, this.plugin, board).open()));
    menu.addItem((item) => item
      .setTitle(t("board.addMenu.manageTemplates"))
      .setIcon("settings")
      .onClick(() => new CardTemplateLibraryModal(this.app, this.plugin, board).open()));

    // Anchored to the button: activating it from the keyboard reports no
    // pointer coordinates and would open the menu in the viewport corner.
    const rect = button.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  }

  buildBoardToolbarTitle(board, mode) {
    const title = createElement("div", "ot-toolbar-title");
    title.append(iconButton("layout-dashboard", t("board.toolbar.boards"), () => {
      this.showingBoardHome = true;
      this.render();
    }));
    // With several boards the switcher already says which one you are on, so it
    // is the title. Printing the name twice took the width the rest of the bar
    // needed and wrapped it onto a second line.
    if (this.plugin.data.boards.length > 1) title.append(this.renderBoardSelect(board));
    else title.append(createElement("h2", "", board.name));
    const boardMenuBtn = iconButton("ellipsis", t("board.menu.label"), (event) => this.showBoardMenu(event, board));
    boardMenuBtn.classList.add("ot-toolbar-board-menu");
    title.append(boardMenuBtn);
    title.append(this.renderViewSwitch(board, mode));
    return title;
  }

  buildBoardToolbarActions(board) {
    const actions = createElement("div", "ot-toolbar-actions");
    if (this.plugin.isSyncDeckEnabled() && !this.plugin.getSyncDeckPlugin()) {
      actions.append(textButton("cloud", t("board.toolbar.syncBoards"), () => this.plugin.openSyncDeck(), "ot-cloud-cta"));
    }
    const archivedCount = typeof this.plugin.getArchivedCards === "function"
      ? this.plugin.getArchivedCards(board.id).length
      : 0;
    const archivedBtn = textButton("archive", t("board.toolbar.archived"), () => {
      new ArchivedCardsModal(this.app, this.plugin, board.id).open();
    }, "ot-archived-toolbar-button");
    const archivedBadge = createElement("span", "ot-filter-count-badge", archivedCount ? String(archivedCount) : "");
    archivedBadge.hidden = !archivedCount;
    archivedBtn.append(archivedBadge);

    actions.append(
      archivedBtn,
      textButton("palette", t("board.toolbar.customize"), () => new BoardAppearanceModal(this.app, this.plugin, board.id).open()),
      textButton("info", t("board.toolbar.about"), () => new AboutModal(this.app, this.plugin).open())
    );
    return actions;
  }

  // Per-board, per-device view preference ("board" | "table"). Stored in data.json
  // (never in the synced index files), so switching lenses can't touch card data.
  getViewMode(board) {
    const modes = this.plugin.data.viewModes;
    return (modes && board && modes[board.id]) || "board";
  }

  setViewMode(board, mode) {
    if (!board) return;
    this.plugin.data.viewModes = this.plugin.data.viewModes || {};
    if (this.plugin.data.viewModes[board.id] === mode) return;
    this.plugin.data.viewModes[board.id] = mode;
    // Light persistence only — a view toggle must NOT rewrite board index files.
    // Fire-and-forget: the re-render below doesn't depend on the write, and a rare
    // data.json write failure shouldn't surface as an unhandled rejection.
    Promise.resolve(this.plugin.saveData(this.plugin.data)).catch(() => {});
    this.render();
  }

  renderViewSwitch(board, mode) {
    const wrap = createElement("div", "ot-view-switch");
    const tab = (key, icon, label) => {
      const button = createElement("button", "ot-view-tab" + (mode === key ? " is-active" : ""));
      button.type = "button";
      const glyph = createElement("span", "ot-view-tab-icon");
      try { setIcon(glyph, icon); } catch (error) { glyph.textContent = ""; }
      button.append(glyph, createElement("span", "", label));
      button.addEventListener("click", () => this.setViewMode(board, key));
      return button;
    };
    wrap.append(tab("board", "columns", t("board.view.board")), tab("table", "table", t("board.view.table")));
    return wrap;
  }

  async syncNotes() {
    // Same action as the About modal's "Sync notes": re-import every card from
    // its Markdown note so changes synced by SyncDeck show up on the boards.
    try {
      new Notice(t("board.notice.reimporting"));
      await this.plugin.syncCardsFromFolder();
      this.plugin.refreshViews();
      new Notice(t("board.notice.reimported"));
    } catch (error) {
      new Notice(t("board.notice.reimportFailed", { message: error.message }));
    }
  }

  renderBoardHome() {
    const welcome = createElement("section", "ot-welcome-panel");
    const welcomeCopy = createElement("div", "ot-welcome-copy");
    welcomeCopy.append(
      createElement("h2", "", this.plugin.data.boards.length ? t("board.home.yourBoards") : t("board.home.firstBoard")),
      createElement("p", "", t("board.home.subtitle"))
    );
    const welcomeActions = createElement("div", "ot-welcome-actions");
    welcomeActions.append(
      textButton("plus", t("board.home.createBoard"), () => this.plugin.createBoardPrompt()),
      textButton("folder-open", t("board.home.importBoard"), () => this.plugin.importBoardPrompt()),
    );
    if (this.plugin.isSyncDeckEnabled() && !this.plugin.getSyncDeckPlugin()) {
      welcomeActions.append(textButton("cloud", t("board.home.syncAction"), () => this.plugin.openSyncDeck(), "ot-cloud-cta"));
    }
    welcomeActions.append(
      textButton("refresh-cw", t("board.home.reimportNotes"), () => this.syncNotes()),
      textButton("info", t("board.toolbar.about"), () => new AboutModal(this.app, this.plugin).open())
    );
    welcome.append(welcomeCopy, welcomeActions);

    const boards = createElement("div", "ot-board-home");
    if (!this.plugin.data.boards.length) {
      const empty = createElement("div", "ot-empty-board-home");
      empty.append(
        createElement("h3", "", t("board.home.emptyTitle")),
        createElement("p", "", t("board.home.emptySubtitle"))
      );
      boards.append(empty);
    } else {
      this.plugin.data.boards.forEach((board) => boards.append(this.renderBoardTile(board)));
    }

    this.contentEl.append(welcome, boards);
  }

  renderBoardSelect(activeBoard) {
    const select = createElement("select", "ot-board-select");
    this.plugin.data.boards.forEach((board) => {
      const option = createElement("option", "", board.name);
      option.value = board.id;
      option.selected = board.id === activeBoard.id;
      select.append(option);
    });
    select.addEventListener("change", async () => {
      this.showingBoardHome = false;
      await this.plugin.setActiveBoard(select.value);
    });
    return select;
  }

  renderBoardTile(board) {
    const tile = createElement("button", "ot-board-tile");
    tile.type = "button";
    const cardCount = board.lists.reduce((total, list) => total + list.cardIds.length, 0);
    tile.append(createElement("span", "ot-board-tile-title", board.name));
    tile.append(createElement("span", "ot-board-tile-meta", t("board.home.tileMeta", {
      lists: board.lists.length,
      listsLabel: board.lists.length === 1 ? t("board.home.listOne") : t("board.home.listMany"),
      cards: cardCount,
      cardsLabel: cardCount === 1 ? t("board.home.cardOne") : t("board.home.cardMany"),
    })));
    tile.addEventListener("click", async () => {
      this.showingBoardHome = false;
      await this.plugin.setActiveBoard(board.id);
    });

    const menuButton = iconButton("ellipsis", t("board.menu.label"), (event) => this.showBoardMenu(event, board));
    menuButton.classList.add("ot-board-tile-menu");
    tile.append(menuButton);
    return tile;
  }

  showBoardMenu(event, board) {
    event.stopPropagation();
    const menu = new Menu();
    menu.addItem((item) => {
      item
        .setTitle(t("board.menu.rename"))
        .setIcon("pencil")
        .onClick(() => this.plugin.renameBoard(board.id));
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.menu.saveListTemplate"))
        .setIcon("copy-plus")
        .onClick(() => this.plugin.saveBoardListsAsTemplatePrompt(board.id));
    });
    menu.addItem((item) => {
      item
        .setTitle(t("board.menu.delete"))
        .setIcon("trash")
        .onClick(() => this.plugin.deleteBoard(board.id));
    });
    if (
      event.clientX === 0
      && event.clientY === 0
      && event.currentTarget
      && typeof event.currentTarget.getBoundingClientRect === "function"
    ) {
      const rect = event.currentTarget.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
      return;
    }
    menu.showAtMouseEvent(event);
  }
}

Object.assign(
  BoardView.prototype,
  boardAppearanceMethods,
  cardDragMethods,
  listCardMethods,
  presenceMethods,
  tableFilterMethods,
  tableViewMethods
);

module.exports = { BoardView };
