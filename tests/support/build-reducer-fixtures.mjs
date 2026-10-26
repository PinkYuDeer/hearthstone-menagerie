// Rebuild only from capture output produced by repository synthetic tests.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syntheticSource, stage0Path, noLinks, confined, workRoot } from './reducer-capture-safety.mjs';
const inputs = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
if (!inputs.length || !process.argv.includes('--synthetic-only') || !process.argv.includes('--overwrite')) throw new Error('Explicit --synthetic-only --overwrite plus external stage0 capture paths required');
const entries = inputs.flatMap(path => readFileSync(stage0Path(path), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse));
for (const entry of entries) if (!syntheticSource(entry.source.replaceAll('\\', '/'))) throw new Error('Unrecognized synthetic source provenance');
const output = fileURLToPath(new URL('./reducer-fixtures/', import.meta.url));
confined(workRoot(), noLinks(output));
mkdirSync(output, { recursive: true });
for (const name of ['journals.json', 'calls.json', 'manifest.json']) noLinks(resolve(output, name));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const unique = new Map(), calls = new Map();
for (const entry of entries) {
  if (entry.field === 'call') {
    const key = hash({previous:entry.previous,options:entry.options});
    const item = calls.get(key) ?? { previous: entry.previous, options: entry.options, origins: [] };
    const origin = { source: entry.source.replaceAll('\\', '/'), ordinal: entry.ordinal ?? null };
    if (!item.origins.some(x => x.source === origin.source && x.ordinal === origin.ordinal)) item.origins.push(origin);
    calls.set(key, item);
  } else {
    const source = entry.source.replaceAll('\\', '/'), key = hash(entry.facts);
    const item = unique.get(key) ?? { source, origins: [], facts: entry.facts };
    if (!item.origins.includes(source)) item.origins.push(source);
    unique.set(key, item);
  }
}
writeFileSync(resolve(output, 'journals.json'), JSON.stringify([...unique.values()]) + '\n');
writeFileSync(resolve(output, 'calls.json'), JSON.stringify([...calls.values()]) + '\n');
const callSources = {};
for (const item of calls.values()) for (const origin of item.origins) callSources[origin.source] = (callSources[origin.source] ?? 0) + 1;
const sources = {};
for (const item of unique.values()) for (const origin of item.origins) sources[origin] = (sources[origin] ?? 0) + 1;
writeFileSync(resolve(output, 'manifest.json'), JSON.stringify({ syntheticOnly: true,
  description: 'Captured runtime values from repository synthetic tests; never production or integration samples. Source relative test paths retained for coverage.',
  journals: unique.size, calls: calls.size, sources, callSources,
  dataSha256: { journals: hash([...unique.values()]), calls: hash([...calls.values()]) },
  provenance: 'Call ordinals are per worker process; stack locations refer to instrumented test source (prefix adds one line), with actual allowlisted test entry fallback for async callbacks.',
  batching: 'Journal fixtures have no historical batch metadata: original mode is the original array as one batch (same as whole fallback). Captured original call fixtures separately retain exact previous/options/facts for each observed real test call; do not claim four distinct partitions for one-fact or unbatched fixtures.',
  exclusions: { 'tests/ui/formal-companion-ui.test.mjs': 'UI escaping-only journal has no kind/envelope; not a reducer fact stream.' },
}, null, 2) + '\n');
console.log(JSON.stringify({ journals: unique.size, calls: calls.size, journalBytes: readFileSync(resolve(output, 'journals.json')).length, callBytes: readFileSync(resolve(output, 'calls.json')).length }));
