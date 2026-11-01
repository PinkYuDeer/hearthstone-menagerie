import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { applyIngestCombatRecord } from '../../lib/ingest-combat-adapter.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { activatePassiveSkills, calcSettlement, ROLE_NAMES } from '../../lib/skills.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };
const animal = name => ROLE_NAMES.indexOf(name);
function fixture(name = '白狼') {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, autoConfirmScoreSkills: true });
  const judge = engine.createSession({ name: '战斗适配裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `适配${index}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '战斗领域适配', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, payload = {}) => engine.action(id, judge.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, index) => engine.action(id, actor.token, { type: 'join', seat: index + 1, revision: room().revision }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, animal(index === 0 ? name : '小猫')]));
  activatePassiveSkills(room(), { enteringGame: true });
  let request = room().current.skills.find(value => value.playerId === ids[0] && value.kind !== 'copy');
  if (name === '白狼' || name === '猫头鹰') {
    const owner = actors[0];
    engine.action(id, owner.token, { type: 'request_skill', payload: name === '白狼' ? { targetIds: ids.slice(1, 4) } : { gameRound: 6 }, revision: room().revision });
    request = room().current.skills.at(-1);
  }
  room().phase = 'playing';
  room().current.rankings = [...ids];
  room().current.eliminationRounds = Object.fromEntries(ids.slice(1).map(value => [value, 12]));
  const ctx = { room, domain: payload => engine.applyCompanionAction(id, payload), refresh: () => {} };
  const apply = payload => applyIngestCombatRecord(ctx, { type: 'apply_ingest_combat_record', operation: 'register',
    logicalKey: `kill:${ids[1]}`, recordType: 'combat', recordId: null, requestId: null,
    evidenceDigest: 'a'.repeat(64), authority: 'ingest_auto', annotation: null, ...payload }, fail);
  const kill = (victim = 1, killer = 0) => ({ type: 'record_combat', killerId: ids[killer], victimId: ids[victim], gameRound: 12, lethal: true });
  return { engine, judge, actors, id, ids, room, act, apply, kill, request };
}

test('internal adapter returns exact domain ID and replays without another kill or ownership theft', () => {
  const g = fixture();
  const first = g.apply({ domainAction: g.kill() });
  assert.equal(first.created, true); assert.equal(first.authority, 'ingest_auto');
  assert.equal(g.room().current.combatEvents[0].id, first.recordId);
  const replay = g.apply({ recordId: first.recordId, domainAction: g.kill() });
  assert.equal(replay.recordId, first.recordId); assert.equal(replay.created, false);
  assert.equal(effectiveCombatEvents(g.room()).length, 1);
  assert.equal(calcSettlement(g.room()).results.find(row => row.playerId === g.ids[0]).skillScore, 2);
});

test('pending owl and rooster reports cannot block reliable automatic domain registration', () => {
  for (const [animalName, metric] of [['猫头鹰', null], ['雄鸡', 'courage'], ['雄鸡', 'armored_win']]) {
    const g = fixture(animalName); g.room().phase = 'postgame';
    const domainAction = { type: 'record_skill_battle', skillRequestId: g.request.id, gameRound: 12,
      ...(metric === 'courage' ? { metric, opponentId: g.ids[1], selfHealth: 20, opponentHealth: 30, damage: 10 }
        : metric === 'armored_win' ? { metric, armor: 1 } : { opponentId: g.ids[1], outcome: 'win' }) };
    g.engine.action(g.id, g.actors[0].token, { ...domainAction, ...(metric === 'courage' ? { gameRound: 11 } : {}), revision: g.room().revision });
    const pending = g.room().current.battleReports.at(-1); assert.equal(pending.status, 'pending');
    const receipt = g.apply({ logicalKey: `battle:${g.request.id}:${metric ?? 'owl:12'}`, recordType: 'battle',
      requestId: g.request.id, domainAction });
    assert.equal(receipt.authority, 'ingest_auto');
    assert.equal(g.room().current.battleReports.find(row => row.id === receipt.recordId).status, 'approved');
    assert.equal(g.room().current.battleReports.find(row => row.id === pending.id).status, 'superseded');
  }
});

test('pending postgame claims cannot block reliable automatic fact checks', () => {
  const g = fixture('雄鸡'); g.room().phase = 'postgame';
  const domainAction = { type: 'submit_postgame_combat_check', skillRequestId: g.request.id, noTrigger: true };
  g.engine.action(g.id, g.actors[0].token, { ...domainAction, revision: g.room().revision });
  const pending = g.room().current.postgameCombatChecks.at(-1); assert.equal(pending.status, 'pending');
  const receipt = g.apply({ logicalKey: `check:${g.request.id}`, recordType: 'postgame_check',
    requestId: g.request.id, domainAction });
  assert.equal(receipt.authority, 'ingest_auto');
  assert.equal(g.room().current.postgameCombatChecks.find(row => row.id === receipt.recordId).status, 'approved');
  assert.equal(g.room().current.postgameCombatChecks.find(row => row.id === pending.id).status, 'superseded');
});

test('suspension removes the shared kill from actual scoring and restoration validates it with the same ID', () => {
  const g = fixture(), first = g.apply({ domainAction: g.kill() });
  const suspended = g.apply({ recordId: first.recordId, operation: 'suspend' });
  assert.equal(suspended.state, 'suspended'); assert.equal(effectiveCombatEvents(g.room()).length, 0);
  assert.equal(calcSettlement(g.room()).results.find(row => row.playerId === g.ids[0]).skillScore, 0);
  const restored = g.apply({ recordId: first.recordId, operation: 'restore', domainAction: g.kill(), authority: 'human' });
  assert.equal(restored.recordId, first.recordId); assert.equal(restored.authority, 'human');
  assert.equal(effectiveCombatEvents(g.room()).length, 1);
  g.apply({ recordId: first.recordId, operation: 'suspend' });
  assert.equal(effectiveCombatEvents(g.room()).length, 1, 'capture cannot suspend an explicitly human-owned record');
});

test('current replacement retains a withdrawn audit record and returns the actual replacement ID', () => {
  const g = fixture(), first = g.apply({ domainAction: g.kill() });
  g.apply({ recordId: first.recordId, operation: 'suspend' });
  const replacement = g.apply({ recordId: first.recordId, domainAction: g.kill(1, 2) });
  assert.notEqual(replacement.recordId, first.recordId);
  assert.equal(effectiveCombatEvents(g.room())[0].killerId, g.ids[2]);
  assert.equal(g.room().current.combatEvents.find(row => row.id === first.recordId).ingestCombat.state, 'withdrawn');
});

test('a same-value manual kill remains authoritative and conflicting capture cannot add a second death', () => {
  const g = fixture(); g.act('record_combat', g.kill());
  const id = g.room().current.combatEvents[0].id;
  const receipt = g.apply({ domainAction: g.kill() });
  assert.equal(receipt.recordId, id); assert.equal(receipt.authority, 'human'); assert.equal(receipt.created, false);
  assert.equal(g.room().current.combatEvents[0].ingestCombat, undefined);
  const before = g.engine.serialize();
  assert.throws(() => g.apply({ domainAction: g.kill(1, 2) }), error => error.status === 409);
  assert.deepEqual(g.engine.serialize(), before);
});

test('Ren annotation is separate from kill effectiveness and is stripped from public audit metadata', () => {
  const g = fixture(), receipt = g.apply({ domainAction: g.kill() });
  g.apply({ operation: 'annotate', recordId: receipt.recordId,
    annotation: { alivePlayerIds: g.ids.filter(id => id !== g.ids[1]), ingestKillCoverageThroughRound: 12 } });
  const event = effectiveCombatEvents(g.room())[0]; assert.equal(event.ingestKillCoverageThroughRound, 12);
  const view = projectRoom(g.room(), { isJudge: true });
  assert.equal(view.current.combatEvents[0].ingestCombat, undefined);
  g.apply({ operation: 'annotate', recordId: receipt.recordId,
    annotation: { alivePlayerIds: null, ingestKillCoverageThroughRound: null } });
  assert.equal(effectiveCombatEvents(g.room()).length, 1);
  assert.equal(effectiveCombatEvents(g.room())[0].alivePlayerIds, undefined);
});

test('private adapter capability cannot be invoked by judge HTTP-equivalent actions or companion capability', () => {
  const g = fixture(), payload = { operation: 'register', domainAction: g.kill() };
  assert.throws(() => g.act('apply_ingest_combat_record', payload), error => error.status === 403);
  assert.throws(() => g.engine.applyCompanionAction(g.id, { type: 'apply_ingest_combat_record', ...payload }), error => error.status === 403);
  assert.equal(g.room().current.combatEvents.length, 0);
});
