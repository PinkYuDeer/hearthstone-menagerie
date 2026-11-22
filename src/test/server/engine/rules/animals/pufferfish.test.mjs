import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import pufferfish from '#server/engine/rules/animals/pufferfish.mjs';
import deer from '#server/engine/rules/animals/deer.mjs';
import bear from '#server/engine/rules/animals/bear.mjs';
import skunk from '#server/engine/rules/animals/skunk.mjs';
import parrot from '#server/engine/rules/animals/parrot.mjs';
import elephant from '#server/engine/rules/animals/elephant.mjs';
import peacock from '#server/engine/rules/animals/peacock.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';
import { scoringRuleSet } from '#test/server/engine/rules/kit/scoring-interactions.mjs';
import { ids, order as sourceOrder } from '#test/server/engine/rules/support/source-fixture.mjs';
import { finishedGameRoundFor } from '#server/achievements/archived-effects.mjs';
import { compileSourceInputs } from '#server/engine/room/records/source-inputs.mjs';
import { contentHash } from '#server/protocol/documents.mjs';
import { effectiveCombatEvents, combatScope } from '#server/ingest/combat/ingest-combat-state.mjs';
import { buildRoom, stored, setStored } from '#test/server/support/room-builder.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';

// Rules layer (stage 08b task 5): the public combat game's picks and inert God as a
// rules fixture; declarations through the production validator, deaths and boards
// through the production judge fact ledger. No room or engine.
let operation = 0;
/** The original combat interface over a small, explicitly named rules fixture. */
function publicCombatGame({ picks, opponents = [] }) {
  const rules = scoringRuleSet(pufferfish, { opponents });
  const s = scenario({ id: `puffer-${++operation}`, matchRound: 1, ruleSet: rules }).players([...ids]);
  for (const [seat, animalKey] of Object.entries(picks)) s.pick(ids[Number(seat)], animalKey);
  let uses = 0;
  return { s, rules, ids, judge: 'judge', room: () => s.productRoom(), start() {},
    declare(index, payload) { const id = `puffer-use-${++uses}`; s.request(ids[index], payload, { id, stage: 'pre' }); return id; },
    rankings(order = ids) {
      for (const [index, playerId] of order.entries()) s.record('placement.final', { playerId }, { rank: index + 1 }, { id: `rank-${playerId}` });
      if (!stored(s.input).facts.entries.some(row => row.kind === 'eliminationRound' && row.key.playerId === order[1] && row.status === 'accepted'))
        s.record('eliminationRound', { playerId: order[1] }, { gameRound: 20 }, { id: `runner-up-${order[1]}` });
    } };
}
const record = (g, kind, key, value) => {
  g.s.record(kind, key, value, { id: `puffer-generic-fact-${++operation}` });
  return stored(g.s.input).facts.entries.at(-1);
};
const death = (g, index = 0, gameRound = 10) =>
  record(g, 'eliminationRound', { playerId: g.ids[index] }, { gameRound });
function board(g, gameRound = 11, alive = [1, 2, 3, 4, 5, 6, 7], order = [...alive, ...g.ids.map((_, i) => i).filter(i => !alive.includes(i))]) {
  return record(g, 'board.recruitStart', { gameRound }, { players: order.map((index, place) =>
    ({ playerId: g.ids[index], place: place + 1, health: alive.includes(index) ? 20 : 0 })) });
}
const evaluate = g => deriveScores(g.rules, g.room());
const rank = (result, g, index) => result.placements.find(row => row.playerId === g.ids[index]).outcome;
const points = (result, key) => result.effects.filter(row => row.source.animalKey === key && row.kind === 'score');
const start = (picks = { 0: 'pufferfish' }, opponents = []) => {
  const g = publicCombatGame({ picks, opponents }); g.start(); return g;
};
const revise = (g, row, value, key = row.key) => g.s.revise(row.id, key, value);
const withdraw = (g, row) => g.s.withdraw(row.id);

test('puffer generic death: noncombat death triggers from next recruit board and all downstream consumers share placements', () => {
  const g = start({ 0: 'pufferfish', 3: 'elephant' }, [elephant]); death(g); board(g);
  const before = structuredClone(g.room()), result = evaluate(g);
  assert.equal(result.settlement.state, 'ready'); assert.equal(result.terminal.value, 10);
  assert.equal(rank(result, g, 0).value, 8); assert.equal(rank(result, g, 3).value, 3);
  const scored = result.settlement.results.find(row => row.playerId === g.ids[3]);
  assert.equal(scored.rank, 3); assert.equal(scored.baseScore, 6);
  assert.equal(result.facts.get('placement.final', { playerId: g.ids[3] }).value, 3);
  assert.equal(result.timeline.eliminationRound(g.ids[3]).value, 10);
  assert.deepEqual(stored(g.room()).facts.combatEvents, []); assert.deepEqual(g.room(), before);
});

test('puffer generic death: missing death remains unknown rather than no-trigger', () => {
  const g = start(); board(g);
  const result = evaluate(g);
  assert.equal(result.blasts.length, 0); assert.equal(result.settlement.state, 'blocked');
  assert.ok(result.needs.some(row => row.query.kind === 'eliminationRound'));
});

test('puffer next boundary: missing or wrong recruit round cannot use final standings as a blast board', () => {
  for (const supplied of [null, 10, 12]) {
    const g = start(); death(g); g.rankings();
    if (supplied) board(g, supplied);
    const result = evaluate(g);
    assert.equal(result.blasts.length, 0); assert.equal(result.settlement.state, 'blocked');
    assert.ok(result.needs.some(row => row.query.kind === 'board.recruitStart' && row.query.key.gameRound === 11));
  }
});

test('puffer next boundary: live subject or a dead player above a live player is a conflict', () => {
  for (const [alive, order] of [
    [[0, 1, 2, 3, 4, 5, 6, 7], [0, 1, 2, 3, 4, 5, 6, 7]],
    [[1, 2, 3, 4, 5, 6], [7, 1, 2, 3, 4, 5, 6, 0]],
  ]) {
    const g = start(); death(g); board(g, 11, alive, order);
    assert.ok(evaluate(g).needs.some(row => row.state === 'conflict'));
  }
});

test('puffer same-round ordinary deaths: preserve the entire dead suffix in its observed relative order', () => {
  const g = start({ 0: 'pufferfish', 7: 'bear' }, [bear]);
  death(g); death(g, 7); board(g, 11, [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7, 0]);
  const result = evaluate(g);
  assert.equal(rank(result, g, 7).value, 7); assert.equal(rank(result, g, 0).value, 8);
  assert.equal(result.blasts[0].protectedPlayerIds.includes(g.ids[7]), false);
  assert.equal(result.terminal.value, 10);
});

test('puffer reflection: protected survivor and real interceptor source earn one nonrecursive reward', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk' }, opponents: [skunk] });
  const useId = g.declare(2, { targetId: g.ids[3] }); g.start(); death(g); board(g);
  const result = evaluate(g), reward = points(result, 'skunk');
  assert.equal(rank(result, g, 3).value, 1); assert.equal(result.terminal.value, 10);
  assert.equal(reward.length, 1); assert.equal(reward[0].source.useId, useId);
  assert.equal(reward[0].delta, 0.5); assert.equal(reward[0].reflected, undefined);
  assert.equal(reward[0].nonScoreReflection, true);
});

test('河豚爆炸后小鹿绑定的幸存者按裁判确认的最终名次计分', () => {
  const g = start({ 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'deer' }, [bear, skunk, deer]);
  g.declare(2, { targetId: g.ids[2] });
  g.declare(3, { targetId: g.ids[2] });
  death(g); board(g);
  // 爆炸前熊排在臭鼬前，裁判确认臭鼬最终夺冠。
  record(g, 'placement.final', { playerId: g.ids[2] }, { rank: 1 });
  record(g, 'placement.final', { playerId: g.ids[1] }, { rank: 2 });
  death(g, 1, 14);
  const result = evaluate(g), rows = result.settlement.results;
  const subject = rows.find(row => row.playerId === g.ids[3]);
  const target = rows.find(row => row.playerId === g.ids[2]);
  assert.equal(result.blasts.length, 1);
  assert.equal(target.rank, 1);
  assert.equal(points(result, 'deer')[0].delta, target.baseScore - subject.baseScore);
});

test('puffer self reflection and bear: no fabricated income, multiple survivors need later standings and terminal', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' }, opponents: [bear, skunk] });
  g.declare(2, { targetId: g.ids[2] }); g.start(); death(g); board(g);
  const open = evaluate(g);
  assert.deepEqual(new Set(open.blasts[0].protectedPlayerIds), new Set([g.ids[1], g.ids[2]]));
  assert.equal(open.terminal.state, 'unknown'); assert.equal(rank(open, g, 1).state, 'unknown');
  assert.deepEqual(points(open, 'skunk'), []);
  record(g, 'placement.final', { playerId: g.ids[1] }, { rank: 1 });
  record(g, 'placement.final', { playerId: g.ids[2] }, { rank: 2 });
  death(g, 2, 14);
  const closed = evaluate(g);
  assert.equal(closed.terminal.value, 14); assert.equal(rank(closed, g, 1).value, 1);
});

test('puffer subject reflection: reverse only new blast casualties; original dead suffix never moves', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk' }, opponents: [skunk] });
  g.declare(2, { targetId: g.ids[0] }); g.start(); death(g); death(g, 7, 9);
  board(g, 11, [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 0, 7]);
  const result = evaluate(g);
  assert.equal(rank(result, g, 6).value, 1); assert.equal(rank(result, g, 1).value, 6);
  assert.equal(rank(result, g, 0).value, 7); assert.equal(rank(result, g, 7).value, 8);
});

test('puffer terminal projection: later bird reports are excluded while original private reports remain untouched', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'peacock' }, opponents: [peacock] });
  const use = g.declare(2, { gameRounds: [7, 9, 11], tribes: ['野兽'] }); g.start();
  for (const gameRound of [7, 9]) record(g, 'tribe.count', { playerId: g.ids[2], gameRound, tribes: ['野兽'] },
    { opponentId: g.ids[1], selfCount: 2, opponentCount: 2 });
  death(g, 0, 8); board(g, 9);
  const before = structuredClone(stored(g.room()).facts.entries), result = evaluate(g);
  assert.ok(use);
  assert.equal(result.terminal.value, 8);
  assert.deepEqual(points(result, 'peacock').map(row => row.round), [7, 7]);
  assert.deepEqual(stored(g.room()).facts.entries, before);
});

test('puffer chain: copied survivor explodes on a later boundary; withdrawing the later death reopens the game', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk', 3: 'parrot' }, opponents: [bear, skunk, parrot] });
  g.declare(2, { targetId: g.ids[3] }); g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  death(g, 0, 8); board(g, 9);
  const second = death(g, 3, 12); board(g, 13, [1, 2, 4, 5, 6, 7], [1, 2, 4, 5, 6, 7, 3, 0]);
  const result = evaluate(g);
  assert.deepEqual(result.blasts.map(row => row.event.gameRound), [8, 12]);
  assert.equal(rank(result, g, 3).value, 2); assert.equal(rank(result, g, 0).value, 8);
  assert.equal(result.terminal.value, 12);
  withdraw(g, second);
  const open = evaluate(g);
  assert.equal(open.settlement.state, 'blocked'); assert.equal(open.terminal.state, 'unknown');
});

test('puffer chain: earlier casualty cannot trigger another blast and raw source records are preserved', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 3: 'parrot' }, opponents: [parrot] });
  g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
  const first = death(g, 0, 8); board(g, 9);
  death(g, 3, 12); board(g, 13, [1, 2, 4, 5, 6, 7], [1, 2, 4, 5, 6, 7, 3, 0]);
  const before = structuredClone(stored(g.room()).facts.entries), result = evaluate(g);
  assert.deepEqual(result.blasts.map(row => row.event.gameRound), [8]);
  assert.equal(result.terminal.value, 8); assert.deepEqual(stored(g.room()).facts.entries, before);
  withdraw(g, first);
  assert.equal(evaluate(g).settlement.state, 'blocked');
  assert.ok(evaluate(g).needs.some(row => row.query.kind === 'eliminationRound' && row.query.key.playerId === g.ids[0]));
});

test('puffer facts revision: changing death turn requires the new next board; withdrawing board never restores its history', () => {
  const g = start(), saved = death(g); const old = board(g);
  revise(g, saved, { gameRound: 12 });
  assert.ok(evaluate(g).needs.some(row => row.query.kind === 'board.recruitStart' && row.query.key.gameRound === 13));
  const current = board(g, 13); assert.equal(evaluate(g).terminal.value, 12);
  withdraw(g, current); assert.equal(evaluate(g).settlement.state, 'blocked');
  assert.equal(stored(g.room()).facts.entries.find(row => row.id === old.id).status, 'accepted');
});

test('puffer 用户确认2026-11-06：同回合死亡按下一招募榜名次更后者先爆炸，反弹只改变当次新死者', () => {
  for (const worse of [0, 3]) for (const reflected of [0, 3]) {
    const g = publicCombatGame({ picks: { 0: 'pufferfish', 2: 'skunk', 3: 'parrot' }, opponents: [skunk, parrot] });
    g.declare(2, { targetId: g.ids[reflected] });
    g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start();
    death(g); death(g, 3);
    const alive = [1, 2, 4, 5, 6, 7], better = worse === 0 ? 3 : 0;
    board(g, 11, alive, [...alive, better, worse]);
    const result = evaluate(g);
    assert.equal(result.settlement.state, 'ready');
    assert.deepEqual(result.blasts.map(row => row.event.victimId), [g.ids[worse], g.ids[better]]);
    assert.deepEqual(result.blasts.map(row => row.reversed), [worse === reflected, better === reflected]);
    assert.equal(result.blasts[0].alivePlayerIds.length, alive.length);
    assert.deepEqual(result.blasts[1].alivePlayerIds, []);
    const casualties = worse === reflected ? alive.toReversed() : alive;
    for (const [place, index] of [...casualties, better, worse].entries())
      assert.equal(rank(result, g, index).value, place + 1);
    assert.equal(result.terminal.value, 10);
    assert.deepEqual(points(result, 'skunk').map(row => row.delta), [0.5]);
    const reversed = structuredClone(g.room());
    stored(reversed).facts.entries.reverse(); stored(reversed).decisions.declarationReviews.reverse();
    const replay = deriveScores(g.rules, reversed);
    assert.deepEqual(replay.placements, result.placements);
    assert.deepEqual(replay.blasts, result.blasts);
  }
});

test('puffer 同回合顺序仍需完整死亡后榜，缺榜或其他河豚仍活着不可按来源顺序爆炸', () => {
  for (const alive of [null, [1, 2, 3, 4, 5, 6, 7]]) {
    const g = publicCombatGame({ picks: { 0: 'pufferfish', 3: 'parrot' }, opponents: [parrot] });
    g.declare(3, { mode: 'copy', targetId: g.ids[0] }); g.start(); death(g); death(g, 3);
    if (alive) board(g, 11, alive);
    const result = evaluate(g);
    assert.equal(result.settlement.state, 'blocked'); assert.equal(result.blasts.length, 0);
    assert.ok(result.needs.some(row => row.query.kind === 'board.recruitStart'));
  }
});

// 原公共来源表三种来源：死亡仍为第12回合、紧邻下一榜仍为第13回合。
for (const source of ['native', 'copy', 'god']) {
  test(`animal source score pufferfish/${source}: validated declarations and facts → settlement`, () => {
    const rules = scoringRuleSet(pufferfish, { opponents: source === 'copy' ? [parrot] : [] });
    const s = scenario({ ruleSet: rules }).players(ids);
    if (source === 'native') s.pick('A', 'pufferfish');
    else if (source === 'copy') {
      s.pick('A', 'parrot').pick('B', 'pufferfish');
      s.request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
    } else s.god('pufferfish', { bind: 'A', fromRound: 1 });
    const ranking = [...sourceOrder.filter(seat => seat !== 0), 0];
    for (const [index, seat] of ranking.entries()) {
      s.record('placement.final', { playerId: ids[seat] }, { rank: index + 1 });
      if (index) s.record('eliminationRound', { playerId: ids[seat] }, { gameRound: seat === 0 ? 12 : 20 });
    }
    s.record('kill', { victimId: 'A', gameRound: 12 },
      { killerId: 'D', lethal: true, alivePlayerIds: ids.filter(id => id !== 'A') });
    s.record('board.recruitStart', { gameRound: 13 }, { players: ranking.map((seat, index) =>
      ({ playerId: ids[seat], place: index + 1, health: seat === 0 ? 0 : 30 })) });
    const result = deriveScores(rules, s.productRoom());
    assert.equal(result.settlement.state, 'ready', JSON.stringify(result.needs.map(row => row.key)));
    assert.equal(result.settlement.results.find(row => row.playerId === 'A').finalScore, 1, `pufferfish/${source} final score`);
    assert.equal(result.placements.toSorted((a, b) => a.outcome.value - b.outcome.value).at(-1).playerId, 'A');
  });
}

// 冻结成就旧证明：不改成新自然死亡/招募榜资格，也不重算归档爆炸。
test('puffer achievement: archived winner needs zero no-kill trace and no actual lethal opponent kill in its window', () => {
  const context = { declaration: null, instance: { instanceId: 'native-puffer', subject: 'A', origin: 'native' }, review: null, data: {}, result: { rank: 1 }, fromRound: 9, finalRound: 20,
    trace: [{ delta: 0, label: '河豚·毒液飞溅：未记录真正击杀，本项不触发' }], ownerName: 'Puffer#1',
    helpers: { combatEvents: [] } };
  const award = [{ name: 'Puffer#1', id: 'bomb_defusal_expert' }];
  assert.deepEqual(pufferfish.achievements.forUse(context), award);
  assert.deepEqual(pufferfish.achievements.forUse({ ...context, result: { rank: 2 } }), []);
  const event = { victimId: 'A', killerId: 'B', lethal: true, gameRound: 10 };
  assert.deepEqual(pufferfish.achievements.forUse({ ...context, helpers: { combatEvents: [event] } }), []);
  assert.deepEqual(pufferfish.achievements.forUse({ ...context, helpers: { combatEvents: [{ ...event, killerId: 'A' }] } }), award);
  assert.deepEqual(pufferfish.achievements.forUse({ ...context, helpers: { combatEvents: [{ ...event, gameRound: 8 }] } }), award);
  assert.deepEqual(pufferfish.achievements.forUse({ ...context, trace: [{ delta: 0, label: '毒液飞溅：已确认能力窗口内没有死亡，本项不触发' }] }), []);
});


// Hand-authored finite O evidence enters the real closure validator and combat
// API. No legacy field bag, cached eligibility, or injected archive query is used.
function archiveTriggerRoom(events, { contextRound, picks = { A: 'pufferfish' }, copied = false } = {}) {
  const playerIds = ['A', 'B1', 'C', 'D', 'E', 'F', 'G', 'H'];
  const scope = { roomId: 'puffer-trigger-archive', roomRound: 2, attemptId: null, gameUuid: 'archive-game' };
  const state = { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' };
  const room = buildRoom({ id: scope.roomId, phase: 'finished', game: 2,
    players: playerIds.map((id, index) => ({ id, name: id, number: index + 1 })),
    live: { number: 2, confirmedAt: '2026-11-15T12:00:00.000Z', rankings: ['C', 'H', 'A', 'B1', 'D', 'E', 'F', 'G'] },
    draft: { picks: structuredClone(picks) }, observations: { scope } });
  stored(room).facts.eliminationRounds.H = 20;
  if (copied) {
    const use = submittedUse({ id: 'original-puffer-copy', playerId: 'B1', animalKey: 'parrot', kind: 'copy',
      payload: { targetId: 'A', copiedAnimalKey: 'pufferfish' } });
    setDeclarations(room, { uses: [use], reviews: [{ id: use.id, status: 'approved' }] });
  }
  const original = { kind: 'legacy_automatic', payload: { scope, field: 'combatEvents', value: structuredClone(events) } };
  const reference = { kind: original.kind, documentHash: contentHash(original) };
  const origin = path => ({ source: reference, path });
  const inputs = events.map((event, index) => {
    const { id, gameRound, ...data } = event;
    return { kind: 'combat-event', authority: 'automatic', sourceState: { ...state },
      coordinates: { gameRound }, binding: {}, origin: origin(['payload', 'value', index]),
      reference: { identity: { id }, key: { id }, evidenceRefs: [] }, missing: [], data };
  });
  if (contextRound !== undefined) inputs.push({ kind: 'context', authority: 'automatic', sourceState: { ...state },
    coordinates: {}, binding: {}, origin: origin(['payload']), reference: { identity: {}, key: {}, evidenceRefs: [] },
    missing: [], data: { version: 2, roomRound: contextRound, gameUuid: scope.gameUuid } });
  const document = compileSourceInputs({ scope, owner: { kind: 'conversion' }, originals: [reference],
    legacySources: [reference], inputs }, { resolve: candidate => candidate.kind === reference.kind
      && candidate.documentHash === reference.documentHash ? original : null });
  room.observationInputs = { scope, sourceInputs: document.payload.inputs, diagnostics: [] };
  return { room, original, reference };
}
const archiveDeath = (triggerEvidence, extra = {}) => ({ id: 'archive-death-A', killerId: 'F', victimId: 'A',
  gameRound: 8, lethal: true, alivePlayerIds: ['C'], ...(triggerEvidence === undefined ? {} : { triggerEvidence }), ...extra });
const readArchive = fixture => {
  const before = structuredClone(fixture), result = finishedGameRoundFor(fixture.room);
  assert.deepEqual(fixture, before); assert.equal(contentHash(fixture.original), fixture.reference.documentHash);
  return result;
};

test('puffer archive: four finite proof carriers and strict context/marker coordinates preserve the real terminal', () => {
  const scopeKey = JSON.stringify(combatScope(archiveTriggerRoom([]).room));
  for (const evidence of [{ manual: true }, { manual: false, trigger: { alivePlayerIds: ['C'] } },
    { manual: false, marker: { state: 'active', authority: 'human' } },
    { manual: false, marker: { state: 'active', authority: 'automatic', scopeKey } }]) {
    const fixture = archiveTriggerRoom([archiveDeath(evidence)], { contextRound: 2 });
    assert.deepEqual(effectiveCombatEvents(fixture.room)[0], archiveDeath(evidence));
    assert.equal(readArchive(fixture), 8);
  }
  for (const [evidence, expected] of [[undefined, 8], [{ manual: false }, 8],
    [{ manual: false, combatMarker: {} }, 20], [{ manual: false, combatMarker: { authority: 'human' } }, 8],
    [{ manual: false, combatMarker: { authority: null } }, 20]])
    assert.equal(readArchive(archiveTriggerRoom([archiveDeath(evidence)])), expected);
  for (const contextRound of [2, 1]) assert.equal(readArchive(archiveTriggerRoom([archiveDeath({ manual: false })],
    { contextRound })), contextRound === 2 ? 20 : 8);
  for (const marker of [{}, { state: 'active', authority: false, scopeKey: 0 },
    { state: 'active', authority: 'automatic', scopeKey: scopeKey + ' ' },
    { state: { kind: 'unusable' }, authority: 'human' }])
    assert.equal(readArchive(archiveTriggerRoom([archiveDeath({ manual: false, marker })])), 20);
  const human = archiveTriggerRoom([], { contextRound: 2 });
  stored(human.room).facts.combatEvents.push(archiveDeath(undefined));
  assert.equal(readArchive(human), 20);
  human.room.observationInputs.sourceInputs = [];
  assert.equal(readArchive(human), 8);
});

test('puffer archive: same-round sorting retains substring includes, stable ties, and original iterable survivors', () => {
  const options = { copied: true, picks: { A: 'pufferfish', B1: 'parrot', C: 'bear', D: 'bear' } };
  const first = archiveDeath({ manual: false, trigger: { alivePlayerIds: 'B10' } });
  const second = archiveDeath({ manual: false, trigger: { alivePlayerIds: ['C', 'D'] } },
    { id: 'archive-death-B1', victimId: 'B1' });
  for (const events of [[first, second], [second, first]]) assert.equal(readArchive(archiveTriggerRoom(events, options)), 8);
  // A string is spread for first survivors, not split/tokenized into player ids.
  assert.equal(readArchive(archiveTriggerRoom([first], options)), 8);
  const arrayFirst = archiveDeath({ manual: false, trigger: { alivePlayerIds: ['C', 'D'] } });
  const arraySecond = archiveDeath({ manual: false, trigger: { alivePlayerIds: ['C'] } },
    { id: 'archive-death-B1', victimId: 'B1' });
  assert.equal(readArchive(archiveTriggerRoom([arrayFirst, arraySecond], options)), 20);
  assert.equal(readArchive(archiveTriggerRoom([arraySecond, arrayFirst], options)), 8);
  assert.equal(readArchive(archiveTriggerRoom([archiveDeath({ manual: false,
    trigger: { alivePlayerIds: [null, false, 0, 'C', 1.5] } })], options)), 8);
});

test('puffer archive: false/zero/empty trigger falls back for one event but same-round optional access still throws', () => {
  const options = { copied: true, picks: { A: 'pufferfish', B1: 'parrot' } };
  for (const trigger of [false, 0, '']) {
    const evidence = { manual: true, trigger, marker: { state: 'inactive' } };
    assert.equal(readArchive(archiveTriggerRoom([archiveDeath(evidence)], options)), 8);
    const other = archiveDeath({ manual: true, trigger: null }, { id: 'archive-death-B1', victimId: 'B1' });
    for (const events of [[archiveDeath(evidence), other], [other, archiveDeath(evidence)]])
      assert.throws(() => readArchive(archiveTriggerRoom(events, options)), { name: 'TypeError' });
    const shielded = { ...evidence, manual: false };
    assert.equal(readArchive(archiveTriggerRoom([archiveDeath(shielded)], options)), 20);
    assert.equal(readArchive(archiveTriggerRoom([archiveDeath(shielded), other], options)), 8);
  }
});

test('puffer archive: unusable trigger throws only when consumed; inactive marker shields it before sorting', () => {
  for (const marker of [undefined, null, { state: 'active', authority: 'human' }]) {
    const evidence = { manual: false, trigger: { kind: 'unusable' }, ...(marker === undefined ? {} : { marker }) };
    assert.throws(() => readArchive(archiveTriggerRoom([archiveDeath(evidence)])), { name: 'TypeError' });
  }
  const shielded = { manual: false, trigger: { kind: 'unusable' }, marker: { state: 'inactive' } };
  assert.equal(readArchive(archiveTriggerRoom([archiveDeath(shielded)])), 20);
  assert.throws(() => readArchive(archiveTriggerRoom([archiveDeath({ ...shielded, manual: true })])), { name: 'TypeError' });
  const options = { copied: true, picks: { A: 'pufferfish', B1: 'parrot' } };
  const other = archiveDeath({ manual: true }, { id: 'archive-death-B1', victimId: 'B1' });
  for (const events of [[archiveDeath(shielded), other], [other, archiveDeath(shielded)]])
    assert.equal(readArchive(archiveTriggerRoom(events, options)), 8);
});

test('puffer archive: canonical God window does not revive a trigger before the first effective round', () => {
  for (const gameRound of [8, 10]) {
    const fixture = archiveTriggerRoom([archiveDeath({ manual: true }, { gameRound })], { picks: {} });
    setStored(fixture.room, 'god', { id: 'J' }); setStored(fixture.room, 'binding', { boundPlayerId: 'A', effectStartRound: 9 });
    stored(fixture.room).draft.godAnimalKey = 'pufferfish';
    assert.equal(readArchive(fixture), gameRound === 8 ? 20 : 10);
  }
});

test('pufferfish original combat audit fields have one finite save/read-only/private policy', () => {
  assert.deepEqual(pufferfish.records.recordFields('combatReviewAudit'),
    ['ingestPufferfishManualTrigger', 'ingestPufferfishTrigger', 'ingestPufferfish']);
  assert.deepEqual(pufferfish.records.recordFields('declarationReview'), []);
});
