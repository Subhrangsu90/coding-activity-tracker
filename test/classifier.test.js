'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { classifyEdit, lineDiff, majoritySource, isReformat, isSkippedPath } = require('../src/classifier');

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

test('build caches, generated and temporary files changed on disk are skipped', () => {
  const none = new Set();
  // Angular's dev server rewrites bundled libraries here on every rebuild.
  assert.ok(isSkippedPath(String.raw`G:\app\.angular\cache\22.3.0\app\dev-server\vite\deps\pdfjs-dist.js`, none));
  assert.ok(isSkippedPath('/repo/node_modules/.vite/deps/react.js', none));
  assert.ok(isSkippedPath('/repo/.svelte-kit/output/client/app.js', none));
  // Written then renamed over the real file: counting them would count the lines twice.
  assert.ok(isSkippedPath('/repo/src/app.ts.903c00f93918', none));
  assert.ok(isSkippedPath('/repo/src/app.ts.tmp.1234.5678', none));
  assert.ok(isSkippedPath('/repo/src/app.ts~', none));
  assert.ok(isSkippedPath('/repo/src/app.ts.swp', none));
  assert.ok(isSkippedPath('/repo/tsconfig.app.tsbuildinfo', none));
  // The folders from the setting still apply.
  assert.ok(isSkippedPath('/repo/generated/api.ts', new Set(['generated'])));
  // Real source files are counted.
  assert.ok(!isSkippedPath(String.raw`G:\app\src\app\app.component.ts`, none));
  assert.ok(!isSkippedPath('/repo/src/cache.js', none));
  assert.ok(!isSkippedPath('/repo/src/deadbeef.ts', none));
  assert.ok(!isSkippedPath('/repo/README.md', none));
});
