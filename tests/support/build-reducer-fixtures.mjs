// Rebuild exclusively from opt-in main baseline synthetic capture output.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { serialize } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { syntheticSource, stage1Path, noLinks, confined, workRoot } from './reducer-capture-safety.mjs';
import { decode } from './reducer-fixtures.mjs';
import { baseline as pinnedBaseline, sourceHashes, callsiteLines } from './main-reducer-baseline.mjs';
const inputs = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
if (!inputs.length || !process.argv.includes('--synthetic-only')) throw new Error('Explicit --synthetic-only and external stage1 capture paths required');
const output = fileURLToPath(new URL('./reducer-fixtures/', import.meta.url));
confined(workRoot(), noLinks(output));
if (existsSync(output) && !process.argv.includes('--overwrite')) throw new Error('Existing fixtures require explicit --overwrite');
const hash = value => createHash('sha256').update(value).digest('hex');
const entries = inputs.flatMap(path => readFileSync(stage1Path(path), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
const baseline = JSON.parse(readFileSync(new URL('./frozen-reducer/baseline.json', import.meta.url), 'utf8'));
const calls = [], journals = new Map(), sourceSha256 = {};
for (const entry of entries) {
  if (!syntheticSource(entry.source) || !Number.isSafeInteger(entry.ordinal) || entry.ordinal < 1) throw new Error('Invalid main synthetic provenance');
  if (entry.callsiteLine !== callsiteLines[entry.source] || !entry.callsiteLine) throw new Error('Unknown synthetic reducer callsite');
  if (entry.baseline !== pinnedBaseline || entry.testSourceSha256 !== sourceHashes[entry.source]) throw new Error('Unpinned main capture source');
  if (entry.baseline !== baseline.baseline || !/^[a-f0-9]{64}$/.test(entry.testSourceSha256)) throw new Error('Missing main baseline/source hash');
  if (sourceSha256[entry.source] && sourceSha256[entry.source] !== entry.testSourceSha256) throw new Error('Mixed test source revisions');
  sourceSha256[entry.source] = entry.testSourceSha256;
  const { previous, options } = decode(entry.value);
  calls.push(entry); // All original calls retained, including repetitions and exact options.
  if (!Array.isArray(options?.facts)) throw new Error('Expected baseline facts array');
  const value = serialize({ previous, options, facts: options.facts }).toString('base64');
  const key = hash(value), item = journals.get(key) ?? { value, origins: [] };
  item.origins.push({ source: entry.source, ordinal: entry.ordinal }); journals.set(key, item);
  if (previous !== null && typeof previous !== 'object') throw new Error('Unexpected previous projection');
}
if (!calls.length) throw new Error('No captured reducer calls');
for (const [source, expected] of Object.entries(sourceSha256)) {
  const text = execFileSync('git', ['show', `${baseline.baseline}:tests/${source}`], { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8' }).replaceAll('\r\n', '\n');
  if (hash(text) !== expected) throw new Error('Test source differs from main baseline: ' + source);
}
mkdirSync(output, { recursive: true });
const dataSha256 = {};
for (const [name, value] of [['calls', calls], ['journals', [...journals.values()]]]) {
  const text = JSON.stringify(value) + '\n'; dataSha256[name] = hash(text);
  writeFileSync(noLinks(resolve(output, name + '.json')), text);
}
const sourceCounts = {};
for (const { source } of calls) sourceCounts[source] = (sourceCounts[source] ?? 0) + 1;
writeFileSync(noLinks(resolve(output, 'manifest.json')), JSON.stringify({ repository: 'main', baseline: baseline.baseline,
  syntheticOnly: true, calls: calls.length, journals: journals.size, sourceCounts, sourceSha256, dataSha256,
  encoding: 'node:v8 serialize base64; decoded values retain undefined/sparse entries/shared references; use Node 26+',
  provenance: 'Original test module source and reducer loaded from ea1b635; main allowlist only; each original call retained in observed worker order. No beta corpus.',
  batching: 'Journal original means captured facts array as one batch; whole is identical. single and seeded random are alternate partitions. Original call fixtures separately preserve exact previous/options for every invocation.' }, null, 2) + '\n');
console.log(JSON.stringify({ calls: calls.length, journals: journals.size, sourceCounts }));
