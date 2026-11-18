import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

for (const stage of ['ban', 'pick']) for (const role of ['judge', 'player', 'observer']) {
  test(`draft ${stage}/${role}: show the supplied turn, visible choices and this viewer's actions`, async t => {
    const { display, registrations, control } = roomSample(`draft-${stage}-${role}`);
    const { Draft } = await loadRoomModule(t, 'phases/draft.tsx');
    const dom = roomDom(t), sent = [];
    const model = { standings: [], history: [], scores: [], referees: [], symbiosis: null, resultConflicts: [], ...display };
    dom.mount(Draft, { display: model, registrations, control, busy: false, submit: async command => { sent.push(command); } });
    const order = dom.root.querySelector('[aria-label="本局选禁顺序"] ol');
    const pool = dom.root.querySelector('[aria-label="动物池"]');
    assert.ok(order && pool);
    assert.deepEqual([...order.children].map(li => li.dataset.playerId), display.draft.order.map(row => row.playerId));
    for (const [i, slot] of display.draft.order.entries()) {
      const li = order.children[i], person = display.participants.find(row => row.id === slot.playerId);
      assert.ok(li.textContent.includes(person.name));
      assert.equal(li.dataset.status, slot.status);
      assert.equal(li.textContent.includes('已选：'), person.animalKey !== null, 'a seat assignment appears only after disclosure');
      assert.equal(li.textContent.includes('已禁：'), person.bans.length > 0, 'browsing the public pool must not reveal private bans');
      assert.equal(li.getAttribute('aria-current') === 'step', slot.playerId === display.draft.turnId);
    }
    const canChoose = registrations.some(row => ['stage_draft', 'pick'].includes(row.command?.type));
    const choose = [...pool.querySelectorAll('button:not([disabled])')].filter(button =>
      /^(?:选择|撤回选择|禁用|撤回禁用)/u.test(button.getAttribute('aria-label') ?? ''));
    assert.equal(Boolean(choose.length), canChoose, 'browse-only spectators may inspect a card but cannot submit a choice');
    assert.deepEqual(sent, [], 'viewing a draft never writes a selection or readiness receipt');
  });
}
