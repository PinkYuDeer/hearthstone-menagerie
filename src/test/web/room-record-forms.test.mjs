import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, rank, confirmOpenNotices } from '#test/server/support/room.mjs';
import { openPage, fill } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// Record forms (key-behaviours “页面” W05, W06, W08–W10): kills, judge combat, settlement
// facts, judge rule facts and the lion board. Rooms come from the server fixtures through
// real commands; every submitted action is forwarded to the room, so a payload the server
// refuses fails the test.
const operation = /^[A-Za-z0-9_-]{16,100}$/;
const playing = key => { const s = sourceScenario(key, 'native'); confirmOpenNotices(s); s.act('start_game'); return s; };
const postgame = key => { const s = playing(key); rank(s); confirmOpenNotices(s); s.act('finish_game'); return s; };

test('W05 wolf player records a kill of a hunt target → record_combat for the declared hunt, pending judge review', async () => {
  const s = sourceScenario('wolf', 'native');
  s.act('request_skill', { payload: { targetIds: [s.id(3), s.id(4), s.id(5)] } }, s.players[0]);
  confirmOpenNotices(s); s.act('start_game');
  const p = openPage(s, 0);
  const form = p.mount(actions.combatMarkup()).querySelector('.player-combat-form');
  assert.deepEqual(form.querySelector('[name="combatTargetId"]').options.map(option => option.value).filter(Boolean), [s.id(3), s.id(4), s.id(5)]);
  fill(form, { outcome: 'kill', combatTargetId: s.id(4), gameRound: 6 });
  await p.submit(form);
  assert.deepEqual(p.calls, [['record_combat', { skillRequestId: form.dataset.skill, killerId: s.id(0), victimId: s.id(4),
    gameRound: 6, lethal: true, damage: null }]]);
});

test('W06 judge records a key combat → record_combat with killer, victim, round, damage and lethal', async () => {
  const s = playing('wolf'), p = openPage(s, 'judge');
  const form = p.mount(actions.combatMarkup()).querySelector('#combat-form');
  await p.submit(form);
  assert.deepEqual(p.calls, [], 'required fields block an empty form');
  fill(form, { killerId: s.id(1), victimId: s.id(6), gameRound: 7, damage: 12, lethal: true });
  await p.submit(form);
  assert.deepEqual(p.calls, [['record_combat', { killerId: s.id(1), victimId: s.id(6), gameRound: 7, damage: 12, lethal: true }]]);
});

const fact = s => ({ factType: 'health_loss', subjectId: s.id(0), targetId: s.id(2), gameRound: 9, value: 6, occurrence: 1, factNote: '第 9 回合实际扣血' });
const expectedFact = s => ({ type: 'health_loss', subjectId: s.id(0), targetId: s.id(2), gameRound: 9, value: 6, occurrence: 1, note: '第 9 回合实际扣血' });

test('W08 settlement facts: player submits, revises and withdraws; judge reviews → *_settlement_fact with a stable operation per content', async () => {
  const s = postgame('mouse');
  const player = openPage(s, 0);
  assert.equal(player.mount(actions.settlementFactsMarkup()).querySelectorAll('form').length, 1);
  const submit = player.mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="submit"]');
  fill(submit, fact(s));
  await player.submit(submit);
  const [[type, body]] = player.calls;
  assert.equal(type, 'submit_settlement_fact');
  assert.match(body.operationId, operation);
  assert.deepEqual(body, { fact: expectedFact(s), operationId: body.operationId });

  // Judge review of the pending record.
  const judge = openPage(s, 'judge');
  const record = judge.ui.room.current.settlementFacts[0];
  const review = judge.mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="review"]');
  fill(review, { value: 5, approved: 'false', note: '实际为 5 点' });
  await judge.submit(review);
  const [reviewType, reviewBody] = judge.calls[0];
  assert.equal(reviewType, 'review_settlement_fact');
  assert.deepEqual(reviewBody, { factId: record.id, version: record.version, fact: { ...expectedFact(s), value: 5 },
    note: '实际为 5 点', approved: false, operationId: reviewBody.operationId });

  // The submitter corrects the returned fact, then withdraws it.
  const again = openPage(s, 0);
  const returned = again.ui.room.current.settlementFacts[0];
  const revise = again.mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="revise"]');
  fill(revise, { value: 5 });
  await again.submit(revise);
  assert.deepEqual(again.calls[0], ['revise_settlement_fact', { factId: returned.id, version: returned.version,
    fact: { ...expectedFact(s), value: 5 }, operationId: again.calls[0][1].operationId }]);
  const latest = again.refresh().current.settlementFacts[0];
  const withdraw = again.mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="withdraw"]');
  fill(withdraw, { note: '重复登记' });
  await again.submit(withdraw);
  assert.deepEqual(again.calls[1], ['withdraw_settlement_fact', { factId: latest.id, version: latest.version, note: '重复登记',
    operationId: again.calls[1][1].operationId }]);
  assert.equal(again.refresh().current.settlementFacts[0].status, 'withdrawn');
});

test('W08 settlement facts: the judge has no submit form; a retried identical submission keeps its operation', async () => {
  const s = postgame('mouse');
  assert.equal(openPage(s, 'judge').mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="submit"]'), null);
  const p = openPage(s, 0);
  const form = p.mount(actions.settlementFactsMarkup()).querySelector('form[data-fact-action="submit"]');
  fill(form, fact(s));
  p.failNext();
  await p.submit(form);
  await p.submit(form);
  assert.equal(p.calls[1][1].operationId, p.calls[0][1].operationId);
  assert.equal(p.refresh().current.settlementFacts.length, 1);
});

/** Values for one rule-fact form, by field name; `definition` supplies enum options. */
function ruleFactInput(kind, s, form) {
  const option = name => form.querySelector(`[name="${name}"]`).options.map(item => item.value).find(Boolean);
  const all = s.room.players.map(player => player.id);
  switch (kind) {
    case 'kill': return { fill: { 'key.victimId': s.id(3), 'key.gameRound': 5, 'value.killerId': s.id(1), 'value.lethal': 'true',
      'value.alivePlayerIds': all.filter(id => id !== s.id(3)).join('、') },
      key: { victimId: s.id(3), gameRound: 5 }, value: { killerId: s.id(1), lethal: true, alivePlayerIds: all.filter(id => id !== s.id(3)) } };
    case 'damage': return { fill: { 'key.playerId': s.id(0), 'key.gameRound': 3, 'key.occurrence': 1, 'value.killerId': s.id(1),
      'value.damage': 5, 'value.outcome': option('value.outcome') },
      key: { playerId: s.id(0), gameRound: 3, occurrence: 1 }, value: { killerId: s.id(1), damage: 5, outcome: option('value.outcome') } };
    case 'board.recruitStart': {
      const rows = all.map((playerId, index) => ({ playerId, place: index + 1, health: 30 - index }));
      return { fill: { 'key.gameRound': 6, ...Object.fromEntries(rows.flatMap((row, index) => [[`value.players.${index}.playerId`, row.playerId],
        [`value.players.${index}.place`, row.place], [`value.players.${index}.health`, row.health]])) },
        key: { gameRound: 6 }, value: { players: rows } };
    }
    case 'armor.initial': {
      const armor = Object.fromEntries(all.map((id, index) => [id, index]));
      return { fill: Object.fromEntries(all.map(id => [`value.initialArmorByPlayer.${id}`, armor[id]])), key: {}, value: { initialArmorByPlayer: armor } };
    }
    // An explicit upgrade event without tiers: the nullable tiers left empty are sent as null.
    case 'tavern.upgrade': return { fill: { 'key.playerId': s.id(2), 'key.gameRound': 4, 'value.upgraded': 'true', 'value.explicitEvent': 'true' },
      key: { playerId: s.id(2), gameRound: 4 }, value: { upgraded: true, fromTier: null, toTier: null, explicitEvent: true } };
    // An optional field left empty is omitted.
    case 'battle.result': return { fill: { 'key.playerId': s.id(0), 'key.gameRound': 4, 'value.opponentId': s.id(5),
      'value.outcome': option('value.outcome'), 'value.ghost': 'false' },
      key: { playerId: s.id(0), gameRound: 4 }, value: { opponentId: s.id(5), outcome: option('value.outcome'), ghost: false } };
    default: throw new Error(kind);
  }
}

for (const kind of ['kill', 'damage', 'board.recruitStart', 'armor.initial', 'tavern.upgrade', 'battle.result']) {
  test(`W09 judge rule fact ${kind}: generated form with legal values → record_rule_fact the server accepts`, async () => {
    const s = playing('mouse'), p = openPage(s, 'judge');
    const form = p.mount(actions.ruleFactsMarkup()).querySelectorAll('form[data-rule-fact-action="record"]')
      .find(item => item.dataset.kind === kind);
    const input = ruleFactInput(kind, s, form);
    fill(form, { ...input.fill, note: '裁判核对' });
    await p.submit(form);
    const [[type, body]] = p.calls;
    assert.equal(type, 'record_rule_fact');
    assert.match(body.operationId, operation);
    assert.deepEqual(body, { note: '裁判核对', expectedScope: { roomId: s.room.id, roomRound: s.room.roundNumber, attemptId: null },
      kind, key: input.key, value: input.value, operationId: body.operationId });
    assert.ok(p.ui.room.current.ruleFacts.some(record => record.kind === kind && record.status === 'accepted'));
  });
}

test('W09 judge rule fact: correction and withdrawal of an accepted record → revise_rule_fact, withdraw_rule_fact', async () => {
  const s = playing('mouse'), p = openPage(s, 'judge');
  const find = action => p.mount(actions.ruleFactsMarkup()).querySelectorAll(`form[data-rule-fact-action="${action}"]`).find(item => item.dataset.kind === 'eliminationRound');
  const recordForm = fill(find('record'), { 'key.playerId': s.id(7), 'value.gameRound': 12 });
  await p.submit(recordForm);
  const record = p.ui.room.current.ruleFacts.find(item => item.kind === 'eliminationRound');
  const revise = find('revise');
  fill(revise, { 'value.gameRound': 13, note: '回放核对为第 13 回合' });
  await p.submit(revise);
  const scope = { roomId: s.room.id, roomRound: s.room.roundNumber, attemptId: null };
  assert.deepEqual(p.calls[1], ['revise_rule_fact', { note: '回放核对为第 13 回合', expectedScope: scope, factId: record.id,
    version: record.version, key: { playerId: s.id(7) }, value: { gameRound: 13 }, operationId: p.calls[1][1].operationId }]);
  const revised = p.ui.room.current.ruleFacts.find(item => item.kind === 'eliminationRound' && item.status === 'accepted');
  const withdraw = find('withdraw');
  fill(withdraw, { note: '登记错人' });
  await p.submit(withdraw);
  assert.deepEqual(p.calls[2], ['withdraw_rule_fact', { note: '登记错人', expectedScope: scope, factId: revised.id,
    version: revised.version, operationId: p.calls[2][1].operationId }]);
  assert.equal(p.ui.room.current.ruleFacts.some(item => item.kind === 'eliminationRound' && item.status === 'accepted'), false);
});

test('W10 lion: judge fills the eight-player survivor board of the effective round → record_lion_survivor_board', async () => {
  const s = playing('lion');
  s.act('request_skill', { payload: { gameRound: 10 } }, s.players[0]);
  const p = openPage(s, 'judge');
  const use = p.ui.room.current.skills.find(skill => skill.lionSelection);
  const form = p.mount(actions.lionSurvivorTargetMarkup(use)).querySelector('.lion-survivor-board-form');
  const order = [1, 3, 2, 0, 4, 5, 6, 7];
  const players = order.map((seat, index) => ({ playerId: s.id(seat), place: index + 1, health: 30 - index }));
  fill(form, { ...Object.fromEntries(players.flatMap(row => [[`place:${row.playerId}`, row.place], [`health:${row.playerId}`, row.health]])),
    confirmed: true, note: '回放核对' });
  await p.submit(form);
  const sorted = s.room.players.map(player => players.find(row => row.playerId === player.id));
  assert.deepEqual(p.calls, [['record_lion_survivor_board', { requestId: use.id, gameRound: 11, players: sorted, confirmed: true, note: '回放核对' }]]);
  assert.equal(p.ui.room.current.skills.find(skill => skill.id === use.id).lionTargetId, s.id(7));
});
