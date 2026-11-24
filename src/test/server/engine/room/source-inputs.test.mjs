import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import ts from 'typescript';
import { contentHash } from '#server/protocol/documents.mjs';
import { compileSourceInputs, finalizeSourceInputs, assertSourceInputsClosure } from '#server/engine/room/records/source-inputs.mjs';
import { assertSourceInputsDocument, isSourceInputsDocument } from '#server/engine/room/records/source-input-validation.mjs';
import recruitBoardFact from '#server/engine/rules/facts/board-recruit-start.mjs';
import { gameNameEvidence } from '#server/tournament/room-game-names.mjs';
import { buildRoom } from '#test/server/support/room-builder.mjs';

const scope = { roomId: 'source-room', roomRound: 2, attemptId: 'original-attempt', gameUuid: 'original-game' };
const raw = { kind: 'legacy_automatic', payload: { scope, field: 'combatReports', value: [{ id: 'original',
  evidenceRefs: [{ authority: 'ingest_auto', source: 'original-source', digest: 'signed-digest', signature: 'original-signature' }] }] } };
const ref = { kind: raw.kind, documentHash: contentHash(raw) };
const pointer = (source = ref, entry = ['payload', 'value', 0]) => ({ source, path: entry });
const sourceState = { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' };
const row = (kind = 'combat-claim', data = {}) => ({ kind, origin: pointer(), authority: 'automatic',
  sourceState: { ...sourceState }, coordinates: {}, binding: {}, reference: { identity: {}, key: {},
    evidenceRefs: [pointer(ref, ['payload', 'value', 0, 'evidenceRefs', 0])] }, missing: [], data });
const draft = (inputs = [row()], originals = [ref]) => ({ scope: structuredClone(scope), owner: { kind: 'conversion' }, originals,
  legacySources: originals.filter(source => ['legacy_automatic', 'legacy_unique_formal'].includes(source.kind)), inputs });
const resolver = (documents = [raw]) => ({ resolve: reference => documents.find(document => contentHash(document) === reference.documentHash) ?? null });
const refuses = (value, options = resolver(), message = /invalid_source_inputs:/) => {
  const before = structuredClone(value);
  assert.throws(() => finalizeSourceInputs(value, options), message);
  assert.deepEqual(value, before);
};
const snapshot = () => ({ version: 1, ...scope, contextRevision: 7, rosterDigest: 'a'.repeat(64), sourceWatermarks: { original: 9 },
  missing: [], conflicts: [], digest: 'b'.repeat(64), sources: [] });

test('all seventeen finite input families finalize without inventing missing measurement leaves', () => {
  const variants = [row('combat-event'), row('combat-claim'), row('battle-report'), row('damage-report'), row('coin-cap'),
    row('opening-observation'), row('physical-positions'), row('physical-deaths'), row('source-ownership', { category: 'slots' }),
    row('accepted-physical', { factKind: 'placement.final' }), row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'unscoped' } }),
    row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: null }), row('upgrade-assessment', { scopeClaim: { kind: 'unscoped' } }),
    row('early-end'), row('clock'), row('context')];
  const sourceSnapshot = { kind: 'sealed_snapshot', payload: snapshot() }, snapshotRef = { kind: 'sealed_snapshot', documentHash: contentHash(sourceSnapshot) };
  variants.push({ ...row('snapshot', sourceSnapshot.payload), origin: pointer(snapshotRef, ['payload']) });
  const original = draft(variants, [ref, snapshotRef]), before = structuredClone(original), sourceBefore = structuredClone([raw, sourceSnapshot]);
  const result = compileSourceInputs(original, resolver([raw, sourceSnapshot]));
  assert.equal(result.kind, 'source_inputs'); assert.equal(result.payload.version, 1);
  assert.deepEqual(result.payload.inputs, variants); assert.deepEqual(original, before); assert.deepEqual([raw, sourceSnapshot], sourceBefore);
  assert.notEqual(result.payload.inputs[0], original.inputs[0]); assert.ok(Object.isFrozen(result.payload.inputs[0].data));
  assertSourceInputsDocument(result); assertSourceInputsClosure(result, resolver([raw, sourceSnapshot]));
  assert.deepEqual(finalizeSourceInputs(original, resolver([raw, sourceSnapshot])), result);
  for (const [index, variant] of variants.entries()) assert.deepEqual(result.payload.inputs[index].data, variant.data);
  assert.equal(Object.hasOwn(result.payload.inputs[1].data, 'damage'), false);
  assert.equal(Object.hasOwn(result.payload.inputs[1].data, 'lethal'), false);
  assert.equal(Object.hasOwn(result.payload.inputs[3].data, 'entries'), false);
});

test('source metadata retains four independent axes, dispute modes and source-only activity', () => {
  const inputs = [];
  for (const reportedDispute of ['none', 'always', 'without-status']) for (const status of [null, 'approved', 'conflict', 'suspended', 'superseded', 'revoked', 'neutral']) {
    inputs.push({ ...row(), sourceState: { activity: 'inactive', status, withdrawal: 'live', reportedDispute } });
  }
  const result = finalizeSourceInputs(draft(inputs), resolver());
  assert.deepEqual(result.payload.inputs, inputs);
  assert.equal(Object.hasOwn(result.payload, 'facts'), false);
  for (const invalid of [true, 'conflict', 'sticky']) refuses(draft([{ ...row(), sourceState: { ...sourceState, reportedDispute: invalid } }]));
  refuses(draft([{ ...row(), sourceState: { ...sourceState, withdrawal: true } }]));
});

test('finite partial measurements preserve null, zeros, distinct targets and per-entry original reference', () => {
  const entryIdentity = { killerId: null, gameRound: null, damage: null, outcome: null };
  const damage = row('damage-report', { noTrigger: false, entries: [{ targetId: 'original-target', killerId: 'original-killer',
    gameRound: null, damage: null, outcome: 'loss', occurrence: 0, reference: { identity: { entry: entryIdentity }, key: { entryIdentity } } }] });
  const inputs = [damage, row('combat-claim', { damage: 0, lethal: false }), row('damage-report', { entries: [] }),
    row('clock', { clock: null, binding: null, revision: null }), row('context', { enabled: false, gameUuid: null }),
    row('physical-positions', { placements: [null, 'A'] }), row('physical-deaths', { eliminationRounds: { A: null, B: 0 } })];
  const result = finalizeSourceInputs(draft(inputs), resolver()); assert.deepEqual(result.payload.inputs, inputs);
  assert.equal(result.payload.inputs[0].data.entries[0].reference.identity.entry.outcome, null);
  assert.equal(result.payload.inputs[0].data.entries[0].outcome, 'loss');
  const missingEntryReference = structuredClone(damage); delete missingEntryReference.data.entries[0].reference;
  refuses(draft([missingEntryReference]));
  for (const kind of ['combat-claim', 'battle-report']) refuses(draft([{ ...row(kind), coordinates: { gameRound: '2' } }]));
  refuses(draft([row('physical-deaths', { eliminationRounds: { A: '2' } })]));
  refuses(draft([row('source-ownership', { category: 'eliminations', value: '2' })]));
  refuses(draft([row('clock', { binding: { roomRound: 2, gameUuid: null } })]));
});

test('coin replay source markers preserve own booleans and evidence without inventing a modern seed', () => {
  const inputs = [row('coin-cap'), row('coin-cap', { replaySeed: false }),
    row('coin-cap', { coinCap: 25, revision: 0, replaySeed: true, evidenceDigest: 'original-digest' }),
    row('coin-cap', { evidenceDigest: '' })];
  const before = structuredClone(inputs), result = finalizeSourceInputs(draft(inputs), resolver());
  assert.deepEqual(result.payload.inputs, before); assert.deepEqual(inputs, before);
  assert.equal(Object.hasOwn(result.payload.inputs[0].data, 'replaySeed'), false);
  for (const replaySeed of [null, 0, 1, '', 'ingest_auto', {}]) refuses(draft([row('coin-cap', { replaySeed })]));
  for (const evidenceDigest of [null, 0, true, [], {}]) refuses(draft([row('coin-cap', { evidenceDigest })]));
  for (const kind of ['combat-claim', 'damage-report', 'context']) {
    refuses(draft([row(kind, { replaySeed: true })])); refuses(draft([row(kind, { evidenceDigest: 'not-this-family' })]));
  }
});

test('accepted physical inputs and inner proof scopes remain separate from the outer envelope', () => {
  const foreign = { ...scope, gameUuid: 'other-original-game' };
  const inputs = [row('accepted-physical', { factKind: 'placement.final', value: null }),
    row('accepted-physical', { factKind: 'eliminationRound', scope: null, value: 4 }),
    row('accepted-physical', { factKind: 'board.recruitStart', scope: foreign, value: { players: [{ playerId: 'A', place: 1, health: 9 }] } }),
    row('source-ownership', { category: 'eliminations', scope: foreign, sourceAuthority: 'other', value: 3 }),
    row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'unscoped' }, snapshotRef: null })];
  const result = finalizeSourceInputs(draft(inputs), resolver()); assert.deepEqual(result.payload.inputs, inputs);
  assert.equal(Object.hasOwn(result.payload.inputs[0].data, 'scope'), false);
  assert.equal(result.payload.inputs[1].data.scope, null);
  refuses(draft([row('accepted-physical', { factKind: 'placement.final', value: 1, authority: 'unknown' })]));
  refuses(draft([{ ...row('accepted-physical', { factKind: 'placement.final' }), authority: 'ingest_auto' }]));
});

test('assessment scope claims preserve original unscoped, exact coordinates and unusable shapes without adopting an inner UUID', () => {
  for (const kind of ['execution-assessment', 'upgrade-assessment']) {
    const claims = [{ kind: 'unscoped' }, { kind: 'coordinates', value: scope },
      { kind: 'coordinates', value: { ...scope, gameUuid: null } }, { kind: 'unusable' }];
    const inputs = claims.map(scopeClaim => row(kind, { scopeClaim, ...(kind === 'execution-assessment' ? { terminationStatus: null } : {}) }));
    const result = finalizeSourceInputs(draft(inputs), resolver());
    assert.deepEqual(result.payload.inputs.map(input => input.data.scopeClaim), claims);
    assert.equal(result.payload.inputs[2].data.scopeClaim.value.gameUuid, null);
    refuses(draft([row(kind)]));
    for (const scopeClaim of [{ kind: 'coordinates', value: {} }, { kind: 'unusable', value: {} }, { kind: 'unscoped', value: scope }])
      refuses(draft([row(kind, { scopeClaim })]));
  }
});

test('accepted board source leaves keep the actual fact reader distinctions, including non-scalar unusable input', () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: String(index), place: index + 1, health: 30 - index }));
  const valid = { gameRound: 2, phase: 'recruit', boundary: 'round_start', players };
  const variants = [valid, { ...valid, phase: 'combat' }, { ...valid, gameRound: 3 },
    { ...valid, players: players.map((player, index) => index === 0 ? { ...player, dead: true } : player) },
    { ...valid, phase: { kind: 'unusable' } },
    { ...valid, players: players.map((player, index) => index === 0 ? { ...player, dead: { kind: 'unusable' } } : player) }];
  const read = value => {
    const accepted = { ...row('accepted-physical', { factKind: 'board.recruitStart', scope, value }), authority: 'human',
      coordinates: { gameRound: 2 }, sourceState: { ...sourceState, status: 'accepted' },
      reference: { identity: {}, key: {}, evidenceRefs: [], commitment: { eventId: 'real-event', sealId: 'real-seal',
        cursor: 1, roomRev: 0, contextRevision: 0 } } };
    return recruitBoardFact.read(buildRoom({ id: scope.roomId, game: scope.roomRound, players: players.map(({ playerId }) => playerId),
      observations: { scope }, extra: { observationInputs: { scope, diagnostics: [], sourceInputs: [accepted] } } }), { gameRound: 2 }).state;
  };
  const expected = ['known', 'unknown', 'unknown', 'conflict', 'unknown', 'conflict'];
  assert.deepEqual(variants.map(read), expected);
  const inputs = variants.map(value => row('accepted-physical', { factKind: 'board.recruitStart', scope, value }));
  const result = finalizeSourceInputs(draft(inputs), resolver());
  assert.deepEqual(result.payload.inputs.map(input => read(input.data.value)), expected);
  assert.deepEqual(result.payload.inputs.map(input => input.data.value), variants);
  for (const leaf of ['gameRound', 'phase', 'boundary']) {
    const value = { ...valid }; delete value[leaf];
    const saved = finalizeSourceInputs(draft([row('accepted-physical', { factKind: 'board.recruitStart', value })]), resolver()).payload.inputs[0].data.value;
    assert.equal(Object.hasOwn(saved, leaf), false); assert.equal(read(saved), 'unknown');
  }
  for (const dead of [null, 1, 'true']) {
    const value = { ...valid, players: players.map((player, index) => index === 0 ? { ...player, dead } : player) };
    const saved = finalizeSourceInputs(draft([row('accepted-physical', { factKind: 'board.recruitStart', value })]), resolver()).payload.inputs[0].data.value;
    assert.equal(read(saved), 'conflict'); assert.equal(saved.players[0].dead, dead);
  }
});

test('combat event outcome and pending report version preserve own values without manufacturing defaults', () => {
  const inputs = [row('combat-event'), ...['win', 'loss', 'tie', null].map(outcome => row('combat-event', { outcome }))];
  for (const kind of ['combat-claim', 'battle-report', 'damage-report']) for (const version of [0, 3])
    inputs.push({ ...row(kind), reference: { ...row(kind).reference, version } });
  const value = draft(inputs), before = structuredClone(value), proof = structuredClone(raw);
  const saved = finalizeSourceInputs(value, resolver());
  assert.deepEqual(saved.payload.inputs, inputs); assert.deepEqual(value, before); assert.deepEqual(raw, proof);
  assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'outcome'), false);
  assert.equal(Object.hasOwn(saved.payload.inputs[0].reference, 'version'), false);
  assert.equal(saved.payload.inputs[5].reference.version, 0);
  for (const outcome of ['draw', false, 0, {}, []]) refuses(draft([row('combat-event', { outcome })]));
  refuses(draft([row('combat-claim', { outcome: 'loss' })]));
  for (const version of [-1, 1.5, '3', null, Number.MAX_SAFE_INTEGER + 1])
    refuses(draft([{ ...row(), reference: { ...row().reference, version } }]));
});

test('archive trigger proof retains finite original truthiness, strict leaves and iterable values without a ready cache', () => {
  const evidence = [{ manual: false }, { manual: true }, { manual: false, trigger: null, marker: null },
    ...['', 'B10', [], ['B'], [null, false, 0, 'B1', 1.5]].map(alivePlayerIds => ({ manual: false, trigger: { alivePlayerIds } })),
    { manual: false, trigger: { kind: 'unusable' } }, { manual: false, marker: {} },
    { manual: false, marker: { state: 'active', authority: 'human' } },
    { manual: false, marker: { state: null, authority: false, scopeKey: 0 } },
    { manual: false, marker: { state: { kind: 'unusable' }, authority: { kind: 'unusable' }, scopeKey: { kind: 'unusable' } } },
    { manual: false, marker: { kind: 'unusable' } }, { manual: false, combatMarker: {} },
    { manual: false, combatMarker: { authority: 'human' } }, { manual: false, combatMarker: { authority: null } },
    { manual: false, combatMarker: { authority: { kind: 'unusable' } } }];
  const original = { kind: 'legacy_automatic', payload: { scope, field: 'combatEvents', value: [{ id: 'original-trigger',
    ingestPufferfishManualTrigger: {}, ingestPufferfishTrigger: { alivePlayerIds: 'B10' }, ingestPufferfish: { state: ['active'] },
    ingestCombat: {}, evidenceRefs: [{ signature: 'original-trigger-signature', authority: 'ingest_auto', source: 'original-proof' }] }] } };
  const source = { kind: original.kind, documentHash: contentHash(original) }, options = resolver([original]);
  const inputs = [row('combat-event'), ...evidence.map(triggerEvidence => row('combat-event', { triggerEvidence }))].map(input => ({ ...input,
    origin: pointer(source), reference: { identity: {}, key: {}, evidenceRefs: [pointer(source, ['payload', 'value', 0, 'evidenceRefs', 0])] } }));
  const value = draft(inputs, [source]), before = structuredClone(value), rawBefore = structuredClone(original);
  const saved = finalizeSourceInputs(value, options);
  assert.deepEqual(saved.payload.inputs, inputs); assert.deepEqual(value, before); assert.deepEqual(original, rawBefore);
  assert.equal(contentHash(original), source.documentHash); assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'triggerEvidence'), false);
  assert.deepEqual(saved.payload.inputs.slice(1).map(input => input.data.triggerEvidence), evidence);
  assert.equal(Object.hasOwn(saved.payload.inputs[1].data.triggerEvidence, 'combatMarker'), false);
  assert.deepEqual(saved.payload.inputs[15].data.triggerEvidence.combatMarker, {});
  const stringAlive = saved.payload.inputs[5].data.triggerEvidence.trigger.alivePlayerIds;
  assert.equal(stringAlive, 'B10'); assert.equal(stringAlive.includes('B1'), true); assert.equal([...stringAlive].includes('B1'), false);
  assert.equal(saved.payload.inputs[4].data.triggerEvidence.trigger.alivePlayerIds, '');
  assert.deepEqual(saved.payload.inputs[9].data.triggerEvidence.trigger, { kind: 'unusable' });
  for (const triggerEvidence of [{}, { manual: 1 }, { manual: null }, { manual: false, trigger: {} },
    { manual: false, trigger: { alivePlayerIds: null } }, { manual: false, trigger: { alivePlayerIds: [null, {}] } },
    { manual: false, trigger: { alivePlayerIds: [['B']] } }, { manual: false, trigger: { kind: 'unusable', alivePlayerIds: [] } },
    { manual: false, marker: [] }, { manual: false, marker: { state: ['active'] } }, { manual: false, marker: { arbitrary: true } },
    { manual: false, marker: { kind: 'unusable', state: 'active' } }, { manual: false, combatMarker: null },
    { manual: false, combatMarker: { state: 'active' } }, { manual: false, eligible: true }, { manual: false, finalRound: 8 }])
    refuses(draft([row('combat-event', { triggerEvidence })]), resolver(), /shape/);
  refuses(draft([row('combat-claim', { triggerEvidence: { manual: false } })]), resolver(), /shape/);
  refuses(draft([row('combat-event', { ingestPufferfishManualTrigger: true })]), resolver(), /shape/);
  const broken = structuredClone(value); broken.inputs[1].reference.evidenceRefs[0].path.push('missing');
  refuses(broken, options, /missing_origin_path/);
  refuses(value, { resolve: () => ({ ...original, payload: { ...original.payload, value: [] } }) }, /original_hash_mismatch/);
});

test('falsy trigger scalars preserve the single and double event source matrix', () => {
  for (const trigger of [false, 0, '']) for (const count of [1, 2]) {
    const inputs = Array.from({ length: count }, () => row('combat-event', {
      triggerEvidence: { manual: true, trigger },
    }));
    const saved = finalizeSourceInputs(draft(inputs), resolver());
    assert.deepEqual(saved.payload.inputs.map(input => input.data.triggerEvidence.trigger), Array(count).fill(trigger));
  }
});

test('execution witness status stays independent of assessment withdrawal, scope and finite requirement', () => {
  const cases = [{ terminationStatus: null, withdrawal: 'withdrawn' }, { terminationStatus: 'approved', withdrawal: 'withdrawn' },
    { terminationStatus: 'rejected', withdrawal: 'live' }, { terminationStatus: 'withdrawn', withdrawal: 'withdrawn' },
    { terminationStatus: 'conflict', withdrawal: 'live' }, { terminationStatus: 'neutral', withdrawal: 'withdrawn' }];
  const inputs = cases.map(({ terminationStatus, withdrawal }) => ({ ...row('execution-assessment', {
    scopeClaim: { kind: 'unusable' }, terminationStatus, victimId: 'A', lethal: true }),
  sourceState: { ...sourceState, withdrawal } }));
  for (const requirement of ['play_minion', { kind: 'other' }, { kind: 'unusable' }])
    inputs.push(row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: null, requirement }));
  for (const lethal of [null, false, 0, 'yes'])
    inputs.push(row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: null, lethal, victimId: lethal }));
  const saved = finalizeSourceInputs(draft(inputs), resolver()); assert.deepEqual(saved.payload.inputs, inputs);
  assert.deepEqual(saved.payload.inputs.slice(0, cases.length).map(input => input.data.terminationStatus), cases.map(value => value.terminationStatus));
  assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'requirement'), false);
  assert.equal(Object.hasOwn(saved.payload.inputs[cases.length].data, 'lethal'), false);
  assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'scope'), false);
  refuses(draft([row('execution-assessment', { scopeClaim: { kind: 'unscoped' } })]));
  for (const invalid of ['unknown-requirement', { kind: 'other', value: 'old' }, []])
    refuses(draft([row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: null, requirement: invalid })]));
  for (const leaf of ['lethal', 'victimId']) for (const invalid of [{ kind: 'unusable' }, [], {}])
    refuses(draft([row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: null, [leaf]: invalid })]));
  for (const invalid of ['', 'satisfied', false])
    refuses(draft([row('execution-assessment', { scopeClaim: { kind: 'unscoped' }, terminationStatus: invalid })]));
});

test('settlement container presence and original ledger scope never repair independent proof scope', () => {
  const foreign = { ...scope, gameUuid: 'other-original' };
  const inputs = [row('settlement-attestation', { container: 'null', scopeClaim: { kind: 'unscoped' } }),
    row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'unscoped' } }),
    row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'coordinates', value: foreign }, scope }),
    row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'coordinates', value: scope }, scope: foreign }),
    row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'unusable' }, scope: null })];
  const saved = finalizeSourceInputs(draft(inputs), resolver()); assert.deepEqual(saved.payload.inputs, inputs);
  assert.equal(finalizeSourceInputs(draft([]), resolver()).payload.inputs.length, 0);
  assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'scope'), false);
  assert.equal(saved.payload.inputs[2].data.scopeClaim.value.gameUuid, foreign.gameUuid);
  assert.equal(saved.payload.inputs[3].data.scope.gameUuid, foreign.gameUuid);
  for (const data of [{}, { container: 'object' }, { scopeClaim: { kind: 'unscoped' } },
    { container: 'value', scopeClaim: { kind: 'unscoped' } }, { container: false, scopeClaim: { kind: 'unscoped' } }])
    refuses(draft([row('settlement-attestation', data)]));
});

test('unknown bags, legacy decoding leaves and cached rule results are never canonical data', () => {
  for (const kind of ['automatic', 'unknown-kind', '__proto__', 'constructor']) refuses(draft([row(kind)]));
  for (const name of ['known', 'state', 'targetId', 'appliedPlan', 'verdict', 'authority', 'status', 'skillRequestId']) {
    refuses(draft([row('combat-claim', { [name]: name === 'known' ? true : 'original' })]));
  }
  refuses(draft([row('upgrade-assessment', { canUpgrade: true, shortfall: 0 })]));
  refuses(draft([row('early-end', { terminal: true })]));
  refuses({ ...draft(), cachedFactPool: {} });
  refuses(draft([{ ...row(), extra: 'not a declared input leaf' }]));
});

test('all originals, owner refs and evidence paths require immutable content-addressed closure', () => {
  const original = draft();
  refuses(original, { resolve: () => null }, /missing_original/);
  refuses(original, { resolve: () => ({ ...raw, payload: { ...raw.payload, value: [] } }) }, /original_hash_mismatch/);
  refuses(draft([row()], [ref, ref]), resolver(), /duplicate_original/);
  refuses(draft([{ ...row(), origin: pointer(ref, ['payload', 'value', 7]) }]), resolver(), /missing_origin_path/);
  refuses(draft([{ ...row(), origin: pointer(ref, ['payload', '__proto__']) }]), resolver(), /missing_origin_path/);
  const missingRef = { ...ref, documentHash: 'f'.repeat(64) };
  const missingEvidence = row(); missingEvidence.reference.evidenceRefs = [pointer(missingRef, [])];
  refuses(draft([missingEvidence]), resolver(), /missing_pointer_original/);
  const missingDependency = row('settlement-attestation', { container: 'object', scopeClaim: { kind: 'unscoped' },
    verifiedOutcomes: [{ playerId: 'A', evidenceRefs: [pointer(ref, ['absent'])] }] });
  refuses(draft([missingDependency]), resolver(), /missing_origin_path/);
  const missingOwner = { ...draft(), owner: { kind: 'admission', id: 'real-admission', document: missingRef } }; delete missingOwner.legacySources;
  refuses(missingOwner, resolver(), /missing_owner_document/);
  const admitted = { ...draft(), owner: { kind: 'admission', id: 'provided-by-real-transaction', document: ref } }; delete admitted.legacySources;
  assert.deepEqual(finalizeSourceInputs(admitted, resolver()).payload.owner, admitted.owner);
  const originalEvidence = raw.payload.value[0].evidenceRefs[0], before = structuredClone(originalEvidence);
  finalizeSourceInputs(draft(), resolver()); assert.deepEqual(originalEvidence, before);
});

test('conversion manifest retains first-distinct generation order as hash-only originals without proof authority', () => {
  const foreign = { kind: 'legacy_unique_formal', payload: { scope: { ...scope, roomId: 'foreign-room' }, field: 'unused', value: false } };
  const unused = { kind: 'legacy_automatic', payload: { originalInvalidTail: true } };
  const foreignRef = { kind: foreign.kind, documentHash: contentHash(foreign) }, unusedRef = { kind: unused.kind, documentHash: contentHash(unused) };
  const options = resolver([raw, foreign, unused]), value = draft();
  value.legacySources = [foreignRef, ref, unusedRef];
  const before = structuredClone(value), rawBefore = structuredClone([raw, foreign, unused]);
  const saved = finalizeSourceInputs(value, options);
  assert.deepEqual(saved.payload.legacySources, [foreignRef, ref, unusedRef]); assert.deepEqual(saved.payload.originals, [ref]);
  assert.deepEqual(value, before); assert.deepEqual([raw, foreign, unused], rawBefore);
  assert.deepEqual(finalizeSourceInputs(draft([], []), resolver([])).payload.legacySources, []);
  const duplicate = structuredClone(value); duplicate.legacySources.push(foreignRef);
  refuses(duplicate, options, /duplicate_legacy_source/);
  const missing = draft(); delete missing.legacySources; refuses(missing, resolver(), /shape/);
  const wrongKind = draft(); wrongKind.legacySources = [{ kind: 'sealed_snapshot', documentHash: 'f'.repeat(64) }]; refuses(wrongKind, options, /shape/);
  refuses(value, resolver([raw, foreign]), /missing_legacy_source/);
  refuses(value, { resolve: reference => reference.documentHash === unusedRef.documentHash ? { ...unused, payload: {} } : options.resolve(reference) }, /legacy_source_hash_mismatch/);
  const unauthorizedProof = structuredClone(value); unauthorizedProof.inputs[0].origin = pointer(foreignRef, ['payload']);
  refuses(unauthorizedProof, options, /missing_pointer_original/);
  const admission = draft(); admission.owner = { kind: 'admission', id: 'original-admission', document: ref }; admission.legacySources = [];
  refuses(admission, resolver(), /shape/);
  delete admission.legacySources;
  assert.equal(Object.hasOwn(finalizeSourceInputs(admission, resolver()).payload, 'legacySources'), false);
});

test('finite source metadata and scalar victim references preserve originals without changing qualification', () => {
  const inputs = [{ ...row(), metadata: {} }, { ...row(), metadata: { createdAt: null } },
    { ...row(), metadata: { createdAt: 'original-created', updatedAt: null, submittedBy: { id: 'actor', name: null, role: 'judge', playerId: 'A' } } },
    { ...row(), metadata: { submittedBy: null } }];
  for (const victimId of [null, false, 0, '', 'A']) inputs.push({ ...row('execution-assessment', {
    scopeClaim: { kind: 'unscoped' }, terminationStatus: null, victimId }), reference: { identity: { victimId }, key: { victimId }, evidenceRefs: [] } });
  const saved = finalizeSourceInputs(draft(inputs), resolver()); assert.deepEqual(saved.payload.inputs, inputs);
  assert.equal(saved.payload.inputs[2].authority, 'automatic'); assert.deepEqual(saved.payload.inputs[2].sourceState, sourceState);
  assert.equal(Object.hasOwn(saved.payload.inputs[1].metadata, 'updatedAt'), false);
  for (const metadata of [{ createdAt: 1 }, { updatedAt: false }, { submittedBy: [] }, { submittedBy: { id: 1 } },
    { arbitrary: 'not-current' }, { submittedBy: { token: 'never-current' } }]) refuses(draft([{ ...row(), metadata }]));
  for (const value of [{}, [], { kind: 'unusable' }])
    refuses(draft([{ ...row(), reference: { identity: { victimId: value }, key: {}, evidenceRefs: [] } }]));
  for (const key of ['playerId', 'killerId', 'opponentId'])
    refuses(draft([{ ...row(), reference: { identity: { [key]: false }, key: {}, evidenceRefs: [] } }]));
});

test('context game names retain original clear, partial and untrimmed measurements with real caller qualification', () => {
  const gameNames = { empty: {}, nameOnly: { gameName: 'original-name' }, evidenceOnly: { evidenceFactId: 'original-evidence' },
    blank: { gameName: '   ', evidenceFactId: 'evidence' }, noEvidence: { gameName: 'original-name', evidenceFactId: '' },
    complete: { gameName: '  original-name  ', evidenceFactId: 'original-evidence' } };
  const formal = { kind: 'legacy_unique_formal', payload: { scope, field: 'gameNames', value: gameNames } };
  const source = { kind: formal.kind, documentHash: contentHash(formal) }, options = resolver([formal]);
  const input = data => ({ ...row('context', data), origin: pointer(source, ['payload', 'value']),
    reference: { identity: {}, key: {}, evidenceRefs: [] } });
  const value = draft([input({}), input({ gameNames: null }), input({ gameNames: {} }), input({ gameNames })], [source]);
  const before = structuredClone(value), rawBefore = structuredClone(formal), saved = finalizeSourceInputs(value, options);
  assert.deepEqual(saved.payload.inputs, value.inputs); assert.deepEqual(value, before); assert.deepEqual(formal, rawBefore);
  assert.equal(Object.hasOwn(saved.payload.inputs[0].data, 'gameNames'), false);
  assert.equal(saved.payload.inputs[1].data.gameNames, null); assert.deepEqual(saved.payload.inputs[2].data.gameNames, {});
  const retained = saved.payload.inputs[3].data.gameNames, room = buildRoom({ id: scope.roomId, game: scope.roomRound,
    observations: { scope }, extra: { observationInputs: { scope, diagnostics: [], sourceInputs: [saved.payload.inputs[3]] } } });
  for (const playerId of ['absent', 'empty', 'nameOnly', 'evidenceOnly', 'blank', 'noEvidence']) assert.equal(gameNameEvidence(room, playerId), null);
  assert.deepEqual(gameNameEvidence(room, 'complete'), { gameName: '  original-name  ', evidenceFactId: 'original-evidence' });
  assert.equal(Object.hasOwn(retained.nameOnly, 'evidenceFactId'), false); assert.equal(Object.hasOwn(retained.evidenceOnly, 'gameName'), false);
  assert.equal(retained.blank.gameName, '   '); assert.equal(retained.noEvidence.evidenceFactId, '');
  for (const invalid of [[], false, '', 0, { A: null }, { A: [] }, { A: 'name' }, { A: { gameName: null } },
    { A: { gameName: 1 } }, { A: { evidenceFactId: null } }, { A: { evidenceFactId: false } }, { A: { cachedName: 'not-current' } }])
    refuses(draft([input({ gameNames: invalid })], [source]), options, /shape/);
  const missingPath = structuredClone(value); missingPath.inputs[3].origin.path.push('absent');
  refuses(missingPath, options, /missing_origin_path/);
  refuses(value, { resolve: () => ({ ...formal, payload: { ...formal.payload, value: {} } }) }, /original_hash_mismatch/);
});

test('only explicit same-attempt null UUID permission relaxes the original outer scope, never an inner proof', () => {
  const unbound = { ...raw, payload: { ...raw.payload, scope: { ...scope, gameUuid: null } } };
  const unboundRef = { kind: unbound.kind, documentHash: contentHash(unbound) };
  const input = { ...row('source-ownership', { category: 'placements', scope: null, value: 1 }), origin: pointer(unboundRef, ['payload', 'value', 0]),
    reference: { identity: {}, key: {}, evidenceRefs: [] } };
  const value = draft([input], [unboundRef]), before = structuredClone(unbound);
  refuses(value, resolver([unbound]), /original_scope_mismatch/);
  const result = finalizeSourceInputs(value, { ...resolver([unbound]), allowUnboundGame: true });
  assert.equal(result.payload.inputs[0].data.scope, null); assert.deepEqual(unbound, before);
  for (const field of ['roomId', 'roomRound', 'attemptId']) {
    const wrong = structuredClone(value); wrong.scope[field] = field === 'roomRound' ? 5 : 'foreign';
    refuses(wrong, { ...resolver([unbound]), allowUnboundGame: true }, /original_scope_mismatch/);
  }
  const knownWrong = structuredClone(draft()); knownWrong.scope.gameUuid = 'known-other';
  refuses(knownWrong, { ...resolver(), allowUnboundGame: true }, /original_scope_mismatch/);
});

test('finite snapshot layout retains measurement/proof bytes and rejects deep cached or unknown leaves', () => {
  const data = snapshot();
  const record = value => ({ seq: 1, playerId: 'A', phase: 'recruit', observedRound: 1,
    sourceContext: { gameUuid: scope.gameUuid, gameType: 'battlegrounds', localRole: 'player', localPlayerId: 'A', perspectiveOwner: 'A' },
    proof: { eventId: 'original-event', sessionId: 'original-session' }, value, missing: [] });
  data.sources.push({ sourceId: 'original', accountId: 'account', throughSeq: 9, rounds: [{ round: 1, closed: true,
    sections: { affordability: [record({ kind: 'tavern_upgrade_affordability', trigger: 'original', upgradeCost: 4,
      resourceProof: { complete: false, counts: null } })],
      selections: [record({ kind: 'selection_picked', choiceId: 7, candidates: null, selected: [11],
        source: { entityId: 19, cardId: 'original-source-card' }, opportunity: { buttonEntityId: null, remaining: null, used: 0, playerId: null } })],
      recruitment: [record({ kind: 'recruitment_snapshot', board: [{ entityId: 1, cardId: 'card', tags: { TAUNT: true }, effects: [{ kind: 'original', sourceEntityId: 1 }] }] })] },
    players: [record({ playerId: 'A', health: 25 })], sectionCoverage: { players: { observed: 1, accepted: 1 } }, confirmedBy: { eventId: 'original-close' } }] });
  const document = { kind: 'sealed_snapshot', payload: data }, reference = { kind: document.kind, documentHash: contentHash(document) };
  const value = draft([{ ...row('snapshot', data), origin: pointer(reference, ['payload']) }], [ref, reference]);
  assert.deepEqual(finalizeSourceInputs(value, resolver([raw, document])).payload.inputs[0].data, data);
  const changed = structuredClone(value); changed.inputs[0].data.sources[0].rounds[0].players[0].value.health = 26;
  refuses(changed, resolver([raw, document]), /snapshot_body_changed/);
  for (const leaf of ['cachedFinalTarget', 'known', 'arbitraryBag']) {
    const invalid = structuredClone(value); invalid.inputs[0].data.sources[0].rounds[0].sections.recruitment[0].value.board[0][leaf] = true;
    refuses(invalid, resolver([raw, document]), /shape/);
  }
});

test('direct physical measurements use mapped finite facts and authenticated raw origin, never derived observation caches', () => {
  const direct = { kind: 'direct_companion', payload: { scope, raw: { type: 'rank', playerId: 'A', rank: 2 }, observations: [] } };
  const source = { kind: direct.kind, documentHash: contentHash(direct) };
  const value = draft([{ ...row('physical-measurement', { factKind: 'placement.final', key: { playerId: 'A' }, value: { rank: 2 } }),
    origin: pointer(source, ['payload', 'raw']), reference: { identity: {}, key: {}, evidenceRefs: [] } }], [source]);
  value.owner = { kind: 'admission', id: 'authenticated-transaction-id', document: source }; delete value.legacySources;
  const options = resolver([direct]);
  assert.deepEqual(finalizeSourceInputs(value, options).payload.inputs[0], value.inputs[0]);
  const missing = structuredClone(value); delete missing.inputs[0].data.value;
  assert.equal(Object.hasOwn(finalizeSourceInputs(missing, options).payload.inputs[0].data, 'value'), false);
  const partial = structuredClone(value); partial.inputs[0].data.value = null;
  assert.equal(finalizeSourceInputs(partial, options).payload.inputs[0].data.value, null);
  const namedPlayers = structuredClone(value);
  namedPlayers.inputs[0].data = { factKind: 'armor.initial', key: {}, value: { initialArmorByPlayer: { source: 1, path: 2 } } };
  assert.deepEqual(finalizeSourceInputs(namedPlayers, options).payload.inputs[0].data, namedPlayers.inputs[0].data);
  const coinCap = structuredClone(value);
  coinCap.inputs[0].data = { factKind: 'coin.cap', key: { playerId: 'A' }, value: { coinCap: 14, final: true, gameRound: null } };
  assert.deepEqual(finalizeSourceInputs(coinCap, options).payload.inputs[0].data, coinCap.inputs[0].data);
  const cached = structuredClone(value); cached.inputs[0].origin.path = ['payload', 'observations'];
  refuses(cached, options, /physical_origin_not_direct_raw/);
  const conversion = structuredClone(value); conversion.owner = { kind: 'conversion' }; conversion.legacySources = [];
  refuses(conversion, options, /physical_origin_not_direct_raw/);
  const wrongPair = structuredClone(value); wrongPair.inputs[0].data.value = { gameRound: 2 };
  refuses(wrongPair, options, /shape/);
  const invalidRank = structuredClone(value); invalidRank.inputs[0].data.value = { rank: 2.5 };
  refuses(invalidRank, options, /shape/);
  const incompleteBoard = structuredClone(value);
  incompleteBoard.inputs[0].data = { factKind: 'board.recruitStart', key: {}, value: { players: [{ playerId: 'A', place: 1 }] } };
  refuses(incompleteBoard, options, /shape/);
  for (const leaf of ['known', 'state', 'final', 'cachedValue']) {
    const invalid = structuredClone(value); invalid.inputs[0].data[leaf] = true;
    refuses(invalid, options, /shape/);
  }
});

test('descriptor-safe JSON validation rejects accessors, sparse/extra arrays, nonfinite and executable values without evaluation', () => {
  let evaluated = 0;
  const accessor = draft(); Object.defineProperty(accessor.inputs[0].data, 'damage', { enumerable: true, get() { evaluated++; return 1; } });
  assert.throws(() => finalizeSourceInputs(accessor, resolver()), /invalid_draft/); assert.equal(evaluated, 0);
  const hidden = draft(); Object.defineProperty(hidden.inputs[0].data, 'known', { value: true });
  assert.throws(() => finalizeSourceInputs(hidden, resolver()), /invalid_draft/);
  const sparse = draft(); sparse.inputs = Array(1); sparse.inputs.extra = row();
  assert.throws(() => finalizeSourceInputs(sparse, resolver()), /invalid_draft/);
  for (const value of [undefined, NaN, Infinity, new Date(), () => 1, Symbol('x')]) {
    const invalid = draft(); invalid.inputs[0].data.damage = value;
    assert.throws(() => finalizeSourceInputs(invalid, resolver()), /invalid_draft/);
  }
  const cyclic = draft(); cyclic.inputs[0].data.self = cyclic;
  assert.throws(() => finalizeSourceInputs(cyclic, resolver()), /invalid_draft/);
  assert.equal(isSourceInputsDocument({ kind: 'source_inputs', payload: { ...draft(), version: 1, cache: {} } }), false);
});

test('public finite types reject invalid leaves and old bags at compile time without generating a file', () => {
  const file = path.resolve('src/test/server/engine/room/source-inputs.typecheck.ts');
  const source = `import type { SourceInput, DamageMeasurement, SourceOwnershipInput, SourceSnapshot, PhysicalMeasurementInput, ExecutionAssessmentInput, SourceRawRef, SourceInputsDraft, SourceMetadata, SourceReferenceKey, SettlementAttestation, ContextInput, SourceTriggerEvidence, CombatEventInput } from '../../../../main/server/engine/room/records/source-input-types.js';
const partial: DamageMeasurement = { reference: { identity: { entry: { outcome: null } }, key: {} }, damage: null, gameRound: null };
// @ts-expect-error old arbitrary fields are not current typed measurements
const old: DamageMeasurement = { ...partial, appliedPlan: {} };
// @ts-expect-error authority is operational, not an old ingest tag
const authority: SourceInput['authority'] = 'ingest_auto';
// @ts-expect-error disputes have three independent source modes
const dispute: SourceInput['sourceState']['reportedDispute'] = true;
// @ts-expect-error canonical elimination values cannot defer numeric string decoding to runtime
const timing: SourceOwnershipInput['data'] = { category: 'eliminations', value: '2' };
// @ts-expect-error snapshot values are finite by section, not opaque JSON
const bag: SourceSnapshot['sources'][number]['rounds'][number]['players'][number]['value'] = { finalTarget: 'cached' };
const measured: PhysicalMeasurementInput['data'] = { factKind: 'damage', key: { playerId: 'A' }, value: { damage: 0 } };
const coinCap: PhysicalMeasurementInput['data'] = { factKind: 'coin.cap', key: {}, value: { coinCap: 14, gameRound: null } };
// @ts-expect-error fact kind and physical key/value remain correlated, not an open measurement bag
const wrongPair: PhysicalMeasurementInput['data'] = { factKind: 'damage', key: {}, value: { rank: 2 } };
// @ts-expect-error placement rank is one of the fact's eight ordinal values
const invalidRank: PhysicalMeasurementInput['data'] = { factKind: 'placement.final', key: {}, value: { rank: 9 } };
// @ts-expect-error assessment source scope shape is explicit even for an originally unscoped row
const lostScope: ExecutionAssessmentInput['data'] = { requirement: 'play_minion' };
// @ts-expect-error normalized inputs cannot recursively replace the immutable raw proof closure
const recursive: SourceRawRef = { kind: 'source_inputs', documentHash: 'rawhash' };
const metadata: SourceMetadata = { createdAt: null, submittedBy: { role: 'judge', playerId: null } };
// @ts-expect-error source metadata is finite, not a submittedBy extras bag
const hiddenMetadata: SourceMetadata = { submittedBy: { token: 'never-current' } };
const scalarVictim: SourceReferenceKey = { victimId: false };
// @ts-expect-error only original scalar victim identity is preserved, not an open object
const objectVictim: SourceReferenceKey = { victimId: {} };
// @ts-expect-error conversion generation manifest is required even when empty
const missingManifest: SourceInputsDraft = { scope: { roomId: 'r', roomRound: 1, attemptId: null, gameUuid: null }, owner: { kind: 'conversion' }, originals: [], inputs: [] };
// @ts-expect-error real admission cannot also claim a legacy conversion manifest
const admissionManifest: SourceInputsDraft = { scope: { roomId: 'r', roomRound: 1, attemptId: null, gameUuid: null }, owner: { kind: 'admission', id: 'real', document: { kind: 'direct_companion', documentHash: 'hash' } }, legacySources: [], originals: [], inputs: [] };
// @ts-expect-error execution witness status cannot be recovered from folded assessment axes
const lostTermination: ExecutionAssessmentInput['data'] = { scopeClaim: { kind: 'unscoped' } };
// @ts-expect-error ledger container and inner scope claims are independent required source leaves
const lostContainer: SettlementAttestation = { scopeClaim: { kind: 'unscoped' } };
const names: ContextInput['data'] = { gameNames: { empty: {}, partial: { gameName: 'original' }, full: { gameName: ' ', evidenceFactId: '' } } };
const clearedNames: ContextInput['data'] = { gameNames: null };
// @ts-expect-error a present game-name measurement is a string, not a null leaf
const invalidName: ContextInput['data'] = { gameNames: { A: { gameName: null } } };
// @ts-expect-error current game-name entries have only the two named source measurement leaves
const cachedName: ContextInput['data'] = { gameNames: { A: { cachedName: 'derived' } } };
const triggerProof: SourceTriggerEvidence = { manual: false, trigger: { alivePlayerIds: ['B', false, 0, null] }, marker: { state: { kind: 'unusable' } }, combatMarker: {} };
const stringTriggerProof: CombatEventInput['data'] = { triggerEvidence: { manual: true, trigger: { alivePlayerIds: 'B10' } } };
// @ts-expect-error an empty/missing iterator is not synthesized into a ready trigger proof
const missingIterator: SourceTriggerEvidence = { manual: false, trigger: {} };
// @ts-expect-error original object-array trigger values require explicit legacy rejection, not an opaque canonical bag
const opaqueIterator: SourceTriggerEvidence = { manual: false, trigger: { alivePlayerIds: [{}] } };
// @ts-expect-error a truthiness-normalized manual leaf is required when the proof descriptor exists
const missingManual: SourceTriggerEvidence = { marker: null };
// @ts-expect-error the original combat marker is an optional named shape, not a nullable marker
const clearedCombatMarker: SourceTriggerEvidence = { manual: false, combatMarker: null };
void [partial, old, authority, dispute, timing, bag, measured, coinCap, wrongPair, invalidRank, lostScope, recursive, metadata, hiddenMetadata,
  scalarVictim, objectVictim, missingManifest, admissionManifest, lostTermination, lostContainer, names, clearedNames, invalidName, cachedName,
  triggerProof, stringTriggerProof, missingIterator, opaqueIterator, missingManual, clearedCombatMarker];`;
  const options = { allowJs: true, noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: [] };
  const host = ts.createCompilerHost(options), read = host.readFile.bind(host), exists = host.fileExists.bind(host);
  host.readFile = name => path.resolve(name) === file ? source : read(name);
  host.fileExists = name => path.resolve(name) === file || exists(name);
  const program = ts.createProgram([file], options, host);
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), []);
});
