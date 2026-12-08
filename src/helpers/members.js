const { DEFAULT_MEMBER_COLOR, LIST_COLORS, MEMBERS_NOTE_MARKER } = require("./constants");
const { cleanColor, imageTarget, textLine } = require("./dates-values");

/**
 * Strips reserved wire delimiters (|, comma, >) from a member id or name.
 */
function cleanMemberId(value) {
  return textLine(value).replace(/[|,>]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Comparable lowercase key for a member object or id/name string.
 */
function memberKey(value) {
  const raw = typeof value === "string"
    ? value
    : (value && (value.email || value.name));
  return cleanMemberId(raw).toLowerCase();
}

/**
 * Deterministic palette color derived from a member key so local members
 * created on different devices receive the same default color.
 */
function pickMemberColor(seed) {
  const key = memberKey(seed);
  if (!key || !LIST_COLORS.length) return DEFAULT_MEMBER_COLOR;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash * 31) + key.charCodeAt(i)) >>> 0;
  }
  return LIST_COLORS[hash % LIST_COLORS.length] || DEFAULT_MEMBER_COLOR;
}

/**
 * Normalizes a member record (local name-only or Sync Deck email-backed).
 */
function normalizeMember(raw) {
  if (!raw || typeof raw !== "object") return null;
  const email = cleanMemberId(raw.email || raw.name);
  const name = cleanMemberId(raw.name || raw.email);
  if (!email && !name) return null;
  const id = email || name;
  return {
    email: id,
    name: name || id,
    color: cleanColor(raw.color) || pickMemberColor(id),
    picture: textLine(raw.picture),
  };
}

function cleanMemberAvatarCell(raw) {
  const value = textLine(raw);
  if (!value) return "";
  if (/^(https?:|data:)/i.test(value)) return value;
  const wiki = value.match(/^!?\[\[([^\]]+)\]\]$/);
  if (wiki) return imageTarget(wiki[1]);
  const md = value.match(/^!?\[[^\]]*\]\(([^)]+)\)$/);
  if (md) return imageTarget(md[1]);
  return value;
}

function escapeMarkdownTableCell(value) {
  return textLine(value).replace(/\|/g, "\\|");
}

function splitMarkdownTableRow(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed.startsWith("|")) return null;
  const body = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let current = "";
  let inWiki = false;
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "\\" && body[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (body[i] === "[" && body[i + 1] === "[") {
      inWiki = true;
      current += "[[";
      i += 1;
    } else if (inWiki && body[i] === "]" && body[i + 1] === "]") {
      inWiki = false;
      current += "]]";
      i += 1;
    } else if (!inWiki && body[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += body[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parses a vault Kanux Members Markdown note (table or bullet list) into
 * deduplicated, normalized member records.
 */
function parseMembersNote(markdown) {
  const seen = new Set();
  const members = [];
  const pushMember = (raw) => {
    const member = normalizeMember(raw);
    if (!member) return;
    const key = memberKey(member);
    if (seen.has(key)) return;
    seen.add(key);
    members.push(member);
  };

  for (const line of String(markdown || "").split(/\r?\n/)) {
    const cells = splitMarkdownTableRow(line);
    if (cells) {
      const isSeparator = cells.every((cell) => /^:?-{2,}:?$/.test(cell) || cell === "");
      const firstCol = (cells[0] || "").toLowerCase();
      const secondCol = (cells[1] || "").toLowerCase();
      const isHeader = (firstCol === "name" || firstCol === "nombre")
        && (!secondCol || secondCol === "id" || secondCol === "email" || secondCol === "correo" || secondCol === "identificador");
      if (!isSeparator && !isHeader) {
        pushMember({
          name: cells[0] || "",
          email: cells[1] || cells[0] || "",
          color: cells[2] || "",
          picture: cleanMemberAvatarCell(cells[3] || ""),
        });
      }
      continue;
    }
    const bullet = line.match(/^\s*-\s+(.+)$/);
    if (bullet && !bullet[1].startsWith("[")) {
      const [name = "", email = "", color = "", picture = ""] = bullet[1].split("|");
      pushMember({ name, email: email || name, color, picture: cleanMemberAvatarCell(picture) });
    }
  }
  return members;
}

/**
 * Serializes vault members into a deterministic, merge-friendly Markdown note.
 */
function serializeMembersNote(members) {
  const seen = new Set();
  const clean = [];
  (Array.isArray(members) ? members : []).forEach((item) => {
    const member = normalizeMember(item);
    if (!member) return;
    const key = memberKey(member);
    if (seen.has(key)) return;
    seen.add(key);
    clean.push(member);
  });
  clean.sort((a, b) => memberKey(a).localeCompare(memberKey(b)));

  const lines = [
    "---",
    MEMBERS_NOTE_MARKER,
    "---",
    "",
    "# Kanux Members",
    "",
    "Managed by Kanux. Edit in Settings > Kanux > Members or directly in this table.",
    "",
    "| Name | ID | Color | Avatar |",
    "| --- | --- | --- | --- |",
  ];
  clean.forEach((member) => {
    lines.push(
      `| ${escapeMarkdownTableCell(member.name)} | ${escapeMarkdownTableCell(member.email)} | ${escapeMarkdownTableCell(member.color)} | ${escapeMarkdownTableCell(member.picture)} |`
    );
  });
  return `${lines.join("\n")}\n`;
}

/**
 * Card assignees serialize to "id|Name|#color, id2|Name2|#color2". Both Sync Deck
 * emails and local member names/ids work identically; name/color are cached so
 * avatars render across devices even before loading the members note.
 */
function parseAssignees(raw) {
  const seen = new Set();
  return String(raw || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [email = "", name = "", color = ""] = part.split("|").map((item) => (item || "").trim());
      const member = normalizeMember({ email, name, color });
      return member ? { email: member.email, name: member.name, color: member.color } : null;
    })
    .filter(Boolean)
    .filter((member) => {
      const key = memberKey(member);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function assigneesToFrontmatter(assignees) {
  const seen = new Set();
  return (assignees || [])
    .map((a) => normalizeMember(a))
    .filter(Boolean)
    .filter((member) => {
      const key = memberKey(member);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((a) => `${a.email}|${a.name}|${a.color}`)
    .join(", ");
}

/** Two-letter uppercase initials for an avatar fallback (no picture). */
function initials(nameOrEmail) {
  const source = String(nameOrEmail || "").trim();
  if (!source) return "?";
  const namePart = source.includes("@") ? source.split("@")[0] : source;
  const words = namePart.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return namePart.slice(0, 2).toUpperCase();
}

module.exports = {
  cleanMemberId,
  memberKey,
  pickMemberColor,
  normalizeMember,
  parseMembersNote,
  serializeMembersNote,
  parseAssignees,
  assigneesToFrontmatter,
  initials,
};
