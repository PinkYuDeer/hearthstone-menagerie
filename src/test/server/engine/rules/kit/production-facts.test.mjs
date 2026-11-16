import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { until } from '#server/engine/rules/kernel/windows.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { applyProductionFact, createProductionFacts, productionFactRecord } from '#test/server/engine/rules/kit/production-facts.mjs';

const players = 'ABCDEFGH'.split('');
const at = '2026-11-14T17:45:00.000Z';
function fixture() {
  let nextFact = 0, nextOperation = 0;
  const room = { id: 'fact-command-fixture', meta: { phase: 'playing', gameNumber: 2 },
    players: players.map(id => ({ id })), games: [], current: { records: { receipts: createReceiptRecords(), decisions: createDecisionRecords(),  facts: createFactRecords() } } };
  const judge = { isJudge: true, name: 'Fact command judge' };
  const write = (payload, actor = judge) => applyProductionFact(room,
    { operationId: `production-fact-operation-${++nextOperation}`, ...payload }, actor,
    { now: () => at, id: () => `production-fact-${++nextFact}` });
  const record = (kind, key, value) => write({ type: 'record_rule_fact', kind, key, value });
  return { room, judge, write, record, read: options => createProductionFacts(room, options) };
}

// This is the fact-command handler boundary. Sessions, room setup, declarations
// and lifecycle commands must come from the separate production-command fixture.
test('production fact record writes the real audit ledger and a fresh shipped reader snapshots it', () => {
  const f = fixture(), before = f.read();
  const payload = { type: 'record_rule_fact', kind: 'game.terminal', key: { kind: 'rules' }, value: { gameRound: 12 } };
  const untouched = structuredClone(payload), result = f.write(payload);
  assert.deepEqual(payload, untouched);
  assert.deepEqual(result, { changed: true, factId: 'production-fact-1' });
  const row = productionFactRecord(f.room, result.factId);
  assert.equal(row.status, 'accepted'); assert.equal(row.authority, 'human'); assert.equal(row.version, 1);
  assert.deepEqual(row.scope, { roomId: f.room.id, roomRound: 2, attemptId: null, gameUuid: null });
  assert.deepEqual(row.history[0].actor, { role: 'judge', name: f.judge.name });
  assert.equal(row.createdAt, at); assert.equal(row.history[0].operationId, f.room.current.records.receipts.ruleFactOperations[0].id);
  assert.equal(before.get('game.terminal', { kind: 'rules' }).state, 'unknown');
  const actual = f.read().get('game.terminal', { kind: 'rules' });
  assert.equal(actual.state, 'known'); assert.equal(actual.value, 12); assert.equal(actual.source, 'human');
  assert.ok(actual.refs.some(ref => ref.identity.factId === result.factId));
  row.value.gameRound = 99; row.history.length = 0;
  assert.equal(productionFactRecord(f.room, result.factId).value.gameRound, 12);
  assert.equal(productionFactRecord(f.room, result.factId).history.length, 1);
  assert.equal(productionFactRecord(f.room, 'not-a-ledger-id'), null);
  assert.equal(Object.hasOwn(f.room.current, 'scenarioFacts'), false);
});

test('production corrections and withdrawals require the real ledger ID, version and reason', () => {
  const f = fixture(), { factId } = f.record('game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const first = f.read();
  f.write({ type: 'revise_rule_fact', factId, version: 1, key: { kind: 'rules' }, value: { gameRound: 14 },
    note: 'Observed two additional rounds' });
  assert.equal(first.get('game.terminal', { kind: 'rules' }).value, 12);
  assert.equal(f.read().get('game.terminal', { kind: 'rules' }).value, 14);
  assert.equal(productionFactRecord(f.room, factId).version, 2);
  const corrected = structuredClone(f.room);
  assert.throws(() => f.write({ type: 'withdraw_rule_fact', factId, version: 1, note: 'Stale edit' }), { status: 409 });
  assert.throws(() => f.write({ type: 'withdraw_rule_fact', factId, version: 2 }), { status: 400 });
  assert.deepEqual(f.room, corrected);
  f.write({ type: 'withdraw_rule_fact', factId, version: 2, note: 'The terminal observation was withdrawn' });
  assert.equal(productionFactRecord(f.room, factId).status, 'withdrawn');
  assert.equal(productionFactRecord(f.room, factId).history.length, 3);
  assert.equal(f.read().get('game.terminal', { kind: 'rules' }).state, 'unknown');
});

test('operation replay stays idempotent and duplicate coordinates never manufacture a conflict', () => {
  const f = fixture(), payload = { type: 'record_rule_fact', kind: 'game.terminal', key: { kind: 'rules' },
    value: { gameRound: 12 }, operationId: 'same-production-operation-0001' };
  const first = f.write(payload), recorded = structuredClone(f.room);
  assert.deepEqual(f.write(payload), { changed: false, factId: first.factId });
  assert.deepEqual(f.room, recorded);
  assert.throws(() => f.write({ ...payload, value: { gameRound: 13 } }), { status: 409 });
  assert.throws(() => f.record('game.terminal', { kind: 'rules' }, { gameRound: 13 }), { status: 409 });
  assert.deepEqual(f.room, recorded);
  assert.equal(f.read().get('game.terminal', { kind: 'rules' }).state, 'known');
});

test('the real command rejects unauthorized, stale-scope, malformed and derived inputs without writes', () => {
  const f = fixture();
  delete f.room.current.records.facts.entries;
  const input = { type: 'record_rule_fact', kind: 'game.terminal', key: { kind: 'rules' },
    value: { gameRound: 12 } }, before = structuredClone(f.room);
  assert.throws(() => f.write(input, { isJudge: false, name: 'Player' }), { status: 403 });
  assert.throws(() => f.write({ ...input, expectedScope: { roomId: f.room.id, roomRound: 1, attemptId: null } }), { status: 409 });
  assert.throws(() => f.write({ ...input, operationId: 'short' }), { status: 400 });
  assert.throws(() => f.write({ ...input, state: 'known' }), { status: 400 });
  assert.throws(() => f.write({ ...input, value: { gameRound: 12, state: 'conflict' } }), { status: 400 });
  assert.throws(() => f.write({ ...input, value: 12 }), { status: 400 });
  for (const kind of ['kill.first', 'kill.cause', 'execution.confirmed', 'custom.fact'])
    assert.throws(() => f.record(kind, {}, {}), { status: 400 });
  assert.deepEqual(f.room, before);
  f.room.meta.phase = 'finished';
  assert.throws(() => f.write(input), { status: 409 });
  assert.equal(f.room.current.records?.facts?.entries, undefined);
});

test('shipped keys, normalization and dependency restrictions are retained rather than replaced', () => {
  const f = fixture(), { factId } = f.record('tribe.count', { playerId: 'A', gameRound: 8, tribes: ['机械', '恶魔'] },
    { opponentId: 'B', selfCount: 3, opponentCount: 1 });
  const key = productionFactRecord(f.room, factId).key;
  assert.deepEqual(key.tribes, ['恶魔', '机械']);
  const facts = f.read();
  assert.equal(facts.definitions.length, FACT_DEFINITIONS.length);
  for (const definition of facts.definitions) {
    const shipped = FACT_DEFINITIONS.find(row => row.kind === definition.kind);
    assert.equal(definition.read, shipped.read); assert.equal(definition.keys, shipped.keys);
    assert.equal(definition.readCoverage, shipped.readCoverage);
  }
  assert.equal(facts.get('tribe.count', key).state, 'known');
  assert.equal(facts.list('tribe.count', until(12), { playerId: 'A' }).value.length, 1);
  assert.throws(() => f.read({ uses: ['game.terminal'] }).get('tribe.count', key), /Undeclared fact dependency/);
  assert.throws(() => f.read({ catalog: [] }), /cannot be overridden/);
  assert.throws(() => f.read({ read: () => ({ state: 'known', value: 999 }) }), /cannot be overridden/);
});

test('production coverage closes real empty lists and real kills derive cause and first-kill proofs', () => {
  const empty = fixture(), window = until(12);
  assert.equal(empty.read().list('damage', window, { playerId: 'A' }).state, 'unknown');
  empty.record('kill.coverage', { playerId: 'A', metric: 'damage', fromRound: 1, throughRound: 12 },
    { closed: true, complete: true, noTrigger: true });
  const noKills = empty.read().list('damage', window, { playerId: 'A' });
  assert.equal(noKills.state, 'known'); assert.deepEqual(noKills.value, []);
  const f = fixture();
  f.record('game.terminal', { kind: 'rules' }, { gameRound: 12 });
  const { factId } = f.record('kill', { victimId: 'B', gameRound: 8 },
    { killerId: 'A', lethal: true, alivePlayerIds: players });
  f.record('kill.coverage', { playerId: 'A', metric: 'kills', fromRound: 1, throughRound: 12 },
    { closed: true, complete: true, noTrigger: false });
  const cause = f.read().get('kill.cause', { victimId: 'B' });
  assert.equal(cause.state, 'known'); assert.equal(cause.value.killerId, 'A');
  const first = f.read({ uses: ['kill.first'] }).get('kill.first', { playerId: 'A' });
  assert.equal(first.state, 'known'); assert.equal(first.value.gameRound, 8);
  assert.ok(cause.refs.some(ref => ref.identity.factId === factId));
  const event = f.read().get('kill', { victimId: 'B', gameRound: 8 }).value;
  assert.equal(event.id, JSON.stringify(['kill', 'B', 8]));
  assert.notEqual(event.id, factId, 'a projected physical event ID is not its ledger ID');
});

test('the five simple animal migrations need only real placement facts and an explicit delayed terminal', () => {
  for (const animal of ['deer', 'mouse', 'monkey', 'koi', 'weasel']) {
    const f = fixture();
    for (const [index, playerId] of players.entries()) f.record('placement.final', { playerId }, { rank: index + 1 });
    assert.equal(f.read().get('placement.final', { playerId: 'D' }).value, 4, animal);
    assert.equal(f.read().get('game.terminal', { kind: 'rules' }).state, 'unknown', animal);
    const { factId } = f.record('game.terminal', { kind: 'rules' }, { gameRound: 9 });
    assert.equal(f.read().get('game.terminal', { kind: 'rules' }).value, 9, animal);
    f.write({ type: 'withdraw_rule_fact', factId, version: 1, note: 'Remove only the delayed terminal dependency' });
    assert.equal(f.read().get('placement.final', { playerId: 'D' }).value, 4, animal);
    assert.equal(f.read().get('game.terminal', { kind: 'rules' }).state, 'unknown', animal);
  }
});

test('the fact helper loads no animal and preserves an explicitly imported one-animal closure', () => {
  const script = `
    import { registerHooks } from 'node:module';
    const loaded = new Set();
    registerHooks({ load(url, context, next) {
      if (url.includes('/rules/animals/')) loaded.add(url.split('/').at(-1));
      return next(url, context);
    } });
    const { createFactRecords } = await import('#server/engine/room/records/facts.mjs');
    const { createReceiptRecords } = await import('#server/engine/room/records/receipts.mjs');
    const { applyProductionFact, createProductionFacts } = await import('#test/server/engine/rules/kit/production-facts.mjs');
    if (loaded.size) throw new Error('Fact helper loaded animals: ' + [...loaded]);
    const { default: elephant } = await import('#server/engine/rules/animals/elephant.mjs');
    const { createRuleSet } = await import('#server/engine/rules/ruleset.mjs');
    const room = { id: 'one-animal', meta: { phase: 'playing', gameNumber: 1 }, players: [{id:'A'}], current: { records: { receipts: createReceiptRecords(), facts: createFactRecords() } }, games: [] };
    applyProductionFact(room, { type: 'record_rule_fact', kind: 'eliminationRound', key: {playerId:'A'},
      value: {gameRound:12}, operationId: 'one-animal-fact-operation-0001' }, {isJudge:true,name:'Judge'},
      { now: () => '${at}', id: () => 'one-animal-ledger-id' });
    const rules = createRuleSet([elephant]);
    console.log(JSON.stringify({ loaded: [...loaded], animals: rules.animals.map(row=>row.key),
      death: createProductionFacts(room).get('eliminationRound',{playerId:'A'}).value }));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout.trim()), { loaded: ['elephant.mjs'], animals: ['elephant'], death: 12 });
});
