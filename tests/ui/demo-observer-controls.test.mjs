import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = readTournamentSource();
const declaration = name => {
  const line = source.split(/\r?\n/).find(line => line.startsWith(`const ${name} = `));
  assert.ok(line, `${name} must exist in the live UI`);
  return line;
};
const controlsSource = source.slice(source.indexOf('function prepareDemoStageControls('), source.indexOf('const playerRandomIcon='));
const eliminationSource = source.split(/\r?\n/).find(line => line.startsWith('function canRecordElimination()'));
const acceptSource = source.slice(source.indexOf('function acceptRoom('), source.indexOf('function drawAssigned('));
const players = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `动物玩家${index + 1}#1234`, seat: index + 1, membership: 'active' }));

function context() {
  const state = vm.createContext({ room: null, session: { role: 'judge', name: '演示裁判#1234' }, ownedPlayerId: null, demoSkillActorId: null });
  vm.runInContext('const playerById = id => room?.players.find(player => player.id === id);', state);
  vm.runInContext([declaration('isSeated'), declaration('myPlayer'), declaration('isJudge'), eliminationSource, controlsSource].join('\n'), state);
  state.player = () => vm.runInContext('myPlayer()', state);
  state.judge = () => vm.runInContext('isJudge()', state);
  return state;
}

function observerRoom(mode, phase = 'playing') {
  return { phase, players, judges: [{ name: '演示裁判#1234' }], demo: { mode, observer: { view: 'judge' }, viewerPlayerId: null, guide: null } };
}

for (const mode of ['auto', 'test']) test(`${mode} observer projections follow their selected player or referee without changing the stored identity`, () => {
  const state = context(), identity = state.session;
  state.room = observerRoom(mode);
  assert.equal(state.player(), undefined);
  assert.equal(state.judge(), true);
  for (const phase of ['lobby', 'draw', 'pregame', 'playing', 'settlement', 'finished']) {
    state.room.phase = phase;
    for (const player of players) {
      state.room.demo.observer.view = player.id;
      state.room.demo.viewerPlayerId = player.id;
      assert.equal(state.player(), player);
      assert.equal(state.judge(), false, `a ${phase} player projection must not display referee controls`);
      assert.equal(state.session, identity);
    }
    state.room.demo.observer.view = 'judge';
    state.room.demo.viewerPlayerId = null;
    assert.equal(state.player(), undefined, 'returning to referee removes the last observed player');
    assert.equal(state.judge(), true);
  }
  assert.equal(state.session.role, 'judge');
  assert.equal(state.session.name, '演示裁判#1234');
});

test('ordinary room identities retain seat ownership and referee membership checks', () => {
  const state = context();
  state.room = { phase: 'playing', players, judges: [{ name: state.session.name }] };
  assert.equal(state.judge(), true);
  assert.equal(state.canRecordElimination(), true);
  state.session = { role: 'player', name: players[2].name };
  state.ownedPlayerId = players[2].id;
  assert.equal(state.player(), players[2]);
  assert.equal(state.judge(), false);
  assert.equal(state.canRecordElimination(), true);
  state.room.players = players.map(player => player.id === 'p3' ? { ...player, membership: 'left' } : player);
  assert.equal(state.player(), undefined);
  assert.equal(state.canRecordElimination(), false);
});

const allowedActions = ['audit-round', 'demo_exit', 'leave-room', 'copy-room'];
const mutationActions = ['advance', 'start_game', 'finish_game', 'prepare_settlement', 'confirm_settlement', 'open-skill', 'confirm-skill', 'random-player', 'confirm-stage-draft'];
function control(action, flip = false) {
  return { disabled: false, title: '', dataset: action ? { action } : {}, matches(selector) { return flip ? selector.includes('[data-flip-control]') : !!action && selector.includes(`[data-action="${action}"]`); } };
}

for (const mode of ['auto']) test(`${mode} observers can inspect scores, flip cards and leave while every native match mutation stays locked`, () => {
  const state = context();
  state.room = observerRoom(mode);
  const allowed = [...allowedActions.map(action => control(action)), control(null, true)];
  const mutations = [...mutationActions.map(action => control(action)), control(), control(), control()];
  const alreadyDisabled = control('audit-round'); alreadyDisabled.disabled = true;
  let selected = '';
  state.prepareDemoStageControls({ querySelectorAll(selector) { selected = selector; return [...allowed, ...mutations, alreadyDisabled]; } });
  assert.equal(selected, 'input,select,textarea,button', 'form fields as well as buttons are locked');
  for (const element of allowed) assert.equal(element.disabled, false);
  for (const element of mutations) {
    assert.equal(element.disabled, true);
    assert.match(element.title, /观察模式/);
  }
  assert.equal(alreadyDisabled.disabled, true, 'read-only preparation cannot override existing permission restrictions');
});

for (const mode of ['auto']) test(`${mode} observer projections cannot register eliminations even with a valid player or referee perspective`, () => {
  const state = context();
  state.room = observerRoom(mode);
  assert.equal(state.judge(), true);
  assert.equal(state.canRecordElimination(), false);
  for (const player of players) {
    state.room.demo.observer.view = player.id;
    state.room.demo.viewerPlayerId = player.id;
    assert.equal(state.player(), player);
    assert.equal(state.canRecordElimination(), false);
  }
});

test('test views retain native match controls and allow eliminations from a seated player or referee', () => {
  const state = context(), buttons = mutationActions.map(action => control(action)), field = control();
  state.room = observerRoom('test');
  state.prepareDemoStageControls({ querySelectorAll() { return [...buttons, field]; } });
  for (const element of [...buttons, field]) assert.equal(element.disabled, false);
  assert.equal(state.canRecordElimination(), true);
  for (const player of players) {
    state.room.demo.observer.view = player.id;
    state.room.demo.viewerPlayerId = player.id;
    assert.equal(state.canRecordElimination(), true);
  }
  state.room.phase = 'settlement';
  assert.equal(state.canRecordElimination(), false);
});

test('native controls remain unchanged outside observer mode', () => {
  const state = context(), button = control('start_game'), field = control();
  state.room = { phase: 'pregame', players };
  state.prepareDemoStageControls({ querySelectorAll() { return [button, field]; } });
  assert.equal(button.disabled, false);
  assert.equal(field.disabled, false);
});

test('judge identity introduction gates native confirmation until acknowledgement', () => {
  const state = context();
  for (const step of ['identities', 'identities-confirm']) {
    const advance = control('advance'), unrelated = control('start_game');
    state.room = { phase: 'draw', players, demo: { mode: 'judge', guide: { kind: 'orientation', step, actionType: step === 'identities-confirm' ? 'advance' : null } } };
    state.prepareDemoStageControls({ querySelectorAll() { return [advance, unrelated]; } });
    assert.equal(advance.disabled, step === 'identities');
    assert.equal(unrelated.disabled, true);
  }
  const stillDrawing = control('advance');
  stillDrawing.disabled = true;
  state.prepareDemoStageControls({ querySelectorAll() { return [stillDrawing]; } });
  assert.equal(stillDrawing.disabled, true, 'the acknowledgement does not bypass unfinished drawing');
});

function acceptHarness(initial) {
  const state = context(), renders = [], notifications = [], scrolls = [];
  Object.assign(state, {
    room: initial, render: () => renders.push(state.room),
    notifySkills: (before, next) => notifications.push([before, next]),
    notifyWorkflowEvents() {}, animateDraftChanges() {}, refreshEvidenceDialog() {},
    animalRefreshState: () => null,
    window: { scrollTo: options => scrolls.push(options) },
    matchMedia: () => ({ matches: false }),
  });
  vm.runInContext(acceptSource, state);
  return { state, renders, notifications, scrolls };
}

test('explicit observer rewind restores the lower revision and its exact phase without moving the page', () => {
  const latest = { ...observerRoom('test', 'settlement'), id: 'rewind-demo', revision: 40, roundNumber: 2 };
  const earlier = { ...observerRoom('test', 'playing'), id: 'rewind-demo', revision: 12, roundNumber: 1, current: { picks: { p1: 4 } } };
  earlier.demo.observer.view = 'p1';
  earlier.demo.viewerPlayerId = 'p1';
  const h = acceptHarness(latest);
  h.state.acceptRoom(earlier, true);
  assert.equal(h.state.room, earlier);
  assert.equal(h.state.room.revision, 12);
  assert.equal(h.state.room.phase, 'playing');
  assert.equal(h.state.player(), players[0]);
  assert.equal(h.state.judge(), false);
  assert.deepEqual(h.renders, [earlier]);
  assert.deepEqual(h.notifications, [[latest, earlier]]);
  assert.deepEqual(h.scrolls, []);
});

test('explicit same-revision observer perspective switches replace the rendered projection', () => {
  const referee = { ...observerRoom('test'), id: 'perspective-demo', revision: 18, roundNumber: 1 };
  const player = { ...referee, demo: { ...referee.demo, observer: { ...referee.demo.observer, view: 'p8' }, viewerPlayerId: 'p8' } };
  const h = acceptHarness(referee);
  h.state.acceptRoom(player, true);
  assert.equal(h.state.room, player);
  assert.equal(h.state.player(), players[7]);
  assert.equal(h.state.judge(), false);
  h.state.acceptRoom(referee, true);
  assert.equal(h.state.room, referee);
  assert.equal(h.state.player(), undefined);
  assert.equal(h.state.judge(), true);
  assert.deepEqual(h.renders, [player, referee]);
});

test('rewind exception rejects unsolicited older observer polls and stale normal-room responses even when forced', () => {
  const observed = { ...observerRoom('test'), id: 'observed', revision: 30 };
  const h = acceptHarness(observed);
  h.state.acceptRoom({ ...observed, revision: 3 }, false);
  assert.equal(h.state.room, observed);
  const normal = { id: 'live-room', revision: 30, phase: 'playing', roundNumber: 1, players, judges: [{ name: h.state.session.name }] };
  h.state.room = normal;
  for (const force of [false, true]) {
    h.state.acceptRoom({ ...normal, revision: 3, phase: 'pregame' }, force);
    assert.equal(h.state.room, normal, 'live-room ordering remains monotonic');
  }
  assert.deepEqual(h.renders, []);
  assert.deepEqual(h.notifications, []);
  assert.deepEqual(h.scrolls, []);
});
