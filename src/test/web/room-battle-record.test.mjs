import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

async function mount(t, display, control) {
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, { display: { referees: [], symbiosis: null, scores: [], history: [], ...display }, control, registrations: [],
    busy: false, submit: async () => assert.fail('viewing is not submitting') });
  return id => dom.root.querySelector(`[aria-label="本局选手"] li[data-participant-id="${id}"] .battle-record`);
}
const rows = record => [...record.querySelectorAll('.battle-record-row')].map(row => row.getAttribute('aria-label'));

test('playing judge: the seat card lists every known battle newest first, then the next pairing, with the win streak', async t => {
  const { display, control } = roomSample('playing-battles-judge');
  const record = (await mount(t, display, control))('A');
  assert.ok(record);
  assert.equal(record.dataset.streak, '2');
  assert.equal(record.querySelector('summary').textContent, '战斗记录 · 3 场 · 连胜 2');
  assert.deepEqual(rows(record), [
    '第 4 回合 · 胜 · 对手 C · 7 伤害',
    '第 3 回合 · 胜 · 对手 B（尸体）',
    '第 2 回合 · 负 · 对手 C · 6 伤害',
    '第 5 回合 · 即将对战 D',
  ].map(label => label.replace(/[A-D]/g, id => display.participants.find(person => person.id === id).name)));
  const bands = [...record.querySelectorAll('.battle-record-row')].map(row => row.style.getPropertyValue('--record-band'));
  assert.deepEqual(bands, ['1', '0.57', '0.26', '0.12'], 'four rows keep both ends of the client fade and spread the middle');
  assert.equal(record.querySelector('.battle-record-row.is-loss .battle-record-burst.is-self').textContent, '-6');
});

test('playing judge: opponents read their side from the mirrored record; the corpse of a fight shows as fallen', async t => {
  const { display, control } = roomSample('playing-battles-judge');
  const seat = await mount(t, display, control);
  const name = id => display.participants.find(person => person.id === id).name;
  assert.deepEqual(rows(seat('C')), [`第 4 回合 · 负 · 对手 ${name('A')} · 7 伤害`, `第 2 回合 · 胜 · 对手 ${name('A')} · 6 伤害`]);
  assert.equal(seat('C').dataset.streak, '0');
  assert.deepEqual(rows(seat('B')), [`第 3 回合 · 已淘汰（尸体） · 负 · 对手 ${name('A')}`]);
  assert.ok(seat('B').querySelector('.battle-record-row.is-fallen'));
  assert.deepEqual(rows(seat('D')), [`第 5 回合 · 即将对战 ${name('A')}`]);
});

test('playing observer: no battles are public, so no seat carries a record', async t => {
  const { display, control } = roomSample('playing-display-observer');
  const dom = roomDom(t), { Playing } = await loadRoomModule(t, 'phases/playing.tsx');
  dom.mount(Playing, { display: { referees: [], symbiosis: null, scores: [], history: [], ...display }, control, registrations: [],
    busy: false, submit: async () => undefined });
  assert.equal(dom.root.querySelector('.battle-record'), null);
});
