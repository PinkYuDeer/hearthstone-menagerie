import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = ['achievements.js', 'achievement-renderer.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const accountSource = readFileSync(new URL('../../dist/js/account.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../dist/css/account.css', import.meta.url), 'utf8');
const grades = [
  ['god_service_apprentice', '见习上帝', 1, 'rare'],
  ['god_service_junior', '初级上帝', 5, 'uncommon'],
  ['god_service_senior', '资深上帝', 15, 'epic'],
  ['god_service_master', '宗师上帝', 30, 'legendary'],
];
const ids = grades.map(([id]) => id);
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
const familyItems = items => Array.from(items, item => item.id).filter(id => ids.includes(id));
const allMarkup = sections => Object.values(sections).map(section => section.html).join('');

test('God service is an earned-only permanent identity with four fixed tournament thresholds', () => {
  const { renderer, definitions } = fixture();
  for (const [id, title, requiredRounds, rarity] of grades) {
    const definition = definitions.find(item => item.id === id);
    assert.equal(definition.title, title);
    assert.equal(definition.category, 'identity');
    assert.equal(definition.rarity, rarity);
    assert.equal(definition.godService.requiredTournaments, requiredRounds);
    assert.equal(definition.hiddenUntilEarned, true);
    assert.equal(definition.catalogHidden, true);
    assert.equal(definition.hint, undefined);
    assert.equal(definition.actionHref, '/god-bureau');
    assert.ok(definition.descriptionLines.includes(`累计以上帝或辅助裁判身份参与 ${requiredRounds} 场已有确认结算的赛事。`));
    assert.doesNotMatch(definition.descriptionLines.join(''), /永久保留|邀请码额度/);
  }
  for (const options of [{}, { publicProfile:true }, { editable:true, includeHidden:true }]) {
    assert.doesNotMatch(allMarkup(renderer.render(null, options)), /god_service_|见习上帝|初级上帝|资深上帝|宗师上帝/);
  }
});

test('even earned service honors are absent from the catalog', () => {
  const { renderer } = fixture();
  for (const account of [null, { achievements:ids.map(id => earned(id)) }]) {
    const options = { mode:'catalog', includeHidden:true };
    assert.doesNotMatch(allMarkup(renderer.render(account, options)), /god_service_|神明调度局/);
    assert.deepEqual(familyItems(renderer.visibleAchievements(account, options)), []);
    assert.deepEqual(familyItems(renderer.select(account, options).identity), []);
  }
});

test('profile cards and header selection retain only the highest earned grade independent of award order', () => {
  const { renderer } = fixture();
  for (let index = 0; index < ids.length; index++) {
    const attained = ids.slice(0, index + 1);
    for (const awards of [attained, [...attained].reverse()]) {
      const account = { achievements:[earned('co_creator'), ...awards.map(id => earned(id)), earned('player_tutorial')] };
      for (const options of [{}, { publicProfile:true }, { editable:true, includeHidden:true }]) {
        const rendered = renderer.render(account, options);
        assert.deepEqual(familyItems(rendered.identity.items), [ids[index]]);
        assert.deepEqual(familyItems(renderer.visibleAchievements(account, options)), [ids[index]]);
        assert.ok(rendered.identity.items.some(item => item.id === 'co_creator'));
        assert.ok(rendered.tutorial.items.some(item => item.id === 'player_tutorial' && item.earned));
        assert.deepEqual(familyItems(rendered.gameplay.items), []);
        for (const earlier of attained.slice(0, -1)) assert.ok(!rendered.identity.html.includes(earlier));
      }
    }
  }
});

test('hiding the highest honor does not reveal a lower grade and owners can restore it', () => {
  const { renderer } = fixture();
  const account = { achievements:ids.map(id => earned(id)), privacy:{ hiddenAchievementIds:[ids[3]] } };
  assert.deepEqual(familyItems(renderer.visibleAchievements(account)), []);
  assert.deepEqual(familyItems(renderer.render(account, { publicProfile:true }).identity.items), []);
  const owner = renderer.render(account, { editable:true, includeHidden:true });
  assert.deepEqual(familyItems(owner.identity.items), [ids[3]]);
  assert.match(owner.identity.html, /is-visibility-hidden/);
  assert.match(owner.identity.html, /data-achievement-visibility="god_service_master" data-hidden="true"/);
  assert.match(owner.identity.html, /aria-label="显示宗师上帝"/);
  const privateAccount = { ...account, privacy:{ hideAchievements:true } };
  assert.equal(renderer.render(privateAccount, { publicProfile:true }).identity.html, '');
  assert.deepEqual(familyItems(renderer.visibleAchievements(privateAccount, { publicProfile:true })), []);
  const lowerHidden = { ...account, privacy:{ hiddenAchievementIds:[ids[0]] } };
  assert.deepEqual(familyItems(renderer.visibleAchievements(lowerHidden)), [ids[3]]);
});

test('cards and header medals share tiered vector identity, fixed rarity, and accessible permanent-honor requirements', () => {
  const { renderer } = fixture();
  for (const [id, title, requiredRounds, rarity] of grades) {
    const item = earned(id), sections = renderer.render({ achievements:[item] }, { publicProfile:true,
      achievementStats:{ totalPlayers:100, achievements:[{ id, percentage:80 }] } });
    const card = sections.identity.html, medal = header(renderer, item, true);
    for (const markup of [card, medal]) {
      assert.ok(markup.includes(renderer.godServiceIcon(id)));
      assert.match(markup, /account-prestige-god-service/);
      assert.ok(markup.includes(title));
      assert.ok(markup.includes(`data-rarity="${rarity}"`));
      assert.match(markup, /tabindex="0"/);
      const tooltipId = markup.match(/aria-describedby="([^"]+)"/)[1];
      assert.ok(markup.includes(`id="${tooltipId}" role="tooltip"`));
      assert.ok(markup.includes(`累计以上帝或辅助裁判身份参与 ${requiredRounds} 场已有确认结算的赛事。`));
      assert.match(markup, /神明调度局 · 永久荣誉/);
      assert.doesNotMatch(markup, /永久保留|邀请码额度/);
      assert.doesNotMatch(markup, /account-achievement-global|% 已解锁|待解锁|未解锁|申请|兑换|data-achievement-visibility/);
    }
    assert.match(card, /<a class="account-god-service-link" href="\/god-bureau">/);
    assert.match(medal, /data-achievement-category="identity"/);
    assert.ok(renderer.medalRank(id) < renderer.medalRank('player_tutorial'));
    assert.equal(renderer.achievementIcon(id), renderer.godServiceIcon(id));
  }
});

test('the standalone compass is safe to reuse and adds visible detail at each grade', () => {
  const { renderer } = fixture();
  let priorShapes = 0;
  for (const [id] of grades) {
    const icon = renderer.godServiceIcon(id);
    const shapes = [...icon.matchAll(/<(?:path|circle|ellipse)\b/g)].length;
    assert.ok(shapes > priorShapes, id);
    priorShapes = shapes;
    assert.match(icon, /^<svg class="account-god-service-compass" viewBox="0 0 64 64" aria-hidden="true"/);
    assert.doesNotMatch(icon, /<image|<canvas|\bid="|href=|style=/);
    assert.equal(renderer.achievementDecoration(id), renderer.achievementDecoration(id), 'ornament does not mutate between views');
  }
  assert.equal(renderer.godServiceIcon(), renderer.godServiceIcon(ids[3]));
  assert.equal(renderer.godServiceIcon('<img src=x onerror=alert(1)>'), '');
  const markup = renderer.render({ achievements:[earned(ids[3])] }, { publicProfile:true, tooltipPrefix:'preview" onfocus="bad' }).identity.html;
  assert.doesNotMatch(markup, / onfocus="bad/);
  assert.match(markup, /preview&quot; onfocus=&quot;bad-god-service/);
});

test('service progress uses live tournament totals toward the next grade and stops upgrading at master', () => {
  const { renderer } = fixture();
  for (const [index, count] of [3, 9, 22, 42].entries()) {
    const id = ids[index];
    for (const options of [{}, {publicProfile:true}, {editable:true,includeHidden:true}]) {
      const card = renderer.render({achievements:[earned(id,{completedTournaments:count})]},options).identity.html;
      const progress = card.match(/class="account-god-service-progress">([^]*?)<\/span><a /)?.[1];
      assert.ok(progress);
      if (index < ids.length - 1) {
        assert.equal(progress, `累积执裁 ${count} / ${grades[index + 1][2]} 场升下一等级`);
      } else {
        assert.equal(progress, `累积执裁 ${count} 场`);
        assert.doesNotMatch(card,/升下一等级/);
      }
    }
  }
  const corrected = renderer.render({achievements:[earned(ids[1],{completedTournaments:0})]}).identity.html;
  assert.match(corrected,/累积执裁 0 \/ 15 场/,'permanent honors do not inflate current counts to an old threshold');
  const missing = renderer.render({achievements:[earned(ids[0])]}).identity.html;
  assert.match(missing,/累积执裁 1 \/ 5 场/);
});

test('all four palettes support light and dark surfaces and new motion stops under reduced motion', () => {
  const start = css.indexOf('/* A shared astral instrument');
  const styles = css.slice(start);
  assert.ok(start > -1);
  for (const tier of ['apprentice', 'junior', 'senior']) {
    assert.ok(styles.includes(`.account-prestige-god-service-${tier},.account-god-service-compass[data-god-service-tier="${tier}"]`));
    assert.ok(styles.includes(`html[data-theme="dark"] :is(.account-prestige-god-service-${tier},.account-god-service-compass[data-god-service-tier="${tier}"])`));
  }
  assert.match(styles, /html\[data-theme="dark"\] :is\(\.account-prestige-god-service,\.account-god-service-compass\)/);
  assert.match(styles, /\.account-prestige-god-service :is\(h3,\.account-achievement-name\)\{--rarity-ink:var\(--god-ink\)/);
  const reduced = styles.match(/@media\(prefers-reduced-motion:reduce\)\{\.account-god-service-nebula[^]*?\}\}/)?.[0];
  assert.ok(reduced, 'God service motion has its own reduced-motion rules');
  for (const selector of ['.account-god-service-nebula', '.account-god-service-sky-rotor', '.account-god-service-reflection',
    '.account-god-service-dust>i', '.account-god-compass-orbit', '.account-god-compass-stars']) assert.ok(reduced.includes(selector));
  assert.match(reduced, /animation:none/);
  assert.match(styles, /\.account-prestige-god-service:focus-visible,\.account-god-service-link:focus-visible\{outline:2px solid var\(--god-accent\)/);
  assert.match(styles, /@media\(max-width:680px\)/);
});
