import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { gameObservations } from '#server/engine/rules/kernel/game-context.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { canonicalJson } from '#server/protocol/documents.mjs';
import { room } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

test('penalty reader: source-free resolved O is an intentional empty list', () => {
  const input = room(), { game, live, observations } = stored(input);
  for (const key of ['combatReports', 'battleReports', 'damageReports']) delete live[key];
  observations.scope = { roomId: input.id, roomRound: game, attemptId: null, gameUuid: 'ingest-game' };
  const inputs = resolveObservationInputs(input, live, game, createObservationRepository());
  assert.deepEqual(observations.sources, []);
  assert.deepEqual(inputs.penalties, []);
  assert.deepEqual(gameObservations({ ...input, observationInputs: inputs }).penalties, []);
});

test('penalty reader: new O without a penalty source or boundary input remains empty', () => {
  const input = room(), before = canonicalJson(input);
  assert.deepEqual(stored(input).observations.sources, []);
  assert.deepEqual(gameObservations(input).penalties, []);
  assert.equal(canonicalJson(input), before);
});
