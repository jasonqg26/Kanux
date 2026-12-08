const { Notice } = require("obsidian");
const { LIST_COLORS, VIEW_TYPE, cleanColor, cleanWipLimit, t, textLine, uid } = require("../helpers");

// Board and list operations: lookups plus the user-facing create/rename/
// delete/move flows for boards and lists.
const { CreateBoardModal, TextPromptModal, VaultFolderSuggestModal, confirmAction } = require("../modals");

function isInside(folderPath, path) {
  return !!path && path.startsWith(`${folderPath}/`);
}

const boardOpsMethods = {
  getBoard() {
    return this.findBoard(this.data.activeBoardId) || this.data.boards[0] || null;
  },

  findBoard(boardId) {
    return this.data.boards.find((board) => board.id === boardId) || null;
  },

  boardIdForList(listId) {
    const board = this.data.boards.find((item) => item.lists.some((list) => list.id === listId));
    return board ? board.id : "";
  },

  findBoardForCard(card) {
    if (!card) return this.getBoard();
    return this.findBoard(card.boardId) || this.findBoard(this.boardIdForList(card.listId)) || this.getBoard();
  },

  findList(listId, board = this.getBoard()) {
    if (!listId) return null;
    const boards = board ? [board] : this.data.boards;
    for (const item of boards) {
      const list = item.lists.find((candidate) => candidate.id === listId);
      if (list) return list;
    }
    return null;
  },

  findListByCard(cardId, board = this.getBoard()) {
    if (!cardId || !board) return null;
    return board.lists.find((list) => list.cardIds.includes(cardId)) || null;
  },

  defaultListColor(index) {
    return LIST_COLORS[index % LIST_COLORS.length];
  },

  promptText(title, placeholder, initialValue, onSubmit) {
    new TextPromptModal(this.app, title, placeholder, initialValue, onSubmit).open();
  },

  createBoardPrompt() {
    if (this.boardLimitReached(true)) return;
    new CreateBoardModal(this.app, this, async ({ name, parentFolder, listTemplateId, emptyLists }) => {
      await this.createBoard(name, { parentFolder, listTemplateId, emptyLists });
    }).open();
  },

  getListTemplates() {
    return Array.isArray(this.data && this.data.listTemplates) ? this.data.listTemplates : [];
  },

  async saveBoardListTemplate(boardId, name) {
    const board = this.findBoard(boardId);
    if (!board || !Array.isArray(board.lists) || !board.lists.length) {
      new Notice(t("core.listTemplate.emptyBoard"));
      return null;
    }
    const cleanName = textLine(name);
    if (!cleanName) return null;

    const lists = board.lists.map((list, index) => ({
      title: textLine(list && list.title) || t("core.untitledList"),
      color: cleanColor(list && list.color) || this.defaultListColor(index),
      wipLimit: cleanWipLimit(list && list.wipLimit),
    }));
    this.data.listTemplates = this.getListTemplates();
    const existing = this.data.listTemplates.find((item) => item.name.toLowerCase() === cleanName.toLowerCase());
    if (existing) {
      existing.name = cleanName;
      existing.lists = lists;
      existing.createdAt = new Date().toISOString();
      await this.saveData(this.data);
      return existing;
    }
    const template = {
      id: uid("list-template"),
      name: cleanName,
      lists,
      createdAt: new Date().toISOString(),
    };
    this.data.listTemplates.push(template);
    await this.saveData(this.data);
    return template;
  },

  saveBoardListsAsTemplatePrompt(boardId) {
    const board = this.findBoard(boardId);
    if (!board) return;
    if (!Array.isArray(board.lists) || !board.lists.length) {
      new Notice(t("core.listTemplate.emptyBoard"));
      return;
    }
    this.promptText(t("core.listTemplate.saveTitle"), t("core.listTemplate.namePlaceholder"), board.name, async (name) => {
      const existing = this.getListTemplates().find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        const confirmed = await confirmAction(
          this.app,
          t("core.listTemplate.replaceTitle"),
          t("core.listTemplate.replaceMessage", { name: existing.name, count: board.lists.length }),
          { confirmText: t("core.listTemplate.replaceConfirm"), confirmIcon: "check", danger: false, warning: "" },
        );
        if (!confirmed) return;
      }
      const saved = await this.saveBoardListTemplate(board.id, name);
      if (saved) new Notice(t("core.listTemplate.savedNotice", { name: saved.name }));
    });
  },

  async renameListTemplate(templateId, name) {
    const cleanName = textLine(name);
    const templates = this.getListTemplates();
    const target = templates.find((item) => item.id === templateId);
    if (!target || !cleanName) return false;
    const duplicate = templates.some((item) => item.id !== templateId && item.name.toLowerCase() === cleanName.toLowerCase());
    if (duplicate) {
      new Notice(t("core.listTemplate.duplicateName", { name: cleanName }));
      return false;
    }
    target.name = cleanName;
    await this.saveData(this.data);
    return true;
  },

  async deleteListTemplate(templateId) {
    const before = this.getListTemplates().length;
    this.data.listTemplates = this.getListTemplates().filter((item) => item.id !== templateId);
    if (this.data.listTemplates.length === before) return false;
    await this.saveData(this.data);
    return true;
  },

  async createBoard(name, options = {}) {
    // Safety net: never exceed the free board limit even via a non-prompt caller.
    if (this.boardLimitReached(true)) return null;
    const parentOverride = options && options.parentFolder !== undefined ? options.parentFolder : undefined;
    const board = {
      id: uid("board"),
      name,
      folderPath: await this.nextBoardFolder(name, undefined, parentOverride),
      lists: [],
    };

    const selectedTemplate = options && options.listTemplateId
      ? this.getListTemplates().find((item) => item.id === options.listTemplateId)
      : null;
    if (selectedTemplate) {
      selectedTemplate.lists.forEach((item, index) => {
        board.lists.push({
          id: uid("list"),
          title: textLine(item && item.title) || t("core.untitledList"),
          color: cleanColor(item && item.color) || this.defaultListColor(index),
          wipLimit: cleanWipLimit(item && item.wipLimit),
          cardIds: [],
        });
      });
    } else if (!(options && options.emptyLists) && this.data.seedDefaultLists !== false) {
      // Most people run a To do / Doing / Done flow, so seed those three lists by
      // default (grey / blue / green via defaultListColor). Opt out in settings.
      [t("core.defaultList.todo"), t("core.defaultList.doing"), t("core.defaultList.done")].forEach((title, index) => {
        board.lists.push({ id: uid("list"), title, color: this.defaultListColor(index), cardIds: [] });
      });
    }

    this.data.boards.push(board);
    this.data.activeBoardId = board.id;
    await this.ensureBoardFolder(board);
    await this.savePluginData();
    this.openBoardInViews();
  },

  openBoardInViews() {
    this.app.workspace.getLeavesOfType(VIEW_TYPE).forEach((leaf) => {
      if (leaf.view) leaf.view.showingBoardHome = false;
    });
    this.refreshViews();
  },

  importBoardPrompt() {
    if (this.boardLimitReached(true)) return;
    new VaultFolderSuggestModal(
      this.app,
      async (folderPath) => {
        await this.importBoardFromFolder(folderPath);
      },
      t("core.board.importPickerPlaceholder"),
      { includeRoot: false },
    ).open();
  },

  async importBoardFromFolder(rawFolderPath) {
    const folderPath = this.normalizeBoardsFolder(rawFolderPath);
    if (!folderPath) {
      new Notice(t("core.board.selectSpecificFolder"));
      return null;
    }

    const folder = this.app.vault.getAbstractFileByPath(folderPath);
    if (!folder || !Array.isArray(folder.children)) {
      new Notice(t("core.board.folderNotFound"));
      return null;
    }

    const already = this.data.boards.find((board) => board.folderPath === folderPath);
    if (already) {
      this.data.activeBoardId = already.id;
      await this.syncBoardCardsFromFolder(already);
      await this.savePluginData();
      this.openBoardInViews();
      new Notice(t("core.board.alreadyOpened", { name: already.name }));
      return already;
    }

    if (this.boardLimitReached(true)) return null;

    const indexEntry = await this.findBoardIndexInFolder(folderPath);
    const detected = indexEntry
      ? await this.buildBoardFromIndexMarkdown(folderPath, indexEntry.markdown)
      : await this.buildBoardFromCardNotesInFolder(folderPath);

    if (!detected || (indexEntry && !detected.explicitIndex && !detected.restoredCards && !detected.hasMetaLists)) {
      new Notice(t("core.board.noBoardFound"));
      return null;
    }

    const { board, parsedBoardId } = detected;
    // An old index has no id of its own and takes the one in its card notes: look that one up too.
    const existingById = this.findBoard(parsedBoardId) || this.findBoard(board.id);
    if (existingById) {
      if (existingById.folderPath && !this.app.vault.getAbstractFileByPath(existingById.folderPath)) {
        const previousFolder = existingById.folderPath;
        existingById.folderPath = folderPath;
        this.replaceBoardFolderPaths(existingById.id, previousFolder, folderPath);
        this.data.activeBoardId = existingById.id;
        await this.syncBoardCardsFromFolder(existingById);
        await this.savePluginData();
        this.openBoardInViews();
        new Notice(t("core.board.locationUpdated", { name: existingById.name }));
        return existingById;
      }
      new Notice(t("core.board.alreadyImported", { name: existingById.name, folder: existingById.folderPath }));
      return null;
    }

    this.data.boards.push(board);
    this.data.activeBoardId = board.id;
    await this.syncBoardCardsFromFolder(board);
    await this.savePluginData();
    this.openBoardInViews();
    new Notice(t("core.board.imported", { name: board.name }));
    return board;
  },

  async setActiveBoard(boardId) {
    if (!this.findBoard(boardId)) return;
    this.data.activeBoardId = boardId;
    await this.syncCardsFromFolder(this.getBoard());
    await this.savePluginData();
    this.refreshViews();
  },

  renameBoard(boardId) {
    const board = this.findBoard(boardId);
    if (!board) return;

    this.promptText(t("core.board.renameTitle"), t("core.board.namePlaceholder"), board.name, async (name) => {
      await this.renameBoardTo(board, name);
    });
  },

  async renameBoardTo(board, name) {
    const previousName = board.name;
    const previousFolder = board.folderPath;
    const nextFolder = await this.nextBoardFolder(name, previousFolder);
    const folder = this.app.vault.getAbstractFileByPath(previousFolder);

    board.name = name;
    board.folderPath = nextFolder;
    this.replaceBoardFolderPaths(board.id, previousFolder, nextFolder);

    try {
      if (nextFolder !== previousFolder) {
        if (!folder) throw new Error("Board folder not found");
        await this.app.vault.rename(folder, nextFolder);
      }
    } catch (error) {
      board.name = previousName;
      board.folderPath = previousFolder;
      this.replaceBoardFolderPaths(board.id, nextFolder, previousFolder);
      throw error;
    }

    await this.writeBoardCardFiles(board);
    await this.savePluginData();
    this.refreshViews();
  },

  replaceBoardFolderPaths(boardId, previousFolder, nextFolder) {
    if (!previousFolder || previousFolder === nextFolder) return;
    Object.values(this.data.cards).forEach((card) => {
      if (card.boardId !== boardId) return;
      card.filePath = this.replaceFolderPrefix(card.filePath, previousFolder, nextFolder);
      (card.checklists || []).forEach((checklist) => {
        (checklist.items || []).forEach((item) => {
          item.filePath = this.replaceFolderPrefix(item.filePath, previousFolder, nextFolder);
        });
      });
    });
  },

  replaceFolderPrefix(filePath, previousFolder, nextFolder) {
    if (!filePath || !filePath.startsWith(`${previousFolder}/`)) return filePath;
    return `${nextFolder}/${filePath.slice(previousFolder.length + 1)}`;
  },

  // Notes in the board's folder that belong to cards of other boards: the note of a card moved
  // to another board without it, and the checklist notes every moved card leaves behind.
  foreignNotesInBoardFolder(board) {
    return Object.values(this.data.cards)
      .filter((card) => card.boardId !== board.id)
      .flatMap((card) => [
        card.filePath,
        ...(card.checklists || []).flatMap((checklist) => (checklist.items || []).map((item) => item.filePath)),
      ])
      .filter((path) => isInside(board.folderPath, path) && this.app.vault.getAbstractFileByPath(path));
  },

  // Counts the card notes that really go to the trash, and says which notes stay.
  deleteBoardWarning(board, keptNotes) {
    const count = Object.values(this.data.cards)
      .filter((card) => card.boardId === board.id && isInside(board.folderPath, card.filePath)).length;
    const warning = t(count === 1 ? "core.board.deleteWarningOne" : "core.board.deleteWarningMany", { name: board.name, count });
    return keptNotes.length ? `${warning} ${t("core.board.deleteKeepsNotes", { count: keptNotes.length })}` : warning;
  },

  // Trashes what a folder holds except `keptPaths`, which keeps the folders they are in.
  async trashFolderExcept(folder, keptPaths) {
    for (const child of [...folder.children]) {
      if (keptPaths.includes(child.path)) continue;
      if (keptPaths.some((path) => isInside(child.path, path))) await this.trashFolderExcept(child, keptPaths);
      else await this.app.vault.trash(child, true);
    }
  },

  async deleteBoard(boardId) {
    const board = this.findBoard(boardId);
    if (!board) return;

    const cards = Object.values(this.data.cards).filter((card) => card.boardId === board.id);
    const keptNotes = this.foreignNotesInBoardFolder(board);
    if (!await confirmAction(this.app, t("core.board.deleteTitle"), this.deleteBoardWarning(board, keptNotes))) return;

    const folder = this.app.vault.getAbstractFileByPath(board.folderPath);
    if (folder && keptNotes.length) await this.trashFolderExcept(folder, keptNotes);
    else if (folder) await this.app.vault.trash(folder, true);

    this.pruneBoardsMatching((item) => item.id === board.id);
    cards.forEach((card) => this.diskSignatures.delete(card.id));
    this.indexSignatures.delete(board.id);
    if (this.data.viewModes) delete this.data.viewModes[board.id];
    if (this.data.tableConfigs) delete this.data.tableConfigs[board.id];
    await this.savePluginData();
    this.refreshViews();
  },

  addList() {
    if (!this.getBoard()) {
      this.createBoardPrompt();
      return;
    }

    this.promptText(t("core.list.addTitle"), t("core.list.namePlaceholder"), "", async (title) => {
      const board = this.getBoard();
      board.lists.push({ id: uid("list"), title, color: this.defaultListColor(board.lists.length), cardIds: [] });
      await this.savePluginData();
      this.refreshViews();
    });
  },

  renameList(listId) {
    const list = this.findList(listId);
    if (!list) return;

    this.promptText(t("core.list.renameTitle"), t("core.list.namePlaceholder"), list.title, async (title) => {
      list.title = title;
      await this.writeCardsForList(list);
      await this.savePluginData();
      this.refreshViews();
    });
  },

  async cycleListColor(listId) {
    const list = this.findList(listId);
    if (!list) return;

    const current = LIST_COLORS.indexOf(cleanColor(list.color));
    await this.setListColor(listId, LIST_COLORS[(current + 1) % LIST_COLORS.length]);
  },

  async setListColor(listId, color) {
    const list = this.findList(listId);
    const clean = cleanColor(color);
    if (!list || !clean) return;

    list.color = clean;
    await this.writeCardsForList(list);
    await this.savePluginData();
    this.refreshViews();
  },

  async deleteList(listId) {
    const board = this.getBoard();
    const list = this.findList(listId);
    if (!board || !list) return;

    const message = list.cardIds.length
      ? t("core.list.deleteWithCards", { title: list.title, count: list.cardIds.length })
      : t("core.list.deleteEmpty", { title: list.title });
    if (!await confirmAction(this.app, t("core.list.deleteTitle"), message)) return;

    for (const cardId of list.cardIds) {
      await this.deleteCard(cardId, false);
    }
    board.lists = board.lists.filter((item) => item.id !== listId);
    // Tombstone the deletion so it syncs (via the index) and the list never
    // resurrects from another device that still has it.
    board.deletedListIds = Array.isArray(board.deletedListIds) ? board.deletedListIds : [];
    if (!board.deletedListIds.includes(listId)) board.deletedListIds = [...board.deletedListIds, listId].slice(-200);
    await this.savePluginData();
    this.refreshViews();
  },

  async moveList(listId, targetListId, afterTarget = false) {
    if (!listId || listId === targetListId) return;

    const board = this.getBoard();
    if (!board) return;
    const fromIndex = board.lists.findIndex((list) => list.id === listId);
    if (fromIndex === -1) return;

    const [list] = board.lists.splice(fromIndex, 1);
    const targetIndex = board.lists.findIndex((item) => item.id === targetListId);
    if (targetIndex === -1) {
      board.lists.push(list);
    } else {
      board.lists.splice(targetIndex + (afterTarget ? 1 : 0), 0, list);
    }

    await this.savePluginData();
    this.refreshViews();
  },

  async toggleListCollapsed(listId) {
    const list = this.findList(listId);
    if (!list) return false;
    list.collapsed = !list.collapsed;
    // Per-device layout preference: persist only to data.json without churning synced index files.
    await this.saveData(this.data);
    this.refreshViews();
    return list.collapsed;
  },

  async setListWipLimit(listId, limit) {
    const list = this.findList(listId);
    if (!list) return false;
    const next = cleanWipLimit(limit);
    if (cleanWipLimit(list.wipLimit) === next) return false;
    list.wipLimit = next;
    await this.savePluginData();
    this.refreshViews();
    return true;
  },
};

module.exports = { boardOpsMethods };
