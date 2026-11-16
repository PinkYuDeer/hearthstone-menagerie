import test from 'node:test';
import assert from 'node:assert/strict';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import courage from '#server/engine/rules/facts/battle-courage.mjs';
import battle from '#server/engine/rules/facts/battle-result.mjs';
import damage from '#server/engine/rules/facts/damage.mjs';
import survival from '#server/engine/rules/facts/survival-killable.mjs';
import tribe from '#server/engine/rules/facts/tribe-count.mjs';
import opponent from '#server/engine/rules/facts/opponent-actual.mjs';
import placement from '#server/engine/rules/facts/placement-final.mjs';
import elimination from '#server/engine/rules/facts/elimination-round.mjs';
import board from '#server/engine/rules/facts/board-recruit-start.mjs';
import upgrade from '#server/engine/rules/facts/tavern-upgrade.mjs';
import minions from '#server/engine/rules/facts/board-minion-count.mjs';
import darkGift from '#server/engine/rules/facts/dark-gift-count.mjs';
import affordability from '#server/engine/rules/facts/tavern-affordability.mjs';
import clock from '#server/engine/rules/facts/game-clock.mjs';
import { factInput, factSource, factRecordRows, factRequestId, factSignatureMaterial } from '#server/engine/rules/shared/fact-records.mjs';
import { sourceRefs } from '#server/engine/rules/adapters/fact-readers/record-refs.mjs';
import { acceptedEarlyEnd, manualEarlyGameEndCandidate } from '#server/engine/rules/adapters/fact-readers/termination.mjs';
import { createHash } from 'node:crypto';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

const scope = { roomId: 'typed-facts', roomRound: 1, attemptId: null, gameUuid: 'game' };
const rawSource = { kind: 'legacy_automatic', ref: 'original' };
const point = path => ({ source: rawSource, path: ['payload', ...path] });
const make = (kind, data, { id = 'source', playerId = 'self', gameRound = 10, state = {}, authority = 'automatic',
  reference = {}, requestId = 'use' } = {}) => ({ kind, data, authority, origin: point([id]),
  sourceState: { activity: 'active', status: 'approved', withdrawal: 'live', reportedDispute: 'none', ...state },
  coordinates: { gameRound }, binding: { playerId, requestId }, missing: [],
  reference: { identity: { reportId: id, requestId }, key: { id, playerId, gameRound, requestId }, evidenceRefs: [], ...reference } });
const battleSource = options => make('battle-report', { metric: 'courage', opponentId: 'opponent',
  selfHealth: 10, opponentHealth: 20, damage: 10 }, options);
function room(inputs, originals = new Map()) {
  return { id: scope.roomId, meta: { gameNumber: 1 }, players: [{ id: 'self', seat: 1 }, { id: 'opponent', seat: 2 }],
    current: { records: { facts: createFactRecords(), decisions: createDecisionRecords(), observations: { scope } } },
    observationInputs: { scope, sourceInputs: inputs, diagnostics: [], resolveSourceValue(pointer) {
      const key = JSON.stringify(pointer);
      if (!originals.has(key)) throw new TypeError('Unclosed source proof');
      return originals.get(key);
    } } };
}
const readCourage = value => courage.read(value, { playerId: 'self', gameRound: 10 });

test('typed data stays the original measurement, not a recreated flat source row', () => {
  const input = battleSource(), value = room([input]), [record] = factRecordRows(value, 'battleClaims');
  assert.equal(factSource(record), input); assert.equal(factInput(record), input.data);
  assert.equal(factInput(record).playerId, undefined); assert.equal(factRequestId(record), 'use');
  assert.deepEqual(readCourage(value).value, { playerId: 'self', opponentId: 'opponent', gameRound: 10,
    selfHealth: 10, opponentHealth: 20, damage: 10 });
});
for (const [name, state, review, expected] of [
  ['current J supersedes only source status', { status: 'rejected' }, 'approved', 'known'],
  ['inactive cannot be revived', { activity: 'inactive' }, 'approved', 'unknown'],
  ['withdrawal survives approved current J', { withdrawal: 'withdrawn' }, 'approved', 'unknown'],
  ['reported dispute survives approved current J', { reportedDispute: 'always' }, 'approved', 'conflict'],
  ['without-status dispute yields to approved current J', { status: null, reportedDispute: 'without-status' }, 'approved', 'known'],
  ['without-status dispute with no status stays disputed', { status: null, reportedDispute: 'without-status' }, null, 'conflict'],
  ['pending is unavailable', { status: 'pending' }, null, 'unknown'],
  ['suspended is disputed', { status: 'suspended' }, null, 'conflict'],
]) test(name, () => {
  const value = room([battleSource({ state })]);
  if (review) value.current.records.decisions.reportReviews.battleClaims.push({ id: 'source', status: review });
  assert.equal(readCourage(value).state, expected);
});

test('F remains human and its current input coordinates win without source authority guessing', () => {
  const input = battleSource({ id: 'auto' }), value = room([input]);
  value.current.records.facts.battleClaims.push({ id: 'human', playerId: 'self', skillRequestId: 'manual-use',
    gameRound: 10, ...input.data, damage: 5 });
  value.current.records.decisions.reportReviews.battleClaims.push({ id: 'human', status: 'approved' });
  const result = readCourage(value);
  assert.equal(result.source, 'human'); assert.equal(result.value.damage, 5);
  assert.deepEqual(result.refs.map(ref => ref.identity), [{ reportId: 'human', requestId: 'manual-use' }]);
});

test('proof refs use canonical identity/key and exact original objects, with no ledger walk', () => {
  const proof = { sourceId: 'exact', reportId: 'original-id', opaque: ['do not relabel'] }, pointer = point(['proof']),
    input = battleSource({ reference: { identity: { reportId: 'original-id' }, key: { id: 'source', metric: 'courage' },
      evidenceRefs: [pointer, pointer] } }), value = room([input], new Map([[JSON.stringify(pointer), proof]]));
  const result = readCourage(value);
  assert.deepEqual(result.refs, [{ identity: { reportId: 'original-id' }, key: { id: 'source', metric: 'courage' },
    source: 'battleReports', evidenceRefs: [proof] }]);
  assert.throws(() => readCourage(room([input])), /Unclosed source proof/);
});

test('null or mismatched source namespace cannot fall back to legacy automatic arrays', () => {
  const value = room(null); value.observationInputs.automatic = { battleReports: [{ id: 'legacy', ...battleSource().data }] };
  assert.equal(readCourage(value).state, 'unknown');
  value.observationInputs.sourceInputs = [battleSource()]; value.observationInputs.scope = { ...scope, gameUuid: 'other' };
  assert.equal(readCourage(value).state, 'unknown');
});

test('battle and tribe physical facts keep typed player/round coordinates across report uses', () => {
  const value = room([make('battle-report', { opponentId: 'opponent', outcome: 'win', tribes: ['野兽'], selfCount: 2, opponentCount: 3 })]);
  assert.deepEqual(battle.read(value, { playerId: 'self', gameRound: 10 }).value,
    { id: '["self","opponent",10]', playerId: 'self', opponentId: 'opponent', gameRound: 10, outcome: 'win' });
  assert.equal(tribe.read(value, { playerId: 'self', gameRound: 10, tribes: ['野兽'] }).value.selfCount, 2);
});

test('damage report entries retain original business identity and reader loss default', () => {
  const entry = { gameRound: 10, killerId: 'opponent', damage: 6, occurrence: 1,
    reference: { identity: { reportId: 'damage', entry: { gameRound: 10, killerId: 'opponent', damage: 6, outcome: null } },
      key: { reportId: 'damage', entryIdentity: { gameRound: 10, killerId: 'opponent', damage: 6, outcome: null } } } };
  const result = damage.read(room([make('damage-report', { entries: [entry] })]), { playerId: 'self', gameRound: 10, occurrence: 1 });
  assert.equal(result.state, 'known'); assert.equal(result.value.outcome, 'loss');
  assert.deepEqual(result.refs[0].identity, entry.reference.identity);
  entry.outcome = 'loss'; // Admission retains the reader's old default, but never rewrites the original identity.
  const located = damage.read(room([make('damage-report', { entries: [entry] })]),
    { entryIdentity: entry.reference.identity.entry, playerId: 'self', gameRound: 10 });
  assert.equal(located.state, 'known');
});

test('combat damage is a domain projection, not reconstructed source input', () => {
  const input = make('combat-event', { killerId: 'opponent', victimId: 'self', damage: 6, lethal: false, outcome: 'tie' },
    { reference: { identity: { eventId: 'source', requestId: 'use' }, key: { id: 'source', gameRound: 10, victimId: 'self' }, evidenceRefs: [] } });
  const result = damage.read(room([input]), { playerId: 'self', gameRound: 10 });
  assert.equal(result.value.outcome, 'tie');
  assert.deepEqual(result.refs[0].key, { id: 'source', eventId: 'source', entry: 0, playerId: 'self',
    killerId: 'opponent', gameRound: 10, requestId: 'use' });
});

test('survival uses saved binding and cannot infer missing player from a declaration', () => {
  const source = make('battle-report', { metric: 'survival', opponentId: 'opponent', survived: true, killable: true });
  assert.equal(survival.read(room([source]), { playerId: 'self', gameRound: 10 }).state, 'known');
  delete source.binding.playerId;
  assert.equal(survival.read(room([source]), { playerId: 'self', gameRound: 10 }).state, 'unknown');
});

test('opening observation reads its admitted conclusion without active/report tag heuristics', () => {
  const source = make('opening-observation', { opponentId: 'opponent' }, { state: { activity: 'inactive' } });
  assert.deepEqual(opponent.read(room([source]), { playerId: 'self', gameRound: 10 }).value,
    { playerId: 'self', gameRound: 10, opponentId: 'opponent' });
});

const accepted = (factKind, value, options = {}) => make('accepted-physical', { factKind, value, scope },
  { state: { status: 'accepted' }, reference: { identity: {}, key: {}, evidenceRefs: [],
    commitment: { eventId: 'event', sealId: 'seal', cursor: 1, roomRev: 0, contextRevision: 0 } }, ...options });
test('physical positions/deaths stay facts while explicit F clears shadow automatic values', () => {
  const value = room([make('physical-positions', { placements: ['self', 'opponent'] }),
    make('physical-deaths', { eliminationRounds: { opponent: 9 } })]);
  assert.equal(placement.read(value, { playerId: 'self' }).value, 1);
  assert.equal(elimination.read(value, { playerId: 'opponent' }).value, 9);
  value.current.records.facts.settlementOwnership = { scope, slots: { 1: { authority: 'human', value: null } },
    placements: { self: { authority: 'human', value: null } }, eliminations: { opponent: { authority: 'human', value: null } } };
  assert.equal(placement.read(value, { playerId: 'self' }).state, 'unknown');
  assert.equal(elimination.read(value, { playerId: 'opponent' }).state, 'unknown');
});

test('accepted board preserves inner qualification leaves and conflicting dead marker', () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: `p${index}`, place: index + 1, health: 10 })),
    value = room([accepted('board.recruitStart', { gameRound: 10, phase: 'recruit', boundary: 'round_start', players })]);
  value.players = players.map((player, index) => ({ id: player.playerId, seat: index + 1 }));
  assert.equal(board.read(value, { gameRound: 10 }).state, 'known');
  players[0].dead = true; assert.equal(board.read(value, { gameRound: 10 }).state, 'conflict');
  value.observationInputs.sourceInputs[0].data.value.gameRound = '10';
  assert.equal(board.read(value, { gameRound: 10 }).state, 'unknown');
});

test('execution assessments keep separate scope/state and runtime upgrade/minion/darkgift calculations', () => {
  const source = make('execution-assessment', { scopeClaim: { kind: 'coordinates', value: scope }, requirement: 'upgrade_tavern',
    terminationStatus: 'approved', details: { fromTier: 2, toTier: 3, windowClosed: true } }), value = room([source]);
  assert.equal(upgrade.read(value, { playerId: 'self', gameRound: 10 }).value.upgraded, true);
  source.data.scopeClaim.value = { ...scope, gameUuid: 'other' };
  assert.equal(upgrade.read(value, { playerId: 'self', gameRound: 10 }).state, 'unknown');
  source.data.scopeClaim = { kind: 'unscoped' }; source.data.requirement = 'maximum_six_minions';
  source.data.details = { windowClosed: true, boardComplete: true, observedCount: 4 };
  assert.equal(minions.read(value, { playerId: 'self', gameRound: 10 }).value.count, 4);
  source.data.requirement = 'maximum_two_dark_gifts';
  source.data.details = { effectFromRound: 10, observedThroughRound: 10, windowClosed: true, used: 2 };
  assert.equal(darkGift.read(value, { playerId: 'self', gameRound: 10 }).value.used, 2);
});

test('affordability recomputes raw resources rather than trusting a saved result', () => {
  const source = make('upgrade-assessment', { scopeClaim: { kind: 'unscoped' }, upgradeCost: 8, availableCoins: 2,
    boardMinionCount: 1, handMinionCount: 1, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1,
    evidenceFactIds: ['resources'], trigger: 'round_start', quality: 'observed_complete' });
  const result = affordability.read(room([source]), { playerId: 'self', gameRound: 10 });
  assert.deepEqual(result.value, { playerId: 'self', gameRound: 10, canUpgrade: false, shortfall: 2, exceptionAccepted: true });
});

test('clock requires independent exact context/binding/revision measurements', () => {
  const context = make('context', { version: 2, roomRound: 1, gameUuid: 'game' }),
    input = make('clock', { clock: { gameRound: 12, phase: 'complete', evidenceFactId: 'end' },
      binding: { roomRound: 1, gameUuid: 'game' }, revision: 1 }), value = room([context, input]);
  assert.deepEqual(clock.read(value).value, { gameRound: 12, phase: 'complete', evidenceFactId: 'end' });
  input.data.binding.gameUuid = 'other'; assert.equal(clock.read(value).state, 'unknown');
});

test('F same-id source proof attaches without replacing F identity or query key', () => {
  const input = battleSource(), value = room([input]);
  value.current.records.facts.battleClaims.push({ id: 'source', playerId: 'self', gameRound: 10,
    skillRequestId: 'F-use', ...input.data });
  const record = factRecordRows(value, 'battleClaims')[0];
  assert.deepEqual(sourceRefs(value, record, 'battleReports')[0].identity, { reportId: 'source', requestId: 'F-use' });
});

function earlyRoom(inputs, originals) {
  const value = room(inputs, originals), ids = Array.from({ length: 8 }, (_, index) => `p${index}`);
  value.meta.phase = 'postgame'; value.players = ids.map((id, index) => ({ id, seat: index + 1 }));
  value.current.records.draft = { rulesVersion: 2, godAnimalKey: 'turtle' };
  value.current.records.facts.physicalPlacements = ids;
  value.current.records.facts.eliminationRounds = Object.fromEntries(ids.slice(1).map(id => [id, 7]));
  value.current.records.facts.settlementOwnership = { scope,
    placements: Object.fromEntries(ids.map((id, index) => [id, { authority: 'human', value: index + 1 }])),
    slots: Object.fromEntries(ids.map((id, index) => [index + 1, { authority: 'human', value: id }])),
    eliminations: Object.fromEntries(ids.slice(1).map(id => [id, { authority: 'human', value: 7 }])) };
  return value;
}

test('termination witness retains other requirements and its original status independent of assessment withdrawal', () => {
  const original = { id: 'witness', gameRound: 8, requirement: 'other', source: 'companion', status: 'approved' },
    witness = make('execution-assessment', { scopeClaim: { kind: 'unusable' }, terminationStatus: 'approved',
      requirement: { kind: 'other' } }, { gameRound: 8, state: { withdrawal: 'withdrawn' } }),
    originals = new Map([[JSON.stringify(witness.origin), original]]), value = earlyRoom([witness], originals);
  assert.equal(manualEarlyGameEndCandidate(value), null);
  witness.data.terminationStatus = 'withdrawn';
  assert.equal(manualEarlyGameEndCandidate(value).gameRound, 7);
});

test('early-end digest uses exact original witness material rather than typed source envelopes', () => {
  const original = { id: 'witness', gameRound: 7, requirement: 'other', source: 'companion', status: 'approved',
    evidenceRefs: [{ original: 'do not relabel' }] },
    witness = make('execution-assessment', { scopeClaim: { kind: 'unusable' }, terminationStatus: 'approved',
      requirement: { kind: 'other' } }, { gameRound: 7 }),
    originals = new Map([[JSON.stringify(witness.origin), original]]), value = earlyRoom([witness], originals),
    facts = value.current.records.facts;
  const expected = createHash('sha256').update(canonicalText({ scope, rulesVersion: 2,
    roster: value.players.map(player => player.id), rankings: facts.physicalPlacements, deaths: facts.eliminationRounds,
    ownership: { placements: facts.settlementOwnership.placements, slots: facts.settlementOwnership.slots,
      eliminations: facts.settlementOwnership.eliminations }, generation: 0, knownRound: 0,
    borrowedAnimalKey: 'turtle', godDeclarations: [], records: [original] })).digest('hex');
  assert.deepEqual(manualEarlyGameEndCandidate(value), { gameRound: 7, evidenceDigest: expected });
});

test('accepted early-end requires container scope independently from proof scope and original board coordinates', () => {
  const ids = Array.from({ length: 8 }, (_, index) => `p${index}`),
    attestation = make('settlement-attestation', { container: 'object', scopeClaim: { kind: 'coordinates', value: scope },
      scope, snapshotRef: { digest: 'a'.repeat(64) }, verifiedOutcomes: ids.map((playerId, index) => ({ playerId,
        rank: index + 1, ...(index ? { eliminationRound: 7 } : {}), evidenceRefs: [point(['verified', index])] })) }),
    inputs = [make('physical-positions', { placements: ids }), attestation,
      ...ids.flatMap((playerId, index) => [accepted('placement.final', index + 1, { playerId }),
        ...(index ? [accepted('eliminationRound', 7, { playerId })] : [])])], value = room(inputs);
  value.players = ids.map((id, index) => ({ id, seat: index + 1 }));
  assert.equal(acceptedEarlyEnd(value).state, 'known');
  attestation.data.scopeClaim = { kind: 'unscoped' }; assert.equal(acceptedEarlyEnd(value).state, 'unknown');
  attestation.data.scopeClaim = { kind: 'coordinates', value: scope };
  inputs.push(accepted('board.recruitStart', null, { gameRound: 8 }));
  assert.equal(acceptedEarlyEnd(value).state, 'unknown');
});

test('hash-only F patches restore exact original presence/value but never stale or unrestricted paths', () => {
  const value = room([]), facts = value.current.records.facts,
    patch = (path, original, normalized) => ({ path, original, normalized });
  facts.battleClaims.push({ id: 'claim', gameRound: 7, skillRequestId: 'use' });
  facts.signatureOriginals = [
    patch(['battleClaims', 0, 'gameRound'], { present: true, value: '7' }, { present: true, value: 7 }),
    patch(['battleClaims', 0, 'requestId'], { present: true, value: 'use' }, { present: false }),
    patch(['battleClaims', 0, 'skillRequestId'], { present: false }, { present: true, value: 'use' }),
    patch(['battleClaims', 0, 'id'], { present: true, value: 'forbidden' }, { present: true, value: 'claim' }),
  ];
  const material = factSignatureMaterial(value);
  assert.deepEqual(material.battleClaims, [{ id: 'claim', gameRound: '7', requestId: 'use' }]);
  assert.equal(Object.hasOwn(material, 'signatureOriginals'), false);
  material.battleClaims[0].gameRound = '3'; assert.equal(facts.battleClaims[0].gameRound, 7);
  facts.battleClaims[0].gameRound = 8;
  assert.equal(factSignatureMaterial(value).battleClaims[0].gameRound, 8);
});

test('manual early-end keeps prior F numeric/FK hash domain through the single proof-only helper', () => {
  const value = earlyRoom([]), facts = value.current.records.facts,
    patch = (path, original, normalized) => ({ path, original: { present: true, value: original },
      normalized: { present: true, value: normalized } });
  facts.battleClaims.push({ id: 'claim', gameRound: 7, skillRequestId: 'use' });
  facts.signatureOriginals = [patch(['battleClaims', 0, 'gameRound'], '7', 7),
    patch(['eliminationRounds', 'p1'], '7', 7), patch(['settlementOwnership', 'eliminations', 'p1', 'value'], '7', 7)];
  value.current.records.decisions.reportReviews.battleClaims.push({ id: 'claim', status: 'approved',
    sourceEligibility: 'ineligible', ingestCombat: { original: 'preserved audit only' } });
  const signature = factSignatureMaterial(value), expected = createHash('sha256').update(canonicalText({ scope,
    rulesVersion: 2, roster: value.players.map(player => player.id), rankings: signature.physicalPlacements,
    deaths: signature.eliminationRounds, ownership: { placements: signature.settlementOwnership.placements,
      slots: signature.settlementOwnership.slots, eliminations: signature.settlementOwnership.eliminations },
    generation: 0, knownRound: 0, borrowedAnimalKey: 'turtle', godDeclarations: [],
    records: [{ ...signature.battleClaims[0], id: 'claim', status: 'approved',
      ingestCombat: { original: 'preserved audit only' } }] })).digest('hex');
  assert.equal(manualEarlyGameEndCandidate(value).evidenceDigest, expected);
  assert.equal(typeof facts.eliminationRounds.p1, 'number');
});

test('animal-owned signature path restores the exact original leaf without rewriting stored inputs or stale measurements', () => {
  const value = room([]), facts = value.current.records.facts;
  facts.abilityInputs.push({ id: 'announcement', animalKey: 'koala', registrationId: 'released',
    payload: { observedRound: 4 }, basis: { observedRound: 4 } });
  facts.signatureOriginals = [{ path: ['abilityInputs', 0, 'payload', 'observedRound'],
    original: { present: true, value: '4' }, normalized: { present: true, value: 4 } }];
  const bytes = JSON.stringify(facts), expected = structuredClone(facts);
  delete expected.signatureOriginals; expected.abilityInputs[0].payload.observedRound = '4';
  assert.equal(JSON.stringify(factSignatureMaterial(value)), JSON.stringify(expected));
  assert.equal(JSON.stringify(facts), bytes);
  facts.abilityInputs[0].payload.observedRound = 5;
  assert.equal(factSignatureMaterial(value).abilityInputs[0].payload.observedRound, 5);
  delete facts.abilityInputs[0].payload.observedRound;
  assert.equal(Object.hasOwn(factSignatureMaterial(value).abilityInputs[0].payload, 'observedRound'), false);
});
