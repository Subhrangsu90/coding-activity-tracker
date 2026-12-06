'use strict';
// Refuses to publish while package.json still has placeholders or the changelog lacks this version.
// Run by `npm run release` before `vsce publish`; `npm run check-release` runs it alone.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const problems = [];

const placeholder = /YOUR-/;
if (placeholder.test(pkg.publisher)) problems.push('package.json "publisher": set your Marketplace publisher ID.');
for (const field of ['repository', 'bugs', 'homepage']) {
  if (placeholder.test(JSON.stringify(pkg[field] || ''))) problems.push(`package.json "${field}": set your GitHub repository URL.`);
}
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
if (placeholder.test(readme)) problems.push('README.md still contains a YOUR-... placeholder.');

const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
if (!changelog.includes(`## [${pkg.version}]`)) problems.push(`CHANGELOG.md has no "## [${pkg.version}]" entry.`);

for (const f of ['LICENSE', pkg.icon]) {
  if (!fs.existsSync(path.join(root, f))) problems.push(`${f} is missing.`);
}

if (problems.length) {
  console.error('Not ready to publish:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Ready to publish ${pkg.publisher}.${pkg.name} v${pkg.version}.`);
