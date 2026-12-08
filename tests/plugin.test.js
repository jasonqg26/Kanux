const assert = require("assert");
const Module = require("module");

const originalLoad = Module._load;
class ObsidianBase {}

class MockSetting {
  setName() { return this; }
  setDesc() { return this; }
  setHeading() { return this; }
  addButton() { return this; }
  addToggle() { return this; }
  addDropdown() { return this; }
  addText() { return this; }
}

Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      FuzzySuggestModal: ObsidianBase,
      ItemView: ObsidianBase,
      MarkdownRenderer: {},
      Menu: ObsidianBase,
      Modal: ObsidianBase,
      Notice: class {},
      Plugin: ObsidianBase,
      PluginSettingTab: ObsidianBase,
      Setting: MockSetting,
      addIcon() {},
      arrayBufferToBase64() {},
      setIcon() {},
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const KanuxPlugin = require("../src/plugin");

function createPlugin(data, files = {}) {
  const plugin = Object.create(KanuxPlugin.prototype);
  plugin.data = data;
  plugin.diskSignatures = new Map();
  plugin.indexSignatures = new Map();
  plugin.app = {
    vault: {
      getAbstractFileByPath(path) {
        return files[path] || null;
      },
    },
  };
  plugin.refreshViews = () => {};
  plugin.saveData = async () => {};
  plugin.savePluginData = async () => {};
  plugin.undoStack = [];
  return plugin;
}

function createDependencyBoard(blocking) {
  const doing = { id: "list-1", title: "Doing", cardIds: ["card-1"] };
  const done = { id: "list-2", title: "Done", cardIds: [] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [doing, done] };
  const blocker = { id: "card-2", title: "Design QA", boardId: board.id, listId: doing.id, completed: false };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: doing.id,
    dependencies: [{ cardId: blocker.id, blocking }],
  };
  const plugin = createPlugin({
    activeBoardId: board.id,
    boards: [board],
    cards: { [card.id]: card, [blocker.id]: blocker },
  });
  plugin.writeListCardFiles = async () => {};
  return { plugin, board, doing, done, card, blocker };
}

async function testRenameBoardMovesFolderAndUpdatesPaths() {
  const board = { id: "board-1", name: "Old", folderPath: "Old", lists: [] };
  const card = {
    id: "card-1",
    boardId: board.id,
    filePath: "Old/cards/Card.md",
    checklists: [{ items: [{ filePath: "Old/checklist-items/Item.md" }] }],
  };
  const folder = { path: "Old" };
  const plugin = createPlugin({ boards: [board], cards: { [card.id]: card } }, { Old: folder });
  plugin.nextBoardFolder = async () => "New";
  plugin.writeBoardCardFiles = async (renamedBoard) => {
    assert.strictEqual(renamedBoard.name, "New");
  };
  plugin.app.vault.rename = async (source, nextPath) => {
    assert.strictEqual(source, folder);
    assert.strictEqual(nextPath, "New");
    assert.strictEqual(board.folderPath, "New");
    assert.strictEqual(card.filePath, "New/cards/Card.md");
  };

  await plugin.renameBoardTo(board, "New");

  assert.strictEqual(board.name, "New");
  assert.strictEqual(board.folderPath, "New");
  assert.strictEqual(card.filePath, "New/cards/Card.md");
  assert.strictEqual(card.checklists[0].items[0].filePath, "New/checklist-items/Item.md");
}

async function testRenameBoardRollsBackWhenFolderMoveFails() {
  const board = { id: "board-1", name: "Old", folderPath: "Old", lists: [] };
  const card = { id: "card-1", boardId: board.id, filePath: "Old/cards/Card.md", checklists: [] };
  const plugin = createPlugin({ boards: [board], cards: { [card.id]: card } }, { Old: { path: "Old" } });
  plugin.nextBoardFolder = async () => "New";
  plugin.app.vault.rename = async () => { throw new Error("move failed"); };

  await assert.rejects(() => plugin.renameBoardTo(board, "New"), /move failed/);
  assert.strictEqual(board.name, "Old");
  assert.strictEqual(board.folderPath, "Old");
  assert.strictEqual(card.filePath, "Old/cards/Card.md");
}

async function testDeleteBoardTrashesFolderAndCleansState() {
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [] };
  const otherBoard = { id: "board-2", name: "Other", folderPath: "Other", lists: [] };
  const card = { id: "card-1", boardId: board.id, filePath: "Project/cards/Card.md" };
  const folder = { path: "Project" };
  const data = {
    activeBoardId: board.id,
    boards: [board, otherBoard],
    cards: { [card.id]: card },
    viewModes: { [board.id]: "table" },
    tableConfigs: { [board.id]: { columns: [] } },
  };
  const plugin = createPlugin(data, { Project: folder });
  let trashed = null;
  let saved = false;
  plugin.app.vault.trash = async (...args) => { trashed = args; };
  plugin.savePluginData = async () => { saved = true; };
  plugin.diskSignatures.set(card.id, "markdown");
  plugin.indexSignatures.set(board.id, "index");
  global.window = { confirm: () => true };

  await plugin.deleteBoard(board.id);

  assert.deepStrictEqual(trashed, [folder, true]);
  assert.deepStrictEqual(data.boards, [otherBoard]);
  assert.deepStrictEqual(data.cards, {});
  assert.strictEqual(data.activeBoardId, otherBoard.id);
  assert.strictEqual(data.viewModes[board.id], undefined);
  assert.strictEqual(data.tableConfigs[board.id], undefined);
  assert.strictEqual(plugin.diskSignatures.has(card.id), false);
  assert.strictEqual(plugin.indexSignatures.has(board.id), false);
  assert.strictEqual(saved, true);
}

function testRefreshViewsHonorsTemporaryViewGuard() {
  const plugin = createPlugin({ boards: [], cards: {} });
  plugin.refreshViews = KanuxPlugin.prototype.refreshViews.bind(plugin);
  let guardedRenders = 0;
  let regularRenders = 0;
  plugin.updateExplorerColors = () => {};
  plugin.app.workspace = {
    getLeavesOfType: () => [
      { view: { shouldDeferRefresh: () => true, render: () => { guardedRenders += 1; } } },
      { view: { shouldDeferRefresh: () => false, render: () => { regularRenders += 1; } } },
    ],
  };

  plugin.refreshViews();

  assert.strictEqual(guardedRenders, 0);
  assert.strictEqual(regularRenders, 1);
}

async function testMoveCardIsRefusedByATotalBlock() {
  const { plugin, doing, done, card, blocker } = createDependencyBoard("block");

  assert.strictEqual(await plugin.moveCard(card.id, done.id), false);
  assert.deepStrictEqual(doing.cardIds, [card.id]);
  assert.deepStrictEqual(done.cardIds, []);
  assert.strictEqual(card.listId, doing.id);

  blocker.completed = true;
  assert.strictEqual(await plugin.moveCard(card.id, done.id), true);
  assert.deepStrictEqual(done.cardIds, [card.id]);
  assert.strictEqual(card.listId, done.id);
}

async function testBlockedCardStillReordersInsideItsList() {
  const { plugin, doing, card } = createDependencyBoard("block");
  doing.cardIds = ["card-0", card.id];

  // Same list: no progress is being claimed, so the dependency stays out of it.
  assert.strictEqual(await plugin.moveCard(card.id, doing.id, "card-0"), true);
  assert.deepStrictEqual(doing.cardIds, [card.id, "card-0"]);
}

async function testUndoIgnoresTheDependencyGate() {
  const { plugin, doing, done, card } = createDependencyBoard("block");
  plugin.applyingUndo = true;

  assert.strictEqual(await plugin.moveCard(card.id, done.id), true);
  assert.deepStrictEqual(done.cardIds, [card.id]);
  assert.deepStrictEqual(doing.cardIds, []);
}

async function testDeletingATemplateTrashesOnlyItsNote() {
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [] };
  const file = { path: "Project/templates/Bug report.md" };
  const plugin = createPlugin({ boards: [board], cards: {} }, { [file.path]: file });
  const trashed = [];
  plugin.app.vault.trash = async (target) => { trashed.push(target.path); };

  assert.strictEqual(await plugin.deleteCardTemplate({ title: "Bug report", filePath: file.path }), true);
  assert.deepStrictEqual(trashed, [file.path]);

  // A template whose note has already gone is still gone: nothing left to
  // trash, and no reason to report a failure the library cannot act on.
  assert.strictEqual(await plugin.deleteCardTemplate({ title: "Stale", filePath: "Project/templates/Stale.md" }), true);
  assert.deepStrictEqual(trashed, [file.path]);
}

const TEMPLATE_NOTE = `---
kanux-template: true
kanban-list-id: list-1
kanux-id-prefix: BUG
kanux-id-next: 7
kanux-id-pad: 3
---

# Bug report

## Details
As a [ ]
`;

function createTemplateBoard() {
  const list = { id: "list-1", title: "Backlog", cardIds: [] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const file = { path: "Project/templates/Bug report.md" };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: {} }, { [file.path]: file });
  plugin.writeListCardFiles = async () => {};
  plugin.notes = { [file.path]: TEMPLATE_NOTE };
  // Stands in for Vault.process, which the counter uses for its read-modify-write.
  plugin.app.vault.process = async (target, mutate) => {
    plugin.notes[target.path] = mutate(plugin.notes[target.path]);
    return plugin.notes[target.path];
  };
  const template = { title: "Bug report", filePath: file.path, listId: list.id, labels: [], assignees: [], details: "", checklists: [], numbering: { prefix: "BUG", next: 7, pad: 3 } };
  return { plugin, board, list, template, file };
}

async function testTemplateNumberingStampsTheCardAndAdvances() {
  const { plugin, list, template } = createTemplateBoard();
  const created = [];
  plugin.createCard = async (listId, title, seed) => {
    created.push({ listId, title, code: seed.code });
    return "card-1";
  };

  assert.strictEqual(await plugin.createCardFromTemplate(template, list.id), "card-1");
  // The code goes to the card's own field; the title stays the template's name,
  // so renaming the card later cannot take the identifier with it.
  assert.deepStrictEqual(created, [{ listId: list.id, title: "Bug report", code: "BUG-007" }]);
  // The counter moves in the note, so the next card gets 008 after a reload.
  assert.match(plugin.notes[template.filePath], /kanux-id-next: 8/);
  assert.strictEqual(template.numbering.next, 8);

  await plugin.createCardFromTemplate(template, list.id);
  assert.strictEqual(created[1].code, "BUG-008");
  assert.strictEqual(created[1].title, "Bug report");
}

/**
 * The chip's look is the board's, not the template's or the card's: one choice
 * in Customize dresses every code on the board the same way.
 */
function testAppearanceHoldsOneCodeLookPerBoard() {
  const plugin = createPlugin({ boards: [], cards: {} });
  const fallback = { style: "outline", color: "", placement: "inline" };
  assert.deepStrictEqual(plugin.normalizeAppearance({}).codes, fallback);
  assert.deepStrictEqual(
    plugin.normalizeAppearance({ codes: { style: "soft", color: "#3B82F6", placement: "above" } }).codes,
    { style: "soft", color: "#3b82f6", placement: "above" },
  );
  // Values the board cannot draw fall back rather than breaking the chip.
  assert.deepStrictEqual(plugin.normalizeAppearance({ codes: { style: "neon", color: "blue", placement: "left" } }).codes, fallback);
}

async function testAppearanceNormalizesAndPreservesLabelOptions() {
  const board = { id: "board-1", name: "Project", appearance: {} };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board] });

  assert.deepStrictEqual(
    plugin.normalizeAppearance({ labels: { displayMode: "compact" } }).labels,
    { displayMode: "compact", placement: "top", maxVisible: 0 },
  );
  assert.deepStrictEqual(
    plugin.normalizeAppearance({ labels: { displayMode: "hover", placement: "bottom", maxVisible: 4 } }).labels,
    { displayMode: "hover", placement: "bottom", maxVisible: 4 },
  );
  assert.deepStrictEqual(
    plugin.normalizeAppearance({ labels: { displayMode: "bad", placement: "left", maxVisible: -3 } }).labels,
    { displayMode: "expanded", placement: "top", maxVisible: 0 },
  );

  await plugin.updateBoardAppearance(board.id, { labels: { placement: "bottom" } });
  await plugin.updateBoardAppearance(board.id, { labels: { maxVisible: 2 } });
  assert.deepStrictEqual(
    plugin.getBoardAppearance(board.id).labels,
    { displayMode: "expanded", placement: "bottom", maxVisible: 2 },
  );
}

async function testAFailedCardDoesNotBurnANumber() {
  const { plugin, list, template } = createTemplateBoard();
  // createCard returns "" when the list is gone; nothing was named, so the
  // number has to still be on offer.
  plugin.createCard = async () => "";

  assert.strictEqual(await plugin.createCardFromTemplate(template, list.id), "");
  assert.match(plugin.notes[template.filePath], /kanux-id-next: 7/);
  assert.strictEqual(template.numbering.next, 7);
}

async function testAnUnnumberedTemplateHandsOutNoCode() {
  const { plugin, list, template } = createTemplateBoard();
  template.numbering = null;
  const created = [];
  plugin.createCard = async (listId, title, seed) => {
    created.push({ title, code: seed.code });
    return "card-1";
  };

  await plugin.createCardFromTemplate(template, list.id);
  assert.deepStrictEqual(created, [{ title: "Bug report", code: "" }]);
  assert.match(plugin.notes[template.filePath], /kanux-id-next: 7/);
}

async function testRestartingNumberingRewindsTheCounter() {
  const { plugin, template } = createTemplateBoard();
  // Codes are read from the card's own field, so a card merely *named* after a
  // code is not mistaken for one that carries it.
  plugin.data.cards = {
    "card-1": { id: "card-1", code: "BUG-003", title: "Older bug" },
    "card-2": { id: "card-2", code: "", title: "BUG-004 not really a code" },
    "card-3": { id: "card-3", code: "TASK-003", title: "Another template's card" },
  };

  // No workspace in the harness, so confirmAction resolves true: this exercises
  // the write, not the dialog.
  assert.strictEqual(await plugin.resetTemplateNumbering(template), true);
  assert.match(plugin.notes[template.filePath], /kanux-id-next: 1/);
  assert.strictEqual(template.numbering.next, 1);
  assert.deepStrictEqual(plugin.cardsCarryingCode(template).map((card) => card.id), ["card-1"]);
}

function cardNote(fields) {
  return [
    "---",
    "kanban-card-id: card-1",
    "kanban-list-id: list-1",
    `kanux-card-code: ${fields.code}`,
    `depends-on: ${fields.depends}`,
    "position: 0",
    "labels: ",
    "---",
    "",
    "# Deploy",
    "",
  ].join("\n");
}

/**
 * A peer running a version that predates these keys writes them blank. Blank
 * must never win: a card code and a dependency live only in the note and in
 * this device's memory, so an overwrite would be unrecoverable.
 */
async function importNoteOverCard(noteFields) {
  const list = { id: "list-1", title: "Doing", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Project/cards/Deploy.md",
    code: "BUG-014",
    dependencies: [{ cardId: "card-2", blocking: "block" }],
  };
  const file = { path: card.filePath, basename: "Deploy", extension: "md" };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { "card-1": card } }, { [file.path]: file });

  plugin.app.vault.getMarkdownFiles = () => [file];
  plugin.app.vault.read = async () => cardNote(noteFields);
  plugin.healQuotedDuplicateLists = () => false;
  plugin.reconcileListsFromIndex = async () => false;
  plugin.isGeneratedBoardIndexFile = async () => false;
  plugin.normalizeCardFilePath = async () => false;
  plugin.writeListCardFiles = async () => {};

  await plugin.syncBoardCardsFromFolder(board);
  return plugin.data.cards["card-1"];
}

async function testAnEmptyKeyCannotEraseACodeOrADependency() {
  const kept = await importNoteOverCard({ code: "", depends: "" });
  assert.strictEqual(kept.code, "BUG-014");
  assert.deepStrictEqual(kept.dependencies, [{ cardId: "card-2", blocking: "block" }]);
}

async function testARealValueInTheNoteStillWins() {
  const updated = await importNoteOverCard({ code: "TASK-002", depends: "card-9|warn" });
  assert.strictEqual(updated.code, "TASK-002");
  assert.deepStrictEqual(updated.dependencies, [{ cardId: "card-9", blocking: "warn" }]);
}

function createMembersVaultPlugin(initialData = {}, initialFiles = {}) {
  const files = Object.assign({}, initialFiles);
  const plugin = createPlugin(Object.assign({
    syncDeckEnabled: false,
    membersFilePath: "Kanux Members.md",
    members: [],
    boards: [],
    cards: {},
  }, initialData), files);
  plugin.membersFileSignature = null;
  plugin.app.vault.getMarkdownFiles = () => Object.values(files).filter((file) => file && file.extension === "md");
  plugin.app.vault.read = async (file) => files[file.path].content;
  plugin.app.vault.create = async (filePath, content) => {
    const file = { path: filePath, name: filePath.split("/").pop(), extension: "md", content };
    files[filePath] = file;
    return file;
  };
  plugin.app.vault.modify = async (file, content) => {
    files[file.path].content = content;
  };
  plugin.app.vault.createFolder = async () => {};
  plugin.app.vault.getResourcePath = (file) => `app://vault/${file.path}`;
  return { plugin, files };
}

async function testMembersMergeSyncAndPicturesWithoutSyncDeck() {
  const avatarFile = { path: "attachments/alice.png", name: "alice.png", extension: "png" };
  const { plugin, files } = createMembersVaultPlugin({
    members: [
      { email: "alice@team.com", name: "Alice Local", color: "#3b82f6", picture: "attachments/alice.png" },
    ],
    cards: {
      "card-1": {
        id: "card-1",
        assignees: [{ email: "Bob", name: "Bob", color: "#22c55e" }],
        checklists: [{ items: [{ text: "Review", assignee: { email: "carol", name: "Carol", color: "#f59e0b" } }] }],
      },
    },
  }, { [avatarFile.path]: avatarFile });

  plugin.getSyncDeckMembers = () => [
    { email: "alice@team.com", name: "Alice Cloud", color: "#000000", picture: "https://cdn.example/alice.jpg" },
    { email: "dave@team.com", name: "Dave", color: "#ef4444", picture: "https://cdn.example/dave.jpg" },
  ];

  const merged = plugin.getVaultMembers();
  assert.deepStrictEqual(merged.map((m) => m.name), ["Alice Local", "Bob", "Carol", "Dave"]);
  assert.strictEqual(plugin.getMemberPicture("alice@team.com"), "app://vault/attachments/alice.png");
  assert.strictEqual(plugin.getMemberPicture("dave@team.com"), "https://cdn.example/dave.jpg");

  // Adding a local member inline persists to the vault members note.
  const created = await plugin.ensureLocalMember({ name: "Elena" });
  assert.strictEqual(created.name, "Elena");
  assert.ok(files["Kanux Members.md"]);
  assert.ok(files["Kanux Members.md"].content.includes("| Elena |"));

  // Simulate an external edit from LiveSync/Git on disk before our next upsert:
  // optimistic concurrency must merge disk additions instead of clobbering them.
  files["Kanux Members.md"].content = [
    "---",
    "kanux-members: true",
    "---",
    "",
    "| Name | ID | Color | Avatar |",
    "| --- | --- | --- | --- |",
    "| Alice Local | alice@team.com | #3b82f6 | attachments/alice.png |",
    "| Elena | Elena | #8b5cf6 | |",
    "| Frank | frank@team.com | #14b8a6 | |",
    "",
  ].join("\n");

  await plugin.upsertVaultMember({ name: "Grace", email: "Grace", color: "#ec4899" });
  assert.ok(files["Kanux Members.md"].content.includes("| Frank |"));
  assert.ok(files["Kanux Members.md"].content.includes("| Grace |"));

  // Syncing from disk adopts external note updates.
  files["Kanux Members.md"].content += "| Hana | Hana | #ef4444 | |\n";
  const synced = await plugin.syncMembersFromVault();
  assert.strictEqual(synced, true);
  assert.ok(plugin.data.members.some((m) => m.name === "Hana"));

  await plugin.removeVaultMember("Hana");
  assert.ok(!files["Kanux Members.md"].content.includes("| Hana |"));
}

async function testMovingCardNoteUpdatesPathAndPreservesCustomFolder() {
  const list = { id: "list-1", title: "Todo", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Project/cards/Deploy.md",
    checklists: [],
  };
  const movedFile = { path: "Notes/Deploy.md", basename: "Deploy", extension: "md" };
  const files = { [movedFile.path]: movedFile };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } }, files);
  plugin.app.vault.createFolder = async () => {};
  plugin.app.fileManager = {
    renameFile: async (file, nextPath) => {
      delete files[file.path];
      file.path = nextPath;
      files[nextPath] = file;
    },
  };

  const renamed = plugin.handleVaultRename(movedFile, "Project/cards/Deploy.md");
  assert.strictEqual(renamed, true);
  assert.strictEqual(card.filePath, "Notes/Deploy.md");
  assert.strictEqual(plugin.isCardFile(movedFile), true);
  assert.strictEqual(await plugin.normalizeCardFilePath(card), false);
  assert.strictEqual(card.filePath, "Notes/Deploy.md");

  await plugin.renameCardFile(card, "Ship it");
  assert.strictEqual(card.filePath, "Notes/Ship it.md");
}

async function testMovingCardNoteToVaultRootPreservesRootLocation() {
  const list = { id: "list-1", title: "Todo", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Deploy.md",
    checklists: [],
  };
  const rootFile = { path: "Deploy.md", basename: "Deploy", extension: "md" };
  const files = { [rootFile.path]: rootFile };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } }, files);
  plugin.app.vault.createFolder = async () => {};
  plugin.app.fileManager = {
    renameFile: async (file, nextPath) => {
      delete files[file.path];
      file.path = nextPath;
      files[nextPath] = file;
    },
  };

  assert.strictEqual(await plugin.normalizeCardFilePath(card), false);
  assert.strictEqual(card.filePath, "Deploy.md");

  await plugin.renameCardFile(card, "Launch");
  assert.strictEqual(card.filePath, "Launch.md");
}

function testMovingFolderUpdatesRelocatedCardsAndChecklistNotes() {
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [] };
  const card = {
    id: "card-1",
    boardId: board.id,
    filePath: "Areas/Work/Deploy.md",
    checklists: [{ items: [{ filePath: "Areas/Work/sub/Item.md" }] }],
  };
  const plugin = createPlugin({ boards: [board], cards: { [card.id]: card } });

  const changed = plugin.handleVaultRename({ path: "Archive/Work" }, "Areas/Work");

  assert.strictEqual(changed, true);
  assert.strictEqual(card.filePath, "Archive/Work/Deploy.md");
  assert.strictEqual(card.checklists[0].items[0].filePath, "Archive/Work/sub/Item.md");
}

function testMovingBoardFolderUpdatesBoardAndContainedCardsOnly() {
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [] };
  const insideCard = {
    id: "card-1",
    boardId: board.id,
    filePath: "Project/cards/Inside.md",
    checklists: [{ items: [{ filePath: "Project/checklist-items/Sub.md" }] }],
  };
  const outsideCard = {
    id: "card-2",
    boardId: board.id,
    filePath: "Notes/Outside.md",
    checklists: [],
  };
  const plugin = createPlugin({
    boards: [board],
    cards: { [insideCard.id]: insideCard, [outsideCard.id]: outsideCard },
  });

  const changed = plugin.handleVaultRename({ path: "Workspace/Project" }, "Project");

  assert.strictEqual(changed, true);
  assert.strictEqual(board.folderPath, "Workspace/Project");
  assert.strictEqual(insideCard.filePath, "Workspace/Project/cards/Inside.md");
  assert.strictEqual(insideCard.checklists[0].items[0].filePath, "Workspace/Project/checklist-items/Sub.md");
  assert.strictEqual(outsideCard.filePath, "Notes/Outside.md");
}

function testDeletingRelocatedCardRemovesItFromBoard() {
  const list = { id: "list-1", title: "Todo", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Notes/Deploy.md",
  };
  const deletedFile = { path: "Notes/Deploy.md", basename: "Deploy", extension: "md" };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } });

  assert.strictEqual(plugin.isCardFile(deletedFile), true);
  assert.strictEqual(plugin.removeDeletedCardFile(deletedFile), true);
  assert.strictEqual(plugin.data.cards[card.id], undefined);
  assert.deepStrictEqual(list.cardIds, []);
}

async function testRelocateMissingCardFilesAdoptsOfflineMovedCard() {
  const list = { id: "list-1", title: "Todo", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Project/cards/Deploy.md",
  };
  const movedFile = { path: "Elsewhere/Deploy.md", basename: "Deploy", extension: "md" };
  const plugin = createPlugin(
    { activeBoardId: board.id, boards: [board], cards: { [card.id]: card } },
    { [movedFile.path]: movedFile }
  );
  plugin.app.vault.getMarkdownFiles = () => [movedFile];
  plugin.app.vault.read = async () => [
    "---",
    "kanban-card-id: card-1",
    "kanban-board-id: board-1",
    "kanban-list-id: list-1",
    "---",
    "",
    "# Deploy",
    "",
  ].join("\n");

  const relocated = await plugin.relocateMissingCardFiles();

  assert.strictEqual(relocated, true);
  assert.strictEqual(card.filePath, "Elsewhere/Deploy.md");
  assert.deepStrictEqual(Object.keys(plugin.data.cards), ["card-1"]);
}

async function testSyncBoardImportsRelocatedCardWithoutBoardHijack() {
  const listA = { id: "list-a", title: "Todo", cardIds: ["card-a"] };
  const listB = { id: "list-b", title: "Todo", cardIds: [] };
  const boardA = { id: "board-a", name: "Board A", folderPath: "BoardA", lists: [listA] };
  const boardB = { id: "board-b", name: "Board B", folderPath: "BoardB", lists: [listB] };
  const cardA = {
    id: "card-a",
    title: "Deploy",
    boardId: boardA.id,
    listId: listA.id,
    filePath: "BoardB/Deploy.md",
    labels: [],
    assignees: [],
    checklists: [],
    dependencies: [],
  };
  const relocatedFile = { path: "BoardB/Deploy.md", basename: "Deploy", extension: "md" };
  const files = { [relocatedFile.path]: relocatedFile };
  const plugin = createPlugin(
    { activeBoardId: boardA.id, boards: [boardA, boardB], cards: { [cardA.id]: cardA } },
    files
  );
  plugin.app.vault.getMarkdownFiles = () => [relocatedFile];
  plugin.app.vault.createFolder = async () => {};
  plugin.app.fileManager = {
    renameFile: async (file, nextPath) => {
      delete files[file.path];
      file.path = nextPath;
      files[nextPath] = file;
    },
  };
  plugin.app.vault.read = async () => [
    "---",
    "kanban-card-id: card-a",
    "kanban-board-id: board-a",
    "kanban-list-id: list-a",
    "position: 0",
    "---",
    "",
    "# Deploy v2",
    "",
    "## Details",
    "Moved note",
    "",
  ].join("\n");
  plugin.healQuotedDuplicateLists = () => false;
  plugin.reconcileListsFromIndex = async () => false;
  plugin.isGeneratedBoardIndexFile = async () => false;

  await plugin.syncBoardCardsFromFolder(boardB);
  assert.deepStrictEqual(listB.cardIds, []);
  assert.strictEqual(cardA.boardId, boardA.id);

  await plugin.syncBoardCardsFromFolder(boardA);
  assert.strictEqual(cardA.title, "Deploy v2");
  assert.strictEqual(cardA.details, "Moved note");
  assert.strictEqual(cardA.filePath, "BoardB/Deploy v2.md");
  assert.deepStrictEqual(listA.cardIds, ["card-a"]);
}

async function testRestoreBoardsRelocatesOfflineMovedBoardFolder() {
  const card = {
    id: "card-1",
    boardId: "board-1",
    listId: "list-1",
    filePath: "OldProject/cards/Deploy.md",
    checklists: [{ items: [{ filePath: "OldProject/checklist-items/Item.md" }] }],
  };
  const board = {
    id: "board-1",
    name: "Project",
    folderPath: "OldProject",
    lists: [{ id: "list-1", title: "Todo", cardIds: ["card-1"] }],
  };
  const indexFile = {
    path: "NewFolder/Project/Project.md",
    name: "Project.md",
    basename: "Project",
    extension: "md",
  };
  const plugin = createPlugin(
    { activeBoardId: board.id, boards: [board], cards: { [card.id]: card } },
    { [indexFile.path]: indexFile }
  );
  plugin.app.vault.getMarkdownFiles = () => [indexFile];
  plugin.app.vault.read = async () => [
    "---",
    "kanux-board: true",
    "kanux-board-id: board-1",
    "---",
    "",
    "# Project",
    "",
  ].join("\n");

  const changed = await plugin.restoreBoardsFromIndexFiles();

  assert.strictEqual(changed, true);
  assert.strictEqual(plugin.data.boards.length, 1);
  assert.strictEqual(board.folderPath, "NewFolder/Project");
  assert.strictEqual(card.filePath, "NewFolder/Project/cards/Deploy.md");
  assert.strictEqual(card.checklists[0].items[0].filePath, "NewFolder/Project/checklist-items/Item.md");
}

async function testDefaultBoardsFolderPlacesNewBoardsAndPreservesRenamedParent() {
  const files = {};
  const createdFolders = [];
  let saveCalls = 0;
  const plugin = createPlugin({ boards: [], cards: {}, defaultBoardsFolder: "" }, files);
  plugin.saveData = async () => { saveCalls += 1; };
  plugin.app.vault.createFolder = async (folderPath) => {
    createdFolders.push(folderPath);
    files[folderPath] = { path: folderPath, children: [] };
  };

  assert.strictEqual(plugin.normalizeBoardsFolder(" /Kanux\\Boards/ .././ "), "Kanux/Boards");
  assert.strictEqual(plugin.normalizeBoardsFolder("  ///  "), "");

  assert.strictEqual(await plugin.setDefaultBoardsFolder(" /Kanux\\Boards/ "), true);
  assert.strictEqual(plugin.getDefaultBoardsFolder(), "Kanux/Boards");
  assert.strictEqual(saveCalls, 1);
  assert.strictEqual(await plugin.setDefaultBoardsFolder("Kanux/Boards"), false);
  assert.strictEqual(saveCalls, 1);

  assert.strictEqual(await plugin.nextBoardFolder("Sprint 1"), "Kanux/Boards/Sprint 1");
  await plugin.ensureBoardFolder({ id: "board-1", name: "Sprint 1", folderPath: "Kanux/Boards/Sprint 1", lists: [] });
  assert.deepStrictEqual(createdFolders, ["Kanux", "Kanux/Boards", "Kanux/Boards/Sprint 1"]);

  assert.strictEqual(await plugin.nextBoardFolder("Sprint 1"), "Kanux/Boards/Sprint 1 2");
  assert.strictEqual(await plugin.nextBoardFolder("Renamed", "Other/Old"), "Other/Renamed");

  assert.strictEqual(await plugin.setDefaultBoardsFolder(""), true);
  assert.strictEqual(await plugin.nextBoardFolder("Sprint 1"), "Sprint 1");
}

async function testArchiveCardAndArchiveCompletedInList() {
  const list = { id: "list-1", title: "Done", cardIds: ["c1", "c2"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const c1 = { id: "c1", title: "Task 1", boardId: board.id, listId: list.id, completed: true, archived: false, filePath: "Project/cards/Task 1.md" };
  const c2 = { id: "c2", title: "Task 2", boardId: board.id, listId: list.id, completed: false, archived: false, filePath: "Project/cards/Task 2.md" };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { c1, c2 } });
  plugin.writeCardFile = async () => {};

  const count = await plugin.archiveCompletedInList(list.id);
  assert.strictEqual(count, 1);
  assert.strictEqual(c1.archived, true);
  assert.strictEqual(c2.archived, false);

  await plugin.undoLast();
  assert.strictEqual(c1.archived, false);

  assert.strictEqual(await plugin.toggleCardArchived(c2.id), true);
  assert.strictEqual(c2.archived, true);
}

async function testDuplicateCardCopiesFieldsWithoutSharedChecklistFilesOrCode() {
  const list = { id: "list-1", title: "Todo", cardIds: ["c1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const c1 = {
    id: "c1",
    title: "Release",
    code: "REL-001",
    boardId: board.id,
    listId: list.id,
    labels: [{ name: "Ops", color: "#3b82f6" }],
    assignees: [{ email: "alice", name: "Alice", color: "#22c55e" }],
    details: "Release checklist",
    checklists: [{
      id: "chk-1",
      title: "Steps",
      color: "#3b82f6",
      items: [{ id: "item-1", text: "Tag", done: true, filePath: "Project/checklist-items/Tag.md" }],
    }],
    dependencies: [{ cardId: "c0", blocking: "block" }],
    completed: true,
    archived: true,
    startDate: "2026-12-01",
    dueDate: "2026-12-05",
    filePath: "Project/cards/Release.md",
  };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { c1 } });
  plugin.app.vault.createFolder = async () => {};
  plugin.writeListCardFiles = async () => {};

  const copyId = await plugin.duplicateCard(c1.id);
  const copy = plugin.data.cards[copyId];
  assert.ok(copy);
  assert.strictEqual(copy.title, "Release (copy)");
  assert.strictEqual(copy.code, "");
  assert.strictEqual(copy.completed, false);
  assert.strictEqual(copy.archived, false);
  assert.deepStrictEqual(copy.dependencies, []);
  assert.strictEqual(copy.checklists[0].items[0].filePath, "");
  assert.notStrictEqual(copy.checklists[0].items[0].id, "item-1");
  assert.deepStrictEqual(list.cardIds, ["c1", copyId]);
}

async function testMoveCardToBoardMovesOrKeepsNote() {
  const listA = { id: "list-a", title: "Todo", cardIds: ["c1", "c2"] };
  const listB = { id: "list-b", title: "Inbox", cardIds: [] };
  const boardA = { id: "board-a", name: "Board A", folderPath: "BoardA", lists: [listA] };
  const boardB = { id: "board-b", name: "Board B", folderPath: "BoardB", lists: [listB] };
  const internalFile = { path: "BoardA/cards/Internal.md", basename: "Internal", extension: "md" };
  const externalFile = { path: "Notes/External.md", basename: "External", extension: "md" };
  const c1 = { id: "c1", title: "Internal", boardId: boardA.id, listId: listA.id, filePath: internalFile.path, dependencies: [] };
  const c2 = { id: "c2", title: "External", boardId: boardA.id, listId: listA.id, filePath: externalFile.path, dependencies: [] };
  const files = { [internalFile.path]: internalFile, [externalFile.path]: externalFile };
  const plugin = createPlugin({ activeBoardId: boardA.id, boards: [boardA, boardB], cards: { c1, c2 } }, files);
  plugin.app.vault.createFolder = async () => {};
  plugin.app.fileManager = {
    renameFile: async (file, nextPath) => {
      delete files[file.path];
      file.path = nextPath;
      files[nextPath] = file;
    },
  };
  plugin.writeListCardFiles = async () => {};
  plugin.writeCardFile = async () => {};

  assert.strictEqual(await plugin.moveCardToBoard(c1.id, boardB.id, listB.id, { moveFile: true }), true);
  assert.strictEqual(c1.boardId, boardB.id);
  assert.strictEqual(c1.filePath, "BoardB/cards/Internal.md");

  assert.strictEqual(await plugin.moveCardToBoard(c2.id, boardB.id, listB.id, { moveFile: true }), true);
  assert.strictEqual(c2.boardId, boardB.id);
  assert.strictEqual(c2.filePath, "Notes/External.md");
}

async function testLinkExistingNoteAsCardPreservesBodyAndPath() {
  const list = { id: "list-1", title: "Todo", cardIds: [] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const noteFile = { path: "Journal/Idea.md", basename: "Idea", extension: "md" };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: {} }, { [noteFile.path]: noteFile });
  plugin.app.vault.read = async () => "---\ntags: [idea]\n---\n\n# My Great Idea\n\nBody paragraph here.\n";
  plugin.writeCardFile = async () => {};
  plugin.writeListCardFiles = async () => {};

  const cardId = await plugin.linkExistingNoteAsCard(noteFile, list.id);
  const card = plugin.data.cards[cardId];
  assert.ok(card);
  assert.strictEqual(card.title, "My Great Idea");
  assert.strictEqual(card.filePath, "Journal/Idea.md");
  assert.strictEqual(card.details, "Body paragraph here.");
  assert.strictEqual(await plugin.linkExistingNoteAsCard(noteFile, list.id), cardId);
}

async function testToggleListCollapsedAndWipLimit() {
  const list = { id: "list-1", title: "Doing", wipLimit: 0, collapsed: false, cardIds: [] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: {} });
  let localSaves = 0;
  let pluginSaves = 0;
  plugin.saveData = async () => { localSaves += 1; };
  plugin.savePluginData = async () => { pluginSaves += 1; };

  assert.strictEqual(await plugin.toggleListCollapsed(list.id), true);
  assert.strictEqual(list.collapsed, true);
  assert.strictEqual(localSaves, 1);
  assert.strictEqual(pluginSaves, 0);

  assert.strictEqual(await plugin.setListWipLimit(list.id, "3"), true);
  assert.strictEqual(list.wipLimit, 3);
  assert.strictEqual(pluginSaves, 1);
}

async function testSyncCardsFromFolderReturnsChangedBooleanAndSkipsUnchangedCards() {
  const list = { id: "list-1", title: "Doing", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    title: "Deploy",
    boardId: board.id,
    listId: list.id,
    filePath: "Project/cards/Deploy.md",
    details: "Initial details",
    completed: false,
    archived: false,
    labels: [],
    assignees: [],
    checklists: [],
    dependencies: [],
  };
  const file = { path: card.filePath, basename: "Deploy", extension: "md" };
  let diskContent = [
    "---",
    "kanban-card-id: card-1",
    "kanban-board-id: board-1",
    "kanban-list-id: list-1",
    "position: 0",
    "completed: false",
    "archived: false",
    "---",
    "",
    "# Deploy",
    "",
    "## Details",
    "Initial details",
    "",
  ].join("\n");
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } }, { [file.path]: file });
  let normalizeCalls = 0;
  let saveCalls = 0;
  plugin.restoreBoardsFromIndexFiles = async () => false;
  plugin.healQuotedDuplicateLists = () => false;
  plugin.reconcileListsFromIndex = async () => false;
  plugin.isGeneratedBoardIndexFile = async () => false;
  plugin.normalizeCardFilePath = async () => { normalizeCalls += 1; return false; };
  plugin.savePluginData = async () => { saveCalls += 1; };
  plugin.app.vault.getMarkdownFiles = () => [file];
  plugin.app.vault.read = async () => diskContent;

  assert.strictEqual(await plugin.syncCardsFromFolder(), false);
  assert.strictEqual(normalizeCalls, 1);
  assert.strictEqual(saveCalls, 0);

  // Unchanged signature on second pass: fast-path skips re-parsing and normalizing.
  assert.strictEqual(await plugin.syncCardsFromFolder(), false);
  assert.strictEqual(normalizeCalls, 1);
  assert.strictEqual(saveCalls, 0);

  // External edit on disk updates card and returns changed = true.
  diskContent = diskContent.replace("Initial details", "Updated from disk");
  assert.strictEqual(await plugin.syncCardsFromFolder(), true);
  assert.strictEqual(card.details, "Updated from disk");
  assert.strictEqual(saveCalls, 1);

  // Next pass with no further edits returns false again.
  assert.strictEqual(await plugin.syncCardsFromFolder(), false);
  assert.strictEqual(saveCalls, 1);
}

async function testGetAndDeleteArchivedCardsInBoard() {
  const list1 = { id: "l1", title: "Todo", cardIds: ["c1", "c2"] };
  const list2 = { id: "l2", title: "Done", cardIds: ["c3"] };
  const board = { id: "b1", name: "Project", folderPath: "Project", lists: [list1, list2] };
  const c1 = { id: "c1", title: "Active", boardId: board.id, listId: list1.id, archived: false, filePath: "Project/cards/Active.md" };
  const c2 = { id: "c2", title: "Old 1", boardId: board.id, listId: list1.id, archived: true, filePath: "Project/cards/Old 1.md" };
  const c3 = { id: "c3", title: "Old 2", boardId: board.id, listId: list2.id, archived: true, filePath: "Project/cards/Old 2.md" };
  const f1 = { path: c1.filePath, extension: "md" };
  const f2 = { path: c2.filePath, extension: "md" };
  const f3 = { path: c3.filePath, extension: "md" };
  const plugin = createPlugin(
    { activeBoardId: board.id, boards: [board], cards: { c1, c2, c3 } },
    { [f1.path]: f1, [f2.path]: f2, [f3.path]: f3 }
  );
  const trashed = [];
  plugin.app.vault.trash = async (file) => { trashed.push(file.path); };

  const archived = plugin.getArchivedCards(board.id);
  assert.deepStrictEqual(archived.map((entry) => entry.card.id), ["c2", "c3"]);

  const deletedCount = await plugin.deleteArchivedCardsInBoard(board.id);
  assert.strictEqual(deletedCount, 2);
  assert.deepStrictEqual(trashed, ["Project/cards/Old 1.md", "Project/cards/Old 2.md"]);
  assert.deepStrictEqual(Object.keys(plugin.data.cards), ["c1"]);
  assert.deepStrictEqual(list1.cardIds, ["c1"]);
  assert.deepStrictEqual(list2.cardIds, []);
}

async function testTeamModeTogglePersistsAndPreservesAssignments() {
  const card = { id: "c1", assignees: [{ email: "alice", name: "Alice", color: "#3b82f6" }] };
  const plugin = createPlugin({ boards: [], cards: { c1: card } });
  let saved = 0;
  let refreshed = 0;
  plugin.saveData = async () => { saved += 1; };
  plugin.refreshViews = () => { refreshed += 1; };

  assert.strictEqual(plugin.isTeamModeEnabled(), true);
  await plugin.setTeamModeEnabled(false);
  assert.strictEqual(plugin.isTeamModeEnabled(), false);
  assert.strictEqual(plugin.data.teamModeEnabled, false);
  assert.strictEqual(saved, 1);
  assert.strictEqual(refreshed, 1);
  assert.strictEqual(card.assignees.length, 1);

  await plugin.setTeamModeEnabled(true);
  assert.strictEqual(plugin.isTeamModeEnabled(), true);
  assert.strictEqual(saved, 2);
}

async function testCreateBoardCustomParentFolderOverride() {
  const files = {};
  const createdFolders = [];
  const plugin = createPlugin({ boards: [], cards: {}, defaultBoardsFolder: "Kanux/Boards" }, files);
  plugin.app.workspace = { getLeavesOfType: () => [] };
  plugin.app.vault.createFolder = async (folderPath) => {
    createdFolders.push(folderPath);
    files[folderPath] = { path: folderPath, children: [] };
  };

  await plugin.createBoard("Default Board");
  assert.strictEqual(plugin.data.boards[0].folderPath, "Kanux/Boards/Default Board");

  await plugin.createBoard("Roadmap", { parentFolder: " /Projects\\AppX/ " });
  assert.strictEqual(plugin.data.boards[1].folderPath, "Projects/AppX/Roadmap");
  assert.ok(createdFolders.includes("Projects"));
  assert.ok(createdFolders.includes("Projects/AppX"));
  assert.ok(createdFolders.includes("Projects/AppX/Roadmap"));

  await plugin.createBoard("Roadmap", { parentFolder: "Projects/AppX" });
  assert.strictEqual(plugin.data.boards[2].folderPath, "Projects/AppX/Roadmap 2");

  await plugin.createBoard("Root Board", { parentFolder: "" });
  assert.strictEqual(plugin.data.boards[3].folderPath, "Root Board");
}

async function testImportBoardFromFolderCases() {
  const { encodeListMeta } = require("../src/helpers");
  const indexLists = [
    { id: "l-todo", title: "Backlog", color: "blue", wipLimit: 3 },
    { id: "l-done", title: "Done", color: "green", wipLimit: null },
  ];
  const renamedIndexMarkdown = [
    "---",
    "kanux-board: true",
    "kanux-board-id: board-imp-1",
    "---",
    "",
    "# Imported Sprint",
    "",
    "<!--kanux-board-index-->",
    `<!--kanux-lists:${encodeListMeta(indexLists, [])}-->`,
    "",
    "## Backlog",
    "- [[RenamedFolder/cards/Ship It]]",
    "",
  ].join("\n");

  const cardWithIndexMarkdown = [
    "---",
    "kanban-card-id: card-imp-1",
    "kanban-board-id: board-imp-1",
    "kanban-list-id: l-todo",
    "position: 0",
    "---",
    "",
    "# Ship It",
    "",
    "## Details",
    "From index",
    "",
  ].join("\n");

  const noIndexCardMarkdown = [
    "---",
    "kanban-card-id: card-imp-2",
    "kanban-board-id: board-imp-2",
    "kanban-list-id: list-alpha",
    "position: 0",
    "---",
    "",
    "# Orphan Task",
    "",
    "## Details",
    "Recovered card",
    "",
  ].join("\n");

  const plainNoteMarkdown = "# Regular note\n\nNothing about Kanux here.\n";

  const files = {
    PlainFolder: { path: "PlainFolder", children: [] },
    "PlainFolder/Notes.md": { path: "PlainFolder/Notes.md", basename: "Notes", name: "Notes.md", extension: "md" },
    RenamedFolder: { path: "RenamedFolder", children: [] },
    "RenamedFolder/Old Name.md": { path: "RenamedFolder/Old Name.md", basename: "Old Name", name: "Old Name.md", extension: "md" },
    "RenamedFolder/cards/Ship It.md": { path: "RenamedFolder/cards/Ship It.md", basename: "Ship It", name: "Ship It.md", extension: "md" },
    NoIndexFolder: { path: "NoIndexFolder", children: [] },
    "NoIndexFolder/cards/Orphan Task.md": { path: "NoIndexFolder/cards/Orphan Task.md", basename: "Orphan Task", name: "Orphan Task.md", extension: "md" },
    RelocatedCopy: { path: "RelocatedCopy", children: [] },
    "RelocatedCopy/Project.md": { path: "RelocatedCopy/Project.md", basename: "Project", name: "Project.md", extension: "md" },
  };

  const contents = {
    "PlainFolder/Notes.md": plainNoteMarkdown,
    "RenamedFolder/Old Name.md": renamedIndexMarkdown,
    "RenamedFolder/cards/Ship It.md": cardWithIndexMarkdown,
    "NoIndexFolder/cards/Orphan Task.md": noIndexCardMarkdown,
    "RelocatedCopy/Project.md": [
      "---",
      "kanux-board: true",
      "kanux-board-id: board-offline-moved",
      "---",
      "",
      "# Offline Moved",
      "",
    ].join("\n"),
  };

  const movedBoard = {
    id: "board-offline-moved",
    name: "Offline Moved",
    folderPath: "MissingOldFolder",
    lists: [{ id: "l-old", title: "Todo", cardIds: [] }],
  };
  const plugin = createPlugin({ activeBoardId: "", boards: [movedBoard], cards: {} }, files);
  plugin.app.workspace = { getLeavesOfType: () => [] };
  plugin.app.fileManager = { renameFile: async () => {} };
  plugin.app.vault.createFolder = async (folderPath) => { files[folderPath] = { path: folderPath, children: [] }; };
  plugin.app.vault.getMarkdownFiles = () => Object.values(files).filter((item) => item.extension === "md");
  plugin.app.vault.read = async (file) => contents[file.path] || "";

  assert.strictEqual(await plugin.importBoardFromFolder(""), null);
  assert.strictEqual(await plugin.importBoardFromFolder("DoesNotExist"), null);
  assert.strictEqual(await plugin.importBoardFromFolder("PlainFolder"), null);
  assert.strictEqual(contents["PlainFolder/Notes.md"], plainNoteMarkdown);
  assert.strictEqual(plugin.data.boards.length, 1);

  const importedFromIndex = await plugin.importBoardFromFolder(" /RenamedFolder/ ");
  assert.ok(importedFromIndex);
  assert.strictEqual(importedFromIndex.id, "board-imp-1");
  assert.strictEqual(importedFromIndex.name, "Imported Sprint");
  assert.strictEqual(importedFromIndex.folderPath, "RenamedFolder");
  assert.strictEqual(importedFromIndex.lists.length, 2);
  assert.strictEqual(importedFromIndex.lists[0].wipLimit, 3);
  assert.deepStrictEqual(importedFromIndex.lists[0].cardIds, ["card-imp-1"]);
  assert.strictEqual(plugin.data.cards["card-imp-1"].title, "Ship It");
  assert.strictEqual(Object.keys(plugin.data.cards).length, 1);

  const reopened = await plugin.importBoardFromFolder("RenamedFolder");
  assert.strictEqual(reopened.id, "board-imp-1");
  assert.strictEqual(plugin.data.activeBoardId, "board-imp-1");
  assert.strictEqual(plugin.data.boards.length, 2);

  const importedNoIndex = await plugin.importBoardFromFolder("NoIndexFolder");
  assert.ok(importedNoIndex);
  assert.strictEqual(importedNoIndex.id, "board-imp-2");
  assert.strictEqual(importedNoIndex.name, "NoIndexFolder");
  assert.strictEqual(importedNoIndex.lists[0].id, "list-alpha");
  assert.deepStrictEqual(importedNoIndex.lists[0].cardIds, ["card-imp-2"]);
  assert.strictEqual(plugin.data.cards["card-imp-2"].title, "Orphan Task");

  const relocated = await plugin.importBoardFromFolder("RelocatedCopy");
  assert.strictEqual(relocated.id, "board-offline-moved");
  assert.strictEqual(movedBoard.folderPath, "RelocatedCopy");
  assert.strictEqual(plugin.data.boards.length, 3);

  files.DuplicateOfImported = { path: "DuplicateOfImported", children: [] };
  files["DuplicateOfImported/Project.md"] = { path: "DuplicateOfImported/Project.md", basename: "Project", name: "Project.md", extension: "md" };
  contents["DuplicateOfImported/Project.md"] = renamedIndexMarkdown;
  assert.strictEqual(await plugin.importBoardFromFolder("DuplicateOfImported"), null);
  assert.strictEqual(plugin.data.boards.length, 3);
}

async function testLanguageNormalizationAndLiveSwitchUpdatesChrome() {
  const { getLocale, setLocale, LOCALE_DICTIONARIES } = require("../src/helpers");
  const expectedCommandIds = [
    "open-board",
    "add-card-to-first-list",
    "undo-last-change",
    "switch-board",
    "toggle-view-mode",
    "quick-add-card",
    "create-card-from-current-note",
    "open-archived-cards",
    "import-board",
    "save-board-list-template",
  ];

  try {
    const loader = createPlugin({});
    loader.loadData = async () => ({ language: "invalid-lang" });
    await loader.loadPluginData();
    assert.strictEqual(loader.data.language, "auto");

    loader.loadData = async () => ({ language: "es" });
    await loader.loadPluginData();
    assert.strictEqual(loader.data.language, "es");

    let savedCalls = 0;
    let refreshedCalls = 0;
    const registered = [];
    const removed = [];
    const ribbonAttrs = {};
    const plugin = createPlugin({ language: "auto", boards: [], cards: {} });
    plugin.saveData = async () => { savedCalls += 1; };
    plugin.refreshViews = () => { refreshedCalls += 1; };
    plugin.ribbonIconEl = {
      setAttribute(name, value) { ribbonAttrs[name] = value; },
      getAttribute(name) { return ribbonAttrs[name]; },
    };
    plugin.addCommand = (cmd) => { registered.push(cmd); };

    // Works even when removeCommand is not defined on the Plugin stub.
    assert.strictEqual(await plugin.setLanguage("es"), true);
    assert.strictEqual(plugin.data.language, "es");
    assert.strictEqual(getLocale(), "es");
    assert.strictEqual(savedCalls, 1);
    assert.strictEqual(refreshedCalls, 1);
    assert.strictEqual(plugin.ribbonIconEl.getAttribute("aria-label"), LOCALE_DICTIONARIES.es["plugin.ribbon.open"]);
    assert.deepStrictEqual(registered.map((c) => c.id), expectedCommandIds);
    assert.strictEqual(
      registered.find((c) => c.id === "open-board").name,
      LOCALE_DICTIONARIES.es["plugin.cmd.openBoard"],
    );
    assert.strictEqual(
      registered.find((c) => c.id === "import-board").name,
      LOCALE_DICTIONARIES.es["plugin.cmd.importBoard"],
    );

    // When removeCommand exists, it removes each command id before re-adding.
    registered.length = 0;
    plugin.removeCommand = (id) => { removed.push(id); };
    assert.strictEqual(await plugin.setLanguage("en"), true);
    assert.strictEqual(plugin.data.language, "en");
    assert.strictEqual(getLocale(), "en");
    assert.deepStrictEqual(removed, expectedCommandIds);
    assert.deepStrictEqual(registered.map((c) => c.id), expectedCommandIds);
    assert.strictEqual(
      registered.find((c) => c.id === "open-board").name,
      LOCALE_DICTIONARIES.en["plugin.cmd.openBoard"],
    );
  } finally {
    setLocale("en");
  }
}

async function testCoreOperationsLocalizeWhileKeepingCanonicalDiskFormat() {
  const { BOARD_INDEX_MARKER, setLocale } = require("../src/helpers");
  try {
    setLocale("es");

    const files = {};
    const written = {};
    const plugin = createPlugin({ boards: [], cards: {} }, files);
    plugin.app.workspace = { getLeavesOfType: () => [] };
    plugin.app.vault.createFolder = async (folderPath) => {
      files[folderPath] = { path: folderPath, children: [] };
    };
    plugin.app.vault.create = async (filePath, content) => {
      written[filePath] = content;
      const name = filePath.split("/").pop();
      const created = { path: filePath, name, basename: name.replace(/\.md$/, ""), extension: "md" };
      files[filePath] = created;
      return created;
    };
    plugin.app.vault.modify = async (file, content) => {
      written[file.path] = content;
    };
    plugin.app.vault.getMarkdownFiles = () => Object.values(files).filter((item) => item.extension === "md");
    plugin.app.vault.read = async (file) => written[file.path] || "";
    plugin.syncGraphColorGroups = async () => {};
    plugin.updateExplorerColors = () => {};
    delete plugin.savePluginData;

    await plugin.createBoard("Proyecto");
    const board = plugin.data.boards[0];
    assert.deepStrictEqual(board.lists.map((l) => l.title), ["Por hacer", "En curso", "Hecho"]);

    const cardId = await plugin.createCard(board.lists[0].id, "Lanzamiento", {
      details: "Texto inicial",
      checklists: [{ title: "Pasos", items: [{ text: "Uno", done: false }] }],
    });
    const card = plugin.data.cards[cardId];
    const cardMarkdown = written[card.filePath];
    assert.ok(cardMarkdown.includes("## Details\n"));
    assert.ok(cardMarkdown.includes("## Checklist\n"));

    const copyId = await plugin.duplicateCard(cardId);
    assert.strictEqual(plugin.data.cards[copyId].title, "Lanzamiento (copia)");

    const indexPath = plugin.boardIndexPath(board);
    assert.ok(written[indexPath].includes(BOARD_INDEX_MARKER));
    assert.ok(written[indexPath].includes("- No cards"));

    const spanishNote = { path: "Notas/Idea.md", basename: "Idea", extension: "md" };
    files[spanishNote.path] = spanishNote;
    written[spanishNote.path] = "# Idea\n\n## Detalles\nContenido en español\n";
    const linkedId = await plugin.linkExistingNoteAsCard(spanishNote, board.lists[0].id);
    assert.strictEqual(plugin.data.cards[linkedId].details, "Contenido en español");
  } finally {
    setLocale("en");
  }
}

async function testLoadPluginDataNormalizesListTemplates() {
  const plugin = createPlugin({});
  plugin.loadData = async () => ({
    listTemplates: [
      null,
      { id: "empty-tpl", name: "Empty", lists: [] },
      {
        id: "tpl-1",
        name: "  Engineering  ",
        createdAt: "2026-12-03T00:00:00.000Z",
        lists: [
          { title: "  Backlog ", color: "#ef4444", wipLimit: "4", collapsed: true, cardIds: ["c1"] },
          { title: "", color: "not-a-color", wipLimit: -2 },
        ],
      },
    ],
  });

  await plugin.loadPluginData();

  const templates = plugin.getListTemplates();
  assert.strictEqual(templates.length, 1);
  assert.strictEqual(templates[0].id, "tpl-1");
  assert.strictEqual(templates[0].name, "Engineering");
  assert.deepStrictEqual(templates[0].lists, [
    { title: "Backlog", color: "#ef4444", wipLimit: 4 },
    { title: "Untitled list", color: plugin.defaultListColor(1), wipLimit: 0 },
  ]);
}

async function testSaveRenameDeleteListTemplatesAndEmptyBoardGuard() {
  let saveCalls = 0;
  const emptyBoard = { id: "b-empty", name: "Empty", folderPath: "Empty", lists: [] };
  const sprintBoard = {
    id: "b-sprint",
    name: "Sprint Alpha",
    folderPath: "Sprint Alpha",
    lists: [
      { id: "l1", title: "Ready", color: "#f59e0b", wipLimit: 5, collapsed: true, cardIds: ["c1"] },
      { id: "l2", title: "QA", color: "#8b5cf6", wipLimit: 2, collapsed: false, cardIds: [] },
    ],
  };
  const plugin = createPlugin({ boards: [emptyBoard, sprintBoard], cards: {}, listTemplates: [] });
  plugin.saveData = async () => { saveCalls += 1; };

  assert.strictEqual(await plugin.saveBoardListTemplate("b-empty", "Blank"), null);
  assert.strictEqual(plugin.getListTemplates().length, 0);
  assert.strictEqual(saveCalls, 0);

  const saved = await plugin.saveBoardListTemplate("b-sprint", "  Sprint Flow  ");
  assert.ok(saved && saved.id);
  assert.strictEqual(saved.name, "Sprint Flow");
  assert.deepStrictEqual(saved.lists, [
    { title: "Ready", color: "#f59e0b", wipLimit: 5 },
    { title: "QA", color: "#8b5cf6", wipLimit: 2 },
  ]);
  assert.strictEqual(saveCalls, 1);

  sprintBoard.lists.push({ id: "l3", title: "Shipped", color: "#22c55e", wipLimit: 0, cardIds: [] });
  const updated = await plugin.saveBoardListTemplate("b-sprint", "sprint flow");
  assert.strictEqual(updated.id, saved.id);
  assert.strictEqual(plugin.getListTemplates().length, 1);
  assert.strictEqual(updated.lists.length, 3);
  assert.strictEqual(saveCalls, 2);

  const second = await plugin.saveBoardListTemplate("b-sprint", "Kanban Pro");
  assert.strictEqual(plugin.getListTemplates().length, 2);
  assert.strictEqual(await plugin.renameListTemplate(second.id, "Sprint Flow"), false);
  assert.strictEqual(await plugin.renameListTemplate(second.id, "  Release Pipeline "), true);
  assert.strictEqual(second.name, "Release Pipeline");

  assert.strictEqual(await plugin.deleteListTemplate("missing-id"), false);
  assert.strictEqual(await plugin.deleteListTemplate(saved.id), true);
  assert.deepStrictEqual(plugin.getListTemplates().map((item) => item.id), [second.id]);

  const prompts = [];
  plugin.promptText = (title, placeholder, initialValue, onSubmit) => {
    prompts.push({ title, placeholder, initialValue, onSubmit });
  };
  plugin.saveBoardListsAsTemplatePrompt("b-empty");
  assert.strictEqual(prompts.length, 0);

  plugin.saveBoardListsAsTemplatePrompt("b-sprint");
  assert.strictEqual(prompts.length, 1);
  assert.strictEqual(prompts[0].initialValue, "Sprint Alpha");
  await prompts[0].onSubmit("Sprint Alpha");
  assert.strictEqual(plugin.getListTemplates().length, 2);
}

async function testCreateBoardFromListTemplateAndEmptyListsOption() {
  const plugin = createPlugin({
    seedDefaultLists: true,
    boards: [],
    cards: {},
    listTemplates: [
      {
        id: "tpl-dev",
        name: "Dev Flow",
        lists: [
          { title: "Ideas", color: "#14b8a6", wipLimit: 0 },
          { title: "In Review", color: "#f59e0b", wipLimit: 3 },
          { title: "Live", color: "#22c55e", wipLimit: 0 },
        ],
      },
    ],
  });
  plugin.boardLimitReached = () => false;
  plugin.nextBoardFolder = async (name) => name;
  plugin.ensureBoardFolder = async () => {};
  plugin.openBoardInViews = () => {};

  await plugin.createBoard("Project A", { listTemplateId: "tpl-dev" });
  await plugin.createBoard("Project B", { listTemplateId: "tpl-dev" });
  await plugin.createBoard("Scratchpad", { emptyLists: true });

  const [boardA, boardB, emptyBoard] = plugin.data.boards;
  assert.deepStrictEqual(
    boardA.lists.map((l) => ({ title: l.title, color: l.color, wipLimit: l.wipLimit, cardIds: l.cardIds })),
    [
      { title: "Ideas", color: "#14b8a6", wipLimit: 0, cardIds: [] },
      { title: "In Review", color: "#f59e0b", wipLimit: 3, cardIds: [] },
      { title: "Live", color: "#22c55e", wipLimit: 0, cardIds: [] },
    ],
  );
  assert.notStrictEqual(boardA.lists[0].id, boardB.lists[0].id);
  assert.notStrictEqual(boardA.lists[1].id, boardB.lists[1].id);
  assert.strictEqual(emptyBoard.lists.length, 0);
}

async function testSaveBoardListTemplateCommandAndSettingsManagement() {
  const { KanuxSettingTab } = require("../src/settings/settings-tab");
  const prevDoc = global.document;
  const createEl = (tag) => {
    const classes = new Set();
    const listeners = {};
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      style: {},
      classList: {
        add(...names) { names.forEach((n) => classes.add(n)); },
        contains(name) { return classes.has(name); },
      },
      set className(val) {
        classes.clear();
        String(val || "").split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
      },
      get className() { return Array.from(classes).join(" "); },
      setAttribute() {},
      append(...items) { items.forEach((item) => { if (item) node.children.push(item); }); },
      addEventListener(evt, fn) {
        listeners[evt] = listeners[evt] || [];
        listeners[evt].push(fn);
      },
      click() { return Promise.all((listeners.click || []).map((fn) => fn())); },
      querySelectorAll(selector) {
        const cls = selector.startsWith(".") ? selector.slice(1) : "";
        const out = [];
        const walk = (curr) => {
          if (cls && curr.classList && curr.classList.contains(cls)) out.push(curr);
          (curr.children || []).forEach(walk);
        };
        walk(node);
        return out;
      },
    };
    return node;
  };
  global.document = { createElement: createEl };

  try {
    const commands = [];
    const promptCalls = [];
    const board = { id: "b1", name: "Core", lists: [{ id: "l1", title: "Todo", color: "#94a3b8", wipLimit: 0, cardIds: [] }] };
    const plugin = createPlugin({
      activeBoardId: "b1",
      boards: [board],
      cards: {},
      listTemplates: [
        {
          id: "tpl-1",
          name: "Engineering",
          lists: [
            { title: "Backlog", color: "#94a3b8", wipLimit: 0 },
            { title: "Doing", color: "#3b82f6", wipLimit: 2 },
          ],
        },
      ],
    });
    plugin.addCommand = (cmd) => commands.push(cmd);
    plugin.saveBoardListsAsTemplatePrompt = (boardId) => promptCalls.push(boardId);
    plugin.registerCommands();

    const saveCmd = commands.find((cmd) => cmd.id === "save-board-list-template");
    assert.ok(saveCmd);
    saveCmd.callback();
    assert.deepStrictEqual(promptCalls, ["b1"]);

    const deleted = [];
    plugin.deleteListTemplate = async (id) => { deleted.push(id); return true; };

    const tab = Object.create(KanuxSettingTab.prototype);
    tab.app = {};
    tab.plugin = plugin;
    let redisplayed = 0;
    tab.redisplayPreservingScroll = () => { redisplayed += 1; };

    const container = createEl("div");
    tab.renderListTemplatesSetting(container);

    const rows = container.querySelectorAll(".ot-settings-list-template-row");
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].querySelectorAll(".ot-settings-list-template-name")[0].textContent, "Engineering");
    assert.strictEqual(rows[0].querySelectorAll(".ot-board-template-chip").length, 2);

    const deleteBtn = rows[0].querySelectorAll(".ot-settings-list-template-delete")[0];
    assert.ok(deleteBtn);
    await deleteBtn.click();
    assert.deepStrictEqual(deleted, ["tpl-1"]);
    assert.strictEqual(redisplayed, 1);
  } finally {
    global.document = prevDoc;
  }
}

function noteFile(path) {
  const name = path.split("/").pop();
  return { path, name, basename: name.replace(/\.md$/, ""), extension: "md" };
}

// A vault held in two maps: `files` (path -> file) and `contents` (path -> text).
function useMemoryVault(plugin, files, contents) {
  const { vault } = plugin.app;
  vault.getMarkdownFiles = () => Object.values(files).filter((file) => file.extension === "md");
  vault.read = async (file) => contents[file.path] || "";
  vault.modify = async (file, text) => { contents[file.path] = text; };
  vault.create = async (path, text) => {
    contents[path] = text;
    files[path] = noteFile(path);
    return files[path];
  };
  vault.createFolder = async (path) => { files[path] = { path, children: [] }; };
  plugin.app.workspace = { getLeavesOfType: () => [] };
  plugin.normalizeCardFilePath = async () => false;
}

// Bug 3 (0.5.0): importing a folder left a plain note with empty details, and
// the next write replaced the note with the empty card template.
async function testBug3ImportedPlainNoteKeepsItsWholeBody() {
  const plainPath = "Mixta/Reunión.md";
  const body = "Primer párrafo.\n\n## Notas\nTexto bajo un encabezado propio.";
  const files = {
    Mixta: { path: "Mixta", children: [] },
    "Mixta/Tarea.md": noteFile("Mixta/Tarea.md"),
    [plainPath]: noteFile(plainPath),
  };
  const contents = {
    "Mixta/Tarea.md": "---\nkanban-card-id: card-1\nkanban-board-id: board-mix\nkanban-list-id: list-1\n---\n\n# Tarea\n\n## Details\nYa era card\n",
    [plainPath]: `---\naliases: [junta]\n---\n\n# Reunión\n\n${body}\n`,
  };
  const plugin = createPlugin({ activeBoardId: "", boards: [], cards: {} }, files);
  useMemoryVault(plugin, files, contents);

  const board = await plugin.importBoardFromFolder("Mixta");
  const card = plugin.findCardByPath(plainPath);
  assert.strictEqual(card.title, "Reunión");
  assert.strictEqual(card.details, body);

  // The note is still as the user wrote it, so opening the card reads it again.
  await plugin.hydrateCardFromFile(card);
  assert.strictEqual(card.details, body);

  // So does a sync after the user edits it in the editor.
  contents[plainPath] = contents[plainPath].replace("Primer párrafo.", "Primer párrafo, editado.");
  await plugin.syncBoardCardsFromFolder(board);
  const editedBody = body.replace("Primer párrafo.", "Primer párrafo, editado.");
  assert.strictEqual(card.details, editedBody);

  await plugin.writeCardFile(card);
  assert.ok(contents[plainPath].includes(`\n## Details\n${editedBody}\n`));
  assert.ok(contents[plainPath].includes("\naliases: [junta]\n"));
  assert.strictEqual(plugin.data.cards["card-1"].details, "Ya era card");
}

function createLinkScenario(original) {
  const list = { id: "list-1", title: "Todo", cardIds: [] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const file = noteFile("Diario/Idea.md");
  const files = { Project: { path: "Project", children: [] }, [file.path]: file };
  const contents = { [file.path]: original };
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: {} }, files);
  useMemoryVault(plugin, files, contents);
  return { plugin, list, file, contents };
}

const LINKED_NOTE = [
  "---",
  "aliases:",
  "  - idea grande",
  "tags: [idea]",
  "cssclasses: [ancho]",
  "---",
  "",
  "# Mi idea",
  "",
  "Texto antes de la sección.",
  "",
  "## Details",
  "Dentro de detalles.",
  "",
  "## Referencias",
  "- [[Otra nota]]",
  "",
].join("\n");

// Bug 4 (0.5.0): linking a note rewrote it with only its tags and its Details
// section, and undo did not give the file back.
async function testBug4LinkingANoteKeepsItsFrontmatterAndBodyAndUndoRestoresIt() {
  const { plugin, list, file, contents } = createLinkScenario(LINKED_NOTE);

  const cardId = await plugin.linkExistingNoteAsCard(file, list.id);
  const linked = contents[file.path];
  assert.ok(linked.includes(`kanban-card-id: ${cardId}\n`));
  for (const kept of [
    "\naliases:\n  - idea grande\n",
    "\ncssclasses: [ancho]\n",
    "\"idea\"",
    "Texto antes de la sección.\n\nDentro de detalles.\n\n## Referencias\n- [[Otra nota]]\n",
  ]) {
    assert.ok(linked.includes(kept), kept);
  }
  assert.strictEqual(linked.match(/^tags:/gm).length, 1);

  await plugin.undoLast();
  assert.strictEqual(contents[file.path], LINKED_NOTE);
  assert.strictEqual(plugin.data.cards[cardId], undefined);
  assert.deepStrictEqual(list.cardIds, []);
}

// Bug 4 (0.5.0): undo must not put old text over what the user wrote after linking.
async function testBug4UndoOfLinkLeavesANoteEditedAfterwards() {
  const { plugin, list, file, contents } = createLinkScenario(LINKED_NOTE);

  const cardId = await plugin.linkExistingNoteAsCard(file, list.id);
  const editedAfterLinking = `${contents[file.path]}\nEscrito después de vincular.\n`;
  contents[file.path] = editedAfterLinking;

  await plugin.undoLast();
  assert.strictEqual(contents[file.path], editedAfterLinking);
  assert.strictEqual(plugin.data.cards[cardId], undefined);
}

// Bug 4 (0.5.1): a sync, or opening the card, reads the edited note before the undo.
// That must not make the edit look like something Kanux wrote.
async function testBug4UndoOfLinkLeavesANoteEditedAndReadAgain() {
  const readers = {
    sync: (plugin) => plugin.syncBoardCardsFromFolder(plugin.data.boards[0]),
    "open card": (plugin, card) => plugin.hydrateCardFromFile(card),
  };
  for (const [reader, readEditedNote] of Object.entries(readers)) {
    const { plugin, list, file, contents } = createLinkScenario(LINKED_NOTE);

    const cardId = await plugin.linkExistingNoteAsCard(file, list.id);
    const editedAfterLinking = contents[file.path].replace("Dentro de detalles.", "Editado después de vincular.");
    contents[file.path] = editedAfterLinking;
    await readEditedNote(plugin, plugin.data.cards[cardId]);

    await plugin.undoLast();
    assert.strictEqual(contents[file.path], editedAfterLinking, reader);
    assert.strictEqual(plugin.data.cards[cardId], undefined, reader);
  }
}

// Bug 4 (0.5.1): the note changed while it was being linked, so linking left it alone
// and undo has nothing of its own to take back.
async function testBug4UndoOfLinkLeavesANoteThatChangedWhileLinking() {
  const { plugin, list, file, contents } = createLinkScenario(LINKED_NOTE);
  const editedWhileLinking = `${LINKED_NOTE}\nEscrito mientras se vinculaba.\n`;
  // The editor saves the note right after linking has read it.
  const read = plugin.app.vault.read;
  plugin.app.vault.read = async (target) => {
    plugin.app.vault.read = read;
    const text = await read(target);
    contents[file.path] = editedWhileLinking;
    return text;
  };
  plugin.queueResync = () => {};

  await plugin.linkExistingNoteAsCard(file, list.id);
  assert.strictEqual(contents[file.path], editedWhileLinking);

  await plugin.undoLast();
  assert.strictEqual(contents[file.path], editedWhileLinking);
}

function createWrittenCardScenario() {
  const list = { id: "list-1", title: "Doing", color: "#3b82f6", cardIds: ["card-0", "card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = {
    id: "card-1",
    boardId: board.id,
    listId: list.id,
    title: "Deploy",
    code: "BUG-014",
    filePath: "Project/cards/Deploy.md",
    details: "Ship it.",
    labels: [{ name: "Urgente", color: "#ef4444" }],
    assignees: [],
    dependencies: [{ cardId: "card-2", blocking: "block" }],
    checklists: [{ id: "checklist-1", title: "Pasos", color: "#3b82f6", items: [{ id: "item-1", text: "Uno", done: true }] }],
    completed: false,
    archived: false,
    startDate: "2026-12-01",
    dueDate: "2026-12-31",
  };
  const files = { Project: { path: "Project", children: [] }, "Project/cards": { path: "Project/cards", children: [] } };
  const contents = {};
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } }, files);
  useMemoryVault(plugin, files, contents);
  return { plugin, card, contents };
}

// Byte for byte what 0.5.0 writes for the card above.
const WRITTEN_CARD_NOTE = [
  "---",
  "kanban-card-id: card-1",
  "kanban-board-id: board-1",
  "kanban-list-id: list-1",
  "kanux-card-code: BUG-014",
  "position: 1",
  "tags: [\"kanux/project/doing\"]",
  "kanux-board: \"Project\"",
  "kanux-list: \"Doing\"",
  "kanux-list-color: \"#3b82f6\"",
  "labels: Urgente|#ef4444",
  "assignees: ",
  "depends-on: card-2|block",
  "completed: false",
  "archived: false",
  "start: 2026-12-01",
  "due: 2026-12-31",
  "---",
  "",
  "# Deploy",
  "",
  "## Details",
  "Ship it.",
  "",
  "## Checklist",
  "### Pasos <!--kanux-checklist-color:#3b82f6--> <!--kanux-checklist-id:checklist-1-->",
  "- [x] Uno <!--kanux-item-id:item-1-->",
  "",
].join("\n");

// Bug 4 (0.5.0) changed writeCardFile for every card: a card with no extra
// frontmatter must still be written exactly as 0.5.0 wrote it.
async function testWriteCardFileWritesANormalCardExactlyAsBefore() {
  const { plugin, card, contents } = createWrittenCardScenario();

  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], WRITTEN_CARD_NOTE);

  card.details = "Ship it twice.";
  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], WRITTEN_CARD_NOTE.replace("Ship it.", "Ship it twice."));
}

// Bug 2 (0.5.1): renaming "## Details" to "## Detalles" in the editor emptied the card,
// and opening it and saving wrote that empty description over the text.
async function testBug2CardWithDetallesHeadingKeepsItsTextWhenOpenedAndWritten() {
  const { plugin, card, contents } = createWrittenCardScenario();
  await plugin.writeCardFile(card);
  contents[card.filePath] = WRITTEN_CARD_NOTE.replace("## Details\nShip it.", "## Detalles\nEnviar el viernes.");

  await plugin.syncBoardCardsFromFolder(plugin.data.boards[0]);
  assert.strictEqual(card.details, "Enviar el viernes.");
  await plugin.hydrateCardFromFile(card);
  assert.strictEqual(card.details, "Enviar el viernes.");

  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], WRITTEN_CARD_NOTE.replace("Ship it.", "Enviar el viernes."));
}

// Bug 4 (0.5.0): frontmatter keys the user adds to a card note survive every rewrite.
async function testBug4WriteCardFileKeepsFrontmatterKeysItDoesNotWrite() {
  const { plugin, card, contents } = createWrittenCardScenario();
  const userKeys = "aliases:\n  - despliegue\ncssclasses: [ancho]\n";
  await plugin.writeCardFile(card);
  // The user adds keys in the editor and a sync reads the note.
  contents[card.filePath] = WRITTEN_CARD_NOTE.replace("---\nkanban-card-id", `---\n${userKeys}kanban-card-id`);
  plugin.diskSignatures.set(card.id, contents[card.filePath]);

  card.completed = true;
  await plugin.writeCardFile(card);
  const expected = WRITTEN_CARD_NOTE
    .replace("completed: false", "completed: true")
    .replace("due: 2026-12-31\n", `due: 2026-12-31\n${userKeys}`);
  assert.strictEqual(contents[card.filePath], expected);

  // Writing again changes nothing: no duplicated keys, no extra lines.
  card.completed = false;
  await plugin.writeCardFile(card);
  card.completed = true;
  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], expected);
}

// 0.5.1: a write held back because the note changed on disk recorded that newer text as
// seen. The resync then skipped the card as unchanged, and the next write put the old card
// over the note. moveCardToBoard writes the same card twice in a row.
async function testAHeldWriteIsNotFollowedByOneThatOverwritesTheNote() {
  const { plugin, card, contents } = createWrittenCardScenario();
  plugin.queueResync = () => {};
  await plugin.writeCardFile(card);
  const editedElsewhere = contents[card.filePath].replace("Ship it.", "Ship it on Friday.");
  contents[card.filePath] = editedElsewhere;

  card.completed = true;
  assert.strictEqual(await plugin.writeCardFile(card), undefined);
  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], editedElsewhere);

  // The resync the held write asked for reads the note, and only then a write lands.
  await plugin.syncBoardCardsFromFolder(plugin.data.boards[0]);
  assert.strictEqual(card.details, "Ship it on Friday.");
  card.completed = true;
  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], editedElsewhere.replace("completed: false", "completed: true"));
}

// The same at startup: the bulk rewrite holds back a note it has not read this session.
async function testAHeldBulkWriteIsNotFollowedByOneThatOverwritesTheNote() {
  const { plugin, card, contents } = createWrittenCardScenario();
  plugin.queueResync = () => {};
  const neverRead = WRITTEN_CARD_NOTE.replace("Ship it.", "Written on another device.");
  await plugin.app.vault.create(card.filePath, neverRead);

  await plugin.writeCardFile(card, { bulk: true });
  await plugin.writeCardFile(card);
  assert.strictEqual(contents[card.filePath], neverRead);
}

// 0.5.1: deleting a board trashed its whole folder, with the notes of cards that had gone to
// another board without them, and the confirmation counted cards whose note was not in it.
async function testDeleteBoardLeavesTheNotesOfCardsOnOtherBoards() {
  const { t } = require("../src/helpers");
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [] };
  const otherBoard = { id: "board-2", name: "Other", folderPath: "Other", lists: [{ id: "list-2", title: "Todo", cardIds: ["card-moved"] }] };
  const own = { id: "card-own", boardId: board.id, filePath: "Project/cards/Own.md" };
  const linked = { id: "card-linked", boardId: board.id, filePath: "Diario/Linked.md" };
  const moved = {
    id: "card-moved",
    boardId: otherBoard.id,
    listId: "list-2",
    filePath: "Project/cards/Moved.md",
    checklists: [{ items: [{ filePath: "Project/checklist-items/Paso.md" }] }],
  };
  const files = {};
  const add = (path, children) => {
    files[path] = children ? { path, children } : { path, extension: path.split(".").pop() };
    return files[path];
  };
  add("Project", [
    add("Project/Project.md"),
    add("Project/cards", [add("Project/cards/Own.md"), add("Project/cards/Moved.md")]),
    add("Project/checklist-items", [add("Project/checklist-items/Paso.md"), add("Project/checklist-items/Propio.md")]),
    add("Project/attachments", [add("Project/attachments/foto.png")]),
  ]);
  add("Diario/Linked.md");
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board, otherBoard], cards: { [own.id]: own, [linked.id]: linked, [moved.id]: moved } }, files);
  const trashed = [];
  plugin.app.vault.trash = async (target) => { trashed.push(target.path); };

  // One note of this board is in the folder; the linked one lives elsewhere and is not trashed.
  assert.strictEqual(
    plugin.deleteBoardWarning(board, plugin.foreignNotesInBoardFolder(board)),
    `${t("core.board.deleteWarningOne", { name: "Project" })} ${t("core.board.deleteKeepsNotes", { count: 2 })}`,
  );

  await plugin.deleteBoard(board.id);

  assert.deepStrictEqual(trashed, ["Project/Project.md", "Project/cards/Own.md", "Project/checklist-items/Propio.md", "Project/attachments"]);
  assert.deepStrictEqual(plugin.data.cards, { [moved.id]: moved });
  assert.strictEqual(moved.filePath, "Project/cards/Moved.md");
  assert.deepStrictEqual(plugin.data.boards, [otherBoard]);
}

const CARD_1_NOTE = [
  "---",
  "kanban-card-id: card-1",
  "kanban-board-id: board-1",
  "kanban-list-id: list-1",
  "---",
  "",
  "# Card",
  "",
  "## Details",
  "Original",
  "",
  "## Checklist",
  "",
  "",
].join("\n");

// A card whose note was copied to Archive/ and edited there. `usedPath` is the note the card uses.
function createCopiedNoteScenario(usedPath, extraPaths = [], boardNotePath = "Project/cards/Card.md") {
  const list = { id: "list-1", title: "Todo", cardIds: ["card-1"] };
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [list] };
  const card = { id: "card-1", boardId: board.id, listId: list.id, title: "Card", filePath: usedPath, details: "Original" };
  const files = { Project: { path: "Project", children: [] } };
  const contents = {};
  for (const path of [boardNotePath, ...extraPaths]) {
    files[path] = noteFile(path);
    contents[path] = CARD_1_NOTE;
  }
  files["Archive/Card.md"] = noteFile("Archive/Card.md");
  contents["Archive/Card.md"] = CARD_1_NOTE.replace("Original", "Edited in the copy");
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: { [card.id]: card } }, files);
  useMemoryVault(plugin, files, contents);
  // Obsidian has indexed the frontmatter, which is how a card note outside its board is found.
  plugin.app.metadataCache = { getFileCache: () => ({ frontmatter: { "kanban-card-id": "card-1", "kanban-board-id": "board-1" } }) };
  const trashed = [];
  plugin.app.vault.trash = async (file) => {
    trashed.push(file.path);
    delete files[file.path];
  };
  return { plugin, board, card, trashed };
}

// 0.5.1: at startup a copy of a card note kept elsewhere in the vault went to the trash, even
// an edited one, and until then a sync could take the copy for the card.
async function testACopyOfACardNoteElsewhereIsNeitherTrashedNorTakenForTheCard() {
  const untouched = createCopiedNoteScenario("Project/cards/Card.md");
  assert.strictEqual(await untouched.plugin.dedupeCardFilesById(), false);
  await untouched.plugin.syncBoardCardsFromFolder(untouched.board);
  assert.deepStrictEqual(untouched.trashed, []);
  assert.strictEqual(untouched.card.filePath, "Project/cards/Card.md");
  assert.strictEqual(untouched.card.details, "Original");

  // A sync had taken the copy for the card: the card goes back to its note, the copy stays.
  const takenOver = createCopiedNoteScenario("Archive/Card.md");
  await takenOver.plugin.dedupeCardFilesById();
  assert.deepStrictEqual(takenOver.trashed, []);
  assert.strictEqual(takenOver.card.filePath, "Project/cards/Card.md");

  // Same, with the board's note outside cards/: being in the board folder alone must win it.
  const takenOverOutsideCards = createCopiedNoteScenario("Archive/Card.md", [], "Project/Card.md");
  await takenOverOutsideCards.plugin.dedupeCardFilesById();
  assert.deepStrictEqual(takenOverOutsideCards.trashed, []);
  assert.strictEqual(takenOverOutsideCards.card.filePath, "Project/Card.md");

  // What a sync leaves inside the board folder is still collapsed into one note.
  const syncLeftover = createCopiedNoteScenario("Project/cards/Card.md", ["Project/Card.md"]);
  assert.strictEqual(await syncLeftover.plugin.dedupeCardFilesById(), true);
  assert.deepStrictEqual(syncLeftover.trashed, ["Project/Card.md"]);
}

// 0.5.1: linking a copy of a card note took the id of the card it was copied from, so that
// card lost its note and showed in two lists.
async function testLinkingACopyOfACardNoteGivesItItsOwnId() {
  const { plugin, list, file, contents } = createLinkScenario(CARD_1_NOTE);
  const original = { id: "card-1", boardId: "board-1", listId: "list-0", title: "Card", filePath: "Project/cards/Card.md" };
  const originalList = { id: "list-0", title: "Doing", cardIds: [original.id] };
  plugin.data.boards[0].lists.push(originalList);
  plugin.data.cards[original.id] = original;

  const cardId = await plugin.linkExistingNoteAsCard(file, list.id);

  assert.notStrictEqual(cardId, original.id);
  assert.strictEqual(plugin.data.cards[original.id], original);
  assert.deepStrictEqual(originalList.cardIds, [original.id]);
  assert.deepStrictEqual(list.cardIds, [cardId]);
  assert.ok(contents[file.path].includes(`kanban-card-id: ${cardId}\n`));

  await plugin.undoLast();
  assert.strictEqual(contents[file.path], CARD_1_NOTE);
  assert.strictEqual(plugin.data.cards[original.id], original);
  assert.deepStrictEqual(originalList.cardIds, [original.id]);
}

// 0.5.1: an index written before boards had an id takes the id in its card notes, so a copy of
// such a board folder came in as a second board with the id of the first. So did, at startup,
// a copy of any board folder.
async function testACopiedBoardFolderIsNeverASecondBoardWithTheSameId() {
  const { BOARD_INDEX_MARKER } = require("../src/helpers");
  const board = { id: "board-1", name: "Project", folderPath: "Project", lists: [{ id: "list-1", title: "Todo", cardIds: [] }] };
  const files = { Project: { path: "Project", children: [] } };
  const contents = {};
  const addCopy = (folder, index) => {
    files[folder] = { path: folder, children: [] };
    for (const [path, text] of [[`${folder}/${folder}.md`, index], [`${folder}/cards/Card.md`, CARD_1_NOTE]]) {
      files[path] = noteFile(path);
      contents[path] = text;
    }
  };
  addCopy("CopiaVieja", `# Project Board\n\n${BOARD_INDEX_MARKER}\n\n## Todo\n- [[CopiaVieja/cards/Card]]\n`);
  addCopy("CopiaNueva", `---\nkanux-board: true\nkanux-board-id: board-1\n---\n\n# Project\n\n${BOARD_INDEX_MARKER}\n`);
  const plugin = createPlugin({ activeBoardId: board.id, boards: [board], cards: {} }, files);
  useMemoryVault(plugin, files, contents);

  assert.strictEqual(await plugin.importBoardFromFolder("CopiaVieja"), null);
  assert.strictEqual(await plugin.restoreBoardsFromIndexFiles(), false);
  assert.deepStrictEqual(plugin.data.boards, [board]);
}

async function run() {
  await testMoveCardIsRefusedByATotalBlock();
  await testBlockedCardStillReordersInsideItsList();
  await testUndoIgnoresTheDependencyGate();
  await testRenameBoardMovesFolderAndUpdatesPaths();
  await testRenameBoardRollsBackWhenFolderMoveFails();
  await testDeleteBoardTrashesFolderAndCleansState();
  await testDeletingATemplateTrashesOnlyItsNote();
  await testTemplateNumberingStampsTheCardAndAdvances();
  await testAFailedCardDoesNotBurnANumber();
  await testAnUnnumberedTemplateHandsOutNoCode();
  await testRestartingNumberingRewindsTheCounter();
  testAppearanceHoldsOneCodeLookPerBoard();
  await testAppearanceNormalizesAndPreservesLabelOptions();
  await testAnEmptyKeyCannotEraseACodeOrADependency();
  await testARealValueInTheNoteStillWins();
  testRefreshViewsHonorsTemporaryViewGuard();
  await testMembersMergeSyncAndPicturesWithoutSyncDeck();
  await testMovingCardNoteUpdatesPathAndPreservesCustomFolder();
  await testMovingCardNoteToVaultRootPreservesRootLocation();
  testMovingFolderUpdatesRelocatedCardsAndChecklistNotes();
  testMovingBoardFolderUpdatesBoardAndContainedCardsOnly();
  testDeletingRelocatedCardRemovesItFromBoard();
  await testRelocateMissingCardFilesAdoptsOfflineMovedCard();
  await testSyncBoardImportsRelocatedCardWithoutBoardHijack();
  await testRestoreBoardsRelocatesOfflineMovedBoardFolder();
  await testDefaultBoardsFolderPlacesNewBoardsAndPreservesRenamedParent();
  await testArchiveCardAndArchiveCompletedInList();
  await testDuplicateCardCopiesFieldsWithoutSharedChecklistFilesOrCode();
  await testMoveCardToBoardMovesOrKeepsNote();
  await testLinkExistingNoteAsCardPreservesBodyAndPath();
  await testToggleListCollapsedAndWipLimit();
  await testSyncCardsFromFolderReturnsChangedBooleanAndSkipsUnchangedCards();
  await testGetAndDeleteArchivedCardsInBoard();
  await testTeamModeTogglePersistsAndPreservesAssignments();
  await testCreateBoardCustomParentFolderOverride();
  await testImportBoardFromFolderCases();
  await testLanguageNormalizationAndLiveSwitchUpdatesChrome();
  await testCoreOperationsLocalizeWhileKeepingCanonicalDiskFormat();
  await testLoadPluginDataNormalizesListTemplates();
  await testSaveRenameDeleteListTemplatesAndEmptyBoardGuard();
  await testCreateBoardFromListTemplateAndEmptyListsOption();
  await testSaveBoardListTemplateCommandAndSettingsManagement();
  await testBug3ImportedPlainNoteKeepsItsWholeBody();
  await testBug4LinkingANoteKeepsItsFrontmatterAndBodyAndUndoRestoresIt();
  await testBug4UndoOfLinkLeavesANoteEditedAfterwards();
  await testBug4UndoOfLinkLeavesANoteEditedAndReadAgain();
  await testBug4UndoOfLinkLeavesANoteThatChangedWhileLinking();
  await testWriteCardFileWritesANormalCardExactlyAsBefore();
  await testBug2CardWithDetallesHeadingKeepsItsTextWhenOpenedAndWritten();
  await testBug4WriteCardFileKeepsFrontmatterKeysItDoesNotWrite();
  await testAHeldWriteIsNotFollowedByOneThatOverwritesTheNote();
  await testAHeldBulkWriteIsNotFollowedByOneThatOverwritesTheNote();
  await testDeleteBoardLeavesTheNotesOfCardsOnOtherBoards();
  await testACopyOfACardNoteElsewhereIsNeitherTrashedNorTakenForTheCard();
  await testLinkingACopyOfACardNoteGivesItItsOwnId();
  await testACopiedBoardFolderIsNeverASecondBoardWithTheSameId();
  console.log("plugin tests passed");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
