import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { confirmEntryNotices } from '../helpers/unit-flow-entry-notices.mjs';

function game({ plannedRounds = 4, orderBasis = 'total' } = {}) {
  const engine = new TournamentEngine({}, { randomInt: (max) => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '同时选角裁判', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(judge.token, { title: '同时 BAN / PICK', plannedRounds, orderBasis });
  const action = (actor, type, payload = {}) => {
    room = engine.action(room.id, actor.token, { ...payload, type, revision: room.revision });
    return room;
  };
  for (const [index, player] of players.entries()) action(player, 'join', { seat: index + 1 });
  return {
    engine, judge, players, action,
    get room() { return room; },
    get ids() { return room.players.map((player) => player.id); },
    actor(playerId) { return players.find((actor) => room.players.find((player) => player.id === playerId)?.name === actor.name); },
  };
}

function rejects(g, actor, type, payload, status = 409) {
  const before = g.engine.serialize();
  assert.throws(() => g.action(actor, type, payload), (error) => error.status === status);
  assert.deepEqual(g.engine.serialize(), before, 'rejected operations leave every choice and room revision intact');
}

function firstPlaying(g) {
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.ids.entries()) g.action(g.actor(playerId), 'ban', { roles: [index + 1] });
  g.action(g.judge, 'advance');
  g.action(g.judge, 'draw');
  g.action(g.judge, 'advance');
  confirmEntryNotices(g.engine, g.room.id, g.judge, (type, payload) => g.action(g.judge, type, payload));
  g.action(g.judge, 'start_game');
}

function settle(g, rankings = g.ids) {
  for (const [index, playerId] of rankings.entries()) g.action(g.judge, 'rank', { rank: index + 1, playerId });
  g.action(g.judge, 'finish_game');
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement');
}

function laterPick(g) {
  const [first, second] = g.room.current.banOrder;
  g.action(g.actor(second), 'ban', { roles: [5, 6, 7, 8] });
  g.action(g.actor(first), 'ban', { roles: [1, 2, 3, 4] });
  g.action(g.judge, 'advance');
}

test('all eight first-game players may BAN in any order; first submission owns the role until revised', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  g.action(g.players[7], 'ban', { roles: [1] });
  rejects(g, g.players[0], 'ban', { roles: [1] });
  g.action(g.players[7], 'ban', { roles: [8] });
  g.action(g.players[0], 'ban', { roles: [1] });
  rejects(g, g.players[0], 'ban', { playerId: g.ids[1], roles: [9] }, 403);
  rejects(g, g.judge, 'advance', {});
  for (let index = 6; index >= 1; index--) g.action(g.players[index], 'ban', { roles: [index + 1] });
  assert.equal(g.room.phase, 'ban', 'completion still waits for judge confirmation');
  assert.equal(new Set(Object.values(g.room.current.bans).flat()).size, 8);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'draw');
});

test('simultaneous requests preserve revision conflicts and retry against the first committed BAN', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  const staleRevision = g.room.revision;
  g.action(g.players[7], 'ban', { roles: [1] });
  const before = g.engine.serialize();
  assert.throws(() => g.engine.action(g.room.id, g.players[0].token, { type: 'ban', revision: staleRevision, roles: [1] }), (error) => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
  rejects(g, g.players[0], 'ban', { roles: [1] });
  g.action(g.players[0], 'ban', { roles: [2] });
});

test('contextual concurrent BAN accepts stale nonconflicting choices and rejects collisions or changed stages', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  const revision = g.room.revision;
  const draft = { type: 'ban', draftRound: 1, draftPhase: 'ban', revision, confirmed: false };
  g.action(g.players[7], 'ban', { roles: [1], confirmed: false });
  const result = g.engine.action(g.room.id, g.players[0].token, { ...draft, roles: [2] });
  assert.equal(result.current.bans[g.ids[7]][0], 1);
  assert.equal(result.current.bans[g.ids[0]][0], 2);
  const rejectDirect = (payload) => {
    const before = g.engine.serialize();
    assert.throws(() => g.engine.action(g.room.id, g.players[1].token, payload), (error) => error.status === 409);
    assert.deepEqual(g.engine.serialize(), before);
  };
  rejectDirect({ ...draft, roles: [1] });
  rejectDirect({ ...draft, roles: [3], draftRound: 2 });
  rejectDirect({ ...draft, roles: [3], draftPhase: 'pick' });
  rejectDirect({ ...draft, roles: [3], draftPhase: undefined });
  rejectDirect({ ...draft, roles: [3], revision: result.revision + 1 });
  rejectDirect({ ...draft, roles: [3], revision: -1 });
  let room = result;
  for (const [index, playerId] of g.ids.entries()) {
    room = g.engine.action(room.id, g.actor(playerId).token, { type: 'ban', roles: [index + 9], revision: room.revision });
  }
  room = g.engine.action(room.id, g.judge.token, { type: 'advance', revision: room.revision });
  assert.equal(room.phase, 'draw');
  rejectDirect({ ...draft, roles: [1] });
});

test('first-game BAN submits at selection time and edits keep full selections ready for judge-only confirmation', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  g.action(g.players[7], 'ban', { roles: [1], confirmed: false });
  assert.equal(g.room.current.banConfirmed[g.ids[7]], true);
  rejects(g, g.players[0], 'ban', { roles: [1], confirmed: false });
  for (let index = 0; index < 7; index++) g.action(g.players[index], 'ban', { roles: [index + 2] });
  rejects(g, g.players[7], 'advance', {}, 403);
  g.action(g.players[7], 'ban', { roles: [9], confirmed: false });
  assert.equal(g.room.current.banConfirmed[g.ids[7]], true);
  assert.equal(g.room.phase, 'ban');
  g.action(g.players[0], 'ban', { roles: [1], confirmed: false });
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'draw');
});

test('judge BAN confirmation atomically draws eight unique numbers and unbanned animals shared by every view', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  for (const [index, actor] of g.players.entries()) g.action(actor, 'ban', { roles: [index + 1], confirmed: false });
  const beforeRevision = g.room.revision;
  g.action(g.judge, 'advance');
  assert.equal(g.room.revision, beforeRevision + 1, 'confirmation and allocation are one committed action');
  assert.equal(g.room.phase, 'draw');
  assert.deepEqual(g.room.players.map(player => player.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
  assert.ok(Object.values(g.room.current.picks).every(roleId => roleId >= 9 && roleId <= ANIMAL_ROLE_COUNT));
  assert.ok(Number.isFinite(Date.parse(g.room.current.drawStartedAt)));
  const saved = g.engine.serialize();
  const firstView = g.engine.getRoom(g.room.id), secondView = g.engine.getRoom(g.room.id);
  assert.deepEqual(firstView.current.picks, secondView.current.picks);
  assert.deepEqual(firstView.players.map(player => player.number), secondView.players.map(player => player.number));
  assert.equal(firstView.current.drawStartedAt, secondView.current.drawStartedAt);
  assert.deepEqual(g.engine.serialize(), saved, 'reading the room never rerolls or changes the shared animation start');
  rejects(g, g.players[0], 'draw', {}, 403);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame', 'the API remains compatible with immediate confirmation; the client owns the animation gate');
});

test('manual redraw repairs old unassigned draw rooms and restarts the persisted shared timestamp', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  for (const [index, actor] of g.players.entries()) g.action(actor, 'ban', { roles: [index + 1] });
  const saved = g.engine.serialize();
  const legacy = saved.rooms[g.room.id];
  legacy.phase = 'draw';
  legacy.current.picks = {};
  delete legacy.current.drawStartedAt;
  legacy.players.forEach(player => { player.number = null; });
  const restored = new TournamentEngine(saved, { randomInt: max => max - 1 });
  const originalBans = structuredClone(legacy.current.bans);
  let current = restored.action(g.room.id, g.judge.token, { type: 'draw', revision: legacy.revision });
  assert.equal(new Set(current.players.map(player => player.number)).size, 8);
  assert.equal(new Set(Object.values(current.current.picks)).size, 8);
  assert.ok(Object.values(current.current.picks).every(roleId => roleId > 8));
  assert.ok(Number.isFinite(Date.parse(current.current.drawStartedAt)));
  const firstStart = current.current.drawStartedAt;
  current = restored.action(g.room.id, g.judge.token, { type: 'draw', revision: current.revision });
  assert.ok(Date.parse(current.current.drawStartedAt) > Date.parse(firstStart), 'rapid redraw has a distinct animation start');
  assert.deepEqual(current.current.bans, originalBans);
  assert.equal(new TournamentEngine(restored.serialize()).getRoom(current.id).current.drawStartedAt, current.current.drawStartedAt);
});

test('partial later-game BAN reserves/releases immediately and only full four-per-player selections permit judge confirmation', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  const [first, second] = g.room.current.banOrder;
  g.action(g.actor(second), 'ban', { roles: [1], confirmed: false });
  rejects(g, g.actor(first), 'ban', { roles: [1], confirmed: false });
  g.action(g.actor(second), 'ban', { roles: [1, 2, 3], confirmed: false });
  g.action(g.actor(second), 'ban', { roles: [1, 2, 3], confirmed: true });
  assert.equal(g.room.current.banConfirmed[second], false);
  rejects(g, g.judge, 'advance', {});
  rejects(g, g.actor(second), 'ban', { roles: [1, 2, 3, 4, 5], confirmed: false }, 400);
  rejects(g, g.actor(second), 'ban', { roles: [1, 1], confirmed: false }, 400);
  rejects(g, g.actor(second), 'ban', { roles: [1], confirmed: 'false' }, 400);
  g.action(g.actor(second), 'ban', { roles: [2, 3], confirmed: false });
  g.action(g.actor(first), 'ban', { roles: [1], confirmed: false });
  g.action(g.actor(second), 'ban', { roles: [], confirmed: false });
  g.action(g.actor(first), 'ban', { roles: [1, 2, 3, 4], confirmed: false });
  g.action(g.actor(second), 'ban', { roles: [5, 6, 7], confirmed: false });
  rejects(g, g.judge, 'advance', {});
  g.action(g.actor(second), 'ban', { roles: [5, 6, 7, 8], confirmed: false });
  rejects(g, g.actor(second), 'advance', {}, 403);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pick');
});

test('legacy saves without personal confirmation metadata keep full BAN selections ready after restore and editing', () => {
  const g = game();
  g.action(g.judge, 'begin_ban');
  for (const [index, playerId] of g.ids.entries()) g.action(g.actor(playerId), 'ban', { roles: [index + 1] });
  const saved = g.engine.serialize();
  delete saved.rooms[g.room.id].current.banConfirmed;
  const restored = new TournamentEngine(saved);
  let room = restored.action(g.room.id, g.players[0].token, { type: 'ban', roles: [9], confirmed: false, revision: g.room.revision });
  assert.equal(room.current.banConfirmed[g.ids[0]], true);
  room = restored.action(room.id, g.judge.token, { type: 'advance', revision: room.revision });
  assert.equal(room.phase, 'draw', 'legacy full selections need only one judge confirmation');
  assert.equal(new TournamentEngine(saved).action(g.room.id, g.judge.token, { type: 'advance', revision: g.room.revision }).phase, 'draw');
});

test('restored full BANs ignore old false confirmations; partial or colliding saved choices still block judge advance', () => {
  for (const roundNumber of [1, 2]) {
    const g = game();
    if (roundNumber === 1) {
      g.action(g.judge, 'begin_ban');
      for (const [index, playerId] of g.ids.entries()) g.action(g.actor(playerId), 'ban', { roles: [index + 1], confirmed: false });
    } else {
      firstPlaying(g); settle(g);
      for (const [index, playerId] of g.room.current.banOrder.entries()) g.action(g.actor(playerId), 'ban', { roles: Array.from({ length: 4 }, (_, j) => index * 4 + j + 1), confirmed: false });
    }
    const saved = g.engine.serialize();
    const stored = saved.rooms[g.room.id];
    stored.current.banConfirmed = Object.fromEntries(stored.current.banOrder.map(id => [id, false]));
    const history = structuredClone(stored.rounds);
    const restored = new TournamentEngine(saved);
    const beforePlayer = restored.serialize();
    assert.throws(() => restored.action(g.room.id, g.players[0].token, { type: 'advance', revision: stored.revision }), error => error.status === 403);
    assert.deepEqual(restored.serialize(), beforePlayer);
    const advanced = restored.action(g.room.id, g.judge.token, { type: 'advance', revision: stored.revision });
    assert.equal(advanced.phase, roundNumber === 1 ? 'draw' : 'pick');
    assert.deepEqual(advanced.rounds, history);
    for (const malformed of ['partial', 'collision']) {
      const state = structuredClone(saved);
      const current = state.rooms[g.room.id].current;
      const [first, second] = current.banOrder;
      current.banConfirmed[first] = true;
      if (malformed === 'partial') current.bans[first].pop();
      else current.bans[second][0] = current.bans[first][0];
      const incomplete = new TournamentEngine(state);
      const before = incomplete.serialize();
      assert.throws(() => incomplete.action(g.room.id, g.judge.token, { type: 'advance', revision: stored.revision }), error => error.status === 409);
      assert.deepEqual(incomplete.serialize(), before);
    }
  }
});

test('later-game lowest two players each BAN four together and may release their own roles', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  const [first, second] = g.room.current.banOrder;
  assert.deepEqual([first, second], [g.ids[7], g.ids[6]]);
  rejects(g, g.players[0], 'ban', { roles: [1, 2, 3, 4] }, 403);
  g.action(g.actor(second), 'ban', { roles: [1, 2, 3, 4] });
  rejects(g, g.actor(first), 'ban', { roles: [4, 5, 6, 7] });
  g.action(g.actor(first), 'ban', { roles: [9] });
  rejects(g, g.judge, 'advance', {});
  g.action(g.actor(second), 'ban', { roles: [5, 6, 7, 8] });
  g.action(g.actor(first), 'ban', { roles: [1, 2, 3, 4] });
  assert.equal(g.room.phase, 'ban');
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pick');
});

test('all eight later-game players may PICK in reverse priority order, then the judge advances', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  laterPick(g);
  rejects(g, g.judge, 'advance', {});
  const order = [...g.room.current.pickOrder];
  for (let index = order.length - 1; index >= 0; index--) g.action(g.actor(order[index]), 'pick', { roleId: index + 9 });
  assert.equal(g.room.phase, 'pick');
  assert.equal(new Set(Object.values(g.room.current.picks)).size, 8);
  rejects(g, g.players[0], 'advance', {}, 403);
  g.action(g.judge, 'advance');
  assert.equal(g.room.phase, 'pregame');
});

test('higher priority PICK displaces a lower choice, releases its former role, and blocks reverse theft', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  laterPick(g);
  const [highest, , , , , , secondLowest, lowest] = g.room.current.pickOrder;
  g.action(g.actor(lowest), 'pick', { roleId: 9 });
  g.action(g.actor(highest), 'pick', { roleId: 10 });
  g.action(g.actor(highest), 'pick', { roleId: 9 });
  assert.equal(g.room.current.picks[highest], 9);
  assert.equal(g.room.current.picks[lowest], undefined, 'displaced player must select again');
  rejects(g, g.actor(lowest), 'pick', { roleId: 9 });
  rejects(g, g.judge, 'pick', { playerId: lowest, roleId: 9 });
  g.action(g.actor(lowest), 'pick', { roleId: 10 });
  g.action(g.actor(secondLowest), 'pick', { roleId: 10 });
  assert.equal(g.room.current.picks[lowest], undefined);
  rejects(g, g.actor(highest), 'pick', { roleId: 1 });
  rejects(g, g.actor(lowest), 'pick', { playerId: highest, roleId: 11 }, 403);
  g.action(g.actor(highest), 'pick', { roleId: 9 });
  assert.equal(g.room.current.picks[highest], 9, 'repeating an owned choice is harmless');
  rejects(g, g.judge, 'advance', {});
});

test('contextual concurrent PICK revalidates stale requests against current ownership and priority', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  laterPick(g);
  const [highest, , , , , , secondLowest, lowest] = g.room.current.pickOrder;
  const draft = { type: 'pick', draftRound: 2, draftPhase: 'pick', revision: g.room.revision };
  g.action(g.actor(lowest), 'pick', { roleId: 9 });
  let room = g.engine.action(g.room.id, g.actor(secondLowest).token, { ...draft, roleId: 10 });
  room = g.engine.action(g.room.id, g.actor(highest).token, { ...draft, roleId: 9 });
  assert.equal(room.current.picks[lowest], undefined);
  assert.equal(room.current.picks[highest], 9);
  assert.equal(room.current.picks[secondLowest], 10);
  const before = g.engine.serialize();
  assert.throws(() => g.engine.action(g.room.id, g.actor(lowest).token, { ...draft, roleId: 9 }), (error) => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
  assert.throws(() => g.engine.action(g.room.id, g.actor(lowest).token, { ...draft, draftRound: 1, roleId: 11 }), (error) => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
});

test('PICK and later BAN use cumulative totals, highest settlement and last settlement even for legacy round-basis settings', () => {
  const g = game({ orderBasis: 'round' });
  firstPlaying(g);
  settle(g);
  laterPick(g);
  for (const [index, playerId] of g.room.current.pickOrder.entries()) g.action(g.actor(playerId), 'pick', { roleId: index + 9 });
  g.action(g.judge, 'advance');
  confirmEntryNotices(g.engine, g.room.id, g.judge, (type, payload) => g.action(g.judge, type, payload));
  g.action(g.judge, 'start_game');
  settle(g, [...g.ids].reverse());
  assert.equal(g.room.orderBasis, 'round', 'historical settings are preserved');
  // Players 2–7 all total 9. Their highs are 7,6,5,5,6,7; for each
  // equal-high pair the second game's score decides who chooses first.
  assert.deepEqual(g.room.current.pickOrder, [g.ids[3], g.ids[4], g.ids[2], g.ids[5], g.ids[1], g.ids[6], g.ids[0], g.ids[7]]);
  assert.deepEqual(g.room.current.banOrder, [g.ids[3], g.ids[4]]);
});

test('restoring an ongoing draft preserves committed choices and historical rounds while allowing displacement', () => {
  const g = game();
  firstPlaying(g);
  settle(g);
  laterPick(g);
  const [highest, , , , , , , lowest] = g.room.current.pickOrder;
  g.action(g.actor(lowest), 'pick', { roleId: 9 });
  const saved = g.engine.serialize();
  const history = structuredClone(saved.rooms[g.room.id].rounds);
  const restored = new TournamentEngine(saved);
  const result = restored.action(g.room.id, g.actor(highest).token, { type: 'pick', roleId: 9, revision: g.room.revision });
  assert.equal(result.current.picks[highest], 9);
  assert.equal(result.current.picks[lowest], undefined);
  assert.deepEqual(result.rounds, history);
  assert.deepEqual(restored.serialize().rooms[g.room.id].rounds, history);
});

test('first-game God binds from only playerId, derives round-eight presence, and keeps the binding locked', () => {
  const g = game();
  firstPlaying(g);
  const [host, , , lateDeath, roundEightDeath, earlyDeath, rankedDeath, confirmedEarlyDeath] = g.ids;
  g.action(g.judge, 'record_combat', { killerId: host, victimId: earlyDeath, gameRound: 7 });
  g.action(g.judge, 'record_combat', { killerId: host, victimId: roundEightDeath, gameRound: 8 });
  g.action(g.judge, 'record_combat', { killerId: host, victimId: lateDeath, gameRound: 10 });
  g.action(g.judge, 'rank', { rank: 7, playerId: rankedDeath });
  g.action(g.judge, 'set_elimination_round', { playerId: confirmedEarlyDeath, gameRound: 6 });
  rejects(g, g.players[0], 'bind_god', { gameRound: 8, playerId: host }, 403);
  rejects(g, g.judge, 'bind_god', { gameRound: 7, playerId: host });
  rejects(g, g.judge, 'bind_god', { gameRound: 9, playerId: host });
  rejects(g, g.judge, 'bind_god', { gameRound: 8, playerId: 'foreign' }, 400);
  for (const playerId of [earlyDeath, rankedDeath, confirmedEarlyDeath]) rejects(g, g.judge, 'bind_god', { gameRound: 8, playerId });
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host });
  assert.equal(g.room.current.god.boundPlayerId, host);
  assert.equal(g.room.current.god.boundAtGameRound, 8);
  assert.equal(g.room.current.god.effectStartRound, 9);
  assert.deepEqual(g.room.current.god.alivePlayerIds, g.ids.slice(0, 5));
  rejects(g, g.judge, 'bind_god', { gameRound: 8, playerId: lateDeath });
});

test('God presence uses actual elimination rounds despite final rankings or nonchronological event entry', () => {
  const g = game();
  firstPlaying(g);
  const [killer, host, earlyDeath, nonlethal] = g.ids;
  g.action(g.judge, 'rank', { rank: 8, playerId: host });
  g.action(g.judge, 'set_elimination_round', { playerId: host, gameRound: 8 });
  g.action(g.judge, 'record_combat', { killerId: killer, victimId: earlyDeath, gameRound: 10 });
  g.action(g.judge, 'record_combat', { killerId: killer, victimId: earlyDeath, gameRound: 7 });
  g.action(g.judge, 'record_combat', { killerId: killer, victimId: nonlethal, gameRound: 6, lethal: false });
  rejects(g, g.judge, 'bind_god', { gameRound: 8, playerId: earlyDeath });
  g.action(g.judge, 'bind_god', { gameRound: 8, playerId: host });
  assert.equal(g.room.current.god.alivePlayerIds.includes(host), true);
  assert.equal(g.room.current.god.alivePlayerIds.includes(earlyDeath), false);
  assert.equal(g.room.current.god.alivePlayerIds.includes(nonlethal), true);
});

test('old alivePlayerIds binding remains compatible and restores without changing saved history', () => {
  const g = game();
  firstPlaying(g);
  const order = [...g.ids].reverse();
  rejects(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: order.slice(1) });
  rejects(g, g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: [order[0], order[0]] }, 400);
  g.action(g.judge, 'bind_god', { gameRound: 8, alivePlayerIds: order });
  assert.equal(g.room.current.god.boundPlayerId, order.at(-1));
  assert.deepEqual(g.room.current.god.alivePlayerIds, order);
  settle(g);
  const saved = g.engine.serialize();
  const history = structuredClone(saved.rooms[g.room.id].rounds);
  const restored = new TournamentEngine(saved).getRoom(g.room.id);
  assert.deepEqual(restored.rounds, history);
  rejects(g, g.judge, 'bind_god', { gameRound: 8, playerId: g.ids[0] });
});
