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
        <h2>Your year</h2>
        <p class="muted small">${esc(yearSummary(days, payload.today))}</p>
        <div class="heatmap" id="c-year"></div>
        ${heatLegend()}
      </section>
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
        <div class="clock-row"><div class="clock" id="c-hours"></div>${dayParts(agg.hours || {}, agg.agentHours || {})}</div>
      </section>
      <div class="grid2">
        ${languagesCard(agg)}
        <section class="card"><h2>Projects</h2>${breakdownTable(agg.projects, 'project')}</section>
      </div>
      ${branchesCard(agg)}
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
    app.removeAttribute('aria-busy');

    yearHeatmap(/** @type {HTMLElement} */ (document.getElementById('c-year')), days, payload.today);
    columnChart(/** @type {HTMLElement} */ (document.getElementById('c-lines')), {
      id: 'lines',
      aria: 'Stacked columns: new lines per day by source',
      cats: chartKeys.map((k) => ({ label: shortDate(k), title: longDate(k) })),
      series: sources,
      value: (i, s) => L(days[chartKeys[i]], s),
      unit: 'count',
      height: 240,
    });
    (chartKeys.length > 14 ? areaChart : columnChart)(/** @type {HTMLElement} */ (document.getElementById('c-time')), {
      id: 'time',
      aria: `Stacked ${chartKeys.length > 14 ? 'areas' : 'columns'}: your active minutes and AI agent minutes per day`,
      cats: chartKeys.map((k) => ({ label: shortDate(k), title: longDate(k) })),
      series: TIME_SERIES,
      value: (i, s) => dayMs(chartKeys[i], s),
      unit: 'minutes',
      height: 200,
    });
    const hours = agg.hours || {};
    const agentHours = agg.agentHours || {};
    clockChart(/** @type {HTMLElement} */ (document.getElementById('c-hours')), hours, agentHours);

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

  /** The same number of days just before `keys`, to compare with; none for All time. */
  function previousKeys(/** @type {string[]} */ keys) {
    if (state.range === 'all' || !keys.length) return [];
    const first = parseKey(keys[0]);
    return keys.map((_, i) => keyOf(new Date(first.getFullYear(), first.getMonth(), first.getDate() - keys.length + i)));
  }

  const sumDays = (/** @type {string[]} */ ks, /** @type {any} */ days) => ks.reduce((a, k) => (days[k] ? addInto(a, days[k]) : a), {});
  const share = (/** @type {any} */ d) => (editorLines(d) > 0 ? (aiLines(d) / editorLines(d)) * 100 : null);
  const pace = (/** @type {any} */ d) => {
    const m = ((d && d.activeMs) || 0) / 60000;
    return m >= 1 ? ((d.chars || {}).manual || 0) / m : 0;
  };
  const longestOf = (/** @type {string[]} */ ks, /** @type {any} */ days) => ks.reduce((m, k) => Math.max(m, (days[k] && days[k].longestSessionMs) || 0), 0);

  /**
   * Change versus the previous period: "▲ 18%", or "▲ 5 pts" for percentages. Neutral colour: more AI or more
   * pasting is neither good nor bad. Screen readers get words instead of arrows.
   */
  function delta(/** @type {number|null} */ cur, /** @type {number|null} */ prev, /** @type {'pct'|'pts'} */ kind, /** @type {string} */ vs) {
    if (cur === null || prev === null) return '';
    let text = '';
    let words = '';
    if (kind === 'pts') {
      const d = Math.round(cur - prev);
      text = d ? `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} pts` : '= 0 pts';
      words = d ? `${d > 0 ? 'up' : 'down'} ${Math.abs(d)} points` : 'no change';
    } else {
      if (prev === 0 && cur === 0) return '';
      if (prev === 0) {
        const none = state.range === '1' ? 'none yesterday' : `none in the previous ${vs.replace(/^vs previous /, '')}`;
        return `<div class="tile-trend">${esc(none)}</div>`;
      } else {
        const d = Math.round(((cur - prev) / prev) * 100);
        if (d >= 100) {
          // "▲ 4750%" is hard to read; past double, say how many times as much: "▲ 49×", "▲ 2.5×".
          const r = cur / prev;
          const x = r < 10 ? String(Math.round(r * 10) / 10) : num(Math.round(r));
          text = `▲ ${x}×`;
          words = `${x} times as much`;
        } else {
          text = d ? `${d > 0 ? '▲' : '▼'} ${Math.abs(d)}%` : '= 0%';
          words = d ? `${d > 0 ? 'up' : 'down'} ${Math.abs(d)} percent` : 'no change';
        }
      }
    }
    return `<div class="tile-trend"><span class="delta" aria-hidden="true">${text}</span><span class="sr-only">${words}</span> ${esc(vs)}</div>`;
  }

  /** A small line of the last 14 days, today on the right. */
  function spark(/** @type {number[]} */ values, /** @type {string} */ color = 'time') {
    const max = Math.max(...values);
    if (!(max > 0)) return '';
    const n = values.length;
    const pts = values.map((v, i) => `${((i / (n - 1)) * 100).toFixed(1)},${(22 - (v / max) * 20).toFixed(1)}`);
    return `<svg class="spark s-${color}" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polygon class="spark-area" points="0,24 ${pts.join(' ')} 100,24"/><polyline class="spark-line" points="${pts.join(' ')}"/></svg>`;
  }

  function tiles(/** @type {any} */ agg, /** @type {any} */ days, /** @type {string[]} */ keys) {
    const prevKeys = previousKeys(keys);
    const prev = prevKeys.length ? sumDays(prevKeys, days) : null;
    const vs = state.range === '1' ? 'vs yesterday' : `vs previous ${keys.length} days`;
    const sparkKeys = dayRange('14', days, payload.today);
    const C = agg.chars || {};
    const ins = agg.inserts || {};
    const ai = aiLines(agg);
    const total = editorLines(agg);

    /** @type {{label:string, value:string, sub:string, cur?:number|null, prev?:number|null, kind?:'pct'|'pts', daily?:(d:any)=>number, color?:string}[]} */
    const items = [
      { label: 'Active coding time', value: dur(agg.activeMs), sub: `${num(agg.sessions)} sessions · window open ${dur(agg.focusedMs)}`,
        cur: agg.activeMs || 0, prev: prev && (prev.activeMs || 0), daily: (d) => d.activeMs || 0 },
      { label: 'AI agent time', value: dur(agg.agentMs), sub: `agents working while you weren't · ${num(ins.agent)} agent edits`,
        cur: agg.agentMs || 0, prev: prev && (prev.agentMs || 0), daily: (d) => d.agentMs || 0, color: 'agent' },
      { label: 'Lines typed by hand', value: num(L(agg, 'manual')), sub: `${num(C.manual)} characters · ${num(agg.keystrokes)} keystroke edits`,
        cur: L(agg, 'manual'), prev: prev && L(prev, 'manual'), daily: (d) => L(d, 'manual') },
      { label: 'Lines from AI', value: num(ai), sub: `${num(L(agg, 'ai'))} completions/chat · ${num(L(agg, 'agent'))} agent`,
        cur: ai, prev: prev && aiLines(prev), daily: (d) => aiLines(d), color: 'ai' },
      { label: 'AI share of new lines', value: pct(ai, total), sub: `of ${num(total)} lines added in the editor`,
        cur: share(agg), prev: prev && share(prev), kind: 'pts', daily: (d) => share(d) || 0, color: 'ai' },
      { label: 'Lines pasted', value: num(L(agg, 'paste')), sub: `${num(ins.paste)} pastes`,
        cur: L(agg, 'paste'), prev: prev && L(prev, 'paste'), daily: (d) => L(d, 'paste'), color: 'paste' },
      { label: 'Typing pace', value: `${num(pace(agg))}<span class="unit"> chars/min</span>`, sub: 'hand-typed characters per active minute',
        cur: pace(agg) || null, prev: prev && (pace(prev) || null), daily: (d) => pace(d) },
      { label: 'Longest session', value: dur(longestOf(keys, days)), sub: `${num(agg.deepWorkSessions)} focus sessions of 25 min or more`,
        cur: longestOf(keys, days), prev: prev && longestOf(prevKeys, days), daily: (d) => d.longestSessionMs || 0 },
      { label: 'Streak', value: `${streak(days, payload.today)}<span class="unit"> days</span>`, sub: 'days in a row with 1+ min of coding' },
    ];
    return `<section class="tiles">${items
      .map((it) => {
        const trend = prev && it.cur !== undefined ? delta(it.cur ?? null, it.prev ?? null, it.kind || 'pct', vs) : '';
        const line = it.daily ? spark(sparkKeys.map((k) => (days[k] ? it.daily(days[k]) : 0)), it.color) : '';
        return `<div class="tile"><div class="tile-label">${it.label}</div><div class="tile-value">${it.value}</div>${trend}<div class="tile-sub">${it.sub}</div>${line}</div>`;
      })
      .join('')}</section>`;
  }

  function legend(/** @type {{key:string,label:string}[]} */ series) {
    return `<ul class="legend">${series.map((s) => `<li><span class="sw s-${s.key}"></span>${esc(s.label)}</li>`).join('')}</ul>`;
  }

  function sourceBreakdown(/** @type {any} */ agg) {
    const total = sources.reduce((s, x) => s + L(agg, x.key), 0);
    const C = agg.chars || {};
    const ins = agg.inserts || {};
    const parts = sources.map((s) => ({ key: s.key, label: s.label, value: L(agg, s.key), fmt: `${num(L(agg, s.key))} lines` }));
    const chart =
      total > 0
        ? `<div class="donut-row">${donut(parts, { id: 'src', size: 148, big: pct(aiLines(agg), editorLines(agg)), small: 'AI share', aria: 'Donut: share of new lines by source' })}${donutLegend(parts)}</div>`
        : `<p class="muted">No lines yet in this range.</p>`;
    const rows = sources.map(
      (s) => `<tr><td><span class="sw s-${s.key}"></span>${esc(s.label)}</td>
        <td class="n">${num(L(agg, s.key))}</td><td class="n">${pct(L(agg, s.key), total)}</td>
        <td class="n">${num(C[s.key])}</td><td class="n">${s.key === 'manual' ? num(agg.keystrokes) : num(ins[s.key])}</td></tr>`
    ).join('');
    return `${chart}
      <table class="tbl"><thead><tr><th>Source</th><th class="n">Lines</th><th class="n">Share</th><th class="n">Characters</th><th class="n">Edits</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }

  /** Time and lines per git branch, as "project · branch" when there's more than one project. */
  function branchesCard(/** @type {any} */ agg) {
    const projects = Object.entries(agg.projects || {});
    const withBranches = projects.filter(([, v]) => v && v.branches && Object.keys(v.branches).length);
    if (!withBranches.length) return '';
    /** @type {any} */
    const map = {};
    for (const [p, v] of withBranches) {
      for (const [b, bv] of Object.entries(v.branches)) map[withBranches.length > 1 ? `${p} · ${b}` : b] = bv;
    }
    return `<section class="card"><h2>Branches</h2>
      <p class="muted small">Time and new lines on each git branch${withBranches.length === 1 ? ` of ${esc(withBranches[0][0])}` : ''}</p>
      ${breakdownTable(map, 'branch')}</section>`;
  }

  /** @param {(name: string) => string} [colorOf] swatch class for a row, matching a chart beside the table */
  function breakdownTable(/** @type {any} */ map, /** @type {string} */ kind, colorOf) {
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
    return `<table class="tbl"><thead><tr><th>${kind === 'language' ? 'Language' : kind === 'project' ? 'Project' : 'Branch'}</th><th>Time</th><th class="n"></th>
      <th class="n">By hand</th><th class="n">AI</th><th class="n">AI share</th></tr></thead><tbody>
      ${rows
        .map(
          (r) => `<tr><td class="name" title="${esc(r.name)}">${colorOf && colorOf(r.name) ? `<span class="sw s-${colorOf(r.name)}"></span>` : ''}${esc(r.name)}</td>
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

  // --------------------------------------------------------------- heatmap

  /** Colour levels of the year heatmap, by your active time that day. */
  const HEAT_LEVELS = [
    { label: 'None', min: 0 },
    { label: 'Under 30m', min: 1 },
    { label: '30m–1h', min: 30 },
    { label: '1–3h', min: 60 },
    { label: '3h+', min: 180 },
  ];
  const heatLevel = (/** @type {number} */ ms) => {
    const m = (ms || 0) / 60000;
    if (m < 1) return 0;
    let lvl = 1;
    HEAT_LEVELS.forEach((l, i) => {
      if (i > 0 && m >= l.min) lvl = i;
    });
    return lvl;
  };

  /** The days shown: from the Sunday on or before a year ago, through today. */
  function yearDays(/** @type {string} */ today) {
    const end = parseKey(today);
    const yearAgo = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364);
    const start = new Date(yearAgo.getFullYear(), yearAgo.getMonth(), yearAgo.getDate() - yearAgo.getDay());
    const out = [];
    for (let d = start; d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) out.push(d);
    return out;
  }

  function yearSummary(/** @type {any} */ days, /** @type {string} */ today) {
    let coded = 0;
    let total = 0;
    let best = 0;
    let run = 0;
    for (const d of yearDays(today)) {
      const ms = (days[keyOf(d)] || {}).activeMs || 0;
      total += ms;
      if (ms >= 60000) {
        coded++;
        best = Math.max(best, ++run);
      } else run = 0;
    }
    return `Last 12 months, whatever range is selected · ${num(coded)} days coded · ${dur(total)} in all · longest streak ${num(best)} days`;
  }

  function heatLegend() {
    return `<ul class="legend heat-legend">${HEAT_LEVELS.map((l, i) => `<li><span class="sw hm-${i}"></span>${esc(l.label)}</li>`).join('')}</ul>`;
  }

  /** GitHub-style calendar: one column per week, one row per weekday, coloured by your active time. */
  function yearHeatmap(/** @type {HTMLElement} */ el, /** @type {any} */ days, /** @type {string} */ today) {
    const list = yearDays(today);
    const weeks = Math.ceil(list.length / 7);
    const left = 30;
    const right = 24; // room for the last month's label
    const top = 16;
    const avail = Math.max(280, el.clientWidth) - left - right;
    const step = Math.max(9, Math.min(20, Math.floor(avail / weeks))); // below 9 px it scrolls instead
    const gap = step >= 12 ? 3 : 2;
    const W = left + weeks * step + right;
    const H = top + 7 * step;
    let s = '';
    ['Mon', 'Wed', 'Fri'].forEach((name, i) => {
      s += `<text class="tick" x="${left - 6}" y="${top + (i * 2 + 1) * step + (step - gap) / 2}" dy="0.32em" text-anchor="end">${name}</text>`;
    });
    let lastMonth = -1;
    let lastLabelWeek = -9;
    list.forEach((d, i) => {
      const w = Math.floor(i / 7);
      const r = d.getDay();
      if (r === 0 && d.getMonth() !== lastMonth) {
        lastMonth = d.getMonth();
        if (w - lastLabelWeek >= 3) {
          s += `<text class="tick" x="${left + w * step}" y="${top - 5}">${d.toLocaleDateString(undefined, { month: 'short' })}</text>`;
          lastLabelWeek = w;
        }
      }
      const k = keyOf(d);
      const day = days[k] || {};
      const lvl = heatLevel(day.activeMs);
      const id = `hm-${k}`;
      tips.set(
        id,
        tipHtml(longDate(k), [
          { key: 'time', label: 'You', value: dur(day.activeMs) },
          { key: 'agent', label: 'AI agents', value: dur(day.agentMs) },
          { key: '', label: 'New lines', value: num(editorLines(day) + L(day, 'external')) },
        ])
      );
      const cls = `hm-cell hm-${lvl}${k === today ? ' hm-today' : ''}`;
      s += `<rect class="${cls}" data-tip="${id}" x="${left + w * step}" y="${top + r * step}" width="${step - gap}" height="${step - gap}" rx="2"/>`;
    });
    el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Calendar of active coding time per day. ${yearSummary(days, today)}`)}">${s}</svg>`;
    el.scrollLeft = el.scrollWidth; // narrow panels: show the most recent weeks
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

  // ------------------------------------------------------- area, donut, clock

  /** Stacked area chart with a crosshair: for trends over many days. Same options as columnChart. */
  function areaChart(/** @type {HTMLElement} */ el, /** @type {any} */ o) {
    const W = Math.max(280, el.clientWidth);
    const H = o.height;
    const m = { t: 10, r: 12, b: 24, l: 44 };
    const pw = W - m.l - m.r;
    const ph = H - m.t - m.b;
    const n = o.cats.length;
    const vals = o.series.map((/** @type {any} */ se) => o.cats.map((/** @type {any} */ _, /** @type {number} */ i) => o.value(i, se.key) || 0));
    const totals = o.cats.map((/** @type {any} */ _, /** @type {number} */ i) => vals.reduce((s, v) => s + v[i], 0));
    const ticks = niceTicks(Math.max(0, ...totals), o.unit);
    const top = ticks[ticks.length - 1];
    const x = (/** @type {number} */ i) => m.l + (n === 1 ? pw / 2 : (pw * i) / (n - 1));
    const y = (/** @type {number} */ v) => m.t + ph - (v / top) * ph;
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 64))));

    let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">`;
    for (const t of ticks) {
      const yy = y(t).toFixed(1);
      s += `<line class="${t === 0 ? 'axis' : 'gridline'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`;
      s += `<text class="tick" x="${m.l - 6}" y="${yy}" dy="0.32em" text-anchor="end">${fmtTick(t, o.unit)}</text>`;
    }
    o.cats.forEach((/** @type {any} */ c, /** @type {number} */ i) => {
      if ((n - 1 - i) % every === 0) s += `<text class="tick" x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(c.label)}</text>`;
    });
    // Each series' wash sits between its own top and the one below; its 2px line marks its top.
    const base = o.cats.map(() => 0);
    /** @type {number[][]} */
    const tops = [];
    o.series.forEach((/** @type {any} */ se, /** @type {number} */ j) => {
      const upper = base.map((b, i) => b + vals[j][i]);
      const fwd = upper.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
      const back = base.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).reverse();
      s += `<polygon class="area s-${se.key}" points="${fwd.join(' ')} ${back.join(' ')}"/>`;
      s += `<polyline class="line st-${se.key}" points="${fwd.join(' ')}"/>`;
      tops.push(upper);
      upper.forEach((v, i) => (base[i] = v));
    });
    // Hover: one band per day; the crosshair and dots show for the hovered or focused band.
    const band = n === 1 ? pw : pw / (n - 1);
    o.cats.forEach((/** @type {any} */ c, /** @type {number} */ i) => {
      const id = `${o.id}-${i}`;
      const rows = o.series
        .slice()
        .reverse()
        .map((/** @type {any} */ se) => ({ key: se.key, label: se.label, value: fmtValue(o.value(i, se.key) || 0, o.unit) }));
      if (o.series.length > 1) rows.push({ key: '', label: 'Total', value: fmtValue(totals[i], o.unit) });
      tips.set(id, tipHtml(c.title, rows));
      const x0 = Math.max(m.l, x(i) - band / 2);
      const x1 = Math.min(W - m.r, x(i) + band / 2);
      s += `<g class="xcol"><line class="xhair" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${m.t}" y2="${m.t + ph}"/>`;
      o.series.forEach((/** @type {any} */ se, /** @type {number} */ j) => {
        if (vals[j][i] > 0) s += `<circle class="dot s-${se.key}" cx="${x(i).toFixed(1)}" cy="${y(tops[j][i]).toFixed(1)}" r="4"/>`;
      });
      s += `<rect class="hit band" data-tip="${id}" tabindex="0" aria-label="${esc(`${c.title}: ${fmtValue(totals[i], o.unit)}`)}" x="${x0.toFixed(1)}" y="${m.t}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${ph}"/></g>`;
    });
    el.innerHTML = s + '</svg>';
  }

  /** Path of a ring segment; angles in radians, 0 at the top, clockwise. */
  function arcPath(/** @type {number} */ cx, /** @type {number} */ cy, /** @type {number} */ r0, /** @type {number} */ r1, /** @type {number} */ a0, /** @type {number} */ a1) {
    if (a1 - a0 >= Math.PI * 2 - 1e-6) {
      // A full ring can't be one arc: draw two halves.
      return arcPath(cx, cy, r0, r1, a0, a0 + Math.PI) + arcPath(cx, cy, r0, r1, a0 + Math.PI, a1);
    }
    const p = (/** @type {number} */ r, /** @type {number} */ a) => `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M${p(r1, a0)}A${r1},${r1} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
  }

  /**
   * Donut of a whole split into a few parts, with a figure in the middle. Parts keep a 2px surface gap;
   * each is its own hover target. Always paired with a table that carries the exact numbers.
   * @param {{key:string, label:string, value:number, fmt:string}[]} parts
   * @param {{id:string, size:number, big:string, small:string, aria:string}} o
   */
  function donut(parts, o) {
    const total = parts.reduce((s, p) => s + p.value, 0);
    const r1 = o.size / 2;
    const r0 = r1 * 0.64;
    let s = `<svg class="donut" width="${o.size}" height="${o.size}" viewBox="0 0 ${o.size} ${o.size}" role="img" aria-label="${esc(o.aria)}">`;
    if (total > 0) {
      let a = 0;
      parts
        .filter((p) => p.value > 0)
        .forEach((p) => {
          const span = (p.value / total) * Math.PI * 2;
          const id = `${o.id}-${p.key}`;
          tips.set(id, tipHtml(p.label, [{ key: p.key, label: p.fmt, value: pct(p.value, total) }]));
          s += `<path class="donut-seg s-${p.key} hit-mark" data-tip="${id}" tabindex="0" aria-label="${esc(`${p.label}: ${p.fmt}, ${pct(p.value, total)}`)}" d="${arcPath(r1, r1, r0, r1 - 1, a, a + span)}"/>`;
          a += span;
        });
    } else {
      s += `<path class="donut-empty" d="${arcPath(r1, r1, r0, r1 - 1, 0, Math.PI * 2)}"/>`;
    }
    const fit = Math.min(20, (r0 * 2 * 0.8) / (Math.max(1, o.big.length) * 0.56)); // ~0.56em per character
    s += `<text class="donut-big" x="${r1}" y="${r1}" dy="-0.05em" text-anchor="middle" style="font-size:${fit.toFixed(1)}px">${esc(o.big)}</text>`;
    s += `<text class="donut-small" x="${r1}" y="${r1}" dy="1.35em" text-anchor="middle">${esc(o.small)}</text>`;
    return s + '</svg>';
  }

  /** Legend beside a donut: swatch, name, share. */
  function donutLegend(/** @type {{key:string,label:string,value:number}[]} */ parts) {
    const total = parts.reduce((s, p) => s + p.value, 0);
    return `<ul class="donut-legend">${parts
      .filter((p) => p.value > 0)
      .map((p) => `<li><span class="sw s-${p.key}"></span><span class="dl-name">${esc(p.label)}</span><b>${pct(p.value, total)}</b></li>`)
      .join('')}</ul>`;
  }

  /** Languages with their own colour: the top 3 by time over all your data, so a colour never moves between ranges. */
  function languageSlots() {
    /** @type {Record<string, number>} */
    const ms = {};
    for (const d of Object.values(payload.data.days || {})) {
      for (const [lang, v] of Object.entries(/** @type {any} */ (d).languages || {})) ms[lang] = (ms[lang] || 0) + ((/** @type {any} */ (v)).ms || 0);
    }
    /** @type {Record<string, string>} */
    const slots = {};
    Object.entries(ms)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .forEach(([lang], i) => (slots[lang] = `lang${i + 1}`));
    return slots;
  }

  function languagesCard(/** @type {any} */ agg) {
    const langs = agg.languages || {};
    const slots = languageSlots();
    const named = Object.entries(slots).map(([lang, key]) => ({ key, label: lang, value: (langs[lang] || {}).ms || 0 }));
    const other = Object.entries(langs)
      .filter(([lang]) => !slots[lang])
      .reduce((s, [, v]) => s + ((/** @type {any} */ (v)).ms || 0), 0);
    const parts = named.concat([{ key: 'other', label: 'Other', value: other }]).map((p) => ({ ...p, fmt: dur(p.value) }));
    const total = parts.reduce((s, p) => s + p.value, 0);
    const chart = total
      ? `<div class="donut-row">${donut(parts, { id: 'lang', size: 132, big: dur(total), small: 'coding', aria: 'Donut: share of coding time per language' })}${donutLegend(parts)}</div>`
      : '';
    return `<section class="card"><h2>Languages</h2>${chart}${breakdownTable(langs, 'language', (name) => slots[name] || (total ? 'other' : ''))}</section>`;
  }

  /**
   * 24-hour clock: one wedge per hour, midnight at the top, length = minutes (your time inside,
   * AI agent time stacked outside). Rings mark the minutes; every wedge has a tooltip.
   */
  function clockChart(/** @type {HTMLElement} */ el, /** @type {any} */ hours, /** @type {any} */ agentHours) {
    const avail = (el.parentElement || el).clientWidth;
    // Beside the table when the card is wide; the full width (up to 360) when the table wraps below.
    const size = Math.round(Math.min(360, Math.max(240, avail >= 640 ? avail * 0.42 : avail)));
    const c = size / 2;
    const rMax = c - 26;
    const r0 = size * 0.17;
    const you = Array.from({ length: 24 }, (_, h) => (hours[String(h)] || 0) / 60000);
    const agent = Array.from({ length: 24 }, (_, h) => (agentHours[String(h)] || 0) / 60000);
    const totals = you.map((v, h) => v + agent[h]);
    const ticks = niceTicks(Math.max(0, ...totals), 'minutes');
    const top = ticks[ticks.length - 1];
    const r = (/** @type {number} */ v) => r0 + (v / top) * (rMax - r0);
    const slice = (Math.PI * 2) / 24;
    const pad = 0.018;
    let s = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="24-hour clock of your active time and AI agent time by hour">`;
    let lastLabelR = -Infinity;
    ticks.slice(1).forEach((t, i, rest) => {
      s += `<circle class="gridline ring" cx="${c}" cy="${c}" r="${r(t).toFixed(1)}"/>`;
      const outermost = i === rest.length - 1;
      if (!outermost && r(t) - lastLabelR >= 14) {
        s += `<text class="tick" x="${c + 4}" y="${(c - r(t)).toFixed(1)}" dy="-0.25em">${fmtTick(t, 'minutes')}</text>`;
        lastLabelR = r(t);
      }
    });
    s += `<circle class="axis ring" cx="${c}" cy="${c}" r="${r0}"/>`;
    for (let h = 0; h < 24; h += 3) {
      const a = h * slice;
      s += `<text class="tick" x="${(c + (rMax + 16) * Math.sin(a)).toFixed(1)}" y="${(c - (rMax + 16) * Math.cos(a)).toFixed(1)}" dy="0.32em" text-anchor="middle">${hourLabel(h)}</text>`;
    }
    for (let h = 0; h < 24; h++) {
      const a0 = h * slice + pad;
      const a1 = (h + 1) * slice - pad;
      if (you[h] > 0) s += `<path class="wedge s-time" d="${arcPath(c, c, r0, r(you[h]), a0, a1)}"/>`;
      if (agent[h] > 0) s += `<path class="wedge s-agent" d="${arcPath(c, c, r(you[h]) + (you[h] > 0 ? 1.5 : 0), r(totals[h]) + 1.5, a0, a1)}"/>`;
      const id = `hour-${h}`;
      const title = `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}`;
      tips.set(id, tipHtml(title, [
        { key: 'agent', label: 'AI agents', value: fmtValue(agent[h], 'minutes') },
        { key: 'time', label: 'You', value: fmtValue(you[h], 'minutes') },
        { key: '', label: 'Total', value: fmtValue(totals[h], 'minutes') },
      ]));
      s += `<path class="hit" data-tip="${id}" tabindex="0" aria-label="${esc(`${title}: ${fmtValue(totals[h], 'minutes')}`)}" d="${arcPath(c, c, r0, rMax, h * slice, (h + 1) * slice)}"/>`;
    }
    const peak = totals.indexOf(Math.max(...totals));
    const any = totals[peak] > 0;
    s += `<text class="donut-small" x="${c}" y="${c}" dy="-0.6em" text-anchor="middle">${any ? 'Peak' : 'No data'}</text>`;
    if (any) s += `<text class="donut-big" x="${c}" y="${c}" dy="0.75em" text-anchor="middle">${hourLabel(peak)}</text>`;
    el.innerHTML = s + '</svg>';
  }

  /** Time per part of the day, beside the clock: the clock's numbers without hovering. */
  function dayParts(/** @type {any} */ hours, /** @type {any} */ agentHours) {
    const parts = [
      ['Night', 0, 6],
      ['Morning', 6, 12],
      ['Afternoon', 12, 18],
      ['Evening', 18, 24],
    ];
    const sum = (/** @type {any} */ map, /** @type {number} */ a, /** @type {number} */ b) => {
      let t = 0;
      for (let h = a; h < b; h++) t += map[String(h)] || 0;
      return t;
    };
    return `<table class="tbl dayparts"><thead><tr><th>Part of day</th><th class="n">You</th><th class="n">AI agents</th></tr></thead><tbody>${parts
      .map(([name, a, b]) => `<tr><td>${name} <span class="muted">${hourLabel(/** @type {number} */ (a))}–${hourLabel(/** @type {number} */ (b) % 24)}</span></td><td class="n">${dur(sum(hours, /** @type {number} */ (a), /** @type {number} */ (b)))}</td><td class="n">${dur(sum(agentHours, /** @type {number} */ (a), /** @type {number} */ (b)))}</td></tr>`)
      .join('')}</tbody></table>`;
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
