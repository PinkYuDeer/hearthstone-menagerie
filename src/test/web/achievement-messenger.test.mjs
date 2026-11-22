import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scope = {};
for (const file of ['achievements.js', 'achievement-renderer.js'])
  runInNewContext(readFileSync(new URL('../../main/web/js/' + file, import.meta.url), 'utf8'), scope);
const renderer = scope.ZooAchievementRenderer;

test('messenger identity card: delivery art only on its own card, hidden until earned and when the owner hides it', () => {
  const id = 'zoo_promoter';
  const member = { achievements: [{ id, earnedAt: '2026-11-22' }] };
  const hidden = { ...member, hiddenAchievementIds: [id] };
  const collection = account => renderer.renderCollection(account, { category: 'identity', rarity: 'epic' }).html;
  const publicCards = account => renderer.render(account, { publicProfile: true }).identity.html;
  for (const render of [collection, publicCards]) {
    assert.doesNotMatch(render(null), /动物园信使|delivery-scene/);
    const html = render(member);
    const card = html.match(/<article[^>]+data-identity="zoo_promoter"[^]*?<\/article>/)[0];
    for (const mark of [/data-rarity="epic"/, /data-identity-icon="zoo_promoter"/, /<h3>动物园信使<\/h3>/, /class="delivery-letter"/, /class="delivery-postmark"/])
      assert.match(card, mark);
    assert.doesNotMatch(html.replace(card, ''), /delivery-scene/);
  }
  assert.doesNotMatch(publicCards(hidden), /动物园信使|delivery-scene/);
  assert.match(renderer.render(hidden, { editable: true, includeHidden: true }).identity.html, /aria-label="显示动物园信使"/);
});
