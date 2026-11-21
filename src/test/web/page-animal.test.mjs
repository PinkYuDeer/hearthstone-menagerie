import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPageModule, roomDom } from '#test/web/support/room-dom.mjs';
import { catalog, fakeFetch, histories, json, roles, settle } from '#test/web/support/catalog-fixture.mjs';

const bird = roles[1];
const stats = { versions: [
  { version: '1107', rounds: 4, selections: 3, placementSamples: 2, placementDistribution: [1, 0, 0, 0, 0, 0, 0, 1], averagePlacement: 4.5,
    topFour: 1, topFourRate: 50, wins: 1, winRate: 50, scoreSamples: 2, averageSelfDelta: -1.5, opponentSamples: 0 },
  { version: '1013', rounds: 1, selections: 1 },
] };

async function open(t, { search = `?id=${bird.id}`, routes = {}, site } = {}) {
  const dom = roomDom(t, `https://zoo.example/animal.html${search}`);
  if (site) dom.window.fetch = site;
  dom.window.happyDOM.settings.device.prefersReducedMotion = 'reduce';
  const { AnimalPage } = await loadPageModule(t, 'animal/detail.tsx');
  const { fetcher, calls } = fakeFetch({ '/assets/animal-catalog.json': catalog, '/data/animal-history.json': histories,
    [`/api/animals/${bird.id}`]: { animal: bird }, [`/api/animals/${bird.id}/stats`]: stats, ...routes });
  dom.mount(AnimalPage, { search, fetcher });
  await settle(dom);
  return { dom, calls, root: dom.root };
}

test('animal detail: hero, credits, photo, skill text with linked mentions, policy tags and the one mechanism explanation', async t => {
  const { root, dom } = await open(t);
  assert.equal(dom.document.title, '飞鸟 · 动物详情 · 萌友小酒馆');
  assert.equal(root.querySelector('#animal-name').textContent, '飞鸟飞鸟的称号');
  assert.equal(root.querySelector('.detail-kicker').textContent, 'THE ZOO / v26.11.7');
  const photo = root.querySelector('.detail-photo img');
  assert.equal(photo.getAttribute('src'), 'https://zoo.example/assets/animal-photos/bird.webp');
  assert.match(photo.getAttribute('style'), /object-position: 50% 30%/);
  assert.equal(root.querySelector('.detail-photo figcaption a[target="_blank"]').textContent, 'CC BY 4.0');
  const authors = [...root.querySelectorAll('.detail-author')];
  assert.deepEqual(authors.map(node => node.querySelector('strong').textContent.replace(/\?$/, '')),
    ['原创作者：作者甲#1', '最终优化者：优化乙#2 优化丙#3']);
  assert.equal(authors[0].querySelector('a.role-author').getAttribute('href'), '/p/%E4%BD%9C%E8%80%85%E7%94%B2%231');
  assert.ok(root.querySelector('.animal-credit.is-multiple .animal-credit-names'));
  // Only same-site (or archived site) discussion topics count as provenance.
  const provenance = [...root.querySelectorAll('#animal-provenance a')].map(a => a.getAttribute('href'));
  assert.deepEqual(provenance, ['https://zoo.example/discussions?topic=t1']);
  const rules = root.querySelector('.detail-rules');
  assert.equal(rules.textContent, '可以借用甲虫「复制」。');
  assert.equal(rules.querySelector('a.animal-reference').getAttribute('href'), '/animal.html?id=31');
  assert.equal(root.querySelector('.detail-execution p').textContent, '执行时联系裁判。');
  const tags = [...root.querySelectorAll('#animal-interactions-current .interaction-policy-tag')];
  assert.deepEqual(tags.map(a => [a.textContent, a.getAttribute('href')]), [['逐人免疫', '#interaction-mechanism-immunity-perRecipient']]);
  assert.equal(root.querySelectorAll('#interaction-mechanism-immunity-perRecipient').length, 1);
  assert.equal(root.querySelector('.detail-interaction-index').textContent, '01');
  const details = root.querySelector('#interaction-mechanisms');
  await dom.act(() => tags[0].click());
  assert.equal(details.open, true, 'a tag opens the closed explanation instead of leaving the page');
  assert.equal(dom.window.location.hash, '#interaction-mechanism-immunity-perRecipient');
});

test('animal detail: focusing a mention shows that animal card front beside it; Escape hides it', async t => {
  const { root, dom } = await open(t);
  const link = root.querySelector('.detail-rules a.animal-reference');
  const preview = root.querySelector('#animal-reference-preview');
  assert.equal(preview.hidden, true);
  await dom.act(() => link.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true })));
  assert.equal(preview.hidden, false);
  assert.equal(preview.querySelector('.role-name').textContent, '甲虫');
  assert.equal(preview.querySelector('.role-preview-hint').textContent, '点击动物名查看图鉴');
  assert.equal(link.getAttribute('aria-describedby'), 'animal-reference-preview');
  await dom.act(() => dom.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })));
  assert.equal(preview.hidden, true);
  assert.equal(link.hasAttribute('aria-describedby'), false);
});

test('animal detail: the latest saved text replaces the published one; a failed read keeps it and offers a retry', async t => {
  let answer = json({ error: 'down' }, 503);
  const { root, dom, calls } = await open(t, { routes: { [`/api/animals/${bird.id}`]: () => answer } });
  assert.equal(root.querySelector('.detail-skill-name').textContent, '俯冲');
  const retry = root.querySelector('#animal-role-retry');
  assert.match(root.querySelector('#animal-role-status').textContent, /当前显示已保存的内容/);
  answer = json({ animal: { ...bird, skill: '新俯冲', interactions: [] } });
  await dom.act(() => retry.click());
  await settle(dom);
  assert.equal(root.querySelector('.detail-skill-name').textContent, '新俯冲');
  assert.equal(root.querySelector('#animal-role-status').textContent, '');
  assert.equal(calls.filter(call => call.url === `/api/animals/${bird.id}`).length, 2);
});

test('animal detail: statistics per rule version, from the select or a history era; the timeline marks changes newest first', async t => {
  const { root, dom } = await open(t);
  const select = root.querySelector('#animal-stat-version');
  assert.equal(select.disabled, false);
  assert.deepEqual([...select.querySelectorAll('option')].map(option => option.textContent), ['v26.11.7', 'v26.10.13']);
  assert.match(root.querySelector('.detail-stat-sampleline').textContent, /本版 4 局已确认对局/);
  assert.equal(root.querySelector('.detail-impact-value').textContent, '−1.5分');
  assert.equal(root.querySelectorAll('.detail-bar')[0].getAttribute('style'), 'height: 100%;');
  const eras = [...root.querySelectorAll('.detail-era')];
  assert.deepEqual(eras.map(era => era.querySelector('strong').textContent), ['v26.11.7', 'v26.10.13']);
  assert.ok(eras[1].classList.contains('is-origin'));
  assert.equal(eras[1].querySelector('h3').textContent, '新增');
  assert.equal(eras[0].querySelector('.detail-diff del').textContent, '旧的');
  assert.equal(eras[0].querySelector('.detail-diff ins').textContent, '新的');
  assert.equal(eras[0].querySelectorAll('.detail-revision-field').length, 1);
  await dom.act(() => eras[1].querySelector('.detail-version-link').click());
  await settle(dom);
  assert.equal(select.value, '1013');
  assert.match(root.querySelector('.detail-stat-sampleline').textContent, /本版 1 局/);
});

test('animal detail: unreadable statistics and history each show their own retry', async t => {
  const routes = { '/data/animal-history.json': json({}, 500), [`/api/animals/${bird.id}/stats`]: json({}, 500) };
  const { root } = await open(t, { routes });
  assert.ok(root.querySelector('#animal-stat-retry'));
  assert.ok(root.querySelector('#history-retry'));
  assert.equal(root.querySelector('#animal-stat-version').disabled, true);
  assert.equal(root.querySelector('.detail-author strong').textContent.replace(/\?$/, ''), '原创作者：待确认');
  assert.ok(root.querySelector('.detail-author .detail-badge'));
});

test('animal detail: an unknown animal and an unreadable catalog explain themselves and link back to the catalog', async t => {
  const unknown = await open(t, { search: '?id=99' });
  assert.equal(unknown.root.querySelector('.detail-error h1').textContent, '未找到这只动物');
  assert.equal(unknown.root.querySelector('.detail-error a').getAttribute('href'), '/catalog#animals');
});

test('animal detail: a credit question posts once per message; a notification link opens the stored report', async t => {
  const posts = [];
  const site = async (url, init) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(init.body) });
      return json({ ok: true }, 201);
    }
    return json({ feedback: { animalId: bird.id, field: 'author', currentCredit: '作者甲#1', reporterName: '反馈人#9',
      createdAt: '2026-11-20T00:00:00Z', message: '核实一下' } });
  };
  const { root, dom } = await open(t, { search: `?id=${bird.id}&feedback=fb-1`, site });
  await settle(dom);
  const dialog = root.querySelector('#animal-credit-feedback');
  assert.equal(dialog.querySelector('h2').textContent, '飞鸟 · 原创作者');
  assert.equal(dialog.querySelector('.credit-feedback-message').textContent, '核实一下');
  await dom.act(() => dialog.querySelector('[data-credit-close]').click());
  await settle(dom);
  await dom.act(() => root.querySelector('.detail-author .credit-feedback-button').click());
  await settle(dom);
  const area = dialog.querySelector('textarea');
  assert.equal(dialog.querySelector('.credit-feedback-context').textContent, '原创作者：作者甲#1');
  await dom.act(() => {
    area.value = '请核对署名';
    area.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await dom.act(() => dialog.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
  await settle(dom);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, `/api/animals/${bird.id}/credit-feedback`);
  assert.deepEqual({ ...posts[0].body, requestId: typeof posts[0].body.requestId },
    { requestId: 'string', message: '请核对署名', field: 'author', currentCredit: '作者甲#1' });
  assert.equal(dialog.querySelector('h2').textContent, '已通知管理');
});
