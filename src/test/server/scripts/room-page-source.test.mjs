import test from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { roomPageFindings } from '#scripts/checks/room-page-source.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const room = 'src/main/web/room/';
test('new room sources: 140 Unicode characters, no file line limit, other pages unaffected', () => {
  const exact = '/*' + '🌱'.repeat(136) + '*/';
  const source = [...Array(801).fill(exact), exact + ' '].join('\r\n');
  assert.deepEqual(roomPageFindings(`${room}styles/play.css`, source).map(({ line, rule }) => [line, rule]), [[802, 'room-line-width']]);
  assert.deepEqual(roomPageFindings('src/main/web/pages/guide/content.tsx', 'a(); b();').map(item => item.rule), ['room-statement-line']);
  assert.deepEqual(roomPageFindings('src/main/web/js/account.js', 'a(); b();' + source), []);
});

test('statement count follows real TS/TSX syntax and CSS declaration boundaries', () => {
  const cases = [
    ['state.ts', 'if (!ready) return;\nfor (let i=0; i<3; i++) visit(i);', []],
    ['state.ts', 'type A = string; interface B {}\nconst n = 1;\na(); b()', [1, 3]],
    ['room.tsx', 'export const Row = () => <p title="a;b">{x}</p>;\n// x(); x();\nconst re = /a;b/;', []],
    ['room.tsx', 'export const Row = () => {\n  show(); return <span />;\n};', [2]],
    ['state.ts', 'const x = [\n  1\n]; consume(x);', [3]],
    ['theme.css', 'a {\n color: red; background: url("x;y");\n content: "\\\";";\n /* padding: 0; */\n}', [2]],
    ['theme.css', '@media (width > 0) {\n a { --icon: url(data:image/png;base64,i); }\n b { color: red; } c { color: blue; }\n}', [3]],
  ];
  for (const [file, source, expected] of cases) {
    assert.deepEqual(roomPageFindings(room + file, source).map(item => item.line), expected, source);
  }
});

test('room lint checks real TSX: explicit any and even explained TS suppressions fail; ordinary JSX and text pass', async () => {
  const eslint = new ESLint({ cwd: root, overrideConfigFile: join(root, 'config/eslint.config.mjs') });
  const filePath = join(root, room, 'Probe.tsx');
  for (const [source, invalid] of [
    ['export const Row = (value: unknown) => <p>{String(value)}</p>;', false],
    ['export const Row = () => <p>any @ts-ignore</p>;', false],
    ['export type Row = Array<any>;', true],
    ['// @ts-ignore\nexport const value = 1;', true],
    ['/* @ts-nocheck */\nexport const value = 1;', true],
    ['// @ts-expect-error: undocumented upstream behavior\nexport const value = 1;', true],
  ]) {
    const [result] = await eslint.lintText(source, { filePath });
    assert.equal(result.fatalErrorCount, 0, source);
    assert.deepEqual(result.messages.map(item => item.ruleId), invalid ? ['declarations/safety'] : [], source);
  }
});
