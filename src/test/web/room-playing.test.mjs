import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const roleSamples = [
  ['judge', 'battle-playing-judge-required'],
  ['player', 'execution-playing-recipient-required'],
  ['observer', 'battle-playing-observer-completed'],
];
const conflictPlayers = row => row.code === 'elimination_order_disagrees' ? [row.earlier.playerId, row.later.playerId] : [row.playerId];

for (const [role, work] of roleSamples) test(`playing ${role}: actual live measurements, visible roster, own work and phase gate`, async t => {
  const { display, control } = roomSample(`playing-display-${role}`);
  const { registrations } = roomSample(work);
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  // Producer samples deliberately omit unrelated referee seats and score history.
  const model = { referees: [], symbiosis: null, scores: [], history: [], ...display };
  dom.mount(Playing, { display: model, control, registrations, busy: false, submit: async () => assert.fail('viewing is not submitting') });
  assert.equal(display.viewingAs.role, role);
  assert.equal(dom.root.querySelector('[aria-label="本局进度"] h2').textContent, '对局中');
  const skills = dom.root.querySelector('.playing-skills');
  assert.equal(skills.querySelector('h2').textContent, { judge: '裁判确认台', player: '我的技能与截图协作', observer: '公开技能记录' }[role]);
  if (role === 'player') {
    const shortcut = skills.querySelector('button');
    assert.equal(shortcut.textContent, registrations[0].title);
    dom.act(() => shortcut.click());
    assert.ok(dom.root.querySelector('.reg-card[open] summary').contains(dom.document.activeElement));
  }
  if (role === 'observer') assert.equal(skills.querySelector('button'), null);
  const live = dom.root.querySelector('[aria-label="对局实况"]');
  assert.ok(live, 'playing has its own live status area');
  if (display.playing.clock) assert.match(live.textContent, new RegExp(`第\\s*${display.playing.clock.gameRound}\\s*回合`));
  const roster = dom.root.querySelector('[aria-label="本局选手"]');
  const facts = dom.root.querySelector('[aria-label="对局事实"]');
  for (const person of display.participants) {
    const seat = roster.querySelector(`li[data-participant-id="${person.id}"]`);
    assert.ok(seat?.querySelector('.lineup-player').textContent.includes(person.name), `visible participant: ${person.name}`);
    const row = facts.querySelector(`li[data-participant-id="${person.id}"]`);
    assert.ok(row?.textContent.includes(person.name), `one facts row per participant: ${person.name}`);
    if (typeof person.placement === 'number') assert.ok(seat.textContent.includes(`第 ${person.placement} 名`));
    const observation = display.playing.seats.find(item => item.playerId === person.id);
    if (!observation) continue;
    if (observation.hero) assert.ok(row.textContent.includes(observation.hero));
    const measures = new Map([...row.querySelectorAll('dt')].map(key => [key.textContent, key.nextElementSibling.textContent]));
    for (const [label, value] of [['生命', observation.health], ['护甲', observation.armor], ['酒馆等级', observation.tavernTier]]) {
      if (value !== undefined) assert.equal(measures.get(label), value === null ? undefined : String(value), person.name + ' / ' + label);
    }
  }
  for (const pick of roomSample('playing-display-judge').display.playing.choices.flatMap(row => row.candidates)) {
    const visible = display.playing.choices.some(row => row.candidates.includes(pick));
    assert.equal(dom.root.textContent.includes(pick), visible, 'private candidate appears only in the published view');
  }
  assert.equal(live.textContent.includes('组队名单'), Boolean(display.playing.party));
  for (const notice of display.playing.notices) assert.ok(live.textContent.includes(notice));
  const alerts = [...dom.root.querySelectorAll('[role="alert"]')].map(el => el.textContent).join(' ');
  assert.equal(Boolean(dom.root.querySelector('[role="alert"][aria-label="名次登记矛盾"]')), display.resultConflicts.length > 0);
  for (const conflict of display.resultConflicts) for (const id of conflictPlayers(conflict)) {
    const person = display.participants.find(row => row.id === id);
    if (person) assert.ok(alerts.includes(person.name), 'referee can identify whom to correct');
  }
  const gate = dom.root.querySelector('[aria-label="阶段推进"]');
  if (control.next || control.blockers.length || control.command) {
    assert.ok(gate);
    for (const why of control.blockers) assert.ok(gate.textContent.includes(why), why);
    if (!control.command) assert.equal(gate.querySelector('button:not([disabled])'), null);
  } else assert.equal(gate, null, 'no invented controls for a viewer without a published gate');
  const list = dom.root.querySelector('[aria-label="当前登记"]');
  assert.ok(list.textContent.includes(registrations[0].title));
  if (role === 'observer') {
    for (const [, source] of roleSamples.slice(0, 2)) assert.ok(!list.textContent.includes(roomSample(source).registrations[0].title));
  }
});
