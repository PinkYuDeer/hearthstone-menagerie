import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { applyIngestCombatRecord } from '../../lib/ingest-combat-adapter.mjs';
import { combatScope } from '../../lib/ingest-combat-common.mjs';
import { currentCombatVerdict, effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';
import { activatePassiveSkills, calcSettlement, pufferfishExplosions, pufferfishSurvivorIds, ROLE_NAMES,
  roosterRenSurvivorIds } from '../../lib/skills.mjs';
import { pufferfishUploadRequired } from '../../lib/ingest-pufferfish.mjs';
import { postgameCombatChecks, postgameCombatFacts } from '../../lib/postgame.mjs';
import { postgameCombatChecks as mainPostgameCombatChecks } from '../../../动物园里有什么/lib/postgame.mjs';
import { projectRoom } from '../../lib/visibility.mjs';
import { projectRoom as projectMainRoom } from '../../../动物园里有什么/lib/visibility.mjs';
import { currentCombatVerdict as mainCombatVerdict } from '../../../动物园里有什么/lib/ingest-combat-state.mjs';

const fail = (message, status) => { throw Object.assign(new Error(message), { status }); };

for (const [site, read] of [['beta', currentCombatVerdict], ['main', mainCombatVerdict]]) {
test(`${site} combat verdict readers require the exact current scope, including a missing or wrong-round game binding`, () => {
  const room = { id: 'reader-scope', roundNumber: 1, formalCompanion: { roomRound: 1, gameUuid: 'game-a' },
    current: { companionAttemptId: 'attempt-a' } };
  const verdict = { state: 'no_trigger', window: { closed: true }, evidence: { complete: true } };
  room.current.ingestCombatLedger = { scope: combatScope(room),
    evaluations: [{ requestId: 'reader-request', metric: 'kills', verdict }] };
  assert.equal(read(room, 'reader-request', 'kills'), verdict);
  room.formalCompanion.roomRound = 2;
  assert.equal(read(room, 'reader-request', 'kills'), null);
  delete room.formalCompanion;
  assert.equal(read(room, 'reader-request', 'kills'), null);
});
}

function fixture(animal = '小猫') {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '消费者审核裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `消费者${i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '消费者有效记录审核', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (type, data = {}) => engine.action(id, judge.token, { type, ...data, revision: room().revision });
  actors.forEach((actor, i) => engine.action(id, actor.token, { type: 'join', seat: i + 1, revision: room().revision }));
  const ids = room().players.map(player => player.id);
  room().phase = 'pregame';
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, ROLE_NAMES.indexOf(i ? '小猫' : animal)]));
  activatePassiveSkills(room(), { enteringGame: true });
  room().phase = 'playing';
  const kill = (victim, killer = 0, gameRound = 10) => ({ type: 'record_combat',
    killerId: ids[killer], victimId: ids[victim], gameRound, lethal: true });
  // Refresh through the real domain action, including its ordinary pufferfish
  // callback, while retaining the unrelated judge-confirmed elimination.
  const refresh = () => engine.applyCompanionAction(id,
    { type: 'set_elimination_round', playerId: ids[7], gameRound: room().current.eliminationRounds[ids[7]] ?? 20 });
  const apply = data => applyIngestCombatRecord({ room, refresh,
    domain: payload => engine.applyCompanionAction(id, payload) }, {
    type: 'apply_ingest_combat_record', operation: 'register', recordType: 'combat',
    recordId: null, requestId: null, logicalKey: `kill:${data.domainAction?.victimId ?? ids[0]}`,
    evidenceDigest: 'c'.repeat(64), authority: 'ingest_auto', annotation: null, ...data,
  }, fail);
  const use = () => room().current.skills.find(request => request.playerId === ids[0] && request.kind !== 'copy');
  return { engine, judge, actors, ids, id, room, act, kill, apply, use };
}

for (const [site, project] of [['beta', projectRoom], ['main', projectMainRoom]]) {
  test(`${site} projection excludes inactive current/history kills before removing their private marker`, () => {
    const g = fixture();
    for (const victim of [1, 2, 3, 4]) g.act('record_combat', g.kill(victim));
    const [active, suspended, withdrawn, human] = g.room().current.combatEvents;
    for (const [record, state] of [[active, 'active'], [suspended, 'suspended'], [withdrawn, 'withdrawn']])
      record.ingestCombat = { state, authority: 'ingest_auto', scopeKey: 'audit-secret-scope', evidenceDigest: 'audit-secret-digest' };
    g.room().current.ingestCombatLedger = { privateAudit: 'audit-secret-ledger' };
    g.room().rounds.push({ number: 0, ...structuredClone(g.room().current) });
    for (const phase of ['playing', 'postgame', 'settlement']) {
      g.room().phase = phase;
      for (const viewer of [{ isJudge: true }, { isJudge: false, playerId: g.ids[6] }, {}]) {
        const view = project(g.room(), viewer);
        for (const section of [view.current, ...view.rounds]) {
          assert.deepEqual(section.combatEvents.map(event => event.id), [active.id, human.id]);
          assert.equal(section.ingestCombatLedger, undefined);
          assert(section.combatEvents.every(event => event.ingestCombat === undefined));
        }
        assert(!JSON.stringify(view).includes('audit-secret-'), `${site}/${phase} private dependency leak`);
      }
    }
    assert.equal(g.room().current.combatEvents.length, 4, 'projection preserves the private audit trail');
  });
}

test('suspending a pufferfish kill clears blast ranks, inferred timing, living cache and stop; restoration needs its order again', () => {
  const g = fixture('河豚');
  g.act('record_combat', g.kill(7, 4, 4));
  g.act('set_elimination_round', { playerId: g.ids[7], gameRound: 4 });
  g.act('rank', { playerId: g.ids[7], rank: 8 });
  g.act('record_combat', g.kill(6, 4, 5));
  g.act('set_elimination_round', { playerId: g.ids[6], gameRound: 5 });
  g.act('rank', { playerId: g.ids[6], rank: 7 });
  const before = structuredClone(g.room().current.rankings);
  const manualIds = effectiveCombatEvents(g.room()).map(event => event.id);
  const domain = g.kill(0, 4), logicalKey = `kill:${g.ids[0]}`;
  const first = g.apply({ domainAction: domain, logicalKey });
  const order = [3, 4, 0, 1, 2, 5, 6, 7].map(i => g.ids[i]);
  g.act('record_pufferfish_order', { rankings: order, gameRound: 10 });
  assert.equal(g.room().phase, 'postgame');
  assert.equal(pufferfishUploadRequired(g.room()), false);
  assert.equal(pufferfishExplosions(g.room()).length, 1);
  assert(Object.keys(g.room().current.pufferfishAutomaticEliminations).length > 0);
  g.apply({ operation: 'suspend', recordId: first.recordId, logicalKey });
  assert.equal(g.room().phase, 'playing');
  assert.deepEqual(g.room().current.rankings, before);
  assert.deepEqual(effectiveCombatEvents(g.room()).map(event => event.id), manualIds);
  assert.equal(pufferfishExplosions(g.room()).length, 0);
  assert.equal(pufferfishUploadRequired(g.room()), true);
  assert(!Object.keys(g.room().current).some(key => key.startsWith('pufferfish')));
  assert.deepEqual(g.room().current.eliminationRounds, { [g.ids[7]]: 4, [g.ids[6]]: 5 });
  const restored = g.apply({ operation: 'restore', recordId: first.recordId, logicalKey, domainAction: domain });
  assert.equal(restored.recordId, first.recordId);
  assert.equal(pufferfishUploadRequired(g.room()), true, 'a restored death has no previously confirmed ordering');
  g.act('record_pufferfish_order', { rankings: order, gameRound: 10 });
  assert.equal(pufferfishUploadRequired(g.room()), false);
});

test('suspended earlier kills and deaths cannot determine rooster first kill, living recipients, scoring or fingerprints', () => {
  const g = fixture('雄鸡');
  g.room().current.rankings = [...g.ids];
  g.room().current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 20]));
  const add = (victim, killer, round) => {
    const domain = g.kill(victim, killer, round), logicalKey = `kill:${g.ids[victim]}`;
    const receipt = g.apply({ logicalKey, domainAction: domain,
      annotation: { alivePlayerIds: g.ids.filter(id => id !== g.ids[victim]), ingestKillCoverageThroughRound: round } });
    return { receipt, logicalKey };
  };
  const later = add(7, 0, 10), other = add(6, 1, 10), early = add(5, 0, 9);
  const before = postgameCombatFacts(g.room(), g.use());
  assert.equal(before.trigger.id, early.receipt.recordId);
  g.apply({ operation: 'suspend', recordId: early.receipt.recordId, logicalKey: early.logicalKey });
  const after = postgameCombatFacts(g.room(), g.use());
  assert.equal(after.trigger.id, later.receipt.recordId);
  assert.notEqual(after.fingerprint, before.fingerprint);
  assert(!after.trigger.alivePlayerIds.includes(g.ids[6]));
  g.apply({ operation: 'suspend', recordId: other.receipt.recordId, logicalKey: other.logicalKey });
  const revised = postgameCombatFacts(g.room(), g.use());
  assert(revised.trigger.alivePlayerIds.includes(g.ids[6]));
  assert.notEqual(revised.fingerprint, after.fingerprint);
  const entries = calcSettlement(g.room()).trace.filter(row => row.combatEventId);
  assert(entries.length > 0);
  assert(entries.every(row => row.combatEventId === later.receipt.recordId));
});

test('suspending a different earlier death cannot leave that victim missing from the pufferfish living cache', () => {
  const g = fixture('河豚');
  g.act('record_combat', g.kill(7, 4, 4));
  g.act('set_elimination_round', { playerId: g.ids[7], gameRound: 4 });
  g.act('rank', { playerId: g.ids[7], rank: 8 });
  const earlierKey = `kill:${g.ids[6]}`;
  const earlier = g.apply({ logicalKey: earlierKey, domainAction: g.kill(6, 4, 5) });
  g.apply({ logicalKey: `kill:${g.ids[0]}`, domainAction: g.kill(0, 4, 10) });
  const order = [3, 4, 0, 1, 2, 5, 6, 7].map(i => g.ids[i]);
  g.act('record_pufferfish_order', { rankings: order, gameRound: 10 });
  assert(!pufferfishSurvivorIds(g.room()).includes(g.ids[6]));
  g.apply({ logicalKey: earlierKey, recordId: earlier.recordId, operation: 'suspend' });
  assert(pufferfishSurvivorIds(g.room()).includes(g.ids[6]));
  assert(pufferfishExplosions(g.room())[0].alivePlayerIds.includes(g.ids[6]));
  assert.equal(g.room().current.pufferfishAutomaticEliminations[g.ids[6]], 10);
});

test('changing automatic Ren coverage invalidates a saved check even when its living IDs are unchanged', () => {
  const g = fixture('雄鸡');
  g.room().current.rankings = [...g.ids];
  g.room().current.eliminationRounds = Object.fromEntries(g.ids.slice(1).map(id => [id, 20]));
  const logicalKey = `kill:${g.ids[7]}`;
  const receipt = g.apply({ logicalKey, domainAction: g.kill(7), annotation: {
    alivePlayerIds: g.ids.slice(0, 7), ingestKillCoverageThroughRound: 10 } });
  const event = () => effectiveCombatEvents(g.room()).find(record => record.id === receipt.recordId);
  assert(roosterRenSurvivorIds(g.room(), event()).length > 0);
  g.room().phase = 'postgame';
  g.act('submit_postgame_combat_check', { skillRequestId: g.use().id, noTrigger: false });
  assert.equal(postgameCombatChecks(g.room()).find(check => check.skillRequestId === g.use().id).status, 'approved');
  g.apply({ logicalKey, recordId: receipt.recordId, operation: 'annotate',
    annotation: { ingestKillCoverageThroughRound: null } });
  assert.equal(event().alivePlayerIds.length, 7);
  assert.deepEqual(roosterRenSurvivorIds(g.room(), event()), []);
  for (const checks of [postgameCombatChecks, mainPostgameCombatChecks]) {
    const check = checks(g.room()).find(value => value.skillRequestId === g.use().id);
    assert.equal(check.status, 'waiting');
    assert.equal(check.stale, true);
  }
});

test('an explicit same-value judge kill retains its human ownership after later suspend and annotation requests', () => {
  const g = fixture('雄鸡');
  const logicalKey = `kill:${g.ids[7]}`, domain = g.kill(7);
  const first = g.apply({ logicalKey, domainAction: domain,
    annotation: { alivePlayerIds: g.ids.slice(0, 7), ingestKillCoverageThroughRound: 10 } });
  // The private adapter's receipt is normally retained by the ledger. Mirror
  // that already-established provenance before exercising the judge action.
  const plan = { logicalKey, recordType: 'combat', requestId: null, domainAction: domain,
    evidenceDigest: 'c'.repeat(64), annotation: null };
  g.room().current.ingestCombatLedger = { version: 1, scope: combatScope(g.room()),
    evaluations: [], migrations: { registrationV2: 1 }, registrations: { [logicalKey]: {
      logicalKey, recordType: 'combat', recordId: first.recordId, requestId: null,
      status: 'active', appliedPlan: plan, retainedPlan: plan, appliedDeclaration: null,
    } } };
  g.act('record_combat', domain);
  assert.equal(g.room().current.ingestCombatLedger.registrations[logicalKey].manual, true);
  const before = structuredClone(effectiveCombatEvents(g.room()).find(event => event.id === first.recordId));
  assert.equal(before.ingestEvidenceVersion, undefined);
  assert.equal(before.ingestCombat.authority, 'human');
  g.apply({ logicalKey, recordId: first.recordId, operation: 'suspend' });
  g.apply({ logicalKey, recordId: first.recordId, operation: 'annotate',
    annotation: { alivePlayerIds: [], ingestKillCoverageThroughRound: null } });
  assert.deepEqual(effectiveCombatEvents(g.room()).find(event => event.id === first.recordId), before);
});

test('a pending participant report cannot take ownership of an automatic kill before actual approval', () => {
  const g = fixture('雄鸡');
  const domain = g.kill(7), logicalKey = `kill:${g.ids[7]}`;
  const first = g.apply({ logicalKey, domainAction: domain });
  const plan = { logicalKey, recordType: 'combat', requestId: null, domainAction: domain,
    evidenceDigest: 'c'.repeat(64), annotation: null };
  g.room().current.ingestCombatLedger = { version: 1, scope: combatScope(g.room()),
    evaluations: [], migrations: { registrationV2: 1 }, registrations: { [logicalKey]: {
      logicalKey, recordType: 'combat', recordId: first.recordId, requestId: null,
      status: 'active', appliedPlan: plan, retainedPlan: plan, appliedDeclaration: null,
    } } };
  g.engine.action(g.id, g.actors[0].token, { ...domain, skillRequestId: g.use().id, revision: g.room().revision });
  const report = g.room().current.combatReports.at(-1);
  assert.equal(report.status, 'pending');
  assert.equal(effectiveCombatEvents(g.room())[0].ingestCombat.authority, 'ingest_auto');
  assert.notEqual(g.room().current.ingestCombatLedger.registrations[logicalKey].manual, true);
  g.act('resolve_combat_report', { reportId: report.id, approved: true });
  assert.equal(effectiveCombatEvents(g.room())[0].ingestCombat.authority, 'human');
  assert.equal(g.room().current.ingestCombatLedger.registrations[logicalKey].manual, true);
});

test('a pending damage report about another opponent cannot claim the existing automatic loss record', () => {
  const g = fixture('刺猬'), requestId = g.use().id;
  const domain = { type: 'report_skunk_damage', skillRequestId: requestId, playerId: g.ids[0], noTrigger: false,
    entries: [{ killerId: g.ids[1], gameRound: 10, outcome: 'loss', damage: 10 }] };
  const logicalKey = `damage:${requestId}:${g.ids[1]}`;
  const first = g.apply({ recordType: 'damage', requestId, logicalKey, domainAction: domain });
  const plan = { logicalKey, recordType: 'damage', requestId, domainAction: domain,
    evidenceDigest: 'c'.repeat(64), annotation: null };
  g.room().current.ingestCombatLedger = { version: 1, scope: combatScope(g.room()),
    evaluations: [], migrations: { registrationV2: 1 }, registrations: { [logicalKey]: {
      logicalKey, recordType: 'damage', recordId: first.recordId, requestId,
      status: 'active', appliedPlan: plan, retainedPlan: plan,
    } } };
  g.engine.action(g.id, g.actors[0].token, { type: 'report_skunk_damage', skillRequestId: requestId,
    entries: [{ killerId: g.ids[2], gameRound: 11, outcome: 'loss', damage: 12 }], revision: g.room().revision });
  assert.equal(g.room().current.damageReports.at(-1).status, 'pending');
  assert.equal(g.room().current.damageReports.find(record => record.id === first.recordId).ingestCombat.authority, 'ingest_auto');
  assert.notEqual(g.room().current.ingestCombatLedger.registrations[logicalKey].manual, true);
});
