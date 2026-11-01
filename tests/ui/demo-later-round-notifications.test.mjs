import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} must exist in the match UI`);
  const tail = source.slice(start), next = tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
const definitions = [
  'lionSurvivorTargetMarkup',
  'notifySkills', 'notifyWorkflowEvents', 'activeCollaborationRequests',
  'collaborationSoundRequests', 'collaborationAcknowledgementRequests', 'collaborationAcknowledgeMarkup',
  'skillReceiptSourceMarkup', 'collaborationAlertMarkup', 'pregameAttention', 'postgameAttention',
  'pregameAttentionMarkup', 'postgameAttentionMarkup', 'syncCollaborationAlert',
  'skillCollaborationMarkup', 'skillRequestMarkup',
].map(definition).join('\n');

function fixture({ roundNumber = 2, demo = { mode: 'player' } } = {}) {
  const messages = [], sounds = [], classes = new Map();
  const own = { id: 'own', playerId: 'me', roleId: 4, status: 'approved', visibility: 'full',
    payload: { targetId: 'other' }, acknowledgedAt: '2026-10-11T12:00:00Z' };
  const notice = { id: 'notice', playerId: 'other', roleId: 9, status: 'approved', visibility: 'collaboration',
    payload: { effectiveRound: 6 }, collaboration: { mode: 'two_step', playerIds: ['me'], acknowledgedPlayerIds: [],
      completedPlayerIds: [], notifiedAt: '2026-10-11T12:00:00Z', prompt: '全场必须升级酒馆' } };
  const room = { id: 'demo-notifications', roundNumber, phase: 'pregame', ...(demo ? { demo } : {}),
    players: [{ id: 'me', name: '小鹿#1234' }, { id: 'other', name: '兔子#2345' }],
    current: { skills: [own, notice], picks: { me: 4, other: 9 }, rankings: [], notices: [{ id: 'game', sourceId: 'me', summary: '技能生效' }],
      battleReports: [], combatReports: [] } };
  const role = id => ({ id: Number(id), name: Number(id) === 9 ? '兔子' : '小鹿', skill: '技能', brief: '角色技能' });
  const scope = createContext({
    room, seenSkills: new Map(), isJudge: () => false, myPlayer: () => room.players[0],
    isGodSkill: request => request.actorType === 'god', skillActorName: request => request.playerId === 'me' ? '小鹿#1234' : '兔子#2345',
    roleById: role, playerName: id => room.players.find(player => player.id === id)?.name || id,
    escapeHTML: value => String(value ?? ''), toast: message => messages.push(message),
    collaborationMissing: request => request.collaboration?.completedAt ? [] : request.collaboration?.playerIds || [],
    collaborationAcknowledgementMissing: request => request.collaboration?.completedAt ? [] : request.collaboration?.playerIds || [],
    collaborationKnown: () => false, evidenceMissing: () => [], judgePendingWork: () => null,
    lineupSkillState: () => ({ label: '等待发动', effective: role(4) }),
    postgamePreparationState: () => ({ participants: [{ id: 'me', kind: 'player', required: true, status: 'waiting' }] }),
    skillReviewStatus: () => '', skillRequestComplete: () => true, skillChoiceMarkup: () => '<p>技能申报记录</p>',
    requestSummary: () => '技能选择', repliesMarkup: () => '', skillWithdrawalMarkup: () => '',
    collaborationSound: { update: active => sounds.push(active) }, refreshCollaborationSoundControls() {},
    app: { classList: { toggle: (name, active) => classes.set(name, active) } },
  });
  runInContext(definitions, scope);
  const before = { ...room, current: { ...room.current, skills: [{ ...own, status: 'pending', acknowledgedAt: null }], notices: [] } };
  return { scope, room, own, notice, before, messages, sounds, classes };
}

for (const roundNumber of [2, 3]) test(`round ${roundNumber} player tutorials suppress skill notices and all collaboration prompts`, () => {
  const f = fixture({ roundNumber });
  f.scope.notifySkills(f.before, f.room);
  f.scope.notifyWorkflowEvents(f.before, f.room);
  assert.deepEqual(f.messages, []);
  for (const phase of ['pregame', 'playing', 'postgame']) {
    f.room.phase = phase;
    assert.equal(f.scope.activeCollaborationRequests().length, 0);
    assert.equal(f.scope.collaborationSoundRequests().length, 0);
    assert.equal(f.scope.collaborationAcknowledgementRequests().length, 0);
    assert.equal(f.scope.collaborationAlertMarkup(), '');
    assert.equal(f.scope.collaborationAcknowledgeMarkup(f.notice), '');
    assert.equal(f.scope.skillCollaborationMarkup(f.notice), '');
    assert.equal(f.scope.skillRequestMarkup(f.notice), '');
    assert.equal(f.scope.pregameAttention(), null);
    assert.equal(f.scope.postgameAttention(), null);
    f.scope.syncCollaborationAlert();
    for (const name of ['needs-collaboration', 'needs-pregame-action', 'needs-pregame-confirmation', 'needs-postgame-action']) {
      assert.equal(f.classes.get(name), false, `${phase}: ${name}`);
    }
    assert.equal(f.sounds.at(-1), false);
  }
  const record = f.scope.skillRequestMarkup({ ...f.notice, playerId: 'me', visibility: 'full' });
  assert.match(record, /技能申报记录/);
  assert.doesNotMatch(record, /确认收到|声音提醒|data-action="(?:acknowledge-collaboration|reply-skill|complete-skill-collaboration)"/);
});

for (const options of [{ roundNumber: 1, demo: { mode: 'player' } }, { roundNumber: 2, demo: null }]) {
  test(`${options.demo ? 'opening player tutorial' : 'ordinary match'} retains skill feedback, collaboration notices and sound`, () => {
    const f = fixture(options);
    f.scope.notifySkills(f.before, f.room);
    f.scope.notifyWorkflowEvents(f.before, f.room);
    assert.ok(f.messages.some(message => message.includes('你的技能已由裁判确认')));
    assert.ok(f.messages.some(message => message.includes('裁判通知你配合技能')));
    assert.equal(f.scope.activeCollaborationRequests().length, 1);
    assert.equal(f.scope.collaborationSoundRequests().length, 1);
    assert.match(f.scope.collaborationAlertMarkup(), /技能通知 · 请确认收到/);
    assert.match(f.scope.skillRequestMarkup(f.notice), /data-action="acknowledge-collaboration"/);
    assert.equal(f.scope.pregameAttention()?.status, 'waiting');
    f.scope.syncCollaborationAlert();
    assert.equal(f.classes.get('needs-collaboration'), true);
    assert.equal(f.sounds.at(-1), true);
    f.room.phase = 'postgame';
    assert.equal(f.scope.postgameAttention()?.id, 'me');
  });
}
