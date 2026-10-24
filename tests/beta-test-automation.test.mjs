import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../lib/tournament.mjs';
import { fillBetaTestSeats } from '../lib/beta-test-bots.mjs';
import { createFormalAutomation } from '../lib/formal-automation.mjs';
import { projectFormalConflictReview, recordFormalConflictVote } from '../lib/formal-conflict-review.mjs';

function fixture(count = 1) {
  let automation;
  const engine = new TournamentEngine({}, { betaTestRoomsEnabled: true, godWorkflowVersion: 1,
    formalSettlementGuard: room => automation.guard(room) });
  const humans = Array.from({ length: count }, (_, i) => engine.createSession({ role: 'player', name: `真实${i + 1}#1000` }));
  const id = engine.createRoom(humans[0].token, { title: '缺人测试自动协调', plannedRounds: 1, settings: { betaTest: true } }).id;
  const act = (session, type, values = {}) => engine.action(id, session.token, { type, ...values, revision: engine.getPrivateRoom(id).revision });
  humans.forEach((session, index) => act(session, 'join', { seat: index + 1 }));
  fillBetaTestSeats(engine, engine.getPrivateRoom(id), humans[0]);
  const db = new DatabaseSync(':memory:'); automation = createFormalAutomation({ engine, db });
  const input = (extra = {}) => ({ roomId: id, state: { projections: [], ...extra } });
  const persist = result => { result.persistExtra(); return result; };
  const viewer = index => ({ playerId: engine.getPrivateRoom(id).players.find(p => p.sessionToken === humans[index].token).id });
  const f = { engine, humans, id, db, automation, input, persist, act, viewer, get room() { return engine.getPrivateRoom(id); } };
  return f;
}
function pregame(f, roleBySeat = {}) {
  f.persist(f.automation.run(f.input())); assert.equal(f.room.phase, 'draw');
  f.room.current.picks = Object.fromEntries(f.room.players.map(p => [p.id, roleBySeat[p.seat] ?? (p.testBot ? 5 : 3)]));
  f.room.current.animalRefreshOpensAt = new Date(Date.now() - 10).toISOString();
  for (const session of f.humans) {
    const player = f.room.players.find(p => p.sessionToken === session.token);
    f.act(session, 'confirm_draw_animal', { expectedRoleId: f.room.current.picks[player.id] });
  }
  f.persist(f.automation.run(f.input())); assert.equal(f.room.phase, 'pregame');
}
const submit = (requirement, reportType, values) => ({ requirementKey: requirement.key, reportType, values, complete: true });
const terminal = f => f.persist(f.automation.run({ ...f.input(), effects: [{ type: 'terminal_rankings', key: 'actual-terminal', gameRound: 12,
  placements: f.room.players.map((p, i) => ({ playerId: p.id, rank: i + 1, gameRound: 12 })) }] }));

for (const count of [1, 2, 7, 8]) test(`${count} humans decide unused pregame active skills and review while bots allow the real lifecycle`, () => {
  const f = fixture(count); pregame(f);
  const ready = f.automation.visible(f.id, f.viewer(0)).pregameReady;
  assert.equal(ready.confirmedPlayerIds.length, 8 - count); assert.deepEqual(ready.neededPlayerIds, f.humans.map((_, i) => f.viewer(i).playerId));
  for (let i = 0; i < count; i++) {
    f.persist(f.automation.pregame(f.input(), f.viewer(i), { confirmed: true }));
    assert.equal(f.room.phase, i === count - 1 ? 'playing' : 'pregame');
  }
  const settledTick = f.persist(f.automation.run(f.input())), before = JSON.stringify(f.engine.serialize());
  const idle = f.persist(f.automation.run(f.input()));
  assert.equal(idle.changed, false); assert.equal(JSON.stringify(f.engine.serialize()), before);
  assert.equal(settledTick.state.observations.some(r => r.windowComplete === true), false);
  terminal(f); assert.equal(f.room.phase, 'postgame');
  assert.equal(f.automation.visible(f.id, f.viewer(0)).review.confirmedPlayerIds.length, 8 - count);
  for (let i = 0; i < count; i++) {
    f.persist(f.automation.confirm(f.input(), f.viewer(i)));
    assert.equal(f.room.phase, i === count - 1 ? 'finished' : 'postgame');
  }
  assert.equal(f.room.rounds.length, 1); assert.equal(f.room.rounds[0].results.length, 8);
  assert.equal(Object.values(f.engine.sessions).some(s => s.role === 'judge'), false); f.db.close();
});

test('bot battle facts stay missing until a real human explicitly records each concrete battle', () => {
  const f = fixture(2); pregame(f, { 3: 22 });
  for (let i = 0; i < 2; i++) f.persist(f.automation.pregame(f.input(), f.viewer(i), { confirmed: true }));
  terminal(f); const bot = f.room.players.find(p => p.seat === 3);
  const pending = f.automation.visible(f.id, f.viewer(0)).requirements.filter(r => r.playerId === bot.id && r.kind === 'manual_battle');
  assert.equal(pending.length, 3); assert.equal(f.room.current.battleReports.length, 0);
  assert.ok(pending.every(r => r.canComplete && r.delegatedFor.testBot && r.delegatedFor.playerId === bot.id));
  assert.throws(() => f.automation.confirm(f.input(), f.viewer(0)), /待补信息/);
  assert.throws(() => f.automation.complete(f.input(), f.viewer(0), submit(pending[0], 'completion', { complete: true })), /具体事实/);
  for (const requirement of pending) f.persist(f.automation.complete(f.input(), f.viewer(0), submit(requirement, 'peacock_battle', {
    gameRound: requirement.gameRound, opponentId: f.viewer(1).playerId, selfCount: 2, opponentCount: 1,
  })));
  assert.equal(f.room.current.battleReports.length, 3);
  const visible = f.automation.visible(f.id, f.viewer(0));
  assert.equal(visible.requirements.length, 0); assert.equal(visible.manualReceipts.length, 3);
  assert.ok(visible.manualReceipts.every(r => r.submittedBy === f.viewer(0).playerId && r.delegatedFor.playerId === bot.id));
  assert.equal(visible.review.neededPlayerIds.length, 2); assert.equal(f.room.phase, 'postgame'); f.db.close();
});

test('accepted bot declarations get automatic acknowledgements while selfOnly executions remain explicit human statements', () => {
  const f = fixture(2); pregame(f, { 3: 16 });
  for (let i = 0; i < 2; i++) f.persist(f.automation.pregame(f.input(), f.viewer(i), { confirmed: true }));
  const armorRequirement = f.automation.visible(f.id, f.viewer(0)).requirements.find(r => r.kind === 'manual_initial_armor');
  assert.ok(armorRequirement?.delegatedFor); assert.equal(armorRequirement.selfOnly, true);
  const initialArmorByPlayer = Object.fromEntries(f.room.players.map(p => [p.id, p.seat === 3 ? 0 : 20]));
  f.persist(f.automation.complete(f.input(), f.viewer(0), submit(armorRequirement, 'initial_armor', { initialArmorByPlayer })));
  f.persist(f.automation.run(f.input()));
  const skill = f.room.current.skills.find(r => r.roleId === 16 && r.kind !== 'copy'); assert.ok(skill);
  assert.equal(skill.status, 'approved');
  const botIds = new Set(f.room.players.filter(p => p.testBot).map(p => p.id));
  const affectedBots = skill.collaboration.playerIds.filter(id => botIds.has(id)); assert.ok(affectedBots.length);
  assert.ok(affectedBots.every(id => skill.collaboration.acknowledgedPlayerIds.includes(id)));
  assert.ok(affectedBots.every(id => !skill.collaboration.completedPlayerIds?.includes(id)));
  const viewer = f.viewer(0), requirement = f.automation.visible(f.id, viewer).requirements.find(r => r.kind === 'execution' && r.delegatedFor && r.skillRequestId === skill.id);
  assert.ok(requirement?.selfOnly); assert.equal(requirement.canComplete, true);
  for (const human of f.humans) {
    const player = f.room.players.find(p => p.sessionToken === human.token);
    if (skill.collaboration.playerIds.includes(player.id)) f.act(human, 'acknowledge_skill_collaboration', { requestId: skill.id });
  }
  assert.throws(() => f.automation.complete(f.input(), viewer, submit(requirement, 'execution', { requestId: skill.id, playerId: requirement.playerId, completed: false })), /尚未实际执行/);
  f.persist(f.automation.complete(f.input(), viewer, submit(requirement, 'execution', { requestId: skill.id, playerId: requirement.playerId, completed: true })));
  assert.ok(f.room.current.skills.find(r => r.id === skill.id).collaboration.completedPlayerIds.includes(requirement.playerId));
  const otherHuman = f.automation.visible(f.id, f.viewer(1)).requirements.find(r => r.kind === 'execution' && r.playerId === f.viewer(1).playerId && r.skillRequestId === skill.id);
  assert.ok(otherHuman);
  assert.throws(() => f.automation.complete(f.input(), viewer, submit(otherHuman, 'execution', { requestId: skill.id, playerId: otherHuman.playerId, completed: true })), e => e.status === 403);
  assert.throws(() => f.automation.complete(f.input(), { ...viewer, isJudge: true }, submit(requirement, 'execution', { requestId: skill.id, playerId: requirement.playerId, completed: true })), e => e.status === 403);
  f.db.close();
});

test('beta roster conflicts are visible blocking issues that no human vote can override', () => {
  const f = fixture(); pregame(f);
  f.persist(f.automation.run(f.input({ issues: ['beta_roster_conflict'] })));
  const visible = f.automation.visible(f.id, f.viewer(0));
  const issue = visible.issues.find(i => i.key === 'beta_roster_conflict');
  assert.equal(issue.blocking, true); assert.equal(issue.canVote, false); assert.equal(visible.reviewRequired, true);
  assert.throws(() => f.automation.conflict(f.input(), f.viewer(0), { issueKey: issue.key, confirmed: true }), /不能通过投票/);
  assert.throws(() => f.automation.guard(f.room), /证据冲突/); f.db.close();
});

test('beta evidence conflicts require every real human and the full eight-seat roster, with no bot votes', () => {
  const f = fixture(2), issueKey = 'battle:2', options = { players: f.room.players, betaTest: f.room.betaTest, issueKey, digest: 'actual-current', votes: {} };
  const first = recordFormalConflictVote({ ...options, playerId: f.viewer(0).playerId, confirmed: true });
  assert.equal(first.review.resolved, false); assert.deepEqual(first.review.neededPlayerIds, [f.viewer(1).playerId]);
  const last = recordFormalConflictVote({ ...options, votes: first.votes, playerId: f.viewer(1).playerId, confirmed: true });
  assert.equal(last.review.resolved, true);
  assert.throws(() => recordFormalConflictVote({ ...options, playerId: f.room.players.find(p => p.testBot).id, confirmed: true }), e => e.status === 403);
  assert.equal(projectFormalConflictReview({ ...options, players: f.room.players.slice(0, 7), votes: last.votes }).resolved, false);
  assert.equal(projectFormalConflictReview({ ...options, betaTest: undefined, votes: last.votes }).resolved, false);
  f.db.close();
});

test('later rounds let bots complete sequential draft choices and ready their picks while waiting for the real player', () => {
  const f = fixture(); f.room.plannedRounds = 2; pregame(f);
  f.persist(f.automation.pregame(f.input(), f.viewer(0), { confirmed: true }));
  terminal(f); f.persist(f.automation.confirm(f.input(), f.viewer(0)));
  assert.equal(f.room.roundNumber, 2); assert.equal(f.room.phase, 'ban');
  f.persist(f.automation.run(f.input()));
  assert.equal(f.room.phase, 'pick'); assert.equal(f.room.current.banOrder.length, 3);
  assert.ok(f.room.current.banOrder.every(id => f.room.current.banConfirmed[id]));
  const humanId = f.viewer(0).playerId; assert.equal(f.room.current.picks[humanId], undefined);
  assert.equal(Object.keys(f.room.current.picks).length, 7);
  const unavailable = new Set([...Object.values(f.room.current.bans).flat(), ...Object.values(f.room.current.picks)]);
  const roleId = [3, 4, 7, 12, 13, 14, 16, 17, 18, 19, 22, 23, 25].find(role => !unavailable.has(role));
  f.act(f.humans[0], 'pick', { roleId });
  f.persist(f.automation.run(f.input())); assert.equal(f.room.phase, 'pick');
  f.act(f.humans[0], 'confirm_pick_animal', { draftRound: 2, expectedRoleId: roleId });
  f.persist(f.automation.run(f.input())); assert.equal(f.room.phase, 'pregame');
  const ready = f.automation.visible(f.id, f.viewer(0)).pregameReady;
  assert.deepEqual(ready.declinablePlayerIds, [humanId]);
  assert.ok(ready.neededPlayerIds.includes(humanId)); f.db.close();
});

test('a changed current digest invalidates prior real review and never allows a bot-only finalization', () => {
  const f = fixture(2); pregame(f);
  for (let i = 0; i < 2; i++) f.persist(f.automation.pregame(f.input(), f.viewer(i), { confirmed: true }));
  terminal(f); f.persist(f.automation.confirm(f.input(), f.viewer(0)));
  const eliminated = f.room.current.rankings[7];
  f.engine.applyCompanionAction(f.id, { type: 'set_elimination_round', playerId: eliminated, gameRound: 13 });
  f.persist(f.automation.run(f.input()));
  assert.equal(f.room.phase, 'postgame');
  assert.deepEqual(f.automation.visible(f.id, f.viewer(0)).review.neededPlayerIds, [f.viewer(0).playerId, f.viewer(1).playerId]);
  f.persist(f.automation.confirm(f.input(), f.viewer(1))); assert.equal(f.room.phase, 'postgame');
  f.persist(f.automation.confirm(f.input(), f.viewer(0))); assert.equal(f.room.phase, 'finished'); f.db.close();
});

test('delegated facts and selfOnly allowances disappear when the server capability is disabled', () => {
  const f = fixture(2); pregame(f, { 3: 22 });
  for (let i = 0; i < 2; i++) f.persist(f.automation.pregame(f.input(), f.viewer(i), { confirmed: true }));
  terminal(f);
  const requirement = f.automation.visible(f.id, f.viewer(0)).requirements.find(r => r.delegatedFor && r.kind === 'manual_battle');
  assert.ok(requirement); f.engine.betaTestRoomsEnabled = false;
  assert.equal(f.automation.visible(f.id, f.viewer(0)).requirements.some(r => r.key === requirement.key), false);
  assert.throws(() => f.automation.complete(f.input(), f.viewer(0), submit(requirement, 'peacock_battle', {
    gameRound: requirement.gameRound, opponentId: f.viewer(1).playerId, selfCount: 2, opponentCount: 1,
  })), e => e.status === 403);
  f.db.close();
});

test('unused optional bot abilities do not become delegated missing facts or opt-out forms', () => {
  const f = fixture(); pregame(f, { 2: 6 });
  const requirement = f.automation.visible(f.id, f.viewer(0)).requirements.find(r => r.kind === 'declaration' && r.delegatedFor);
  assert.equal(requirement, undefined);
  f.db.close();
});
