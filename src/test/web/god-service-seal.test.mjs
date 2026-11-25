import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { loadRoomModule, roomDom } from '#test/web/support/room-dom.mjs';

const scope = {};
for (const file of ['achievements.js', 'achievement-renderer.js'])
  runInNewContext(readFileSync(new URL('../../main/web/js/' + file, import.meta.url), 'utf8'), scope);
const renderer = scope.ZooAchievementRenderer;

/** Tag, sorted attributes and children, so attribute order and whitespace between elements never matter. */
const shape = element => [element.tagName.toLowerCase(),
  [...element.attributes].map(({ name, value }) => `${name}=${value}`).sort(), [...element.children].map(shape)];

test('裁判席上帝徽标与神明调度局同一枚罗盘：四档标记与成就渲染逐元素一致，无等级为调度局的空心✧', async t => {
  const dom = roomDom(t), { GodServiceSeal } = await loadRoomModule(t, 'components/god-service-seal.tsx');
  for (const level of ['apprentice', 'junior', 'senior', 'master']) {
    const seal = dom.mount(GodServiceSeal, { level }).querySelector('.god-service-seal');
    const expected = dom.document.createElement('div');
    expected.innerHTML = renderer.godServiceIcon(`god_service_${level}`);
    assert.ok(expected.firstElementChild, `the renderer draws the ${level} compass`);
    assert.deepEqual(shape(seal.querySelector('svg')), shape(expected.firstElementChild), level);
  }
  const empty = dom.mount(GodServiceSeal, {}).querySelector('.god-service-seal');
  assert.ok(empty.classList.contains('god-service-seal-empty'));
  assert.equal(empty.textContent, '✧');
  assert.equal(empty.querySelector('svg'), null);
});
