import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const source = read('dist/js/demo-loader.js'), tournament = readTournamentSource();
const ensure = tournament.slice(tournament.indexOf('async function ensureDemoGuide('), tournament.indexOf('let creatingDemo ='));
const enter = tournament.slice(tournament.indexOf('async function enterDemoRoom('), tournament.indexOf('function demoToolbarDescription('));
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const scripts = [], timers = new Map(); let sequence = 0;
  const document = { createElement: () => ({ remove() { this.removed = true; } }), head: { append(script) { scripts.push(script); } } };
  const context = createContext({ document, setTimeout(callback, ms) { const id = ++sequence; timers.set(id, { callback, ms }); return id; }, clearTimeout(id) { timers.delete(id); } });
  context.window = context; runInContext(source, context);
  return { context, scripts, timers, loader: context.ZooDemoGuideLoader };
}
test('ordinary arena pages only load the small indirection; guidance is deferred and shared', async () => {
  const f = fixture();
  assert.equal(f.scripts.length, 0);
  const first = f.loader.load();
  assert.equal(f.loader.load(), first);
  assert.equal(f.scripts.length, 1);
  assert.equal(f.scripts[0].src, '/js/demo-guide.js');
  assert.equal(f.scripts[0].async, true);
  assert.equal([...f.timers.values()][0].ms, 10000);
  f.context.ZooDemoGuide = class {}; f.scripts[0].onload(); await first;
  assert.equal(f.timers.size, 0);
  await f.loader.load(); assert.equal(f.scripts.length, 1);
  const html = read('dist/tournament.html');
  assert.doesNotMatch(html, /src="(?:\/)?js\/demo-guide\.js"/);
  assert.ok(html.indexOf('js/demo-loader.js') < html.indexOf('js/tournament/main.js'));
});
for (const kind of ['network', 'timeout', 'invalid']) test(`a ${kind} failure removes the script and permits explicit retry`, async () => {
  const f = fixture(), pending = f.loader.load();
  const rejection = assert.rejects(pending, /教程资料/);
  if (kind === 'network') f.scripts[0].onerror();
  else if (kind === 'timeout') [...f.timers.values()][0].callback();
  else f.scripts[0].onload();
  await rejection;
  assert.equal(f.scripts[0].removed, true); assert.equal(f.timers.size, 0);
  const retry = f.loader.load(); assert.equal(f.scripts.length, 2);
  f.context.ZooDemoGuide = class {}; f.scripts[1].onload(); await retry;
});
test('guide creation reuses the production class and preserves real tutorial action callbacks', async () => {
  const f = fixture(), calls = [];
  f.context.act = (...args) => calls.push(args);
  runInContext('let demoGuide = null;\n' + ensure, f.context);
  const pending = f.context.ensureDemoGuide();
  f.context.ZooDemoGuide = class { constructor(options) { this.options = options; } };
  f.scripts[0].onload(); const guide = await pending;
  guide.options.onNext('next'); guide.options.onAuto('auto');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['demo_next', { guideKey: 'next' }], ['demo_auto', { automationKey: 'auto' }]]);
  assert.equal(await f.context.ensureDemoGuide(), guide);
  assert.equal(f.scripts.length, 1);
});
test('a failed tutorial preflight leaves existing room, session, identity and assets untouched', async () => {
  const f = fixture(), notices = [], attempts = [];
  Object.assign(f.context, { creatingDemo: false, identityGeneration: 7, sessionRestorePending: true,
    room: { id: 'existing-room' }, session: { token: 'isolated-existing-session' },
    demoRoomsAllowed: () => true, demoModeAllowed: () => true,
    demoClient: { create() { attempts.push('create'); }, restore() { attempts.push('restore'); } },
    toast: message => notices.push(message) });
  runInContext('let demoGuide = null;\n' + ensure + '\n' + enter, f.context);
  const pending = f.context.enterDemoRoom(null, 'player');
  f.scripts[0].onerror(); await pending; await tick();
  assert.deepEqual(attempts, []); assert.equal(notices.length, 1);
  assert.equal(f.context.room.id, 'existing-room'); assert.equal(f.context.session.token, 'isolated-existing-session');
  assert.equal(f.context.identityGeneration, 7); assert.equal(f.context.sessionRestorePending, true);
  assert.equal(f.context.creatingDemo, false);
});
