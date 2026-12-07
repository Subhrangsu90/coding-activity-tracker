// @ts-check
(function () {
  'use strict';
  // eslint-disable-next-line no-undef
  const vscode = acquireVsCodeApi();

  const SOURCES = [
    { key: 'manual', label: 'Typed by hand' },
    { key: 'ai', label: 'AI completions & chat' },
    { key: 'agent', label: 'AI agents & tools' },
    { key: 'paste', label: 'Pasted' },
    // Older versions counted files written on disk separately; that's now AI agents & tools. Shown only where old data has it.
    { key: 'external', label: 'Changed on disk (older data)' },
  ];
  /** Time series: your active time and AI agent time, which never overlap, so they stack. */
  const TIME_SERIES = [
    { key: 'time', label: 'You' },
    { key: 'agent', label: 'AI agents' },
  ];
  const RANGES = [
    ['1', 'Today'],
    ['7', '7 days'],
    ['30', '30 days'],
    ['90', '90 days'],
    ['all', 'All time'],
  ];
  const MAX_KEYS = new Set(['longestSessionMs']);

  const app = /** @type {HTMLElement} */ (document.getElementById('app'));
  const tip = /** @type {HTMLElement} */ (document.getElementById('tooltip'));
  /** @type {{range: string, open: string[]}} */
  const state = Object.assign({ range: '7', open: [] }, vscode.getState() || {});
  if (!Array.isArray(state.open)) state.open = [];
  /** @type {any} */
  let payload = null;
  /** @type {Map<string, string>} */
  const tips = new Map();
  /** SOURCES with data in the current range (set by render). */
  let sources = SOURCES;

  // ------------------------------------------------------------- utilities

  const esc = (/** @type {any} */ s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
  const num = (/** @type {number} */ n) => Math.round(n || 0).toLocaleString();

  function dur(/** @type {number} */ ms) {
    const m = Math.round((ms || 0) / 60000);
    if (m < 1) return ms > 0 ? '<1m' : '0m';
    const h = Math.floor(m / 60);
    return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  }
  const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '–');

  function parseKey(/** @type {string} */ k) {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function keyOf(/** @type {Date} */ d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function shortDate(/** @type {string} */ k) {
    return parseKey(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  function longDate(/** @type {string} */ k) {
    return parseKey(k).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }

  function addInto(/** @type {any} */ t, /** @type {any} */ s) {
    for (const [k, v] of Object.entries(s || {})) {
      if (typeof v === 'number') t[k] = MAX_KEYS.has(k) ? Math.max(t[k] || 0, v) : (t[k] || 0) + v;
      else if (v && typeof v === 'object') addInto((t[k] = t[k] && typeof t[k] === 'object' ? t[k] : {}), v);
    }
    return t;
  }

  /** Day keys for the selected range, oldest first, ending today. */
  function dayRange(/** @type {string} */ range, /** @type {any} */ days, /** @type {string} */ today) {
    const end = parseKey(today);
    let n;
    if (range === 'all') {
      const keys = Object.keys(days).sort();
      n = keys.length ? Math.round((end.getTime() - parseKey(keys[0]).getTime()) / 864e5) + 1 : 1;
    } else n = Number(range);
    n = Math.max(1, Math.min(n, 3650));
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i);
      out.push(keyOf(d));
    }
    return out;
  }

  const L = (/** @type {any} */ d, /** @type {string} */ s) => ((d && d.lines) || {})[s] || 0;
  const aiLines = (/** @type {any} */ d) => L(d, 'ai') + L(d, 'agent');
  const editorLines = (/** @type {any} */ d) => L(d, 'manual') + L(d, 'ai') + L(d, 'agent') + L(d, 'paste');

  function streak(/** @type {any} */ days, /** @type {string} */ today) {
    const end = parseKey(today);
    const active = (/** @type {string} */ k) => days[k] && (days[k].activeMs || 0) >= 60000;
    let i = active(today) ? 0 : 1; // today not started yet doesn't break the streak
    let n = 0;
    for (;; i++) {
      const k = keyOf(new Date(end.getFullYear(), end.getMonth(), end.getDate() - i));
      if (!active(k)) break;
      n++;
    }
    return n;
  }

  // ------------------------------------------------------------ rendering

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'data') {
      payload = e.data;
      render();
    }
  });

  app.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target).closest('[data-range],[data-action]');
    if (!t) return;
    const range = t.getAttribute('data-range');
    if (range) {
      state.range = range;
      vscode.setState(state);
      render();
      return;
    }
    vscode.postMessage({ type: t.getAttribute('data-action') });
  });

  // Remember which <details> sections are open so redraws (every data flush, resize) keep them open.
  // 'toggle' doesn't bubble, so listen in the capture phase.
  app.addEventListener(
    'toggle',
    (e) => {
      const d = e.target;
      if (!(d instanceof HTMLDetailsElement)) return;
      const sec = d.getAttribute('data-sec');
      if (!sec) return;
      const open = new Set(state.open);
      if (d.open) open.add(sec);
      else open.delete(sec);
      state.open = [...open];
      vscode.setState(state);
    },
    true
  );
  const openAttr = (/** @type {string} */ sec) => (state.open.includes(sec) ? ' open' : '');

  /** A selector that finds the same control again after a redraw, or '' if there is none. */
  function focusKey(/** @type {Element | null} */ el) {
    if (!el || !app.contains(el)) return '';
    for (const a of ['data-range', 'data-action', 'data-tip']) {
      const v = el.getAttribute(a);
      if (v) return `[${a}="${CSS.escape(v)}"]`;
    }
    const d = el.closest('details[data-sec]');
    if (el.tagName === 'SUMMARY' && d) return `details[data-sec="${CSS.escape(d.getAttribute('data-sec') || '')}"] > summary`;
    return '';
  }

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });

  function render() {
    if (!payload) return;
    const refocus = focusKey(document.activeElement);
    hideTip();
    tips.clear();
    const days = payload.data.days || {};
    const keys = dayRange(state.range, days, payload.today);
    const agg = keys.reduce((a, k) => (days[k] ? addInto(a, days[k]) : a), {});
    const chartKeys = keys.length >= 7 ? keys : dayRange('7', days, payload.today);
    const hasAny = Object.keys(days).length > 0;
    const hasExternal = chartKeys.concat(keys).some((k) => L(days[k], 'external') > 0);
    sources = SOURCES.filter((s) => s.key !== 'external' || hasExternal);
    const dayMs = (/** @type {string} */ k, /** @type {string} */ s) => ((days[k] || {})[s === 'agent' ? 'agentMs' : 'activeMs'] || 0) / 60000;

    app.innerHTML = `
      <header class="top">
        <div>
          <h1>Coding activity</h1>
          <p class="muted">${esc(rangeLabel(keys))} · stored only on this computer</p>
        </div>
        <div class="controls">
          <div class="seg" role="group" aria-label="Date range">
            ${RANGES.map(([v, l]) => `<button data-range="${v}" aria-pressed="${state.range === v}">${l}</button>`).join('')}
          </div>
          <button class="ghost" data-action="refresh" title="Refresh">Refresh</button>
          <button class="ghost" data-action="export" title="Export CSV or JSON">Export</button>
        </div>
      </header>
      ${payload.paused ? `<div class="banner">Tracking is paused. <button class="link" data-action="togglePause">Resume tracking</button></div>` : ''}
      ${hasAny ? '' : `<div class="banner">No activity recorded yet. Start coding; numbers are saved every 30 seconds.</div>`}
      ${tiles(agg, days, keys)}
      <section class="card">
        <h2>New lines per day, by source</h2>
        ${legend(sources)}
        <div class="chart" id="c-lines"></div>
      </section>
      <div class="grid2">
        <section class="card">
          <h2>Where your lines came from</h2>
          <p class="muted small">${esc(rangeLabel(keys))}</p>
          ${sourceBreakdown(agg)}
        </section>
        <section class="card">
          <h2>Coding time per day</h2>
          ${legend(TIME_SERIES)}
          <div class="chart" id="c-time"></div>
        </section>
      </div>
      <section class="card">
        <h2>Time of day</h2>
        <p class="muted small">Your active time and AI agent time by hour, ${esc(rangeLabel(keys).toLowerCase())}</p>
        ${legend(TIME_SERIES)}
        <div class="chart" id="c-hours"></div>
      </section>
      <div class="grid2">
        <section class="card"><h2>Languages</h2>${breakdownTable(agg.languages, 'language')}</section>
        <section class="card"><h2>Projects</h2>${breakdownTable(agg.projects, 'project')}</section>
      </div>
      <section class="card">
        <h2>Other activity</h2>
        ${otherActivity(agg)}
      </section>
      <section class="card">
        <details data-sec="daily"${openAttr('daily')}>
          <summary><h2 class="inline">Daily data table</h2></summary>
          ${dailyTable(keys, days)}
        </details>
      </section>
      ${howItWorks()}
    `;

    columnChart(/** @type {HTMLElement} */ (document.getElementById('c-lines')), {
      id: 'lines',
      aria: 'Stacked columns: new lines per day by source',
      cats: chartKeys.map((k) => ({ label: shortDate(k), title: longDate(k) })),
      series: sources,
      value: (i, s) => L(days[chartKeys[i]], s),
      unit: 'count',
      height: 240,
    });
    columnChart(/** @type {HTMLElement} */ (document.getElementById('c-time')), {
      id: 'time',
      aria: 'Stacked columns: your active minutes and AI agent minutes per day',
      cats: chartKeys.map((k) => ({ label: shortDate(k), title: longDate(k) })),
      series: TIME_SERIES,
      value: (i, s) => dayMs(chartKeys[i], s),
      unit: 'minutes',
      height: 200,
    });
    const hours = agg.hours || {};
    const agentHours = agg.agentHours || {};
    columnChart(/** @type {HTMLElement} */ (document.getElementById('c-hours')), {
      id: 'hours',
      aria: 'Stacked columns: your active minutes and AI agent minutes by hour of day',
      cats: Array.from({ length: 24 }, (_, h) => ({ label: hourLabel(h), title: `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}` })),
      series: TIME_SERIES,
      value: (i, s) => ((s === 'agent' ? agentHours : hours)[String(i)] || 0) / 60000,
      unit: 'minutes',
      height: 180,
      labelEvery: 3,
    });

    if (refocus) {
      const el = /** @type {HTMLElement | SVGElement | null} */ (app.querySelector(refocus));
      if (el) el.focus({ preventScroll: true });
    }
  }

  function rangeLabel(/** @type {string[]} */ keys) {
    if (state.range === '1') return 'Today';
    if (state.range === 'all') return keys.length > 1 ? `Since ${shortDate(keys[0])}` : 'All time';
    return `Last ${keys.length} days`;
  }

  function hourLabel(/** @type {number} */ h) {
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${hh}${h < 12 ? 'am' : 'pm'}`;
  }

  function tiles(/** @type {any} */ agg, /** @type {any} */ days, /** @type {string[]} */ keys) {
    const C = agg.chars || {};
    const hand = L(agg, 'manual');
    const ai = aiLines(agg);
    const total = editorLines(agg);
    const activeMin = (agg.activeMs || 0) / 60000;
    const pace = activeMin >= 1 ? Math.round((C.manual || 0) / activeMin) : 0;
    const longest = keys.reduce((m, k) => Math.max(m, (days[k] && days[k].longestSessionMs) || 0), 0);
    const ins = agg.inserts || {};
    const t = (/** @type {string} */ label, /** @type {string} */ value, /** @type {string} */ sub) =>
      `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div><div class="tile-sub">${sub}</div></div>`;
    return `<section class="tiles">
      ${t('Active coding time', dur(agg.activeMs), `${num(agg.sessions)} sessions · window open ${dur(agg.focusedMs)}`)}
      ${t('AI agent time', dur(agg.agentMs), `agents working while you weren't · ${num(ins.agent)} agent edits`)}
      ${t('Lines typed by hand', num(hand), `${num(C.manual)} characters · ${num(agg.keystrokes)} keystroke edits`)}
      ${t('Lines from AI', num(ai), `${num(L(agg, 'ai'))} completions/chat · ${num(L(agg, 'agent'))} agent`)}
      ${t('AI share of new lines', pct(ai, total), `of ${num(total)} lines added in the editor`)}
      ${t('Lines pasted', num(L(agg, 'paste')), `${num(ins.paste)} pastes`)}
      ${t('Typing pace', `${num(pace)}<span class="unit"> chars/min</span>`, 'hand-typed characters per active minute')}
      ${t('Longest session', dur(longest), `${num(agg.deepWorkSessions)} focus sessions of 25 min or more`)}
      ${t('Streak', `${streak(days, payload.today)}<span class="unit"> days</span>`, 'days in a row with 1+ min of coding')}
    </section>`;
  }

  function legend(/** @type {{key:string,label:string}[]} */ series) {
    return `<ul class="legend">${series.map((s) => `<li><span class="sw s-${s.key}"></span>${esc(s.label)}</li>`).join('')}</ul>`;
  }

  function sourceBreakdown(/** @type {any} */ agg) {
    const total = sources.reduce((s, x) => s + L(agg, x.key), 0);
    const C = agg.chars || {};
    const ins = agg.inserts || {};
    let bar = '';
    if (total > 0) {
      const W = 1000;
      const H = 18;
      let x = 0;
      const parts = sources.filter((s) => L(agg, s.key) > 0);
      parts.forEach((s, i) => {
        const v = L(agg, s.key);
        const w = (v / total) * W;
        const gap = i < parts.length - 1 ? 4 : 0;
        const id = `src-${s.key}`;
        tips.set(id, tipHtml(s.label, [{ key: s.key, label: 'Lines', value: num(v) }, { key: '', label: 'Share', value: pct(v, total) }]));
        bar += `<rect class="s-${s.key}" x="${x.toFixed(1)}" y="0" width="${Math.max(1, w - gap).toFixed(1)}" height="${H}" rx="0"/>`;
        bar += `<rect class="hit" data-tip="${id}" tabindex="0" aria-label="${esc(`${s.label}: ${v} lines`)}" x="${x.toFixed(1)}" y="0" width="${Math.max(1, w).toFixed(1)}" height="${H}"/>`;
        x += w;
      });
      bar = `<svg class="share" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Share of lines by source">${bar}</svg>`;
    } else {
      bar = `<p class="muted">No lines yet in this range.</p>`;
    }
    const rows = sources.map(
      (s) => `<tr><td><span class="sw s-${s.key}"></span>${esc(s.label)}</td>
        <td class="n">${num(L(agg, s.key))}</td><td class="n">${pct(L(agg, s.key), total)}</td>
        <td class="n">${num(C[s.key])}</td><td class="n">${s.key === 'manual' ? num(agg.keystrokes) : num(ins[s.key])}</td></tr>`
    ).join('');
    return `${bar}
      <table class="tbl"><thead><tr><th>Source</th><th class="n">Lines</th><th class="n">Share</th><th class="n">Characters</th><th class="n">Edits</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  function breakdownTable(/** @type {any} */ map, /** @type {string} */ kind) {
    const entries = Object.entries(map || {}).map(([name, v]) => ({
      name,
      ms: v.ms || 0,
      hand: L(v, 'manual'),
      ai: aiLines(v),
      total: editorLines(v),
    }));
    if (!entries.length) return `<p class="muted">No ${kind} data in this range.</p>`;
    entries.sort((a, b) => b.ms - a.ms || b.total - a.total);
    let rows = entries.slice(0, 8);
    if (entries.length > 8) {
      const rest = entries.slice(8).reduce(
        (a, e) => ({ name: `Other (${entries.length - 8})`, ms: a.ms + e.ms, hand: a.hand + e.hand, ai: a.ai + e.ai, total: a.total + e.total }),
        { name: '', ms: 0, hand: 0, ai: 0, total: 0 }
      );
      rows = rows.concat(rest);
    }
    const maxMs = Math.max(1, ...rows.map((r) => r.ms));
    return `<table class="tbl"><thead><tr><th>${kind === 'language' ? 'Language' : 'Project'}</th><th>Time</th><th class="n"></th>
      <th class="n">By hand</th><th class="n">AI</th><th class="n">AI share</th></tr></thead><tbody>
      ${rows
        .map(
          (r) => `<tr><td class="name" title="${esc(r.name)}">${esc(r.name)}</td>
          <td class="barcell"><svg class="minibar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="track" width="100" height="8"/><rect class="s-time" width="${((r.ms / maxMs) * 100).toFixed(1)}" height="8"/></svg></td>
          <td class="n">${dur(r.ms)}</td><td class="n">${num(r.hand)}</td><td class="n">${num(r.ai)}</td><td class="n">${pct(r.ai, r.total)}</td></tr>`
        )
        .join('')}
      </tbody></table>`;
  }

  function otherActivity(/** @type {any} */ agg) {
    const items = [
      ['Lines deleted', num(agg.deletedLines)],
      ['Undo / redo', num(agg.undoRedo)],
      ['Saves', num(agg.saves)],
      ['Debug sessions', `${num(agg.debugSessions)} · ${dur(agg.debugMs)}`],
      ['Terminals opened', num(agg.terminalsOpened)],
      ['AI suggestions accepted', num((agg.inserts || {}).ai)],
      ['Agent edits', num((agg.inserts || {}).agent)],
      ['Window open (focused)', dur(agg.focusedMs)],
    ];
    return `<dl class="kv">${items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }

  function dailyTable(/** @type {string[]} */ keys, /** @type {any} */ days) {
    const rows = keys
      .slice()
      .reverse()
      .filter((k) => days[k])
      .map((k) => {
        const d = days[k];
        return `<tr><td>${esc(longDate(k))}</td><td class="n">${dur(d.activeMs)}</td><td class="n">${dur(d.agentMs)}</td>
          ${sources.map((s) => `<td class="n">${num(L(d, s.key))}</td>`).join('')}
          <td class="n">${pct(aiLines(d), editorLines(d))}</td><td class="n">${num(d.keystrokes)}</td></tr>`;
      })
      .join('');
    if (!rows) return `<p class="muted">No data in this range.</p>`;
    return `<div class="scroll"><table class="tbl"><thead><tr><th>Date</th><th class="n">Active</th><th class="n">Agent time</th>
      ${sources.map((s) => `<th class="n">${esc(s.label)}</th>`).join('')}
      <th class="n">AI share</th><th class="n">Keystroke edits</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function howItWorks() {
    return `<section class="card about">
      <details data-sec="about"${openAttr('about')}>
        <summary><h2 class="inline">How this is measured</h2></summary>
        <ul>
          <li><b>Active coding time</b>: time between editor events (typing, moving the cursor, scrolling, switching files) while the window is focused. A gap longer than the idle timeout (3 min by default) is not counted.</li>
          <li><b>Typed by hand</b>: single keystrokes, Enter with auto-indent, auto-closed brackets and short IntelliSense word completions.</li>
          <li><b>Pasted</b>: inserted text that matches what's on the clipboard.</li>
          <li><b>AI completions &amp; chat</b>: an inline suggestion accepted with Tab, or a block of code inserted at once into the file you're editing that didn't come from the clipboard (Copilot, chat "apply", and similar).</li>
          <li><b>AI agents &amp; tools</b>: changes to a file while you're in another file or another window (Copilot agent mode and similar), and files written straight to disk (Claude Code, Codex CLI and other tools), open in the editor or not.</li>
          <li><b>Git is not counted</b>: files git changes (checkout, pull, merge, rebase, reset, stash) are skipped, and so are changes to more than 25 files at once (installs, builds). A commit doesn't hide an agent's work.</li>
          <li><b>AI agent time</b>: time between AI agent edits, while you're away from VS Code or idle, using the same idle timeout as your own time. It never overlaps your active time.</li>
          <li>A line counts when 3 or more non-space characters are added to it, and goes to whichever source wrote most of it. Reformatting, renames and undo are not counted as new lines.</li>
          <li>These are estimates from editor events: VS Code doesn't report where an edit came from. Snippets and large code actions may show as AI.</li>
        </ul>
      </details>
    </section>`;
  }

  // ---------------------------------------------------------------- charts

  /**
   * @param {number} max
   * @param {'count'|'minutes'} unit
   */
  function niceTicks(max, unit) {
    /** About 4 steps of 1, 2 or 5 times a power of ten. */
    const niceStep = (/** @type {number} */ v) => {
      const raw = Math.max(v, 1) / 4;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      const norm = raw / mag;
      return Math.max(1, (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag);
    };
    let step;
    if (unit === 'minutes') {
      const steps = [5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720];
      // Past 48h (long ranges summed by hour of day), step in whole hours so there stay about 4 ticks.
      step = steps.find((s) => max / s <= 4) || niceStep(max / 60) * 60;
    } else {
      step = niceStep(max);
    }
    const top = Math.max(step, Math.ceil(max / step) * step);
    const ticks = [];
    for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    return ticks;
  }

  function fmtTick(/** @type {number} */ v, /** @type {string} */ unit) {
    if (unit === 'minutes') {
      if (v < 60) return `${v}m`;
      return v % 60 ? `${Math.floor(v / 60)}h${v % 60}` : `${v / 60}h`;
    }
    return v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(v);
  }

  function fmtValue(/** @type {number} */ v, /** @type {string} */ unit) {
    return unit === 'minutes' ? dur(v * 60000) : num(v);
  }

  function roundTop(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h, /** @type {number} */ r) {
    r = Math.max(0, Math.min(r, h, w / 2));
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  /**
   * @param {HTMLElement} el
   * @param {{id:string, aria:string, cats:{label:string,title:string}[], series:{key:string,label:string}[],
   *          value:(i:number, s:string)=>number, unit:'count'|'minutes', height:number, labelEvery?:number}} o
   */
  function columnChart(el, o) {
    const W = Math.max(280, el.clientWidth);
    const H = o.height;
    const m = { t: 10, r: 8, b: 24, l: 44 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const n = o.cats.length;
    const totals = o.cats.map((_, i) => o.series.reduce((s, se) => s + (o.value(i, se.key) || 0), 0));
    const ticks = niceTicks(Math.max(0, ...totals), o.unit);
    const top = ticks[ticks.length - 1];
    const y = (/** @type {number} */ v) => m.t + ph - (v / top) * ph;
    const band = pw / n;
    const bw = Math.max(2, Math.min(band - 2, band * 0.7, 40));
    const every = o.labelEvery || Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 56))));

    let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">`;
    for (const t of ticks) {
      const yy = y(t).toFixed(1);
      s += `<line class="${t === 0 ? 'axis' : 'gridline'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`;
      s += `<text class="tick" x="${m.l - 6}" y="${yy}" dy="0.32em" text-anchor="end">${fmtTick(t, o.unit)}</text>`;
    }
    o.cats.forEach((c, i) => {
      const x0 = m.l + band * i;
      const cx = x0 + band / 2;
      const showLabel = o.labelEvery ? i % every === 0 : (n - 1 - i) % every === 0;
      if (showLabel) s += `<text class="tick" x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(c.label)}</text>`;

      const segs = o.series.map((se) => ({ se, v: o.value(i, se.key) || 0 })).filter((x) => x.v > 0);
      let acc = 0;
      segs.forEach((sg, j) => {
        const y0 = y(acc);
        const y1 = y(acc + sg.v);
        acc += sg.v;
        const h = Math.max(1, y0 - y1 - (j > 0 ? 2 : 0)); // 2px surface gap between stacked segments
        const xx = cx - bw / 2;
        s +=
          j === segs.length - 1
            ? `<path class="s-${sg.se.key}" d="${roundTop(xx, y1, bw, h, 4)}"/>`
            : `<rect class="s-${sg.se.key}" x="${xx.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}"/>`;
      });

      const id = `${o.id}-${i}`;
      const rows = (o.series.length > 1 ? o.series.slice().reverse() : o.series).map((se) => ({
        key: se.key,
        label: se.label,
        value: fmtValue(o.value(i, se.key) || 0, o.unit),
      }));
      if (o.series.length > 1) rows.push({ key: '', label: 'Total', value: fmtValue(totals[i], o.unit) });
      tips.set(id, tipHtml(c.title, rows));
      s += `<rect class="hit" data-tip="${id}" tabindex="0" aria-label="${esc(`${c.title}: ${fmtValue(totals[i], o.unit)}`)}" x="${x0.toFixed(1)}" y="${m.t}" width="${band.toFixed(1)}" height="${ph}"/>`;
    });
    s += '</svg>';
    el.innerHTML = s;
  }

  // -------------------------------------------------------------- tooltip

  /** @param {{key:string,label:string,value:string}[]} rows */
  function tipHtml(/** @type {string} */ title, rows) {
    return `<div class="tt-title">${esc(title)}</div>${rows
      .map(
        (r) =>
          `<div class="tt-row${r.label === 'Total' ? ' total' : ''}">${r.key ? `<span class="sw s-${r.key}"></span>` : '<span class="sw blank"></span>'}<span>${esc(r.label)}</span><b>${esc(r.value)}</b></div>`
      )
      .join('')}`;
  }

  function showTip(/** @type {Element} */ target, /** @type {number} */ x, /** @type {number} */ y) {
    const html = tips.get(target.getAttribute('data-tip') || '');
    if (!html) return;
    tip.innerHTML = html;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = x + 14;
    let top = y + 14;
    if (left + r.width > window.innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > window.innerHeight - 8) top = y - r.height - 14;
    tip.style.left = `${Math.max(8, left)}px`;
    tip.style.top = `${Math.max(8, top)}px`;
    document.querySelectorAll('.hit.on').forEach((h) => h.classList.remove('on'));
    target.classList.add('on');
  }

  function hideTip() {
    tip.hidden = true;
    document.querySelectorAll('.hit.on').forEach((h) => h.classList.remove('on'));
  }

  app.addEventListener('mousemove', (e) => {
    const t = /** @type {Element} */ (e.target).closest('[data-tip]');
    if (t) showTip(t, e.clientX, e.clientY);
    else hideTip();
  });
  app.addEventListener('mouseleave', hideTip);
  app.addEventListener('focusin', (e) => {
    const t = /** @type {Element} */ (e.target).closest('[data-tip]');
    if (!t) return;
    const r = t.getBoundingClientRect();
    showTip(t, r.left + r.width / 2, r.top);
  });
  app.addEventListener('focusout', hideTip);

  vscode.postMessage({ type: 'ready' });
})();
