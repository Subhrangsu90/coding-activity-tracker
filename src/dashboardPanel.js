'use strict';
const vscode = require('vscode');
const crypto = require('crypto');

class DashboardPanel {
  /** @type {DashboardPanel | undefined} */
  static current;

  static show(context, getData) {
    if (DashboardPanel.current) {
      DashboardPanel.current.panel.reveal();
      DashboardPanel.current.post();
      return;
    }
    const panel = vscode.window.createWebviewPanel('codingActivity.dashboard', 'Coding Activity', vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
    });
    DashboardPanel.current = new DashboardPanel(panel, context, getData);
  }

  static refresh() {
    const cur = DashboardPanel.current;
    if (cur && cur.panel.visible) cur.post();
  }

  constructor(panel, context, getData) {
    this.panel = panel;
    this.getData = getData;
    this.disposables = [];
    panel.iconPath = new vscode.ThemeIcon('graph');
    panel.webview.html = this.html(panel.webview, context.extensionUri);
    panel.webview.onDidReceiveMessage(
      (msg) => {
        if (msg.type === 'ready' || msg.type === 'refresh') this.post();
        else if (msg.type === 'export') vscode.commands.executeCommand('codingActivity.exportData');
        else if (msg.type === 'togglePause') vscode.commands.executeCommand('codingActivity.togglePause');
      },
      null,
      this.disposables
    );
    panel.onDidChangeViewState(() => panel.visible && this.post(), null, this.disposables);
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  post() {
    if (this.posting) return; // never re-enter while gathering data
    this.posting = true;
    try {
      this.panel.webview.postMessage({ type: 'data', ...this.getData() });
    } finally {
      this.posting = false;
    }
  }

  html(webview, extensionUri) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'dashboard.css'));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'dashboard.js'));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css}">
<title>Coding Activity</title>
</head>
<body>
<main id="app" class="viz-root" aria-busy="true">${skeleton()}</main>
<div id="tooltip" class="tooltip" role="tooltip" hidden></div>
<script nonce="${nonce}" src="${js}"></script>
</body>
</html>`;
  }

  dispose() {
    DashboardPanel.current = undefined;
    for (const d of this.disposables) d.dispose();
  }
}

/** Placeholder shaped like the dashboard's first screen, shown until the first data message arrives. */
function skeleton() {
  // The CSP allows no inline styles, so every size comes from a class in dashboard.css.
  const sk = (cls) => `<span class="sk ${cls}"></span>`;
  const tile = `<div class="tile">${sk('sk-label')}${sk('sk-value')}${sk('sk-sub')}${sk('sk-spark')}</div>`;
  const card = (size) => `<section class="card">${sk('sk-h2')}${sk(`sk-block sk-${size}`)}</section>`;
  return `<span class="sr-only">Loading dashboard</span>
<div class="skeleton" aria-hidden="true">
  <header class="top">
    <div>${sk('sk-title')}${sk('sk-line')}</div>
    <div class="controls">${sk('sk-btn sk-seg')}${sk('sk-btn')}${sk('sk-btn')}</div>
  </header>
  <section class="tiles">${tile.repeat(9)}</section>
  ${card('sm')}
  ${card('lg')}
  <div class="grid2">${card('md')}${card('md')}</div>
</div>`;
}

module.exports = { DashboardPanel };
