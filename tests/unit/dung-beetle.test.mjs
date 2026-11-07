import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, GOD_ROLE_ID, validateSkillRequest, applySkill, skillStageFor, skillUseLimit, calcSettlement } from '../../lib/skills.mjs';
import { postgameBeetleChecks, postgamePreparation } from '../../lib/postgame.mjs';
import { dungBeetleVoteScore, dungBeetleTierScore, dungBeetleVoters, DUNG_BEETLE_VOTER_COUNT } from '../../lib/dung-beetle.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

const BEETLE = roleIdForAnimal('dung-beetle');
const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];

// Default final order: p2, p3, p1 (beetle, third), p4, then p5-p8.
function room({ picks = {}, rankings = ['p2', 'p3', 'p1', 'p4', 'p5', 'p6', 'p7', 'p8'], god = null, roundNumber = 2 } = {}) {
  const players = ids.map((id, index) => ({ id, name: `选手${index + 1}`, number: index + 1 }));
  return { players, roundNumber, rounds: [], phase: 'postgame', workflowVersion: 2,
    god: { id: 'god-room', name: '主裁', roleId: GOD_ROLE_ID },
    current: { picks: Object.fromEntries(ids.map(id => [id, picks[id] ?? 8])), bans: {}, rankings, skills: [], combatEvents: [],
      battleReports: [], adjustments: {}, eliminationRounds: Object.fromEntries(rankings.slice(1).map((id, index) => [id, 20 - index])),
      god: god ?? { borrowedRoleId: null, boundPlayerId: null } } };
}

function declare(r, request) {
  const skill = { id: `s${r.current.skills.length}`, ...request, ...validateSkillRequest(r, request), status: 'approved' };
  r.current.skills.push(skill);
  applySkill(r, skill);
  return skill;
}

// Votes in voter order: God first, then final places 1-4.
function vote(r, skill, votes) {
  r.current.dungBeetleVotes ??= [];
  dungBeetleVoters(r).forEach((voter, index) => {
    if (votes[index] == null) return;
    r.current.dungBeetleVotes.push({ id: `${skill.id}-${voter.voterId}`, skillRequestId: skill.id, voterId: voter.voterId, voterKind: voter.kind, vote: votes[index] });
  });
}

const result = (r, id) => calcSettlement(r).results.find(item => item.playerId === id);
const entries = (r, requestId) => calcSettlement(r).trace.filter(entry => entry.requestId === requestId);

test('dung beetle is animal 32, a single postgame declaration of its own tavern tier', () => {
  assert.equal(BEETLE, 32);
  assert.equal(ROLE_NAMES[BEETLE], '蜣螂');
  const r = room({ picks: { p1: BEETLE } });
  for (const tavernTier of [0, 7, undefined, 2.5]) assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { tavernTier } }), /酒馆等级/);
  const skill = declare(r, { playerId: 'p1', payload: { tavernTier: '3' } });
  assert.equal(skill.payload.tavernTier, 3);
  assert.equal(skillStageFor(r, skill), 'post');
  assert.equal(skillUseLimit(r, skill), 1);
  assert.deepEqual(skill.targetIds, []);
  assert.throws(() => validateSkillRequest(r, { playerId: 'p1', payload: { tavernTier: 4 } }), /只能发动一次/);
});

test('vote and tier score tables follow the frozen rules', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(dungBeetleVoteScore), [-1.5, -1.5, 0, 2, 2, 2]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(dungBeetleTierScore), [1.5, 1.5, 1.5, 0.5, 0.5, 0]);
  assert.equal(DUNG_BEETLE_VOTER_COUNT, 5);
  for (const [tier, votes, expected] of [
    [3, [true, true, true, true, false], 3.5],
    [6, [true, false, false, false, false], -1.5],
    [5, [true, true, false, false, false], 0.5],
  ]) {
    const r = room({ picks: { p1: BEETLE } });
    const skill = declare(r, { playerId: 'p1', payload: { tavernTier: tier } });
    vote(r, skill, votes);
    assert.equal(result(r, 'p1').skillScore, expected, `tier ${tier}`);
    const trace = entries(r, skill.id);
    assert.equal(trace.length, 2, 'vote score and tier score are separate entries');
    assert.match(trace[0].label, /上帝主裁/);
    for (const id of ['p2', 'p3', 'p4', 'p5']) assert.equal(result(r, id).skillScore, 0, 'opponents are unchanged');
  }
});

test('voters are God plus final places 1-4; the beetle votes only when it is top four', () => {
  const r = room({ picks: { p1: BEETLE } });
  assert.deepEqual(dungBeetleVoters(r).map(voter => [voter.kind, voter.voterId]), [['god', 'god-room'], ['player', 'p2'], ['player', 'p3'], ['player', 'p1'], ['player', 'p4']]);
  const low = room({ picks: { p1: BEETLE }, rankings: ['p2', 'p3', 'p4', 'p5', 'p6', 'p1', 'p7', 'p8'] });
  assert.deepEqual(dungBeetleVoters(low).map(voter => voter.voterId), ['god-room', 'p2', 'p3', 'p4', 'p5']);
});

test('all five votes are mandatory before settlement; an incomplete ballot never scores', () => {
  const r = room({ picks: { p1: BEETLE } });
  const skill = declare(r, { playerId: 'p1', payload: { tavernTier: 4 } });
  vote(r, skill, [true, true, true, true, null]);
  let [check] = postgameBeetleChecks(r);
  assert.equal(check.status, 'waiting');
  assert.deepEqual(check.missingVoterIds, ['p4']);
  assert.equal(postgamePreparation(r).beetleReady, false);
  assert.equal(postgamePreparation(r).ready, false);
  assert.equal(postgamePreparation(r).hasPostgame, true);
  const pending = entries(r, skill.id);
  assert.equal(pending[0].delta, 0);
  assert.match(pending[0].label, /尚未完成/);
  assert.equal(result(r, 'p1').skillScore, 0.5, 'only the registered tier scores');
  vote(r, skill, [null, null, null, null, false]);
  [check] = postgameBeetleChecks(r);
  assert.equal(check.status, 'approved');
  assert.equal(check.yesCount, 4);
  assert.equal(check.tavernTier, 4);
  assert.equal(postgamePreparation(r).ready, true);
  assert.equal(result(r, 'p1').skillScore, 2.5);
  // A changed top four makes the new voter's ballot mandatory again.
  r.current.rankings = ['p2', 'p3', 'p1', 'p5', 'p4', 'p6', 'p7', 'p8'];
  assert.deepEqual(postgameBeetleChecks(r)[0].missingVoterIds, ['p5']);
});

test('a parrot copy is its own subject with its own votes and tier', () => {
  const r = room({ picks: { p1: BEETLE, p2: 7 } });
  const original = declare(r, { playerId: 'p1', payload: { tavernTier: 3 } });
  declare(r, { playerId: 'p2', roleId: 7, kind: 'copy', payload: { mode: 'copy', targetId: 'p1' } });
  const copy = declare(r, { playerId: 'p2', roleId: 7, kind: 'use', payload: { mode: 'use', copiedRoleId: BEETLE, tavernTier: 6 } });
  vote(r, original, [true, true, true, false, false]);
  vote(r, copy, [false, false, false, false, true]);
  assert.equal(postgameBeetleChecks(r).length, 2);
  assert.equal(result(r, 'p1').skillScore, 3.5);
  assert.equal(result(r, 'p2').skillScore, -1.5);
});

test('God symbiosis judges the bound player; God still casts the God vote', () => {
  const r = room({ god: { borrowedRoleId: BEETLE, boundPlayerId: 'p4', effectStartRound: 1 } });
  const skill = declare(r, { actorType: 'god', ownerId: 'god-room', playerId: 'p4', roleId: BEETLE, payload: { tavernTier: 2 } });
  const [check] = postgameBeetleChecks(r);
  assert.equal(check.kind, 'god');
  assert.equal(check.subjectId, 'p4');
  assert.deepEqual(check.voters.map(voter => voter.voterId), ['god-room', 'p2', 'p3', 'p1', 'p4']);
  vote(r, skill, [true, false, true, false, true]);
  assert.equal(result(r, 'p4').skillScore, 3.5);
  assert.ok(entries(r, skill.id).every(entry => entry.actorType === 'god' && /上帝共生/.test(entry.label)));
  // First game: a host already out before round nine has no comp to judge.
  const first = room({ roundNumber: 1, rankings: ['p2', 'p3', 'p1', 'p5', 'p6', 'p7', 'p8', 'p4'],
    god: { borrowedRoleId: BEETLE, boundPlayerId: 'p4', effectStartRound: 9 } });
  first.current.eliminationRounds.p4 = 8;
  declare(first, { actorType: 'god', ownerId: 'god-room', playerId: 'p4', roleId: BEETLE, payload: { tavernTier: 2 } });
  const [inactive] = postgameBeetleChecks(first);
  assert.equal(inactive.required, false);
  assert.equal(inactive.status, 'approved');
  assert.equal(result(first, 'p4').skillScore, 0);
});

test('skunk reverses each entry separately and takes half; votes and tier stay facts', () => {
  const r = room({ picks: { p1: BEETLE, p5: 12 } });
  declare(r, { playerId: 'p5', payload: { targetId: 'p1' } });
  const skill = declare(r, { playerId: 'p1', payload: { tavernTier: 3 } });
  vote(r, skill, [true, true, true, true, false]);
  assert.equal(result(r, 'p1').skillScore, -3.5);
  assert.equal(result(r, 'p5').skillScore, -1.75);
  assert.deepEqual(entries(r, skill.id).filter(entry => entry.playerId === 'p1').map(entry => entry.delta), [-2, -1.5]);
  const low = room({ picks: { p1: BEETLE, p5: 12 } });
  declare(low, { playerId: 'p5', payload: { targetId: 'p1' } });
  const lowSkill = declare(low, { playerId: 'p1', payload: { tavernTier: 6 } });
  vote(low, lowSkill, [true, false, false, false, false]);
  assert.equal(result(low, 'p1').skillScore, 1.5);
  assert.equal(result(low, 'p5').skillScore, 0.75);
});

test('a turtle recipient halves both gains and is immune to the vote penalty', () => {
  const r = room({ picks: { p4: 5 }, god: { borrowedRoleId: BEETLE, boundPlayerId: 'p4', effectStartRound: 1 } });
  r.current.skills.push({ id: 'turtle', playerId: 'p4', roleId: 5, kind: 'use', status: 'approved', automatic: true, payload: {} });
  const skill = declare(r, { actorType: 'god', ownerId: 'god-room', playerId: 'p4', roleId: BEETLE, payload: { tavernTier: 3 } });
  vote(r, skill, [true, true, true, false, false]);
  assert.equal(result(r, 'p4').skillScore, 1.75);
  r.current.dungBeetleVotes = [];
  vote(r, skill, [false, false, false, false, true]);
  assert.equal(result(r, 'p4').skillScore, 0.75, 'the −1.5 vote score is immune; the tier +1.5 is halved');
});

function engineGame() {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '蜣螂裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `蜣螂选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '推粪球', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const players = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(players.map((id, index) => [id, [BEETLE, 2, 3, 4, 8, 9, 10, 13][index]]));
  return { engine, judge, actors, players, room, act };
}

test('engine: declaration, judge-confirmed tier, five named votes gate settlement', () => {
  const g = engineGame();
  const [beetle, second, third, fourth, fifth] = g.players;
  g.act(g.judge, 'start_game');
  const order = [second, third, beetle, fourth, fifth, ...g.players.slice(5)];
  order.forEach((playerId, index) => g.act(g.judge, 'rank', { playerId, rank: index + 1 }));
  order.slice(1).forEach((playerId, index) => g.act(g.judge, 'set_elimination_round', { playerId, gameRound: 20 - index }));
  g.act(g.judge, 'finish_game');
  assert.equal(g.room().phase, 'postgame');
  assert.equal(postgamePreparation(g.room()).waitingIds.includes(beetle), true);
  assert.throws(() => g.act(g.actors[0], 'request_skill', { payload: {} }), /酒馆等级/);
  g.act(g.actors[0], 'request_skill', { payload: { tavernTier: 4 } });
  const request = g.room().current.skills.find(skill => skill.playerId === beetle && skill.roleId === BEETLE);
  assert.equal(request.status, 'pending', 'the judge confirms the registered tier');
  // Voting may begin while the tier awaits confirmation.
  g.act(g.actors[1], 'cast_dung_beetle_vote', { skillRequestId: request.id, voterId: second, vote: true });
  g.act(g.judge, 'resolve_skill', { requestId: request.id, approved: true, payload: { tavernTier: 3 } });
  assert.equal(g.room().current.skills.find(skill => skill.id === request.id).payload.tavernTier, 3);
  assert.throws(() => g.act(g.judge, 'prepare_settlement'), error => error.status === 409 && /5 张记名投票.*尚缺/.test(error.message));
  const vote = (actor, voterId, value = true) => g.act(actor, 'cast_dung_beetle_vote', { skillRequestId: request.id, voterId, vote: value });
  assert.throws(() => vote(g.actors[4], fifth), error => error.status === 403, 'fifth place is not a voter');
  assert.throws(() => vote(g.actors[1], third), error => error.status === 403, 'players vote only for themselves');
  assert.throws(() => vote(g.actors[1], g.room().god.id), error => error.status === 403, 'God votes through the judge');
  assert.throws(() => g.act(g.actors[1], 'cast_dung_beetle_vote', { skillRequestId: request.id, voterId: second }), /明确投票/);
  vote(g.judge, g.room().god.id, true);
  vote(g.actors[2], third, false);
  vote(g.actors[2], third, true);
  vote(g.actors[0], beetle, false);
  vote(g.judge, fourth, true);
  const stored = g.room().current.dungBeetleVotes;
  assert.equal(stored.find(item => item.voterId === third).history.length, 1);
  assert.equal(stored.find(item => item.voterId === fourth).onBehalf, true);
  // Votes are public and named for every viewer, including non-voters.
  const outsider = g.room().players.find(player => player.id === fifth);
  const viewerRoom = projectRoom(g.room(), roomViewer(g.engine, g.room(), g.actors[4]));
  const [ballot] = viewerRoom.current.postgamePreparation.beetleChecks;
  assert.equal(ballot.yesCount, 4);
  assert.deepEqual(ballot.voters.map(voter => [voter.name, voter.vote]), [[g.room().god.name, true], ['蜣螂选手2', true], ['蜣螂选手3', true], ['蜣螂选手1', false], ['蜣螂选手4', true]]);
  assert.ok(outsider);
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room().phase, 'settlement');
  assert.equal(g.room().current.skillResults.find(item => item.playerId === beetle).skillScore, 3.5);
  assert.throws(() => vote(g.judge, fourth, false), error => error.status === 409, 'ballots close at settlement');
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room().rounds.at(-1).dungBeetleVotes.length, 5);
});
