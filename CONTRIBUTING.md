# Contributing

## Setup

```sh
npm install         # dev tools (vsce)
npm test            # unit tests for the edit classifier and storage (plain Node, no VS Code needed)
npm run package     # build dist/coding-activity-ai-tracker-<version>.vsix
```

Press `F5` in VS Code to start a second window with the extension loaded. To publish a release, see [PUBLISHING.md](PUBLISHING.md).

## Project layout

```text
coding-activity-tracker/
├── src/                    Extension code (runs in the VS Code extension host)
│   ├── extension.js        Activation, commands, status bar
│   ├── tracker.js          Listens to editor events and records time, edits and lines
│   ├── classifier.js       Pure logic that decides manual, paste, AI or agent
│   ├── git.js              Pure git logic: tells git's changes apart from AI agents', reads branch names
│   ├── storage.js          JSON storage with a lock file, safe when several windows are open
│   ├── dashboardPanel.js   Opens the dashboard webview and sends it the data
│   ├── format.js           Duration formatting and CSV export
│   └── log.js              Output channel for errors
├── media/                  Files loaded by the dashboard webview, plus the extension icon
│   ├── dashboard.js        Dashboard page: charts, tiles and table
│   ├── dashboard.css       Dashboard styles, following the VS Code theme
│   └── icon.png            Marketplace and extension icon
├── test/                   Unit tests (node --test, no VS Code needed)
│   ├── classifier.test.js
│   ├── format.test.js
│   ├── git.test.js
│   └── storage.test.js
├── scripts/                Icon generator and pre-release check
├── .github/workflows/      CI: tests on Windows, macOS and Linux, and a packaged .vsix
├── .vscode/launch.json     F5 debug configuration
└── dist/                   Built .vsix files (not committed)
```

`src/` and `media/` are what ship in the extension. `.vscodeignore` leaves out tests, scripts, `dist/` and the contributor docs.
