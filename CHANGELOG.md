# Changelog

## [Unreleased]

### Fixed

- Switching branches or pulling no longer counts the changes in your open files as AI code. When VS Code reloads an open file from disk, the new lines count as changed on disk, and a checkout that touches more than 25 files is skipped as before, whether the files are open or not.
- An exported CSV or JSON file saved inside your workspace is no longer counted as lines changed on disk.
- Switching to another app, pausing tracking or closing the window after a break no longer adds an extra coding session.
- With several VS Code windows open, two windows can no longer both clear a lock left behind by a crashed window and save at the same time, which could lose a few seconds of one window's stats.

## [0.1.1] - 2026-12-07

- Clearer Marketplace page: features, getting started, how code is classified, settings, privacy and troubleshooting.
- Mac keyboard shortcuts listed alongside Windows and Linux ones.

## [0.1.0] - 2026-12-07

First release.

- Tracks active coding time, sessions, focus sessions and streaks.
- Counts new lines and characters by source: typed by hand, pasted, AI completions and chat, AI agents and background edits, and files changed on disk.
- Dashboard with daily charts, time of day, languages, projects and a daily table, for today, 7, 30 or 90 days, or all time.
- Status bar item with today's active time and AI share.
- Export to CSV or JSON. Pause and resume. Delete all data.
- All data stays in a local file. No network access and no telemetry.
