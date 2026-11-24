import assert from 'node:assert/strict';
import test from 'node:test';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

test('对战演示直接进入实况，切换阶段或视角只更换模拟房间数据', async t => {
  const dom = roomDom(t, 'http://localhost/arena?demo=preview');
  const reads = [];
  t.mock.method(globalThis, 'fetch', async url => {
    reads.push(url);
    return Response.json({ roles: [], photos: [] });
  });
  const { RoomPreview } = await loadRoomModule(t, 'demo/preview-app.tsx');
  dom.mount(RoomPreview);
  const find = selector => dom.root.querySelector(selector);
  const switchScene = async value => {
    const select = find('.preview-scene select');
    await dom.act(() => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const click = async selector => dom.act(() => find(selector).click());
  assert.equal(dom.root.querySelectorAll('.playing-seat').length, 8);
  assert.equal(dom.root.querySelectorAll('.playing-seat-values dt').length > 32, true);
  await click('.preview-event');
  assert.ok(find('.room-toast').textContent.includes('第 13 回合'));
  await click('.preview-views button:nth-child(2)');
  assert.equal(dom.root.textContent.split('当前铸币上限').length - 1, 1);
  await click('.preview-views button:nth-child(3)');
  assert.doesNotMatch(dom.root.textContent, /当前铸币上限/);
  assert.equal(find('.selection-preview'), null);
  assert.equal(new URLSearchParams(dom.window.location.search).get('viewer'), 'observer');
  for (const [scene, selector] of Object.entries({ lobby: '.lobby-seat', draw: '#draw-results', ban: '#draft-order',
    pick: '#draft-order', pregame: '#pregame-identities', heroes: '#playing-lineup', settlement: '#settle-scores',
    finished: '.finished-totals', postgame: '.postgame-page' })) {
    await switchScene(scene);
    assert.ok(find(selector), scene);
  }
  await click('.preview-views button:first-child');
  await click('.preview-event');
  assert.ok(find('.koi-roll-overlay'));
  assert.ok(find('[aria-label="名次登记矛盾"]'));
  await switchScene('evidence');
  await click('.playing-shortcuts button');
  const verdict = find('form[aria-label="核对魅惑执行凭证"]');
  assert.ok(verdict);
  await dom.act(() => {
    const select = verdict.querySelector('select');
    select.selectedIndex = 2;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await dom.act(() => verdict.querySelector('button[type=submit]').click());
  assert.equal(find('.reg-execution').dataset.status, 'waiting');
  await click('.preview-views button:nth-child(2)');
  await click('.playing-shortcuts button');
  const proof = find('form[aria-label="提交本人的执行截图"]');
  const file = new File(['demo'], '截图.png', { type: 'image/png' });
  await dom.act(() => {
    const input = proof.querySelector('input[type=file]');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await dom.act(() => proof.querySelector('button[type=submit]').click());
  await dom.act(() => new Promise(resolve => setImmediate(resolve)));
  assert.equal(find('.reg-execution').dataset.status, 'completed', proof.textContent);
  await click('.preview-views button:nth-child(3)');
  assert.equal(find('.reg-execution'), null);
  assert.equal(find('.reg-review'), null);
  assert.ok(reads.length > 0);
  assert.deepEqual([...new Set(reads)], ['/assets/animal-catalog.json']);
});
