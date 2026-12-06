# Coding Activity Tracker

See how much time you spend coding, and how much of your code you **typed by hand**, **pasted**, or got from **AI**.

Everything stays on your computer. No source code is stored, nothing is uploaded, and there is no telemetry.

## Features

- **Active coding time**: counted only while you're actually working in the editor. Idle time and time away from the window don't count.
- **Where your code comes from**: new lines split into typed by hand, pasted, AI completions and chat, AI agents, and files changed on disk.
- **AI share**: the percentage of new lines written by AI, today and over time.
- **Dashboard**: daily charts, time of day, languages, projects, and a daily table, for today, 7, 30 or 90 days, or all time.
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
| AI agents | A file changes while you're working in another file or window, as when Copilot agent mode, Claude Code or similar tools edit files. |
| Changed on disk | Lines are added to workspace files that aren't open in the editor, for example by a command-line tool. |

A line counts once it gains at least 3 non-space characters, and it goes to whichever source wrote most of it. Reformatting, format-on-save, renames, and undo/redo don't count as new code. Changes to more than 25 files at once, such as a git checkout or a package install, are skipped.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `codingActivity.idleTimeoutMinutes` | `3` | Minutes without activity after which time stops counting. |
| `codingActivity.detectInlineSuggestionAccept` | `true` | Detect inline AI suggestions accepted with Tab or `Ctrl+→` (`Cmd+→` on Mac). Turn off if it conflicts with another extension's Tab key. |
| `codingActivity.trackExternalChanges` | `true` | Count lines added to files that change on disk while not open. |
| `codingActivity.excludedFolders` | `node_modules`, `.git`, `dist`, … | Folders ignored when watching for on-disk changes. |
| `codingActivity.showStatusBar` | `true` | Show today's time and AI share in the status bar. |

## Privacy

- Data is saved in a local file, `activity.json`, in VS Code's storage folder for this extension.
- Only numbers are stored: times, line and character counts, language names, and workspace folder names. No code, file contents or file names.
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
