import test from 'node:test';
import assert from 'node:assert/strict';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { legacyRoleIdForAnimal } from '../../dist/js/tournament/animal-identity.js';

const EEL = legacyRoleIdForAnimal('electric-eel', '1107');
const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `选手${i + 1}`, seat: i + 1 }));

function setRoom(t, room) {
  const previous = { room: ui.room, session: ui.session };
  t.after(() => Object.assign(ui, previous));
  composeTournament();
  ui.room = { phase: 'playing', roundNumber: 2, workflowVersion: 2, players, ...room,
    current: { rulesVersion: '1107', picks: { p1: EEL }, skills: [], notices: [], rankings: [], ...room.current } };
  ui.session = { name: '选手1' };
}

test('the paralysis form chooses another, unprotected player and the next-round effect', t => {
  setRoom(t, { current: { picks: { p1: EEL, p3: 11 }, skillTargetImmunity: [{ playerId: 'p3', fromRound: 1 }] } });
  assert.equal(EEL, 33);
  const markup = actions.skillFields(EEL, { effectiveRound: 6 }, false, 'p1');
  assert.match(markup, /麻痹哪名玩家？/);
  assert.match(markup, /data-skill-target-role="33" data-target-exclude="p1"/);
  assert.doesNotMatch(markup, /value="p1"/, 'the eel cannot paralyse itself');
  assert.doesNotMatch(markup, /value="p3"/, 'bear-protected players are not offered');
  assert.match(markup, /value="p2"/);
  assert.match(markup, /name="effectiveRound" type="number" min="2" max="99" value="6"/);
  assert.match(markup, /每局 3 次、每回合 1 次，不能连续两回合麻痹同一人/);
  assert.equal(actions.skillTargetEffectRound(EEL, { gameRound: 4 }), 5);
  ui.room.roundNumber = 1;
  assert.match(actions.skillFields(EEL, {}, false, 'p1', true), /min="9"[^>]*value="9"[\s\S]*第 9 回合起可用/);
});

test('three uses, a judge execution workflow and a visible interruption state', t => {
  setRoom(t, {});
  const eel = { id: 'eel', playerId: 'p1', roleId: EEL, kind: 'use', status: 'approved', payload: { targetId: 'p2', gameRound: 4, effectiveRound: 5 } };
  assert.deepEqual(actions.skillUsage([eel], EEL), { limit: 3, approved: 1, remaining: 2, exhausted: false });
  assert.equal(actions.executionSkillRequest({ ...eel, status: 'pending' }), true);
  const cat = { id: 'cat', playerId: 'p2', roleId: 8, kind: 'use', status: 'approved', payload: { gameRound: 4, effectiveRound: 5 },
    eelInterruption: { requestId: 'eel', targetId: 'p2', effectRound: 5, summary: '选手2 第 5 回合被电鳗麻痹：本项已申报、尚未生效的小猫技能被打断取消，次数不返还。' } };
  ui.room.current.skills = [eel, cat];
  assert.match(actions.skillReviewStatus(cat), /被电鳗麻痹打断 · 次数不返还/);
  assert.match(actions.skillChoiceMarkup(cat), /麻痹打断[\s\S]*被打断取消，次数不返还/);
  assert.match(actions.skillReviewStatus({ ...cat, status: 'rejected' }), /已退回/);
});
