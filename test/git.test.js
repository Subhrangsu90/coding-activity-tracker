'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { gitPathKind, reflogChangesFiles, branchFromHead, gitDirFromFile } = require('../src/git');

test('branch names from .git/HEAD', () => {
  assert.strictEqual(branchFromHead('ref: refs/heads/main\n'), 'main');
  assert.strictEqual(branchFromHead('ref: refs/heads/feature/login-page\n'), 'feature/login-page');
  assert.strictEqual(branchFromHead('1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b\n'), 'detached @ 1a2b3c4');
  assert.strictEqual(branchFromHead(''), null);
  assert.strictEqual(branchFromHead('garbage'), null);
});

test('.git files of worktrees and submodules point to the real git folder', () => {
  assert.strictEqual(gitDirFromFile('gitdir: ../.git/worktrees/feature\n'), '../.git/worktrees/feature');
  assert.strictEqual(gitDirFromFile('gitdir: C:/repo/.git/modules/lib\r\n'), 'C:/repo/.git/modules/lib');
  assert.strictEqual(gitDirFromFile('not a gitdir file'), null);
});

test('git paths: files that mean git changed the working tree', () => {
  assert.strictEqual(gitPathKind('/repo/.git/HEAD'), 'signal');
  assert.strictEqual(gitPathKind('C:\\repo\\.git\\ORIG_HEAD'), 'signal');
  assert.strictEqual(gitPathKind('/repo/.git/MERGE_HEAD'), 'signal');
  assert.strictEqual(gitPathKind('/repo/.git/logs/refs/stash'), 'signal');
  assert.strictEqual(gitPathKind('/repo/.git/rebase-merge/done'), 'signal');
  assert.strictEqual(gitPathKind('/repo/.git/logs/HEAD'), 'reflog');
});

test('git paths: other files in .git are ignored, files outside .git are not git', () => {
  assert.strictEqual(gitPathKind('/repo/.git/index'), 'git');
  assert.strictEqual(gitPathKind('/repo/.git/index.lock'), 'git');
  assert.strictEqual(gitPathKind('/repo/.git/refs/heads/main'), 'git');
  assert.strictEqual(gitPathKind('/repo/.git/objects/ab/cdef'), 'git');
  assert.strictEqual(gitPathKind('/repo/src/HEAD'), null);
  assert.strictEqual(gitPathKind('/repo/src/app.js'), null);
  assert.strictEqual(gitPathKind('/repo/.github/workflows/ci.yml'), null);
});

test('reflog: commits are not git changing files, checkouts and resets are', () => {
  const entry = (msg) => `a1b2 c3d4 Someone <s@example.com> 1765100000 +0530\t${msg}`;
  assert.strictEqual(reflogChangesFiles(entry('commit: fix parser')), false);
  assert.strictEqual(reflogChangesFiles(entry('commit (amend): fix parser')), false);
  assert.strictEqual(reflogChangesFiles(entry('commit (initial): first')), false);
  assert.strictEqual(reflogChangesFiles(entry('checkout: moving from main to feature')), true);
  assert.strictEqual(reflogChangesFiles(entry('reset: moving to HEAD~1')), true);
  assert.strictEqual(reflogChangesFiles(entry('pull: Fast-forward')), true);
  assert.strictEqual(reflogChangesFiles(entry('rebase (finish): returning to refs/heads/main')), true);
  assert.strictEqual(reflogChangesFiles(''), true); // unreadable: assume git
});
