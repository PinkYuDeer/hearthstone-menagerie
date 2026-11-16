import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { observationInputRoom, resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { acceptIngestSnapshot, validateIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { acceptCompanionObservation } from '#server/ingest/integration/ingest-companion-observation.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { ruleSnapshotContentHash } from '#server/ingest/service/rule-snapshot-storage.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { sourceValue, sourcesOf } from '#server/engine/rules/adapters/fact-readers/source-inputs.mjs';
import { observationScope } from '#server/engine/rules/shared/observation-inputs.mjs';
import { selectedCompanionSnapshot } from '#server/ingest/integration/ingest-companion-projection.mjs';

const at = '2026-11-08T16:00:00.000Z';
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function room() {
  return { id: 'sealed-admission-room', meta: { gameNumber: 1,  revision: 10 }, phase: 'playing',
    players: ids.map((id, index) => ({ id, name: `Synthetic ${id}`, seat: index + 1, membership: 'active' })),
    games: [], current: { records: { decisions: createDecisionRecords(),  declarations: createDeclarationRecords(), draft: createDraftRecords() , observations: createObservationRecords(), facts: { ...createFactRecords(), entries: [], physicalPlacements: [], eliminationRounds: {} }}, god: {},    combatEvents: [] } };
}
function snapshot(input, captures = [{ sourceId: 'source-A', armor: 2, count: 1 }], revision = input.meta.revision) {
  const sources = captures.map(({ sourceId, armor, count }) => {
    const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
      gameUuid: 'synthetic-sealed-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
      perspectiveOwner: 1, intervalId: `interval-${sourceId}` } });
    reducer.applyBatch(Array.from({ length: count }, (_, index) => ({ seq: index + 1, kind: 'player_snapshot', gameRound: 1,
      phase: 'recruit', visibility: 'public', observedAt: at, evidence: { eventId: `${sourceId}-event-${index + 1}` },
      payload: { boundary: 'round_start', quality: 'observed_partial', players: ids.map((_, seat) => ({ playerId: seat + 1,
        armor: seat ? seat : armor, health: 30, placement: seat + 1 })) } })));
    return { sourceId, accountId: 'synthetic-account-A', summary: structuredClone(reducer.getSummary()) };
  });
  return createRuleSnapshot({ context: { roomId: input.id, roomRound: input.meta.gameNumber, revision,
    gameUuid: 'synthetic-sealed-game', attemptId: input.current.records.observations.attempt?.id ?? null,
    players: input.players.map((player, index) => ({ ...player, accountId: `synthetic-account-${ids[index]}` })),
    bindings: Object.fromEntries(sources.map(source => [source.sourceId, Object.fromEntries(ids.map((id, index) => [index + 1, id]))])) }, sources });
}
function apply(repository, input, patch) {
  const work = structuredClone(input);
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split('.'); let target = work;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(value);
  }
  return resolvedObservationRoom(work, repository);
}
function admit(repository, input, sealed, options = {}) {
  const observationSources = repository.begin();
  const result = acceptIngestSnapshot(input, sealed, { at, id: () => 'real-admission-event', ...options, observationSources });
  observationSources.commit();
  return result;
}
function companion(repository, input, payload, options = {}) {
  const observationSources = repository.begin();
  const result = acceptCompanionObservation(input, payload, { ...options, observationSources });
  observationSources.commit();
  return result;
}
function history(input, repository) {
  return input.current.records.observations.admissions.map(admission => admission.document.kind === 'direct_companion'
    ? repository.resolve(admission.document).payload.history : admission);
}
function reseal(value) { const { digest: _digest, ...body } = structuredClone(value); return { ...body, digest: ruleSnapshotContentHash(body) }; }

test('first trusted snapshot establishes raw game binding and observational facts while retaining all manual inputs unchanged', () => {
  const repository = createObservationRepository();
  let input = room();
  const scope = { roomId: input.id, roomRound: 1, attemptId: null };
  input.current.records.facts.entries.push({ id: 'manual-armor', kind: 'armor.initial', scope, key: {},
    value: { initialArmorByPlayer: Object.fromEntries(ids.map(id => [id, 8])) }, version: 1,
    status: 'accepted', authority: 'human', history: [], createdAt: at });
  input = observationInputRoom(input, { scope: { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: null }, formal: { enabled: true, version: 2, gameNames: { A: { gameName: 'Raw name' } } } }, repository);
  const formalReference = input.current.records.observations.sources.find(row => row.kind === 'legacy_unique_formal'
    && repository.resolve(row).payload.field === 'gameNames');
  const originalNames = sourceValue(input, { source: formalReference, path: ['payload', 'value'] });
  input.formalCompanion = { oldDerivedTarget: 'forbidden' };
  const sealed = snapshot(input), before = structuredClone(input), result = admit(repository, input, sealed), committed = apply(repository, input, result.patch);
  assert.equal(result.changed, true); assert.deepEqual(input, before);
  assert.equal(observationScope(committed).gameUuid, sealed.gameUuid);
  assert.deepEqual(sourceValue(committed, { source: formalReference, path: ['payload', 'value'] }), originalNames);
  assert.equal(sourcesOf(committed, 'context').some(row => Object.hasOwn(row.data, 'oldDerivedTarget')), false);
  assert.deepEqual(committed.current.records.facts.entries, before.current.records.facts.entries); assert.deepEqual(committed.current.records.facts.physicalPlacements, []);
  assert.equal(createRoomFacts(committed).get('armor.initial', { playerId: 'A' }).value, 8);
  assert.equal(automaticFactPool(committed).facts.find(row => row.kind === 'armor.initial').value.initialArmorByPlayer.A, 2);
  assert.deepEqual(selectedCompanionSnapshot(committed), sealed); assert.equal(history(committed, repository).length, 1);
  assert.equal(Object.keys(result.patch).some(path => /skills|penalt|receipt|notification|clock/i.test(path)), false);
  for (const [field, wrong] of [['attemptId', 'other-attempt'], ['roomRound', 99], ['gameUuid', 'already-bound-other-game']]) {
    const detached = structuredClone(before); detached.current.records.observations.scope[field] = wrong;
    if (field === 'gameUuid') {
      const unchanged = structuredClone(detached);
      assert.throws(() => admit(repository, detached, sealed), { status: 409 });
      assert.deepEqual(detached, unchanged);
      continue;
    }
    const isolated = apply(repository, detached, admit(repository, detached, sealed).patch);
    assert.equal(isolated.current.records.observations.sources.some(row => row.documentHash === formalReference.documentHash), false,
      `${field}: cannot inherit another scope's legacy source`);
  }
});

test('first binding adopts only a pre-game ledger scope so explicit human ownership cannot be replaced by automatic placement', () => {
  const repository = createObservationRepository();
  let input = room(); input.current.records.facts.physicalPlacements = ['A', 'C', 'D', 'B'];
  const humanScope = { roomId: input.id, roomRound: 1, attemptId: null, gameUuid: null };
  input.current.records.facts.settlementOwnership = { scope: humanScope,
    placements: { B: { authority: 'human', value: 4 } }, slots: {}, eliminations: {} };
  input = observationInputRoom(input, { scope: humanScope, automatic: { ingestSettlementLedger: { scope: humanScope, ownership: { placements: {} },
    acceptedFacts: { retainedRawInput: 'unchanged' } } } }, repository);
  const ledgerReference = input.current.records.observations.sources.find(row => row.kind === 'legacy_automatic');
  const before = sourceValue(input, { source: ledgerReference, path: ['payload', 'value'] });
  const sealed = snapshot(input), result = admit(repository, input, sealed), committed = apply(repository, input, result.patch);
  assert.deepEqual(committed.current.records.facts.settlementOwnership.scope, { ...humanScope, gameUuid: sealed.gameUuid });
  assert.deepEqual(sourceValue(committed, { source: ledgerReference, path: ['payload', 'value'] }), before);
  assert.deepEqual(sourceValue(input, { source: ledgerReference, path: ['payload', 'value'] }), before);
  const direct = companion(repository, committed, { type: 'rank', playerId: 'B', rank: 2 }, { at, id: () => 'automatic-place' });
  assert.equal(createRoomFacts(apply(repository, committed, direct.patch)).get('placement.final', { playerId: 'B' }).value, 4);
});

test('exact seal replay and lower source/revision watermarks are no-ops without allocating an audit identity', () => {
  const repository = createObservationRepository();
  const input = room(), first = snapshot(input, [{ sourceId: 'source-A', armor: 2, count: 2 }], 9);
  const committed = apply(repository, input, admit(repository, input, first).patch), before = structuredClone(committed);
  const options = { at, id() { assert.fail('no-op cannot consume a new audit id'); } };
  assert.deepEqual(acceptIngestSnapshot(committed, first, options), { changed: false, patch: {} });
  const lower = snapshot(input, [{ sourceId: 'source-A', armor: 2, count: 1 }], 8);
  assert.equal(validateIngestSnapshot(committed, lower), false);
  assert.deepEqual(acceptIngestSnapshot(committed, lower, options), { changed: false, patch: {} });
  assert.deepEqual(committed, before);
});

test('same-sequence changed raw seal conflicts, while a genuinely added independent source preserves both sources and exposes their disagreement', () => {
  const repository = createObservationRepository();
  const input = room(), first = snapshot(input), committed = apply(repository, input, admit(repository, input, first).patch);
  const contradictory = snapshot(input, [{ sourceId: 'source-A', armor: 7, count: 1 }]);
  const before = structuredClone(committed);
  assert.throws(() => admit(repository, committed, contradictory), { status: 409 }); assert.deepEqual(committed, before);
  const expanded = snapshot(input, [{ sourceId: 'source-A', armor: 2, count: 1 }, { sourceId: 'source-B', armor: 7, count: 1 }]);
  const result = apply(repository, committed, admit(repository, committed, expanded).patch);
  assert.equal(selectedCompanionSnapshot(result).sources.length, 2); assert.equal(history(result, repository).length, 2);
  assert.equal(createRoomFacts(result).get('armor.initial').state, 'conflict');
  assert.deepEqual(history(result, repository)[0], history(before, repository)[0]);
});

test('wrong room/attempt/roster/future revision and altered seal are rejected without a patch or source mutation', () => {
  const repository = createObservationRepository();
  const input = room(), sealed = snapshot(input), before = structuredClone(input);
  const variants = [reseal({ ...sealed, roomId: 'other-room' }), reseal({ ...sealed, attemptId: 'other-attempt' }),
    reseal({ ...sealed, rosterDigest: 'a'.repeat(64) }), reseal({ ...sealed, contextRevision: 11 }), { ...sealed, digest: 'b'.repeat(64) }];
  for (const value of variants) assert.throws(() => admit(repository, input, value), { status: 409 });
  assert.deepEqual(input, before);
});

test('extraction exceptions propagate atomically rather than logging-and-retaining a partially admitted evidence record', async () => {
  const repository = createObservationRepository();
  const { signedFactCatalog, boardUnit, boardBuild } = await import('#test/server/support/combat-board-facts.mjs');
  const { combatOpening } = await import('#test/server/support/ingest-animal-evidence.mjs');
  const input = room(), before = structuredClone(input), sourceId = 'throwing-board-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: {
    gameUuid: 'synthetic-sealed-game', gameType: 'friendly', localRole: 'player', localPlayerId: 1,
    perspectiveOwner: 1, intervalId: 'throwing-board-interval' } });
  const events = [{ kind: 'game_build_observed', gameRound: 4, phase: 'recruit', payload: { build: boardBuild } },
    combatOpening({ gameRound: 4, localPlayerId: 1, opponentPlayerId: 2,
      players: [{ playerId: 1, health: 30, armor: 0 }, { playerId: 2, health: 30, armor: 0 }],
      friendlyBoard: [boardUnit('DUAL', 1, 1)], opponentBoard: [] })];
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event,
    seq: index + 1, evidence: { eventId: `throwing-board-${index + 1}`, ...event.evidence } })));
  const sealed = createRuleSnapshot({ context: { roomId: input.id, roomRound: 1, revision: input.meta.revision,
    gameUuid: 'synthetic-sealed-game', attemptId: null,
    players: input.players.map((player, index) => ({ ...player, accountId: `synthetic-account-${ids[index]}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'synthetic-account-A', summary: structuredClone(reducer.getSummary()) }] });
  const getCatalog = await signedFactCatalog(), catalog = getCatalog(boardBuild);
  const failure = new Error('synthetic-card-lookup-failure'); let calls = 0;
  const broken = Object.freeze({ ...catalog, cards: new Proxy(catalog.cards, {
    get() { calls++; throw failure; },
  }) });
  assert.throws(() => acceptIngestSnapshot(input, sealed, { at, observationSources: repository.begin(),
    id() { assert.fail('extraction failure cannot allocate an admission record'); },
    getVerifiedCardCatalog: () => broken }), error => error === failure);
  assert.ok(calls > 0, 'the actual board extractor reached the trusted catalog card lookup');
  assert.deepEqual(input, before); assert.equal(input.current.ingestEvidence, undefined);
});

test('authenticated companion rank/death observations remain automatic facts; manual values win and rule-result side actions are forbidden', () => {
  const repository = createObservationRepository();
  const input = room(), sealed = snapshot(input), bound = apply(repository, input, admit(repository, input, sealed).patch);
  bound.current.records.facts.entries.push({ id: 'human-death', kind: 'eliminationRound', key: { playerId: 'B' }, value: { gameRound: 12 },
    scope: { roomId: input.id, roomRound: 1, attemptId: null }, status: 'accepted', authority: 'human', version: 1, history: [], createdAt: at });
  const before = structuredClone(bound), death = companion(repository, bound, { type: 'set_elimination_round', playerId: 'B', gameRound: 10 },
    { at, id: () => 'companion-death-01' });
  const committed = apply(repository, bound, death.patch);
  assert.equal(createRoomFacts(committed).get('eliminationRound', { playerId: 'B' }).value, 12);
  const place = companion(repository, committed, { type: 'rank', playerId: 'B', rank: 2 }, { at, id: () => 'companion-place-01' });
  const ranked = apply(repository, committed, place.patch);
  assert.equal(createRoomFacts(ranked).get('placement.final', { playerId: 'B' }).value, 2);
  assert.equal(repository.resolve(ranked.current.records.observations.admissions.find(row => row.document.kind === 'direct_companion').document).payload.observations[0].refs[0].authority, 'companion');
  assert.deepEqual(bound, before); assert.deepEqual(ranked.current.records.facts.physicalPlacements, []); assert.equal(ranked.current.records.facts.eliminationRounds.B, undefined);
  for (const type of ['resolve_skill', 'complete_skill_collaboration', 'bind_god', 'record_formal_lion_target', 'confirm_viper_target'])
    assert.throws(() => companion(repository, bound, { type }, { at, id: () => 'forbidden' }), { status: 403 });
});

function boundRoom(repository, animal = 'owl') {
  const input = room(), result = apply(repository, input, admit(repository, input, snapshot(input)).patch);
  result.current.records.draft.picks.A = animal;
  if (animal === 'owl') result.current.records.declarations.uses.push(submittedUse({ id: 'real-use', playerId: 'A',
    animalKey: animal, kind: 'use', payload: { gameRound: 4 } }));
  result.current.records.decisions.declarationReviews.push({ id: 'real-use', status: 'approved', reviewAuthority: 'human',
    ...(animal !== 'owl' ? { abilityRef: { playerId: 'A', ownerId: 'A', actorType: 'player', animalKey: animal } } : {}) });
  return result;
}
const observe = (repository, input, payload) => apply(repository, input, companion(repository, input, payload, { at, id: () => `physical-${payload.type}` }).patch);

test('direct combat admits actual lethal attribution and measured damage but never deduces death from damage alone', () => {
  const repository = createObservationRepository();
  const input = observationInputRoom(room(), { scope: { roomId: 'sealed-admission-room', roomRound: 1, attemptId: null, gameUuid: 'synthetic-sealed-game' } }, repository);
  const before = structuredClone(input);
  const payload = { type: 'record_combat', killerId: 'A', victimId: 'B', gameRound: 4, lethal: true,
    damage: 13, alivePlayerIds: ['A', 'C', 'D', 'E', 'F', 'G', 'H'], ingestEvidenceVersion: 2 };
  const committed = observe(repository, input, payload), facts = createRoomFacts(committed);
  assert.match(committed.current.records.observations.sources.at(-1).documentHash, /^[a-f0-9]{64}$/);
  assert.equal(selectedCompanionSnapshot(committed), null); assert.equal(committed.current.records.observations.watermarks.snapshot?.digest, undefined);
  assert.equal(facts.get('kill', { victimId: 'B', gameRound: 4 }).value.killerId, 'A');
  assert.equal(facts.get('kill', { victimId: 'B', gameRound: 4 }).value.lethal, true);
  assert.equal(facts.get('damage', { playerId: 'B', gameRound: 4, occurrence: 1 }).value.damage, 13);
  const survived = observe(repository, input, { ...payload, victimId: 'C', lethal: false });
  assert.equal(createRoomFacts(survived).get('kill', { victimId: 'C', gameRound: 4 }).state, 'unknown');
  assert.throws(() => observe(repository, input, { ...payload, lethal: undefined }), { status: 400 });
  assert.deepEqual(input, before); assert.deepEqual(committed.current.records.facts.combatEvents, []);
});

test('direct battle uses the real granted skill subject and retains unknown ghost rather than inventing a non-ghost result', () => {
  const repository = createObservationRepository();
  const input = boundRoom(repository), before = structuredClone(input), payload = { type: 'record_skill_battle', skillRequestId: 'real-use',
    opponentId: 'B', gameRound: 4, outcome: 'win', ingestEvidenceVersion: 2 };
  const unknown = observe(repository, input, payload), unknownFact = createRoomFacts(unknown).get('battle.result', { playerId: 'A', gameRound: 4 });
  assert.equal(unknownFact.state, 'unknown');
  const raw = repository.resolve(unknown.current.records.observations.admissions.at(-1).document).payload.observations.at(-1); assert.equal(raw.partial.outcome, 'win'); assert.equal(Object.hasOwn(raw.partial, 'ghost'), false);
  const known = observe(repository, unknown, { ...payload, ghost: false }), outcome = createRoomFacts(known).get('battle.result', { playerId: 'A', gameRound: 4 });
  assert.equal(outcome.state, 'known'); assert.equal(outcome.value.outcome, 'win'); assert.equal(outcome.value.opponentId, 'B');
  const unlinkedPayload = { ...payload, playerId: 'A', ghost: false };
  delete unlinkedPayload.skillRequestId;
  const unlinked = observe(repository, input, unlinkedPayload);
  assert.equal(createRoomFacts(unlinked).get('battle.result', { playerId: 'A', gameRound: 4 }).value.outcome, 'win');
  assert.throws(() => observe(repository, input, { ...payload, playerId: 'C' }), { status: 409 });
  assert.throws(() => observe(repository, input, { ...payload, ghost: false, won: false }), { status: 403 });
  assert.deepEqual(input, before); assert.deepEqual(known.current.records.receipts, input.current.records.receipts);
});

test('direct skunk loss entries preserve real measurements and empty no-trigger observations create audit only, not zero/coverage proof', () => {
  const repository = createObservationRepository();
  const input = boundRoom(repository, 'hedgehog'), before = structuredClone(input), payload = { type: 'report_skunk_damage', skillRequestId: 'real-use',
    playerId: 'A', noTrigger: false, entries: [{ killerId: 'B', gameRound: 4, damage: 11, outcome: 'loss' },
      { killerId: 'C', gameRound: 5, damage: 12, outcome: 'loss' }], ingestEvidenceVersion: 2 };
  const committed = observe(repository, input, payload), facts = createRoomFacts(committed);
  assert.equal(facts.get('damage', { playerId: 'A', gameRound: 4, occurrence: 1 }).value.damage, 11);
  assert.equal(facts.get('damage', { playerId: 'A', gameRound: 5, occurrence: 2 }).value.killerId, 'C');
  const audited = observe(repository, input, { ...payload, noTrigger: true, entries: [] });
  assert.deepEqual(automaticFactPool(audited), automaticFactPool(input));
  assert.deepEqual(sourcesOf(audited, 'physical-measurement'), sourcesOf(input, 'physical-measurement'));
  assert.equal(history(audited, repository).length, history(input, repository).length + 1);
  assert.deepEqual(history(audited, repository).at(-1).raw.entries, []);
  const stale = structuredClone(input); stale.current.records.draft.picks.A = 'cat';
  assert.throws(() => observe(repository, stale, payload), { status: 409 });
  assert.deepEqual(input, before);
});

test('opaque computed skill metrics and caller verdicts cannot become raw physical evidence', () => {
  const repository = createObservationRepository();
  const input = boundRoom(repository), before = structuredClone(input);
  for (const extra of [{ metric: 'survival', killable: true, survived: true, hasIceBlock: false },
    { metric: 'armored_win', armor: 4 }, { selfCount: 2, opponentCount: 3 }, { verdict: 'satisfied' }, { executionConfirmed: true }])
    assert.throws(() => observe(repository, input, { type: 'record_skill_battle', skillRequestId: 'real-use', opponentId: 'B', gameRound: 4, ...extra }), { status: 403 });
  assert.deepEqual(input, before);
});
