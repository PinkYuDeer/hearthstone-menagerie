import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceScenario, rank, confirmOpenNotices } from '#test/server/support/room.mjs';
import { animalKeys } from '#test/server/support/animals.mjs';
import { openPage, fill, document } from '#test/web/support/page.mjs';
import { actions } from '#web/js/tournament/runtime.js';

// W01 (key-behaviours “页面”; W04 goshawk armor at the end): the player's own declaration form, per animal. The room
// comes from the server fixtures (game two, seat A holds `key`); the page shows A's
// projection, the real declare button opens the real dialog, legal values are filled
// and the submitted action is compared with the payload the server accepts (the
// harness forwards it to the room, so a refused payload fails the test).
const inGame = new Set(['lion', 'cat', 'rabbit', 'fox']);
const afterGame = new Set(['weasel', 'koi']);
const passive = new Set(['elephant', 'turtle', 'bear', 'pangolin', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog']);
const order = [1, 3, 2, 0, 4, 5, 6, 7];

/** Fields to fill on A's form and the payload the page must send. */
function declaration(key, s, form) {
  const target = { targetId: s.id(3) };
  switch (key) {
    case 'mouse': case 'deer': case 'weasel': case 'skunk': case 'spider': case 'mandarin-duck': case 'flamingo':
      return { fill: target, payload: target };
    case 'parrot': return { fill: target, payload: { ...target, mode: 'copy' } };
    // Without a companion clock the form asks for the effect round only; the declaration round is the one before.
    case 'cat': case 'rabbit': case 'fox': return { fill: { effectiveRound: 4 }, payload: { effectiveRound: 4, gameRound: 3 } };
    case 'lion': return { fill: { gameRound: 10 }, payload: { gameRound: 10 } };
    case 'viper': return { fill: { gameRound: 10, targetRank: 2 }, payload: { gameRound: 10, targetRank: 2 } };
    case 'owl': return { fill: { gameRound: 10 }, payload: { gameRound: 10 } };
    case 'wolf': return { fill: { huntTarget0: s.id(3), huntTarget1: s.id(4), huntTarget2: s.id(5) },
      payload: { targetIds: [s.id(3), s.id(4), s.id(5)] } };
    case 'peacock': return { fill: { peacockRound0: 10, peacockRound1: 12, peacockRound2: 14, peacockTribe0: '野兽' },
      payload: { gameRounds: [10, 12, 14], tribes: ['野兽'] } };
    case 'monkey': {
      const rows = form.querySelectorAll('input').filter(input => input.name.startsWith('predictionPlayer'));
      const rankOf = id => order.findIndex(seat => s.id(seat) === id) + 1;
      return { fill: Object.fromEntries(rows.map(row => [`predictionRank${row.name.slice(16)}`, rankOf(row.value)])),
        payload: { predictions: rows.map(row => ({ playerId: row.value, rank: rankOf(row.value) })) } };
    }
    case 'goshawk': case 'koi': return { fill: {}, payload: {} };
    default: throw new Error(`No declaration for ${key}`);
  }
}

function room(key) {
  const s = sourceScenario(key, 'native');
  if (inGame.has(key) || afterGame.has(key)) { confirmOpenNotices(s); s.act('start_game'); }
  if (afterGame.has(key)) { rank(s); confirmOpenNotices(s); s.act('finish_game'); }
  return s;
}

async function openDeclaration(p) {
  const button = p.mount(actions.skillCenterMarkup()).querySelector('[data-action="open-skill"]');
  await document.dispatch('click', button);
  return p.dialog().querySelector('#skill-form');
}

for (const key of animalKeys) {
  const when = inGame.has(key) ? 'in game' : afterGame.has(key) ? 'after the game' : 'before the game';
  if (passive.has(key)) {
    test(`W01 ${key} (passive): own declare button is disabled and opens no form`, async () => {
      const p = openPage(room(key), 0);
      const button = p.mount(actions.skillCenterMarkup()).querySelector('[data-action="open-skill"]');
      assert.equal(button.disabled, true);
      await document.dispatch('click', button);
      assert.equal(p.dialog().querySelector('form'), null);
      assert.deepEqual(p.calls, []);
    });
    continue;
  }
  test(`W01 ${key} ${when}: own declaration form with legal values → request_skill payload the server accepts`, async () => {
    const s = room(key), p = openPage(s, 0);
    const form = await openDeclaration(p);
    // An empty required field blocks submission without sending anything.
    const required = form.querySelectorAll('[required]').filter(field => field.value === '' || field.type === 'radio');
    if (required.length) { await p.submit(form); assert.deepEqual(p.calls, []); }
    const expected = declaration(key, s, form);
    fill(form, expected.fill);
    await p.submit(form);
    const [[type, body]] = p.calls;
    assert.equal(type, 'request_skill');
    if (key === 'koi') {
      assert.match(body.operationId, /^[A-Za-z0-9_-]{16,100}$/);
      assert.deepEqual(body, { payload: {}, operationId: body.operationId });
    } else assert.deepEqual(body, { payload: expected.payload });
    assert.equal(p.calls.length, 1);
  });
}

test('W01 koi: a retried declaration keeps its operation id, so the server replays one dice lock (A28)', async () => {
  const s = room('koi'), p = openPage(s, 0);
  p.failNext();
  await p.submit(await openDeclaration(p));
  await p.submit(p.dialog().querySelector('#skill-form'));
  const [first, retry] = p.calls.map(([, body]) => body.operationId);
  assert.equal(retry, first);
  const use = p.refresh().current.skills.find(skill => skill.operationId === first);
  assert.equal(use.koiRoll.dice.length, 2);
  // A new page load (new form) for the same owner and game reuses it as well.
  const again = openPage(s, 0);
  again.failNext();
  actions.openSkillDialog();
  await again.submit(again.dialog().querySelector('#skill-form'));
  assert.equal(again.calls[0][1].operationId, first);
});

test('W04 goshawk: after the game starts the armor task opens the armor form → declare_hawk_armor with the eight initial armors', async () => {
  const s = sourceScenario('goshawk', 'native');
  const p = openPage(s, 0);
  await p.submit(await openDeclaration(p));
  confirmOpenNotices(s); s.act('start_game');
  p.refresh();
  const task = p.mount(actions.skillCenterMarkup()).querySelector('[data-action="declare-hawk-armor"]');
  assert.ok(task, 'armor task offered to the goshawk player');
  await document.dispatch('click', task);
  const form = p.dialog().querySelector('#hawk-armor-form');
  const armor = Object.fromEntries(s.room.players.map(player => [player.id, player.id === s.id(0) ? 0 : 10]));
  fill(form, Object.fromEntries(Object.entries(armor).map(([id, value]) => [`initialArmor:${id}`, value])));
  await p.submit(form);
  assert.deepEqual(p.calls.at(-1), ['declare_hawk_armor', { requestId: form.dataset.request, payload: { initialArmorByPlayer: armor } }]);
});
