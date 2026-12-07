'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Data lives in one JSON file in the extension's global storage folder:
 *   { version: 1, days: { "2026-12-07": { activeMs, lines: {manual, ai, ...}, ... } } }
 * Each VS Code window keeps its own unsaved deltas in memory and adds them to
 * the file every 30 s (read, add, write). The read-add-write runs under a lock
 * file, so several open windows don't overwrite each other's numbers.
 *
 * Only a save (under the lock) may move an unreadable file aside; reads for
 * display never touch the file, so a half-written file seen by another window
 * can't cost the history.
 */

const MAX_KEYS = new Set(['longestSessionMs']);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const LOCK_STALE_MS = 10_000; // a lock older than this was left by a crashed window
const LOCK_WAIT_MS = 1_000;
const READ_RETRIES = 3;

/** Block for `ms` (the store is synchronous so a save can't interleave with edits). */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function newToken() {
  return `${process.pid}-${crypto.randomBytes(8).toString('hex')}`;
}

/** Create `file` holding `token` if it doesn't exist. True if this call created it. */
function createLock(file, token) {
  let fd;
  try {
    fd = fs.openSync(file, 'wx');
  } catch (err) {
    if (err.code === 'EEXIST') return false;
    throw err;
  }
  try {
    fs.writeSync(fd, token);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

/** True if `file` exists and is older than LOCK_STALE_MS. */
function isStale(file) {
  try {
    return Date.now() - fs.statSync(file).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false; // gone: the caller tries to create it again
  }
}

/** Delete `file` if it still holds `token` (or always, when token is null: a lock found stale). */
function releaseLock(file, token) {
  try {
    if (token !== null && fs.readFileSync(file, 'utf8') !== token) return; // taken over: not ours anymore
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
}

function safeKey(k) {
  k = String(k);
  return UNSAFE_KEYS.has(k) ? `_${k}` : k;
}

function dayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** obj[k1][k2]...[kn] += n, creating objects along the way. */
function bump(obj, keys, n) {
  if (!n) return;
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = safeKey(keys[i]);
    if (!o[k] || typeof o[k] !== 'object') o[k] = {};
    o = o[k];
  }
  const last = safeKey(keys[keys.length - 1]);
  o[last] = (o[last] || 0) + n;
}

function setMax(obj, key, v) {
  if (v > (obj[key] || 0)) obj[key] = v;
}

/** Deep-add numeric leaves of `delta` into `target` (max for MAX_KEYS). */
function addInto(target, delta) {
  for (const [rawKey, v] of Object.entries(delta)) {
    const k = safeKey(rawKey);
    if (typeof v === 'number') {
      if (MAX_KEYS.has(k)) target[k] = Math.max(target[k] || 0, v);
      else target[k] = (target[k] || 0) + v;
    } else if (v && typeof v === 'object') {
      if (!target[k] || typeof target[k] !== 'object') target[k] = {};
      addInto(target[k], v);
    }
  }
  return target;
}

function emptyData() {
  return { version: 1, days: {} };
}

class Store {
  /**
   * @param {string} dir
   * @param {{lockWaitMs?: number}} [opts]
   */
  constructor(dir, opts = {}) {
    this.dir = dir;
    this.file = path.join(dir, 'activity.json');
    this.lockFile = `${this.file}.lock`;
    this.takeoverFile = `${this.file}.lock-takeover`;
    this.lockWaitMs = opts.lockWaitMs ?? LOCK_WAIT_MS;
    this.pending = {};
    this.cache = null;
  }

  /** The in-memory delta for a day; add to it with bump(). */
  day(key) {
    return this.pending[key] || (this.pending[key] = {});
  }

  /** Parsed file, empty data if there is no file yet, or null if the content isn't valid. Throws on I/O errors. */
  readRaw() {
    let text;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return emptyData();
      throw err;
    }
    try {
      const data = JSON.parse(text);
      if (data && data.days && typeof data.days === 'object' && !Array.isArray(data.days)) return data;
    } catch {
      /* invalid JSON */
    }
    return null;
  }

  /** Read for display. Never changes the file; falls back to the last good copy. */
  readForView() {
    try {
      const data = this.readRaw();
      if (data) return data;
    } catch {
      /* busy or unreadable right now */
    }
    return this.cache || emptyData();
  }

  /** Read before a save; call only while holding the lock. A file that stays invalid is kept aside, not overwritten. */
  readForWrite() {
    for (let i = 0; i < READ_RETRIES; i++) {
      const data = this.readRaw(); // I/O errors propagate: the save is retried at the next flush
      if (data) return data;
      sleepSync(50);
    }
    try {
      fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
    } catch {
      /* nothing to back up */
    }
    return emptyData();
  }

  /**
   * Run `fn` while holding the lock file shared by all VS Code windows.
   * The lock holds a token unique to this attempt, so a window only ever deletes its own lock.
   */
  withLock(fn, wait = true) {
    fs.mkdirSync(this.dir, { recursive: true });
    const token = newToken();
    const deadline = Date.now() + (wait ? this.lockWaitMs : 0);
    for (;;) {
      if (createLock(this.lockFile, token)) break;
      if (isStale(this.lockFile) && this.clearStaleLock()) continue;
      if (Date.now() >= deadline) {
        const err = new Error('the stats file is locked by another VS Code window');
        err.code = 'ELOCKED';
        throw err;
      }
      sleepSync(20);
    }
    try {
      return fn();
    } finally {
      releaseLock(this.lockFile, token);
    }
  }

  /**
   * Delete a lock left by a crashed window. Checking its age and deleting it are two steps, so two
   * windows could otherwise both see it as stale, and the second would delete the fresh lock the first
   * just made. Only the window holding the takeover lock may delete, after checking the age again.
   * Returns true if the caller should retry at once.
   */
  clearStaleLock() {
    const token = newToken();
    if (!createLock(this.takeoverFile, token)) {
      // Another window is clearing it. A takeover lock that is itself old was left by a crash mid-takeover.
      if (isStale(this.takeoverFile)) releaseLock(this.takeoverFile, null);
      return false;
    }
    try {
      if (isStale(this.lockFile)) releaseLock(this.lockFile, null);
    } finally {
      releaseLock(this.takeoverFile, token);
    }
    return true;
  }

  writeAtomic(json) {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, json);
    for (let i = 0; i < 5; i++) {
      try {
        fs.renameSync(tmp, this.file);
        return;
      } catch {
        sleepSync(20); // Windows: the target may be open in another window for a moment
      }
    }
    // Still blocked. Safe to write in place: other saves wait for the lock, and reads for display tolerate it.
    fs.writeFileSync(this.file, json);
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
  }

  /**
   * Add pending deltas to the file. Pending data is kept if the save fails (it throws), and retried next time.
   * With nothing to save, re-reads the file, so totals saved by other windows show up here too.
   * `wait: false` fails at once (code ELOCKED) if another window is saving, instead of blocking this
   * window for up to lockWaitMs; the caller retries a moment later.
   * @param {{wait?: boolean}} [opts]
   */
  flush({ wait = true } = {}) {
    const keys = Object.keys(this.pending);
    if (!keys.length) {
      this.cache = this.readForView();
      return this.cache;
    }
    const data = this.withLock(() => {
      const d = this.readForWrite();
      for (const k of keys) d.days[safeKey(k)] = addInto(d.days[safeKey(k)] || {}, this.pending[k]);
      d.version = 1;
      d.updatedAt = new Date().toISOString();
      this.writeAtomic(JSON.stringify(d));
      return d;
    }, wait);
    this.pending = {};
    this.cache = data;
    return data;
  }

  /** Full data (file + unsaved deltas). `fresh` re-reads the file. */
  snapshot(fresh = false) {
    if (fresh || !this.cache) this.cache = this.readForView();
    const out = JSON.parse(JSON.stringify(this.cache));
    for (const [k, delta] of Object.entries(this.pending)) out.days[k] = addInto(out.days[k] || {}, delta);
    return out;
  }

  /** One day's numbers (cached file + unsaved deltas), cheap enough for the status bar. */
  dayTotals(key) {
    if (!this.cache) this.cache = this.readForView();
    const base = this.cache.days[key] ? JSON.parse(JSON.stringify(this.cache.days[key])) : {};
    return this.pending[key] ? addInto(base, this.pending[key]) : base;
  }

  /** Delete all data. Throws if the file can't be deleted. */
  reset() {
    this.withLock(() => {
      try {
        fs.unlinkSync(this.file);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    });
    this.pending = {};
    this.cache = emptyData();
  }
}

module.exports = { Store, bump, setMax, addInto, dayKey, safeKey };
