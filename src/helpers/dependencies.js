const { cleanKanuxId, textLine } = require("./dates-values");

// ---- Card dependencies ----
// A dependency points one card (or one checklist group) at another card and
// decides how hard an unmet dependency gates the actions it guards.
const DEPENDENCY_BLOCK_NONE = "none";
const DEPENDENCY_BLOCK_WARN = "warn";
const DEPENDENCY_BLOCK_TOTAL = "block";
// Weakest to strongest: a gate reports the strongest mode still unmet. How each
// one is named and drawn belongs to the picker that offers them, not here.
const DEPENDENCY_BLOCK_MODES = [DEPENDENCY_BLOCK_NONE, DEPENDENCY_BLOCK_WARN, DEPENDENCY_BLOCK_TOTAL];
// A dependency is met once the card it points at is completed. One whose card
// no longer exists reads as missing and never blocks, so deleting a card can
// never strand every card that referenced it.
const DEPENDENCY_STATUS_DONE = "done";
const DEPENDENCY_STATUS_PENDING = "pending";
const DEPENDENCY_STATUS_MISSING = "missing";

function cleanDependencyBlockMode(value) {
  const mode = textLine(value).toLowerCase();
  return DEPENDENCY_BLOCK_MODES.includes(mode) ? mode : DEPENDENCY_BLOCK_NONE;
}

/**
 * Normalizes a dependency collection: one entry per referenced card, each with
 * a valid blocking mode. Entries without a usable card id are dropped.
 */
function normalizeDependencies(dependencies) {
  const seen = new Set();
  return (Array.isArray(dependencies) ? dependencies : [])
    .map((dependency) => ({
      cardId: cleanKanuxId(dependency && dependency.cardId),
      blocking: cleanDependencyBlockMode(dependency && dependency.blocking),
    }))
    .filter((dependency) => dependency.cardId)
    .filter((dependency) => (seen.has(dependency.cardId) ? false : seen.add(dependency.cardId)));
}

/**
 * Reads the compact storage format "cardId|mode,cardId2|mode2" shared by the
 * card frontmatter and the checklist heading comment.
 */
function parseDependencies(raw) {
  const entries = String(raw || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [cardId, blocking] = part.split("|").map((piece) => (piece || "").trim());
      return { cardId, blocking };
    });
  return normalizeDependencies(entries);
}

// Written without spaces so the same text also fits the Markdown comment that
// carries a checklist group's dependencies.
function serializeDependencies(dependencies) {
  return normalizeDependencies(dependencies)
    .map((dependency) => `${dependency.cardId}|${dependency.blocking}`)
    .join(",");
}

/**
 * Resolves how a dependency collection gates one action.
 *
 * `resolveCard` maps a card id to the card it references, or to nothing when
 * that card is gone. The gate reports every dependency with its status, the
 * ones still pending, and the strongest blocking mode among those.
 */
function dependencyGate(dependencies, resolveCard) {
  const entries = normalizeDependencies(dependencies).map((dependency) => {
    const card = resolveCard ? resolveCard(dependency.cardId) : null;
    return {
      ...dependency,
      title: card ? textLine(card.title) : "",
      status: dependencyStatus(card),
    };
  });
  const pending = entries.filter((entry) => entry.status === DEPENDENCY_STATUS_PENDING);

  return {
    entries,
    pending,
    total: entries.length,
    met: entries.filter((entry) => entry.status === DEPENDENCY_STATUS_DONE).length,
    mode: strongestBlockMode(pending),
  };
}

function dependencyStatus(card) {
  if (!card) return DEPENDENCY_STATUS_MISSING;
  return card.completed ? DEPENDENCY_STATUS_DONE : DEPENDENCY_STATUS_PENDING;
}

function strongestBlockMode(dependencies) {
  return (dependencies || []).reduce((strongest, dependency) => (
    DEPENDENCY_BLOCK_MODES.indexOf(dependency.blocking) > DEPENDENCY_BLOCK_MODES.indexOf(strongest)
      ? dependency.blocking
      : strongest
  ), DEPENDENCY_BLOCK_NONE);
}

module.exports = {
  DEPENDENCY_BLOCK_MODES,
  DEPENDENCY_BLOCK_NONE,
  DEPENDENCY_BLOCK_TOTAL,
  DEPENDENCY_BLOCK_WARN,
  DEPENDENCY_STATUS_DONE,
  DEPENDENCY_STATUS_MISSING,
  DEPENDENCY_STATUS_PENDING,
  cleanDependencyBlockMode,
  normalizeDependencies,
  parseDependencies,
  serializeDependencies,
  dependencyGate,
};
