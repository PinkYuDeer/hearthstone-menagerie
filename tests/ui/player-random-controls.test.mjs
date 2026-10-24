import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const ui = readTournamentSource();
const sampling = readFileSync(new URL('../../dist/js/random-player-selection.js', import.meta.url), 'utf8');
function between(start, end) {
  const from = ui.indexOf(start), to = ui.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `real frontend source contains ${start}`);
  return ui.slice(from, to);
}
const controls = between('function playerPickerValues(', 'function targetField(');
const wolfSync = between('function syncWolfTargets(', "document.addEventListener('submit'");
const skunkSync = between('function syncSkunkForm(', 'function openSkillDialog(');

function fixture({ ids = ['self', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], random = () => 0, busy = false } = {}) {
  const events = [], messages = [], enhanced = [];
  const math = Object.create(Math); math.random = random;
  const context = createContext({
    window: {}, Math: math, busy, app: {}, enhanced,
    room: { players: ids.map(id => ({ id, name: id })) },
    toast(message, error) { messages.push({ message, error }); },
    matchMedia() { return { matches: true }; },
    Event: class { constructor(type, options) { this.type = type; this.bubbles = options?.bubbles; } }
  });
  runInContext(sampling, context);
  runInContext(`${controls}\n${wolfSync}\n${skunkSync}\nenhancePlayerPickers = root => enhanced.push(root);`, context);
  function option(value, { disabled = false, groupDisabled = false } = {}) {
    return { value, disabled, closest(selector) { assert.equal(selector, 'optgroup'); return groupDisabled ? { disabled: true } : null; } };
  }
  function select(values, { value = '', disabled = false, fieldsetDisabled = false, kind = '' } = {}) {
    const field = {
      value, disabled, required: false, form: null, group: null, isConnected: true,
      options: values.map(item => typeof item === 'string' ? option(item) : option(item.value, item)),
      matches(selector) {
        if (selector === ':disabled') return this.disabled || fieldsetDisabled;
        if (selector === '[data-skunk-source]') return kind === 'skunk';
        throw new Error(`unexpected select selector ${selector}`);
      },
      closest(selector) {
        if (selector === 'form') return this.form;
        if (selector === '.panel') return null;
        assert.equal(selector, '.wolf-targets,[data-skunk-slots]'); return this.group;
      },
      setCustomValidity(message) { this.validationMessage = message; },
      dispatchEvent(event) {
        events.push({
          target: this, type: event.type, bubbles: event.bubbles,
          values: this.form?.fields.map(item => item.value) || [this.value],
          disabled: this.form?.fields.map(item => item.options.filter(entry => entry.disabled).map(entry => entry.value))
        });
      }
    };
    return field;
  }
  function single(field) {
    return { dataset: { action: 'random-player' }, closest(selector) {
      assert.equal(selector, '.player-select-control');
      return { querySelector(selector) { assert.equal(selector, 'select'); return field; } };
    } };
  }
  function batch(fields, action = 'random-wolf-targets') {
    const group = { hidden: false, querySelectorAll(selector) { assert.ok(['select', '[data-prediction-rank]'].includes(selector)); return fields; } };
    const form = {
      fields, elements: { noTrigger: { checked: false } },
      querySelector(selector) { assert.equal(selector, '[data-skunk-slots]'); return group; },
      querySelectorAll(selector) {
        assert.ok(['[data-wolf-target]', '[data-skunk-source]', '[data-skunk-slot] input,[data-skunk-slot] select'].includes(selector));
        return fields;
      }
    };
    fields.forEach(field => { field.form = form; field.group = group; });
    const button = { dataset: { action }, closest(selector) {
      if (selector === 'form') return form;
      assert.equal(selector, '.wolf-targets,[data-skunk-slots],.player-predictions');
      return group;
    } };
    return { button, form, group };
  }
  function checkboxes(values, count) {
    const fields = values.map(({ value, checked = false, disabled = false }) => ({
      value, checked, matches(selector) { assert.equal(selector, ':disabled'); return disabled; },
      dispatchEvent(event) { events.push({ target: this, type: event.type, bubbles: event.bubbles, checked: fields.map(field => field.checked) }); }
    }));
    const group = {
      querySelectorAll(selector) { assert.equal(selector, 'input[type="checkbox"][name="simultaneousPlayerIds"],input[type="checkbox"][name="evidenceForIds"]'); return fields; },
      querySelector(selector) { assert.equal(selector, '[data-player-random-count]'); return { value: String(count) }; }
    };
    return { fields, button: { dataset: { action: 'random-player-checkboxes' }, closest(selector) { assert.equal(selector, '.judge-evidence'); return group; } } };
  }
  return { context, events, messages, enhanced, select, single, batch, checkboxes,
    values(field, includeGroupSelections = false) { return Array.from(context.playerPickerValues(field, includeGroupSelections)); },
    run(button) { context.randomizePlayerControl(button); } };
}

test('single picker draws only named room players and excludes disabled options and optgroups', () => {
  const f = fixture({ random: () => 0.999 });
  f.context.room.players.push({ id: 'unnamed', name: '' });
  const field = f.select(['', 'outsider', 'unnamed', 'a', { value: 'b', disabled: true }, { value: 'c', groupDisabled: true }]);
  assert.deepEqual(f.values(field), ['a']);
  f.run(f.single(field));
  assert.equal(field.value, 'a');
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].type, 'change');
  assert.equal(f.events[0].bubbles, true);
  assert.equal(f.enhanced.length, 1);
});

test('disabled select and a select inside a disabled fieldset have no random candidate', () => {
  const f = fixture();
  for (const options of [{ disabled: true }, { fieldsetDisabled: true }]) {
    const field = f.select(['a', 'b'], { value: 'b', ...options });
    assert.deepEqual(f.values(field), []);
    f.run(f.single(field));
    assert.equal(field.value, 'b');
  }
  assert.equal(f.events.length, 0);
  assert.equal(f.messages.length, 2);
});

test('wolf batch redraws all three targets, excludes the actor, synchronizes once before one change', () => {
  const f = fixture({ random: () => 0.999 });
  const fields = ['a', 'b', 'c'].map(value => f.select(['', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], { value }));
  const { button, form } = f.batch(fields);
  f.context.syncWolfTargets(form);
  assert.deepEqual(f.values(fields[1]), ['b', 'd', 'e', 'f', 'g']);
  assert.deepEqual(f.values(fields[1], true), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  f.run(button);
  assert.deepEqual(fields.map(field => field.value), ['g', 'a', 'b']);
  assert.equal(new Set(fields.map(field => field.value)).size, 3);
  assert.ok(fields.every(field => field.value !== 'self'));
  assert.ok(fields.every(field => field.validationMessage === ''));
  assert.equal(f.events.length, 1);
  assert.equal(f.events[0].target, fields[2]);
  assert.deepEqual(f.events[0].values, ['g', 'a', 'b']);
  assert.deepEqual(f.events[0].disabled, [['a', 'b'], ['b', 'g'], ['a', 'g']]);
});

test('insufficient batch candidates do not overwrite any existing target', () => {
  const f = fixture();
  const fields = ['a', 'b', ''].map(value => f.select(['', 'a', 'b'], { value }));
  const { button } = f.batch(fields);
  f.run(button);
  assert.deepEqual(fields.map(field => field.value), ['a', 'b', '']);
  assert.equal(f.events.length, 0);
  assert.equal(f.enhanced.length, 0);
  assert.equal(f.messages.length, 1);
  assert.equal(f.messages[0].error, true);
});

test('monkey one-click random fills all eight unique ranks and publishes them together', () => {
  const f = fixture({ random: () => 0.999 });
  const fields = Array.from({ length: 8 }, () => f.select(['', '1', '2', '3', '4', '5', '6', '7', '8'], { value: '1' }));
  const { button } = f.batch(fields, 'random-predictions');
  f.run(button);
  assert.deepEqual(fields.map(field => field.value).sort(), ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.equal(new Set(fields.map(field => field.value)).size, 8);
  assert.ok(fields.every(field => field.validationMessage === ''));
  assert.ok(fields.every(field => field.options.filter(option => option.disabled).length === 7));
  assert.equal(f.events.length, 1);
  assert.equal(new Set(f.events[0].values).size, 8);
});

test('wolf batch only restores occupied-target exclusions and keeps independently disabled options out', () => {
  const f = fixture({ random: () => 0.999 });
  const fields = ['a', 'b', 'c'].map(value => f.select(['a', 'b', 'c', 'd'], { value }));
  const { button, form } = f.batch(fields);
  f.context.syncWolfTargets(form);
  fields.forEach(field => field.options.find(option => option.value === 'd').disabled = true);
  assert.deepEqual(f.values(fields[0], true), ['a', 'b', 'c']);
  f.run(button);
  assert.deepEqual(fields.map(field => field.value), ['c', 'a', 'b']);
  assert.equal(f.events.length, 1);
});

test('skunk batch fills seven slots without repeating and synchronizes exclusions before change', () => {
  const f = fixture({ random: () => 0.999 });
  const fields = Array.from({ length: 7 }, () => f.select(['a', 'b', 'c', 'd', 'e', 'f', 'g'], { kind: 'skunk' }));
  const { button } = f.batch(fields, 'random-skunk-targets');
  f.run(button);
  assert.deepEqual(fields.map(field => field.value), ['g', 'a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(new Set(fields.map(field => field.value)).size, 7);
  assert.ok(fields.every(field => field.required && !field.disabled));
  assert.equal(f.events.length, 1);
  assert.ok(f.events[0].disabled.every(values => values.length === 6));
});

test('checkbox batch honors requested count, preserves disabled checkboxes, and emits one completed change', () => {
  const f = fixture();
  const { fields, button } = f.checkboxes([
    { value: 'a' }, { value: 'b' }, { value: 'c', checked: true },
    { value: 'd', checked: true, disabled: true }, { value: 'e', disabled: true }
  ], 2);
  f.run(button);
  assert.deepEqual(fields.map(field => field.checked), [true, true, false, true, false]);
  assert.equal(fields.slice(0, 3).filter(field => field.checked).length, 2);
  assert.equal(f.events.length, 1);
  assert.deepEqual(f.events[0].checked, [true, true, false, true, false]);
});

test('impossible checkbox count preserves all previous selections', () => {
  const f = fixture();
  const { fields, button } = f.checkboxes([{ value: 'a', checked: true }, { value: 'b', disabled: true }], 2);
  f.run(button);
  assert.deepEqual(fields.map(field => field.checked), [true, false]);
  assert.equal(f.events.length, 0);
  assert.equal(f.messages.length, 1);
});

test('busy state leaves single, wolf, skunk, and checkbox controls untouched', () => {
  const f = fixture({ busy: true, random: () => { throw new Error('busy controls must not draw'); } });
  const field = f.select(['a', 'b'], { value: 'b' });
  const wolf = ['a', 'b', 'c'].map(value => f.select(['a', 'b', 'c', 'd'], { value }));
  const skunk = ['a', 'b'].map(value => f.select(['a', 'b', 'c'], { value, kind: 'skunk' }));
  const check = f.checkboxes([{ value: 'a', checked: true }, { value: 'b' }], 1);
  f.run(f.single(field));
  f.run(f.batch(wolf).button);
  f.run(f.batch(skunk, 'random-skunk-targets').button);
  f.run(check.button);
  assert.equal(field.value, 'b');
  assert.deepEqual(wolf.map(field => field.value), ['a', 'b', 'c']);
  assert.deepEqual(skunk.map(field => field.value), ['a', 'b']);
  assert.deepEqual(check.fields.map(field => field.checked), [true, false]);
  assert.equal(f.events.length, 0);
  assert.equal(f.enhanced.length, 0);
  assert.equal(f.messages.length, 0);
});
