import test from 'node:test';
import assert from 'node:assert/strict';
import { ANIMAL_ROLE_COUNT, applySkill, calcSettlement, validateSkillRequest, finishedGameRoundFor, skillNotices, pufferfishSettlementOrder, pufferfishExplosionState } from '../../lib/skills.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture(picks = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { workflowVersion: 2, phase: 'pregame', roundNumber: 2, rounds: [], players, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], current: {
    picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? 1])), rankings: players.map(p => p.id), skills: [], combatEvents: [], adjustments: {},
  } };
}
function approve(room, playerId, payload = {}, metadata = {}) {
  const input = { playerId, payload, ...metadata };
  const skill = { ...input, ...validateSkillRequest(room, input), id: `skill-${room.current.skills.length}`, status: 'approved' };
  room.current.skills.push(skill); applySkill(room, skill); return skill;
}
const predictions = room => room.players.map((player, i) => ({ playerId: player.id, rank: i + 1 }));
const scores = room => Object.fromEntries(calcSettlement(room).results.map(result => [result.playerId, result]));

function game(roles) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '新增动物裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `选手${i + 1}`, role: 'player' }));
  let state = engine.createRoom(judge.token, { title: '新增动物规则回归', plannedRounds: 1 });
  const action = (actor, type, payload = {}) => (state = engine.action(state.id, actor.token, { type, ...payload, revision: state.revision }));
  actors.forEach((actor, i) => action(actor, 'join', { seat: i + 1 }));
  const ids = state.players.map(p => p.id);
  const all = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, i) => i + 1);
  const banned = all.filter(role => !roles.includes(role)).slice(0, 8);
  action(judge, 'begin_ban');
  actors.forEach((actor, i) => action(actor, 'ban', { roles: [banned[i]] }));
  const available = all.filter(role => !banned.includes(role) && ![1, 14].includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  const stream = [8, 7, 6, 5, 4, 3, 2].map(max => max - 1);
  for (let i = available.length - 1; i > 0; i--) {
    const next = available.indexOf(desired[i]); stream.push(next);
    [available[i], available[next]] = [available[next], available[i]];
  }
  engine.randomInt = () => stream.shift();
  action(judge, 'advance'); action(judge, 'advance');
  assert.deepEqual(ids.map(id => state.current.picks[id]), roles);
  return { engine, judge, actors, ids, action, get room() { return state; }, get raw() { return engine.rooms[state.id]; } };
}

function reflect(g, actorIndex, targetIndex) {
  g.action(g.actors[actorIndex], 'request_skill', { payload: { targetId: g.ids[targetIndex] } });
  const id = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'resolve_skill', { requestId: id, approved: true });
  return id;
}
function explode(g, gameRound = 10) {
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound, lethal: true });
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
}

test('ranking the last protected survivor closes the blast immediately without waiting for the physical game', () => {
  const g = game([26, 11, 12, 23, 6, 8, 9, 10]);
  reflect(g, 2, 3);
  g.action(g.judge, 'start_game');
  explode(g, 8);
  assert.equal(g.room.phase, 'playing');
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [null, null]);
  g.action(g.judge, 'rank', { playerId: g.ids[1], rank: 2 });
  assert.equal(g.room.phase, 'postgame');
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [g.ids[3], g.ids[1]]);
  assert.equal(new Set(g.room.current.rankings).size, 8);
  assert.deepEqual(g.room.current.pufferfishPreRankings, g.ids);
});

test('recipient reflection saves only that living player, makes them champion and pays one non-score reward', () => {
  const g = game([26, 2, 12, 4, 6, 8, 9, 10]);
  const reflection = reflect(g, 2, 4);
  g.action(g.judge, 'start_game');
  explode(g);
  const expected = [g.ids[4], g.ids[1], g.ids[2], g.ids[3], g.ids[5], g.ids[6], g.ids[7], g.ids[0]];
  assert.equal(g.room.phase, 'postgame');
  assert.deepEqual(g.room.current.rankings, expected);
  assert.deepEqual(g.room.current.pufferfishSurvivingPlayerIds, [g.ids[4]]);
  assert.equal(g.room.current.pufferfishReversed, false);
  assert.equal(g.room.current.eliminationRounds[g.ids[4]], undefined);
  assert.equal(g.room.current.eliminationRounds[g.ids[1]], 10);
  const result = calcSettlement(g.raw);
  assert.equal(result.results.find(item => item.playerId === g.ids[4]).rank, 1);
  const rewards = result.trace.filter(entry => entry.requestId === reflection && entry.nonScoreReflection);
  assert.deepEqual(rewards.map(entry => entry.delta), [0.5]);
  assert.equal(rewards[0].reflectedPlayerId, g.ids[4]);
  assert.match(g.room.current.notices.find(item => item.roleId === 26).summary, /幸存/);
});

test('confirmed settlement uses corrected blast placements for both base points and deer linkage', () => {
  const g = game([26, 11, 4, 6, 8, 9, 10, 16]);
  const [, winner, deer, target] = g.ids;
  g.action(g.actors[2], 'request_skill', { payload: { targetId: target } });
  g.action(g.judge, 'resolve_skill', { requestId: g.room.current.skills.at(-1).id, approved: true });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_combat', { killerId: winner, victimId: g.ids[0], gameRound: 9, lethal: true });
  const preBlast = [winner, target, deer, ...g.ids.slice(4), g.ids[0]];
  g.action(g.judge, 'record_pufferfish_order', { rankings: preBlast });
  assert.deepEqual(g.room.current.rankings.slice(0, 3), [winner, target, deer]);
  g.action(g.judge, 'rank', { rank: 3, playerId: null });
  g.action(g.judge, 'rank', { rank: 2, playerId: deer });
  g.action(g.judge, 'rank', { rank: 3, playerId: target });
  g.action(g.judge, 'prepare_settlement');
  g.action(g.judge, 'confirm_settlement');
  const [round] = g.room.rounds;
  assert.deepEqual(round.pufferfishPreRankings, preBlast);
  assert.deepEqual(round.rankings.slice(0, 3), [winner, deer, target]);
  const { rank, baseScore, skillScore, finalScore, trace } = round.results.find(result => result.playerId === deer);
  assert.deepEqual({ rank, baseScore, skillScore, finalScore }, { rank: 2, baseScore: 7, skillScore: -1, finalScore: 6 });
  assert.equal(trace[0].delta, -1);
});

test('a skunk can save itself without earning a separate non-score reward', () => {
  const g = game([26, 2, 12, 4, 6, 8, 9, 10]);
  const reflection = reflect(g, 2, 2);
  g.action(g.judge, 'start_game'); explode(g);
  assert.equal(g.room.current.rankings[0], g.ids[2]);
  assert.ok(!calcSettlement(g.raw).trace.some(entry => entry.requestId === reflection && entry.nonScoreReflection));
});

test('a protected player already eliminated before the blast is never revived or rewarded', () => {
  const g = game([26, 2, 12, 4, 6, 8, 9, 10]);
  const reflection = reflect(g, 2, 4);
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_elimination', { playerId: g.ids[4] });
  explode(g);
  assert.deepEqual(g.room.current.pufferfishSurvivingPlayerIds, []);
  assert.equal(g.room.current.rankings[7], g.ids[4]);
  assert.ok(!calcSettlement(g.raw).trace.some(entry => entry.requestId === reflection && entry.nonScoreReflection));
});

test('bear and reflected recipient continue playing, final settlement preserves the winner and later skill facts', () => {
  const g = game([26, 11, 12, 23, 6, 8, 9, 10]);
  reflect(g, 2, 3);
  g.action(g.actors[3], 'request_skill', { payload: { gameRound: 6 } });
  g.action(g.judge, 'start_game');
  explode(g, 8);
  assert.equal(g.room.phase, 'playing');
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [null, null]);
  assert.equal(finishedGameRoundFor(g.raw), undefined);
  const owl = g.room.current.skills.find(skill => skill.roleId === 23);
  g.action(g.judge, 'record_skill_battle', { skillRequestId: owl.id, gameRound: 10, opponentId: g.ids[1], outcome: 'win' });
  g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[1], gameRound: 12, lethal: true });
  g.action(g.judge, 'record_elimination', { playerId: g.ids[1] });
  assert.equal(finishedGameRoundFor(g.raw), 12);
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [g.ids[3], g.ids[1]]);
  const result = calcSettlement(g.raw);
  assert.equal(result.results.find(item => item.playerId === g.ids[3]).rank, 1);
  assert.equal(result.results.find(item => item.playerId === g.ids[3]).skillScore, -0.5, 'continuing night bonus still reflects as an animal score');
  assert.throws(() => g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[1], gameRound: 13, lethal: false }), error => error.status === 409);
  assert.deepEqual(pufferfishSettlementOrder(g.raw, g.ids), g.room.current.rankings);
  assert.equal(projectRoom(g.raw, { playerId: g.ids[3] }).current.notices.find(item => item.roleId === 26).survivingPlayerIds.length, 2);
});

for (const layers of [1, 2, 3]) test(`${layers} layers on a living recipient alternate survival with fixed source order and backlash`, () => {
  const state = fixture({ p1: 26, p2: 12, p3: 7 });
  approve(state, 'p1');
  state.current.pufferfishLivingPlayerIds = state.players.slice(1).map(player => player.id);
  const native = approve(state, 'p2', { targetId: 'p4' });
  let copied, god;
  if (layers >= 2) {
    approve(state, 'p3', { mode: 'copy', targetId: 'p2' });
    copied = approve(state, 'p3', { mode: 'use', targetId: 'p4' });
  }
  if (layers === 3) {
    state.god = { id: 'god-seat' };
    state.current.god = { borrowedRoleId: 12, boundPlayerId: 'p5', effectStartRound: 1 };
    god = approve(state, 'p5', { targetId: 'p4' }, { actorType: 'god', ownerId: 'god-seat' });
  }
  state.current.combatEvents.push({ id: 'blast', killerId: 'p6', victimId: 'p1', gameRound: 10, lethal: true });
  state.current.pufferfishPreviousRankings = Array(8).fill(null);
  state.current.pufferfishPreRankings = [...state.current.rankings];
  state.current.rankings = pufferfishSettlementOrder(state, state.current.rankings, { preserveSurvivorRanks: false });
  const effect = pufferfishExplosionState(state);
  assert.deepEqual(effect.protectedPlayerIds, layers % 2 ? ['p4'] : []);
  assert.equal(effect.reversed, false);
  const result = calcSettlement(state);
  const entries = result.trace.filter(entry => entry.nonScoreReflection);
  const ids = [native, copied, god].filter(Boolean).map(skill => skill.id);
  assert.deepEqual(entries.map(entry => entry.requestId), ids);
  assert.deepEqual(entries.map(entry => entry.delta), layers === 1 ? [0.5] : layers === 2 ? [-0.5, 0.5] : [0.5, -0.5, 0.5]);
});

test('source reversal and recipient protection coexist without reversing the protected player', () => {
  const state = fixture({ p1: 26, p2: 12, p3: 7 });
  approve(state, 'p1');
  state.current.pufferfishLivingPlayerIds = state.players.slice(1).map(player => player.id);
  approve(state, 'p2', { targetId: 'p1' });
  approve(state, 'p3', { mode: 'copy', targetId: 'p2' });
  approve(state, 'p3', { mode: 'use', targetId: 'p4' });
  state.current.combatEvents.push({ id: 'blast', killerId: 'p6', victimId: 'p1', gameRound: 10, lethal: true });
  const original = [...state.current.rankings];
  state.current.pufferfishPreviousRankings = Array(8).fill(null);
  state.current.rankings = pufferfishSettlementOrder(state, original, { preserveSurvivorRanks: false });
  assert.deepEqual(state.current.rankings, ['p4', 'p8', 'p7', 'p6', 'p5', 'p3', 'p2', 'p1']);
  assert.equal(pufferfishExplosionState(state).reversed, true);
});

test('first-game God reflection starts at round nine and cannot save an earlier victim', () => {
  for (const round of [8, 9]) {
    const state = fixture({ p1: 26, p2: 12 });
    approve(state, 'p1');
    state.roundNumber = 1;
    state.god = { id: 'god-seat' };
    state.current.god = { borrowedRoleId: 12, boundPlayerId: 'p5', effectStartRound: 9 };
    approve(state, 'p5', { targetId: 'p4' }, { actorType: 'god', ownerId: 'god-seat' });
    state.current.combatEvents.push({ id: 'blast', killerId: 'p6', victimId: 'p1', gameRound: round, lethal: true });
    assert.deepEqual(pufferfishExplosionState(state).protectedPlayerIds, round === 8 ? [] : ['p4']);
  }
});

test('removing a confirmed blast restores rankings, inferred elimination times and playing phase', () => {
  const g = game([26, 2, 12, 4, 6, 8, 9, 10]);
  reflect(g, 2, 4); g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_elimination', { playerId: g.ids[7] });
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[7], gameRound: 6 });
  const before = [...g.room.current.rankings];
  explode(g);
  const eventId = g.room.current.combatEvents.at(-1).id;
  g.action(g.judge, 'remove_combat', { eventId });
  assert.equal(g.room.phase, 'playing');
  assert.deepEqual(g.room.current.rankings, before);
  assert.deepEqual(g.room.current.eliminationRounds, { [g.ids[7]]: 6 });
  assert.equal(g.room.current.pufferfishPlayerId, undefined);
  assert.equal(finishedGameRoundFor(g.raw), undefined);
  assert.ok(!g.room.current.notices.some(notice => notice.roleId === 26));
});

test('judge can correct a reflected recipient after the blast and the room immediately recomputes survival', () => {
  const g = game([26, 2, 12, 4, 6, 8, 9, 10]);
  const id = reflect(g, 2, 4); g.action(g.judge, 'start_game'); explode(g);
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { targetId: g.ids[0] } });
  assert.deepEqual(g.room.current.pufferfishSurvivingPlayerIds, []);
  assert.equal(g.room.current.pufferfishReversed, true);
  assert.deepEqual(g.room.current.rankings, [...g.ids.slice(1).reverse(), g.ids[0]]);
  assert.equal(g.room.current.eliminationRounds[g.ids[4]], 10);
  g.action(g.judge, 'revise_skill', { requestId: id, payload: { targetId: g.ids[3] } });
  assert.equal(g.room.current.rankings[0], g.ids[3]);
  assert.equal(g.room.current.eliminationRounds[g.ids[3]], undefined);
  assert.equal(g.room.current.pufferfishReversed, false);
});

for (const mode of ['native', 'parrot', 'god']) test(`${mode} pufferfish uses the actual skill subject for reversal and survives only on other recipients`, () => {
  const state = fixture({ p1: mode === 'parrot' ? 7 : mode === 'god' ? 1 : 26, p2: 12, p3: mode === 'god' ? 1 : 26 });
  if (mode === 'god') {
    state.god = { id: 'god-seat' };
    state.current.god = { borrowedRoleId: 26, boundPlayerId: 'p1', effectStartRound: 1 };
  }
  if (mode === 'parrot') approve(state, 'p1', { mode: 'copy', targetId: 'p3' });
  approve(state, 'p1', mode === 'parrot' ? { mode: 'use' } : {}, mode === 'god' ? { actorType: 'god', ownerId: 'god-seat' } : {});
  const reflection = approve(state, 'p2', { targetId: 'p4' });
  state.current.combatEvents.push({ id: 'blast', killerId: 'p6', victimId: 'p1', gameRound: 10, lethal: true });
  assert.deepEqual(pufferfishExplosionState(state).protectedPlayerIds, ['p4']);
  assert.equal(pufferfishExplosionState(state).reversed, false);
  reflection.payload.targetId = 'p1';
  assert.equal(pufferfishExplosionState(state).reversed, true);
  assert.deepEqual(pufferfishExplosionState(state).protectedPlayerIds, []);
});

test('multiple survivors cannot register later combat until the judge confirms the blast order', () => {
  const g = game([26, 11, 12, 4, 6, 8, 9, 10]);
  reflect(g, 2, 3); g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound: 8, lethal: true });
  assert.throws(() => g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[1], gameRound: 9, lethal: false }), error => error.status === 409);
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[1], gameRound: 9, lethal: false });
});


test('copied pufferfish survives the first blast, triggers again and can have that death withdrawn', () => {
  const g = game([26, 11, 12, 7, 6, 8, 9, 10]);
  reflect(g, 2, 3);
  g.action(g.actors[3], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  g.action(g.judge, 'start_game'); explode(g, 8);
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[3], gameRound: 10, lethal: true });
  const secondId = g.room.current.combatEvents.at(-1).id;
  assert.equal(g.room.phase, 'postgame');
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [g.ids[1], g.ids[3]]);
  assert.equal(finishedGameRoundFor(g.raw), 10);
  assert.equal(g.room.current.notices.filter(notice => notice.roleId === 26).length, 2);
  const rewards = calcSettlement(g.raw).trace.filter(entry => entry.nonScoreReflection);
  assert.deepEqual(rewards.map(entry => entry.effectRound), [8, 10]);
  assert.deepEqual(rewards.map(entry => entry.delta), [0.5, 0.5]);
  g.action(g.judge, 'remove_combat', { eventId: secondId });
  assert.equal(g.room.phase, 'playing');
  assert.deepEqual(g.room.current.rankings.slice(0, 2), [null, null]);
  assert.equal(finishedGameRoundFor(g.raw), undefined);
  assert.equal(g.room.current.eliminationRounds[g.ids[3]], undefined);
});

test('source-only reversal corrections preserve the places earned by surviving players', () => {
  const g = game([26, 11, 12, 23, 7, 8, 9, 10]);
  const reflected = reflect(g, 2, 3);
  g.action(g.actors[3], 'request_skill', { payload: { gameRound: 6 } });
  g.action(g.actors[4], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[2] } });
  g.action(g.actors[4], 'request_skill', { payload: { mode: 'use', targetId: g.ids[0] } });
  const source = g.room.current.skills.at(-1).id;
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_elimination', { playerId: g.ids[7] });
  explode(g, 8);
  g.action(g.judge, 'record_combat', { killerId: g.ids[3], victimId: g.ids[1], gameRound: 12, lethal: true });
  g.action(g.judge, 'record_elimination', { playerId: g.ids[1] });
  const top = g.room.current.rankings.slice(0, 2);
  g.raw.phase = 'postgame';
  g.action(g.judge, 'revise_skill', { requestId: source, payload: { targetId: g.ids[7] } });
  assert.deepEqual(g.room.current.rankings.slice(0, 2), top);
  assert.equal(g.room.phase, 'postgame');
  assert.equal(g.room.current.pufferfishReversed, false);
  assert.ok(reflected);
});

test('an explicit legacy living roster never revives absent players', () => {
  const state = fixture({ p1: 26, p2: 12 });
  approve(state, 'p1'); approve(state, 'p2', { targetId: 'p4' });
  state.current.combatEvents.push({ id: 'legacy', killerId: 'p3', victimId: 'p1', gameRound: 10, lethal: true, alivePlayerIds: ['p3'] });
  const effect = pufferfishExplosionState(state);
  assert.deepEqual(effect.alivePlayerIds, ['p3']);
  assert.deepEqual(effect.protectedPlayerIds, []);
  assert.ok(!calcSettlement(state).trace.some(entry => entry.nonScoreReflection));
});

test('changing the earliest pufferfish death invalidates its old registration snapshot', () => {
  const g = game([26, 11, 12, 7, 6, 8, 9, 10]);
  reflect(g, 2, 3);
  g.action(g.actors[3], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  g.action(g.judge, 'start_game'); explode(g, 8);
  const firstId = g.room.current.combatEvents.at(-1).id;
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[3], gameRound: 10, lethal: true });
  g.action(g.judge, 'remove_combat', { eventId: firstId });
  assert.equal(g.room.current.pufferfishPlayerId, g.ids[3]);
  assert.equal(g.room.current.pufferfishEndedRound, 10);
  assert.equal(g.room.current.pufferfishPreRankings, undefined);
  assert.ok(!g.room.current.pufferfishLivingPlayerIds.includes(g.ids[3]));
  g.action(g.judge, 'record_pufferfish_order', { rankings: g.ids });
  assert.equal(new Set(g.room.current.rankings).size, 8);
  assert.equal(g.room.current.rankings.length, 8);
});


test('an earlier death of the same pufferfish invalidates the event snapshot and includes later casualties', () => {
  const g = game([26, 11, 12, 23, 6, 8, 9, 10]);
  reflect(g, 2, 3);
  g.action(g.actors[3], 'request_skill', { payload: { gameRound: 6 } });
  g.action(g.judge, 'start_game');
  g.action(g.judge, 'record_elimination', { playerId: g.ids[7] });
  g.action(g.judge, 'set_elimination_round', { playerId: g.ids[7], gameRound: 9 });
  explode(g, 10);
  g.action(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[0], gameRound: 8, lethal: true });
  assert.equal(g.room.current.pufferfishEndedRound, 8);
  assert.equal(g.room.current.pufferfishEventId, g.room.current.combatEvents.at(-1).id);
  assert.equal(g.room.current.pufferfishPreRankings, undefined);
  assert.ok(g.room.current.pufferfishLivingPlayerIds.includes(g.ids[7]));
});
