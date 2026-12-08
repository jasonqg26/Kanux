const { Notice } = require("obsidian");

// Card note persistence: folder/path bookkeeping, frontmatter/tag assembly,
// the optimistic-concurrency card writer, and the checklist item notes.
const {
  assigneesToFrontmatter,
  cardFileBaseName,
  checklistsToMarkdown,
  cleanColor,
  cleanCardCode,
  cleanDate,
  extraFrontmatterLines,
  kanuxListTag,
  labelsToFrontmatter,
  parseCardMarkdown,
  serializeDependencies,
  t,
  textLine,
} = require("../helpers");

function parentFolder(filePath) {
  const clean = String(filePath || "").replace(/^\/+|\/+$/g, "");
  const slashIndex = clean.lastIndexOf("/");
  return slashIndex === -1 ? "" : clean.slice(0, slashIndex);
}

const cardFileMethods = {
  normalizeBoardsFolder(value) {
    return String(value || "")
      .replace(/\\/g, "/")
      .split("/")
      .map((part) => part.trim())
      .filter((part) => part && part !== "." && part !== "..")
      .join("/");
  },

  getDefaultBoardsFolder() {
    return this.normalizeBoardsFolder(this.data && this.data.defaultBoardsFolder);
  },

  async setDefaultBoardsFolder(value) {
    const next = this.normalizeBoardsFolder(value);
    if (!this.data) this.data = {};
    if (next === this.getDefaultBoardsFolder()) return false;
    this.data.defaultBoardsFolder = next;
    await this.saveData(this.data);
    return true;
  },

  async ensureBoardFolder(board) {
    if (!board) return;
    if (!board.folderPath) board.folderPath = await this.nextBoardFolder(board.name);
    await this.ensureFolderExists(board.folderPath);
  },

  async ensureFolderExists(folderPath) {
    const clean = String(folderPath || "").replace(/^\/+|\/+$/g, "");
    if (!clean) return;
    let current = "";
    for (const part of clean.split("/")) {
      if (!part) continue;
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        await this.app.vault.createFolder(current).catch(() => {});
      }
    }
  },

  resolveCardFolder(currentPath, board, options = {}) {
    if (!currentPath) {
      return board && board.folderPath ? `${board.folderPath}/cards` : "";
    }
    const currentDir = parentFolder(currentPath);
    if (options.migrateLegacyRoot && board && board.folderPath && currentDir === board.folderPath) {
      return `${board.folderPath}/cards`;
    }
    return currentDir;
  },

  async nextBoardFolder(name, currentPath, parentFolderOverride) {
    const base = cardFileBaseName(name || "Task Board");
    const parent = currentPath
      ? parentFolder(currentPath)
      : (parentFolderOverride !== undefined
        ? this.normalizeBoardsFolder(parentFolderOverride)
        : this.getDefaultBoardsFolder());
    const buildPath = (suffix = "") => (parent ? `${parent}/${base}${suffix}` : `${base}${suffix}`);
    let path = buildPath();
    let index = 2;
    while (path !== currentPath && this.app.vault.getAbstractFileByPath(path)) {
      path = buildPath(` ${index}`);
      index += 1;
    }
    return path;
  },

  /**
   * Finds a unique path for a card note, keeping its current folder unless
   * migrating a legacy root card or creating a brand-new note.
   */
  async nextCardPath(title, currentPath, board = null, options = {}) {
    const targetBoard = board || this.findBoardForCard(Object.values(this.data.cards).find((card) => card.filePath === currentPath)) || this.getBoard();
    if (!targetBoard) return `${cardFileBaseName(title)}.md`;

    if (!currentPath) await this.ensureBoardFolder(targetBoard);
    const targetDir = this.resolveCardFolder(currentPath, targetBoard, options);
    if (targetDir) await this.ensureFolderExists(targetDir);

    const base = cardFileBaseName(title);
    const buildPath = (suffix = "") => (targetDir ? `${targetDir}/${base}${suffix}.md` : `${base}${suffix}.md`);
    let path = buildPath();
    let index = 2;
    while (path !== currentPath && this.app.vault.getAbstractFileByPath(path)) {
      path = buildPath(` ${index}`);
      index += 1;
    }
    return path;
  },

  async normalizeCardFilePaths(options = {}) {
    let changed = false;
    for (const card of Object.values(this.data.cards)) {
      if (await this.normalizeCardFilePath(card, options)) changed = true;
    }
    return changed;
  },

  async normalizeCardFilePath(card, options = {}) {
    if (!card || !card.title || !card.filePath) return false;

    const file = this.app.vault.getAbstractFileByPath(card.filePath);
    if (!file || file.extension !== "md") return false;

    const board = this.findBoardForCard(card);

    // If a DIFFERENT file already sits at this card's plain target and carries THIS
    // card's id, it's the same card that arrived as a create+delete from a sync
    // (which has no rename concept). Adopt it and trash our copy — never bump to
    // "<title> 2.md", which would mint a permanent cross-device duplicate.
    const targetDir = this.resolveCardFolder(card.filePath, board, options);
    const desired = targetDir
      ? `${targetDir}/${cardFileBaseName(card.title)}.md`
      : `${cardFileBaseName(card.title)}.md`;
    if (desired !== card.filePath) {
      const occupant = this.app.vault.getAbstractFileByPath(desired);
      if (occupant && occupant.path !== card.filePath && occupant.extension === "md") {
        let occId = "";
        try { occId = parseCardMarkdown(await this.app.vault.read(occupant)).id || ""; } catch (error) { occId = ""; }
        if (occId && occId === card.id) {
          await this.app.vault.trash(file, false); // recoverable
          card.filePath = desired;
          return true;
        }
      }
    }

    const nextPath = await this.nextCardPath(card.title, card.filePath, board, options);
    if (nextPath === card.filePath) return false;

    // renameFile, not vault.rename: Obsidian rewrites every wikilink that points
    // at this note, including the Card: backlink in its own checklist notes.
    await this.app.fileManager.renameFile(file, nextPath);
    card.filePath = nextPath;
    return true;
  },

  async renameCardFile(card, title) {
    const nextPath = await this.nextCardPath(title, card.filePath, this.findBoardForCard(card));
    if (nextPath === card.filePath) return;

    const file = this.app.vault.getAbstractFileByPath(card.filePath);
    if (file && file.extension === "md") {
      await this.app.fileManager.renameFile(file, nextPath);
    }
    card.filePath = nextPath;
  },

  cardWikiLink(card) {
    if (!card || !card.filePath) return "";

    const target = card.filePath.replace(/\.md$/i, "");
    const alias = textLine(card.title || target.split("/").pop()).replace(/[|[\]]/g, " ");
    return `[[${target}|${alias}]]`;
  },

  frontmatterText(value) {
    return JSON.stringify(textLine(value));
  },

  kanuxTag(board, list) {
    if (!board || !list) return "";
    return kanuxListTag(board.name, list.title);
  },

  extractTags(markdown) {
    const frontmatter = String(markdown || "").match(/^---\n([\s\S]*?)\n---/);
    if (!frontmatter) return [];

    const lines = frontmatter[1].split(/\r?\n/);
    const tags = [];
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(/^tags:\s*(.*)$/);
      if (!match) continue;

      const value = match[1].trim();
      if (value.startsWith("[") && value.endsWith("]")) {
        value.slice(1, -1).split(",").forEach((part) => tags.push(part.trim().replace(/^["'#]+|["']+$/g, "")));
        break;
      }
      if (value) {
        value.split(/[,\s]+/).forEach((part) => tags.push(part.trim().replace(/^#/, "")));
        break;
      }
      for (let itemIndex = index + 1; itemIndex < lines.length; itemIndex += 1) {
        const item = lines[itemIndex].match(/^\s*-\s*(.+)$/);
        if (!item) break;
        tags.push(item[1].trim().replace(/^["'#]+|["']+$/g, ""));
      }
      break;
    }

    return tags.filter(Boolean);
  },

  async cardTags(card, taskTag, existingMarkdown) {
    if (existingMarkdown === undefined) existingMarkdown = await this.readCardFileText(card);
    const existing = this.extractTags(existingMarkdown);
    const tags = existing.filter((tag) => !tag.startsWith("kanux/"));
    if (taskTag) tags.push(taskTag);
    return Array.from(new Set(tags));
  },

  async readCardFileText(card) {
    const file = this.app.vault.getAbstractFileByPath(card.filePath);
    return file && file.extension === "md" ? this.app.vault.read(file) : "";
  },

  tagFrontmatter(tags) {
    if (!tags.length) return "tags: []";
    return `tags: [${tags.map((tag) => JSON.stringify(tag)).join(", ")}]`;
  },

  async writeCardsForList(list) {
    for (const cardId of list.cardIds) {
      const card = this.data.cards[cardId];
      if (card) await this.writeCardFile(card);
    }
  },

  // Rewrite the .md of every card in a list so their `position` frontmatter
  // matches the list's current order. `writtenCardId` is a card the caller has
  // just written itself: a second write would land even if the first was held
  // back because the note changed on disk.
  async writeListCardFiles(list, writtenCardId) {
    for (const id of list.cardIds) {
      const c = this.data.cards[id];
      if (c && id !== writtenCardId) await this.writeCardFile(c);
    }
  },

  async writeBoardCardFiles(board) {
    const cards = Object.values(this.data.cards).filter((card) => card.boardId === board.id);
    for (const card of cards) await this.writeCardFile(card);
  },

  async writeAllCardFiles() {
    for (const card of Object.values(this.data.cards)) {
      await this.writeCardFile(card, { bulk: true });
    }
  },

  /**
   * Writes the card note used by both Obsidian and Kanux.
   *
   * Frontmatter stores board metadata. The Details and Checklist sections stay
   * as normal Markdown so users can edit card content directly in the vault.
   *
   * Returns the text it wrote, or nothing when it left the note as it was.
   */
  async writeCardFile(card, options = {}) {
    const board = this.findBoardForCard(card);
    if (board) card.boardId = board.id;
    await this.ensureBoardFolder(board);
    const list = this.findList(card.listId, board);
    const existingMarkdown = await this.readCardFileText(card);
    const tags = await this.cardTags(card, this.kanuxTag(board, list), existingMarkdown);
    // Position within the list, from the live cardIds order. This is the ONLY
    // place card order is persisted to a synced file (data.json order does not
    // sync), so the other device can restore the same order.
    const position = list ? list.cardIds.indexOf(card.id) : -1;

    const markdown = [
      "---",
      `kanban-card-id: ${card.id}`,
      `kanban-board-id: ${card.boardId || ""}`,
      `kanban-list-id: ${card.listId || ""}`,
      `kanux-card-code: ${cleanCardCode(card.code)}`,
      `position: ${position >= 0 ? position : 0}`,
      this.tagFrontmatter(tags),
      `kanux-board: ${this.frontmatterText(board && board.name)}`,
      `kanux-list: ${this.frontmatterText(list && list.title)}`,
      `kanux-list-color: ${this.frontmatterText(cleanColor(list && list.color))}`,
      `labels: ${labelsToFrontmatter(card.labels)}`,
      `assignees: ${assigneesToFrontmatter(card.assignees)}`,
      `depends-on: ${serializeDependencies(card.dependencies)}`,
      `completed: ${card.completed ? "true" : "false"}`,
      `archived: ${card.archived ? "true" : "false"}`,
      `start: ${cleanDate(card.startDate)}`,
      `due: ${cleanDate(card.dueDate)}`,
      ...extraFrontmatterLines(existingMarkdown),
      "---",
      "",
      `# ${textLine(card.title)}`,
      "",
      "## Details",
      card.details || "",
      "",
      "## Checklist",
      checklistsToMarkdown(card.checklists),
      "",
    ].join("\n");

    const file = this.app.vault.getAbstractFileByPath(card.filePath);
    if (!file || file.extension !== "md") {
      await this.ensureFolderExists(parentFolder(card.filePath));
      await this.app.vault.create(card.filePath, markdown);
      this.diskSignatures.set(card.id, markdown);
      return markdown;
    }

    let current = null;
    try { current = await this.app.vault.read(file); } catch (error) { current = null; }

    // Already byte-identical: don't touch the file. Avoids a pointless mtime bump
    // that would make the sync push a needless copy.
    if (current === markdown) return;

    // The file changed on disk since we last read it — e.g. a sync just delivered
    // a newer note from another device (checklist assignees, labels, details…).
    // NEVER overwrite it with our possibly-stale in-memory card.
    const seen = this.diskSignatures.get(card.id);
    const changedUnderUs = current !== null && seen !== undefined && current !== seen;
    // A bulk rewrite must not blind-overwrite a file we never read this session:
    // we have no baseline, so we can't tell our memory from a fresh delivery.
    // (A user-initiated write still lands — dropping it would lose their edit.)
    const unknownDisk = options.bulk && current !== null && seen === undefined;

    if (changedUnderUs || unknownDisk) {
      // No note text equals this: the resync cannot skip the card as unchanged, and every
      // later write is held back too until the note has been read again.
      this.diskSignatures.set(card.id, null);
      this.pendingResync = true;
      // Don't let a user's edit vanish silently; the resync below repaints the
      // board with what's actually on disk.
      if (!options.bulk && changedUnderUs) {
        new Notice(t("core.cardFile.changedElsewhere"));
      }
      this.queueResync();
      return;
    }

    await this.app.vault.modify(file, markdown);
    this.diskSignatures.set(card.id, markdown);
    return markdown;
  },

  resolveChecklistItemFile(card, item) {
    const filePath = textLine(item && item.filePath);
    if (!filePath) return null;
    let file = this.app.vault.getAbstractFileByPath(filePath);
    if (!file && this.app.metadataCache && this.app.metadataCache.getFirstLinkpathDest) {
      try {
        file = this.app.metadataCache.getFirstLinkpathDest(filePath.replace(/\.md$/i, ""), (card && card.filePath) || "");
      } catch (error) {
        file = null;
      }
    }
    return file && file.extension === "md" ? file : null;
  },

  async ensureChecklistItemFile(card, item) {
    const existing = this.resolveChecklistItemFile(card, item);
    if (existing) return existing;

    const board = this.findBoardForCard(card);
    if (!board) throw new Error("no board available for checklist item note");
    await this.ensureBoardFolder(board);
    const folder = this.checklistItemsFolder(board);
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder).catch(() => {});
    }

    const base = cardFileBaseName((item && item.text) || "Checklist item");
    let path = `${folder}/${base}.md`;
    let index = 2;
    while (this.app.vault.getAbstractFileByPath(path)) {
      path = `${folder}/${base} ${index}.md`;
      index += 1;
    }

    const markdown = [
      "---",
      "kanux-checklist-item: true",
      `kanux-card-id: ${card.id}`,
      "---",
      "",
      `# ${textLine(item && item.text) || "Checklist item"}`,
      "",
      `Card: ${this.cardWikiLink(card)}`,
      "",
    ].join("\n");
    return this.app.vault.create(path, markdown);
  },

  async openChecklistItemFile(filePath) {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!file || file.extension !== "md") return;
    await this.app.workspace.getLeaf(false).openFile(file);
  },

  async deleteChecklistItemFile(card, item) {
    const file = this.resolveChecklistItemFile(card, item);
    if (!file) return;
    await this.app.vault.trash(file, true);
  },

  async deleteChecklistItemFiles(card, items) {
    for (const item of Array.isArray(items) ? items : []) {
      if (item && item.filePath) await this.deleteChecklistItemFile(card, item);
    }
  },
};

module.exports = { cardFileMethods };
