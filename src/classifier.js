'use strict';
/**
 * Pure helpers that decide where an edit came from. No `vscode` import here,
 * so this file can be unit-tested with plain Node (see test/).
 *
 * Sources:
 *   manual   - typed by hand (single keystrokes, Enter + auto-indent, auto-closed
 *              brackets, IntelliSense word completions)
 *   ai       - inline AI suggestion accepted, or a multi-character block inserted
 *              into the editor you're in that did not come from the clipboard
 *   agent    - edits to a document you're not focused on (AI agents, background tools)
 *   paste    - inserted text matches the clipboard
 *   external - file changed on disk while not open in the editor (tracked elsewhere)
 */

const SOURCES = ['manual', 'ai', 'agent', 'paste', 'external'];

const AUTO_PAIRS = new Set(['()', '[]', '{}', '""', "''", '``', '<>']);
// Characters a code formatter typically adds/removes. If an edit only differs
// in these, it's a reformat (Prettier, format-on-save), not new code.
const FORMAT_NOISE = /[\s'"`;,()]/g;

function normalizeEol(s) {
  return s ? s.replace(/\r\n?/g, '\n') : '';
}

function stripWs(s) {
  return s.replace(/\s+/g, '');
}

function nonWsLength(s) {
  return s ? stripWs(s).length : 0;
}

function newlineCount(s) {
  if (!s) return 0;
  let n = 0;
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
  return n;
}

function isWhitespace(s) {
  return /^\s*$/.test(s);
}

/** Text that a single keystroke (plus the editor's own auto-behaviour) produces. */
function isTypingLike(text) {
  if (text.length <= 1) return true;
  if (/^\n[ \t]*$/.test(text)) return true; // Enter + auto-indent
  if (/^\n[ \t]*\n[ \t]*$/.test(text)) return true; // Enter between brackets
  if (/^[ \t]{2,8}$/.test(text)) return true; // Tab expanded to spaces
  if (AUTO_PAIRS.has(text)) return true; // auto-closed pair
  if (/^<\/[\w.:-]+>$/.test(text)) return true; // auto-closed HTML/JSX tag
  return false;
}

/** A short single token, as an IntelliSense (non-AI) completion inserts. */
function isTokenCompletion(text) {
  return text.length <= 40 && !text.includes('\n') && /^[\w$@#.:\-]*(\(\))?;?$/.test(text);
}

function matchesClipboard(changes, clipboard) {
  if (!clipboard) return false;
  const clip = stripWs(clipboard);
  if (!clip) return false;
  const parts = changes.map((c) => stripWs(c.text)).filter(Boolean);
  if (!parts.length) return false;
  if (parts.join('') === clip) return true; // normal paste, or one clipboard line per cursor
  return parts.every((p) => p === clip); // same clipboard text at every cursor
}

function isReformat(changes) {
  if (changes.some((c) => c.removed === null || c.removed === undefined)) return false;
  const inserted = changes.map((c) => c.text).join('');
  const removed = changes.map((c) => c.removed).join('');
  if (inserted === removed) return true;
  if (!removed || (!inserted.includes('\n') && !removed.includes('\n') && inserted.length < 20)) return false;
  return inserted.replace(FORMAT_NOISE, '') === removed.replace(FORMAT_NOISE, '');
}

/**
 * @param {object} ev
 * @param {{text:string, removed:(string|null)}[]} ev.changes  EOL-normalized
 * @param {boolean} ev.isActiveEditor  document is the one in the active editor
 * @param {boolean} ev.windowFocused
 * @param {boolean} ev.aiAcceptPending  user just pressed Tab on an inline AI suggestion
 * @param {string|null} ev.clipboard
 * @param {boolean} ev.inSaveWindow  edit happened during a save (format-on-save etc.)
 * @param {boolean} ev.isUndoRedo
 * @returns {'manual'|'ai'|'agent'|'paste'|'delete'|'undo'|'ignore'}
 */
function classifyEdit(ev) {
  const changes = ev.changes;
  if (ev.isUndoRedo) return 'undo';
  const inserted = changes.map((c) => c.text).join('');
  if (!inserted) return 'delete';
  if (ev.inSaveWindow) return 'ignore';
  if (isReformat(changes)) return 'ignore';

  if (!ev.isActiveEditor || !ev.windowFocused) {
    // Rename/refactor across files replaces single identifiers: not new code.
    if (changes.every((c) => c.removed && /^[\w$]+$/.test(c.removed) && /^[\w$]*$/.test(c.text))) return 'ignore';
    return 'agent';
  }
  if (ev.aiAcceptPending) return 'ai';
  if (changes.length > 1 && isWhitespace(inserted)) return 'ignore'; // re-indent
  if (changes.every((c) => isTypingLike(c.text))) return 'manual';
  if (matchesClipboard(changes, ev.clipboard)) return 'paste';
  if (changes.every((c) => isTokenCompletion(c.text))) return 'manual';
  return 'ai';
}

/**
 * Line-level difference between removed and inserted text, ignoring blank
 * lines and indentation. Unchanged lines inside a replaced block don't count.
 */
function lineDiff(removed, inserted) {
  const pool = new Map();
  for (const l of (removed || '').split('\n')) {
    const t = l.trim();
    if (t) pool.set(t, (pool.get(t) || 0) + 1);
  }
  let added = 0;
  for (const l of (inserted || '').split('\n')) {
    const t = l.trim();
    if (!t) continue;
    const c = pool.get(t) || 0;
    if (c > 0) pool.set(t, c - 1);
    else added++;
  }
  let deleted = 0;
  for (const c of pool.values()) deleted += c;
  return { added, deleted };
}

/** Number of non-blank lines in a text. */
function nonBlankLines(text) {
  return (text || '').split('\n').filter((l) => l.trim()).length;
}

/** Of the per-source character counts on one line, which source wrote most of it. */
function majoritySource(chars, minChars) {
  let best = null;
  let bestN = 0;
  let total = 0;
  for (const s of SOURCES) {
    const n = chars[s] || 0;
    total += n;
    if (n > bestN) {
      best = s;
      bestN = n;
    }
  }
  return total >= minChars ? best : null;
}

module.exports = {
  SOURCES,
  normalizeEol,
  nonWsLength,
  newlineCount,
  isTypingLike,
  isTokenCompletion,
  matchesClipboard,
  isReformat,
  classifyEdit,
  lineDiff,
  nonBlankLines,
  majoritySource,
};
