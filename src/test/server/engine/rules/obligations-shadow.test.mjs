import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { evaluateGolden, evaluateCollaborations } from '#scripts/dev/rules/obligations-evaluator.mjs';
import { compareOutcome } from '#scripts/dev/rules/comparison.mjs';
import { digest, gateCategory } from '#scripts/dev/rules/golden-recorder.mjs';

// Golden replay inputs are record snapshots (skills/rankings/obligations are
// table-B records), never the redacted public DTO.
const raw = s => s.engine.getPrivateRoom(s.room.id);

// R1/checklist4.5: public commands author the snapshot; envelope changes below
// exercise authentication and revision transport, never internal domain state.
function golden(s, type, payload = {}, actor = s.judge) {
  const room = structuredClone(raw(s)), command = { type, revision: room.revision, ...payload };
  const input = { replayInputVersion: 3, authority: 'human', roomId: room.id, room, command,
    sessions: { 'golden-actor': { ...actor, token: 'golden-actor' } } };
  return { format: 'zoo-rules-golden-v1', kind: 'transition', input,
    inputDigest: digest({ kind: 'transition', input }) };
}
function reference(s, record, actor = s.judge) {
  try { return { ...record, output: s.act(record.input.command.type, record.input.command, actor) }; }
  catch (error) { return { ...record, error: { name: error.name, status: error.status ?? null, category: gateCategory(error) } }; }
}

test('shadow collaboration: public delivered cat declaration → all stored request recipients compare without mutation', () => {
  const s = sourceScenario('cat', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  // A saved collaboration is a delivered instruction; the judge must really
  // deliver it through the public command before the projection exists.
  s.act('notify_skill', { requestId: q.id });
  // The saved snapshot is the judge view: skills[].collaboration is a public
  // projection (table B 投影) of the recorded obligation ledgers.
  const input = structuredClone(s.room), before = structuredClone(input);
  const record = { kind: 'skillNotices', input, inputDigest: digest({ kind: 'skillNotices', input }) };
  const candidate = evaluateCollaborations(record);
  assert.equal(candidate.audit.scope, 'saved-collaboration-ledgers');
  assert.equal(compareOutcome(record, candidate, 'collaboration').equal, true);
  assert.deepEqual(input, before);
  const actual = candidate.output.find(row => row.requestId === q.id).collaboration;
  const delivered = s.skill(q.id).collaboration;
  assert.deepEqual(actual.playerIds, [...delivered.playerIds].sort());
  assert.equal(actual.requireEvidence, false);
  assert.deepEqual(actual.completedPlayerIds, []);
});

test('shadow gates: public start/finish snapshots → independent gate agrees; originals stay unchanged', () => {
  const s = sourceScenario('deer', 'native');
  for (const type of ['start_game', 'finish_game']) {
    if (type === 'finish_game') rank(s);
    const record = golden(s, type), before = structuredClone(record.input), candidate = evaluateGolden(record);
    assert.equal(candidate.audit.scope, 'lifecycle-gate');
    assert.equal(compareOutcome(reference(s, record), candidate, 'obligations').equal, true);
    assert.deepEqual(record.input, before);
  }
});

test('shadow gate: missing actual rankings → rejection retains category and opaque public blocker', () => {
  const s = sourceScenario('deer', 'native'); s.act('start_game');
  const record = golden(s, 'finish_game'), candidate = evaluateGolden(record);
  assert.equal(candidate.error.category, 'rankings');
  assert.equal(compareOutcome(reference(s, record), candidate, 'obligations').equal, true);
  assert.equal(candidate.audit.gate.blockers.some(row => Object.hasOwn(row, 'query')), false);
});

test('shadow pregame declaration: stale skip list → declaration category, never postgame', () => {
  const s = sourceScenario('deer', 'native', { pregameConfirmationVersion: 1 });
  const candidate = evaluateGolden(golden(s, 'start_game', { skipPregamePlayerIds: [] }));
  assert.equal(candidate.audit.gate.blockers[0].category, 'declaration');
  assert.equal(candidate.error.category, 'declaration');
  assert.deepEqual(candidate.audit.grouping.needs, []);
});

test('shadow grouping: missing fox opponent from a public declaration → use-root need identifies fox', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  declare(s, { gameRound: 3, effectiveRound: 4 });
  const candidate = evaluateGolden({ kind: 'postgamePreparation', input: structuredClone(s.room) });
  assert.ok(candidate.audit.grouping.needs.some(row => row.kind === 'fox.opponent' && row.animalKey === 'fox'));
});

test('shadow gate: existing archive → finish match and then overtime agree without evaluating legacy writers', () => {
  const s = sourceScenario('deer', 'native');
  for (const type of ['finish_match', 'add_overtime']) {
    const record = golden(s, type), candidate = evaluateGolden(record);
    assert.equal(compareOutcome(reference(s, record), candidate, 'obligations').equal, true);
  }
});

test('shadow gate transport: player, stale revision or modified checksum → explicit rejection without fallback', () => {
  const s = sourceScenario('deer', 'native');
  assert.equal(evaluateGolden(golden(s, 'start_game', {}, s.players[0])).error.category, 'permission');
  assert.equal(evaluateGolden(golden(s, 'start_game', { revision: s.room.revision - 1 })).error.category, 'revision');
  const changed = golden(s, 'start_game'); changed.input.command.type = 'finish_game';
  assert.equal(evaluateGolden(changed).error.category, 'input-digest-mismatch');
  const unsupported = golden(s, 'start_game');
  unsupported.input.engine = { unsupportedMethods: ['customGate'] };
  unsupported.inputDigest = digest({ kind: unsupported.kind, input: unsupported.input });
  assert.equal(evaluateGolden(unsupported).error.category, 'golden_replay_input');
});
