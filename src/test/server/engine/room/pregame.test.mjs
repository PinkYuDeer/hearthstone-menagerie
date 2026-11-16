import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

const at = '2026-11-08T12:00:00.000Z';
function setup(animal = 'deer', extra = {}) {
  let id = 0, derives = 0;
  const engine = new RoomEngine({}, { now: () => at, id: () => `pregame-event-${++id}`, randomInt: () => 0,
    formalSettlementGuard() {}, derive: (set, input) => { derives++; return deriveScores(set, input); }, ...extra });
  const judge = engine.createSession({ role: 'judge', name: 'GodOwner#1' });
  const room = engine.createRoom(judge.token, { title: 'Synthetic pregame' });
  const players = [];
  const act = (session, type, payload = {}) => engine.action(room.id, session?.token ?? null,
    { type, revision: engine.roomRevision(room.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const session = engine.createSession({ role: 'player', name: `Player${seat}#${seat}` }); players.push(session); act(session, 'join', { seat });
  }
  // A completed synthetic draft is restored through the real immutable boundary;
  // all subsequent declarations use public commands, not injected business state.
  const saved = engine.serialize(), raw = saved.rooms[room.id]; raw.meta.phase = 'pregame';
  const keys = [animal, 'elephant', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog', 'bear'];
  raw.players.forEach((player, index) => { raw.current.records.draft.picks[player.id] = keys[index]; player.number = index + 1; });
  raw.current.records.draft.godAnimalKey = 'turtle'; raw.current.records.draft.godChosenAt = at;
  engine.restore(saved);
  return { engine, judge, room, players, act, derives: () => derives, raw: () => engine.getPrivateRoom(room.id) };
}
const ids = f => f.raw().players.map(player => player.id);

test('legal player declaration is automatically approved exactly once without manual review, facts, or synthetic receipts', () => {
  const f = setup(), before = f.raw(), count = f.derives();
  const dto = f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] }, operationId: 'pregame-deer-operation-0001' });
  const raw = f.raw(), use = declarationUses(raw)[0];
  const review = declarationReview(raw, use);
  assert.equal(review.status, 'approved'); assert.equal(review.reviewAuthority, 'system'); assert.equal(review.approvedAt, at); assert.equal(Object.hasOwn(review, 'autoAccepted'), false); assert.equal(use.payload.targetId, ids(f)[1]);
  assert.equal(review.judgeUpdates[0].kind, 'automatic_acceptance'); assert.equal(review.judgeUpdates[0].recordedBy.role, 'system');
  assert.equal(f.derives() - count, 1); assert.deepEqual(raw.current.records.facts.entries, before.current.records.facts.entries);
  assert.deepEqual(raw.current.records.receipts.notificationConfirmations, before.current.records.receipts.notificationConfirmations);
  assert.deepEqual(raw.current.records.receipts.executionConfirmations, before.current.records.receipts.executionConfirmations);
  assert.equal(Object.hasOwn(use, 'targetIds'), false); assert.equal(Object.hasOwn(use, 'summary'), false);
  f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] }, operationId: 'pregame-deer-operation-0001' });
  assert.equal(f.raw().current.records.decisions.declarationReviews.length, 1); assert.equal(f.derives() - count, 1);
  assert.equal(dto.current.skills[0].id, use.id);
  assert.equal(dto.current.skills[0].autoAccepted, true);
  assert.equal(Object.hasOwn(dto.current.skills[0], 'reviewAuthority'), false);
});

test('pending revision writes its first canonical approval time; later human supplement and withdrawal preserve it', () => {
  let now = at;
  const f = setup('deer', { now: () => now });
  f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  const saved = f.engine.serialize(), pending = saved.rooms[f.room.id].current.records.decisions.declarationReviews[0];
  pending.status = 'pending';
  delete pending.reviewAuthority; delete pending.approvedAt; delete pending.resolvedAt;
  f.engine.restore(saved);
  now = '2026-11-08T12:01:00.000Z';
  const original = declarationUses(f.raw())[0];
  f.act(f.players[0], 'revise_skill', { requestId: original.id, version: original.revision,
    payload: { targetId: ids(f)[2] } });
  const approved = declarationReview(f.raw(), original.id);
  assert.equal(approved.status, 'approved'); assert.equal(approved.reviewAuthority, 'system');
  assert.equal(approved.approvedAt, now); assert.equal(approved.resolvedAt, now);
  assert.equal(approved.judgeUpdates.at(-1).recordedBy.role, 'player');
  assert.equal(approved.judgeUpdates.at(-1).previousStatus, 'pending');
  const firstApprovedAt = now;
  now = '2026-11-08T12:02:00.000Z';
  f.act(f.judge, 'resolve_skill', { requestId: original.id, approved: true,
    payload: { targetId: ids(f)[3] }, note: 'real human supplement' });
  const supplemented = declarationReview(f.raw(), original.id);
  assert.equal(supplemented.reviewAuthority, 'system'); assert.equal(supplemented.approvedAt, firstApprovedAt);
  assert.equal(supplemented.resolvedAt, now);
  assert.equal(supplemented.judgeUpdates.at(-1).recordedBy.role, 'judge');
  assert.equal(supplemented.judgeUpdates.at(-1).source, 'human');
  now = '2026-11-08T12:03:00.000Z';
  f.act(f.players[0], 'withdraw_skill', { requestId: original.id });
  const withdrawn = declarationReview(f.raw(), original.id);
  assert.equal(withdrawn.status, 'rejected'); assert.equal(withdrawn.reviewAuthority, 'system');
  assert.equal(withdrawn.approvedAt, firstApprovedAt);
  assert.equal(withdrawn.judgeUpdates.at(-1).previousState.approvedAt, firstApprovedAt);
  assert.equal(Object.hasOwn(withdrawn, 'autoAccepted'), false);
});

test('public declaration DTO derives only the compatibility automatic flag and never exposes reviewAuthority', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  for (const authority of ['human', 'system']) {
    const saved = f.engine.serialize();
    saved.rooms[f.room.id].current.records.decisions.declarationReviews[0].reviewAuthority = authority;
    f.engine.restore(saved);
    const before = f.engine.serialize();
    for (const viewer of [null, f.players[0].token, f.players[1].token, f.judge.token]) {
      const request = f.engine.getRoom(f.room.id, viewer).current.skills[0];
      if (viewer === f.players[0].token || viewer === f.judge.token)
        assert.equal(request.autoAccepted, authority === 'system');
      assert.equal(Object.hasOwn(request, 'reviewAuthority'), false);
    }
    assert.deepEqual(f.engine.serialize(), before);
  }
});

test('passive requests, forged player/God ownership and browser resolve capabilities are rejected atomically', () => {
  const f = setup(), helper = f.engine.createSession({ role: 'judge', name: 'Helper#2' }); f.act(helper, 'join_judge');
  const outsider = f.engine.createSession({ role: 'judge', name: 'Outside#3' });
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.players[1], 'request_skill', { payload: {} }), { status: 409 });
  assert.throws(() => f.act(f.players[0], 'request_skill', { playerId: ids(f)[1], payload: { targetId: ids(f)[2] } }), { status: 400 });
  assert.throws(() => f.act(helper, 'request_god_skill', { payload: {} }), { status: 403 });
  assert.throws(() => f.act(outsider, 'resolve_skill', { requestId: 'missing', approved: true }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), state);
});

test('God owner submits only chosen ability; prebinding declaration remains original until facts later bind it', () => {
  const f = setup(), state = f.engine.serialize();
  state.rooms[f.room.id].current.records.draft.godAnimalKey = 'mouse'; f.engine.restore(state);
  f.act(f.judge, 'request_god_skill', { payload: { targetId: ids(f)[2] } });
  const use = declarationUses(f.raw())[0]; assert.equal(use.actorType, 'god'); assert.equal(use.ownerId, f.raw().roster.god.id);
  assert.equal(use.playerId, null); assert.equal(use.beforeBinding, true); assert.equal(declarationReview(f.raw(), use).status, 'approved');
  assert.equal(f.raw().current.god.boundPlayerId, null); assert.deepEqual(f.raw().current.records.facts.entries ?? [], []);
});

test('copy approval grants an independent active use; withdrawing copy retires its dependent records but never synthesizes a passive', () => {
  const f = setup('parrot'), state = f.engine.serialize();
  state.rooms[f.room.id].current.records.draft.picks[ids(f)[1]] = 'deer'; f.engine.restore(state);
  f.act(f.players[0], 'request_skill', { payload: { mode: 'copy', targetId: ids(f)[1] } });
  const copy = declarationUses(f.raw())[0]; assert.equal(copy.kind, 'copy'); assert.equal(declarationReview(f.raw(), copy).status, 'approved');
  f.act(f.players[0], 'request_skill', { payload: { mode: 'use', copiedAnimalKey: 'deer', targetId: ids(f)[2] } });
  const dependent = declarationUses(f.raw())[1]; assert.equal(dependent.sourceUseId, copy.id);
  f.act(f.players[0], 'withdraw_skill', { requestId: copy.id });
  const uses = declarationUses(f.raw());
  assert.ok(uses.every(use => declarationReview(f.raw(), use).status === 'rejected' && use.withdrawal.active));
  assert.equal(uses[1].withdrawal.causeUseId, copy.id); assert.equal(uses[1].withdrawal.reason, 'copy_withdrawn');
  assert.equal(uses.length, 2);
});

test('owner revisions revalidate exact schema and counts, append original audit, reject stale revision without state changes', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  const original = declarationUses(f.raw())[0];
  f.act(f.players[0], 'revise_skill', { requestId: original.id, version: 0, payload: { targetId: ids(f)[2] } });
  const changed = declarationUses(f.raw())[0]; assert.equal(changed.revision, 1); assert.equal(changed.payload.targetId, ids(f)[2]);
  assert.deepEqual(declarationReview(f.raw(), changed).judgeUpdates.at(-1).previousPayload, original.payload);
  const before = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'revise_skill', { requestId: original.id, version: 0, payload: { targetId: ids(f)[3] } }), { status: 409 });
  assert.throws(() => f.act(f.players[1], 'withdraw_skill', { requestId: original.id }), { status: 403 });
  assert.deepEqual(f.engine.serialize(), before);
});

test('a real room judge may supplement declarations without becoming a mandatory approval gate', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  const use = declarationUses(f.raw())[0];
  f.act(f.judge, 'resolve_skill', { requestId: use.id, approved: true, payload: { targetId: ids(f)[2] }, note: 'manual supplement' });
  const after = declarationUses(f.raw())[0]; const review = declarationReview(f.raw(), after); assert.equal(review.status, 'approved'); assert.equal(after.payload.targetId, ids(f)[2]);
  assert.equal(review.judgeUpdates.at(-1).recordedBy.role, 'judge'); assert.equal(review.judgeUpdates.at(-1).source, 'human');
  assert.deepEqual(review.judgeUpdates.at(-1).previousPayload, use.payload);
});

test('manual resolve changes advance both declaration versions; stale client edits are rejected atomically and current edits remain valid', () => {
  const f = setup(); f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  const original = declarationUses(f.raw())[0], originalReview = declarationReview(f.raw(), original);
  f.act(f.judge, 'resolve_skill', { requestId: original.id, approved: true, payload: { targetId: ids(f)[2] }, note: 'measured correction' });
  const corrected = declarationUses(f.raw())[0];
  assert.equal(corrected.revision, original.revision + 1);
  assert.equal(declarationReview(f.raw(), corrected).evidenceRevision, originalReview.evidenceRevision + 1);
  assert.deepEqual(declarationReview(f.raw(), corrected).judgeUpdates.at(-1).previousPayload, original.payload);
  const state = f.engine.serialize();
  assert.throws(() => f.act(f.players[0], 'revise_skill', { requestId: original.id, version: original.revision,
    payload: { targetId: ids(f)[3] } }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), state);
  f.act(f.players[0], 'revise_skill', { requestId: original.id, version: corrected.revision, payload: { targetId: ids(f)[3] } });
  assert.equal(declarationUses(f.raw())[0].revision, corrected.revision + 1);
  assert.equal(declarationUses(f.raw())[0].payload.targetId, ids(f)[3]);
});

test('unchanged resolve and automatic acceptance do not advance declaration versions, irrespective of payload property order', () => {
  const f = setup('viper'); f.act(f.players[0], 'request_skill', { payload: { gameRound: 6, targetRank: 2 } });
  const original = declarationUses(f.raw())[0], originalReview = declarationReview(f.raw(), original);
  f.act(f.judge, 'resolve_skill', { requestId: original.id, approved: true, payload: { targetRank: 2, gameRound: 6 } });
  const unchanged = declarationUses(f.raw())[0];
  assert.equal(unchanged.revision, original.revision); assert.equal(declarationReview(f.raw(), unchanged).evidenceRevision, originalReview.evidenceRevision);
  assert.deepEqual(declarationReview(f.raw(), unchanged).judgeUpdates.slice(0, originalReview.judgeUpdates.length), originalReview.judgeUpdates);
  const saved = f.engine.serialize(), pending = saved.rooms[f.room.id].current.records.decisions.declarationReviews[0]; pending.status = 'pending';
  f.engine.restore(saved);
  assert.equal(f.engine.acceptFormalDeclarations(f.room.id).actions.length, 1);
  const accepted = declarationUses(f.raw())[0];
  assert.equal(accepted.revision, original.revision);
  const acceptedReview = declarationReview(f.raw(), accepted);
  assert.equal(acceptedReview.evidenceRevision, originalReview.evidenceRevision);
  assert.equal(acceptedReview.status, 'approved'); assert.equal(acceptedReview.reviewAuthority, 'system'); assert.equal(acceptedReview.approvedAt, at);
});

test('start_game validates exact missing declarations and audits actual non-use without creating any obligation receipt', () => {
  const f = setup(), before = f.engine.serialize();
  assert.throws(() => f.act(f.judge, 'start_game', { skipPregamePlayerIds: [] }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before);
  const count = f.derives(), dto = f.act(f.judge, 'start_game', { skipPregamePlayerIds: [ids(f)[0]] });
  assert.equal(dto.phase, 'playing'); assert.equal(f.derives() - count, 2);
  assert.deepEqual(f.raw().current.records.decisions.declarationReviews, []);
  const audits = Object.values(f.raw().current.records.decisions.declarationWaivers); assert.equal(audits.length, 1);
  assert.deepEqual(audits[0].playerIds, [ids(f)[0]]);
  assert.ok(Object.values(f.raw().current.obligations).every(row => row.receipts.length === 0));
});

test('declaration skips never waive real notification acknowledgement obligations or fabricate passive requests', () => {
  const f = setup('pangolin'), before = f.engine.serialize();
  const acknowledgement = Object.values(f.raw().current.obligations).filter(row => row.kind === 'acknowledge'
    && row.blocks.includes('pregame->playing') && row.state === 'open');
  assert.ok(acknowledgement.length > 0, 'the real passive rule generated pregame recipient work');
  assert.throws(() => f.act(f.judge, 'start_game', { skipPregamePlayerIds: [] }), { status: 409 });
  assert.deepEqual(f.engine.serialize(), before); assert.deepEqual(f.raw().current.records.decisions.declarationReviews, []);
});

test('pending input can be revalidated by private server method without a human approval prerequisite', () => {
  const f = setup();
  f.act(f.players[0], 'request_skill', { payload: { targetId: ids(f)[1] } });
  const saved = f.engine.serialize();
  saved.rooms[f.room.id].current.records.decisions.declarationReviews[0].status = 'pending';
  f.engine.restore(saved);
  const result = f.engine.acceptFormalDeclarations(f.room.id);
  assert.equal(result.actions.length, 1); assert.deepEqual(result.waiting, []);
  assert.equal(declarationReview(f.raw(), declarationUses(f.raw())[0]).status, 'approved');
  assert.equal(declarationReview(f.raw(), declarationUses(f.raw())[0]).reviewAuthority, 'system');
  assert.equal(declarationReview(f.raw(), declarationUses(f.raw())[0]).approvedAt, at);
});

test('automatic pregame advance is bounded and requires private exact real readiness before waiver', () => {
  const f = setup();
  const waiting = f.engine.advanceFormalRoom(f.room.id);
  assert.equal(waiting.advanced, false); assert.equal(waiting.waiting.code, 'pregame_confirmation');
  const result = f.engine.advanceFormalRoom(f.room.id, { pregameReadyPlayerIds: [ids(f)[0]] });
  assert.equal(result.room.phase, 'playing'); assert.equal(result.advanced, true);
  assert.ok(result.actions.includes('start_game')); assert.equal(result.waiting.code, 'game_facts');
  const before = f.engine.serialize(), count = f.derives();
  f.engine.getRoom(f.room.id); f.engine.getPrivateRoom(f.room.id); f.engine.serialize();
  assert.equal(f.derives(), count); assert.deepEqual(f.engine.serialize(), before);
});

test('empty-schema declaration: only the empty payload is accepted; activate and extra fields are rejected atomically', () => {
  const f = setup('goshawk');
  for (const payload of [{ activate: true }, { activate: false }, { activate: 'true' }, { extra: 1 }]) {
    const before = f.engine.serialize(), count = f.derives();
    assert.throws(() => f.act(f.players[0], 'request_skill', { payload }), { status: 400 });
    assert.deepEqual(f.engine.serialize(), before); assert.equal(f.derives(), count);
  }
  f.act(f.players[0], 'request_skill', { payload: {} });
  assert.equal(declarationReview(f.raw(), declarationUses(f.raw())[0]).status, 'approved');
  assert.deepEqual(declarationUses(f.raw())[0].payload, {});
  const deer = setup('deer'), before = deer.engine.serialize();
  assert.throws(() => deer.act(deer.players[0], 'request_skill', { payload: { activate: true, targetId: ids(deer)[1] } }), { status: 400 });
  assert.deepEqual(deer.engine.serialize(), before);
});

test('koi activation records one server lock and publishes the same roll without storing a dice copy in skills', () => {
  const f = setup('koi'), saved = f.engine.serialize(); saved.rooms[f.room.id].meta.phase = 'postgame'; f.engine.restore(saved);
  const operationId = 'pregame-koi-operation-0001';
  f.act(f.players[0], 'request_skill', { payload: {}, operationId });
  const raw = f.raw(), own = f.engine.getRoom(f.room.id, f.players[0].token), anonymous = f.engine.getRoom(f.room.id);
  const roll = raw.current.records.declarations.diceRolls[0];
  assert.equal(roll.useId, declarationUses(raw)[0].id); assert.equal(roll.id, operationId);
  assert.deepEqual(roll.dice, [1, 1]);
  assert.equal(raw.current.records.receipts.declarationReceipts.find(row => row.id === declarationUses(raw)[0].id).operationId, operationId);
  assert.equal(declarationUses(raw)[0].koiRoll, undefined); assert.equal(declarationUses(raw)[0].payload.dice, undefined);
  assert.deepEqual(own.current.skills[0].koiRoll.dice, roll.dice);
  assert.deepEqual(anonymous.current.skills[0].koiRoll, own.current.skills[0].koiRoll);
});
