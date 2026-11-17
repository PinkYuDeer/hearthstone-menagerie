import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import rooster from '#server/engine/rules/animals/rooster.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { createGameplayAchievementReader } from '#server/achievements/gameplay-achievements.mjs';
import { room, sessions, ids, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

test('concession registered input: judge-only bool correction survives real archive and remains achievement-scoped', () => {
  // Keep the real Rooster registration and scoring, omitting unrelated Ren work
  // so this lowest-layer test concerns only command authority, inputs and archive.
  const definition = { ...rooster, execution: undefined, coverageRequests: undefined,
    emit(activation, ctx) { const result = rooster.emit(activation, ctx); return { effects: result.effects, needs: [] }; } };
  const ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  const input = room({ phase: 'settlement' }); setStored(input, 'plannedGames', 1);
  stored(input).draft.picks = { H: 'rooster' };
  for (const [index, playerId] of ids.entries()) physicalFact(input, 'placement.final', { playerId }, { rank: index + 1 }, `rank:${playerId}`);
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  physicalFact(input, 'eliminationRound', { playerId: 'H' }, { gameRound: 10 });
  let sequence = 0;
  const options = { ruleSet, derive: (_set, value) => deriveScores(ruleSet, value), now: () => at, id: () => `concession-${++sequence}` };
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, options);
  const action = (payload = {}, token = 'judge') => engine.action('room', token, { type: 'record_animal_input',
    instanceId: 'native:H:rooster', registrationId: 'concession', payload: { conceded: true },
    revision: engine.roomRevision('room'), ...payload });
  const before = engine.serialize();
  assert.throws(() => action({}, 'player-H'), { status: 403 });
  assert.throws(() => action({ payload: { conceded: 'yes' } }), { status: 400 });
  assert.throws(() => action({ participant: { kind: 'player', id: 'A' } }), { status: 403 });
  assert.deepEqual(engine.serialize(), before);
  action(); action({ payload: { conceded: false } });
  const rows = stored(engine.getPrivateRoom('room')).facts.abilityInputs;
  assert.equal(rows.length, 2); assert.equal(rows[1].supersedesId, rows[0].id);
  assert.equal(rows[0].payload.conceded, true); assert.equal(rows[1].payload.conceded, false);
  engine.action('room', 'judge', { type: 'confirm_settlement', revision: engine.roomRevision('room') });
  const finished = engine.getPrivateRoom('room'); assert.equal(stored(finished).phase, 'finished');
  assert.equal(stored(finished).games[0].records.facts.abilityInputs.length, 2);
  const reader = createGameplayAchievementReader({ animals: [rooster] });
  // Ended games are read as production reads them: the saved room with its observation inputs resolved.
  const saved = engine.storedRoom('room');
  assert.deepEqual(reader.events(engine.observedRoom(saved)).filter(row => row.id === 'eight_sided_dust').map(row => row.name), ['H']);
  const conceded = structuredClone(saved); stored(conceded).games[0].records.facts.abilityInputs.pop();
  assert.deepEqual(reader.events(engine.observedRoom(conceded)).filter(row => row.id === 'eight_sided_dust'), []);
  const restored = new RoomEngine(engine.serialize(), options);
  assert.equal(stored(restored.getPrivateRoom('room')).games[0].records.facts.abilityInputs.length, 2);
});
