import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/tournament/combat-registration.js', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replaceAll('export function', 'function');

test('early-end uses the shared explicit judge form in formal/tutorial/test views and keeps automatic viewing read only', async () => {
  class Form {
    dataset = { round: '5', digest: 'current-digest' };
    values = { decision: 'confirm', note: '逐人核实真实结束于第5回合', confirmedComplete: 'on' };
    matches(selector) { return selector === '.early-game-end-form'; }
    reportValidity() { return true; }
  }
  for (const mode of [null, 'judge', 'test', 'auto', 'player']) {
    const calls = [], listeners = {}, cleared = [];
    const scope = { HTMLFormElement: Form, FormData: class extends Map { constructor(form) { super(Object.entries(form.values)); } },
      document: { addEventListener: (type, fn) => { listeners[type] = fn; } },
      viewState: { room: { current: { earlyGameEndConfirmation: mode ? null : { gameRound: 5, evidenceDigest: 'current-digest' } },
        formalCompanion: { earlyGameEndConfirmation: { gameRound: 5, evidenceDigest: 'current-digest', simulated: true } },
        ...(mode ? { demo: { mode, observer: ['test', 'auto'].includes(mode) } } : {}) } },
      viewActions: { isJudge: () => mode !== 'player', escapeHTML: value => String(value),
        act: async (type, payload) => { calls.push({ type, payload: JSON.parse(JSON.stringify(payload)) }); return true; },
        clearFormDraft: form => cleared.push(form) } };
    runInNewContext(source, scope);
    const html = scope.earlyGameEndMarkup();
    if (mode === 'player') { assert.equal(html, ''); continue; }
    assert.match(html, /early-game-end-form/); assert.match(html, /confirmedComplete.*required/);
    assert.equal(html.includes('<fieldset disabled>'), mode === 'auto');
    await listeners.submit({ target: new Form(), preventDefault() {} });
    assert.equal(calls.length, mode === 'auto' ? 0 : 1);
    if (calls.length) {
      assert.deepEqual(calls[0], { type: 'review_early_game_end', payload: { decision: 'confirm', gameRound: 5,
        evidenceDigest: 'current-digest', confirmedComplete: true, note: '逐人核实真实结束于第5回合' } });
      assert.equal(cleared.length, 1);
    }
  }
});
