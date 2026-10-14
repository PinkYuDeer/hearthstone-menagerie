import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/animal-card-front.js', import.meta.url), 'utf8');
const role = { id: 22, name: '孔雀', title: '无限魅力', status: '新角色', effect: '双方达标得分', brief: '指定 3 个回合。', when: '赛前申报' };
function renderer(credits, author = { status: 'confirmed', name: '甲#1234、乙#5678', names: ['甲#1234', '乙#5678'] }) {
  const window = { ZOO_ANIMAL_HISTORY: { 22: { author } }, ZooAnimalCredits: credits };
  runInNewContext(source, { window });
  return window.ZooAnimalCards;
}

test('the preview uses the card front identity and rules summary without interactive duplicates', () => {
  const cards = renderer({ render() { throw new Error('a preview must not create feedback controls'); } });
  const preview = cards.front(role, { preview: true });
  for (const content of ['22', '孔雀', '无限魅力', '新角色', '双方达标得分', '指定 3 个回合。', '赛前申报', '甲#1234、乙#5678']) assert.ok(preview.includes(content));
  assert.match(preview, /原创作者：/);
  assert.match(preview, /点击动物名查看图鉴/);
  assert.doesNotMatch(preview, /<a\b|<button\b|\bid=|\btabindex=|data-credit-feedback|platform-back|role-toggle/);
});

test('ordinary fronts keep their animal link, independent author feedback and associated back control', () => {
  const calls = [];
  const cards = renderer({ render(person, id, field) { calls.push({ person, id, field }); return '<span class="animal-credit"><button data-credit-feedback="author">?</button></span>'; } });
  const normal = cards.front(role);
  assert.match(normal, /<a href="\/animal.html\?id=22">孔雀<\/a>/);
  assert.match(normal, /aria-controls="role-back-22"/);
  assert.match(normal, /aria-expanded="false"/);
  assert.match(normal, /data-credit-feedback="author"/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 22);
  assert.equal(calls[0].field, 'author');
  assert.doesNotMatch(normal, /最终优化者：/);
});

test('God previews identify the separate rule role without invented animal authorship', () => {
  const cards = renderer();
  const html = cards.front({ id: 'god', name: '上帝', skill: '共生', title: '改写战局', effect: '借用动物技能', brief: '选择共生者', when: '第 9 回合起' }, { preview: true });
  assert.match(html, /<span class="role-index">GOD<\/span>/);
  for (const text of ['上帝', '改写战局', '借用动物技能', '选择共生者', '第 9 回合起']) assert.ok(html.includes(text));
  assert.doesNotMatch(html, /原创作者|待确认|role-credits|<a\b|<button\b|\bid=/);
});

test('preview names, descriptions, badges and credit names remain escaped plain text', () => {
  const cards = renderer(undefined, { status: 'confirmed', name: '<img src=x>#1234', names: ['<img src=x>#1234', '<script>credit</script>'] });
  const hostile = { ...role, name: '<img src=x onerror="bad()">', title: '<script>bad()</script>', effect: '<b>effect</b>', effectGroups: ['<b>first</b>', '&second'], brief: '"brief" & text', when: '<iframe>', status: '"><svg onload=bad()>' };
  const html = cards.front(hostile, { preview: true });
  assert.match(html, /&lt;img src=x onerror=&quot;bad\(\)&quot;&gt;/);
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(html, /&lt;b&gt;first&lt;\/b&gt;/);
  assert.match(html, /&amp;second/);
  assert.match(html, /&quot;brief&quot; &amp; text/);
  assert.match(html, /&lt;iframe&gt;/);
  assert.match(html, /&lt;img src=x&gt;#1234、&lt;script&gt;credit&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img|<script|<b>|<iframe|<svg/);
});

test('every card catalog loads the shared front renderer before rendering animal cards', () => {
  for (const file of ['index.html', 'manual.html', 'catalog.html']) {
    const html = readFileSync(new URL(`../../dist/${file}`, import.meta.url), 'utf8');
    const shared = html.indexOf('js/animal-card-front.js'), references = html.indexOf('js/animal-reference-preview.js'), app = html.indexOf('js/app.js');
    assert.ok(shared > html.indexOf('js/animal-credit-feedback.js'), `${file} loads author formatting first`);
    assert.ok(shared < app, `${file} loads the front renderer before the card grid`);
    assert.ok(shared < references && references < app, `${file} shares the interaction preview controller`);
  }
});
