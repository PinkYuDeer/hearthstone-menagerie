import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank } from '#test/server/support/room.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { deriveScores, RULE_SET } from '#server/engine/rules/index.mjs';
import { TournamentEngine } from '#server/engine/tournament.mjs';

// Facts guard5/6; README §4 fox recruit/actual pairing and rabbit manual clock.
const fact = (s, kind, key, value, suffix) => s.act('record_rule_fact', {
  kind, key, value, operationId: `notification-guard-${suffix}` });
const notice = (s, q) => s.room.current.notices.find(row => row.requestId === q.id);

test('G09 fox public facts: recruit preview notifies no execution; actual pairing drives notice and ghost is exempt', async t => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  const key = { playerId: s.id(0), gameRound: 4 };
  fact(s, 'opponent.next', key, { opponentId: s.id(1), ghost: false }, 'next-opponent');
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
  assert.equal(notice(s, q).awaitingActualOpponent, true);
  assert.equal(s.skill(q.id).collaboration, undefined);
  const h = await httpFixture(t, s);
  assert.ok((await h.view(s.judge)).current.notices.some(row => row.requestId === q.id));
  const own = (await h.view(s.players[0])).current.notices.find(row => row.requestId === q.id);
  assert.equal(Object.hasOwn(own, 'reflectionLayers'), false);
  for (const view of [await h.view(s.players[2]), await h.view()])
    assert.equal(view.current.notices.some(row => row.requestId === q.id), false);
  fact(s, 'opponent.actual', key, { opponentId: s.id(1), ghost: false }, 'actual-opponent');
  assert.equal(notice(s, q).awaitingActualOpponent, undefined);
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
});

for (const acknowledged of [false, true]) test(`G09 generic fox clock closure with real receipt=${acknowledged} → no old window, late receipt denied, reload keeps audit`, () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), ghost: false }, `clock-close-actual-${acknowledged}`);
  assert.equal(s.skill(q.id).foxWindow, undefined);
  if (acknowledged) s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]);
  const collaboration = structuredClone(s.skill(q.id).collaboration);
  const executionConfirmed = s.skill(q.id).executionConfirmed;
  const evidence = structuredClone(s.room.current.formalExecutionEvidence ?? []);
  const penalties = structuredClone(s.room.current.formalExecutionPenalties ?? []);
  fact(s, 'game.clock', {}, { gameRound: 5, phase: 'recruit' }, `clock-close-${acknowledged}`);
  const closed = s.skill(q.id);
  assert.equal(closed.foxWindow, undefined);
  assert.equal(closed.executionStatus, 'window_closed');
  assert.ok(closed.collaboration.closedAt);
  assert.deepEqual(closed.collaboration.acknowledgements, collaboration.acknowledgements);
  assert.deepEqual(closed.collaboration.completedPlayerIds, collaboration.completedPlayerIds);
  assert.equal(closed.collaboration.completedAt, collaboration.completedAt);
  assert.equal(closed.executionConfirmed, executionConfirmed);
  assert.deepEqual(s.room.current.formalExecutionEvidence ?? [], evidence);
  assert.deepEqual(s.room.current.formalExecutionPenalties ?? [], penalties);
  assert.equal(notice(s, q), undefined);
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]), { status: 409 });
  assert.throws(() => s.act('confirm_skill_notification', { requestId: q.id, allPlayersInformed: true }), { status: 409 });
  const loaded = new TournamentEngine(s.engine.serialize()), room = loaded.getRoom(s.room.id);
  const saved = room.current.skills.find(row => row.id === q.id);
  assert.equal(saved.foxWindow, undefined);
  assert.deepEqual(saved.collaboration, closed.collaboration);
  assert.equal(room.current.notices.some(row => row.requestId === q.id), false);
  assert.throws(() => loaded.action(room.id, s.players[1].token, { type: 'acknowledge_skill_collaboration',
    requestId: q.id, revision: room.revision }), { status: 409 });
  rank(s); s.act('finish_game');
  assert.equal(s.room.current.skills.find(row => row.id === q.id).collaboration.closedAt, closed.collaboration.closedAt);
});

for (const acknowledged of [false, true]) test(`G09 same-turn complete with real receipt=${acknowledged} → closes without fabricating work and reload stays closed`, () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), ghost: false }, `complete-actual-${acknowledged}`);
  if (acknowledged) s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]);
  const before = structuredClone(s.skill(q.id));
  fact(s, 'game.clock', {}, { gameRound: 4, phase: 'complete' }, `same-turn-complete-${acknowledged}`);
  const closed = s.skill(q.id);
  assert.equal(notice(s, q), undefined);
  assert.equal(closed.foxWindow, undefined);
  assert.ok(closed.collaboration.closedAt);
  assert.deepEqual(closed.collaboration.acknowledgements, before.collaboration.acknowledgements);
  assert.deepEqual(closed.collaboration.completedPlayerIds, before.collaboration.completedPlayerIds);
  assert.equal(closed.collaboration.completedAt, before.collaboration.completedAt);
  assert.equal(closed.executionConfirmed, before.executionConfirmed);
  assert.equal(s.room.current.formalExecutionEvidence?.length ?? 0, 0);
  assert.equal(s.room.current.formalExecutionPenalties?.length ?? 0, 0);
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]), { status: 409 });
  const loaded = new TournamentEngine(s.engine.serialize()), room = loaded.getRoom(s.room.id);
  assert.deepEqual(room.current.skills.find(row => row.id === q.id).collaboration, closed.collaboration);
  assert.equal(room.current.notices.some(row => row.requestId === q.id), false);
  assert.throws(() => loaded.action(room.id, s.players[1].token, { type: 'acknowledge_skill_collaboration',
    requestId: q.id, revision: room.revision }), { status: 409 });
  const order = [1, 3, 2, 0, 4, 5, 6, 7];
  rank(s, order, Object.fromEntries(order.slice(1).map(seat => [seat, 4]))); s.act('finish_game');
  assert.ok(['postgame', 'settlement'].includes(s.room.phase));
});

test('G09 authoritative terminal fact closes same-turn notice; correcting its endpoint reopens without losing real receipts', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), ghost: false }, 'terminal-only-actual');
  fact(s, 'game.terminal', { kind: 'rules' }, { gameRound: 4 }, 'terminal-only-close');
  assert.equal(notice(s, q), undefined);
  assert.ok(s.skill(q.id).collaboration.closedAt);
  const terminal = s.room.current.ruleFacts.find(row => row.kind === 'game.terminal');
  s.act('withdraw_rule_fact', { factId: terminal.id, version: terminal.version, note: '终局登记错误，当前仍在第四回合',
    operationId: 'notification-guard-terminal-reopen' });
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
  assert.equal(s.skill(q.id).collaboration.closedAt, undefined);
  s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]);
  const receipts = structuredClone(s.skill(q.id).collaboration.acknowledgements);
  fact(s, 'game.clock', {}, { gameRound: 4, phase: 'complete' }, 'complete-correction-close');
  const clock = s.room.current.ruleFacts.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clock.id, version: clock.version, key: {}, value: { gameRound: 4, phase: 'recruit' },
    note: '更正为实际招募阶段', operationId: 'notification-guard-clock-reopen' });
  assert.ok(notice(s, q));
  assert.equal(s.skill(q.id).collaboration.closedAt, undefined);
  assert.deepEqual(s.skill(q.id).collaboration.acknowledgements, receipts);
});

test('G09 fox old manual target without physical actual pairing → no confirmed restriction or receipt', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  s.act('revise_skill', { requestId: q.id, payload: { targetId: s.id(1) } });
  assert.equal(s.skill(q.id).ingestFoxManualTarget, true);
  const derived = deriveScores(RULE_SET, s.room);
  assert.equal(derived.effects.some(row => row.kind === 'constraint' && row.source.useId === q.id), false);
  assert.equal(notice(s, q).awaitingTarget, true);
  assert.equal(s.skill(q.id).collaboration, undefined);
});

test('G09 fox ghost public pairing → no effective restriction or receipt', () => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  const key = { playerId: s.id(0), gameRound: 4 };
  for (const kind of ['opponent.next', 'opponent.actual']) fact(s, kind, key, {
    opponentId: s.id(1), ghost: true }, `ghost-${kind.replace('.', '-')}`);
  const value = notice(s, q);
  assert.ok(!value || value.ineffective);
  assert.equal(s.skill(q.id).collaboration, undefined);
});

test('G10 rabbit manual clock: unknown → active → expired; only window receipts are accepted and retained', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const q = declare(s, { effectiveRound: 4 });
  assert.equal(notice(s, q).receiptWindow.state, 'unknown');
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(4), gameRound: 3, lethal: false });
  assert.equal(notice(s, q).receiptWindow.state, 'unknown', 'an old battle cannot stand in for a current game clock');
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]), { status: 409 });
  fact(s, 'game.clock', {}, { gameRound: 3, phase: 'recruit' }, 'rabbit-clock');
  assert.equal(notice(s, q).receiptWindow.state, 'active');
  assert.equal(s.skill(q.id).collaboration.receiptWindow.receiptRequired, true);
  s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]);
  const acknowledgements = structuredClone(s.skill(q.id).collaboration.acknowledgements);
  const clock = s.room.current.ruleFacts.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clock.id, version: clock.version, key: {}, value: { gameRound: 5, phase: 'recruit' },
    note: '演示已到第五回合', operationId: 'notification-guard-rabbit-expired' });
  assert.equal(notice(s, q).receiptWindow.state, 'expired');
  assert.equal(s.skill(q.id).collaboration.receiptWindow.receiptRequired, false);
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(5), gameRound: 4, lethal: false });
  assert.equal(notice(s, q).receiptWindow.state, 'expired', 'a late old report cannot reopen an expired receipt window');
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[2]), { status: 409 });
  assert.deepEqual(s.skill(q.id).collaboration.acknowledgements, acknowledgements);
});

test('G20/G21 notification HTTP views: private engine segments stay judge-only until settlement reveals them', async t => {
  const s = sourceScenario('fox', 'native'); s.act('start_game');
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), ghost: false }, 'private-actual');
  const h = await httpFixture(t, s);
  const privateFields = ['reflectionRequestIds', 'reflectionLayers', 'effectSegments', 'restrictionReversals', 'executionEffects'];
  const judged = (await h.view(s.judge)).current.notices.find(row => row.requestId === q.id);
  assert.ok(judged.effectSegments.length > 0);
  const own = (await h.view(s.players[0])).current.notices.find(row => row.requestId === q.id);
  for (const name of privateFields) assert.equal(Object.hasOwn(own, name), false, name);
  for (const view of [await h.view(s.players[2]), await h.view()])
    assert.equal(view.current.notices.some(row => row.requestId === q.id), false);
  s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[1]);
  rank(s); s.act('finish_game'); s.act('prepare_settlement');
  const revealed = await httpFixture(t, s);
  for (const view of [await revealed.view(s.judge), await revealed.view(s.players[0]), await revealed.view(s.players[2]), await revealed.view()]) {
    const shown = view.current.notices.find(row => row.requestId === q.id);
    assert.deepEqual(shown.effectSegments, judged.effectSegments);
  }
});
