import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, accountRoundSkillImpact, attributedEffects, emptySkillImpact } from '#server/engine/rules/index.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { buildRoom, stored } from '#test/server/support/room-builder.mjs';

// Historical attribution moved from engine/skill-impact.mjs.
// Source: beta-new-engine-20261107 stage 08 cutover missing interface.
const players = [{ id: 'p1' }, { id: 'p2' }];
const room = () => buildRoom({ id: 'room', players, formerPlayers: [] });
const request = submittedUse({ id: 's1', playerId: 'p1', animalKey: 'skunk' });
const savedUses = round => declarationUses({ current: round });
const results = () => [
  { playerId: 'p1', skillScore: 2, trace: [{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }] },
  { playerId: 'p2', skillScore: 0, trace: [] },
];
const round = (trace, { picks = { p1: 'skunk', p2: 'mouse' }, ...extra } = {}) => ({ number: 2, rankings: ['p1', 'p2'],
  records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: request.id, status: 'approved' }] },  draft: { ...createDraftRecords(), picks }, declarations: { ...createDeclarationRecords(), uses: [request] }, facts: createFactRecords() },
  skillTrace: trace, results: results(), ...extra });

test('skill impact: empty impact is all zero samples and null averages', () => {
  const impact = emptySkillImpact();
  assert.equal(impact.samples, 0);
  assert.equal(impact.averageSelfPositive, null);
  assert.equal(impact.averageOpponentNet, null);
});

test('skill impact: own positive scores and opponent penalties are attributed', () => {
  const self = accountRoundSkillImpact(room(), round([{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }]),
    { playerId: 'p1' });
  assert.equal(self.selfPositive, 2); assert.equal(self.selfPositiveCount, 1);
  assert.equal(self.opponentCount, 0); assert.equal(self.receivedPositive, 0);
  const penalty = accountRoundSkillImpact(room(), round(
    [{ playerId: 'p2', delta: -1, sourceId: 'p1', requestId: 's1' }],
    { results: [{ playerId: 'p1', skillScore: 0, trace: [] },
      { playerId: 'p2', skillScore: -1, trace: [{ playerId: 'p2', delta: -1, sourceId: 'p1', requestId: 's1' }] }] }),
  { playerId: 'p1' });
  assert.equal(penalty.opponentNegative, -1); assert.equal(penalty.opponentNegativeCount, 1);
  assert.equal(penalty.opponentCount, 1);
});

test('skill impact: attributed effects keep actor identity only when requested', () => {
  const fixture = round([{ playerId: 'p1', delta: 2, sourceId: 'p1', requestId: 's1' }]);
  const natives = new Map([['p1', results()[0]], ['p2', results()[1]]]);
  assert.deepEqual(attributedEffects(room(), fixture, natives), [{ sourceId: 'p1', playerId: 'p1', delta: 2 }]);
  const withActor = attributedEffects(room(), fixture, natives, { includeGod: true });
  assert.equal(withActor[0].actorType, 'player');
});

test('skill impact: incomplete or inconsistent trace → unknown instead of a wrong sample', () => {
  const missing = round([], { picks: { p1: 'skunk', p2: 'mouse', p3: 'deer' } });
  delete missing.skillTrace;
  const n = new Map([['p1', results()[0]], ['p2', results()[1]]]);
  assert.equal(attributedEffects(room(), missing, n, { strict: true }), null);
  // A saved trace whose sums disagree with the recorded skill score is not a sample.
  const inconsistent = round([{ playerId: 'p1', delta: 1, sourceId: 'p1', requestId: 's1' }]);
  assert.equal(accountRoundSkillImpact(room(), inconsistent, { playerId: 'p1' }), null);
});

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const keys = ['parrot', 'weasel', 'turtle', 'cat', 'rabbit', 'fox', 'peacock', 'goshawk'];
const copy = structuredClone;
const scopes = ['roomId', 'roomRound', 'attemptId', 'gameUuid'];
const scope = { roomId: 'historical-impact', roomRound: 1, attemptId: 'archived-attempt', gameUuid: 'archived-game' };

// Pure historical attribution boundary: scenario authors valid identities and
// declarations; saved traces/aliases are explicit archive DTO inputs, not a
// fabricated public lifecycle. No saved scores are recalculated by this adapter.
function turtleArchive(origin = 'copy') {
  const builder = scenario({ id: scope.roomId, matchRound: 2, ruleSet: RULE_SET }).players(ids).rankings(ids);
  const choices = origin === 'native' ? ['turtle', 'weasel', 'parrot', ...keys.slice(3)] : keys;
  choices.forEach((key, index) => builder.pick(ids[index], key));
  if (origin === 'copy') builder.copy('A', 'C', { id: 'turtle-grant', status: 'approved' });
  if (origin === 'symbiosis') builder.god('turtle', { bind: 'A', owner: 'archived-god' });
  if (origin === 'god-copy') builder.god('parrot', { bind: 'A', owner: 'archived-god' })
    .copy('god', 'C', { id: 'turtle-grant', status: 'approved' });
  builder.declare('B', { targetId: 'A' }, { id: 'weasel-origin', status: 'approved' });
  const input = copy(builder.productRoom());
  const view = stored(input);
  const god = origin === 'symbiosis' || origin === 'god-copy';
  if (origin !== 'native') view.decisions.declarationReviews.push({ id: 'turtle-alias', status: 'approved',
    abilityRef: { playerId: 'A', ownerId: god ? 'archived-god' : 'A', actorType: god ? 'god' : 'player',
      animalKey: origin === 'symbiosis' ? 'turtle' : 'parrot' } });
  const trace = [{ playerId: 'A', sourceId: 'B', requestId: 'weasel-origin', delta: 0, attemptedDelta: -1, turtleAdjusted: true }];
  const archived = { ...view.live, number: 2, skillTrace: trace,
    results: ids.map(playerId => ({ playerId, skillScore: 0, trace: [] })),
    ...(god ? { godResult: { playerId: 'archived-god', boundPlayerId: 'A', borrowedAnimalKey: view.draft.godAnimalKey } } : {}) };
  return { room: buildRoom({ id: input.id, players: view.players, god: view.god }), round: archived };
}
const nativeRows = round => new Map(round.results.map(row => [row.playerId, row]));
const impact = fixture => accountRoundSkillImpact(fixture.room, fixture.round, fixture.round.results[0]);

test('historical turtle: native/copy/symbiosis/copied symbiosis protection → original and protection owners sum to saved delta', () => {
  for (const origin of ['native', 'copy', 'symbiosis', 'god-copy']) {
    const fixture = turtleArchive(origin), before = copy(fixture), god = ['symbiosis', 'god-copy'].includes(origin);
    const effects = attributedEffects(fixture.room, fixture.round, nativeRows(fixture.round), { includeGod: true, strict: true });
    assert.deepEqual(effects, [{ sourceId: 'B', playerId: 'A', delta: -1, actorType: 'player' },
      { sourceId: 'A', playerId: 'A', delta: 1, actorType: god ? 'god' : 'player', ...(god ? { ownerId: 'archived-god' } : {}) }]);
    assert.equal(effects.reduce((sum, effect) => sum + effect.delta, 0), fixture.round.skillTrace[0].delta);
    assert.equal(impact(fixture).selfPositive, god ? 0 : 1);
    assert.equal(impact(fixture).receivedNegative, -1);
    if (god) {
      const godImpact = accountRoundSkillImpact(fixture.room, fixture.round, fixture.round.godResult, true);
      assert.equal(godImpact.selfPositive, 1); assert.equal(godImpact.receivedNegative, -1);
      assert.deepEqual(attributedEffects(fixture.room, fixture.round, nativeRows(fixture.round)), [{ sourceId: 'B', playerId: 'A', delta: -1 }]);
    }
    assert.deepEqual(fixture, before);
  }
});

test('historical passive turtle: copy/symbiosis grants without synthesized use aliases retain auditable ownership', () => {
  for (const origin of ['copy', 'symbiosis', 'god-copy']) {
    const fixture = turtleArchive(origin);
    fixture.round.records.decisions.declarationReviews = fixture.round.records.decisions.declarationReviews.filter(use => use.id !== 'turtle-alias');
    const before = copy(fixture), god = origin !== 'copy';
    const found = attributedEffects(fixture.room, fixture.round, nativeRows(fixture.round), { includeGod: true, strict: true });
    assert.equal(found[1].delta, 1); assert.equal(found[1].sourceId, 'A');
    assert.equal(found[1].actorType, god ? 'god' : 'player');
    assert.deepEqual(fixture, before);
  }
});

test('historical copied turtle: withdrawn/rejected/missing/ambiguous grant or alias identity → unknown, never trust copied payload alone', () => {
  const changes = [
    round => { savedUses(round).find(row => row.id === 'turtle-grant').withdrawal.active = true; },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-grant').status = 'rejected'; },
    round => { round.records.declarations.uses = savedUses(round).filter(row => row.id !== 'turtle-grant'); },
    round => { round.records.declarations.uses.push({ ...copy(savedUses(round).find(row => row.id === 'turtle-grant')), id: 'ambiguous-grant' }); round.records.decisions.declarationReviews.push({ id: 'ambiguous-grant', status: 'approved' }); },
    round => { round.records.declarations.uses.push(copy(savedUses(round).find(row => row.id === 'turtle-grant'))); },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').judgeUpdates = [{ kind: 'withdrawal', createdAt: 'synthetic-withdrawal' }]; },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').status = 'rejected'; },
    round => { round.records.decisions.declarationReviews.push({ ...copy(round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias')), id: 'ambiguous-alias' }); },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').abilityRef.sourceUseId = 'unrelated'; },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').abilityRef.animalKey = 'bear'; },
    round => { savedUses(round).find(row => row.id === 'turtle-grant').playerId = 'D'; },
  ];
  for (const [index, change] of changes.entries()) {
    const fixture = turtleArchive(); change(fixture.round); const before = copy(fixture);
    assert.equal(impact(fixture), null, `copied turtle mutation ${index}`);
    assert.deepEqual(fixture, before);
  }
});

test('historical symbiosis turtle: wrong god/subject owner, duplicate identity or trace source → unknown', () => {
  for (const change of [
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').abilityRef.ownerId = 'wrong-god'; },
    round => { round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias').abilityRef.playerId = 'D'; },
    round => { round.records.decisions.declarationReviews.push(copy(round.records.decisions.declarationReviews.find(row => row.id === 'turtle-alias'))); },
    round => { round.skillTrace[0].sourceId = 'D'; },
  ]) {
    const fixture = turtleArchive('symbiosis'); change(fixture.round);
    assert.equal(impact(fixture), null);
  }
});

// t49's pure archive-boundary probe uses a passive hedgehog source. This
// isolates the protection event's round from a postgame weasel declaration.
function windowArchive(origin = 'symbiosis', effectRound = 4) {
  const b = scenario({ id: 't49-window-probe', matchRound: 1, ruleSet: RULE_SET }).players(ids).rankings(ids);
  ['parrot', 'hedgehog', 'turtle', 'cat', 'rabbit', 'fox', 'peacock', 'goshawk'].forEach((key, i) => b.pick(ids[i], key));
  if (origin === 'copy') b.copy('A', 'C', { id: 'copy-turtle', status: 'approved' });
  else b.god(origin === 'god-copy' ? 'parrot' : 'turtle', { bind: 'A', owner: 'saved-god' });
  if (origin === 'god-copy') b.copy('god', 'C', { id: 'copy-turtle', status: 'approved' });
  const input = copy(b.productRoom()), round = { ...stored(input).live, number: 1,
    skillTrace: [{ sourceId: 'B', playerId: 'A', actorType: 'player', delta: 0, attemptedDelta: -1, turtleAdjusted: true,
      ...(effectRound == null ? {} : { effectRound }) }],
    results: ids.map(playerId => ({ playerId, skillScore: 0, trace: [] })),
    ...(origin === 'copy' ? {} : { godResult: { playerId: 'saved-god', boundPlayerId: 'A', borrowedAnimalKey: stored(input).draft.godAnimalKey } }) };
  return { room: buildRoom({ id: input.id, players: stored(input).players }), round };
}
const protection = fixture => attributedEffects(fixture.room, fixture.round, nativeRows(fixture.round), { includeGod: true, strict: true });

for (const origin of ['symbiosis', 'god-copy']) for (const turn of [4, 8, null, 9]) {
  test(`historical turtle S02-IMPACT-1: ${origin} event round ${turn} → ${turn === 9 ? 'known at grant boundary' : 'unknown before/unproven window'}`, () => {
    const fixture = windowArchive(origin, turn), before = copy(fixture), found = protection(fixture);
    if (turn === 9) assert.equal(found?.[1]?.ownerId, 'saved-god'); else assert.equal(found, null);
    assert.deepEqual(fixture, before);
  });
}
for (const target of ['D', 'unknown', 'A']) {
  test(`historical turtle S02-IMPACT-2: copy target ${target} contradicts actual archived turtle choice → unknown`, () => {
    const fixture = windowArchive('copy', 4); savedUses(fixture.round).find(use => use.id === 'copy-turtle').payload.targetId = target;
    const before = copy(fixture); assert.equal(protection(fixture), null); assert.deepEqual(fixture, before);
  });
}

test('historical turtle grant boundary: valid native and pregame copy remain known at early/unrecorded event rounds', () => {
  for (const turn of [4, 8, null, 9]) {
    const fixture = windowArchive('copy', turn), before = copy(fixture);
    assert.equal(protection(fixture)?.[1]?.actorType, 'player'); assert.deepEqual(fixture, before);
  }
  const native = turtleArchive('native');
  assert.equal(impact(native)?.selfPositive, 1);
});

test('historical turtle copy target: missing choice/parrot choice/mismatched copied animal or missing target → unknown', () => {
  for (const change of [
    round => { delete round.records.draft.picks.C; },
    round => { round.records.draft.picks.C = 'parrot'; },
    round => { savedUses(round).find(use => use.id === 'copy-turtle').payload.copiedAnimalKey = 'bear'; },
    round => { delete savedUses(round).find(use => use.id === 'copy-turtle').payload.targetId; },
  ]) {
    const fixture = windowArchive('copy', 4); change(fixture.round); const before = copy(fixture);
    assert.equal(protection(fixture), null); assert.deepEqual(fixture, before);
  }
});

test('historical copied turtle: saved use role must belong to the copy grant, not a forged direct turtle declaration', () => {
  for (const origin of ['copy', 'god-copy']) {
    const fixture = turtleArchive(origin);
    fixture.round.records.decisions.declarationReviews.find(use => use.id === 'turtle-alias').abilityRef.animalKey = 'turtle';
    const before = copy(fixture); assert.equal(protection(fixture), null); assert.deepEqual(fixture, before);
  }
});

test('historical God-copy turtle: actual target/choice/link remains mandatory inside round-nine window', () => {
  for (const target of ['D', 'unknown', 'A']) {
    const fixture = windowArchive('god-copy', 9); savedUses(fixture.round).find(use => use.id === 'copy-turtle').payload.targetId = target;
    const before = copy(fixture); assert.equal(protection(fixture), null); assert.deepEqual(fixture, before);
  }
});

test('historical copied turtle: explicit pregame grant stays known; during/postgame or withdrawn approval cannot prove earlier protection', () => {
  for (const phase of ['pre', 'pregame', 'during', 'post']) {
    const fixture = windowArchive('copy', 4); savedUses(fixture.round).find(use => use.id === 'copy-turtle').submittedPhase = phase;
    const before = copy(fixture), found = protection(fixture);
    if (['pre', 'pregame'].includes(phase)) assert.equal(found?.[1]?.delta, 1); else assert.equal(found, null);
    assert.deepEqual(fixture, before);
  }
  const retired = windowArchive('god-copy', 9); savedUses(retired.round).find(use => use.id === 'copy-turtle').withdrawal = { active: true, at: '2026-11-06T12:01:00.000Z' };
  assert.equal(protection(retired), null); // a wall timestamp alone cannot date its game-round withdrawal
});

test('historical God turtle: delayed binding/grant and malformed event rounds cannot be guessed from saved zero delta', () => {
  for (const change of [
    round => { round.god.effectStartRound = 10; },
    round => { round.god.boundAtGameRound = 10; },
    round => { round.skillTrace[0].effectRound = '9'; },
    round => { round.skillTrace[0].effectRound = 0; },
    round => { round.god.effectStartRound = 1; round.skillTrace[0].effectRound = 4; },
  ]) {
    const fixture = windowArchive('symbiosis', 9); change(fixture.round); const before = copy(fixture);
    assert.equal(protection(fixture), null); assert.deepEqual(fixture, before);
  }
});

// These existing archive cases author physical measurements once through the
// production compiler/resolver, rather than editing an extracted fact cache.
function archiveInputs(round, measurements = []) {
  const repository = createObservationRepository(), transaction = repository.begin();
  const observations = { ...createObservationRecords(), ...round.records.observations,
    scope: copy(scope), sources: [], admissions: [] };
  for (const [index, { kind, key, value }] of measurements.entries()) {
    const id = `impact-physical-${index}`, at = '2026-11-06T12:00:00.000Z';
    const type = kind === 'placement.final' ? 'rank' : 'set_elimination_round';
    const raw = { type, playerId: key.playerId, ...copy(value ?? { gameRound: null }) };
    const state = value === null ? 'unknown' : 'known';
    const proof = { source: 'ingest_auto', authority: 'companion', identity: { recordId: id, entry: 0 }, at, kind, key: copy(key) };
    const document = transaction.stage({ kind: 'direct_companion', payload: { scope: copy(scope), raw,
      observations: [{ kind, key: copy(key), value: copy(value), state, source: 'ingest_auto', refs: [proof],
        ...(value === null ? { partial: {}, reason: 'elimination_time_unproven' } : {}) }],
      history: { id, at, kind: 'companion_observation', type, source: 'companion', raw: copy(raw),
        observations: [{ kind, key: copy(key), value: copy(value ?? {}), state }] } } });
    const input = { kind: 'physical-measurement', origin: { source: document, path: ['payload', 'raw'] },
      authority: 'automatic', sourceState: { activity: 'active', status: 'accepted', withdrawal: 'live', reportedDispute: 'none' },
      coordinates: {}, binding: {}, reference: { identity: { id }, key: { id },
        evidenceRefs: [{ source: document, path: ['payload', 'observations', 0, 'refs', 0] }] }, missing: [],
      data: { factKind: kind, key: copy(key), value: copy(value) } };
    const compiled = transaction.stage(compileSourceInputs({ scope: copy(scope),
      owner: { kind: 'admission', id, document }, originals: [document], inputs: [input] },
    { resolve: source => transaction.resolve(source) }));
    observations.sources.push(document, compiled);
    observations.admissions.push({ id, at, kind: 'companion_observation', type, source: 'companion', document });
  }
  transaction.commit(); round.records.observations = observations;
  Object.defineProperty(round, 'observationInputs', { value: resolveObservationInputs({ id: scope.roomId },
    round, round.number, repository), enumerable: false, configurable: true });
}
function scopedBoundary(boundary, selectedScope) {
  const descriptors = Object.getOwnPropertyDescriptors(boundary);
  descriptors.scope = { ...descriptors.scope, value: selectedScope };
  return Object.create(Object.getPrototypeOf(boundary), descriptors);
}
function selectArchiveScope(round, selectedScope) {
  Object.defineProperty(round, 'observationInputs', { value: scopedBoundary(round.observationInputs, selectedScope),
    enumerable: false, configurable: true });
}
function earlyArchive() {
  const fixture = turtleArchive('native');
  fixture.round.number = 1; fixture.round.records.decisions.declarationReviews = []; fixture.round.records.declarations = createDeclarationRecords(); fixture.round.skillTrace = [];
  fixture.round.records.draft.godAnimalKey = 'cat';
  fixture.round.god = { boundPlayerId: null };
  fixture.round.godResult = { playerId: 'archived-god', borrowedAnimalKey: 'cat', boundPlayerId: null };
  fixture.round.records.facts.eliminationRounds = { B: 10 };
  fixture.round.records.observations = { scope: copy(scope), attempt: { id: scope.attemptId } };
  archiveInputs(fixture.round);
  fixture.round.records.facts.entries = [{ id: 'manual-terminal', kind: 'game.terminal', key: { kind: 'rules' },
    value: { gameRound: 5 }, status: 'accepted', scope: copy(scope), history: [] }];
  return fixture;
}
const godImpact = fixture => accountRoundSkillImpact(fixture.room, fixture.round, fixture.round.godResult, true);

test('historical unbound God: scoped archived manual terminal overrides later scalar → known zero, never changes saved scores', () => {
  const fixture = earlyArchive(), before = copy(fixture);
  assert.equal(godImpact(fixture).selfPositive, 0);
  assert.deepEqual(fixture, before);
  delete fixture.round.records.observations.attempt;
  assert.equal(godImpact(fixture).selfPositive, 0); // scope is itself saved raw evidence of the attempt
});

test('historical unbound God: selected inputs supply archived scope, manual terminal remains authoritative over automatic placement', () => {
  const fixture = earlyArchive(); delete fixture.round.records.observations.attempt;
  stored(fixture.room).records.observations = { scope: { ...scope, attemptId: 'LIVE', gameUuid: 'LIVE' }, attempt: { id: 'LIVE' } };
  stored(fixture.room).facts.entries = copy(fixture.round.records.facts.entries);
  Object.defineProperty(fixture.room, 'observationInputs', { value: scopedBoundary(fixture.round.observationInputs,
    { ...scope, attemptId: 'LIVE', gameUuid: 'LIVE' }), enumerable: false });
  const before = copy(fixture);
  assert.equal(godImpact(fixture).selfPositive, 0);
  assert.deepEqual(fixture, before);
});

test('historical unbound God: only saved physical placement/elimination proves early end; incomplete/conflicting inputs remain unknown', () => {
  for (const state of ['known', 'unknown', 'conflict']) {
    const fixture = earlyArchive();
    delete fixture.round.records.facts.entries; delete fixture.round.records.facts.eliminationRounds.B; delete fixture.round.records.observations.attempt;
    fixture.round.rankings = []; // saved rule projection cannot supply the physical board
    archiveInputs(fixture.round, [
      ...ids.map((playerId, index) => ({ kind: 'placement.final', key: { playerId }, value: { rank: index + 1 } })),
      { kind: 'eliminationRound', key: { playerId: 'B' }, value: state === 'unknown' ? null : { gameRound: 5 } },
      ...(state === 'conflict' ? [{ kind: 'eliminationRound', key: { playerId: 'B' }, value: { gameRound: 6 } }] : []),
    ]);
    const before = copy(fixture), found = godImpact(fixture);
    if (state === 'known') assert.equal(found.selfPositive, 0); else assert.equal(found, null);
    assert.deepEqual(fixture, before);
  }
});

test('historical unbound God: missing/conflicting/stale/incomplete scopes or terminal proof → unknown without live fallback', () => {
  const changes = [
    round => { delete round.records.facts.entries; delete round.records.facts.eliminationRounds.B; },
    round => { round.records.facts.entries.push({ ...copy(round.records.facts.entries[0]), id: 'conflicting-terminal', value: { gameRound: 6 } }); },
    round => { round.records.facts.entries[0].scope.roomRound = 2; },
    round => { round.records.facts.entries[0].scope.attemptId = 'other'; },
    round => { delete round.records.facts.entries[0].scope.attemptId; },
    round => { round.records.facts.entries[0].value.gameRound = 9; },
    round => { selectArchiveScope(round, { ...scope, attemptId: 'different' }); },
    round => { round.records.observations = { ...round.records.observations,
      scope: { ...round.records.observations.scope, gameUuid: 'different' } }; },
    round => { const selected = copy(scope); delete selected.gameUuid; selectArchiveScope(round, selected); },
  ];
  for (const change of changes) {
    const fixture = earlyArchive(); change(fixture.round);
    const liveRound = earlyArchive().round;
    Object.assign(stored(fixture.room).live, liveRound);
    Object.defineProperty(fixture.room, 'observationInputs', { value: liveRound.observationInputs, enumerable: false });
    const before = copy(fixture);
    assert.equal(godImpact(fixture), null);
    assert.deepEqual(fixture, before);
  }
});

test('historical unbound God: selected/source scope fields belong to this game, never copied from a current companion', () => {
  for (const field of scopes) {
    const fixture = earlyArchive();
    selectArchiveScope(fixture.round, { ...scope, [field]: field === 'roomRound' ? 2 : 'different' });
    assert.equal(godImpact(fixture), null);
  }
});
