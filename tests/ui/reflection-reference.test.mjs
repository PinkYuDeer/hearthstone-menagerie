import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
const dist = new URL('../../dist/', import.meta.url);
runInNewContext(readFileSync(new URL('js/roles.js', dist), 'utf8'), { window });
const pages = ['index.html', 'manual.html', 'animal.html'].map(name => readFileSync(new URL(name, dist), 'utf8'));
const reference = pages[0];
const referenceSection = reference.match(/<details class="appendix reflection-reference" id="reflection-rules">([\s\S]*?)<\/details>/)?.[1] ?? '';
const rows = [...referenceSection.matchAll(/<tr data-reflection-animal="(\d+)"><th[^>]*>.*?<strong>(.*?)<\/strong>.*?<\/th>(.*?)<\/tr>/gs)]
  .map(match => [match[2], ...[...match[3].matchAll(/<td(?: [^>]*)?>(.*?)<\/td>/gs)].map(cell => cell[1])]);

test('home, manual and skunk detail tables cover every animal with identical mappings', () => {
  assert.equal(rows.length, window.ZOO_ROLES.length);
  const numericRoles = [...window.ZOO_ROLES].sort((left, right) => left.id - right.id);
  assert.deepEqual(rows.map(row => row[0]), numericRoles.map(role => role.name));
  assert.match(reference, /逐动物规则表/);
  assert.doesNotMatch(reference, /尚未定稿|效果草案|暂保持原效果/);
  for (const page of pages) {
    const detail = page.includes('class="animal-detail-body"');
    const section = detail ? page.match(/<template id="skunk-reflection-reference"[^>]*>([\s\S]*?)<\/template>/)?.[1]
      : page.match(/<details class="appendix reflection-reference" id="reflection-rules">([\s\S]*?)<\/details>/)?.[1];
    assert.ok(section);
    const pageRows = [...section.matchAll(/<tr data-reflection-animal="(\d+)"><th[^>]*>.*?<strong>(.*?)<\/strong>.*?<\/th>(.*?)<\/tr>/gs)];
    assert.equal(pageRows.length, window.ZOO_ROLES.length);
    pageRows.forEach((match, index) => {
      assert.equal(Number(match[1]), index + 1);
      const cells = [...match[3].matchAll(/<td(?: [^>]*)?>(.*?)<\/td>/gs)].map(cell => cell[1]);
      assert.deepEqual([match[2], ...cells], rows[index]);
    });
    assert.match(page, detail ? /href="css\/animal-reflection\.css"/ : /href="css\/reflection-rules\.css"/);
    assert.match(section, new RegExp(`role="region" aria-label="${window.ZOO_ROLES.length} 位动物反弹规则，可横向滚动" tabindex="0"`));
    if (detail) {
      assert.match(section, /id="reflection-rules" class="detail-section detail-reflection"/);
      assert.match(page, /id="skunk-reflection-reference" data-animal-key="skunk"/);
    } else {
      assert.ok(page.indexOf('id="reflection-rules"') > page.indexOf('id="supplements"'));
      assert.match(page, /class="appendix photo-credits"/);
    }
  }
});

test('peacock and owl reverse each recipient score without changing their trigger conditions', () => {
  const byAnimal = Object.fromEntries(rows.map(row => [row[0], row]));
  assert.match(byAnimal.孔雀[1], /未达标者 −1、达标者 0/);
  assert.match(byAnimal.孔雀[2], /仅受保护一侧.*条件不变/);
  assert.equal(byAnimal.孔雀[3], '分别 −0.5、+0.5；0 分无收益');
  assert.match(byAnimal.猫头鹰[1], /黄昏不触发/);
  assert.match(byAnimal.猫头鹰[2], /仅受保护一侧.*黄昏规则不变/);
  assert.equal(byAnimal.猫头鹰[3], '分别 +0.25、−0.25');
});

test('seven specified field skills reverse their direction and award +0.5 while bear keeps immunity', () => {
  const byAnimal = Object.fromEntries(rows.map(row => [row[0], row]));
  for (const name of ['狮子', '小猫', '兔子', '狐狸', '穿山甲', '苍鹰']) {
    assert.equal(byAnimal[name][3], '每次有效场内反转 +0.5');
  }
  assert.match(byAnimal.狮子[2], /淘汰发动裁决者本人/);
  assert.match(byAnimal.乌龟[1], /额外加分减半、扣分免疫/);
  assert.match(byAnimal.乌龟[2], /先反转再按玄甲/);
  assert.match(byAnimal.乌龟[3], /乌龟 \+½、臭鼬 \+½/);
  assert.match(byAnimal.苍鹰[2], /发动鹰眼者.*本局至多使用两次黑暗之赐/);
  assert.match(window.ZOO_ROLES.find(role => role.id === 16).rules, /初始护甲严格高于.*至多使用两次黑赐/);
  assert.doesNotMatch(reference, /最左侧/);
  assert.match(byAnimal.熊[2], /不能被选为反弹对象/);
  assert.equal(byAnimal.熊[3], '0');
});

test('both rule examples distinguish independent signed half scores from field reversal backlash', () => {
  assert.match(reference, /臭鼬 → 复制反弹的鹦鹉 → 上帝/);
  assert.match(reference, /A 最终 \+2，<strong>臭鼬仍 −1<\/strong>/);
  assert.match(reference, /臭鼬先前的 \+0\.5 改为 −0\.5<\/strong>/);
  assert.match(reference, /三层时依次为<strong>\+0\.5／−0\.5／\+0\.5<\/strong>/);
  assert.match(reference, /给自己时无额外收益/);
  for (const page of pages) {
    const score = page.match(/data-reflection-example="score">([\s\S]*?)<\/article>/)?.[1];
    const field = page.match(/data-reflection-example="field">([\s\S]*?)<\/article>/)?.[1];
    assert.match(score, /臭鼬仍 −1/);
    assert.match(score, /先前收益不翻回/);
    assert.match(field, /臭鼬先前的 \+0\.5 改为 −0\.5/);
    assert.match(field, /\+0\.5／−0\.5／\+0\.5/);
    assert.match(field, /先前收益随之后每层反转换号/);
  }
  const role = window.ZOO_ROLES.find(item => item.id === 12);
  assert.match(role.rules, /每次有效场内反转则 \+0\.5 分/);
  assert.match(role.interactions.join(' '), /每种动物的具体反转方式，见其图鉴中的交互说明/);
  assert.doesNotMatch(role.rules + role.note, /狮子|乌龟|小猫|兔子|狐狸|穿山甲|苍鹰|逐层处理|偶数层/);
});

test('God selection documents only the selected-skunk exception and always excludes banned animals', () => {
  assert.match(window.ZOO_GOD.brief, /未被 BAN.*仅臭鼬反弹可与选手同选.*其余须未被选用/);
  assert.match(window.ZOO_GOD.interactions.join(' '), /未被 BAN.*仅臭鼬「反弹」可与选手同选.*其余动物须未被选用/);
  assert.match(reference, /仅臭鼬反弹可与选手同选，其余须未被选手使用/);
  for (const page of pages.slice(0, 2)) {
    const god = page.match(/<article class="god-guide-card">([\s\S]*?)<\/article>/)?.[1];
    assert.match(god, /第九人局外计分/);
    assert.match(page, /id="god-rules"/);
    assert.match(page, /未被 BAN.*仅臭鼬反弹可与选手同选，其余须未被选手使用/);
    assert.match(page, /上帝仅可重复借用臭鼬反弹，且臭鼬不能被 BAN；其余动物仍须未被选用、未被 BAN/);
    assert.doesNotMatch(god, /一项未被选手使用、且未被 BAN/);
  }
});
