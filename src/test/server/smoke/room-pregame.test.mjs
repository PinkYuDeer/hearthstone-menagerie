import assert from 'node:assert/strict';
import test from 'node:test';
import { animalKeys } from '#test/server/support/animals.mjs';
import { contractRoom } from '#test/server/support/public-room-contract.mjs';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

// This deterministic opening has one mandatory target declaration and a passive entry notice. No direct state edits or waivers.
test('pregame: a judge chooses a legal ability, seated players declare and acknowledge, then a normal start reaches playing', async t => {
  const opening = ['pangolin', 'deer', 'cat', 'rabbit', 'elephant', 'fox', 'rooster', 'panda'];
  const s = contractRoom({}, { allowedAnimalKeys: [...opening, ...animalKeys.filter(key => !opening.includes(key))] });
  s.act('draw');
  s.act('advance');
  const id = s.room.id, dom = roomDom(t), { Pregame } = await loadRoomModule(t, 'phases/pregame.tsx');
  const pageFor = actor => s.engine.getRoomPage(id, actor?.token);
  const sent = [];
  const mount = actor => {
    const page = pageFor(actor);
    dom.mount(Pregame, { ...page, busy: false, submit: async command => {
      s.engine.action(id, actor.token, { ...command.payload, type: command.type, revision: page.display.revision });
      sent.push(command);
    } });
    return page;
  };
  async function submitForm(actor, type, selectField, choice) {
    const page = mount(actor), row = page.registrations.find(item => item.command?.type === type);
    assert.ok(row, `this viewer is offered ${type}`);
    const card = [...dom.root.querySelectorAll('details')].find(item => item.querySelector('summary')?.textContent.includes(row.title));
    assert.ok(card);
    await dom.act(() => { card.open = true; card.dispatchEvent(new dom.window.Event('toggle')); });
    const form = card.querySelector('form'), previous = sent.length;
    if (selectField) {
      const select = form.elements.namedItem(selectField);
      const label = choice(row, page.display);
      const option = [...select.options].find(item => item.textContent === label);
      assert.ok(option, `real form offers ${label}`);
      await dom.act(() => { select.value = option.value; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    }
    await dom.act(async () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(sent.length, previous + 1, `executor accepted ${type}: ${form.textContent}`);
    return row;
  }
  assert.equal(pageFor(s.judge).control.command, null);
  const ability = await submitForm(s.judge, 'choose_god_role', 'animalKey', row => row.form.properties.animalKey.optionLabels.bear);
  assert.deepEqual(sent[0], { type: ability.command.type, payload: { ...ability.command.payload, animalKey: 'bear' } });
  const declarer = s.players[1], target = s.id(2);
  await submitForm(declarer, 'request_skill', 'payload.targetId', (_row, display) => display.participants.find(p => p.id === target).name);
  await submitForm(s.judge, 'notify_skill');
  assert.equal(pageFor(s.judge).control.command, null, 'delivery alone does not satisfy the entry acknowledgements');
  for (const player of s.players) {
    const row = pageFor(player).registrations.find(item => item.command?.type === 'acknowledge_skill_collaboration');
    if (row) s.act(row.command.type, row.command.payload, player);
  }
  const ready = mount(s.judge);
  assert.deepEqual(ready.control.command, { type: 'start_game', payload: {} });
  const start = [...dom.root.querySelectorAll('[aria-label="阶段推进"] button')].find(button => button.textContent.includes('开始游戏'));
  assert.ok(start && !start.disabled);
  await dom.act(async () => start.click());
  assert.deepEqual(sent.at(-1), ready.control.command);
  assert.equal(pageFor().display.stage, 'playing');
});
