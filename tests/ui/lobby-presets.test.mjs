import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const tournamentCss = readFileSync(new URL('../../dist/css/tournament.css', import.meta.url), 'utf8');
const themeCss = readFileSync(new URL('../../dist/css/theme.css', import.meta.url), 'utf8');
function extract(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is missing from the tournament source`);
  const end = source.slice(start + 1).search(/\n(?:async )?function \w+\(/);
  return source.slice(start, end < 0 ? source.length : start + end + 1);
}
const definition = extract('lobbyListMarkup') + extract('demoEntryMarkup');

test('创建赛事提供 BO2、BO3、BO5，默认选中 BO3', () => {
  const context = createContext({
    hallView: 'active',
    session: { name: '测试裁判', role: 'judge' },
    serverInfo: {},
    demoRoomsAllowed: () => true,
    tutorialVersionLabel: () => '阶段5',
    judgeCertificateExpired: () => false,
    judgeTutorialNotice: () => '',
    judgeTutorialAllowed: () => true,
    roomListMarkup: () => '',
    historicalLobbyMarkup: () => '',
    defaultRoomTitle: () => '动物园大乱斗 10月7日 晚间场',
    escapeHTML: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
  });
  runInContext(definition, context);
  const html = context.lobbyListMarkup();
  assert.match(html, /data-rounds="2" class="preset">BO2/);
  assert.match(html, /data-rounds="3" class="preset active">BO3/);
  assert.match(html, /data-rounds="5" class="preset">BO5/);
  assert.doesNotMatch(html, /BO7|data-rounds="7"/);
  assert.match(html, /name="plannedRounds" type="number" value="3"/);
  context.session.role = 'player';
  const playerHtml = context.lobbyListMarkup();
  assert.match(playerHtml, /八人到齐先开席，动物身份凭手气；选禁技能轮番上，最后积分见高低。/);
  assert.doesNotMatch(playerHtml, /八名选手入座后，先同时禁用角色/);
});

test('入座房间为其他已入座选手保留独立的彩色卡片提示，暗色模式也有对应样式', () => {
  for (let seat = 1; seat <= 8; seat += 1) {
    assert.match(tournamentCss, new RegExp(`seat-card\\.occupied:not\\(\\.is-me\\):nth-child\\(${seat}\\)`));
  }
  assert.match(themeCss, /seat-card\.occupied:not\(\.is-me\)/);
});
