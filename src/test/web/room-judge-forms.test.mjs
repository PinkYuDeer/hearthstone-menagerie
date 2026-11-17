import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, confirmOpenNotices } from '#test/server/support/room.mjs';
import { openPage, fill, document } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// Judge declaration forms (key-behaviours “页面” W02–W03). Rooms come from the server
// fixtures through real commands; the page shows the judge's projection.

async function openEdit(p) {
  const edit = p.mount(actions.skillCenterMarkup()).querySelector('[data-edit-skill]');
  await document.dispatch('click', edit);
  return p.dialog().querySelector('#judge-skill-edit-form');
}

test('W02 judge edits an accepted mouse declaration → revise_skill with the opened revision, accepted by the server', async () => {
  const s = sourceScenario('mouse', 'native');
  s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
  const p = openPage(s, 'judge');
  const form = await openEdit(p);
  fill(form, { targetId: s.id(4) });
  await p.submit(form);
  const use = p.ui.room.current.skills.find(skill => skill.id === form.dataset.request);
  assert.deepEqual(p.calls, [['revise_skill', { requestId: use.id, payload: { targetId: s.id(4) }, version: 0 }]]);
  assert.equal(use.payload.targetId, s.id(4));
  assert.equal(use.revision, 1);
});

test('W02 judge edit opened before another change → the stale revision is refused, the newer target is kept', async () => {
  const s = sourceScenario('mouse', 'native');
  s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
  const p = openPage(s, 'judge');
  const form = await openEdit(p);
  const use = s.room.current.skills.at(-1);
  s.act('revise_skill', { requestId: use.id, payload: { targetId: s.id(5) }, version: 0 });
  p.refresh();
  fill(form, { targetId: s.id(4) });
  await assert.rejects(p.submit(form), { status: 409 });
  assert.equal(s.skill(use.id).payload.targetId, s.id(5));
});

test('W03 God declaration by the current God (transfer_god to a second judge) → request_god_skill for the borrowed peacock', async () => {
  const s = sourceScenario('mouse', 'native');
  const godJudge = s.engine.createSession({ name: 'GodJudge#1001', role: 'judge' });
  s.act('join_judge', {}, godJudge);
  s.act('transfer_god', { judgeName: godJudge.name });
  const p = openPage(s, godJudge);
  const open = p.mount(actions.godPanelMarkup()).querySelector('[data-action="open-god-skill"]');
  await document.dispatch('click', open);
  const form = p.dialog().querySelector('#skill-form');
  assert.equal(form.dataset.actorType, 'god');
  fill(form, { peacockRound0: 10, peacockRound1: 12, peacockRound2: 14, peacockTribe0: '野兽', peacockTribe1: '龙' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['request_god_skill', { payload: { gameRounds: [10, 12, 14], tribes: ['野兽', '龙'] } }]]);
  assert.ok(p.ui.room.current.skills.some(use => use.actorType === 'god' && use.status === 'approved'));
});

async function openRevoke(p, use) {
  const button = p.mount(actions.skillCenterMarkup()).querySelector(`[data-action="revoke-skill"][data-request="${use.id}"]`);
  assert.ok(button, 'revoke button on the judge card');
  await document.dispatch('click', button);
  return p.dialog().querySelector('#revoke-skill-form');
}

test('W13 judge revokes an accepted declaration from its card → resolve_skill approved:false with the required reason', async () => {
  const s = sourceScenario('mouse', 'native');
  s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
  const use = s.room.current.skills.at(-1);
  // Players see no revoke on their own card.
  assert.equal(openPage(s, 0).mount(actions.skillCenterMarkup()).querySelector('[data-action="revoke-skill"]'), null);
  const p = openPage(s, 'judge');
  const form = await openRevoke(p, use);
  await p.submit(form);
  assert.deepEqual(p.calls, [], 'no reason, nothing sent');
  fill(form, { note: '目标不符合规则，已与选手核对' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['resolve_skill', { requestId: use.id, approved: false, note: '目标不符合规则，已与选手核对' }]]);
  assert.equal(s.skill(use.id).status, 'rejected');
  assert.equal(s.skill(use.id).withdrawalReason, 'declaration_invalidated');
});

test('W13 revoking a copy also withdraws the copied use (server) — the page sends one resolve_skill', async () => {
  const s = sourceScenario('mouse', 'copy');
  s.act('request_skill', { payload: { targetId: s.id(1), mode: 'copy' } }, s.players[0]);
  const copy = s.room.current.skills.at(-1);
  s.act('request_skill', { payload: { targetId: s.id(3), mode: 'use', copiedAnimalKey: copy.payload.copiedAnimalKey ?? s.room.current.picks[s.id(1)] } }, s.players[0]);
  const use = s.room.current.skills.at(-1);
  const p = openPage(s, 'judge');
  const form = await openRevoke(p, copy);
  fill(form, { note: '复制对象登记错误' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['resolve_skill', { requestId: copy.id, approved: false, note: '复制对象登记错误' }]]);
  assert.equal(s.skill(copy.id).status, 'rejected');
  assert.equal(s.skill(use.id).status, 'rejected');
});

test('W13 a God declaration is revoked only by the current God (transfer_god)', async () => {
  const s = sourceScenario('mouse', 'native');
  const godJudge = s.engine.createSession({ name: 'GodJudge#1001', role: 'judge' });
  s.act('join_judge', {}, godJudge);
  s.act('transfer_god', { judgeName: godJudge.name });
  s.engine.action(s.room.id, godJudge.token, { type: 'request_god_skill', revision: s.privateRoom().meta.revision,
    payload: { gameRounds: [10, 12, 14], tribes: ['野兽'] } });
  const godUse = s.room.current.skills.find(use => use.actorType === 'god');
  const selector = `[data-action="revoke-skill"][data-request="${godUse.id}"]`;
  assert.equal(openPage(s, 'judge').mount(actions.skillCenterMarkup()).querySelector(selector), null);
  const p = openPage(s, godJudge);
  const form = await openRevoke(p, godUse);
  fill(form, { note: '回合登记错误' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['resolve_skill', { requestId: godUse.id, approved: false, note: '回合登记错误' }]]);
  assert.equal(s.skill(godUse.id).status, 'rejected');
});

test('W14 viper target: the judge confirms who held the declared rank → confirm_viper_target with the target only', async () => {
  const s = sourceScenario('viper', 'native');
  s.act('request_skill', { payload: { gameRound: 3, targetRank: 2 } }, s.players[0]);
  confirmOpenNotices(s); s.start();
  const use = s.room.current.skills.at(-1);
  const p = openPage(s, 'judge');
  actions.openViperTargetDialog(use.id);
  const form = p.dialog().querySelector('#viper-target-form');
  fill(form, { targetId: s.id(4), checked: true });
  await p.submit(form);
  assert.deepEqual(p.calls, [['confirm_viper_target', { requestId: use.id, payload: { targetId: s.id(4) } }]]);
  assert.equal(s.skill(use.id).payload.targetId, s.id(4));
  assert.deepEqual([s.skill(use.id).payload.gameRound, s.skill(use.id).payload.targetRank], [3, 2]);
});
