import test from 'node:test';
import assert from 'node:assert/strict';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const at = '2026-11-08T15:00:00.000Z';
function setup(animal = 'cat', options = {}) {
  let next = 0, calls = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `execution-event-${++next}`, randomInt: () => 0,
    joinCodeRandomInt: () => 0, derive: (set, room) => { calls++; return deriveScores(set, room); }, ...options });
  const judge = engine.createSession({ role: 'judge', name: 'Judge#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic exact execution' });
  const players = [];
  const act = (session, type, payload = {}) => engine.action(room.id, session.token,
    { type, revision: engine.roomRevision(room.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` }); players.push(session); act(session, 'join', { seat });
  }
  const saved = engine.serialize(), raw = saved.rooms[room.id]; setStored(raw, 'phase', animal === 'pangolin' ? 'pregame' : 'playing');
  stored(raw).draft.picks = { [stored(raw).players[0].id]: animal };
  if (animal !== 'pangolin') setDeclarations(raw, { uses: [submittedUse({ id: 'execution-use', playerId: stored(raw).players[0].id,
    animalKey: animal, payload: { gameRound: 1, effectiveRound: 2 }, submittedAt: at, submittedPhase: 'during', submittedGameRound: 1 })], reviews: [{ id: 'execution-use', status: 'approved', reviewAuthority: 'system', approvedAt: at, resolvedAt: at, judgeUpdates: [], evidenceRevision: 0 }] });
  stored(raw).facts.entries = [{ id: 'clock', kind: 'game.clock', key: {}, value: { gameRound: 1, phase: 'recruit' },
    scope: { roomId: room.id, roomRound: 1, attemptId: null }, status: 'accepted', authority: 'human', version: 1, history: [], createdAt: at }];
  engine.restore(saved);
  const rawRoom = () => engine.getPrivateRoom(room.id), all = kind => Object.values(stored(rawRoom()).live.obligations)
    .filter(row => ['open', 'completed'].includes(row.state) && row.kind === kind && row.slot.startsWith('execution:'));
  const requestId = animal === 'pangolin' ? all('notify')[0].useId ?? all('notify')[0].instanceId : 'execution-use';
  return { engine, room, judge, players, act, raw: rawRoom, all, requestId, calls: () => calls };
}
const binding = row => ({ key: row.key, digest: row.digest, generation: row.generation });
const owned = (f, row) => f.players.find(session => stored(f.raw()).players.find(player => player.sessionToken === session.token)?.id === row.audience[0]);

test('explicit notify mints exact system delivery receipts once, does not invent any personal acknowledgement or execution', () => {
  const f = setup(), before = f.raw(), count = f.calls();
  assert.equal(f.all('notify').length, 8);
  f.act(f.judge, 'notify_skill', { requestId: f.requestId, operationId: 'real-delivery-operation-0001' });
  assert.equal(f.calls() - count, 1);
  assert.ok(f.all('notify').every(row => row.state === 'completed' && row.receipts.every(receipt => receipt.actorRole === 'system')));
  assert.ok(f.all('acknowledge').every(row => row.receipts.length === 0));
  assert.ok(f.all('confirmExecution').every(row => row.receipts.length === 0));
  assert.deepEqual(stored(f.raw()).receipts.declarationReceipts, stored(before).receipts.declarationReceipts);
  const snapshot = f.engine.serialize();
  f.act(f.judge, 'notify_skill', { requestId: f.requestId, operationId: 'real-delivery-operation-0001' });
  assert.deepEqual(f.engine.serialize(), snapshot); assert.equal(f.calls() - count, 1);
});

test('only the real audience can acknowledge; notification completion cannot forge mechanical execution', () => {
  const f = setup(), first = f.all('acknowledge')[1], session = owned(f, first);
  assert.throws(() => f.act(session, 'acknowledge_skill_collaboration', { requestId: f.requestId, obligationBindings: [binding(first)] }), { status: 409 });
  f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const before = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'acknowledge_skill_collaboration', { requestId: f.requestId, obligationBindings: [binding(first)] }), { status: 403 });
  assert.throws(() => f.act(f.judge, 'acknowledge_skill_collaboration', { requestId: f.requestId }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
  f.act(session, 'acknowledge_skill_collaboration', { requestId: f.requestId, obligationBindings: [binding(first)] });
  assert.equal(stored(f.raw()).live.obligations[first.key].receipts[0].actorId, first.audience[0]);
  assert.equal(stored(f.raw()).live.obligations[first.key].receipts[0].actorRole, 'player');
  assert.ok(f.all('confirmExecution').every(row => row.receipts.length === 0));
});

test('all-informed declaration remains a separate actor event and never impersonates absent player clicks', () => {
  const f = setup(); f.act(f.judge, 'acknowledge_skill', { requestId: f.requestId });
  f.act(f.players[0], 'confirm_skill_notification', { requestId: f.requestId, allPlayersInformed: true });
  const events = stored(f.raw()).receipts.notificationConfirmations;
  assert.equal(events.length, 8); assert.ok(events.every(event => event.kind === 'notificationConfirmation' && event.actor.role === 'player'));
  assert.ok(f.all('acknowledge').every(row => row.receipts.length === 0));
  const before = f.engine.serialize();
  assert.throws(() => f.act(f.players[1], 'confirm_skill_notification', { requestId: f.requestId, allPlayersInformed: true }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('partial execution records only chosen audience, and full instruction proof is generation/scope/range-bound', () => {
  const f = setup(); f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const execution = f.all('confirmExecution')[0];
  f.act(f.judge, 'complete_skill_collaboration', { requestId: f.requestId, playerId: execution.audience[0], obligationBindings: [binding(execution)] });
  const event = stored(f.raw()).receipts.executionConfirmations[0];
  assert.equal(event.kind, 'executionConfirmation'); assert.equal(event.source, 'complete_skill_collaboration');
  assert.deepEqual(event.scope, { roomId: f.room.id, roomRound: 1, attemptId: null, gameUuid: null });
  assert.equal(event.key, execution.key); assert.equal(event.digest, execution.digest); assert.equal(event.generation, execution.generation);
  assert.deepEqual(event.audience, execution.audience); assert.deepEqual(event.playerIds, execution.audience);
  assert.equal(stored(f.raw()).live.obligations[execution.key].receipts.length, 1);
  assert.ok(f.all('confirmExecution').filter(row => row.key !== execution.key).every(row => row.receipts.length === 0));
});

test('old acknowledgement bindings cannot complete a replacement evidence generation after required evidence changes', () => {
  const f = setup(); f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const old = f.all('acknowledge')[0];
  f.act(f.judge, 'require_skill_evidence', { requestId: f.requestId, requireEvidence: true });
  const state = f.engine.serialize();
  assert.throws(() => f.act(owned(f, old), 'acknowledge_skill_collaboration', { requestId: f.requestId, obligationBindings: [binding(old)] }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
  assert.equal(stored(f.raw()).decisions.declarationReviews[0].evidenceRequired, true); assert.equal(stored(f.raw()).decisions.declarationReviews[0].evidenceRevision, 1);
  assert.equal(stored(f.raw()).receipts.declarationReceipts[0]?.executionStatus, undefined);
});

test('reply evidence is resolved by trusted upload service and binds exact current instruction, never arbitrary attachment refs', () => {
  const f = setup('cat', { attachmentResolver(room, actor, request, ids) { return ids.map(id => ({ id, requestId: request.id,
    uploadedBy: { role: actor.role, playerId: stored(room).players.find(player => player.sessionToken === actor.token)?.id } })); } });
  f.act(f.judge, 'require_skill_evidence', { requestId: f.requestId, requireEvidence: true });
  f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const row = f.all('evidence')[1], session = owned(f, row);
  const before = f.engine.serialize();
  assert.throws(() => f.act(session, 'reply_skill', { requestId: f.requestId, attachments: ['proof'] }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  f.act(session, 'reply_skill', { requestId: f.requestId, attachments: ['proof'], obligationBindings: [binding(row)] });
  const receipt = stored(f.raw()).live.obligations[row.key].receipts[0], reply = stored(f.raw()).receipts.declarationReceipts[0].replies[0];
  assert.equal(receipt.evidence.replyId, reply.id); assert.deepEqual(receipt.evidence.attachmentRefs, ['proof']);
  assert.deepEqual(reply.obligationBindings, [{ ...binding(row), useId: row.useId, instanceId: row.instanceId,
    scope: { roomId: f.room.id, roomRound: 1, attemptId: null, gameUuid: null }, audience: row.audience }]);
  assert.equal(reply.actorId, row.audience[0]); assert.equal(reply.playerId, row.audience[0]);
});

test('without attachment service, screenshots fail rather than being trusted, note-only replies do not complete evidence', () => {
  const f = setup(); f.act(f.judge, 'require_skill_evidence', { requestId: f.requestId, requireEvidence: true });
  f.act(f.judge, 'notify_skill', { requestId: f.requestId }); const row = f.all('evidence')[0], session = owned(f, row);
  assert.throws(() => f.act(session, 'reply_skill', { requestId: f.requestId, attachments: ['proof'], obligationBindings: [binding(row)] }), { status: 400 });
  f.act(f.players[0], 'reply_skill', { requestId: f.requestId, note: 'real contextual note' });
  assert.ok(f.all('evidence').every(row => row.receipts.length === 0));
});

test('passive entry obligations accept genuine notification and audience ack by instance root without a fabricated skill record', () => {
  const f = setup('pangolin'); assert.deepEqual(stored(f.raw()).receipts.declarationReceipts, []);
  f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const row = f.all('acknowledge')[0];
  f.act(owned(f, row), 'acknowledge_skill_collaboration', { requestId: f.requestId, obligationBindings: [binding(row)] });
  assert.equal(stored(f.raw()).live.obligations[row.key].receipts.length, 1); assert.deepEqual(stored(f.raw()).receipts.declarationReceipts, []);
});

test('rabbit window changes only after a real clock-fact command; stale window denies receipts and queries stay pure', () => {
  const f = setup('rabbit'); f.act(f.judge, 'notify_skill', { requestId: f.requestId });
  const row = f.all('acknowledge').find(row => row.audience[0] !== stored(f.raw()).players[0].id);
  f.act(f.judge, 'revise_rule_fact', { factId: 'clock', version: 1, key: {}, value: { gameRound: 3, phase: 'recruit' },
    note: 'actual next recruitment observed', operationId: 'clock-window-operation-0001' });
  const state = f.engine.serialize(), calls = f.calls();
  assert.throws(() => f.act(owned(f, row), 'acknowledge_skill_collaboration', { requestId: f.requestId }), { status: 409 });
  f.engine.getRoom(f.room.id); f.engine.serialize(); assert.equal(f.calls(), calls); assert.deepEqual(f.engine.serialize(), state);
});

test('failed return rolls back true delivery receipts and actor events as one transaction', () => {
  let armed = false;
  const f = setup('cat', { publicRoom: room => { if (armed) throw new Error('synthetic-return-failure'); return structuredClone(room); } });
  const before = f.engine.serialize(); armed = true;
  assert.throws(() => f.act(f.judge, 'notify_skill', { requestId: f.requestId }), /synthetic-return-failure/);
  assert.deepEqual(f.engine.serialize(), before);
});
