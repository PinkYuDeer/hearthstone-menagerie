import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/tournament/selection-previews.js', import.meta.url), 'utf8');
const declaration = source.match(/export function syncSelectionPreviews\(\) \{[\s\S]*?\r?\n\}\r?\n\/\/ @tournament-end/)[0]
  .replace('export function', 'function');

test('real tournament wiring puts Finley and Denathrius choices in the roster row for judges and players alike', () => {
  for (const isJudge of [false, true]) {
    const roster = { dataset: { selectionPreviewPlayer: 'p1' }, parentElement: { classList: { toggle() {} } } };
    const mounts = [];
    const viewState = { room: { id: 'r', roundNumber: 1, phase: 'pregame', formalCompanion: {
      enabled: true, selectionPreviews: { roomId: 'r', roundNumber: 1, players: [] } } },
      session: { name: '虚构选手' }, selectionPresentationClock: {}, selectionPreviewHandles: [],
      selectionPreviewDisclosures: new Map(), selectionPreviewDisclosureScope: null,
      app: { querySelectorAll: selector => selector === '[data-selection-preview-player]' ? [roster] : [], querySelector: () => null } };
    const scope = { viewState, viewActions: { myPlayer: () => ({ id: 'p1' }), isJudge: () => isJudge },
      ZooHeroSelectionPreview: { mount(host, model, options) { mounts.push({ host, model, options }); return { host, destroy() {} }; } } };
    runInNewContext(declaration, scope); scope.syncSelectionPreviews();
    assert.equal(mounts.length, 1, 'no separate side panel');
    const [rosterMount] = mounts;
    assert.equal(rosterMount.host, roster);
    assert.equal(rosterMount.options.placement, 'roster');
    assert.equal(rosterMount.options.viewer.isJudge, isJudge);
    assert.deepEqual(Array.from(rosterMount.options.categories), ['hero_selection', 'trinket', 'dark_gift_discover', 'hero_power', 'quest_reward', 'quest']);
  }
});

test('non-hero choices keep the right overlay without a height fallback in formal and all demo views', () => {
  for (const mode of [null, 'player', 'judge', 'auto', 'test']) {
    for (const category of ['trinket', 'dark_gift_discover', 'hero_power', 'quest_reward', 'quest', 'hero_selection']) {
      const classes = new Set(), toggle = (name, active) => active ? classes.add(name) : classes.delete(name);
      const stage = { classList: { toggle, contains: name => classes.has(name) },
        querySelector: () => category === 'hero_selection' ? {} : null,
        getBoundingClientRect() { throw new Error('choice placement must not depend on row height'); } };
      const host = { dataset: { selectionPreviewPlayer: 'p1' }, parentElement: stage };
      let mounted;
      const viewState = { room: { id: 'r', roundNumber: 1, phase: 'playing', demo: mode ? { mode } : null,
        formalCompanion: { enabled: true, selectionPreviews: { roomId: 'r', roundNumber: 1, players: [] } } },
        session: { name: '虚构选手' }, selectionPresentationClock: {}, selectionPreviewHandles: [],
        selectionPreviewDisclosures: new Map(), selectionPreviewDisclosureScope: null,
        app: { querySelectorAll: selector => selector === '[data-selection-preview-player]' ? [host]
          : selector === '.formal-roster-stage.has-selection' && classes.has('has-selection') ? [stage] : [] } };
      const scope = { viewState, viewActions: { myPlayer: () => ({ id: 'p1' }), isJudge: () => ['judge', 'auto', 'test'].includes(mode) },
        ZooHeroSelectionPreview: { mount(_, __, options) {
          mounted = options; options.onActiveChange(true); return { host, destroy() {} };
        } } };
      runInNewContext(declaration, scope); scope.syncSelectionPreviews();
      assert.equal(classes.has('is-side-choice'), category !== 'hero_selection', `${mode}/${category}`);
      mounted.onActiveChange(false);
      assert.equal(classes.has('is-side-choice'), false, 'expired choices leave no blocking overlay');
      assert.equal(classes.has('has-selection'), false);
    }
  }
});

test('pinned quest rewards have fixed localized names, descriptions and artwork identities', () => {
  const catalog = JSON.parse(readFileSync(new URL('../../dist/data/battlegrounds-card-visuals.json', import.meta.url), 'utf8'));
  assert.equal(catalog.build, '254477');
  assert.equal(catalog.sourceSha256, '7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838');
  const rewards = Object.entries(catalog.faces).filter(([, face]) => face.type === 'BATTLEGROUND_QUEST_REWARD');
  assert.equal(rewards.length, 73);
  assert.equal(rewards.filter(([id]) => /^BG\d+_Reward_/.test(id)).length, 72);
  for (const [id, face] of rewards) {
    assert.match(id, /^[A-Za-z0-9_]{1,128}$/);
    assert.ok(face.name); assert.ok(face.text);
    assert.doesNotMatch(face.text, /<[^>]*>|\[x\]/);
    assert.equal(face.imageId, id);
    assert.ok(Number.isSafeInteger(face.dbfId) && face.dbfId > 0);
  }
  assert.equal(catalog.faces.BG24_Reward_107.name, '尖啸零食');
  assert.match(catalog.faces.BG24_Reward_107.text, /2个友方随从触发其战吼/);
  assert.equal(catalog.faces.BG24_Reward_109.name, '失窃的黄金');
  assert.match(catalog.faces.BG24_Reward_109.text, /最左边和最右边的随从变为金色/);
});
