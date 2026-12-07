'use strict';
const vscode = require('vscode');
const fs = require('fs');
const { Store, dayKey } = require('./storage');
const { ActivityTracker } = require('./tracker');
const { DashboardPanel } = require('./dashboardPanel');
const { toCsv, formatDuration } = require('./format');
const log = require('./log');

let tracker;

function activate(context) {
  log.init(context);
  const store = new Store(context.globalStorageUri.fsPath);
  log.info(`Version ${context.extension.packageJSON.version}. Stats file: ${store.file}`);

  const status = vscode.window.createStatusBarItem('codingActivity.status', vscode.StatusBarAlignment.Right, 100);
  status.name = 'Coding Activity';
  status.command = 'codingActivity.showDashboard';
  context.subscriptions.push(status);

  let lastStatus = 0;
  const refreshStatus = (force) => {
    const now = Date.now();
    if (!force && now - lastStatus < 5000) return;
    lastStatus = now;
    updateStatus(status, store, tracker);
  };

  tracker = new ActivityTracker(context, store, (reason) => {
    refreshStatus(reason !== 'tick');
    if (reason === 'flush') DashboardPanel.refresh();
  });

  const getData = () => {
    tracker.flush(false); // don't notify: the notification would refresh the dashboard and call this again
    return { data: store.snapshot(true), today: dayKey(), paused: tracker.paused };
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('codingActivity.showDashboard', () => DashboardPanel.show(context, getData)),

    vscode.commands.registerCommand('codingActivity.togglePause', async () => {
      const paused = await tracker.togglePause();
      vscode.window.showInformationMessage(paused ? 'Coding activity tracking paused.' : 'Coding activity tracking resumed.');
      DashboardPanel.refresh();
    }),

    vscode.commands.registerCommand('codingActivity.exportData', async () => {
      const pick = await vscode.window.showQuickPick(
        [
          { label: 'CSV', description: 'One row per day, opens in Excel or Google Sheets', ext: 'csv' },
          { label: 'JSON', description: 'Everything, including languages, projects and hours', ext: 'json' },
        ],
        { placeHolder: 'Export format' }
      );
      if (!pick) return;
      const { data } = getData();
      const home = vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(require('os').homedir());
      const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.joinPath(home, `coding-activity-${dayKey()}.${pick.ext}`),
        filters: pick.ext === 'csv' ? { CSV: ['csv'] } : { JSON: ['json'] },
      });
      if (!target) return;
      const body = pick.ext === 'csv' ? toCsv(data) : JSON.stringify(data, null, 2);
      if (target.scheme === 'file') tracker.ignoreOwnWrite(target.fsPath); // don't count the export as code you wrote
      try {
        await vscode.workspace.fs.writeFile(target, Buffer.from(body, 'utf8'));
      } catch (err) {
        log.error('Export failed', err);
        vscode.window.showErrorMessage(`Could not export: ${err.message}`);
        return;
      }
      vscode.window.showInformationMessage(`Exported coding activity to ${target.fsPath}`);
    }),

    vscode.commands.registerCommand('codingActivity.openDataFile', async () => {
      tracker.flush();
      if (!fs.existsSync(store.file)) {
        vscode.window.showInformationMessage('No data saved yet. Start coding; stats are saved every 30 seconds.');
        return;
      }
      await vscode.window.showTextDocument(vscode.Uri.file(store.file), { preview: true });
    }),

    vscode.commands.registerCommand('codingActivity.resetData', async () => {
      const ok = await vscode.window.showWarningMessage(
        'Delete all tracked coding activity? This cannot be undone.',
        { modal: true },
        'Delete all data'
      );
      if (ok !== 'Delete all data') return;
      try {
        store.reset();
      } catch (err) {
        log.error('Could not delete data', err);
        vscode.window.showErrorMessage(`Could not delete the stats file: ${err.message}`);
        return;
      }
      refreshStatus(true);
      DashboardPanel.refresh();
      vscode.window.showInformationMessage('All coding activity data deleted.');
    }),

    vscode.commands.registerCommand('codingActivity.acceptInlineSuggestion', () => {
      tracker.markAiAccept();
      return vscode.commands.executeCommand('editor.action.inlineSuggest.commit');
    }),

    vscode.commands.registerCommand('codingActivity.acceptInlineSuggestionWord', () => {
      tracker.markAiAccept();
      return vscode.commands.executeCommand('editor.action.inlineSuggest.acceptNextWord');
    }),

    { dispose: () => tracker && tracker.dispose() }
  );

  tracker.start();
  refreshStatus(true);
}

function updateStatus(item, store, tracker) {
  const cfg = vscode.workspace.getConfiguration('codingActivity');
  if (!cfg.get('showStatusBar', true)) {
    item.hide();
    return;
  }
  if (tracker.paused) {
    item.text = '$(debug-pause) Tracking paused';
    item.tooltip = 'Coding activity tracking is paused. Run "Coding Activity: Pause / Resume Tracking" to resume.';
    item.show();
    return;
  }
  const d = store.dayTotals(dayKey());
  const L = d.lines || {};
  const hand = L.manual || 0;
  const ai = (L.ai || 0) + (L.agent || 0);
  const paste = L.paste || 0;
  const total = hand + ai + paste;
  const aiPct = total ? Math.round((ai / total) * 100) : null;

  item.text = `$(pulse) ${formatDuration(d.activeMs || 0)}` + (aiPct === null ? '' : `  $(sparkle) ${aiPct}% AI`);
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown('**Coding activity today**\n\n');
  md.appendMarkdown('| | |\n|:--|--:|\n');
  md.appendMarkdown(`| Active coding time | ${formatDuration(d.activeMs || 0)} |\n`);
  if (d.agentMs) md.appendMarkdown(`| AI agent time | ${formatDuration(d.agentMs)} |\n`);
  md.appendMarkdown(`| Lines typed by hand | ${hand} |\n`);
  md.appendMarkdown(`| Lines from AI | ${ai} |\n`);
  md.appendMarkdown(`| Lines pasted | ${paste} |\n`);
  md.appendMarkdown(`| Keystroke edits | ${d.keystrokes || 0} |\n`);
  md.appendMarkdown('\nClick to open the dashboard.');
  item.tooltip = md;
  item.show();
}

function deactivate() {
  // Final save happens in tracker.dispose() via context.subscriptions.
}

module.exports = { activate, deactivate };
