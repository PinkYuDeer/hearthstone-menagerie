import test from 'node:test';
import assert from 'node:assert/strict';
import pandaAnimal from '#server/engine/rules/animals/panda.mjs';
import viperAnimal from '#server/engine/rules/animals/viper.mjs';
import { readGameClock } from '#server/engine/rules/facts/game-clock.mjs';
import { linkDeclarations } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { instanceIdFor } from '#server/engine/rules/kernel/grants.mjs';
import { compileRegistrationInputDocument } from '#scripts/maintenance/room-record-conversion/registration-inputs.mjs';
import { isRegistrationInputDocument } from '#server/engine/room/records/registration-inputs.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { convertObservationsSection } from '#scripts/maintenance/room-record-conversion/observations.mjs';
import { decodeLegacySourceSet } from '#scripts/maintenance/room-record-conversion/source-input-decoder.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { acceptIngestSnapshot } from '#server/ingest/integration/ingest-command-records.mjs';
import { canonicalJson, contentHash } from '#server/ingest/service/store.mjs';
import { observationInputRoom, authorAutomaticField } from '#test/server/support/observation-inputs.mjs';
import { room, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const field = 'ingestSettlementLedger', invalid = 'observation_registration_inputs_invalid';
const resolve = (context, repository = context.view) => resolveObservationInputs(context.input, stored(context.input).live, stored(context.input).game, repository);
const convert = context => convertObservationsSection(stored(context.input).live, {
  room: context.input, roomRound: stored(context.input).game, label: 'synthetic-registrations', sourceView: context.view,
});
function fixture(gameUuid = 'ingest-game') {
  const input = room(), repo = createObservationRepository(), view = repo.begin();
  for (const key of ['combatReports', 'battleReports', 'damageReports']) delete stored(input).live[key];
  const records = stored(input).observations;
  records.scope = { roomId: input.id, roomRound: stored(input).game, attemptId: null, gameUuid };
  return { input, repo, view, records, scope: records.scope };
}
const ledger = (context, registrations) => ({ scope: structuredClone(context.scope), registrations });
function original(context, registrations = { 'panda:use-A': { initialized: true, manualOverrides: [] } }, change = () => {}) {
  const document = { kind: 'legacy_automatic', payload: { scope: structuredClone(context.scope), field, value: ledger(context, registrations) } };
  change(document);
  const reference = context.view.stage(document);
  context.records.sources.push(reference);
  return { document, reference };
}
function authoredSources(context) {
  const sources = context.records.sources.filter(reference => reference.kind !== 'source_inputs'
    || context.view.resolve(reference)?.payload.owner.kind !== 'conversion');
  const document = decodeLegacySourceSet({ scope: context.records.scope, sources, resolve: context.view.resolve,
    allowUnboundGame: resolve(context).snapshot !== null });
  context.records.sources = [...sources, context.view.stage(document)];
}
function compiled(context, raw, change = () => {}) {
  const document = compileRegistrationInputDocument(raw.reference, raw.document);
  change(document.payload);
  const reference = context.view.stage(document);
  context.records.sources.push(reference);
  authoredSources(context);
  return { document, reference };
}
function pair() {
  const context = fixture(), raw = original(context), canonical = compiled(context, raw);
  return { ...context, raw, canonical };
}
function reject(context, repository) {
  const result = resolve(context, repository);
  assert.equal(result.registrations, null);
  assert.ok(result.diagnostics.some(row => row.code === invalid || row.code === 'observation_source_inputs_invalid'));
  return result;
}
function seal(context) {
  const snapshot = sealedBoard(context.input);
  const result = acceptIngestSnapshot(context.input, snapshot, { at, id: () => 'registration-seal', observationSources: context.view });
  assert.equal(result.changed, true);
  for (const [path, value] of Object.entries(result.patch)) {
    const parts = path.split('.');
    let target = context.input;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = structuredClone(value);
  }
  context.records = stored(context.input).observations;
  context.scope = context.records.scope;
  return snapshot;
}

test('registration compiler: exact original bytes/ref/hash, coordinate keys and audit proof survive separate canonical hashing', () => {
  const context = fixture(), panda = { key: 'original-panda-key', requestId: 'not-the-coordinate', initialized: true,
    automatic: true, status: 'original-status', reviewedDigest: 'original-review', withdrawn: false,
    manualOverrides: [{ playerId: 'A', delta: -2 }, { playerId: 'B', delta: 0, reason: 'original-reason' }],
    manualSimultaneous: [], ignoredProjection: { generation: 99 } };
  const appliedValue = { requestId: 'original-request', hitIndex: 7, gameRound: 8, targetRank: 5, targetId: null,
    generation: 6, digest: 'not-a-binding-default' };
  const viper = { manual: true, automatic: true, status: 'original-status', withdrawn: true, appliedValue,
    declarationDigest: 'original-declaration', appliedDigest: 'original-applied', reviewedDigest: 'original-reviewed', reason: 'opaque' };
  const raw = original(context, { 'panda:use:with:colons': panda, 'viper:use-B:0': viper });
  const before = canonicalJson(raw.document), reference = structuredClone(raw.reference);
  const document = compileRegistrationInputDocument(raw.reference, raw.document);
  assert.deepEqual(document, { kind: 'registration_inputs', payload: { version: 1, scope: context.scope,
    source: reference, field, value: [
      { kind: 'panda', useId: 'use:with:colons', registrationKey: 'panda:use:with:colons', withdrawn: false, sourceWithdrawal: 'live',
        input: { source: 'recorded-human', overrides: panda.manualOverrides, simultaneousPlayerIds: [] },
        proof: { recordType: 'settlementRegistration', recordId: panda.key, status: panda.status,
          automatic: true, initialized: true, reviewedDigest: panda.reviewedDigest } },
      { kind: 'viper', useId: 'use-B', hitIndex: 0, registrationKey: 'viper:use-B:0', withdrawn: true,
        source: 'manual-registration', declarationDigest: viper.declarationDigest,
        applied: { requestId: appliedValue.requestId, hitIndex: 7, gameRound: 8, targetRank: 5, targetId: null },
        proof: { recordType: 'settlementRegistration', recordId: 'viper:use-B:0', status: viper.status,
          manual: true, automatic: true, withdrawn: true, appliedValue, declarationDigest: viper.declarationDigest,
          appliedDigest: viper.appliedDigest, reviewedDigest: viper.reviewedDigest } },
    ] } });
  assert.equal(isRegistrationInputDocument(document), true);
  assert.notEqual(contentHash(document), raw.reference.documentHash);
  document.payload.value[0].input.overrides[0].delta = 99;
  document.payload.value[1].proof.appliedValue.generation = 100;
  assert.equal(canonicalJson(raw.document), before);
  assert.equal(contentHash(raw.document), reference.documentHash);
  assert.deepEqual(raw.reference, reference);
});

for (const [saved, source, extra] of [
  [{ automatic: true, initialized: false }, 'unattested-automatic', {}],
  [{ automatic: true, initialized: true }, 'recorded-human', { overrides: [], simultaneousPlayerIds: [] }],
  [{ initialized: true, manualOverrides: [], manualSimultaneous: [] }, 'recorded-human', { overrides: [], simultaneousPlayerIds: [] }],
  [{ initialized: true, manualOverrides: null, manualSimultaneous: null }, 'recorded-human', { overrides: [], simultaneousPlayerIds: [] }],
  [{}, 'review-payload', {}],
]) test(`registration compiler: Panda ${JSON.stringify(saved)} preserves its explicit input variant`, () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': saved });
  const [row] = compileRegistrationInputDocument(raw.reference, raw.document).payload.value;
  assert.deepEqual(row.input, { source, ...extra });
  assert.equal(Object.hasOwn(row, 'state'), false);
  assert.equal(Object.hasOwn(row, 'reason'), false);
  assert.equal(Object.hasOwn(row.proof, 'reviewedDigest'), false);
});

for (const withdrawn of [true, false, 'withdrawn', '', 0, 7, {}, [], null]) test(`registration Panda withdrawal: ${JSON.stringify(withdrawn)} retains strict output and independent source truthiness`, () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': { initialized: true, withdrawn } });
  const canonical = compiled(context, raw), [candidate] = resolve(context).registrations;
  assert.equal(isRegistrationInputDocument(canonical.document), true);
  assert.equal(candidate.withdrawn, withdrawn === true);
  assert.equal(candidate.sourceWithdrawal, withdrawn ? 'withdrawn' : 'live');
  const before = canonicalJson(canonical.document), review = { id: 'use-A', pandaRulingProof: { recordId: 'review-panda' },
    payload: { overrides: [{ playerId: 'B', delta: 1, reason: 'original-human' }], simultaneousPlayerIds: [] } };
  const [ruling] = pandaAnimal.records.resolutions(context.input, undefined, { id: { useId: 'use-A' }, registration: candidate, review });
  assert.equal(ruling.withdrawn, withdrawn === true);
  assert.equal(ruling.state, withdrawn ? 'unknown' : 'known');
  if (withdrawn) {
    assert.equal(ruling.reason, 'withdrawn');
    assert.deepEqual(ruling.overrides, []);
  } else {
    assert.deepEqual(ruling.overrides, review.payload.overrides);
    assert.deepEqual(ruling.provenance, { recordType: 'judgeUpdate', recordId: 'review-panda' });
  }
  assert.equal(canonicalJson(context.view.resolve(canonical.reference)), before);
  assert.deepEqual(context.view.resolve(raw.reference).payload.value.registrations['panda:use-A'].withdrawn, withdrawn);
});

for (const [saved, source] of [
  [{ manual: true, automatic: true }, 'manual-registration'], [{ automatic: true }, 'automatic-binding'], [{}, 'legacy-registration'],
]) test(`registration compiler: Viper source priority ${source} never fills missing original binding coordinates`, () => {
  const context = fixture(), raw = original(context, { 'viper:use-A:0': { ...saved, appliedValue: { targetId: 'B' } } });
  const [row] = compileRegistrationInputDocument(raw.reference, raw.document).payload.value;
  assert.equal(row.source, source);
  assert.deepEqual(row.applied, { targetId: 'B' });
  for (const key of ['declarationDigest', 'targetId', 'gameRound', 'targetRank', 'pastGameEnd', 'state', 'reason']) assert.equal(Object.hasOwn(row, key), false);
});

for (const value of [null, false, 0, '']) test(`registration compiler: falsy historical values ${JSON.stringify(value)} are not manufactured inputs`, () => {
  const context = fixture(), raw = original(context, { 'panda:absent': value, 'viper:absent:0': value,
    'viper:present:0': { appliedValue: value, declarationDigest: value } });
  const [row, second] = compileRegistrationInputDocument(raw.reference, raw.document).payload.value;
  assert.equal(second, undefined);
  assert.equal(Object.hasOwn(row, 'applied'), false);
  assert.equal(Object.hasOwn(row, 'declarationDigest'), false);
  assert.deepEqual(row.proof, { recordType: 'settlementRegistration', recordId: 'viper:present:0', appliedValue: value, declarationDigest: value });
});

test('registration compiler: only dictionary coordinates are recognized, with nonempty useId and Viper index zero', () => {
  const context = fixture(), raw = original(context, { 'panda:': {}, 'viper:': {}, 'viper:x:1': {},
    'viper::0': {}, 'other:use-A': { requestId: 'use-A' }, 'panda:use-A': { requestId: 'wrong' } });
  assert.deepEqual(compileRegistrationInputDocument(raw.reference, raw.document).payload.value.map(row => row.useId), ['use-A']);
});

for (const [name, change, expected] of [
  ['reference kind', (_document, reference) => { reference.kind = 'penalty_inputs'; }, /wrong original reference kind/],
  ['document kind', document => { document.kind = 'registration_inputs'; }, /wrong original document kind/],
  ['hash', (_document, reference) => { reference.documentHash = 'f'.repeat(64); }, /original hash mismatch/],
  ['field', (document, reference) => { document.payload.field = 'combatEvents'; reference.documentHash = contentHash(document); }, /wrong original field/],
  ['scope', (document, reference) => { delete document.payload.scope.attemptId; reference.documentHash = contentHash(document); }, /invalid original scope/],
  ['raw shape', (document, reference) => { document.payload.value = 'invalid'; reference.documentHash = contentHash(document); }, /invalid scoped original/],
]) test(`registration compiler: invalid ${name} fails without repairing the original`, () => {
  const context = fixture(), raw = structuredClone(original(context));
  change(raw.document, raw.reference);
  const before = canonicalJson(raw.document), reference = structuredClone(raw.reference);
  assert.throws(() => compileRegistrationInputDocument(raw.reference, raw.document), expected);
  assert.equal(canonicalJson(raw.document), before);
  assert.deepEqual(raw.reference, reference);
});

for (const [registrationKey, saved] of [
  ['panda:scope-use', { initialized: true, manualOverrides: [] }],
  ['viper:scope-use:0', { automatic: true, appliedValue: { gameRound: 4, targetRank: 2, targetId: 'B' } }],
]) for (const [name, change] of [
  ['missing', value => { delete value.scope; }], ['empty', value => { value.scope = {}; }],
  ...['roomId', 'roomRound', 'attemptId', 'gameUuid'].map(key => [`missing ${key}`, value => { delete value.scope[key]; }]),
]) test(`registration compiler: ${registrationKey} rejects ${name} inner scope without changing raw/ref/hash`, () => {
  const context = fixture(), raw = original(context, { [registrationKey]: saved }, document => { change(document.payload.value); });
  const before = canonicalJson(raw.document), reference = structuredClone(raw.reference), sources = structuredClone(context.records.sources);
  assert.throws(() => compileRegistrationInputDocument(raw.reference, raw.document),
    { name: 'TypeError', message: name === 'missing' ? 'registration input: invalid original registration scope' : 'registration input: invalid scoped original' });
  assert.equal(canonicalJson(raw.document), before);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), before);
  assert.equal(contentHash(raw.document), reference.documentHash);
  assert.deepEqual(raw.reference, reference);
  assert.deepEqual(context.records.sources, sources);
});

for (const registrationKey of ['panda:scope-use', 'viper:scope-use:0'])
  for (const [coordinate, value] of [['roomId', 'another-room'], ['roomRound', 17], ['attemptId', 'another-attempt'], ['gameUuid', 'another-game']])
    test(`registration compiler: ${registrationKey} rejects complete inner ${coordinate} mismatch without rewriting source`, () => {
      const context = fixture(), raw = original(context, { [registrationKey]: {} }, document => { document.payload.value.scope[coordinate] = value; });
      const before = canonicalJson(raw.document), reference = structuredClone(raw.reference);
      assert.throws(() => compileRegistrationInputDocument(raw.reference, raw.document),
        { name: 'TypeError', message: 'registration input: invalid scoped original' });
      assert.equal(canonicalJson(context.view.resolve(raw.reference)), before);
      assert.equal(canonicalJson(raw.document), before);
      assert.equal(contentHash(raw.document), reference.documentHash);
      assert.deepEqual(raw.reference, reference);
    });

for (const [name, value] of [
  ['null', null], ['empty object', {}], ['no registrations', { automaticPlacements: [] }],
  ['empty registrations', { registrations: {} }],
  ['only falsy candidates', { registrations: { 'panda:null': null, 'panda:false': false, 'viper:zero:0': 0, 'viper:empty:0': '' } }],
  ['only unrelated coordinates', { registrations: { 'panda:': {}, 'viper:other:1': {}, 'other:use': {} } }],
]) test(`registration compiler: ${name} without inner scope remains an intentional empty list`, () => {
  const context = fixture(), raw = original(context, {}, document => { document.payload.value = structuredClone(value); });
  const before = canonicalJson(raw.document), reference = structuredClone(raw.reference), canonical = compiled(context, raw);
  assert.equal(isRegistrationInputDocument(canonical.document), true);
  assert.deepEqual(canonical.document.payload.value, []);
  assert.deepEqual(canonical.document.payload.scope, context.scope);
  assert.deepEqual(canonical.document.payload.source, reference);
  authoredSources(context);
  assert.deepEqual(resolve(context).registrations, []);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), before);
  assert.equal(contentHash(raw.document), reference.documentHash);
  assert.deepEqual(raw.reference, reference);
});

for (const [name, change] of [
  ['version', payload => { payload.version = 2; }], ['field', payload => { payload.field = 'other'; }],
  ['scope', payload => { delete payload.scope.attemptId; }], ['source kind', payload => { payload.source.kind = 'penalty_inputs'; }],
  ['source hash', payload => { payload.source.documentHash = 'bad'; }],
  ['duplicate key', payload => { payload.value.push(structuredClone(payload.value[0])); }],
  ['wrong coordinate', payload => { payload.value[0].registrationKey = 'panda:other'; }],
  ['empty useId', payload => { payload.value[0].useId = ''; }], ['proof missing', payload => { delete payload.value[0].proof; }],
  ['cached outcome', payload => { payload.value[0].state = 'known'; }],
  ['missing Panda source withdrawal', payload => { delete payload.value[0].sourceWithdrawal; }],
  ['invalid Panda source withdrawal', payload => { payload.value[0].sourceWithdrawal = false; }],
  ['extra payload', payload => { payload.registrationCache = []; }],
  ['unknown kind', payload => { payload.value[0].kind = 'other'; }],
  ['unknown input source', payload => { payload.value[0].input.source = 'legacy-bag'; }],
  ['extra input leaf', payload => { payload.value[0].input.targetId = 'A'; }],
  ['extra proof field', payload => { payload.value[0].proof.futureStatus = 'known'; }],
  ['proof type', payload => { payload.value[0].proof.recordType = 'skill'; }],
  ['missing human input leaf', payload => { delete payload.value[0].input.overrides; }],
]) test(`registration schema: rejects ${name} using animal-owned structural guards`, () => {
  const context = pair(), document = structuredClone(context.canonical.document);
  change(document.payload);
  assert.equal(isRegistrationInputDocument(document), false);
});

test('registration conversion: exact raw stays immutable, both sidecars compile once and the second O conversion is zero', () => {
  const context = fixture(), raw = original(context), before = canonicalJson(raw.document);
  const penalty = context.view.stage({ kind: 'legacy_automatic', payload: { scope: context.scope,
    field: 'formalExecutionPenalties', value: [{ playerId: 'A', delta: -1 }] } });
  context.records.sources.push(penalty);
  assert.equal(convert(context), true);
  assert.deepEqual(context.records.sources.slice(0, 2), [raw.reference, penalty]);
  assert.deepEqual(context.records.sources.slice(2).map(ref => ref.kind), ['penalty_inputs', 'registration_inputs', 'source_inputs']);
  const first = canonicalJson(context.records);
  assert.equal(convert(context), false);
  assert.equal(canonicalJson(context.records), first);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), before);
  assert.equal(contentHash(context.view.resolve(raw.reference)), raw.reference.documentHash);
  assert.equal(resolve(context).registrations.length, 1);
});

test('registration conversion: externalizes an explicitly old ledger without inventing admission or touching the raw', () => {
  const context = fixture(), value = ledger(context, { 'panda:use-A': {} });
  delete stored(context.input).records.observations;
  stored(context.input).live.ingestSettlementLedger = structuredClone(value);
  assert.equal(convert(context), true);
  const records = stored(context.input).observations;
  const raw = context.view.resolve(records.sources[0]);
  assert.deepEqual(raw.payload.value, value);
  assert.equal(Object.hasOwn(records, 'admissions'), false);
  assert.equal(Object.hasOwn(records, 'watermarks'), false);
  assert.equal(records.sources[1].kind, 'registration_inputs');
  assert.equal(convert(context), false);
});

test('registration winner: first kind+hash dedup then last parse-valid, [A,B,A] selects B; invalid tail does not replace B', () => {
  const context = fixture(), a = original(context, { 'panda:A': {} }), b = original(context, { 'panda:B': {} });
  context.records.sources.push(a.reference);
  original(context, {}, document => { document.payload.value = 'invalid-ledger'; });
  assert.equal(convert(context), true);
  const canonical = context.view.resolve(context.records.sources.find(reference => reference.kind === 'registration_inputs'));
  assert.deepEqual(canonical.payload.source, b.reference);
  assert.deepEqual(resolve(context).registrations.map(row => row.useId), ['B']);
  assert.equal(convert(context), false);
});

test('registration winner: obsolete malformed rule inputs are not merged or consulted after the final raw winner', () => {
  const context = fixture();
  original(context, { 'panda:obsolete': { initialized: true, manualOverrides: 'invalid-input' } });
  const winner = original(context, { 'viper:winner:0': { automatic: true } });
  assert.equal(convert(context), true);
  assert.deepEqual(context.view.resolve(context.records.sources.find(reference => reference.kind === 'registration_inputs')).payload.source, winner.reference);
  assert.deepEqual(resolve(context).registrations.map(row => row.useId), ['winner']);
});

test('registration duplicate refs are harmless, distinct canonical documents for one raw are a conflict', () => {
  const context = pair();
  context.records.sources.push(context.raw.reference, context.canonical.reference);
  assert.equal(resolve(context).registrations.length, 1);
  assert.equal(convert(context), false);
  compiled(context, context.raw, payload => { payload.value[0].withdrawn = true; });
  reject(context);
  assert.throws(() => convert(context), /conflicting compiled registration inputs/);
});

test('registration existing unique but different canonical rejects conversion rather than rewriting it', () => {
  const context = fixture(), raw = original(context);
  compiled(context, raw, payload => { payload.value[0].withdrawn = true; });
  assert.throws(() => convert(context), /compiled registration input differs/);
});

test('registration read: uses canonical values without recompile, rebinding, defaults or raw/proof mutation', () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': { initialized: true,
    manualOverrides: [{ playerId: 'A', delta: -1 }] } });
  const canonical = compiled(context, raw, payload => {
    payload.value[0].input.overrides[0].delta = -5;
    payload.value[0].proof.automatic = true;
    payload.value[0].proof.initialized = false;
  });
  const refs = structuredClone(context.records.sources), before = [raw, canonical].map(item => canonicalJson(item.document));
  context.view.commit();
  const result = resolve(context, context.repo);
  assert.deepEqual(result.registrations, canonical.document.payload.value);
  assert.equal(result.registrations[0].input.overrides[0].delta, -5);
  assert.ok(Object.isFrozen(result.registrations[0].input.overrides));
  const mutable = structuredClone(result.registrations);
  mutable[0].input.overrides[0].delta = 99;
  assert.deepEqual(context.records.sources, refs);
  for (const [index, item] of [raw, canonical].entries()) {
    assert.equal(canonicalJson(context.repo.resolve(item.reference)), before[index]);
    assert.equal(contentHash(context.repo.resolve(item.reference)), item.reference.documentHash);
  }
});

for (const [name, change] of [
  ['missing canonical', context => { context.records.sources = [context.raw.reference]; }],
  ['only canonical, missing raw ref', context => { context.records.sources = [context.canonical.reference]; }],
  ['bad canonical version', context => { context.records.sources = context.records.sources.filter(reference => reference.kind !== 'registration_inputs'); compiled(context, context.raw, payload => { payload.version = 2; }); }],
  ['bad source link', context => { context.records.sources = context.records.sources.filter(reference => reference.kind !== 'registration_inputs'); compiled(context, context.raw, payload => { payload.source.documentHash = 'f'.repeat(64); }); }],
  ['corrupt canonical reference kind', context => { context.records.sources[1] = { ...context.raw.reference, kind: 'registration_inputs' }; }],
]) test(`registration fail-closed: ${name} returns null with diagnostic, not []`, () => {
  const context = pair(); change(context); reject(context);
});

for (const key of ['roomId', 'roomRound', 'attemptId', 'gameUuid']) test(`registration fail-closed: canonical ${key} must exactly match original`, () => {
  const context = fixture(), raw = original(context);
  compiled(context, raw, payload => { payload.scope[key] = key === 'roomRound' ? 3 : 'other'; });
  reject(context);
});

for (const name of ['raw missing', 'raw and canonical missing', 'canonical only missing']) test(`registration fail-closed: ${name} repository body cannot become empty input`, () => {
  const context = pair(), empty = createObservationRepository();
  if (name === 'raw missing') { const view = empty.begin(); view.stage(context.canonical.document); view.commit(); }
  if (name === 'canonical only missing') context.records.sources = [context.canonical.reference];
  reject(context, empty);
});

for (const [name, makeReference, diagnostic] of [
  ['missing', () => ({ kind: 'legacy_automatic', documentHash: 'f'.repeat(64) }), 'observation_document_missing'],
  ['corrupt', context => ({ ...context.canonical.reference, kind: 'legacy_automatic' }), 'observation_document_invalid'],
]) for (const withKnownLedger of [false, true]) test(`registration fail-closed: unknown-field ${name} raw is not proof of an empty ledger; known=${withKnownLedger}`, () => {
  const context = pair(), reference = makeReference(context);
  context.records.sources = [...(withKnownLedger ? context.records.sources : []), reference];
  const result = reject(context);
  assert.ok(result.diagnostics.some(row => row.code === diagnostic && row.reference.documentHash === reference.documentHash));
});

test('registration absence: a complete unrelated original is not a ledger and remains []', () => {
  const context = fixture();
  context.records.sources.push(context.view.stage({ kind: 'legacy_automatic', payload: { scope: context.scope, field: 'combatEvents', value: [] } }));
  authoredSources(context);
  assert.deepEqual(resolve(context).registrations, []);
  assert.equal(convert(context), false);
});

test('registration fail-closed: claimed ledger with invalid original cannot turn into []', () => {
  const context = fixture(); original(context, {}, document => { document.payload.value = 'invalid'; });
  reject(context);
});

test('registration absence: no ledger means [], explicit null ledger compiles to [] with its original link', () => {
  const context = fixture();
  authoredSources(context);
  assert.deepEqual(resolve(context).registrations, []);
  assert.equal(convert(context), false);
  context.records.sources = context.records.sources.filter(reference => reference.kind !== 'source_inputs');
  const raw = original(context, {}, document => { document.payload.value = null; });
  assert.equal(convert(context), true);
  assert.deepEqual(resolve(context).registrations, []);
  assert.deepEqual(context.view.resolve(context.records.sources.find(reference => reference.kind === 'registration_inputs')).payload.source, raw.reference);
});

for (const precompiled of [false, true]) test(`registration real selected seal inherits same-attempt null UUID; precompiled=${precompiled}`, () => {
  const context = fixture(null), raw = original(context), rawBytes = canonicalJson(raw.document);
  const canonical = precompiled ? compiled(context, raw) : null;
  const snapshot = seal(context);
  assert.ok(context.records.sources.some(ref => ref.documentHash === raw.reference.documentHash));
  if (canonical) assert.ok(context.records.sources.some(ref => ref.documentHash === canonical.reference.documentHash));
  assert.equal(convert(context), !precompiled);
  const result = resolve(context);
  assert.equal(result.snapshot.digest, snapshot.digest);
  assert.equal(result.registrations.length, 1);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), rawBytes);
  const canonicalRef = context.records.sources.find(ref => ref.kind === 'registration_inputs');
  assert.equal(context.view.resolve(canonicalRef).payload.scope.gameUuid, null);
  assert.equal(convert(context), false);
});

for (const registrationKey of ['panda:scope-use', 'viper:scope-use:0']) for (const precompiled of [false, true])
  test(`registration complete inner null UUID retains ${registrationKey} through the real same-attempt seal; precompiled=${precompiled}`, () => {
    const context = fixture(null), raw = original(context, { [registrationKey]: {} });
    const originalScope = structuredClone(raw.document.payload.value.scope), before = canonicalJson(raw.document), reference = structuredClone(raw.reference);
    assert.deepEqual(originalScope, context.scope);
    assert.deepEqual(Object.keys(originalScope).sort(), ['attemptId', 'gameUuid', 'roomId', 'roomRound']);
    const canonical = precompiled ? compiled(context, raw) : null, snapshot = seal(context);
    assert.equal(snapshot.attemptId, originalScope.attemptId);
    assert.equal(snapshot.gameUuid, 'ingest-game');
    assert.equal(convert(context), !precompiled);
    const result = resolve(context), canonicalRef = context.records.sources.find(ref => ref.kind === 'registration_inputs');
    assert.equal(result.snapshot.digest, snapshot.digest);
    assert.equal(result.registrations.length, 1);
    assert.equal(result.registrations[0].registrationKey, registrationKey);
    assert.deepEqual(context.view.resolve(canonicalRef).payload.scope, originalScope);
    assert.deepEqual(context.view.resolve(canonicalRef).payload.source, reference);
    if (canonical) assert.deepEqual(canonicalRef, canonical.reference);
    assert.equal(canonicalJson(context.view.resolve(raw.reference)), before);
    assert.equal(contentHash(raw.document), reference.documentHash);
    assert.deepEqual(raw.reference, reference);
    assert.equal(convert(context), false);
  });

for (const mode of ['no selected snapshot', 'no admission', 'changed attempt']) test(`registration null UUID does not inherit with ${mode}`, () => {
  const context = fixture(null), raw = original(context); compiled(context, raw); seal(context);
  if (mode === 'no selected snapshot') delete context.records.watermarks.snapshot;
  if (mode === 'no admission') context.records.admissions = [];
  if (mode === 'changed attempt') {
    context.records.scope.attemptId = 'different';
    context.records.attempt = { id: 'different' };
  }
  reject(context);
});

for (const value of ['opaque', true, 7, []]) test(`registration compiler: truthy historical candidate ${JSON.stringify(value)} keeps presence without invented fields`, () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': value, 'viper:use-B:0': value });
  const rows = compileRegistrationInputDocument(raw.reference, raw.document).payload.value;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].input, { source: 'review-payload' });
  assert.equal(rows[1].source, 'legacy-registration');
  assert.equal(Object.hasOwn(rows[1], 'applied'), false);
  assert.equal(canonicalJson(context.view.resolve(raw.reference)), canonicalJson(raw.document));
});

for (const value of ['opaque', true, 7, []]) test(`registration compiler: truthy applied carrier ${JSON.stringify(value)} projects only original own coordinates`, () => {
  const context = fixture(), raw = original(context, { 'viper:use-A:0': { automatic: true, appliedValue: value } });
  const [row] = compileRegistrationInputDocument(raw.reference, raw.document).payload.value;
  assert.deepEqual(row.applied, {});
  assert.deepEqual(row.proof.appliedValue, value);
});

for (const key of [123, false, '', {}, []]) test(`registration compiler: original provenance recordId ${JSON.stringify(key)} is audit JSON, never the use coordinate`, () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': { key }, 'viper:use-B:0': { key } });
  const canonical = compiled(context, raw), result = resolve(context);
  assert.equal(isRegistrationInputDocument(canonical.document), true);
  assert.deepEqual(result.registrations.map(row => row.proof.recordId), [key, key]);
  assert.deepEqual(result.registrations.map(row => row.useId), ['use-A', 'use-B']);
  assert.deepEqual(context.view.resolve(raw.reference).payload.value.registrations, raw.document.payload.value.registrations);
});

for (const value of [7, true, { original: 'digest' }, []]) test(`registration compiler: original Viper binding leaves ${JSON.stringify(value)} remain uncoerced JSON`, () => {
  const context = fixture(), appliedValue = { requestId: value, hitIndex: value, gameRound: value, targetRank: value, targetId: value };
  const raw = original(context, { 'viper:use-A:0': { automatic: true, declarationDigest: value, appliedValue } });
  const canonical = compiled(context, raw), [candidate] = resolve(context).registrations;
  assert.equal(isRegistrationInputDocument(canonical.document), true);
  assert.deepEqual(candidate.declarationDigest, value);
  assert.deepEqual(candidate.applied, appliedValue);
  assert.deepEqual(candidate.proof.declarationDigest, value);
  assert.deepEqual(candidate.proof.appliedValue, appliedValue);
  assert.deepEqual(context.view.resolve(raw.reference).payload.value.registrations['viper:use-A:0'].appliedValue, appliedValue);
});

for (const [name, saved] of [
  ['numeric digest', { automatic: true, declarationDigest: 7, appliedValue: { gameRound: 4, targetRank: 2, targetId: 'B' } }],
  ['string game round', { automatic: true, appliedValue: { gameRound: '4', targetRank: 2, targetId: 'B' } }],
]) test(`registration Viper reader: original ${name} is declaration_changed, never coerced into a current binding`, () => {
  const context = fixture(), raw = original(context, { 'viper:use-A:0': saved }), canonical = compiled(context, raw);
  const inputs = resolve(context), [candidate] = inputs.registrations;
  context.input.observationInputs = inputs;
  const declaration = { id: 'use-A', kind: 'viper', payload: { gameRound: 4, targetRank: 2 } },
    review = { id: 'use-A', payload: { targetId: 'B' } }, diagnostics = [];
  const before = canonicalJson({ raw: raw.document, canonical: canonical.document, declaration, review, sources: context.records.sources });
  const [ruling] = viperAnimal.records.resolutions(context.input, declaration, {
    id: { useId: 'use-A' }, registration: candidate, review, diagnostic: row => diagnostics.push(row), readGameClock,
    readTargetBoard: () => assert.fail('A changed original binding must not be repaired from the current board'),
  });
  assert.equal(ruling.state, 'unknown');
  assert.equal(ruling.reason, 'declaration_changed');
  assert.equal(ruling.targetId, null);
  assert.equal(ruling.gameRound, 4);
  assert.equal(ruling.targetRank, 2);
  assert.deepEqual(ruling.provenance, candidate.proof);
  assert.deepEqual(diagnostics, []);
  assert.equal(canonicalJson({ raw: context.view.resolve(raw.reference), canonical: context.view.resolve(canonical.reference),
    declaration, review, sources: context.records.sources }), before);
  assert.deepEqual(candidate.applied, saved.appliedValue);
});

for (const [name, change] of [
  ['hitIndex', row => { row.hitIndex = 1; }], ['source', row => { row.source = 'unattested-automatic'; }],
  ['extra applied coordinate', row => { row.applied.generation = 1; }],
  ['applied carrier', row => { row.applied = 'opaque'; }], ['cached target', row => { row.targetId = 'B'; }],
]) test(`registration schema: Viper rejects ${name} while allowing only original value leaves`, () => {
  const context = fixture(), raw = original(context, { 'viper:use-A:0': { automatic: true, appliedValue: { targetId: null } } });
  const document = compileRegistrationInputDocument(raw.reference, raw.document);
  change(document.payload.value[0]);
  assert.equal(isRegistrationInputDocument(document), false);
});

for (const [name, value] of [
  ['manualOverrides', 'opaque'], ['manualOverrides', false], ['manualOverrides', { invalid: 'not-an-array' }],
  ['manualOverrides', [{ playerId: 'B', delta: 77, reason: 'invalid-delta' }]],
  ['manualSimultaneous', 'opaque'], ['manualSimultaneous', ['not-a-player']], ['manualSimultaneous', ['B', 'B']],
]) test(`registration compiler: invalid original Panda ${name}=${JSON.stringify(value)} is preserved for the real animal rule`, () => {
  const context = fixture(), raw = original(context, { 'panda:use-A': { initialized: true,
    manualOverrides: [], manualSimultaneous: [], [name]: value } });
  const canonical = compiled(context, raw), [candidate] = resolve(context).registrations;
  assert.equal(isRegistrationInputDocument(canonical.document), true);
  const key = name === 'manualOverrides' ? 'overrides' : 'simultaneousPlayerIds';
  assert.deepEqual(candidate.input[key], value);
  const instance = { instanceId: instanceIdFor('native', 'A', pandaAnimal.key), animalKey: pandaAnimal.key,
    selectedAnimalKey: pandaAnimal.key, owner: 'A', subject: 'A', origin: 'native' };
  const review = { id: candidate.useId, status: 'approved', abilityRef: { animalKey: pandaAnimal.key, playerId: 'A' } };
  stored(context.input).decisions.declarationReviews.push(review);
  const links = linkDeclarations(context.input, [instance], { animals: [pandaAnimal] });
  assert.deepEqual(links.links, []);
  assert.deepEqual(links.diagnostics, []);
  assert.equal(links.abilityReferences.length, 1);
  const [ruling] = pandaAnimal.records.resolutions(context.input, undefined,
    { id: links.abilityReferences[0], registration: candidate, review });
  assert.deepEqual(ruling[key], value);
  const ctx = { players: stored(context.input).players, params: pandaAnimal.params, scope: context.scope,
    records: stored(context.input).records, links, observations: { registrations: [candidate] },
    placement: { rankOf: () => ({ state: 'known', value: 1 }) } };
  assert.throws(() => pandaAnimal.emit({ instance, review }, ctx), { name: 'TypeError', message: 'Invalid panda ruling' });
  assert.deepEqual(context.view.resolve(raw.reference).payload.value.registrations['panda:use-A'][name], value);
});

test('registration fixture authoring pairs raw and canonical, replaces only its field, and resolves through the real repository', () => {
  const context = fixture(), value = ledger(context, { 'panda:use-A': { initialized: true, manualOverrides: [] } });
  const input = observationInputRoom(context.input, { scope: context.scope,
    automatic: { [field]: value, formalExecutionPenalties: [{ playerId: 'A', delta: -1 }] } }, context.repo);
  assert.deepEqual(stored(input).observations.sources.map(ref => ref.kind),
    ['legacy_automatic', 'legacy_automatic', 'registration_inputs', 'penalty_inputs', 'source_inputs']);
  assert.equal(input.observationInputs.registrations.length, 1);
  const retained = stored(input).observations.sources.filter(ref => ref.kind === 'penalty_inputs'
    || context.repo.resolve(ref).payload.field === 'formalExecutionPenalties');
  authorAutomaticField(input, field, ledger(context, { 'viper:use-B:0': { automatic: true } }), context.scope, context.repo);
  assert.deepEqual(input.observationInputs.registrations.map(row => row.useId), ['use-B']);
  assert.ok(retained.every(ref => stored(input).observations.sources.some(row => row.documentHash === ref.documentHash)));
  assert.equal(stored(input).observations.sources.filter(ref => ref.kind === 'registration_inputs').length, 1);
});

test('registration dispatch uses the supplied animal guard, and an explicit missing definition never falls back', () => {
  const context = pair(), document = structuredClone(context.canonical.document);
  document.payload.value = [{ kind: 'registration-probe', useId: 'use-probe', registrationKey: 'probe:use-probe',
    withdrawn: false, proof: { recordType: 'settlementRegistration', recordId: 'original-probe' }, measured: 7 }];
  let calls = 0;
  const probe = { key: 'registration-probe', records: { registrationInput(row) { calls++; return row.measured === 7; } } };
  assert.equal(isRegistrationInputDocument(document, { animals: [probe] }), true);
  assert.equal(calls, 1);
  assert.equal(isRegistrationInputDocument(document, { animals: [] }), false);
  assert.equal(isRegistrationInputDocument(context.canonical.document, { animals: [] }), false);
});
