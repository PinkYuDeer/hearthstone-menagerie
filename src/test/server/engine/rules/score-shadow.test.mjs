import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { calcSettlement } from '#server/engine/skills.mjs';
import { evaluateGolden, evaluateRoom, scoreInputDigest } from '#scripts/dev/rules/scores-evaluator.mjs';
import { createScoreShadow } from '#scripts/dev/rules/live-score-shadow.mjs';
import { main as compareScores } from '#scripts/dev/rules/compare-scores.mjs';
import { digest, gateCategory } from '#scripts/dev/rules/golden-recorder.mjs';
import { RULE_SET } from '#server/engine/rules/index.mjs';

// Source: checklist 2.7/B10, D3 archives, D9 unique actual killer. Every domain
// state is authored through public actions. Version edits explicitly model a
// persisted unsupported envelope; injected failures test observer transport.
const picks = { 0: 'elephant', 1: 'deer', 2: 'weasel', 3: 'koi',
  4: 'peacock', 5: 'owl', 6: 'mouse', 7: 'viper' };
function complete(overrides = {}) {
  const g = publicCombatGame({ picks: { ...picks, ...overrides } });
  g.start(); g.rankings(); return g;
}
function copying() {
  const g = publicCombatGame({ picks: { ...picks, 0: 'parrot' } });
  g.declare(0, { mode: 'copy', targetId: g.ids[1] });
  g.declare(0, { mode: 'use', targetId: g.ids[2] });
  g.start(); g.rankings(); return g;
}
// Public dog choice with no combat coverage: old scoring returns a preview,
// while the new engine must retain the real missing-fact diagnostic.
const missingCoverage = () => complete({ 0: 'dog' });
const golden = (room, kind = 'calcSettlement') => {
  const input = kind === 'calculateSkills' ? { replayInputVersion: 3, room: structuredClone(room) } : structuredClone(room);
  return { format: 'zoo-rules-golden-v1', kind, input,
    inputDigest: digest({ kind, input }), metadata: { source: 'public-actions' } };
};
function replay(saved) {
  const engine = new TournamentEngine(structuredClone(saved));
  const room = engine.getPrivateRoom(Object.keys(saved.rooms)[0]);
  return { engine, room };
}
function baseline(g) {
  const saved = g.engine.serialize(), old = replay(saved), observed = replay(saved);
  old.engine.calculateSkills(old.room);
  return { ...observed, expected: old.engine.serialize() };
}

test('scores original room: public ready state → both golden envelopes agree without mutating input', () => {
  const g = complete(), before = structuredClone(g.room()), record = golden(g.room());
  const direct = evaluateGolden(record), invocation = evaluateGolden(golden(g.room(), 'calculateSkills'));
  assert.equal(direct.audit.classification, 'ready');
  assert.deepEqual(invocation.output, direct.output);
  assert.equal(direct.output.results.length, g.ids.length);
  assert.equal(direct.audit.inputUnchanged, true);
  assert.equal(scoreInputDigest({ kind: record.kind, input: record.input }), record.inputDigest);
  assert.deepEqual(g.room(), before);
  assert.ok(direct.audit.derivation.scoreInputs.provenance.length > 0);
});

test('scores original room: unknown rankings block; implemented parrot copy is ready; isolated missing definition stays partial', () => {
  const pending = publicCombatGame({ picks }), incomplete = evaluateRoom(pending.room());
  assert.equal(incomplete.audit.classification, 'settlement-blocked');
  assert.equal(incomplete.output, undefined);
  assert.ok(incomplete.audit.blockers.missing.length > 0);
  const g = copying(), current = evaluateRoom(g.room());
  assert.equal(current.audit.classification, 'ready');
  assert.ok(current.audit.derivation.effects.some(row => row.source.origin === 'copy' && row.source.animalKey === 'deer'));
  // Deliberately incomplete ruleset exercises the evaluator's migration boundary.
  const partial = evaluateRoom(g.room(), { ruleSet: { ...RULE_SET,
    animals: RULE_SET.animals.filter(animal => animal.key !== 'parrot') } });
  assert.equal(partial.audit.classification, 'settlement-partial');
  assert.equal(partial.output, undefined);
  assert.equal(partial.audit.derivation.settlement.results, null);
  assert.ok(partial.audit.blockers.unmigrated.some(row => row.animalKey === 'parrot'));
});

test('scores D9: two public same-round killers of spider target → conflict retains both evidence sources', () => {
  const g = publicCombatGame({ picks: { ...picks, 0: 'spider' } });
  const requestId = g.declare(0, { targetId: g.ids[2] });
  g.start();
  const first = g.combat(1, 2, 6), second = g.combat(3, 2, 6);
  g.rankings();
  const result = evaluateRoom(g.room());
  assert.equal(result.audit.classification, 'settlement-blocked');
  assert.ok(result.audit.derivation.scoreInputs.provenance.some(row => row.useId === requestId));
  const conflicts = result.audit.blockers.conflicts.filter(row => row.query.kind === 'kill.cause' && row.query.key.victimId === g.ids[2]);
  assert.ok(conflicts.length > 0);
  const ids = conflicts.flatMap(row => row.refs.map(ref => ref.identity?.eventId ?? ref.identity?.id));
  assert.ok(ids.includes(first)); assert.ok(ids.includes(second));
  assert.equal(result.output, undefined);
});

test('scores saved boundary: workflow1 or changed checksum → explicit unsupported results without fallback', () => {
  const g = complete(), old = structuredClone(g.room()); old.workflowVersion = 1;
  const unsupported = evaluateRoom(old);
  assert.equal(unsupported.audit.classification, 'D3-unsupported');
  assert.equal(unsupported.output, undefined);
  const changed = evaluateGolden({ ...golden(g.room()), inputDigest: 'changed' });
  assert.equal(changed.audit.classification, 'input-digest-mismatch');
});

test('scores archive: public confirmed game → live derivation is skipped while saved scores stay unchanged', () => {
  const g = complete(); g.action(g.judge, 'finish_game');
  if (g.room().phase === 'postgame') g.action(g.judge, 'prepare_settlement',
    { skipPostgamePlayerIds: postgamePreparation(g.room()).waitingIds });
  g.action(g.judge, 'confirm_settlement');
  const before = structuredClone(g.room()), result = evaluateRoom(g.room(), { live: true });
  assert.equal(result.audit.classification, 'archived-read-only');
  assert.equal(result.audit.derivation, undefined);
  assert.deepEqual(g.room(), before);
});

test('shadow disabled: public old scoring → zero clone, candidate and log calls', () => {
  const g = baseline(complete()), resultToken = {}, calls = { clone: 0, evaluate: 0, write: 0, operation: 0 };
  const observer = createScoreShadow({ enabled: () => false,
    clone: () => { calls.clone++; throw new Error('unexpected clone'); },
    evaluate: () => { calls.evaluate++; throw new Error('unexpected evaluate'); },
    write: () => { calls.write++; } });
  const returned = observer.observe(g.room, () => { calls.operation++; g.engine.calculateSkills(g.room); return resultToken; });
  assert.strictEqual(returned, resultToken);
  assert.deepEqual(g.engine.serialize(), g.expected);
  assert.deepEqual(calls, { clone: 0, evaluate: 0, write: 0, operation: 1 });
});

test('shadow switch: only ZOO_RULES_SHADOW=1 → candidate runs; other values have zero calls', t => {
  const previous = process.env.ZOO_RULES_SHADOW, g = complete();
  t.after(() => { if (previous == null) delete process.env.ZOO_RULES_SHADOW; else process.env.ZOO_RULES_SHADOW = previous; });
  for (const value of [undefined, '0', 'true', '1']) {
    if (value == null) delete process.env.ZOO_RULES_SHADOW; else process.env.ZOO_RULES_SHADOW = value;
    let calls = 0;
    const observer = createScoreShadow({ evaluate: (input, options) => { calls++; return evaluateRoom(input, options); }, write: () => {} });
    observer.observe(g.room(), () => undefined);
    assert.equal(calls, value === '1' ? 1 : 0);
  }
});

test('shadow enabled: public old scoring → identical return, room and notices; evaluator sees frozen earlier snapshot', () => {
  const g = baseline(complete()), before = structuredClone(g.room), resultToken = {}, events = [];
  let snapshot, calls = 0;
  const observer = createScoreShadow({ enabled: () => true, write: event => events.push(event),
    evaluate: (input, options) => {
      calls++; snapshot = input;
      assert.ok(Object.isFrozen(input)); assert.ok(Object.isFrozen(input.current));
      assert.notStrictEqual(input, g.room);
      assert.throws(() => { input.current.skills.push({}); }, TypeError);
      return evaluateRoom(input, options);
    } });
  assert.strictEqual(observer.observe(g.room, () => { g.engine.calculateSkills(g.room); return resultToken; }), resultToken);
  assert.equal(calls, 1); assert.deepEqual(snapshot, before);
  assert.deepEqual(g.engine.serialize(), g.expected);
  assert.deepEqual(events, []);
});

test('shadow enabled: public old ranking rejection → same thrown error object and unchanged room/notices', () => {
  const fixture = publicCombatGame({ picks }), saved = fixture.engine.serialize();
  const g = replay(saved), old = replay(saved), events = [];
  assert.throws(() => old.engine.calculateSkills(old.room));
  let originalError;
  const observer = createScoreShadow({ enabled: () => true, write: event => events.push(event) });
  assert.throws(() => observer.observe(g.room, () => {
    try { g.engine.calculateSkills(g.room); }
    catch (error) { originalError = error; throw error; }
  }), error => error === originalError);
  assert.deepEqual(g.engine.serialize(), old.engine.serialize());
  assert.equal(events.length, 1);
  assert.equal(events[0].candidate.audit.classification, 'settlement-blocked');
  assert.ok(events[0].candidate.audit.derivation.needs.length > 0);
});

test('shadow candidate failure: evaluator throws → old success survives and diagnostic records evaluate stage', () => {
  const g = baseline(complete()), sentinel = {}, events = [];
  const observer = createScoreShadow({ enabled: () => true,
    evaluate: () => { throw new TypeError('injected evaluator failure'); }, write: event => events.push(event) });
  assert.strictEqual(observer.observe(g.room, () => { g.engine.calculateSkills(g.room); return sentinel; }), sentinel);
  assert.deepEqual(g.engine.serialize(), g.expected);
  assert.equal(events.length, 1); assert.equal(events[0].kind, 'observer-error');
  assert.equal(events[0].stage, 'evaluate');
});

test('shadow clone failure: snapshot or old-output clone throws → old operation still returns unchanged', () => {
  for (const failingCall of [1, 2]) {
    const g = baseline(complete()), sentinel = {}, events = [];
    let clones = 0, evaluations = 0;
    const observer = createScoreShadow({ enabled: () => true,
      clone: value => { if (++clones === failingCall) throw new TypeError('injected clone failure'); return structuredClone(value); },
      evaluate: () => { evaluations++; throw new Error('must not evaluate failed capture'); },
      write: event => events.push(event) });
    assert.strictEqual(observer.observe(g.room, () => { g.engine.calculateSkills(g.room); return sentinel; }), sentinel);
    assert.deepEqual(g.engine.serialize(), g.expected);
    assert.equal(evaluations, 0); assert.equal(events.length, 1);
    assert.equal(events[0].stage, failingCall === 1 ? 'capture' : 'outcome');
  }
});

test('shadow sink failure: logging and failure reporter throw → original legacy error retains identity', () => {
  const g = complete(), before = structuredClone(g.room()), original = Object.assign(new Error('legacy rejection'), { status: 409 });
  let writes = 0, reports = 0;
  const observer = createScoreShadow({ enabled: () => true,
    write: () => { writes++; throw new Error('injected I/O failure'); },
    onError: () => { reports++; throw new Error('injected reporter failure'); } });
  assert.throws(() => observer.observe(g.room(), () => { throw original; }), error => error === original);
  assert.deepEqual(g.room(), before); assert.equal(writes, 1); assert.equal(reports, 1);
});

test('shadow missing coverage: public dog choice → difference keeps every audit field and old scores/notices', () => {
  const g = baseline(missingCoverage()), events = [];
  const observer = createScoreShadow({ enabled: () => true, write: event => events.push(event) });
  observer.observe(g.room, () => g.engine.calculateSkills(g.room));
  assert.deepEqual(g.engine.serialize(), g.expected); assert.equal(events.length, 1);
  const event = events[0]; assert.equal(event.authoritative, false);
  assert.equal(event.candidate.audit.classification, 'settlement-blocked');
  assert.equal(event.candidate.output, undefined);
  assert.ok(event.candidate.audit.derivation.scoreInputs.provenance.length > 0);
  assert.ok(event.candidate.audit.blockers.missing.some(row => row.query?.kind === 'survival.killable'));
});

test('shadow default sink: diagnostic → JSONL is written under shared shadow/live directory', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-score-live-')), previous = process.env.ZOO_WORK_ROOT;
  process.env.ZOO_WORK_ROOT = directory;
  t.after(async () => {
    if (previous == null) delete process.env.ZOO_WORK_ROOT; else process.env.ZOO_WORK_ROOT = previous;
    await rm(directory, { recursive: true, force: true });
  });
  const g = missingCoverage(), observer = createScoreShadow({ enabled: () => true });
  observer.observe(g.room(), () => g.engine.calculateSkills(g.room()));
  const data = JSON.parse((await readFile(join(directory, 'logs', 'rule-engine', 'shadow', 'live', `scores-${process.pid}.jsonl`), 'utf8')).trim());
  assert.equal(data.kind, 'difference'); assert.equal(data.roomId, g.room().id);
  assert.equal(data.candidate.audit.classification, 'settlement-blocked');
  assert.equal(data.inputDigest, data.candidate.audit.inputDigest);
});

test('TournamentEngine shadow hook: exact switch 1 → direct product scoring logs audit with identical room and return; disabled writes nothing', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-score-product-'));
  const previousRoot = process.env.ZOO_WORK_ROOT, previousSwitch = process.env.ZOO_RULES_SHADOW;
  process.env.ZOO_WORK_ROOT = directory; delete process.env.ZOO_RULES_SHADOW;
  t.after(async () => {
    if (previousRoot == null) delete process.env.ZOO_WORK_ROOT; else process.env.ZOO_WORK_ROOT = previousRoot;
    if (previousSwitch == null) delete process.env.ZOO_RULES_SHADOW; else process.env.ZOO_RULES_SHADOW = previousSwitch;
    await rm(directory, { recursive: true, force: true });
  });
  // Public choice/start/rank actions author the snapshot before the switch
  // is enabled; no manual skill/evidence objects are created.
  const saved = missingCoverage().engine.serialize(), closed = replay(saved), opened = replay(saved);
  const closedReturn = closed.engine.calculateSkills(closed.room);
  const liveDirectory = join(directory, 'logs', 'rule-engine', 'shadow', 'live');
  await assert.rejects(stat(liveDirectory), { code: 'ENOENT' });
  process.env.ZOO_RULES_SHADOW = '1';
  const openedReturn = opened.engine.calculateSkills(opened.room);
  assert.strictEqual(openedReturn, closedReturn);
  assert.deepEqual(opened.engine.serialize(), closed.engine.serialize());
  const lines = (await readFile(join(liveDirectory, `scores-${process.pid}.jsonl`), 'utf8')).trim().split('\n');
  assert.equal(lines.length, 1);
  const event = JSON.parse(lines[0]);
  assert.equal(event.kind, 'difference'); assert.equal(event.roomId, opened.room.id);
  assert.equal(event.candidate.audit.classification, 'settlement-blocked');
  assert.equal(event.candidate.output, undefined);
  assert.ok(event.candidate.audit.blockers.missing.some(row => row.query?.kind === 'survival.killable'));
  assert.ok(event.candidate.audit.derivation.scoreInputs.provenance.length > 0);
  assert.deepEqual(event.legacy.output, { results: opened.room.current.skillResults, trace: opened.room.current.skillTrace });
});

test('scores wrapper: original ready/blocked/copied/D3 rooms → all input paths and full audit retained in denominator', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-score-corpus-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const corpus = join(directory, 'corpus'), output = join(directory, 'report');
  await mkdir(corpus);
  const old = structuredClone(complete().room()); old.workflowVersion = 1;
  const rooms = [complete().room(), publicCombatGame({ picks }).room(), copying().room(), old];
  for (const [index, room] of rooms.entries()) {
    const record = golden(room);
    try { record.output = calcSettlement(structuredClone(room)); }
    catch (error) { record.error = { name: error.name, status: error.status ?? null, category: gateCategory(error) }; }
    await writeFile(join(corpus, `${index}.json`), JSON.stringify(record));
  }
  const result = await compareScores([corpus, `--output=${output}`], { print: () => {} });
  assert.equal(result.total, rooms.length); assert.equal(result.readyEqual, 2);
  assert.equal(result.nonPassing, 2); assert.equal(result.allInputsAuthoritativeAndEqual, false);
  assert.deepEqual(result.classificationCounts, { ready: 2, 'settlement-blocked': 1, 'D3-unsupported': 1 });
  const audit = (await readFile(result.audit, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(audit.length, rooms.length); assert.ok(audit.every(row => row.sourcePaths.length === 1));
  const blocked = audit.find(row => row.audit.classification === 'settlement-blocked');
  assert.ok(blocked.audit.blockers.missing.length > 0);
  assert.ok(audit.some(row => row.audit.classification === 'ready'
    && row.audit.derivation.scoreInputs.provenance.some(use => use.origin === 'copy')));
  assert.equal(blocked.audit.derivation.settlement.results, null);
  await assert.rejects(compareScores([corpus, `--output=${output}`], { print: () => {} }));
});
