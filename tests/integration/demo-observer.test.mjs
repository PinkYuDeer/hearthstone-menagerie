import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { ANIMAL_ROLE_COUNT, activatePassiveSkills, roleForSkill } from '../../lib/skills.mjs';

function setup(mode, seed = 49, options = {}) {
  let now = 0;
  const random = () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
  const rooms = new DemoRooms({ now: () => now, random: max => Math.floor(random() * max), ...options });
  const created = rooms.create(), id = created.room.id, token = created.session.token, entry = rooms.rooms.get(id);
  entry.engine.randomInt = max => Math.floor(random() * max);
  entry.controller.random = random;
  const action = payload => rooms.action(id, token, payload).room;
  const read = () => rooms.read(id, token).room;
  action({ type: 'demo_mode', mode });
  return { rooms, id, token, entry, action, read, tick(ms = 2000) { now += ms; return read(); } };
}

function reach(g, phase, round = 1) {
  if (g.read().demo.paused) g.action({ type: 'demo_resume' });
  for (let step = 0; step < 700; step++) {
    const room = g.read();
    assert.equal(room.demo.error, '');
    if (room.phase === phase && room.roundNumber === round) return room;
    g.tick();
  }
  assert.fail(`did not reach ${phase} in round ${round}`);
}

test('automatic and test observation use actual crowd readiness before advancing to pregame', () => {
  for (const mode of ['auto', 'test']) {
    const g = setup(mode);
    reach(g, 'pregame', 2);
    const room = g.entry.engine.getPrivateRoom(g.id);
    const shared = room.current.pickOrder.filter(id => !room.current.lockedPickIds.includes(id));
    assert.equal(shared.length, 5);
    for (const playerId of shared) {
      assert.equal(room.current.pickReady[playerId].roundNumber, 2);
      assert.equal(room.current.pickReady[playerId].roleId, room.current.picks[playerId]);
    }
    assert.equal(g.read().demo.guide, null, 'observer readiness reuses the real engine without tutorial prompts');
  }
});

test('test observation supports native crowd prepare and cancel from the selected player with exact history', () => {
  const g = setup('test');
  let room = reach(g, 'pick', 2);
  g.action({ type: 'demo_pause' });
  const playerId = room.current.pickOrder.at(-1);
  room = g.action({ type: 'demo_observer_view', playerId });
  const unavailable = new Set([...Object.values(room.current.picks), ...Object.values(room.current.bans).flat()]);
  const roleId = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).find(id => !unavailable.has(id));
  room = g.action({ type: 'pick', roleId, revision: room.revision });
  const ready = state => g.action({ type: 'confirm_pick_animal', expectedRoleId: roleId,
    draftRound: 2, ready: state, revision: g.read().revision });
  room = ready(true);
  assert.equal(room.current.pickReady[playerId].roleId, roleId);
  const confirmed = g.entry.engine.serialize();
  room = ready(false);
  assert.equal(room.current.pickReady[playerId], undefined);
  assert.equal(room.demo.paused, true);
  assert.match(room.demo.observer.previousLabel, /取消众选准备就绪/);
  room = g.action({ type: 'demo_observer_step', direction: -1 });
  assert.deepEqual(g.entry.engine.serialize(), confirmed);
  assert.equal(room.current.pickReady[playerId].roleId, roleId);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.current.pickReady[playerId], undefined);
  for (let poll = 0; poll < 3; poll++) assert.equal(g.tick().current.pickReady[playerId], undefined);
});

test('test observation starts paused with empty seats until a manual step or autoplay is requested', () => {
  const g = setup('test');
  const initial = g.read();
  assert.equal(initial.demo.paused, true);
  assert.equal(initial.players.length, 0);
  assert.equal(initial.demo.observer.nextLabel, '一键上人');
  assert.equal(initial.demo.observer.canNext, true);
  assert.equal(initial.demo.observer.canNextPage, true);
  for (let poll = 0; poll < 3; poll++) {
    const room = g.tick(10000);
    assert.equal(room.players.length, 0);
    assert.equal(room.demo.observer.stepIndex, 0);
    assert.equal(room.demo.paused, true);
  }
  assert.equal(g.action({ type: 'demo_observer_step', direction: 1 }).players.length, 8);
  assert.equal(g.read().demo.paused, true);
  const autoplay = setup('test');
  autoplay.action({ type: 'demo_resume' });
  const running = autoplay.read();
  assert.equal(running.demo.paused, false);
  assert.equal(running.players.length, 1);
});

test('automatic observation uses random animals and an auxiliary referee without tutorials', () => {
  const g = setup('auto');
  assert.equal(g.read().demo.filling, true);
  const room = reach(g, 'draw');
  assert.equal(room.demo.guide, null);
  assert.equal(room.demo.automation, null);
  assert.equal(room.demo.viewerPlayerId, null);
  assert.equal(room.demo.observer.view, 'judge');
  assert.equal(room.demo.observer.viewerRole, 'assistant');
  assert.equal(room.judges.some(judge => judge.name === '演示辅助裁判'), true);
  assert.notDeepEqual([...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]), [4, 9, 20, 6, 13, 14, 17, 15]);
  assert.throws(() => g.action({ type: 'demo_observer_view', playerId: 'judge' }), { status: 403 });
  assert.throws(() => g.action({ type: 'demo_observer_step', direction: -1 }), { status: 403 });
  assert.equal(reach(g, 'finished', 3).rounds.length, 3);
});

test('test observation can restore exact actions and phase starts, including bots and pending plans', () => {
  const g = setup('test');
  g.action({ type: 'demo_pause' });
  assert.equal(g.read().demo.observer.view, 'judge');
  const before = structuredClone(g.entry.engine.serialize());
  const next = g.read().demo.observer.nextLabel;
  const first = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(first.players.length, 8);
  assert.equal(first.demo.paused, true);
  assert.equal(first.demo.observer.previousLabel, next);
  const after = structuredClone(g.entry.engine.serialize());
  g.action({ type: 'demo_observer_step', direction: -1 });
  assert.deepEqual(g.entry.engine.serialize(), before);
  g.action({ type: 'demo_observer_step', direction: 1 });
  assert.deepEqual(g.entry.engine.serialize(), after);
  const draw = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(draw.phase, 'draw');
  assert.equal(draw.players.length, 8);
  assert.equal(draw.demo.paused, true);
  assert.equal(g.tick().demo.observer.stepIndex, draw.demo.observer.stepIndex);
  const drawState = structuredClone(g.entry.engine.serialize());
  g.action({ type: 'demo_observer_page', direction: -1 });
  assert.equal(g.read().phase, 'lobby');
  assert.equal(g.read().players.length, 0);
  g.action({ type: 'demo_observer_page', direction: 1 });
  assert.deepEqual(g.entry.engine.serialize(), drawState);
  assert.throws(() => g.action({ type: 'demo_observer_step', direction: 0 }), { status: 400 });
});

test('test views work while running and paused, enforce ownership and never expose session tokens', () => {
  const g = setup('test');
  const room = reach(g, 'draw');
  const playerId = room.players[3].id;
  const step = room.demo.observer.stepIndex;
  const player = g.action({ type: 'demo_observer_view', playerId });
  assert.equal(player.demo.viewerPlayerId, playerId);
  assert.equal(player.demo.observer.stepIndex, step);
  for (const actor of Object.values(g.entry.engine.sessions)) assert.equal(JSON.stringify(player).includes(actor.token), false);
  assert.throws(() => g.action({ type: 'demo_observer_view', playerId: 'unrelated' }), { status: 400 });
  assert.throws(() => g.rooms.action(g.id, 'unrelated-token', { type: 'demo_observer_view', playerId: 'judge' }), { status: 403 });
  const judge = g.action({ type: 'demo_observer_view', playerId: 'judge' });
  assert.equal(judge.demo.viewerPlayerId, null);
  assert.equal(judge.demo.paused, false);
  g.action({ type: 'demo_pause' });
  assert.equal(g.action({ type: 'demo_observer_view', playerId }).demo.paused, true);
});

test('test draw changes swap occupied animals and invalidate future checkpoints without changing the past', () => {
  const g = setup('test');
  const draw = g.action({ type: 'demo_observer_page', direction: 1 });
  const [a, b] = draw.players;
  const oldA = draw.current.picks[a.id], oldB = draw.current.picks[b.id];
  g.action({ type: 'demo_observer_page', direction: 1 });
  g.action({ type: 'demo_observer_page', direction: -1 });
  const changed = g.action({ type: 'demo_observer_pick', playerId: a.id, roleId: oldB });
  assert.equal(changed.current.picks[a.id], oldB);
  assert.equal(changed.current.picks[b.id], oldA);
  assert.equal(new Set(Object.values(changed.current.picks)).size, 8);
  assert.equal(g.entry.observer.history.length, g.entry.observer.index + 1);
  g.action({ type: 'demo_observer_step', direction: -1 });
  assert.equal(g.read().current.picks[a.id], oldA);
  g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(g.read().current.picks[a.id], oldB);
  const pregame = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(pregame.phase, 'pregame');
  assert.throws(() => g.action({ type: 'demo_observer_pick', playerId: a.id, roleId: oldA }), { status: 409 });
  g.action({ type: 'demo_resume' });
  assert.equal(reach(g, 'finished', 3).rounds.length, 3);
});

test('changing an animal occupied by god selects a legal replacement ability and can finish', () => {
  const g = setup('test', 67);
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  while (!room.current.god.borrowedRoleId) room = g.action({ type: 'demo_observer_step', direction: 1 });
  const previousBorrowed = room.current.god.borrowedRoleId;
  room = g.action({ type: 'demo_observer_pick', playerId: room.players[0].id, roleId: previousBorrowed });
  assert.notEqual(room.current.god.borrowedRoleId, previousBorrowed);
  assert.equal(Object.values(room.current.picks).includes(room.current.god.borrowedRoleId), false);
  g.action({ type: 'demo_resume' });
  assert.equal(reach(g, 'finished', 3).rounds.length, 3);
});

test('automatic observation retains no full historical room states', () => {
  const g = setup('auto');
  reach(g, 'finished', 3);
  assert.equal(g.entry.observer.history.length, 0);
  assert.equal(g.entry.observer.historyBytes, 0);
  assert.equal(g.read().demo.observer.canPrevious, false);
});

test('test observation confirms native and copied Ren plus spider final checks before entering settlement', () => {
  const g = setup('test');
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  const [rooster, parrot, spider] = room.players;
  for (const [player, roleId] of [[rooster, 24], [parrot, 7], [spider, 18]]) {
    room = g.action({ type: 'demo_observer_pick', playerId: player.id, roleId });
  }
  room = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'pregame');
  room = g.action({ type: 'demo_observer_view', playerId: parrot.id });
  room = g.action({ type: 'request_skill', payload: { mode: 'copy', targetId: rooster.id }, revision: room.revision });
  const copyId = room.current.skills.find(request => request.playerId === parrot.id && request.kind === 'copy').id;
  room = g.action({ type: 'demo_observer_view', playerId: 'judge' });
  g.action({ type: 'resolve_skill', requestId: copyId, approved: true, revision: room.revision });
  g.action({ type: 'demo_resume' });
  const settled = reach(g, 'settlement');
  const current = g.entry.engine.getPrivateRoom(g.id);
  const checks = postgamePreparation(current).combatChecks;
  assert.equal(checks.length, 3);
  assert.ok(checks.every(check => check.status === 'approved'));
  assert.equal(roleForSkill(current, current.current.skills.find(request => request.id === checks.find(check => check.playerId === parrot.id).skillRequestId)), 24);
  assert.equal(settled.demo.error, '');
  assert.ok(g.entry.observer.history.some(checkpoint => checkpoint.label.includes('登记局后战斗核对')));
  assert.ok(g.entry.observer.history.some(checkpoint => checkpoint.label.includes('裁判确认局后战斗核对')));
});

test('automatic and test observation register and confirm a champion with no remaining armor', () => {
  for (const mode of ['auto', 'test']) {
    const g = setup(mode);
    for (let count = 0; count < 8; count++) g.entry.controller.fillSeat(g.id, g.token);
    const room = g.entry.engine.getPrivateRoom(g.id), ids = room.players.map(player => player.id);
    room.phase = 'playing';
    room.current.picks = Object.fromEntries(ids.map((id, index) => [id, index === 0 ? 24 : 2]));
    activatePassiveSkills(room);
    room.current.rankings = [...ids];
    room.current.eliminationRounds = Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index]));
    room.phase = 'postgame';
    g.entry.controller.random = () => 0;
    g.entry.observer.pendingPlan = null;
    g.entry.filling = false;
    g.action({ type: 'demo_resume' });
    const settled = reach(g, 'settlement');
    const current = g.entry.engine.getPrivateRoom(g.id);
    const check = postgamePreparation(current).armorChecks[0];
    assert.equal(check.status, 'approved');
    assert.equal(check.armor, 0);
    assert.equal(check.gameRound, 20);
    const report = current.current.battleReports.find(item => item.id === check.reportId);
    assert.equal(report.submittedBy.playerId, ids[0], 'observers keep the simulated player as report author');
    assert.equal(settled.demo.error, '');
    if (mode === 'test') {
      assert.ok(g.entry.observer.history.some(checkpoint => checkpoint.label.includes('登记夺冠护甲（有甲或无甲）')));
      assert.ok(g.entry.observer.history.some(checkpoint => checkpoint.label.includes('裁判确认技能战斗')));
    }
  }
});

test('test history enforces both count and serialized byte budgets and removes unavailable undo controls', () => {
  const g = setup('test', 49, { maxObserverHistory: 3, maxObserverHistoryBytes: 24000 });
  g.action({ type: 'demo_pause' });
  for (let step = 0; step < 8; step++) {
    g.action({ type: 'demo_observer_step', direction: 1 });
    assert.ok(g.entry.observer.history.length <= 3);
    assert.ok(g.entry.observer.historyBytes <= 24000);
    assert.equal(g.entry.observer.history.every(item => item.data == null || typeof item.data === 'string'), true);
  }
  while (g.read().demo.observer.canPrevious) g.action({ type: 'demo_observer_step', direction: -1 });
  const earliest = g.read().demo.observer.stepIndex;
  assert.ok(earliest > 0, 'oldest checkpoints were released');
  assert.equal(g.action({ type: 'demo_observer_step', direction: -1 }).demo.observer.stepIndex, earliest);
  const tiny = setup('test', 49, { maxObserverHistoryBytes: 1 });
  tiny.action({ type: 'demo_pause' });
  const tinyRoom = tiny.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(tiny.entry.observer.historyBytes, 0);
  assert.equal(tinyRoom.demo.observer.canPrevious, false);
  assert.equal(tinyRoom.demo.observer.canPreviousPage, false);
});

test('automatic draw keeps the formal reveal and eight ready confirmations while page navigation can skip time', () => {
  const g = setup('auto');
  const draw = reach(g, 'draw');
  const step = draw.demo.observer.stepIndex;
  assert.equal(draw.demo.observer.drawRemainingMs, 7200);
  assert.deepEqual(draw.current.animalRefreshes, []);
  assert.deepEqual(draw.current.animalDrawConfirmed, {});
  assert.equal(g.tick(7199).demo.observer.stepIndex, step);
  const revealed = g.tick(1);
  assert.equal(revealed.phase, 'draw');
  assert.equal(revealed.demo.observer.stepIndex, step + 1);
  assert.equal(Object.keys(revealed.current.animalDrawConfirmed).length, 1);
  for (let confirmed = 2; confirmed <= 8; confirmed++) {
    const room = g.tick(650);
    assert.equal(room.phase, 'draw');
    assert.equal(Object.keys(room.current.animalDrawConfirmed).length, confirmed);
  }
  assert.ok(g.tick(650).current.god.borrowedRoleId);
  assert.equal(g.tick(650).phase, 'pregame');
  const t = setup('test');
  assert.equal(t.action({ type: 'demo_observer_page', direction: 1 }).phase, 'draw');
  assert.equal(t.action({ type: 'demo_observer_page', direction: 1 }).phase, 'pregame');
});

test('native test refresh uses real receipts and restores its remaining animation without altering history', () => {
  const g = setup('test');
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  const playerId = room.players[0].id;
  const originalRoleId = room.current.picks[playerId];
  const native = payload => g.action({ revision: g.read().revision, ...payload });
  g.action({ type: 'demo_observer_view', playerId });
  assert.throws(() => native({ type: 'refresh_animal', operationId: 'observer-early-refresh', expectedRoleId: originalRoleId }), { status: 409 });
  assert.throws(() => native({ type: 'confirm_draw_animal', expectedRoleId: originalRoleId }), { status: 409 });
  g.tick(7200);
  room = native({ type: 'refresh_animal', operationId: 'observer-native-refresh', expectedRoleId: originalRoleId });
  const receipt = room.current.animalRefreshes[0];
  assert.equal(receipt.playerId, playerId);
  assert.equal(receipt.fromRoleId, originalRoleId);
  assert.equal(receipt.toRoleId, room.current.picks[playerId]);
  assert.equal(receipt.cost, 1);
  assert.notEqual(receipt.toRoleId, originalRoleId);
  assert.equal(room.demo.observer.drawRemainingMs, 2800);
  assert.equal(room.demo.paused, true);
  const refreshed = structuredClone(g.entry.engine.serialize());
  const confirm = () => native({ type: 'confirm_draw_animal', expectedRoleId: receipt.toRoleId });
  assert.throws(confirm, { status: 409 });
  assert.equal(g.tick(2799).demo.observer.drawRemainingMs, 1);
  assert.throws(confirm, { status: 409 });
  g.tick(1);
  assert.equal(confirm().current.animalDrawConfirmed[playerId].confirmedBy, 'player');
  g.tick(10000);
  room = g.action({ type: 'demo_observer_step', direction: -1 });
  assert.deepEqual(g.entry.engine.serialize(), refreshed);
  assert.equal(room.demo.observer.drawRemainingMs, 2800);
  assert.throws(confirm, { status: 409 }, 'undo restores the original reveal duration against the current fake time');
  g.tick(2800);
  room = confirm();
  assert.equal(room.current.animalDrawConfirmed[playerId].confirmedBy, 'player');
  g.action({ type: 'demo_observer_view', playerId: 'judge' });
  room = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'pregame');
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 8);
  assert.deepEqual(room.current.animalRefreshes, [receipt]);
});

test('explicit test steps skip the reveal clock while keeping native draw confirmations valid', () => {
  const g = setup('test');
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  const drawn = structuredClone(g.entry.engine.serialize());
  assert.equal(room.demo.observer.drawRemainingMs, 7200);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 1);
  assert.equal(room.demo.observer.drawRemainingMs, 0);
  const ready = structuredClone(g.entry.engine.serialize());
  g.tick(20000);
  room = g.action({ type: 'demo_observer_step', direction: -1 });
  assert.equal(room.demo.observer.drawRemainingMs, 7200);
  assert.deepEqual(g.entry.engine.serialize(), drawn);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.demo.observer.drawRemainingMs, 0);
  assert.deepEqual(g.entry.engine.serialize(), ready);
});

test('arbitrary test animal swaps require the changed seats to confirm their new animals again', () => {
  const g = setup('test');
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  for (let index = 0; index < 8; index++) room = g.action({ type: 'demo_observer_step', direction: 1 });
  const [first, second] = room.players;
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 8);
  room = g.action({ type: 'demo_observer_pick', playerId: first.id, roleId: room.current.picks[second.id] });
  assert.equal(room.current.animalDrawConfirmed[first.id], undefined);
  assert.equal(room.current.animalDrawConfirmed[second.id], undefined);
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 6);
  room = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'pregame');
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 8);
});

test('failed god replacement rolls back every animal selection and leaves history intact', () => {
  const g = setup('test');
  let room = g.action({ type: 'demo_observer_page', direction: 1 });
  while (!room.current.god.borrowedRoleId) room = g.action({ type: 'demo_observer_step', direction: 1 });
  const before = g.entry.engine.serialize(), history = [...g.entry.observer.history], next = g.read().demo.observer.nextLabel;
  const act = g.entry.controller.act.bind(g.entry.controller);
  g.entry.controller.act = (...args) => {
    if (args[2].type === 'choose_god_role') throw new Error('replacement failed');
    return act(...args);
  };
  assert.throws(() => g.action({ type: 'demo_observer_pick', playerId: room.players[0].id, roleId: room.current.god.borrowedRoleId }), /replacement failed/);
  assert.deepEqual(g.entry.engine.serialize(), before);
  assert.deepEqual(g.entry.observer.history, history);
  assert.equal(g.read().demo.observer.nextLabel, next);
});

test('random seating intervals strictly accelerate even when random jitter rises', () => {
  const g = setup('auto');
  g.entry.observer.random = (() => { let high = false; return () => { high = !high; return high ? 0 : 0.99; }; })();
  const delays = [];
  for (let index = 0; index < 7; index++) {
    const room = index === 0 ? g.read() : g.tick();
    assert.equal(room.phase, 'lobby');
    delays.push(room.demo.nextInMs);
  }
  for (let index = 1; index < delays.length; index++) assert.ok(delays[index] < delays[index - 1], delays.join(','));
});

test('test next step starts with one-click seating and includes identity and symbiosis operations', () => {
  const g = setup('test');
  // No initial poll or pause is needed before the first manual action.
  let room = g.rooms.snapshot(g.entry);
  assert.equal(room.players.length, 0);
  assert.equal(room.demo.observer.canNext, true);
  assert.equal(room.demo.observer.canNextPage, true);
  assert.equal(room.demo.observer.nextLabel, '一键上人');
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.phase, 'lobby');
  assert.equal(room.players.length, 8);
  assert.match(room.demo.observer.nextLabel, /抽签/);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.phase, 'draw');
  for (let confirmed = 0; confirmed < 8; confirmed++) {
    assert.match(room.demo.observer.nextLabel, /准备就绪/);
    room = g.action({ type: 'demo_observer_step', direction: 1 });
    assert.equal(Object.keys(room.current.animalDrawConfirmed).length, confirmed + 1);
  }
  assert.match(room.demo.observer.nextLabel, /上帝选择借用动物/);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.ok(room.current.god.borrowedRoleId);
  assert.match(room.demo.observer.nextLabel, /确认身份/);
  room = g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(room.phase, 'pregame');
  const labels = [];
  for (let step = 0; room.phase !== 'finished' && step < 700; step++) {
    assert.equal(room.demo.observer.canNext, true, `${room.roundNumber}:${room.phase}`);
    assert.equal(room.demo.observer.canNextPage, true);
    assert.notEqual(room.demo.observer.nextLabel, '等待可执行操作');
    labels.push(room.demo.observer.nextLabel);
    room = g.action({ type: 'demo_observer_step', direction: 1 });
  }
  assert.ok(labels.some(label => label.includes('上帝确认共生对象')));
  assert.equal(room.phase, 'finished');
  assert.equal(room.demo.observer.canNext, false);
  assert.equal(room.demo.observer.canNextPage, false);
});

test('test next page visits every match phase through BO3 even without postgame abilities', () => {
  for (const seed of [49, 67, 103]) {
    const g = setup('test', seed);
    let room = g.rooms.snapshot(g.entry);
    const pages = [`${room.roundNumber}:${room.phase}`];
    for (let page = 0; room.phase !== 'finished' && page < 30; page++) {
      assert.equal(room.demo.observer.canNextPage, true);
      room = g.action({ type: 'demo_observer_page', direction: 1 });
      assert.equal(room.demo.error, '');
      pages.push(`${room.roundNumber}:${room.phase}`);
    }
    assert.deepEqual(pages, ['1:lobby', '1:draw', '1:pregame', '1:playing', '1:postgame', '1:settlement',
      '2:ban', '2:pick', '2:pregame', '2:playing', '2:postgame', '2:settlement',
      '3:ban', '3:pick', '3:pregame', '3:playing', '3:postgame', '3:settlement', '3:finished']);
    assert.equal(room.demo.observer.canNext, false);
    assert.equal(room.demo.observer.canNextPage, false);
    const final = g.entry.engine.serialize();
    g.action({ type: 'demo_observer_step', direction: 1 });
    g.action({ type: 'demo_observer_page', direction: 1 });
    assert.deepEqual(g.entry.engine.serialize(), final);
    const back = g.action({ type: 'demo_observer_page', direction: -1 });
    assert.equal(back.phase, 'settlement');
    assert.equal(back.demo.observer.canNext, true);
    assert.equal(back.demo.observer.canNextPage, true);
  }
});

test('every test page remains frozen across delayed polls and perspective changes until explicitly advanced', () => {
  const g = setup('test');
  let room = g.read();
  for (let page = 0; page < 25; page++) {
    assert.equal(room.demo.paused, true);
    const before = g.entry.engine.serialize();
    const phase = room.phase, round = room.roundNumber, step = room.demo.observer.stepIndex;
    if (room.players.length) {
      g.action({ type: 'demo_observer_view', playerId: room.players[0].id });
      g.action({ type: 'demo_observer_view', playerId: 'judge' });
    }
    for (let poll = 0; poll < 4; poll++) {
      room = g.tick(10000);
      assert.equal(room.phase, phase);
      assert.equal(room.roundNumber, round);
      assert.equal(room.demo.observer.stepIndex, step);
      assert.deepEqual(g.entry.engine.serialize(), before);
    }
    if (phase === 'finished') return;
    room = g.action({ type: 'demo_observer_page', direction: 1 });
  }
  assert.fail('test navigation must reach completion');
});

test('native test actions use the selected identity and preserve skill choices, approvals and undo history', () => {
  const g = setup('test');
  const native = payload => g.action({ revision: g.read().revision, ...payload });
  let room = g.action({ type: 'demo_observer_step', direction: 1 });
  room = native({ type: 'draw' });
  const source = room.players[0];
  room = g.action({ type: 'demo_observer_pick', playerId: source.id, roleId: 16 });
  const target = room.players.find(player => player.id !== source.id && room.current.picks[player.id] !== 11);
  const borrowed = Array.from({ length: 23 }, (_, i) => i + 1).find(id => !Object.values(room.current.picks).includes(id));
  room = native({ type: 'choose_god_role', roleId: borrowed });
  assert.equal(room.current.god.borrowedRoleId, borrowed);
  g.tick(7200);
  for (const player of room.players) {
    g.action({ type: 'demo_observer_view', playerId: player.id });
    room = native({ type: 'confirm_draw_animal', expectedRoleId: room.current.picks[player.id] });
  }
  g.action({ type: 'demo_observer_view', playerId: 'judge' });
  room = native({ type: 'advance' });
  assert.equal(room.phase, 'pregame');
  g.action({ type: 'demo_observer_view', playerId: source.id });
  assert.throws(() => native({ type: 'request_skill', playerId: target.id, payload: { targetId: source.id } }), { status: 403 });
  const initialArmorByPlayer = Object.fromEntries(room.players.map(player => [player.id, player.id === target.id ? 10 : 0]));
  room = native({ type: 'request_skill', payload: { armorBased: true, initialArmorByPlayer } });
  const request = room.current.skills.find(item => item.playerId === source.id && item.status === 'pending');
  assert.deepEqual(request.payload.initialArmorByPlayer, initialArmorByPlayer);
  assert.equal(room.demo.paused, true);
  const submitted = g.entry.engine.serialize();
  g.action({ type: 'demo_observer_step', direction: -1 });
  assert.equal(g.entry.engine.getPrivateRoom(g.id).current.skills.some(item => item.id === request.id), false);
  g.action({ type: 'demo_observer_step', direction: 1 });
  assert.deepEqual(g.entry.engine.serialize(), submitted);
  assert.throws(() => native({ type: 'resolve_skill', requestId: request.id, approved: true }), { status: 403 });
  g.action({ type: 'demo_observer_view', playerId: 'judge' });
  room = native({ type: 'acknowledge_skill', requestId: request.id });
  assert.equal(room.current.skills.find(item => item.id === request.id).status, 'approved');
  room = g.action({ type: 'demo_observer_page', direction: 1 });
  assert.equal(room.phase, 'playing');
  room = native({ type: 'bind_god', playerId: target.id, gameRound: 8 });
  assert.equal(room.current.god.boundPlayerId, target.id);
  const before = g.entry.engine.serialize();
  room = native({ type: 'record_elimination', playerId: source.id });
  assert.equal(room.current.rankings[7], source.id);
  g.action({ type: 'demo_observer_step', direction: -1 });
  assert.deepEqual(g.entry.engine.serialize(), before);
  g.action({ type: 'demo_observer_step', direction: 1 });
  assert.equal(g.read().current.rankings[7], source.id);
  g.action({ type: 'demo_resume' });
  assert.equal(reach(g, 'finished', 3).rounds.length, 3);
});

test('native test fractional settlement corrections truncate redo and automatically pause a running simulation', () => {
  const g = setup('test');
  let room = reach(g, 'settlement');
  const source = room.players[0];
  room = g.action({ type: 'adjust', playerId: source.id, value: -5.25, note: '小数修正一次', revision: room.revision });
  assert.equal(room.current.adjustments[source.id], -5.25);
  assert.equal(room.demo.paused, true);
  const historyIndex = room.demo.observer.stepIndex;
  g.action({ type: 'demo_observer_step', direction: -1 });
  room = g.read();
  room = g.action({ type: 'adjust', playerId: source.id, value: -10.125, note: '小数修正两次', revision: room.revision });
  assert.equal(room.current.adjustments[source.id], -10.125);
  assert.equal(room.demo.observer.stepIndex, historyIndex);
  assert.equal(g.entry.observer.history.length, g.entry.observer.index + 1);
});
