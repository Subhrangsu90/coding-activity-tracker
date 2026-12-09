# Coding Activity Tracker

See how much time you spend coding, and how much of your code you **typed by hand**, **pasted**, or got from **AI**.

Everything stays on your computer. No source code is stored, nothing is uploaded, and there is no telemetry.

## Features

- **Active coding time**: counted only while you're actually working in the editor. Idle time and time away from the window don't count.
- **AI agent time**: how long AI agents worked while you were away or idle, shown next to your own time, never mixed into it.
- **Where your code comes from**: new lines split into typed by hand, pasted, AI completions and chat, and AI agents and tools.
- **AI share**: the percentage of new lines written by AI, today and over time.
- **Dashboard**: daily charts and trend areas, a 24-hour clock of when you code, donuts for where your lines came from and your languages, projects, git branches, and a daily table, for today, 7, 30 or 90 days, or all time. Each number shows how it changed against the previous period, with a 14-day trend line.
- **Year heatmap**: a calendar of the last 12 months, one square per day, coloured by how long you coded.
- **Time per git branch**: how long you spent on each branch, and how much of its code came from AI.
- **Status bar**: today's coding time and AI share, always visible.
- **More stats**: sessions, longest session, focus sessions (25 min or more), streak, typing pace, deleted lines, undo/redo, saves, and debug time.
- **Export**: download your data as CSV or JSON.

Works in VS Code 1.85 or later, and in VS Code-based editors such as Cursor, Windsurf and VSCodium.

## Getting started

Install the extension. Tracking starts right away, with nothing to set up.

Click the time in the status bar (bottom right) to open the dashboard, or run these commands from the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on Mac):

| Command | What it does |
| --- | --- |
| Coding Activity: Show Dashboard | Opens charts and tables |
| Coding Activity: Pause / Resume Tracking | Stops counting until you resume |
| Coding Activity: Export Data (JSON or CSV) | Saves your data to a file |
| Coding Activity: Open Raw Data File | Shows the stored data |
| Coding Activity: Delete All Tracked Data | Deletes everything, after asking |

## How code is classified

| Source | Counted when |
| --- | --- |
| Typed by hand | You type: single keystrokes, Enter with auto-indent, auto-closed brackets, short IntelliSense completions. |
| Pasted | Inserted text matches your clipboard. |
| AI completions & chat | You accept an inline suggestion with Tab or `Ctrl+→` (`Cmd+→` on Mac), or a block of code appears at once in the file you're editing and didn't come from the clipboard. |
| AI agents & tools | A file changes while you're working in another file or window (Copilot agent mode and similar), or a file is written straight to disk, open in the editor or not (Claude Code, Codex CLI and other tools). |

A line counts once it gains at least 3 non-space characters, and it goes to whichever source wrote most of it. Reformatting, format-on-save, renames, and undo/redo don't count as new code.

**Git is not counted.** Files that git changes (checkout, switch, pull, merge, rebase, reset, cherry-pick, stash) are skipped: the extension watches the repository's `.git` folder to tell git apart from AI agents. A commit doesn't count as git changing files, so an agent that commits its work still gets credit for it. Changes to more than 25 files at once, such as a package install or a build, are skipped too.

**Generated files are not counted.** Files your repository's `.gitignore` ignores (build output, caches, `.env` files), build-cache folders such as `.angular`, `.vite`, `.turbo` and `.svelte-kit`, and the temporary files editors and tools write before renaming them over the real file are all left out. Scripts you run yourself that write code, such as code generators, count as tools; add their output folders to `codingActivity.excludedFolders` to leave them out.

## Your time and AI agent time

- **Active coding time** is your time: it counts while VS Code is focused and you're typing, moving the cursor, scrolling or using the terminal, and stops after the idle timeout.
- **AI agent time** is the time between AI agent edits while you're away from VS Code or idle, using the same idle timeout. If an agent keeps editing while you're browsing, that time shows here.
- The two never overlap, so the dashboard stacks them per day and per hour. Your streak, sessions and focus sessions count only your own time.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `codingActivity.idleTimeoutMinutes` | `3` | Minutes without activity after which time stops counting. |
| `codingActivity.detectInlineSuggestionAccept` | `true` | Detect inline AI suggestions accepted with Tab or `Ctrl+→` (`Cmd+→` on Mac). Turn off if it conflicts with another extension's Tab key. |
| `codingActivity.trackExternalChanges` | `true` | Count files that AI agents and tools write straight to disk as AI agent lines and agent time. Git's changes are never counted. |
| `codingActivity.excludedFolders` | `node_modules`, `.git`, `dist`, … | Folders ignored when watching for on-disk changes. |
| `codingActivity.showStatusBar` | `true` | Show today's time and AI share in the status bar. |

## Privacy

- Data is saved in a local file, `activity.json`, in VS Code's storage folder for this extension.
- Only numbers and names are stored: times, line and character counts, language names, workspace folder names, and git branch names. No code, file contents or file names.
- The clipboard is checked only when you insert text, to recognize a paste. Its content is never stored.
- No network requests and no telemetry.
- *Delete All Tracked Data* removes the file. Uninstalling the extension doesn't.

## Good to know

- VS Code doesn't report where an edit came from, so sources are estimated from what each edit looks like. This is reliable for typing, pasting and AI completions, but multi-line snippets and large quick fixes may count as AI, and a one-word AI suggestion accepted without Tab may count as typed.
- For a file that isn't open, changes on disk count from its second change, because the first one gives the extension a version to compare against. New files count right away.
- With several VS Code windows open, all of them add to the same totals. In a remote window (SSH, WSL, Dev Containers), stats are kept on the remote machine.
- Stats are saved every 30 seconds, so a crash can lose up to the last 30 seconds.

## Troubleshooting

- **Tab doesn't accept suggestions as expected:** turn off `codingActivity.detectInlineSuggestionAccept`.
- **Something isn't counted correctly:** open *View → Output*, choose **Coding Activity**, and include what's there when you [report an issue](https://github.com/Subhrangsu90/coding-activity-tracker/issues).

## License

[MIT](LICENSE)
