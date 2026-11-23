import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom, roomSample } from '#test/web/support/room-dom.mjs';

test('测试演示在房间阶段旁画服务端的视角表单，切换观察身份不打开正式房间', async t => {
  const dom = roomDom(t);
  const { DemoApp } = await loadRoomModule(t, 'demo/demo-app.tsx');
  const sample = roomSample('lobby-display-judge');
  const actor = sample.display.participants[0];
  const item = { id: 'view', label: '切换观察身份', command: { type: 'demo_observer_view', payload: {} },
    form: { type: 'object', required: ['playerId'], properties: { playerId: { type: 'string', enum: [actor.id], title: '选手' } } } };
  const sent = [];
  const client = { ...Object.fromEntries(Object.entries(sample).map(([key, value]) => [key, { value }])), busy: { value: false },
    display: { value: { standings: [], history: [], ...sample.display } },
    error: { value: '' }, connection: { value: 'live' }, lesson: { value: { mode: 'test', title: '测试视角', message: '请选择选手', controls: [item] } },
    run: async (control, payload) => { sent.push([control.id, payload]); } };
  dom.mount(DemoApp, { client });
  assert.equal(dom.root.querySelectorAll('li[data-seat]').length, sample.display.lobby.seats.length);
  assert.equal(dom.root.querySelector('a[href*="identity=choose"]'), null);
  const form = dom.root.querySelector('form[aria-label="切换观察身份"]');
  const select = form.querySelector('select');
  await dom.act(() => {
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await dom.act(() => form.querySelector('button[type=submit]').click());
  assert.deepEqual(sent, [['view', { playerId: actor.id }]]);
});
