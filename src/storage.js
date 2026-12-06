'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Data lives in one JSON file in the extension's global storage folder:
 *   { version: 1, days: { "2026-12-07": { activeMs, lines: {manual, ai, ...}, ... } } }
 * Each VS Code window keeps its own unsaved deltas in memory and adds them to
 * the file every 30 s (read, add, write), so several open windows don't
 * overwrite each other's numbers.
 */

const MAX_KEYS = new Set(['longestSessionMs']);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'activity.json');
    this.pending = {};
    this.cache = null;
  }

  /** The in-memory delta for a day; add to it with bump(). */
  day(key) {
    return this.pending[key] || (this.pending[key] = {});
  }

  readFile() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (data && data.days && typeof data.days === 'object') return data;
      } catch (err) {
        if (err.code === 'ENOENT') return emptyData();
      }
    }
    // Unreadable twice in a row: keep a copy instead of overwriting it.
    try {
      fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
    } catch {
      /* nothing to back up */
    }
    return emptyData();
  }

  /** Add pending deltas to the file. Pending data is kept if the write fails. */
  flush() {
    const keys = Object.keys(this.pending);
    if (!keys.length) {
      if (!this.cache) this.cache = this.readFile();
      return this.cache;
    }
    const data = this.readFile();
    for (const k of keys) data.days[k] = addInto(data.days[k] || {}, this.pending[k]);
    data.version = 1;
    data.updatedAt = new Date().toISOString();
    const json = JSON.stringify(data);
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, json);
    try {
      fs.renameSync(tmp, this.file);
    } catch {
      fs.writeFileSync(this.file, json);
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
    this.pending = {};
    this.cache = data;
    return data;
  }

  /** Full data (file + unsaved deltas). `fresh` re-reads the file. */
  snapshot(fresh = false) {
    if (fresh || !this.cache) this.cache = this.readFile();
    const out = JSON.parse(JSON.stringify(this.cache));
    for (const [k, delta] of Object.entries(this.pending)) out.days[k] = addInto(out.days[k] || {}, delta);
    return out;
  }

  /** One day's numbers (cached file + unsaved deltas), cheap enough for the status bar. */
  dayTotals(key) {
    if (!this.cache) this.cache = this.readFile();
    const base = this.cache.days[key] ? JSON.parse(JSON.stringify(this.cache.days[key])) : {};
    return this.pending[key] ? addInto(base, this.pending[key]) : base;
  }

  reset() {
    this.pending = {};
    this.cache = emptyData();
    try {
      fs.unlinkSync(this.file);
    } catch {
      /* already gone */
    }
  }
}

module.exports = { Store, bump, setMax, addInto, dayKey, safeKey };
