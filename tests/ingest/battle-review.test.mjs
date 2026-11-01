import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { ingestBattleEvidenceDigest, registerIngestBattles } from '../../lib/ingest-battle-registration.mjs';

function fixture() {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '战斗复核裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `战斗复核${index + 1}#1000`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '战果与实际损失复核', plannedRounds: 1 }).id;
  const act = (actor, type, payload = {}) => engine.action(id, actor.token,
    { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  actors.forEach((actor, index) => act(actor, 'join', { seat: index + 1 }));
  let room = engine.getPrivateRoom(id);
  const ids = room.players.map(player => player.id);
  room.current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, [23, 21, 3, 4, 6, 8, 9, 10][index]]));
  room.phase = 'pregame';
  act(actors[0], 'request_skill', { payload: { gameRound: 6 } });
  for (const request of engine.getPrivateRoom(id).current.skills.filter(item => item.status === 'pending'))
    act(judge, 'resolve_skill', { requestId: request.id, approved: true });
  act(judge, 'start_game');
  room = engine.getPrivateRoom(id); room.current.rankings = ids;
  room.formalCompanion = { enabled: true, version: 2, gameUuid: 'battle-review-game', roomRound: 1,
    leaderboards: { 11: { boundary: 'round_start', phase: 'recruit',
      players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) } },
    rosterStatus: { players: ids.map(playerId => ({ playerId })) },
    battles: { [`11:${ids[0]}`]: { gameRound: 11, playerId: ids[0], opponentPlayerId: ids[1], result: 'win' },
      [`11:${ids[1]}`]: { gameRound: 11, playerId: ids[1], opponentPlayerId: ids[0], result: 'loss' } },
    actualBattles: { [`11:${ids[0]}`]: { gameRound: 11, playerId: ids[0], opponentPlayerId: ids[1], outcome: 'win',
      healthLost: 8, armorLost: 2, damageApplied: 10, lethal: false, ghost: false, evidenceRefs: ['battle-proof:1'] },
    [`11:${ids[1]}`]: { gameRound: 11, playerId: ids[1], opponentPlayerId: ids[0], outcome: 'loss',
      healthLost: 8, armorLost: 2, damageApplied: 10, lethal: false, ghost: false, evidenceRefs: ['battle-proof:2'] } } };
  const current = () => engine.getPrivateRoom(id);
  const register = () => registerIngestBattles(engine, current());
  const conflict = () => { current().formalCompanion.battles[`11:${ids[0]}`].ghost = true; register(); };
  const resolve = (review, approved) => act(judge, 'review_ingest_battle', { reviewId: review.id,
    digest: review.digest, approved, note: approved ? '裁判核对原始证据后保留真实战斗' : '裁判核对后撤销冲突战斗事实' });
  return { engine, id, ids, actors, judge, act, room: current, register, conflict, resolve };
}

for (const approved of [false, true]) test(`battle and damage review ${approved ? 'retention' : 'withdrawal'} unblocks real settlement and preserves the actual final scores`, () => {
  const g = fixture();
  assert.deepEqual(g.register(), { registered: 2 });
  g.room().phase = 'settlement'; g.engine.calculateSkills(g.room());
  const before = g.engine.results(g.room());
  assert.equal(before.find(row => row.playerId === g.ids[0]).skillScore, -0.5);
  assert.equal(before.find(row => row.playerId === g.ids[1]).skillScore, 0.5);
  g.conflict();
  assert.equal(g.room().current.ingestBattleReviews.filter(item => item.status === 'pending').length, 2);
  for (const type of ['finish_game', 'settle_match', 'prepare_settlement', 'confirm_settlement', 'add_overtime'])
    assert.throws(() => g.act(g.judge, type), /战斗.*复核/);
  for (const review of structuredClone(g.room().current.ingestBattleReviews)) g.resolve(review, approved);
  g.register();
  assert.equal(g.room().current.ingestBattleReviews.every(item => item.status === 'resolved'), true);
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room().phase, 'finished');
  const results = g.room().rounds[0].results;
  assert.equal(results.find(row => row.playerId === g.ids[0]).finalScore, 9 + (approved ? -0.5 : 0));
  assert.equal(results.find(row => row.playerId === g.ids[1]).finalScore, 7 + (approved ? 0.5 : 0));
  assert.equal(g.room().rounds[0].ingestBattleReviews.length, 2, 'resolved evidence reviews remain in the round audit');
  if (!approved) {
    assert.equal(g.room().current.battleReports[0].status, 'withdrawn');
    assert.equal(g.room().current.damageReports[0].status, 'withdrawn');
  }
});

test('only the real judge can resolve evidence reviews; caller fields and the companion capability cannot impersonate that decision', () => {
  const g = fixture(); g.register(); g.conflict();
  const review = g.room().current.ingestBattleReviews[0];
  const payload = { type: 'review_ingest_battle', reviewId: review.id, digest: review.digest, approved: true,
    note: '不能代替裁判', role: 'judge', ingestEvidenceVersion: 2 };
  assert.throws(() => g.act(g.actors[0], payload.type, payload), /裁判/);
  assert.throws(() => g.engine.applyCompanionAction(g.id, payload), /不支持此操作/);
  assert.equal(g.room().current.ingestBattleReviews[0].status, 'pending');
});

test('new source evidence invalidates a displayed digest even before the next adapter run', () => {
  const g = fixture(); g.register(); g.conflict();
  const old = structuredClone(g.room().current.ingestBattleReviews[0]);
  (g.room().formalCompanion.reviews ??= []).push({ kind: 'battle.actual', playerId: g.ids[0], gameRound: 11,
    value: { reason: 'additional_source_conflict', candidates: ['win', 'loss'] } });
  const registration = g.room().formalCompanion.battleRegistrations[old.provenanceKey];
  assert.notEqual(ingestBattleEvidenceDigest(g.room(), registration), old.digest);
  assert.throws(() => g.resolve(old, true), /证据已更新/);
  g.register();
  assert.notEqual(g.room().current.ingestBattleReviews[0].digest, old.digest);
  assert.throws(() => g.resolve(old, false), /证据已更新/);
  assert.equal(g.room().current.ingestBattleReviews[0].status, 'pending');
});

test('the existing judge withdrawal resolves its own review and survives serialization without restoring a score', () => {
  const g = fixture(); g.register(); g.room().phase = 'settlement'; g.conflict();
  const report = g.room().current.battleReports[0];
  g.act(g.judge, 'remove_skill_battle', { reportId: report.id });
  assert.equal(g.room().current.battleReports[0].status, 'withdrawn');
  assert.equal(g.room().current.ingestBattleReviews.find(item => item.reportType === 'battle').status, 'resolved');
  const remaining = g.room().current.ingestBattleReviews.find(item => item.status === 'pending');
  g.resolve(remaining, false);
  const recovered = new TournamentEngine({ rooms: structuredClone(g.engine.rooms), sessions: structuredClone(g.engine.sessions) }, { godWorkflowVersion: 1 });
  assert.deepEqual(registerIngestBattles(recovered, recovered.getPrivateRoom(g.id)), { registered: 0 });
  assert.equal(recovered.getPrivateRoom(g.id).current.battleReports[0].status, 'withdrawn');
  assert.equal(recovered.getPrivateRoom(g.id).current.ingestBattleReviews.every(item => item.status === 'resolved'), true);
});

test('same-game late facts may enter settlement only with the in-process v2 evidence capability', () => {
  const g = fixture(); g.room().phase = 'settlement';
  const owl = g.room().current.skills.find(item => item.playerId === g.ids[0]);
  const hedgehog = g.room().current.skills.find(item => item.playerId === g.ids[1]);
  assert.throws(() => g.act(g.judge, 'record_skill_battle', { skillRequestId: owl.id, opponentId: g.ids[1],
    gameRound: 11, outcome: 'win', ingestEvidenceVersion: 2 }), /当前阶段/);
  assert.throws(() => g.act(g.judge, 'report_skunk_damage', { skillRequestId: hedgehog.id, playerId: g.ids[1], noTrigger: false,
    entries: [{ killerId: g.ids[0], gameRound: 11, outcome: 'loss', damage: 10 }], ingestEvidenceVersion: 2 }), /当前阶段/);
  assert.deepEqual(g.register(), { registered: 2 });
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room().phase, 'finished');
  assert.equal(g.room().rounds[0].results.find(row => row.playerId === g.ids[0]).finalScore, 8.5);
  assert.deepEqual(g.register(), { registered: 0 }, 'a finished game never accepts another automatic registration');
});
