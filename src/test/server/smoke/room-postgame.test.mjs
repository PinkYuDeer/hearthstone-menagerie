import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices, declare, rank } from '#test/server/support/room.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

// Only this phase's smoke test crosses the component/engine boundary. No saved room or synthetic completed review.
function postgame() {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  declare(s, { targetId: s.id(2) }, 'native', 6);
  confirmOpenNotices(s);
  s.start();
  s.act('bind_god', { gameRound: 8, rankings: s.stored().players.map(row => row.id) });
  rank(s);
  confirmOpenNotices(s);
  s.act('finish_game');
  return s;
}

test('postgame: personal attestation and judge approval unlock the ordinary settlement button, not an implicit waiver', async t => {
  const s = postgame(), owner = s.players[6], id = s.roomId;
  const read = actor => s.engine.getRoomPage(id, actor?.token);
  const calls = [], dom = roomDom(t), { Postgame } = await loadRoomModule(t, 'phases/postgame.tsx');
  function mount(actor) {
    const page = read(actor);
    dom.mount(Postgame, { ...page, busy: false, submit: async command => {
      s.engine.action(id, actor.token, { type: command.type, ...command.payload, revision: page.display.revision });
      calls.push(command);
    } });
    return page;
  }
  async function openForm(page, type) {
    const row = page.registrations.find(item => item.command?.type === type);
    assert.ok(row, `server offers ${type}`);
    const card = [...dom.root.querySelectorAll('details')].find(item => item.querySelector('summary')?.textContent.includes(row.title));
    assert.ok(card, `page shows ${row.title}`);
    await dom.act(() => { card.open = true; card.dispatchEvent(new dom.window.Event('toggle')); });
    const form = card.querySelector('form');
    assert.ok(form);
    return { form, row };
  }
  const send = form => dom.act(async () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  const click = node => dom.act(async () => node.click());

  declare(s, { targetId: s.id(3) }, 'native', 1); // The other player actually declares; no waiver is needed.
  const before = mount(s.judge);
  assert.ok(!before.control.command && before.control.blockers.length, 'normal settlement waits for the combat attestation');
  assert.equal(dom.root.querySelector('[aria-label="阶段推进"] button'), null);
  const mine = mount(owner);
  assert.equal(mine.display.stage, 'postgame');
  const entry = await openForm(mine, 'submit_postgame_combat_check');
  await send(entry.form);
  assert.deepEqual(calls, [], 'opening the confirmation does not attest');
  await click([...entry.form.querySelectorAll('button')].find(button => button.textContent === '确认提交'));
  const judged = mount(s.judge);
  const review = await openForm(judged, 'resolve_postgame_combat_check');
  const approved = review.form.elements.namedItem('approved');
  await dom.act(() => {
    approved.value = [...approved.options].find(option => option.textContent === '是').value;
    approved.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  await send(review.form);
  assert.deepEqual(calls, [entry.row.command, { type: review.row.command.type, payload: { ...review.row.command.payload, approved: true } }]);
  const completed = mount(owner).registrations.find(item => item.id === entry.row.id);
  assert.equal(completed.status, 'completed');
  assert.ok([...dom.root.querySelectorAll('summary')].some(el => el.textContent.includes(completed.title) && el.textContent.includes('已完成')));

  const ready = mount(s.judge);
  assert.equal(ready.control.command?.type, 'prepare_settlement');
  await click([...dom.root.querySelectorAll('[aria-label="阶段推进"] button')].find(button => button.textContent === '进入积分结算'));
  assert.deepEqual(calls.at(-1), ready.control.command);
  assert.equal(read().display.stage, 'settlement');
});
