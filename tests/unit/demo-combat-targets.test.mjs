import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoController, DemoTournamentEngine } from '../../lib/demo.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

function fixture(mode, source = 'god') {
  const engine = new DemoTournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ name: '演示狩猎裁判', role: 'judge' });
  const id = engine.createRoom(judge.token, { title: '共享演示狩猎回归', plannedRounds: 1 }).id;
  const controller = new DemoController(engine, { mode, random: () => 0 });
  for (let seat = 1; seat <= 8; seat++) controller.fillSeat(id, judge.token, seat);
  const room = () => engine.getPrivateRoom(id);
  const ids = room().players.map(player => player.id);
  const act = (token, payload) => controller.act(id, token, payload);
  const judgeAct = payload => act(judge.token, payload);
  room().phase = 'pregame';
  const roles = source === 'god' ? [2, 3, 4, 6, 10, 14, 19, 22]
    : source === 'copy' ? [7, 3, 4, 6, 10, 14, 19, 17] : [17, 3, 4, 6, 10, 14, 19, 22];
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, roles[index]]));
  judgeAct({ type: 'choose_god_role', roleId: source === 'god' ? 17 : 26 });
  const token = source === 'god' ? judge.token : controller.botToken(room(), ids[0]);
  if (source === 'copy') {
    act(token, { type: 'request_skill', payload: { mode: 'copy', targetId: ids[7] } });
    judgeAct({ type: 'resolve_skill', requestId: room().current.skills.at(-1).id, approved: true });
  }
  // A deferred God declaration may name its eventual host. Keep that host
  // first so a zero random stream deterministically reproduces the old bug.
  const declared = source === 'god' ? [ids[0], ids[4], ids[5]] : [ids[3], ids[4], ids[5]];
  act(token, { type: source === 'god' ? 'request_god_skill' : 'request_skill',
    payload: { ...(source === 'copy' ? { mode: 'use' } : {}), targetIds: declared } });
  const requestId = room().current.skills.at(-1).id;
  judgeAct({ type: 'resolve_skill', requestId, approved: true });
  judgeAct({ type: 'start_game', skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  judgeAct({ type: 'bind_god', gameRound: 8, playerId: ids[0] });
  return { controller, engine, judge, id, ids, requestId, declared, get room() { return room(); } };
}

for (const mode of ['auto', 'test', 'player', 'judge']) {
  test(`${mode} shared demo driver reports God wolf combat after binding one declared target as its host`, () => {
    const g = fixture(mode);
    const request = g.room.current.skills.find(item => item.id === g.requestId);
    assert.equal(request.playerId, g.ids[0]);
    assert.deepEqual(request.payload.targetIds, g.declared, 'the approved declaration stays unchanged');
    const before = structuredClone(request);
    const plan = g.controller.reportPlan(g.room, g.judge.token);
    assert.equal(plan.payload.skillRequestId, g.requestId);
    assert.equal(plan.payload.type, 'record_combat');
    // Exercise the production validator, not a duplicate of its conditions.
    // Old code selects the host as victim and an unrelated killer, and fails.
    assert.doesNotThrow(() => g.controller.applyPlan(g.id, g.judge.token, plan));
    assert.equal(plan.payload.killerId, g.ids[0]);
    assert.ok(g.declared.slice(1).includes(plan.payload.victimId));
    const event = g.room.current.combatEvents.at(-1);
    assert.equal(event.killerId, g.ids[0]);
    assert.equal(event.victimId, plan.payload.victimId);
    assert.equal(event.gameRound, 10);
    const saved = g.room.current.skills.find(item => item.id === g.requestId);
    assert.deepEqual(saved.payload, before.payload, 'simulation cannot rewrite a confirmed declaration');
    assert.equal(saved.playerId, before.playerId);
    assert.equal(saved.ownerId, before.ownerId);
  });
}

for (const source of ['native', 'copy']) test(`${source} wolf demo combat retains its actual skill owner and takes effect without referee review`, () => {
  const g = fixture('test', source);
  const plan = g.controller.reportPlan(g.room, g.judge.token);
  assert.equal(plan.payload.skillRequestId, g.requestId);
  g.controller.applyPlan(g.id, g.judge.token, plan);
  const report = g.room.current.combatReports.at(-1);
  assert.equal(report.skillRequestId, g.requestId);
  assert.equal(report.playerId, g.ids[0]);
  assert.equal(report.status, 'approved');
  assert.equal(report.automatic, true);
  assert.ok(g.declared.includes(report.victimId));
  assert.equal(g.room.current.combatEvents.length, 1, 'a wolf hunt registration takes effect at once');
  assert.equal(g.room.current.combatEvents[0].id, report.eventId);
});
