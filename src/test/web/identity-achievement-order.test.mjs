import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scope = {};
for (const file of ['achievements.js', 'achievement-renderer.js'])
  runInNewContext(readFileSync(new URL('../../main/web/js/' + file, import.meta.url), 'utf8'), scope);
const renderer = scope.ZooAchievementRenderer;

test('identity achievements list shown unlocked cards before locked ones, owner-hidden cards last', () => {
  const account = {
    achievements: [{ id: 'co_creator', earnedAt: '2026-11-01' }, { id: 'beta', earnedAt: '2026-11-02' }, { id: 'zoo_promoter', earnedAt: '2026-11-03' }],
    hiddenAchievementIds: ['zoo_promoter'],
  };
  const identities = Array.from(renderer.select(account, { includeHidden: true }).identity);
  const group = item => item.visibilityHidden ? 'hidden' : item.earned ? 'unlocked' : 'locked';
  const groups = identities.map(group);
  assert.ok(groups.includes('locked'), 'fixture should include locked opportunities');
  assert.deepEqual(groups, [...groups].sort((a, b) => ['unlocked', 'locked', 'hidden'].indexOf(a) - ['unlocked', 'locked', 'hidden'].indexOf(b)));
  assert.deepEqual(Array.from(identities.filter(item => group(item) === 'unlocked'), item => item.id), ['co_creator', 'beta']);
  const html = renderer.render(account, { editable: true, includeHidden: true }).identity.html;
  const firstLocked = html.indexOf('account-identity-locked');
  assert.ok(firstLocked > html.indexOf('data-identity="beta"'));
  assert.ok(firstLocked < html.indexOf('data-identity="zoo_promoter"'));
});
