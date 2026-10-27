import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { accountStats } from '../../lib/account-stats.mjs';
import { animalStats } from '../../lib/animal-stats.mjs';

const activePhases = ['ban', 'pick', 'pregame', 'playing', 'postgame'];
const animals = [1, 3, 4, 6, 8, 9, 10, 12];

function setup(activePhase = 'playing', completedRounds = 1) {
  const engine = new TournamentEngine({}, { randomInt: () => 0 });
  const judge = engine.createSession({ name: '完赛裁判#1001', role: 'judge' });
  const players = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `完赛选手${index + 1}#${2001 + index}`, role: 'player' }));
  const created = engine.createRoom(judge.token, { title: '按上局结果完赛', plannedRounds: 5 });
  const act = (actor, type, payload = {}) => engine.action(created.id, actor.token, {
    type, revision: engine.getPrivateRoom(created.id).revision, ...payload,
  });
  for (const [index, player] of players.entries()) act(player, 'join', { seat: index + 1 });

  // Construct a legal settlement fixture and archive it through the real
  // confirmation action, so all retained history and totals are engine output.
  for (let index = 0; index < completedRounds; index++) {
    const room = engine.getPrivateRoom(created.id);
    const ids = room.players.map(player => player.id);
    room.players.forEach((player, playerIndex) => { player.number = playerIndex + 1; });
    room.phase = 'settlement';
    room.current.rankings = [...ids];
    room.current.picks = Object.fromEntries(ids.map((id, playerIndex) => [id, animals[playerIndex]]));
    room.current.adjustments = { [ids[0]]: 2 + index };
    room.current.notes = { [ids[0]]: '已确认上局修正' };
    Object.assign(room.current.god, { borrowedRoleId: 3, boundPlayerId: ids[0], boundAtGameRound: 8, bindingSource: 'manual' });
    act(judge, 'confirm_settlement');
  }

  const room = engine.getPrivateRoom(created.id);
  const ids = room.players.map(player => player.id);
  room.phase = activePhase;
  room.current.picks = Object.fromEntries(ids.map((id, index) => [id, animals[index]]));
  // Deliberately unresolved current-round data must neither block the action
  // nor leak into the final standings, history, or restored settlement screen.
  room.current.rankings = Array(8).fill(null);
  room.current.skills = [{ id: 'unfinished-skill', playerId: ids[0], roleId: 22, kind: 'use', payload: {}, status: 'pending' }];
  room.current.damageReports = [{ id: 'unfinished-damage', status: 'pending' }];
  room.current.combatReports = [{ id: 'unfinished-combat', status: 'pending' }];
  room.current.battleReports = [{ id: 'unfinished-battle', status: 'pending' }];
  room.current.adjustments = { [ids[7]]: 99 };
  room.current.notes = { [ids[7]]: '废弃本局的修正' };
  room.current.skillResults = [{ playerId: ids[7], skillScore: 99, trace: [] }];
  Object.assign(room.current.god, { borrowedRoleId: 19, boundPlayerId: null });
  return { engine, judge, players, act, id: created.id, get room() { return engine.getPrivateRoom(created.id); } };
}

for (const phase of activePhases) {
  test(`finish_match ends ${phase} without current-round placements, skills, or God confirmation`, () => {
    const game = setup(phase);
    const before = structuredClone(game.room);
    const last = before.rounds.at(-1);
    game.act(game.judge, 'finish_match');
    assert.equal(game.room.phase, 'finished');
    assert.equal(game.room.roundNumber, last.number);
    assert.deepEqual(game.room.rounds, before.rounds, 'only already confirmed rounds remain in history');
    assert.deepEqual(game.room.totals, before.totals, 'the abandoned round contributes no scores');
    assert.deepEqual(game.engine.results(game.room), last.results, 'the final settlement displays the last confirmed player results');
    assert.deepEqual(game.room.current.godResult, last.godResult);
    assert.deepEqual(game.room.current.rankings, last.rankings);
    assert.deepEqual(game.room.current.picks, last.picks);
    assert.deepEqual(game.room.current.skills, last.skills);
    assert.deepEqual(game.room.winnerIds, [game.room.players[0].id, game.room.god.id]);
    assert.equal(game.engine.listRooms().find(room => room.id === game.id).phase, 'finished');
  });
}

test('finish_match rejects players and judges who are not in this room without mutation', () => {
  const game = setup();
  const outsider = game.engine.createSession({ name: '房外裁判#4001', role: 'judge' });
  for (const actor of [game.players[0], outsider]) {
    const before = game.engine.serialize();
    assert.throws(() => game.act(actor, 'finish_match'), error => error.status === 403);
    assert.deepEqual(game.engine.serialize(), before);
  }
});

test('finish_match rejects the first round and a later round without confirmed history', () => {
  const game = setup();
  for (const number of [1, 2]) {
    game.room.roundNumber = number;
    if (number === 2) game.room.rounds = [];
    const before = game.engine.serialize();
    assert.throws(() => game.act(game.judge, 'finish_match'), error => error.status === 409);
    assert.deepEqual(game.engine.serialize(), before);
  }
});

test('finish_match does not accept an unconfirmed round as previous results', () => {
  const game = setup();
  delete game.room.rounds[0].confirmedAt;
  const before = game.engine.serialize();
  assert.throws(() => game.act(game.judge, 'finish_match'), error => error.status === 409);
  assert.deepEqual(game.engine.serialize(), before);
});

test('finish_match restores the most recent confirmed round after multiple games', () => {
  const game = setup('pregame', 2);
  const before = structuredClone(game.room);
  game.act(game.judge, 'finish_match');
  assert.equal(game.room.roundNumber, 2);
  assert.equal(game.room.rounds.length, 2);
  assert.deepEqual(game.room.totals, before.totals);
  assert.deepEqual(game.engine.results(game.room), before.rounds[1].results);
  assert.deepEqual(game.room.current.godResult, before.rounds[1].godResult);
});

test('finish_match remains final after serialization and does not count the abandoned round in account history', () => {
  const game = setup('postgame');
  const before = structuredClone(game.room);
  const animalHistory = animals.map(roleId => animalStats(game.engine, roleId));
  game.act(game.judge, 'finish_match');
  const restored = new TournamentEngine(game.engine.serialize(), { randomInt: () => 0 });
  const room = restored.getPrivateRoom(game.id);
  assert.equal(room.phase, 'finished');
  assert.equal(room.roundNumber, 1);
  assert.deepEqual(room.rounds, before.rounds);
  assert.deepEqual(room.totals, before.totals);
  assert.deepEqual(restored.results(room), before.rounds[0].results);
  assert.deepEqual(room.current.godResult, before.rounds[0].godResult);
  assert.deepEqual(animals.map(roleId => animalStats(restored, roleId)), animalHistory, 'animal usage and scoring samples cannot count the abandoned round');
  for (const player of game.players) {
    const stats = accountStats(restored, player.name);
    assert.equal(stats.summary.rounds, 1);
    assert.equal(stats.matches[0].details.length, 1);
    const id = room.players.find(item => item.name === player.name).id;
    assert.equal(stats.summary.totalScore, before.totals[id]);
  }
  const godStats = accountStats(restored, game.judge.name);
  assert.equal(godStats.summary.rounds, 1);
  assert.equal(godStats.matches[0].details.length, 1);
  assert.equal(godStats.summary.totalScore, before.totals[room.god.id]);
});

function readySettlement(game) {
  const { room } = game, ids = room.players.map(player => player.id);
  room.phase = 'settlement';
  room.current.rankings = [...ids].reverse();
  for (const key of ['skills', 'damageReports', 'combatReports', 'battleReports', 'postgameCombatChecks']) room.current[key] = [];
  room.current.adjustments = { [ids[7]]: 7.25 };
  room.current.notes = { [ids[7]]: '本局裁判修正' };
  room.current.skillResults = [];
  Object.assign(room.current.god, { borrowedRoleId: 3, boundPlayerId: ids[7], boundAtGameRound: 1, bindingSource: 'total-score' });
}

test('finish_match in settlement archives this round just like normal confirmation, including God and account/animal statistics', () => {
  const game = setup('settlement');
  readySettlement(game);
  const before = structuredClone(game.room);
  const ordinary = new TournamentEngine(game.engine.serialize(), { randomInt: () => 0 });
  ordinary.action(game.id, game.judge.token, { type: 'confirm_settlement', revision: game.room.revision });
  const expected = ordinary.getPrivateRoom(game.id);
  game.act(game.judge, 'finish_match');
  assert.equal(game.room.phase, 'finished');
  assert.equal(game.room.roundNumber, 2);
  assert.equal(game.room.rounds.length, 2);
  assert.deepEqual(game.room.rounds[0], before.rounds[0], 'previous archive stays immutable');
  assert.deepEqual(game.room.rounds[1].results, expected.rounds[1].results);
  assert.deepEqual(game.room.rounds[1].godResult, expected.rounds[1].godResult);
  assert.deepEqual(game.room.rounds[1].referees, expected.rounds[1].referees);
  assert.deepEqual(game.room.totals, expected.totals);
  assert.deepEqual(game.room.current.rankings, before.current.rankings);
  assert.deepEqual(game.room.winnerIds, [game.room.god.id], 'God retains both rounds of shared scores');
  const finished = game.engine.serialize();
  const restored = new TournamentEngine(finished, { randomInt: () => 0 });
  assert.deepEqual(restored.getPrivateRoom(game.id).rounds, game.room.rounds);
  assert.deepEqual(restored.getPrivateRoom(game.id).totals, expected.totals);
  for (const actor of [...game.players, game.judge]) {
    const stats = accountStats(restored, actor.name), expectedStats = accountStats(ordinary, actor.name);
    assert.equal(stats.summary.rounds, 2);
    assert.equal(stats.matches[0].details.length, 2);
    assert.equal(stats.summary.totalScore, expectedStats.summary.totalScore);
  }
  for (const roleId of animals) assert.deepEqual(animalStats(restored, roleId), animalStats(ordinary, roleId));
  assert.throws(() => game.act(game.judge, 'finish_match'), error => error.status === 409);
  assert.deepEqual(game.engine.serialize(), finished, 'repeat finish cannot add the same round twice');
  game.act(game.judge, 'add_overtime');
  assert.equal(game.room.roundNumber, 3);
  assert.equal(game.room.rounds.length, 2);
  assert.deepEqual(game.room.totals, expected.totals, 'overtime starts after both committed rounds');
});

test('finish_match in settlement keeps the entire room unchanged when any settlement guard fails', () => {
  const invalid = [
    room => { room.current.rankings[7] = null; },
    room => { room.current.god.boundPlayerId = null; },
    room => { room.current.skills.push({ id: 'pending', status: 'pending' }); },
    room => { room.current.damageReports.push({ id: 'pending', status: 'pending' }); },
    room => { room.current.combatReports.push({ id: 'pending', status: 'pending' }); },
    room => { room.current.battleReports.push({ id: 'pending', status: 'pending' }); },
  ];
  for (const invalidate of invalid) {
    const game = setup('settlement');
    readySettlement(game);
    invalidate(game.room);
    const before = game.engine.serialize();
    assert.throws(() => game.act(game.judge, 'finish_match'), error => error.status === 409);
    assert.deepEqual(game.engine.serialize(), before);
  }
});

test('add_overtime after finish_match restarts the next round without archiving the abandoned one', () => {
  const game = setup('postgame', 2);
  const before = structuredClone(game.room);
  game.act(game.judge, 'finish_match');
  game.act(game.judge, 'add_overtime');
  assert.equal(game.room.phase, 'ban');
  assert.equal(game.room.roundNumber, 3);
  assert.equal(game.room.plannedRounds, before.plannedRounds + 1);
  assert.deepEqual(game.room.rounds, before.rounds);
  assert.deepEqual(game.room.totals, before.totals);
  assert.deepEqual(game.room.current.rankings, Array(8).fill(null));
  assert.deepEqual(game.room.current.skills, []);
  assert.deepEqual(game.room.current.adjustments, {});
});
