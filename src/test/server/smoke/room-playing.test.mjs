import assert from 'node:assert/strict';
import test from 'node:test';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices } from '#test/server/support/room.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

// Only this smoke test connects the real component to the executor. Pure page tests never load the engine.
test('playing: the seated player submits a physical placement through the UI; a spectator sees the accepted result', async t => {
  const s = contractRoom();
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  confirmOpenNotices(s);
  s.start();
  const actor = s.players[0], roomId = s.room.id;
  const read = token => s.engine.getRoomPage(roomId, token);
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  const page = read(actor.token);
  assert.equal(page.display.stage, 'playing');
  const placement = page.registrations.find(row => row.command?.type === 'rank' && row.command.payload.rank === 8);
  assert.ok(placement, 'an actual rank form was offered to the seated player');
  const commands = [];
  dom.mount(Playing, { ...page, busy: false, submit: async command => {
    s.engine.action(roomId, actor.token, { ...command.payload, type: command.type, revision: page.display.revision });
    commands.push(command);
  } });
  const card = [...dom.root.querySelectorAll('details')].find(item => item.querySelector('summary')?.textContent.includes(placement.title));
  assert.ok(card, `form presented: ${placement.title}`);
  await dom.act(() => { card.open = true; card.dispatchEvent(new dom.window.Event('toggle')); });
  const victim = page.display.participants.find(person => person.seat === 2);
  const select = card.querySelector('select[name="playerId"]');
  const option = [...select.options].find(item => item.textContent === victim.name);
  assert.ok(option, `select ${victim.name} from the published choices`);
  await dom.act(() => {
    select.value = option.value;
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  await dom.act(async () => card.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  assert.deepEqual(commands, [{ type: placement.command.type, payload: { ...placement.command.payload, playerId: victim.id } }]);
  const observer = read();
  assert.equal(observer.display.participants.find(person => person.id === victim.id).placement, 8);
  dom.mount(Playing, { ...observer, busy: false, submit: async () => assert.fail('observer submitted') });
  assert.ok(dom.root.querySelector('[aria-label="本局选手"]').textContent.includes(victim.name));
  assert.equal(dom.root.querySelector(`form[aria-label="${placement.title}"]`), null);
});
