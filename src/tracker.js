'use strict';
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const {
  classifyEdit,
  isSkippedPath,
  isTypingLike,
  lineDiff,
  nonBlankLines,
  nonWsLength,
  newlineCount,
  normalizeEol,
  majoritySource,
} = require('./classifier');
const { bump, setMax, dayKey } = require('./storage');
const { gitPathKind, reflogChangesFiles, branchFromHead, gitDirFromFile } = require('./git');
const log = require('./log');

const TRACKED_SCHEMES = new Set(['file', 'untitled', 'vscode-remote', 'vscode-notebook-cell', 'vscode-vfs']);
const SHADOW_MAX_CHARS = 2_000_000; // don't mirror huge files
const AI_ACCEPT_WINDOW_MS = 1500;
const SAVE_WINDOW_MS = 5000;
const DEEP_WORK_MS = 25 * 60_000;
const TICK_MS = 15_000;
const FLUSH_MS = 30_000;
const MIN_LINE_CHARS = 3; // a line counts once 3+ non-space characters were added to it
const EXTERNAL_DEBOUNCE_MS = 1500;
const LOCK_RETRY_MS = 500; // another window holds the save lock: retry after 0.5-1 s
const HEAD_TTL_MS = 10_000; // re-read a repository's current branch at most this often
const REPO_CACHE_MAX = 5000;
const GIT_WINDOW_MS = 3000; // disk changes from this long before a git signal on are git's
const OWN_WRITE_IGNORE_MS = 10_000; // watcher events can arrive a few seconds after we write
const EXTERNAL_BULK_LIMIT = 25; // more files than this at once = git checkout / install: skip
const EXTERNAL_QUEUE_MAX = 500;
const EXTERNAL_MAX_BYTES = 1_000_000;
const BASELINE_CACHE_LIMIT = 300;
const GIT_CHECK_TIMEOUT_MS = 5000;

const EXT_LANG = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascriptreact',
  '.ts': 'typescript', '.tsx': 'typescriptreact', '.py': 'python', '.java': 'java', '.c': 'c',
  '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.hpp': 'cpp', '.cs': 'csharp', '.go': 'go', '.rs': 'rust',
  '.rb': 'ruby', '.php': 'php', '.swift': 'swift', '.kt': 'kotlin', '.dart': 'dart', '.html': 'html',
  '.css': 'css', '.scss': 'scss', '.json': 'json', '.md': 'markdown', '.yml': 'yaml', '.yaml': 'yaml',
  '.sh': 'shellscript', '.ps1': 'powershell', '.sql': 'sql', '.vue': 'vue', '.svelte': 'svelte',
  '.xml': 'xml', '.lua': 'lua', '.r': 'r', '.scala': 'scala',
};

/**
 * Which of these files (all in one repository) git ignores. Resolves to [] when git is missing,
 * the folder isn't a repository, or git fails: then nothing is skipped.
 * @param {string} cwd a folder inside the repository
 * @param {string[]} files absolute paths
 * @returns {Promise<string[]>}
 */
function checkIgnore(cwd, files) {
  return new Promise((resolve) => {
    // Forward slashes on every platform; git echoes each ignored path back as it was given.
    const asGiven = new Map(files.map((f) => [f.replace(/\\/g, '/'), f]));
    const child = execFile(
      'git',
      ['check-ignore', '-z', '--stdin'],
      { cwd, timeout: GIT_CHECK_TIMEOUT_MS, windowsHide: true },
      (err, stdout) => {
        // Exit 1 means "none ignored". Anything else (no git, not a repository, timeout): skip nothing.
        if (err && /** @type {any} */ (err).code !== 1) return resolve([]);
        resolve(String(stdout).split('\0').filter((p) => asGiven.has(p)).map((p) => /** @type {string} */ (asGiven.get(p))));
      }
    );
    if (!child.stdin) return resolve([]);
    child.stdin.on('error', () => {}); // git exited early: the callback above still resolves
    child.stdin.end([...asGiven.keys()].join('\0') + '\0');
  });
}

/** The last line of a file, reading only its end (reflogs grow without limit). */
async function readLastLine(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const len = Math.min(size, 4096);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const lines = buf.toString('utf8').trimEnd().split('\n');
    return lines[lines.length - 1] || '';
  } finally {
    await fh.close();
  }
}

class ActivityTracker {
  /**
   * @param {vscode.ExtensionContext} context
   * @param {import('./storage').Store} store
   * @param {(reason: 'tick'|'flush'|'state') => void} onChange
   */
  constructor(context, store, onChange) {
    this.context = context;
    this.store = store;
    this.onChange = onChange || (() => {});
    this.paused = context.globalState.get('codingActivity.paused', false);

    this.anchor = 0; // last activity time still counting toward active time
    this.lastSeen = 0; // last activity time at all (for session breaks)
    this.sessionMs = 0;
    this.deepCounted = false;
    this.lastTick = Date.now();
    this.ctxLang = null;
    this.ctxProject = null;
    this.ctxBranch = null;
    this.repoCache = new Map(); // folder -> path of its repository's HEAD file, or null outside a repository
    this.headCache = new Map(); // HEAD file -> {branch, at}

    this.shadows = new Map(); // uri -> text mirror, to know what an edit replaced
    this.baselines = new Map(); // fsPath -> last known content of files not open
    this.lineAcc = new Map(); // uri -> line currently being written
    this.aiAcceptAt = 0;
    this.savingSince = new Map(); // uri -> time onWillSave fired
    this.debugStarts = new Map();
    this.externalQueue = new Map(); // fsPath -> {kind, at} of files changed on disk that aren't open
    this.externalFirstAt = 0; // time of the first change in the current batch
    this.lastGitAt = 0; // last time git changed the working tree (checkout, pull, reset, ...)
    this.agentAnchor = 0; // last AI agent edit, for agent time
    this.editChains = new Map(); // uri -> promise of edits waiting for a clipboard read, to record them in order
    this.reloadQueue = new Map(); // uri -> lines/chars of open documents reloaded from disk, awaiting the bulk check
    this.ignoredWrites = new Map(); // fsPath -> time until which watcher events for it are ignored (our own exports)
    this.externalOverflow = false;
    this.externalTimer = null;
    this.watcher = null;
    this.disposables = [];
  }

  start() {
    const ws = vscode.workspace;
    const win = vscode.window;
    for (const doc of ws.textDocuments) this.initShadow(doc);

    this.disposables.push(
      ws.onDidOpenTextDocument((d) => this.initShadow(d)),
      ws.onDidCloseTextDocument((d) => this.onClose(d)),
      ws.onDidChangeTextDocument((e) => this.safe(() => this.onDocChange(e))),
      ws.onWillSaveTextDocument((e) => this.onWillSave(e)),
      ws.onDidSaveTextDocument((d) => this.savingSince.delete(d.uri.toString())),
      win.onDidChangeActiveTextEditor(() => {
        this.finishAllLines();
        this.touch();
      }),
      win.onDidChangeTextEditorSelection((e) => {
        if (e.textEditor === win.activeTextEditor) this.touch();
      }),
      win.onDidChangeTextEditorVisibleRanges((e) => {
        if (e.textEditor === win.activeTextEditor) this.touch();
      }),
      win.onDidChangeWindowState((s) => this.onWindowState(s)),
      win.onDidOpenTerminal(() => this.count(['terminalsOpened'])),
      win.onDidChangeActiveTerminal(() => this.touch()),
      vscode.debug.onDidStartDebugSession((s) => {
        this.debugStarts.set(s.id, Date.now());
        this.count(['debugSessions']);
        this.touch();
      }),
      vscode.debug.onDidTerminateDebugSession((s) => {
        const start = this.debugStarts.get(s.id);
        this.debugStarts.delete(s.id);
        if (start && !this.paused) {
          const ms = Math.min(Date.now() - start, 8 * 3600_000);
          bump(this.day(Date.now()), ['debugMs'], ms);
        }
      }),
      ws.onDidChangeConfiguration((e) => {
        if (
          e.affectsConfiguration('codingActivity.trackExternalChanges') ||
          e.affectsConfiguration('codingActivity.excludedFolders')
        ) {
          this.setupWatcher();
        }
        if (e.affectsConfiguration('codingActivity')) this.onChange('state');
      })
    );

    this.setupWatcher();
    this.tickTimer = setInterval(() => this.safe(() => this.tick()), TICK_MS);
    this.flushTimer = setInterval(() => this.flush(), FLUSH_MS);
    this.touch();
  }

  // ---------------------------------------------------------------- helpers

  cfg() {
    return vscode.workspace.getConfiguration('codingActivity');
  }

  idleMs() {
    const m = Number(this.cfg().get('idleTimeoutMinutes', 3)) || 3;
    return Math.min(30, Math.max(1, m)) * 60_000;
  }

  day(now) {
    return this.store.day(dayKey(new Date(now)));
  }

  count(keys, n = 1) {
    if (this.paused) return;
    bump(this.day(Date.now()), keys, n);
    this.onChange('tick');
  }

  safe(fn) {
    try {
      fn();
    } catch (err) {
      log.error('Unexpected error', err);
    }
  }

  isTracked(doc) {
    return TRACKED_SCHEMES.has(doc.uri.scheme) && doc.languageId !== 'log';
  }

  projectFor(uri) {
    const folder = uri && vscode.workspace.getWorkspaceFolder(uri);
    return folder ? folder.name : vscode.workspace.name || 'No folder';
  }

  updateContext() {
    const ed = vscode.window.activeTextEditor;
    if (ed && this.isTracked(ed.document)) {
      this.ctxLang = ed.document.languageId;
      this.ctxProject = this.projectFor(ed.document.uri);
      this.ctxBranch = this.branchFor(ed.document.uri);
    } else {
      this.ctxLang = null;
      this.ctxProject = vscode.workspace.name || null;
      this.ctxBranch = null;
    }
  }

  /** The git branch of the repository a file is in, or null. Cached; cheap enough to call on every keystroke. */
  branchFor(uri) {
    if (!uri || uri.scheme !== 'file') return null;
    const head = this.headFileFor(path.dirname(uri.fsPath));
    if (!head) return null;
    const now = Date.now();
    let c = this.headCache.get(head);
    if (!c || now - c.at > HEAD_TTL_MS) {
      let content = '';
      try {
        content = fs.readFileSync(head, 'utf8');
      } catch {
        /* no HEAD: not a usable repository */
      }
      c = { branch: branchFromHead(content), at: now };
      this.headCache.set(head, c);
    }
    return c.branch;
  }

  /** Walk up from a folder to the repository's HEAD file (handles worktrees and submodules, whose .git is a file). */
  headFileFor(dir) {
    if (this.repoCache.has(dir)) return this.repoCache.get(dir);
    if (this.repoCache.size > REPO_CACHE_MAX) this.repoCache.clear();
    const visited = [];
    let found = null;
    for (let d = dir; ; ) {
      if (this.repoCache.has(d)) {
        found = this.repoCache.get(d);
        break;
      }
      visited.push(d);
      const dotGit = path.join(d, '.git');
      let st = null;
      try {
        st = fs.statSync(dotGit);
      } catch {
        /* not here */
      }
      if (st && st.isDirectory()) {
        found = path.join(dotGit, 'HEAD');
        break;
      }
      if (st && st.isFile()) {
        let gitDir = null;
        try {
          gitDir = gitDirFromFile(fs.readFileSync(dotGit, 'utf8'));
        } catch {
          /* unreadable */
        }
        if (gitDir) {
          found = path.join(path.resolve(d, gitDir), 'HEAD');
          break;
        }
      }
      const parent = path.dirname(d);
      if (parent === d) break;
      d = parent;
    }
    for (const v of visited) this.repoCache.set(v, found);
    return found;
  }

  // ------------------------------------------------------------------- time

  /** Register activity at `now`. Time between two activities counts if shorter than the idle timeout. */
  touch(now = Date.now(), ignoreFocus = false) {
    if (this.paused) return;
    if (!ignoreFocus && !vscode.window.state.focused) return;
    now = Math.max(now, this.lastSeen); // an edit recorded late never moves the clock back
    const idle = this.idleMs();
    if (this.anchor && now - this.anchor <= idle) this.creditTime(now - this.anchor, now);
    if (!this.lastSeen || now - this.lastSeen > idle) {
      this.finishAllLines();
      this.sessionMs = 0;
      this.deepCounted = false;
      bump(this.day(now), ['sessions'], 1);
    }
    this.anchor = now;
    this.lastSeen = now;
    this.updateContext();
    this.onChange('tick');
  }

  /**
   * Count time up to `now` when you leave (blur, pause, shutdown), then stop the clock.
   * Unlike touch(), this never starts a new session: leaving after a break is not coding.
   */
  closeOut(now = Date.now()) {
    if (this.paused) return;
    if (this.anchor && now - this.anchor <= this.idleMs()) {
      this.creditTime(now - this.anchor, now);
      this.lastSeen = now;
    }
    this.anchor = 0;
    this.updateContext();
    this.onChange('tick');
  }

  /** Call fn(day, hour, ms) for each clock hour between start and end: 23:50-00:10 is 10 minutes on each day. */
  forEachHour(start, end, fn) {
    for (let t = start; t < end; ) {
      const d = new Date(t);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const stop = Math.min(next, end);
      fn(this.day(t), String(d.getHours()), stop - t);
      t = stop;
    }
  }

  creditTime(delta, now) {
    if (delta <= 0) return;
    this.forEachHour(now - delta, now, (day, hour, part) => {
      bump(day, ['activeMs'], part);
      bump(day, ['hours', hour], part);
      if (this.ctxLang) bump(day, ['languages', this.ctxLang, 'ms'], part);
      if (this.ctxProject) bump(day, ['projects', this.ctxProject, 'ms'], part);
      if (this.ctxProject && this.ctxBranch) bump(day, ['projects', this.ctxProject, 'branches', this.ctxBranch, 'ms'], part);
    });
    const day = this.day(now);
    this.sessionMs += delta;
    setMax(day, 'longestSessionMs', this.sessionMs);
    if (!this.deepCounted && this.sessionMs >= DEEP_WORK_MS) {
      this.deepCounted = true;
      bump(day, ['deepWorkSessions'], 1);
    }
  }

  /** True while you count as coding: the window is focused and your last activity is within the idle timeout. */
  userActive(now) {
    return !!this.anchor && vscode.window.state.focused && now - this.lastSeen <= this.idleMs();
  }

  /**
   * Register an AI agent edit at time `t`. Time between two agent edits counts as agent time when it
   * is shorter than the idle timeout (the same rule as your own time) and you weren't coding then:
   * agent time never overlaps your active time, so the two can be added up.
   */
  agentActivity(t) {
    if (this.paused) return;
    const prev = this.agentAnchor;
    if (t <= prev) return; // already covered (disk changes are recorded a moment late)
    this.agentAnchor = t;
    if (!prev || t - prev > this.idleMs() || this.userActive(t)) return;
    const start = Math.max(prev, this.lastSeen); // your time ends at your last activity
    if (t <= start) return;
    this.forEachHour(start, t, (day, hour, part) => {
      bump(day, ['agentMs'], part);
      bump(day, ['agentHours', hour], part);
    });
  }

  onWindowState(state) {
    if (state.focused) {
      this.touch();
    } else {
      this.closeOut(); // count up to the moment you left; time away doesn't count
      this.finishAllLines();
      this.flush();
    }
  }

  tick() {
    const now = Date.now();
    const delta = Math.min(now - this.lastTick, 2 * TICK_MS); // a sleeping laptop doesn't count
    this.lastTick = now;
    if (this.paused) return;
    if (vscode.window.state.focused) bump(this.day(now), ['focusedMs'], delta);
    if (this.lastSeen && now - this.lastSeen > this.idleMs()) {
      this.finishAllLines();
      this.anchor = 0;
    }
    this.onChange('tick');
  }

  // ------------------------------------------------------------------ edits

  initShadow(doc) {
    if (!this.isTracked(doc)) return;
    const text = doc.getText();
    if (text.length <= SHADOW_MAX_CHARS) this.shadows.set(doc.uri.toString(), text);
  }

  applyShadow(doc, key, shadow, changes) {
    let s = shadow;
    const ordered = [...changes].sort((a, b) => b.offset - a.offset);
    for (const c of ordered) s = s.slice(0, c.offset) + c.rawText + s.slice(c.offset + c.rangeLength);
    if (changes.length > 1 && s.length !== doc.getText().length) s = doc.getText(); // resync
    if (s.length > SHADOW_MAX_CHARS) this.shadows.delete(key);
    else this.shadows.set(key, s);
  }

  onWillSave(e) {
    const key = e.document.uri.toString();
    this.savingSince.set(key, Date.now());
    if (e.reason === vscode.TextDocumentSaveReason.Manual) this.count(['saves']);
  }

  onClose(doc) {
    const key = doc.uri.toString();
    this.finishLine(key);
    const shadow = this.shadows.get(key);
    if (shadow !== undefined && doc.uri.scheme === 'file') this.setBaseline(doc.uri.fsPath, shadow);
    this.shadows.delete(key);
    this.savingSince.delete(key);
  }

  onDocChange(e) {
    const doc = e.document;
    if (!e.contentChanges.length || !this.isTracked(doc)) return;
    const key = doc.uri.toString();
    const shadow = this.shadows.get(key);
    const changes = e.contentChanges.map((c) => ({
      text: normalizeEol(c.text),
      removed: shadow !== undefined ? normalizeEol(shadow.substr(c.rangeOffset, c.rangeLength)) : null,
      line: c.range.start.line,
      offset: c.rangeOffset,
      rangeLength: c.rangeLength,
      rawText: c.text,
    }));
    if (shadow !== undefined) this.applyShadow(doc, key, shadow, changes);
    if (this.paused) return;

    const isUndoRedo =
      e.reason === vscode.TextDocumentChangeReason.Undo || e.reason === vscode.TextDocumentChangeReason.Redo;
    if (!doc.isDirty && !isUndoRedo) {
      // VS Code reloaded an open file from disk (git checkout/pull, a tool or agent writing the file).
      // Any edit in the editor leaves the document dirty, so this isn't typing, a paste, or AI in the editor.
      this.queueReload(doc, key, changes);
      return;
    }

    const now = Date.now();
    const win = vscode.window;
    const isActiveEditor = !!win.activeTextEditor && win.activeTextEditor.document === doc;
    const windowFocused = win.state.focused;
    const aiAcceptPending = isActiveEditor && now - this.aiAcceptAt < AI_ACCEPT_WINDOW_MS;
    if (aiAcceptPending) this.aiAcceptAt = 0;
    const savingAt = this.savingSince.get(key);

    const ev = {
      changes,
      isActiveEditor,
      windowFocused,
      aiAcceptPending,
      isUndoRedo,
      inSaveWindow: !!savingAt && now - savingAt < SAVE_WINDOW_MS,
      clipboard: null,
    };
    const meta = { now, key, lang: doc.languageId, project: this.projectFor(doc.uri), branch: this.branchFor(doc.uri) };

    const needsClipboard =
      isActiveEditor && windowFocused && !aiAcceptPending && !ev.isUndoRedo && changes.some((c) => !isTypingLike(c.text));
    const prev = this.editChains.get(key);
    if (!needsClipboard && !prev) {
      this.recordEdit(ev, meta);
      return;
    }
    // Reading the clipboard is async. Edits to this document wait for it, so they are recorded in order.
    const clip = needsClipboard ? vscode.env.clipboard.readText().then(normalizeEol, () => null) : null;
    const done = (prev || Promise.resolve())
      .then(() => clip)
      .then((t) => {
        if (needsClipboard) ev.clipboard = t;
        this.safe(() => this.recordEdit(ev, meta));
      });
    this.editChains.set(key, done);
    done.then(() => {
      if (this.editChains.get(key) === done) this.editChains.delete(key);
    });
  }

  recordEdit(ev, meta) {
    const source = classifyEdit(ev);
    const day = this.day(meta.now);

    if (source === 'undo') bump(day, ['undoRedo'], 1);
    if (source !== 'undo' && source !== 'ignore') {
      const inserted = ev.changes.map((c) => c.text).join('');
      const removed = ev.changes.map((c) => c.removed || '').join('');
      bump(day, ['deletedChars'], nonWsLength(removed));
      bump(day, ['deletedLines'], Math.max(0, newlineCount(removed) - newlineCount(inserted)));

      if (source !== 'delete') {
        const chars = nonWsLength(inserted);
        bump(day, ['chars', source], chars);
        bump(day, ['languages', meta.lang, 'chars', source], chars);
        if (source === 'manual') bump(day, ['keystrokes'], 1);
        else bump(day, ['inserts', source], 1);
        this.countLines(source, ev, meta);
      } else if (ev.isActiveEditor) {
        for (const c of ev.changes) this.accRemove(meta.key, c.line, c.removed);
      }
    }
    const fromAgent = source === 'agent' || (source === 'delete' && !(ev.isActiveEditor && ev.windowFocused));
    if (fromAgent) this.agentActivity(meta.now);
    if (ev.isActiveEditor && ev.windowFocused) this.touch(meta.now);
    else this.onChange('tick');
  }

  /**
   * Lines are attributed when they're finished. While you type on a line, the
   * characters each source added to it are summed; when you press Enter or move
   * on, the line goes to whichever source wrote most of it. Multi-line blocks
   * (AI completions, pastes, agent edits) count their new lines directly.
   */
  countLines(source, ev, meta) {
    const { changes } = ev;
    const blockMode = !ev.isActiveEditor || source === 'agent' || (changes.length > 1 && source !== 'manual');
    if (blockMode) {
      let added = 0;
      for (const c of changes) added += lineDiff(c.removed || '', c.text).added;
      this.creditLines(source, added, meta);
      return;
    }
    // Single change, or multi-cursor typing (count it once, on the first cursor).
    const c = changes.reduce((a, b) => (b.offset < a.offset ? b : a));
    const segs = c.text.split('\n');
    this.accRemove(meta.key, c.line, c.removed); // typing over a selection
    this.accAdd(meta, c.line, source, segs[0]);
    if (segs.length > 1) {
      this.finishLine(meta.key);
      if (segs.length > 2) {
        const middle = segs.slice(1, -1).join('\n');
        this.creditLines(source, lineDiff(c.removed || '', middle).added, meta);
      }
      this.accAdd(meta, c.line + segs.length - 1, source, segs[segs.length - 1]);
    }
  }

  accAdd(meta, line, source, text) {
    let acc = this.lineAcc.get(meta.key);
    if (acc && acc.line !== line) {
      this.finishLine(meta.key);
      acc = undefined;
    }
    if (!acc) {
      acc = { line, chars: {}, lang: meta.lang, project: meta.project, branch: meta.branch };
      this.lineAcc.set(meta.key, acc);
    }
    const n = nonWsLength(text);
    if (n) acc.chars[source] = (acc.chars[source] || 0) + n;
  }

  /**
   * Text deleted from the line being written takes back what was counted for it, from every source
   * in proportion. Typing a line and deleting it again then leaves nothing to count.
   */
  accRemove(key, line, removed) {
    const acc = this.lineAcc.get(key);
    if (!acc || acc.line !== line || !removed) return;
    const n = nonWsLength(removed);
    const total = Object.values(acc.chars).reduce((a, b) => a + b, 0);
    if (!n || !total) return;
    const keep = Math.max(0, total - n) / total;
    for (const s of Object.keys(acc.chars)) acc.chars[s] *= keep;
  }

  finishLine(key) {
    const acc = this.lineAcc.get(key);
    if (!acc) return;
    this.lineAcc.delete(key);
    const src = majoritySource(acc.chars, MIN_LINE_CHARS);
    if (src) this.creditLines(src, 1, { now: Date.now(), lang: acc.lang, project: acc.project, branch: acc.branch });
  }

  finishAllLines() {
    for (const key of [...this.lineAcc.keys()]) this.finishLine(key);
  }

  creditLines(source, n, meta) {
    if (!n || this.paused) return;
    const day = this.day(meta.now);
    bump(day, ['lines', source], n);
    if (meta.lang) bump(day, ['languages', meta.lang, 'lines', source], n);
    if (meta.project) bump(day, ['projects', meta.project, 'lines', source], n);
    if (meta.project && meta.branch) bump(day, ['projects', meta.project, 'branches', meta.branch, 'lines', source], n);
  }

  // ------------------------------------------------------ AI accept (Tab key)

  markAiAccept() {
    this.aiAcceptAt = Date.now();
  }

  // ------------------------------------------------- on-disk (external) edits

  setupWatcher() {
    if (this.watcher) {
      this.watcher.dispose();
      this.watcher = null;
    }
    if (!this.cfg().get('trackExternalChanges', true)) return;
    if (!vscode.workspace.workspaceFolders || !vscode.workspace.workspaceFolders.length) return;
    this.watcher = vscode.workspace.createFileSystemWatcher('**/*', false, false, true);
    this.watcher.onDidCreate((uri) => this.queueExternal(uri, 'create'));
    this.watcher.onDidChange((uri) => this.queueExternal(uri, 'change'));
  }

  isExcludedPath(uri) {
    return isSkippedPath(uri.fsPath, new Set(this.cfg().get('excludedFolders', [])));
  }

  /**
   * The files that git ignores (build output, caches, generated code): nobody wrote them. One
   * `git check-ignore` per repository. Without git, or outside a repository, nothing is ignored.
   * @param {string[]} paths
   * @returns {Promise<Set<string>>}
   */
  async gitIgnored(paths) {
    /** @type {Map<string, string[]>} */
    const byRepo = new Map();
    for (const p of paths) {
      const head = this.headFileFor(path.dirname(p));
      if (!head) continue;
      if (!byRepo.has(head)) byRepo.set(head, []);
      byRepo.get(head).push(p);
    }
    const ignored = new Set();
    await Promise.all(
      [...byRepo.values()].map(async (files) => {
        for (const p of await checkIgnore(path.dirname(files[0]), files)) ignored.add(p);
      })
    );
    return ignored;
  }

  /** Ignore watcher events for a file this extension writes itself (an export), so it isn't counted as your code. */
  ignoreOwnWrite(fsPath) {
    const now = Date.now();
    for (const [p, until] of this.ignoredWrites) if (until <= now) this.ignoredWrites.delete(p);
    this.ignoredWrites.set(fsPath, now + OWN_WRITE_IGNORE_MS);
    this.baselines.delete(fsPath);
  }

  queueExternal(uri, kind) {
    if (this.paused || uri.scheme !== 'file') return;
    const git = gitPathKind(uri.fsPath);
    if (git) {
      this.onGitFile(uri.fsPath, git);
      return;
    }
    if (this.isExcludedPath(uri)) return;
    if ((this.ignoredWrites.get(uri.fsPath) || 0) > Date.now()) return; // our own export
    const key = uri.toString();
    if (vscode.workspace.textDocuments.some((d) => d.uri.toString() === key)) return; // editor events cover it
    const now = Date.now();
    this.noteExternal(now);
    if (!this.externalOverflow) {
      const prev = this.externalQueue.get(uri.fsPath);
      this.externalQueue.set(uri.fsPath, { kind: prev && prev.kind === 'create' ? 'create' : kind, at: now });
    }
    this.scheduleExternal();
  }

  /** Start or extend the current batch of disk changes. */
  noteExternal(now) {
    if (!this.externalQueue.size && !this.reloadQueue.size) this.externalFirstAt = now;
    if (this.externalQueue.size + this.reloadQueue.size >= EXTERNAL_QUEUE_MAX) this.externalOverflow = true;
  }

  scheduleExternal() {
    clearTimeout(this.externalTimer);
    this.externalTimer = setTimeout(() => this.safe(() => this.processExternal()), EXTERNAL_DEBOUNCE_MS);
  }

  /** A file in a .git folder changed. Remember when git last rewrote working files. */
  onGitFile(fsPath, kind) {
    const at = Date.now();
    const mark = () => {
      this.lastGitAt = Math.max(this.lastGitAt, at);
      // Give a pending batch the full debounce again, so git's last files land in it before it's judged.
      if (this.externalQueue.size || this.reloadQueue.size) this.scheduleExternal();
    };
    if (kind === 'signal') {
      // A branch switch, or a new repository: forget cached repositories and branches.
      this.repoCache.clear();
      this.headCache.clear();
      mark();
    }
    else if (kind === 'reflog') {
      if (this.externalQueue.size || this.reloadQueue.size) this.scheduleExternal(); // hold the batch while we read
      readLastLine(fsPath).then(
        (line) => reflogChangesFiles(line) && mark(),
        () => mark() // unreadable: assume git, so git's changes are never counted as an agent's
      );
    }
  }

  /**
   * An open document was reloaded from disk. Count it like a change to a file that isn't open,
   * in the same batch, so a checkout that touches open and closed files is skipped as a whole.
   */
  queueReload(doc, key, changes) {
    this.finishLine(key);
    if (!this.cfg().get('trackExternalChanges', true) || this.isExcludedPath(doc.uri)) return;
    let added = 0;
    let removedChars = 0;
    let insertedChars = 0;
    for (const c of changes) {
      added += lineDiff(c.removed || '', c.text).added;
      removedChars += nonWsLength(c.removed || '');
      insertedChars += nonWsLength(c.text);
    }
    const now = Date.now();
    this.noteExternal(now);
    const prev = this.reloadQueue.get(key);
    const entry = prev || {
      added: 0,
      chars: 0,
      fsPath: doc.uri.scheme === 'file' ? doc.uri.fsPath : null,
      lang: doc.languageId,
      project: this.projectFor(doc.uri),
      branch: this.branchFor(doc.uri),
    };
    entry.added += added;
    entry.chars += insertedChars - removedChars;
    entry.at = now;
    if (!this.externalOverflow) this.reloadQueue.set(key, entry);
    this.scheduleExternal();
  }

  /**
   * Judge a batch of disk changes once they have settled:
   * - git touched the working tree around then (checkout, pull, reset, stash...): not new code, skip it;
   * - more than EXTERNAL_BULK_LIMIT files at once (install, build, clone): skip it;
   * - files git ignores (build output, caches): skip them;
   * - otherwise an AI agent or another tool wrote them: AI agent lines, and agent time.
   */
  processExternal() {
    const batch = [...this.externalQueue];
    const reloads = [...this.reloadQueue.values()];
    const overflow = this.externalOverflow;
    const fromGit = this.lastGitAt >= this.externalFirstAt - GIT_WINDOW_MS;
    this.externalQueue.clear();
    this.reloadQueue.clear();
    this.externalOverflow = false;
    if (overflow || batch.length + reloads.length > EXTERNAL_BULK_LIMIT) {
      for (const [p] of batch) this.baselines.delete(p);
      return;
    }
    if (fromGit) {
      // Keep closed files' baselines current, so the next agent change to them is measured from git's version.
      for (const [p, e] of batch) this.processExternalFile(p, e.kind, false).catch(() => {});
      return;
    }
    if (this.paused) return;
    const paths = [...batch.map(([p]) => p), ...reloads.map((r) => r.fsPath).filter(Boolean)];
    this.gitIgnored(paths)
      .then((ignored) => this.countExternal(batch, reloads, ignored))
      .catch((err) => log.error('Could not count disk changes', err));
  }

  /**
   * Credit a settled batch of disk changes, leaving out files git ignores.
   * @param {[string, {kind: string, at: number}][]} batch
   * @param {any[]} reloads
   * @param {Set<string>} ignored
   */
  countExternal(batch, reloads, ignored) {
    if (this.paused) return;
    for (const [p] of batch) if (ignored.has(p)) this.baselines.delete(p);
    const files = batch.filter(([p]) => !ignored.has(p));
    const opened = reloads.filter((r) => !(r.fsPath && ignored.has(r.fsPath)));
    if (ignored.size) log.info(`Skipped ${ignored.size} git-ignored file(s) changed on disk`);
    const times = [...files.map(([, e]) => e.at), ...opened.map((r) => r.at)].sort((a, b) => a - b);
    for (const t of times) this.agentActivity(t);
    for (const r of opened) {
      if (!r.added) continue;
      this.creditDiskLines(r.added, Math.max(0, r.chars), { now: r.at, lang: r.lang, project: r.project, branch: r.branch });
    }
    if (opened.length) this.onChange('tick');
    for (const [p, e] of files) {
      this.processExternalFile(p, e.kind, true, e.at).catch((err) => {
        if (err.code !== 'ENOENT') log.warn(`Could not read changed file ${p}: ${err.message}`); // deleted meanwhile is normal
      });
    }
  }

  /** Lines an agent or tool wrote straight to disk. */
  creditDiskLines(added, chars, meta) {
    const day = this.day(meta.now);
    bump(day, ['chars', 'agent'], chars);
    bump(day, ['languages', meta.lang, 'chars', 'agent'], chars);
    bump(day, ['inserts', 'agent'], 1);
    this.creditLines('agent', added, meta);
  }

  async processExternalFile(fsPath, kind, count = true, at = Date.now()) {
    const stat = await fs.promises.stat(fsPath);
    if (!stat.isFile() || stat.size > EXTERNAL_MAX_BYTES) return;
    const buf = await fs.promises.readFile(fsPath);
    if (buf.subarray(0, 8000).includes(0)) return; // binary
    const text = normalizeEol(buf.toString('utf8'));
    const base = this.baselines.get(fsPath);
    this.setBaseline(fsPath, text);

    let added;
    let chars;
    if (base !== undefined) {
      added = lineDiff(base, text).added;
      chars = Math.max(0, nonWsLength(text) - nonWsLength(base));
    } else if (kind === 'create') {
      added = nonBlankLines(text);
      chars = nonWsLength(text);
    } else {
      return; // first time we see this file: remember it, count from the next change
    }
    if (!count || !added || this.paused) return;
    const ext = path.extname(fsPath).toLowerCase();
    this.creditDiskLines(added, chars, {
      now: at,
      lang: EXT_LANG[ext] || (ext ? ext.slice(1) : 'plaintext'),
      project: this.projectFor(vscode.Uri.file(fsPath)),
      branch: this.branchFor(vscode.Uri.file(fsPath)),
    });
    this.onChange('tick');
  }

  setBaseline(fsPath, text) {
    if (text.length > EXTERNAL_MAX_BYTES) return;
    this.baselines.delete(fsPath);
    this.baselines.set(fsPath, text);
    if (this.baselines.size > BASELINE_CACHE_LIMIT) this.baselines.delete(this.baselines.keys().next().value);
  }

  // ---------------------------------------------------------------- control

  async togglePause() {
    if (!this.paused) {
      this.closeOut();
      this.finishAllLines();
      this.flush();
    }
    this.paused = !this.paused;
    this.anchor = 0;
    await this.context.globalState.update('codingActivity.paused', this.paused);
    this.onChange('state');
    return this.paused;
  }

  /** Save pending stats. `notify: false` is for callers that are themselves reacting to a flush (the dashboard). */
  flush(notify = true) {
    try {
      this.store.flush({ wait: false }); // never block the editor waiting for another window's save
      if (this.saveFailures >= 3) log.info('Saving stats works again.');
      this.saveFailures = 0;
      if (notify) this.onChange('flush');
    } catch (err) {
      if (err.code === 'ELOCKED' && !this.lockRetries) {
        // Another window is saving right now; that takes milliseconds. Try again shortly.
        this.lockRetries = 1;
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
          this.safe(() => this.flush(notify));
          this.lockRetries = 0;
        }, LOCK_RETRY_MS + Math.random() * LOCK_RETRY_MS);
        return;
      }
      // Unsaved numbers stay in memory and are retried at the next flush.
      this.saveFailures = (this.saveFailures || 0) + 1;
      log.error(`Could not save stats (attempt ${this.saveFailures})`, err);
      if (this.saveFailures === 3 && !this.warnedSave) {
        this.warnedSave = true; // once per session
        vscode.window
          .showWarningMessage(`Coding Activity can't save your stats: ${err.message}. It will keep retrying.`, 'Show Log')
          .then((pick) => pick && log.show());
      }
    }
  }

  dispose() {
    clearInterval(this.tickTimer);
    clearInterval(this.flushTimer);
    clearTimeout(this.externalTimer);
    clearTimeout(this.retryTimer);
    this.closeOut();
    this.finishAllLines();
    if (this.watcher) this.watcher.dispose();
    for (const d of this.disposables) d.dispose();
    try {
      this.store.flush();
    } catch (err) {
      log.error('Could not save stats on shutdown', err);
    }
  }
}

module.exports = { ActivityTracker };
