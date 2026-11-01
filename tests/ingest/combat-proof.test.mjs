import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestCombatProof } from '../../lib/ingest-combat-proof.mjs';
import { contentHash } from '../../services/ingest/store.mjs';
import { isEffectiveCombatRecord, effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { ids, room, board, death, snapshot } from './combat-proof-fixtures.mjs';

test('mirror sources preserve the one real loser actual loss and produce one kill despite distinct raw game UUIDs', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const proof = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value, { armorLost: 15 }) });
  assert.equal(proof.battles.length, 2); assert.deepEqual(proof.battles.map(item => item.damageRecipientId), [ids[1], ids[1]]);
  assert.ok(proof.battles.every(item => item.state === 'satisfied' && item.damageApplied === 15 && item.healthLost === 0));
  assert.equal(proof.kills.length, 1); assert.equal(proof.kills[0].killerId, ids[0]); assert.equal(proof.kills[0].state, 'satisfied');
});

test('actual9 never becomes displayed attack damage and unknown zero never becomes a tie or a kill', () => {
  const value = room(); board(value, 1);
  const actual = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value, { lethal: false, actual: 9 }) });
  assert.ok(actual.battles.every(item => item.damageApplied === 9 && item.lethal === false)); assert.equal(actual.kills.length, 0);
  const unknown = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value, { unknown: true }) });
  assert.ok(unknown.battles.every(item => item.state === 'pending_evidence' && item.outcome === null)); assert.equal(unknown.kills.length, 0);
});

test('current source-local correction supersedes its old observation while disagreeing current sources conflict', () => {
  const value = room(); board(value, 1); death(value, ids[1], 1);
  const correction = { damageApplied: 0, healthLost: 0, armorLost: 0, lethal: false,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } };
  const current = evaluateIngestCombatProof({ room: value, snapshot: snapshot(value, { correction }) });
  assert.ok(current.battles.every(item => item.state === 'satisfied' && item.damageApplied === 0)); assert.equal(current.kills.length, 0);
  const raw = JSON.parse(JSON.stringify(snapshot(value)));
  const record = raw.sources[0].rounds[0].sections.combatResults[0]; Object.assign(record.value, correction);
  const { digest: _digest, ...body } = raw; raw.digest = contentHash(body);
  const conflict = evaluateIngestCombatProof({ room: value, snapshot: raw });
  assert.ok(conflict.battles.every(item => item.state === 'conflict')); assert.equal(conflict.kills.length, 0);
});

test('repairing an earlier unknown result closes the same round without stale missing-field blockers', () => {
  const value = room(); board(value, 1);
  const repaired = snapshot(value, { mirror: false, unknown: true, correction: { outcome: 'win',
    damageApplied: 0, healthLost: 0, armorLost: 0, lethal: false,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_prevented' } } });
  const proof = evaluateIngestCombatProof({ room: value, snapshot: repaired });
  assert.equal(proof.battles.length, 2); assert.ok(proof.battles.every(item => item.state === 'satisfied' && item.closed));
});

test('unaccepted start board, death conflict, ghosts and same players never certify ordinary kill', () => {
  for (const change of [value => delete value.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[1],
    value => { value.current.ingestSettlementLedger.acceptedFacts.eliminations[ids[1]].dispute = { reason: 'source_conflict' }; }]) {
    const value = room(); board(value, 1); death(value, ids[1], 1); change(value);
    assert.ok(evaluateIngestCombatProof({ room: value, snapshot: snapshot(value) }).kills.every(item => item.state !== 'satisfied'));
  }
  const value = room(); board(value, 1); death(value, ids[1], 1);
  assert.equal(evaluateIngestCombatProof({ room: value, snapshot: snapshot(value, { ghost: true }) }).kills.length, 0);
});

test('revision4 no combat section stays explicit pending and marked suspended records are excluded centrally', () => {
  const value = room(); board(value, 1); const raw = JSON.parse(JSON.stringify(snapshot(value)));
  for (const source of raw.sources) for (const round of source.rounds) delete round.sections.combatResults;
  const { digest: _digest, ...body } = raw; raw.digest = contentHash(body);
  const proof = evaluateIngestCombatProof({ room: value, snapshot: raw });
  assert.ok(proof.missing.some(item => item.reason === 'combat_results_section_missing')); assert.deepEqual(proof.kills, []);
  value.current.combatEvents = [{ id: 'human' }, { id: 'old' }, { id: 'live', ingestCombat: { state: 'active' } },
    { id: 'paused', ingestCombat: { state: 'suspended' } }];
  assert.deepEqual(effectiveCombatEvents(value).map(item => item.id), ['human', 'old', 'live']);
  assert.equal(isEffectiveCombatRecord({ ingestCombat: {} }), false);
});
