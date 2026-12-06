# Coding Activity Tracker

A VS Code extension that tracks your coding activity and shows how much of your code you **typed by hand**, **pasted**, or got from **AI**. Everything stays in a local JSON file on your computer. Nothing is uploaded, and no source code is stored, only counts.

It also works in VS Code-based editors such as Cursor, Windsurf and VSCodium.

## What it tracks

| Metric | How |
| --- | --- |
| Active coding time | Time between editor events (typing, cursor moves, scrolling, switching files) while the window is focused. Gaps longer than the idle timeout (3 min by default) don't count. |
| Window-open time | Time the editor window is focused, active or not. |
| Sessions, longest session, focus sessions | A session ends after an idle gap. Sessions of 25 min or more count as focus sessions. |
| Lines & characters **typed by hand** | Single keystrokes, Enter with auto-indent, auto-closed brackets, IntelliSense word completions. |
| Lines & characters **pasted** | Inserted text that matches the clipboard. |
| Lines & characters from **AI completions & chat** | An inline suggestion accepted with Tab or Ctrl+→, or a block of code inserted at once into the file you're editing that isn't from the clipboard. |
| Lines & characters from **AI agents & background edits** | Changes to files you're not currently in, or made while the window isn't focused (agent mode, Claude Code, and similar). |
| Lines **changed on disk** | Lines added to workspace files that aren't open in the editor (CLI tools). Changes to more than 25 files at once, such as a git checkout or a package install, are skipped. |
| AI share | AI lines ÷ all lines added in the editor. |
| Per language, per project, per hour of day | Time and lines, broken down. |
| Other | Keystroke edits, typing pace, deleted lines, undo/redo, saves, debug sessions and time, terminals opened, streak. |

**How lines are counted.** While you work on a line, the characters each source adds to it are summed. When you press Enter or move to another line, the line goes to whichever source wrote most of it, provided it gained at least 3 non-space characters. Multi-line blocks count each new non-blank line, and lines that were only re-indented or kept unchanged inside a replaced block don't count. Reformatting, format-on-save, renames and undo/redo are not counted as new code.

## Using it

- **Status bar** (bottom right): today's active time and AI share. Click it to open the dashboard.
- **Command Palette** (`Ctrl+Shift+P`), under "Coding Activity":
  - *Show Dashboard*: charts and tables for today, 7, 30 or 90 days, or all time
  - *Pause / Resume Tracking*
  - *Export Data (JSON or CSV)*
  - *Open Raw Data File*
  - *Delete All Tracked Data*

## Install

Search for **Coding Activity Tracker** in the Extensions view (`Ctrl+Shift+X`) and click *Install*. Tracking starts right away; there is nothing to configure.

For an offline install, download the `.vsix` file and run `code --install-extension coding-activity-ai-tracker-0.1.0.vsix`, or use *Install from VSIX…* in the Extensions view's `…` menu.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `codingActivity.idleTimeoutMinutes` | `3` | Idle gap after which time stops counting |
| `codingActivity.detectInlineSuggestionAccept` | `true` | Catch Tab / Ctrl+→ on inline AI suggestions. Turn off if it conflicts with another extension's Tab key. |
| `codingActivity.trackExternalChanges` | `true` | Count lines added on disk to files that aren't open |
| `codingActivity.excludedFolders` | `node_modules`, `.git`, `dist`, … | Folders ignored for on-disk changes |
| `codingActivity.showStatusBar` | `true` | Show the status bar item |

## Limitations

VS Code's API doesn't say *where* an edit came from, so sources are inferred from what the edit looks like. That is accurate for everyday typing, pasting and AI completions, but:

- Multi-line snippets and large code actions (quick fixes, auto-imports) may be counted as AI.
- An AI suggestion accepted some other way than Tab or Ctrl+→ is detected by its size, so a very short one (a single word) can count as typed.
- For files that change on disk without being open, changes are counted from the second change on, because the extension needs a previous version to compare against. New files count right away.
- Each VS Code window saves its numbers every 30 seconds, so a window that crashes can lose up to 30 seconds of stats.

## Privacy

- Data is stored in `activity.json` in VS Code's storage folder for this extension, on your computer. Run *Coding Activity: Open Raw Data File* to see it.
- Only counts are stored: times, line and character counts, language IDs and workspace folder names. No source code, file contents or file names are stored.
- The extension makes no network requests and sends no telemetry.
- The clipboard is read only at the moment you insert text, to tell a paste from other insertions. Its content is compared, never stored.
- *Delete All Tracked Data* removes the file. Uninstalling the extension doesn't delete it.

With several VS Code windows open, all of them add to the same file. In a remote window (SSH, WSL, Dev Containers) the extension runs on the remote machine and keeps that machine's numbers there. It also runs in Restricted Mode, because it never runs code from the workspace.

## Troubleshooting

- **Something looks wrong or isn't counted:** open *View → Output* and pick **Coding Activity** in the dropdown. Errors are logged there; please include them when you report an issue.
- **Tab no longer accepts suggestions the way you expect:** turn off `codingActivity.detectInlineSuggestionAccept`. AI completions are then detected by their size only.
- **Numbers seem low after a crash:** each window saves every 30 seconds, so up to 30 seconds can be lost.

## Development

```sh
npm install         # dev tools (vsce)
npm test            # unit tests for the edit classifier and storage (plain Node, no VS Code needed)
npm run package     # build coding-activity-ai-tracker-<version>.vsix
```

Press `F5` in VS Code to start a second window with the extension loaded. To publish a release, see [PUBLISHING.md](PUBLISHING.md).

| File | Purpose |
| --- | --- |
| `src/extension.js` | Activation, commands, status bar |
| `src/tracker.js` | Listens to editor events and records time, edits and lines |
| `src/classifier.js` | Pure logic that decides manual, paste, AI or agent (unit-tested) |
| `src/storage.js` | JSON storage with a lock file, safe when several windows are open |
| `src/log.js` | Output channel for errors |
| `src/dashboard.js`, `media/` | Dashboard webview |
| `scripts/` | Icon generator and pre-release check |
