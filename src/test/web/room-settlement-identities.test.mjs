import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

for (const role of ['judge', 'player', 'observer']) test(`settlement ${role}: the round's identities are public, with the God's binding`,
  async t => {
    const { display, registrations, control } = roomSample(`settlement-display-${role}`);
    const { Settlement } = await loadRoomModule(t, 'phases/settlement.tsx');
    const dom = roomDom(t);
    dom.mount(Settlement, { display: { history: [], referees: [], resultConflicts: [], ...display }, registrations, control, busy: false,
      submit: async () => undefined });
    const panel = dom.root.querySelector('[aria-label="本局身份公开"]');
    assert.ok(panel);
    const cards = [...panel.querySelectorAll('li[data-participant-id]')].map(card => card.dataset.participantId);
    assert.deepEqual(cards, display.settlement.identities.map(person => person.id));
    const god = display.settlement.identities.find(person => person.kind === 'god');
    const bound = display.participants.find(person => person.id === god.boundPlayerId);
    assert.ok(panel.querySelector(`li[data-participant-id="${god.id}"]`).textContent.includes(`共生对象：${bound.name}`));
  });
