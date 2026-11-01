import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} must exist in the real tournament UI`);
  const tail = source.slice(start), next = tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
const definitions = [
  'judgePendingWork', 'judgeWorkReminderKeys', 'judgeWorkKnown', 'acknowledgeJudgeWork',
  'collaborationAlertMarkup', 'syncCollaborationAlert', 'pendingSkills', 'awaitingTargets',
].map(definition).join('\n');
const initializationStart = source.indexOf('const quietCollaborationReminders');
const initializationEnd = source.indexOf('\nconst collaborationSound', initializationStart);
assert.ok(initializationStart >= 0 && initializationEnd > initializationStart, 'reminder persistence initialization exists');
const initialization = source.slice(initializationStart, initializationEnd);
const clickStart = source.indexOf("document.addEventListener('click',async");
const clickEnd = source.indexOf("\ndocument.addEventListener('pointerdown'", clickStart);
assert.ok(clickStart >= 0 && clickEnd > clickStart, 'real action click listener exists');
const clickListener = source.slice(clickStart, clickEnd);
const plain = value => JSON.parse(JSON.stringify(value));
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const storageKey = 'zoo_quiet_judge_work_reminders';

function fixture({ storage = new Map(), judge = true, roomId = 'reminder-room', roundNumber = 2, name = '裁判#5210' } = {}) {
  const classes = new Map(), sounds = [], actions = [], toasts = [], listeners = {}, rendered = [];
  const room = { id: roomId, revision: 1, roundNumber, phase: 'playing', workflowVersion: 2,
    players: Array.from({ length: 8 }, (_, index) => ({ id: `player-${index + 1}`, name: `选手${index + 1}#${1000 + index}` })),
    current: { skills: [], damageReports: [], combatReports: [], battleReports: [], combatEvents: [],
      rankings: Array(8).fill(null), eliminationRounds: {}, timingMissingPlayerIds: [], god: null,
      postgamePreparation: { combatChecks: [] } } };
  const scope = createContext({
    room, session: { name, role: judge ? 'judge' : 'player' }, judge, busy: false,
    isJudge: () => scope.judge, myPlayer: () => scope.judge ? undefined : room.players[0],
    isGodSkill: request => request.actorType === 'god', godEffectStartRound: () => 9,
    missingEliminationPlayers: () => room.current.timingMissingPlayerIds,
    evidenceMissing: request => request.missingEvidence || [],
    collaborationMissing: request => request.status === 'rejected' || request.collaboration?.completedAt ? [] :
      (request.collaboration?.playerIds || []).filter(id => !request.collaboration.completedPlayerIds?.includes(id)),
    collaborationAcknowledgementMissing: request => (request.collaboration?.playerIds || []).filter(id => !request.collaboration.acknowledgedPlayerIds?.includes(id)),
    isArmorRequest: request => request.roleId === 21,
    playerName: id => room.players.find(player => player.id === id)?.name || id,
    activeCollaborationRequests: () => [], collaborationSoundRequests: () => [], collaborationAcknowledgementRequests: () => [],
    pregameAttention: () => null, postgameAttention: () => null,
    pregameAttentionMarkup: () => '', postgameAttentionMarkup: () => '', skillReceiptSourceMarkup: () => '',
    refreshCollaborationSoundControls() {}, escapeHTML,
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    app: { classList: { toggle: (name, active) => classes.set(name, active) }, contains: () => true },
    collaborationSound: { update: active => sounds.push(active) },
    render() { rendered.push(scope.collaborationAlertMarkup()); }, toast: message => toasts.push(message),
    document: { addEventListener: (type, listener) => { listeners[type] = listener; } },
    async act(...args) { actions.push(args); },
  });
  runInContext(initialization + '\n' + definitions + '\n' + clickListener, scope);
  const work = () => scope.judgePendingWork();
  const keys = () => plain(scope.judgeWorkReminderKeys(work()));
  function skill(extra = {}) {
    const item = { id: `skill-${room.current.skills.length + 1}`, playerId: 'player-1', roleId: 15,
      createdAt: '2026-10-12T12:00:00Z', status: 'pending', payload: {}, evidenceRevision: 0, replies: [], ...extra };
    room.current.skills.push(item);
    return item;
  }
  async function click({ disabled = false } = {}) {
    const button = { disabled, dataset: { action: 'acknowledge-judge-work' }, hasAttribute: () => false,
      matches: () => false };
    await listeners.click({ target: { closest: () => button } });
  }
  return { scope, room, classes, sounds, actions, toasts, rendered, storage, work, keys, skill, click };
}

test('pending judge work has its own acknowledge action and audible visual alert', () => {
  const f = fixture(); f.skill();
  const html = f.scope.collaborationAlertMarkup();
  assert.match(html, /judge-work-alert/);
  assert.match(html, /裁判有待处理事项 · 1 项/);
  assert.match(html, /href="#skill-request-skill-1"/);
  assert.match(html, /judge-work-primary[^>]*href="#skill-request-skill-1">前往处理/);
  assert.ok(html.indexOf('>已知晓</button>') < html.indexOf('>前往处理</a>'), 'processing action is rightmost');
  assert.match(html, /data-action="acknowledge-judge-work"[^>]*>已知晓<\/button>/);
  assert.doesNotMatch(html, /data-action="acknowledge-judge-work"[^>]*disabled/);
  f.scope.syncCollaborationAlert();
  assert.equal(f.classes.get('needs-collaboration'), true);
  assert.equal(f.classes.get('needs-judge-action'), true);
  assert.equal(f.sounds.at(-1), true);
});

test('real button click quiets sound and blinking while retaining pending work and review entry', async () => {
  const f = fixture(); const skill = f.skill();
  f.scope.syncCollaborationAlert();
  await f.click();
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.classes.get('needs-collaboration'), false);
  assert.equal(f.classes.get('needs-judge-action'), false);
  assert.equal(f.sounds.at(-1), false);
  assert.deepEqual(f.actions, [], 'local acknowledgement must not approve or mutate server data');
  assert.equal(skill.status, 'pending');
  assert.equal(f.work().total, 1);
  const html = f.scope.collaborationAlertMarkup();
  assert.match(html, /裁判有待处理事项 · 1 项/);
  assert.match(html, /href="#skill-request-skill-1"/);
  assert.match(html, /data-action="acknowledge-judge-work"[^>]*disabled/);
  assert.match(html, /提醒已停止/);
  assert.ok(f.rendered.length > 0);
  assert.deepEqual(JSON.parse(f.storage.get(storageKey)), f.keys());
});

test('acknowledgement persists across a page refresh for the same room, round and judge', async () => {
  const first = fixture(); first.skill(); await first.click();
  const reloaded = fixture({ storage: first.storage }); reloaded.skill();
  reloaded.scope.syncCollaborationAlert();
  assert.equal(reloaded.scope.judgeWorkKnown(reloaded.work()), true);
  assert.equal(reloaded.sounds.at(-1), false);
  assert.equal(reloaded.classes.get('needs-judge-action'), false);
  assert.match(reloaded.scope.collaborationAlertMarkup(), /提醒已停止/);
});

for (const [label, options] of [['room', { roomId: 'another-room' }], ['round', { roundNumber: 3 }], ['judge', { name: '另一裁判#1234' }]]) {
  test(`quiet reminders are isolated by ${label}`, async () => {
    const first = fixture(); first.skill(); await first.click();
    const next = fixture({ storage: first.storage, ...options }); next.skill();
    next.scope.syncCollaborationAlert();
    assert.equal(next.scope.judgeWorkKnown(next.work()), false);
    assert.equal(next.sounds.at(-1), true);
    assert.equal(next.classes.get('needs-judge-action'), true);
  });
}

test('an unrelated room revision does not restart a quiet reminder', async () => {
  const f = fixture(); f.skill(); await f.click();
  const before = f.keys();
  f.room.revision += 7;
  f.room.players[5].online = false;
  f.scope.syncCollaborationAlert();
  assert.deepEqual(f.keys(), before);
  assert.equal(f.sounds.at(-1), false);
});

test('a new work item restarts reminders until the whole current set is acknowledged', async () => {
  const f = fixture(); f.skill(); await f.click();
  f.skill(); f.scope.syncCollaborationAlert();
  assert.equal(f.scope.judgeWorkKnown(f.work()), false);
  assert.equal(f.sounds.at(-1), true);
  assert.match(f.scope.collaborationAlertMarkup(), /裁判有待处理事项 · 2 项/);
  await f.click();
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
});

test('removing some or all acknowledged work never restarts the reminders', async () => {
  const f = fixture(); f.skill(); f.skill(); await f.click();
  f.room.current.skills.pop(); f.scope.syncCollaborationAlert();
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  f.room.current.skills.length = 0; f.scope.syncCollaborationAlert();
  assert.equal(f.work(), null);
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.scope.collaborationAlertMarkup(), '');
});

for (const [label, change] of [
  ['evidence revision', item => { item.evidenceRevision += 1; }],
  ['current-evidence reply', item => { item.replies.push({ id: 'reply-new', evidenceRevision: 0, createdAt: '2026-10-12T12:01:00Z' }); }],
  ['latest judge update', item => { item.judgeUpdates = [{ id: 'revision-new', createdAt: '2026-10-12T12:01:00Z' }]; }],
  ['resubmission timestamp', item => { item.createdAt = '2026-10-12T12:02:00Z'; }],
]) {
  test(`new ${label} makes an existing work item audible again`, async () => {
    const f = fixture(); const item = f.skill(); await f.click();
    change(item); f.scope.syncCollaborationAlert();
    assert.equal(f.scope.judgeWorkKnown(f.work()), false);
    assert.equal(f.sounds.at(-1), true);
    await f.click();
    assert.equal(f.sounds.at(-1), false);
  });
}

test('a reply from an obsolete evidence revision does not restart the reminder', async () => {
  const f = fixture(); const item = f.skill({ evidenceRevision: 2 }); await f.click();
  item.replies.push({ id: 'stale-reply', evidenceRevision: 1, createdAt: '2026-10-12T12:01:00Z' });
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
});

test('the newest relevant reply is included rather than an older reply', async () => {
  const f = fixture(); const item = f.skill({ replies: [{ id: 'first', evidenceRevision: 0 }] }); await f.click();
  item.replies.push({ id: 'latest', evidenceRevision: 0 });
  assert.equal(f.scope.judgeWorkKnown(f.work()), false);
  assert.ok(f.keys()[0].includes('latest'));
});

test('renewed notification and everyone receiving a two-step notice both restore attention', async () => {
  const f = fixture(); const item = f.skill({ status: 'approved', collaboration: { mode: 'two_step', playerIds: ['player-2', 'player-3'],
    acknowledgedPlayerIds: [], completedPlayerIds: [], notifiedAt: '2026-10-12T12:00:00Z' } });
  await f.click();
  item.collaboration.acknowledgedPlayerIds.push('player-2'); f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), false, 'partial receipts do not generate repeated reminders');
  item.collaboration.acknowledgedPlayerIds.push('player-3'); f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true, 'all receipts make execution confirmation newly actionable');
  await f.click();
  item.collaboration.notifiedAt = '2026-10-12T12:03:00Z';
  item.collaboration.acknowledgedPlayerIds = []; f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true);
});

test('changing a pending skill to waiting execution creates a new category of work', async () => {
  const f = fixture(); const item = f.skill(); await f.click();
  item.status = 'approved';
  item.collaboration = { mode: 'two_step', playerIds: ['player-2'], completedPlayerIds: [], acknowledgedPlayerIds: [], notifiedAt: '2026-10-12T12:01:00Z' };
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true);
  assert.ok(f.keys()[0].includes('collaboration'));
});

test('work types with identical item IDs remain separate acknowledgements', () => {
  const f = fixture(); f.skill({ id: 'same-id' });
  f.room.current.combatReports.push({ id: 'same-id', status: 'pending', createdAt: '2026-10-12T12:00:00Z' });
  f.room.current.battleReports.push({ id: 'same-id', status: 'pending', createdAt: '2026-10-12T12:00:00Z' });
  f.room.current.damageReports.push({ id: 'armor-id', skillRequestId: 'armor-skill', status: 'pending', createdAt: '2026-10-12T12:00:00Z' });
  f.room.current.postgamePreparation.combatChecks.push({ skillRequestId: 'same-id', required: true, status: 'pending' });
  assert.equal(f.work().total, 5);
  assert.equal(new Set(f.keys()).size, 5);
});

for (const [label, setup] of [
  ['toxin target', f => { f.room.current.combatEvents.push({ gameRound: 8 }); f.skill({ status: 'approved', executionStatus: 'awaiting_target', payload: { gameRound: 6 } }); }],
  ['God binding', f => { f.room.roundNumber = 1; f.room.current.god = { borrowedRoleId: 15, boundPlayerId: null }; f.room.current.combatEvents.push({ gameRound: 8 }); }],
  ['missing elimination time', f => { f.room.current.rankings = f.room.players.map(player => player.id); f.room.current.timingMissingPlayerIds = ['player-8']; }],
  ['ready to finish', f => { f.room.current.rankings = f.room.players.map(player => player.id); }],
]) {
  test(`${label} work can be quieted without removing its action`, async () => {
    const f = fixture(); setup(f);
    const before = f.scope.collaborationAlertMarkup();
    assert.match(before, /judge-work-alert/);
    assert.equal(f.keys().length, 1);
    await f.click();
    assert.equal(f.sounds.at(-1), false);
    assert.equal(f.scope.judgeWorkKnown(f.work()), true);
    const after = f.scope.collaborationAlertMarkup();
    assert.match(after, /judge-work-alert/);
    assert.match(after, /提醒已停止/);
    assert.match(after, label === 'toxin target' ? /data-action="confirm-viper-target"/ : label === 'God binding' ? /href="#god-bind-form"/ : label === 'missing elimination time' ? /href="#rank-8"/ : /data-action="finish_game"/);
  });
}

test('trusted capture binding waits for the server without creating manual referee work', () => {
  const f = fixture({ roundNumber: 1 });
  f.room.current.god = { borrowedRoleId: 12, boundPlayerId: null };
  f.room.formalCompanion = { enabled: true, acceptedSources: 1, gameClock: { gameRound: 8 } };
  assert.equal(f.work(), null);
  assert.deepEqual(f.keys(), []);
  assert.doesNotMatch(f.scope.collaborationAlertMarkup(), /god-bind-form|共生者待绑定/);
  f.room.formalCompanion.acceptedSources = 0;
  assert.equal(f.work().binding, true, 'absent evidence retains the ordinary fallback reminder');
  f.room.formalCompanion.acceptedSources = 1;
  f.room.formalCompanion.simulated = true;
  assert.equal(f.work().binding, true, 'isolated teaching data cannot masquerade as trusted capture');
});

test('re-ranking the finish result is a fresh confirmation task', async () => {
  const f = fixture(); f.room.current.rankings = f.room.players.map(player => player.id); await f.click();
  [f.room.current.rankings[0], f.room.current.rankings[1]] = [f.room.current.rankings[1], f.room.current.rankings[0]];
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true);
});

test('a later due hit in the same toxin declaration restarts reminders while an unrelated round does not', async () => {
  const f = fixture();
  f.skill({ status: 'approved', executionStatus: 'awaiting_target', payload: { hits: [{ gameRound: 4 }, { gameRound: 8 }] } });
  f.room.current.combatEvents.push({ gameRound: 4 });
  await f.click();
  assert.equal(f.sounds.at(-1), false);
  f.room.current.combatEvents.push({ gameRound: 6 });
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), false, 'round 6 creates no new due poison target');
  f.room.current.combatEvents.push({ gameRound: 8 });
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), true, 'the round 8 hit is newly actionable');
  await f.click();
  assert.equal(f.sounds.at(-1), false);
  f.room.current.combatEvents.push({ gameRound: 9 });
  f.scope.syncCollaborationAlert();
  assert.equal(f.sounds.at(-1), false, 'a further irrelevant round stays silent');
});

test('resolving an acknowledged toxin hit does not restart reminders for the remaining acknowledged hit', async () => {
  const f = fixture();
  const item = f.skill({ status: 'approved', executionStatus: 'awaiting_target', payload: { hits: [{ gameRound: 4 }, { gameRound: 8 }] } });
  f.room.current.combatEvents.push({ gameRound: 8 });
  assert.equal(f.keys().length, 2, 'each due toxin hit has an independent reminder key');
  await f.click();
  const acknowledged = new Set(f.keys());
  item.payload.hits[0].targetId = 'player-2';
  f.scope.syncCollaborationAlert();
  assert.equal(f.keys().length, 1);
  assert.ok(f.keys().every(key => acknowledged.has(key)), 'removing one due hit keeps the remaining key unchanged');
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  assert.equal(f.classes.get('needs-judge-action'), false);
  assert.match(f.scope.collaborationAlertMarkup(), /提醒已停止/);
});

test('God toxin targets ignore hits before effect activation and newly due active hits restore attention', async () => {
  const f = fixture({ roundNumber: 1 });
  f.room.current.god = { borrowedRoleId: 16, boundPlayerId: 'player-1' };
  const item = f.skill({ actorType: 'god', status: 'approved', executionStatus: 'awaiting_target', effectStartRound: 9,
    payload: { hits: [{ gameRound: 4 }, { gameRound: 9 }, { gameRound: 12 }] } });
  f.room.current.combatEvents.push({ gameRound: 8 });
  assert.equal(f.work(), null);
  assert.deepEqual(f.keys(), [], 'pre-activation target is never treated as actionable God work');
  f.room.current.combatEvents.push({ gameRound: 9 });
  assert.equal(f.keys().length, 1, 'only the round 9 active target contributes a key');
  await f.click();
  const before = f.keys();
  item.payload.hits[0].targetId = 'player-2';
  f.scope.syncCollaborationAlert();
  assert.deepEqual(f.keys(), before, 'editing an inactive hit does not change the current reminder');
  assert.equal(f.sounds.at(-1), false);
  f.room.current.combatEvents.push({ gameRound: 12 });
  f.scope.syncCollaborationAlert();
  assert.equal(f.keys().length, 2);
  assert.equal(f.scope.judgeWorkKnown(f.work()), false);
  assert.equal(f.sounds.at(-1), true, 'the newly due round 12 active target restores attention');
});

test('no work, absent room, non-judge and automatic observer do not acknowledge anything', async () => {
  for (const scenario of ['empty', 'absent', 'player', 'observer']) {
    const f = fixture({ judge: scenario !== 'player' });
    if (scenario !== 'empty') f.skill();
    if (scenario === 'absent') f.scope.room = null;
    if (scenario === 'observer') f.room.demo = { mode: 'auto', observer: true };
    f.scope.acknowledgeJudgeWork();
    assert.equal(f.storage.has(storageKey), false, scenario);
    assert.deepEqual(f.actions, [], scenario);
    assert.deepEqual(f.rendered, [], scenario);
    assert.deepEqual(f.toasts, [], scenario);
    f.scope.syncCollaborationAlert();
    assert.equal(f.sounds.at(-1), false, scenario);
  }
});

test('player collaboration remains audible regardless of judge acknowledgement storage', async () => {
  const first = fixture(); first.skill(); await first.click();
  const f = fixture({ judge: false, storage: first.storage });
  const notice = { id: 'player-notice', collaboration: { mode: 'acknowledgement', playerIds: ['player-1'] } };
  f.scope.activeCollaborationRequests = () => [notice];
  f.scope.collaborationSoundRequests = () => [notice];
  f.scope.collaborationAcknowledgementRequests = () => [notice];
  f.scope.syncCollaborationAlert();
  assert.equal(f.classes.get('needs-collaboration'), true);
  assert.equal(f.classes.get('needs-judge-action'), false);
  assert.equal(f.sounds.at(-1), true);
  const html = f.scope.collaborationAlertMarkup();
  assert.match(html, /魅惑提醒/);
  assert.match(html, /data-action="acknowledge-collaboration"/);
  assert.doesNotMatch(html, /data-action="acknowledge-judge-work"/);
});

test('corrupt session storage and storage quota failures do not prevent acknowledging work', async () => {
  const f = fixture({ storage: new Map([[storageKey, '{broken']]) }); f.skill();
  f.scope.sessionStorage.setItem = () => { throw new Error('storage unavailable'); };
  await f.click();
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  assert.deepEqual(f.actions, []);
});

test('local acknowledgement history is bounded while current keys are retained', async () => {
  const storage = new Map([[storageKey, JSON.stringify(Array.from({ length: 600 }, (_, index) => `old-${index}`))]]);
  const f = fixture({ storage }); f.skill(); await f.click();
  const retained = JSON.parse(storage.get(storageKey));
  assert.equal(retained.length, 512);
  assert.ok(f.keys().every(key => retained.includes(key)));
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
});

test('acknowledging an unusually large current work set still quiets every current item', async () => {
  const f = fixture();
  for (let index = 0; index < 530; index += 1) f.skill();
  await f.click();
  assert.equal(f.work().total, 530);
  assert.equal(f.scope.judgeWorkKnown(f.work()), true);
  assert.equal(f.sounds.at(-1), false);
  const retained = JSON.parse(f.storage.get(storageKey));
  assert.equal(retained.length, 530);
  assert.ok(f.keys().every(key => retained.includes(key)));
});

test('disabled acknowledge action is ignored by the real click listener', async () => {
  const f = fixture(); f.skill();
  await f.click({ disabled: true });
  assert.equal(f.storage.has(storageKey), false);
  assert.deepEqual(f.rendered, []);
});

test('a fox reminds only the judge, from the round before its effect round', () => {
  const f = fixture();
  f.skill({ id: 'fox', roleId: 10, status: 'approved', payload: { gameRound: 2, effectiveRound: 3 } });
  f.room.current.notices = [{ requestId: 'fox', roleId: 10, effectRound: 3, awaitingTarget: true }];
  f.room.formalCompanion = { enabled: true, acceptedSources: 1, gameClock: { gameRound: 1 } };
  assert.equal(f.work(), null, 'two rounds ahead is too early');
  f.room.formalCompanion.gameClock.gameRound = 2;
  assert.equal(f.work().foxes.length, 1);
  const html = f.scope.collaborationAlertMarkup();
  assert.match(html, /狐狸魅惑第 3 回合生效，确认实际对位后只通知该选手/);
  assert.match(html, /href="#skill-request-fox"/);
  f.room.current.notices = [];
  assert.equal(f.work(), null, 'a bound opponent is notified by the engine, not the judge banner');
});
