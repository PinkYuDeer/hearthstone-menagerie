import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { validateGeneratedEventData } from '../../services/platform/generated-events.ts';
import { workPath } from '../maintenance/work-root.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const scratchRoot = process.env.ZOO_EVENT_SCHEMA_TEMP_ROOT ?? (process.platform === 'win32' ? workPath('tests') : tmpdir());
await mkdir(scratchRoot, { recursive: true });
const scratch = await mkdtemp(join(scratchRoot, 'event-schema-contract-'));
const artifacts = join(scratch, 'artifacts'), output = join(scratch, 'replay');
const fixture = join(scratch, 'header.powerlog');
await writeFile(fixture, '\uFEFFD 11:59:58.0000000 GameState.DebugPrintGame() - BuildNumber=999927\r\n'
  + 'D 11:59:59.0000000 GameState.DebugPrintPower() - CREATE_GAME\r\n'
  + 'D 12:00:00.0000000 GameState.DebugPrintPower() - GameEntity EntityID=1\r\n'
  + 'D 12:00:01.0000000 GameState.DebugPrintGame() - BuildNumber=999928');
async function dotnet(name, args) {
  const result = spawnSync('dotnet', args, { cwd: root, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  await writeFile(join(scratch, name + '.log'), (result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? ''));
  if (result.status !== 0) throw new Error(`C# event schema contract ${name} failed; evidence: ${scratch}`);
}
await dotnet('build', ['build', resolve(root, 'tools/battle-collector/src/Zoo.Collector.Replay/Zoo.Collector.Replay.csproj'), '-c', 'Release', '--artifacts-path', artifacts]);
await dotnet('replay', [join(artifacts, 'bin/Zoo.Collector.Replay/release/Zoo.Collector.Replay.dll'), fixture, '--benchmark', '--iterations', '1', '--out', output]);
const events = (await readFile(join(output, 'events.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const builds = events.filter(event => event.kind === 'game_build_observed');
assert.deepEqual(builds.map(event => event.data.build), ['999927', '999928']);
for (const event of builds) assert.equal(validateGeneratedEventData(event.kind, event.data), true);
const report = { schemaVersion: 1, result: 'passed', generatedKind: 'game_build_observed', csharpEventsValidated: builds.length,
  inputCases: ['UTF-8 BOM', 'CRLF', 'final unterminated line', 'build changes'], scratch };
await writeFile(join(scratch, 'contract.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
