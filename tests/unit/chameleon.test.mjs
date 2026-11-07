import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLE_NAMES, ROLE_SKILL_STAGES, CHAMELEON_OPTION_COUNT, chameleonOptionPool, drawChameleonOptions, roleForSkill,
  validateSkillRequest, applySkill, activatePassiveSkills, calcSettlement, skillStageFor, assertSkillPhase,
} from '../../lib/skills.mjs';
import { roleIdForAnimal } from '../../lib/animal-keys.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { animalStats } from '../../lib/animal-stats.mjs';
import { gameplayAchievements } from '../../lib/gameplay-achievements.mjs';

const CHAMELEON = roleIdForAnimal('chameleon');
const MOUSE = roleIdForAnimal('mouse'), WEASEL = roleIdForAnimal('weasel'), PARROT = roleIdForAnimal('parrot');
const ROOSTER = roleIdForAnimal('rooster'), TURTLE = roleIdForAnimal('turtle'), CAT = roleIdForAnimal('cat');
const SKUNK = roleIdForAnimal('skunk'), BEAR = roleIdForAnimal('bear');
const FILLER = roleIdForAnimal('elephant');

// Engine-scripted draw: indexes into the shrinking candidate pool.
function scripted(values) {
  const calls = [];
  return { calls, randomInt: n => { calls.push(n); const value = values[(calls.length - 1) % values.length]; return value % n; } };
}
const indexFor = (pool, roleId) => pool.indexOf(roleId);

function room({ picks = {}, chameleon = {}, phase = 'pregame', roundNumber = 2, god = null } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, number: i + 1 }));
  return { players, phase, workflowVersion: 2, roundNumber, rounds: [], baseScores: [9, 7, 6, 5, 4, 3, 2, 1],
    ...(god ? { god: { id: 'god-seat', name: '上帝裁判' } } : {}),
    current: { rulesVersion: '1107', picks: Object.fromEntries(players.map(p => [p.id, picks[p.id] ?? FILLER])), bans: {},
      rankings: players.map(p => p.id), skills: [], combatEvents: [], battleReports: [], adjustments: {}, notes: {},
      eliminationRounds: {}, chameleon, ...(god ? { god } : {}) } };
}
const disguise = (ownerId, roleId, extra = {}) => ({ [ownerId]: { ownerId, actorType: 'player', options: [roleId, MOUSE === roleId ? WEASEL : MOUSE, TURTLE], chosenRoleId: roleId, status: 'confirmed', ...extra } });

function declare(state, playerId, payload, kind) {
  const request = { playerId, roleId: state.current.picks[playerId], payload, ...(kind ? { kind } : {}) };
  const skill = { id: `s${state.current.skills.length}`, ...request, ...validateSkillRequest(state, request), status: 'approved' };
  state.current.skills.push(skill);
  applySkill(state, skill);
  return skill;
}
const results = state => calcSettlement(state).results.map(result => [result.playerId, result.skillScore]);

test('chameleon is animal 34 with a pregame disguise step and a pool of every other implemented animal', () => {
  assert.equal(CHAMELEON, 34);
  assert.equal(ROLE_NAMES[CHAMELEON], '变色龙');
  assert.deepEqual(ROLE_SKILL_STAGES[CHAMELEON], ['pre']);
  const pool = chameleonOptionPool();
  assert.ok(!pool.includes(CHAMELEON));
  assert.deepEqual(pool, Object.keys(ROLE_SKILL_STAGES).map(Number).filter(id => id !== CHAMELEON).sort((a, b) => a - b));
  const { randomInt, calls } = scripted([indexFor(pool, ROOSTER), 0, 0]);
  const options = drawChameleonOptions(randomInt);
  assert.equal(options.length, CHAMELEON_OPTION_COUNT);
  assert.equal(new Set(options).size, 3, 'three distinct options');
  assert.equal(options[0], ROOSTER);
  assert.deepEqual(calls, [pool.length, pool.length - 1, pool.length - 2]);
  assert.throws(() => drawChameleonOptions(() => -1), error => error.status === 500);
  // Before its disguise the chameleon has only the pregame step and no usable skill.
  const undecided = room({ picks: { p1: CHAMELEON } });
  assert.equal(skillStageFor(undecided, { playerId: 'p1', roleId: CHAMELEON }), 'pre');
  assert.throws(() => validateSkillRequest(undecided, { playerId: 'p1', roleId: CHAMELEON, payload: { targetId: 'p8' } }), /伪装三选一/);
  assert.deepEqual(pregamePreparation(undecided).participants[0], { id: 'p1', name: '选手1', kind: 'player', status: 'waiting', required: true });
  undecided.current.chameleon = { p1: { ownerId: 'p1', actorType: 'player', options: [MOUSE, WEASEL, TURTLE], chosenRoleId: MOUSE, status: 'pending' } };
  assert.equal(pregamePreparation(undecided).participants[0].status, 'pending', 'awaiting judge confirmation');
  assert.throws(() => roleForSkill(undecided, { playerId: 'p1', roleId: CHAMELEON }), /伪装三选一/, 'a pending choice grants nothing yet');
});

test('a confirmed disguise declares, is limited and settles exactly as the native animal', () => {
  const native = room({ picks: { p1: MOUSE, p3: SKUNK } });
  const disguised = room({ picks: { p1: CHAMELEON, p3: SKUNK }, chameleon: disguise('p1', MOUSE) });
  for (const state of [native, disguised]) {
    const skill = declare(state, 'p1', { targetId: 'p8' });
    assert.equal(skill.roleId, MOUSE, 'stored as the form, like a native declaration');
    assert.equal(roleForSkill(state, skill), MOUSE);
    assert.throws(() => declare(state, 'p1', { targetId: 'p7' }), /只能发动一次/);
    declare(state, 'p3', { targetId: 'p8' }); // the skunk reflects the mouse's target exactly as for a native mouse
  }
  assert.deepEqual(results(disguised), results(native));
  assert.deepEqual(calcSettlement(disguised).trace.map(entry => entry.label), calcSettlement(native).trace.map(entry => entry.label));
  assert.equal(pregamePreparation(disguised).participants[0].status, 'approved');
  // A scoring target skill: weasel +1 / −1.
  const weasel = room({ picks: { p1: CHAMELEON }, chameleon: disguise('p1', WEASEL), phase: 'postgame' });
  declare(weasel, 'p1', { targetId: 'p8' });
  assert.deepEqual(results(weasel).filter(([, score]) => score), [['p1', 1], ['p8', -1]]);
});

test('passives of the form activate as for a native holder (rooster and turtle)', () => {
  for (const form of [ROOSTER, TURTLE]) {
    const native = room({ picks: { p8: form }, phase: 'playing' });
    const disguised = room({ picks: { p8: CHAMELEON }, chameleon: disguise('p8', form), phase: 'playing' });
    activatePassiveSkills(native);
    activatePassiveSkills(disguised);
    const passive = disguised.current.skills.find(skill => skill.playerId === 'p8');
    assert.equal(passive?.status, 'approved');
    assert.equal(passive.automatic, true);
    assert.equal(passive.roleId, form);
    assert.deepEqual(results(disguised), results(native));
  }
  const pregame = room({ picks: { p8: CHAMELEON }, chameleon: disguise('p8', ROOSTER) });
  assert.equal(pregamePreparation(pregame).participants[7].status, 'approved', 'a passive form completes the pregame step');
  const bear = room({ picks: { p1: MOUSE, p2: CHAMELEON }, chameleon: disguise('p2', BEAR) });
  assert.throws(() => declare(bear, 'p1', { targetId: 'p2' }), /巨型免疫/);
});

test('a parrot copying the chameleon copies the disguised animal; the public still sees only parrot and chameleon', () => {
  const state = room({ picks: { p1: CHAMELEON, p2: PARROT }, chameleon: disguise('p1', WEASEL) });
  const copy = declare(state, 'p2', { mode: 'copy', targetId: 'p1', copiedRoleId: CHAMELEON }, 'copy');
  assert.equal(copy.payload.copiedRoleId, WEASEL);
  state.phase = 'postgame';
  const use = declare(state, 'p2', { mode: 'use', targetId: 'p7' }, 'use');
  assert.equal(roleForSkill(state, use), WEASEL);
  assert.deepEqual(results(state).filter(([, score]) => score), [['p2', 1], ['p7', -1]]);
  const outsider = projectRoom(state, { playerId: 'p5' });
  assert.equal(outsider.current.skills.find(skill => skill.id === copy.id).copiedRoleId, undefined);
  assert.equal(JSON.stringify(outsider.current.skills).includes(`"copiedRoleId":${WEASEL}`), false);
  // A disguised parrot copies like a native parrot.
  const parrot = room({ picks: { p1: CHAMELEON, p2: MOUSE }, chameleon: disguise('p1', PARROT) });
  const parrotCopy = declare(parrot, 'p1', { mode: 'copy', targetId: 'p2' }, 'copy');
  assert.equal(parrotCopy.roleId, PARROT);
  assert.equal(roleForSkill(parrot, declare(parrot, 'p1', { mode: 'use', targetId: 'p8' }, 'use')), MOUSE);
});

test('the disguise and its options stay private to the holder and judges until settlement', () => {
  const state = room({ picks: { p1: CHAMELEON }, chameleon: disguise('p1', WEASEL), phase: 'postgame' });
  const skill = declare(state, 'p1', { targetId: 'p8' });
  const outsider = projectRoom(state, { playerId: 'p5' });
  assert.deepEqual(outsider.current.chameleon, {});
  assert.equal(outsider.current.skills[0].roleId, CHAMELEON, 'the public request shows the chameleon');
  assert.equal(outsider.current.skills[0].payload, undefined);
  assert.equal(JSON.stringify(outsider).includes('"chosenRoleId"'), false);
  const holder = projectRoom(state, { playerId: 'p1' });
  assert.deepEqual(Object.keys(holder.current.chameleon), ['p1']);
  assert.equal(holder.current.skills[0].roleId, WEASEL);
  assert.equal(projectRoom(state, { isJudge: true }).current.chameleon.p1.chosenRoleId, WEASEL);
  state.phase = 'settlement';
  const revealed = projectRoom(state, { playerId: 'p5' });
  assert.equal(revealed.current.chameleon.p1.chosenRoleId, WEASEL);
  assert.equal(revealed.current.skills.find(item => item.id === skill.id).roleId, WEASEL);
});

test('God borrowing the chameleon uses its own draw; first-game effects still start from round nine', () => {
  const godState = { borrowedRoleId: CHAMELEON, boundPlayerId: 'p4', boundAtGameRound: 8, effectStartRound: 9 };
  const first = room({ roundNumber: 1, phase: 'playing', god: godState,
    chameleon: { 'god-seat': { ownerId: 'god-seat', actorType: 'god', options: [CAT, MOUSE, TURTLE], chosenRoleId: CAT, status: 'confirmed' } } });
  const request = { actorType: 'god', ownerId: 'god-seat', playerId: 'p4', roleId: CHAMELEON };
  assert.throws(() => validateSkillRequest(first, { ...request, payload: { gameRound: 7, effectiveRound: 8 } }), /不能早于/);
  const normalized = validateSkillRequest(first, { ...request, payload: { gameRound: 8, effectiveRound: 9 } });
  assert.equal(normalized.roleId, CAT);
  assert.equal(normalized.effectStartRound, 9);
  assert.doesNotThrow(() => assertSkillPhase(first, { ...request, ...normalized }));
  // A God form may duplicate a player's animal, like any chameleon form.
  first.current.picks.p2 = CAT;
  assert.equal(validateSkillRequest(first, { ...request, payload: { gameRound: 8, effectiveRound: 9 } }).roleId, CAT);
});

function archive(state, chameleon) {
  const { results: settled, trace } = calcSettlement(state);
  state.rounds.push({ ...structuredClone(state.current), number: state.roundNumber, confirmedAt: '2026-11-07T12:00:00.000Z', results: settled, skillTrace: trace, chameleon });
  return state;
}

test('statistics count a 变色龙 appearance with the points its form produced', () => {
  const state = room({ picks: { p1: CHAMELEON }, chameleon: disguise('p1', WEASEL), phase: 'settlement' });
  declare(state, 'p1', { targetId: 'p8' });
  archive(state, state.current.chameleon);
  const engine = { rooms: { r: { ...state, id: 'r', formerPlayers: [] } } };
  const chameleon = animalStats(engine, CHAMELEON).versions[0];
  assert.equal(chameleon.selections, 1);
  assert.equal(chameleon.averageSelfDelta, 1);
  assert.equal(animalStats(engine, WEASEL).versions[0].selections, 0, 'the form gets no appearance');
});

test('a chameleon disguised as the rooster earns 伪·五德鸡 and 八面落尘', () => {
  const virtues = ['文', '武', '勇', '仁'].map(virtue => ({ requestId: 'rooster', roleId: ROOSTER, playerId: 'p1', sourceId: 'p1', label: `雄鸡·五德·${virtue}：测试`, delta: 1 }));
  const faux = room({ picks: { p1: CHAMELEON }, phase: 'finished' });
  faux.current.skills = [{ id: 'rooster', playerId: 'p1', roleId: ROOSTER, kind: 'use', status: 'approved', automatic: true, payload: {} }];
  faux.rounds.push({ ...structuredClone(faux.current), number: 2, confirmedAt: '2026-11-07T12:00:00.000Z', chameleon: disguise('p1', ROOSTER),
    results: faux.players.map((player, index) => ({ playerId: player.id, rank: index + 1, finalScore: 1, trace: index ? [] : virtues })) });
  assert.deepEqual(gameplayAchievements(faux).filter(item => item.id.includes('five_virtues')).map(item => [item.name, item.id]), [['选手1', 'faux_five_virtues_rooster']]);

  const dust = room({ picks: { p8: CHAMELEON }, chameleon: disguise('p8', ROOSTER), phase: 'settlement' });
  dust.current.eliminationRounds = { p2: 20, p3: 19, p4: 18, p5: 17, p6: 16, p7: 15, p8: 14 };
  activatePassiveSkills(dust);
  archive(dust, dust.current.chameleon);
  assert.deepEqual(gameplayAchievements(dust).filter(item => item.id === 'eight_sided_dust').map(item => item.name), ['选手8']);
});

// Engine flow through real actions.
function engineFixture({ picks, randomValues, bans = {}, godWorkflowVersion = 1 }) {
  const draw = scripted(randomValues);
  const engine = new TournamentEngine({}, { godWorkflowVersion, draftWorkflowVersion: 2, randomInt: draw.randomInt });
  const judge = engine.createSession({ name: '变色龙裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `伪装选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '伪装', plannedRounds: 1 }).id;
  const current = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: current().revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  const ids = current().players.map(player => player.id);
  current().phase = 'pick';
  current().current.bans = bans;
  current().current.picks = Object.fromEntries(ids.map((id, index) => [id, picks[index]]));
  draw.calls.length = 0;
  return { engine, judge, actors, ids, current, act, draw, roomId };
}

test('engine: locked draw, holder choice, judge confirmation, secrecy and start of play', () => {
  const pool = chameleonOptionPool();
  const remaining = pool.filter(id => id !== ROOSTER);
  const values = [indexFor(pool, ROOSTER), indexFor(remaining, MOUSE), indexFor(remaining.filter(id => id !== MOUSE), TURTLE)];
  // p1 holds the chameleon; the rooster is banned and the mouse already picked by p2.
  const { engine, judge, actors, ids, current, act, draw } = engineFixture({ picks: [CHAMELEON, MOUSE, PARROT, 4, 6, 8, 9, 10], randomValues: values, bans: { [`x`]: [ROOSTER] } });
  act(judge, 'advance');
  assert.equal(current().phase, 'pregame');
  const options = current().current.chameleon[ids[0]].options;
  assert.deepEqual(options, [ROOSTER, MOUSE, TURTLE], 'ignores BANs and allows duplicates of picked animals');
  assert.equal(draw.calls.length, 3);
  // Reconnects, restores and further actions never re-roll it.
  engine.restore(engine.serialize());
  act(actors[1], 'request_skill', { payload: { targetId: ids[7] } });
  assert.deepEqual(current().current.chameleon[ids[0]].options, options);
  assert.equal(draw.calls.length, 3);

  assert.throws(() => act(judge, 'start_game'), /变色龙的伪装三选一/);
  assert.throws(() => act(actors[1], 'choose_chameleon_form', { roleId: MOUSE }), error => error.status === 409, 'only the holder has a draw');
  assert.throws(() => act(actors[0], 'choose_chameleon_form', { roleId: WEASEL }), /3 只候选动物/);
  assert.throws(() => act(actors[0], 'request_skill', { payload: { targetId: ids[7] } }), /伪装三选一/);
  act(actors[0], 'choose_chameleon_form', { roleId: TURTLE });
  act(actors[0], 'choose_chameleon_form', { roleId: MOUSE });
  assert.equal(current().current.chameleon[ids[0]].status, 'pending');
  const outsider = projectRoom(current(), { playerId: ids[4] });
  assert.deepEqual(outsider.current.chameleon, {});
  act(judge, 'choose_chameleon_form', { playerId: ids[0] });
  assert.equal(current().current.chameleon[ids[0]].status, 'confirmed');
  assert.equal(current().current.chameleon[ids[0]].chosenRoleId, MOUSE);
  assert.throws(() => act(actors[0], 'choose_chameleon_form', { roleId: TURTLE }), /已由裁判确认/);

  act(actors[0], 'request_skill', { payload: { targetId: ids[6] } });
  const mouse = current().current.skills.find(skill => skill.playerId === ids[0]);
  assert.equal(mouse.roleId, MOUSE);
  assert.equal(mouse.status, 'approved', 'scores are auto-confirmed as for a native mouse');
  assert.equal(projectRoom(current(), { playerId: ids[4] }).current.skills.find(skill => skill.id === mouse.id).roleId, CHAMELEON);
  assert.throws(() => act(judge, 'choose_chameleon_form', { playerId: ids[0], roleId: ROOSTER }), /不能再更改/);

  act(actors[2], 'request_skill', { payload: { mode: 'copy', targetId: ids[0], copiedRoleId: CHAMELEON } });
  assert.equal(current().current.skills.find(skill => skill.playerId === ids[2]).payload.copiedRoleId, MOUSE);
  act(judge, 'start_game');
  assert.equal(current().phase, 'playing');
  assert.equal(draw.calls.length, 3);
});

test('engine: the judge may pick on the holder\'s behalf, and God borrowing the chameleon gets its own draw', () => {
  const pool = chameleonOptionPool();
  const { judge, ids, current, act, draw } = engineFixture({ picks: [2, 3, 4, 6, 8, 9, 10, CHAMELEON], randomValues: [indexFor(pool, ROOSTER), 0, 0], godWorkflowVersion: 2 });
  act(judge, 'advance');
  act(judge, 'choose_chameleon_form', { playerId: ids[7], roleId: ROOSTER });
  assert.equal(current().current.chameleon[ids[7]].status, 'confirmed');
  // The chameleon is held by a player, so God cannot borrow it here; try a fresh room.
  assert.throws(() => act(judge, 'choose_god_role', { roleId: CHAMELEON }), /未被选用/);
  assert.equal(draw.calls.length, 3);

  const godRoom = engineFixture({ picks: [2, 3, 4, 6, 8, 9, 10, 11], randomValues: [indexFor(pool, CAT), 0, 0], godWorkflowVersion: 2 });
  godRoom.act(godRoom.judge, 'advance');
  godRoom.act(godRoom.judge, 'choose_god_role', { roleId: CHAMELEON });
  const godId = godRoom.current().god.id;
  assert.equal(godRoom.current().current.chameleon[godId].options[0], CAT);
  assert.equal(godRoom.current().current.chameleon[godId].actorType, 'god');
  assert.throws(() => godRoom.act(godRoom.judge, 'start_game'), /变色龙的伪装三选一/);
  godRoom.act(godRoom.judge, 'choose_chameleon_form', { god: true, roleId: CAT });
  assert.equal(godRoom.current().current.chameleon[godId].status, 'confirmed');
  const outsider = projectRoom(godRoom.current(), { playerId: godRoom.ids[0] });
  assert.deepEqual(outsider.current.chameleon, {}, 'God\'s disguise is judge-only');
  godRoom.act(godRoom.judge, 'start_game');
  assert.equal(godRoom.current().phase, 'playing');
});
