import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
const dist = new URL('../dist/', import.meta.url);
runInNewContext(readFileSync(new URL('roles.js', dist), 'utf8'), { window });
const markdown = readFileSync(new URL('../臭鼬反弹-逐动物待调整.md', import.meta.url), 'utf8');
const rows = markdown.split('\n').filter(line => line.startsWith('| ')).slice(2)
  .map(line => line.trim().slice(1, -1).split('|').map(cell => cell.trim()));
const pages = ['index.html', 'manual.html'].map(name => readFileSync(new URL(name, dist), 'utf8'));

test('confirmed Markdown and both expandable guide tables cover every animal with identical mappings', () => {
  assert.equal(rows.length, window.ZOO_ROLES.length);
  assert.deepEqual(rows.map(row => row[0]), Array.from(window.ZOO_ROLES, role => role.name));
  assert.match(markdown, /逐动物规则（已确认）/);
  assert.doesNotMatch(markdown, /尚未定稿|效果草案|暂保持原效果/);
  for (const page of pages) {
    const section = page.match(/<details class="appendix reflection-reference" id="reflection-rules">([\s\S]*?)<\/details>/)?.[1];
    assert.ok(section);
    const htmlRows = [...section.matchAll(/<tr data-reflection-animal="(\d+)"><th[^>]*>.*?<strong>(.*?)<\/strong>.*?<\/th>(.*?)<\/tr>/gs)];
    assert.equal(htmlRows.length, window.ZOO_ROLES.length);
    htmlRows.forEach((match, index) => {
      assert.equal(Number(match[1]), index + 1);
      const cells = [...match[3].matchAll(/<td(?: [^>]*)?>(.*?)<\/td>/gs)].map(cell => cell[1]);
      assert.deepEqual([match[2], ...cells], rows[index]);
    });
    assert.match(page, /href="reflection-rules\.css"/);
    assert.match(section, new RegExp(`role="region" aria-label="${window.ZOO_ROLES.length} 位动物反弹规则，可横向滚动" tabindex="0"`));
    assert.ok(page.indexOf('id="reflection-rules"') > page.indexOf('id="supplements"'));
    assert.match(page, /class="appendix photo-credits"/);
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
  for (const name of ['狮子', '乌龟', '小猫', '兔子', '狐狸', '穿山甲', '苍鹰']) {
    assert.equal(byAnimal[name][3], '每次有效场内反转 +0.5');
  }
  assert.match(byAnimal.狮子[2], /淘汰发动裁决者本人/);
  assert.match(byAnimal.乌龟[1], /长者教诲/);
  assert.match(byAnimal.乌龟[2], /原目标指挥发动长者教诲者/);
  assert.match(byAnimal.苍鹰[2], /发动鹰眼者.*本局至多使用两次黑暗之赐/);
  assert.match(window.ZOO_ROLES.find(role => role.id === 16).rules, /至多两次黑赐/);
  assert.doesNotMatch(markdown, /最左侧/);
  assert.match(byAnimal.熊[2], /不能被选为反弹对象/);
  assert.equal(byAnimal.熊[3], '0');
});

test('both rule examples distinguish independent signed half scores from field reversal backlash', () => {
  assert.match(markdown, /臭鼬 → 复制反弹的鹦鹉 → 上帝/);
  assert.match(markdown, /A 最终仍获得 \+2，臭鼬仍 −1/);
  assert.match(markdown, /臭鼬先前的 \+0\.5 改为 −0\.5/);
  assert.match(markdown, /三层时依次为 \+0\.5／−0\.5／\+0\.5/);
  assert.match(markdown, /该层施加者没有额外收益/);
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
  assert.match(role.note, /具体顺序与各动物交互/);
  assert.doesNotMatch(role.rules + role.note, /狮子|乌龟|小猫|兔子|狐狸|穿山甲|苍鹰|逐层处理|偶数层/);
});

test('God selection documents only the selected-skunk exception and always excludes banned animals', () => {
  assert.match(window.ZOO_GOD.brief, /未被 BAN.*仅臭鼬反弹可与选手同选.*其余须未被选用/);
  assert.match(window.ZOO_GOD.rules, /未被 BAN.*仅臭鼬的反弹可与选手同选.*其余动物须未被选用/);
  assert.match(markdown, /可借用已被选用的臭鼬（12），但臭鼬被 BAN 时不可借用；其他动物仍须未被选用、未被 BAN/);
  for (const page of pages) {
    const god = page.match(/<article class="god-guide-card">([\s\S]*?)<\/article>/)?.[1];
    assert.match(god, /未被 BAN.*仅臭鼬反弹可与选手同选，其余须未被选手使用/);
    assert.match(page, /上帝仅可重复借用臭鼬反弹，且臭鼬不能被 BAN；其余动物仍须未被选用、未被 BAN/);
    assert.doesNotMatch(god, /一项未被选手使用、且未被 BAN/);
  }
});
