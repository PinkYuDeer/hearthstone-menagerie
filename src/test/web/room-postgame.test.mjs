import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const roles = ['judge', 'player', 'observer'];
const statusLabels = { required: '必须做', available: '可以做', waiting: '等待处理', completed: '已完成' };

for (const role of roles) test(`postgame ${role}: shows locked dice and progress only for the delivered work`, async t => {
  const { display, control, registrations } = roomSample(`postgame-display-${role}`);
  const dom = roomDom(t), { Postgame } = await loadRoomModule(t, 'phases/postgame.tsx');
  // These snapshots omit score history and other sections unrelated to postgame progress and the public roll.
  const model = { referees: [], symbiosis: null, participants: [], resultConflicts: [], history: [], scores: [], standings: [], ...display };
  const sent = [];
  const props = { display: model, control, registrations, busy: false, submit: async command => { sent.push(command); } };
  dom.mount(Postgame, props);
  assert.equal(display.viewingAs.role, role);
  const progress = dom.root.querySelector('[aria-label="局后进度"]');
  const list = dom.root.querySelector('[aria-label="当前登记"]');
  assert.ok(progress && list);
  const counts = Object.fromEntries([...progress.querySelectorAll('dt')].map(term => [term.textContent, Number(term.nextElementSibling.textContent)]));
  for (const [status, label] of Object.entries(statusLabels)) {
    assert.equal(counts[label], registrations.filter(row => row.status === status).length, `${role}: ${label} count comes from visible rows`);
  }
  for (const row of registrations) {
    assert.ok(list.textContent.includes(row.title), row.title);
    assert.ok(list.textContent.includes(statusLabels[row.status]), `${row.title}: ${row.status}`);
  }
  if (role === 'observer') {
    const titles = registrations.map(row => row.title);
    for (const row of roomSample('postgame-display-judge').registrations.filter(row => !titles.includes(row.title))) {
      assert.ok(!list.textContent.includes(row.title), `no private judge work: ${row.title}`);
    }
  }
  if (role === 'judge') {
    const waiver = registrations.find(row => row.command?.payload.skipPostgamePlayerIds);
    const gate = dom.root.querySelector('[aria-label="阶段推进"]');
    assert.ok(waiver?.confirmation && gate, 'the named waiver is offered separately from normal advancement');
    assert.ok(gate.textContent.includes(waiver.confirmation));
    const peek = [...gate.querySelectorAll('button')].find(button => button.textContent === '查看未发动名单');
    await dom.act(() => peek.click());
    assert.ok([...list.querySelectorAll('details[open]')].some(card => card.querySelector('summary')?.textContent.includes(waiver.title)));
    assert.deepEqual(sent, [], 'looking at the named waiver only opens its registration');
  }
  const dice = () => dom.root.querySelector('[aria-label="公开骰点"]');
  const locked = display.postgame.rolls.map(roll => roll.dice);
  assert.ok(locked.length, 'the producer exposed an actual locked result for this scene');
  assert.ok(dice());
  const faces = [...dice().querySelectorAll('ol[aria-label="锁定的骰点"]')].map(roll => [...roll.children].map(die => Number(die.textContent)));
  assert.deepEqual(faces, locked, 'render the published faces in order, never calculate a replacement roll');
  assert.equal(dice().querySelector('button,input,select'), null, 'a public result is not a reroll command');
  const resultText = dice().textContent;
  dom.mount(Postgame, { ...props, busy: true });
  assert.equal(dice().textContent, resultText, 'refreshing the same locked result must not change it');
  assert.deepEqual(sent, [], 'viewing or refreshing does not submit or reroll');
});
