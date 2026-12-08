const assert = require("assert");
const Module = require("module");

const originalLoad = Module._load;
class ObsidianBase {
  constructor(app) {
    this.app = app;
  }
  setPlaceholder(value) {
    this.placeholder = value;
  }
}

Module._load = function load(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      FuzzySuggestModal: ObsidianBase,
      MarkdownRenderer: { render() {} },
      Menu: ObsidianBase,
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

const {
  ArchivedCardsModal,
  BoardAppearanceModal,
  CardModal,
  CardTemplateModal,
  CreateBoardModal,
  MoveCardToBoardModal,
  QuickAddCardModal,
  VaultFolderSuggestModal,
  openMemberPickerPopover,
  closeMemberPickerPopover,
  detailsMdToHtml,
  autoformatCommandForPrefix,
  inlineAutoformatMatch,
  splitDetailSegments,
} = require("../src/modals");
const { detailsHtmlToMd } = require("../src/modals/details-markdown");
const { mountBlockDetailsEditor } = require("../src/modals/details-block-editor");
const { buildChecklistsField } = require("../src/modals/card-checklist-field");
const { createEmbeddedMarkdownEditor } = require("../src/editor/embedded-editor");

/**
 * The Customize preview strip is painted by the board view's own painters. An
 * image background routes through a second helper on that mixin, so the strip
 * has to be painted with the whole mixin in hand, not a bare object that only
 * holds the plugin.
 */
function testAppearancePreviewPaintsImageBackground() {
  const properties = {};
  const root = {
    style: {
      setProperty(name, value) { properties[name] = value; },
      removeProperty(name) { delete properties[name]; },
    },
    classList: { toggle() {} },
    querySelectorAll() { return []; },
  };
  const modal = Object.create(BoardAppearanceModal.prototype);
  modal.codeStyleGroup = null;
  modal.plugin = { getAppearanceBackgroundResource: (background) => `app://vault/${background.imagePath}` };
  const appearance = {
    density: "normal",
    fontScale: 1,
    colorScheme: "theme",
    surfaceScheme: "theme",
    motion: { enabled: true },
    cards: { useTheme: true, background: "#25262a", hoverBackground: "#30343b", verticalGap: 8, borderRadius: 8, titleSize: 14, shadow: "medium" },
    lists: { useTheme: true, background: "#161719", columnGap: 12, topBorderWidth: 3, borderRadius: 8, showColorDot: true },
    codes: { style: "outline", color: "", placement: "inline" },
    labels: { displayMode: "compact", placement: "top", maxVisible: 3 },
    background: { type: "image", imagePath: "bg.png", imageSource: "vault", imageFit: "cover", overlayOpacity: 0.2 },
  };

  assert.doesNotThrow(() => modal.paintPreview(appearance, root));
  assert.ok(properties["background-image"].includes("url(\"app://vault/bg.png\")"));
  // A theme-coloured card hovers in a theme colour, never in the stored hex.
  assert.ok(properties["--ot-card-hover-background"].startsWith("color-mix("));
}

function testAppearancePreviewAppliesLabelDisplayMode() {
  const classes = new Set();
  const root = {
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      toggle(cls, force) {
        if (force) classes.add(cls);
        else classes.delete(cls);
      },
    },
    querySelectorAll(selector) {
      if (selector.includes("ot-card-code")) return [];
      if (selector.includes("data-has-preview-labels")) {
        return [{ querySelector() { return null; }, append() {}, prepend() {} }];
      }
      return [];
    },
  };
  const modal = Object.create(BoardAppearanceModal.prototype);
  modal.codeStyleGroup = null;
  modal.plugin = null;
  modal.syncPreviewLabels = function() {};

  for (const mode of ["compact", "hover", "card-hover", "expanded"]) {
    classes.clear();
    const appearance = {
      density: "normal",
      fontScale: 1,
      colorScheme: "theme",
      surfaceScheme: "theme",
      motion: { enabled: true },
      cards: { useTheme: true, background: "", hoverBackground: "", verticalGap: 8, borderRadius: 8, titleSize: 14, shadow: "none" },
      lists: { useTheme: true, background: "", columnGap: 12, topBorderWidth: 3, borderRadius: 8, showColorDot: true },
      codes: { style: "outline", color: "", placement: "inline" },
      labels: { displayMode: mode, placement: "top", maxVisible: 3 },
      background: { type: "none" },
    };
    modal.paintPreview(appearance, root);
    if (mode === "compact") assert.ok(classes.has("is-compact-labels"));
    if (mode === "hover") assert.ok(classes.has("is-hover-labels"));
    if (mode === "card-hover") assert.ok(classes.has("is-card-hover-labels"));
    if (mode === "expanded") {
      assert.strictEqual(classes.has("is-compact-labels"), false);
      assert.strictEqual(classes.has("is-hover-labels"), false);
      assert.strictEqual(classes.has("is-card-hover-labels"), false);
    }
  }
}

/** An empty description opens read-only; the Edit button is what opens the editor. */
function testEmptyDescriptionOpensEditorOnlyOnRequest() {
  const prevDoc = global.document;
  global.document = makePopoverMockDom();
  try {
    const modal = Object.create(CardModal.prototype);
    modal.localDetails = "";
    modal.detailsDraft = "";
    modal.readOnly = false;
    modal.editingDetails = false;
    let renders = 0;
    modal.render = () => { renders += 1; };

    assert.strictEqual(modal.shouldEditDetails(), false);
    const field = modal.renderDetailsField();
    assert.strictEqual(modal.editingDetails, false);
    assert.strictEqual(field.querySelectorAll(".ot-empty-text").length, 1);
    const editButton = field.querySelectorAll(".ot-details-edit-button")[0];
    assert.ok(editButton);

    editButton.click();
    assert.strictEqual(modal.editingDetails, true);
    assert.strictEqual(renders, 1);
    assert.strictEqual(modal.shouldEditDetails(), true);
    modal.readOnly = true;
    assert.strictEqual(modal.shouldEditDetails(), false);
  } finally {
    global.document = prevDoc;
  }
}

function testChecklistNoteDraftLifecycle() {
  const modal = Object.create(CardModal.prototype);
  modal.checklistNoteDrafts = new Map();
  modal.editingChecklistNotes = new Set();

  modal.beginChecklistNoteEdit("Checklist item.md");
  modal.updateChecklistNoteDraft("Checklist item.md", "Unsaved **change**");
  assert.strictEqual(modal.checklistNoteDrafts.get("Checklist item.md"), "Unsaved **change**");
  assert.strictEqual(modal.editingChecklistNotes.has("Checklist item.md"), true);

  modal.finishChecklistNoteEdit("Checklist item.md");
  assert.strictEqual(modal.checklistNoteDrafts.has("Checklist item.md"), false);
  assert.strictEqual(modal.editingChecklistNotes.has("Checklist item.md"), false);
}

function testDescriptionMarkdownFormatting() {
  const html = detailsMdToHtml([
    "### Plan",
    "",
    "1. First",
    "2. **Second**",
    "",
    "> Review <unsafe>",
  ].join("\n"));

  assert.ok(html.includes("<h3>Plan</h3>"));
  assert.ok(html.includes("<ol><li>First</li><li><strong>Second</strong></li></ol>"));
  assert.ok(html.includes("&lt;unsafe&gt;"));
  assert.ok(!html.includes("<unsafe>"));

  const windowsLineEndings = detailsMdToHtml("### Windows\r\n\r\n- First\r\n- Second");
  assert.strictEqual(windowsLineEndings, "<h3>Windows</h3><ul><li>First</li><li>Second</li></ul>");

  assert.strictEqual(detailsMdToHtml("Keep ~~dropped~~ text"), "<p>Keep <s>dropped</s> text</p>");
}

function testDescriptionAutoformatTriggers() {
  assert.strictEqual(autoformatCommandForPrefix("-").command, "insertUnorderedList");
  assert.strictEqual(autoformatCommandForPrefix("*").command, "insertUnorderedList");
  assert.strictEqual(autoformatCommandForPrefix("1.").command, "insertOrderedList");
  assert.strictEqual(autoformatCommandForPrefix("1)").command, "insertOrderedList");
  assert.deepStrictEqual(autoformatCommandForPrefix(">"), { command: "formatBlock", value: "blockquote" });
  assert.deepStrictEqual(autoformatCommandForPrefix("##"), { command: "formatBlock", value: "h2" });
  assert.strictEqual(autoformatCommandForPrefix("2."), null);
  assert.strictEqual(autoformatCommandForPrefix("mid-line -"), null);
  assert.strictEqual(autoformatCommandForPrefix(""), null);
}

function testInlineAutoformatMatching() {
  assert.deepStrictEqual(inlineAutoformatMatch("Note **bold**"), { tag: "strong", span: "**bold**", content: "bold" });
  assert.deepStrictEqual(inlineAutoformatMatch("Note *italic*"), { tag: "em", span: "*italic*", content: "italic" });
  assert.deepStrictEqual(inlineAutoformatMatch("Note ~~gone~~"), { tag: "s", span: "~~gone~~", content: "gone" });
  assert.deepStrictEqual(inlineAutoformatMatch("Note `code`"), { tag: "code", span: "`code`", content: "code" });

  assert.strictEqual(inlineAutoformatMatch("Unfinished **bold"), null);
  assert.strictEqual(inlineAutoformatMatch("Half-closed **bold*"), null);
  assert.strictEqual(inlineAutoformatMatch("Empty ****"), null);
  assert.strictEqual(inlineAutoformatMatch("Whitespace-only ** **"), null);
  assert.strictEqual(inlineAutoformatMatch(""), null);
}

function testEmbeddedEditorFallsBackWithoutInternalApi() {
  assert.strictEqual(createEmbeddedMarkdownEditor({ embedRegistry: undefined }, null, {}), null);
  // After the internal API is found missing, it stays disabled for the session.
  assert.strictEqual(createEmbeddedMarkdownEditor({}, null, {}), null);
}

function testDescriptionImageSegmentation() {
  const segments = splitDetailSegments([
    "Before",
    "![[attachments/image.png|320]]",
    "[ordinary link](note.md)",
    "![Remote](https://example.com/photo.jpg)",
  ].join("\n\n"));

  assert.deepStrictEqual(segments.filter((segment) => segment.type === "img").map((segment) => segment.target), [
    "attachments/image.png",
    "https://example.com/photo.jpg",
  ]);
  assert.ok(segments.some((segment) => segment.type === "md" && segment.text.includes("[ordinary link](note.md)")));
}

/** Builds, from the HTML detailsMdToHtml writes, the few DOM members detailsHtmlToMd reads. */
function parseDetailsHtml(html) {
  const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
  const element = (tagName, attributes) => {
    const node = {
      nodeType: 1,
      tagName,
      childNodes: [],
      dataset: {},
      classList: { contains: (name) => String(attributes.class || "").split(" ").includes(name) },
      get children() { return node.childNodes.filter((child) => child.nodeType === 1); },
      getAttribute: (name) => (name in attributes ? attributes[name] : null),
      // The serializer only ever asks for ":scope > li".
      querySelectorAll: () => node.children.filter((child) => child.tagName === "LI"),
    };
    Object.keys(attributes).filter((name) => name.startsWith("data-")).forEach((name) => {
      node.dataset[name.slice(5).replace(/-(\w)/g, (match, letter) => letter.toUpperCase())] = attributes[name];
    });
    return node;
  };
  const root = element("DIV", {});
  const open = [root];
  for (const [, closing, tag, attributeText, text] of html.matchAll(/<(\/?)(\w+)([^>]*)>|([^<]+)/g)) {
    const parent = open[open.length - 1];
    if (text !== undefined) {
      parent.childNodes.push({ nodeType: 3, textContent: decode(text) });
    } else if (closing) {
      open.pop();
    } else {
      const attributes = {};
      for (const [, name, value] of attributeText.matchAll(/([\w-]+)="([^"]*)"/g)) attributes[name] = decode(value);
      const child = element(tag.toUpperCase(), attributes);
      parent.childNodes.push(child);
      if (!/^(BR|HR)$/.test(child.tagName)) open.push(child);
    }
  }
  return root;
}

const roundTripDetails = (markdown) => detailsHtmlToMd(parseDetailsHtml(detailsMdToHtml(markdown)));

/** A `*`, `_`, `~~` or backtick inside a wikilink, link or URL is part of it, never formatting. */
function testDescriptionRoundTripKeepsLinksIntact() {
  [
    "See [[Mi_nota_2]], [[a*b]] and https://x.com/a_b_c",
    "[[a`b]] then `code`, [[a~~b~~|alias *x*]] and **bold [[c*d]]**",
    "[label](https://x.com/a*b*c~~d~~) and https://x.com/a*b*c",
  ].forEach((markdown) => assert.strictEqual(roundTripDetails(markdown), markdown));
  assert.strictEqual(detailsMdToHtml("https://x.com/a*b*c"), "<p>https://x.com/a*b*c</p>");
}

/** Nested items keep their indent, and an ordered list keeps the number it starts at. */
function testDescriptionRoundTripKeepsListNestingAndNumbering() {
  [
    "3. Third\n4. Fourth\n\t1. Nested\n\t2. Nested again\n\t\t- Deeper\n5. Fifth",
    "- Top\n  - Two-space child\n- Back",
  ].forEach((markdown) => assert.strictEqual(roundTripDetails(markdown), markdown));
}

/** A blank line inside a quote or a callout stays in it. */
function testDescriptionRoundTripKeepsBlankQuoteLines() {
  [
    "> Quote\n>\n> After the blank line",
    "> [!note] Title\n> Body\n>\n> More",
  ].forEach((markdown) => assert.strictEqual(roundTripDetails(markdown), markdown));
}

async function testExplicitSaveReportsFailureWithoutPoisoningQueue() {
  const modal = Object.create(CardModal.prototype);
  modal.saveTimer = null;
  modal.readOnly = false;
  modal.card = { id: "card-1" };
  modal.localGlobalLabels = [];
  modal.cardPatch = () => ({ details: "Draft" });
  modal.savePromise = Promise.resolve();
  modal.plugin = { updateCard: async () => { throw new Error("save failed"); } };

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(() => modal.saveNow({ propagateError: true }), /save failed/);
    await modal.savePromise;
  } finally {
    console.error = originalConsoleError;
  }

  let saved = false;
  modal.plugin.updateCard = async () => { saved = true; };
  await modal.saveNow({ propagateError: true });
  assert.strictEqual(saved, true);
}

async function testDescriptionSaveRollsBackAfterFailure() {
  const modal = Object.create(CardModal.prototype);
  modal.localDetails = "Saved description";
  modal.detailsDraft = "Unsaved description";
  modal.editingDetails = true;
  modal.saveNow = async () => { throw new Error("save failed"); };

  await assert.rejects(() => modal.persistDetailsDraft("Unsaved description"), /save failed/);
  assert.strictEqual(modal.localDetails, "Saved description");
  assert.strictEqual(modal.detailsDraft, "Unsaved description");
  assert.strictEqual(modal.editingDetails, true);

  modal.saveNow = async () => {};
  await modal.persistDetailsDraft("Saved on retry");
  assert.strictEqual(modal.localDetails, "Saved on retry");
  assert.strictEqual(modal.detailsDraft, "");
  assert.strictEqual(modal.editingDetails, false);
}

async function testAutoSaveKeepsTheEditingSessionOpen() {
  const modal = Object.create(CardModal.prototype);
  modal.localDetails = "Original";
  modal.detailsDraft = "Original and more";
  modal.editingDetails = true;
  const written = [];
  modal.saveNow = async () => { written.push(modal.localDetails); };

  await modal.autoSaveDetails("  Original and more  ");

  // The text lands, but the session it was typed in carries on: the draft, the
  // editor and the caret all stay where the writer left them.
  assert.deepStrictEqual(written, ["Original and more"]);
  assert.strictEqual(modal.localDetails, "Original and more");
  assert.strictEqual(modal.editingDetails, true);
  assert.strictEqual(modal.detailsDraft, "Original and more");

  await modal.persistDetailsDraft("Original and more");
  assert.strictEqual(modal.editingDetails, false);
  assert.strictEqual(modal.detailsDraft, "");
}

/**
 * Autosave fires on every typing pause. If each one took an undo snapshot, a
 * paragraph would push every real board action off the 50-deep stack, so only
 * the first save of a session records one.
 */
async function testAutoSaveRecordsOneUndoPerEditingSession() {
  const modal = Object.create(CardModal.prototype);
  modal.localDetails = "";
  modal.detailsDraft = "";
  modal.editingDetails = true;
  modal.detailsUndoRecorded = false;
  const snapshots = [];
  modal.saveNow = async (options) => { snapshots.push(options.recordUndo); };

  await modal.autoSaveDetails("One");
  await modal.autoSaveDetails("One two");
  await modal.autoSaveDetails("One two three");
  assert.deepStrictEqual(snapshots, [true, false, false]);

  // The closing save belongs to the session it closes, so it does not snapshot
  // either; only the edit that comes after does. Undo therefore steps back one
  // description at a time rather than one keystroke at a time.
  await modal.persistDetailsDraft("One two three");
  assert.strictEqual(modal.detailsUndoRecorded, false);
  await modal.autoSaveDetails("A second session");
  assert.deepStrictEqual(snapshots, [true, false, false, false, true]);
}

/** Opening an archived card draws its restore banner; 0.5.0 threw here and left the modal blank. */
function testArchivedCardBannerOffersRestore() {
  const prevDoc = global.document;
  global.document = makePopoverMockDom();
  try {
    const modal = Object.create(CardModal.prototype);
    modal.readOnly = false;
    const banner = modal.buildArchivedBanner();
    assert.strictEqual(banner.querySelectorAll(".ot-text-button").length, 1);
  } finally {
    global.document = prevDoc;
  }
}

// Every vault and plugin call below resolves at once, so one macrotask drains onClose.
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A loaded, editable card modal; `events` records saves, note writes and the lock release in order. */
function makeClosingCardModal(notes = {}) {
  const events = [];
  const trashed = [];
  const modal = Object.create(CardModal.prototype);
  Object.assign(modal, {
    cardId: "card-1",
    card: { id: "card-1" },
    lockBoardId: "board-1",
    readOnly: false,
    saveTimer: null,
    savePromise: Promise.resolve(),
    localDetails: "",
    detailsDraft: "",
    editingDetails: false,
    detailsUndoRecorded: false,
    localGlobalLabels: [],
    checklistNoteDrafts: new Map(),
    editingChecklistNotes: new Set(),
    pendingDetailAttachments: new Set(),
    contentEl: { replaceChildren() {} },
    destroyEmbeddedEditors() {},
    closeSideSheet() {},
    cardPatch() { return { details: this.localDetails }; },
  });
  modal.plugin = {
    async updateCard(cardId, patch, labels, options) { events.push(["save", patch.details, options.recordUndo]); },
    async releaseCardLock() { events.push(["release"]); },
  };
  modal.app = {
    vault: {
      getAbstractFileByPath(path) { return { path, extension: "md" }; },
      async read(file) { return notes[file.path]; },
      async modify(file, text) {
        notes[file.path] = text;
        events.push(["note", file.path]);
      },
      async trash(file) { trashed.push(file.path); },
    },
  };
  return { modal, events, trashed, notes };
}

/**
 * Closing can beat the 900 ms description autosave (the mobile back button
 * does), so the typed draft is written on the way out.
 */
async function testClosingWritesTheDescriptionDraft() {
  const typed = makeClosingCardModal();
  Object.assign(typed.modal, {
    localDetails: "Saved",
    editingDetails: true,
    detailsDraft: "Saved and typed",
    detailsUndoRecorded: true,
  });
  typed.modal.onClose();
  await settle();
  assert.deepStrictEqual(typed.events, [["save", "Saved and typed", false], ["release"]]);

  // A title edit still queued at close keeps the undo snapshot it would have taken.
  const prevWindow = global.window;
  global.window = { clearTimeout() {} };
  try {
    const renamed = makeClosingCardModal();
    renamed.modal.saveTimer = 1;
    renamed.modal.detailsUndoRecorded = true;
    renamed.modal.onClose();
    await settle();
    assert.deepStrictEqual(renamed.events, [["save", "", true], ["release"]]);
  } finally {
    global.window = prevWindow;
  }
}

/**
 * A checklist note's unwritten draft is saved on close. One the autosave
 * already wrote is not written again, so a newer copy on disk survives.
 */
async function testClosingWritesOnlyUnsavedChecklistNotes() {
  const { modal, notes } = makeClosingCardModal({
    "Typed.md": "Before\n",
    "Autosaved.md": "Before\n",
    "Opened.md": "Edited on another device\n",
  });
  modal.beginChecklistNoteEdit("Opened.md");
  modal.beginChecklistNoteEdit("Typed.md");
  modal.updateChecklistNoteDraft("Typed.md", "Typed before closing");
  modal.beginChecklistNoteEdit("Autosaved.md");
  modal.updateChecklistNoteDraft("Autosaved.md", "Autosaved");
  await modal.persistChecklistNote("Autosaved.md", "Autosaved");
  notes["Autosaved.md"] = "Edited on another device\n";

  modal.onClose();
  await settle();
  assert.strictEqual(notes["Typed.md"], "Typed before closing\n");
  assert.strictEqual(notes["Autosaved.md"], "Edited on another device\n");
  assert.strictEqual(notes["Opened.md"], "Edited on another device\n");
}

/** Pasted images are kept or trashed against the description as closing saved it. */
async function testClosingKeepsOnlyImagesTheSavedDescriptionUses() {
  const { modal, trashed } = makeClosingCardModal();
  Object.assign(modal, {
    localDetails: "Notes",
    editingDetails: true,
    detailsDraft: "Notes\n\n![[Board/attachments/kept.png]]",
    pendingDetailAttachments: new Set(["Board/attachments/kept.png", "Board/attachments/dropped.png"]),
  });
  modal.onClose();
  await settle();
  assert.deepStrictEqual(trashed, ["Board/attachments/dropped.png"]);
  assert.strictEqual(modal.pendingDetailAttachments.size, 0);
}

/** The lock is held until every save has landed, and released even when one fails. */
async function testClosingReleasesTheLockAfterSaving() {
  const inFlight = makeClosingCardModal();
  let finishSave;
  inFlight.modal.savePromise = new Promise((resolve) => { finishSave = resolve; })
    .then(() => inFlight.events.push(["save"]));
  inFlight.modal.onClose();
  await settle();
  assert.deepStrictEqual(inFlight.events, []);
  finishSave();
  await settle();
  assert.deepStrictEqual(inFlight.events, [["save"], ["release"]]);

  const failing = makeClosingCardModal();
  Object.assign(failing.modal, { editingDetails: true, detailsDraft: "Typed" });
  failing.modal.plugin.updateCard = async () => { throw new Error("disk full"); };
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    failing.modal.onClose();
    await settle();
  } finally {
    console.error = originalConsoleError;
  }
  assert.deepStrictEqual(failing.events, [["release"]]);
}

/**
 * Deleting a pasted image's line must not trash the file mid-edit, or undo
 * brings back a broken embed. Closing, or losing the lock, decides against
 * the saved description.
 */
async function testDroppedImagesWaitForCloseOrLockLoss() {
  const { modal, trashed } = makeClosingCardModal();
  modal.editingDetails = true;
  modal.pendingDetailAttachments = new Set(["Board/attachments/pasted.png"]);
  await modal.autoSaveDetails("Text after deleting the image line");
  assert.deepStrictEqual(trashed, []);
  modal.detailsDraft = "Text\n\n![[Board/attachments/pasted.png]]";
  modal.onClose();
  await settle();
  assert.deepStrictEqual(trashed, []);

  const lockLost = makeClosingCardModal();
  lockLost.modal.render = () => {};
  lockLost.modal.localDetails = "![[Board/attachments/autosaved.png]]";
  lockLost.modal.pendingDetailAttachments = new Set(["Board/attachments/autosaved.png", "Board/attachments/unsaved.png"]);
  lockLost.modal.enterReadOnly({ name: "Ana" });
  await settle();
  assert.deepStrictEqual(lockLost.trashed, ["Board/attachments/unsaved.png"]);
}

/** Runs `body` with the mock DOM and the browser globals the modals touch while they render. */
async function withMockDom(body) {
  const previous = { document: global.document, Option: global.Option, requestAnimationFrame: global.requestAnimationFrame };
  global.document = makePopoverMockDom();
  global.Option = class { constructor(text, value) { Object.assign(this, { text, value }); } };
  global.requestAnimationFrame = () => 0;
  try {
    await body();
  } finally {
    Object.assign(global, previous);
  }
}

/** Mounts the block editor on the mock DOM; `drafts` records every markdown it syncs. */
function mountMockBlockEditor(markdown, modal) {
  const drafts = [];
  const finished = [];
  const node = (tag) => document.createElement(tag);
  const field = node("div");
  mountBlockDetailsEditor({
    modal,
    field,
    header: node("div"),
    heading: node("h3"),
    editor: node("textarea"),
    imageInput: node("input"),
    state: {
      noteMode: false,
      fieldTitle: "Description",
      placeholder: "",
      makeTool: () => node("button"),
      makeTextTool: () => node("button"),
      getDraft: () => markdown,
      applyDraft: (draft) => drafts.push(draft),
      flushOnBlur() {},
      buildEditorActions: () => node("div"),
      finishEditing: async () => { finished.push(true); },
    },
  });
  const frame = field.children[1];
  return { frame, blocksHost: frame.children[1], drafts, finished };
}

const mockEditorModal = (discarded = []) => ({
  card: { id: "card-1" },
  readOnly: false,
  plugin: { resolveCardImage: () => null },
  discardPendingDetailAttachment: async (path) => { discarded.push(path); },
});

/** Escape, Mod+S and Mod+Enter end editing in the editor alone: the card modal must not close too. */
async function testBlockEditorShortcutsStopAtTheEditor() {
  await withMockDom(() => {
    const { frame, finished } = mountMockBlockEditor("Text", mockEditorModal());
    [{ key: "Escape" }, { key: "s", ctrlKey: true }, { key: "Enter", metaKey: true }].forEach((keys) => {
      let stopped = false;
      frame.dispatch("keydown", { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...keys, stopPropagation() { stopped = true; } });
      assert.ok(stopped, `${keys.key} reached the card modal`);
    });
    assert.strictEqual(finished.length, 3);
  });
}

/** The trash chip only removes the block; closing the card decides on the file, so undo can bring it back. */
async function testBlockEditorImageRemovalKeepsTheFile() {
  await withMockDom(() => {
    const discarded = [];
    const { blocksHost, drafts } = mountMockBlockEditor("Text\n\n![[Board/attachments/pasted.png]]", mockEditorModal(discarded));
    blocksHost.querySelector(".ot-block-image-remove").click();
    assert.strictEqual(drafts[drafts.length - 1], "Text");
    assert.deepStrictEqual(discarded, []);
  });
}

/** Renders a picker modal into the mock DOM and counts its close() calls. */
function openMockPicker(modal) {
  const contentEl = document.createElement("div");
  contentEl.empty = () => contentEl.replaceChildren();
  contentEl.createEl = (tag, { text }) => {
    const el = document.createElement(tag);
    el.textContent = text;
    contentEl.append(el);
    return el;
  };
  modal.contentEl = contentEl;
  modal.closed = 0;
  modal.close = () => { modal.closed += 1; };
  modal.onOpen();
  return contentEl;
}

/** A second Move or Add while the first still runs is ignored, and Enter that commits IME text does not add. */
async function testListPickersSubmitOnce() {
  await withMockDom(async () => {
    const board = { id: "board-1", name: "Board", lists: [{ id: "list-1", title: "To do" }] };
    const moves = [];
    const created = [];
    let finishMove;
    const plugin = {
      data: { boards: [board], cards: { "card-1": { id: "card-1", title: "Card" } } },
      findBoardForCard: () => board,
      findBoard: () => board,
      getBoard: () => board,
      moveCardToBoard(...args) {
        moves.push(args);
        return new Promise((resolve) => { finishMove = resolve; });
      },
      async createCard(listId, title) { created.push([listId, title]); },
    };

    const move = new MoveCardToBoardModal({}, plugin, "card-1");
    const moveButton = openMockPicker(move).querySelector(".mod-cta");
    moveButton.click();
    moveButton.click();
    finishMove(true);
    await settle();
    assert.strictEqual(moves.length, 1);
    assert.strictEqual(move.closed, 1);

    const quickAdd = new QuickAddCardModal({}, plugin);
    const quickAddEl = openMockPicker(quickAdd);
    quickAddEl.querySelectorAll(".ot-picker-modal-select")[1].value = "list-1";
    const titleInput = quickAddEl.querySelector(".ot-picker-modal-input");
    titleInput.value = "New card";
    titleInput.dispatch("keydown", { key: "Enter", isComposing: true });
    assert.deepStrictEqual(created, []);
    titleInput.dispatch("keydown", { key: "Enter", isComposing: false });
    titleInput.dispatch("keydown", { key: "Enter", isComposing: false });
    await settle();
    assert.deepStrictEqual(created, [["list-1", "New card"]]);
    assert.strictEqual(quickAdd.closed, 1);
  });
}

/** An archived card's code chip is drawn in its own board's look, which is looked up by board id. */
async function testArchivedRowsLookUpTheBoardAppearanceById() {
  await withMockDom(() => {
    const looked = [];
    const modal = Object.create(ArchivedCardsModal.prototype);
    modal.plugin = {
      getBoardAppearance(boardId) {
        looked.push(boardId);
        return { codes: { style: "outline", color: "", placement: "inline" } };
      },
    };
    modal.buildRow({ id: "board-1", name: "Board" }, { id: "card-1", code: "KX-1", title: "Card" }, { title: "Done" });
    assert.deepStrictEqual(looked, ["board-1"]);
  });
}

function makePopoverMockDom() {
  const createNode = (tagName) => {
    const classes = new Set();
    const listeners = {};
    const node = {
      tagName: String(tagName || "div").toUpperCase(),
      children: [],
      textContent: "",
      value: "",
      type: "",
      placeholder: "",
      dataset: {},
      attributes: {},
      style: { properties: {}, setProperty(k, v) { this.properties[k] = v; } },
      classList: {
        add(...names) { names.forEach((n) => classes.add(n)); },
        remove(...names) { names.forEach((n) => classes.delete(n)); },
        toggle(name, force) {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name);
            else classes.add(name);
            return classes.has(name);
          }
          if (force) classes.add(name);
          else classes.delete(name);
          return force;
        },
        contains(name) { return classes.has(name); },
      },
      set className(val) {
        classes.clear();
        String(val || "").split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
      },
      get className() { return Array.from(classes).join(" "); },
      append(...items) { items.forEach((item) => { if (item) node.children.push(item); }); },
      prepend(...items) { items.slice().reverse().forEach((item) => { if (item) node.children.unshift(item); }); },
      replaceChildren(...items) { node.children = items.filter(Boolean); },
      setAttribute(k, v) { node.attributes[k] = v; },
      addEventListener(eventName, fn) {
        listeners[eventName] = listeners[eventName] || [];
        listeners[eventName].push(fn);
      },
      dispatch(eventName, event = {}) {
        (listeners[eventName] || []).forEach((fn) => fn(Object.assign({ preventDefault() {}, stopPropagation() {} }, event)));
      },
      click() { node.dispatch("click"); },
      focus() {},
      remove() {
        const idx = body.children.indexOf(node);
        if (idx >= 0) body.children.splice(idx, 1);
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some((child) => child && typeof child.contains === "function" && child.contains(target));
      },
      getBoundingClientRect() { return { top: 40, bottom: 60, left: 20, right: 120, width: 100, height: 120 }; },
      querySelector(selector) {
        return node.querySelectorAll(selector)[0] || null;
      },
      querySelectorAll(selector) {
        const out = [];
        const cls = selector.startsWith(".") ? selector.slice(1) : "";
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
  const body = createNode("body");
  return {
    body,
    createElement: createNode,
    addEventListener() {},
    removeEventListener() {},
  };
}

async function testMemberPickerFiltersAndCreatesInlineMembers() {
  const prevDoc = global.document;
  global.document = makePopoverMockDom();

  const members = [{ email: "alice", name: "Alice", color: "#3b82f6", picture: "" }];
  let selected = [];
  const plugin = {
    getVaultMembers: () => members,
    resolveMember: (m) => m,
    getMemberPicture: () => "",
  };
  const anchor = global.document.createElement("button");

  const pop = openMemberPickerPopover({
    anchor,
    plugin,
    getSelected: () => selected,
    multiSelect: true,
    onToggle: (member) => {
      selected = selected.some((s) => s.email === member.email)
        ? selected.filter((s) => s.email !== member.email)
        : [...selected, member];
    },
    onCreateMember: async (name) => {
      const created = { email: name, name, color: "#22c55e", picture: "" };
      members.push(created);
      selected.push(created);
    },
  });

  const search = pop.querySelectorAll(".ot-member-picker-search")[0];
  assert.ok(search);
  assert.strictEqual(pop.querySelectorAll(".ot-member-picker-row").length, 1);

  search.value = "Bob";
  search.dispatch("input");
  const createRows = pop.querySelectorAll(".ot-member-picker-create");
  assert.strictEqual(createRows.length, 1);
  assert.ok(createRows[0].children[1].textContent.includes("Bob"));

  await createRows[0].click();
  assert.strictEqual(members.length, 2);
  assert.strictEqual(selected.length, 1);
  assert.strictEqual(selected[0].name, "Bob");

  closeMemberPickerPopover();
  global.document = prevDoc;
}

function testCardAndTemplateModalsRenderMembersWithoutSyncDeck() {
  const prevDoc = global.document;
  global.document = makePopoverMockDom();

  const modal = Object.create(CardModal.prototype);
  modal.plugin = {
    isSyncDeckEnabled: () => false,
    getVaultMembers: () => [],
    resolveMember: (m) => m,
    getMemberPicture: () => "",
    findBoardForCard: () => null,
    cardDependencyGate: () => ({ entries: [], pending: [], total: 0, met: 0, mode: "none" }),
  };
  modal.card = { id: "c1", title: "Task", checklists: [], labels: [], assignees: [{ email: "Alice", name: "Alice", color: "#3b82f6" }] };
  modal.localTitle = "Task";
  modal.localLabels = [];
  modal.localGlobalLabels = [];
  modal.localAssignees = [{ email: "Alice", name: "Alice", color: "#3b82f6" }];
  modal.localDetails = "";
  modal.detailsDraft = "";
  modal.editingDetails = false;
  modal.localChecklists = [];
  modal.localDependencies = [];
  modal.notesOnly = false;
  modal.embeddedEditors = [];
  modal.destroyEmbeddedEditors = () => {};
  modal.closeSideSheet = () => {};
  modal.contentEl = global.document.createElement("div");
  modal.contentEl.addClass = (c) => modal.contentEl.classList.add(c);
  modal.modalEl = global.document.createElement("div");
  modal.modalEl.addClass = (c) => modal.modalEl.classList.add(c);
  modal.renderDetailsField = () => global.document.createElement("div");
  modal.renderChecklistField = () => global.document.createElement("div");
  modal.renderDependenciesField = () => global.document.createElement("div");

  const prevRaf = global.requestAnimationFrame;
  global.requestAnimationFrame = () => {};
  modal.render();
  assert.strictEqual(modal.contentEl.classList.contains("is-sync-disabled"), false);
  assert.strictEqual(modal.contentEl.querySelectorAll(".ot-assignee-editor").length, 1);
  assert.strictEqual(modal.contentEl.querySelectorAll(".ot-assignee-chip").length, 1);

  const tpl = Object.create(CardTemplateModal.prototype);
  tpl.plugin = modal.plugin;
  tpl.board = { id: "b1", lists: [{ id: "l1", title: "Todo" }] };
  tpl.template = { title: "Bug", listId: "l1", labels: [], assignees: [{ email: "Bob", name: "Bob", color: "#22c55e" }], details: "", checklists: [], numbering: null };
  tpl.globalLabels = [];
  tpl.numberingDraft = { prefix: "", separator: "dash", next: 1, pad: 3 };
  tpl.contentEl = global.document.createElement("div");
  tpl.contentEl.addClass = (c) => tpl.contentEl.classList.add(c);
  tpl.modalEl = global.document.createElement("div");
  tpl.modalEl.addClass = (c) => tpl.modalEl.classList.add(c);
  tpl.buildHeader = () => global.document.createElement("div");
  tpl.buildActions = () => global.document.createElement("div");
  tpl.titleInput = { focus() {} };
  tpl.onOpen();
  global.requestAnimationFrame = prevRaf;

  assert.strictEqual(tpl.contentEl.querySelectorAll(".ot-assignee-row").length, 1);
  assert.strictEqual(tpl.contentEl.querySelectorAll(".ot-assignee-chip").length, 1);
  global.document = prevDoc;
}

function testCreateBoardModalAdvancedFolderAndPreview() {
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  global.document = makePopoverMockDom();
  global.requestAnimationFrame = () => {};

  const submitted = [];
  const normalizeBoardsFolder = (value) => String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");

  const plugin = {
    getDefaultBoardsFolder: () => "Kanux/Boards",
    normalizeBoardsFolder,
  };
  const modal = new CreateBoardModal({}, plugin, (payload) => {
    submitted.push(payload);
  });
  let closed = false;
  modal.contentEl = global.document.createElement("div");
  modal.contentEl.addClass = (c) => modal.contentEl.classList.add(c);
  modal.close = () => { closed = true; };

  modal.onOpen();

  const detailsEl = modal.contentEl.querySelector(".ot-board-advanced");
  assert.ok(detailsEl);
  assert.strictEqual(detailsEl.open, false);

  const inputs = modal.contentEl.querySelectorAll(".ot-input");
  const nameInput = inputs[0];
  const folderInput = inputs[1];
  const previewEl = modal.contentEl.querySelector(".ot-board-path-preview");
  assert.strictEqual(folderInput.value, "Kanux/Boards");
  assert.strictEqual(previewEl.textContent, "Path: Kanux/Boards/Board name");

  nameInput.value = "Roadmap";
  nameInput.dispatch("input");
  assert.strictEqual(previewEl.textContent, "Path: Kanux/Boards/Roadmap");

  folderInput.value = " /Projects\\AppX/ ";
  folderInput.dispatch("input");
  assert.strictEqual(previewEl.textContent, "Path: Projects/AppX/Roadmap");

  const createBtn = modal.contentEl.querySelector(".ot-save-button");
  nameInput.value = "   ";
  createBtn.click();
  assert.strictEqual(submitted.length, 0);
  assert.strictEqual(closed, false);

  nameInput.value = "Roadmap";
  folderInput.value = "";
  folderInput.dispatch("input");
  assert.strictEqual(previewEl.textContent, "Path: Roadmap");

  createBtn.click();
  assert.strictEqual(closed, true);
  assert.deepStrictEqual(submitted, [{ name: "Roadmap", parentFolder: "" }]);

  const suggest = Object.create(VaultFolderSuggestModal.prototype);
  suggest.app = {
    vault: {
      getAllLoadedFiles: () => [
        { path: "/", children: [] },
        { path: "Projects", children: [] },
        { path: "Projects/AppX", children: [] },
        { path: "Projects/AppX/readme.md" },
      ],
    },
  };
  assert.deepStrictEqual(suggest.getItems(), ["", "Projects", "Projects/AppX"]);
  assert.strictEqual(suggest.getItemText(""), "Vault root");
  assert.strictEqual(suggest.getItemText("Projects"), "Projects");

  const noRootSuggest = Object.create(VaultFolderSuggestModal.prototype);
  noRootSuggest.includeRoot = false;
  noRootSuggest.app = suggest.app;
  assert.deepStrictEqual(noRootSuggest.getItems(), ["Projects", "Projects/AppX"]);

  global.requestAnimationFrame = prevRaf;
  global.document = prevDoc;
}

function testChecklistSoloModeUsesFourColumnRowGrid() {
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  global.document = makePopoverMockDom();
  global.requestAnimationFrame = () => {};

  const createMockModal = (teamModeEnabled) => ({
    app: {},
    plugin: {
      isTeamModeEnabled: () => teamModeEnabled,
      dependencyGateFor: () => ({ entries: [], pending: [], total: 0, met: 0, mode: "none" }),
      resolveMember: (member) => member,
      getMemberPicture: () => "",
    },
    card: { id: "c1" },
    readOnly: false,
    localChecklists: [{
      id: "g1",
      title: "Task",
      color: "#f59e0b",
      collapsed: false,
      description: "",
      dependencies: [],
      items: [{ id: "i1", text: "dddd", done: false, filePath: "", assignee: null }],
    }],
    openChecklistDescriptions: new Set(),
    openChecklistDependencies: new Set(),
    openChecklistCompleted: new Set(),
    expandedChecklistNotes: new Set(),
    editingChecklistNotes: new Set(),
    checklistNoteDrafts: new Map(),
    addingChecklistId: null,
    memberAvatar: () => global.document.createElement("span"),
    saveNow: async () => {},
    queueSave: () => {},
    render: () => {},
  });

  const soloField = buildChecklistsField(createMockModal(false));
  const soloGroup = soloField.querySelector(".ot-checklist-group");
  const soloRow = soloField.querySelector(".ot-checklist-row");
  assert.ok(soloGroup.classList.contains("is-solo"));
  assert.ok(soloRow.classList.contains("is-solo"));
  assert.strictEqual(soloRow.querySelectorAll(".ot-checklist-assignee").length, 0);
  assert.ok(soloRow.children[2].classList.contains("ot-checklist-title"));
  assert.ok(soloRow.children[3].classList.contains("ot-checklist-item-actions"));

  const teamField = buildChecklistsField(createMockModal(true));
  const teamGroup = teamField.querySelector(".ot-checklist-group");
  const teamRow = teamField.querySelector(".ot-checklist-row");
  assert.strictEqual(teamGroup.classList.contains("is-solo"), false);
  assert.strictEqual(teamRow.classList.contains("is-solo"), false);
  assert.strictEqual(teamRow.querySelectorAll(".ot-checklist-assignee").length, 1);
  assert.ok(teamRow.children[3].classList.contains("ot-checklist-title"));

  global.requestAnimationFrame = prevRaf;
  global.document = prevDoc;
}

function testCreateBoardModalListTemplateSelectionAndPreview() {
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  global.document = makePopoverMockDom();
  global.requestAnimationFrame = () => {};

  const submitted = [];
  const plugin = {
    data: { seedDefaultLists: true },
    getDefaultBoardsFolder: () => "",
    normalizeBoardsFolder: (v) => String(v || "").trim(),
    getListTemplates: () => [
      {
        id: "tpl-sprint",
        name: "Sprint",
        lists: [
          { title: "Backlog", color: "#94a3b8", wipLimit: 0 },
          { title: "In Progress", color: "#3b82f6", wipLimit: 3 },
          { title: "Done", color: "#22c55e", wipLimit: 0 },
        ],
      },
    ],
  };

  const openModal = () => {
    const modal = new CreateBoardModal({}, plugin, (payload) => submitted.push(payload));
    modal.contentEl = global.document.createElement("div");
    modal.contentEl.addClass = (c) => modal.contentEl.classList.add(c);
    modal.close = () => {};
    modal.onOpen();
    return modal;
  };

  const modal = openModal();
  const select = modal.contentEl.querySelector(".ot-board-template-select");
  assert.ok(select);
  assert.strictEqual(select.children.length, 3);
  assert.strictEqual(select.value, "");
  assert.deepStrictEqual(
    modal.contentEl.querySelectorAll(".ot-board-template-chip-title").map((el) => el.textContent),
    ["To do", "Doing", "Done"],
  );

  // Switch to saved template -> updates preview chips (including WIP badge) and submits listTemplateId.
  select.value = "tpl:tpl-sprint";
  select.dispatch("change");
  assert.deepStrictEqual(
    modal.contentEl.querySelectorAll(".ot-board-template-chip-title").map((el) => el.textContent),
    ["Backlog", "In Progress", "Done"],
  );
  assert.deepStrictEqual(
    modal.contentEl.querySelectorAll(".ot-board-template-chip-wip").map((el) => el.textContent),
    ["/3"],
  );

  const nameInput = modal.contentEl.querySelectorAll(".ot-input")[0];
  nameInput.value = "Q1 Sprint";
  modal.contentEl.querySelector(".ot-save-button").click();
  assert.deepStrictEqual(submitted, [{ name: "Q1 Sprint", parentFolder: "", listTemplateId: "tpl-sprint" }]);

  // Empty board option submits emptyLists: true and shows empty preview hint.
  const emptyModal = openModal();
  const emptySelect = emptyModal.contentEl.querySelector(".ot-board-template-select");
  emptySelect.value = "__empty__";
  emptySelect.dispatch("change");
  assert.strictEqual(emptyModal.contentEl.querySelectorAll(".ot-board-template-chip").length, 0);
  assert.ok(emptyModal.contentEl.querySelector(".ot-board-template-empty-hint"));

  emptyModal.contentEl.querySelectorAll(".ot-input")[0].value = "Blank Project";
  emptyModal.contentEl.querySelector(".ot-save-button").click();
  assert.deepStrictEqual(submitted[1], { name: "Blank Project", parentFolder: "", emptyLists: true });

  global.requestAnimationFrame = prevRaf;
  global.document = prevDoc;
}

function testTask6ModalsLocalizeDynamicallyInSpanish() {
  const { setLocale } = require("../src/helpers");
  const { DEPENDENCY_LEVELS } = require("../src/modals/dependency-level-picker");
  const { CardDatesModal } = require("../src/modals/card-dates-modal");
  const prevDoc = global.document;
  const prevRaf = global.requestAnimationFrame;
  global.document = makePopoverMockDom();
  global.requestAnimationFrame = () => {};

  try {
    setLocale("en");
    assert.strictEqual(DEPENDENCY_LEVELS[0].title, "Blocking");

    setLocale("es");
    assert.strictEqual(DEPENDENCY_LEVELS[0].title, "Bloqueante");
    assert.strictEqual(DEPENDENCY_LEVELS[2].title, "Vinculada");

    const suggest = new VaultFolderSuggestModal({ vault: {} }, () => {});
    assert.strictEqual(suggest.getItemText(""), "Raíz de la bóveda");

    const datesModal = new CardDatesModal({}, {
      data: { cards: { c1: { id: "c1", startDate: "", dueDate: "" } } },
    }, "c1");
    datesModal.contentEl = global.document.createElement("div");
    datesModal.contentEl.addClass = (c) => datesModal.contentEl.classList.add(c);
    datesModal.modalEl = global.document.createElement("div");
    datesModal.modalEl.addClass = (c) => datesModal.modalEl.classList.add(c);
    datesModal.visibleMonth = new Date(2026, 0, 1);
    datesModal.card = { id: "c1", startDate: "", dueDate: "" };
    datesModal.render();
    const monthTitle = datesModal.contentEl.querySelector(".ot-date-month-title");
    assert.ok(monthTitle.textContent.toLowerCase().includes("enero"));
    const saveBtn = datesModal.contentEl.querySelector(".ot-save-button");
    assert.strictEqual(saveBtn.textContent, "Guardar");

    const { DEFAULT_CHECKLIST_TITLE } = require("../src/helpers/constants");
    assert.strictEqual(DEFAULT_CHECKLIST_TITLE, "Checklist");
    const checklistField = buildChecklistsField({
      app: {},
      plugin: {
        isTeamModeEnabled: () => false,
        dependencyGateFor: () => ({ entries: [], pending: [], total: 0, met: 0, mode: "none" }),
      },
      card: { id: "c1" },
      readOnly: false,
      localChecklists: [{
        id: "g1",
        title: "Tareas",
        color: "#f59e0b",
        collapsed: false,
        description: "",
        dependencies: [],
        items: [],
      }],
      openChecklistDescriptions: new Set(),
      openChecklistDependencies: new Set(),
      openChecklistCompleted: new Set(),
      expandedChecklistNotes: new Set(),
      editingChecklistNotes: new Set(),
      checklistNoteDrafts: new Map(),
      addingChecklistId: null,
      saveNow: async () => {},
      queueSave: () => {},
      render: () => {},
    });
    const emptyTexts = checklistField.querySelectorAll(".ot-empty-text").map((el) => el.textContent);
    assert.ok(emptyTexts.includes("Aún no hay dependencias"));
    assert.ok(emptyTexts.includes("Sin elementos en la checklist"));
    assert.strictEqual(
      checklistField.querySelector(".ot-add-checklist").children.map((c) => c.textContent).join(""),
      "Añadir checklist"
    );
  } finally {
    setLocale("en");
    assert.strictEqual(DEPENDENCY_LEVELS[0].title, "Blocking");
    global.requestAnimationFrame = prevRaf;
    global.document = prevDoc;
  }
}

async function run() {
  testEmptyDescriptionOpensEditorOnlyOnRequest();
  testChecklistNoteDraftLifecycle();
  testDescriptionMarkdownFormatting();
  testDescriptionAutoformatTriggers();
  testInlineAutoformatMatching();
  testEmbeddedEditorFallsBackWithoutInternalApi();
  testDescriptionImageSegmentation();
  testDescriptionRoundTripKeepsLinksIntact();
  testDescriptionRoundTripKeepsListNestingAndNumbering();
  testDescriptionRoundTripKeepsBlankQuoteLines();
  testAppearancePreviewPaintsImageBackground();
  testAppearancePreviewAppliesLabelDisplayMode();
  await testExplicitSaveReportsFailureWithoutPoisoningQueue();
  await testDescriptionSaveRollsBackAfterFailure();
  await testAutoSaveKeepsTheEditingSessionOpen();
  await testAutoSaveRecordsOneUndoPerEditingSession();
  testArchivedCardBannerOffersRestore();
  await testClosingWritesTheDescriptionDraft();
  await testClosingWritesOnlyUnsavedChecklistNotes();
  await testClosingKeepsOnlyImagesTheSavedDescriptionUses();
  await testClosingReleasesTheLockAfterSaving();
  await testDroppedImagesWaitForCloseOrLockLoss();
  await testBlockEditorShortcutsStopAtTheEditor();
  await testBlockEditorImageRemovalKeepsTheFile();
  await testListPickersSubmitOnce();
  await testArchivedRowsLookUpTheBoardAppearanceById();
  await testMemberPickerFiltersAndCreatesInlineMembers();
  testCardAndTemplateModalsRenderMembersWithoutSyncDeck();
  testCreateBoardModalAdvancedFolderAndPreview();
  testCreateBoardModalListTemplateSelectionAndPreview();
  testChecklistSoloModeUsesFourColumnRowGrid();
  testTask6ModalsLocalizeDynamicallyInSpanish();
  console.log("modals tests passed");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
