import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentConfig, parseArguments } from '../tools/formal-beta/config.mjs';
import { startFormalBeta } from '../tools/formal-beta/run.mjs';
import { compactSmokeEvents, semanticSmokeEvents, semanticTerminalSmokeEvents } from '../tools/formal-beta/smoke.mjs';
import { decodeCompactEvents } from '../services/platform/compact-events.ts';
import { validateObservationBatch } from '../services/platform/contracts.ts';

test('formal acceptance fixture travels through the actual compact codec with no raw log data', () => {
  const names = Array.from({ length: 8 }, (_, index) => `临时验收${index + 1}#900${index + 1}`);
  const events = semanticSmokeEvents(names, { sessionId: 'isolated-game', gameUuid: 'isolated-uuid' });
  const compact = compactSmokeEvents(events);
  const observations = validateObservationBatch(decodeCompactEvents(compact));
  assert.equal(observations.length, 7);
  assert.deepEqual(observations.map(value => value.payload.event), events.map(event => ({ ...event, logTime: null })));
  assert.deepEqual(observations.map(value => value.controlSeq), ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(events.at(-1).data.playerId, 8); assert.equal(events.at(-1).data.finalPlacement, 8);
  assert.equal(JSON.stringify(compact).includes('battleTag'), false, 'known fields are encoded as compact numeric IDs');
  assert.doesNotMatch(JSON.stringify(compact), /rawLog|rawBase64|"lines"/);
});

test('acceptance connection injection is programmatic and restricted to temporary local formal databases', async () => {
  const config = deploymentConfig({ websitePort: 4176, platformPort: 4183,
    dataDirectory: 'outputs/formal-beta/unit-acceptance' });
  for (const connectionString of [
    'postgres://test:secret@database.example:55435/zoo_formal_acceptance_' + 'a'.repeat(32),
    'postgres://test:secret@127.0.0.1:55434/zoo_formal_acceptance_' + 'a'.repeat(32),
    'postgres://test:secret@127.0.0.1:55435/zoo_formal_beta',
    'postgres://test:secret@127.0.0.1:55435/zoo_formal_acceptance_' + 'a'.repeat(32) + '?options=-csearch_path=public',
  ]) await assert.rejects(startFormalBeta({ config, connectionString }), /验收数据库须为本机55435独立临时库/);
  assert.throws(() => parseArguments(['--connection-string', 'postgres://credentials@remote']), /无效正式内测参数/);
});

test('terminal acceptance proof preserves the earlier elimination and carries eight exact final ranks', () => {
  const names = Array.from({ length: 8 }, (_, index) => `临时验收${index + 1}#900${index + 1}`);
  const initial = semanticSmokeEvents(names, { sessionId: 'isolated-game', gameUuid: 'isolated-uuid' });
  const terminal = semanticTerminalSmokeEvents(names, { sessionId: 'isolated-game', startSequence: initial.length });
  const events = [...initial, ...terminal];
  const observations = validateObservationBatch(decodeCompactEvents(compactSmokeEvents(events)));
  assert.equal(observations.length, 23);
  assert.deepEqual(observations.map(row => row.controlSeq), Array.from({ length: 23 }, (_, index) => String(index + 1)));
  assert.equal(new Set(events.map(row => row.eventId)).size, 23);
  const outcomes = terminal.filter(row => row.kind === 'player_outcome');
  assert.deepEqual(outcomes.map(row => row.data.finalPlacement), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(outcomes.every(row => row.data.evidence.includes('complete_eight_player_terminal_leaderboard')));
  assert.equal(events.filter(row => row.kind === 'player_changed' && row.data.playerId === 8).length, 1);
  assert.equal(events.find(row => row.kind === 'player_changed' && row.data.playerId === 8).gameRound, 2);
  assert.equal(events.at(-1).kind, 'game_ended');
  assert.equal(events.at(-1).phase, 'complete');
  assert.doesNotMatch(JSON.stringify(compactSmokeEvents(events)), /rawLog|rawBase64|"lines"/);
});
