import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { setReportCases } from '#test/server/support/fact-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createGameplayAchievementReader, gameplayAchievementEvents } from '#server/achievements/gameplay-achievements.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';

const original = JSON.parse(await readFile(new URL('./fixtures/gameplay-achievements.json', import.meta.url), 'utf8'));
const commonIds = new Set(['golden_miner', 'million_pounds', 'being_targeted', 'hello_npc']);
const own = (id, order) => ({ id, title: `Title ${id}`, description: `Description ${id}`, order });
const readers = {
  godSkillEffectState: snapshot => snapshot.current.probeState ?? {},
  deriveGrants: snapshot => snapshot.current.probeInstances,
  finishedGameRoundFor: () => 20,
};
const result = (extra = {}) => ({ playerId: 'A', rank: 1, baseScore: 9, finalScore: 9, skillScore: 0, trace: [], ...extra });
const use = (extra = {}) => submittedUse({ id: 'use', playerId: 'A', animalKey: 'probe', ...extra });
const grant = (extra = {}) => ({ instanceId: 'native:A:probe', animalKey: 'probe', selectedAnimalKey: 'probe',
  owner: 'A', subject: 'A', origin: 'native', state: 'active', grantWindow: { from: 1, until: 100, rounds: null, boundaries: null }, ...extra });
function archivedRoom(rounds = [{}], { meta = {}, ...extra } = {}) {
  return { id: 'achievement-dispatch-probe', meta: { phase: 'playing', plannedGames: rounds.length, ...meta },
    players: [{ id: 'A', name: ' Player#1 ' }], games: rounds.map(({ declarations = [use()], reviews, ...round }, index) => ({ number: index + 1,
      confirmedAt: `2026-11-${String(10 + index).padStart(2, '0')}T00:00:00.000Z`,
      records: { decisions: { ...createDecisionRecords(), declarationReviews: reviews ?? declarations.map(row => ({ id: row.id, status: 'approved', reviewAuthority: 'human' })) }, draft: { ...createDraftRecords(), picks: { A: 'probe' } },
        declarations: { ...createDeclarationRecords(), uses: declarations }, facts: createFactRecords() },
      results: [result()],       probeInstances: [grant()], ...round })), ...extra };
}

test('achievement metadata: original 21 public objects and key order are unchanged, order is private assembly data', () => {
  const declarations = Object.values(original).map((definition, index) => ({ ...definition, order: index + 1 }))
    .filter(definition => !commonIds.has(definition.id)).reverse();
  const reader = createGameplayAchievementReader({ animals: [{ key: 'metadata-probe', achievements: { definitions: declarations } }] });
  assert.deepEqual(reader.definitions, original);
  assert.deepEqual(Object.keys(reader.definitions), Object.keys(original));
  assert.ok(Object.values(reader.definitions).every(definition => !Object.hasOwn(definition, 'order')));
  assert.throws(() => createGameplayAchievementReader({ animals: [{ key: 'duplicate', achievements: {
    definitions: [own('golden_miner', 1)],
  } }] }), /Duplicate achievement id/);
  assert.throws(() => createGameplayAchievementReader({ animals: [{ key: 'duplicate', achievements: {
    definitions: [own('other', 8)],
  } }] }), /Duplicate achievement order/);
  assert.throws(() => createGameplayAchievementReader({ animals: [
    { key: 'first', achievements: { definitions: [own('one', 1)] } },
    { key: 'second', achievements: { definitions: [own('two', 1)] } },
  ] }), /Duplicate achievement order/);
});

test('achievement callback authority: unknown or another definition id is rejected in both callback paths', () => {
  for (const callback of ['perRound', 'forUse']) for (const id of ['missing-award', 'foreign-award', 'golden_miner']) {
    const reader = createGameplayAchievementReader({ readers, animals: [
      { key: 'probe', achievements: { definitions: [own('own-award', 1)],
        [callback]: () => [{ name: 'Player#1', id }] } },
      { key: 'foreign', achievements: { definitions: [own('foreign-award', 2)] } },
    ] });
    assert.throws(() => reader.events(archivedRoom()), /cannot award undeclared achievement/);
  }
});

test('achievement dispatch: ordered round callbacks precede per-use final-round gate and same-game duplicates collapse', () => {
  const calls = [];
  const animals = [
    { key: 'probe', achievements: { definitions: [own('use-award', 1)],
      forUse() { calls.push('use'); return [{ name: 'Player#1', id: 'use-award' }]; } } },
    { key: 'late', achievements: { definitions: [own('late-round', 2)], roundOrder: 2,
      perRound(ctx) {
        calls.push('round2');
        assert.ok(ctx.players instanceof Map && ctx.results instanceof Map && ctx.ranks instanceof Map);
        assert.equal(ctx.automaticGod, false);
        assert.equal(ctx.helpers.definition('missing'), undefined, 'injected assembly never fills absent animal definitions');
        assert.equal(ctx.helpers.definition('probe'), animals[0]);
        return [{ name: 'Player#1', id: 'late-round' }, { name: 'Player#1', id: 'late-round' }];
      } } },
    { key: 'early', achievements: { definitions: [own('early-round', 3)], roundOrder: 1,
      perRound() { calls.push('round1'); return [{ name: 'Player#1', id: 'early-round' }]; } } },
  ];
  const reader = createGameplayAchievementReader({ animals, readers: { ...readers,
    finishedGameRoundFor() { calls.push('final'); throw new Error('Unproven terminal'); } } });
  const input = archivedRoom(), before = structuredClone(input);
  const events = reader.events(input);
  assert.deepEqual(calls, ['round1', 'round2', 'final']);
  assert.deepEqual(events.map(event => event.id), ['early-round', 'late-round']);
  assert.deepEqual(input, before);
});

test('achievement use context: eligibility remains frozen, archived God owner and trace evidence are passed unchanged', () => {
  const seen = [];
  const animal = { key: 'probe', achievements: { definitions: [own('probe-award', 1)],
    forUse(ctx) {
      seen.push(ctx);
      assert.equal(ctx.animalKey, 'probe');
      assert.equal(ctx.finalRound, 20);
      assert.equal(ctx.fromRound, 9);
      assert.equal(ctx.snapshot.meta.gameNumber, ctx.round.number);
      assert.equal(ctx.snapshot.current, ctx.round);
      assert.ok(Array.isArray(ctx.helpers.combatEvents));
      assert.equal(ctx.helpers.rawTrace(ctx.result), ctx.round.skillTrace);
      assert.deepEqual(ctx.trace, ctx.helpers.skillTrace(ctx.result, ctx, 'probe'));
      return [{ name: ctx.ownerName, id: 'probe-award' }];
    } } };
  const reader = createGameplayAchievementReader({ animals: [animal], readers: { ...readers,
    godSkillEffectState: () => ({ effectStartRound: 9, effectStatus: 'active', awaitingBinding: false }) } });
  const input = archivedRoom([{ declarations: [use({ actorType: 'god', ownerId: 'old-god' })],
    probeInstances: [grant({ instanceId: 'symbiosis:old-god:probe', owner: 'old-god', origin: 'symbiosis',
      grantWindow: { from: 9, until: 100, rounds: null, boundaries: null } })],
    god: { boundPlayerId: 'A', effectStartRound: 9 },
    godResult: { playerId: 'old-god', boundPlayerId: 'A', borrowedAnimalKey: 'probe', judgeName: ' OldJudge#1 ' },
    skillTrace: [{ playerId: 'A', sourceId: 'A', requestId: 'use', animalKey: 'probe', actorType: 'god', ownerId: 'old-god', delta: 1 }],
  }], { roster: { god: { id: 'later-god', name: 'LaterJudge#1' } } });
  const before = structuredClone(input);
  assert.equal(reader.events(input)[0].name, 'OldJudge#1');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].snapshot.roster.god.id, 'old-god');
  assert.equal(seen[0].activeUses[0].declaration, input.games[0].records.declarations.uses[0]);
  assert.deepEqual(input, before);
  seen.length = 0;
  input.games[0].godResult.borrowedAnimalKey = 'parrot';
  assert.deepEqual(reader.events(input), [], 'do not silently fix the frozen string-copy eligibility bug');
  input.games[0].godResult.borrowedAnimalKey = 7;
  assert.equal(reader.events(input).length, 1, 'the old numeric gate is preserved for a separate change');
});

test('achievement boundaries: demo/tutorial/beta and unconfirmed games are suppressed; rejected/copy/ineffective uses never dispatch', () => {
  let rounds = 0, uses = 0;
  const reader = createGameplayAchievementReader({ animals: [{ key: 'probe', achievements: {
    definitions: [own('probe-award', 1)], perRound() { rounds++; return []; },
    forUse() { uses++; return [{ name: 'Player#1', id: 'probe-award' }]; },
  } }], readers });
  for (const flag of [
    { meta: { testMode: { demo: true } } }, { meta: { testMode: { tutorial: true } } }, { meta: { testRoom: { enabled: true } } },
  ]) {
    assert.deepEqual(reader.events(archivedRoom([{}], flag)), []);
  }
  assert.deepEqual(reader.events(archivedRoom([{ confirmedAt: null }])), []);
  assert.equal(rounds, 0);
  for (const bad of [
    { reviews: [{ id: 'use', status: 'rejected' }] }, { declarations: [use({ kind: 'copy' })] },
    { probeState: { effectStatus: 'ineffective' } }, { probeState: { awaitingBinding: true } },
    { declarations: [use({ playerId: 'outside' })] }, { declarations: [use({ actorType: 'god' })] },
  ]) {
    const input = archivedRoom([{ ...bad, godResult: { automatic: true } }]);
    assert.deepEqual(reader.events(input), []);
  }
  assert.equal(uses, 0);
});

test('achievement event ledger: each confirmed game repeats once, firstUnlocks keeps the earliest and no event key leaks', () => {
  const reader = createGameplayAchievementReader({ animals: [{ key: 'probe', achievements: {
    definitions: [own('probe-award', 1)], perRound: () => [{ name: 'Player#1', id: 'probe-award' }],
  } }], readers });
  const input = archivedRoom([{}, {}]);
  const events = reader.events(input);
  assert.equal(events.length, 2);
  assert.notEqual(events[0].eventKey, events[1].eventKey);
  const first = reader.firstUnlocks(input);
  assert.equal(first.length, 1);
  assert.equal(first[0].earnedAt, input.games[0].confirmedAt);
  assert.equal(Object.hasOwn(first[0], 'eventKey'), false);
});

test('generic achievements: approved coin caps keep thresholds; complete zero-ledger match earns NPC but missing or offsetting evidence does not', () => {
  const reader = createGameplayAchievementReader({ readers });
  const input = archivedRoom([{ declarations: [], probeInstances: [] }]);
  setReportCases({ current: input.games[0] }, 'achievementClaims', [
    { claim: { id: 'pending-cap', playerId: 'A', coinCap: 99 }, review: { id: 'pending-cap', status: 'pending' } },
    { claim: { id: 'approved-cap-17', playerId: 'A', coinCap: 17 }, review: { id: 'approved-cap-17', status: 'approved' } },
    { claim: { id: 'approved-cap-99', playerId: 'A', coinCap: 99 }, review: { id: 'approved-cap-99', status: 'approved' } },
  ]);
  assert.deepEqual(reader.events(input).map(event => event.id), ['golden_miner', 'million_pounds']);
  const zero = archivedRoom([{ declarations: [], probeInstances: [], results: [result({ rank: 8, finalScore: -1 })] },
    { declarations: [], probeInstances: [], results: [result({ rank: 8, finalScore: -1 })] }], { meta: { phase: 'finished' } });
  assert.deepEqual(reader.events(zero).map(event => event.id), ['being_targeted', 'hello_npc']);
  zero.games[0].results[0].trace = [{ playerId: 'A', delta: 1 }, { playerId: 'A', delta: -1 }];
  assert.deepEqual(reader.events(zero).map(event => event.id), ['being_targeted']);
  zero.games[0].results[0].trace = undefined;
  assert.deepEqual(reader.events(zero).map(event => event.id), ['being_targeted']);
});


test('real archive achievement outlets never rebind original S or J to a same-animal replacement grant', () => {
  function fixture(animalKey, passive) {
    const old = submittedUse({ id: 'copy-original', playerId: 'A', ownerId: 'J', actorType: 'god',
      animalKey: 'parrot', kind: 'copy', payload: { copiedAnimalKey: animalKey } });
    const use = submittedUse({ id: 'ability-original', playerId: 'A', ownerId: 'J', actorType: 'god',
      animalKey: 'parrot', kind: 'use', sourceUseId: old.id, payload: { copiedAnimalKey: animalKey } });
    const input = archivedRoom([{ declarations: passive ? [old] : [old, use],
      god: { boundPlayerId: 'A', effectStartRound: 9 }, rankings: ['A', 'B'],
      godResult: { playerId: 'J', judgeName: 'OriginalJudge', boundPlayerId: 'A', borrowedAnimalKey: 7 },
      results: [result({ trace: passive
        ? [{ playerId: 'A', turtleAdjusted: true, delta: 0, attemptedDelta: -3, effectRound: 12 }]
        : [{ playerId: 'A', sourceId: 'A', requestId: use.id, actorType: 'god', animalKey,
          label: '上帝共生 · 锦鲤·好运来：两颗骰子均为 6，触发隐藏彩蛋，直接 +6 分', delta: 6, effectRound: 20 }] })],
    }], { players: [{ id: 'A', name: 'Player' }, { id: 'B', name: 'RunnerUp' }] });
    const round = input.games[0]; round.records.draft.picks = {};
    round.records.draft.godAnimalKey = 'parrot'; round.records.facts.eliminationRounds.B = 20;
    round.records.declarations.diceRolls = passive ? [] : [{ id: 'locked-dice', useId: use.id, dice: [6, 6] }];
    if (passive) round.records.decisions.declarationReviews.push({ id: use.id, status: 'approved',
      abilityRef: { playerId: 'A', ownerId: 'J', actorType: 'god', animalKey: 'parrot', sourceUseId: old.id } });
    return input;
  }
  for (const [animalKey, passive, award] of [['koi', false, 'chosen_one_koi'], ['turtle', true, 'turtle_breath']]) {
    const input = fixture(animalKey, passive), before = structuredClone(input);
    const earned = value => gameplayAchievementEvents(value).filter(row => row.id === award);
    assert.equal(earned(input).length, 1, animalKey);
    assert.equal(earned(input)[0].name, 'OriginalJudge');
    assert.deepEqual(input, before);
    const retired = structuredClone(input), round = retired.games[0];
    round.records.declarations.uses[0].withdrawal = { active: true, at: round.confirmedAt };
    round.records.decisions.declarationReviews[0].status = 'rejected';
    round.records.declarations.uses.push(submittedUse({ ...round.records.declarations.uses[0],
      id: 'copy-replacement', withdrawal: null }));
    round.records.decisions.declarationReviews.push({ id: 'copy-replacement', status: 'approved' });
    assert.deepEqual(earned(retired), [], `${animalKey}: old original source must not acquire the current same-animal grant`);
    const missing = structuredClone(retired); missing.games[0].records.declarations.uses.shift();
    assert.deepEqual(earned(missing), [], `${animalKey}: missing original source`);
    if (passive) round.records.decisions.declarationReviews.find(row => row.abilityRef).abilityRef.sourceUseId = 'copy-replacement';
    else round.records.declarations.uses.find(row => row.id === 'ability-original').sourceUseId = 'copy-replacement';
    assert.equal(earned(retired).length, 1, `${animalKey}: only an explicit original reference to the replacement can bind it`);
  }
});
