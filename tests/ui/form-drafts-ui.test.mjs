import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
const helpers = source.slice(source.indexOf('function formDraftKey('), source.indexOf("document.addEventListener('input',event=>{if(event.target.id==='display-name')"));
const submit = source.slice(source.indexOf("document.addEventListener('submit',async"), source.indexOf("document.addEventListener('toggle'"));

class Form {
  constructor(skill, subject = 'rooster') {
    this.id = '';
    this.className = 'player-combat-form combat-form';
    this.dataset = { skill, effectiveRole: '24', combatSubject: subject };
    this.classList = { contains: name => this.className.split(' ').includes(name) };
    this.elements = [
      { name: 'combatTargetId', tagName: 'SELECT', type: 'select-one', value: '' },
      { name: 'gameRound', tagName: 'INPUT', type: 'number', value: '' },
      { name: 'specifyAlivePlayers', tagName: 'INPUT', type: 'checkbox', value: 'on', checked: false },
      ...['rooster', 'other', 'out', 'victim'].map(value => ({ name: 'alivePlayerIds', tagName: 'INPUT', type: 'checkbox', value, checked: true })),
    ];
    // HTMLFormControlsCollection returns a RadioNodeList for a repeated name.
    this.elements.namedItem = name => {
      const fields = this.elements.filter(field => field.name === name);
      return fields.length > 1 ? fields : fields[0] ?? null;
    };
    this.elements.forEach(field => { field.closest = selector => selector === 'form' ? this : null; });
  }
  matches(selector) { return selector.split(',').some(value => value.trim().startsWith('.') && this.classList.contains(value.trim().slice(1))); }
  field(name, value) { return this.elements.find(field => field.name === name && (value === undefined || field.value === value)); }
}

class FormData {
  constructor(form) { this.fields = form.elements.filter(field => !field.disabled && (!['checkbox', 'radio'].includes(field.type) || field.checked)); }
  get(name) { return this.fields.find(field => field.name === name)?.value ?? null; }
  getAll(name) { return this.fields.filter(field => field.name === name).map(field => field.value); }
}

function harness(forms) {
  const listeners = {}, calls = [];
  const scope = {
    room: { id: 'live-room', roundNumber: 2, phase: 'settlement' }, session: { role: 'judge' },
    formDrafts: new Map(), formDraftContext: '', HTMLFormElement: Form, FormData,
    app: { forms, contains(form) { return this.forms.includes(form); }, querySelectorAll(selector) { return selector === 'form' ? this.forms : []; } },
    document: { addEventListener(type, listener) { listeners[type] = listener; } },
    myPlayer: () => null, syncSkunkForm() {}, syncWolfTargets() {}, render() {},
    async act(type, payload) { calls.push({ type, payload: JSON.parse(JSON.stringify(payload)) }); return scope.room; },
  };
  runInContext(helpers + '\n' + submit, createContext(scope));
  scope.restoreFormDrafts();
  return { scope, calls, remember: form => scope.rememberFormDraft({ target: form.elements[0] }),
    redraw(next) { scope.app.forms = next; scope.restoreFormDrafts(); },
    submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}

test('live room rerender retains each living-player checkbox and submits the intended Ren roster', async () => {
  const original = new Form('native-rooster'), h = harness([original]);
  original.field('combatTargetId').value = 'victim';
  original.field('gameRound').value = '12';
  original.field('specifyAlivePlayers').checked = true;
  original.field('alivePlayerIds', 'out').checked = false;
  original.field('alivePlayerIds', 'victim').checked = false;
  h.remember(original);

  const redrawn = new Form('native-rooster');
  h.redraw([redrawn]);
  assert.equal(redrawn.field('specifyAlivePlayers').checked, true);
  await h.submit(redrawn);
  assert.deepEqual(h.calls, [{ type: 'record_combat', payload: {
    skillRequestId: 'native-rooster', killerId: 'rooster', victimId: 'victim', gameRound: 12,
    lethal: true, damage: null, alivePlayerIds: ['rooster', 'other'],
  } }]);
});

test('native, copied and borrowed rooster forms keep separate drafts after a room rerender reorders them', async () => {
  const ids = ['native-rooster', 'parrot-rooster', 'god-rooster'];
  const forms = ids.map(id => new Form(id)), h = harness(forms);
  for (const [index, form] of forms.entries()) {
    form.field('combatTargetId').value = index === 0 ? 'victim' : 'out';
    form.field('gameRound').value = String(index + 10);
    form.field('specifyAlivePlayers').checked = true;
    form.field('alivePlayerIds', index === 0 ? 'victim' : 'out').checked = false;
    h.remember(form);
  }

  const redrawn = ids.toReversed().map(id => new Form(id));
  h.redraw(redrawn);
  for (const form of redrawn) await h.submit(form);
  assert.deepEqual(h.calls.map(call => [call.payload.skillRequestId, call.payload.gameRound, call.payload.victimId, call.payload.alivePlayerIds]), [
    ['god-rooster', 12, 'out', ['rooster', 'other', 'victim']],
    ['parrot-rooster', 11, 'out', ['rooster', 'other', 'victim']],
    ['native-rooster', 10, 'victim', ['rooster', 'other', 'out']],
  ]);
});
