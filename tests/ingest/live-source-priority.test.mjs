import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoomAggregator } from '../../services/ingest/room-aggregator.mjs';

const context = () => ({ roomId: 'room', roomRound: 1, gameUuid: 'game', revision: 1,
  players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, gamePlayerId: i + 1, accountId: `a${i + 1}` })) });
const fact = (value, kind = 'player.health_observed', patch = {}) => ({ kind, subjectPlayerId: 1, gameRound: 4,
  value, seq: 1, visibility: 'public', quality: 'observed', completeness: true,
  evidenceRefs: [{ eventId: `observation:${value}`, seq: 1 }], ...patch });
const source = (id, claims, { spectator = false, target = 1, account = id } = {}) => ({ sourceId: `s${id}`, accountId: `a${account}`,
  summary: { captureId: `s${id}`, throughSeq: Math.max(1, ...claims.map(claim => claim.seq)), claims,
    context: { gameUuid: 'game', gameType: 'friendly', localRole: spectator ? 'spectator' : 'player',
      localPlayerId: spectator ? null : id, perspectiveOwner: spectator ? target : id } } });

test('own live facts win over several differing spectator views while all alternatives remain auditable', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, [fact(25)]));
  room.updateSource(source(2, [fact(28)], { spectator: true }));
  room.updateSource(source(3, [fact(29)], { spectator: true }));
  const selected = room.claims()[0];
  assert.equal(selected.value, 25); assert.equal(selected.priority, 3); assert.equal(selected.conflict, false);
  assert.equal(selected.alternatives.length, 3);
  const sealed = room.seal({ sealId: 'own-live', gameRound: 4 });
  assert.deepEqual(sealed.events.map(row => [row.type, row.value]), [['fact', 25]]);
  assert.equal(room.verify(), true);
});

test('an own value replaces an earlier spectator live value without requiring manual review', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact(28)], { spectator: true }));
  assert.equal(room.seal({ sealId: 'first-spectator', gameRound: 4 }).events[0].value, 28);
  room.updateSource(source(1, [fact(25)]));
  assert.deepEqual(room.seal({ sealId: 'own-arrives', gameRound: 4 }).events.map(row => [row.type, row.value]), [['fact', 25]]);
  assert.equal(room.seal({ sealId: 'idle', gameRound: 4 }).events.length, 0);
});

for (const [kind, observed, own] of [
  ['player.hero', 'SPECTATOR_HERO', 'OWN_HERO'],
  ['battle.pair', 2, 3],
  ['identity.fullBattleTag', 'Observed#1234', 'Own#5678'],
  ['player.trinket_lesser', 'OLD_TRINKET', 'OWN_TRINKET'],
]) test(`the own ${kind} replaces an already sealed spectator display after persistent recovery`, () => {
  let room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact(observed, kind)], { spectator: true }));
  const first = room.seal({ sealId: 'spectator-first', gameRound: 4 });
  const state = first.state;
  assert.equal(state.applied.length, 1);
  assert.equal(Object.hasOwn(state.applied[0][1], 'priority'), false, 'legacy applied facts need no priority metadata');
  room = createRoomAggregator({ context: context(), state });
  room.updateSource(source(1, [fact(own, kind)]));
  const current = room.claims()[0];
  assert.equal(current.priority, 3); assert.equal(current.conflict, false);
  const updated = room.seal({ sealId: 'own-after-recovery', gameRound: 4 });
  assert.deepEqual(updated.events.map(row => [row.type, row.value]), [['fact', current.value]]);
  assert.notDeepEqual(updated.events[0].value, first.events[0].value);
  assert.equal(room.status().reviews.length, 0);
  assert.equal(room.seal({ sealId: 'own-idle', gameRound: 4 }).events.length, 0);
});

for (const [kind, left, right] of [['player.hero', 'HERO_LEFT', 'HERO_RIGHT'], ['battle.pair', 2, 3]]) {
  test(`equal-level ${kind} conflicts remain under review after a spectator value was sealed`, () => {
    const room = createRoomAggregator({ context: context() });
    room.updateSource(source(2, [fact(left, kind)], { spectator: true }));
    const before = room.seal({ sealId: 'first-display', gameRound: 4 }).events[0].value;
    room.updateSource(source(3, [fact(right, kind)], { spectator: true }));
    const reviewed = room.seal({ sealId: 'peer-conflict', gameRound: 4 });
    assert(reviewed.events.length > 0 && reviewed.events.every(row => row.type === 'review'));
    assert.deepEqual(reviewed.state.applied[0][1].value, before);
  });
}

test('own display priority never replaces a manual correction, including after recovery', () => {
  const initial = context(), room = createRoomAggregator({ context: initial });
  room.updateSource(source(2, [fact('SPECTATOR_HERO', 'player.hero')], { spectator: true }));
  const key = room.claims()[0].key;
  room.updateContext({ ...initial, revision: 2, manualCorrections: { [key]: 'MANUAL_HERO' } });
  const state = room.seal({ sealId: 'manual-display', gameRound: 4 }).state;
  const recovered = createRoomAggregator({ context: initial, state });
  recovered.updateSource(source(1, [fact('OWN_HERO', 'player.hero')]));
  assert.equal(recovered.seal({ sealId: 'own-cannot-overwrite', gameRound: 4 }).events.length, 0);
  assert.equal(recovered.snapshot().applied[0][1].value, 'MANUAL_HERO');
});

test('equal-level spectator disagreement remains under review and the own view resolves it', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact(28)], { spectator: true }));
  room.updateSource(source(3, [fact(29)], { spectator: true }));
  assert.equal(room.claims()[0].conflict, true);
  assert(room.seal({ sealId: 'spectator-conflict', gameRound: 4 }).events.every(row => row.type === 'review'));
  room.updateSource(source(1, [fact(25)]));
  assert.equal(room.claims()[0].conflict, false);
  assert.deepEqual(room.seal({ sealId: 'own-resolves', gameRound: 4 }).events.map(row => [row.type, row.value]), [['fact', 25]]);
  assert.equal(room.status().reviews.length, 0);
});

test('without own facts the targeted spectator leads and other public sources supplement uncaptured fields', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact(28)], { spectator: true }));
  room.updateSource(source(3, [fact(30), fact(4, 'player.tavern_tier')]));
  const health = room.claims().find(row => row.kind === 'player.health_observed');
  assert.equal(health.value, 28); assert.equal(health.priority, 2); assert.equal(health.conflict, false);
  assert.equal(room.claims().find(row => row.kind === 'player.tavern_tier').value, 4);
});

test('settlement facts still retain disagreements across priorities', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(1, [fact(25, 'player.health_end')]));
  room.updateSource(source(2, [fact(28, 'player.health_end')], { spectator: true }));
  assert.equal(room.claims()[0].conflict, true);
  assert(room.seal({ sealId: 'terminal-conflict', gameRound: 4 }).events.every(row => row.type === 'review'));
});

const board = reverse => ({ boundary: 'round_start', players: Array.from({ length: 8 }, (_, i) => ({
  playerId: i + 1, placement: reverse ? 8 - i : i + 1, health: 30,
})) });
for (const [kind, before, after] of [['player.leaderboard_place', 2, 3],
  ['leaderboard.snapshot', board(false), board(true)]]) {
  test(`rule boundary ${kind} disagreements keep review authority across source priorities`, () => {
    const room = createRoomAggregator({ context: context() });
    room.updateSource(source(2, [fact(before, kind)], { spectator: true }));
    const previous = room.seal({ sealId: 'observed-rule-board', gameRound: 4 }).events[0].value;
    room.updateSource(source(1, [fact(after, kind)]));
    assert.equal(room.claims()[0].conflict, true);
    const sealed = room.seal({ sealId: 'conflicting-own-rule-board', gameRound: 4 });
    assert(sealed.events.length > 0 && sealed.events.every(row => row.type === 'review'));
    assert.deepEqual(sealed.state.applied[0][1].value, previous);
  });

  test(`a unanimous ${kind} correction still publishes the updated rule boundary`, () => {
    const room = createRoomAggregator({ context: context() });
    room.updateSource(source(1, [fact(before, kind)]));
    const previous = room.seal({ sealId: 'old-rule-board', gameRound: 4 }).events[0].value;
    room.updateSource(source(1, [fact(after, kind, { seq: 2 })]));
    const sealed = room.seal({ sealId: 'updated-rule-board', gameRound: 4 });
    assert.equal(sealed.events.length, 1); assert.equal(sealed.events[0].type, 'fact');
    assert.notDeepEqual(sealed.events[0].value, previous);
  });
}

test('the current display leaderboard still yields to the own companion', () => {
  const room = createRoomAggregator({ context: context() });
  room.updateSource(source(2, [fact(2, 'player.leaderboard_current')], { spectator: true }));
  room.seal({ sealId: 'current-display-first', gameRound: 4 });
  room.updateSource(source(1, [fact(3, 'player.leaderboard_current')]));
  assert.equal(room.claims()[0].conflict, false);
  assert.deepEqual(room.seal({ sealId: 'own-current-display', gameRound: 4 }).events.map(row => [row.type, row.value]), [['fact', 3]]);
});

test('spectator targets never gain private selection or affordability authority, even under the target account', () => {
  const room = createRoomAggregator({ context: context() });
  const privateFacts = ['animal.selection', 'animal.affordability'].map(kind => fact(['secret'], kind,
    { visibility: 'owner_private', ownerPlayerId: 1 }));
  room.updateSource(source(2, privateFacts, { spectator: true, account: 1 }));
  assert.deepEqual(room.claims(), []);
  room.updateSource(source(1, privateFacts));
  assert.equal(room.claims().length, 2);
  assert.equal(room.seal({ sealId: 'private-not-public', gameRound: 4 }).events.length, 0);
});
