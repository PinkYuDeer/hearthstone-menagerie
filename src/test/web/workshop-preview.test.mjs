import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePreviewImages } from '#web/pages/workshop/images.ts';
import { loadPageModule, roomDom } from '#test/web/support/room-dom.mjs';

const stored = '/api/discussions/images/11111111-2222-4333-8444-555555555555';
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jYz0AAAAASUVORK5CYII=';
test('preview accepts local static PNGs and authenticated image paths', () => {
  for (const url of [stored, png]) assert.equal(normalizePreviewImages([{ slot: 'seat', url }]).get('seat'), url);
  for (const url of [stored + '?query', 'https://example.com/x.png', 'data:image/svg+xml,<svg/>', png.slice(0, -4)]) {
    assert.equal(normalizePreviewImages([{ slot: 'seat', url }]).size, 0);
  }
  assert.equal(normalizePreviewImages(Array.from({ length: 5 }, () => ({ slot: 'seat', url: stored }))).size, 0);
});

test('preview renders the live room components with inert controls and applies only messages from its same-origin parent', async (t) => {
  const { root, window, act } = roomDom(t, 'http://localhost/workshop-preview.html');
  root.id = 'workshop-preview-app';
  await loadPageModule(t, 'workshop/main.tsx');
  assert.equal(root.querySelectorAll('.workshop-preview-scene[inert]').length, 4);
  assert.match(root.querySelector('.lobby-seat').textContent, /预览园长#1000/);
  assert.equal(root.querySelectorAll('.phase-totals > li').length, 2);
  assert.match(root.querySelector('.finished-hero').textContent, /本次胜利者/);
  const send = (source, origin) =>
    act(() =>
      window.dispatchEvent(
        new window.MessageEvent('message', {
          source,
          origin,
          data: { type: 'zoo:workshop-preview', images: [{ slot: 'seat', url: stored }], theme: 'dark' }
        })
      )
    );
  send(window.parent, 'http://elsewhere');
  send(null, window.location.origin);
  assert.equal(root.querySelector('img'), null);
  send(window.parent, window.location.origin);
  assert.equal(root.querySelector('img').getAttribute('src'), stored);
  assert.equal(root.ownerDocument.documentElement.dataset.theme, 'dark');
  act(() => root.querySelector('img').dispatchEvent(new window.Event('error')));
  assert.match(root.querySelector('.workshop-preview-label').textContent, /图片无法载入/);
  assert.equal(root.querySelector('.workshop-preview-scene').style.getPropertyValue('--workshop-image'), '');
});
