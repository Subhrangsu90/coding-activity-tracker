# Coding Activity Tracker

A VS Code extension that tracks your coding activity and shows how much of your code you **typed by hand**, **pasted**, or got from **AI**. Everything stays in a local JSON file on your computer. Nothing is uploaded, and no source code is stored, only counts.

It also works in VS Code-based editors such as Cursor, Windsurf and VSCodium.

## What it tracks

| Metric | How |
|---|---|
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

**Install the packaged file:**

```
code --install-extension coding-activity-tracker-0.1.0.vsix
```

or, in VS Code, open the Extensions view, click `…` → *Install from VSIX…*, and choose the file.

**Run from source (for development):** open this folder in VS Code and press `F5`. A second VS Code window opens with the extension loaded.

**Build the .vsix yourself:**

```
npx @vscode/vsce package --skip-license --allow-missing-repository
```

## Settings

| Setting | Default | |
|---|---|---|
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

## Where the data lives

`activity.json` in the extension's global storage folder. Run *Coding Activity: Open Raw Data File* to see it. On Windows it's under `%APPDATA%\Code\User\globalStorage\local-dev.coding-activity-tracker\`.

## Development

```
npm test        # unit tests for the edit classifier and storage (plain Node, no VS Code needed)
```

| File | Purpose |
|---|---|
| `src/extension.js` | Activation, commands, status bar |
| `src/tracker.js` | Listens to editor events and records time, edits and lines |
| `src/classifier.js` | Pure logic that decides manual, paste, AI or agent (unit-tested) |
| `src/storage.js` | JSON storage, safe when several windows are open |
| `src/dashboard.js`, `media/` | Dashboard webview |
