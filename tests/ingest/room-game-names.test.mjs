import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom } from '../../lib/visibility.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { pendingGameNameChoice, gameNameChoiceMarkup, registerGameNameChoice, syncGameNamePrompt } from '../../dist/js/tournament/room-game-names.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { playerOptions } from '../../dist/js/tournament/lineup.js';
import { profileNameMarkup } from '../../dist/js/tournament/room-header.js';

const alternate = '大嘟丨木意#5624';
function fixture() {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: 'DisplayJudge#1000', role: 'judge' });
  const own = engine.createSession({ name: '木意#51658', role: 'player' });
  const other = engine.createSession({ name: 'Other#1234', role: 'player' });
  const id = engine.createRoom(judge.token, { title: 'Room display identity' }).id;
  const act = (actor, payload) => engine.action(id, actor.token,
    { revision: engine.getPrivateRoom(id).revision, ...payload });
  act(own, { type: 'join', seat: 1 }); act(other, { type: 'join', seat: 2 });
  const room = engine.getPrivateRoom(id), player = room.players[0];
  room.formalCompanion = { enabled: true, gameNames: { [player.id]: { gameName: alternate, evidenceFactId: 'capture:3' } } };
  return { engine, own, other, judge, id, playerId: player.id, act,
    choice: mode => ({ type: 'set_game_display_name', mode, gameName: alternate, evidenceFactId: 'capture:3' }),
    raw: () => engine.getPrivateRoom(id), project: viewer => projectRoom(engine.getRoom(id), viewer) };
}

test('room-only game display choice keeps account/website identity stable and defaults to website', () => {
  const f = fixture(), ownView = { playerId: f.playerId };
  const before = f.project(ownView);
  assert.equal(before.players[0].displayName, f.own.name);
  assert.equal(pendingGameNameChoice(before, ownView).gameName, alternate);
  f.act(f.own, f.choice('game'));
  for (const viewer of [ownView, { playerId: f.raw().players[1].id }, { isJudge: true }]) {
    const view = f.project(viewer);
    assert.equal(view.players[0].displayName, alternate);
    assert.equal(view.players[0].name, '木意#51658');
    assert.equal(!!view.players[0].gameNameDisplay, viewer.playerId === f.playerId);
    assert.equal(!!view.formalCompanion.gameNames[f.playerId].evidenceFactId, viewer.playerId === f.playerId);
  }
  assert.equal(f.engine.session(f.own.token).name, '木意#51658');
  assert.equal(f.raw().players[0].name, '木意#51658');
  assert.equal(pendingGameNameChoice(f.project(ownView), ownView), null);
  const revision = f.raw().revision;
  f.engine.action(f.id, f.own.token, { ...f.choice('game'), revision: revision - 1 });
  assert.equal(f.raw().revision, revision, 'exact response retry is idempotent');
  f.act(f.own, f.choice('website'));
  assert.equal(f.project(ownView).players[0].displayName, '木意#51658');
  const otherRoomId = f.engine.createRoom(f.judge.token, { title: 'Another room' }).id;
  f.engine.action(otherRoomId, f.own.token, { type: 'join', seat: 1, revision: 0 });
  const otherRoom = f.engine.getPrivateRoom(otherRoomId);
  assert.equal(otherRoom.players[0].name, '木意#51658');
  assert.equal(otherRoom.players[0].gameNameDisplay, undefined);
  assert.equal(before.players[0].gameNameDisplay, undefined, 'prior projected snapshots are immutable');
});

test('game display actions reject forged/stale identities, other seats and judge impersonation atomically', () => {
  const f = fixture();
  for (const [actor, patch] of [
    [f.own, { gameName: 'Spoofed#1111' }], [f.own, { evidenceFactId: 'stale:2' }],
    [f.own, { mode: 'rename' }], [f.own, { accountId: 'foreign' }],
    [f.own, { playerId: f.raw().players[1].id }], [f.other, {}], [f.judge, {}]
  ]) {
    const before = f.engine.serialize();
    assert.throws(() => f.act(actor, { ...f.choice('game'), ...patch }));
    assert.deepEqual(f.engine.serialize(), before);
  }
  f.act(f.own, f.choice('game'));
  f.raw().formalCompanion.gameNames[f.playerId] = { gameName: 'Different#3333', evidenceFactId: 'capture:4' };
  assert.equal(f.project({ playerId: f.playerId }).players[0].displayName, f.own.name,
    'changing real game identity returns to website name until confirmed');
  assert.equal(pendingGameNameChoice(f.project({ playerId: f.playerId }), { playerId: f.playerId }).gameName, 'Different#3333');
});

test('shared roster renders the chosen display ID, and dialog escapes both names', () => {
  const runtime = {};
  runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), runtime);
  const f = fixture(); f.act(f.own, f.choice('game'));
  const room = f.project({ playerId: f.playerId });
  const markup = runtime.ZooFormalCompanion.rosterStatusMarkup(room, { playerId: f.playerId });
  assert.match(markup, /大嘟丨木意/); assert.doesNotMatch(markup, /木意#51658/);
  assert.match(markup, /data-action="edit-game-display-name"/);
  assert.equal(runtime.ZooFormalCompanion.playerDisplayName(room, room.players[0]), alternate);
  const escape = value => String(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const dialog = gameNameChoiceMarkup({ key: 'key', websiteName: '<script>website</script>', gameName: '<img onerror="bad">' }, escape);
  assert.doesNotMatch(dialog, /<script>|<img/);
  assert.match(dialog, /仅|只影响当前房间/); assert.match(dialog, /暂不选择时继续显示网站 ID/);
  Object.assign(ui, { room, battleTagRules: { isValid: name => typeof name === 'string' && name.includes('#') } });
  actions.escapeHTML = escape;
  const previous = globalThis.ZooFormalCompanion; globalThis.ZooFormalCompanion = runtime.ZooFormalCompanion;
  try {
    assert.match(playerOptions(), /大嘟丨木意#5624/);
    assert.doesNotMatch(playerOptions(), /木意#51658/);
    const profile = profileNameMarkup(alternate);
    assert.match(profile, new RegExp(`/p/${encodeURIComponent('木意#51658')}`));
    assert.match(profile, /大嘟丨木意#5624<\/a>/);
  } finally { globalThis.ZooFormalCompanion = previous; }
});

test('all four demos share the same prompt boundary and do not invent real companion ID evidence', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const demos = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
    try {
      const created = demos.create({ accountId: 'display-demo' }), entry = demos.rooms.get(created.room.id);
      demos.action(entry.roomId, entry.session.token, { type: 'demo_mode', mode }, 'display-demo');
      for (let count = 0; count < 8; count++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = demos.snapshot(entry), playerId = room.players[0].id, isJudge = ['judge', 'auto'].includes(mode);
      assert.equal(pendingGameNameChoice(room, { playerId, isJudge }), null, `${mode}: no forged companion prompt`);
      room.formalCompanion ??= { enabled: true };
      room.formalCompanion.gameNames = { [playerId]: { gameName: alternate, evidenceFactId: 'isolated-demo:1' } };
      assert.equal(!!pendingGameNameChoice(room, { playerId, isJudge }), !isJudge,
        `${mode}: shared production dialog is personal only`);
    } finally { demos.close(); }
  }
});

test('live prompt submits current evidence, keeps default on dismiss, and can reopen to change a choice', async () => {
  const f = fixture(), handlers = {}, dialog = { open: false, innerHTML: '', showModal() { this.open = true; },
    close() { this.open = false; handlers.close({ target: this }); }, querySelector() { return this.form; } };
  const priorDocument = globalThis.document;
  globalThis.document = { addEventListener(type, handler) { handlers[type] = handler; }, getElementById: () => dialog };
  Object.assign(ui, { room: f.project({ playerId: f.playerId }), busy: false, dismissedGameNames: new Set() });
  Object.assign(actions, { myPlayer: () => ui.room.players[0], isJudge: () => false,
    escapeHTML: value => String(value).replaceAll('"', '&quot;'), toast() {},
    async act(type, payload) { f.act(f.own, { type, ...payload }); ui.room = f.project({ playerId: f.playerId }); return ui.room; } });
  try {
    registerGameNameChoice(); syncGameNamePrompt(); assert.equal(dialog.open, true);
    dialog.form = { id: 'room-game-name-form', dataset: { choiceKey: pendingGameNameChoice(ui.room, { playerId: f.playerId }).key }, closest: () => dialog };
    dialog.close(); syncGameNamePrompt(); assert.equal(dialog.open, false);
    assert.equal(f.raw().players[0].gameNameDisplay, undefined, 'dismiss leaves website default intact');
    syncGameNamePrompt(true); assert.equal(dialog.open, true);
    await handlers.submit({ target: dialog.form, submitter: { value: 'game' }, preventDefault() {} });
    assert.equal(dialog.open, false); assert.equal(ui.room.players[0].displayName, alternate);
    syncGameNamePrompt(); assert.equal(dialog.open, false, 'committed choice does not reprompt');
    handlers.click({ target: { closest: () => ({}) } }); assert.equal(dialog.open, true);
    await handlers.submit({ target: dialog.form, submitter: { value: 'website' }, preventDefault() {} });
    assert.equal(ui.room.players[0].displayName, f.own.name);
  } finally { globalThis.document = priorDocument; }
});

test('HTTP actions and refreshed room views preserve display choice for other players and judge', async t => {
  const parent = workPath('tmp', 'tests'); await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, 'room-game-names-'));
  const server = await createServer({ authEnabled: false, mengConfig: null, dataFile: join(directory, 'rooms.json'),
    sqliteFile: join(directory, 'website.sqlite'), ingestOrigin: 'http://127.0.0.1:1',
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0 });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(done => server.close(done));
    await rm(directory, { recursive: true, force: true }); });
  const engine = server.tournamentEngine, judge = engine.createSession({ name: 'DisplayJudge#1234', role: 'judge' });
  const own = engine.createSession({ name: 'Website#1234', role: 'player' });
  const other = engine.createSession({ name: 'OtherWebsite#2345', role: 'player' });
  const roomId = engine.createRoom(judge.token, { title: 'HTTP display IDs' }).id;
  for (const [index, actor] of [own, other].entries()) engine.action(roomId, actor.token,
    { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(roomId).revision });
  const room = engine.getPrivateRoom(roomId), playerId = room.players[0].id;
  room.formalCompanion = { enabled: true, gameNames: { [playerId]: { gameName: alternate, evidenceFactId: 'capture:8' } } };
  const origin = `http://127.0.0.1:${server.address().port}/api/rooms/${roomId}`;
  const response = await fetch(`${origin}/actions`, { method: 'POST', headers: {
    authorization: `Bearer ${own.token}`, 'content-type': 'application/json' }, body: JSON.stringify({
    type: 'set_game_display_name', mode: 'game', gameName: alternate, evidenceFactId: 'capture:8', revision: room.revision }) });
  assert.equal(response.status, 200); assert.equal((await response.json()).room.players[0].displayName, alternate);
  for (const actor of [own, other, judge]) {
    const response = await fetch(origin, { headers: { authorization: `Bearer ${actor.token}` } });
    assert.equal(response.status, 200); const projected = (await response.json()).room;
    assert.equal(projected.players[0].displayName, alternate, 'refresh must not erase another person’s selected display ID');
    assert.equal(projected.players[0].name, 'Website#1234');
    assert.equal(!!projected.formalCompanion.gameNames[playerId].evidenceFactId, actor === own);
  }
});
