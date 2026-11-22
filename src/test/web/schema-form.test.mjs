import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

const sample = name => roomSample(name).registrations[0];
async function setup(t, registration, extra = {}) {
  const dom = roomDom(t), commands = [];
  const { SchemaForm } = await loadRoomModule(t, 'components/schema-form.tsx');
  const props = { registration, participants: [], submit: async command => { commands.push(command); }, ...extra };
  const mount = (row = registration) => dom.mount(SchemaForm, { ...props, registration: row });
  mount();
  const field = name => dom.root.querySelector(`[name="${name}"]`);
  const event = name => new dom.window.Event(name, { bubbles: true, cancelable: true });
  const input = (name, value) => dom.act(() => {
    const node = field(name);
    node.value = value;
    node.dispatchEvent(event('input'));
  });
  const choose = (name, text) => dom.act(() => {
    const select = field(name);
    select.value = [...select.options].find(option => option.textContent === text).value;
    select.dispatchEvent(event('change'));
  });
  const click = text => dom.act(() => [...dom.root.querySelectorAll('button')].find(el => el.textContent === text).click());
  const send = () => dom.act(async () => { dom.root.querySelector('form').dispatchEvent(event('submit')); });
  return { ...dom, commands, mount, field, input, choose, click, send };
}

test('clock contract: nested inputs exclude fixed coordinates, preserve the focused draft on identical refresh and validate before send', async t => {
  const row = sample('fact-clock-pregame-judge-available');
  const f = await setup(t, row);
  assert.equal(f.field('kind'), null);
  assert.equal(f.field('expectedScope'), null);
  await f.input('value.gameRound', '101');
  await f.choose('value.phase', '招募中');
  await f.send();
  assert.match(f.root.querySelector('[role="alert"]').textContent, /游戏回合/);
  assert.equal(f.commands.length, 0);
  await f.input('value.gameRound', '7');
  const node = f.field('value.gameRound');
  node.focus();
  f.mount(structuredClone(row));
  assert.equal(f.document.activeElement, node);
  assert.equal(f.field('value.gameRound').value, '7');
  await f.send();
  assert.deepEqual(f.commands, [{ type: row.command.type, payload: { ...row.command.payload, key: {}, value: { gameRound: 7, phase: 'recruit' } } }]);
});

test('rank contract: participant labels submit IDs, choosing none submits JSON null, not the empty string', async t => {
  const row = sample('rank-playing-player-required');
  const players = row.form.properties.playerId.enum.filter(id => id !== null).map((id, i) => ({ id, name: `座位${i + 1}` }));
  const f = await setup(t, row, { participants: players });
  await f.choose('playerId', '座位3');
  await f.send();
  await f.choose('playerId', '无');
  await f.send();
  assert.deepEqual(f.commands.map(c => c.payload), [{ rank: 8, playerId: players[2].id }, { rank: 8, playerId: null }]);
});

test('draft privacy: when the command disappears only the new published values render, never the editable draft', async t => {
  const row = sample('settle-settlement-judge-adjust-available');
  const f = await setup(t, row);
  await f.input('note', 'not yet submitted');
  const published = sample('settle-settlement-judge-adjust-completed');
  f.mount({ ...published, command: null }); // Same row identity, but the server no longer offers a command.
  assert.match(f.root.textContent, /裁判修正/);
  assert.doesNotMatch(f.root.textContent, /not yet submitted/);
  assert.equal(f.root.querySelector('form, button, input, select'), null);
  f.mount(row);
  assert.equal(f.field('note').value, '');
});

test('confirmation contract: submitting once, or cancelling, never executes; only explicit confirmation sends the fixed command', async t => {
  const row = sample('post-review-postgame-owner-required');
  const f = await setup(t, row);
  await f.send();
  assert.ok(f.root.textContent.includes(row.confirmation));
  assert.deepEqual(f.commands, []);
  await f.click('取消');
  assert.deepEqual(f.commands, []);
  await f.send();
  await f.click('确认提交');
  assert.deepEqual(f.commands, [row.command]);
});

test('screenshot contract: validate count before upload; a failed submit retries references, not files', async t => {
  const row = sample('execution-playing-recipient-evidence-required');
  const uploads = [], commands = [], first = Promise.withResolvers();
  const f = await setup(t, row, { upload: async (useId, files) => {
    uploads.push({ useId, names: files.map(file => file.name) });
    return ['uploaded-image'];
  }, submit: async command => {
    commands.push(command);
    if (commands.length === 1) await first.promise;
  } });
  const selectFiles = files => f.act(() => {
    const node = f.field('attachments');
    Object.defineProperty(node, 'files', { configurable: true, value: files });
    node.dispatchEvent(new f.window.Event('change', { bubbles: true }));
  });
  const file = new f.window.File(['example'], 'test.png', { type: 'image/png' });
  await selectFiles(Array(5).fill(file));
  await f.send();
  assert.match(f.root.querySelector('[role="alert"]').textContent, /最多允许 4/);
  assert.equal(uploads.length, 0);
  await selectFiles([file]);
  await f.send();
  await f.act(async () => {
    first.reject(new Error('连接已断开'));
    await first.promise.catch(() => {});
  });
  assert.match(f.root.querySelector('[role="alert"]').textContent, /连接已断开/);
  await f.send();
  assert.deepEqual(uploads, [{ useId: row.subject.useId, names: ['test.png'] }]);
  const expected = { type: row.command.type, payload: { ...row.command.payload, attachments: ['uploaded-image'] } };
  assert.deepEqual(commands, [expected, expected]);
});

test('generic nested controls: ordered rows, a unique multi-choice and per-player numbers preserve their JSON types', async t => {
  // A component-only case for schema combinations not present in the current public samples.
  const string = { type: 'string' }, player = { ...string, choicesFrom: 'participants' }, score = { type: 'integer', minimum: 0 };
  const registration = { ...sample('fact-clock-pregame-judge-available'), form: { type: 'object', required: ['rows', 'members', 'scores'],
    properties: { rows: { type: 'array', title: '观察', minItems: 1, maxItems: 2,
      items: { type: 'object', required: ['id', 'n'], properties: { id: player, n: score } } },
    members: { type: 'array', title: '入选人员', minItems: 1, maxItems: 1, uniqueItems: true, items: player },
    scores: { type: 'object', choicesFrom: 'participants', title: '人数', additionalProperties: score },
    kind: string,
  } } };
  const f = await setup(t, registration, { participants: [{ id: 'A', name: '甲' }, { id: 'B', name: '乙' }] });
  await f.click('添加观察');
  await f.choose('rows[0].id', '乙');
  await f.input('rows[0].n', '0');
  await f.click('添加观察');
  await f.act(() => f.root.querySelector('[aria-label="移除观察第 2 项"]').click());
  const [first, second] = f.root.querySelectorAll('[name="members"]');
  await f.act(() => first.click());
  assert.equal(second.disabled, true);
  await f.input('scores.A', '1');
  await f.send();
  assert.equal(f.commands.length, 0);
  await f.input('scores.B', '2');
  assert.equal(f.field('kind'), null, 'the server’s fixed coordinate is not editable even if listed in a schema');
  await f.send();
  assert.deepEqual(f.commands[0], { type: registration.command.type, payload: { ...registration.command.payload,
    rows: [{ id: 'B', n: 0 }], members: ['A'], scores: { A: 1, B: 2 } } });
});

test('draft reload: an unsent draft returns after the page reloads in this tab, only for the same basis, and clears once sent',
  async t => {
    const row = sample('fact-clock-pregame-judge-available');
    const f = await setup(t, row);
    await f.input('value.gameRound', '7');
    f.unmount();
    f.mount(structuredClone(row));
    assert.equal(f.field('value.gameRound').value, '7', 'a reload of the same registration restores the draft');
    f.unmount();
    f.mount({ ...structuredClone(row), values: { value: { gameRound: 3 } } });
    assert.equal(f.field('value.gameRound').value, '3', 'newly published values start from those values');
    f.unmount();
    f.mount(structuredClone(row));
    await f.choose('value.phase', '招募中');
    await f.send();
    assert.equal(f.commands.length, 1);
    f.unmount();
    f.mount(structuredClone(row));
    assert.equal(f.field('value.gameRound').value, '', 'a sent draft is not restored');
    assert.deepEqual(JSON.parse(sessionStorage.getItem('zoo_room_form_drafts')), {});
  });

test('disband contract: the void-match acknowledgement is a checkbox; unticked it blocks sending, ticked it sends true', async t => {
  const row = roomSample('lobby-display-judge').registrations.find(item => item.command?.type === 'dissolve_room');
  const f = await setup(t, row);
  assert.equal(f.field('voidMatchConfirmed').type, 'checkbox');
  await f.send();
  assert.ok(f.root.querySelector('[role="alert"]'));
  assert.equal(f.commands.length, 0);
  await f.act(() => { f.field('voidMatchConfirmed').click(); });
  await f.send();
  await f.click('确认提交');
  assert.deepEqual(f.commands, [{ type: 'dissolve_room', payload: { voidMatchConfirmed: true } }]);
});
