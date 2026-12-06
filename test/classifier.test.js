'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classifyEdit, lineDiff, majoritySource, isReformat } = require('../src/classifier');
const { Store, bump, addInto } = require('../src/storage');
const os = require('os');
const path = require('path');
const fs = require('fs');

const base = { isActiveEditor: true, windowFocused: true, aiAcceptPending: false, clipboard: null, inSaveWindow: false, isUndoRedo: false };
const ev = (changes, extra = {}) => ({ ...base, ...extra, changes: changes.map((c) => (typeof c === 'string' ? { text: c, removed: '' } : c)) });

test('single keystrokes are manual', () => {
  assert.strictEqual(classifyEdit(ev(['a'])), 'manual');
  assert.strictEqual(classifyEdit(ev(['\n    '])), 'manual'); // Enter + indent
  assert.strictEqual(classifyEdit(ev(['()'])), 'manual'); // auto-close
  assert.strictEqual(classifyEdit(ev(['</div>'])), 'manual'); // auto-close tag
  assert.strictEqual(classifyEdit(ev(['x', 'x', 'x'])), 'manual'); // multi-cursor
});

test('IntelliSense token completion is manual', () => {
  assert.strictEqual(classifyEdit(ev([{ text: 'addEventListener', removed: 'add' }])), 'manual');
  assert.strictEqual(classifyEdit(ev(['toString()'])), 'manual');
});

test('clipboard match is paste', () => {
  const clip = 'function a() {\n  return 1;\n}';
  assert.strictEqual(classifyEdit(ev([clip], { clipboard: clip })), 'paste');
  // auto-indented paste still matches
  assert.strictEqual(classifyEdit(ev(['function a() {\n      return 1;\n    }'], { clipboard: clip })), 'paste');
  // one clipboard line per cursor
  assert.strictEqual(classifyEdit(ev(['foo', 'bar'], { clipboard: 'foo\nbar' })), 'paste');
});

test('large non-clipboard insert in active editor is AI', () => {
  assert.strictEqual(classifyEdit(ev(['const total = items.reduce((s, x) => s + x.price, 0);'])), 'ai');
  assert.strictEqual(classifyEdit(ev(['if (x) {\n  y();\n}'], { clipboard: 'something else' })), 'ai');
});

test('Tab-accepted inline suggestion is AI even if short', () => {
  assert.strictEqual(classifyEdit(ev(['ab'], { aiAcceptPending: true })), 'ai');
});

test('edits to a non-active document are agent edits', () => {
  assert.strictEqual(classifyEdit(ev(['const x = 1;\n'], { isActiveEditor: false })), 'agent');
  assert.strictEqual(classifyEdit(ev(['a'], { windowFocused: false })), 'agent');
});

test('rename refactor in other files is ignored', () => {
  assert.strictEqual(classifyEdit(ev([{ text: 'newName', removed: 'oldName' }], { isActiveEditor: false })), 'ignore');
});

test('reformat, save-time edits, undo, deletions', () => {
  const removed = "const a = {b:1}\nfoo( 'x' )";
  const inserted = 'const a = { b: 1 };\nfoo("x");';
  assert.ok(isReformat([{ text: inserted, removed }]));
  assert.strictEqual(classifyEdit(ev([{ text: inserted, removed }])), 'ignore');
  assert.strictEqual(classifyEdit(ev(['x = 1;\n'], { inSaveWindow: true })), 'ignore');
  assert.strictEqual(classifyEdit(ev(['a'], { isUndoRedo: true })), 'undo');
  assert.strictEqual(classifyEdit(ev([{ text: '', removed: 'abc' }])), 'delete');
  assert.strictEqual(classifyEdit(ev(['  ', '  '])), 'ignore'); // re-indent
});

test('lineDiff ignores unchanged and blank lines', () => {
  assert.deepStrictEqual(lineDiff('a\nb\nc', 'a\nB\nc\n\nd'), { added: 2, deleted: 1 });
  assert.deepStrictEqual(lineDiff('', 'x\n\ny\n'), { added: 2, deleted: 0 });
  assert.deepStrictEqual(lineDiff('  x', 'x'), { added: 0, deleted: 0 });
});

test('majoritySource picks the writer of most characters, with a minimum', () => {
  assert.strictEqual(majoritySource({ manual: 7, ai: 30 }, 3), 'ai');
  assert.strictEqual(majoritySource({ manual: 5 }, 3), 'manual');
  assert.strictEqual(majoritySource({ manual: 2 }, 3), null);
});

test('store merges deltas from several windows into one file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-test-'));
  const w1 = new Store(dir);
  const w2 = new Store(dir);
  bump(w1.day('2026-12-07'), ['lines', 'manual'], 10);
  bump(w1.day('2026-12-07'), ['activeMs'], 1000);
  w1.day('2026-12-07').longestSessionMs = 500;
  w1.flush();
  bump(w2.day('2026-12-07'), ['lines', 'manual'], 5);
  bump(w2.day('2026-12-07'), ['lines', 'ai'], 3);
  w2.day('2026-12-07').longestSessionMs = 300;
  w2.flush();
  const d = new Store(dir).snapshot(true).days['2026-12-07'];
  assert.deepStrictEqual(d.lines, { manual: 15, ai: 3 });
  assert.strictEqual(d.activeMs, 1000);
  assert.strictEqual(d.longestSessionMs, 500); // max, not sum
  fs.rmSync(dir, { recursive: true, force: true });
});

test('unsafe keys cannot pollute prototypes', () => {
  const o = {};
  bump(o, ['projects', '__proto__', 'ms'], 5);
  addInto(o, JSON.parse('{"__proto__": {"polluted": 1}}'));
  assert.strictEqual({}.polluted, undefined);
  assert.strictEqual(o.projects.___proto__.ms, 5);
});
