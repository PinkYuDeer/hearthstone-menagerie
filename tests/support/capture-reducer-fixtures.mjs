// Opt-in capture of exact baseline test source and baseline reducer, not optimized main.
// REDUCER_CAPTURE_SYNTHETIC_ONLY=1 REDUCER_FIXTURE_CAPTURE=<external stage1 jsonl>
// node --import ./tests/support/capture-reducer-fixtures.mjs --test --test-concurrency=1 <allowlisted tests>
import { registerHooks } from 'node:module';
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { serialize } from 'node:v8';
import { fileURLToPath } from 'node:url';
import { syntheticSource, stage1Path, noLinks } from './reducer-capture-safety.mjs';
import { createHash } from 'node:crypto';
import { baseline, sourceHashes, callsiteLines, moduleHashes } from './main-reducer-baseline.mjs';
const requested = process.env.REDUCER_FIXTURE_CAPTURE;
const destination = requested ? stage1Path(requested, false) : null;
const root = fileURLToPath(new URL('../../', import.meta.url));
const frozen = new URL('./live-test-reducer-reference.mjs', import.meta.url).href;
let ordinal = 0, testSourceSha256;
if (JSON.parse(readFileSync(new URL('./frozen-reducer/baseline.json', import.meta.url), 'utf8')).baseline !== baseline) throw new Error('Wrong main baseline');
export function captureCall(previous, options) {
  const source = process.argv[1].replaceAll('\\', '/').split('/tests/').at(-1);
  const stack = (new Error().stack ?? '').replaceAll('\\', '/');
  const callsiteLine = callsiteLines[source];
  if (!callsiteLine || !stack.includes('/' + source + ':' + callsiteLine + ':')) throw new Error('Unknown baseline synthetic reducer callsite');
  // V8 preserves undefined, sparse arrays, key order and shared references lost by JSON.
  const value = serialize({ previous, options }).toString('base64');
  appendFileSync(destination, JSON.stringify({ source, callsiteLine, baseline, testSourceSha256, ordinal: ++ordinal, value }) + '\n');
}
if (destination) {
  for (const name of ['battletag.mjs', 'live-test-rankings.mjs']) {
    const text = readFileSync(new URL('./frozen-reducer/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    if (createHash('sha256').update(text).digest('hex') !== moduleHashes[name]) throw new Error('Frozen leaf drift');
  }
  const entry = process.argv[1];
  const source = entry?.replaceAll('\\', '/').split('/tests/').at(-1);
  if (process.env.REDUCER_CAPTURE_SYNTHETIC_ONLY !== '1' || !syntheticSource(source)
      || noLinks(entry) !== noLinks(fileURLToPath(new URL('../' + source, import.meta.url)))) {
    throw new Error('Explicit synthetic-only flag and actual allowlisted main test entry required');
  }
  registerHooks({ load(url, context, next) {
    const result = next(url, context);
    if (url === new URL('../../lib/live-test-automation.mjs', import.meta.url).href) {
      return { ...result, source: `export * from ${JSON.stringify(frozen)};` };
    }
    if (url === frozen) {
      const manifest = JSON.parse(readFileSync(new URL('./frozen-reducer/baseline.json', import.meta.url), 'utf8'));
      let canonical = String(result.source).replaceAll('\r\n', '\n');
      for (const [original, rewritten] of Object.entries(manifest.rewrite)) canonical = canonical.replace("'" + rewritten + "'", "'" + original + "'");
      if (createHash('sha256').update(canonical).digest('hex') !== 'bbdbb903c40a66341173eb0f182be69259bd90d08590a63b405cce509df21ce9') throw new Error('Frozen reducer drift before capture');
      const text = String(result.source), signature = 'export function reduceLiveTestFacts(previous, options) {';
      if (text.split(signature).length !== 2) throw new Error('Unexpected frozen reducer signature');
      return { ...result, source: `import { captureCall } from ${JSON.stringify(import.meta.url)};\n`
        + text.replace(signature, signature + ' captureCall(previous, options);') };
    }
    if (url === new URL('../' + source, import.meta.url).href) {
      const text = execFileSync('git', ['show', `${baseline}:tests/${source}`], { cwd: root, encoding: 'utf8' }).replaceAll('\r\n', '\n');
      testSourceSha256 = createHash('sha256').update(text).digest('hex');
      if (testSourceSha256 !== sourceHashes[source]) throw new Error('Pinned main test source drift');
      // This hash-pinned test only reads a repository powerlog and never calls
      // the reducer. Omit it during capture; normal test runs keep it unchanged.
      const synthetic = source === 'live-test-automation.test.mjs'
        ? text.replace("test('repository fixture itself retains the actual BG controller identity contract',", "test.skip('repository fixture itself retains the actual BG controller identity contract',") : text;
      return { ...result, source: synthetic };
    }
    if (url === new URL('../../lib/live-test-rankings.mjs', import.meta.url).href) {
      return { ...result, source: readFileSync(new URL('./frozen-reducer/live-test-rankings.mjs', import.meta.url), 'utf8') };
    }
    return result;
  } });
}
