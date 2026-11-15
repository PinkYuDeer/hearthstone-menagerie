import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { exportArchivedGames } from '#scripts/dev/rules/export-archived-games.mjs';
import { workRoot } from '#scripts/maintenance/work-root.mjs';
import { inspectArchivedGame, reconstructArchivedGame } from '#scripts/dev/rules/archive-reconstruction.mjs';
import { compareArchivedResults } from '#scripts/dev/rules/archive-comparison.mjs';
import { createRoomFacts, deriveScores, RULE_SET } from '#server/engine/rules/index.mjs';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';
import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { secondRound, declare, complete, settle } from '#test/server/support/room.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const baseScores = [9, 7, 6, 5, 4, 3, 2, 1];
const keys = ['cat', 'rabbit', 'fox', 'weasel', 'peacock', 'goshawk', 'viper', 'parrot'];
const copy = structuredClone;
const at = '2026-11-06T12:00:00.000Z';
const scores = (order = ids) => order.map((playerId, index) => ({ playerId, rank: index + 1,
  baseScore: baseScores[index], skillScore: 0, adjustment: 0, penaltyScore: 0,
  finalScore: baseScores[index], note: '', trace: [] }));

// Pure archive reconstruction boundary: persisted snapshots, not a lifecycle
// fixture. Scenario produces the roster/choices. Authored archive DTOs let this
// boundary test missing/corrupted historical fields without forging room actions.
function archive() {
  const builder = scenario({ id: 'archive-only', matchRound: 1, ruleSet: RULE_SET }).players(ids);
  keys.forEach((key, index) => builder.pick(ids[index], key));
  const room = copy(builder.productRoom());
  const current = { ...room.current, records: { ...room.current.records,
    observations: { ...room.current.records.observations, scope: { roomId: room.id, roomRound: 1, attemptId: null, gameUuid: null } }, facts: { ...room.current.records.facts,
    physicalPlacements: [...ids], eliminationRounds: Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index])) } } };
  return { id: room.id, players: room.players, baseScores,
    rounds: [{ ...current, number: 1, rankings: [...ids], results: scores(),
      god: {}, confirmedAt: at }] };
}
function record(game, kind, key, value, suffix) {
  const room = { id: 'archive-only', roundNumber: game.number, phase: 'playing', players: ids.map(id => ({ id })), current: game };
  applyRuleFactAction(room, { type: 'record_rule_fact', kind, key, value, operationId: `archive-fixture-${suffix}` },
    { isJudge: true, name: 'synthetic judge' }, message => { throw new Error(message); }, { now: () => at, id: () => suffix });
}
const scope = { roomId: 'archive-only', roomRound: 1, attemptId: 'saved-attempt', gameUuid: 'saved-game' };
const pool = (overrides = {}) => ({ scope: { ...scope, ...overrides }, facts: [], snapshotDigest: 'synthetic', contextRevision: 1, sourceWatermarks: {} });
function savedInputs(game, { factPool = null, automatic = {}, savedScope = scope } = {}) {
  game.records.observations.scope = copy(savedScope);
  game.records.observations.attempt = { id: savedScope.attemptId };
  game.observationInputs = { scope: copy(savedScope), snapshot: null, directObservations: [], factPool, automatic, penalties: [], registrations: [], diagnostics: [],
    formal: savedScope.gameUuid === null ? {} : { version: 2, roomRound: game.number, gameUuid: savedScope.gameUuid } };
}
const excluded = (source, category) => {
  const before = copy(source), found = inspectArchivedGame(source, 0);
  assert.deepEqual(source, before);
  assert.equal(found.status, 'excluded');
  assert.equal(found.category, category);
  assert.equal(Object.hasOwn(found, 'record'), false);
  return found;
};

test('archive ready 1013/v2 → real current-engine results match, digest is canonical and input is unchanged', () => {
  const source = archive(), before = copy(source);
  const found = inspectArchivedGame(source, 0, { metadata: { fixture: 'synthetic' } });
  assert.equal(found.status, 'matched');
  assert.deepEqual(found.record.output.results, found.record.output.skillResults);
  assert.deepEqual(compareArchivedResults(source.rounds[0].results, found.record.output.results), []);
  assert.equal(found.record.inputDigest, createHash('sha256').update(JSON.stringify(canonical({ kind: 'calcSettlement', input: found.record.input }))).digest('hex'));
  assert.equal(found.record.metadata.fixture, 'synthetic');
  assert.deepEqual(source, before);
});

test('archive malformed saved result rows/traces → per-game invalid input with exact location, never empty trace', () => {
  const cases = [
    ...[null, 7, 'row', true, [], undefined].map(value => ({ change: game => { game.results[0] = value; }, field: 'results[0]' })),
    ...[null, 7, 'trace', {}, undefined].map(value => ({ change: game => { game.results[0].trace = value; }, field: 'results[0].trace' })),
    ...[null, 7, 'entry', true, [], undefined].map(value => ({ change: game => { game.results[0].trace = [value]; }, field: 'results[0].trace[0]' })),
  ];
  for (const { change, field } of cases) {
    const source = archive(); change(source.rounds[0]);
    const found = excluded(source, 'invalid-archived-input');
    assert.deepEqual(found.fields, [field]);
    assert.equal(found.issues[0].field, field);
    assert.equal(typeof found.issues[0].reason, 'string');
    assert.equal(Object.hasOwn(found, 'differences'), false);
  }
});

test('archive comparator malformed row/trace entry → structured shape difference on saved or computed side, no throw', () => {
  for (const side of ['saved', 'computed']) {
    for (const [field, value] of [['row', null], ['row', false], ['trace', null], ['entry', null], ['entry', 'bad']]) {
      const saved = scores(), computed = scores(), rows = side === 'saved' ? saved : computed;
      if (field === 'row') rows[0] = value;
      else rows[0].trace = field === 'entry' ? [value] : value;
      const before = copy({ saved, computed }), differences = compareArchivedResults(saved, computed);
      assert.equal(differences[0].category, 'invalid-result-shape');
      assert.equal(differences[0].side, side);
      assert.equal(differences[0].field, field === 'row' ? 'results[0]' : field === 'trace' ? 'results[0].trace' : 'results[0].trace[0]');
      assert.deepEqual({ saved, computed }, before);
    }
  }
});

test('archive saved nonzero results.adjustment → independent human input restored without changing archive', () => {
  const source = archive(), row = source.rounds[0].results.find(row => row.playerId === 'C');
  row.adjustment = 2.5; row.finalScore += row.adjustment;
  const before = copy(source), found = inspectArchivedGame(source, 0);
  assert.equal(found.status, 'matched');
  assert.equal(found.record.input.current.records.decisions.scoreAdjustments.C, 2.5);
  assert.equal(found.record.output.results.find(row => row.playerId === 'C').finalScore, row.finalScore);
  assert.deepEqual(source, before);
  assert.deepEqual(found.record.input, reconstructArchivedGame(source, 0));
});

test('archive prototype-named saved adjustment → restored as an own input without invoking object setters', () => {
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const source = archive(), game = source.rounds[0];
    source.players[0].id = id;
    game.rankings[0] = id; game.results[0].playerId = id;
    game.results[0].adjustment = 1.25; game.results[0].finalScore += 1.25;
    game.records.facts.physicalPlacements[0] = id;
    game.records.draft.picks = Object.fromEntries(Object.entries(game.records.draft.picks)
      .map(([key, value]) => [key === 'A' ? id : key, value]));
    const before = copy(source), input = reconstructArchivedGame(source, 0);
    assert.equal(Object.hasOwn(input.current.records.decisions.scoreAdjustments, id), true);
    assert.equal(input.current.records.decisions.scoreAdjustments[id], 1.25);
    assert.equal(Object.getPrototypeOf(input.current.records.decisions.scoreAdjustments), Object.prototype);
    assert.deepEqual(source, before);
  }
});

test('archive missing/non-finite/non-number saved adjustment → explicit missing/invalid input, never inferred from totals', () => {
  const absent = archive(); delete absent.rounds[0].results[0].adjustment;
  assert.deepEqual(excluded(absent, 'missing-archived-input').fields, ['results.adjustment']);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '0', null, {}, undefined]) {
    const source = archive(); source.rounds[0].results[0].adjustment = value;
    assert.deepEqual(excluded(source, 'invalid-archived-input').fields, ['results.adjustment']);
  }
});

test('archive physical rankings → stay separate from corrected derived rankings/results (human physical correction)', () => {
  const source = archive(), game = source.rounds[0], order = ['B', 'A', ...ids.slice(2)];
  record(game, 'placement.final', { playerId: 'A' }, { rank: 2 }, 'correct-A');
  record(game, 'placement.final', { playerId: 'B' }, { rank: 1 }, 'correct-B');
  record(game, 'eliminationRound', { playerId: 'A' }, { gameRound: 20 }, 'death-A');
  game.rankings = order; game.results = scores(order);
  const before = copy(source), input = reconstructArchivedGame(source, 0);
  assert.deepEqual(input.current.records.facts.physicalPlacements, ids);
  assert.equal(Object.hasOwn(input.current, 'rankings'), false);
  assert.equal(inspectArchivedGame(source, 0).status, 'matched');
  assert.deepEqual(source, before);
});

test('archive without physical rankings → never infer physical facts from archived rankings or result ranks', () => {
  const source = archive(), game = source.rounds[0];
  delete game.records.facts.physicalPlacements;
  const input = reconstructArchivedGame(source, 0);
  assert.equal(input.current.records.facts.physicalPlacements, undefined);
  assert.equal(Object.hasOwn(input.current, 'rankings'), false);
  for (const playerId of ids) assert.equal(createRoomFacts(input).get('placement.final', { playerId }).state, 'unknown');
  const found = excluded(source, 'missing-archived-evidence');
  assert.ok(found.needs.some(row => row.query.kind === 'placement.final'));
  assert.equal(Object.hasOwn(found, 'differences'), false);
});

test('old archive without physical rankings but explicit original manual facts → derive without fallback', () => {
  const source = archive(), game = source.rounds[0];
  delete game.records.facts.physicalPlacements;
  for (const [index, playerId] of ids.entries()) record(game, 'placement.final', { playerId }, { rank: index + 1 }, `rank-${playerId}`);
  const found = inspectArchivedGame(source, 0);
  assert.equal(found.status, 'matched');
  assert.equal(found.record.input.current.records.facts.physicalPlacements, undefined);
  assert.equal(Object.hasOwn(found.record.input.current, 'rankings'), false);
});

test('archive missing terminal → explicit missing evidence, never matched via injected calculate', () => {
  const source = archive(), game = source.rounds[0];
  delete game.records.facts.eliminationRounds.B;
  let calls = 0;
  const found = inspectArchivedGame(source, 0, { calculate: () => { calls++; return { results: game.results }; } });
  assert.equal(calls, 0);
  assert.equal(found.status, 'excluded');
  assert.equal(found.category, 'missing-archived-evidence');
  assert.equal(found.terminal.state, 'unknown');
});

test('archive two players temporarily corrected to one rank → conflict classification, not score mismatch', () => {
  const source = archive(), game = source.rounds[0];
  record(game, 'placement.final', { playerId: 'B' }, { rank: 1 }, 'conflicting-B');
  const found = excluded(source, 'conflicting-archived-evidence');
  assert.ok(found.needs.some(row => row.state === 'conflict'));
  assert.equal(Object.hasOwn(found, 'differences'), false);
});

test('archive blocked animal missing evidence → excluded before comparison', () => {
  const source = archive(), game = source.rounds[0];
  const authored = scenario({ matchRound: 1, ruleSet: RULE_SET }).players(ids).pick('A', 'fox')
    .declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved', id: 'archived-fox' }).productRoom();
  game.records.draft.picks.A = authored.current.records.draft.picks.A;
  game.records.declarations = copy(authored.current.records.declarations); game.records.decisions = copy(authored.current.records.decisions); game.records.receipts = copy(authored.current.records.receipts);
  const found = excluded(source, 'missing-archived-evidence');
  assert.ok(found.needs.length > 0);
});

test('archive diagnostics (duplicate accepted declaration identity) → explicit blocked derivation', () => {
  const source = archive(), game = source.rounds[0];
  const authored = scenario({ matchRound: 1, ruleSet: RULE_SET }).players(ids).pick('A', 'weasel')
    .declare('A', { targetId: 'H' }, { status: 'approved', id: 'ambiguous-use' }).productRoom();
  game.records.draft.picks.A = authored.current.records.draft.picks.A;
  // Corrupt persisted identity is intentional at the pure archive input boundary.
  game.records.declarations = copy(authored.current.records.declarations);
  game.records.declarations.uses = [copy(authored.current.records.declarations.uses[0]), copy(authored.current.records.declarations.uses[0])];
  game.records.decisions = copy(authored.current.records.decisions); game.records.receipts = copy(authored.current.records.receipts);
  const found = excluded(source, 'blocked-archived-derivation');
  assert.ok(found.diagnostics.some(row => row.code === 'ambiguous_use_id'));
});

test('archive pool scope alone → reconstruct identifiers from archive, not current companion or settings', () => {
  const source = archive(), game = source.rounds[0];
  savedInputs(game, { factPool: pool() });
  source.current = { records: { observations: { scope: { ...scope, attemptId: 'LIVE', gameUuid: 'LIVE' }, attempt: { id: 'LIVE' } } },
    observationInputs: { scope: { ...scope, attemptId: 'LIVE', gameUuid: 'LIVE' }, factPool: pool({ attemptId: 'LIVE' }),
      formal: { enabled: true, roomRound: 1, gameUuid: 'LIVE' } } };
  source.settings = { skunkDamageMode: 'single' }; source.god = { id: 'LIVE' };
  const before = copy(source), input = reconstructArchivedGame(source, 0);
  assert.deepEqual(input.observationInputs.formal, { version: 2, roomRound: 1, gameUuid: scope.gameUuid });
  assert.equal(input.current.records.observations.attempt.id, scope.attemptId);
  assert.deepEqual(input.settings, {}); assert.equal(input.god, null);
  assert.deepEqual(source, before);
});

test('archive pool original placement/elimination facts → real engine consumes only in-scope saved facts', () => {
  const source = archive(), game = source.rounds[0];
  delete game.records.facts.physicalPlacements; savedInputs(game, { factPool: pool() });
  game.observationInputs.factPool.facts = ids.map((playerId, index) => ({ kind: 'placement.final', key: { playerId }, state: 'known',
    value: { rank: index + 1 }, source: 'ingest_auto', refs: [] }));
  game.observationInputs.factPool.facts.push({ kind: 'eliminationRound', key: { playerId: 'B' }, state: 'known',
    value: { gameRound: 20 }, source: 'ingest_auto', refs: [] });
  assert.equal(inspectArchivedGame(source, 0).status, 'matched');
});

test('archive pool/old ledger/companion attempt inconsistent → conflicting archived scope', () => {
  for (const mismatch of ['roomId', 'roomRound', 'attemptId', 'gameUuid', 'companionAttemptId']) {
    const source = archive(), game = source.rounds[0];
    savedInputs(game, { automatic: { ingestCombatLedger: { scope: copy(scope) } },
      factPool: pool(mismatch === 'companionAttemptId' ? {} : { [mismatch]: mismatch === 'roomRound' ? 2 : 'different' }) });
    if (mismatch === 'companionAttemptId') game.records.observations.attempt.id = 'different';
    excluded(source, 'conflicting-archived-scope');
  }
});

test('archive incomplete pool/old ledger scope → missing input, not silently discarded', () => {
  for (const field of ['factPool', 'ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestSettlementLedger', 'scope']) {
    const source = archive(), game = source.rounds[0], incomplete = { roomId: source.id, roomRound: 1, attemptId: null };
    savedInputs(game, { savedScope: { ...scope, attemptId: null } });
    if (field === 'scope') game.records.observations.scope = incomplete;
    else if (field === 'factPool') game.observationInputs.factPool = { scope: incomplete };
    else game.observationInputs.automatic[field] = { scope: incomplete };
    excluded(source, 'missing-archived-input');
  }
});

test('archive manual ruleFacts scope → room/round/attempt checked; gameUuid attachment may differ', () => {
  const source = archive(), game = source.rounds[0];
  record(game, 'game.terminal', { kind: 'rules' }, { gameRound: 20 }, 'terminal-original');
  game.records.facts.entries[0].scope.gameUuid = 'later-attachment';
  assert.equal(inspectArchivedGame(source, 0).status, 'matched');
  for (const field of ['roomId', 'roomRound', 'attemptId']) {
    const wrong = copy(source); wrong.rounds[0].records.facts.entries[0].scope[field] = field === 'roomRound' ? 2 : 'different';
    excluded(wrong, 'conflicting-archived-scope');
    const missing = copy(source); delete missing.rounds[0].records.facts.entries[0].scope[field];
    excluded(missing, 'missing-archived-input');
  }
});

test('archive missing archived facts → cannot borrow source current facts, god identity or settings', () => {
  const source = archive(), game = source.rounds[0];
  delete game.records.facts.physicalPlacements;
  source.current = copy(game); source.current.rankings = [...ids]; source.current.records.facts.physicalPlacements = [...ids];
  record(source.current, 'game.terminal', { kind: 'rules' }, { gameRound: 20 }, 'live-terminal');
  source.god = { id: 'live-god' }; source.settings = { skunkDamageMode: 'single' };
  source.formalCompanion = { roomRound: 1, gameUuid: 'live-game' };
  const input = reconstructArchivedGame(source, 0);
  assert.deepEqual(input.current.records.facts.entries, []); assert.equal(input.formalCompanion, undefined);
  assert.equal(input.god, null); assert.deepEqual(input.settings, {});
  excluded(source, 'missing-archived-evidence');
});

test('archive god grant → identity comes only from saved god result, missing identity is excluded', () => {
  const source = archive(), game = source.rounds[0];
  const authored = scenario({ matchRound: 1, ruleSet: RULE_SET }).players(ids).god('cat', { bind: 'A' }).productRoom();
  game.god = copy(authored.current.god);
  game.records.draft.godAnimalKey = authored.current.records.draft.godAnimalKey;
  source.god = { id: 'LIVE' };
  excluded(source, 'missing-archived-input');
  game.godResult = { kind: 'god', playerId: 'archived-judge', judgeName: 'archived judge', automatic: false };
  const input = reconstructArchivedGame(source, 0);
  assert.equal(input.god.id, 'archived-judge');
  assert.equal(deriveScores(RULE_SET, input).instances.find(row => row.origin === 'symbiosis').owner, 'archived-judge');
});

test('archive unsupported versions → unsupported; malformed IDs/physical/result ranks → invalid input', () => {
  const other = archive(); other.rounds[0].records.draft.rulesVersion = 'other';
  assert.equal(inspectArchivedGame(other, 0).status, 'unsupported');
  for (const corrupt of [
    game => { game.rankings[1] = game.rankings[0]; },
    game => { game.records.facts.physicalPlacements[1] = game.records.facts.physicalPlacements[0]; },
    game => { game.results[1].playerId = game.results[0].playerId; },
    game => { game.results[1].rank = game.results[0].rank; },
    game => { game.results[0].rank = 9; },
    game => { game.results[0].rank = 1.5; },
    game => { game.results.pop(); },
  ]) {
    const source = archive(); corrupt(source.rounds[0]); excluded(source, 'invalid-archived-input');
  }
  const duplicateRoster = archive(); duplicateRoster.players.push(copy(duplicateRoster.players[0]));
  excluded(duplicateRoster, 'invalid-archived-input');
});

test('archive approved weasel original declaration → real engine preserves scored numeric and trace structure', () => {
  const source = archive(), game = source.rounds[0];
  const authored = scenario({ matchRound: 1, ruleSet: RULE_SET }).players(ids).pick('D', 'weasel')
    .declare('D', { targetId: 'H' }, { status: 'approved', id: 'saved-weasel' }).productRoom();
  game.records.declarations = copy(authored.current.records.declarations);
  game.records.decisions = copy(authored.current.records.decisions); game.records.receipts = copy(authored.current.records.receipts);
  for (const [playerId, delta] of [['D', 1], ['H', -1]]) {
    const row = game.results.find(row => row.playerId === playerId);
    row.skillScore = delta; row.finalScore += delta;
    row.trace = [{ playerId, sourceId: 'D', requestId: 'saved-weasel', animalKey: game.records.draft.picks.D, delta, effectRound: 20 }];
  }
  const found = inspectArchivedGame(source, 0);
  assert.equal(found.status, 'matched');
  assert.equal(found.record.output.results.find(row => row.playerId === 'D').skillScore, 1);
  assert.deepEqual(compareArchivedResults(game.results, found.record.output.results), []);
  const original = copy(source);
  for (const [field, value] of [['requestId', 'different-request'], ['delta', 2], ['sourceId', 'different-source'], ['effectRound', 19]]) {
    const changed = copy(original); changed.rounds[0].results.find(row => row.playerId === 'D').trace[0][field] = value;
    assert.ok(excluded(changed, 'archived-result-mismatch').differences.some(row => row.category === 'trace'));
  }
});

test('archive missing animal choice or malformed archived scope values → excluded rather than no-skill success', () => {
  const missingPick = archive(); delete missingPick.rounds[0].records.draft.picks.A;
  excluded(missingPick, 'missing-archived-input');
  const invalidPick = archive(); invalidPick.rounds[0].records.draft.picks.A = 'not-an-animal';
  excluded(invalidPick, 'invalid-archived-input');
  for (const value of [undefined, {}, false]) {
    const source = archive(); savedInputs(source.rounds[0], { factPool: pool({ gameUuid: value }) });
    excluded(source, 'invalid-archived-input');
  }
});

test('archive saved original manual facts with attempt but no ledger → require saved companionAttemptId, never infer it', () => {
  const source = archive(), game = source.rounds[0];
  savedInputs(game);
  record(game, 'game.terminal', { kind: 'rules' }, { gameRound: 20 }, 'terminal-attempt');
  assert.equal(inspectArchivedGame(source, 0).status, 'matched');
  game.records.observations.scope.attemptId = null; game.records.observations.attempt.id = null;
  game.observationInputs.scope.attemptId = null;
  excluded(source, 'conflicting-archived-scope');
  delete game.records.observations.scope.attemptId;
  excluded(source, 'missing-archived-input');
});

test('synthetic export copy → only matched archive emitted, blocked/unsupported remain report exclusions, calculate ignored', async () => {
  const parent = join(workRoot(), 'tmp', 'rule-engine');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 't39-archive-'));
  try {
    const backups = join(root, 'backups'); await mkdir(backups);
    const database = join(backups, 'pre-start-synthetic.sqlite'), db = new DatabaseSync(database);
    const source = archive(), blocked = copy(source.rounds[0]), unsupported = copy(source.rounds[0]);
    blocked.number = 2; blocked.records.observations.scope.roomRound = 2; delete blocked.records.facts.physicalPlacements;
    unsupported.number = 3; unsupported.records.observations.scope.roomRound = 3; unsupported.records.draft.rulesVersion = 'unsupported';
    source.rounds.push(blocked, unsupported);
    const badShapes = [
      game => { game.results[0] = null; }, game => { game.results[0] = false; },
      game => { game.results[0].trace = null; }, game => { game.results[0].trace = [null]; },
      game => { game.results[0].trace = ['bad']; },
    ];
    for (const change of badShapes) {
      const game = copy(source.rounds[0]); game.number = source.rounds.length + 1; game.records.observations.scope.roomRound = game.number; change(game); source.rounds.push(game);
    }
    const finalGood = copy(source.rounds[0]); finalGood.number = source.rounds.length + 1; finalGood.records.observations.scope.roomRound = finalGood.number; source.rounds.push(finalGood);
    const sourceBefore = copy(source);
    try {
      db.exec('CREATE TABLE rooms (id TEXT PRIMARY KEY, state TEXT NOT NULL)');
      db.prepare('INSERT INTO rooms (id, state) VALUES (?, ?)').run(source.id, JSON.stringify(source));
    } finally { db.close(); }
    const before = await readFile(database);
    let calls = 0;
    const report = await exportArchivedGames({ backupDirectory: backups, sharedRoot: root,
      calculate: () => { calls++; return { results: scores() }; }, reportName: 'synthetic' });
    assert.equal(calls, 0);
    assert.equal(report.archivedCount, 9); assert.equal(report.matchedCount, 2);
    assert.equal(report.excludedCount, 6); assert.equal(report.unsupportedCount, 1);
    assert.equal(report.games[1].category, 'missing-archived-evidence');
    assert.ok(report.games.slice(3, 8).every(row => row.status === 'excluded' && row.category === 'invalid-archived-input' && row.fields.length === 1));
    assert.equal(report.games.at(-1).status, 'matched');
    const storedReport = JSON.parse(await readFile(report.reportPath, 'utf8'));
    assert.equal(storedReport.archivedCount, 9); assert.equal(storedReport.games.length, 9);
    assert.deepEqual(source, sourceBefore);
    const emitted = JSON.parse(await readFile(join(report.output, report.games[0].file), 'utf8'));
    assert.equal(emitted.metadata.snapshotSha256, report.snapshot.sourceSha256);
    assert.deepEqual(compareArchivedResults(source.rounds[0].results, emitted.output.results), []);
    assert.deepEqual(await readFile(database), before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('archive ready with numeric/trace change → mismatch; only labels/notes/trace order are excluded', () => {
  const source = archive(); source.rounds[0].results[0].finalScore += 1;
  assert.ok(excluded(source, 'archived-result-mismatch').differences.some(row => row.field === 'finalScore'));
  const before = scores(), after = scores();
  before[0].trace = [{ playerId: 'A', requestId: 'saved', animalKey: 'cat', delta: 1, effectRound: 2, label: 'old' },
    { playerId: 'A', requestId: 'other', animalKey: 'cat', delta: 2, effectRound: 3 }];
  after[0].trace = copy(before[0].trace).reverse(); after[0].note = 'new'; after[0].trace[1].label = 'new';
  assert.deepEqual(compareArchivedResults(before, after), []);
  after[0].trace[0].delta += 1;
  assert.ok(compareArchivedResults(before, after).some(row => row.category === 'trace'));
});

// This positive receipt/archive fixture is produced through real authenticated
// room commands, including the settlement writer that omits derived obligations.
function executionArchive() {
  const s = secondRound(['cat', 'skunk', 'mouse', 'deer', 'weasel', 'spider', 'mandarin-duck', 'flamingo'], 'peacock');
  declare(s, { targetId: s.id(3) }, 'native', 1); s.start();
  const cat = declare(s, { gameRound: 1, effectiveRound: 2 }); complete(s, cat.id);
  settle(s); s.act('confirm_settlement');
  return { source: copy(resolvedObservationRoom(s.privateRoom(), s.observationRepository)), skunk: s.id(1) };
}

test('real archived reflection receipt → replay uses archived referees/policy only and preserves half-point reward', () => {
  const { source, skunk } = executionArchive(), game = source.rounds[1];
  assert.equal(Object.hasOwn(game, 'obligations'), false);
  assert.equal(game.results.find(row => row.playerId === skunk).skillScore, 0.5);
  // Root facts now belong to another game and must have no say over this archive.
  source.judges = [{ id: 'unrelated-live-judge' }]; source.betaTest = { fullCompanionTest: true };
  source.formalCompanion = { enabled: true, gameUuid: 'live-game', roomRound: 99 }; source.current = {};
  const before = copy(source), found = inspectArchivedGame(source, 1);
  assert.equal(found.status, 'matched'); assert.deepEqual(source, before);
  assert.equal(found.record.input.observationInputs.formal.enabled, false);
  assert.deepEqual(found.record.input.judges, game.records.decisions.referees.map(({ id }) => ({ id })));
  assert.equal(found.record.output.results.find(row => row.playerId === skunk).skillScore, 0.5);
  const without = copy(source); delete without.rounds[1].records.receipts.obligations;
  without.rounds[1].obligations = found.record.input.current.obligations;
  assert.deepEqual(reconstructArchivedGame(without, 1).current.obligations, {});
});

test('archive ledger context rejects missing referees, mixed policy, altered definition/generation and conflicting scope', () => {
  const { source } = executionArchive();
  const rowKey = Object.keys(source.rounds[1].records.receipts.obligations).find(key =>
    source.rounds[1].records.receipts.obligations[key].history.at(-1).definition?.kind === 'confirmExecution');
  assert.ok(rowKey);
  const cases = [
    [room => { delete room.rounds[1].records.decisions.referees; }, 'missing-archived-input', 'referees'],
    [room => { room.rounds[1].records.receipts.obligations[rowKey].generation++; }, 'invalid-archived-input', 'obligationRecords'],
    [room => { room.rounds[1].records.receipts.obligations[rowKey].history.at(-1).scope.roomRound = 99; }, 'conflicting-archived-scope', null],
    [room => { room.rounds[1].records.receipts.obligations[rowKey].history.at(-1).definition.content.mechanical = true; },
      'invalid-archived-input', 'obligationRecords'],
    [room => { const row = room.rounds[1].records.receipts.obligations[rowKey].history.at(-1);
      row.definition = defineObligation({ ...row.definition, content: { ...row.definition.content, mechanical: true } }); },
      'conflicting-archived-scope', 'obligationRecords.content.mechanical'],
  ];
  for (const [change, category, field] of cases) {
    const input = copy(source); change(input); const before = copy(input), found = inspectArchivedGame(input, 1);
    assert.equal(found.status, 'excluded'); assert.equal(found.category, category);
    if (field) assert.ok(found.fields.includes(field)); assert.deepEqual(input, before);
  }
});

test('duck trace selection annotation is excluded precisely; source ownership, endpoints and score remain contractual', () => {
  const saved = scores(), computed = scores();
  saved[0].trace = [{ playerId: 'A', requestId: 'duck', animalKey: 'mandarin-duck', delta: 1, effectRound: 24,
    duckBindings: [{ source: 'A', target: 'B', sources: [{ instanceId: 'native:A:mandarin-duck',
      animalKey: 'mandarin-duck', ownerId: 'A', subjectId: 'A', useId: 'duck', grantUseId: null }] }] }];
  computed[0].trace = copy(saved[0].trace);
  computed[0].trace[0].duckBindings[0].sources[0].selectedAnimalKey = 'mandarin-duck';
  assert.deepEqual(compareArchivedResults(saved, computed), []);
  for (const change of [row => { row.delta = 2; }, row => { row.duckBindings[0].target = 'C'; },
    row => { row.duckBindings[0].sources[0].ownerId = 'C'; }, row => { row.duckBindings[0].sources[0].grantUseId = 'grant'; }]) {
    const changed = copy(computed); change(changed[0].trace[0]);
    assert.ok(compareArchivedResults(saved, changed).some(row => row.category === 'trace'));
  }
});
