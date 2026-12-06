# Contributing

## Setup

```sh
npm install         # dev tools (vsce)
npm test            # unit tests for the edit classifier and storage (plain Node, no VS Code needed)
npm run package     # build coding-activity-ai-tracker-<version>.vsix
```

Press `F5` in VS Code to start a second window with the extension loaded. To publish a release, see [PUBLISHING.md](PUBLISHING.md).

## Project layout

| File | Purpose |
| --- | --- |
| `src/extension.js` | Activation, commands, status bar |
| `src/tracker.js` | Listens to editor events and records time, edits and lines |
| `src/classifier.js` | Pure logic that decides manual, paste, AI or agent (unit-tested) |
| `src/storage.js` | JSON storage with a lock file, safe when several windows are open |
| `src/log.js` | Output channel for errors |
| `src/dashboard.js`, `media/` | Dashboard webview |
| `scripts/` | Icon generator and pre-release check |
