import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestCombatProof } from '../../lib/ingest-combat-proof.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { ids, room, fact, board, death, snapshot } from './combat-proof-fixtures.mjs';

function revise(value, change) {
  const raw = structuredClone(value); change(raw); const { digest: _digest, ...body } = raw;
  raw.digest = contentHash(body); return raw;
}

test('a source gap between pairing and actual result survives later closure and blocks a no-trigger scope', () => {
  const value = room(); board(value, 1);
  const input = revise(snapshot(value, { lethal: false, actual: 0 }), raw => {
    for (const source of raw.sources) source.rounds[0].sections.continuity.push({ seq: 2,
      observedRound: 1, phase: 'combat', value: { kind: 'coverage_gap' } });
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert(proof.battles.every(item => item.state === 'satisfied' && !item.closed));
  assert.equal(proof.kills.length, 0);
});

test('a self-pairing never creates a directional battle or a kill even with a positive lethal result', () => {
  const value = room(); board(value, 1); death(value, ids[0], 1);
  const input = revise(snapshot(value, { mirror: false }), raw => {
    const round = raw.sources[0].rounds[0];
    for (const record of [...round.sections.pairings, ...round.sections.combatResults]) record.value.opponentPlayerId = ids[0];
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert.deepEqual(proof.battles, []); assert.deepEqual(proof.kills, []);
});

for (const field of ['localPlayerId', 'opponentPlayerId']) test(`a sealed pairing missing ${field} stays pending without guessing an opponent or rejecting JSON`, () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const input = revise(snapshot(value), raw => {
    delete raw.sources[0].rounds[0].sections.pairings[0].value[field];
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert.equal(proof.battles.length, 2);
  assert(proof.battles.every(item => item.state === 'pending_evidence'
    && item.missing.includes('combat_pairing_identity_incomplete')
    && !item.conflicts.includes('combat_opponent_conflict')));
  assert.deepEqual(proof.kills, []);
  const repaired = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value) });
  assert(repaired.battles.every(item => item.state === 'satisfied' && item.closed));
  assert.equal(repaired.kills.length, 1); assert.equal(repaired.kills[0].state, 'satisfied');
});

for (const opponent of [null, '', ids[0]]) test(`a sealed ${opponent === ids[0] ? 'self' : opponent === null ? 'null' : 'empty'} opponent never becomes a definite opponent conflict`, () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const input = revise(snapshot(value), raw => {
    raw.sources[0].rounds[0].sections.pairings[0].value.opponentPlayerId = opponent;
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert(proof.battles.every(item => item.state === 'pending_evidence'
    && item.missing.includes('combat_pairing_identity_incomplete') && item.conflicts.length === 0));
  assert.deepEqual(proof.kills, []);
});

test('two complete distinct but disagreeing opponent identities remain a real conflict', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const input = revise(snapshot(value), raw => {
    raw.sources[0].rounds[0].sections.pairings[0].value.opponentPlayerId = ids[2];
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert(proof.battles.length > 0);
  assert(proof.battles.every(item => item.state === 'conflict' && item.conflicts.includes('combat_opponent_conflict')));
  assert.deepEqual(proof.kills, []);
});

test('a reliable ghost pairing with an unknown result and a previously dead corpse closes real-opponent applicability', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1); board(value, 2, { [ids[1]]: 0 });
  const proof = evaluateIngestCombatProof({ room: value,
    snapshot: snapshot(value, { round: 2, ghost: true, unknown: true }) });
  assert.equal(proof.battles.length, 2);
  assert(proof.battles.every(item => item.ghost && item.state === 'not_applicable' && item.closed));
  assert.equal(proof.kills.length, 0);
});

test('conflicting setup health is isolated from ordinary actual and shared real-kill proof', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const input = revise(snapshot(value), raw => {
    raw.sources[1].rounds[0].sections.combatOpenings[0].value.players[0].health = 21;
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert(proof.battles.every(item => item.state === 'satisfied' && item.setupConflict && item.setup === null));
  assert.equal(proof.kills[0].state, 'satisfied');
});

test('an accepted atomic next board excludes every same-round death from the first-kill round living set', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1); death(value, ids[2], 1);
  board(value, 2, { [ids[1]]: 0, [ids[2]]: 0 });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value) });
  const living = proof.roundEndLiving.find(item => item.gameRound === 1);
  assert.equal(living.state, 'satisfied');
  assert.deepEqual(living.alivePlayerIds, ids.filter(id => ![ids[1], ids[2]].includes(id)));
});

test('physical final armor zero and terminal living require all accepted placements and an atomic eight-player row', () => {
  const value = room(); board(value, 1); value.current.rankings = [...ids];
  for (const playerId of ids.slice(1)) death(value, playerId, 1);
  const placements = value.current.ingestSettlementLedger.acceptedFacts.placements;
  ids.forEach((playerId, index) => { placements[playerId] = fact(value, index + 1); });
  const input = revise(snapshot(value, { mirror: false }), raw => {
    const source = raw.sources[0], round = source.rounds[0], template = round.sections.combatResults[0];
    source.throughSeq = raw.sourceWatermarks[source.sourceId] = 5; round.lastSeq = 5;
    round.players = ids.map((playerId, index) => ({ ...structuredClone(template), seq: 5, playerId,
      phase: 'complete', proof: { eventId: 's1:5' }, missing: [],
      value: { playerId, boundary: 'game_end', health: index ? 0 : 20, armor: 0 } }));
  });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert.equal(proof.terminalArmor[0].state, 'satisfied'); assert.equal(proof.terminalArmor[0].armor, 0);
  assert.deepEqual(proof.roundEndLiving.find(item => item.gameRound === 1).alivePlayerIds, [ids[0]]);
  delete placements[ids[7]];
  const incomplete = evaluateIngestCombatProof({ room: value, snapshot: input });
  assert.equal(incomplete.terminalArmor[0].state, 'pending_evidence');
  assert.equal(incomplete.roundEndLiving.find(item => item.gameRound === 1).state, 'pending_evidence');
});
