import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine, animalRefreshAvailability, ANIMAL_REFRESH_REVEAL_MS } from '../../lib/tournament.mjs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

function fixture({ enabled = true, randomInt = () => 0, refreshCoinBalance = null } = {}) {
  const engine = new TournamentEngine({}, { refreshAnimalEnabled: enabled, randomInt, refreshCoinBalance });
  const judge = engine.createSession({ name: '刷新裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `刷新选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '首局动物刷新' }).id;
  const room = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, revision: room().revision, ...payload });
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => action(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected requests leave the room unchanged');
  };
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  action(judge, 'draw');
  const ids = room().players.map(player => player.id);
  const open = () => { room().current.animalRefreshOpensAt = new Date(Date.now() - 1).toISOString(); };
  const finishRefresh = (index = 0) => {
    for (const receipt of room().current.animalRefreshes ?? []) if (receipt.playerId === ids[index]) {
      receipt.createdAt = new Date(Date.now() - ANIMAL_REFRESH_REVEAL_MS - 1).toISOString();
    }
  };
  const refresh = (index = 0, operationId = `refresh-operation-${index}-first`) => action(actors[index], 'refresh_animal', { operationId, expectedRoleId: room().current.picks[ids[index]] });
  const retain = index => action(actors[index], 'confirm_draw_animal', { expectedRoleId: room().current.picks[ids[index]] });
  return { engine, judge, actors, ids, id, action, reject, open, finishRefresh, refresh, retain, get room() { return room(); } };
}

test('refreshing and retaining wait until the shared reveal deadline, then all eight must retain before pregame', () => {
  const g = fixture(), roleId = g.room.current.picks[g.ids[0]];
  assert.equal(Date.parse(g.room.current.animalRefreshOpensAt) - Date.parse(g.room.current.drawStartedAt), 7200);
  g.reject(g.actors[0], 'refresh_animal', { operationId: 'before-reveal-operation', expectedRoleId: roleId });
  g.reject(g.actors[0], 'confirm_draw_animal', { expectedRoleId: roleId });
  g.open();
  g.reject(g.judge, 'advance');
  for (let index = 0; index < 7; index++) g.retain(index);
  g.reject(g.judge, 'advance');
  g.retain(7);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).available, false);
});

test('a player can repeatedly cancel manual readiness, blocking advance and reopening their remaining refreshes', () => {
  const g = fixture();g.open();
  for (let index = 0; index < 8; index++) g.retain(index);
  const roleId = g.room.current.picks[g.ids[0]], numbers = g.room.players.map(player => player.number);
  const cancel = () => g.action(g.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: roleId });
  for (let index = 0; index < 2; index++) {
    cancel();cancel();
    assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]], undefined);
    assert.equal(animalRefreshAvailability(g.room, g.ids[0]).available, true);
    g.reject(g.judge, 'advance');
    g.retain(0);
    assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].confirmedBy, 'player');
  }
  cancel();g.refresh();
  assert.equal(g.room.current.animalRefreshes.length, 1);
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 4);
  assert.deepEqual(g.room.players.map(player => player.number), numbers);
  g.finishRefresh();g.retain(0);g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
});

test('canceling readiness preserves ownership, expected-animal, revision, phase and reveal checks', () => {
  const g = fixture(), roleId = g.room.current.picks[g.ids[0]], cancel = { ready: false, expectedRoleId: roleId };
  g.reject(g.actors[0], 'confirm_draw_animal', cancel);
  g.open();g.retain(0);
  g.reject(g.actors[1], 'confirm_draw_animal', { ...cancel, playerId: g.ids[0] }, 403);
  g.reject(g.judge, 'confirm_draw_animal', { ...cancel, playerId: g.ids[0] }, 403);
  g.reject(g.actors[0], 'confirm_draw_animal', { ...cancel, expectedRoleId: roleId + 1 });
  g.reject(g.actors[0], 'confirm_draw_animal', { ...cancel, revision: g.room.revision - 1 });
  g.engine.expirePlayer(g.id, g.ids[0], g.actors[0].token);
  g.reject(g.judge, 'confirm_draw_animal', { ...cancel, playerId: g.ids[0] }, 403);
  g.action(g.actors[0], 'rejoin');g.action(g.actors[0], 'confirm_draw_animal', cancel);
  g.refresh();
  g.reject(g.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: g.room.current.picks[g.ids[0]] });
  g.finishRefresh();
  for (let index = 0; index < 8; index++) g.retain(index);
  g.action(g.judge, 'advance');
  g.reject(g.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: g.room.current.picks[g.ids[0]] });
  const later = fixture();later.open();later.room.roundNumber = 2;
  later.reject(later.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: later.room.current.picks[later.ids[0]] });
});

test('automatic readiness cannot be canceled after a later credit or after using all five refreshes', () => {
  let balance = 0;
  const noCoins = fixture({ refreshCoinBalance: () => balance });noCoins.open();balance = 5;
  noCoins.reject(noCoins.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: noCoins.room.current.picks[noCoins.ids[0]] });
  assert.equal(noCoins.room.current.animalDrawConfirmed[noCoins.ids[0]].automaticReason, 'no_coins');
  const exhausted = fixture();exhausted.open();
  for (let index = 0; index < 5; index++) {
    exhausted.refresh(0, `cancel-after-refresh-${index}`);exhausted.finishRefresh();
  }
  exhausted.reject(exhausted.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: exhausted.room.current.picks[exhausted.ids[0]] });
  assert.equal(exhausted.room.current.animalDrawConfirmed[exhausted.ids[0]].automaticReason, 'refresh_limit');
  assert.equal(animalRefreshAvailability(exhausted.room, exhausted.ids[0]).available, false);
});

test('a manual ready player cannot reopen refresh when another room has exhausted their coins', () => {
  let balance = 3;
  const g = fixture({ refreshCoinBalance: () => balance });g.open();g.retain(0);balance = 0;
  g.reject(g.actors[0], 'confirm_draw_animal', { ready: false, expectedRoleId: g.room.current.picks[g.ids[0]] });
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).confirmed, true);
});

test('each player gets five refreshes with different successive animals and one-coin receipts', () => {
  const g = fixture();g.open();
  const numbers = g.room.players.map(player => player.number);
  for (let index = 0; index < 5; index++) {
    const previous = g.room.current.picks[g.ids[0]];
    g.refresh(0, `refresh-operation-0-${index}`);
    assert.notEqual(g.room.current.picks[g.ids[0]], previous);
    assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 4 - index);
    assert.equal(animalRefreshAvailability(g.room, g.ids[1]).remaining, 5);
    if (index < 4) assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]], undefined);
    g.finishRefresh();
  }
  assert.deepEqual(g.room.players.map(player => player.number), numbers);
  assert.deepEqual(g.room.current.animalRefreshes.map(receipt => receipt.cost), [1, 1, 1, 1, 1]);
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 0);
  g.reject(g.actors[0], 'refresh_animal', { operationId: 'refresh-operation-0-sixth', expectedRoleId: g.room.current.picks[g.ids[0]] });
  g.retain(0);
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).confirmed, true);
  g.retain(1);
  g.reject(g.actors[1], 'refresh_animal', { operationId: 'refresh-after-retention', expectedRoleId: g.room.current.picks[g.ids[1]] });
  g.reject(g.judge, 'draw');
});

test('each refresh blocks another refresh and retention for 2800ms without freezing availability', () => {
  const g = fixture();g.open();g.refresh();
  const first = g.room.current.animalRefreshes[0];
  const availability = animalRefreshAvailability(g.room, g.ids[0]);
  assert.equal(ANIMAL_REFRESH_REVEAL_MS, 2800);
  assert.equal(Date.parse(availability.opensAt), Date.parse(first.createdAt) + 2800);
  assert.equal(availability.available, true, 'eligibility survives the animation so a client timer can unlock');
  const next = { operationId: 'refresh-operation-0-second', expectedRoleId: g.room.current.picks[g.ids[0]] };
  g.reject(g.actors[0], 'refresh_animal', next);
  g.reject(g.actors[0], 'confirm_draw_animal', { expectedRoleId: next.expectedRoleId });
  g.retain(1);
  g.refresh(2);
  assert.equal(g.room.current.animalRefreshes.length, 2, 'another player has an independent reveal window');
  g.finishRefresh();
  assert.ok(Date.parse(animalRefreshAvailability(g.room, g.ids[0]).opensAt) <= Date.now());
  g.action(g.actors[0], 'refresh_animal', next);
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 3);
  for (let index = 2; index < 5; index++) {
    g.finishRefresh();g.refresh(0, `animation-refresh-${index}`);
  }
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 0);
  g.reject(g.actors[0], 'confirm_draw_animal', { expectedRoleId: g.room.current.picks[g.ids[0]] });
  g.engine.expirePlayer(g.id, g.ids[0], g.actors[0].token);
  const confirmation = { playerId: g.ids[0], expectedRoleId: g.room.current.picks[g.ids[0]] };
  g.reject(g.judge, 'confirm_draw_animal', confirmation);
  g.reject(g.judge, 'advance');
  g.finishRefresh();
  g.action(g.judge, 'confirm_draw_animal', confirmation);
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].confirmedBy, 'automatic');
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].automaticReason, 'refresh_limit');
});

test('zero-coin players are automatically ready while the initial animation still gates pregame', () => {
  const g = fixture({ refreshCoinBalance: () => 0 });
  assert.equal(Object.keys(g.room.current.animalDrawConfirmed).length, 8);
  for (const id of g.ids) {
    assert.equal(g.room.current.animalDrawConfirmed[id].automaticReason, 'no_coins');
    assert.equal(animalRefreshAvailability(g.room, id).confirmed, true);
  }
  const before = g.engine.serialize();
  g.engine.getRoom(g.id);
  animalRefreshAvailability(g.room, g.ids[0]);
  assert.deepEqual(g.engine.serialize(), before, 'room and availability reads do not mutate readiness');
  g.reject(g.judge, 'advance');
  const free = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).find(role => !Object.values(g.room.current.picks).includes(role));
  g.action(g.judge, 'choose_god_role', { roleId: free });
  g.open();
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
  assert.equal(g.room.current.god.borrowedRoleId, free, 'automatic player readiness preserves God preselection');
});

test('spending the last coin finalizes readiness without skipping the refresh reveal or reopening after a credit', () => {
  let balance = 1;
  const g = fixture({ refreshCoinBalance: player => player.name === '刷新选手1' ? balance : 0 });
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]], undefined);
  g.open();g.refresh();
  balance = 0;
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 4);
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].automaticReason, 'no_coins');
  g.reject(g.judge, 'advance');
  balance = 5;
  g.finishRefresh();
  g.reject(g.actors[0], 'refresh_animal', { operationId: 'credit-cannot-reopen-ready', expectedRoleId: g.room.current.picks[g.ids[0]] });
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
});

test('the fifth refresh automatically finalizes readiness and still waits for its full animation', () => {
  const g = fixture();g.open();
  for (let index = 1; index < 8; index++) g.retain(index);
  for (let index = 0; index < 4; index++) {
    g.refresh(0, `before-last-refresh-${index}`);g.finishRefresh();
  }
  g.refresh(0, 'last-allowed-refresh-operation');
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].automaticReason, 'refresh_limit');
  g.reject(g.judge, 'advance');
  g.finishRefresh();
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
});

test('operation retries replay the original refresh during its reveal despite a stale revision and never draw or count twice', () => {
  let calls = 0;
  const g = fixture({ randomInt: () => { calls++; return 0; } });g.open();
  const payload = { operationId: 'idempotent-refresh-operation', expectedRoleId: g.room.current.picks[g.ids[0]], revision: g.room.revision };
  g.action(g.actors[0], 'refresh_animal', payload);
  g.retain(1);
  const before = g.engine.serialize(), callsBefore = calls;
  const replay = g.action(g.actors[0], 'refresh_animal', payload);
  assert.deepEqual(g.engine.serialize(), before);
  assert.equal(calls, callsBefore);
  assert.equal(replay.revision, g.room.revision);
  assert.equal(g.room.current.animalRefreshes.length, 1);
  g.reject(g.actors[0], 'refresh_animal', { ...payload, expectedRoleId: g.room.current.picks[g.ids[0]] });
  g.reject(g.actors[1], 'refresh_animal', { ...payload, expectedRoleId: g.room.current.picks[g.ids[1]] });
  const restored = new TournamentEngine(g.engine.serialize(), { refreshAnimalEnabled: true, randomInt: () => { throw new Error('retry must not reroll'); } });
  restored.action(g.id, g.actors[0].token, { ...payload, type: 'refresh_animal' });
  assert.equal(restored.getPrivateRoom(g.id).current.animalRefreshes.length, 1);
});

test('stale identity, revision, operation and another player cannot mutate a refresh', () => {
  const g = fixture();g.open();
  const roleId = g.room.current.picks[g.ids[0]];
  for (const payload of [
    { expectedRoleId: roleId + 1, operationId: 'stale-animal-operation' },
    { expectedRoleId: String(roleId), operationId: 'string-animal-operation' },
    { expectedRoleId: roleId, operationId: 'too-short' },
    { expectedRoleId: roleId, operationId: 'stale-revision-operation', revision: g.room.revision - 1 },
  ]) g.reject(g.actors[0], 'refresh_animal', payload, payload.operationId === 'too-short' ? 400 : 409);
  g.reject(g.actors[0], 'refresh_animal', { playerId: g.ids[1], expectedRoleId: roleId, operationId: 'another-player-operation' }, 403);
  g.reject(g.judge, 'refresh_animal', { expectedRoleId: roleId, operationId: 'judge-refresh-operation' }, 403);
  g.reject(g.actors[0], 'confirm_draw_animal', { playerId: g.ids[1], expectedRoleId: g.room.current.picks[g.ids[1]] }, 403);
  g.reject(g.actors[0], 'confirm_draw_animal', { expectedRoleId: roleId + 1 });
});

test('refresh pool excludes current picks, bans, lion and monkey while keeping every other free animal eligible', () => {
  const observed = new Set();
  for (let choice = 0; choice < ANIMAL_ROLE_COUNT; choice++) {
    const g = fixture();g.open();
    g.room.current.bans = { [g.ids[0]]: [18, 19] };
    const excluded = new Set([1, 14, 18, 19, ...Object.values(g.room.current.picks)]);
    const candidates = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !excluded.has(role));
    g.engine.randomInt = max => choice % max;
    g.refresh();
    const selected = g.room.current.picks[g.ids[0]];
    assert.ok(candidates.includes(selected));observed.add(selected);
    assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
    assert.equal(Object.keys(g.room.current.animalDrawConfirmed).length, 0, 'a refresh does not implicitly retain');
    if (choice === ANIMAL_ROLE_COUNT - 1) assert.deepEqual([...observed].sort((a, b) => a - b), candidates);
  }
});

test('God may choose during draw and a refresh into that animal clears the choice for reselection', () => {
  const g = fixture();g.open();
  const free = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => ![1, 14, ...Object.values(g.room.current.picks)].includes(role));
  const previousPicks = structuredClone(g.room.current.picks);
  g.action(g.judge, 'choose_god_role', { roleId: free[0] });
  g.refresh();
  assert.equal(g.room.current.picks[g.ids[0]], free[0]);
  assert.equal(g.room.current.god.borrowedRoleId, null);
  assert.equal(g.room.current.god.chosenAt, undefined);
  assert.equal(g.room.current.godResult, null);
  assert.equal(g.room.current.animalRefreshes[0].godSelectionReset, true);
  for (const id of g.ids.slice(1)) assert.equal(g.room.current.picks[id], previousPicks[id]);
  g.action(g.judge, 'choose_god_role', { roleId: free[1] });
  assert.equal(g.room.current.god.borrowedRoleId, free[1]);
});

test('unrelated refreshes preserve God choice and a selected ability never removes it from the random pool', () => {
  const g = fixture();g.open();
  const free = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => ![1, 14, ...Object.values(g.room.current.picks)].includes(role));
  g.action(g.judge, 'choose_god_role', { roleId: free[1] });
  g.refresh();
  assert.equal(g.room.current.god.borrowedRoleId, free[1]);
  assert.equal(g.room.current.animalRefreshes[0].godSelectionReset, false);
  g.engine.randomInt = max => 1 % max;
  g.finishRefresh();
  g.refresh(0, 'refresh-into-god-operation');
  assert.equal(g.room.current.picks[g.ids[0]], free[1]);
  assert.equal(g.room.current.god.borrowedRoleId, null);
});

test('judge can retain only offline players and does not spend a refresh or coin', () => {
  const g = fixture();g.open();
  const payload = { playerId: g.ids[0], expectedRoleId: g.room.current.picks[g.ids[0]] };
  g.reject(g.judge, 'confirm_draw_animal', payload);
  g.engine.expirePlayer(g.id, g.ids[0], g.actors[0].token);
  g.action(g.judge, 'confirm_draw_animal', payload);
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]].confirmedBy, 'judge');
  assert.equal(g.room.current.animalRefreshes.length, 0);
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).remaining, 5);
  g.reject(g.judge, 'draw');
  g.action(g.actors[0], 'rejoin');
  g.action(g.actors[0], 'confirm_draw_animal', { ...payload, ready: false });
  assert.equal(g.room.current.animalDrawConfirmed[g.ids[0]], undefined, 'the returning owner may cancel a manual judge confirmation');
  assert.equal(animalRefreshAvailability(g.room, g.ids[0]).available, true);
});

test('feature remains off by default and demos and later rounds reject refreshes', () => {
  const g = fixture({ enabled: false });g.open();
  g.reject(g.actors[0], 'refresh_animal', { expectedRoleId: g.room.current.picks[g.ids[0]], operationId: 'disabled-refresh-operation' }, 404);
  g.reject(g.actors[0], 'confirm_draw_animal', { expectedRoleId: g.room.current.picks[g.ids[0]] }, 404);
  g.action(g.judge, 'advance');assert.equal(g.room.phase, 'pregame');
  for (const adjust of [room => { room.demo = { mode: 'player' }; }, room => { room.roundNumber = 2; }, room => { room.phase = 'pregame'; }]) {
    const f = fixture();f.open();adjust(f.room);
    assert.equal(animalRefreshAvailability(f.room, f.ids[0]).available, false);
    f.reject(f.actors[0], 'refresh_animal', { expectedRoleId: f.room.current.picks[f.ids[0]], operationId: 'wrong-stage-operation' });
  }
});
