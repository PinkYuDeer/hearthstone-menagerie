import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const scope = {};
for (const file of ['achievements.js', 'achievement-renderer.js']) {
  runInNewContext(readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8'), scope);
}
const renderer = scope.ZooAchievementRenderer;
const certifications = ['player_tutorial', 'judge_tutorial'];

test('messenger delivery art follows hidden identity visibility on profiles and in the collection', () => {
  const id = 'zoo_promoter';
  const member = {achievements:[{id, earnedAt:'2026-11-22'}]};
  const hidden = {...member, hiddenAchievementIds:[id]};
  const definition = scope.ZOO_ACHIEVEMENTS.find(item => item.id === id);
  assert.equal(definition.hiddenUntilEarned, true);
  const collection = account => renderer.renderCollection(account, {category:'identity', rarity:'epic'}).html;
  const publicCards = account => renderer.render(account, {publicProfile:true}).identity.html;
  for (const render of [collection, publicCards]) {
    assert.doesNotMatch(render(null), /动物园信使|delivery-scene/);
    const html = render(member);
    const card = html.match(/<article[^>]+data-identity="zoo_promoter"[^]*?<\/article>/)[0];
    assert.match(card, /data-rarity="epic"/);
    assert.match(card, /data-identity-icon="zoo_promoter"/);
    assert.match(card, /<h3>动物园信使<\/h3>/);
    assert.match(card, /class="delivery-letter"/);
    assert.match(card, /class="delivery-postmark"/);
    assert.doesNotMatch(html.replace(card, ''), /delivery-scene/);
  }
  assert.doesNotMatch(publicCards(hidden), /动物园信使|delivery-scene/);
  assert.match(renderer.render(hidden, {editable:true, includeHidden:true}).identity.html, /aria-label="显示动物园信使"/);
});

test('tutorial cards stay public and offer no visibility control even with stale hidden preferences', () => {
  const account = {achievements:certifications.map(id => ({id, earnedAt:'2026-10-15'})),
    privacy:{hideAchievements:true, hiddenAchievementIds:certifications}};
  for (const publicProfile of [false, true]) {
    const sections = renderer.render(account, {publicProfile, editable:!publicProfile, includeHidden:!publicProfile});
    for (const id of certifications) {
      assert.ok(sections.tutorial.items.some(item => item.id === id && item.earned));
    }
    assert.doesNotMatch(sections.tutorial.html, /data-achievement-visibility|is-visibility-hidden|data-achievement-hidden="true"/);
  }
  assert.equal(renderer.hiddenAchievementIds(account).size, 0);
});

test('hidden gameplay cards remain earned for their owner with a restore control and no public control', () => {
  const account = {achievements:[{id:'golden_miner', count:2}], privacy:{hiddenAchievementIds:['golden_miner']}};
  const own = renderer.render(account, {editable:true, includeHidden:true});
  assert.match(own.gameplay.html, /is-earned is-visibility-hidden/);
  assert.match(own.gameplay.html, /data-achievement-visibility="golden_miner" data-hidden="true"/);
  assert.match(own.gameplay.html, /aria-label="显示黄金矿工"/);
  assert.match(own.gameplay.html, /累计解锁 2 次/);
  const other = renderer.render(account, {publicProfile:true});
  assert.equal(other.gameplay.html, '');
  assert.doesNotMatch(Object.values(other).map(section => section.html).join(''), /data-achievement-visibility/);
});
