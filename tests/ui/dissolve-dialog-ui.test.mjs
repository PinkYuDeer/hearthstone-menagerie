import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const oneLine = name => source.split('\n').find(line => line.startsWith(name));
const controls = source.slice(source.indexOf('function prepareDemoStageControls('), source.indexOf('const playerRandomIcon='));
const warning = '除非对局数据作废处理，否则应该选择完赛本局。确认解散？';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function harness(demo = null) {
  const dialog = { innerHTML: '', open: false, showModal() { this.open = true; } };
  const scope = {
    room: {
      id: 'warning-room', title: '裁判测试房间', judgeName: '裁判', judges: [{ name: '裁判' }],
      roundNumber: 2, plannedRounds: 3, rounds: [{ number: 1 }], current: {}, phase: 'playing', demo,
    },
    session: { name: '裁判', role: 'judge' }, demoSkillActorId: null, serverInfo: {},
    document: { getElementById(id) { assert.equal(id, 'skill-dialog'); return dialog; } },
    escapeHTML, enhancePlayerPickers() {}, roomURL: () => '/arena?r=WARNING',
    roomTitleMarkup: () => '<h1>裁判测试房间</h1>', profileNameMarkup: escapeHTML, stepperMarkup: () => '',
  };
  const context = createContext(scope);
  runInContext([
    oneLine('const isJudge ='), oneLine('function roomHeaderMarkup('),
    oneLine('function openDissolveDialog('), controls,
  ].join('\n'), context);
  return { scope, dialog, context };
}

test('dissolution confirmation prominently recommends finishing and explains archival accurately', () => {
  const { scope, dialog } = harness();
  scope.openDissolveDialog();
  assert.equal(dialog.open, true);
  assert.ok(dialog.innerHTML.includes(`<p class="room-dissolve-warning" role="alert"><strong>${warning}</strong></p>`));
  assert.match(dialog.innerHTML, /本场对局将标记为已解散并归档/);
  assert.doesNotMatch(dialog.innerHTML, /记录会被删除/);
  assert.ok(dialog.innerHTML.indexOf(warning) < dialog.innerHTML.indexOf('type="submit"'));
  assert.match(dialog.innerHTML, /type="button" data-action="close-dialog">保留房间/);
  assert.match(dialog.innerHTML, /<input name="voidMatchConfirmed" type="checkbox" required>/);
  assert.match(dialog.innerHTML, /我确认作废此次对局/);
  assert.match(dialog.innerHTML, /<form id="room-dissolve-form">/);
});

test('dissolution confirmation escapes room names', () => {
  const { scope, dialog } = harness();
  scope.room.title = '<img src=x onerror=alert(1)>';
  scope.openDissolveDialog();
  assert.match(dialog.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(dialog.innerHTML, /<img/);
});

for (const mode of ['test', 'judge', 'auto']) {
  test(`${mode} view shares the official dissolution control and warning`, () => {
    const official = harness();
    official.scope.openDissolveDialog();
    const demo = harness({ mode, ...(mode === 'auto' ? { observer: { view: 'judge' } } : {}) });
    assert.match(demo.scope.roomHeaderMarkup(), /data-action="confirm-dissolve-room"/);
    demo.scope.openDissolveDialog();
    assert.equal(demo.dialog.innerHTML, official.dialog.innerHTML);
    if (mode === 'auto') {
      const button = { disabled: false, matches: () => false };
      demo.scope.prepareDemoStageControls({ querySelectorAll: () => [button] });
      assert.equal(button.disabled, true, 'observer retains its read-only controls');
    }
  });
}

test('player tutorial and ordinary player views do not expose referee dissolution controls', () => {
  const tutorial = harness({ mode: 'player' });
  assert.doesNotMatch(tutorial.scope.roomHeaderMarkup(), /confirm-dissolve-room/);
  const player = harness();
  player.scope.session = { name: '选手', role: 'player' };
  assert.doesNotMatch(player.scope.roomHeaderMarkup(), /confirm-dissolve-room/);
});
