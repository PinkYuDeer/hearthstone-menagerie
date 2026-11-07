import test from 'node:test';
import assert from 'node:assert/strict';
import { gameplayAchievements, GAMEPLAY_ACHIEVEMENTS } from '../../lib/gameplay-achievements.mjs';
import { calcSettlement } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';

const stamp = '2026-11-07T12:00:00.000Z';
const judgeName = '当局裁判#1107';
// The rooster holder finishes 8th unless a test moves it.
function fixture({ mode = 'native', sourceId = 'p8' } = {}) {
  const god = mode === 'god', copied = mode === 'parrot';
  const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `落尘选手${index + 1}#1107` }));
  const skill = { id: 'rooster', playerId: sourceId, roleId: copied ? 7 : 24, kind: 'use', status: 'approved', automatic: true, payload: {},
    ...(god ? { actorType: 'god', ownerId: 'god-seat' } : {}) };
  const current = { rulesVersion: '1107', rankings: players.map(player => player.id),
    picks: Object.fromEntries(players.map(player => [player.id, player.id === sourceId && !god ? skill.roleId : 2])),
    skills: [skill], battleReports: [], combatEvents: [], adjustments: {}, notes: {},
    eliminationRounds: { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 } };
  if (god) current.god = { boundPlayerId: sourceId, borrowedRoleId: 24, effectStartRound: 1 };
  if (copied) current.skills.unshift({ ...skill, id: 'copy', kind: 'copy', payload: { targetId: 'p1', copiedRoleId: 24 } });
  return { id: 'dust', phase: 'settlement', roundNumber: 2, plannedRounds: 2, workflowVersion: 2,
    players, current, rounds: [], ...(god ? { god: { id: 'god-seat', name: judgeName } } : {}) };
}
function archive(room) {
  const { results, trace } = calcSettlement(room);
  const round = { ...structuredClone(room.current), number: room.roundNumber, confirmedAt: stamp, results, skillTrace: trace };
  if (room.current.god) {
    const bound = results.find(result => result.playerId === room.current.god.boundPlayerId);
    round.godResult = { ...structuredClone(bound), kind: 'god', playerId: room.god.id, judgeName: room.god.name,
      boundPlayerId: room.current.god.boundPlayerId, borrowedRoleId: 24 };
  }
  room.rounds.push(round);
  return room;
}
const winners = room => gameplayAchievements(room).filter(item => item.id === 'eight_sided_dust').map(item => item.name);

test('八面落尘 is registered as a gameplay achievement', () => {
  assert.equal(GAMEPLAY_ACHIEVEMENTS.eight_sided_dust.title, '八面落尘');
});

for (const mode of ['native', 'parrot', 'god']) test(`${mode} rooster holder finishing 8th earns 八面落尘`, () => {
  const room = archive(fixture({ mode }));
  assert.deepEqual(winners(room), [mode === 'god' ? judgeName : room.players[7].name]);
});

test('7th place, a non-holder in 8th, or a concession do not earn it', () => {
  assert.deepEqual(winners(archive(fixture({ sourceId: 'p7' }))), []);
  const other = fixture({ sourceId: 'p1' });
  assert.deepEqual(winners(archive(other)), []);
  const conceded = fixture();
  conceded.current.concededPlayerIds = ['p8'];
  assert.deepEqual(winners(archive(conceded)), []);
});

test('a skunk turning 信 −8 into +8 still unlocks it', () => {
  const room = fixture();
  room.current.picks.p3 = 12;
  room.current.skills.push({ id: 'skunk', playerId: 'p3', roleId: 12, kind: 'use', status: 'approved', payload: { targetId: 'p8' } });
  archive(room);
  assert.equal(room.rounds[0].results.find(result => result.playerId === 'p8').skillScore, 8);
  assert.deepEqual(winners(room), [room.players[7].name]);
});

test('set_concession is judge-only and reversible', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '落尘裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `落尘实战${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '八面落尘', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, [2, 3, 4, 6, 8, 9, 10, 24][index]]));
  act(judge, 'start_game');
  assert.throws(() => act(actors[0], 'set_concession', { playerId: ids[7], conceded: true }), error => error.status === 403);
  assert.throws(() => act(judge, 'set_concession', { playerId: ids[7], conceded: 'yes' }), /投降出局/);
  act(judge, 'set_concession', { playerId: ids[7], conceded: true });
  assert.deepEqual(room().current.concededPlayerIds, [ids[7]]);
  act(judge, 'set_concession', { playerId: ids[7], conceded: false });
  assert.deepEqual(room().current.concededPlayerIds, []);
});
