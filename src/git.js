'use strict';
/**
 * Telling git apart from AI agents. Both change files on disk, and VS Code reports both the same way.
 * Git leaves a trace in the repository's .git folder whenever it rewrites your files, so a change on
 * disk that comes right after (or with) one of these traces is git's, and anything else is an agent
 * or another tool.
 *
 * Pure functions, no VS Code API: unit-tested in test/git.test.js.
 */

/** Files git writes when it changes the working tree: checkout/switch, pull, merge, rebase, reset, cherry-pick, revert, stash. */
const WORKTREE_SIGNALS = new Set([
  'HEAD', // branch switch
  'ORIG_HEAD', // pull, merge, rebase, reset
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'logs/refs/stash', // stash push, pop, apply, drop
]);

/**
 * What a changed path means for git detection.
 * @param {string} fsPath
 * @returns {'signal' | 'reflog' | 'git' | null}
 *   'signal': git changed the working tree; 'reflog': HEAD moved, read the last entry to know why;
 *   'git': some other file in .git, ignore it; null: not inside a .git folder.
 */
function gitPathKind(fsPath) {
  const parts = fsPath.split(/[\\/]/);
  const i = parts.lastIndexOf('.git');
  if (i < 0) return null;
  const rel = parts.slice(i + 1).join('/');
  if (rel === 'logs/HEAD') return 'reflog';
  if (WORKTREE_SIGNALS.has(rel)) return 'signal';
  if (rel.startsWith('rebase-merge/') || rel.startsWith('rebase-apply/')) return 'signal';
  return 'git';
}

/**
 * Whether a HEAD reflog entry means git rewrote files. Commits don't (an agent committing its own
 * work must not hide that work); checkout, reset, merge, pull, rebase and the like do.
 * Entry format: "<old> <new> <name> <email> <time> <tz>\t<message>".
 * @param {string} line
 */
function reflogChangesFiles(line) {
  const tab = line.indexOf('\t');
  const msg = tab >= 0 ? line.slice(tab + 1) : '';
  if (!msg) return true; // can't tell: assume git, so git's changes are never counted as an agent's
  return !/^commit( \([^)]*\))?:/.test(msg);
}

module.exports = { gitPathKind, reflogChangesFiles };
