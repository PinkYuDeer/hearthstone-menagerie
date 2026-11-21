import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPageModule } from '#test/web/support/room-dom.mjs';
import { god, roles } from '#test/web/support/catalog-fixture.mjs';

const entries = [...roles, god];
const shown = parts => parts.map(part => typeof part === 'string' ? part : `[${part.label}→${part.entry.id}]`).join('');

test('mentions: other entries link with their skill, the owner stays text, labels keep an explicit 「」 suffix when asked', async t => {
  const { referenceParts } = await loadPageModule(t, 'shared/references.tsx');
  for (const [text, owner, preserve, expected] of [
    ['借用甲虫「复制」后', undefined, false, '借用 [甲虫「复制」→31]后'],
    ['借用甲虫复制后', undefined, false, '借用 [甲虫「复制」→31]后'],
    ['飞鸟与甲虫', 2, false, ' 飞鸟与 [甲虫「复制」→31]'],
    ['甲虫「别名」与上帝', undefined, true, '[甲虫「别名」→31]与[上帝→god]'],
    ['没有提到任何动物', undefined, false, '没有提到任何动物'],
  ]) assert.equal(shown(referenceParts(text, entries, owner, preserve)), expected, text);
});
