import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { gameplayAchievements } from '../../lib/gameplay-achievements.mjs';

function fixture({ living = 2, execute = true } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '森林之王裁判#1017', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `森林选手${index + 1}#1017`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '固定招募榜决赛成就' }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  // Only the initial stage and identities are fixtures. The declaration,
  // complete board, real receipt and actual execution use domain actions.
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index ? 2 : 1]));
  act(actors[0], 'request_skill', { payload: { gameRound: 10 } });
  const requestId = room().current.skills.find(request => request.playerId === ids[0]).id;
  act(judge, 'resolve_skill', { requestId, approved: true });
  const order = [ids[0], ...ids.slice(1, living - 1), ids[7], ...ids.slice(living - 1, 7)];
  act(judge, 'record_lion_survivor_board', { requestId, gameRound: 11, confirmed: true,
    note: '核对第11轮招募开始完整八人真实榜',
    players: order.map((playerId, index) => ({ playerId, place: index + 1, health: index < living ? 20 : -1 })) });
  if (execute) {
    act(actors[7], 'acknowledge_skill_collaboration', { requestId });
    act(judge, 'complete_skill_collaboration', { requestId });
  }
  const finalOrder = [ids[0], ids[7], ...ids.slice(1, 7)];
  for (const [index, playerId] of finalOrder.entries()) act(judge, 'rank', { rank: index + 1, playerId });
  for (const playerId of ids.slice(1)) act(judge, 'set_elimination_round', { playerId,
    gameRound: playerId === ids[7] || order.indexOf(playerId) < living ? 11 : 10 });
  const archive = snapshot => {
    const { results, trace } = calcSettlement(snapshot);
    snapshot.rounds.push({ ...structuredClone(snapshot.current), number: snapshot.roundNumber,
      confirmedAt: '2026-11-01T21:00:00Z', results, skillTrace: trace });
    return snapshot;
  };
  return { room: room(), requestId, archive };
}
const forest = room => gameplayAchievements(room).filter(award => award.id === 'king_of_forest');

test('current lion earns forest king only after a real two-survivor boundary and actual execution', () => {
  const g = fixture();
  assert.equal(forest(g.archive(structuredClone(g.room))).length, 1);
  const restored = new TournamentEngine({ rooms: { [g.room.id]: structuredClone(g.room) } });
  assert.equal(forest(g.archive(structuredClone(restored.getPrivateRoom(g.room.id)))).length, 1);
});

for (const living of [3, 8]) test(`${living} living at the fixed boundary cannot become a two-player duel from same-round final deaths`, () => {
  const g = fixture({ living });
  assert.deepEqual(forest(g.archive(g.room)), []);
});

test('binding and an ordinary same-round final elimination do not prove the actual decree execution', () => {
  const g = fixture({ execute: false });
  assert.deepEqual(forest(g.archive(g.room)), []);
});

test('suspended, wrong-scope or missing current bindings cannot award forest king', () => {
  const g = fixture();
  for (const change of [
    room => { room.current.formalLionTargets[11].byRequestId[g.requestId].status = 'suspended'; },
    room => { room.current.formalLionTargets[11].byRequestId[g.requestId].scope.roomId = 'other-room'; },
    room => { delete room.current.formalLionTargets; },
  ]) {
    const altered = structuredClone(g.room); change(altered);
    assert.deepEqual(forest(g.archive(altered)), []);
  }
});
