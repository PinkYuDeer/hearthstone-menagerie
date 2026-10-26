import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { GENERATED_EVENT_WIRE_IDS, validateGeneratedEventData } from '../../services/platform/generated-events.ts';
import { GENERATED_EVENT_WIRE_IDS as INGEST_WIRE_IDS, validateGeneratedEventData as validateIngestGeneratedEventData } from '../../services/ingest/generated-events.ts';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
test('generated build event retains wire ID and validates owned typed fields while preserving extensions', () => {
  assert.equal(GENERATED_EVENT_WIRE_IDS.game_build_observed, 36);
  assert.equal(INGEST_WIRE_IDS.game_build_observed, 36);
  assert.equal(validateGeneratedEventData('game_build_observed', { build: '254477', source: 'power_debug_print_game', extension: null }), true);
  for (const data of [null, [], 'text', {}, { build: 254477, source: 'power_debug_print_game' }, { build: '254477', source: null }, Object.create({ build: '254477', source: 'power_debug_print_game' })])
    assert.equal(validateGeneratedEventData('game_build_observed', data), false);
  assert.equal(validateGeneratedEventData('not_migrated_yet', {}), undefined);
  assert.equal(validateIngestGeneratedEventData('game_build_observed', { build: '254477', source: 'power_debug_print_game' }), true);
});

test('generation check is read-only, detects stale outputs and refuses a reassigned compact ID', async () => {
  const tempRoot = process.env.ZOO_EVENT_SCHEMA_TEMP_ROOT ?? (process.platform === 'win32' ? workPath('tests') : tmpdir());
  await mkdir(tempRoot, { recursive: true });
  const temp = await mkdtemp(join(tempRoot, 'event-schema-'));
  const paths = ['tools/protocol/generate-events.mjs', 'protocol/events.schema.json', 'protocol/compact-events-v1.json',
    'tools/battle-collector/src/Zoo.Collector.Core/GeneratedEvents.cs', 'services/platform/generated-events.ts', 'services/ingest/generated-events.ts'];
  for (const path of paths) { const target = resolve(temp, path); await mkdir(dirname(target), { recursive: true }); await copyFile(resolve(root, path), target); }
  const check = () => spawnSync(process.execPath, [resolve(temp, paths[0]), '--check'], { encoding: 'utf8', windowsHide: true });
  assert.equal(check().status, 0);
  const output = resolve(temp, paths[4]);
  const original = await readFile(output, 'utf8');
  await writeFile(output, original + '// drift\n');
  const stale = check();
  assert.equal(stale.status, 1); assert.match(stale.stderr, /Stale generated events/);
  assert.equal(await readFile(output, 'utf8'), original + '// drift\n');
  await writeFile(output, original);
  const wirePath = resolve(temp, paths[2]), wire = JSON.parse(await readFile(wirePath, 'utf8'));
  wire.eventKinds[35] = 'reassigned_kind'; await writeFile(wirePath, JSON.stringify(wire));
  const reassigned = check();
  assert.equal(reassigned.status, 1); assert.match(reassigned.stderr, /reassigned event identity/);
});
