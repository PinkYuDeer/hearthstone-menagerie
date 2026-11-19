import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const row = name => roomSample(name).registrations[0];
const people = ids => ids.map((id, seat) => ({ id, name: `选手${seat + 1}`, seat: seat + 1, number: seat + 1, connected: true,
  animalKey: null, bans: [], placement: null, total: 0 }));
const seats = people(roomSample('pregame-display-judge').display.participants.map(person => person.id));

async function setup(t, registration, participants) {
  const dom = roomDom(t), commands = [];
  const { SchemaForm } = await loadRoomModule(t, 'components/schema-form.tsx');
  dom.mount(SchemaForm, { registration, participants, submit: async command => { commands.push(command); } });
  const button = label => dom.root.querySelector(`button[aria-label="${label}"]`);
  const press = label => dom.act(() => button(label).click());
  const send = () => dom.act(async () => {
    dom.root.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  });
  return { dom, commands, button, press, send };
}

test('random: a single player picker draws one room player and submits it with the fixed command', async t => {
  const registration = row('declaration-pregame-player-required');
  const f = await setup(t, registration, seats);
  const label = '随机选择' + registration.form.properties.payload.properties.targetId.title;
  assert.ok(f.button(label), 'the player select carries a random button');
  await f.press(label);
  assert.notEqual(f.dom.root.querySelector('select[name="payload.targetId"]').value, '');
  await f.send();
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].type, registration.command.type);
  assert.ok(seats.some(person => person.id === f.commands[0].payload.payload.targetId));
});

test('random: monkey predictions fill all eight rows with distinct players and distinct ranks in one draw', async t => {
  const registration = row('declaration-pregame-god-monkey');
  const f = await setup(t, registration, seats);
  await f.press('一键随机全部八人名次竞猜');
  assert.equal(f.dom.root.querySelectorAll('select[name^="payload.predictions"]').length, 8);
  await f.send();
  assert.equal(f.commands.length, 1, f.dom.root.querySelector('[role="alert"]')?.textContent);
  const { predictions } = f.commands[0].payload.payload;
  assert.deepEqual(f.commands[0].payload.kind, registration.command.payload.kind);
  assert.deepEqual(new Set(predictions.map(item => item.playerId)), new Set(seats.map(person => person.id)));
  assert.deepEqual(predictions.map(item => item.rank).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('random: a judge spot check chooses how many players, then draws that many distinct ones', async t => {
  const registration = row('post-review-playing-judge-god-panda');
  const field = registration.form.properties.payload.properties.simultaneousPlayerIds;
  const participants = people(field.items.enum);
  const f = await setup(t, registration, participants);
  const count = f.dom.root.querySelector(`select[aria-label="随机选择${field.title}的人数"]`);
  assert.equal(count.options.length, 8);
  await f.dom.act(() => {
    count.value = '3';
    count.dispatchEvent(new f.dom.window.Event('change', { bubbles: true }));
  });
  await f.press('随机选择' + field.title);
  const checked = [...f.dom.root.querySelectorAll('input[type="checkbox"]')].filter(box => box.checked);
  assert.equal(checked.length, 3);
  assert.equal(f.button('一键随机全部逐人修正'), null, 'per-player corrections are not a unique player list');
  await f.send();
  assert.equal(f.commands[0].type, 'adjudicate_panda');
  assert.equal(f.commands[0].payload.instanceId, registration.command.payload.instanceId);
  assert.equal(new Set(f.commands[0].payload.payload.simultaneousPlayerIds).size, 3);
});

test('random: draws are uniform without replacement and report impossible pools', async t => {
  const { distinct, pick } = await loadRoomModule(t, 'components/random-fill.tsx');
  assert.equal(pick([], () => 0), null);
  assert.equal(pick(['a', 'b'], () => .99), 'b');
  assert.deepEqual(distinct([['a'], ['a', 'b']], () => 0), ['a', 'b']);
  assert.equal(distinct([['a'], ['a']], () => 0), null);
  const values = distinct(Array.from({ length: 8 }, () => ['1', '2', '3', '4', '5', '6', '7', '8']));
  assert.equal(new Set(values).size, 8);
});
