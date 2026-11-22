import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = ['achievements.js','achievement-renderer.js']
  .map(file => readFileSync(new URL('../../main/web/js/' + file, import.meta.url),'utf8')).join('\n');
const css = readFileSync(new URL('../../main/web/css/account.css',import.meta.url),'utf8');
const fixture = () => { const scope = {}; runInNewContext(source,scope); return scope; };
const achievement = { id:'zoo_chair',earnedAt:'2026-10-22T08:00:00.000Z' };

test('chair honor is earned-only, shared by profiles and catalogs, with an independent council link', () => {
  const {ZooAchievementRenderer:r,ZOO_ACHIEVEMENTS:definitions} = fixture();
  const definition = definitions.find(item => item.id === 'zoo_chair');
  assert.equal(definition.category,'identity');
  assert.equal(definition.rarity,'epic');
  assert.equal(definition.hiddenUntilEarned,true);
  assert.equal(definition.hint,undefined);
  for (const options of [{},{publicProfile:true},{mode:'catalog'}]) {
    assert.doesNotMatch(r.render(null,options).identity.html,/zoo_chair/);
    const html = r.render({achievements:[achievement]},options).identity.html.match(/<article[^>]*data-identity="zoo_chair"[^]*?<\/article>/)[0];
    assert.match(html,/account-identity-achievement account-prestige-chair account-identity-with-link/);
    assert.match(html,/data-identity="zoo_chair"/);
    assert.match(html,/<h3>动物园议长<\/h3>/);
    assert.match(html,/data-rarity="epic"/);
    assert.match(html,/<a class="account-identity-link" href="\/discussions"/);
    assert.doesNotMatch(html,/<article[^>]+(?:onclick|role="button"|data-sponsor-open|data-management-open)/);
    assert.match(html,/共议百兽新章，守望动物园的每一个好点子。/);
    assert.match(html,/aria-describedby="[^\"]*zoo-chair[^\"]*"/);
    assert.doesNotMatch(html,/未解锁|待解锁|邀请额度|申请/);
  }
});

test('chair metadata, compact medal decoration and privacy use shared identity behavior', () => {
  const {ZooAchievementRenderer:r} = fixture();
  const account = {achievements:[achievement,{id:'co_creator',earnedAt:achievement.earnedAt}],hiddenAchievementIds:['zoo_chair']};
  const own = r.render(account,{editable:true,includeHidden:true}).identity.html;
  assert.match(own,/data-achievement-visibility="zoo_chair" data-hidden="true"/);
  assert.match(own,/aria-label="显示动物园议长"/);
  assert.doesNotMatch(r.render(account,{publicProfile:true}).identity.html,/zoo_chair/);
  assert.equal(r.render({...account,privacy:{hideAchievements:true}},{publicProfile:true}).identity.html,'');
  const ids = [...own.matchAll(/\bid="([^\"]+)" role="tooltip"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size,ids.length,'chair and creator descriptions have different ids');
  assert.match(r.achievementIcon('zoo_chair'),/data-identity-icon="zoo_chair"/);
  assert.match(r.achievementDecoration('zoo_chair'),/account-chair-assembly/);
  assert.doesNotMatch(r.achievementDecoration('zoo_chair'),/<canvas|<image|\bid=/);
  assert.match(r.achievementStyle('zoo_chair'),/account-prestige-chair/);
  assert.ok(r.medalRank('management') < r.medalRank('zoo_chair'));
  assert.ok(r.medalRank('zoo_chair') < r.medalRank('sponsor'));
});

test('chair animation supports both themes, reduced motion and existing uniform card and rarity layout', () => {
  assert.match(css,/html\[data-theme="dark"\] \.account-prestige-chair/);
  assert.match(css,/@keyframes account-chair-orbit/);
  assert.match(css,/@keyframes account-chair-reflection\{0%,15%\{[^}]*opacity:0/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\.account-chair-orbit,\.account-chair-voices,\.account-chair-reflection\{animation:none\}/);
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/chair/.test(match[1])) continue;
    assert.doesNotMatch(match[2],/--identity-card-height\s*:|--identity-rarity-(?:right|top)\s*:/,'shared size and rarity coordinates remain authoritative');
  }
});
