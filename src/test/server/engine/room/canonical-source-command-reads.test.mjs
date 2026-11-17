import assert from 'node:assert/strict';
import test from 'node:test';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { finalizeSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { acceptIngestSnapshot, finalizeSnapshotSourceInputs } from '#server/ingest/integration/ingest-command-records.mjs';
import { coinCapEvidencePatch } from '#server/ingest/integration/ingest-coin-cap.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { factRecordRows, factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { coinCapReportSignatureMaterial } from '#server/engine/rules/automatic-coin-cap.mjs';
import { PLAYING_COMBAT_COMMANDS } from '#server/engine/room/commands/playing-combat.mjs';
import { SETTLEMENT_COMMANDS } from '#server/engine/room/commands/settlement.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { room, setup, at } from '#test/server/engine/room/support/fixture.mjs';
import { deathRoundOf, deathRounds } from '#server/tournament/demo-rules.mjs';
import { demoTerminalPlan } from '#server/tournament/demo-facts.mjs';
import { websiteRecordsForDev } from '#server/http/live-dev-website.mjs';
import { setStored, stored } from '#test/server/support/room-builder.mjs';

const originalAt = '2026-11-01T03:04:05.000Z';
const sourceActor = { role: 'companion', name: 'original collector', playerId: 'A' };
const combat = { killerId: 'A', victimId: 'B', lethal: true, damage: 12 };
const schemaFields = { 'combat-event': 'combatEvents', 'combat-claim': 'combatReports', 'battle-report': 'battleReports',
  'damage-report': 'damageReports', 'coin-cap': 'achievementReports' };
const sourceState = { activity: 'active', status: 'approved', withdrawal: 'live', reportedDispute: 'none' };
const bind = (playerId = 'A', animalKey = 'owl', requestId = null) => ({ playerId, ownerId: playerId, subjectId: playerId,
  actorType: 'player', animalKey, requestId });
const original = (id, data = {}) => ({ id, authority: 'ingest_auto', source: 'original-companion-tag', ...data,
  createdAt: originalAt, submittedBy: sourceActor, evidenceRefs: [{ authority: 'ingest_auto', source: 'signed-original',
    digest: 'original-digest', signature: 'original-signature' }], manualHistory: [{ original: 'keep the raw audit leaf' }] });

/** Real repository + saved finite protocol; no automatic-field fixture, decoder or fake RAM boundary. */
function authored(input, specifications, repository = createObservationRepository()) {
  const scope = { roomId: input.id, roomRound: stored(input).game, attemptId: null, gameUuid: null };
  const transaction = repository.begin(), originals = [], inputs = [], documents = [];
  for (const { kind, raw, data, binding = {}, coordinates = {}, status = 'approved', activity = 'active', version,
    identity = {}, metadata = { createdAt: originalAt, submittedBy: sourceActor } } of specifications) {
    const document = { kind: 'legacy_automatic', payload: { scope, field: schemaFields[kind], value: [raw] } };
    const reference = transaction.stage(document), pointer = path => ({ source: reference, path });
    documents.push({ reference, document }); originals.push(reference);
    inputs.push({ kind, origin: pointer(['payload', 'value', 0]), authority: 'automatic', sourceState: {
      ...sourceState, status, activity }, coordinates, binding, metadata,
    reference: { identity: { id: raw.id, ...identity }, key: { id: raw.id },
      evidenceRefs: [pointer(['payload', 'value', 0, 'evidenceRefs', 0])], ...(version === undefined ? {} : { version }) },
    missing: [], data });
  }
  const document = finalizeSourceInputs({ scope, owner: { kind: 'conversion' }, originals, legacySources: originals, inputs }, transaction);
  const reference = transaction.stage(document); transaction.commit();
  Object.assign(stored(input).observations, { scope, sources: [...originals, reference] });
  return { repository, documents, document, reference };
}
function applyPatch(input, patch) {
  const output = structuredClone(input);
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split('.'), leaf = keys.pop(); let target = output;
    for (const key of keys) target = target[key] ??= {};
    target[leaf] = structuredClone(value);
  }
  return output;
}
function coinSeal(input, caps) {
  const sourceId = 'command-coin-source', reducer = createSourceReducer({ captureId: sourceId, verify: true,
    sourceContext: { gameUuid: 'command-coin-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, isSpectating: false, intervalId: 'command-coin-interval' } });
  reducer.applyBatch(caps.map((coinCap, index) => ({ seq: index + 1, kind: 'coin_cap_snapshot', gameRound: 8,
    phase: 'complete', visibility: 'owner_private', observedAt: at,
    evidence: { eventId: `command-coin-${index + 1}`, ownerPlayerId: 1 }, payload: { playerId: 1, coinCap,
      coinCapEvidence: 'battlegrounds_gold_cap:3148', trigger: 'player_terminal:LOST',
      stateQuality: 'observed_tag_state', final: true } })));
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: stored(input).game, attemptId: null,
    gameUuid: 'command-coin-game', revision: stored(input).revision,
    players: stored(input).players.map(player => ({ ...player, accountId: `coin-account:${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(stored(input).players.map((player, index) => [index + 1, player.id])) } },
  sources: [{ sourceId, accountId: 'coin-account:A', summary: structuredClone(reducer.getSummary()) }] });
}
/** Execute the production admission and coin-event writers against a real transaction. */
function admitCoin(input, repository, caps, admittedAt) {
  const seal = coinSeal(input, caps), transaction = repository.begin();
  const admitted = acceptIngestSnapshot(input, seal, { at: admittedAt, id: () => `admission-${caps.length}`,
    observationSources: transaction });
  let output = applyPatch(input, admitted.patch);
  Object.defineProperty(output, 'observationInputs', { configurable: true,
    value: resolveObservationInputs(output, stored(output).live, stored(output).game, transaction) });
  output = applyPatch(output, coinCapEvidencePatch(output, seal,
    { at: admittedAt, id: () => 'admitted-cap-report' }).patch);
  output = applyPatch(output, finalizeSnapshotSourceInputs(output, transaction));
  transaction.commit();
  return { input: output, seal };
}
function use(input, playerId, animalKey, payload) {
  stored(input).draft.picks[playerId] = animalKey;
  const id = `${animalKey}-${playerId}`;
  stored(input).declarations.uses.push(submittedUse({ id, playerId, kind: 'use', animalKey, payload, submittedAt: at }));
  stored(input).decisions.declarationReviews.push({ id, status: 'approved', reviewAuthority: 'human',
    approvedAt: at, judgeUpdates: [] });
  return id;
}
const start = (input, authoredSource, commands = PLAYING_COMBAT_COMMANDS, options = {}) => setup(commands,
  { observationRepository: authoredSource.repository, ...options }, input);
const storedRoom = f => f.engine.storedRoom('room');
function refuses(f, action, expected) {
  const before = f.engine.serialize(), derives = f.calls.length;
  assert.throws(action, expected); assert.deepEqual(f.engine.serialize(), before); assert.equal(f.calls.length, derives);
}
function originalsUnchanged(source) {
  for (const { reference, document } of source.documents) assert.deepEqual(source.repository.resolve(reference), document);
  assert.deepEqual(source.repository.resolve(source.reference), source.document);
}

test('typed combat claims preserve original request identity, participant gates and withdrawal permission', () => {
  for (const status of ['pending', 'approved']) {
    const input = room(), requestId = use(input, 'A', 'wolf', { targetIds: ['B', 'C', 'D'] });
    const raw = original('observed-claim', { ...combat, gameRound: 5, playerId: 'A', skillRequestId: requestId, status });
    const source = authored(input, [{ kind: 'combat-claim', raw, data: combat, binding: bind('A', 'wolf', requestId),
      coordinates: { gameRound: 5 }, status }]);
    const f = start(input, source);
    refuses(f, () => f.act('record_combat', { ...combat, gameRound: 5, skillRequestId: requestId }, 'player-A'), /已经登记/);
    refuses(f, () => f.act('remove_combat_report', { reportId: raw.id }, 'player-B'), /只能撤回/);
    if (status === 'pending') {
      f.act('remove_combat_report', { reportId: raw.id }, 'player-A');
      assert.equal(stored(storedRoom(f)).decisions.reportReviews.combatClaims[0].status, 'withdrawn');
    } else refuses(f, () => f.act('remove_combat_report', { reportId: raw.id }, 'player-A'), /只能撤回/);
    assert.equal(stored(storedRoom(f)).facts.combatClaims.length, 0); originalsUnchanged(source);
  }
});

test('typed combat approval reuses the original active event and exact raw audit, not the measurement envelope', () => {
  const input = room(), requestId = use(input, 'C', 'spider', { targetId: 'B' });
  const rawEvent = original('observed-event', { ...combat, gameRound: 5, directRecorded: true, reportIds: ['prior-report'] });
  const rawClaim = original('observed-pending', { ...combat, gameRound: 5, playerId: 'C', skillRequestId: requestId });
  const source = authored(input, [
    { kind: 'combat-event', raw: rawEvent, data: { ...combat, directRecorded: true, reportIds: ['prior-report'] }, coordinates: { gameRound: 5 } },
    { kind: 'combat-claim', raw: rawClaim, data: combat, binding: bind('C', 'spider', requestId),
      coordinates: { gameRound: 5 }, status: 'pending' },
  ]);
  const issued = [], f = start(input, source, PLAYING_COMBAT_COMMANDS,
    { id: () => { const id = `issued-${issued.length + 1}`; issued.push(id); return id; } });
  refuses(f, () => f.act('resolve_combat_report', { reportId: rawClaim.id, approved: true }, 'player-C'), /权限/);
  const before = issued.length;
  f.act('resolve_combat_report', { reportId: rawClaim.id, approved: true });
  const records = stored(storedRoom(f)).records, event = records.facts.combatEvents[0];
  assert.equal(event.id, rawEvent.id); assert.equal(event.gameRound, 5); assert.equal(event.createdAt, originalAt);
  assert.deepEqual(event.reportIds, ['prior-report', rawClaim.id]); assert.equal(event.directRecorded, true);
  const audit = records.decisions.reportReviews.combatEvents[0].observationHistory[0];
  assert.equal(audit.id, issued[before]);
  assert.deepEqual(audit.previous, rawEvent); assert.equal(audit.previous.source, 'original-companion-tag');
  assert.equal(records.decisions.reportReviews.combatClaims[0].eventId, rawEvent.id);
  originalsUnchanged(source);
});

test('typed combat withdrawal reads the original event link before creating a judge decision', () => {
  const input = room(), requestId = use(input, 'C', 'spider', { targetId: 'B' });
  const raw = original('linked-claim', { ...combat, gameRound: 5, eventId: 'human-event', playerId: 'C',
    skillRequestId: requestId, status: 'approved' });
  stored(input).facts.combatEvents.push({ id: 'human-event', ...combat, gameRound: 5,
    reportIds: [raw.id], directRecorded: false, createdAt: at });
  const source = authored(input, [{ kind: 'combat-claim', raw, data: combat, binding: bind('C', 'spider', requestId),
    coordinates: { gameRound: 5 }, identity: { eventId: 'human-event' } }]);
  const f = start(input, source); f.act('remove_combat_report', { reportId: raw.id });
  const records = stored(storedRoom(f)).records, review = records.decisions.reportReviews.combatClaims[0];
  assert.equal(records.facts.combatEvents.length, 0); assert.equal(review.status, 'withdrawn');
  assert.equal(records.facts.combatClaims.length, 0); originalsUnchanged(source);
});

test('typed combat source activity remains an independent event reuse gate', () => {
  for (const activity of ['active', 'inactive']) {
    const input = room(), raw = original('observed-event', { ...combat, gameRound: 5 });
    const source = authored(input, [{ kind: 'combat-event', raw, data: combat, coordinates: { gameRound: 5 }, activity }]);
    const f = start(input, source); f.act('record_combat', { ...combat, gameRound: 5 });
    const event = stored(storedRoom(f)).facts.combatEvents[0];
    assert.equal(event.id === raw.id, activity === 'active'); originalsUnchanged(source);
  }
});

test('typed battle duplicate/adoption and pending approval keep bindings, original metadata and one identity', () => {
  for (const status of ['pending', 'approved']) {
    const input = room(), requestId = use(input, 'A', 'owl', { gameRound: 6 });
    const data = { opponentId: 'B', outcome: 'win', ghost: false }, raw = original('observed-battle', {
      ...data, ...bind('A', 'owl', requestId), skillRequestId: requestId, gameRound: 4, status });
    const source = authored(input, [{ kind: 'battle-report', raw, data, binding: bind('A', 'owl', requestId), coordinates: { gameRound: 4 }, status }]);
    const f = start(input, source), payload = { playerId: 'A', skillRequestId: requestId, gameRound: 4, ...data };
    refuses(f, () => f.act('record_skill_battle', payload, 'player-A'), /已有有效或待确认/);
    if (status === 'pending') {
      f.act('resolve_skill_battle', { reportId: raw.id, approved: true });
    } else {
      f.act('record_skill_battle', payload);
      assert.deepEqual(stored(storedRoom(f)).decisions.reportReviews.battleClaims[0].observationHistory[0].previous, raw);
    }
    const claim = stored(storedRoom(f)).facts.battleClaims[0];
    assert.equal(claim.id, raw.id); assert.equal(claim.gameRound, 4); assert.equal(claim.ownerId, 'A');
    assert.equal(claim.createdAt, originalAt); assert.deepEqual(claim.submittedBy, sourceActor);
    assert.equal(stored(storedRoom(f)).facts.battleClaims.length, 1); originalsUnchanged(source);
  }
});

test('typed damage revision uses reportRevision rather than reference.version and preserves original audit before human replacement', () => {
  const input = room(); stored(input).draft.picks.A = 'hedgehog';
  const entries = [{ gameRound: 6, killerId: 'B', damage: 8, outcome: 'loss' }], raw = original('observed-damage', {
    ...bind('A', 'hedgehog'), entries, noTrigger: false, eventIds: [], reportRevision: 3, version: 91 });
  const source = authored(input, [{ kind: 'damage-report', raw, binding: bind('A', 'hedgehog'), version: 91,
    data: { entries: entries.map(entry => ({ ...entry, reference: { identity: { entry: 0 }, key: {} } })),
      noTrigger: false, eventIds: [], reportRevision: 3 } }]);
  const f = start(input, source), payload = { reportId: raw.id, decision: 'revise', entries: [
    { gameRound: 6, killerId: 'B', damage: 9, outcome: 'loss' }], noTrigger: false, note: '核对原登记后修正' };
  refuses(f, () => f.act('revise_skunk_damage', { ...payload, reportRevision: 91 }), /已更新/);
  f.act('revise_skunk_damage', { ...payload, reportRevision: 3 });
  const records = stored(storedRoom(f)).records, claim = records.facts.damageClaims[0], review = records.decisions.reportReviews.damageClaims[0];
  assert.equal(claim.id, raw.id); assert.deepEqual(claim.entries, payload.entries); assert.equal(claim.createdAt, originalAt);
  assert.deepEqual(claim.submittedBy, sourceActor); assert.deepEqual(claim.manualRevisionHistory[0].previous.entries, entries);
  assert.equal(review.reportRevision, 4); assert.equal(review.manualRevisionHistory[0].previous.reportRevision, 3);
  assert.deepEqual(review.observationHistory[0].previous, raw);
  refuses(f, () => f.act('revise_skunk_damage', { ...payload, reportRevision: 3 }), /已更新/);
  f.act('revise_skunk_damage', { reportId: raw.id, reportRevision: 4, decision: 'withdraw', note: '撤回重复登记' });
  assert.equal(stored(storedRoom(f)).decisions.reportReviews.damageClaims[0].reportRevision, 5);
  assert.equal(stored(storedRoom(f)).facts.damageClaims.length, 1); originalsUnchanged(source);
});

test('typed coin-cap commands retain report/player identity, own idempotence, generation and exact original audit', () => {
  for (const mode of ['own-same', 'own-change', 'resolve']) {
    const input = room({ phase: 'postgame' }), status = mode === 'resolve' ? 'pending' : 'approved';
    const raw = original('observed-cap', { playerId: 'A', playerName: 'Original A', coinCap: 80, revision: 7, status });
    const source = authored(input, [{ kind: 'coin-cap', raw, data: { playerName: 'Original A', coinCap: 80, revision: 7 },
      binding: { playerId: 'A' }, status, version: 65 }]);
    const f = start(input, source, SETTLEMENT_COMMANDS);
    refuses(f, () => f.act('report_achievement', { playerId: 'A', coinCap: 90 }, 'player-B'), /只能登记自己的/);
    if (mode === 'resolve') {
      refuses(f, () => f.act('resolve_achievement_report', { reportId: raw.id, reportRevision: 65, approved: true }), /已修改/);
      f.act('resolve_achievement_report', { reportId: raw.id, reportRevision: 7, approved: true });
    } else f.act('report_achievement', { coinCap: mode === 'own-same' ? 80 : 90 }, 'player-A');
    const records = stored(storedRoom(f)).records, claim = records.facts.achievementClaims[0];
    assert.equal(claim.id, raw.id); assert.equal(claim.playerId, 'A'); assert.equal(claim.playerName, 'Original A');
    assert.equal(claim.createdAt, originalAt); assert.equal(claim.revision, mode === 'own-same' ? 7 : 8);
    assert.equal(records.facts.achievementClaims.length, 1);
    if (mode !== 'own-same') assert.deepEqual(records.decisions.reportReviews.achievementClaims[0].observationRevisions[0].previous, raw);
    originalsUnchanged(source);
  }
});

test('modern coin admissions feed command identity, frozen metadata, generation and exact report audit rather than a whole seal', () => {
  for (const sameValue of [true, false]) {
    const repository = createObservationRepository(), initial = room({ phase: 'postgame' });
    const originalName = stored(initial).players.find(player => player.id === 'A').name;
    const first = admitCoin(initial, repository, [25], originalAt), updatedAt = '2026-11-02T03:04:05.000Z';
    const second = admitCoin(first.input, repository, [25, 30], updatedAt), input = second.input;
    const boundary = resolveObservationInputs(input, stored(input).live, stored(input).game, repository);
    const selected = { ...input, observationInputs: boundary }, rows = factRecordRows(selected, 'achievementClaims');
    assert.equal(rows.length, 1);
    const projected = factInput(rows[0]), previous = coinCapReportSignatureMaterial(selected, rows[0]);
    assert.equal(projected.id, 'admitted-cap-report'); assert.equal(projected.coinCap, 30);
    assert.equal(projected.revision, 2); assert.equal(projected.createdAt, originalAt); assert.equal(projected.updatedAt, updatedAt);
    assert.equal(projected.playerName, originalName); assert.equal(projected.status, 'approved');
    assert.equal(previous.source, 'ingest'); assert.equal(previous.authority, 'ingest_auto');
    assert.equal(previous.revisions[0].coinCap, 25); assert.equal(previous.evidenceDigest.length, 64);
    assert.notDeepEqual(previous, second.seal); assert.equal(Object.hasOwn(previous, 'sources'), false);
    stored(input).players.find(player => player.id === 'A').name = 'Current renamed A';
    const f = start(input, { repository }, SETTLEMENT_COMMANDS);
    f.act('report_achievement', { coinCap: sameValue ? 30 : 90 }, 'player-A');
    const records = stored(storedRoom(f)).records, claim = records.facts.achievementClaims[0];
    assert.equal(records.facts.achievementClaims.length, 1); assert.equal(claim.id, 'admitted-cap-report');
    assert.equal(claim.playerName, originalName); assert.equal(claim.createdAt, originalAt);
    assert.equal(claim.revision, sameValue ? 2 : 3); assert.equal(claim.coinCap, sameValue ? 30 : 90);
    if (sameValue) {
      assert.equal(claim.updatedAt, updatedAt); assert.deepEqual(claim.submittedBy, projected.submittedBy);
      assert.equal(records.decisions.reportReviews.achievementClaims.length, 0);
    } else {
      const audit = records.decisions.reportReviews.achievementClaims[0].observationRevisions[0];
      assert.deepEqual(audit.previous, previous); assert.equal(audit.coinCap, 30);
      assert.equal(audit.evidenceDigest, previous.evidenceDigest); assert.equal(audit.updatedAt, updatedAt);
      assert.deepEqual(audit.submittedBy, projected.submittedBy);
      assert.equal(records.decisions.reportReviews.achievementClaims[0].status, 'pending');
    }
    const admissions = stored(input).observations.admissions;
    assert.deepEqual(repository.resolve(admissions[0].document).payload, first.seal);
    assert.deepEqual(repository.resolve(admissions[1].document).payload, second.seal);
  }
});

test('demo physical plans and isolated HTTP projection select typed coordinates and historical source boundaries', () => {
  const input = room(), raw = original('historical-cap', { playerId: 'A', coinCap: 70 });
  const source = authored(input, [
    { kind: 'coin-cap', raw, data: { playerName: 'A', coinCap: 70, revision: 1 }, binding: { playerId: 'A' } },
    { kind: 'combat-event', raw: original('historical-death', { ...combat, gameRound: 9 }), data: combat,
      coordinates: { gameRound: 9 } },
  ]);
  const boundary = resolveObservationInputs(input, stored(input).live, 1, source.repository);
  assert.equal(boundary.sourceInputs.length, 2);
  const selected = { ...input, observationInputs: boundary };
  assert.equal(deathRoundOf(selected, 'B'), 9); assert.deepEqual(deathRounds(selected), [9]);
  stored(input).facts.physicalPlacements = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  assert.equal(demoTerminalPlan(selected, 'judge').payload.value.gameRound, 9);
  const historical = { ...stored(input).live, number: 1, confirmedAt: at, observationInputs: boundary };
  const next = room(); setStored(next, 'game', 2);
  const later = authored(next, [{ kind: 'coin-cap', raw: original('current-cap', { playerId: 'B', coinCap: 90 }),
    data: { coinCap: 90, revision: 2, playerName: 'B' }, binding: { playerId: 'B' } }], source.repository);
  const currentBoundary = resolveObservationInputs(next, stored(next).live, 2, source.repository);
  const records = websiteRecordsForDev({ ...next, games: [historical], observationInputs: currentBoundary });
  assert.deepEqual(records.economy.map(row => [row.id, row.siteGameNumber, row.data.playerId, row.data.coinCap]), [
    ['historical-cap', 1, 'A', 70], ['current-cap', 2, 'B', 90],
  ]);
  assert.equal(records.review.find(row => row.type === 'combatEvents').id, 'historical-death');
  originalsUnchanged(source); originalsUnchanged(later);
});
