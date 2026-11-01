import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { applyFormalDemoCompanion, projectFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} exists in the shipped collaboration module`);
  const tail = source.slice(start), next = tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
const definitions = ['judgePendingWork', 'judgeWorkReminderKeys', 'judgeWorkKnown', 'acknowledgeJudgeWork',
  'collaborationAlertMarkup', 'syncCollaborationAlert'].map(definition).join('\n');
const plain = value => JSON.parse(JSON.stringify(value));
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g,
  char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const review = (id, digest = `${id}-digest-v1`, extra = {}) => ({ id, digest, status: 'pending',
  gameRound: 11, playerId: 'p1', opponentId: 'p2', killerId: 'p1', victimId: 'p2', ...extra });
const panelRuntime = { window: {} };
runInNewContext(readFileSync(new URL('../../dist/js/roles.js', import.meta.url), 'utf8'), panelRuntime);
panelRuntime.ZOO_ROLES = panelRuntime.window.ZOO_ROLES;
runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), panelRuntime);

function fixture({ judge = true, observer = false, ranked = true, mode = null } = {}) {
  const sounds = [], classes = new Map(), storage = new Map(), rendered = [], toasts = [];
  const room = { id: 'ingest-reminder-room', roundNumber: 2, workflowVersion: 2, phase: 'playing',
    ...(observer ? { demo: { mode: 'auto', observer: {} } } : mode ? { demo: { mode } } : {}),
    players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `复核选手${index + 1}`, seat: index + 1 })),
    current: { skills: [], picks: {}, damageReports: [], battleReports: [], combatReports: [], combatEvents: [],
      eliminationRounds: {}, god: null, rankings: ranked ? Array.from({ length: 8 }, (_, i) => `p${i + 1}`) : Array(8).fill(null),
      ingestCombatReviews: [review('combat-one')], ingestBattleReviews: [review('battle-one'), review('battle-two')],
      postgamePreparation: { combatChecks: [] } },
    formalCompanion: { enabled: true, requirements: [], registrations: [], manualReceipts: [] } };
  const scope = createContext({
    room, session: { name: '复核裁判', role: judge ? 'judge' : 'player' }, judge,
    quietJudgeWorkReminders: new Set(),
    isJudge: () => scope.judge, myPlayer: () => scope.judge ? undefined : room.players[0],
    pendingSkills: () => room.current.skills.filter(item => item.status === 'pending'),
    awaitingTargets: () => [], missingEliminationPlayers: () => [],
    evidenceMissing: request => request.missingEvidence || [],
    collaborationMissing: request => request.collaboration?.completedAt ? [] : request.collaboration?.playerIds || [],
    collaborationAcknowledgementMissing: () => [], isArmorRequest: () => false,
    isGodSkill: request => request.actorType === 'god', godEffectStartRound: () => 9,
    playerName: id => room.players.find(player => player.id === id)?.name || id, escapeHTML,
    activeCollaborationRequests: () => [], collaborationSoundRequests: () => [], collaborationAcknowledgementRequests: () => [],
    pregameAttention: () => null, postgameAttention: () => null,
    pregameAttentionMarkup: () => '', postgameAttentionMarkup: () => '',
    refreshCollaborationSoundControls() {},
    sessionStorage: { setItem: (key, value) => storage.set(key, value) },
    app: { classList: { toggle: (name, value) => classes.set(name, value) } },
    collaborationSound: { update: value => sounds.push(value) },
    render: () => rendered.push(scope.collaborationAlertMarkup()), toast: value => toasts.push(value),
  });
  runInContext(definitions, scope);
  return { scope, room, sounds, classes, storage, rendered, toasts,
    work: () => scope.judgePendingWork(), keys: () => plain(scope.judgeWorkReminderKeys(scope.judgePendingWork())) };
}

test('all three pending ingest reviews count as judge work and prevent a ready-to-finish reminder', () => {
  const f = fixture(), before = plain(f.room), work = f.work();
  assert.equal(work.total, 3);
  assert.equal(work.readyFinish, false);
  assert.deepEqual(plain(work.ingestReviews.map(item => item.kind)), ['combat', 'battle', 'battle']);
  assert.equal(f.keys().length, 3);
  const html = f.scope.collaborationAlertMarkup();
  assert.match(html, /裁判有待处理事项 · 3 项/);
  assert.match(html, /3 项迟到战斗证据待复核/);
  assert.doesNotMatch(html, /八人成绩已齐|data-action="finish_game"/);
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true);
  assert.equal(f.classes.get('needs-judge-action'), true);
  assert.deepEqual(f.room, before, 'rendering and reminder calculation do not resolve evidence');
});

test('settlement review participates in the same reminder identity and current-digest form', () => {
  const f = fixture(); f.room.current.ingestCombatReviews = []; f.room.current.ingestBattleReviews = [];
  f.room.current.ingestSettlementReviews = [review('settlement', 'settlement-current', { requirement: 'panda_order', canKeep: false })];
  const work = f.work(); assert.equal(work.total, 1); assert.equal(work.readyFinish, false);
  const identity = encodeURIComponent(JSON.stringify(['settlement', 'settlement', 'settlement-current']));
  assert.ok(f.scope.collaborationAlertMarkup().includes(`href="#formal-ingest-review-${identity}"`));
  const panel = panelRuntime.ZooFormalCompanion.formalCompanionMarkup(f.room, { isJudge: true });
  assert.ok(panel.includes(`id="formal-ingest-review-${identity}"`));
  assert.match(panel, /熊猫同轮淘汰先后/);
  f.room.current.ingestSettlementReviews[0].status = 'resolved';
  assert.equal(f.work().ingestReviews.length, 0);
});

test('the first processing action uses the exact digest-bound ID rendered by the production review form', () => {
  const f = fixture();
  f.room.current.ingestCombatReviews[0] = review('id/with:unicode-复核', '"><svg bad="x">');
  f.room.current.skills.push({ id: 'earlier-skill', status: 'pending', payload: {} });
  f.room.current.postgamePreparation.combatChecks.push({ skillRequestId: 'earlier-check', required: true, status: 'pending' });
  const html = f.scope.collaborationAlertMarkup();
  const identity = encodeURIComponent(JSON.stringify(['combat', 'id/with:unicode-复核', '"><svg bad="x">']));
  const anchor = `formal-ingest-review-${escapeHTML(identity)}`;
  assert.ok(html.includes(`class="button gold small judge-work-primary" href="#${anchor}">前往处理</a>`));
  const panel = panelRuntime.ZooFormalCompanion.formalCompanionMarkup(f.room, { isJudge: true });
  assert.ok(panel.includes(`id="${anchor}" class="formal-ingest-review-form"`));
  assert.doesNotMatch(html, /<svg/);
  f.room.current.ingestCombatReviews[0].status = 'resolved';
  const battleAnchor = encodeURIComponent(JSON.stringify(['battle', 'battle-one', 'battle-one-digest-v1']));
  assert.ok(f.scope.collaborationAlertMarkup().includes(`href="#formal-ingest-review-${battleAnchor}"`));
});

test('acknowledging review reminders only quiets attention and a changed digest restores it', () => {
  const f = fixture(), before = plain(f.room), keys = f.keys();
  f.scope.acknowledgeJudgeWork();
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.classes.get('needs-judge-action'), false);
  assert.deepEqual(f.room, before, 'knowledge acknowledgement never keeps or withdraws an original report');
  assert.match(f.scope.collaborationAlertMarkup(), /提醒已停止/);
  assert.equal(f.work().readyFinish, false);
  f.room.revision = 99;
  f.scope.syncCollaborationAlert();
  assert.deepEqual(f.keys(), keys);
  assert.equal(f.sounds.at(-1), false, 'unrelated revisions do not restore sound');
  f.room.current.ingestBattleReviews[0].digest = 'battle-one-digest-v2';
  f.scope.syncCollaborationAlert();
  assert.equal(f.scope.judgeWorkKnown(f.work()), false);
  assert.equal(f.sounds.at(-1), true);
  assert.equal(f.classes.get('needs-judge-action'), true);
  assert.equal(f.keys().filter(key => !keys.includes(key)).length, 1, 'only the materially changed review gets a fresh acknowledgement');
});

test('kind, review ID and digest each have independent reminder identities', () => {
  const f = fixture();
  f.room.current.ingestCombatReviews = [review('same', 'digest')];
  f.room.current.ingestBattleReviews = [review('same', 'digest'), review('other', 'digest')];
  assert.equal(new Set(f.keys()).size, 3);
  f.scope.acknowledgeJudgeWork();
  f.room.current.ingestCombatReviews[0].status = 'resolved';
  f.scope.syncCollaborationAlert();
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.work().total, 2);
});

test('resolving every real review restores the ordinary final confirmation rather than a stale review reminder', () => {
  const f = fixture();
  for (const item of [...f.room.current.ingestCombatReviews, ...f.room.current.ingestBattleReviews]) item.status = 'resolved';
  assert.equal(f.work().readyFinish, true);
  assert.equal(f.work().total, 1);
  assert.match(f.scope.collaborationAlertMarkup(), /八人成绩已齐，待确认完赛/);
  assert.doesNotMatch(f.scope.collaborationAlertMarkup(), /formal-ingest-review-|迟到战斗证据待复核/);
});

for (const phase of ['postgame', 'settlement']) {
  test(`${phase} reminds only pending ingest reviews without widening the old skill-work window`, () => {
    const f = fixture(); f.room.phase = phase;
    f.room.current.skills.push({ id: 'old-pending-skill', status: 'pending', payload: {} },
      { id: 'old-collaboration', status: 'approved', payload: {}, collaboration: { playerIds: ['p1'] } });
    f.room.current.combatReports.push({ id: 'old-combat', status: 'pending' });
    f.room.current.battleReports.push({ id: 'old-battle', status: 'pending' });
    f.room.current.damageReports.push({ id: 'old-damage', status: 'pending' });
    f.room.current.postgamePreparation.combatChecks.push({ skillRequestId: 'old-check', required: true, status: 'pending' });
    const before = plain(f.room), work = f.work();
    assert.equal(work.total, 3);
    assert.equal(work.readyFinish, false);
    for (const kind of ['skills', 'collaboration', 'combatReports', 'postgameChecks', 'battleReports',
      'reports', 'waitingEvidence', 'readyEvidence', 'readySkills', 'targets', 'foxes', 'eliminations'])
      assert.equal(work[kind].length, 0, `${kind} retains its original playing-only window`);
    assert.equal(f.keys().length, 3);
    const anchor = encodeURIComponent(JSON.stringify(['combat', 'combat-one', 'combat-one-digest-v1']));
    const html = f.scope.collaborationAlertMarkup();
    assert.match(html, /3 项迟到战斗证据待复核/);
    assert.ok(html.includes(`href="#formal-ingest-review-${anchor}"`));
    assert.doesNotMatch(html, /八人成绩已齐|data-action="finish_game"|old-pending-skill/);
    f.scope.syncCollaborationAlert(); assert.equal(f.sounds.at(-1), true);
    f.scope.acknowledgeJudgeWork(); assert.equal(f.sounds.at(-1), false);
    assert.deepEqual(f.room, before, 'acknowledgement still makes no decision about the evidence');
    f.room.current.ingestBattleReviews[0].digest = `${phase}-fresh-digest`;
    f.scope.syncCollaborationAlert(); assert.equal(f.sounds.at(-1), true);
    for (const item of [...f.room.current.ingestCombatReviews, ...f.room.current.ingestBattleReviews]) item.status = 'resolved';
    f.scope.syncCollaborationAlert();
    assert.equal(f.work(), null, 'resolved reviews do not activate old skills or another finish action');
    assert.equal(f.scope.collaborationAlertMarkup(), '');
    assert.equal(f.sounds.at(-1), false);
  });

  test(`${phase} uses simulated pending reviews and ignores the independently resolved source records`, () => {
    const f = fixture(); f.room.phase = phase;
    f.room.formalCompanion = { enabled: true, simulated: true, ingestCombatReviews: [],
      ingestBattleReviews: [review('simulated-only', 'simulated-digest')] };
    assert.equal(f.work().total, 1);
    assert.equal(f.work().readyFinish, false);
    assert.deepEqual(plain(f.work().ingestReviews.map(item => item.id)), ['simulated-only']);
    f.scope.acknowledgeJudgeWork(); assert.equal(f.sounds.at(-1), false);
    f.room.formalCompanion.ingestBattleReviews = [];
    assert.equal(f.room.current.ingestCombatReviews[0].status, 'pending');
    f.scope.syncCollaborationAlert();
    assert.equal(f.work(), null);
    assert.deepEqual(f.keys(), []);
    assert.equal(f.scope.collaborationAlertMarkup(), '');
    assert.equal(f.sounds.at(-1), false);
  });
}

test('pending ingest reviews do not create judge reminders before play or after the game is finished', () => {
  for (const phase of ['pregame', 'finished']) {
    const f = fixture(); f.room.phase = phase;
    assert.equal(f.work(), null);
    assert.deepEqual(f.keys(), []);
    assert.equal(f.scope.collaborationAlertMarkup(), '');
  }
});

test('isolated judge tutorial uses the simulated review projection and never revives independently resolved source reviews', () => {
  const f = fixture({ ranked: false });
  f.room.demo = { mode: 'judge' };
  const viewer = { isJudge: true };
  let state;
  f.room.formalCompanion = projectFormalDemoCompanion({ room: f.room, viewer, mode: 'judge' });
  assert.equal(f.work().total, 3);
  f.scope.acknowledgeJudgeWork();
  for (const [kind, item] of [['combat', f.room.current.ingestCombatReviews[0]],
    ...f.room.current.ingestBattleReviews.map(item => ['battle', item])]) {
    const result = applyFormalDemoCompanion({ room: f.room, state, viewer, mode: 'judge', payload: {
      type: `ingest_${kind}_review`, reviewId: item.id, digest: item.digest, approved: false, note: '演示独立核对',
    } });
    state = result.state; f.room.formalCompanion = result.projection;
  }
  assert.ok(f.room.current.ingestCombatReviews.every(item => item.status === 'pending'), 'source records intentionally remain untouched by the independent demo');
  assert.ok(f.room.current.ingestBattleReviews.every(item => item.status === 'pending'));
  f.scope.syncCollaborationAlert();
  assert.equal(f.work(), null);
  assert.deepEqual(f.keys(), []);
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.scope.collaborationAlertMarkup(), '');
  f.room.current.ingestCombatReviews[0].digest = 'fresh-simulated-digest';
  f.room.formalCompanion = projectFormalDemoCompanion({ room: f.room, state, viewer, mode: 'judge' });
  f.scope.syncCollaborationAlert();
  assert.equal(f.work().total, 1);
  assert.equal(f.sounds.at(-1), true);
});

for (const [label, options] of [['player tutorial', { judge: false, mode: 'player' }], ['test player', { judge: false, mode: 'test' }],
  ['spectator', { judge: false }], ['automatic observer', { observer: true }]]) {
  test(`${label} cannot see or acknowledge private ingest review work`, () => {
    for (const phase of ['playing', 'postgame', 'settlement']) {
      const f = fixture(options); f.room.phase = phase;
      const before = plain(f.room);
      assert.equal(f.work(), null);
      assert.deepEqual(f.keys(), []);
      assert.deepEqual(plain(f.scope.judgeWorkReminderKeys({ ingestReviews: [review('private-review')] })), []);
      assert.equal(f.scope.collaborationAlertMarkup(), '');
      f.scope.acknowledgeJudgeWork(); f.scope.syncCollaborationAlert();
      assert.equal(f.storage.size, 0);
      assert.equal(f.sounds.at(-1), false);
      assert.equal(f.classes.get('needs-judge-action'), false);
      assert.deepEqual(f.room, before);
    }
  });
}
