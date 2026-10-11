import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { applySkill, activatePassiveSkills, roleForSkill } from '../../lib/skills.mjs';
import { postgamePreparation, postgameCombatChecks } from '../../lib/postgame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

function game({ parrotRole = null, godCopy = false, legacy = false } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '局后核对裁判', role: 'judge' });
  const helper = engine.createSession({ name: '局后核对辅助', role: 'judge' });
  const outsider = engine.createSession({ name: '未入房裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `局后核对玩家${i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '局后击杀核对', plannedRounds: 1, settings: { postgameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  act(helper, 'join_judge');
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, [24, 18, 7, 11, 5, 2, 3, 4][i]]));
  room().current.rankings = ids;
  room().current.eliminationRounds = Object.fromEntries(ids.slice(1).map((playerId, i) => [playerId, 20 - i]));
  const add = (roleId, playerId, payload, extra = {}) => {
    const request = { id: `skill-${room().current.skills.length}`, playerId, roleId, kind: payload.mode === 'copy' ? 'copy' : 'use', payload, status: 'approved', ...extra };
    room().current.skills.push(request);
    applySkill(room(), request);
    return request.id;
  };
  const spiderId = add(18, ids[1], { targetId: ids[7] });
  if (parrotRole) {
    add(7, ids[2], { mode: 'copy', targetId: ids[parrotRole === 24 ? 0 : 1] });
    if (parrotRole === 18) add(7, ids[2], { mode: 'use', targetId: ids[6] });
  }
  if (godCopy) {
    room().current.picks[ids[2]] = 1;
    room().current.god = { ...room().current.god, borrowedRoleId: 7, boundPlayerId: ids[6], effectStartRound: 9, boundAtGameRound: 8 };
    add(7, ids[6], { mode: 'copy', targetId: ids[0] }, { actorType: 'god', ownerId: room().god.id });
  }
  room().phase = 'playing';
  activatePassiveSkills(room());
  if (legacy) room().workflowVersion = 1;
  const skillId = (index = 0, god = false) => room().current.skills.find(request => request.kind !== 'copy' && request.playerId === ids[index] && (request.actorType === 'god') === god && roleForSkill(room(), request) === 24)?.id;
  // Preserve an old already-confirmed armor report while focusing these fixtures on Ren/poison.
  room().current.battleReports.push({ id: 'prior-armor', skillRequestId: skillId(), playerId: ids[0], subjectId: ids[0],
    actorType: 'player', ownerId: ids[0], roleId: 24, metric: 'armored_win', gameRound: 20, armor: 0, status: 'approved' });
  const checks = () => postgameCombatChecks(room());
  const confirm = (requestId, noTrigger) => act(judge, 'submit_postgame_combat_check', { skillRequestId: requestId, noTrigger });
  const confirmAll = () => checks().forEach(check => { if (check.status !== 'approved') confirm(check.skillRequestId, !check.hasTrigger); });
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'rejected actions do not mutate the room');
  };
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  return { engine, judge, helper, outsider, actors, ids, act, skillId, spiderId, confirm, confirmAll, checks, reject, view, get room() { return room(); } };
}

test('early registered kills still require independent postgame Ren and poison confirmation, with no skip bypass', () => {
  const g = game();
  g.act(g.judge, 'record_combat', { skillRequestId: g.skillId(), killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: g.ids.slice(0, 7) });
  g.reject(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: false });
  g.act(g.judge, 'finish_game');
  assert.equal(g.room.phase, 'postgame');
  assert.equal(g.checks().length, 2);
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(g.room).waitingIds });
  g.reject(g.judge, 'settle_match', { skipPostgamePlayerIds: postgamePreparation(g.room).waitingIds });
  g.reject(g.actors[0], 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: true });
  g.reject(g.actors[1], 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: false }, 403);
  g.reject(g.outsider, 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: false }, 403);
  g.act(g.actors[0], 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: false });
  assert.equal(g.checks().find(check => check.skillRequestId === g.skillId()).status, 'pending');
  g.reject(g.judge, 'prepare_settlement');
  g.act(g.helper, 'resolve_postgame_combat_check', { skillRequestId: g.skillId(), approved: true });
  g.confirm(g.spiderId, false);
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room.phase, 'settlement');
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  assert.equal(g.room.rounds[0].results.find(result => result.playerId === g.ids[0]).skillScore, 1, 'Wen +2, Ren +1, poison -2 preserve shared-event scoring');
});

test('no-trigger submission is explicit, may be returned and resubmitted, and must not hide pending facts', () => {
  const g = game();
  g.act(g.judge, 'finish_game');
  g.reject(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: 'true' }, 400);
  g.reject(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: false });
  g.act(g.actors[1], 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.act(g.helper, 'resolve_postgame_combat_check', { skillRequestId: g.spiderId, approved: false, note: '请复核' });
  assert.equal(g.checks().find(check => check.skillRequestId === g.spiderId).status, 'waiting');
  g.act(g.actors[1], 'record_combat', { skillRequestId: g.spiderId, killerId: g.ids[6], victimId: g.ids[7], gameRound: 10 });
  g.reject(g.actors[1], 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.act(g.helper, 'resolve_combat_report', { reportId: g.room.current.combatReports.at(-1).id, approved: true });
  g.reject(g.judge, 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.confirmAll();
  g.act(g.judge, 'settle_match');
  assert.equal(g.room.phase, 'settlement');
});

for (const parrotRole of [18, 24]) test(`copied animal ${parrotRole} requires its own final check rather than inheriting the native animal's`, () => {
  const g = game({ parrotRole });
  g.act(g.judge, 'finish_game');
  const copied = g.checks().find(check => check.playerId === g.ids[2]);
  assert.equal(copied.roleId, parrotRole);
  g.confirm(g.spiderId, true);
  g.confirm(g.skillId(), true);
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: [g.ids[2]] });
  g.act(g.actors[2], 'submit_postgame_combat_check', { skillRequestId: copied.skillRequestId, noTrigger: true });
  g.reject(g.judge, 'prepare_settlement');
  g.act(g.helper, 'resolve_postgame_combat_check', { skillRequestId: copied.skillRequestId, approved: true });
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room.phase, 'settlement');
});

test('correcting and deleting a shared kill invalidates final checks and protects final settlement and overtime', () => {
  const g = game();
  const fields = { killerId: g.ids[0], victimId: g.ids[7], gameRound: 10 };
  g.act(g.judge, 'record_combat', { ...fields, alivePlayerIds: [g.ids[0], g.ids[1]] });
  g.act(g.judge, 'finish_game');
  g.confirmAll();
  g.act(g.judge, 'prepare_settlement');
  g.act(g.helper, 'record_combat', { ...fields, alivePlayerIds: [g.ids[0]] });
  assert.ok(g.checks().every(check => check.status === 'waiting'));
  g.reject(g.judge, 'confirm_settlement');
  g.reject(g.judge, 'add_overtime');
  g.confirmAll();
  const eventId = g.room.current.combatEvents[0].id;
  g.act(g.judge, 'remove_combat', { eventId });
  assert.ok(g.checks().every(check => check.status === 'waiting' && !check.hasTrigger));
  g.reject(g.judge, 'confirm_settlement');
  g.confirmAll();
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
});

test('a new poison target invalidates the previous final check and a stale pending approval is rejected', () => {
  const g = game();
  g.act(g.judge, 'finish_game');
  g.act(g.actors[1], 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.act(g.judge, 'revise_skill', { requestId: g.spiderId, payload: { targetId: g.ids[6] } });
  assert.equal(g.checks().find(check => check.skillRequestId === g.spiderId).status, 'waiting');
  g.reject(g.helper, 'resolve_postgame_combat_check', { skillRequestId: g.spiderId, approved: true });
  g.act(g.actors[1], 'submit_postgame_combat_check', { skillRequestId: g.spiderId, noTrigger: true });
  g.act(g.helper, 'resolve_postgame_combat_check', { skillRequestId: g.spiderId, approved: true });
  assert.equal(g.checks().find(check => check.skillRequestId === g.spiderId).status, 'approved');
});

test('new same-round deaths invalidate Ren approval even when another animal registered the real kill', () => {
  const g = game();
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1], g.ids[2]] });
  g.act(g.judge, 'finish_game');
  g.confirmAll();
  g.act(g.judge, 'record_combat', { killerId: g.ids[1], victimId: g.ids[2], gameRound: 10 });
  const check = g.checks().find(item => item.skillRequestId === g.skillId());
  assert.equal(check.status, 'waiting');
  assert.deepEqual(check.trigger.alivePlayerIds, [g.ids[0], g.ids[1]], 'true same-round deaths exclude a player despite a conflicting older timing');
  g.reject(g.judge, 'prepare_settlement');
  g.confirmAll();
  g.act(g.judge, 'prepare_settlement');
  const victim = g.room.current.skillTrace.filter(entry => entry.playerId === g.ids[2] && entry.label.includes('五德·仁'));
  assert.equal(victim.length, 0, 'the actual scoring shares the end-of-round survivor rule');
});

test('a copied rooster eliminated in its first kill round can register survivors without itself', () => {
  const g = game({ parrotRole: 24 });
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 10 });
  g.act(g.judge, 'finish_game');
  const copied = g.skillId(2);
  g.act(g.actors[2], 'record_combat', { skillRequestId: copied, killerId: g.ids[2], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1]] });
  g.act(g.helper, 'resolve_combat_report', { reportId: g.room.current.combatReports.at(-1).id, approved: true });
  const check = g.checks().find(item => item.skillRequestId === copied);
  assert.deepEqual(check.trigger.alivePlayerIds, [g.ids[0], g.ids[1]]);
  g.confirmAll();
  g.act(g.judge, 'prepare_settlement');
  const beneficiaries = g.room.current.skillTrace.filter(entry => entry.requestId === copied && entry.label.includes('五德·仁'));
  assert.deepEqual(beneficiaries.map(entry => entry.playerId), [g.ids[0], g.ids[1]]);
});

test('borrowed Ren uses the true first kill, and end-of-round survivors exclude every known simultaneous death', () => {
  const g = game({ godCopy: true });
  const borrowed = g.skillId(6, true);
  g.act(g.judge, 'record_combat', { skillRequestId: borrowed, killerId: g.ids[6], victimId: g.ids[7], gameRound: 8 });
  g.act(g.judge, 'record_combat', { skillRequestId: borrowed, killerId: g.ids[6], victimId: g.ids[5], gameRound: 10 });
  g.act(g.judge, 'record_combat', { skillRequestId: g.skillId(), killerId: g.ids[0], victimId: g.ids[4], gameRound: 11, alivePlayerIds: [g.ids[0], g.ids[1], g.ids[2]] });
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[2], gameRound: 11 });
  g.act(g.judge, 'finish_game');
  const own = g.checks().find(check => check.skillRequestId === g.skillId());
  assert.deepEqual(own.trigger.alivePlayerIds, [g.ids[0], g.ids[1]]);
  const god = g.checks().find(check => check.skillRequestId === borrowed);
  assert.equal(god.hasTrigger, false);
  assert.match(god.ineffectiveReason, /第 8 回合/);
  g.reject(g.judge, 'submit_postgame_combat_check', { skillRequestId: borrowed, noTrigger: false });
  g.confirmAll();
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room.phase, 'settlement');
});

test('live projections show only the owning player checks and never expose God facts or fingerprints', () => {
  const g = game({ godCopy: true });
  g.act(g.judge, 'finish_game');
  for (const phase of ['postgame', 'settlement']) {
    g.room.phase = phase;
    assert.equal(g.view(g.judge).current.postgamePreparation.combatChecks.length, 3);
    for (const actor of [g.actors[0], g.actors[1], g.actors[6], g.outsider]) {
      const view = g.view(actor);
      const own = roomViewer(g.engine, g.room, actor).playerId;
      assert.ok(view.current.postgamePreparation.combatChecks.every(check => check.playerId === own && check.kind === 'player'));
      assert.equal(view.current.postgameCombatChecks, undefined);
      assert.equal(JSON.stringify(view.current.postgamePreparation).includes('fingerprint'), false);
      assert.equal(JSON.stringify(view.current.postgamePreparation.combatChecks).includes(g.skillId(6, true)), false);
    }
  }
});

test('restored settlement rooms may complete missing checks and legacy rooms retain an operable final check path', () => {
  const g = game();
  g.room.phase = 'settlement';
  const restored = new TournamentEngine(g.engine.serialize());
  const act = payload => restored.action(g.room.id, g.judge.token, { ...payload, revision: restored.getPrivateRoom(g.room.id).revision });
  assert.throws(() => act({ type: 'confirm_settlement' }), error => error.status === 409);
  for (const check of postgameCombatChecks(restored.getPrivateRoom(g.room.id))) act({ type: 'submit_postgame_combat_check', skillRequestId: check.skillRequestId, noTrigger: true });
  act({ type: 'confirm_settlement' });
  assert.equal(restored.getPrivateRoom(g.room.id).phase, 'finished');
  const old = game({ legacy: true });
  old.reject(old.judge, 'prepare_settlement');
  old.confirmAll();
  old.act(old.judge, 'prepare_settlement');
  assert.equal(old.room.phase, 'settlement');
});

for (const action of ['confirm_settlement', 'add_overtime']) test(`${action} preserves final checks and judge notes in immutable round history`, () => {
  const g = game();
  g.room.plannedRounds = 2;
  g.act(g.judge, 'finish_game');
  g.act(g.actors[0], 'submit_postgame_combat_check', { skillRequestId: g.skillId(), noTrigger: true });
  g.act(g.helper, 'resolve_postgame_combat_check', { skillRequestId: g.skillId(), approved: true, note: '已核实本局没有真正击杀' });
  g.confirmAll();
  const checks = structuredClone(g.room.current.postgameCombatChecks);
  g.act(g.judge, 'prepare_settlement');
  g.act(g.judge, action);
  assert.equal(g.room.phase, 'ban');
  assert.deepEqual(g.room.current.postgameCombatChecks, []);
  assert.deepEqual(g.room.rounds[0].postgameCombatChecks, checks);
  const restored = new TournamentEngine(g.engine.serialize());
  assert.deepEqual(restored.getPrivateRoom(g.room.id).rounds[0].postgameCombatChecks, checks);
  assert.equal(checks.find(check => check.skillRequestId === g.room.rounds[0].skills.find(request => request.roleId === 24).id).judgeNote, '已核实本局没有真正击杀');
});
