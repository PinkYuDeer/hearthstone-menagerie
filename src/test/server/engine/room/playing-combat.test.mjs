import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { setup, room, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';

// Executor integration boundary: authored existing declarations are inputs;
// every registration, approval, correction and withdrawal uses the public action.
function state(animals = {}, options = {}) {
  const input = room(options);
  for (const [id, animalKey] of Object.entries(animals)) input.current.records.draft.picks[id] = animalKey;
  return input;
}
function use(input, id, animalKey, payload) {
  input.current.records.draft.picks[id] = animalKey;
  input.current.records.declarations.uses.push(submittedUse({ id: `${animalKey}-${id}`, playerId: id, kind: 'use', animalKey: animalKey, payload: payload, submittedAt: at }));
  input.current.records.decisions.declarationReviews.push({ id: `${animalKey}-${id}`, status: 'approved', reviewAuthority: 'human', approvedAt: at, judgeUpdates: [] });
  return `${animalKey}-${id}`;
}
const start = (input, options = {}) => setup(PLAYING_COMBAT_COMMANDS, options, input);
const snapshot = f => f.engine.getPrivateRoom('room');
const view = f => f.engine.getRoom('room', 'judge');
const combat = { killerId: 'A', victimId: 'B', gameRound: 5, lethal: true };
const oneDerive = (f, type, payload, token = 'judge') => {
  const before = f.calls.length; const result = f.act(type, payload, token);
  assert.equal(f.calls.length, before + 1); return result;
};
function unchanged(f, action, expected = /./) {
  const before = f.engine.serialize(), calls = f.calls.length;
  assert.throws(action, expected); assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, calls);
}

test('playing combat: judge physical registration and correction → one derivation, shared event, original audit', () => {
  const f = start(state());
  oneDerive(f, 'record_combat', { ...combat, damage: 12 });
  const id = view(f).current.combatEvents[0].id;
  oneDerive(f, 'record_combat', { ...combat, damage: 14, alivePlayerIds: ['A', 'C', 'D', 'E', 'F', 'G', 'H'] });
  const events = view(f).current.combatEvents;
  assert.equal(events.length, 1); assert.equal(events[0].id, id); assert.equal(events[0].damage, 14);
  assert.equal(events[0].manualHistory[0].previous.damage, 12);
  assert.equal(events[0].recordedBy.role, 'judge');
  assert.equal(createRoomFacts(snapshot(f)).get('kill', { victimId: 'B', gameRound: 5 }).state, 'known');
});

test('wolf selfRegistered: own legal kill → immediate accepted report; unrelated kill and forged source → rollback', () => {
  const input = state(), requestId = use(input, 'A', 'wolf', { targetIds: ['B', 'C', 'D'] }), f = start(input);
  oneDerive(f, 'record_combat', { ...combat, skillRequestId: requestId }, 'player-A');
  const current = view(f).current;
  assert.equal(current.combatReports[0].status, 'approved'); assert.equal(current.combatReports[0].automatic, true);
  assert.equal(current.combatEvents[0].reportIds[0], current.combatReports[0].id);
  unchanged(f, () => f.act('record_combat', { ...combat, skillRequestId: requestId }, 'player-A'), /已经登记/);
  unchanged(f, () => f.act('record_combat', { ...combat, victimId: 'H', skillRequestId: requestId }, 'player-A'), /狩猎/);
  unchanged(f, () => f.act('record_combat', { ...combat, skillRequestId: requestId, ingestEvidenceVersion: 2 }, 'player-A'), /无效字段/);
  unchanged(f, () => f.act('record_combat', { ...combat, skillRequestId: requestId, source: 'companion' }, 'player-A'), /无效字段/);
});

test('combat source merge: wolf accepted report plus spider manual report → one event survives until final source withdrawal', () => {
  const input = state(), wolf = use(input, 'A', 'wolf', { targetIds: ['B', 'C', 'D'] });
  const spider = use(input, 'C', 'spider', { targetId: 'B' }), f = start(input);
  f.act('record_combat', { ...combat, skillRequestId: wolf }, 'player-A');
  f.act('record_combat', { ...combat, skillRequestId: spider }, 'player-C');
  let current = view(f).current, report = current.combatReports.find(row => row.skillRequestId === spider);
  assert.equal(report.status, 'pending');
  unchanged(f, () => f.act('resolve_combat_report', { reportId: report.id, approved: true }, 'player-C'), /权限/);
  oneDerive(f, 'resolve_combat_report', { reportId: report.id, approved: true, note: '真实击杀' });
  current = view(f).current;
  assert.equal(current.combatEvents.length, 1); assert.equal(current.combatEvents[0].reportIds.length, 2);
  const wolfReport = current.combatReports.find(row => row.skillRequestId === wolf);
  oneDerive(f, 'remove_combat_report', { reportId: wolfReport.id });
  assert.equal(view(f).current.combatEvents.length, 1);
  oneDerive(f, 'remove_combat_report', { reportId: report.id });
  current = view(f).current;
  assert.equal(current.combatEvents.length, 0);
  assert.ok(current.combatReports.every(row => row.status === 'withdrawn' && row.eventSnapshot && row.withdrawnBy.role === 'judge'));
  assert.equal(createRoomFacts(snapshot(f)).get('kill', { victimId: 'B', gameRound: 5 }).state, 'unknown');
});

test('combat pending: own manual report may withdraw; other players cannot → source audit never becomes a real kill', () => {
  const input = state(), requestId = use(input, 'A', 'spider', { targetId: 'B' }), f = start(input);
  f.act('record_combat', { ...combat, killerId: 'C', skillRequestId: requestId }, 'player-A');
  const report = view(f).current.combatReports[0];
  assert.equal(view(f).current.combatEvents.length, 0);
  unchanged(f, () => f.act('remove_combat_report', { reportId: report.id }, 'player-B'), /只能撤回/);
  oneDerive(f, 'remove_combat_report', { reportId: report.id }, 'player-A');
  assert.equal(view(f).current.combatReports[0].withdrawnBy.playerId, 'A');
});

test('combat direct removal: preserve explicit audit tombstone without active event or pending fake kill', () => {
  for (const automatic of [false, true]) {
    const input = state(), observationRepository = createObservationRepository();
    if (automatic) authorAutomaticField(input, 'combatEvents', [{ id: 'original-auto-combat', ...combat, authority: 'ingest_auto',
      source: 'companion', ingestCombat: { authority: 'ingest_auto', state: 'active' } }],
    { roomId: input.id, roomRound: input.meta.gameNumber, attemptId: null, gameUuid: null }, observationRepository);
    const f = start(input, { observationRepository }); if (!automatic) f.act('record_combat', combat);
    const event = view(f).current.combatEvents[0];
    oneDerive(f, 'remove_combat', { eventId: event.id });
    const current = view(f).current, audit = current.combatReports[0];
    assert.equal(current.combatEvents.length, 0); assert.equal(audit.status, 'withdrawn');
    assert.equal(audit.sourceType, 'directCombatWithdrawal'); assert.equal(audit.directEventId, event.id);
    assert.deepEqual(audit.eventSnapshot, event); assert.equal(audit.eventId, null);
    const claims = snapshot(f).current.records.facts.combatClaims;
    if (automatic) assert.deepEqual(claims, []);
    else assert.deepEqual(claims[0].eventSnapshot.id, event.id);
  }
});

test('combat source conflict: same victim/time different killers → both original records retained, fact conflicts', () => {
  const f = start(state()); f.act('record_combat', combat);
  oneDerive(f, 'record_combat', { ...combat, killerId: 'C' });
  assert.equal(view(f).current.combatEvents.length, 2);
  assert.equal(createRoomFacts(snapshot(f)).get('kill', { victimId: 'B', gameRound: 5 }).state, 'conflict');
});

test('peacock physical battle: explicit measured tribes required → pending/approve retains independent coordinates', () => {
  const input = state(), requestId = use(input, 'A', 'peacock', { gameRounds: [4, 5, 6], tribes: ['野兽'] }), f = start(input);
  const fields = { skillRequestId: requestId, opponentId: 'B', gameRound: 4, selfCount: 2, opponentCount: 1 };
  unchanged(f, () => f.act('record_skill_battle', fields, 'player-A'), /种族集合/);
  oneDerive(f, 'record_skill_battle', { ...fields, tribes: ['野兽'] }, 'player-A');
  const report = view(f).current.battleReports[0];
  assert.equal(report.status, 'pending'); assert.deepEqual(report.tribes, ['野兽']);
  unchanged(f, () => f.act('record_skill_battle', { ...fields, tribes: ['野兽'] }, 'player-A'), /已有/);
  oneDerive(f, 'resolve_skill_battle', { reportId: report.id, approved: true });
  const fact = createRoomFacts(snapshot(f)).get('tribe.count', { playerId: 'A', gameRound: 4, tribes: ['野兽'] });
  assert.equal(fact.state, 'known'); assert.equal(fact.value.selfCount, 2);
  oneDerive(f, 'remove_skill_battle', { reportId: report.id });
  assert.equal(view(f).current.battleReports[0].status, 'withdrawn');
});

test('dog passive: physical survival report → no pseudo use, false observations retained rather than forged success', () => {
  const f = start(state({ A: 'dog' }));
  oneDerive(f, 'record_skill_battle', { opponentId: 'B', gameRound: 4, killable: false, survived: true, hasIceBlock: true }, 'player-A');
  const report = view(f).current.battleReports[0];
  assert.equal(report.skillRequestId, null); assert.equal(snapshot(f).current.records.decisions.declarationReviews.length, 0);
  oneDerive(f, 'resolve_skill_battle', { reportId: report.id, approved: true });
  const fact = createRoomFacts(snapshot(f)).get('survival.killable', { playerId: 'A', gameRound: 4 });
  assert.equal(fact.state, 'known'); assert.equal(fact.value.killable, false); assert.equal(fact.value.hasIceBlock, true);
});

test('rooster passive: raw courage measurements and terminal armor → no declaration or execution receipt invented', () => {
  const input = state({ A: 'rooster' }, { phase: 'postgame' });
  input.current.records.facts.physicalPlacements = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const f = start(input);
  oneDerive(f, 'record_skill_battle', { playerId: 'A', metric: 'courage', opponentId: 'C', gameRound: 8,
    selfHealth: 30, opponentHealth: 20, damage: 3 });
  oneDerive(f, 'record_skill_battle', { playerId: 'A', metric: 'armored_win', gameRound: 12, armor: 0 });
  const current = view(f).current;
  assert.equal(current.skills.length, 0); assert.equal(current.battleReports[0].damage, 3);
  assert.equal(current.battleReports[1].armor, 0); assert.deepEqual(current.executionConfirmations ?? [], []);
});

test('hedgehog physical damage: real per-round quantities → judge correction/withdraw preserve all original versions', () => {
  const f = start(state({ A: 'hedgehog' }));
  const entries = [{ gameRound: 4, killerId: 'B', damage: 5 }, { gameRound: 5, killerId: 'B', damage: 12 }];
  oneDerive(f, 'report_skunk_damage', { entries }, 'player-A');
  const reportId = view(f).current.damageReports[0].id;
  oneDerive(f, 'resolve_skunk_damage', { reportId, approved: true, note: '真实数值' });
  oneDerive(f, 'revise_skunk_damage', { reportId, reportRevision: 0, decision: 'revise', noTrigger: false,
    entries: [{ gameRound: 4, killerId: 'B', damage: 11 }], note: '更正回合伤害' });
  let report = view(f).current.damageReports[0];
  assert.equal(report.reportRevision, 1); assert.equal(report.manualRevisionHistory[0].previous.entries[0].damage, 5);
  unchanged(f, () => f.act('revise_skunk_damage', { reportId, reportRevision: 0, decision: 'withdraw', note: '旧版本' }), /已更新/);
  oneDerive(f, 'revise_skunk_damage', { reportId, reportRevision: 1, decision: 'withdraw', note: '撤回错误测量' });
  report = view(f).current.damageReports[0];
  assert.equal(report.status, 'withdrawn'); assert.equal(report.manualRevisionHistory.length, 2);
  assert.equal(report.manualRevisionHistory[1].previous.entries[0].damage, 11);
  assert.equal(createRoomFacts(snapshot(f)).get('damage', { playerId: 'A', gameRound: 4, occurrence: 1 }).state, 'unknown');
});

test('D6 peacock/owl: reports after terminal remain approved raw evidence → no score until terminal correction', () => {
  for (const animalKey of ['peacock', 'owl']) {
    const input = state(), requestId = use(input, 'A', animalKey, animalKey === 'peacock'
      ? { gameRounds: [4, 5, 6], tribes: ['野兽'] } : { gameRound: 6 });
    input.current.records.facts.physicalPlacements = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: animalKey === 'peacock' ? 3 : 6 });
    const f = start(input), fields = animalKey === 'peacock'
      ? { gameRound: 4, tribes: ['野兽'], selfCount: 2, opponentCount: 2 }
      : { gameRound: 7, outcome: 'win' };
    oneDerive(f, 'record_skill_battle', { skillRequestId: requestId, opponentId: 'B', ...fields }, 'player-A');
    const reportId = view(f).current.battleReports[0].id;
    oneDerive(f, 'resolve_skill_battle', { reportId, approved: true });
    const before = snapshot(f), report = view(f).current.battleReports[0];
    assert.equal(report.status, 'approved'); assert.equal(report.gameRound, fields.gameRound);
    assert.equal(before.current.skillTrace.some(row => row.requestId === requestId && row.delta !== 0), false);
    assert.equal(before.current.skillResults.find(row => row.playerId === 'A')?.skillDelta ?? 0, 0);
    const saved = f.engine.serialize();
    saved.rooms.room.current.records.facts.entries.find(row => row.kind === 'game.terminal').value.gameRound = fields.gameRound;
    f.engine.restore(saved);
    const corrected = snapshot(f);
    assert.deepEqual(view(f).current.battleReports[0], report);
    assert.ok(corrected.current.skillTrace.some(row => row.requestId === requestId && row.delta > 0));
  }
});

function godPassive(animalKey, native = 'turtle') {
  const input = state({ A: native });
  input.roster.god = { id: 'GOD', name: 'Judge', animalKey: animalKey };
  input.current.records.draft.godAnimalKey = animalKey;
  input.current.records.decisions.godBinding = { playerId: 'A', gameRound: 8,
    alivePlayerIds: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] };
  return input;
}

test('God passive dog/rooster/hedgehog: real bound grant without a use → judge writes physical measurements, never pseudo declarations', () => {
  for (const animalKey of ['dog', 'rooster', 'hedgehog']) {
    const f = start(godPassive(animalKey));
    const fields = animalKey === 'dog' ? { opponentId: 'B', gameRound: 4, killable: true, survived: true, hasIceBlock: false }
      : animalKey === 'rooster' ? { metric: 'courage', opponentId: 'B', gameRound: 4, selfHealth: 20, opponentHealth: 30, damage: 12 }
        : { entries: [{ gameRound: 4, killerId: 'B', damage: 12 }] };
    const type = animalKey === 'hedgehog' ? 'report_skunk_damage' : 'record_skill_battle';
    oneDerive(f, type, { playerId: 'A', ...fields });
    const current = view(f).current, report = animalKey === 'hedgehog' ? current.damageReports[0] : current.battleReports[0];
    assert.equal(report.actorType, 'god'); assert.equal(report.ownerId, 'GOD'); assert.equal(report.playerId, 'A');
    assert.equal(report.skillRequestId, null); assert.equal(report.status, 'approved');
    assert.deepEqual(current.skills, []); assert.deepEqual(current.executionConfirmations ?? [], []);
    assert.equal(current.skillTrace.some(row => row.actorType === 'god' && row.delta > 0), false);
    unchanged(f, () => f.act(type, { playerId: 'A', actorType: 'god', ownerId: 'GOD', ...fields }, 'player-A'), /上帝|本人|只能/);
  }
});

test('passive native/copy/God choices: ambiguous eligible grants require explicit owner; selected God stays judge-only', () => {
  const f = start(godPassive('dog', 'dog'));
  const fields = { playerId: 'A', opponentId: 'B', gameRound: 4, killable: true, survived: true, hasIceBlock: false };
  unchanged(f, () => f.act('record_skill_battle', fields), /明确|多个|歧义/);
  oneDerive(f, 'record_skill_battle', { ...fields, actorType: 'god', ownerId: 'GOD' });
  assert.equal(view(f).current.battleReports[0].ownerId, 'GOD');
  oneDerive(f, 'record_skill_battle', { ...fields, actorType: 'player', ownerId: 'A' }, 'player-A');
  assert.equal(view(f).current.battleReports[1].ownerId, 'A');
  assert.deepEqual(snapshot(f).current.records.decisions.declarationReviews, []);
  const copied = godPassive('rooster', 'parrot');
  copied.current.records.draft.picks.B = 'dog';
  copied.current.records.declarations.uses.push(submittedUse({ id: 'copy-dog', playerId: 'A', animalKey: 'parrot', kind: 'copy', payload: { targetId: 'B', copiedAnimalKey: 'dog' } }));
  copied.current.records.decisions.declarationReviews.push({ id: 'copy-dog', status: 'approved', reviewAuthority: 'human', judgeUpdates: [] });
  const g = start(copied);
  unchanged(g, () => g.act('record_skill_battle', fields), /明确|多个|歧义/);
  oneDerive(g, 'record_skill_battle', { ...fields, actorType: 'player', ownerId: 'A' }, 'player-A');
  assert.equal(view(g).current.battleReports[0].ownerId, 'A');
  assert.equal(view(g).current.battleReports[0].skillRequestId, null);
  assert.equal(snapshot(g).current.records.decisions.declarationReviews.length, 1);
});

test('registration combat hooks: declared subject/target relations and original settlement phase gates stay authoritative', () => {
  for (const [animalKey, payload, legal, illegal] of [
    ['spider', { targetId: 'B' }, { ...combat, killerId: 'C' }, { ...combat, victimId: 'H' }],
    ['flamingo', { targetId: 'C' }, { ...combat, killerId: 'C' }, combat],
  ]) {
    const input = state(), requestId = use(input, 'A', animalKey, payload), f = start(input);
    unchanged(f, () => f.act('record_combat', { ...illegal, skillRequestId: requestId }, 'player-A'), { status: 400 });
    oneDerive(f, 'record_combat', { ...legal, skillRequestId: requestId }, 'player-A');
    const report = view(f).current.combatReports[0];
    assert.equal(report.status, 'pending');
    assert.equal(report.killerId, legal.killerId);
    assert.equal(report.victimId, legal.victimId);
  }
  const input = state({ A: 'rooster' }), f = start(input);
  unchanged(f, () => f.act('record_combat', { ...combat, killerId: 'C' }, 'player-A'), { status: 400 });
  const later = state({ A: 'dog' }, { phase: 'settlement' }), g = start(later);
  unchanged(g, () => g.act('record_skill_battle', { opponentId: 'B', gameRound: 4, killable: true, survived: true },
    'player-A'), { status: 409 });
});

test('registration schema and hooks: optional omissions remain absent, ignored fields stay ignored, armor identity stays exact', () => {
  const dog = start(state({ A: 'dog' }));
  oneDerive(dog, 'record_skill_battle', { opponentId: 'B', gameRound: 4, killable: true, survived: false,
    tribes: ['unrelated'], outcome: 'ignored' }, 'player-A');
  const report = view(dog).current.battleReports[0];
  assert.equal(Object.hasOwn(report, 'hasIceBlock'), false);
  assert.equal(Object.hasOwn(report, 'tribes'), false);
  assert.equal(Object.hasOwn(report, 'outcome'), false);
  assert.equal(report.metric, 'survival');
  unchanged(dog, () => dog.act('record_skill_battle', { opponentId: 'C', gameRound: 5,
    killable: 'true', survived: true }, 'player-A'), { status: 400 });
  const input = state({ A: 'rooster' }, { phase: 'postgame' });
  input.current.records.facts.physicalPlacements = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  physicalFact(input, 'game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const rooster = start(input);
  unchanged(rooster, () => rooster.act('record_skill_battle', { playerId: 'A', metric: 'armored_win', gameRound: 11,
    armor: 2 }), { status: 409 });
  oneDerive(rooster, 'record_skill_battle', { playerId: 'A', metric: 'armored_win', gameRound: 12, armor: 2 });
  assert.equal(view(rooster).current.battleReports[0].armorContext, JSON.stringify(['A', 'B', 12]));
  const damage = start(state({ A: 'hedgehog' }));
  unchanged(damage, () => damage.act('report_skunk_damage', { entries: [{ killerId: 'A', damage: 11 }] }, 'player-A'),
    { status: 400 });
  oneDerive(damage, 'report_skunk_damage', { entries: [{ killerId: 'B', outcome: null }] }, 'player-A');
  assert.deepEqual(view(damage).current.damageReports[0].entries, [{ outcome: 'loss', killerId: 'B' }]);
});

test('combat payload boundary: unknown, malformed, impersonated or source-marked inputs → atomic rollback', () => {
  const f = start(state({ A: 'dog' }));
  for (const payload of [{ ...combat, killerId: 'B' }, { ...combat, gameRound: 0 }, { ...combat, lethal: 'true' },
    { ...combat, alivePlayerIds: ['B'] }, { ...combat, capabilities: ['combat'] }, { ...combat, authority: 'human' }])
    unchanged(f, () => f.act('record_combat', payload));
  unchanged(f, () => f.act('record_skill_battle', { playerId: 'B', opponentId: 'C', gameRound: 3,
    killable: true, survived: true, hasIceBlock: false }, 'player-A'), /只能登记/);
  unchanged(f, () => f.act('record_combat', combat, 'observer'), /权限/);
});


test('confirmed selection: passive measurements use the effective native form, never an unconfirmed choice', () => {
  const selected = { animalKey: 'chameleon', actorType: 'player', options: ['dog', 'deer', 'parrot'],
    chosenAnimalKey: 'dog', status: 'confirmed', history: [] };
  const fields = { opponentId: 'B', gameRound: 4, killable: false, survived: true, hasIceBlock: true };
  for (const status of ['pending', 'confirmed']) {
    const input = state({ A: 'chameleon' });
    input.current.records.draft.abilitySelections = { A: { ...selected, status } };
    const f = start(input);
    if (status === 'pending') {
      unchanged(f, () => f.act('record_skill_battle', fields, 'player-A'), /本人有效/);
      continue;
    }
    oneDerive(f, 'record_skill_battle', fields, 'player-A');
    const current = view(f).current;
    assert.equal(current.battleReports[0].animalKey, 'dog');
    assert.equal(snapshot(f).current.records.draft.picks.A, 'chameleon');
    assert.equal(current.skills.length, 0);
    unchanged(f, () => f.act('record_skill_battle', { ...fields, gameRound: 5, playerId: 'A' }, 'player-B'), /自己/);
  }
});

test('confirmed God selection: only judge may register the bound passive source with its original owner', () => {
  const input = state({ A: 'mouse' });
  input.roster.god = { id: 'J', name: 'Judge' };
  input.current.records.draft.godAnimalKey = 'chameleon';
  input.current.records.decisions.godBinding = { playerId: 'A' };
  input.current.records.draft.abilitySelections = { J: { animalKey: 'chameleon', actorType: 'god', options: ['dog', 'deer', 'parrot'],
    chosenAnimalKey: 'dog', status: 'confirmed', history: [] } };
  const f = start(input), fields = { playerId: 'A', actorType: 'god', ownerId: 'J', opponentId: 'B', gameRound: 9,
    killable: true, survived: true, hasIceBlock: false };
  unchanged(f, () => f.act('record_skill_battle', fields, 'player-A'), /本人非上帝/);
  oneDerive(f, 'record_skill_battle', fields);
  const report = view(f).current.battleReports[0];
  assert.equal(report.animalKey, 'dog'); assert.equal(report.actorType, 'god'); assert.equal(report.ownerId, 'J');
  assert.equal(snapshot(f).current.records.draft.godAnimalKey, 'chameleon');
  assert.equal(snapshot(f).current.records.decisions.declarationReviews.length, 0);
});
