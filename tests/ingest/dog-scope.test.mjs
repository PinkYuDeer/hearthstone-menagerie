import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestDogScopes } from '../../lib/ingest-dog-scope.mjs';
import { dogFixture, dogIds, signedDogCatalog } from './dog-proof-fixtures.mjs';

const native = f => f.room.current.skills.find(item => item.id === 'dog-native');
const state = f => f.scopes.evaluations.find(item => item.requestId === 'dog-native').verdict.state;
const god = (f, fromRound = f.room.roundNumber === 1 ? 9 : 1) => {
  Object.assign(native(f), { actorType: 'god', effectStartRound: fromRound });
  f.room.current.god = { boundPlayerId: dogIds[0], borrowedRoleId: 27, effectStartRound: fromRound };
  return f.rebuild();
};

test('dog reliable round plan is immediate while whole-game evidence remains pending', () => {
  const f = dogFixture(); assert.equal(state(f), 'pending_evidence'); assert.equal(f.scopes.plans.length, 1);
  assert.deepEqual(f.scopes.plans[0].domainAction, { type: 'record_skill_battle', skillRequestId: 'dog-native',
    gameRound: 1, metric: 'survival', opponentId: dogIds[1], killable: true, hasIceBlock: false, survived: true, ingestEvidenceVersion: 2 });
  assert.equal(f.scopes.evaluations[0].metric, 'survival'); assert.equal(f.scopes.plans[0].logicalKey, 'battle:dog-native:dog:1');
});

test('dog one positive never closes another missing round or proves complete no-trigger', () => {
  const f = dogFixture({ terminalRound: 2 }); assert.equal(state(f), 'pending_evidence'); assert.equal(f.scopes.plans.length, 1);
  assert.ok(f.scopes.evaluations[0].verdict.evidence.missing.some(item => item.includes('round:2')));
  const done = dogFixture({ terminalRound: 2, rounds: [{}, {}] });
  assert.equal(state(done), 'satisfied'); assert.equal(done.scopes.plans.length, 2);
});

test('dog finite full negative coverage produces no_trigger and zero fake postgame-check actions', () => {
  const f = dogFixture({ terminalRound: 3, rounds: [{ immune: true }, { iceBlock: true }, { board: [] }] });
  assert.equal(state(f), 'no_trigger'); assert.equal(f.scopes.plans.length, 0);
  assert.equal(f.scopes.evaluations[0].verdict.window.closed, true);
  f.room.phase = 'postgame'; f.rebuild(); assert.equal(f.scopes.plans.length, 0); assert.equal(state(f), 'no_trigger');
});

test('dog all-negative observations without a reliable terminal boundary stay pending', () => {
  const f = dogFixture({ rounds: [{ immune: true }] }); assert.equal(state(f), 'pending_evidence'); assert.equal(f.scopes.plans.length, 0);
});

test('dog first-game God effective round9 excludes round8 and later games retain their actual round1 start', () => {
  const first = god(dogFixture({ terminalRound: 9, rounds: [{ round: 8 }, { round: 9 }] }));
  assert.equal(state(first), 'satisfied'); assert.deepEqual(first.scopes.plans.map(item => item.gameRound), [9]);
  assert.equal(first.scopes.evaluations[0].verdict.window.fromRound, 9);
  const later = god(dogFixture({ roomRound: 2, terminalRound: 1 }));
  assert.equal(state(later), 'satisfied'); assert.deepEqual(later.scopes.plans.map(item => item.gameRound), [1]);
});

test('dog subject death or rule termination before effect produces evidenced not_applicable without fabricated reports', () => {
  const early = god(dogFixture({ terminalRound: 8, rounds: [{ round: 8, outcome: 'loss', damage: 30, lethal: true }] }));
  assert.equal(state(early), 'not_applicable'); assert.equal(early.scopes.plans.length, 0);
  assert.equal(early.scopes.evaluations[0].privateDependencies.coverage.terminalRound, 8);
});

test('dog a parrot copy freezes identity only; the separately approved actual use owns its one plan', () => {
  const f = dogFixture({ terminalRound: 1 }); f.room.current.picks[dogIds[0]] = 7;
  Object.assign(native(f), { roleId: 7, payload: { copiedRoleId: 27 } });
  f.room.current.skills.unshift({ id: 'dog-copy', playerId: dogIds[0], roleId: 7, status: 'approved', kind: 'copy', payload: { copiedRoleId: 27 } });
  f.rebuild(); assert.equal(f.scopes.plans.length, 1); assert.equal(f.scopes.plans[0].requestId, 'dog-native');
  assert.equal(f.scopes.evaluations.length, 1);
});

test('dog native and independent God use have separate identities, while binding loss or use withdrawal cannot create plans', () => {
  const f = dogFixture({ roomRound: 2, terminalRound: 1 });
  f.room.current.skills.push({ ...native(f), id: 'dog-god', actorType: 'god', effectStartRound: 1 });
  f.room.current.god = { boundPlayerId: dogIds[0], borrowedRoleId: 27, effectStartRound: 1 }; f.rebuild();
  assert.equal(f.scopes.plans.length, 2); assert.equal(new Set(f.scopes.plans.map(item => item.logicalKey)).size, 2);
  f.room.current.god.boundPlayerId = dogIds[2]; native(f).status = 'rejected'; f.rebuild();
  assert.equal(f.scopes.plans.length, 0);
});

test('dog positive-to-negative, unknown and conflict retain distinct current round digests without plans', () => {
  const f = dogFixture({ terminalRound: 1 }), original = f.row().evidenceDigest;
  for (const source of f.sources) source.summary.rounds[1].protections[0].value.players[0].iceBlock = true;
  f.rebuild(); const negative = f.row().evidenceDigest; assert.notEqual(negative, original); assert.equal(f.scopes.plans.length, 0);
  for (const source of f.sources) source.summary.rounds[1].protections[0].value.players[0].iceBlock = null;
  f.rebuild(); const unknown = f.row().evidenceDigest; assert.notEqual(unknown, negative); assert.equal(f.scopes.plans.length, 0);
  f.sources[0].summary.rounds[1].protections[0].value.players[0].iceBlock = false;
  f.sources[1].summary.rounds[1].protections[0].value.players[0].iceBlock = true;
  f.rebuild(); assert.notEqual(f.row().evidenceDigest, unknown); assert.equal(state(f), 'conflict'); assert.equal(f.scopes.plans.length, 0);
});

test('dog signed catalog revision changes bind plan and assessment digests even when +1 semantics stay identical', () => {
  const f = dogFixture({ terminalRound: 1 }), originalPlan = f.scopes.plans[0].evidenceDigest, originalRound = f.row().evidenceDigest;
  const updated = signedDogCatalog({ revision: 2 }); f.catalogGetter = () => updated; f.rebuild();
  assert.equal(state(f), 'satisfied'); assert.notEqual(f.scopes.plans[0].evidenceDigest, originalPlan);
  assert.notEqual(f.row().evidenceDigest, originalRound); assert.equal(f.row().catalogDependencies[0].revision, 2);
  f.catalogGetter = () => null; f.rebuild(); assert.equal(f.scopes.plans.length, 0); assert.equal(state(f), 'pending_evidence');
});

test('dog one human +1 or pending player report cannot certify finite coverage or alter the immutable automatic assessment', () => {
  const f = dogFixture({ terminalRound: 2 }); const automatic = JSON.stringify(f.scopes);
  f.room.current.battleReports.push({ id: 'manual', skillRequestId: 'dog-native', status: 'approved', gameRound: 1,
    opponentId: dogIds[1], killable: true, survived: true, hasIceBlock: false, ingestCombat: { authority: 'human', state: 'active' } });
  f.room.current.battleReports.push({ id: 'pending-player', skillRequestId: 'dog-native', status: 'pending', gameRound: 2 });
  f.rebuild(); assert.equal(state(f), 'pending_evidence'); assert.equal(JSON.stringify(f.scopes), automatic);
});

test('dog scope rejects a retired scope and respects explicit request filtering without room mutation', () => {
  const f = dogFixture({ terminalRound: 1 }); const before = JSON.stringify(f.room);
  assert.deepEqual(evaluateIngestDogScopes({ room: f.room, proof: f.proof, requestId: 'another' }), { evaluations: [], plans: [] });
  f.room.current.companionAttemptId = 'new-attempt'; const result = evaluateIngestDogScopes({ room: f.room, proof: f.proof });
  assert.equal(result.plans.length, 0); assert.equal(result.evaluations[0].verdict.state, 'pending_evidence');
  f.room.current.companionAttemptId = 'dog-attempt'; assert.equal(JSON.stringify(f.room), before);
  assert.ok(Object.isFrozen(f.scopes)); assert.ok(Object.isFrozen(f.scopes.plans[0].domainAction));
});
