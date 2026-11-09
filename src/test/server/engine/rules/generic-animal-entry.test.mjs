import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, secondRound, declare, receipts, complete, rank } from '#test/server/support/room.mjs';
import { ANIMAL_KEYS, loadRuleSet, deriveScores, createRoomFacts, evaluateConstraint,
  CONSTRAINT_DEFINITIONS } from '#server/engine/rules/index.mjs';

// R1.5: real room declarations and generic judge facts, with the production
// catalog. No scenarioFacts, custom fact readers or legacy animal evidence.
const raw = s => s.engine.getPrivateRoom(s.room.id);
/** New layer: an automatic opening instruction is a real delivery that each
 * audience member acknowledges through the public commands. */
function startGame(s) {
  const open = () => Object.values(raw(s).current.obligations ?? {});
  const roots = [...new Set(open().filter(row => row.kind === 'acknowledge' && row.state === 'open'
    && row.blocks.includes('pregame->playing')).map(row => row.useId ?? row.instanceId))];
  for (const requestId of roots) {
    s.act('notify_skill', { requestId });
    const audience = [...new Set(open().filter(row => (row.useId ?? row.instanceId) === requestId
      && row.kind === 'acknowledge' && row.state === 'open').flatMap(row => row.audience))];
    for (const playerId of audience) s.act('acknowledge_skill_collaboration', { requestId },
      s.players[s.room.players.findIndex(player => player.id === playerId)]);
  }
  return s.act('start_game');
}
test('R1.5 lion: generic living leaderboard alone selects the last survivor', () => {
  const s = sourceScenario('lion', 'native'); startGame(s);
  const request = declare(s, { gameRound: 10 });
  s.act('record_rule_fact', { kind: 'board.recruitStart', key: { gameRound: 11 },
    value: { players: raw(s).players.map((player, index) => ({ playerId: player.id,
      place: index + 1, health: 30 })) }, operationId: 'generic-lion-survivor-board' });
  const derived = deriveScores(loadRuleSet(), raw(s));
  const own = row => row.source?.animalKey === 'lion' && row.source.subjectId === s.id(0);
  assert.deepEqual(derived.needs.filter(row => row.key.startsWith(encodeURIComponent(request.id) + ':')), []);
  const effects = derived.effects.filter(row => own(row) && row.kind === 'constraint');
  assert.equal(effects.length, 1);
  assert.equal(effects[0].recipient, s.id(7));
  assert.equal(effects[0].round, 11);
  assert.ok(effects[0].refs.some(ref => ref.kind === 'board.recruitStart' && ref.source === 'human'));
  assert.equal(raw(s).current.skills.some(row => row.lionTargetId != null), false);
  const row = raw(s).current.ruleFacts.at(-1), players = row.value.players.map(player => ({ ...player,
    place: player.place === 8 ? 7 : player.place === 7 ? 8 : player.place }));
  s.act('revise_rule_fact', { factId: row.id, version: row.version, key: row.key, value: { players },
    note: '更正存活末位', operationId: 'generic-lion-revise-board' });
  assert.equal(deriveScores(loadRuleSet(), raw(s)).effects.find(effect => own(effect)
    && effect.kind === 'constraint').recipient, s.id(6));
  const revised = raw(s).current.ruleFacts.find(fact => fact.id === row.id);
  s.act('withdraw_rule_fact', { factId: row.id, version: revised.version,
    note: '撤回榜单', operationId: 'generic-lion-withdraw-board' });
  assert.equal(deriveScores(loadRuleSet(), raw(s)).effects.some(own), false);
});

const pre = new Set(['mouse', 'deer', 'skunk', 'viper', 'monkey', 'goshawk', 'wolf', 'spider',
  'mandarin-duck', 'peacock', 'owl', 'flamingo']);
const order = [1, 3, 2, 0, 4, 5, 6, 7];
const expectedScore = { elephant: 2, mouse: 2, deer: 2, weasel: 1, monkey: 8, wolf: 2,
  spider: 1, 'mandarin-duck': 1, peacock: 3, owl: 0.5, rooster: 4, flamingo: 1.5, dog: 1, koi: 6 };
const restriction = { cat: 'tavern.noUpgrade', rabbit: 'tavern.mustUpgrade', fox: 'board.maxMinions',
  pangolin: 'minion.noPlay', goshawk: 'darkGift.maxUses' };
const criticalFact = { wolf: 'kill', spider: 'kill', flamingo: 'kill', hedgehog: 'damage',
  dog: 'survival.killable', peacock: 'tribe.count', owl: 'battle.result', rooster: 'armor.terminal',
  pufferfish: 'board.recruitStart', goshawk: 'armor.initial', fox: 'opponent.actual' };
assert.deepEqual([...new Set(['lion', ...Object.keys(expectedScore), ...Object.keys(restriction),
  'panda', 'hedgehog', 'viper', 'skunk', 'bear', 'turtle', 'parrot', 'pufferfish'])].sort(), [...ANIMAL_KEYS].sort());
let operation = 0;
const record = (s, kind, key, value) => s.act('record_rule_fact', { kind, key, value,
  operationId: `generic-animal-fact-${++operation}` });
const closed = (s, metric, playerId = s.id(0), noTrigger = false) => record(s, 'kill.coverage',
  { playerId, metric, fromRound: 1, throughRound: 20 }, { closed: true, complete: true, noTrigger });

function payload(s, key) {
  if (['mouse', 'deer', 'skunk', 'spider', 'mandarin-duck', 'flamingo', 'weasel'].includes(key))
    return { targetId: s.id(3) };
  if (key === 'viper') return { gameRound: 10, targetRank: 2 };
  if (key === 'monkey') return { predictions: order.map((seat, index) => ({ playerId: s.id(seat), rank: index + 1 })) };
  if (key === 'wolf') return { targetIds: [3, 4, 5].map(seat => s.id(seat)) };
  if (key === 'peacock') return { gameRounds: [10, 12, 14], tribes: ['野兽'] };
  if (key === 'owl') return { gameRound: 10 };
  if (['cat', 'rabbit', 'fox'].includes(key)) return { gameRound: 3, effectiveRound: 4 };
  return {};
}

function physicalFacts(s, key) {
  const places = key === 'rooster' ? [0, 1, 2, 3, 4, 5, 6, 7] : order;
  for (const [index, seat] of places.entries()) {
    record(s, 'placement.final', { playerId: s.id(seat) }, { rank: index + 1 });
    if (index) record(s, 'eliminationRound', { playerId: s.id(seat) },
      { gameRound: key === 'pufferfish' && seat === 0 ? 12
        : ['wolf', 'spider'].includes(key) && seat === 3 || key === 'flamingo' && seat === 4 ? 12 : 20 });
  }
  record(s, 'game.terminal', { kind: 'rules' }, { gameRound: 20 });
  record(s, 'game.clock', {}, { gameRound: 20, phase: 'complete' });
  if (key === 'goshawk') record(s, 'armor.initial', {}, { initialArmorByPlayer:
    Object.fromEntries(raw(s).players.map(player => [player.id, player.id === s.id(3) ? 20 : 10])) });
  if (key === 'fox') for (const kind of ['opponent.next', 'opponent.actual'])
    record(s, kind, { playerId: s.id(0), gameRound: 4 }, { opponentId: s.id(3), ghost: false });
  if (['wolf', 'spider', 'flamingo'].includes(key)) {
    const killer = key === 'flamingo' ? 3 : 0, victim = key === 'flamingo' ? 4 : 3;
    record(s, 'kill', { victimId: s.id(victim), gameRound: 12 }, { killerId: s.id(killer), lethal: true,
      alivePlayerIds: raw(s).players.filter(player => player.id !== s.id(victim)).map(player => player.id) });
    closed(s, 'kills', s.id(killer));
    if (key === 'spider') closed(s, 'kills', s.id(3));
  }
  if (key === 'hedgehog') record(s, 'damage', { playerId: s.id(0), gameRound: 12, occurrence: 1 },
    { killerId: s.id(3), damage: 10, outcome: 'loss' });
  if (key === 'peacock') for (const gameRound of [10, 12, 14]) record(s, 'tribe.count',
    { playerId: s.id(0), gameRound, tribes: ['野兽'] }, { opponentId: s.id(3), selfCount: 2, opponentCount: 2 });
  if (key === 'owl') record(s, 'battle.result', { playerId: s.id(0), gameRound: 12 },
    { opponentId: s.id(3), outcome: 'win', ghost: false, lethal: false });
  if (key === 'dog') {
    record(s, 'survival.killable', { playerId: s.id(0), gameRound: 12 },
      { opponentId: s.id(3), killable: true, survived: true, hasIceBlock: false });
    closed(s, 'survival');
  }
  if (key === 'rooster') {
    record(s, 'armor.terminal', { playerId: s.id(0), gameRound: 20 }, { armor: 1 });
    record(s, 'battle.courage', { playerId: s.id(0), gameRound: 12 },
      { opponentId: s.id(3), selfHealth: 10, opponentHealth: 20, damage: 10 });
    closed(s, 'courage'); closed(s, 'kills', s.id(0), true);
  }
  if (key === 'pufferfish') record(s, 'board.recruitStart', { gameRound: 13 }, {
    players: [...order.filter(seat => seat !== 0), 0].map((seat, index) => ({ playerId: s.id(seat),
      place: index + 1, health: seat === 0 ? 0 : 30 })) });
  // Every shared placement used by the oracle must come from the generic ledger.
  for (const player of raw(s).players) {
    const placement = createRoomFacts(raw(s)).get('placement.final', { playerId: player.id });
    const id = raw(s).current.ruleFacts.find(row => row.kind === 'placement.final' && row.key.playerId === player.id).id;
    assert.equal(placement.source, 'human');
    assert.ok(placement.refs.some(ref => ref.identity.factId === id));
  }
}

function correction(s, key) {
  if (!criticalFact[key]) return;
  const semantics = () => deriveScores(loadRuleSet(), raw(s)).effects
    .filter(row => row.source.animalKey === key && row.source.subjectId === s.id(0))
    .map(row => ({ kind: row.kind, recipient: row.recipient ?? null, delta: row.delta ?? null,
      rule: row.rule ?? null, round: row.round ?? null }));
  const original = semantics(), row = raw(s).current.ruleFacts.find(fact => fact.kind === criticalFact[key]);
  s.act('withdraw_rule_fact', { factId: row.id, version: row.version, note: '撤回关键观察检查影响',
    operationId: `generic-${key}-withdraw-key-fact` });
  assert.notDeepEqual(semantics(), original, `${key} must react to withdrawn physical evidence`);
  record(s, row.kind, row.key, row.value);
  assert.deepEqual(semantics(), original);
}

function compliance(s, key, effects) {
  if (!restriction[key]) return;
  const rule = restriction[key], rows = effects.filter(row => row.kind === 'constraint' && row.rule === rule);
  const expected = key === 'fox' || key === 'goshawk' ? [s.id(3)]
    : raw(s).players.filter(player => key !== 'pangolin' || player.id !== s.id(0)).map(player => player.id);
  assert.deepEqual([...new Set(rows.map(row => row.recipient))].sort(), expected.sort());
  assert.equal(rows.length, key === 'pangolin' ? 14 : expected.length);
  assert.deepEqual([...new Set(rows.map(row => row.round))].sort(), key === 'pangolin' ? [1, 2]
    : key === 'goshawk' ? [1] : [4]);
  const effect = rows.find(row => row.recipient === s.id(3)), gameRound = key === 'pangolin' ? 1
    : key === 'goshawk' ? 3 : 4;
  const query = { playerId: effect.recipient, gameRound }, definition = CONSTRAINT_DEFINITIONS.find(row => row.rule === rule);
  const verdict = () => evaluateConstraint(definition, createRoomFacts(raw(s)), query, effect).state;
  if (key === 'cat' || key === 'rabbit') {
    record(s, 'tavern.upgrade', query, { upgraded: key === 'cat', fromTier: 1,
      toTier: key === 'cat' ? 2 : 1, explicitEvent: key === 'cat' });
    if (key === 'rabbit') record(s, 'tavern.affordability', query,
      { canUpgrade: true, exceptionAccepted: false, shortfall: 0 });
    assert.equal(verdict(), 'violated');
    if (key === 'rabbit') {
      const row = raw(s).current.ruleFacts.at(-1);
      s.act('revise_rule_fact', { factId: row.id, version: row.version, key: row.key,
        value: { canUpgrade: false, exceptionAccepted: true, shortfall: 1 }, note: '更正可用资源',
        operationId: 'generic-rabbit-capacity-correction' });
      assert.equal(verdict(), 'notApplicable');
    }
  } else if (key === 'goshawk') {
    for (const gameRound of [1, 2, 3]) record(s, 'darkGift.count', { ...query, gameRound }, { used: 1 });
    assert.equal(verdict(), 'violated');
  } else {
    record(s, 'board.minionCount', query, { count: key === 'fox' ? 7 : 0, cannotPlay: false });
    assert.equal(verdict(), key === 'fox' ? 'violated' : 'satisfied');
    const row = raw(s).current.ruleFacts.at(-1);
    s.act('revise_rule_fact', { factId: row.id, version: row.version, key: row.key,
      value: { count: key === 'fox' ? 6 : 1, cannotPlay: false }, note: '更正开战阵容数量',
      operationId: `generic-${key}-board-correction` });
    assert.equal(verdict(), key === 'fox' ? 'satisfied' : 'violated');
  }
}

for (const key of ANIMAL_KEYS.filter(animal => animal !== 'lion'))
  test(`R1.5 ${key}: public declaration and generic physical facts → catalog effect`, () => {
    const intercept = ['bear', 'turtle', 'skunk'].includes(key);
    const s = intercept ? secondRound([key, 'panda', 'deer', 'mouse', 'weasel', 'monkey', 'cat', 'rabbit'], 'peacock')
      : sourceScenario(key, 'native');
    let request, copy;
    if (key === 'parrot') {
      copy = declare(s, { mode: 'copy', targetId: s.id(3) });
      request = declare(s, { mode: 'use', targetId: s.id(3) });
    } else if (pre.has(key)) request = declare(s, payload(s, key));
    if (request) { receipts(s, request.id); complete(s, request.id); }
    if (key === 'goshawk') physicalFacts(s, key);
    else {
      for (const skill of s.room.current.skills.filter(row => row.collaboration)) receipts(s, skill.id);
      startGame(s);
      if (['cat', 'rabbit', 'fox'].includes(key)) request = declare(s, payload(s, key));
      if (key === 'viper') s.act('confirm_viper_target', { requestId: request.id, payload: { targetId: s.id(3) } });
      if (['weasel', 'koi'].includes(key)) {
        // Old engine remains authoritative until 5a; rank is only a lifecycle prerequisite.
        rank(s); s.act('finish_game');
        request = key === 'koi'
          ? (s.act('request_skill', { payload: payload(s, key), operationId: 'generic-koi-locked-dice' }, s.players[0]),
            s.skill(raw(s).current.skills.at(-1).id))
          : declare(s, payload(s, key));
      }
      physicalFacts(s, key);
    }
    const before = structuredClone(raw(s)), derived = deriveScores(loadRuleSet(), raw(s)), subject = s.id(0);
    assert.deepEqual(raw(s), before);
    const own = derived.effects.filter(row => row.source?.animalKey === key && row.source.subjectId === subject);
    const sum = recipient => own.filter(row => row.kind === 'score' && row.recipient === recipient)
      .reduce((total, row) => total + row.delta, 0);
    if (Object.hasOwn(expectedScore, key)) assert.equal(sum(subject), expectedScore[key]);
    if (key === 'mouse') assert.equal(sum(s.id(3)), -2);
    if (key === 'deer') assert.equal(sum(s.id(3)), 0);
    if (['weasel', 'mandarin-duck'].includes(key)) assert.equal(sum(s.id(3)), -1);
    if (key === 'monkey') assert.equal(own.filter(row => row.kind === 'score' && row.delta === 1).length, 8);
    if (key === 'peacock') assert.equal(sum(s.id(3)), 3);
    if (key === 'owl') assert.equal(sum(s.id(3)), 0.5);
    if (key === 'koi') assert.deepEqual(s.skill(request.id).koiRoll.dice, [6, 6]);
    if (restriction[key]) assert.ok(own.some(row => row.kind === 'constraint' && row.rule === restriction[key]));
    if (key === 'goshawk') {
      const factId = raw(s).current.ruleFacts.find(row => row.kind === 'armor.initial').id;
      assert.ok(own.every(row => row.refs.some(ref => ref.kind === 'armor.initial' && ref.identity.factId === factId)));
    }
    if (key === 'panda') { assert.equal(sum(s.id(3)), -1); assert.equal(sum(s.id(7)), 1); }
    if (key === 'hedgehog') assert.equal(sum(s.id(3)), -1);
    if (key === 'viper') assert.equal(sum(s.id(3)), -2);
    // Reflecting panda's positive point incurs the catalog's half-point cost.
    if (key === 'skunk') assert.equal(sum(subject), -0.5);
    if (key === 'bear') assert.ok(derived.effects.some(row => row.recipient === subject && row.immune));
    if (key === 'turtle') assert.ok(derived.effects.some(row => row.recipient === subject && row.turtleAdjusted
      && row.delta === 0.5));
    if (key === 'parrot') {
      assert.ok(derived.instances.some(row => row.animalKey === 'mouse' && row.origin === 'copy'
        && row.subject === subject && row.sourceUseId === copy.id));
      assert.equal(derived.effects.filter(row => row.source?.animalKey === 'mouse' && row.source.origin === 'copy'
        && row.recipient === subject).reduce((total, row) => total + row.delta, 0), 2);
    }
    if (key === 'pufferfish') {
      assert.equal(derived.blasts.length, 1);
      assert.equal(derived.placements.find(row => row.playerId === subject).outcome.value, 8);
      assert.deepEqual(derived.placements.toSorted((a, b) => a.outcome.value - b.outcome.value).map(row => row.playerId),
        [...order.filter(seat => seat !== 0), 0].map(seat => s.id(seat)));
    }
    compliance(s, key, own);
    const roots = [request?.id, ...derived.instances.filter(row => row.subject === subject && row.animalKey === key)
      .map(row => row.instanceId)].filter(Boolean).map(encodeURIComponent);
    assert.deepEqual(derived.needs.filter(row => roots.some(root => row.key.startsWith(root + ':'))), []);
    assert.equal(raw(s).current.battleReports.length, 0);
    assert.equal(raw(s).current.combatEvents.length, 0);
    assert.equal(raw(s).current.damageReports.length, 0);
    assert.equal(raw(s).current.scenarioFacts, undefined);
    correction(s, key);
  });
