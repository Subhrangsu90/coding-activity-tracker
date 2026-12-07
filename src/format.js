'use strict';

function formatDuration(ms) {
  const m = Math.round((ms || 0) / 60000);
  if (m < 1) return ms > 0 ? '<1m' : '0m';
  const h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
}

const CSV_COLUMNS = [
  ['date', (k) => k],
  ['active_minutes', (k, d) => min(d.activeMs)],
  ['window_focused_minutes', (k, d) => min(d.focusedMs)],
  ['sessions', (k, d) => d.sessions || 0],
  ['longest_session_minutes', (k, d) => min(d.longestSessionMs)],
  ['deep_work_sessions', (k, d) => d.deepWorkSessions || 0],
  ['keystroke_edits', (k, d) => d.keystrokes || 0],
  ['lines_by_hand', (k, d) => (d.lines || {}).manual || 0],
  ['lines_ai_completion', (k, d) => (d.lines || {}).ai || 0],
  ['lines_ai_agent', (k, d) => (d.lines || {}).agent || 0],
  ['lines_pasted', (k, d) => (d.lines || {}).paste || 0],
  ['lines_changed_on_disk', (k, d) => (d.lines || {}).external || 0],
  ['chars_by_hand', (k, d) => (d.chars || {}).manual || 0],
  ['chars_ai_completion', (k, d) => (d.chars || {}).ai || 0],
  ['chars_ai_agent', (k, d) => (d.chars || {}).agent || 0],
  ['chars_pasted', (k, d) => (d.chars || {}).paste || 0],
  ['chars_changed_on_disk', (k, d) => (d.chars || {}).external || 0],
  ['deleted_lines', (k, d) => d.deletedLines || 0],
  ['undo_redo', (k, d) => d.undoRedo || 0],
  ['saves', (k, d) => d.saves || 0],
  ['debug_sessions', (k, d) => d.debugSessions || 0],
  ['debug_minutes', (k, d) => min(d.debugMs)],
  ['terminals_opened', (k, d) => d.terminalsOpened || 0],
  // New columns go last, so spreadsheets built on earlier exports keep working.
  ['ai_agent_minutes', (k, d) => min(d.agentMs)],
];

function min(ms) {
  return Math.round(((ms || 0) / 60000) * 10) / 10;
}

function toCsv(data) {
  const rows = [CSV_COLUMNS.map((c) => c[0]).join(',')];
  for (const key of Object.keys(data.days || {}).sort()) {
    const d = data.days[key];
    rows.push(CSV_COLUMNS.map((c) => c[1](key, d)).join(','));
  }
  return rows.join('\n') + '\n';
}

module.exports = { formatDuration, toCsv };
