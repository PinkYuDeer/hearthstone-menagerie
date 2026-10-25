import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Script } from 'node:vm';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { animalKeyForRole, legacyRoleIdForAnimal, animalRulesVersion } from '../../dist/js/tournament/animal-identity.js';
import { initializeState } from '../../dist/js/tournament/initialize-state.js';
import { buildRelease } from '../../tools/release/build.mjs';

const root = new URL('../../dist/js/tournament/', import.meta.url);
const modules = new Map(readdirSync(root).filter(name => name.endsWith('.js'))
  .map(name => [name, readFileSync(new URL(name, root), 'utf8')]));
const expectedKeys = ['lion', 'elephant', 'mouse', 'deer', 'turtle', 'weasel', 'parrot', 'cat',
  'rabbit', 'fox', 'bear', 'skunk', 'viper', 'monkey', 'pangolin', 'goshawk', 'white-wolf',
  'spider', 'mandarin-duck', 'panda', 'hedgehog', 'peacock', 'owl', 'rooster', 'flamingo',
  'pufferfish', 'dog', 'koi'];

function globals(t, values) {
  for (const [name, value] of Object.entries(values)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
}

test('the browser entry imports real feature modules and composes every referenced dependency', () => {
  composeTournament();
  const html = readFileSync(new URL('../../dist/tournament.html', import.meta.url), 'utf8');
  assert.match(html, /<script type="module" src="js\/tournament\/main\.js"><\/script>/);
  const compatibility = readFileSync(new URL('../../dist/js/tournament.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new Script(compatibility), 'the old URL remains valid as a classic script');
  assert.match(compatibility, /import\('\.\/tournament\/main\.js'\)/);
  for (const [name, source] of modules) {
    assert.ok(Buffer.byteLength(source) <= 80000, name);
    assert.ok(source.split('\n').length <= 800, name);
    assert.doesNotMatch(source, /\beval\s*\(|\bwith\s*\(|new Function\s*\(/, name);
    for (const [, dependency] of source.matchAll(/\bviewActions\.(\w+)\s*(?:\?\.)?\(/g)) {
      assert.equal(typeof actions[dependency], 'function', `${name}: ${dependency}`);
    }
  }
});

test('all five complete native room views render through the shared page and seat controls', t => {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      id, innerHTML: '', dataset: {}, setAttribute() {}, removeAttribute() {},
      querySelectorAll: () => [], querySelector: () => null, contains: () => false,
    });
    return elements.get(id);
  };
  const golden = JSON.parse(readFileSync(new URL('../fixtures/tournament-modules/skill-form-golden.json', import.meta.url), 'utf8'));
  globals(t, {
    document: { getElementById: element, activeElement: null, querySelectorAll: () => [], cookie: '' },
    location: { search: '', pathname: '/arena', hash: '' },
    sessionStorage: { getItem: () => null }, window: { ZOO_ROLES: golden.fixture.roles,
      createZooReminderAudio: () => ({ update() {} }) },
  });
  for (const mode of ['formal', 'player', 'judge', 'auto', 'test']) {
    composeTournament(); initializeState();
    const demos = new DemoRooms({ random: () => 0 });
    try {
      const created = demos.create();
      const selected = demos.action(created.room.id, created.session.token,
        { type: 'demo_mode', mode: mode === 'formal' ? 'judge' : mode });
      ui.room = selected.room; ui.session = created.session;
      if (mode === 'formal') {
        delete ui.room.demo;
        ui.session = { ...created.session, name: '原生裁判#1000' };
        ui.room.judgeName = ui.session.name;
        ui.room.judges = [{ name: ui.session.name }];
      }
      ui.demoRenderer = { clear() {}, render(markup) { element('app').innerHTML = markup; } };
      actions.renderContents();
      assert.match(element('app').innerHTML, /class="room-screen /, mode);
      assert.equal((element('app').innerHTML.match(/class="seat-card /g) || []).length, 8, mode);
      // Both functions originally have a local "actions" markup variable.
      // Rendering real native modules catches import/local-name collisions.
      assert.match(actions.achievementReportCardMarkup({ id: 'report', status: 'pending',
        playerName: '选手', coinCap: 18 }, true), /achievement-report-card/);
    } finally { demos.close(); }
  }
});

test('legacy wire animal identities are pinned for every recorded rules release', () => {
  for (const version of ['宗师初版手册', '0930', '1007', '1011', '1012', '1013']) {
    expectedKeys.forEach((key, index) => {
      assert.equal(animalKeyForRole(index + 1, version), key);
      assert.equal(legacyRoleIdForAnimal(key, version), index + 1);
    });
  }
  for (const version of ['unknown-future', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(animalKeyForRole(22, version), null);
    assert.equal(legacyRoleIdForAnimal('peacock', version), null);
  }
  assert.equal(animalKeyForRole(0, '1013'), null);
  assert.equal(legacyRoleIdForAnimal(null, '1013'), 0);
  assert.equal(animalRulesVersion({ rulesVersion: '1007' }), '1007');
  // Exercise actual migrated decision functions, without the extraction loader.
  composeTournament();
  ui.room = { current: { rulesVersion: '1013' } };
  assert.equal(actions.isPassiveRole(27), true);
  assert.equal(actions.isPassiveRole(22), false);
  assert.equal(actions.isArmorRequest({ payload: { copiedRoleId: 21 } }), true);
  assert.equal(actions.isArmorRequest({ roleId: 22, payload: {} }), false);
});

test('native module state initialization retains provider callbacks and isolated assets', t => {
  const elements = new Map();
  const element = id => elements.get(id) || elements.set(id, { id }).get(id);
  const callbacks = [];
  globals(t, {
    document: { getElementById: element }, location: { search: '' },
    sessionStorage: { getItem: () => null },
    window: { ZOO_ROLES: [], createZooReminderAudio: () => ({ update() {} }),
      ZooDemoClient: class { constructor(options) { callbacks.push(options); } } },
  });
  composeTournament();
  initializeState();
  assert.equal(ui.session, null);
  assert.equal(ui.room, null);
  assert.equal(ui.refreshCoinWallet, null);
  const accepted = [];
  actions.acceptRoom = (...args) => accepted.push(args);
  callbacks[0].onRoom({ id: 'simulated' });
  assert.deepEqual(accepted, [[{ id: 'simulated' }, true]]);
  assert.equal(ui.app, element('app'));
});

test('112 native animal form outputs match the frozen pre-split declarations byte for byte', t => {
  globals(t, { window: {} });
  const golden = JSON.parse(readFileSync(new URL('../fixtures/tournament-modules/skill-form-golden.json', import.meta.url), 'utf8'));
  composeTournament();
  Object.assign(ui, structuredClone(golden.fixture));
  for (const entry of golden.cases) {
    const html = actions.skillFields(entry.roleId, {}, entry.review, 'p1', entry.god);
    const actual = createHash('sha256').update(html).digest('hex');
    assert.equal(actual, entry.sha256, JSON.stringify(entry));
  }
});

for (const mode of ['formal', 'player', 'judge', 'auto', 'test']) {
  test(`${mode} uses native production draw controls and ready/cancel actions`, async t => {
    composeTournament();
    const players = Array.from({ length: 8 }, (_, index) => ({
      id: `p${index + 1}`, name: `玩家${index + 1}#1000`, seat: index + 1,
      number: index + 1, membership: 'active', connected: true,
    }));
    const dialog = { open: false, close() { this.open = false; } };
    globals(t, {
      document: { getElementById: () => dialog, querySelectorAll: () => [] },
      ZooAccount: null,
    });
    Object.assign(ui, {
      room: { id: 'module-draw', workflowVersion: 2, roundNumber: 1, phase: 'draw', players,
        current: { rulesVersion: '1013', drawStartedAt: new Date(0).toISOString(),
          picks: Object.fromEntries(players.map((player, index) => [player.id, index + 2])),
          animalRefreshOpensAt: new Date(0).toISOString(), animalRefreshes: [], animalDrawConfirmed: {} },
        animalRefresh: { available: true, remaining: 2, confirmed: false },
        ...(mode === 'formal' ? {} : { demo: { mode, viewerPlayerId: 'p1',
          refreshCoins: { simulated: true, balance: 2 },
          ...(['auto', 'test'].includes(mode) ? { observer: { view: 'player' } } : {}) } }),
      },
      session: { role: mode === 'judge' ? 'judge' : 'player', name: players[0].name }, ownedPlayerId: 'p1',
      demoSkillActorId: null, busy: false, animalRefreshSubmitting: false,
      serverInfo: { refreshCoinsEnabled: true }, refreshCoinWallet: { balance: 2 },
      refreshCoinWalletKey: '', drawFallbackStarts: new Map(), drawPlan: null, drawPlanKey: '',
      roles: expectedKeys.map((key, index) => ({ id: index + 1, name: key })),
      demoClient: { active: mode !== 'formal' }, actionQueue: Promise.resolve(),
    });
    const calls = [];
    actions.api = async (path, body) => {
      calls.push({ path, body });
      if (body.ready === false) delete ui.room.current.animalDrawConfirmed.p1;
      else ui.room.current.animalDrawConfirmed.p1 = { confirmedBy: 'player' };
      return { room: ui.room };
    };
    actions.acceptRoom = next => { ui.room = next; };
    actions.refreshEvidenceDialog = () => {};
    actions.toast = () => {};
    assert.equal(actions.animalRefreshFlow(), true);
    if (mode === 'judge') {
      assert.equal(actions.myPlayer(), undefined);
      assert.equal(actions.animalRefreshMarkup(), '');
    } else assert.match(actions.animalRefreshMarkup(), /data-action="open-animal-refresh"/);
    assert.equal(actions.animalRefreshWallet().balance, 2);
    await actions.confirmDrawAnimal('p1', true);
    if (mode !== 'auto') assert.ok(ui.room.current.animalDrawConfirmed.p1);
    await actions.confirmDrawAnimal('p1', false);
    assert.equal(ui.room.current.animalDrawConfirmed.p1, undefined);
    assert.equal(calls.length, mode === 'auto' ? 0 : 2);
    if (calls.length) assert.equal(calls[1].body.ready, false);
    assert.equal(ui.refreshCoinWallet.balance, 2, 'simulations never spend the account wallet');
  });
}

test('native SSE module keeps a public viewer selector and restores membership after reconnect', async t => {
  composeTournament();
  const sources = [], calls = [], label = {};
  class EventSource {
    static OPEN = 1;
    static CLOSED = 2;
    constructor(url) { this.url = url; this.readyState = 1; sources.push(this); }
    addEventListener() {}
    close() { this.readyState = 2; }
  }
  t.after(() => { ui.stream?.cancelRecovery?.(); ui.stream?.close(); });
  globals(t, { EventSource, document: { getElementById: () => label,
    addEventListener() {}, removeEventListener() {} } });
  const player = { id: 'p1', name: '选手#1000', seat: 1, membership: 'active', connected: false };
  Object.assign(ui, { room: { id: 'native-sse', phase: 'playing', revision: 4, players: [player] },
    session: { name: player.name, role: 'player', token: 'private-session' },
    demoClient: { active: false }, stream: null, roomStreamIds: new Map([['native-sse', 'public-viewer']]) });
  actions.api = async (path, body) => {
    calls.push({ path, body });
    return { room: { ...ui.room, revision: body ? 6 : 5,
      players: [{ ...player, connected: !!body }] } };
  };
  actions.acceptRoom = next => { ui.room = next; };
  actions.connectRoomEvents('native-sse');
  assert.match(sources[0].url, /viewer=public-viewer/);
  assert.doesNotMatch(sources[0].url, /private-session/);
  sources[0].onopen();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1].body.type, 'rejoin');
  assert.equal(ui.room.players[0].connected, true);
  assert.equal(label.textContent, '房间实时同步');
  ui.stream.cancelRecovery();
  ui.stream.close();
});

test('the actual native module dependency graph hashes, compresses and rewrites without cycles', () => {
  const source = new Map([...modules].map(([name, content]) => [`js/tournament/${name}`, Buffer.from(content)]));
  source.set('tournament.html', Buffer.from('<script type="module" src="js/tournament/main.js"></script>'));
  // The only local image URL in an entry template belongs to the original page.
  source.set('assets/illustrations/zoo-illustration.webp', Buffer.from('fixture-image'));
  const { manifest, output } = buildRelease(source, { id: 'native-modules', commit: 'test', entries: ['tournament.html'] });
  for (const name of modules.keys()) assert.ok(manifest.assets[`js/tournament/${name}`], name);
  const html = output.get('tournament.html').toString();
  assert.match(html, /js\/tournament\/main\.[a-f0-9]{12}\.js/);
  const composition = manifest.assets['js/tournament/composition.js'];
  assert.match(output.get(composition.path).toString(), /\.\/room-sync\.[a-f0-9]{12}\.js/);
  assert.ok(output.has(composition.path + '.gz'));
});
