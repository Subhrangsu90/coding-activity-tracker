# Changelog

All notable changes to Coding Activity Tracker are listed here, newest first.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [0.3.1] - 2026-12-09

### Changed

- The dashboard shows a skeleton of its layout while it loads, instead of "Loading…".
- A dashboard tile that more than doubled against the previous period shows how many times as much (for example "▲ 49× vs yesterday") instead of a large percentage such as "▲ 4750%".

### Fixed

#### Line counting

- Files your repository's `.gitignore` ignores (build output, caches, `.env` files) are no longer counted as AI agent lines or agent time when they change on disk. A framework's dev server rebuilding its cache could add over 100,000 agent lines in a day.
- Build-cache folders (`.angular`, `.vite`, `.turbo`, `.svelte-kit`, `.cache`, `.nx`, `.parcel-cache` and others) are always skipped, even if you have customised `codingActivity.excludedFolders`.
- Temporary files that editors and tools write before renaming them over the real file (such as `app.ts.903c00f93918`, `app.ts.tmp.123.456`, `app.ts~`) are no longer counted, so the same lines aren't counted twice. They also no longer show up as odd languages on the dashboard.
- `.tsbuildinfo` files are skipped.

## [0.3.0] - 2026-12-07

### Added

- **Year heatmap**: a calendar of the last 12 months on the dashboard, one square per day, coloured by your active coding time (none, under 30m, 30m–1h, 1–3h, 3h+). Hover a day to see your time, AI agent time and new lines. It also shows days coded, total time and your longest streak in the year.
- **Time per git branch**: time and new lines are recorded per git branch of the file you're working on, shown in a new Branches table on the dashboard. The CSV export gains `top_branch` and `top_branch_minutes` columns, and the JSON export has every branch. Worktrees and submodules are supported.
- **Trends on the dashboard tiles**: each number shows how it changed against the previous period of the same length (for example "▲ 18% vs previous 7 days", or "vs yesterday" for Today; AI share in percentage points), and a 14-day trend line in the colour of its chart series.

### Changed

- **New chart types on the dashboard:**
  - *Coding time per day* is a stacked area chart with a crosshair for 30 days, 90 days and All time; Today and 7 days keep columns.
  - *Where your lines came from* is a donut with the AI share in the middle, above the table with the exact numbers.
  - *Time of day* is a 24-hour clock (midnight at the top, one wedge per hour, your time inside and AI agent time outside), next to a table of time per part of the day.
  - *Languages* gets a donut of coding time: your 3 most-used languages keep their own colours across every date range, the rest are grouped as Other.
- The dashboard tiles form an even 3 × 3 grid, then 2 columns and 1 column in narrower panels.
- CSV export quotes values that contain commas or quotes.

## [0.2.0] - 2026-12-07

### Added

- **AI agent time**: how long AI agents worked while you were away from VS Code or idle, such as an agent that keeps coding while you browse. It has its own tile, is stacked with your own time in the per-day and time-of-day charts, and appears in the daily table, the status bar tooltip and the CSV export (`ai_agent_minutes`, the last column). It never overlaps your active time, and your streak and sessions still count only your own time.
- **Git detection**: the extension watches each repository's `.git` folder, so files changed by git (checkout, switch, pull, merge, rebase, reset, cherry-pick, stash) are never counted as anyone's new code. A commit doesn't count as git changing files, so an agent that commits its work still gets credit for it.

### Changed

- Files that AI agents and tools write straight to disk (Claude Code, Codex CLI and others) now count as **AI agents & tools** lines and toward AI share, whether the file is open in the editor or not. They used to be shown separately as "Changed on disk", which the dashboard now shows only for older data.

### Fixed

#### Line counting

- Switching branches or pulling no longer counts the changes in your open files as AI code.
- An exported CSV or JSON file saved inside your workspace is no longer counted as lines changed on disk.
- A line you type and then delete no longer counts as a written line.
- Typing right after a paste is now recorded after the paste, so lines go to the right source and no time is counted twice.

#### Time and sessions

- Switching to another app, pausing tracking or closing the window after a break no longer adds an extra coding session.
- Time that runs past the hour or past midnight is now split between the hours and days it belongs to, instead of all going to the later one.

#### Several VS Code windows

- Two windows can no longer both clear a lock left by a crashed window and then save at the same time, which could lose a few seconds of one window's stats.
- Saving no longer freezes VS Code for up to a second while another window is saving. The save is retried a moment later.
- A window in the background now shows the totals saved by your other windows in its status bar, updated every 30 seconds.

#### Dashboard

- The time-of-day chart's labels no longer overlap on long ranges such as All time.

## [0.1.1] - 2026-12-07

### Changed

- Clearer Marketplace page: features, getting started, how code is classified, settings, privacy and troubleshooting.
- Mac keyboard shortcuts are listed alongside the Windows and Linux ones.

## [0.1.0] - 2026-12-07

First release.

### Added

- Tracks active coding time, sessions, focus sessions and streaks.
- Counts new lines and characters by source: typed by hand, pasted, AI completions and chat, AI agents and background edits, and files changed on disk.
- Dashboard with daily charts, time of day, languages, projects and a daily table, for today, 7, 30 or 90 days, or all time.
- Status bar item with today's active time and AI share.
- Export to CSV or JSON, pause and resume tracking, and delete all data.
- All data stays in a local file. No network access and no telemetry.
