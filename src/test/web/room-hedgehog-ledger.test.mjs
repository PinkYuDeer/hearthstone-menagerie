import test from 'node:test';
import assert from 'node:assert/strict';
import { secondRound, sourceScenario, declare, confirmOpenNotices } from '#test/server/support/room.mjs';
import { openPage, fill, document } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// W16 (stage 09 task 3 walkthrough): the hedgehog is passive and has no declaration row, so its
// damage ledger is keyed by the holder. The player registers who hit them on the page, the judge
// approves it there; a God-borrowed hedgehog's ledger names the bound player and the God owner.
function playing(god = 'bear') {
  const s = secondRound(['hedgehog', 'deer', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox'], god);
  confirmOpenNotices(s); s.act('start_game');
  return s;
}
const ledgers = p => p.mount(actions.skillCenterMarkup()).querySelectorAll('.skunk-ledger');

test('W16 passive hedgehog: the player registers a damage source on the page and the judge approves it there', async () => {
  const s = playing();
  const player = openPage(s, 0);
  const [ledger] = ledgers(player);
  assert.ok(ledger, 'the hedgehog holder sees their ledger without a declaration');
  const form = ledger.querySelector('form.skunk-damage-form');
  fill(form, { source1: s.id(3), round1: '7', damage1: '12' });
  await player.submit(form);
  assert.deepEqual(player.calls.at(-1), ['report_skunk_damage', { playerId: s.id(0),
    entries: [{ outcome: 'loss', killerId: s.id(3), gameRound: 7, damage: 12 }], noTrigger: false }]);
  assert.equal(ledgers(openPage(s, 1)).length, 0, 'another player has no hedgehog ledger');

  const judge = openPage(s, 'judge');
  const approve = ledgers(judge)[0].querySelector('[data-action="approve-skunk-report"]');
  assert.ok(approve, 'the judge sees the pending report with its approval');
  await document.dispatch('click', approve);
  assert.equal(judge.calls.at(-1)[0], 'resolve_skunk_damage');
  assert.equal(s.room.current.damageReports.at(-1).status, 'approved');
});

test('W16 God-borrowed hedgehog: the judge ledger names the bound player and the God owner', async () => {
  const s = secondRound(['deer', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat'], 'hedgehog');
  confirmOpenNotices(s); s.act('start_game');
  const judge = openPage(s, 'judge');
  const ledger = [...ledgers(judge)].find(row => row.querySelector('h3').textContent.includes('上帝'));
  assert.ok(ledger, 'the God hedgehog ledger is shown to the judge');
  const form = ledger.querySelector('form.skunk-damage-form');
  fill(form, { source1: s.id(3) });
  await judge.submit(form);
  const [type, payload] = judge.calls.at(-1);
  assert.equal(type, 'report_skunk_damage');
  assert.equal(payload.actorType, 'god');
  assert.equal(payload.ownerId, s.room.god.id);
  assert.equal(payload.playerId, s.room.current.god.boundPlayerId);
  assert.equal(s.room.current.damageReports.at(-1).status, 'approved');
});

test('W16 parrot copying the hedgehog: the copy holder gets the same ledger and registers by player', async () => {
  const s = sourceScenario('hedgehog', 'copy');
  declare(s, { mode: 'copy', targetId: s.id(1) });
  confirmOpenNotices(s); s.act('start_game');
  const player = openPage(s, 0);
  const [ledger] = ledgers(player);
  assert.ok(ledger, 'the parrot holder sees a hedgehog ledger');
  const form = ledger.querySelector('form.skunk-damage-form');
  fill(form, { source1: s.id(3) });
  await player.submit(form);
  assert.deepEqual(player.calls.at(-1)[1].playerId, s.id(0));
  assert.equal(s.room.current.damageReports.at(-1).status, 'pending');
});
