const assert = require("assert");
const Module = require("module");

const originalLoad = Module._load;
class ObsidianBase {}
class MockMenu {
  constructor() {
    this.items = [];
    this.shownAt = null;
  }
  addItem(fn) {
    const item = {
      setTitle(title) { this.title = title; return this; },
      setIcon(icon) { this.icon = icon; return this; },
      onClick(cb) { this.cb = cb; return this; },
    };
    fn(item);
    this.items.push(item);
    MockMenu.last = this;
  }
  showAtMouseEvent(event) {
    this.shownAt = { type: "mouse", x: event.clientX, y: event.clientY };
    MockMenu.last = this;
  }
  showAtPosition(pos) {
    this.shownAt = { type: "position", x: pos.x, y: pos.y };
    MockMenu.last = this;
  }
}

Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      FuzzySuggestModal: ObsidianBase,
      ItemView: ObsidianBase,
      MarkdownRenderer: {},
      Menu: MockMenu,
      Modal: ObsidianBase,
      Notice: class {},
      Setting: ObsidianBase,
      arrayBufferToBase64() {},
      getIcon() { return null; },
      setIcon() {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { BoardView } = require("../src/board-view");

function card(top, height, cardId) {
  return {
    dataset: { cardId },
    getBoundingClientRect: () => ({ top, height }),
  };
}

function testDropAnchorUsesCardMidpoints() {
  const first = card(10, 40, "first");
  const second = card(58, 60, "second");
  const cards = { querySelectorAll: () => [first, second] };
  const view = Object.create(BoardView.prototype);

  assert.strictEqual(view.findCardDropAnchor(cards, 20), first);
  assert.strictEqual(view.findCardDropAnchor(cards, 40), second);
  assert.strictEqual(view.findCardDropAnchor(cards, 100), null);
}

function testEdgeScrollAcceleratesNearBoundaries() {
  const view = Object.create(BoardView.prototype);

  assert.strictEqual(view.edgeScrollDelta(100, 0, 200), 0);
  assert.ok(view.edgeScrollDelta(10, 0, 200) < 0);
  assert.ok(view.edgeScrollDelta(195, 0, 200) > 0);
  assert.strictEqual(view.edgeScrollDelta(-100, 0, 200), -18);
  assert.strictEqual(view.edgeScrollDelta(300, 0, 200), 18);
}

function testNextCardIgnoresDraggedCard() {
  const dragged = { dataset: { cardId: "dragged" }, nextElementSibling: null };
  const target = { dataset: { cardId: "target" }, nextElementSibling: null };
  dragged.nextElementSibling = target;
  const placeholder = { nextElementSibling: dragged };
  const view = Object.create(BoardView.prototype);

  assert.strictEqual(view.cardIdAfterPlaceholder(placeholder, "dragged"), "target");
  assert.strictEqual(view.cardIdAfterPlaceholder({ nextElementSibling: null }, "dragged"), undefined);
}

function testDragStartKeepsOriginalCardInLayout() {
  const placeholder = { style: {}, parentElement: null };
  global.document = { createElement: () => placeholder };
  let insertions = 0;
  const classList = { add() {} };
  const parentElement = { classList, insertBefore() { insertions += 1; } };
  const element = {
    classList,
    parentElement,
    getBoundingClientRect: () => ({ height: 80, width: 260 }),
  };
  const view = Object.create(BoardView.prototype);
  view.cardDragState = null;
  view.contentEl = { classList };
  view.finishCardDrag = () => {};
  view.createCardDragPreview = () => null;
  global.requestAnimationFrame = () => 1;

  view.startCardDrag({ dataTransfer: {} }, element, "card-1");

  assert.strictEqual(insertions, 0);
  assert.strictEqual(view.cardDragState.placeholder.parentElement, null);
}

function testDropRefreshGuardExpires() {
  const view = Object.create(BoardView.prototype);
  view.cardDropRefreshBlockedUntil = Date.now() + 1000;
  assert.strictEqual(view.shouldDeferRefresh(), true);
  view.cardDropRefreshBlockedUntil = Date.now() - 1;
  assert.strictEqual(view.shouldDeferRefresh(), false);
}

function testTableSearchIsAccentInsensitive() {
  const view = Object.create(BoardView.prototype);
  assert.strictEqual(view.normalizeTableSearch("Revisión ÚRGENTE"), "revision urgente");
}

function testTableRowsFilterAndSortIndependently() {
  const view = Object.create(BoardView.prototype);
  const rows = [
    {
      card: { title: "Later", details: "Revisión", labels: [], assignees: [], checklists: [], dueDate: "2026-09-10" },
      list: { id: "todo", title: "Todo" },
      boardOrder: 0,
    },
    {
      card: { title: "Soon", details: "Revisión", labels: [], assignees: [], checklists: [], dueDate: "2026-08-26" },
      list: { id: "todo", title: "Todo" },
      boardOrder: 1,
    },
    {
      card: { title: "Hidden", details: "Different", labels: [], assignees: [], checklists: [] },
      list: { id: "done", title: "Done" },
      boardOrder: 2,
    },
  ];
  const state = { query: "revision", listId: "todo", completion: "all", labelKeys: [], sort: "due" };

  const filtered = view.filterAndSortTableRows(rows, state);

  assert.deepStrictEqual(filtered.map((row) => row.card.title), ["Soon", "Later"]);
}

testDropAnchorUsesCardMidpoints();
testEdgeScrollAcceleratesNearBoundaries();
testNextCardIgnoresDraggedCard();
testDragStartKeepsOriginalCardInLayout();
testDropRefreshGuardExpires();
testTableSearchIsAccentInsensitive();
testTableRowsFilterAndSortIndependently();

function makeMockDocument() {
  return {
    createElement(tagName) {
      const classSet = new Set();
      return {
        tagName,
        get className() {
          return Array.from(classSet).join(" ");
        },
        set className(value) {
          classSet.clear();
          String(value || "").split(/\s+/).filter(Boolean).forEach((name) => classSet.add(name));
        },
        textContent: "",
        children: [],
        get childElementCount() {
          return this.children.length;
        },
        classList: {
          add(...names) {
            names.forEach((n) => classSet.add(n));
          },
          toggle(name, force) {
            if (force === undefined) {
              if (classSet.has(name)) classSet.delete(name);
              else classSet.add(name);
            } else if (force) {
              classSet.add(name);
            } else {
              classSet.delete(name);
            }
          },
          contains(name) {
            return classSet.has(name);
          },
        },
        style: {
          setProperty() {},
          removeProperty() {},
        },
        dataset: {},
        attributes: {},
        setAttribute(k, v) {
          this.attributes[k] = v;
        },
        append(...nodes) {
          nodes.forEach((n) => {
            if (n) this.children.push(n);
          });
        },
        replaceChildren(...nodes) {
          this.children = [...nodes];
        },
        addEventListener() {},
        querySelectorAll(selector) {
          const results = [];
          const matchClass = selector.startsWith(".") ? selector.slice(1) : null;
          const walk = (node) => {
            if (matchClass && node.classList && node.classList.contains(matchClass)) {
              results.push(node);
            }
            if (node.children) {
              node.children.forEach(walk);
            }
          };
          walk(this);
          return results;
        },
      };
    },
  };
}

function testCardLabelsPlacementAndOverflow() {
  const oldDoc = global.document;
  const baseDoc = makeMockDocument();
  global.document = {
    createElement(tag) {
      const el = baseDoc.createElement(tag);
      el.prepend = (...items) => { el.children.unshift(...items.filter(Boolean)); };
      return el;
    },
  };

  const view = Object.create(BoardView.prototype);
  view.plugin = {
    getCardLockHolder: () => null,
    isSyncDeckEnabled: () => false,
    cardDependencyGate: () => ({ total: 0 }),
  };
  view.editingCardId = null;
  view.configureCardElement = () => {};
  view.bindCardInteractions = () => {};
  view.buildCardMain = () => {
    const el = makeMockDocument().createElement("div");
    el.classList.add("ot-card-main");
    return el;
  };
  view.buildCardFooter = () => {
    const el = makeMockDocument().createElement("div");
    el.classList.add("ot-card-footer");
    return el;
  };
  view.buildLockBadge = () => null;

  // Test A
  view.labelLook = { displayMode: "expanded", placement: "top", maxVisible: 2 };
  const cardA = { id: "c1", labels: [{ name: "Bug" }, { name: "UI" }, { name: "Urgent" }] };
  const elA = view.renderCard(cardA);

  assert.strictEqual(elA.children[0].classList.contains("ot-card-labels"), true);
  assert.strictEqual(elA.children[0].classList.contains("is-bottom"), false);
  assert.strictEqual(elA.children[1].classList.contains("ot-card-main"), true);
  assert.strictEqual(elA.children[2].classList.contains("ot-card-footer"), true);

  const labelsContainer = elA.children[0];
  const labelItems = labelsContainer.querySelectorAll(".ot-card-label");
  assert.strictEqual(labelItems.length, 2);
  assert.deepStrictEqual(labelItems.map((item) => item.textContent), ["Bug", "UI"]);
  const overflow = labelsContainer.querySelectorAll(".ot-card-labels-overflow");
  assert.strictEqual(overflow.length, 1);
  const more = labelsContainer.querySelectorAll(".ot-card-label-more");
  assert.strictEqual(more[0].textContent, "+1");
  const popoverItem = labelsContainer.querySelectorAll(".ot-card-label-popover-item");
  assert.strictEqual(popoverItem.length, 1);
  assert.strictEqual(popoverItem[0].textContent, "Urgent");

  // Test B
  view.labelLook = { displayMode: "expanded", placement: "bottom", maxVisible: 0 };
  const cardB = { id: "c2", labels: [{ name: "A" }, { name: "B" }, { name: "C" }] };
  const elB = view.renderCard(cardB);

  assert.strictEqual(elB.children[0].classList.contains("ot-card-main"), true);
  assert.strictEqual(elB.children[1].classList.contains("ot-card-footer"), true);
  assert.strictEqual(elB.children[2].classList.contains("ot-card-labels"), true);
  assert.strictEqual(elB.children[2].classList.contains("is-bottom"), true);
  assert.strictEqual(elB.children[2].querySelectorAll(".ot-card-label").length, 3);
  const overflowB = elB.children[2].querySelectorAll(".ot-card-labels-overflow");
  assert.strictEqual(overflowB.length, 0);

  global.document = oldDoc;
}

function testApplyAppearanceClassesTogglesLabelModes() {
  const root = makeMockDocument().createElement("div");
  const view = Object.create(BoardView.prototype);

  view.applyAppearanceClasses(root, {
    motion: { enabled: true },
    colorScheme: "theme",
    surfaceScheme: "theme",
    lists: { showColorDot: true },
    labels: { displayMode: "compact" },
  });
  assert.strictEqual(root.classList.contains("is-compact-labels"), true);
  assert.strictEqual(root.classList.contains("is-hover-labels"), false);
  assert.strictEqual(root.classList.contains("is-card-hover-labels"), false);

  view.applyAppearanceClasses(root, {
    motion: { enabled: true },
    colorScheme: "theme",
    surfaceScheme: "theme",
    lists: { showColorDot: true },
    labels: { displayMode: "hover" },
  });
  assert.strictEqual(root.classList.contains("is-compact-labels"), false);
  assert.strictEqual(root.classList.contains("is-hover-labels"), true);
  assert.strictEqual(root.classList.contains("is-card-hover-labels"), false);

  view.applyAppearanceClasses(root, {
    motion: { enabled: true },
    colorScheme: "theme",
    surfaceScheme: "theme",
    lists: { showColorDot: true },
    labels: { displayMode: "card-hover" },
  });
  assert.strictEqual(root.classList.contains("is-compact-labels"), false);
  assert.strictEqual(root.classList.contains("is-hover-labels"), false);
  assert.strictEqual(root.classList.contains("is-card-hover-labels"), true);
}

function testMembersAndAssigneeColumnWorkWithoutSyncDeck() {
  const oldDoc = global.document;
  const baseDoc = makeMockDocument();
  global.document = {
    createElement(tag) {
      const el = baseDoc.createElement(tag);
      el.prepend = (...items) => { el.children.unshift(...items.filter(Boolean)); };
      return el;
    },
  };

  const view = Object.create(BoardView.prototype);
  view.plugin = {
    isSyncDeckEnabled: () => false,
    resolveMember: (member) => member,
    getMemberPicture: (member) => (member && member.email === "alice" ? "app://vault/alice.png" : ""),
  };

  assert.ok(view.tableColumnDefs().some((def) => def.key === "assignee"));

  const wrap = view.renderCardAssignees({
    assignees: [
      { email: "alice", name: "Alice", color: "#3b82f6" },
      { email: "Bob", name: "Bob", color: "#22c55e" },
    ],
  });
  assert.strictEqual(wrap.children.length, 2);
  assert.strictEqual(String(wrap.children[0].children[0].tagName).toLowerCase(), "img");
  assert.strictEqual(wrap.children[0].children[0].src, "app://vault/alice.png");
  assert.strictEqual(wrap.children[1].textContent, "BO");

  global.document = oldDoc;
}

function testSharedFilterMatchesArchivedMembersAndDates() {
  const view = Object.create(BoardView.prototype);
  view.tableStates = new Map();
  const list = { id: "l1", title: "Doing", cardIds: [] };
  const board = { id: "b1", lists: [list] };
  const state = view.getTableState(board);
  assert.strictEqual(state.archived, "active");
  assert.strictEqual(state.dateFilter, "all");
  assert.deepStrictEqual(state.memberKeys, []);
  assert.strictEqual(view.activeFilterCount(state), 0);

  const activeAlice = {
    id: "c1",
    title: "Fix bug",
    labels: [],
    assignees: [{ email: "alice", name: "Alice" }],
    archived: false,
    completed: false,
    dueDate: "2020-01-01",
    checklists: [],
  };
  const archivedUnassigned = {
    id: "c2",
    title: "Old task",
    labels: [],
    assignees: [],
    archived: true,
    completed: true,
    dueDate: "",
    startDate: "",
    checklists: [],
  };

  assert.strictEqual(view.tableRowMatches({ card: activeAlice, list }, state, []), true);
  assert.strictEqual(view.tableRowMatches({ card: archivedUnassigned, list }, state, []), false);

  state.archived = "archived";
  assert.strictEqual(view.tableRowMatches({ card: archivedUnassigned, list }, state, []), true);
  assert.strictEqual(view.activeFilterCount(state), 1);

  state.archived = "all";
  state.memberKeys = ["__unassigned__"];
  assert.strictEqual(view.tableRowMatches({ card: activeAlice, list }, state, []), false);
  assert.strictEqual(view.tableRowMatches({ card: archivedUnassigned, list }, state, []), true);

  state.memberKeys = ["alice"];
  state.dateFilter = "overdue";
  assert.strictEqual(view.tableRowMatches({ card: activeAlice, list }, state, []), true);
  assert.strictEqual(view.activeFilterCount(state), 3);
}

function testTeamModeDisabledHidesAssigneeColumnAvatarsAndMemberFilter() {
  const oldDoc = global.document;
  const baseDoc = makeMockDocument();
  global.document = {
    createElement(tag) {
      const el = baseDoc.createElement(tag);
      el.prepend = (...items) => { el.children.unshift(...items.filter(Boolean)); };
      return el;
    },
  };

  const view = Object.create(BoardView.prototype);
  view.tableStates = new Map();
  view.plugin = {
    isTeamModeEnabled: () => false,
    resolveMember: (member) => member,
    getMemberPicture: () => "",
  };

  assert.strictEqual(view.tableColumnDefs().some((def) => def.key === "assignee"), false);

  const avatars = view.renderCardAssignees({
    assignees: [{ email: "alice", name: "Alice", color: "#3b82f6" }],
  });
  assert.strictEqual(avatars.children.length, 0);

  const list = { id: "l1", title: "Todo", cardIds: [] };
  const board = { id: "b1", lists: [list] };
  const state = view.getTableState(board);
  state.memberKeys = ["bob"];
  assert.strictEqual(view.activeFilterCount(state), 0);
  assert.strictEqual(
    view.tableRowMatches({ card: { id: "c1", title: "Task", labels: [], assignees: [], checklists: [] }, list }, state, []),
    true
  );

  global.document = oldDoc;
}

function testTableOnlyListFilterLeavesBoardFilterBadgeInactive() {
  const view = Object.create(BoardView.prototype);
  view.tableStates = new Map();
  const board = { id: "b1", lists: [{ id: "l1", title: "Todo", cardIds: [] }, { id: "l2", title: "Done", cardIds: [] }] };
  view.getTableState(board).listId = "l2";
  const badge = { textContent: "", hidden: true };
  const classes = new Set();
  view.boardFilterToolbarButton = {
    classList: { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } },
    querySelector: () => badge,
  };

  view.syncBoardFilterToolbarButton(board);

  assert.strictEqual(classes.has("is-active"), false);
  assert.strictEqual(badge.hidden, true);
  assert.strictEqual(badge.textContent, "");
}

function testPersistTableConfigKeepsAssigneeLayoutWithTeamModeOff() {
  let teamMode = false;
  const view = Object.create(BoardView.prototype);
  view.plugin = {
    isTeamModeEnabled: () => teamMode,
    saveData: () => Promise.resolve(),
    data: {
      tableConfigs: {
        b1: {
          nameWidth: 260,
          order: ["status", "assignee", "dates", "labels"],
          hidden: ["assignee"],
          widths: { status: 150, assignee: 240, dates: 155, labels: 190 },
        },
      },
    },
  };
  const board = { id: "b1", lists: [] };

  const cfg = view.getTableConfig(board);
  cfg.order = ["dates", "status", "labels"];
  cfg.widths.dates = 300;
  view.persistTableConfig(board, cfg);

  assert.deepStrictEqual(view.plugin.data.tableConfigs.b1, {
    nameWidth: 260,
    order: ["dates", "assignee", "status", "labels"],
    hidden: ["assignee"],
    widths: { status: 150, assignee: 240, dates: 300, labels: 190 },
  });
  teamMode = true;
  const restored = view.getTableConfig(board);
  assert.deepStrictEqual(restored.order, ["dates", "assignee", "status", "labels"]);
  assert.strictEqual(restored.widths.assignee, 240);
  assert.strictEqual(restored.hidden.has("assignee"), true);
}

function testBoardToolbarAndMenuExposeSaveListTemplate() {
  const oldDoc = global.document;
  const baseDoc = makeMockDocument();
  global.document = {
    createElement(tag) {
      const el = baseDoc.createElement(tag);
      el.prepend = (...items) => { el.children.unshift(...items.filter(Boolean)); };
      return el;
    },
  };

  const savedCalls = [];
  const view = Object.create(BoardView.prototype);
  const board = { id: "board-1", name: "Roadmap", lists: [] };
  view.plugin = {
    data: { boards: [board] },
    saveBoardListsAsTemplatePrompt: (boardId) => savedCalls.push(boardId),
    renameBoard: () => {},
    deleteBoard: () => {},
  };

  const titleEl = view.buildBoardToolbarTitle(board, "board");
  const menuButtons = titleEl.querySelectorAll(".ot-toolbar-board-menu");
  assert.strictEqual(menuButtons.length, 1);

  MockMenu.last = null;
  view.showBoardMenu({
    stopPropagation() {},
    clientX: 0,
    clientY: 0,
    currentTarget: { getBoundingClientRect: () => ({ left: 42, bottom: 88 }) },
  }, board);

  assert.ok(MockMenu.last);
  assert.deepStrictEqual(MockMenu.last.shownAt, { type: "position", x: 42, y: 92 });
  const saveItem = MockMenu.last.items.find((item) => item.icon === "copy-plus");
  assert.ok(saveItem);
  saveItem.cb();
  assert.deepStrictEqual(savedCalls, ["board-1"]);

  MockMenu.last = null;
  view.showBoardMenu({
    stopPropagation() {},
    clientX: 120,
    clientY: 64,
  }, board);
  assert.deepStrictEqual(MockMenu.last.shownAt, { type: "mouse", x: 120, y: 64 });

  global.document = oldDoc;
}

function testBoardAndTableViewsLocalizeInSpanish() {
  const { setLocale } = require("../src/helpers");
  const oldDoc = global.document;
  const baseDoc = makeMockDocument();
  global.document = {
    createElement(tag) {
      const el = baseDoc.createElement(tag);
      el.prepend = (...items) => { el.children.unshift(...items.filter(Boolean)); };
      return el;
    },
  };
  const prevOption = global.Option;
  global.Option = function Option(text, value) {
    const el = global.document.createElement("option");
    el.textContent = text;
    el.value = value;
    return el;
  };

  try {
    setLocale("es");
    const board = {
      id: "board-es",
      name: "Proyecto",
      lists: [{ id: "l1", title: "Por hacer", color: "#94a3b8", wipLimit: 0, collapsed: false, cardIds: [] }],
    };
    const view = Object.create(BoardView.prototype);
    view.tableStates = new Map();
    view.syncBoardFilterToolbarButton = () => {};
    view.plugin = {
      data: { boards: [board], cards: {}, viewModes: {} },
      isSyncDeckEnabled: () => false,
      getSyncDeckPlugin: () => null,
      isTeamModeEnabled: () => true,
      getArchivedCards: () => [],
      getVaultMembers: () => [],
    };

    const toolbar = view.buildBoardToolbar(board, "board");
    const collectText = (el) => {
      if (!el) return "";
      const own = el.textContent || "";
      return own + (el.children || []).map(collectText).join(" ");
    };
    const toolbarText = collectText(toolbar);
    assert.ok(toolbarText.includes("Añadir tarjeta"));
    assert.ok(toolbarText.includes("Añadir lista"));
    assert.ok(toolbarText.includes("Filtros"));
    assert.ok(toolbarText.includes("Tablero"));
    assert.ok(toolbarText.includes("Tabla"));

    assert.deepStrictEqual(
      view.tableColumnDefs().map((def) => def.label),
      ["Lista", "Asignado", "Fechas", "Etiquetas"]
    );

    const filterBar = view.buildBoardFilterBar(board, () => {});
    const searchInput = filterBar.querySelectorAll(".ot-table-search-input")[0];
    assert.ok(searchInput.placeholder.includes("Buscar tarjetas"));
    const clearBtn = filterBar.querySelectorAll(".ot-table-clear")[0];
    assert.strictEqual(clearBtn.textContent, "Limpiar filtros");
  } finally {
    setLocale("en");
    global.Option = prevOption;
    global.document = oldDoc;
  }
}

testCardLabelsPlacementAndOverflow();
testApplyAppearanceClassesTogglesLabelModes();
testMembersAndAssigneeColumnWorkWithoutSyncDeck();
testSharedFilterMatchesArchivedMembersAndDates();
testTeamModeDisabledHidesAssigneeColumnAvatarsAndMemberFilter();
testTableOnlyListFilterLeavesBoardFilterBadgeInactive();
testPersistTableConfigKeepsAssigneeLayoutWithTeamModeOff();
testBoardToolbarAndMenuExposeSaveListTemplate();
testBoardAndTableViewsLocalizeInSpanish();
console.log("board view tests passed");
