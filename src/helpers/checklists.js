const { DEFAULT_CHECKLIST_COLOR, DEFAULT_CHECKLIST_TITLE } = require("./constants");
const { cleanColor, cleanKanuxId, parseBoolean, textLine, uid } = require("./dates-values");
const { normalizeDependencies, parseDependencies, serializeDependencies } = require("./dependencies");
const { normalizeMember } = require("./members");

/**
 * Converts Markdown checklist lines into the card checklist model.
 *
 * Non-checkbox lines are kept as unchecked items so notes written by hand do
 * not silently lose useful text.
 */
function parseChecklist(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseChecklistLine)
    .filter((item) => item.text);
}

function parseChecklistLine(line) {
  const { content: lineWithoutId, id } = extractChecklistItemId(line);
  const { content, assignee } = extractChecklistAssignee(lineWithoutId);
  const checkbox = content.match(/^(?:-\s*)?\[([ xX])\]\s*(.*)$/);
  const done = checkbox ? checkbox[1].toLowerCase() === "x" : false;
  const value = checkbox ? checkbox[2].trim() : content.replace(/^- /, "").trim();
  return { id, done, assignee, ...parseChecklistItemValue(value) };
}

// The id comment is written last on the line, so it is extracted before the
// assignee comment that precedes it.
function extractChecklistItemId(line) {
  const metadata = line.match(/\s*<!--kanux-item-id:([A-Za-z0-9_-]+)-->\s*$/);
  if (!metadata) return { content: line, id: "" };
  return { content: line.slice(0, metadata.index), id: metadata[1] };
}

function extractChecklistAssignee(line) {
  const metadata = line.match(/\s*<!--@(.*?)-->\s*$/);
  if (!metadata) return { content: line, assignee: null };

  const [email = "", name = "", color = ""] = String(metadata[1] || "").split("|");
  const normalized = normalizeMember({ email, name, color });
  return {
    content: line.slice(0, metadata.index).trim(),
    assignee: normalized ? { email: normalized.email, name: normalized.name, color: normalized.color } : null,
  };
}

// A checklist item can be a normal string or a wikilink to a Markdown note.
// Only a link that occupies the whole item is treated as file-backed; inline
// links inside ordinary item text remain ordinary text.
function parseChecklistItemValue(value) {
  const text = String(value || "").trim();
  const link = text.match(/^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/);
  if (!link) return { text, filePath: "" };

  const target = textLine(link[1]).split("#")[0].trim();
  if (!target) return { text, filePath: "" };
  const filePath = /\.md$/i.test(target) ? target : `${target}.md`;
  const fallback = target.split("/").pop().replace(/\.md$/i, "") || "Checklist item";
  return { text: textLine(link[2]) || fallback, filePath };
}

/**
 * Returns the user-authored body of a checklist item note.
 *
 * Frontmatter is never part of the preview. Notes created by Kanux also
 * contain a generated H1 and card backlink; those lines are removed only when
 * the note identifies itself as a managed checklist item.
 */
function checklistItemNoteBody(markdown) {
  const { frontmatter, body } = splitFrontmatter(markdown);
  const managed = /(?:^|\r?\n)[ \t]*kanux-checklist-item[ \t]*:[ \t]*true[ \t]*(?:#.*)?(?:\r?\n|$)/i.test(frontmatter);
  if (!managed) return body.trim();

  return stripManagedChecklistHeader(body);
}

function checklistItemNoteWithBody(markdown, nextBody) {
  const source = String(markdown || "").replace(/^\uFEFF/, "");
  const { frontmatter, body } = splitFrontmatter(source);
  const managed = /(?:^|\r?\n)[ \t]*kanux-checklist-item[ \t]*:[ \t]*true[ \t]*(?:#.*)?(?:\r?\n|$)/i.test(frontmatter);
  const prefix = source.slice(0, source.length - body.length);
  const content = String(nextBody || "").trim();

  if (!managed) return `${prefix}${content}\n`;

  const boilerplate = managedChecklistBoilerplate(body);
  return `${prefix}${boilerplate}${content ? `\n\n${content}` : ""}\n`;
}

function managedChecklistBoilerplate(body) {
  const lines = String(body || "").split(/\r?\n/);
  let index = 0;
  while (index < lines.length && !lines[index].trim()) index += 1;
  if (index < lines.length && /^#[ \t]+\S/.test(lines[index])) index += 1;
  while (index < lines.length && !lines[index].trim()) index += 1;
  if (index < lines.length && /^(?:Card|Tarjeta):[ \t]*\[\[[^\]]+\]\][ \t]*$/i.test(lines[index])) index += 1;
  return lines.slice(0, index).join("\n").trim();
}

function splitFrontmatter(markdown) {
  const document = String(markdown || "").replace(/^\uFEFF/, "");
  const match = document.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return { frontmatter: "", body: document };
  return { frontmatter: match[1], body: document.slice(match[0].length) };
}

function stripManagedChecklistHeader(body) {
  const lines = body.split(/\r?\n/);
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && /^#[ \t]+\S/.test(lines[0])) lines.shift();
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && /^(?:Card|Tarjeta):[ \t]*\[\[[^\]]+\]\][ \t]*$/i.test(lines[0])) lines.shift();
  return lines.join("\n").trim();
}

/**
 * Normalizes the named checklist collection used by current cards.
 *
 * `legacyItems` keeps data.json files from versions that stored one flat
 * `checklist` array compatible. An explicitly supplied empty `checklists`
 * array remains empty; only a missing collection receives the legacy/default
 * Checklist group.
 */
function normalizeChecklists(checklists, legacyItems) {
  const source = Array.isArray(checklists)
    ? checklists
    : [{ title: DEFAULT_CHECKLIST_TITLE, items: Array.isArray(legacyItems) ? legacyItems : [] }];

  // Ids must stay unique within the card so external references (for example
  // future card dependencies) always resolve to exactly one group or item.
  const seenIds = new Set();
  return source
    .filter((group) => group && typeof group === "object")
    .map((group, index) => normalizeChecklistGroup(group, index, seenIds));
}

function normalizeChecklistGroup(group, index, seenIds) {
  return {
    id: uniqueChecklistId(group.id, "checklist", seenIds),
    title: textLine(group.title) || `${DEFAULT_CHECKLIST_TITLE} ${index + 1}`,
    color: cleanColor(group.color) || DEFAULT_CHECKLIST_COLOR,
    collapsed: !!group.collapsed,
    description: cleanChecklistDescription(group.description),
    dependencies: normalizeDependencies(group.dependencies),
    items: (Array.isArray(group.items) ? group.items : [])
      .map((item) => normalizeChecklistItem(item, seenIds))
      .filter((item) => item.text),
  };
}

function cleanChecklistDescription(value) {
  return String(value || "").replace(/\r\n?/g, "\n").trim();
}

function normalizeChecklistItem(item, seenIds) {
  return {
    id: uniqueChecklistId(item && item.id, "item", seenIds),
    done: !!(item && item.done),
    text: textLine(item && item.text),
    filePath: textLine(item && item.filePath),
    assignee: normalizeChecklistAssignee(item && item.assignee),
  };
}

/**
 * Ids round-trip through Markdown comments, so hand edits can produce ids
 * with invalid characters or duplicates from copied lines. Both cases receive
 * a fresh id; every kept or generated id is recorded in `seenIds`.
 */
function uniqueChecklistId(value, prefix, seenIds) {
  const candidate = cleanKanuxId(value);
  const id = candidate && !seenIds.has(candidate) ? candidate : uid(prefix);
  seenIds.add(id);
  return id;
}

function normalizeChecklistAssignee(assignee) {
  const normalized = normalizeMember(assignee);
  if (!normalized) return null;
  return {
    email: normalized.email,
    name: normalized.name,
    color: normalized.color,
  };
}

/**
 * Parses the body of `## Checklist`.
 *
 * Current notes use H3 headings for named groups. Notes from older versions
 * contain task items directly under H2 and become one group named Checklist.
 */
function parseChecklists(text) {
  const groups = [];
  let pendingGroup = null;

  for (const line of String(text || "").split(/\r?\n/)) {
    const heading = parseChecklistHeading(line);
    if (heading) {
      appendParsedChecklist(groups, pendingGroup);
      pendingGroup = { ...heading, lines: [] };
      continue;
    }
    if (!pendingGroup) pendingGroup = { title: DEFAULT_CHECKLIST_TITLE, color: "", lines: [] };
    pendingGroup.lines.push(line);
  }
  appendParsedChecklist(groups, pendingGroup);

  return groups.length ? groups : normalizeChecklists(undefined, []);
}

function parseChecklistHeading(line) {
  const heading = line.match(/^###\s+(.+?)\s*$/);
  if (!heading) return null;
  return extractChecklistHeadingMetadata(heading[1]);
}

/**
 * Strips the trailing metadata comments (color, id, depends, collapsed) that
 * round-trip group data the visible heading text cannot carry. They may appear
 * in any order; values are validated downstream by cleanColor/cleanKanuxId.
 */
function extractChecklistHeadingMetadata(heading) {
  const result = { title: heading, color: "", id: "", dependencies: "", collapsed: false };
  const metadata = /\s*<!--kanux-checklist-(color|id|depends|collapsed):([^>\s]+)-->\s*$/;
  for (let match = result.title.match(metadata); match; match = result.title.match(metadata)) {
    if (match[1] === "color") result.color = match[2];
    else if (match[1] === "id") result.id = match[2];
    else if (match[1] === "collapsed") result.collapsed = parseBoolean(match[2]);
    else result.dependencies = match[2];
    result.title = result.title.slice(0, match.index).trim();
  }
  return result;
}

function appendParsedChecklist(groups, group) {
  if (!group) return;
  const { description, itemLines } = splitChecklistDescription(group.lines);
  groups.push({
    id: cleanKanuxId(group.id) || uid("checklist"),
    title: textLine(group.title) || `${DEFAULT_CHECKLIST_TITLE} ${groups.length + 1}`,
    color: cleanColor(group.color) || DEFAULT_CHECKLIST_COLOR,
    collapsed: !!group.collapsed,
    description,
    dependencies: parseDependencies(group.dependencies),
    items: parseChecklist(itemLines.join("\n")),
  });
}

/**
 * Leading plain-text lines under a group heading are its description; the
 * first item-like line (checkbox or dash bullet) starts the items. Plain
 * lines that appear after that keep the legacy behavior of becoming
 * unchecked items, so hand-written notes never lose text silently.
 */
function splitChecklistDescription(lines) {
  const source = Array.isArray(lines) ? lines : [];
  const firstItemIndex = source.findIndex(isChecklistItemLine);
  const boundary = firstItemIndex === -1 ? source.length : firstItemIndex;
  const description = cleanChecklistDescription(
    source.slice(0, boundary).map(unescapeChecklistDescriptionLine).join("\n"),
  );
  return { description, itemLines: source.slice(boundary) };
}

function isChecklistItemLine(line) {
  return /^\s*(?:-|\[[ xX]\])/.test(line);
}

// A description line that starts like a heading would split the group (or the
// card section) when the note is parsed again, and one that starts like a
// task would turn into an item. The marker is escaped with a backslash -
// which Markdown renders invisibly - and removed again on read.
function escapeChecklistDescriptionLine(line) {
  return line.replace(/^(\s*)([#\-\[])/, "$1\\$2");
}

function unescapeChecklistDescriptionLine(line) {
  return line.replace(/^(\s*)\\([#\-\[])/, "$1$2");
}

function checklistToText(items) {
  return (items || [])
    .map((item) => `[${item.done ? "x" : " "}] ${checklistItemMarkdown(item)}`)
    .join("\n");
}

function checklistItemMarkdown(item) {
  const title = textLine(item && item.text);
  const filePath = textLine(item && item.filePath);
  if (!filePath) return title;
  const target = filePath.replace(/\.md$/i, "").replace(/[|\[\]]/g, " ").trim();
  const alias = title.replace(/[|\[\]]/g, " ").trim() || target.split("/").pop() || "Checklist item";
  return `[[${target}|${alias}]]`;
}

function checklistToMarkdown(items) {
  return (items || [])
    .map((item) => {
      let line = `- [${item.done ? "x" : " "}] ${checklistItemMarkdown(item)}`;
      const assignee = item.assignee;
      if (assignee && assignee.email) {
        // Per-item member assignment, hidden in an HTML comment so it round-trips
        // and stays invisible in Markdown preview.
        line += ` <!--@${safeCommentValue(assignee.email)}|${safeCommentValue(assignee.name)}|${safeCommentValue(assignee.color)}-->`;
      }
      const id = cleanKanuxId(item.id);
      if (id) line += ` <!--kanux-item-id:${id}-->`;
      return line;
    })
    .join("\n");
}

function safeCommentValue(value) {
  return String(value || "").replace(/[|>]/g, " ").trim();
}

function checklistsToMarkdown(checklists) {
  return normalizeChecklists(checklists, [])
    .map((group) => {
      const dependencies = serializeDependencies(group.dependencies);
      const heading = `### ${textLine(group.title) || DEFAULT_CHECKLIST_TITLE}`
        + ` <!--kanux-checklist-color:${cleanColor(group.color) || DEFAULT_CHECKLIST_COLOR}-->`
        + ` <!--kanux-checklist-id:${group.id}-->`
        + (dependencies ? ` <!--kanux-checklist-depends:${dependencies}-->` : "")
        // Written only when folded, so notes that never fold never change.
        + (group.collapsed ? " <!--kanux-checklist-collapsed:true-->" : "");
      const description = group.description.split("\n").map(escapeChecklistDescriptionLine).join("\n");
      const items = checklistToMarkdown(group.items);
      return [heading, description, items].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

/**
 * Checklist groups prepared for reuse: nothing ticked, nothing still linked to
 * the notes of the card they were copied from, no dependencies pointing at that
 * card's neighbours, and no ids, so whoever normalizes them next mints a fresh
 * set instead of every copy sharing one.
 */
function blankChecklists(checklists) {
  return normalizeChecklists(checklists, []).map((group) => ({
    title: group.title,
    color: group.color,
    description: group.description,
    dependencies: [],
    items: group.items.map((item) => ({
      text: item.text,
      done: false,
      filePath: "",
      assignee: item.assignee,
    })),
  }));
}

function checklistItems(checklists) {
  return (Array.isArray(checklists) ? checklists : [])
    .flatMap((group) => (group && Array.isArray(group.items) ? group.items : []));
}

function checklistStats(items) {
  const source = Array.isArray(items) && items.some((item) => item && Array.isArray(item.items))
    ? checklistItems(items)
    : (items || []);
  const total = source.length;
  const done = source.filter((item) => item.done).length;
  return {
    done,
    total,
    percent: total ? Math.round((done / total) * 100) : 0,
  };
}

module.exports = {
  parseChecklist,
  checklistItemNoteBody,
  checklistItemNoteWithBody,
  parseChecklists,
  normalizeChecklists,
  checklistToText,
  checklistToMarkdown,
  checklistsToMarkdown,
  blankChecklists,
  checklistItems,
  checklistStats,
};
