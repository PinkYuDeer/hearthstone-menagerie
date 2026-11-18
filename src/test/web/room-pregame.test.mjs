import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

for (const role of ['judge', 'player', 'observer']) test(`pregame ${role}: roster and preparation work follow only this viewer's page`, async t => {
  const sample = roomSample(`pregame-display-${role}`);
  const { display, registrations, control } = sample;
  const dom = roomDom(t), { Pregame } = await loadRoomModule(t, 'phases/pregame.tsx');
  const sent = [];
  const model = { referees: [], standings: [], scores: [], history: [], resultConflicts: [], ...display };
  dom.mount(Pregame, { display: model, registrations, control, busy: false, submit: async cmd => { sent.push(cmd); } });
  const section = label => dom.root.querySelector(`[aria-label="${label}"]`);
  const roster = section('本局身份'), work = section('当前登记'), progress = section('赛前进度');
  assert.ok(roster && work && progress);
  assert.deepEqual([...roster.querySelectorAll('li > h3')].map(el => el.textContent), display.participants.map(person =>
    person.name + (person.id === display.viewingAs.playerId ? '我' : '')));
  for (const row of registrations) assert.ok(work.textContent.includes(row.title), row.title);
  const gate = section('阶段推进');
  if (control.next) for (const why of control.blockers) assert.ok(gate.textContent.includes(why));
  else assert.equal(gate, null, 'a private judge gate is not a spectator/player progress message');
  const shortcut = dom.root.querySelector('[aria-label="查看上帝能力选择"]');
  const secret = roomSample('pregame-display-judge').registrations.find(row => row.command?.type === 'choose_god_role');
  assert.ok(secret?.values?.animalKey, 'real referee sample has an already chosen legal ability');
  if (role === 'judge') {
    assert.ok(shortcut);
    await dom.act(() => shortcut.click());
    const selected = work.querySelector(`details[open] form[aria-label="${secret.title}"] select[name="animalKey"]`);
    assert.ok(selected);
    assert.equal(selected.selectedOptions[0].textContent, secret.form.properties.animalKey.optionLabels[secret.values.animalKey]);
  } else {
    assert.equal(shortcut, null);
    assert.ok(!work.textContent.includes(secret.title));
    const abilityLabel = secret.form.properties.animalKey.optionLabels[secret.values.animalKey];
    assert.ok(!section('上帝与裁判席').textContent.includes(abilityLabel), 'a non-referee never sees the borrowed ability in the officials panel');
    assert.equal(work.querySelector(`form[aria-label="${secret.title}"]`), null);
  }
  assert.deepEqual(sent, [], 'opening preparation work never chooses or starts automatically');
});
