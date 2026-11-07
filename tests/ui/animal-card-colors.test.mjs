import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ANIMAL_ROLE_COUNT } from '../../lib/skills.mjs';

const read = path => readFileSync(new URL(`../../dist/css/${path}`, import.meta.url), 'utf8');

test('every animal has its own light card colours and night pigment', () => {
  const light = new Map([...read('animal-cards.css').matchAll(/#role-(\d+),\[data-animal="\1"\]\{--animal-bg:(#[0-9a-f]{6});/g)]
    .map(match => [Number(match[1]), match[2]]));
  const night = new Map([...read('theme.css').matchAll(/#role-(\d+), html\[data-theme="dark"\] \[data-animal="\1"\] \{ ?--night-animal-pigment: ?(#[0-9a-f]{6}); \}/g)]
    .map(match => [Number(match[1]), match[2]]));
  for (let id = 1; id <= ANIMAL_ROLE_COUNT; id += 1) {
    assert.ok(light.has(id), `动物 ${id} 缺少卡片底色`);
    assert.ok(night.has(id), `动物 ${id} 缺少夜间色`);
  }
  assert.equal(new Set(light.values()).size, light.size, '卡片底色不得重复');
  assert.equal(new Set(night.values()).size, night.size, '夜间色不得重复');
});
