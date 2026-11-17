import test from 'node:test';
import assert from 'node:assert/strict';
import { lionEvidenceDigest, lionScope, sameLionScope } from '#server/engine/rules/index.mjs';
import { buildRoom, stored, withStored } from '#test/server/support/room-builder.mjs';

// Pure evidence helpers for the ingest ledger. Source: beta-new-engine-20261107 stage 08 cutover
// missing interface (old lion-rule evidence digest/scope).
test('lion evidence: canonical digest ignores key order and undefined fields', () => {
  assert.equal(lionEvidenceDigest({ b: 1, a: [2, { d: 3, c: 4 }] }),
    lionEvidenceDigest({ a: [2, { c: 4, d: 3 }], b: 1 }));
  assert.equal(lionEvidenceDigest({ a: 1, b: undefined }), lionEvidenceDigest({ a: 1 }));
  assert.match(lionEvidenceDigest({}), /^[0-9a-f]{64}$/);
});

test('lion evidence: saved scope must match room, round, attempt and game identity', () => {
  const room = buildRoom({ id: 'r', game: 12, observations: {
    scope: { roomId: 'r', roomRound: 12, attemptId: 'a', gameUuid: 'g' }, attempt: { id: 'a' } } });
  const scope = lionScope(room);
  assert.deepEqual(scope, { roomId: 'r', roomRound: 12, attemptId: 'a', gameUuid: 'g' });
  assert.equal(sameLionScope(room, scope), true);
  assert.equal(sameLionScope(room, null), false);
  assert.equal(sameLionScope(withStored(room, { game: 13 }), scope), false);
  assert.equal(sameLionScope(room, { ...scope, attemptId: 'b' }), false);
  assert.equal(sameLionScope(buildRoom({ id: 'r', game: 12, observations: { ...stored(room).observations,
    scope: { ...scope, gameUuid: 'other' } } }), scope), false);
});
