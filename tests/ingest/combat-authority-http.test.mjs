import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, actualPayload, terminalCombat, strictCombatFinalize, combatView, combatSse } from '../helpers/combat-http-fixture.mjs';
import { effectiveCombatEvents, isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';
import { postgameCombatFacts } from '../../lib/postgame.mjs';

async function correctActual(g, { a = 0, b = 1, round = 1, outcome = 'loss', damage = 11, armorLost = 0,
  lethal = false, unknown = false, sources = [a, b] } = {}) {
  const frames = [];
  for (const index of sources) frames.push(await g.send(g.sources[index], [{ kind: 'combat_result', gameRound: round, phase: 'combat',
    payload: actualPayload({ local: index, opponent: index === a ? b : a,
      outcome: unknown ? 'unknown' : index === a ? outcome : { win: 'loss', loss: 'win', tie: 'tie' }[outcome],
      damage, armorLost, lethal }) }]));
  await g.drain(); return frames;
}
const damage = g => (g.room().current.damageReports ?? []).find(isEffectiveCombatRecord);
const pending = (g, type) => g.reviews().filter(row => row.kind === 'combat_evidence' && (!type || row.recordType === type));
async function preparedDamage(t) {
  const g = await fixture(t, { animal: 'hedgehog' });
  await g.playRound(1, { battles: [{ a: 0, b: 1, outcome: 'loss', damage: 10 }] });
  await g.through(12); await terminalCombat(g);
  assert.equal(g.liveScore(1).skillScore, -1); return g;
}

test('C-A01 changed actual loss suspends old hedgehog score immediately and adopts only the current reliable candidate', async t => {
  const g = await preparedDamage(t); const old = damage(g); assert(old);
  await correctActual(g); assert.equal(g.liveScore(1).skillScore, 0);
  assert.equal(g.room().current.damageReports.find(row => row.id === old.id).ingestCombat.state, 'suspended');
  const review = pending(g, 'damage')[0]; assert(review?.canUseCurrent);
  await g.review(review, 'use_current'); assert.equal(g.liveScore(1).skillScore, -1);
  assert.equal(damage(g).entries[0].damage, 11); assert.equal(damage(g).ingestCombat.authority, 'human');
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 1: -1 } });
});

test('C-A02 a second real correction expires the earlier digest and a nonjudge cannot review the current one', async t => {
  const g = await preparedDamage(t); await correctActual(g); const old = structuredClone(pending(g, 'damage')[0]); assert(old);
  await correctActual(g, { damage: 12 }); const current = pending(g, 'damage')[0]; assert(current);
  assert.notEqual(current.evidenceDigest, old.evidenceDigest);
  const before = structuredClone(g.room()); await g.review(old, 'use_current', g.judge, 409); assert.deepEqual(g.room(), before);
  await g.review(current, 'use_current', g.actors[0], 403); assert.deepEqual(g.room(), before);
  await g.review(current, 'use_current', g.judge, 400, { source: 'forged-client-capability' }); assert.deepEqual(g.room(), before);
  await g.review(current, 'use_current'); assert.equal(damage(g).entries[0].damage, 12);
});

for (const decision of ['keep', 'withdraw']) test(`C-A03 ${decision} records durable human ownership through reupload and restart`, async t => {
  const g = await preparedDamage(t); await correctActual(g); const review = pending(g, 'damage')[0]; assert(review);
  await g.review(review, decision); assert.equal(g.liveScore(1).skillScore, decision === 'keep' ? -1 : 0);
  if (decision === 'keep') assert.equal(damage(g).entries[0].damage, 10);
  await correctActual(g, { damage: 12 }); await g.restart(); await correctActual(g, { damage: 12 });
  assert.equal(g.liveScore(1).skillScore, decision === 'keep' ? -1 : 0);
  assert.equal(pending(g, 'damage').length, 0);
});

test('C-A04 an exact same-value judge combat action takes ownership before later source withdrawal', async t => {
  const g = await fixture(t); await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  const event = effectiveCombatEvents(g.room())[0]; assert(event);
  await g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true });
  await correctActual(g, { a: 0, b: 6, outcome: 'win', damage: 0, lethal: false });
  assert.equal(effectiveCombatEvents(g.room()).length, 1); assert.equal(effectiveCombatEvents(g.room())[0].id, event.id);
  assert.equal(g.liveScore(0).skillScore, 2); assert.equal(pending(g, 'combat').length, 0);
});

test('C-A05 explicit judge combat deletion is a durable tombstone even when original true kill is uploaded again', async t => {
  const g = await fixture(t); const frames = await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  const event = effectiveCombatEvents(g.room())[0]; await g.action(g.judge, 'remove_combat', { eventId: event.id });
  await g.replay(frames); await correctActual(g, { a: 0, b: 6, outcome: 'win', damage: 15, lethal: true });
  await g.restart(); assert.equal(effectiveCombatEvents(g.room()).length, 0); assert.equal(g.liveScore(0).skillScore, 0);
});

test('C-A06 losing actual lethal evidence suspends the real kill and its immediate wolf score before final gating', async t => {
  const g = await fixture(t); await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  assert.equal(g.liveScore(0).skillScore, 2);
  await correctActual(g, { a: 0, b: 6, outcome: 'win', unknown: true, damage: 0 });
  assert.equal(effectiveCombatEvents(g.room()).length, 0); assert.equal(g.liveScore(0).skillScore, 0);
  assert(pending(g, 'combat').length); await g.action(g.judge, 'finish_game', {}, 409);
});

test('C-A07 clients cannot forge the private capability or its automatic marker through HTTP', async t => {
  const g = await fixture(t); const before = structuredClone(g.room());
  await g.action(g.judge, 'apply_ingest_combat_record', { operation: 'register', logicalKey: `kill:${g.ids[6]}`,
    recordType: 'combat', authority: 'ingest_auto', evidenceDigest: 'a'.repeat(64),
    domainAction: { type: 'record_combat', killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true } }, 403);
  assert.deepEqual(g.room(), before);
  await g.action(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true,
    ingestEvidenceVersion: 2, ingestKillCoverageThroughRound: 100,
    ingestCombat: { version: 1, authority: 'ingest_auto', state: 'active', logicalKey: `kill:${g.ids[6]}` } });
  const manual = effectiveCombatEvents(g.room())[0]; assert(manual);
  assert.equal(manual.ingestCombat, undefined); assert.equal(manual.ingestEvidenceVersion, undefined);
  assert.equal(manual.ingestKillCoverageThroughRound, undefined);
});

test('C-A08 judge, owner, another player and spectator API/SSE exclude source proof and private combat ledgers', async t => {
  const g = await preparedDamage(t); await correctActual(g);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'CombatSpectator#9100', role: 'player' }) });
  assert.equal(response.status, 201); const spectator = await response.json();
  for (const [index, actor] of [g.judge, g.actors[0], g.actors[2], spectator].entries())
    for (const view of [await combatView(g, actor), await combatSse(t, g, actor)]) {
      const text = JSON.stringify(view);
      assert.doesNotMatch(text, /"(?:ingestCombatLedger|privateDependencies|retainedPlan|currentPlan|appliedPlan|sourceWatermarks|sourceContext|evidenceRefs|scopeKey|ingestCombat)"/);
      assert.doesNotMatch(text, /combat-source-\d-independent-game|settlement-capture-/);
      if (index > 0) assert.doesNotMatch(text, /"ingestCombatReviews"/);
    }
});

test('C-A09 suspending a rooster first kill removes Ren survivors and its actual score before review', async t => {
  const g = await fixture(t, { animal: 'rooster' }); g.finalOrder = [g.ids[1], g.ids[0], ...g.ids.slice(2)];
  await g.through(3); await g.playRound(4, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  assert.equal(g.liveScore(0).skillScore, -1); assert.equal(g.liveScore(1).skillScore, 1);
  assert.equal(postgameCombatFacts(g.room(), g.combatUse()).hasTrigger, true);
  await correctActual(g, { a: 0, b: 6, round: 4, outcome: 'win', unknown: true, damage: 0 });
  assert.equal(g.liveScore(0).skillScore, -2); assert.equal(g.liveScore(1).skillScore, 0);
  assert.equal(postgameCombatFacts(g.room(), g.combatUse()).hasTrigger, false);
  assert.equal(effectiveCombatEvents(g.room()).length, 0); assert(pending(g, 'combat').length);
});

test('C-A10 a pending same-value participant report cannot take ownership from actual automatic kill evidence', async t => {
  const g = await fixture(t); await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  const event = effectiveCombatEvents(g.room())[0]; assert.equal(event.ingestCombat.authority, 'ingest_auto');
  await g.action(g.actors[0], 'record_combat', { skillRequestId: g.combatUse().id,
    killerId: g.ids[0], victimId: g.ids[6], gameRound: 1, lethal: true });
  assert.equal(g.room().current.combatReports.at(-1).status, 'pending');
  assert.equal(effectiveCombatEvents(g.room())[0].ingestCombat.authority, 'ingest_auto');
  assert.notEqual(g.room().current.ingestCombatLedger.registrations[`kill:${g.ids[6]}`].manual, true);
  await correctActual(g, { a: 0, b: 6, outcome: 'win', unknown: true, damage: 0 });
  assert.equal(effectiveCombatEvents(g.room()).length, 0); assert.equal(g.liveScore(0).skillScore, 0);
  assert.equal(g.room().current.combatReports.at(-1).status, 'pending');
});

test('C-A11 a judge no-trigger decision survives late actual10 while the real ingest cursor continues normally', async t => {
  const g = await fixture(t, { animal: 'hedgehog' }); await g.through(3);
  await g.playRound(4, { omit: [0, 1] }); await g.through(12); await terminalCombat(g);
  await g.action(g.judge, 'report_skunk_damage', { skillRequestId: g.combatUse().id,
    playerId: g.ids[0], noTrigger: true, entries: [] });
  const manual = damage(g); assert(manual?.noTrigger); assert.equal(manual.status, 'approved');
  const beforeCursor = g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor;
  const frames = await correctActual(g, { round: 4, damage: 10 });
  const afterCursor = g.db.prepare('SELECT cursor FROM ingest_room_event_consumers').get().cursor;
  assert(afterCursor > beforeCursor, 'reliable late actual cannot stall website ingest behind an internal 409');
  assert.equal(damage(g).id, manual.id); assert.equal(damage(g).noTrigger, true); assert.equal(g.liveScore(1).skillScore, 0);
  assert(!g.room().current.damageReports.filter(isEffectiveCombatRecord).some(row => row.noTrigger === false));
  await g.restart(); await g.replay(frames);
  assert.equal(damage(g).id, manual.id); assert.equal(damage(g).noTrigger, true); assert.equal(g.liveScore(1).skillScore, 0);
  await strictCombatFinalize(g, { expected: { 0: 0, 1: 0 } });
});

test('C-A14 flamingo secret target stays private across actual owner, judge, target, other and spectator API/SSE views', async t => {
  const g = await fixture(t, { animal: 'flamingo' });
  await g.playRound(1, { battles: [{ a: 6, b: 5, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g);
  const response = await fetch(`${g.websiteOrigin}/api/session`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'FlamingoSpectator#9100', role: 'player' }) });
  assert.equal(response.status, 201); const spectator = await response.json();
  const use = g.combatUse(), event = effectiveCombatEvents(g.room()).find(row => row.victimId === g.ids[5]);
  assert(event); assert.equal(event.killerId, g.ids[6]); assert.equal(g.liveScore(0).skillScore, 1.5);
  for (const [role, actor, secretVisible] of [['owner', g.actors[0], true], ['judge', g.judge, true],
    ['target', g.actors[6], false], ['other', g.actors[2], false], ['spectator', spectator, false]]) {
    for (const [transport, envelope] of [['api', await combatView(g, actor)], ['sse', await combatSse(t, g, actor)]]) {
      const view = envelope.room; assert(view?.current, role + '/' + transport);
      const request = view.current.skills.find(row => row.id === use.id); assert(request, role + '/' + transport);
      if (secretVisible) assert.equal(request.payload.targetId, g.ids[6], role + '/' + transport);
      else {
        assert.equal(request.visibility, 'status', role + '/' + transport);
        for (const key of ['payload', 'targetId', 'targetIds', 'runtimeEffect', 'runtimeEffectSignature', 'judgeUpdates', 'collaboration'])
          assert.equal(Object.hasOwn(request, key), false, role + '/' + transport + '/' + key);
        assert.deepEqual(view.current.skillResults, []); assert.deepEqual(view.current.skillTrace, []);
        assert(!(view.current.notices ?? []).some(row => row.requestId === use.id));
      }
      const publicKill = view.current.combatEvents.find(row => row.id === event.id); assert(publicKill);
      assert.equal(publicKill.killerId, g.ids[6]); assert.equal(publicKill.victimId, g.ids[5]);
      assert.equal(publicKill.gameRound, 1); assert.equal(publicKill.lethal, true);
      assert.doesNotMatch(JSON.stringify(envelope), /"(?:ingestCombatLedger|privateDependencies|retainedPlan|currentPlan|appliedPlan|sourceWatermarks|sourceContext|evidenceRefs|scopeKey|ingestCombat)"/);
    }
  }
  await strictCombatFinalize(g, { expected: { 0: 1.5, 6: 0 } });
});
