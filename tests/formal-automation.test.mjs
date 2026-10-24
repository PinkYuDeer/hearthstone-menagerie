import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFormalAutomation, validateFormalFields } from '../lib/formal-automation.mjs';
import { TournamentEngine } from '../lib/tournament.mjs';

const players = () => Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}`, seat: index + 1, membership: 'active' }));
function room(roleId = 23) {
  return { id: 'formal-room', workflowVersion: 2, roundNumber: 1, phase: 'postgame', revision: 0, players: players(),
    current: { picks: roleId ? { p1: roleId } : {}, skills: roleId ? [{ id: 'skill-p1', playerId: 'p1', roleId,
      status: 'approved', kind: 'use', payload: roleId === 22 ? { gameRounds: [6], tribes: ['野兽'] } : { gameRound: 6, effectiveRound: 7 }, targetIds: [] }] : [],
    rankings: players().map(p => p.id), combatEvents: [], combatReports: [], battleReports: [], damageReports: [], postgameCombatChecks: [], eliminationRounds: {}, god: {} } };
}
function source(ids = players().map(p => p.id)) {
  return { ownerPlayerId: ids[0], boundSessionId: 'session', localGamePlayerId: 8, bindings: { 8: ids[0], 4: ids[1] },
    identity: { status: 'verified' }, battles: {}, issues: [], _journal: [{ factId: 'positive-battle', kind: 'combat_result',
      payload: { sequence: 2, kind: 'combat_result', sessionId: 'session', gameRound: 2, phase: 'combat', historical: false,
        data: { round: 2, localPlayerId: 8, opponentPlayerId: 4, outcome: 'loss', damageApplied: 10, healthLost: 4, armorLost: 6, lethal: false,
          source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' }, issues: ['log_local_binding'], quality: 'partial' } } }] };
}
function fixture(roleId = 23, options = {}) {
  const current = room(roleId), actions = [];
  const engine = { getPrivateRoom(id) { assert.equal(id, current.id); return current; },
    applyCompanionAction(id, payload) {
      assert.equal(id, current.id); options.beforeAction?.(payload); actions.push(structuredClone(payload));
      if (payload.type === 'record_skill_battle') current.current.battleReports.push({ id: `battle-${actions.length}`, status: 'approved', ...payload });
      if (payload.type === 'record_combat') current.current.combatEvents.push({ id: `kill-${actions.length}`, ...payload });
      if (payload.type === 'confirm_viper_target') {
        const skill = current.current.skills.find(s => s.id === payload.requestId);
        skill.payload = { ...skill.payload, targetId: payload.payload.targetId,
          hits: skill.payload.hits.map(hit => ({ ...hit, targetId: payload.payload.targetId })) };
        skill.executionStatus = 'confirmed';
      }
      if (payload.type === 'complete_skill_collaboration') {
        const skill = current.current.skills.find(s => s.id === payload.requestId);
        if (skill.collaboration) {
          skill.collaboration.completedPlayerIds ??= [];
          skill.collaboration.completedPlayerIds.push(payload.playerId);
          if (skill.collaboration.playerIds.every(id => skill.collaboration.completedPlayerIds.includes(id))) skill.executionConfirmed = true;
        } else skill.executionConfirmed = true;
      }
      if (payload.type === 'rank') current.current.rankings[payload.rank - 1] = payload.playerId;
      current.revision++;
    } };
  const db = new DatabaseSync(':memory:'), automation = createFormalAutomation({ engine, db, projections: () => options.sources ?? [] });
  const input = (sources = []) => ({ roomId: current.id, state: { projections: sources } });
  const persist = result => { result.persistExtra(); return result; };
  const requirement = kind => automation.visible(current.id, { isJudge: true }).requirements.find(r => r.kind === kind);
  return { room: current, engine, db, automation, actions, input, persist, requirement };
}
function realPregameFixture() {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '赛前裁判', role: 'judge' });
  const sessions = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `赛前选手${i + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '自动赛前测试', plannedRounds: 1 }).id;
  for (const [index, session] of sessions.entries()) engine.action(id, session.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  const room = engine.getPrivateRoom(id); room.phase = 'pregame'; room.settings.automaticReferee = true;
  room.current.picks = Object.fromEntries(room.players.map(p => [p.id, 3]));
  const db = new DatabaseSync(':memory:'), automation = createFormalAutomation({ engine, db });
  engine.formalSettlementGuard = state => automation.guard(state);
  const input = { roomId: id, state: { projections: [] } };
  const persist = result => { result.persistExtra(); return result; };
  return { engine, id, db, automation, input, persist, ids: room.players.map(p => p.id), get room() { return engine.getPrivateRoom(id); } };
}
function realRestartFixture() {
  let clock = 100000, automation;
  const engine = new TournamentEngine({}, { betaTestRoomsEnabled: true, godWorkflowVersion: 1,
    formalSettlementGuard: room => automation.guard(room), demoAnimalRefreshEnabled: true,
    demoAnimalRefreshNow: () => clock, randomInt: () => 0 });
  const judge = engine.createSession({ name: '重开回归裁判', role: 'judge' });
  const sessions = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `重开选手${i + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '自动化重开隔离', plannedRounds: 1, settings: { betaTest: true } }).id;
  const db = new DatabaseSync(':memory:'); automation = createFormalAutomation({ engine, db });
  const current = () => engine.getPrivateRoom(id);
  const act = (token, type, payload = {}) => engine.action(id, token, { type, ...payload, revision: current().revision });
  for (const [index, session] of sessions.entries()) act(session.token, 'join', { seat: index + 1 });
  automation.run({ roomId: id, state: { projections: [] } }).persistExtra();
  current().current.picks = Object.fromEntries(current().players.map(player => [player.id, 5])); clock += 100000;
  for (const session of sessions) act(session.token, 'confirm_draw_animal', { expectedRoleId: 5 });
  automation.run({ roomId: id, state: { projections: [] } }).persistExtra();
  assert.equal(current().phase, 'playing');
  return { engine, id, db, automation, ids: current().players.map(player => player.id),
    input: sources => ({ roomId: id, state: { projections: sources ?? [] } }),
    restart: () => act(judge.token, 'restart_beta_game'), get room() { return current(); } };
}
const owner = { playerId: 'p1' };
const body = (requirement, reportType, values) => ({ requirementKey: requirement.key, reportType, values, complete: true });

test('an eliminated Owl completes its own remaining battle information before other players finish', () => {
  const f = fixture(23); f.room.phase = 'playing'; f.room.current.rankings = Array(8).fill(null);
  try {
    const initial = f.requirement('manual_completion'); assert.ok(initial);
    assert.throws(() => f.automation.complete(f.input(), owner, body(initial, 'completion', { complete: true })), { status: 409 });
    f.room.current.rankings[7] = 'p1';
    const own = f.automation.visible(f.room.id, owner).requirements.find(r => r.kind === 'manual_completion');
    assert.equal(own.canConfirmAfterElimination, true);
    f.persist(f.automation.complete(f.input(), owner, body(own, 'completion', { complete: true })));
    assert.equal(f.room.phase, 'playing');
    assert.equal(f.automation.visible(f.room.id, owner).requirements.some(r => r.kind === 'manual_completion'), false);
  } finally { f.db.close(); }
});

test('completion cannot clear concrete Peacock battle requirements or fabricate an engine action', () => {
  const f = fixture(22), pending = f.requirement('manual_battle');
  assert.ok(pending);
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true })), error => error.status === 400);
  assert.equal(f.actions.length, 0);
  assert.ok(f.requirement('manual_battle'));
  f.db.close();
});

test('successful proposal retry removes its prior failure and persists the automatic provenance', () => {
  let failures = 1;
  const f = fixture(23, { beforeAction() { if (failures-- > 0) throw new Error('transient registration failure'); } });
  const first = f.persist(f.automation.run(f.input([source()])));
  assert.equal(first.state.issues.length, 1); assert.equal(Object.keys(first.state.applied).length, 0);
  const second = f.persist(f.automation.run(f.input([source()])));
  assert.equal(second.state.issues.length, 0); assert.equal(Object.keys(second.state.applied).length, 1);
  assert.equal(Object.values(second.state.applied)[0].source, 'companion');
  assert.equal(f.automation.visible(f.room.id, owner).reviewRequired, false);
  f.db.close();
});

test('shared capture registers Viper target for the skill owner, removes the missing target and keeps it private', () => {
  const f = fixture(13);
  f.room.phase = 'playing';
  f.room.current.skills[0].payload = { hits: [{ gameRound: 6, targetRank: 3 }], gameRound: 6, targetRank: 3 };
  const shared = source();
  shared.ownerPlayerId = 'p2'; shared.localGamePlayerId = 2;
  shared.bindings = Object.fromEntries(players().map((p, index) => [index + 1, p.id]));
  shared._journal = [{ factId: 'viper-round-start', kind: 'player_snapshot', payload: {
    kind: 'player_snapshot', sequence: 1, sessionId: 'session', gameRound: 6, phase: 'recruit', historical: false,
    data: { boundary: 'round_start', players: players().map((p, i) => ({ playerId: i + 1, placement: i + 1, health: 30 })) } } }];
  const result = f.persist(f.automation.run(f.input([shared])));
  assert.equal(result.output.requirements.some(r => r.roleId === 13), false);
  const own = f.automation.visible(f.room.id, owner);
  const record = own.registrations.find(r => r.type === 'confirm_viper_target');
  assert.ok(record); assert.deepEqual(record.playerIds, ['p1']);
  assert.deepEqual(record.payload.hits, [{ gameRound: 6, targetRank: 3, targetId: 'p3' }]);
  assert.equal(record.evidenceFactIds, undefined);
  assert.equal(f.automation.visible(f.room.id, { playerId: 'p2' }).registrations.some(r => r.type === 'confirm_viper_target'), false);
  assert.equal(f.automation.visible(f.room.id, { playerId: 'p3' }).registrations.some(r => r.type === 'confirm_viper_target'), false);
  assert.ok(f.automation.visible(f.room.id, { isJudge: true }).registrations.length);
  f.room.current.skills[0].payload.hits[0].targetId = 'p4';
  assert.equal(f.automation.visible(f.room.id, owner).registrations[0].payload.hits[0].targetId, 'p4');
  f.db.close();
});

test('rank-dependent animals share one requirement and move to one aggregate after official elimination records are complete', () => {
  const f = fixture(3); f.room.phase = 'playing'; f.room.current.rankings = Array(8).fill(null);
  f.room.current.skills[0].payload = { targetId: 'p2' };
  f.room.current.skills.push({ id: 'rank-role', playerId: 'p2', roleId: 4, status: 'approved', payload: { targetId: 'p3' } });
  for (const actor of [owner, { playerId: 'p2' }, { isJudge: true }]) {
    const list = f.automation.visible(f.room.id, actor).requirements.filter(r => r.kind === 'final_placements');
    assert.equal(list.length, 1); assert.equal(list[0].shared, true);
    assert.deepEqual(list[0].missingPlayerIds, actor.isJudge ? players().map(p => p.id) : [actor.playerId]);
  }
  // A collector observing only the lower placements cannot invent the top two.
  f.room.current.rankings = [null, null, 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
  const pending = f.automation.visible(f.room.id, owner).requirements.find(r => r.kind === 'final_placements');
  assert.deepEqual(pending.missingPlayerIds, ['p1']); assert.deepEqual(pending.manualPlayerIds, ['p1']);
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'final_placements', { rank: 2, playerId: 'p2' })), /自己的最终名次/);
  f.persist(f.automation.complete(f.input(), owner, body(pending, 'final_placements', { rank: 1, playerId: 'p1' })));
  assert.ok(!f.automation.visible(f.room.id, owner).requirements.some(r => r.kind === 'final_placements'));
  const other = f.automation.visible(f.room.id, { playerId: 'p2' }).requirements.find(r => r.kind === 'final_placements');
  f.persist(f.automation.complete(f.input(), { playerId: 'p2' }, body(other, 'final_placements', { rank: 2, playerId: 'p2' })));
  const view = f.automation.visible(f.room.id, owner);
  assert.equal(view.requirements.some(r => r.kind === 'final_placements'), false);
  assert.equal(view.registrations.filter(r => r.type === 'final_placements_complete').length, 1);
  assert.equal(view.registrations.find(r => r.type === 'final_placements_complete').payload.placements.length, 1);
  const departed = f.room.players[7]; departed.membership = 'left'; departed.seat = null;
  const afterDeparture = f.automation.visible(f.room.id, owner);
  assert.equal(afterDeparture.requirements.some(r => r.kind === 'final_placements'), false);
  assert.equal(afterDeparture.registrations.find(r => r.type === 'final_placements_complete').payload.placements.length, 1);
  // Correction of the upper room record reopens the single common requirement.
  f.room.current.rankings[1] = null;
  assert.equal(f.automation.visible(f.room.id, owner).registrations.some(r => r.type === 'final_placements_complete'), false);
  assert.equal(f.automation.visible(f.room.id, {isJudge:true}).requirements.filter(r => r.kind === 'final_placements').length, 1);
  f.db.close();
});

test('battle conflicts without any declared animal block review and move the old automatic kill to pending verification', () => {
  const f = fixture(null); f.room.phase = 'playing';
  const first = source(); first._journal[0].payload.data.outcome = 'win'; first._journal[0].payload.data.lethal = true;
  f.persist(f.automation.run(f.input([first])));
  assert.equal(f.room.current.combatEvents.length, 1);
  const inverse = structuredClone(first); inverse.ownerPlayerId = 'p2'; inverse.localGamePlayerId = 4; inverse.boundSessionId = 'opposite-session';
  inverse._journal[0].factId = 'contradictory-attack'; inverse._journal[0].payload.sessionId = 'opposite-session';
  inverse._journal[0].payload.data.localPlayerId = 4; inverse._journal[0].payload.data.opponentPlayerId = 8;
  const input = f.input([first, inverse]);
  const result = f.persist(f.automation.run(input));
  assert.ok(result.output.requirements.some(item => item.kind === 'evidence_conflict'));
  assert.ok(result.state.issues.length);
  const visible = f.automation.visible(f.room.id, owner, input.state);
  assert.equal(visible.reviewRequired, true);
  assert.equal(visible.registrations.find(r => r.type === 'record_combat').reviewRequired, true);
  f.room.phase = 'postgame';
  assert.throws(() => f.automation.confirm(input, owner), /待补信息|冲突/);
  assert.equal(f.room.current.combatEvents.length, 1);
  const issue = result.state.issues[0];
  for (const player of players()) f.persist(f.automation.conflict(input, { playerId: player.id }, { issueKey: issue.key, confirmed: true }));
  const resolved = f.automation.visible(f.room.id, owner, input.state);
  assert.equal(resolved.reviewRequired, false);
  assert.equal(resolved.registrations.find(r => r.type === 'record_combat').reviewRequired, undefined);
  f.db.close();
});

test('a complete terminal proof corrects earlier automatic placements without overwriting manual conflicts', () => {
  const f = fixture(null); f.room.phase = 'playing'; f.room.current.rankings = Array(8).fill(null);
  f.persist(f.automation.run({ ...f.input(), effects: [
    { key: 'elimination:p2', type: 'elimination', playerId: 'p2', rank: 7, gameRound: 8 },
    { key: 'elimination:p3', type: 'elimination', playerId: 'p3', rank: 8, gameRound: 8 },
  ] }));
  const placements = f.room.players.map((p, index) => ({ playerId: p.id, rank: index + 1, gameRound: 8 }));
  const result = f.persist(f.automation.run({ ...f.input(), effects: [{ key: 'terminal_rankings', type: 'terminal_rankings', placements, gameRound: 8 }] }));
  assert.deepEqual(f.room.current.rankings, f.room.players.map(p => p.id));
  assert.equal(result.state.issues.some(i => i.placements), false); f.db.close();
  const manual = fixture(null); manual.room.phase = 'playing'; manual.room.current.rankings = Array(8).fill(null); manual.room.current.rankings[7] = 'p2';
  const conflict = manual.persist(manual.automation.run({ ...manual.input(), effects: [{ key: 'terminal_rankings', type: 'terminal_rankings', placements, gameRound: 8 }] }));
  assert.equal(manual.room.current.rankings[7], 'p2'); assert.equal(conflict.state.issues.some(i => i.placements), true); manual.db.close();
});

test('settled death groups reorder automatic records without declaring a terminal or replacing manual records', () => {
  for (const manual of [false, true]) {
    const f = fixture(null); f.room.phase = 'playing'; f.room.current.rankings = Array(8).fill(null);
    f.persist(f.automation.run({ ...f.input(), effects: [
      { key: 'elimination:p4', type: 'elimination', playerId: 'p4', rank: 6, gameRound: 11 },
      { key: 'elimination:p6', type: 'elimination', playerId: 'p6', rank: 7, gameRound: 11 },
    ] }));
    if (manual) f.persist(f.automation.run({ ...f.input(), manualAction: { type: 'rank', playerId: 'p4', rank: 6 } }));
    const effect = { key: 'settled:p4:p6', type: 'settled_eliminations', placements: [
      { playerId: 'p4', rank: 7, previousRank: 6, gameRound: 11 }, { playerId: 'p6', rank: 6, previousRank: 7, gameRound: 11 }] };
    const result = f.persist(f.automation.run({ ...f.input(), effects: [effect] }));
    assert.deepEqual(f.room.current.rankings, [null, null, null, null, null, manual ? 'p4' : 'p6', manual ? 'p6' : 'p4', null]);
    assert.notEqual(result.state.terminalProven, true);
    assert.equal(result.state.issues.some(i => i.placements), manual); f.db.close();
  }
});

test('manual submissions reject another owner and unknown fields before recording evidence', () => {
  const f = fixture(), pending = f.requirement('manual_completion');
  const values = { gameRound: 3, opponentId: 'p2', outcome: 'win' };
  assert.throws(() => f.automation.complete(f.input(), { playerId: 'p2' }, body(pending, 'owl_battle', values)), error => error.status === 403);
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'owl_battle', { ...values, adjustment: 1000 })), /未声明字段/);
  assert.equal(f.actions.length, 0);
  assert.deepEqual(validateFormalFields([{ name: 'gameRound', type: 'integer', min: 1 }], { gameRound: 3 }, f.room), { gameRound: 3 });
  assert.throws(() => validateFormalFields([{ name: 'completed', type: 'boolean' }], { completed: 'true' }, f.room), /是或否/);
  f.db.close();
});

test('a single manual battle does not hide outstanding whole-game completeness', () => {
  const f = fixture(), pending = f.requirement('manual_completion');
  const result = f.persist(f.automation.complete(f.input(), owner, body(pending, 'owl_battle', { gameRound: 3, opponentId: 'p2', outcome: 'win' })));
  assert.equal(result.output.requirements.some(r => r.key === pending.key), true);
  assert.equal(Object.keys(result.state.resolved).length, 0);
  assert.equal(f.actions[0].type, 'record_skill_battle');
  assert.equal(f.requirement('manual_completion').key, pending.key);
  f.db.close();
});

test('manual evidence cannot substitute unrelated Rooster facts for missing champion armor', () => {
  const f = fixture(24), pending = f.requirement('manual_evidence');
  assert.deepEqual(pending.fields, ['armor', 'gameRound']);
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'postgame_kills', { noTrigger: true, complete: true })), /具体事实/);
  assert.equal(f.actions.length, 0); assert.ok(f.requirement('manual_evidence'));
  f.db.close();
});

test('execution requires each real participant and cannot be confirmed by a judge or another player', () => {
  for (const roleId of [8, 9]) {
    const f = fixture(roleId);
    if (roleId === 9) f.room.current.skills[0].evidenceRequired = true;
    f.room.current.skills[0].collaboration = { mode: 'two_step', playerIds: ['p1', 'p2'], completedPlayerIds: [], acknowledgedPlayerIds: ['p1', 'p2'] };
    const pending = f.automation.visible(f.room.id, owner).requirements.find(r => r.kind === 'execution'); assert.ok(pending);
    const execution = completed => body(pending, 'execution', { requestId: 'skill-p1', playerId: 'p1', completed });
    assert.throws(() => f.automation.complete(f.input(), owner, execution(false)), /尚未实际执行/);
    assert.throws(() => f.automation.complete(f.input(), { playerId: 'p2' }, execution(true)), error => error.status === 403);
    assert.throws(() => f.automation.complete(f.input(), { ...owner, isJudge: true }, execution(true)), error => error.status === 403);
    assert.equal(f.actions.length, 0);
    f.persist(f.automation.complete(f.input(), owner, execution(true)));
    assert.deepEqual(f.room.current.skills[0].collaboration.completedPlayerIds, ['p1']);
    assert.equal(f.room.current.skills[0].executionConfirmed, undefined);
    const other = f.automation.visible(f.room.id, { playerId: 'p2' }).requirements.find(r => r.kind === 'execution');
    assert.ok(other); assert.equal(other.playerId, 'p2');
    f.persist(f.automation.complete(f.input(), { playerId: 'p2' }, body(other, 'execution', { requestId: 'skill-p1', playerId: 'p2', completed: true })));
    assert.equal(f.room.current.skills[0].executionConfirmed, true);
    assert.equal(f.requirement('execution'), undefined); f.db.close();
  }
});

test('whole-game confirmations are postgame only and trigger claims must match recorded facts', () => {
  const f = fixture(27), pending = f.requirement('manual_completion');
  f.room.phase = 'playing';
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true, noTrigger: true })), /局后/);
  f.room.phase = 'postgame';
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true })), /是否触发/);
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true, noTrigger: false })), /触发记录/);
  const result = f.persist(f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true, noTrigger: true })));
  assert.equal(result.state.resolved[pending.key].source, 'manual'); assert.equal(result.output.requirements.length, 0);
  assert.equal(f.actions.length, 0); f.db.close();
});

test('a recorded Dog trigger requires a truthful triggered completion claim', () => {
  const f = fixture(27);
  f.room.current.battleReports.push({ id: 'actual-survival', skillRequestId: 'skill-p1', status: 'approved', gameRound: 2,
    opponentId: 'p2', killable: true, hasIceBlock: false, survived: true });
  const pending = f.requirement('manual_completion');
  assert.throws(() => f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true, noTrigger: true })), /触发记录/);
  const result = f.persist(f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true, noTrigger: false })));
  assert.equal(result.output.requirements.length, 0); assert.equal(result.state.resolved[pending.key].values.noTrigger, false); f.db.close();
});

test('conflicting capture evidence blocks review and settlement until explicitly resolved', () => {
  const f = fixture(null), result = f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key: 'battle:2:p1:p2' }] }));
  assert.equal(result.state.issues.length, 1);
  assert.throws(() => f.automation.confirm(f.input(), owner), /证据冲突/);
  assert.throws(() => f.automation.guard(f.room), /证据冲突/);
  assert.equal(f.automation.visible(f.room.id, owner).issues.length, 1);
  assert.equal(JSON.stringify(f.automation.visible(f.room.id, owner).issues).includes('proposal'), false);
  assert.equal(f.automation.visible(f.room.id, { isJudge: true }).issues.length, 1); f.db.close();
});

test('capture conflicts require eight individual votes, preserve duplicate votes and protect private details', () => {
  const f = fixture(null), issueKey = 'battle:2:p1:p2';
  f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key: issueKey, previous: { secret: 'secret-target-needle' } }] }));
  assert.throws(() => f.automation.conflict(f.input(), { playerId: 'p1', isJudge: true }, { issueKey, confirmed: true }), error => error.status === 403);
  assert.throws(() => f.automation.conflict(f.input(), { playerId: 'foreign' }, { issueKey, confirmed: true }), error => error.status === 403);
  const first = f.persist(f.automation.conflict(f.input(), owner, { issueKey, confirmed: true, note: '本人核对' }));
  const retry = f.persist(f.automation.conflict(f.input(), owner, { issueKey, confirmed: true, note: '重复提交' }));
  assert.deepEqual(retry.state.conflictVotes, first.state.conflictVotes);
  const visible = f.automation.visible(f.room.id, owner);
  assert.deepEqual(visible.issues[0].confirmedPlayerIds, ['p1']);
  assert.doesNotMatch(JSON.stringify(visible.issues), /secret-target-needle|本人核对|previous|byPlayerId/);
  for (const player of f.room.players.slice(1, 7)) f.persist(f.automation.conflict(f.input(), { playerId: player.id }, { issueKey, confirmed: true }));
  assert.equal(f.automation.visible(f.room.id, owner).issues.length, 1);
  const done = f.persist(f.automation.conflict(f.input(), { playerId: 'p8' }, { issueKey, confirmed: true }));
  assert.equal(done.state.issues.length, 0); assert.ok(done.state.resolvedConflicts[issueKey]);
  assert.equal(f.automation.visible(f.room.id, owner).reviewRequired, false);
  assert.doesNotThrow(() => f.persist(f.automation.confirm(f.input(), owner))); f.db.close();
});

test('a changed real registration invalidates partial conflict votes before the next person confirms', () => {
  const f = fixture(null), issueKey = 'battle:2:p1:p2';
  f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key: issueKey }] }));
  f.persist(f.automation.conflict(f.input(), owner, { issueKey, confirmed: true }));
  f.room.current.battleReports.push({ id: 'corrected-manual-battle', gameRound: 2, outcome: 'win', status: 'approved' });
  assert.deepEqual(f.automation.visible(f.room.id, owner).issues[0].confirmedPlayerIds, []);
  const result = f.persist(f.automation.conflict(f.input(), { playerId: 'p2' }, { issueKey, confirmed: true }));
  assert.deepEqual(f.automation.visible(f.room.id, owner).issues[0].confirmedPlayerIds, ['p2']);
  assert.equal(result.state.issues.length, 1); f.db.close();
});

test('new evidence on an existing base conflict invalidates votes and reopens a completed review', () => {
  const f = fixture(null), key = 'elimination:p1';
  const deliver = digest => f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key, evidenceDigest: digest }] }));
  deliver('proof-1');
  f.persist(f.automation.conflict(f.input(), owner, { issueKey: key, confirmed: true }));
  deliver('proof-2');
  assert.deepEqual(f.automation.visible(f.room.id, owner).issues[0].confirmedPlayerIds, []);
  for (const player of f.room.players) f.persist(f.automation.conflict(f.input(), { playerId: player.id }, { issueKey: key, confirmed: true }));
  assert.equal(f.automation.visible(f.room.id, owner).reviewRequired, false);
  deliver('proof-3');
  const visible = f.automation.visible(f.room.id, owner);
  assert.equal(visible.reviewRequired, true);
  assert.deepEqual(visible.issues[0].confirmedPlayerIds, []);
  assert.throws(() => f.automation.guard(f.room), /证据冲突/);
  f.db.close();
});

test('projected animal conflicts stay resolved for the same proof and reopen when candidate evidence changes', () => {
  const streams = [source()], contradiction = structuredClone(streams[0]._journal[0]);
  contradiction.factId = 'contradiction'; contradiction.payload.sequence = 3; contradiction.payload.data.outcome = 'win';
  streams[0]._journal.push(contradiction);
  const f = fixture(23, { sources: streams }), input = () => f.input(streams);
  f.persist(f.automation.run(input()));
  let visible = f.automation.visible(f.room.id, owner, { projections: streams });
  const requirement = visible.requirements.find(r => r.kind === 'evidence_conflict'); assert.ok(requirement);
  const issueKey = requirement.key;
  assert.ok(visible.issues.some(i => i.key === issueKey));
  for (const player of f.room.players) f.persist(f.automation.conflict(input(), { playerId: player.id }, { issueKey, confirmed: true }));
  visible = f.automation.visible(f.room.id, owner, { projections: streams });
  assert.equal(visible.issues.some(i => i.key === issueKey), false);
  assert.equal(visible.requirements.some(r => r.key === issueKey), false);
  f.persist(f.automation.run(input()));
  assert.equal(f.automation.visible(f.room.id, owner, { projections: streams }).issues.some(i => i.key === issueKey), false);
  streams[0]._journal[1].payload.data.damageApplied = 11;
  f.persist(f.automation.run(input()));
  visible = f.automation.visible(f.room.id, owner, { projections: streams });
  assert.equal(visible.requirements.some(r => r.key === issueKey), true);
  assert.deepEqual(visible.issues.find(i => i.key === issueKey)?.confirmedPlayerIds, []);
  assert.equal(visible.reviewRequired, true); f.db.close();
});

test('unused optional abilities never require a postgame opt-out and never declare or roll dice', () => {
  const f = fixture(28); f.room.current.skills = [];
  for (const phase of ['pregame', 'playing', 'postgame', 'settlement']) {
    f.room.phase = phase;
    assert.equal(f.requirement('declaration'), undefined);
    assert.throws(() => f.automation.complete(f.input(), owner, { requirementKey: 'obsolete', reportType: 'not_used', values: { complete: true }, complete: true }));
  }
  assert.equal(f.actions.length, 0); assert.deepEqual(f.room.current.skills, []); f.db.close();
});

test('all eight reviews remain valid across confirmations and become stale when recorded facts change', () => {
  const f = fixture(null);
  for (const player of f.room.players) f.persist(f.automation.confirm(f.input(), { playerId: player.id }));
  assert.equal(f.automation.visible(f.room.id, owner).review.confirmedPlayerIds.length, 8);
  assert.doesNotThrow(() => f.automation.guard(f.room));
  f.room.current.battleReports.push({ id: 'late-manual-record', status: 'approved', gameRound: 4 });
  assert.equal(f.automation.visible(f.room.id, owner).review.confirmedPlayerIds.length, 0);
  assert.throws(() => f.automation.guard(f.room), /八位选手共同确认/); f.db.close();
});

test('settlement guard recomputes requirements instead of trusting a stored empty checklist', () => {
  const f = fixture(null);
  for (const player of f.room.players) f.persist(f.automation.confirm(f.input(), { playerId: player.id }));
  const stored = JSON.parse(f.db.prepare('SELECT body FROM formal_automation_states').get().body);
  assert.deepEqual(stored.requirements, []);
  f.room.current.picks.p1 = 22;
  f.room.current.skills.push({ id: 'late-peacock', playerId: 'p1', roleId: 22, status: 'approved', kind: 'use', payload: { gameRounds: [6], tribes: ['野兽'] } });
  assert.throws(() => f.automation.guard(f.room), /待补信息/); f.db.close();
});

test('unsubmitted pregame active abilities require only their owners to opt out before play', () => {
  const f = realPregameFixture();
  for (const playerId of f.ids.slice(0, 7)) {
    f.persist(f.automation.pregame(f.input, { playerId }, { confirmed: true }));
    assert.equal(f.room.phase, 'pregame');
  }
  const ready = f.automation.visible(f.id, { playerId: f.ids[0] }).pregameReady;
  assert.equal(ready.confirmedPlayerIds.length, 7); assert.deepEqual(ready.neededPlayerIds, [f.ids[7]]);
  f.persist(f.automation.pregame(f.input, { playerId: f.ids[7] }, { confirmed: true }));
  assert.equal(f.room.phase, 'playing'); assert.equal(f.room.settings.automaticReferee, true); f.db.close();
});

test('readiness follows own choice, preserves unrelated decisions and automatically completes passive choices', () => {
  const f = realPregameFixture(), viewer = { playerId: f.ids[0] };
  assert.throws(() => f.automation.pregame(f.input, viewer, { confirmed: false }), /本人赛前准备/);
  f.persist(f.automation.pregame(f.input, viewer, { confirmed: true }));
  f.persist(f.automation.pregame(f.input, viewer, { confirmed: true }));
  assert.equal(f.automation.visible(f.id, viewer).pregameReady.confirmedPlayerIds.length, 1);
  f.room.current.picks[f.ids[1]] = 4;
  assert.equal(f.automation.visible(f.id, viewer).pregameReady.confirmedPlayerIds.length, 1);
  f.room.current.picks[f.ids[0]] = 4;
  assert.equal(f.automation.visible(f.id, viewer).pregameReady.confirmedPlayerIds.length, 0);
  f.persist(f.automation.pregame(f.input, viewer, { confirmed: true }));
  assert.equal(f.automation.visible(f.id, viewer).pregameReady.confirmedPlayerIds.length, 1);
  f.room.current.picks[f.ids[0]] = 11;
  assert.equal(f.automation.visible(f.id, viewer).pregameReady.confirmedPlayerIds.length, 1);
  assert.throws(() => f.automation.pregame(f.input, viewer, { confirmed: true }), /尚未发动的赛前主动技能/);
  assert.equal(f.room.phase, 'pregame'); f.db.close();
});

test('pregame and final review accept only a current real participant acting as themselves', () => {
  const f = realPregameFixture();
  for (const viewer of [{ playerId: f.ids[0], isJudge: true }, { playerId: 'foreign' }, { isJudge: true }])
    assert.throws(() => f.automation.pregame(f.input, viewer, { confirmed: true }));
  assert.equal(f.automation.visible(f.id, { playerId: f.ids[0] }).pregameReady.confirmedPlayerIds.length, 0);
  f.db.close();
  const final = fixture(null);
  for (const viewer of [{ playerId: 'p1', isJudge: true }, { playerId: 'foreign' }, { isJudge: true }])
    assert.throws(() => final.automation.confirm(final.input(), viewer));
  assert.equal(final.automation.visible(final.room.id, owner).review.confirmedPlayerIds.length, 0); final.db.close();
});

test('ordinary formal draw accepts the new automatic Pangolin declaration in the same transition', () => {
  let clock = 100000, automation;
  const engine = new TournamentEngine({}, { formalSettlementGuard: room => automation.guard(room),
    demoAnimalRefreshEnabled: true, demoAnimalRefreshNow: () => clock, randomInt: max => max - 1 });
  const sessions = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `穿山甲回归选手${index + 1}`, role: 'player' }));
  const id = engine.createRoom(sessions[0].token, { title: '普通正式房穿山甲开局', plannedRounds: 1,
    settings: { pregameConfirmationVersion: 1 } }).id;
  const db = new DatabaseSync(':memory:'); automation = createFormalAutomation({ engine, db });
  const current = () => engine.getPrivateRoom(id);
  const act = (token, type, payload = {}) => engine.action(id, token, { type, ...payload, revision: current().revision });
  const run = () => { const result = automation.run({ roomId: id, state: { projections: [] } }); result.persistExtra(); return result; };
  try {
    for (const [index, session] of sessions.entries()) { act(session.token, 'join', { seat: index + 1 }); run(); }
    assert.equal(current().phase, 'draw');
    const ids = current().players.map(player => player.id), roles = [15, 2, 5, 8, 9, 10, 11, 20];
    // Fix only the animals and advance the isolated reveal clock. Every stage
    // and draw confirmation still runs through its actual participant action.
    current().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]])); clock += 100000;
    for (const [index, session] of sessions.entries()) { act(session.token, 'confirm_draw_animal', { expectedRoleId: roles[index] }); run(); }
    assert.equal(current().phase, 'pregame');
    const entry = current().current.skills.find(request => request.roleId === 15);
    assert.ok(entry);
    assert.equal(entry.status, 'approved'); assert.ok(entry.collaboration);
    assert.deepEqual(automation.visible(id, { playerId: ids[0] }).pregameReady.declinablePlayerIds, []);
    for (const playerId of entry.collaboration.playerIds) {
      const token = current().players.find(player => player.id === playerId).sessionToken;
      act(token, 'acknowledge_skill_collaboration', { requestId: entry.id }); run();
    }
    assert.equal(current().phase, 'playing');
  } finally { db.close(); }
});

test('the final manual placement immediately opens postgame without another collector event', () => {
  const f = realPregameFixture();
  assert.equal(f.automation.visible(f.id, { isJudge: true }).requirements.some(r => r.kind === 'final_placements'), false);
  for (const playerId of f.ids) f.persist(f.automation.pregame(f.input, { playerId }, { confirmed: true }));
  for (let index = 0; index < 6; index++) f.engine.applyCompanionAction(f.id, { type: 'rank', rank: index + 2, playerId: f.ids[index + 1] });
  const viewer = { playerId: f.ids[7] };
  const pending = f.automation.visible(f.id, viewer).requirements.find(r => r.kind === 'final_placements');
  const done = f.persist(f.automation.complete(f.input, viewer, body(pending, 'final_placements', { rank: 8, playerId: f.ids[7] })));
  assert.equal(f.room.phase, 'postgame');
  assert.deepEqual(f.room.current.rankings, f.ids);
  assert.equal(done.output.requirements.some(r => r.kind === 'final_placements'), false);
  assert.equal(f.automation.visible(f.id, viewer).review.neededPlayerIds.length, 8);
  f.db.close();
});

test('real eight-player automatic lifecycle reaches finished without phase overrides or stale guard state', () => {
  let clock = 100000, automation;
  const engine = new TournamentEngine({}, { formalSettlementGuard: room => automation.guard(room),
    godWorkflowVersion: 1, demoAnimalRefreshEnabled: true, demoAnimalRefreshNow: () => clock, randomInt: () => 0 });
  const sessions = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `自动选手${i + 1}`, role: 'player' }));
  const id = engine.createRoom(sessions[0].token, { title: '八人自动完整流程', plannedRounds: 1 }).id;
  const db = new DatabaseSync(':memory:'); automation = createFormalAutomation({ engine, db });
  const input = () => ({ roomId: id, state: { projections: [] } });
  const persist = result => { result.persistExtra(); return result; };
  const current = () => engine.getPrivateRoom(id);
  const act = (token, type, payload = {}) => engine.action(id, token, { type, ...payload, revision: current().revision });
  for (const [index, session] of sessions.entries()) act(session.token, 'join', { seat: index + 1 });
  persist(automation.run(input())); assert.equal(current().phase, 'draw');
  // Fix only the animal fixture; all lifecycle transitions use real actions.
  current().current.picks = Object.fromEntries(current().players.map(p => [p.id, 5])); clock += 100000;
  for (const session of sessions) { act(session.token, 'confirm_draw_animal', { expectedRoleId: 5 }); persist(automation.run(input())); }
  assert.equal(current().phase, 'playing');
  const ids = current().players.map(p => p.id);
  assert.equal(current().phase, 'playing');
  const placements = ids.map((playerId, index) => ({ playerId, rank: index + 1, gameRound: 12 }));
  persist(automation.run({ ...input(), effects: [{ key: 'terminal_rankings', type: 'terminal_rankings', gameRound: 12, placements }] }));
  assert.equal(current().phase, 'postgame'); assert.deepEqual(current().current.rankings, ids);
  for (const playerId of ids.slice(0, 7)) persist(automation.confirm(input(), { playerId }));
  assert.equal(current().phase, 'postgame');
  persist(automation.confirm(input(), { playerId: ids[7] }));
  assert.equal(current().phase, 'finished'); assert.equal(current().rounds.length, 1);
  assert.equal(current().rounds[0].results.length, 8);
  const state = JSON.parse(db.prepare('SELECT body FROM formal_automation_states WHERE room_id=? AND round_number=1').get(id).body);
  assert.equal(Object.keys(state.reviews).length, 8); assert.equal(state.issues.length, 0);
  assert.equal(current().judges.length, 0); assert.equal(Object.values(engine.sessions).filter(s => s.role === 'judge').length, 0); db.close();
});

test('real TournamentEngine applies validated automatic and manual records with separate provenance', () => {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '真实裁判', role: 'judge' });
  const sessions = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `真实选手${i + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '正式协调器测试', plannedRounds: 1 }).id;
  for (const [index, session] of sessions.entries()) engine.action(id, session.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  let current = engine.getPrivateRoom(id), ids = current.players.map(p => p.id); current.phase = 'postgame';
  current.current.rankings = [...ids]; current.current.picks[ids[0]] = 23;
  current.current.skills.push({ id: 'owl', playerId: ids[0], roleId: 23, status: 'approved', kind: 'use', payload: { gameRound: 6 } });
  const db = new DatabaseSync(':memory:'), automation = createFormalAutomation({ engine, db });
  const input = { roomId: id, state: { projections: [source(ids)] } };
  const automatic = automation.run(input); automatic.persistExtra();
  assert.equal(engine.getPrivateRoom(id).current.battleReports[0].status, 'approved');
  assert.equal(Object.values(automatic.state.applied)[0].source, 'companion');
  const pending = automation.visible(id, { playerId: ids[0] }).requirements.find(r => r.kind === 'manual_completion');
  const manual = automation.complete(input, { playerId: ids[0] }, body(pending, 'owl_battle', { gameRound: 3, opponentId: ids[1], outcome: 'win' })); manual.persistExtra();
  assert.equal(engine.getPrivateRoom(id).current.battleReports.length, 2);
  assert.equal(manual.output.requirements.some(r => r.key === pending.key), true);
  const complete = automation.complete(input, { playerId: ids[0] }, body(pending, 'owl_complete_battles', { complete: true })); complete.persistExtra();
  assert.equal(complete.state.resolved[pending.key].source, 'manual');
  assert.equal(Object.values(complete.state.applied)[0].source, 'companion');
  assert.equal(Object.hasOwn(complete.state.resolved[pending.key].values, 'windowComplete'), false);
  const visible = automation.visible(id, { playerId: ids[0] });
  assert.equal(visible.registrations.filter(r => r.source === 'companion').length, 1); assert.equal(visible.manualReceipts.length, 2);
  assert.deepEqual(visible.manualReceipts.map(r => r.reportType).sort(), ['owl_battle', 'owl_complete_battles']);
  assert.equal(JSON.stringify(visible).includes('positive-battle'), false); db.close();
});

test('real engine restart isolates every automation ledger and archives the previous raw body', () => {
  const f = realRestartFixture();
  try {
    const captured = source(f.ids); captured._journal[0].payload.data.outcome = 'win'; captured._journal[0].payload.data.lethal = true;
    const old = f.automation.run({ ...f.input([captured]), effects: [{ type: 'review_required', key: 'old-capture-conflict' }] }, ({ state }) => {
      state.resolved.old = { source: 'manual', playerId: f.ids[0], reportType: 'old-completion' };
      state.reviews[f.ids[0]] = 'old-review'; state.pregameReady = { [f.ids[0]]: 'old-ready' };
      state.automaticPlacements = [{ playerId: f.ids[1], rank: 8, roundNumber: 1 }]; state.terminalProven = true;
      state.conflictVotes = { old: { [f.ids[0]]: true } }; state.resolvedConflicts = { old: { digest: 'old' } };
    });
    old.persistExtra();
    assert.equal(f.room.current.combatEvents.length, 1); assert.equal(Object.keys(old.state.applied).length, 1);
    // Keep noncanonical whitespace too: migration must archive the stored bytes.
    const prior = JSON.stringify(old.state, null, 2);
    f.db.prepare('UPDATE formal_automation_states SET body=? WHERE room_id=? AND round_number=1').run(prior, f.id);
    f.restart();
    assert.equal(f.room.roundNumber, 1); assert.ok(f.room.current.companionAttemptId);
    const visible = f.automation.visible(f.id, { playerId: f.ids[0] });
    assert.deepEqual(visible.issues, []); assert.deepEqual(visible.registrations, []); assert.deepEqual(visible.manualReceipts, []);
    assert.deepEqual(visible.review.confirmedPlayerIds, []);
    const fresh = f.automation.run(f.input());
    assert.equal(fresh.state.attemptId, f.room.current.companionAttemptId);
    for (const key of ['applied', 'resolved', 'reviews']) assert.deepEqual(fresh.state[key], {});
    for (const key of ['automaticPlacements', 'terminalProven', 'pregameReady', 'conflictVotes', 'resolvedConflicts']) assert.equal(fresh.state[key], undefined);
    assert.equal(f.room.phase, 'playing'); fresh.persistExtra();
    const archive = f.db.prepare('SELECT * FROM formal_automation_attempt_states WHERE room_id=?').get(f.id);
    assert.equal(archive.attempt_id, ''); assert.equal(archive.body, prior); assert.ok(archive.archived_at);
    const replay = f.automation.run(f.input([captured])); replay.persistExtra();
    assert.equal(f.room.current.combatEvents.length, 1, 'old applied keys cannot suppress the same evidence in the fresh attempt');
    assert.deepEqual(Object.keys(replay.state.applied), Object.keys(old.state.applied));
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_attempt_states WHERE room_id=?').get(f.id).body, prior);
  } finally { f.db.close(); }
});

test('a different attempt reopens a formerly completed requirement while legacy rooms keep their receipts', () => {
  const f = fixture(23);
  try {
    const pending = f.requirement('manual_completion');
    f.persist(f.automation.complete(f.input(), owner, body(pending, 'completion', { complete: true })));
    assert.equal(f.requirement('manual_completion'), undefined);
    const legacy = JSON.parse(f.db.prepare('SELECT body FROM formal_automation_states').get().body);
    delete legacy.attemptId;
    f.db.prepare('UPDATE formal_automation_states SET body=?').run(JSON.stringify(legacy));
    assert.equal(f.requirement('manual_completion'), undefined, 'missing attempt IDs remain the legacy empty attempt');
    f.room.current.companionAttemptId = 'fresh-attempt';
    assert.equal(f.requirement('manual_completion').key, pending.key);
    assert.deepEqual(f.automation.visible(f.room.id, owner).manualReceipts, []);
  } finally { f.db.close(); }
});

test('attempt archival and replacement roll back together on either archive or active-row failure', () => {
  const f = fixture(null);
  try {
    f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key: 'old-conflict' }] }));
    const prior = f.db.prepare('SELECT body FROM formal_automation_states').get().body;
    f.room.current.companionAttemptId = 'after-restart';
    const result = f.automation.run(f.input());
    f.db.exec(`CREATE TRIGGER reject_automation_archive BEFORE INSERT ON formal_automation_attempt_states
      BEGIN SELECT RAISE(ABORT, 'archive rejected'); END`);
    assert.throws(() => result.persistExtra(), /archive rejected/);
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_states').get().body, prior);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM formal_automation_attempt_states').get().n, 0);
    f.db.exec('DROP TRIGGER reject_automation_archive');
    f.db.exec(`CREATE TRIGGER reject_automation_replace BEFORE UPDATE ON formal_automation_states
      BEGIN SELECT RAISE(ABORT, 'replacement rejected'); END`);
    // Exercise nesting in the same outer transaction used by room persistence.
    f.db.exec('BEGIN');
    assert.throws(() => result.persistExtra(), /replacement rejected/);
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_states').get().body, prior);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM formal_automation_attempt_states').get().n, 0);
    f.db.exec('ROLLBACK'); f.db.exec('DROP TRIGGER reject_automation_replace');
    result.persistExtra();
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_attempt_states').get().body, prior);
    assert.equal(JSON.parse(f.db.prepare('SELECT body FROM formal_automation_states').get().body).attemptId, 'after-restart');
  } finally { f.db.close(); }
});

test('pending reviews and delayed persistence stay in their captured attempt', () => {
  const f = fixture(null);
  try {
    for (const player of f.room.players) f.persist(f.automation.confirm(f.input(), { playerId: player.id }));
    assert.doesNotThrow(() => f.automation.guard(f.room));
    const prior = f.db.prepare('SELECT body FROM formal_automation_states').get().body;
    const delayed = f.automation.run(f.input(), ({ room }) => {
      room.current.companionAttemptId = 'new-pending-attempt';
      assert.throws(() => f.automation.guard(room), /八位选手/, 'old pending reviews must not authorize the new attempt');
    });
    const fresh = f.persist(f.automation.run(f.input()));
    const currentBody = f.db.prepare('SELECT body FROM formal_automation_states').get().body;
    delayed.persistExtra();
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_states').get().body, currentBody);
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_attempt_states').get().body, prior);
    assert.deepEqual(fresh.state.reviews, {});
    assert.throws(() => f.automation.guard(f.room), /八位选手/);
    f.room.roundNumber++;
    delayed.persistExtra();
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_states WHERE round_number=1').get().body, currentBody,
      'a callback still cannot resurrect the old attempt after the website has advanced another round');
    assert.equal(f.db.prepare('SELECT body FROM formal_automation_attempt_states').get().body, prior);
  } finally { f.db.close(); }
});

test('delayed persistence retains its captured website round after the engine advances', () => {
  const f = fixture(null);
  try {
    const delayed = f.automation.run({ ...f.input(), effects: [{ type: 'review_required', key: 'round-one-conflict' }] });
    f.room.roundNumber = 2; f.room.current.companionAttemptId = 'round-two';
    f.persist(f.automation.run(f.input())); delayed.persistExtra();
    const rows = f.db.prepare('SELECT round_number,body FROM formal_automation_states ORDER BY round_number').all();
    assert.deepEqual(rows.map(row => row.round_number), [1, 2]);
    assert.equal(JSON.parse(rows[0].body).issues[0].key, 'round-one-conflict');
    assert.equal(JSON.parse(rows[0].body).attemptId, '');
    assert.deepEqual(JSON.parse(rows[1].body).issues, []); assert.equal(JSON.parse(rows[1].body).attemptId, 'round-two');
  } finally { f.db.close(); }
});
