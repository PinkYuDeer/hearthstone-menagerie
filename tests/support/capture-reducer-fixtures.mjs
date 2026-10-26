// Reproduction utility: instruments repository synthetic tests only, never integration/real data.
// Usage: REDUCER_CAPTURE_SYNTHETIC_ONLY=1 REDUCER_FIXTURE_CAPTURE=<external jsonl> node --import ./tests/support/capture-reducer-fixtures.mjs --test <synthetic test files>
import { registerHooks } from 'node:module';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'espree';
import { syntheticSource, stage0Path, noLinks } from './reducer-capture-safety.mjs';
const requested = process.env.REDUCER_FIXTURE_CAPTURE;
const destination = requested ? stage0Path(requested, false) : null;
if (destination) {
  const entry = process.argv[1], tests = fileURLToPath(new URL('../', import.meta.url));
  const source = entry ? entry.replaceAll('\\', '/').split('/tests/').at(-1).replace(/^tests\//, '') : '';
  if (process.env.REDUCER_CAPTURE_SYNTHETIC_ONLY !== '1' || !syntheticSource(source) || noLinks(entry) !== noLinks(tests + source)) throw new Error('Explicit synthetic-only flag and actual allowlisted repository test entry required');
}
export function capture(value, source, field) {
  if (destination && Array.isArray(value) && value.every(f => f && typeof f === 'object' && typeof f.kind === 'string')) {
    appendFileSync(destination, JSON.stringify({ source, field, facts: value }) + '\n');
  }
  return value;
}
let callOrdinal = 0;
export function captureCall(previous, options) {
  if (destination) {
    const limit = Error.stackTraceLimit;
    let stack;
    try { Error.stackTraceLimit = 80; stack = new Error().stack ?? ''; } finally { Error.stackTraceLimit = limit; }
    const match = stack.match(/(?:file:\/\/\/)?[^\n]*?[/\\]tests[/\\]((?!support[/\\])[^\n)]+?\.mjs):(\d+):\d+/);
    const fallback = process.argv.find(arg => /\.test\.mjs$/.test(arg))?.replaceAll('\\', '/').split('/tests/').at(-1).replace(/^tests\//, '');
    const source = match ? match[1].replaceAll('\\', '/') + ':' + match[2] : fallback;
    if (!source || !syntheticSource(source)) throw new Error('Cannot attribute synthetic reducer call');
    appendFileSync(destination, JSON.stringify({source,ordinal:++callOrdinal,field:'call',previous,options})+'\n');
  }
}
if (destination) registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (url.endsWith('/lib/live-test-automation.mjs')) {
    return { ...result, source: `import {captureCall as __captureCall} from ${JSON.stringify(import.meta.url)};\n` + String(result.source).replace('export function reduceLiveTestFacts(previous, options) {', 'export function reduceLiveTestFacts(previous, options) { __captureCall(previous, options);') };
  }
  const allowed = /\/tests\/(?:formal-[^/]+\.test|live-test-(?:automation|loadout|room)\.test|new-lion-survivor\.test|public-combat-memory\.test|helpers\/rabbit-round-fixture|platform\/bridge\.test)\.mjs$/;
  if (!url.startsWith('file:') || !allowed.test(url)) return result;
  const text = String(result.source), edits = [];
  const ast = parse(text, { ecmaVersion: 'latest', sourceType: 'module', range: true });
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Property' && !node.computed && !node.method && ['journal', '_journal', 'facts'].includes(node.key.name ?? node.key.value)) {
      const field = node.key.name ?? node.key.value;
      edits.push({ at: node.value.range[0], text: (node.shorthand ? field + ':' : '') + '__captureReducerFixture(' });
      edits.push({ at: node.value.range[1], text: ',' + JSON.stringify(fileURLToPath(url).split(/[\\/]tests[\\/]/)[1]) + ',' + JSON.stringify(field) + ')' });
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'start' || key === 'end') continue;
      if (Array.isArray(child)) child.forEach(visit); else if (child && typeof child === 'object') visit(child);
    }
  };
  visit(ast);
  let transformed = text;
  for (const edit of edits.sort((a, b) => b.at - a.at)) transformed = transformed.slice(0, edit.at) + edit.text + transformed.slice(edit.at);
  transformed = `import {capture as __captureReducerFixture} from ${JSON.stringify(import.meta.url)};\n` + transformed;
  return { ...result, source: transformed };
} });
