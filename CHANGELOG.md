# Changelog

All notable changes to Coding Activity Tracker are listed here, newest first.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

#### Line counting

- Switching branches or pulling no longer counts the changes in your open files as AI code. When VS Code reloads an open file from disk, its new lines count as changed on disk. A checkout that touches more than 25 files is still skipped, whether the files are open or not.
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
