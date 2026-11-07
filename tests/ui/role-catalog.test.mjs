import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
const dist = new URL('../../dist/', import.meta.url);
runInNewContext(readFileSync(new URL('js/roles.js', dist), 'utf8'), { window });
runInNewContext(readFileSync(new URL('js/animal-photos.js', dist), 'utf8'), { window });
const roles = window.ZOO_ROLES;
const photos = window.ZOO_PHOTOS;

test('34 animal IDs have attributed photographs; God remains separate', () => {
  assert.equal(roles.length, 34);
  const expected = [29, 30, 31, 32, 33, 34, 26, 28, 25, 16, 27, 3, 14, 19, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 17, 18, 20, 21, 22, 23, 24];
  assert.deepEqual(Array.from(roles, role => role.id), expected);
  assert.equal(window.ZOO_VERSION, '1107');
  assert.deepEqual(Array.from(roles.filter(role => role.status), role => role.id), [29, 30, 31, 32, 33, 34, 26, 28, 25, 16, 27, 3, 14, 19]);
  assert.ok(roles.filter(role => role.status).every(role => ['1012', '1013', '1107'].includes(role.changedVersion)));
  const ordinaryIds = Array.from(roles.filter(role => !role.status), role => role.id);
  assert.deepEqual(ordinaryIds, [...ordinaryIds].sort((a, b) => a - b));
  assert.equal(roles.find(role => role.id === 26).effect, '跟你们爆了！');
  assert.deepEqual(Array.from(photos, photo => photo.id), Array.from({ length: 34 }, (_, index) => index + 1));
  assert.ok(!expected.includes(window.ZOO_GOD.id));
  for (const role of roles) {
    const photo = photos.find(item => item.id === role.id);
    assert.ok(existsSync(new URL(photo.src, dist)), `${role.name} is missing its photograph`);
    const bytes = readFileSync(new URL(photo.src, dist));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.ok(photo.author && photo.license && photo.source && photo.licenseUrl);
  }
  const hedgehog = photos.find(photo => photo.id === 21);
  assert.equal(hedgehog.author, 'Dunpharlain');
  assert.equal(hedgehog.license, 'CC BY-SA 4.0');
  const peacock = photos.find(photo => photo.id === 22);
  assert.equal(peacock.author, 'Adrian Pingstone');
  assert.equal(peacock.license, 'Public domain');
  assert.match(peacock.source, /File:Peacock\.displaying\.better\.800pix\.jpg$/);
  const owl = photos.find(photo => photo.id === 23);
  assert.equal(owl.author, 'Rhododendrites');
  assert.equal(owl.license, 'CC BY-SA 4.0');
  assert.match(owl.source, /File:Eurasian_eagle-owl_\(44088\)\.jpg$/);
  const rooster = photos.find(photo => photo.id === 24);
  assert.equal(rooster.author, 'Clément Bardot');
  assert.equal(rooster.license, 'CC BY-SA 4.0');
  assert.match(rooster.source, /File:Rooster_portrait,_France\.jpg$/);
  const flamingo = photos.find(photo => photo.id === 25);
  assert.equal(flamingo.author, 'Photograph by Chris Down');
  assert.equal(flamingo.license, 'CC BY 4.0');
  assert.match(flamingo.source, /File:Greater_flamingo,_Camargue\.jpg$/);
  const pufferfish = photos.find(photo => photo.id === 26);
  assert.equal(pufferfish.author, 'Brocken Inaglory');
  assert.equal(pufferfish.license, 'CC BY-SA 3.0');
  assert.match(pufferfish.source, /File:Pufferfish\.jpg$/);
  const dog = photos.find(photo => photo.id === 27);
  assert.equal(dog.author, 'Owlf');
  assert.equal(dog.license, 'CC BY-SA 4.0');
  assert.match(dog.source, /File:Dog_portrait\.jpg$/);
  const koi = photos.find(photo => photo.id === 28);
  assert.equal(koi.author, 'Jose Lopez');
  assert.equal(koi.license, 'Pexels License');
  assert.match(koi.source, /pexels\.com\/photo\/koi-fish-in-pond-19833845\/$/);
});

test('every animal appears once under its activation time; skunk and hedgehog use their new stages', () => {
  const grouped = window.ZOO_TIMINGS.flatMap(group => Array.from(group.ids));
  assert.deepEqual(Array.from(grouped).sort((a, b) => a - b), Array.from(roles, role => role.id).sort((a, b) => a - b));
  for (const group of window.ZOO_TIMINGS) for (const id of group.ids) {
    const role = roles.find(item => item.id === id);
    assert.ok(role.when.startsWith(group.title), `${role.name} has mismatched activation timing`);
  }
  assert.equal(roles.find(role => role.id === 12).skill, '反弹');
  assert.equal(roles.find(role => role.id === 12).when, '赛前申报');
  assert.equal(roles.find(role => role.id === 21).skill, '反甲');
  assert.equal(roles.find(role => role.id === 21).when, '进入对局自动生效');
  assert.equal(roles.find(role => role.id === 21).when, '进入对局自动生效');
  assert.equal(roles.find(role => role.id === 21).status, '');
  for (const id of [22, 23]) {
    assert.equal(roles.find(role => role.id === id).when, '赛前申报');
    assert.equal(roles.find(role => role.id === id).status, '');
  }
  assert.equal(roles.find(role => role.id === 24).when, '进入对局自动生效');
  // 1011 badges expire once 1107 is the third newer release.
  assert.equal(roles.find(role => role.id === 24).status, '');
});

test('interaction references use the named animal and its current skill in plain text', () => {
  const catalog = [...roles, window.ZOO_GOD];
  const byName = new Map(catalog.map(role => [role.name, role]));
  const references = new RegExp([...byName.keys()].sort((a, b) => b.length - a.length).join('|'), 'gu');
  let count = 0;
  for (const role of catalog) {
    for (const detail of role.interactions) {
      assert.doesNotMatch(detail, /<\/?[a-z][^>]*>|\*\*|\]\(/i, 'database text contains no presentation markup');
      for (const match of detail.matchAll(references)) {
        const other = byName.get(match[0]);
        if (other.id === role.id) continue;
        assert.ok(detail.slice(match.index).startsWith(`${other.name}「${other.skill}」`), `${role.name}: ${detail}`);
        count++;
      }
    }
  }
  assert.ok(count > 100, 'all current animals and the god catalog expose explicit cross-animal references');
  const bear = roles.find(role => role.id === 11);
  assert.match(bear.interactions[0], /河豚「毒液飞溅」.*免疫爆炸并幸存.*多名幸存者.*继续比赛.*后续实际名次/);
  assert.match(bear.interactions[0], /不直接列为第 1 名/);
});

test('rooster five virtues describe champion, armor, bravery, living beneficiaries, and rank penalties precisely', () => {
  const rooster = roles.find(role => role.id === 24);
  assert.equal(rooster.emoji, '🐓');
  assert.equal(rooster.skill, '五德');
  assert.equal(rooster.effect, '夺冠带甲，勇战首杀；失冠按名次扣分');
  assert.equal(rooster.rules.split('\n').length, 5);
  assert.match(rooster.rules, /首戴冠者，文也；夺冠 \+2 分/);
  assert.match(rooster.rules, /足搏距者，武也；夺冠时仍有护甲，再 \+1 分/);
  assert.match(rooster.rules, /临敌不惧，勇也；战斗开始时.*生命值高于你（不含护甲）.*至少 10 点伤害.*每局限一次/);
  assert.match(rooster.rules, /得食相呼，仁也；首次淘汰对手的回合结束后.*仍存活.*各 \+1 分.*含自己.*同回合出局者不计/);
  assert.match(rooster.rules, /报晓不失，信也；第 1 名不扣分；第 2–8 名扣除与名次数值相同的积分/);
  assert.match(rooster.note, /自动生效，无需申请/);
  assert.match(rooster.interactions.join(' '), /所有五德分数均属动物技能分/);
});

test('new bird rules state the declaration, combat boundaries, and score-only reflection', () => {
  const peacock = roles.find(role => role.id === 22), owl = roles.find(role => role.id === 23);
  assert.equal(peacock.emoji, '🦚');
  assert.equal(peacock.title, '无限魅力');
  assert.equal(peacock.skill, '开屏');
  assert.match(peacock.rules, /任意三个不同的游戏回合数/);
  assert.match(peacock.rules, /中立独立算作一种种族/);
  assert.match(peacock.rules, /一至两个不同的随从种族/);
  assert.match(peacock.rules, /随从均合计至少 2 个.*双方各 \+1 分/);
  assert.match(peacock.rules, /双种族随从只计一次/);
  assert.match(peacock.rules, /未满足条件的一方 −1 分.*满足条件的一方为 0 分/);
  assert.equal(owl.emoji, '🦉');
  assert.equal(owl.title, '昼伏夜出');
  assert.equal(owl.skill, '梦呓');
  assert.match(owl.rules, /分界回合之前为白昼.*各 −0\.5 分/);
  assert.match(owl.rules, /分界回合之后为黑夜.*各 \+0\.5 分/);
  assert.match(owl.rules, /分界回合为黄昏.*不触发/);
  for (const role of [peacock, owl]) {
    assert.match(role.note, /赛前声明提交后自动确认/);
    assert.match(role.note, /局中登记.*裁判核对/);
    assert.match(role.interactions.join(' '), /首局上帝「共生」借用.+仅第 9 回合起/);
    assert.match(role.interactions.join(' '), /技能分独立处理.*免疫.*玄甲.*反弹/);
  }
  assert.deepEqual(Array.from(window.ZOO_TRIBES), ['野兽','恶魔','龙','元素','机械','鱼人','畸变怪','海盗','野猪人','亡灵','中立']);
});

test('skunk descriptions keep the shared reversal core and direct animal cases to their encyclopedia entries', () => {
  const skunk = roles.find(role => role.id === 12);
  assert.match(skunk.rules, /可选择自己/);
  assert.match(skunk.rules, /反转后积分变化的一半/);
  assert.match(skunk.rules, /正分就加分.*负分就扣分/);
  assert.match(skunk.interactions.join(' '), /每种动物的具体反转方式.*图鉴中的交互说明/);
  assert.match(skunk.note, /给自己时无额外积分/);
  assert.doesNotMatch(skunk.rules + skunk.note, /狮子|乌龟|小猫|兔子|狐狸|穿山甲|苍鹰|逐层处理|偶数层/);
  assert.doesNotMatch(skunk.brief + skunk.rules + skunk.note, /每条有效积分反转[^；。]*固定[^；。]*0\.5/);
  assert.match(skunk.rules, /每次有效场内反转则 \+0\.5 分/);
});

test('homepage and manual agree on first-round random draw and subsequent 8, 7, 6 drafting', () => {
  for (const filename of ['index.html', 'manual.html']) {
    const html = readFileSync(new URL(filename, dist), 'utf8');
    assert.match(html, new RegExp(`${roles.length} 位动物角色`));
    assert.match(html, /二十八种可能/);
    assert.match(html, /v26\.10\.13 更新版/);
    assert.match(html, /data-reflection-animal="24".*雄鸡/);
    assert.match(html, /首局不禁用，随机揭晓/);
    assert.match(html, /第 8、7、6 名依次选禁/);
    assert.match(html, /开始选手教程/);
    assert.match(html, /其余五人选择剩余动物/);
    assert.doesNotMatch(html, /20 BAN 8|各 BAN 4|先 BAN，再抽签|20 位动物|21 位动物|二十一种/);
  }
});
