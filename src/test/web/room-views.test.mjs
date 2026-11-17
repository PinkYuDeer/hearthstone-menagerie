import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario } from '#test/server/support/room.mjs';
import { openPage } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// Page views (key-behaviours “页面” W12). One room built through real commands: game two
// pregame, A holds flamingo with secret target D, God (borrowing peacock) is bound to A.
// A second judge joins and receives the God seat with transfer_god, then declares
// peacock. Each viewer gets the server's projection and the real God panel and skill
// center are rendered from it.
const s = sourceScenario('flamingo', 'native');
const godJudge = s.engine.createSession({ name: 'GodJudge#1001', role: 'judge' });
s.act('join_judge', {}, godJudge);
s.act('transfer_god', { judgeName: godJudge.name });
s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
s.engine.action(s.room.id, godJudge.token, { type: 'request_god_skill', revision: s.privateRoom().meta.revision,
  payload: { gameRounds: [10, 12, 14], tribes: ['野兽'] } });
const flamingoUse = s.room.current.skills.find(use => use.actorType !== 'god');
const godUse = s.room.current.skills.find(use => use.actorType === 'god');
const targetName = s.room.players[3].name;

function render(who) {
  const p = openPage(s, who);
  const app = p.mount(actions.godPanelMarkup() + actions.skillCenterMarkup());
  const has = selector => app.querySelector(selector) !== null;
  return { p, app, has, text: app.textContent, room: p.ui.room,
    editFor: use => has(`[data-edit-skill][data-request="${use.id}"]`) };
}

test('W12 main judge after transfer_god: sees the secret target and the borrowed animal; God-only controls are absent', () => {
  const v = render('judge');
  assert.equal(v.room.god.name, godJudge.name);
  assert.ok(v.text.includes(targetName), 'flamingo target visible to the judge');
  assert.equal(v.room.current.god.borrowedAnimalKey, s.room.current.god.borrowedAnimalKey);
  assert.equal(v.has('[data-action="open-god-skill"]'), false);
  assert.equal(v.editFor(godUse), false);
  assert.equal(v.has(`[data-action="withdraw-skill"][data-request="${godUse.id}"]`), false);
  assert.equal(v.editFor(flamingoUse), true);
});

test('W12 God judge (transfer_god): the God declaration, its edit and its withdrawal appear only here', () => {
  const v = render(godJudge);
  assert.ok(v.has('[data-action="open-god-skill"]'));
  assert.equal(v.editFor(godUse), true);
  assert.ok(v.has(`[data-action="withdraw-skill"][data-request="${godUse.id}"]`));
  assert.ok(v.text.includes(targetName));
});

test('W12 bound player A: own flamingo and its target; God’s borrowed animal and declaration are not shown before settlement', () => {
  const v = render(0);
  assert.equal(actions.myPlayer().id, s.id(0));
  assert.ok(v.text.includes(targetName), 'own target visible');
  assert.ok(v.has('[data-action="open-skill"]'));
  assert.ok(v.has(`[data-action="withdraw-skill"][data-request="${flamingoUse.id}"]`));
  // Recorded as the server projects it today: the bound player is not told the borrowed animal.
  assert.equal(v.room.current.god.borrowedAnimalKey, undefined);
  assert.equal(v.room.current.skills.find(use => use.id === godUse.id).payload, undefined);
  assert.equal(v.has('[data-action="open-god-skill"]'), false);
  assert.equal(v.has('[data-edit-skill]'), false);
});

test('W12 other player C: no secret target, no borrowed animal, only the own declare button', () => {
  const v = render(2);
  assert.equal(v.text.includes(targetName), false);
  assert.equal(v.room.current.skills.find(use => use.id === flamingoUse.id).payload, undefined);
  assert.equal(v.room.current.god.borrowedAnimalKey, undefined);
  assert.deepEqual(v.app.querySelectorAll('button').map(button => button.dataset.action), ['open-skill']);
});

test('W12 observer: no controls, no secret target, no borrowed animal', () => {
  const v = render('observer');
  assert.equal(v.app.querySelectorAll('button, form').length, 0);
  assert.equal(v.text.includes(targetName), false);
  assert.equal(v.room.current.god.borrowedAnimalKey, undefined);
  assert.ok(v.room.current.skills.every(use => use.payload === undefined));
});
