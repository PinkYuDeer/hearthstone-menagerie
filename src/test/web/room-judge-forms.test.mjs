import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario } from '#test/server/support/room.mjs';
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
