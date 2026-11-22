import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticFactPool, automaticFactDiagnostics, extractAutomaticFactPool, automaticFactSignatureMaterial } from '#server/engine/rules/automatic-observations.mjs';
import { ingestObservationDigest, ingestFactSnapshotIsStale, readIngestFact } from '#server/engine/rules/shared/ingest-fact-readers.mjs';
import opponentNext from '#server/engine/rules/facts/opponent-next.mjs';
import { contentHash } from '#server/protocol/documents.mjs';
import { frozenInPlace } from '#server/engine/rules/shared/immutable.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';

const scope = { roomId: 'canonical-auto-room', roomRound: 1, attemptId: null, gameUuid: 'canonical-auto-game' };
const players = () => Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, seat: index + 1,
  name: `Player ${index}`, accountId: `account-${index}` }));
const state = { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' };
function fixture({ snapshot = null, direct = [] } = {}) {
  const originals = new Map(), inputs = [];
  const add = document => {
    const source = { kind: document.kind, documentHash: contentHash(document) };
    originals.set(source.documentHash, document); return source;
  };
  let admission = null;
  if (snapshot) {
    const source = add({ kind: 'sealed_snapshot', payload: snapshot });
    inputs.push({ kind: 'snapshot', origin: { source, path: ['payload'] }, authority: 'automatic', sourceState: state,
      coordinates: {}, binding: {}, reference: { identity: {}, key: {}, evidenceRefs: [] }, missing: [], data: snapshot });
    admission = { id: 'seal-admission', at: '2026-11-15T12:00:00Z', kind: 'sealed_snapshot', document: source,
      digest: snapshot.digest, contextRevision: snapshot.contextRevision, sourceWatermarks: snapshot.sourceWatermarks,
      sourceDigests: {}, players: players() };
  }
  for (const [index, row] of direct.entries()) {
    const proof = { kind: row.kind, key: row.key, source: 'ingest_auto', authority: 'companion',
      identity: { recordId: `direct-${index}`, entry: 0 }, at: '2026-11-15T12:00:00Z' };
    const source = add({ kind: 'direct_companion', payload: { raw: row.value, observations: [{ refs: [proof] }] } });
    inputs.push({ kind: 'physical-measurement', origin: { source, path: ['payload', 'raw'] }, authority: 'automatic',
      sourceState: state, coordinates: {}, binding: {}, reference: { identity: {}, key: {},
        evidenceRefs: [{ source, path: ['payload', 'observations', 0, 'refs', 0] }] }, missing: row.missing ?? [],
      data: { factKind: row.kind, key: row.key, value: row.value } });
  }
  const boundary = { scope, diagnostics: [], sourceInputs: inputs, selectedSnapshotAdmission: admission,
    resolveSourceValue(pointer) {
      let value = originals.get(pointer.source.documentHash);
      for (const part of pointer.path) {
        if (!value || !Object.hasOwn(value, part)) throw new TypeError('Unclosed source proof');
        value = value[part];
      }
      return value;
    } };
  const room = buildRoom({ id: scope.roomId, game: 1, players: players(),
    facts: { combatEvents: [], entries: [] }, decisions: { observationReviews: {} },
    observations: { scope, attempt: null } });
  Object.defineProperty(room, 'observationInputs', { value: boundary, enumerable: false });
  return { room, boundary, originals, inputs };
}
function pairing(seq, opponent = 'p1', phase = 'recruit') {
  const healths = [{ playerId: 'p0', health: 30 }, { playerId: opponent, health: 30 }];
  return { seq, playerId: 'p0', observedRound: 4, phase,
    sourceContext: { localPlayerId: 'p0', localRole: 'player', perspectiveOwner: 'p0',
      gameType: 'normal', gameUuid: scope.gameUuid, intervalId: 'interval-a' },
    proof: { eventId: `event-${seq}` }, missing: [], value: { kind: 'combat_pairing', localPlayerId: 'p0',
      opponentPlayerId: opponent, round: 4, source: 'next_opponent_player_id', boundary: 'next_opponent_observed',
      pairingScope: 'scheduled_in_recruit', players: healths } };
}
function physical(records = [pairing(1)]) {
  const roundPlayers = [];
  return { ...scope, version: 1, contextRevision: 5, rosterDigest: 'r'.repeat(64), digest: 'a'.repeat(64),
    sourceWatermarks: { agent: 10 }, missing: [], conflicts: [], sources: [{ sourceId: 'agent', accountId: 'account-0',
      throughSeq: 10, rounds: [{ round: 4, closed: false, players: roundPlayers, sectionCoverage: {}, sections: { pairings: records } }] }] };
}
const row = (pool, kind) => pool?.facts.find(item => item.kind === kind);

test('canonical automatic pool uses live fact extraction, frozen admission roster and selected original body', () => {
  const snapshot = physical(), { room, boundary } = fixture({ snapshot });
  frozenInPlace(boundary);
  setStored(room, 'players', stored(room).players.map(player => ({ ...player, accountId: 'later-wrong-account', seat: 99 })));
  stored(room).facts.entries.push({ kind: 'opponent.next', key: { playerId: 'p0', gameRound: 4 }, value: { opponentId: 'p7', corpse: false } });
  const pool = automaticFactPool(room), observation = row(pool, 'opponent.next');
  assert.equal(observation.state, 'known');
  assert.deepEqual(observation.value, { opponentId: 'p1', corpse: false });
  assert.equal(observation.source, 'automatic');
  assert.equal(pool.snapshotDigest, snapshot.digest);
  assert.deepEqual(pool.scope, scope);
  assert.strictEqual(automaticFactPool(room), pool);
  assert.ok(Object.isFrozen(pool.facts));
  assert.strictEqual(boundary.selectedSnapshotAdmission.players[0].accountId, 'account-0');
  assert.deepEqual(automaticFactDiagnostics(room), []);
});

test('hash-only signature material preserves the historical source tag without mutating operational pool', () => {
  const { room } = fixture({ direct: [{ kind: 'kill', key: { victimId: 'p1', gameRound: 4 },
    value: { killerId: 'p0', lethal: true } }] });
  const actual = automaticFactPool(room), signature = automaticFactSignatureMaterial(room);
  assert.equal(actual.facts[0].source, 'automatic');
  assert.equal(signature.facts[0].source, 'ingest_auto');
  assert.notStrictEqual(signature, actual);
  assert.notStrictEqual(signature.facts, actual.facts);
  signature.facts[0].value.killerId = 'p7';
  assert.equal(actual.facts[0].value.killerId, 'p0');
  assert.equal(automaticFactPool(room).facts[0].value.killerId, 'p0');
});


test('automatic proof refs and digest retain their exact original signature domain', () => {
  const snapshot = physical(), { room } = fixture({ snapshot });
  const actual = row(automaticFactPool(room), 'opponent.next');
  const key = { playerId: 'p0', gameRound: 4 };
  const expected = { kind: 'opponent.next', key, state: 'known', value: { opponentId: 'p1', corpse: false },
    refs: [{ source: 'ingest_auto', authority: 'ingest_auto', identity: { sourceId: 'agent', seq: 1,
      eventId: 'event-1', intervalId: 'interval-a' }, evidenceRefs: [{ sourceId: 'agent', seq: 1, eventId: 'event-1',
      intervalId: 'interval-a', snapshotDigest: snapshot.digest }], kind: 'opponent.next', key }] };
  assert.deepEqual(actual.refs, expected.refs.map(ref => ({ ...ref, source: 'automatic', authority: 'automatic' })));
  const signature = row(automaticFactSignatureMaterial(room), 'opponent.next');
  assert.deepEqual(signature.refs, expected.refs);
  assert.equal(ingestObservationDigest(signature), ingestObservationDigest(expected));
});

test('latest forecasts and independent physical conflicts use the unchanged real aggregation', () => {
  const { room } = fixture({ snapshot: physical([pairing(1, 'p1'), pairing(2, 'p2')]) });
  assert.equal(row(automaticFactPool(room), 'opponent.next').value.opponentId, 'p2');
  const snapshot = physical();
  snapshot.sources.push({ ...structuredClone(snapshot.sources[0]), sourceId: 'agent-b' });
  snapshot.sources[1].rounds[0].sections.pairings = [pairing(1, 'p3')];
  snapshot.sourceWatermarks['agent-b'] = 10;
  const second = fixture({ snapshot });
  assert.equal(row(automaticFactPool(second.room), 'opponent.next').state, 'conflict');
});

test('direct typed measurements aggregate without F priority and preserve exact original proof refs', () => {
  const key = { victimId: 'p1', gameRound: 4 };
  const { room, boundary } = fixture({ direct: [{ kind: 'kill', key, value: { killerId: 'p0', lethal: true } }] });
  stored(room).facts.combatEvents.push({ id: 'human', killerId: 'p7', victimId: 'p1', gameRound: 4 });
  const actual = row(automaticFactPool(room), 'kill');
  assert.deepEqual(actual.value, { killerId: 'p0', lethal: true });
  const pointer = boundary.sourceInputs[0].reference.evidenceRefs[0];
  assert.deepEqual(actual.refs, [boundary.resolveSourceValue(pointer)]);
  assert.equal(actual.source, 'automatic');
  assert.equal(automaticFactPool(room).snapshotDigest, '');
});

test('explicit missing corpse remains unknown, compatible complete witness wins, disagreement conflicts', () => {
  const key = { playerId: 'p0', gameRound: 4 }, partial = { opponentId: 'p1', outcome: 'win' };
  const missing = { kind: 'battle.result', key, value: partial, missing: ['corpse'] };
  const first = fixture({ direct: [missing] });
  assert.deepEqual(row(automaticFactPool(first.room), 'battle.result').partial, partial);
  assert.equal(row(automaticFactPool(first.room), 'battle.result').reason, 'battle_corpse_unobserved');
  const complete = { kind: 'battle.result', key, value: { ...partial, corpse: false } };
  const second = fixture({ direct: [missing, complete] });
  assert.equal(row(automaticFactPool(second.room), 'battle.result').state, 'known');
  const third = fixture({ direct: [missing, { ...complete, value: { ...complete.value, opponentId: 'p2' } }] });
  assert.equal(row(automaticFactPool(third.room), 'battle.result').state, 'conflict');
});

test('review withdrawal changes the fact read, never the raw automatic query or its signature', () => {
  const { room, boundary } = fixture({ snapshot: physical() });
  frozenInPlace(boundary);
  const observed = row(automaticFactPool(room), 'opponent.next');
  stored(room).decisions.observationReviews.ingestReviewDecisions = [{ kind: observed.kind, key: observed.key,
    scope, observationDigest: ingestObservationDigest(observed), decision: 'withdraw' }];
  assert.equal(readIngestFact(room, opponentNext, observed.key).reason, 'automatic_observation_withdrawn');
  assert.strictEqual(row(automaticFactPool(room), 'opponent.next'), observed);
});

test('lower revision or source watermark remains stale; missing incoming source does not invent rollback', () => {
  const { room } = fixture({ snapshot: physical() });
  assert.equal(ingestFactSnapshotIsStale(room, { contextRevision: 4, sourceWatermarks: { agent: 10 } }), true);
  assert.equal(ingestFactSnapshotIsStale(room, { contextRevision: 5, sourceWatermarks: { agent: 9 } }), true);
  assert.equal(ingestFactSnapshotIsStale(room, { contextRevision: 6, sourceWatermarks: {} }), false);
});

test('missing, invalid or mismatched canonical selection has explicit diagnostics and no saved-pool fallback', () => {
  for (const alter of [boundary => { boundary.sourceInputs = null; },
    boundary => { boundary.selectedSnapshotAdmission = null; },
    boundary => { boundary.selectedSnapshotAdmission.digest = 'b'.repeat(64); },
    boundary => { boundary.resolveSourceValue = () => { throw new TypeError('Unclosed source proof'); }; }]) {
    const { room, boundary } = fixture({ snapshot: physical() });
    boundary.factPool = { facts: [{ kind: 'kill', state: 'known', value: { killerId: 'p7' } }] };
    alter(boundary);
    assert.equal(automaticFactPool(room), null);
    assert.ok(automaticFactDiagnostics(room).length > 0);
  }
  const mismatch = fixture({ snapshot: physical() });
  mismatch.boundary.scope = { ...scope, gameUuid: 'different-game' };
  assert.equal(automaticFactPool(mismatch.room), null);
});

test('physical continuity, account and observed-round checks remain live rather than saved conclusions', () => {
  for (const change of [snapshot => { snapshot.sources[0].accountId = 'wrong-account'; },
    snapshot => { snapshot.sources[0].rounds[0].sections.pairings[0].observedRound = 5; },
    snapshot => { snapshot.conflicts.push({ sourceId: 'agent', section: 'pairings', seq: 1 }); }]) {
    const snapshot = physical(); change(snapshot);
    const pool = extractAutomaticFactPool(buildRoom({ id: scope.roomId, game: 1, players: players(),
      observations: { scope } }), snapshot);
    assert.notEqual(row(pool, 'opponent.next')?.state, 'known');
  }
});
