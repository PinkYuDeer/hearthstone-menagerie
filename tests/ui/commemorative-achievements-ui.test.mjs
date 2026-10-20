import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = ['achievements.js', 'achievement-renderer.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const accountSource = readFileSync(new URL('../../dist/js/account.js', import.meta.url), 'utf8');
const ids = ['beta_cup_20261017_player', 'beta_cup_20261017_judge'];
const titles = ['第一届动物园比赛 · 百兽同行', '第一届动物园比赛 · 星穹守望'];
const earned = (id, extras = {}) => ({ id, earnedAt:'2026-10-17T15:30:00.000Z', ...extras });
const fixture = () => {
  const scope = {};
  runInNewContext(source, scope);
  return { renderer:scope.ZooAchievementRenderer, definitions:Array.from(scope.ZOO_ACHIEVEMENTS) };
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
function header(renderer, item, publicProfile = false) {
  const scope = { ...renderer, escape, publicProfile, achievementStats:null,
    score:String, achievementInspection:(item, id) => renderer.inspection(item, id) };
  runInNewContext(accountSource.slice(accountSource.indexOf('  function headerMedal('), accountSource.indexOf('  function syncAchievementVisibility(')) + '\nglobalThis.headerMedal = headerMedal;', scope);
  return scope.headerMedal(item, 0);
}
const card = (renderer, item, options = {}) => renderer.render({ achievements:[item] }, { publicProfile:true, ...options }).identity.html;
const beforeTooltip = markup => markup.slice(0, markup.indexOf('<span class="account-quota-tooltip'));

test('cup keepsakes are earned-only identities in profiles and catalogs', () => {
  const { renderer, definitions } = fixture();
  for (const options of [{}, { publicProfile:true }, { mode:'catalog' }]) {
    const empty = renderer.render(null, options);
    const awarded = renderer.render({ achievements:ids.map(id => earned(id)) }, options);
    for (const id of ids) {
      assert.doesNotMatch(Object.values(empty).map(section => section.html).join(''), new RegExp(id));
      assert.ok(awarded.identity.items.some(item => item.id === id && item.earned), id);
      assert.ok(!awarded.gameplay.items.some(item => item.id === id), id);
      assert.doesNotMatch(awarded.tutorial.html, new RegExp(id));
    }
  }
  for (const id of ids) {
    const definition = definitions.find(item => item.id === id);
    assert.equal(definition.category, 'identity');
    assert.equal(definition.rarity, 'legendary');
    assert.equal(definition.hiddenUntilEarned, true);
    assert.equal(definition.hint, undefined);
    assert.equal(definition.actionHref, undefined);
    assert.equal(definition.commemorative.date, '2026.10.17');
  }
});

test('both roles have a compact medal, event date and accessible description on cards and header medals', () => {
  const { renderer } = fixture();
  const iconMarkup = [];
  ids.forEach((id, index) => {
    const item = earned(id), markup = card(renderer, item), medal = header(renderer, item);
    assert.match(beforeTooltip(medal), new RegExp('account-achievement-name">' + ['百兽同行', '星穹守望'][index] + '</span>'));
    assert.doesNotMatch(beforeTooltip(medal), /第一届动物园比赛/);
    for (const html of [markup, medal]) {
      assert.match(html, /account-prestige-commemorative/);
      assert.match(html, new RegExp('data-identity-icon="' + id + '"'));
      assert.match(html, /viewBox="0 0 64 64"/);
      assert.match(html, /data-rarity="legendary"/);
      assert.ok(html.includes(titles[index]));
      assert.match(html, /tabindex="0"/);
      const descriptionId = html.match(/aria-describedby="([^"]+)"/)[1];
      assert.ok(html.includes(`id="${descriptionId}" role="tooltip"`));
      assert.match(html, /2026\.10\.17/);
      assert.match(html, index ? /以裁判身份参与/ : /以选手身份参加/);
      assert.doesNotMatch(html, /未解锁|待解锁|申请|兑换|第一组|第二组|group1|group2/);
    }
    assert.match(markup, /<time datetime="2026-10-17">2026\.10\.17<\/time>/);
    assert.match(medal, /data-achievement-category="identity"/);
    assert.ok(renderer.medalRank(id) < renderer.medalRank('player_tutorial'));
    iconMarkup.push(renderer.achievementIcon(id));
  });
  assert.equal(iconMarkup[0].replace(ids[0], ''), iconMarkup[1].replace(ids[1], ''));
  assert.doesNotMatch(iconMarkup.join(''), /<image|<canvas|\bid="/);
});

test('podium distinctions appear only in styled hover and focus descriptions, keeping the player card appearance shared', () => {
  const { renderer } = fixture();
  const plain = card(renderer, earned(ids[0]));
  const normalize = markup => beforeTooltip(markup).replace(/ data-memorial-placement="[123]"/g, '');
  for (const [index, label] of ['冠军','亚军','季军'].entries()) {
    const placement = index + 1, item = earned(ids[0], { placement });
    const markup = card(renderer, item), medal = header(renderer, item);
    assert.equal(normalize(markup), normalize(plain), 'placement does not change the default card');
    for (const html of [markup, medal]) {
      assert.doesNotMatch(beforeTooltip(html), /冠军|亚军|季军|第 [123] 名/);
      assert.match(html, new RegExp('account-commemorative-tooltip[^>]+data-memorial-placement="' + placement + '"'));
      assert.match(html, new RegExp('account-commemorative-placement[^]*<strong>' + label + '</strong>'));
      assert.ok(html.includes(`第一届动物园比赛 · 第 ${placement} 名`));
    }
  }
  assert.doesNotMatch(plain, /account-commemorative-placement|data-memorial-placement/);
});

test('missing or malformed placements never invent a podium result and judge medals never inherit player rankings', () => {
  const { renderer } = fixture();
  for (const placement of [undefined, null, 0, 4, -1, 1.5, '1', '<img src=x onerror=alert(1)>']) {
    for (const html of [card(renderer, earned(ids[0], { placement })), header(renderer, earned(ids[0], { placement }))]) {
      assert.doesNotMatch(html, /account-commemorative-placement|data-memorial-placement|<img|冠军|亚军|季军/);
    }
  }
  for (const placement of [1,2,3]) {
    const item = earned(ids[1], { placement });
    assert.doesNotMatch(card(renderer, item) + header(renderer, item), /account-commemorative-placement|data-memorial-placement|冠军|亚军|季军/);
  }
});

test('memorials follow individual and profile privacy and keep the owner restore control', () => {
  const { renderer } = fixture();
  const account = { achievements:ids.map(id => earned(id)), hiddenAchievementIds:[ids[0]] };
  const own = renderer.render(account, { editable:true, includeHidden:true });
  const other = renderer.render(account, { publicProfile:true });
  assert.match(own.identity.html, new RegExp('data-achievement-visibility="' + ids[0] + '" data-hidden="true"'));
  assert.match(own.identity.html, /aria-label="显示第一届动物园比赛 · 百兽同行"/);
  assert.match(own.identity.html, /is-visibility-hidden/);
  assert.match(own.identity.html, /aria-label="隐藏第一届动物园比赛 · 星穹守望"/);
  assert.doesNotMatch(other.identity.html, new RegExp(ids[0]));
  assert.ok(other.identity.html.includes(ids[1]));
  assert.doesNotMatch(other.identity.html, /data-achievement-visibility/);
  assert.deepEqual(Array.from(renderer.visibleAchievements(account), item => item.id), [ids[1]]);
  assert.equal(renderer.render({ ...account, privacy:{hideAchievements:true} }, { publicProfile:true }).identity.html, '');
  assert.doesNotMatch(header(renderer, earned(ids[0]), true), /data-achievement-visibility/);
});

test('identity categorization accepts definition or account metadata and memorial rarity ignores population statistics', () => {
  const { renderer } = fixture();
  const future = earned('future_event_identity', { category:'identity', title:'未来纪念' });
  assert.ok(renderer.select({ achievements:[future] }).identity.some(item => item.id === future.id));
  assert.equal(renderer.select({ achievements:[earned('unknown_achievement')] }, { publicProfile:true }).identity.length, 0);
  for (const id of ids) {
    const html = card(renderer, earned(id), { achievementStats:{ totalPlayers:100, achievements:[{id,percentage:50}] } });
    assert.match(html, /data-rarity="legendary"/);
    assert.doesNotMatch(html, /account-achievement-global|% 已解锁/);
  }
});

test('multiple preview examples can supply distinct accessible tooltip ids without changing production ids', () => {
  const { renderer } = fixture();
  const tooltipIds = [1,2,3].map(placement => card(renderer, earned(ids[0], {placement}), {tooltipPrefix:'preview-' + placement})
    .match(/aria-describedby="([^"]+)"/)[1]);
  assert.equal(new Set(tooltipIds).size, 3);
  assert.match(card(renderer, earned(ids[0])), /aria-describedby="account-commemorative-beta_cup_20261017_player"/);
  const unsafe = card(renderer, earned(ids[0], { title:'<img src=x onerror=alert(1)>' }), { publicProfile:false, editable:true, tooltipPrefix:'test" onfocus="bad' });
  assert.doesNotMatch(unsafe, /<img| onfocus="bad/);
  assert.match(unsafe, /&lt;img/);
});
