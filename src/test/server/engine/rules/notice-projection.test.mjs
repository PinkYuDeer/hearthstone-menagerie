import test from 'node:test';
import assert from 'node:assert/strict';
import { RULE_SET, deriveScores, runPipeline, projectSkillNotices, legacyIdFor } from '#server/engine/rules/index.mjs';
import { sourceScenario, declare } from '#test/server/support/room.mjs';
import { publicCombatGame } from '#test/server/engine/rules/support/public-combat-game.mjs';
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

// Public pure-pipeline inputs isolate DTO projection from the old command authority.
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

test('fox actual fact: stale closed/conflicted legacy binding cannot hide a corrected real target notice', () => {
  for (const state of ['closed', 'conflict']) {
    const s = scenario().players(ids).pick('A', 'fox').rankings(ids)
      .declare('A', { gameRound: 1, effectiveRound: 2 }, { status: 'approved' })
      .fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D' });
    const input = s.build(RULE_SET);
    const scoreInputs = { ...input.scoreInputs, resolutions: [{ kind: 'foxTarget', useId: 'use:A',
      state: state === 'conflict' ? 'conflict' : 'known', closed: state === 'closed', targetId: 'E' }] };
    const derived = { ...input, ...runPipeline({ ...input, scoreInputs }), scoreInputs };
    const notice = projectSkillNotices(input.room, derived, { isJudge: true }).find(row => row.requestId === 'use:A');
    assert.deepEqual(notice?.targetIds, ['D']);
  }
});

test('fox generic actions: recruit opponent supplies a private preview; actual pairing is required before real restrictions', () => {
  const s = sourceScenario('fox', 'native');
  s.act('start_game');
  const use = declare(s, { gameRound: 3, effectiveRound: 4 });
  const key = { playerId: s.id(0), gameRound: 4 };
  s.act('record_rule_fact', { kind: 'opponent.next', key, value: { opponentId: s.id(1), ghost: false },
    operationId: 'fox-next-preview-fact' });
  let result = deriveScores(RULE_SET, s.room);
  let notice = projectSkillNotices(s.room, result, { isJudge: true }).find(row => row.requestId === use.id);
  assert.deepEqual(notice.targetIds, [s.id(1)]);
  assert.equal(notice.awaitingActualOpponent, true);
  assert.equal(result.effects.some(row => row.kind === 'constraint' && row.source.useId === use.id), false);
  assert.equal(projectSkillNotices(s.room, result, { playerId: s.id(2) }).some(row => row.requestId === use.id), false);
  s.act('record_rule_fact', { kind: 'opponent.actual', key, value: { opponentId: s.id(1), ghost: false },
    operationId: 'fox-actual-preview-fact' });
  result = deriveScores(RULE_SET, s.room);
  notice = projectSkillNotices(s.room, result, { isJudge: true }).find(row => row.requestId === use.id);
  assert.equal(notice.awaitingActualOpponent, undefined);
  assert.ok(result.effects.some(row => row.kind === 'constraint' && row.source.useId === use.id));
});
for (const animalKey of ['lion', 'cat', 'rabbit', 'fox', 'goshawk'])
  test(`${animalKey} notice: qualified immunity/reflection → actual recipient and reversal fields`, () => {
    const s = scenario().players(ids);
    [animalKey, 'bear', 'skunk', 'turtle', 'weasel', 'monkey', 'deer', 'koi']
      .forEach((key, index) => s.pick(ids[index], key));
    s.rankings(ids).fact('game.terminal', { kind: 'rules' }, 12)
      .declare('C', { targetId: 'D' }, { status: 'approved' });
    const effectiveRound = animalKey === 'lion' ? 11 : 2;
    if (['lion', 'cat', 'rabbit', 'fox'].includes(animalKey))
      s.declare('A', { gameRound: effectiveRound - 1, effectiveRound }, { status: 'approved' });
    if (animalKey === 'goshawk') s.declare('A', {}, { status: 'approved' })
      .fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 9, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 });
    if (animalKey === 'fox') s.fact('opponent.actual', { requestId: 'use:A', playerId: 'A', gameRound: 2 }, { opponentId: 'D' });
    if (animalKey === 'lion') s.fact('board.recruitStart', { requestId: 'use:A', gameRound: 11 }, {
      gameRound: 11, phase: 'recruit', boundary: 'round_start',
      players: [...ids.filter(id => id !== 'D'), 'D'].map((playerId, index) => ({ playerId, place: index + 1, health: 30 })) });
    const input = s.build(RULE_SET);
    const scoreInputs = animalKey === 'lion' ? { ...input.scoreInputs,
      resolutions: [...input.scoreInputs.resolutions.filter(row => row.kind !== 'lionTarget'),
        { kind: 'lionTarget', state: 'known', useId: 'use:A', gameRound: 11, targetId: 'D' }] } : input.scoreInputs;
    const derived = { ...input, ...runPipeline({ ...input, scoreInputs }), scoreInputs };
    if (animalKey === 'fox') assert.equal(projectSkillNotices(input.room, derived, { isJudge: true })
      .some(row => row.roleId === legacyIdFor('fox')), false);
    const notice = projectSkillNotices(input.room, derived, { isJudge: true, includeClosed: animalKey === 'fox' })
      .find(row => row.roleId === legacyIdFor(animalKey));
    assert.ok(notice); assert.equal(notice.reflected, true);
    assert.equal(notice.reflectionLayers[0].requestId, 'use:C');
    assert.equal(notice.reflectionLayers[0].sourceId, 'C');
    if (['lion', 'fox', 'goshawk'].includes(animalKey)) assert.deepEqual(notice.targetIds, ['A']);
    else assert.deepEqual(new Set(notice.targetIds), new Set(ids.filter(id => id !== 'B')));
    assert.equal(notice.immune, false); assert.equal(notice.ineffective, false);
  });

test('pangolin notice: approved opening notice and reflection → affected recipients exclude protected and originating players', () => {
  const g = publicCombatGame({ picks: { 0: 'pangolin', 1: 'bear', 2: 'skunk' } });
  const reflectionId = g.declare(2, { targetId: g.ids[3] }); g.start();
  const room = g.room(), notice = projectSkillNotices(room, deriveScores(RULE_SET, room), { isJudge: true })
    .find(row => row.roleId === legacyIdFor('pangolin'));
  assert.ok(notice); assert.equal(notice.reflected, true);
  assert.equal(notice.reflectionLayers[0].requestId, reflectionId);
  assert.equal(notice.reflectionLayers[0].sourceId, g.ids[2]);
  assert.deepEqual(new Set(notice.targetIds), new Set(g.ids.slice(2)));
  assert.equal(notice.immune, false); assert.equal(notice.ineffective, false);
});

test('goshawk notice: later symbiotic immunity → earlier valid restriction stays visible with both time segments', () => {
  const s = scenario({ matchRound: 1 }).players(ids);
  ['goshawk', 'turtle', 'weasel', 'deer', 'monkey', 'koi', 'elephant', 'panda']
    .forEach((key, index) => s.pick(ids[index], key));
  s.god('bear', { bind: 'D', fromRound: 9 }).rankings(ids)
    .declare('A', {}, { status: 'approved' })
    .fact('game.terminal', { kind: 'rules' }, 20)
    .fact('armor.initial', { requestId: 'use:A' }, { A: 2, B: 0, C: 0, D: 10, E: 0, F: 0, G: 0, H: 0 });
  const input = s.build(RULE_SET), derived = { ...input, ...runPipeline(input) };
  const notice = projectSkillNotices(input.room, derived, { isJudge: true }).find(row => row.requestId === 'use:A');
  assert.deepEqual(notice.targetIds, ['D']);
  assert.equal(notice.effectRound, 1); assert.equal(notice.ineffective, false); assert.equal(notice.immune, false);
  assert.deepEqual(notice.effectSegments.map(row => [row.originalTargetId, row.fromRound, row.throughRound, row.immune]),
    [['D', 1, 8, false], ['D', 9, 20, true]]);
});

test('God notice: first-game opening window is already closed → inactive notice belongs to God; host/public cannot read it', () => {
  // Automatic animals are granted by the executor; the God cannot file a manual
  // request. Their real root is the projected symbiosis instance.
  const g = publicCombatGame({ picks: { 0: 'bear' }, godAnimal: 'pangolin' });
  g.start(); g.bind();
  const room = g.room(), d = deriveScores(RULE_SET, room), notices = projectSkillNotices(room, d, { isJudge: true });
  const use = Object.values(room.current.ruleProjection?.executionStates ?? {})
    .find(row => row.animalKey === 'pangolin' && row.origin === 'symbiosis');
  assert.ok(use);
  const notice = notices.find(row => row.requestId === use.useId);
  assert.equal(notice.ineffective, true); assert.equal(notice.effectStatus, 'ineffective');
  assert.ok(projectSkillNotices(room, d, { godId: room.god.id }).some(row => row.requestId === use.useId));
  assert.equal(projectSkillNotices(room, d, { playerId: g.subject }).some(row => row.requestId === use.useId), false);
  assert.deepEqual(projectSkillNotices(room, d), []);
});

test('pufferfish notice: confirmed real death before ranking entry → pending blast notice; withdrawn death → no notice', () => {
  const g = publicCombatGame({ picks: { 0: 'pufferfish', 1: 'bear', 2: 'skunk' } });
  g.declare(2, { targetId: g.ids[3] }); g.start();
  const eventId = g.combat(1, 0, 10), room = g.room(), before = JSON.stringify(room);
  const derived = deriveScores(RULE_SET, room), notices = projectSkillNotices(room, derived, { isJudge: true });
  const blast = notices.find(row => row.sourceId === g.ids[0]);
  assert.ok(blast); assert.equal(blast.awaitingRankings, true);
  assert.equal(blast.effectiveFromRound, 10);
  assert.deepEqual(blast.targetIds, []);
  assert.deepEqual(blast.survivingPlayerIds, []);
  assert.equal(derived.blasts.length, 0); assert.equal(JSON.stringify(room), before);
  g.action(g.judge, 'record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 11 },
    value: { players: [...g.ids.slice(1), g.ids[0]].map((playerId, index) => ({ playerId, place: index + 1,
      health: playerId === g.ids[0] ? 0 : 20 })) }, operationId: 'puffer-notice-next-board' });
  const recorded = projectSkillNotices(g.room(), deriveScores(RULE_SET, g.room()), { isJudge: true });
  assert.equal(recorded.find(row => row.sourceId === g.ids[0]).awaitingRankings, false);
  g.action(g.judge, 'remove_combat', { eventId });
  assert.equal(projectSkillNotices(g.room(), deriveScores(RULE_SET, g.room()), { isJudge: true })
    .some(row => row.sourceId === g.ids[0]), false);
});

test('rabbit notice: actual declaration → receipt window and private viewer field contract', () => {
  const s = sourceScenario('rabbit', 'native'); s.act('start_game');
  const use = declare(s, { gameRound: 3, effectiveRound: 4 }), room = s.room;
  const derived = deriveScores(RULE_SET, room), judge = projectSkillNotices(room, derived, { isJudge: true });
  const notice = judge.find(row => row.requestId === use.id);
  assert.equal(notice.receiptWindow.firstRound, use.payload.gameRound);
  assert.equal(notice.receiptWindow.lastRound, use.payload.effectiveRound);
  assert.equal(notice.receiptWindow.receiptRequired, false);
  assert.equal(notice.receiptWindow.blocksProgress, false);
  assert.deepEqual(projectSkillNotices(room, derived), []);
  assert.deepEqual(projectSkillNotices(room, derived, { playerId: s.id(1) }), []);
  const own = projectSkillNotices(room, derived, { playerId: s.id(0) }).find(row => row.requestId === use.id);
  assert.deepEqual(own.targetIds, notice.targetIds);
  assert.equal(Object.hasOwn(own, 'reflectionLayers'), false);
});
