import test from 'node:test';
import assert from 'node:assert/strict';
import { lobby, secondRound, confirmOpenNotices, confirmEntryNotices, rank } from '#test/server/support/room.mjs';
import { roleId } from '#test/server/support/animals.mjs';
import { openPage, fill, document } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// 待补证 (key-behaviours “页面” W15, stage 09 task 4). A game without a companion: every fact the
// derivation still needs is listed for the judge only, each item carries the form that satisfies
// it, and the judge registers them from the page until the list is empty and the game can end.
function manualGame() {
  const s = secondRound(['goshawk', 'hedgehog', 'fox', 'spider', 'mouse', 'deer', 'weasel', 'monkey'], 'bear');
  s.act('request_skill', { payload: {} }, s.players[0]);
  s.act('request_skill', { payload: { targetId: s.id(4) } }, s.players[3]);
  confirmOpenNotices(s); s.act('start_game');
  s.act('request_skill', { payload: { gameRound: 3 } }, s.players[2]);
  rank(s);
  return s;
}
const needs = p => p.mount(actions.ruleFactsMarkup()).querySelectorAll('[data-evidence-need]');
const byKind = (p, kind) => needs(p).filter(item => item.dataset.factKind === kind);

test('W15 manual game: each missing fact is listed for the judge with its form; registering them empties the list', async () => {
  const s = manualGame();
  const p = openPage(s, 'judge');
  assert.deepEqual(needs(p).map(item => item.dataset.factKind).sort(),
    ['armor.initial', 'kill.coverage', 'kill.coverage', 'opponent.actual']);

  // Goshawk: the eight initial armors.
  let form = byKind(p, 'armor.initial')[0].querySelector('form');
  fill(form, Object.fromEntries(s.room.players.map((player, index) => [`value.initialArmorByPlayer.${player.id}`, index ? 5 : 0])));
  await p.submit(form);
  assert.equal(p.calls.at(-1)[0], 'record_rule_fact');
  p.refresh();
  assert.equal(byKind(p, 'armor.initial').length, 0);

  // Fox: the actual opponent at its effect round, through the fox entry (one manual path).
  const fox = s.room.current.skills.find(use => use.payload?.gameRound === 3);
  await document.dispatch('click', byKind(p, 'opponent.actual')[0].querySelector('[data-action="bind-fox-opponent"]'));
  form = p.dialog().querySelector('#fox-opponent-form');
  fill(form, { targetId: s.id(5) });
  await p.submit(form);
  assert.deepEqual(p.calls.at(-1), ['bind_formal_fox_opponent', { requestId: fox.id, targetId: s.id(5), gameRound: 4, ghost: false }]);
  p.refresh();
  assert.equal(byKind(p, 'opponent.actual').length, 0);
  // The fox card offers the same entry while the need is open; it is gone now.
  assert.equal(p.mount(actions.skillCenterMarkup()).querySelector('[data-action="bind-fox-opponent"]'), null);

  // Spider kills and hedgehog damage: the range is closed, complete, without a trigger.
  for (const metric of ['kills', 'damage']) {
    const item = byKind(p, 'kill.coverage').find(row => row.querySelector('[name="key.metric"]').value === metric);
    form = item.querySelector('form');
    assert.equal(form.elements.namedItem('key.fromRound').value, '1');
    fill(form, { 'value.closed': 'true', 'value.complete': 'true', 'value.noTrigger': 'true' });
    await p.submit(form);
    assert.equal(p.calls.at(-1)[1].kind, 'kill.coverage');
    assert.equal(p.calls.at(-1)[1].key.metric, metric);
    p.refresh();
  }
  assert.equal(needs(p).length, 0);
  confirmOpenNotices(s); s.act('finish_game');
  assert.equal(s.room.phase, 'postgame');
});

test('W15 the fox card offers its actual-opponent entry while that fact is missing', () => {
  const s = manualGame();
  const p = openPage(s, 'judge');
  const fox = s.room.current.skills.find(use => use.payload?.gameRound === 3);
  assert.ok(p.mount(actions.skillCenterMarkup()).querySelector(`[data-action="bind-fox-opponent"][data-request="${fox.id}"]`));
});

test('W15 players and observers get no 待补证 list', () => {
  const s = manualGame();
  for (const who of [0, 2, 'observer']) {
    const p = openPage(s, who);
    assert.equal(p.ui.room.current.evidenceNeeds, undefined);
    assert.equal(p.mount(actions.ruleFactsMarkup()).querySelector('[data-evidence-needs]'), null);
  }
});

test('W15 the generic opponent form at a fox effect round opens the fox entry instead of writing the fact', async () => {
  const s = manualGame();
  const p = openPage(s, 'judge');
  const fox = s.room.current.skills.find(use => use.payload?.gameRound === 3);
  const form = p.mount(actions.ruleFactsMarkup()).querySelectorAll('form.rule-fact-form[data-kind="opponent.actual"]')
    .find(item => !item.closest('[data-evidence-need]'));
  fill(form, { 'key.playerId': s.id(2), 'key.gameRound': '4', 'value.opponentId': s.id(5), 'value.ghost': 'false' });
  const before = p.calls.length;
  await p.submit(form);
  assert.equal(p.calls.length, before);
  const dialog = p.dialog().querySelector('#fox-opponent-form');
  assert.equal(dialog.dataset.request, fox.id);
  assert.equal(dialog.dataset.round, '4');
  // Another coordinate (e.g. a ghost-pairing proof) is still a plain fact.
  fill(form, { 'key.playerId': s.id(2), 'key.gameRound': '5' });
  await p.submit(form);
  assert.equal(p.calls.at(-1)[0], 'record_rule_fact');
});

test('W15 first game: the symbiosis host is listed until the judge binds it from the God panel', async () => {
  const s = lobby();
  s.act('draw'); s.act('advance'); s.act('choose_god_role', { roleId: roleId('bear') });
  confirmEntryNotices(s); s.act('start_game');
  const p = openPage(s, 'judge');
  const [item] = needs(p);
  assert.equal(needs(p).length, 1);
  assert.equal(item.dataset.evidenceNeed.includes('god.binding'), true);
  assert.ok(item.querySelector('a[href="#god-bind-form"]'));
  const form = p.mount(actions.godPanelMarkup()).querySelector('#god-bind-form');
  fill(form, { playerId: s.id(7) });
  await p.submit(form);
  assert.deepEqual(p.calls.at(-1), ['bind_god', { gameRound: 8, playerId: s.id(7) }]);
  p.refresh();
  assert.equal(needs(p).length, 0);
});
