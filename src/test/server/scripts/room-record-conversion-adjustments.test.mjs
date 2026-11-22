import assert from 'node:assert/strict';
import test from 'node:test';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { convertDecisionsSection } from '#scripts/maintenance/room-record-conversion/decisions.mjs';
import { convertRoomRecords } from '#scripts/maintenance/room-record-conversion/convert-room-records.mjs';

const clone = structuredClone;
const own = (value, key) => Object.hasOwn(value, key);
const current = { label: 'original.current', sectionKind: 'current', roomRound: 2,
  room: { id: 'original', players: [{ id: 'A', active: false }, { id: 'B' }, { id: 'C' }, { id: 'D' }, { id: 'E' }, { id: 'F' }] } };
const archive = { label: 'original.rounds[0]', sectionKind: 'archive', roomRound: 2,
  room: { id: 'original', roundNumber: 2, players: [{ id: 'new-A', replaces: 'old-A' }], formerPlayers: [{ id: 'old-A' }] } };

// Handwritten original storage shapes; these helpers do not supply membership or repair inputs.
function inputFor(leaves, existing, extra = {}) {
  const section = { records: { draft: {}, declarations: {}, facts: {} }, ...clone(extra) };
  if (existing) section.records.decisions = clone(leaves);
  else for (const [key, value] of Object.entries(leaves)) section[key === 'scoreAdjustments' ? 'adjustments' : key === 'scoreNotes' ? 'notes' : key] = clone(value);
  return section;
}
function secondPass(section, options, discarded) {
  const before = clone(section), audit = clone(discarded);
  assert.equal(convertDecisionsSection(section, { ...options, discarded }), false);
  assert.deepEqual(section, before);
  assert.deepEqual(discarded, audit);
}
function refuses(section, options, pattern) {
  const before = clone(section), discarded = [{ original: true }];
  assert.throws(() => convertDecisionsSection(section, { ...options, discarded }), pattern);
  assert.deepEqual(section, before, 'failed preflight must not partially normalize J, reviews or old leaves');
  assert.deepEqual(discarded, [{ original: true }]);
}

test('J scores normalize finite scalar/alias values and nullish notes once, preserving complete original objects', () => {
  const adjustments = { A: 0, B: { delta: 0, amount: 9, adjustment: 8, note: 'nested B', originalAudit: { at: null } },
    C: { delta: null, amount: -0.25, adjustment: 9, note: 'nested C' },
    D: { delta: null, amount: null, adjustment: 0.5, note: null }, E: { amount: 2, note: '' } };
  const notes = { A: '', B: '', C: null, F: 'notes only' };
  for (const existing of [false, true]) {
    const section = inputFor({ scoreAdjustments: adjustments, scoreNotes: notes }, existing), discarded = [];
    assert.equal(convertDecisionsSection(section, { ...current, discarded }), true);
    assert.deepEqual(section.records.decisions, { scoreAdjustments: { A: 0, B: 0, C: -0.25, D: 0.5, E: 2 },
      scoreNotes: { A: '', B: '', C: 'nested C', F: 'notes only', E: '' } });
    assert.equal(own(section.records.decisions.scoreAdjustments, 'F'), false, 'notes-only never manufactures a 0 adjustment');
    const prefix = existing ? ['records', 'decisions', 'scoreAdjustments'] : ['adjustments'];
    for (const id of ['B', 'C', 'D', 'E']) {
      assert.deepEqual(discarded.find(row => row.path.join('.') === [...prefix, id].join('.'))?.value, adjustments[id]);
    }
    assert.equal(discarded.find(row => row.path.at(-1) === 'C' && row.path.at(-2) === (existing ? 'scoreNotes' : 'notes'))?.value, null);
    assert.equal(own(section, 'adjustments'), false);
    assert.equal(own(section, 'notes'), false);
    secondPass(section, current, discarded);
  }
});

test('J score alias and note priority never coerce, skip a defined zero or expose prototype-key defaults', () => {
  const players = [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: '__proto__' }, { id: 'constructor' }];
  const leaves = { scoreAdjustments: Object.fromEntries([
    ['A', { delta: 0, amount: 'shadowed invalid', note: { shadowed: true } }],
    ['B', { delta: null, amount: 0, adjustment: 'shadowed invalid' }], ['C', -0],
    ['__proto__', { adjustment: -0.125 }], ['constructor', 0.125],
  ]), scoreNotes: { A: '', B: '' } };
  for (const existing of [false, true]) {
    const section = inputFor(leaves, existing), options = { ...current, room: { players } }, discarded = [];
    assert.equal(convertDecisionsSection(section, { ...options, discarded }), true);
    const decisions = section.records.decisions;
    assert.deepEqual(Object.entries(decisions.scoreAdjustments), [['A', 0], ['B', 0], ['C', -0], ['__proto__', -0.125], ['constructor', 0.125]]);
    assert.deepEqual(decisions.scoreNotes, { A: '', B: '' });
    assert.equal(Object.getPrototypeOf(decisions.scoreAdjustments), Object.prototype);
    assert.equal(Object.is(decisions.scoreAdjustments.C, -0), true);
    secondPass(section, options, discarded);
  }
});

test('J scores retain missing/empty leaves and do not manufacture notes from missing or null nested notes', () => {
  for (const existing of [false, true]) for (const [leaves, expected] of [
    [{}, {}], [{ scoreAdjustments: {} }, { scoreAdjustments: {} }], [{ scoreNotes: {} }, { scoreNotes: {} }],
    [{ scoreNotes: { A: '' } }, { scoreNotes: { A: '' } }],
    [{ scoreAdjustments: { A: { delta: -1, note: null }, B: { delta: 1 } } }, { scoreAdjustments: { A: -1, B: 1 } }],
    [{ scoreAdjustments: { A: { amount: 1, note: 'old nested' } } },
      { scoreAdjustments: { A: 1 }, scoreNotes: { A: 'old nested' } }],
  ]) {
    const section = inputFor(leaves, existing), discarded = [];
    const changed = !existing || JSON.stringify(leaves) !== JSON.stringify(expected);
    assert.equal(convertDecisionsSection(section, { ...current, discarded }), changed);
    assert.deepEqual(section.records.decisions, expected);
    secondPass(section, current, discarded);
  }
  for (const existing of [false, true]) {
    const section = inputFor({ scoreAdjustments: {}, scoreNotes: {} }, existing);
    assert.equal(convertDecisionsSection(section, { sectionKind: 'archive', label: 'empty without membership' }), !existing);
    assert.deepEqual(section.records.decisions, { scoreAdjustments: {}, scoreNotes: {} });
  }
});

test('J score invalid values and maps reject atomically without stripping approval evidence', () => {
  const invalid = [null, undefined, NaN, Infinity, -Infinity, '1', true, [], {}, { note: 'no value' },
    { delta: '1', amount: 2 }, { delta: NaN, amount: 2 }, { delta: null, amount: null, adjustment: null }];
  for (const existing of [false, true]) {
    for (const value of invalid) {
      const leaves = { scoreAdjustments: { A: { delta: 1, note: 'first original' }, B: value } };
      if (existing) leaves.declarationReviews = [{ id: 'original-review', status: 'approved', automatic: true }];
      const section = inputFor(leaves, existing);
      if (!existing) section.skills = [{ id: 'original-review', status: 'approved', automatic: true }];
      refuses(section, current, /original.current: invalid adjustment B/);
    }
    for (const note of [null, undefined, 0, false, {}, []]) {
      refuses(inputFor({ scoreAdjustments: { A: 1 }, scoreNotes: { A: note } }, existing), current, /invalid score note A/);
      if (note != null) refuses(inputFor({ scoreAdjustments: { A: { delta: 1, note } } }, existing), current, /invalid score note A/);
    }
    for (const field of ['scoreAdjustments', 'scoreNotes']) for (const value of [null, undefined, [], 0, 'old']) {
      refuses(inputFor({ [field]: value }, existing), current, /invalid (scoreAdjustments|scoreNotes|adjustments|notes) map/);
    }
  }
  for (const value of [undefined, 0, 1, false, true, '', 'original', [], [{ original: true }]]) {
    const section = inputFor({}, false, { results: [{ playerId: 'A', adjustment: 777 }], rankings: ['A'] });
    section.records.decisions = clone(value);
    section.adjustments = { A: { amount: 1, note: 'must not reextract' } };
    section.skills = [{ id: 'original-review', status: 'approved', automatic: true }];
    for (const sectionKind of ['current', 'archive']) {
      for (let pass = 0; pass < 2; pass++) refuses(section, { ...current, sectionKind }, /original.current: invalid decisions/);
    }
  }
  for (const value of [null, {}]) {
    const section = inputFor({}, false);
    section.records.decisions = value;
    secondPass(section, current, []);
    secondPass(section, { ...current, sectionKind: 'archive' }, []);
  }
});

test('existing J score/review upgrade is all-or-nothing and leaves frozen outputs and other record classes untouched', () => {
  const section = { records: { draft: { original: null }, declarations: { uses: [{ id: 'original' }] }, facts: { original: true },
    receipts: { obligations: { signed: { digest: 'original-digest' } } }, observations: { scope: { original: true } },
    decisions: { declarationReviews: [{ id: 'review', status: 'approved', automatic: true, resolvedAt: 'original-time' }],
      scoreAdjustments: { A: { amount: -0.5, note: 'historical', originalAudit: [null] } }, other: { original: true } } },
  adjustments: { A: 99 }, notes: null, skills: [{ id: 'not-to-reextract' }],
  results: [{ playerId: 'different', adjustment: 999, note: 'not source' }], rankings: ['different'], godResult: null };
  const before = clone(section), discarded = [];
  assert.equal(convertDecisionsSection(section, { ...current, discarded }), true);
  const expected = clone(before);
  expected.records.decisions.scoreAdjustments = { A: -0.5 };
  expected.records.decisions.scoreNotes = { A: 'historical' };
  expected.records.decisions.declarationReviews = [{ id: 'review', status: 'approved', reviewAuthority: 'system',
    resolvedAt: 'original-time', approvedAt: 'original-time' }];
  assert.deepEqual(section, expected);
  secondPass(section, current, discarded);
  const failed = clone(before);
  failed.records.decisions.declarationReviews.push({ id: 'bad', reviewAuthority: null });
  refuses(failed, current, /invalid reviewAuthority/);
});

test('current J membership is the original unique string roster, including inactive members, never saved results or lineage', () => {
  for (const existing of [false, true]) {
    const valid = inputFor({ scoreAdjustments: { A: 1 } }, existing, { results: [{ playerId: 'not-A' }], rankings: ['not-A'] });
    assert.equal(convertDecisionsSection(valid, current), !existing);
    assert.equal(valid.records.decisions.scoreAdjustments.A, 1);
    refuses(inputFor({ scoreAdjustments: { 'old-A': 1 } }, existing, { results: [{ playerId: 'old-A' }], rankings: ['old-A'] }),
      { ...archive, sectionKind: 'current' }, /unknown adjustment player old-A/);
    for (const players of [undefined, [], [{ id: '' }], [{ id: 1 }], [{ id: 'A' }, { id: 'A' }], [{ id: 1 }, { id: '1' }],
      [{ id: 'A' }].concat(Array(1))]) {
      refuses(inputFor({ scoreAdjustments: { A: 1 } }, existing), { ...current, room: { players } }, /invalid current players/);
    }
    refuses(inputFor({ scoreNotes: { stranger: 'not member' } }, existing), current, /unknown adjustment player stranger/);
    const god = inputFor({ scoreAdjustments: { 'god-room': 1 } }, existing);
    assert.equal(convertDecisionsSection(god, { ...current, room: { ...current.room, god: { id: 'god-room' } } }), !existing);
    assert.equal(god.records.decisions.scoreAdjustments['god-room'], 1, 'the God seat is scored, so it may be adjusted');
  }
});

test('archive J membership uses only the original saved results/rankings set and survives later roster replacement', () => {
  const saved = { results: [{ playerId: 'old-A', rank: 'not membership data', adjustment: 999, note: 'never infer' }],
    rankings: ['old-A'], godResult: { original: true } };
  for (const existing of [false, true]) for (const proof of [saved, { results: saved.results }, { rankings: saved.rankings },
    { results: null, rankings: saved.rankings }]) {
    const section = inputFor({ scoreAdjustments: { 'old-A': { amount: -0.5 } }, scoreNotes: { 'old-A': '' } }, existing, proof);
    const frozen = clone(proof), discarded = [];
    assert.equal(convertDecisionsSection(section, { ...archive, discarded }), true);
    assert.deepEqual(section.records.decisions.scoreAdjustments, { 'old-A': -0.5 });
    for (const [key, value] of Object.entries(frozen)) assert.deepEqual(section[key], value);
    secondPass(section, archive, discarded);
  }
  const reversed = inputFor({ scoreAdjustments: { 'old-A': 0 } }, false,
    { results: [{ playerId: 'old-A' }, { playerId: 'old-B' }], rankings: ['old-B', 'old-A'] });
  assert.equal(convertDecisionsSection(reversed, archive), true, 'only unique membership sets, not rank/order or 8-player shape');
  for (const existing of [false, true]) {
    refuses(inputFor({ scoreAdjustments: { 'new-A': 1 } }, existing, saved), archive, /unknown adjustment player new-A/);
    for (const proof of [{}, { results: null, rankings: null }]) {
      const section = inputFor({ scoreAdjustments: { 'old-A': 1 } }, existing, proof);
      section.records.draft.picks = { 'old-A': 'cat' };
      section.records.facts.physicalPlacements = ['old-A'];
      refuses(section, { ...archive, room: { ...archive.room, players: [{ id: 'old-A' }], rounds: [saved] } }, /missing archive players/);
    }
    for (const proof of [
      { results: [{ playerId: 'old-A' }], rankings: ['new-A'] },
      { results: [{ playerId: 'old-A' }, { playerId: 'old-A' }] }, { rankings: ['old-A', 'old-A'] },
      { results: [] }, { rankings: [] }, { results: {} }, { rankings: 'old-A' },
      { results: [{ playerId: 1 }] }, { rankings: [1] }, { rankings: [1, '1'] }, { rankings: [''] },
      { results: [{ playerId: 'old-A' }], rankings: [] }, { rankings: ['old-A'].concat(Array(1)) },
    ]) refuses(inputFor({ scoreAdjustments: { 'old-A': 1 } }, existing, proof), archive, /invalid archive|conflicting archive players/);
  }
});

test('J conversion requires explicit current/archive context and never infers it from labels, phase or round equality', () => {
  for (const sectionKind of [undefined, null, 'finished', 'rounds']) {
    refuses(inputFor({}, false), { ...current, sectionKind }, /missing or invalid sectionKind/);
  }
  const section = inputFor({ scoreAdjustments: { 'old-A': 1 } }, false, { rankings: ['old-A'] });
  assert.equal(convertDecisionsSection(section, { ...archive, label: 'looks.current', room: { ...archive.room, phase: 'finished' } }), true);
});

test('room orchestrator supplies current/archive identity explicitly and preserves original frozen outputs without DB access', () => {
  const input = { id: 'original', roundNumber: 2, phase: 'finished', players: [{ id: 'new-A' }], formerPlayers: [{ id: 'old-A' }],
    current: { adjustments: { 'new-A': { amount: 0.25 } } },
    rounds: [{ number: 2, adjustments: { 'old-A': { delta: -0.5, note: 'original' } },
      results: [{ playerId: 'old-A', adjustment: 777 }], rankings: ['old-A'], godResult: { original: null } }],
    totals: { 'old-A': 777 }, betaGameAttempts: [{ original: { adjustments: { mustNotConvert: true } } }] };
  const original = clone(input), sourceView = createObservationRepository().begin();
  const first = convertRoomRecords(input, { sourceView });
  assert.deepEqual(input, original);
  assert.deepEqual(first.room.current.records.decisions, { scoreAdjustments: { 'new-A': 0.25 } });
  assert.deepEqual(first.room.games[0].records.decisions, { scoreAdjustments: { 'old-A': -0.5 }, scoreNotes: { 'old-A': 'original' } });
  for (const key of ['results', 'rankings', 'godResult']) assert.deepEqual(first.room.games[0][key], original.rounds[0][key]);
  assert.equal(Object.hasOwn(first.room, 'totals'), false);
  assert.deepEqual(Object.keys(first.room.current), ['records']);
  assert.deepEqual(first.room.meta.discardedAttempts, original.betaGameAttempts);
  const second = convertRoomRecords(first.room, { sourceView });
  assert.equal(second.changed, false);
  assert.deepEqual(second.room, first.room);
  assert.deepEqual(second.discarded, []);
});
