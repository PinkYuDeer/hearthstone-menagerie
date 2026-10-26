// Explicit maintenance tool: never import from tests or regenerate on a test run.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, lstatSync } from 'node:fs';
import { noLinks } from './reducer-capture-safety.mjs';
import { baseline, moduleHashes } from './main-reducer-baseline.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const support = new URL('./', import.meta.url);
export { baseline };
export const files = ['live-test-automation.mjs', 'battletag.mjs', 'live-test-rankings.mjs'];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).replaceAll('\r\n', '\n');
if (!process.argv.includes('--create-frozen-main')) throw new Error('Explicit --create-frozen-main required');
const target = new URL('frozen-reducer/baseline.json', support);
const targets = [target, new URL('live-test-reducer-reference.mjs', support),
  ...files.slice(1).map(name => new URL('frozen-reducer/' + name, support))];
for (const path of targets) {
  const checked = noLinks(fileURLToPath(path));
  try { lstatSync(checked); throw new Error('Frozen main target already exists; refusing overwrite'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
mkdirSync(new URL('frozen-reducer/', support), { recursive: true });
const canonicalSourceSha256 = {};
for (const name of files) {
  const text = git('show', `${baseline}:lib/${name}`);
  canonicalSourceSha256[name] = createHash('sha256').update(text).digest('hex');
  if (canonicalSourceSha256[name] !== moduleHashes[name]) throw new Error('Pinned main baseline source drift');
  const rewritten = name === files[0] ? text.replace("'./battletag.mjs'", "'./frozen-reducer/battletag.mjs'")
    .replace("'./live-test-rankings.mjs'", "'./frozen-reducer/live-test-rankings.mjs'") : text;
  writeFileSync(new URL(name === files[0] ? 'live-test-reducer-reference.mjs' : `frozen-reducer/${name}`, support), rewritten, { flag: 'wx' });
}
writeFileSync(target, JSON.stringify({ repository: 'main', baseline: git('rev-parse', baseline).trim(), projectionVersion: 6,
  source: 'git show <baseline>:lib/<file>; UTF-8 canonical LF, no header or formatting edits',
  rewrite: { './battletag.mjs': './frozen-reducer/battletag.mjs', './live-test-rankings.mjs': './frozen-reducer/live-test-rankings.mjs' },
  canonicalSourceSha256 }, null, 2) + '\n', { flag: 'wx' });
