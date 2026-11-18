import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const statusLabel = { required: '必须做', available: '可以做', waiting: '等待处理', completed: '已完成' };
// One real producer example for every status that this kind actually has. Some waiting/completed rows still allow editing.
const matrix = {
  declaration: ['declaration-pregame-player-required', 'declaration-playing-god-available',
    'declaration-pregame-judge-waiting', 'declaration-pregame-player-completed'],
  execution: ['execution-playing-recipient-required', 'execution-playing-owner-available',
    'execution-playing-owner-waiting', 'execution-playing-recipient-completed'],
  'battle-record': ['battle-postgame-champion-required', 'battle-playing-owner-available',
    'battle-playing-owner-waiting', 'battle-playing-observer-completed'],
  'fact-record': ['rank-playing-player-required', 'fact-clock-pregame-judge-available',
    'settle-postgame-player-fact-waiting', 'fact-clock-pregame-judge-completed'],
  review: ['battle-playing-judge-required', 'declaration-pregame-judge-review',
    'post-review-postgame-owner-waiting', 'post-review-postgame-owner-completed'],
  settlement: ['settle-settlement-judge-adjust-available', 'settle-settlement-judge-adjust-completed'],
};
const answers = {
  'declaration-pregame-player-required': people => ({ payload: { targetId: people[1].id } }),
  'execution-playing-recipient-required': () => ({}),
  'battle-postgame-champion-required': () => ({ armor: 12 }),
  'rank-playing-player-required': people => ({ playerId: people[1].id }),
  'battle-playing-judge-required': () => ({ note: '已核对击杀' }),
  'settle-settlement-judge-adjust-available': () => ({ value: -2, note: '更正计分' }),
};
const sampleRow = file => roomSample(file).registrations[0];
// Sample rows omit unrelated roster details. Take real participant IDs from the producer's rank choices for the form context.
const people = sampleRow('rank-playing-player-required').form.properties.playerId.enum.filter(id => id !== null)
  .map((id, index) => ({ id, seat: index + 1, name: `座位${index + 1}` }));

async function fill(dom, form, fields, prefix = '') {
  for (const [key, value] of Object.entries(fields)) {
    const name = prefix + key;
    if (value && typeof value === 'object') { await fill(dom, form, value, name + '.'); continue; }
    const input = form.elements.namedItem(name);
    assert.ok(input, `missing ${name}`);
    await dom.act(() => {
      if (input.tagName === 'SELECT') {
        const label = people.find(person => person.id === value)?.name ?? String(value);
        const option = [...input.options].find(item => item.textContent === label);
        assert.ok(option, `missing option ${label}`);
        input.value = option.value;
        input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      } else {
        input.value = String(value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      }
    });
  }
}

for (const [kind, names] of Object.entries(matrix)) test(`${kind}: real cards follow the supplied status and command`, async t => {
  const dom = roomDom(t), sent = [];
  const { RegistrationList } = await loadRoomModule(t, 'registrations/list.tsx');
  const rows = names.map(sampleRow);
  const display = { ...roomSample('draw-judge-unconfirmed').display, participants: people, referees: [], symbiosis: null };
  dom.mount(RegistrationList, { display, registrations: rows, submit: async cmd => { sent.push(cmd); } });
  const cards = [...dom.root.querySelectorAll('details')];
  for (const [index, row] of rows.entries()) {
    const marker = statusLabel[row.status];
    const card = cards.find(item => {
      const summary = item.querySelector('summary')?.textContent ?? '';
      return summary.includes(row.title) && summary.includes(marker);
    });
    assert.ok(card, `${kind}: ${row.title} / ${marker}`);
    const group = card.closest('section[aria-labelledby]');
    assert.ok(group && dom.document.getElementById(group.getAttribute('aria-labelledby')).textContent.includes(marker));
    await dom.act(() => {
      card.open = true;
      card.dispatchEvent(new dom.window.Event('toggle'));
    });
    if (row.blocking) assert.ok(card.textContent.includes(row.blocking), row.title);
    const form = card.querySelector('form');
    assert.equal(Boolean(form), Boolean(row.command), `only the server command controls editing: ${row.id}`);
    if (!answers[names[index]]) continue;
    const values = answers[names[index]](people);
    await fill(dom, form, values);
    await dom.act(async () => form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.deepEqual(sent, [{ type: row.command.type, payload: { ...row.command.payload, ...values } }], `${kind} submits the published command`);
  }
});
