'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toCsv, formatDuration } = require('../src/format');

test('durations read as hours and minutes', () => {
  assert.strictEqual(formatDuration(0), '0m');
  assert.strictEqual(formatDuration(20_000), '<1m');
  assert.strictEqual(formatDuration(42 * 60_000), '42m');
  assert.strictEqual(formatDuration(125 * 60_000), '2h 05m');
});

test('CSV: agent time and the day\'s top branch, quoted when the name needs it', () => {
  const csv = toCsv({
    days: {
      '2026-12-07': {
        activeMs: 3_600_000,
        agentMs: 600_000,
        projects: { app: { ms: 3_600_000, branches: { main: { ms: 1_200_000 }, 'fix, "quotes"': { ms: 2_400_000 } } } },
      },
      '2026-12-06': { activeMs: 60_000 },
    },
  });
  const [header, older, newer] = csv.trim().split('\n');
  assert.deepStrictEqual(header.split(',').slice(-3), ['ai_agent_minutes', 'top_branch', 'top_branch_minutes']);
  assert.ok(older.startsWith('2026-12-06,'), 'rows sorted by date');
  assert.ok(older.endsWith(',0,,0'), 'no branch data: empty name, 0 minutes');
  assert.ok(newer.endsWith(',10,"fix, ""quotes""",40'), newer);
});
