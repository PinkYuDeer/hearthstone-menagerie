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
  assert.equal(dom.root.querySelectorAll('.lineup-card').length, 8);
  assert.equal(dom.root.querySelectorAll('.seat-facts-list > li').length === 8 && dom.root.querySelectorAll('.seat-fact-values dt').length > 32, true);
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

test('演示席位操作随当前选手或裁判刷新，跨视角查看同一张座位表', async t => {
  const dom = roomDom(t, 'http://localhost/arena?demo=preview&scene=lobby&viewer=player');
  const reads = [];
  t.mock.method(globalThis, 'fetch', async url => {
    reads.push(url);
    return Response.json({ roles: [], photos: [] });
  });
  const { RoomPreview } = await loadRoomModule(t, 'demo/preview-app.tsx');
  dom.mount(RoomPreview);
  const root = dom.root;
  const slot = seat => root.querySelector(`li[data-seat="${seat}"]`);
  const own = () => root.querySelector('li[data-seat][data-own]')?.dataset.seat;
  const seatButton = (seat, label) => [...slot(seat).querySelectorAll('.seat-actions button')]
    .find(button => button.textContent.includes(label));
  const click = async node => {
    assert.ok(node, 'rendered button');
    await dom.act(() => node.click());
  };
  const confirm = () => [...root.querySelectorAll('dialog[open] button')].find(button => /确认提交|确定/.test(button.textContent));
  assert.equal(own(), '1');
  await click(seatButton(7, '换'));
  assert.equal(own(), '7');
  await click(seatButton(2, '换'));
  assert.equal(own(), '2');
  assert.ok(slot(7).textContent.includes('青禾'));
  // Leaving is one click, like swapping; only the judge's removal still asks.
  await click(seatButton(2, '离席'));
  assert.ok(!root.querySelector('dialog[open]'), 'leaving opens no dialog');
  assert.equal(own(), undefined);
  await click(seatButton(8, '入座'));
  assert.equal(own(), '8');
  await click(root.querySelector('.preview-views button:first-child'));
  assert.ok(slot(8).textContent.includes('山雀'));
  await click(seatButton(7, '管理席位'));
  const dialog = () => root.querySelector('dialog[open]');
  await click([...dialog().querySelectorAll('button')].find(button => button.textContent.includes('移出')));
  await click(confirm());
  assert.equal(slot(7).dataset.occupied, 'false');
  await click(seatButton(7, '管理席位'));
  const form = dialog().querySelector('form');
  await dom.act(() => {
    const input = form.querySelector('[name="name"]');
    input.value = '晚风';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await dom.act(() => form.requestSubmit());
  assert.ok(slot(7).textContent.includes('晚风'));
  await click(root.querySelector('.preview-views button:last-child'));
  assert.equal(root.querySelector('li[data-seat] .seat-actions button'), null);
  assert.deepEqual([...new Set(reads)], ['/assets/animal-catalog.json']);
});
