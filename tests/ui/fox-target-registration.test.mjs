import test from 'node:test';
import assert from 'node:assert/strict';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { register2 as registerSubmit } from '../../dist/js/tournament/events-submit.js';

class FormFixture {
  constructor(markup) {
    this.id = markup.match(/<form id="([^"]+)"/)?.[1];
    this.dataset = Object.fromEntries([...markup.matchAll(/data-([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => [key.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
    this.fields = new Map();
    for (const [, tag, attributes, body] of markup.matchAll(/<(input|select)\b([^>]*)(?:>([\s\S]*?)<\/select>|>)/g)) {
      const name = attributes.match(/\bname="([^"]+)"/)?.[1];
      if (!name) continue;
      const value = attributes.match(/\bvalue="([^"]*)"/)?.[1] || '';
      this.fields.set(name, { name, value, required: /\brequired\b/.test(attributes),
        options: tag === 'select' ? [...body.matchAll(/<option\b[^>]*value="([^"]*)"/g)].map(match => match[1]) : null });
    }
    this.elements = Object.fromEntries(this.fields);
    this.classList = { contains: () => false };
  }
  matches() { return false; }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  reportValidity() { return [...this.fields.values()].every(field => !field.required || field.value); }
}

class FormDataFixture {
  constructor(form) { this.entries = [...form.fields.values()].map(field => [field.name, field.value]); }
  get(name) { return this.entries.find(([key]) => key === name)?.[1] ?? null; }
  [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
}

function fixture(t, mode = 'formal') {
  const listeners = {}, calls = [], messages = [];
  const dialog = { innerHTML: '', opened: 0, closed: 0, showModal() { this.opened++; },
    close() { this.closed++; }, querySelector() { return new FormFixture(this.innerHTML); } };
  for (const [key, value] of Object.entries({
    document: { getElementById: () => dialog, addEventListener: (event, listener) => { listeners[event] = listener; } },
    HTMLFormElement: FormFixture, FormData: FormDataFixture,
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  composeTournament();
  const fox = actions.legacyRoleIdForAnimal('fox', '1013');
  Object.assign(ui, {
    session: { role: 'judge', name: '裁判' },
    roles: [{ id: fox, name: '狐狸', skill: '魅惑' }], busy: false,
    app: { contains: () => true },
    room: { id: 'fox-registration', phase: 'playing', roundNumber: 1, workflowVersion: 2,
      judges: [{ name: '裁判' }], settings: { scheduledSkillRounds: true },
      formalCompanion: { gameClock: { gameRound: 6, phase: 'recruit' } },
      players: [{ id: 'source', name: '狐狸选手' }, { id: 'target', name: '实际对手' }, { id: 'bear', name: '巨型免疫者' }],
      current: { rulesVersion: '1013', skills: [], picks: { source: fox },
        skillTargetImmunity: [{ playerId: 'bear', fromRound: 1 }] },
      ...(mode === 'formal' ? {} : { demo: { mode, viewerPlayerId: 'source',
        ...(mode === 'auto' ? { observer: { view: 'judge' } } : {}) } }),
    },
  });
  Object.assign(actions, {
    enhancePlayerPickers() {}, syncWolfTargets() {}, skillDescriptionMarkup: () => '',
    toast: (...args) => messages.push(args),
    async act(type, payload) { calls.push({ type, payload }); return ui.room; },
  });
  registerSubmit();
  const request = status => {
    const result = { id: `fox-${status}`, roleId: fox, playerId: 'source', status, kind: 'use',
      payload: { gameRound: 2, effectiveRound: 3 } };
    ui.room.current.skills.push(result);
    return result;
  };
  return { fox, dialog, calls, messages, request, submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}

test('formal, judge tutorial and test views share a working fox target editor before and after approval', async t => {
  for (const mode of ['formal', 'judge', 'test']) {
    const f = fixture(t, mode);
    for (const status of ['pending', 'approved']) {
      const request = f.request(status);
      actions.openJudgeSkillEditDialog(request.id);
      const form = new FormFixture(f.dialog.innerHTML), target = form.fields.get('targetId');
      assert.ok(target, `${mode}/${status}: the real editor must offer the actual opponent`);
      assert.ok(target.options.includes('target'));
      assert.ok(!target.options.includes('bear'), 'the shared target picker retains immunity filtering');
      target.value = 'target';
      assert.equal(form.elements.effectiveRound.value, '3', 'editing an earlier declaration keeps its original round');
      await f.submit(form);
      assert.deepEqual(f.calls.at(-1), { type: 'revise_skill', payload: { requestId: request.id,
        payload: { targetId: 'target', effectiveRound: 3 }, note: '裁判修改本局技能申报' } });
    }
  }
});

test('the pending review dialog also offers the fox target and preserves the declared effective round', t => {
  const f = fixture(t), request = f.request('pending');
  actions.legacyOpenSkillDialog(request.id);
  const form = new FormFixture(f.dialog.innerHTML);
  assert.equal(form.id, 'review-skill-form');
  assert.ok(form.fields.get('targetId').options.includes('target'));
  assert.equal(form.elements.effectiveRound.value, '3');
});

test('player tutorial cannot open the judge target editor and automatic judge observation shares the editor', t => {
  const player = fixture(t, 'player'), request = player.request('approved');
  assert.equal(actions.canEditSkillDeclaration(request), false);
  actions.openJudgeSkillEditDialog(request.id);
  assert.equal(player.dialog.opened, 0);
  const auto = fixture(t, 'auto'), observed = auto.request('approved');
  actions.openJudgeSkillEditDialog(observed.id);
  const form = new FormFixture(auto.dialog.innerHTML);
  assert.ok(form.fields.has('targetId'), 'automatic judge observation uses the same editor');
  ui.room.demo.observer.view = 'player';
  assert.equal(actions.canEditSkillDeclaration(observed), false, 'automatic player observation has no judge permission');
});

test('a beta player declaration leaves actual pairing to the collector or judge', t => {
  const f = fixture(t, 'player');
  assert.doesNotMatch(actions.skillFields(f.fox, {}, false, 'source'), /name="targetId"/);
});
