'use strict';
const vscode = require('vscode');

/** Messages go to Output → "Coding Activity", so users can attach them to bug reports. */
/** @type {vscode.LogOutputChannel | undefined} */
let channel;

function init(context) {
  channel = vscode.window.createOutputChannel('Coding Activity', { log: true });
  context.subscriptions.push(channel);
}

const describe = (err) => (err && err.stack) || String(err);

module.exports = {
  init,
  info: (msg) => (channel ? channel.info(msg) : console.log('[coding-activity]', msg)),
  warn: (msg) => (channel ? channel.warn(msg) : console.warn('[coding-activity]', msg)),
  error: (msg, err) =>
    channel ? channel.error(err ? `${msg}: ${describe(err)}` : msg) : console.error('[coding-activity]', msg, err || ''),
  show: () => channel && channel.show(true),
};
