/** Stage 01 performance baseline. Synthetic memory only; stdout JSONL, no writes.
 * Run: node scripts/dev/rules/command-timing.mjs
 *      node scripts/dev/rules/command-timing.mjs --full-game[=N]  (stage 07 task 4)
 * Business: twenty real judge clock-fact revisions per animal in settlement.
 * RoomEngine currently registers no business commands: report those as skipped.
 * The separately labelled synthetic_record_note_probe is NOT a business command.
 * Timing runs first without an inspector or derive wrapper. Counting uses fresh
 * engines and a Debugger function-call breakpoint on the actual deriveScores
 * function object. This is invocation counting, not code/test coverage.
 * The independent --full-game mode drives one whole game through the real
 * RoomEngine and DemoController public actions, times every engine.action call
 * and prints per-command JSONL plus count/mean/median/p90/max/derive totals.
 */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Session } from 'node:inspector';
// Check before importing production modules: golden hooks execute at import time.
for (const key of ['ZOO_RULES_GOLDEN_DIR', 'ZOO_RULES_GOLDEN_REPLAY', 'NODE_V8_COVERAGE'])
  if (process.env[key]) throw new Error(`${key} must be unset: baseline must not activate external recording/coverage`);
const [{ TournamentEngine }, { RoomEngine }, { deriveScores }, { RULE_SET },
  { animalKeyFor, legacyIdFor, RULES_VERSION, WORKFLOW_VERSION }] = await Promise.all([
  import('#server/engine/tournament.mjs'), import('#server/engine/room/engine.mjs'),
  import('#server/engine/rules/kernel/derive.mjs'), import('#server/engine/rules/bootstrap.mjs'),
  import('#server/engine/rules/ruleset.mjs'),
]);

const COUNT = 20;
const ANIMALS = ['elephant', 'pufferfish', 'rooster', 'skunk'];
const AT = '2026-11-07T12:00:00.000Z';
const IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const TOKEN = 'synthetic-timing-judge';
const PROBE = 'synthetic_record_note_probe';
const emit = row => process.stdout.write(`${JSON.stringify(row)}\n`);
const sessions = () => ({ [TOKEN]: { token: TOKEN, id: 'J', name: 'Synthetic Judge', role: 'judge' } });
const options = () => ({ now: () => AT, randomInt: () => 0, id: (() => {
  let next = 0; return () => `synthetic-timing-event-${++next}`;
})() });

function fact(room, id, kind, key, value) {
  return { id, kind, key, value, scope: { roomId: room.id, roomRound: room.roundNumber, attemptId: null },
    status: 'accepted', authority: 'human', version: 1, createdAt: AT, history: [] };
}
function use(id, playerId, animalKey, payload = {}, extra = {}) {
  return { id, playerId, ownerId: playerId, actorType: 'player', roleId: legacyIdFor(animalKey),
    kind: 'use', status: 'approved', createdAt: AT, resolvedAt: AT, payload,
    replies: [], judgeUpdates: [], ...extra };
}
function specimen(animalKey) {
  const rankings = animalKey === 'rooster' ? [...IDS] : animalKey === 'pufferfish'
    ? [...IDS.slice(1), 'A'] : ['B', 'C', 'D', 'E', 'F', 'A', 'G', 'H'];
  const mainDeath = animalKey === 'pufferfish' ? 8 : 16;
  const deaths = Object.fromEntries(rankings.slice(1).map((id, index) => [id,
    id === 'A' ? mainDeath : 20 - index]));
  if (animalKey === 'rooster') deaths.H = 10;
  const filler = ['mouse', 'deer', 'weasel', 'monkey', 'viper', 'flamingo', 'owl'];
  const room = { id: `timing-${animalKey}`, title: `Synthetic ${animalKey} baseline`, joinCode: 'ABCDEF',
    judgeName: 'Synthetic Judge', judgeSessionToken: TOKEN, workflowVersion: WORKFLOW_VERSION,
    phase: 'settlement', revision: 0, roundNumber: 2, plannedRounds: 3, createdAt: AT,
    baseScores: [9, 7, 6, 5, 4, 3, 2, 1], orderBasis: 'total',
    settings: { animalRulesVersion: RULES_VERSION, godWorkflowVersion: 2, draftWorkflowVersion: 3 },
    players: IDS.map((id, index) => ({ id, name: `Synthetic ${id}`, seat: index + 1,
      sessionToken: `synthetic-player-${id}`, membership: 'active', connected: true, number: index + 1 })),
    judges: [{ id: 'J', name: 'Synthetic Judge', joinedAt: AT }], formerPlayers: [],
    seatHistory: {}, offlineDepartures: {}, rounds: [], betaGameAttempts: [],
    totals: Object.fromEntries(IDS.map(id => [id, 0])), winnerIds: [],
    current: { rulesVersion: RULES_VERSION, draftWorkflowVersion: 3, draftTurnId: null,
      lockedPickIds: [...IDS], bans: {}, banConfirmed: {}, picks: { A: legacyIdFor(animalKey),
        ...Object.fromEntries(IDS.slice(1).map((id, index) => [id, legacyIdFor(filler[index])])) },
      banOrder: [], pickOrder: [...IDS], physicalRankings: [...rankings], rankings,
      eliminationRounds: deaths, adjustments: {}, notes: {},
      god: { borrowedRoleId: null, boundPlayerId: null, effectStartRound: 1 },
      skills: [], combatEvents: [], combatReports: [], battleReports: [], damageReports: [],
      postgameCombatChecks: [], achievementReports: [], notices: [], skillResults: [], skillTrace: [], godResult: null,
      ruleFacts: [], ruleFactOperations: [], settlementFacts: [], settlementFactOperations: [] } };
  // Native passives are genuine selected animals. Their approved legacy input
  // also represents the pre-cutover engine's automatic passive record.
  room.current.skills.push(use(`main-${animalKey}`, 'A', animalKey,
    animalKey === 'elephant' ? { gameRound: mainDeath } : animalKey === 'skunk' ? { targetId: 'A' } : {},
    animalKey === 'skunk' ? { declarationPhase: 'pre' } : { automatic: true, automaticReason: 'passive' }));
  room.current.skills.push(use('deer-source', 'C', 'deer', { targetId: 'A' }));
  room.current.combatEvents.push({ id: 'synthetic-kill', killerId: 'B', victimId: 'A',
    gameRound: mainDeath, lethal: true, damage: 5, createdAt: AT });
  if (animalKey === 'rooster') room.current.combatEvents = [{ id: 'synthetic-rooster-kill',
    killerId: 'A', victimId: 'H', gameRound: 10, lethal: true, damage: 12, createdAt: AT }];
  room.current.ruleFacts = [fact(room, 'clock', 'game.clock', {}, { gameRound: 20, phase: 'complete' }),
    ...rankings.map((playerId, index) => fact(room, `placement-${playerId}`, 'placement.final', { playerId }, { rank: index + 1 })),
    ...Object.entries(deaths).map(([playerId, gameRound]) => fact(room, `death-${playerId}`, 'eliminationRound', { playerId }, { gameRound })),
    fact(room, 'terminal', 'game.terminal', { kind: 'rules' }, { gameRound: 20 })];
  if (animalKey === 'pufferfish') {
    room.current.ruleFacts.push(fact(room, 'next-recruit-board', 'board.recruitStart', { gameRound: 9 }, {
      players: [...IDS.slice(1), 'A'].map((playerId, index) => ({ playerId, place: index + 1, health: playerId === 'A' ? 0 : 30 - index })) }));
  }
  if (animalKey === 'rooster') {
    room.current.ruleFacts.push(fact(room, 'terminal-armor', 'armor.terminal', { playerId: 'A', gameRound: 20 }, { armor: 3 }));
    room.current.battleReports.push({ id: 'rooster-armor-report', skillRequestId: 'main-rooster', playerId: 'A', ownerId: 'A',
      actorType: 'player', roleId: legacyIdFor('rooster'), metric: 'armored_win', gameRound: 20, armor: 3,
      status: 'approved', createdAt: AT, resolvedAt: AT });
  }
  for (const event of room.current.combatEvents) if (event.lethal)
    assert.equal(deaths[event.victimId], event.gameRound, 'physical death register must agree with lethal combat');
  const deathOrder = rankings.slice(1).map(id => deaths[id]);
  for (let index = 1; index < deathOrder.length; index++)
    assert.ok(deathOrder[index] <= deathOrder[index - 1], 'physical placement must not reverse elimination chronology');
  return room;
}

function describeSpecimen(animal) {
  const input = specimen(animal), derivation = deriveScores(RULE_SET, input);
  const instances = derivation.instances.filter(instance => instance.animalKey === animal);
  assert.ok(instances.length, `${animal}: fixture must instantiate its actual animal rules`);
  const instanceIds = new Set(instances.map(instance => instance.instanceId));
  const effects = derivation.effects.filter(effect => instanceIds.has(effect.source?.instanceId));
  assert.ok(effects.length || derivation.blasts.length, `${animal}: fixture must exercise a real animal effect or blast`);
  emit({ type: 'specimen', animal, phase: input.phase, physicalRankings: input.current.physicalRankings,
    eliminationRounds: input.current.eliminationRounds, declaredAnimals: input.current.skills.map(use => animalKeyFor(use.roleId)),
    animalInstances: instances.length, animalEffects: effects.length, blasts: derivation.blasts.length,
    needs: derivation.needs.map(row => ({ kind: row.query.kind, reason: row.reason })),
    diagnostics: derivation.diagnostics.map(row => row.code), settlementState: derivation.settlement.state,
    limitation: 'partial synthetic fact set; performance probe does not claim settlement readiness' });
}

function legacyEngine(animal) {
  // Direct synthetic input avoids constructor normalization and its untimed
  // repairs. Only the real action() and its public snapshot are measured.
  const engine = new TournamentEngine({ sessions: sessions() }, { autoConfirmScoreSkills: false });
  const room = specimen(animal);
  engine.rooms[room.id] = room;
  return engine;
}
function roomEngine(animal, probe, wrappedDerive) {
  const room = specimen(animal);
  const commands = probe ? [{ type: PROBE, authority: ['judge'], phases: ['settlement'],
    recordPaths: ['current.notes'], write: (previous, payload) => ({ patch: {
      'current.notes': { ...previous.current.notes, A: payload.note } } }) }] : [];
  return new RoomEngine({ sessions: sessions(), rooms: { [room.id]: room } },
    { ...options(), commands, ...(wrappedDerive ? { derive: wrappedDerive } : {}) });
}
function revision(engine, id) {
  return engine instanceof TournamentEngine ? engine.rooms[id].revision : engine.getPrivateRoom(id).revision;
}
function payload(index, probe = false) {
  return probe ? { type: PROBE, note: `Synthetic probe note ${index + 1}` }
    : { type: 'revise_rule_fact', operationId: `synthetic-clock-revision-${String(index + 1).padStart(3, '0')}`,
      factId: 'clock', version: index + 1, key: {}, value: { gameRound: 20, phase: 'complete' },
      note: `Synthetic clock confirmation ${index + 1}` };
}
function missingBusiness(error) {
  return error?.status === 400 && error.message === '未知操作';
}
function runSequence(engine, animal, kind, meter = null) {
  const id = `timing-${animal}`, rows = [];
  for (let index = 0; index < COUNT; index++) {
    const command = payload(index, kind === 'synthetic-probe');
    command.revision = revision(engine, id);
    const before = meter?.value ?? 0, start = performance.now();
    try {
      engine.action(id, TOKEN, command);
      rows.push({ index: index + 1, status: 'ok', elapsedMs: performance.now() - start,
        deriveCalls: meter ? meter.value - before : null });
    } catch (error) {
      if (!(engine instanceof RoomEngine) || kind !== 'business' || !missingBusiness(error)) throw error;
      rows.push({ index: index + 1, status: 'skipped', elapsedMs: null,
        deriveCalls: meter ? meter.value - before : null, skipReason: 'business-command-not-registered: revise_rule_fact' });
    }
  }
  return rows;
}
async function inspectorCounter() {
  const session = new Session(); session.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params,
    (error, result) => error ? reject(error) : resolve(result)));
  const meter = { value: 0 }, key = '__zooCommandTimingDeriveScores';
  assert.equal(Object.hasOwn(globalThis, key), false);
  Object.defineProperty(globalThis, key, { configurable: true, value: deriveScores });
  let breakpointId, pauseError;
  const paused = message => {
    if (message.params.hitBreakpoints?.includes(breakpointId)) meter.value += 1;
    else pauseError = new Error(`Unexpected debugger pause: ${message.params.reason}`);
    session.post('Debugger.resume', {}, error => { if (error) pauseError = error; });
  };
  try {
    await post('Debugger.enable');
    const { result } = await post('Runtime.evaluate', { expression: `globalThis.${key}` });
    assert.ok(result.objectId, 'deriveScores must have a debugger function object');
    ({ breakpointId } = await post('Debugger.setBreakpointOnFunctionCall', { objectId: result.objectId }));
    session.on('Debugger.paused', paused);
    const before = meter.value;
    deriveScores(RULE_SET, specimen('elephant'));
    assert.equal(meter.value - before, 1, 'function-call counter calibration must count exactly one direct real derivation');
    if (pauseError) throw pauseError;
    return { meter, assertHealthy() { if (pauseError) throw pauseError; }, async close() {
      try { await post('Debugger.removeBreakpoint', { breakpointId }); await post('Debugger.disable'); }
      finally { session.off('Debugger.paused', paused); session.disconnect(); delete globalThis[key]; }
    } };
  } catch (error) {
    session.off('Debugger.paused', paused); session.disconnect(); delete globalThis[key]; throw error;
  }
}

async function main() {
  emit({ type: 'method', syntheticOnly: true, commandsPerSeries: COUNT,
    timing: 'first pass; fresh engines; no inspector or derive wrapper; action() only, excluding setup/revision lookup',
    count: 'second pass; fresh engines; Debugger.setBreakpointOnFunctionCall(actual deriveScores object); calibration=1',
    newProbeCount: 'options.derive wrapper delegates real deriveScores; cross-checked against inspector per action',
    coverageCollected: false, writes: 'stdout only; in-memory synthetic engines; no test helpers or databases',
    limitation: 'new production command registry is empty; business rows skip; synthetic probe is not migrated business' });
  for (const animal of ANIMALS) describeSpecimen(animal);
  const timing = new Map();
  for (const animal of ANIMALS) for (const [engineName, kind] of [['legacy', 'business'], ['room', 'business'], ['room', 'synthetic-probe']]) {
    const engine = engineName === 'legacy' ? legacyEngine(animal) : roomEngine(animal, kind === 'synthetic-probe');
    timing.set(`${animal}/${engineName}/${kind}`, runSequence(engine, animal, kind));
  }
  const counter = await inspectorCounter();
  const counts = new Map();
  try {
    for (const animal of ANIMALS) for (const [engineName, kind] of [['legacy', 'business'], ['room', 'business'], ['room', 'synthetic-probe']]) {
      const wrapped = { value: 0 };
      const engine = engineName === 'legacy' ? legacyEngine(animal) : roomEngine(animal, kind === 'synthetic-probe',
        kind === 'synthetic-probe' ? (set, room) => { wrapped.value += 1; return deriveScores(set, room); } : null);
      const wrappedBefore = wrapped.value;
      const rows = runSequence(engine, animal, kind, counter.meter);
      counter.assertHealthy();
      if (kind === 'synthetic-probe') {
        assert.equal(wrapped.value - wrappedBefore, COUNT);
        for (const row of rows) assert.equal(row.deriveCalls, 1, `${animal}/${row.index}: ordinary probe must derive exactly once`);
      }
      counts.set(`${animal}/${engineName}/${kind}`, rows);
    }
  } finally { await counter.close(); }
  for (const [key, timed] of timing) {
    const [animal, engine, kind] = key.split('/'), counted = counts.get(key);
    for (const [index, row] of timed.entries()) {
      assert.equal(row.status, counted[index].status);
      emit({ type: 'command', animal, engine, kind, command: kind === 'synthetic-probe' ? PROBE : 'revise_rule_fact',
        ...row, deriveCalls: counted[index].deriveCalls });
    }
    const passed = timed.filter(row => row.status === 'ok'), skipped = timed.length - passed.length;
    const averageMs = passed.length ? passed.reduce((sum, row) => sum + row.elapsedMs, 0) / passed.length : null;
    emit({ type: 'summary', animal, engine, kind, executed: passed.length, skipped, averageMs,
      deriveCalls: counted.map(row => row.deriveCalls),
      ...(skipped ? { skipReason: timed.find(row => row.status === 'skipped').skipReason } : {}) });
  }
}
// ---- independent full-game scenario (stage 07 task 4) ---------------------
const fullGameArg = process.argv.slice(2).find(value => value === '--full-game' || value.startsWith('--full-game='));
function seeded(seed) {
  return () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
}
function percentile(sorted, ratio) {
  if (!sorted.length) return null;
  const rank = Math.ceil(ratio * sorted.length);
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank - 1))];
}
function statistics(rows) {
  const elapsed = rows.map(row => row.elapsedMs).sort((left, right) => left - right);
  const total = elapsed.reduce((sum, value) => sum + value, 0);
  return { totalCommands: rows.length, averageMs: rows.length ? total / rows.length : null,
    medianMs: percentile(elapsed, 0.5), p90Ms: percentile(elapsed, 0.9),
    maxMs: elapsed.at(-1) ?? null };
}
function commandBreakdown(rows, limit = 15) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.command ?? 'unknown', group = groups.get(key) ?? { command: key, count: 0, totalMs: 0, maxMs: 0,
      deriveCalls: 0, deriveMs: row.deriveMs == null ? null : 0 };
    group.count += 1; group.totalMs += row.elapsedMs; group.maxMs = Math.max(group.maxMs, row.elapsedMs);
    group.deriveCalls += row.deriveCalls ?? 0;
    if (row.deriveMs != null) group.deriveMs = (group.deriveMs ?? 0) + row.deriveMs;
    groups.set(key, group);
  }
  return [...groups.values()].map(({ command, count, totalMs, maxMs, deriveCalls, deriveMs }) =>
    ({ command, count, totalMs, averageMs: totalMs / count, maxMs, deriveCalls,
      deriveMs: deriveMs == null ? null : deriveMs,
      deriveMsPerCommand: deriveMs == null ? null : deriveMs / count,
      deriveMsShare: deriveMs == null ? null : deriveMs / totalMs }))
    .sort((left, right) => right.totalMs - left.totalMs).slice(0, limit);
}
/** One whole game through real RoomEngine + DemoController public actions.
 * Setup (createSession/createRoom/fillSeat) is excluded from per-command stats;
 * from draw to finished every engine.action is timed and counted. An optional
 * deriveMeter wraps the engine's derivation function to time each command's
 * derive share; its overhead is reported separately and never used for the
 * headline timing passes. */
async function fullGamePass({ plannedRounds, seed, pass, meter = null, deriveMeter = null }) {
  const { DemoController } = await import('#server/tournament/demo.mjs');
  const random = seeded(seed);
  const deriveOption = deriveMeter ? { derive: (set, input) => {
    const start = performance.now(), result = deriveScores(set, input), ms = performance.now() - start;
    deriveMeter.value += ms;
    const command = deriveMeter.command, previous = deriveMeter.byCommand.get(command) ?? 0;
    deriveMeter.byCommand.set(command, previous + ms);
    deriveMeter.calls.set(command, (deriveMeter.calls.get(command) ?? 0) + 1);
    return result;
  } } : {};
  const engine = new RoomEngine({}, { randomInt: maximum => Math.floor(random() * maximum), ...deriveOption });
  const judge = engine.createSession({ name: 'PerfJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'performance full game', plannedRounds });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  if (deriveMeter) {
    deriveMeter.value = 0; deriveMeter.byCommand.clear(); deriveMeter.calls.clear(); deriveMeter.command = null;
  }
  const action = engine.action.bind(engine), rows = [];
  engine.action = (id, token, payload = {}) => {
    const start = performance.now(), deriveBefore = meter?.value ?? 0, deriveMsBefore = deriveMeter?.value ?? 0;
    const command = payload.type ?? null, deriveCallsBefore = deriveMeter?.calls.get(command) ?? 0;
    if (deriveMeter) deriveMeter.command = command;
    const result = action(id, token, payload);
    rows.push({ type: 'full_game_command', pass, plannedRounds, seed, index: rows.length + 1,
      command, elapsedMs: performance.now() - start,
      deriveCalls: meter ? meter.value - deriveBefore : deriveMeter ? (deriveMeter.calls.get(command) ?? 0) - deriveCallsBefore : null,
      deriveMs: deriveMeter ? deriveMeter.value - deriveMsBefore : null });
    return result;
  };
  const started = performance.now();
  controller.act(room.id, judge.token, { type: 'draw' });
  controller.act(room.id, judge.token, { type: 'advance' });
  let steps = 0;
  for (; steps < 800; steps++) {
    const current = controller.privateRoom(room.id);
    if (current.phase === 'finished') break;
    const plan = controller.plan(current, judge.token) ?? controller.judgePlan(current, judge.token)
      ?? controller.stagePlan(current, judge.token);
    if (!plan) throw new Error(`full game: no plan at ${current.roundNumber}:${current.phase} (${controller.waiting(current)})`);
    controller.applyPlan(room.id, judge.token, plan, current);
  }
  const finished = controller.privateRoom(room.id), rounds = finished.rounds ?? [];
  assert.equal(finished.phase, 'finished', 'full game must reach finished');
  assert.equal(rounds.length, plannedRounds, 'full game must archive every planned round');
  assert.ok(rounds.every(round => round.results?.length === 8
    && round.results.every(row => Number.isFinite(row.finalScore))),
  'every archived round must hold eight finite results');
  return { rows, wallMs: performance.now() - started, steps, rounds: rounds.length,
    roundsPlayed: rounds.map(round => round.number) };
}
async function fullGameMain() {
  const plannedRounds = fullGameArg.includes('=') ? Number(fullGameArg.split('=')[1]) : 3;
  if (!Number.isSafeInteger(plannedRounds) || plannedRounds < 1 || plannedRounds > 3)
    throw new Error('--full-game rounds must be an integer from 1 to 3');
  const seed = 29;
  emit({ type: 'full_game_meta', engine: 'room', scenario: 'DemoController public actions',
    plannedRounds, seed, timing: 'fresh engine; no inspector or derive wrapper; engine.action only',
    count: 'fresh engine; Debugger.setBreakpointOnFunctionCall(actual deriveScores); calibration=1',
    deriveTiming: 'fresh engine; wrapped deriveScores timer attributes derive ms to the command that triggered it (overhead reported separately)',
    excludedSetup: ['createSession', 'createRoom', 'fillSeat'], repeatRuns: 2 });
  const timed = [];
  for (const run of [1, 2]) {
    const result = await fullGamePass({ plannedRounds, seed, pass: `timing-${run}` });
    for (const row of result.rows) emit(row);
    const summary = { type: 'full_game_summary', pass: `timing-${run}`, engine: 'room', plannedRounds, seed,
      ...statistics(result.rows), deriveCalls: null, deriveCommands: null, wallMs: result.wallMs,
      loopSteps: result.steps, archivedRounds: result.rounds, roundsPlayed: result.roundsPlayed,
      finished: true, excludedSetup: ['createSession', 'createRoom', 'fillSeat'],
      byCommand: commandBreakdown(result.rows) };
    timed.push(summary); emit(summary);
  }
  if (timed.length === 2) emit({ type: 'full_game_stability', plannedRounds, seed,
    averageMsRuns: timed.map(row => row.averageMs),
    averageMsDelta: Math.abs(timed[0].averageMs - timed[1].averageMs) });
  const counter = await inspectorCounter();
  try {
    const result = await fullGamePass({ plannedRounds, seed, pass: 'count', meter: counter.meter });
    counter.assertHealthy();
    for (const row of result.rows) emit(row);
    const deriveCalls = result.rows.reduce((sum, row) => sum + row.deriveCalls, 0);
    emit({ type: 'full_game_summary', pass: 'count', engine: 'room', plannedRounds, seed,
      ...statistics(result.rows), deriveCalls,
      deriveCommands: result.rows.filter(row => row.deriveCalls > 0).length,
      deriveAveragePerCommand: result.rows.length ? deriveCalls / result.rows.length : null,
      wallMs: result.wallMs, loopSteps: result.steps, archivedRounds: result.rounds,
      roundsPlayed: result.roundsPlayed, finished: true,
      excludedSetup: ['createSession', 'createRoom', 'fillSeat'],
      byCommand: commandBreakdown(result.rows) });
  } finally { await counter.close(); }
  const deriveMeter = { value: 0, byCommand: new Map(), calls: new Map(), command: null };
  const deriveResult = await fullGamePass({ plannedRounds, seed, pass: 'derive-timing', deriveMeter });
  for (const row of deriveResult.rows) emit(row);
  const deriveMs = deriveResult.rows.reduce((sum, row) => sum + row.deriveMs, 0);
  const deriveCalls = deriveResult.rows.reduce((sum, row) => sum + row.deriveCalls, 0);
  emit({ type: 'full_game_summary', pass: 'derive-timing', engine: 'room', plannedRounds, seed,
    ...statistics(deriveResult.rows), deriveCalls,
    deriveCommands: deriveResult.rows.filter(row => row.deriveCalls > 0).length,
    deriveAveragePerCommand: deriveResult.rows.length ? deriveCalls / deriveResult.rows.length : null,
    deriveMs, deriveMsPerCommand: deriveResult.rows.length ? deriveMs / deriveResult.rows.length : null,
    deriveMsPerCommandShare: deriveMs / deriveResult.rows.reduce((sum, row) => sum + row.elapsedMs, 0),
    wallMs: deriveResult.wallMs, loopSteps: deriveResult.steps, archivedRounds: deriveResult.rounds,
    roundsPlayed: deriveResult.roundsPlayed, finished: true,
    excludedSetup: ['createSession', 'createRoom', 'fillSeat'],
    byCommand: commandBreakdown(deriveResult.rows) });
  const deriveByCommand = [...deriveMeter.byCommand].map(([command, ms]) => ({ command, deriveMs: ms }))
    .sort((left, right) => right.deriveMs - left.deriveMs).slice(0, 15);
  emit({ type: 'full_game_derive_by_command', pass: 'derive-timing', plannedRounds, seed,
    deriveMs, deriveByCommand });
}

if (fullGameArg) await fullGameMain();
else await main();
