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

const tmpStore = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cat-test-'));

test('store: a held lock makes the save fail and keeps the unsaved numbers', () => {
  const dir = tmpStore();
  const s = new Store(dir, { lockWaitMs: 50 });
  fs.writeFileSync(s.lockFile, ''); // another window is saving
  bump(s.day('2026-12-07'), ['lines', 'manual'], 4);
  assert.throws(() => s.flush(), /locked/);
  assert.strictEqual(s.pending['2026-12-07'].lines.manual, 4);
  fs.unlinkSync(s.lockFile);
  s.flush();
  assert.strictEqual(new Store(dir).snapshot(true).days['2026-12-07'].lines.manual, 4);
  assert.ok(!fs.existsSync(s.lockFile), 'lock released');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a lock left by a crashed window is cleared', () => {
  const dir = tmpStore();
  const s = new Store(dir, { lockWaitMs: 50 });
  fs.writeFileSync(s.lockFile, '');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(s.lockFile, old, old);
  bump(s.day('2026-12-07'), ['saves'], 1);
  s.flush();
  assert.strictEqual(new Store(dir).snapshot(true).days['2026-12-07'].saves, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a save that must not wait fails at once when another window holds the lock', () => {
  const dir = tmpStore();
  const s = new Store(dir, { lockWaitMs: 5000 });
  fs.writeFileSync(s.lockFile, 'other');
  bump(s.day('2026-12-07'), ['saves'], 1);
  const t0 = Date.now();
  assert.throws(() => s.flush({ wait: false }), (err) => err.code === 'ELOCKED');
  assert.ok(Date.now() - t0 < 500, 'did not block');
  assert.strictEqual(s.pending['2026-12-07'].saves, 1, 'kept for the retry');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a window with nothing to save picks up totals saved by other windows', () => {
  const dir = tmpStore();
  const a = new Store(dir);
  const b = new Store(dir);
  b.flush(); // b has read the (empty) file once
  bump(a.day('2026-12-07'), ['saves'], 3);
  a.flush();
  b.flush();
  assert.strictEqual(b.dayTotals('2026-12-07').saves, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a window never deletes a lock another window took over', () => {
  const dir = tmpStore();
  const s = new Store(dir, { lockWaitMs: 50 });
  s.withLock(() => {
    fs.writeFileSync(s.lockFile, 'other-window-token'); // our lock was taken over while we worked
  });
  assert.strictEqual(fs.readFileSync(s.lockFile, 'utf8'), 'other-window-token', 'the other window keeps its lock');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a stale lock is only cleared by the window holding the takeover lock', () => {
  const dir = tmpStore();
  const s = new Store(dir, { lockWaitMs: 50 });
  const old = new Date(Date.now() - 60_000);
  fs.writeFileSync(s.lockFile, 'crashed');
  fs.utimesSync(s.lockFile, old, old);
  fs.writeFileSync(s.takeoverFile, 'other'); // another window is clearing it right now
  bump(s.day('2026-12-07'), ['saves'], 1);
  assert.throws(() => s.flush(), /locked/);
  assert.strictEqual(fs.readFileSync(s.lockFile, 'utf8'), 'crashed', 'left to the other window');
  fs.utimesSync(s.takeoverFile, old, old); // that window crashed mid-takeover
  s.flush();
  assert.strictEqual(new Store(dir).snapshot(true).days['2026-12-07'].saves, 1);
  assert.ok(!fs.existsSync(s.lockFile) && !fs.existsSync(s.takeoverFile), 'both locks released');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: reading for display never moves an invalid file; a save keeps it aside', () => {
  const dir = tmpStore();
  const s = new Store(dir);
  fs.writeFileSync(s.file, '{"days": {"2026-12-0'); // half-written
  assert.deepStrictEqual(s.snapshot(true).days, {});
  assert.strictEqual(fs.readFileSync(s.file, 'utf8'), '{"days": {"2026-12-0'); // untouched
  bump(s.day('2026-12-07'), ['saves'], 2);
  s.flush();
  const kept = fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));
  assert.strictEqual(kept.length, 1);
  assert.strictEqual(new Store(dir).snapshot(true).days['2026-12-07'].saves, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: reset deletes the file and pending numbers', () => {
  const dir = tmpStore();
  const s = new Store(dir);
  bump(s.day('2026-12-07'), ['saves'], 1);
  s.flush();
  bump(s.day('2026-12-07'), ['saves'], 1);
  s.reset();
  assert.ok(!fs.existsSync(s.file));
  assert.deepStrictEqual(s.snapshot(true).days, {});
  fs.rmSync(dir, { recursive: true, force: true });
});
