import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, declare, rank, collaborationOf, collaborationIn } from '#test/server/support/room.mjs';
import { httpFixture } from '#test/server/support/http.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

// Facts guard5/6; README §4 fox recruit/actual pairing and rabbit manual clock.
// The retired runtime caches (foxWindow/executionStatus records, collaboration
// closedAt, formalExecutionEvidence) are projected anew: window/closure live on
// the public notice and the projected foxWindow; acknowledgements/completions
// stay on projectCollaboration. The old formal evidence/penalty containers are
// not carried over by the new layer (table B “不搬”, deferred to stage 10).
const fact = (s, kind, key, value, suffix) => s.act('record_rule_fact', {
  kind, key, value, operationId: `notification-guard-${suffix}` });
const notice = (s, q) => s.stored().live.notices.find(row => row.requestId === q.id);
// The live execution state the rules derived for the declaration, with its delivered collaboration.
/** The same read on an engine restored from the saved state. */
const reloaded = (engine, s, q) => {
  const saved = stored(engine.getPrivateRoom(s.roomId));
  return { ...saved.execution(q.id), collaboration: collaborationIn(saved, q.id), notices: saved.live.notices, revision: saved.revision };
};
const skill = (s, q) => ({ ...s.stored().execution(q.id), collaboration: collaborationOf(s, q.id) });
const deliver = (s, q) => { try { s.act('notify_skill', { requestId: q.id }); } catch (error) { if (error.status !== 409) throw error; } };
const notifyAndAck = (s, q, seat) => { deliver(s, q); s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[seat]); };
// A late command may be rejected or idempotent; either way it must not create a
// new real receipt after the window is closed.
const expectNoNewReceipt = (s, q, seat) => {
  const before = [...(skill(s, q).collaboration?.acknowledgedPlayerIds ?? [])];
  try { s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[seat]); }
  catch (error) { assert.equal(error.status, 409); }
  assert.deepEqual(skill(s, q).collaboration?.acknowledgedPlayerIds ?? [], before);
};

test('G09 fox public facts: recruit preview notifies no execution; actual pairing drives notice and corpse is exempt', async t => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  const key = { playerId: s.id(0), gameRound: 4 };
  fact(s, 'opponent.next', key, { opponentId: s.id(1), corpse: false }, 'next-opponent');
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
  assert.equal(notice(s, q).awaitingActualOpponent, true);
  assert.equal(skill(s, q).collaboration, undefined);
  const h = await httpFixture(t, s);
  // The page shows a live notice as its summary, only to the judge and the declaring player.
  const shown = view => view.display.playing.notices.includes(notice(s, q).summary);
  assert.equal(shown(await h.view(s.judge)), true);
  assert.equal(shown(await h.view(s.players[0])), true);
  for (const view of [await h.view(s.players[2]), await h.view()]) assert.equal(shown(view), false);
  fact(s, 'opponent.actual', key, { opponentId: s.id(1), corpse: false }, 'actual-opponent');
  assert.equal(notice(s, q).awaitingActualOpponent, undefined);
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
});

for (const acknowledged of [false, true]) test(`G09 generic fox clock closure with real receipt=${acknowledged} → no old window, late receipt denied, reload keeps audit`, () => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), corpse: false }, `clock-close-actual-${acknowledged}`);
  assert.notEqual(skill(s, q).foxWindow?.closed, true, 'no closed fox window before the real clock closes it');
  if (acknowledged) notifyAndAck(s, q, 1);
  const collaboration = structuredClone(skill(s, q).collaboration);
  const executionConfirmed = skill(s, q).executionConfirmed;
  fact(s, 'game.clock', {}, { gameRound: 5, phase: 'recruit' }, `clock-close-${acknowledged}`);
  const closed = skill(s, q);
  assert.equal(closed.foxWindow?.closed, true);
  assert.equal(closed.executionConfirmed, executionConfirmed);
  assert.deepEqual(closed.collaboration?.acknowledgements, collaboration?.acknowledgements);
  assert.deepEqual(closed.collaboration?.completedPlayerIds, collaboration?.completedPlayerIds);
  assert.equal(closed.collaboration?.completedAt, collaboration?.completedAt);
  assert.equal(notice(s, q), undefined);
  expectNoNewReceipt(s, q, 1);
  try { s.act('confirm_skill_notification', { requestId: q.id, allPlayersInformed: true }); }
  catch (error) { assert.equal(error.status, 409); }
  assert.equal(notice(s, q), undefined);
  const loaded = createTestEngine(s.engine.serialize()), saved = reloaded(loaded, s, q);
  assert.equal(saved.foxWindow?.closed, true);
  assert.deepEqual(saved.collaboration?.acknowledgedPlayerIds, closed.collaboration?.acknowledgedPlayerIds);
  assert.deepEqual(saved.collaboration?.completedPlayerIds, closed.collaboration?.completedPlayerIds);
  assert.equal(saved.notices.some(row => row.requestId === q.id), false);
  try { loaded.action(s.roomId, s.players[1].token, { type: 'acknowledge_skill_collaboration',
    requestId: q.id, revision: saved.revision }); } catch (error) { assert.equal(error.status, 409); }
  assert.deepEqual(reloaded(loaded, s, q).collaboration?.acknowledgedPlayerIds ?? [],
    closed.collaboration?.acknowledgedPlayerIds ?? []);
  rank(s); s.act('finish_game');
  assert.deepEqual(skill(s, q).collaboration?.acknowledgedPlayerIds, closed.collaboration?.acknowledgedPlayerIds);
});

for (const acknowledged of [false, true]) test(`G09 same-turn complete with real receipt=${acknowledged} → closes without fabricating work and reload stays closed`, () => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), corpse: false }, `complete-actual-${acknowledged}`);
  if (acknowledged) notifyAndAck(s, q, 1);
  const before = structuredClone(skill(s, q));
  fact(s, 'game.clock', {}, { gameRound: 4, phase: 'complete' }, `same-turn-complete-${acknowledged}`);
  const closed = skill(s, q);
  assert.equal(notice(s, q), undefined);
  assert.equal(closed.foxWindow?.closed, true);
  assert.deepEqual(closed.collaboration?.acknowledgements, before.collaboration?.acknowledgements);
  assert.deepEqual(closed.collaboration?.completedPlayerIds, before.collaboration?.completedPlayerIds);
  assert.equal(closed.collaboration?.completedAt, before.collaboration?.completedAt);
  assert.equal(closed.executionConfirmed, before.executionConfirmed);
  expectNoNewReceipt(s, q, 1);
  const loaded = createTestEngine(s.engine.serialize()), saved = reloaded(loaded, s, q);
  assert.deepEqual(saved.collaboration?.acknowledgements?.map(row => row.playerId),
    closed.collaboration?.acknowledgements?.map(row => row.playerId));
  assert.equal(saved.notices.some(row => row.requestId === q.id), false);
  try { loaded.action(s.roomId, s.players[1].token, { type: 'acknowledge_skill_collaboration',
    requestId: q.id, revision: saved.revision }); } catch (error) { assert.equal(error.status, 409); }
  assert.deepEqual(reloaded(loaded, s, q).collaboration?.acknowledgedPlayerIds ?? [],
    closed.collaboration?.acknowledgedPlayerIds ?? []);
  const order = [1, 3, 2, 0, 4, 5, 6, 7];
  rank(s, order, Object.fromEntries(order.slice(1).map(seat => [seat, 4]))); s.act('finish_game');
  assert.ok(['postgame', 'settlement'].includes(s.stored().phase));
});

test('G09 authoritative terminal fact closes same-turn notice; correcting its endpoint reopens without losing real receipts', () => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  fact(s, 'opponent.actual', { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(1), corpse: false }, 'terminal-only-actual');
  fact(s, 'game.terminal', { kind: 'rules' }, { gameRound: 4 }, 'terminal-only-close');
  assert.equal(notice(s, q), undefined);
  assert.equal(skill(s, q).foxWindow?.closed, true);
  const terminal = s.stored().facts.entries.find(row => row.kind === 'game.terminal');
  s.act('withdraw_rule_fact', { factId: terminal.id, version: terminal.version, note: '终局登记错误，当前仍在第四回合',
    operationId: 'notification-guard-terminal-reopen' });
  assert.deepEqual(notice(s, q).targetIds, [s.id(1)]);
  assert.notEqual(skill(s, q).foxWindow?.closed, true);
  notifyAndAck(s, q, 1);
  const receipts = structuredClone(skill(s, q).collaboration.acknowledgements);
  fact(s, 'game.clock', {}, { gameRound: 4, phase: 'complete' }, 'complete-correction-close');
  const clock = s.stored().facts.entries.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clock.id, version: clock.version, key: {}, value: { gameRound: 4, phase: 'recruit' },
    note: '更正为实际招募阶段', operationId: 'notification-guard-clock-reopen' });
  assert.ok(notice(s, q));
  assert.notEqual(skill(s, q).foxWindow?.closed, true);
  assert.deepEqual(skill(s, q).collaboration.acknowledgements, receipts);
});

test('G09 fox corpse public pairing → no effective restriction or receipt', () => {
  const s = sourceScenario('fox', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  const key = { playerId: s.id(0), gameRound: 4 };
  for (const kind of ['opponent.next', 'opponent.actual']) fact(s, kind, key, {
    opponentId: s.id(1), corpse: true }, `corpse-${kind.replace('.', '-')}`);
  const value = notice(s, q);
  assert.ok(!value || value.ineffective);
  assert.equal(skill(s, q).collaboration, undefined);
});

test('G10 rabbit manual clock: unknown → active → expired; only window receipts are accepted and retained', () => {
  const s = sourceScenario('rabbit', 'native'); s.start();
  const q = declare(s, { gameRound: 3, effectiveRound: 4 });
  assert.equal(notice(s, q).receiptWindow.state, 'unknown');
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(4), gameRound: 3, lethal: false });
  assert.equal(notice(s, q).receiptWindow.state, 'unknown', 'an old battle cannot stand in for a current game clock');
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[3]), { status: 409 });
  fact(s, 'game.clock', {}, { gameRound: 3, phase: 'recruit' }, 'rabbit-clock');
  assert.equal(notice(s, q).receiptWindow.state, 'active');
  assert.equal(notice(s, q).receiptWindow.receiptRequired, true);
  notifyAndAck(s, q, 3);
  const acknowledgements = structuredClone(skill(s, q).collaboration.acknowledgements);
  const clock = s.stored().facts.entries.find(row => row.kind === 'game.clock');
  s.act('revise_rule_fact', { factId: clock.id, version: clock.version, key: {}, value: { gameRound: 5, phase: 'recruit' },
    note: '演示已到第五回合', operationId: 'notification-guard-rabbit-expired' });
  assert.equal(notice(s, q).receiptWindow.state, 'expired');
  assert.equal(notice(s, q).receiptWindow.receiptRequired, false);
  s.act('record_combat', { killerId: s.id(3), victimId: s.id(5), gameRound: 4, lethal: false });
  assert.equal(notice(s, q).receiptWindow.state, 'expired', 'a late old report cannot reopen an expired receipt window');
  assert.throws(() => s.act('acknowledge_skill_collaboration', { requestId: q.id }, s.players[2]), { status: 409 });
  assert.deepEqual(skill(s, q).collaboration.acknowledgements, acknowledgements);
});

