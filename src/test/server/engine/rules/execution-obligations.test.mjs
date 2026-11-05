import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, runPipeline, recordObligationReceipt, deriveScores } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { sourceScenario } from '#test/server/support/room.mjs';

// Pure pipeline scenarios isolate execution from HTTP. The public declaration
// test below additionally drives persisted records through deriveScores.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function base(animal = 'cat', matchRound = 2) {
  const s = scenario({ matchRound }).players(ids);
  [animal, 'bear', 'skunk', 'turtle', 'parrot', 'monkey', 'weasel', 'deer']
    .forEach((key, index) => s.pick(ids[index], key));
  return s.rankings(ids).fact('game.terminal', { kind: 'rules' }, 12);
}
const run = (s, recordedObligations = {}, mechanical = false) => {
  const input = s.build(RULE_SET);
  return runPipeline({ ...input, recordedObligations, scoreInputs: { ...input.scoreInputs,
    executionInputs: input.scoreInputs.executionInputs.map(row => ({ ...row, mechanical })) } });
};
const work = (result, kind, originalRecipient) => result.obligations.find(row => row.useId === 'use:A'
  && row.kind === kind && row.content.originalRecipient === originalRecipient);
function receipt(result, row, actorId, actorRole) {
  const current = result.obligationState[row.key];
  return recordObligationReceipt(result.obligationState, { id: `${row.kind}:${actorId}`, key: row.key,
    digest: row.digest, generation: current.generation, kind: row.kind, actorId, actorRole, at: 'receipt-time' });
}
const rewards = result => result.effects.filter(row => row.nonScoreReflection);

test('cat execution: notification alone → no reward; actual acknowledgement → corresponding execution and one reward', () => {
  const s = base().declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' });
  const first = run(s), notify = work(first, 'notify', 'D');
  assert.deepEqual(rewards(first), []);
  const delivered = run(s, receipt(first, notify, 'delivery-system', 'system'));
  assert.deepEqual(rewards(delivered), []);
  const acknowledged = run(s, receipt(delivered, work(delivered, 'acknowledge', 'D'), 'D', 'player'));
  assert.equal(acknowledged.obligationState[work(acknowledged, 'confirmExecution', 'D').key].state, 'completed');
  assert.equal(rewards(acknowledged).length, 1); assert.equal(rewards(acknowledged)[0].recipient, 'C');
  assert.equal(rewards(acknowledged)[0].delta, RULE_SET.animals.find(row => row.key === 'skunk').params.nonScoreReward);
  assert.ok(rewards(acknowledged)[0].tags.includes('derived'));
});

test('fox mechanical execution: acknowledgement → no reward; exact judge execution → reward; changed chain → old receipt unusable', () => {
  const s = base('fox').declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' })
    .fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D' });
  const first = run(s, {}, true), ack = run(s, receipt(first, work(first, 'acknowledge', 'D'), 'A', 'player'), true);
  assert.deepEqual(rewards(ack), []);
  const complete = run(s, receipt(ack, work(ack, 'confirmExecution', 'D'), 'judge', 'judge'), true);
  assert.equal(rewards(complete).length, 1);
  const changed = s.clone().copy('E', 'C', { status: 'approved' }).declare('E', { targetId: 'D' }, { status: 'approved' });
  const revised = run(changed, complete.obligationState, true);
  assert.deepEqual(rewards(revised), []);
  const current = work(revised, 'confirmExecution', 'D'), old = work(complete, 'confirmExecution', 'D');
  assert.notEqual(current.digest, old.digest);
  assert.throws(() => receipt(revised, old, 'judge', 'judge'), /stale/);
});

test('cat three-layer reflection: completed actual instruction → native/copy/God signed shares once, self-layer receives none', () => {
  const s = base('cat', 1).declare('A', { gameRound: 8, effectiveRound: 9 }, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' }).copy('E', 'C', { status: 'approved' })
    .declare('E', { targetId: 'D' }, { status: 'approved' }).god('skunk', { bind: 'H' })
    .declare('god', { targetId: 'D' }, { status: 'approved' });
  const first = run(s), complete = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  const reward = RULE_SET.animals.find(row => row.key === 'skunk').params.nonScoreReward;
  assert.deepEqual(Object.fromEntries(rewards(complete).map(row => [row.source.origin, row.delta])),
    { native: reward, copy: -reward, symbiosis: reward });
  const self = base().declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .declare('C', { targetId: 'C' }, { status: 'approved' });
  const selfFirst = run(self), selfDone = run(self, receipt(selfFirst, work(selfFirst, 'confirmExecution', 'C'), 'judge', 'judge'));
  assert.deepEqual(rewards(selfDone), []);
});

test('goshawk continuous restriction: unrelated round-nine boundary → same logical work and one reward', () => {
  const s = base('goshawk', 1).declare('A', {}, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' })
    .fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 });
  const first = run(s), finished = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(finished).length, 1);
  const split = run(s.clone().god('bear', { bind: 'H' }), finished.obligationState);
  assert.equal(split.effects.filter(row => row.kind === 'constraint').length, 2);
  assert.equal(work(split, 'confirmExecution', 'D').digest, work(finished, 'confirmExecution', 'D').digest);
  assert.equal(rewards(split).length, 1);
});

test('qualified mechanical execution: closed actual fact → reward; withdrawal of proof → completion and reward disappear', () => {
  const s = base('cat').declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' });
  const proven = s.clone().fact('tavern.upgrade', { requestId: 'use:A', playerId: 'D', gameRound: 2 },
    { upgraded: true }, { id: 'upgraded' });
  const complete = run(proven);
  assert.equal(rewards(complete).length, 1);
  const withdrawn = run(proven.clone().withdraw('upgraded'), complete.obligationState);
  assert.equal(withdrawn.obligationState[work(withdrawn, 'confirmExecution', 'D').key].state, 'open');
  assert.deepEqual(rewards(withdrawn), []);
});

test('pangolin two opening rounds → one logical execution and one non-score reflection share', () => {
  const s = base('pangolin').declare('C', { targetId: 'D' }, { status: 'approved' });
  const first = run(s), row = first.obligations.find(row => row.kind === 'acknowledge' && row.content.originalRecipient === 'D');
  const done = run(s, receipt(first, row, 'D', 'player'));
  assert.equal(done.effects.filter(row => row.kind === 'constraint' && row.recipient === 'D').length, 2);
  assert.equal(rewards(done).length, 1);
});

test('goshawk two original targets redirect to source → independent execution receipts and reward shares', () => {
  const s = base('goshawk').declare('A', {}, { status: 'approved' }).declare('C', { targetId: 'D' }, { status: 'approved' })
    .copy('E', 'C', { status: 'approved' }).declare('E', { targetId: 'G' }, { status: 'approved' })
    .fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 9, H: 0 });
  const first = run(s), one = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(one).length, 1); assert.equal(rewards(one)[0].recipient, 'C');
  assert.equal(one.obligationState[work(one, 'confirmExecution', 'G').key].state, 'open');
  const both = run(s, receipt(one, work(one, 'confirmExecution', 'G'), 'judge', 'judge'));
  assert.deepEqual(rewards(both).map(row => row.recipient).sort(), ['C', 'E']);
});

test('non-score reflection share is derived → a second protection on its recipient cannot reflect the share again', () => {
  const s = base().declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
    .declare('C', { targetId: 'D' }, { status: 'approved' }).copy('E', 'C', { status: 'approved' })
    .declare('E', { targetId: 'C' }, { status: 'approved' });
  const first = run(s), done = run(s, receipt(first, work(first, 'confirmExecution', 'D'), 'judge', 'judge'));
  assert.equal(rewards(done).length, 1); assert.equal(rewards(done)[0].recipient, 'C');
  assert.equal(rewards(done)[0].reflected, undefined); assert.ok(rewards(done)[0].delta > 0);
});

test('public native pregame request → derived review opens; approval → completes, without writing derived state to room', () => {
  const s = sourceScenario('goshawk', 'native');
  s.act('request_skill', { payload: { awaitingArmor: true } }, s.players[0]);
  const pending = s.room.current.skills.findLast(row => row.playerId === s.id(0)), before = structuredClone(s.room);
  const first = deriveScores(RULE_SET, s.room), review = first.obligations.find(row => row.kind === 'review' && row.useId === pending.id);
  assert.equal(first.obligationState[review.key].state, 'open'); assert.ok(review.blocks.includes('pregame->playing'));
  assert.deepEqual(s.room, before); assert.equal(s.room.current.obligations, undefined);
  s.act('resolve_skill', { requestId: pending.id, approved: true });
  const next = deriveScores(RULE_SET, s.room);
  assert.equal(next.obligationState[review.key].state, 'completed');
});
