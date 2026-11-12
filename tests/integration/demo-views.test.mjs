import test from 'node:test';
import assert from 'node:assert/strict';
import { DemoRooms } from '../../lib/demo-rooms.mjs';
import { ANIMAL_ROLE_COUNT, activatePassiveSkills, runtimeSkillEffect } from '../../lib/skills.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

function setup(mode, seed = 29) {
  let now = 0, randomSeed = seed;
  const random = () => {
    randomSeed = Math.imul(randomSeed, 1664525) + 1013904223 >>> 0;
    return randomSeed / 4294967296;
  };
  const rooms = new DemoRooms({ now: () => now, random: max => Math.floor(random() * max) });
  const demo = rooms.create(), id = demo.room.id, token = demo.session.token;
  const entry = rooms.rooms.get(id);
  entry.engine.randomInt = max => Math.floor(random() * max);
  entry.controller.random = random;
  const action = payload => rooms.action(id, token, payload).room;
  const read = () => rooms.read(id, token).room;
  if (mode) action({ type: 'demo_mode', mode });
  return { rooms, entry, action, read, id, token, tick(ms = 2000) { now += ms; return read(); } };
}

function draftChoices(room, playerId) {
  const unavailable = new Set([
    ...Object.entries(room.current.picks).filter(([id]) => id !== playerId).map(([, role]) => role),
    ...Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, roles]) => roles),
  ]);
  const available = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter(role => !unavailable.has(role));
  const roles = [...(room.current.bans[playerId] ?? [])];
  const roleId = room.current.picks[playerId] ?? available.find(role => ![8, 9].includes(role) && !roles.includes(role));
  const count = room.current.banOrder.indexOf(playerId) + 1;
  for (const role of available) {
    if (roles.length === count) break;
    if (role !== roleId && !roles.includes(role)) roles.push(role);
  }
  return { roleId, roles };
}

function ownBanLesson(g, roundNumber = 2) {
  return finish(g, room => room.roundNumber === roundNumber && room.phase === 'ban'
    && room.demo.guide?.manualDraft && room.demo.guide.playerId === (roundNumber === 2
      ? room.current.pickOrder[0] : g.entry.openingPlayerId)).room;
}

function manualPickRole(room) {
  const guide = room.demo.guide;
  const unavailable = new Set([...Object.values(room.current.picks), ...Object.values(room.current.bans).flat()]);
  return guide.targetRoleId ?? room.current.picks[guide.playerId]
    ?? Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).find(role => ![8, 9].includes(role) && !unavailable.has(role));
}

function refreshPractice(g, room) {
  assert.equal(room.demo.guide.kind, 'refresh');
  assert.equal(room.demo.automation.manual, true);
  if (room.demo.guide.step === 'refresh') {
    room = g.tick(Math.max(0, Date.parse(room.animalRefresh.opensAt) - g.entry.engine.animalRefreshNow()));
    room = g.action({ type: 'refresh_animal', operationId: `tutorial-refresh-${room.id}`,
      expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
  }
  assert.equal(room.demo.guide.step, 'ready');
  room = g.tick(Math.max(0, Date.parse(room.animalRefresh.opensAt) - g.entry.engine.animalRefreshNow()));
  return g.action({ type: 'confirm_draw_animal', expectedRoleId: room.current.picks[room.demo.viewerPlayerId], revision: room.revision });
}

function pickLesson(g, selectionPractice) {
  return finish(g, room => room.roundNumber === 2 && room.phase === 'pick'
    && room.demo.guide?.manualPick && room.demo.guide.selectionPractice === selectionPractice).room;
}

function chooseOpeningDeerTarget(g, targetNumber) {
  const room = finish(g, current => current.roundNumber === 1 && current.phase === 'pregame'
    && current.demo.guide?.kind === 'player' && current.demo.guide.step === 'operate'
    && current.demo.guide.roleId === 4).room;
  return g.action({ type: 'request_skill', payload: { targetId: room.players.find(player => player.number === targetNumber).id },
    revision: room.revision });
}

function finish(g, stopWhen = room => room.phase === 'finished') {
  let room = g.read();
  if (room.demo.observer && room.demo.paused) room = g.action({ type: 'demo_resume' });
  const manual = [], actions = [], drafts = [], fast = [], observations = [];
  for (let step = 0; step < 1200; step++) {
    assert.equal(room.demo.error, '', `round ${room.roundNumber}, ${room.phase}, ${JSON.stringify(room.demo.guide)}`);
    if (stopWhen(room)) return { room, manual, actions, drafts, fast, observations };
    if (['auto', 'test'].includes(room.demo.mode)) {
      assert.equal(room.demo.guide, null, 'observer modes never expose tutorial prompts');
      assert.equal(room.demo.automation, null, 'observer modes progress on the server without client choreography');
      assert.ok(room.demo.observer, 'the observer controls remain available throughout the match');
      observations.push({ phase: room.phase, round: room.roundNumber, viewerPlayerId: room.demo.viewerPlayerId,
        observer: room.demo.observer });
      room = g.tick();
      continue;
    }
    const operation = room.demo.automation;
    if (!operation) {
      if (room.phase === 'lobby' && !room.demo.filling && room.players.length < 8 && !room.demo.guide) g.action({ type: 'demo_fill' });
      room = g.tick();
      assert.ok(room.demo.automation || !room.demo.waiting || room.demo.guide?.waiting,
        `no legal continuation in ${room.phase}: ${JSON.stringify(room.demo)}`);
      continue;
    }
    const repeated = g.read().demo.automation;
    assert.deepEqual(repeated, operation, 'polling preserves the exact planned operation');
    observations.push({ phase: room.phase, round: room.roundNumber, viewerPlayerId: room.demo.viewerPlayerId,
      guide: room.demo.guide, operation });
    if (room.demo.guide?.kind === 'draft') drafts.push({ round: room.roundNumber, action: room.demo.guide.actionType,
      playerId: room.demo.guide.playerId, manualDraft: !!room.demo.guide.manualDraft, manualPick: !!room.demo.guide.manualPick,
      selectionPractice: room.demo.guide.selectionPractice, manual: operation.manual });
    if (operation.fast) fast.push(operation);
    if (operation.manual) {
      manual.push({ ...operation, phase: room.phase, round: room.roundNumber });
      room = room.demo.guide?.kind === 'refresh' ? refreshPractice(g, room)
        : room.demo.guide?.manualDraft && room.demo.guide.step === 'operate'
        ? g.action({ type: 'stage_draft', playerId: room.demo.guide.playerId,
          ...draftChoices(room, room.demo.guide.playerId), confirmed: true, revision: room.revision })
        : room.demo.guide?.manualPick && room.demo.guide.step === 'operate'
        ? g.action({ type: 'pick', playerId: room.demo.guide.playerId, roleId: manualPickRole(room), revision: room.revision })
        : room.demo.guide?.manualPick && room.demo.guide.step === 'ready'
        ? confirmCrowdPick(g, room)
        : room.demo.guide?.kind === 'orientation' && room.demo.guide.step === 'seats'
        ? g.action({ type: 'join', seat: 7, revision: room.revision })
        : room.demo.guide?.kind === 'orientation' && room.demo.guide.step === 'fill'
        ? g.action({ type: 'demo_fill' })
        : room.demo.mode === 'judge' && room.demo.guide?.kind === 'orientation' && room.demo.guide.step === 'room-setup'
        ? g.action({ type: 'draw', revision: room.revision })
        : room.demo.mode === 'judge' && room.demo.guide?.kind === 'god' && room.demo.guide.step === 'operate' && room.phase === 'draw'
        ? g.action({ type: 'choose_god_role', roleId: room.demo.guide.payload.roleId, revision: room.revision })
        : room.demo.mode === 'judge' && room.demo.guide?.kind === 'orientation' && room.demo.guide.step === 'identities-confirm'
        ? g.action({ type: 'advance', revision: room.revision })
        : room.demo.guide?.kind === 'settlement' && room.demo.guide.step === 'adjustment'
        ? g.action({ type: 'adjust', playerId: room.demo.guide.playerId, value: -3, note: '违规一次', revision: room.revision })
        : ['guide', 'bot'].includes(operation.kind) ? g.action({ type: 'demo_next', guideKey: operation.guideKey || operation.key })
        : g.action({ ...operation.payload, revision: room.revision });
    } else room = g.action({ type: 'demo_auto', automationKey: operation.key });
    actions.push(operation.payload?.type || 'guide');
    room = g.tick();
  }
  assert.fail(`demo stalled: ${JSON.stringify({ phase: room.phase, round: room.roundNumber, demo: room.demo })}`);
}

function confirmCrowdPick(g, room) {
  return g.action({ type: 'confirm_pick_animal', playerId: room.demo.guide.playerId,
    draftRound: room.roundNumber, expectedRoleId: room.current.picks[room.demo.guide.playerId], revision: room.revision });
}

test('player and referee tutorials submit final Ren checks as their actual simulated identities', () => {
  for (const mode of ['player', 'judge']) {
    const g = setup(mode);
    for (let count = 0; count < 8; count++) g.entry.controller.fillSeat(g.id, g.token);
    const current = g.entry.engine.getPrivateRoom(g.id), ids = current.players.map(player => player.id);
    current.phase = 'playing';
    current.current.picks = Object.fromEntries(ids.map((id, index) => [id, [24, 5, 11, 2, 5, 11, 2, 5][index]]));
    activatePassiveSkills(current);
    current.current.rankings = [...ids];
    current.current.eliminationRounds = Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index]));
    current.phase = 'postgame';
    g.entry.openingPlayerId = g.entry.viewerPlayerId = ids[0];
    const check = postgamePreparation(current).combatChecks[0];
    const room = g.action({ type: 'submit_postgame_combat_check', skillRequestId: check.skillRequestId,
      noTrigger: true, revision: current.revision });
    const saved = g.entry.engine.getPrivateRoom(g.id).current.postgameCombatChecks[0];
    assert.equal(saved.submittedBy.role, mode);
    assert.equal(saved.submittedBy.playerId, mode === 'player' ? ids[0] : null);
    assert.equal(saved.status, mode === 'player' ? 'pending' : 'approved');
    assert.equal(room.demo.error, '');
    if (mode === 'player') {
      assert.equal(room.demo.automation.payload.type, 'resolve_postgame_combat_check');
      g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
      assert.equal(postgamePreparation(g.entry.engine.getPrivateRoom(g.id)).combatReady, true);
    }
    const champion = g.entry.engine.getPrivateRoom(g.id);
    const armorCheck = postgamePreparation(champion).armorChecks[0];
    const armor = mode === 'player' ? 0 : 3;
    const registered = g.action({ type: 'record_skill_battle', skillRequestId: armorCheck.skillRequestId,
      metric: 'armored_win', gameRound: armorCheck.gameRound, armor, revision: champion.revision });
    const armorReport = g.entry.engine.getPrivateRoom(g.id).current.battleReports.at(-1);
    assert.equal(armorReport.submittedBy.role, mode);
    assert.equal(armorReport.submittedBy.playerId, mode === 'player' ? ids[0] : null);
    assert.equal(armorReport.armor, armor);
    assert.equal(armorReport.status, mode === 'player' ? 'pending' : 'approved');
    if (mode === 'player') {
      assert.equal(registered.demo.automation.payload.type, 'resolve_skill_battle');
      g.action({ type: 'demo_auto', automationKey: registered.demo.automation.key });
    }
    assert.equal(postgamePreparation(g.entry.engine.getPrivateRoom(g.id)).armorReady, true);
  }
});

test('player tutorial seat moves and swaps use the temporary player identity without changing the guide', () => {
  const g = setup('player');
  let room = g.action({ type: 'demo_next', guideKey: g.read().demo.guide.key });
  room = g.action({ type: 'join', seat: 7, revision: room.revision });
  const me = structuredClone(room.players[0]), fillGuide = structuredClone(room.demo.guide);
  const botToken = g.entry.controller.botToken(g.entry.engine.getPrivateRoom(g.id), me.id);
  room = g.action({ type: 'move_seat', seat: 2, revision: room.revision });
  assert.equal(room.players.length, 1);
  assert.equal(room.players[0].id, me.id);
  assert.equal(room.players[0].name, me.name);
  assert.equal(room.players[0].seat, 2);
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.deepEqual(room.demo.guide, fillGuide);
  assert.equal(g.entry.openingPlayerId, me.id);
  assert.equal(g.entry.engine.demoOpeningPlayerId, me.id);
  assert.equal(g.entry.controller.botToken(g.entry.engine.getPrivateRoom(g.id), me.id), botToken);
  for (let poll = 0; poll < 3; poll++) {
    room = g.tick();
    assert.equal(room.players[0].seat, 2);
    assert.deepEqual(room.demo.guide, fillGuide);
  }
  g.action({ type: 'demo_fill' });
  for (let count = 2; count <= 8; count++) room = g.tick();
  const other = structuredClone(room.players.find(player => player.id !== me.id));
  const readyGuide = structuredClone(room.demo.guide);
  room = g.action({ type: 'move_seat', seat: other.seat, revision: room.revision });
  assert.equal(room.players.find(player => player.id === me.id).seat, other.seat);
  assert.equal(room.players.find(player => player.id === other.id).seat, 2);
  assert.deepEqual(room.demo.guide, readyGuide);
  assert.equal(room.demo.viewerPlayerId, me.id);
  const unchanged = JSON.stringify(g.entry.engine.getPrivateRoom(g.id));
  assert.throws(() => g.action({ type: 'move_seat', playerId: other.id, seat: 7, revision: room.revision }), { status: 403 });
  assert.equal(JSON.stringify(g.entry.engine.getPrivateRoom(g.id)), unchanged);
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.phase, 'draw');
  assert.equal(room.players.find(player => player.id === me.id).number, 1);
  assert.equal(room.current.picks[me.id], 2, 'moving seats preserves the first draw before refreshing into a deer');
});

test('player tutorial name changes and leaving affect only the current simulated player', () => {
  const g = setup('player');
  let room = g.action({ type: 'demo_next', guideKey: g.read().demo.guide.key });
  room = g.action({ type: 'join', seat: 1, revision: room.revision });
  const me = room.players[0], guide = structuredClone(room.demo.guide);
  g.entry.controller.fillSeat(g.id, g.token, 2);
  room = g.read();
  const other = room.players.find(player => player.id !== me.id);
  const unchanged = JSON.stringify(g.entry.engine.getPrivateRoom(g.id));
  assert.throws(() => g.action({ type: 'rename', playerId: other.id, name: '其他名字#1234', revision: room.revision }), { status: 403 });
  assert.throws(() => g.action({ type: 'leave', playerId: other.id, revision: room.revision }), { status: 403 });
  assert.equal(JSON.stringify(g.entry.engine.getPrivateRoom(g.id)), unchanged);
  room = g.action({ type: 'rename', playerId: me.id, name: '新的临时名#1234', revision: room.revision });
  assert.equal(room.players.find(player => player.id === me.id).name, '新的临时名#1234');
  assert.equal(room.players.find(player => player.id === other.id).name, other.name);
  assert.deepEqual(room.demo.guide, guide);
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(g.entry.engine.session(g.token).role, 'judge', 'the tutorial controller stays a judge');
  room = g.action({ type: 'leave', revision: room.revision });
  assert.equal(room.players.some(player => player.id === me.id), false);
  assert.equal(room.players.some(player => player.id === other.id), true);
});

test('a new demonstration waits for a valid view choice and cannot change views mid-match', () => {
  const g = setup();
  assert.equal(g.read().demo.mode, null);
  assert.equal(g.read().demo.automation, null);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_mode', mode: 'invalid' }), { status: 400 });
  assert.equal(g.action({ type: 'demo_mode', mode: 'player' }).demo.mode, 'player');
  finish(g, room => room.phase === 'draw');
  assert.throws(() => g.action({ type: 'demo_mode', mode: 'judge' }), { status: 409 });
});

test('judge onboarding waits for start, then fills all eight seats without joining or fixing a visitor identity', () => {
  const g = setup('judge');
  let room = g.read();
  const start = structuredClone(room.demo.guide);
  assert.equal(start.kind, 'orientation');
  assert.equal(start.step, 'start');
  assert.equal(start.actionType, null);
  assert.equal(start.waiting, false);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.viewerPlayerId, null);
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.equal(room.players.length, 0);
    assert.deepEqual(room.demo.guide, start);
  }
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (const type of ['draw', 'advance', 'choose_god_role']) {
    assert.throws(() => g.action({ type, roleId: 1, revision: room.revision }), { status: 409 });
  }
  g.action({ type: 'demo_pause' });
  assert.equal(g.tick().demo.automation, null);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: start.key }), { status: 409 });
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, start);
  room = g.action({ type: 'demo_next', guideKey: start.key });
  const fill = structuredClone(room.demo.guide);
  assert.equal(fill.kind, 'orientation');
  assert.equal(fill.step, 'fill');
  assert.equal(fill.actionType, 'demo_fill');
  assert.equal(fill.waiting, true);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.players.length, 0, 'starting a judge lesson does not join a player or start automatic seating');
  assert.equal(g.entry.openingPlayerId, undefined);
  assert.equal(g.entry.engine.demoOpeningPlayerId, undefined);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: start.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: fill.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'join', seat: 1, revision: room.revision }), { status: 403 });
  for (const type of ['draw', 'advance', 'choose_god_role']) {
    assert.throws(() => g.action({ type, roleId: 1, revision: room.revision }), { status: 409 });
  }
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, fill);
    assert.equal(room.players.length, 0);
  }
  room = g.action({ type: 'demo_fill' });
  const nextAt = g.entry.nextAt;
  assert.equal(room.demo.filling, true);
  assert.equal(room.demo.automation, null);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.equal(g.entry.nextAt, nextAt);
  for (let seated = 1; seated <= 8; seated++) {
    room = g.tick();
    assert.equal(room.players.length, seated);
    assert.equal(room.demo.viewerPlayerId, null);
    if (seated < 8) assert.deepEqual(room.demo.guide, fill, 'the fill guide survives all seven partial roster updates');
  }
  assert.equal(room.demo.filling, false);
  assert.equal(room.demo.guide.step, 'room-setup');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(g.entry.openingPlayerId, undefined);
  assert.equal(g.entry.engine.demoOpeningPlayerId, undefined);
  assert.ok(room.players.every(player => /^[^#]+#[1-9]\d{3}$/u.test(player.name)));
  const ready = structuredClone(room.demo.guide);
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, ready);
  assert.equal(ready.waiting, true);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: ready.key }), { status: 409 });
  room = g.action({ type: 'draw', revision: room.revision });
  assert.equal(room.phase, 'draw');
  assert.equal(room.demo.guide.kind, 'god', 'the new entrance connects to the existing referee lesson');
  assert.equal(room.demo.automation.manual, true);
});

test('judge borrowing teaches an introduction then requires native borrowing and identity confirmations', () => {
  const g = setup('judge');
  let room = finish(g, current => current.phase === 'draw').room;
  const introduction = structuredClone(room.demo.guide), revision = room.revision;
  assert.equal(introduction.kind, 'god');
  assert.equal(introduction.step, 'intro');
  assert.equal(introduction.roleId, 12);
  assert.equal(introduction.payload.roleId, 12);
  assert.equal(room.current.god.borrowedRoleId, null);
  assert.equal(room.demo.automation.lesson, 'god-choice');
  assert.throws(() => g.action({ type: 'choose_god_role', roleId: 12, revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'advance', revision }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, introduction);
    assert.equal(room.revision, revision + Object.keys(room.current.animalDrawConfirmed ?? {}).length);
  }
  room = g.action({ type: 'demo_next', guideKey: introduction.key });
  const confirmation = structuredClone(room.demo.guide);
  assert.equal(confirmation.step, 'operate');
  assert.equal(confirmation.waiting, true);
  assert.equal(room.current.god.borrowedRoleId, null);
  assert.equal(room.demo.automation.lesson, 'god-choice:confirm');
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: confirmation.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  g.action({ type: 'demo_pause' });
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().demo.guide, confirmation);
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, confirmation);
  room = g.action({ type: 'choose_god_role', roleId: 12, revision: room.revision });
  assert.equal(room.current.god.borrowedRoleId, 12);
  assert.equal(room.demo.guide.kind, 'progress');
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  const identities = structuredClone(room.demo.guide);
  assert.equal(identities.step, 'identities');
  assert.equal(identities.waiting, false);
  assert.equal(identities.actionType, null);
  assert.throws(() => g.action({ type: 'advance', revision: room.revision }), { status: 409 });
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, identities);
  room = g.action({ type: 'demo_next', guideKey: identities.key });
  assert.equal(room.demo.guide.step, 'identities-confirm');
  assert.equal(room.demo.guide.waiting, true);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'draw', revision: room.revision }), { status: 409 }, 'ready players prevent a native reroll');
  assert.equal(Object.keys(room.current.animalDrawConfirmed).length, 8);
  assert.equal(room.demo.automation.manual, true, 'the native identity confirmation remains required');
  room = g.action({ type: 'advance', revision: room.revision });
  assert.equal(room.phase, 'pregame');
});

test('judge pregame teaches progress, automatically confirmed deer, then the automatic pangolin notice', () => {
  const g = setup('judge');
  let room = finish(g, current => current.phase === 'pregame').room;
  const progress = structuredClone(room.demo.guide);
  const notice = g.entry.engine.getPrivateRoom(g.id).current.skills.find(request => request.roleId === 15);
  assert.equal(progress.step, 'pregame-progress');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.current.skills.some(request => request.roleId === 4), false);
  // The entry declaration notifies the field at once; no referee approval.
  assert.equal(notice.status, 'approved');
  assert.equal(notice.autoAccepted, true);
  assert.equal(notice.collaboration.acknowledgedPlayerIds.length, 0, 'receipts wait for the lesson');
  for (const type of ['notify_skill', 'resolve_skill']) {
    assert.throws(() => g.action({ type, requestId: notice.id, approved: true, revision: room.revision }), { status: 409 });
  }
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().demo.guide, progress);
  room = g.action({ type: 'demo_next', guideKey: progress.key });
  assert.equal(room.demo.guide.step, 'pregame-players');
  assert.equal(room.current.skills.some(request => request.roleId === 4), false);
  const seats = structuredClone(room.demo.guide);
  g.action({ type: 'demo_pause' });
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, seats);
  room = g.action({ type: 'demo_resume' });
  room = g.action({ type: 'demo_next', guideKey: seats.key });
  const automatic = structuredClone(room.demo.guide), deer = room.current.skills.find(request => request.id === automatic.requestId);
  assert.equal(automatic.kind, 'review');
  assert.equal(automatic.step, 'automatic');
  assert.equal(automatic.number, 1);
  assert.equal(automatic.waiting, false);
  assert.equal(deer.status, 'approved');
  assert.equal(deer.automaticReason, 'score_only');
  assert.equal(room.demo.automation.kind, 'guide');
  assert.equal(room.demo.automation.manual, true);
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().demo.guide, automatic);
  room = g.action({ type: 'demo_next', guideKey: automatic.key });
  const notification = structuredClone(room.demo.guide);
  assert.equal(notification.kind, 'review');
  assert.equal(notification.step, 'intro');
  assert.equal(notification.number, 8);
  assert.equal(notification.roleId, 15);
  assert.equal(notification.requestId, notice.id);
  assert.equal(notification.waiting, false);
  assert.equal(room.demo.automation.kind, 'guide');
  assert.equal(room.demo.automation.manual, true);
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().demo.guide, notification);
  const recipients = g.entry.engine.getPrivateRoom(g.id).current.skills.find(request => request.id === notice.id).collaboration.playerIds;
  assert.equal(recipients.length > 0, true);
  room = g.action({ type: 'demo_next', guideKey: notification.key });
  assert.equal(room.demo.guide.step, 'receipts');
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.demo.automation, null, 'the referee has nothing to approve');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  for (let poll = 0; poll < recipients.length && room.demo.guide?.step === 'receipts'; poll++) room = g.tick();
  assert.ok(recipients.every(id => room.current.skills.find(request => request.id === notice.id).collaboration.acknowledgedPlayerIds.includes(id)));
  assert.notEqual(room.demo.guide?.step, 'receipts', 'the lesson continues once every recipient confirmed receipt');
  const rest = finish(g, current => current.phase === 'playing');
  assert.equal(rest.observations.some(item => item.guide?.kind === 'player' && item.operation.manual), false);
  assert.deepEqual(rest.manual.map(operation => operation.lesson), ['review:viper-live', 'stage:pregame'], 'after notification receipts the real-time viper explanation precedes native start-game confirmation');
  assert.ok(rest.observations.filter(item => item.guide?.kind === 'player').every(item => item.operation.silent));
  assert.equal(rest.room.phase, 'playing');
});

test('judge viper lesson preserves its automatic numeric declaration and requires actual live-target confirmation', () => {
  const g = setup('judge');
  let room = finish(g, current => current.demo.guide?.step === 'viper-live').room;
  const guide = structuredClone(room.demo.guide), request = room.current.skills.find(item => item.id === guide.requestId);
  assert.equal(room.phase, 'pregame');
  assert.equal(guide.kind, 'review');
  assert.equal(guide.roleId, 13);
  assert.equal(guide.number, 5);
  assert.equal(guide.waiting, false);
  assert.equal(request.status, 'approved');
  assert.equal(request.automaticReason, 'score_only');
  assert.equal(request.payload.targetId, undefined);
  assert.equal(room.demo.automation.lesson, 'review:viper-live');
  assert.equal(room.demo.automation.kind, 'guide');
  assert.equal(room.demo.automation.manual, true);
  const numeric = { gameRound: request.payload.gameRound, targetRank: request.payload.targetRank };
  for (let poll = 0; poll < 5; poll++) assert.deepEqual(g.tick().demo.guide, guide);
  assert.throws(() => g.action({ type: 'start_game', revision: room.revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'confirm_viper_target', requestId: request.id,
    payload: { targetId: room.players[0].id }, revision: room.revision }), { status: 409 });
  g.action({ type: 'demo_pause' });
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, guide);
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, guide);
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.notEqual(room.demo.guide?.step, 'viper-live');
  room = finish(g, current => current.phase === 'playing' && current.demo.automation?.payload?.type === 'confirm_viper_target').room;
  const operation = structuredClone(room.demo.automation), revision = room.revision;
  assert.equal(operation.kind, 'judge');
  assert.equal(operation.manual, true);
  assert.equal(operation.silent, false);
  assert.equal(operation.payload.requestId, request.id);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: operation.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: operation.key }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.equal(room.revision, revision);
    assert.deepEqual(room.demo.automation, operation);
  }
  const selected = room.players.find(player => player.id !== operation.payload.payload.targetId).id;
  room = g.action({ type: 'confirm_viper_target', requestId: request.id, payload: { targetId: selected }, revision });
  const confirmed = room.current.skills.find(item => item.id === request.id);
  assert.equal(confirmed.payload.targetId, selected, 'the referee choice overrides the simulated random target');
  assert.equal(confirmed.executionStatus, 'confirmed');
  assert.deepEqual({ gameRound: confirmed.payload.gameRound, targetRank: confirmed.payload.targetRank }, numeric);
  assert.equal(g.entry.taught.has('judge:viper-target'), true);
  assert.equal(finish(g).room.phase, 'finished');
});

test('a player start never satisfies the judge start gate when switching tutorial modes', () => {
  const g = setup('player');
  let room = g.action({ type: 'demo_next', guideKey: g.read().demo.guide.key });
  room = g.action({ type: 'join', seat: 7, revision: room.revision });
  const me = room.players[0];
  room = g.action({ type: 'demo_mode', mode: 'judge' });
  const start = structuredClone(room.demo.guide);
  assert.equal(start.step, 'start');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.viewerPlayerId, null);
  assert.equal(g.entry.engine.demoOpeningPlayerId, undefined, 'the judge entrance disables player-specific draw anchoring');
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.equal(room.players.length, 1);
    assert.deepEqual(room.demo.guide, start);
  }
  room = g.action({ type: 'demo_next', guideKey: start.key });
  assert.equal(room.demo.guide.step, 'fill');
  assert.equal(room.demo.guide.actionType, 'demo_fill');
  room = g.action({ type: 'demo_mode', mode: 'player' });
  assert.equal(room.demo.guide.step, 'fill', 'returning to the player lesson preserves its existing seat');
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(g.entry.engine.demoOpeningPlayerId, me.id);
});

for (const mode of ['auto', 'test']) test(`switching from ${mode} observation to judge stops old filling before the welcome gate`, () => {
  const g = setup(mode);
  let room = g.tick();
  assert.ok(room.demo.observer);
  const seated = room.players.length;
  room = g.action({ type: 'demo_mode', mode: 'judge' });
  const start = structuredClone(room.demo.guide);
  assert.equal(room.demo.observer, undefined);
  assert.equal(room.demo.filling, false);
  assert.equal(start.step, 'start');
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.equal(room.players.length, seated);
    assert.deepEqual(room.demo.guide, start);
  }
  room = g.action({ type: 'demo_next', guideKey: start.key });
  assert.equal(room.demo.guide.step, 'fill');
  room = g.action({ type: 'demo_fill' });
  assert.equal(room.demo.filling, true);
  assert.equal(finish(g, room => room.phase === 'draw').room.phase, 'draw');
});

test('a fully seated observer lobby still requires starting the judge tutorial before room setup', () => {
  const g = setup('test');
  let room = finish(g, room => room.phase === 'lobby' && room.players.length === 8).room;
  const players = structuredClone(room.players);
  room = g.action({ type: 'demo_mode', mode: 'judge' });
  const start = structuredClone(room.demo.guide);
  assert.equal(start.step, 'start');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.filling, false);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.throws(() => g.action({ type: 'draw', revision: room.revision }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.equal(room.phase, 'lobby');
    assert.deepEqual(room.players, players);
    assert.deepEqual(room.demo.guide, start);
  }
  room = g.action({ type: 'demo_next', guideKey: start.key });
  assert.equal(room.demo.guide.step, 'room-setup');
  assert.equal(room.demo.guide.actionType, 'draw');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(g.entry.engine.demoOpeningPlayerId, undefined);
});

test('player onboarding requires starting, real seating and separate draw acknowledgement across restored polls', () => {
  const g = setup();
  let room = g.action({ type: 'demo_mode', mode: 'player' });
  const current = () => g.entry.engine.getPrivateRoom(g.id);
  const start = structuredClone(room.demo.guide);
  assert.equal(start.kind, 'orientation');
  assert.equal(start.step, 'start');
  assert.equal(start.actionType, null);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.players.length, 0);
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, start);
    assert.equal(room.players.length, 0);
  }
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.throws(() => g.action({ type: 'join', seat: 7, revision: room.revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: start.key });
  const seats = structuredClone(room.demo.guide);
  assert.equal(seats.step, 'seats');
  assert.equal(seats.actionType, 'join');
  assert.equal(seats.waiting, true);
  assert.equal(room.players.length, 0, 'starting the tutorial does not seat bots');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: start.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: seats.key }), { status: 409 });
  assert.deepEqual(g.tick().demo.guide, seats);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  const initialSessions = Object.keys(g.entry.engine.sessions);
  for (const seat of [0, 9, 'invalid', null]) {
    assert.throws(() => g.action({ type: 'join', seat, revision: room.revision }), { status: 400 });
  }
  assert.throws(() => g.action({ type: 'join', revision: room.revision }), { status: 400 });
  assert.throws(() => g.action({ type: 'join', seat: 7 }), { status: 409 });
  assert.throws(() => g.action({ type: 'join', seat: 7, revision: room.revision + 1 }), { status: 409 });
  assert.deepEqual(Object.keys(g.entry.engine.sessions), initialSessions, 'invalid seating creates no bot sessions');
  room = g.action({ type: 'join', seat: 7, revision: room.revision });
  const me = room.players[0];
  assert.equal(me.seat, 7);
  assert.match(me.name, /^[^#]+#[1-9]\d{3}$/u);
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(g.entry.openingPlayerId, me.id);
  assert.equal(g.entry.engine.demoOpeningPlayerId, me.id);
  const fill = structuredClone(room.demo.guide);
  assert.equal(fill.step, 'fill');
  assert.equal(fill.actionType, 'demo_fill');
  assert.equal(fill.waiting, true);
  assert.equal(room.demo.automation.manual, true);
  const seatedSessions = Object.keys(g.entry.engine.sessions), seatedRevision = room.revision;
  for (const seat of [7, 1, 2]) {
    assert.throws(() => g.action({ type: 'join', seat, revision: room.revision }), { status: 409 });
  }
  assert.throws(() => g.action({ type: 'demo_next', guideKey: seats.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: fill.key }), { status: 409 });
  for (const type of ['draw', 'advance', 'choose_god_role']) {
    assert.throws(() => g.action({ type, roleId: 1, revision: room.revision }), { status: 409 });
  }
  assert.deepEqual(Object.keys(g.entry.engine.sessions), seatedSessions);
  assert.equal(g.entry.engine.getPrivateRoom(g.id).revision, seatedRevision);
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, fill, 'an occupied own seat resumes the fill guide rather than the empty-seat guide');
    assert.equal(room.players.length, 1);
    assert.equal(room.demo.viewerPlayerId, me.id);
  }
  room = g.action({ type: 'demo_fill' });
  const nextSeatAt = g.entry.nextAt;
  assert.equal(room.demo.filling, true);
  assert.equal(room.demo.automation, null);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.equal(g.entry.nextAt, nextSeatAt, 'duplicate clicks do not restart the seating cadence');
  for (let seat = 2; seat <= 8; seat++) {
    room = g.tick();
    assert.equal(room.players.length, seat);
    assert.equal(room.demo.viewerPlayerId, me.id);
    if (seat < 8) assert.deepEqual(room.demo.guide, fill, 'the same fill guide survives each roster update');
  }
  const ready = structuredClone(room.demo.guide);
  assert.equal(ready.step, 'room-setup');
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.action({ type: 'demo_fill' }), { status: 409 });
  assert.throws(() => g.action({ type: 'draw', revision: room.revision }), { status: 409 });
  for (let poll = 0; poll < 5; poll++) assert.deepEqual(g.tick().demo.guide, ready);
  room = g.action({ type: 'demo_next', guideKey: ready.key });
  const draw = structuredClone(room.demo.guide), revision = room.revision;
  assert.equal(room.phase, 'draw');
  assert.equal(room.players.find(player => player.id === me.id).number, 1);
  assert.equal(room.current.picks[me.id], 2, 'the manually seated visitor draws an animal before refreshing into the deer');
  assert.equal(room.demo.viewerPlayerId, me.id);
  assert.equal(room.players.find(player => player.id === me.id).name, me.name);
  assert.equal(draw.kind, 'orientation');
  assert.equal(draw.step, 'draw');
  assert.equal(draw.actionType, null);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(current().current.god.borrowedRoleId, null);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: ready.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (const payload of [{ type: 'draw' }, { type: 'advance' }, { type: 'choose_god_role', roleId: 1 }]) {
    assert.throws(() => g.action({ ...payload, revision }), { status: 409 });
  }
  g.action({ type: 'demo_pause' });
  assert.equal(g.tick().demo.automation, null);
  assert.deepEqual(g.read().demo.guide, draw);
  room = g.action({ type: 'demo_resume' });
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, draw);
    assert.equal(room.revision, revision + Object.keys(room.current.animalDrawConfirmed ?? {}).length);
    assert.equal(current().current.god.borrowedRoleId, null);
    assert.equal(room.phase, 'draw');
  }
  room = g.action({ type: 'demo_next', guideKey: draw.key });
  room = refreshPractice(g, room);
  assert.equal(room.demo.guide.kind, 'god');
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.silent, true);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: draw.key }), { status: 409 });
  const godAutomationKey = room.demo.automation.key;
  room = g.action({ type: 'demo_auto', automationKey: godAutomationKey });
  assert.equal(room.demo.guide.kind, 'progress');
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.silent, true);
  assert.ok(current().current.god.borrowedRoleId);
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: godAutomationKey }), { status: 409 });
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  assert.equal(room.phase, 'pregame');
  assert.equal(room.demo.guide.kind, 'player', 'draw acknowledgement goes directly to player lessons without a second identity gate');
});

test('first-round player preparation waits for a matching ready acknowledgement through polls and pause recovery', () => {
  const g = setup('player');
  let room = finish(g, room => room.phase === 'pregame' && room.demo.guide?.step === 'operate' && room.demo.guide.number === 1).room;
  const operationKey = room.demo.guide.key;
  room = g.action({ type: 'demo_next', guideKey: operationKey });
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.guide.waiting, false, 'the deer score declaration is actually confirmed automatically');
  assert.equal(room.current.skills.find(request => request.id === room.demo.guide.requestId).automaticReason, 'score_only');
  assert.equal(room.current.preparation.ready, false);
  assert.throws(() => g.action({ type: 'start_game', revision: room.revision }), { status: 409 });
  const preparation = finish(g, room => room.demo.guide?.step === 'pregame-ready');
  room = preparation.room;
  const guide = structuredClone(room.demo.guide), revision = room.revision;
  assert.equal(room.phase, 'pregame');
  assert.equal(guide.kind, 'orientation');
  assert.equal(guide.actionType, 'start_game');
  assert.equal(guide.waiting, false);
  assert.equal(guide.detailed, true);
  assert.equal(room.demo.automation.kind, 'guide');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.automation.lesson, 'orientation:pregame-ready');
  assert.equal(room.current.preparation.ready, true);
  assert.equal(room.current.preparation.confirmedCount, room.current.preparation.requiredCount);
  assert.equal(room.current.preparation.pendingCount, 0);
  assert.equal(room.current.preparation.awaitingAcknowledgementCount, 0);
  assert.equal(g.entry.engine.getPrivateRoom(g.id).current.skills.some(request => request.status === 'pending'), false);
  assert.equal(preparation.actions.includes('start_game'), false, 'completing declarations never starts the game');
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'start_game', skipUnsubmitted: true, revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: operationKey }), { status: 409 });
  for (let poll = 0; poll < 8; poll++) {
    room = g.tick();
    assert.equal(room.phase, 'pregame');
    assert.equal(room.revision, revision);
    assert.deepEqual(room.demo.guide, guide);
    assert.equal(room.demo.automation.manual, true);
  }
  room = g.action({ type: 'demo_pause' });
  assert.deepEqual(room.demo.guide, guide);
  assert.equal(room.demo.automation, null);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  assert.deepEqual(g.tick(10000).demo.guide, guide);
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, guide);
  assert.equal(room.demo.automation.manual, true);
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.equal(room.phase, 'playing');
  assert.notEqual(room.demo.guide?.key, guide.key);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  const later = finish(g);
  assert.equal(later.room.phase, 'finished');
  assert.equal(later.manual.some(operation => operation.lesson === 'orientation:pregame-ready'), false, 'later rounds keep automatic start confirmations');
});

test('the player ready gate waits for actual automatic pregame declarations and all notice receipts', () => {
  const g = setup('player', 97);
  let room = finish(g, room => room.phase === 'pregame').room;
  const privateRoom = () => g.entry.engine.getPrivateRoom(g.id);
  const declaration = privateRoom().current.skills.find(request => request.automaticReason === 'entry_execution');
  assert.ok(declaration, 'the real pangolin pregame notice has been registered');
  assert.equal(declaration.status, 'approved', 'the notice takes effect without the referee');
  assert.equal(declaration.roleId, 15);
  assert.notEqual(room.demo.guide?.step, 'pregame-ready');
  assert.equal(g.entry.controller.stagePlan(privateRoom(), g.token), null);
  assert.throws(() => g.action({ type: 'start_game', revision: room.revision }), { status: 409 });
  room = finish(g, room => room.demo.guide?.step === 'pregame-ready').room;
  const confirmed = privateRoom().current.skills.find(request => request.id === declaration.id);
  assert.equal(confirmed.status, 'approved');
  assert.equal(confirmed.autoAccepted, true);
  assert.ok(confirmed.collaboration.playerIds.every(id => confirmed.collaboration.acknowledgedPlayerIds.includes(id)), 'every real recipient has acknowledged the notice');
  assert.equal(room.current.preparation.ready, true);
  assert.equal(room.demo.automation.manual, true);
});

test('the opening player remains the numbered deer through pregame, then switches only for rabbit practice', () => {
  const g = setup('player');
  const result = finish(g, room => room.demo.guide?.step === 'playing-start');
  const deer = result.room.players.find(player => player.number === 1).id;
  const preparation = result.observations.filter(item => ['draw', 'pregame'].includes(item.phase));
  assert.ok(preparation.length);
  assert.ok(preparation.every(item => item.viewerPlayerId === deer), 'introducing other animals never replaces the current player');
  assert.equal(result.room.demo.viewerPlayerId, deer);
  const practice = finish(g, room => room.phase === 'playing' && room.demo.guide?.step === 'operate' && room.demo.guide.number === 2);
  assert.ok(practice.observations.every(item => item.viewerPlayerId === deer));
  assert.equal(practice.room.demo.viewerPlayerId, practice.room.players.find(player => player.number === 2).id);
  assert.equal(practice.room.current.picks[practice.room.demo.viewerPlayerId], 9);
});

test('the first playing progress explanation waits for acknowledgement before any in-game simulation', () => {
  const g = setup('player');
  let room = finish(g, room => room.demo.guide?.step === 'playing-start').room;
  const guide = structuredClone(room.demo.guide), revision = room.revision;
  assert.equal(room.phase, 'playing');
  assert.equal(guide.kind, 'orientation');
  assert.equal(room.demo.automation.manual, true);
  for (let poll = 0; poll < 6; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, guide);
    assert.equal(room.revision, revision);
    assert.ok(room.current.rankings.every(id => !id));
  }
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  g.action({ type: 'demo_pause' });
  assert.deepEqual(g.tick(10000).demo.guide, guide);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  g.action({ type: 'demo_resume' });
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.equal(room.demo.guide.kind, 'player');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  assert.equal(finish(g).manual.filter(item => item.lesson === 'orientation:playing-start').length, 0);
});

test('rabbit confirmation status holds all other receipts until acknowledged, then completes them randomly within two seconds', () => {
  const g = setup('player');
  let room = finish(g, room => room.demo.guide?.step === 'rabbit-receipts').room;
  const guide = structuredClone(room.demo.guide);
  const request = () => g.entry.engine.getPrivateRoom(g.id).current.skills.find(item => item.id === guide.requestId);
  const rabbit = room.players.find(player => player.number === 2).id;
  assert.equal(room.demo.viewerPlayerId, rabbit);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(request().status, 'approved');
  assert.deepEqual(request().collaboration.acknowledgedPlayerIds, [rabbit], 'the applicant already knows its own declaration');
  for (let poll = 0; poll < 5; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, guide);
    assert.deepEqual(request().collaboration.acknowledgedPlayerIds, [rabbit]);
  }
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  g.action({ type: 'demo_pause' });
  assert.deepEqual(g.tick(10000).demo.guide, guide);
  g.action({ type: 'demo_resume' });
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  const counts = new Set([1]);
  for (let time = 100; time <= 2000; time += 100) {
    room = g.tick(100);
    assert.equal(room.demo.viewerPlayerId, rabbit);
    counts.add(request().collaboration.acknowledgedPlayerIds.length);
  }
  assert.ok(counts.size > 2, 'recipients confirm at different times');
  assert.deepEqual(new Set(request().collaboration.acknowledgedPlayerIds), new Set(request().collaboration.playerIds));
  assert.ok(request().collaboration.completedAt, 'all field-wide receipts automatically finish the notification');
  assert.equal(request().executionConfirmed, true);
  assert.notDeepEqual(request().collaboration.acknowledgedPlayerIds.slice(1), room.players.filter(player => player.id !== rabbit)
    .sort((a, b) => a.number - b.number).map(player => player.id), 'the receipt order is randomized');
  assert.equal(finish(g).manual.filter(item => item.lesson === 'orientation:rabbit-receipts').length, 0);
});

for (const firstRound of [2, 8, 9]) {
  test(`rabbit second activation is taught after the visitor chose round ${firstRound}, and all receipts complete within two seconds`, () => {
    // The receipt stagger is random; this seed keeps the second burst spread out.
    const g = setup('player', 31);
    let room = finish(g, room => room.phase === 'playing' && room.demo.guide?.kind === 'player'
      && room.demo.guide.step === 'operate' && room.demo.guide.roleId === 9 && !room.demo.guide.skillUseNumber).room;
    const rabbit = room.demo.viewerPlayerId;
    const privateRoom = () => g.entry.engine.getPrivateRoom(g.id);
    const unchanged = JSON.stringify(privateRoom());
    assert.throws(() => g.action({ type: 'request_skill', payload: { effectiveRound: 10 }, revision: room.revision }), /第一次请选择第 2–9 回合/);
    assert.equal(JSON.stringify(privateRoom()), unchanged, 'invalid first use does not consume a skill or change the room');
    room = g.action({ type: 'request_skill', payload: { effectiveRound: firstRound }, revision: room.revision });
    room = finish(g, room => room.demo.guide?.step === 'rabbit-receipts').room;
    room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
    g.tick(2000);
    room = finish(g, room => room.demo.guide?.kind === 'player' && room.demo.guide.skillUseNumber === 2).room;
    const intro = structuredClone(room.demo.guide);
    assert.equal(intro.step, 'intro');
    assert.equal(intro.previousEffectiveRound, firstRound);
    assert.equal(intro.payload.effectiveRound, firstRound + 1);
    assert.equal(intro.payload.gameRound, firstRound);
    assert.equal(room.demo.automation.manual, true);
    assert.equal(room.demo.automation.lesson, 'rabbit:second:intro');
    assert.equal(room.demo.viewerPlayerId, rabbit);
    for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, intro);
    room = g.action({ type: 'demo_next', guideKey: intro.key });
    assert.equal(room.demo.guide.step, 'operate');
    assert.equal(room.demo.automation.manual, true);
    assert.equal(room.demo.automation.lesson, 'rabbit:second:operate');
    const beforeSecond = JSON.stringify(privateRoom());
    for (const effectiveRound of [firstRound - 1, firstRound]) {
      assert.throws(() => g.action({ type: 'request_skill', payload: { effectiveRound }, revision: room.revision }), /须晚于第一次/);
      assert.equal(JSON.stringify(privateRoom()), beforeSecond);
    }
    room = g.action({ type: 'request_skill', payload: { effectiveRound: firstRound + 1 }, revision: room.revision });
    const requestId = room.demo.guide.requestId;
    const request = () => privateRoom().current.skills.find(item => item.id === requestId);
    assert.equal(request().payload.effectiveRound, firstRound + 1);
    assert.equal(request().payload.gameRound, firstRound);
    // The declaration takes effect and notifies the field without the referee.
    assert.equal(request().status, 'approved');
    assert.equal(request().autoAccepted, true);
    assert.equal(room.demo.guide.kind, 'review', 'the confirmation lesson is not repeated for the second use');
    assert.equal(room.demo.guide.skillUseNumber, 2, 'the native confirmation region remains a camera target');
    assert.equal(room.demo.confirmingRecipients, true);
    assert.deepEqual(request().collaboration.acknowledgedPlayerIds, [rabbit]);
    const counts = new Set([1]);
    for (let time = 100; time <= 2000; time += 100) {
      room = g.tick(100);
      assert.equal(room.demo.viewerPlayerId, rabbit);
      assert.equal(room.demo.guide.kind, request().collaboration.completedAt ? 'progress' : 'review', 'only complete receipts move guidance to progress');
      assert.equal(room.demo.guide.skillUseNumber, 2, 'confirmation and progress both retain the second-use camera lesson');
      counts.add(request().collaboration.acknowledgedPlayerIds.length);
    }
    assert.ok(counts.size > 2, 'the second receipts are staggered');
    assert.deepEqual(new Set(request().collaboration.acknowledgedPlayerIds), new Set(request().collaboration.playerIds));
    assert.ok(request().collaboration.completedAt);
    assert.equal(request().executionConfirmed, true);
    const result = finish(g);
    assert.equal(result.room.phase, 'finished');
    assert.equal(result.manual.some(operation => operation.lesson.startsWith('rabbit:second:')), false);
  });
}

test('withdrawing a real pregame declaration invalidates its ready confirmation until preparation completes again', () => {
  const g = setup('player');
  let room = finish(g, room => room.demo.guide?.step === 'pregame-ready').room;
  const oldKey = room.demo.guide.key;
  const privateRoom = () => g.entry.engine.getPrivateRoom(g.id);
  const deer = privateRoom().players.find(player => player.number === 1);
  const declaration = privateRoom().current.skills.find(request => request.actorType !== 'god'
    && request.playerId === deer.id && request.roleId === 4 && request.status === 'approved');
  assert.ok(declaration);
  g.entry.viewerPlayerId = deer.id;
  room = g.action({ type: 'withdraw_skill', requestId: declaration.id, revision: room.revision });
  assert.equal(room.phase, 'pregame');
  assert.equal(room.current.preparation.ready, false);
  assert.notEqual(room.demo.guide?.step, 'pregame-ready');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: oldKey }), { status: 409 });
  assert.throws(() => g.action({ type: 'start_game', revision: room.revision }), { status: 409 });
  room = g.action({ type: 'request_skill', payload: declaration.payload, revision: room.revision });
  room = finish(g, room => room.demo.guide?.step === 'pregame-ready').room;
  assert.equal(room.current.preparation.ready, true);
  assert.notEqual(room.demo.guide.key, oldKey);
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: oldKey }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.phase, 'playing');
});

for (const mode of ['judge', 'player']) {
  test(`${mode} view receives the same fixed eight first-round identities after an ordinary randomized draw`, () => {
    const room = finish(setup(mode), room => room.phase === 'draw').room;
    assert.deepEqual([...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]), [mode === 'player' ? 2 : 4, 9, 20, 6, 13, 14, 17, 15]);
    assert.equal(new Set(room.players.map(player => player.number)).size, 8);
  });

  test(`${mode} view completes three rounds with only its own confirmations manual`, () => {
    const result = finish(setup(mode));
    assert.equal(result.room.rounds.length, 3);
    assert.ok(result.fast.length, 'repeated actions are fast-forwarded');
    assert.ok(result.drafts.some(draft => draft.round === 2 && draft.action === 'stage_draft'));
    assert.ok(result.drafts.some(draft => draft.round === 2 && draft.action === 'pick'));
    if (mode === 'player') {
      assert.ok(result.manual.every(operation => ['guide', 'bot'].includes(operation.kind)));
      assert.ok(result.drafts.some(draft => draft.manual));
      const preparation = result.manual.filter(operation => operation.lesson === 'orientation:pregame-ready');
      assert.equal(preparation.length, 1);
      assert.equal(preparation[0].round, 1);
    } else {
      assert.equal(result.observations.some(item => item.guide?.step === 'pregame-ready'), false, 'other views keep their original phase confirmation policy');
    }
    if (mode === 'judge') {
      assert.ok(result.manual.some(operation => operation.kind === 'judge'));
      assert.ok(result.manual.some(operation => operation.kind === 'stage'));
      assert.ok(result.manual.every(operation => operation.kind !== 'bot'));
    }
    const lessons = result.manual.filter(operation => !operation.lesson?.startsWith('draft:')).map(operation => operation.lesson);
    assert.equal(new Set(lessons).size, lessons.length, 'non-selection operation shapes are taught once');
  });
}

for (const mode of ['auto', 'test']) {
  test(`${mode} observer uses genuinely randomized opening animals instead of the tutorial cast`, () => {
    const draws = [29, 42, 97].map(seed => {
      const room = finish(setup(mode, seed), room => room.phase === 'draw').room;
      const picks = [...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]);
      assert.equal(new Set(room.players.map(player => player.number)).size, 8);
      assert.equal(new Set(picks).size, 8, 'each numbered player has a distinct random opening animal');
      assert.notDeepEqual(picks, [4, 9, 20, 6, 13, 14, 17, 15]);
      assert.equal(room.demo.guide, null);
      assert.equal(room.demo.automation, null);
      return picks.join(',');
    });
    assert.ok(new Set(draws).size > 1, 'different random seeds produce different animal casts');
  });

  test(`${mode} observer completes all phases without teaching prompts or manual confirmations`, () => {
    const result = finish(setup(mode));
    assert.equal(result.room.rounds.length, 3);
    assert.equal(result.manual.length, 0);
    assert.equal(result.room.demo.guide, null);
    assert.equal(result.room.demo.automation, null);
    assert.ok(result.room.demo.observer, 'controls are retained when the simulation finishes');
    const phases = new Set(result.observations.map(item => item.phase));
    for (const phase of ['lobby', 'draw', 'pregame', 'playing', 'settlement', 'ban', 'pick']) assert.ok(phases.has(phase), phase);
    assert.ok(result.observations.every(item => !item.viewerPlayerId), 'observation starts and stays on the referee until changed');
    assert.ok(result.observations.every(item => item.observer.view === 'judge'));
    if (mode === 'auto') assert.equal(result.room.demo.observer.viewLabel, '辅助裁判');
  });
}

test('automatic observation finishes different randomly generated animal combinations', () => {
  for (const seed of [1, 8, 42, 97]) assert.equal(finish(setup('auto', seed)).room.phase, 'finished', `seed ${seed}`);
});

test('acknowledging the player ban introduction starts manual practice without choosing or confirming anything', () => {
  const g = setup('player');
  let room = ownBanLesson(g);
  const intro = room.demo.guide, before = structuredClone(room.current), revision = room.revision;
  assert.equal(intro.manualDraft, true);
  assert.equal(intro.step, 'intro');
  assert.equal(intro.waiting, false);
  assert.deepEqual(intro.payload, { roleId: null, roles: [] }, 'the tutorial has no automatic choice preview');
  assert.equal(room.demo.automation.manual, true);
  room = g.action({ type: 'demo_next', guideKey: intro.key });
  assert.equal(room.demo.guide.manualDraft, true);
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  assert.deepEqual(room.current, before);
  assert.equal(room.revision, revision);
  assert.equal(g.entry.taught.has('draft:ban-pick'), false, 'reading the instructions has not completed the actual operation');
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.equal(room.demo.guide.step, 'operate');
    assert.deepEqual(room.current, before);
  }
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  assert.deepEqual(g.read().current, before);
  assert.equal(finish(g).room.phase, 'finished');
});

test('manually selecting and banning during the introduction skips acknowledgement but still waits for native confirmation', () => {
  const g = setup('player');
  let room = ownBanLesson(g);
  const intro = room.demo.guide, playerId = intro.playerId;
  const choice = draftChoices(room, playerId);
  room = g.action({ type: 'stage_draft', playerId, ...choice, confirmed: false, revision: room.revision });
  assert.equal(room.demo.guide.manualDraft, true);
  assert.equal(room.demo.guide.step, 'operate', 'a complete selection opens confirmation guidance directly');
  assert.equal(room.demo.guide.waiting, true);
  assert.deepEqual(room.demo.guide.payload, choice);
  assert.equal(room.current.picks[playerId], choice.roleId);
  assert.deepEqual(room.current.bans[playerId], choice.roles);
  assert.notEqual(room.current.banConfirmed[playerId], true);
  assert.equal(g.entry.taught.has('draft:ban-pick'), false);
  for (let poll = 0; poll < 3; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide.payload, choice);
    assert.equal(room.current.draftTurnId, playerId);
  }
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  assert.equal(finish(g).room.phase, 'finished');
});

test('manual player ban confirmation remains required even when its control lesson is already taught', () => {
  const g = setup('player');
  let room = ownBanLesson(g);
  g.entry.taught.add('draft:ban-pick');
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide.manualDraft, true);
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.demo.automation.manual, true);
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  const playerId = room.demo.guide.playerId;
  room = g.action({ type: 'stage_draft', playerId, ...draftChoices(room, playerId), confirmed: true, revision: room.revision });
  assert.equal(room.current.banConfirmed[playerId], true);
  assert.equal(room.demo.guide.kind, 'progress');
});

for (const cache of ['missing', 'previous-phase', 'automatic']) {
  test(`second-round manual ban recovers the ${cache} guide before any delayed automation`, () => {
    const g = setup('player');
    const room = ownBanLesson(g), playerId = room.current.banOrder[0];
    const before = structuredClone(room.current), revision = room.revision;
    const state = g.entry.guide.states.get(g.id);
    if (cache === 'missing') g.entry.guide.states.delete(g.id);
    else if (cache === 'previous-phase') state.scope = 'player:1:settlement:';
    else {
      state.active.manualDraft = false;
      state.active.observingDraft = true;
      state.active.step = 'operate';
      state.active.waiting = false;
      g.entry.taught.add('draft:ban-pick');
    }
    g.entry.waiting = true;
    g.entry.nextAt = 60000;
    const snapshot = g.rooms.snapshot(g.entry);
    assert.equal(snapshot.demo.automation, null, 'a missing or stale lesson never exposes a bot pick-and-confirm');
    assert.deepEqual(snapshot.current, before, 'snapshot construction does not change the selections');
    let recovered = g.read();
    assert.equal(recovered.demo.guide.manualDraft, true);
    assert.equal(recovered.demo.guide.selectionRank, 8);
    assert.equal(recovered.demo.guide.playerId, playerId);
    assert.equal(recovered.demo.viewerPlayerId, playerId);
    assert.equal(recovered.demo.automation.manual, true);
    assert.deepEqual(recovered.current, before);
    assert.equal(recovered.revision, revision);
    recovered = g.action({ type: 'demo_next', guideKey: recovered.demo.guide.key });
    assert.equal(recovered.demo.guide.step, 'operate');
    assert.equal(recovered.demo.guide.waiting, true);
    for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().current, before);
    const choice = draftChoices(recovered, playerId);
    recovered = g.action({ type: 'stage_draft', playerId, ...choice, confirmed: true, revision });
    assert.equal(recovered.current.banConfirmed[playerId], true);
    assert.equal(recovered.current.draftTurnId, recovered.current.banOrder[1]);
  });
}

test('a queued bot ban cannot beat synchronization of the second-round manual lesson', () => {
  const g = setup('player');
  const room = ownBanLesson(g), before = structuredClone(room.current);
  // This is the key an older snapshot could publish while its guide belongs
  // to the preceding phase. The action must restore teaching before validating it.
  const staleAutomationKey = `${room.revision}:ban:bot:stage_draft`;
  g.entry.guide.states.get(g.id).scope = 'player:1:settlement:';
  g.entry.waiting = true;
  g.entry.nextAt = 60000;
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: staleAutomationKey }), { status: 409 });
  const recovered = g.read();
  assert.equal(recovered.demo.guide.manualDraft, true);
  assert.equal(recovered.demo.guide.playerId, room.current.banOrder[0]);
  assert.equal(recovered.demo.automation.manual, true);
  assert.deepEqual(recovered.current, before);
  assert.equal(recovered.revision, room.revision);
});

test('partial player ban choices and withdrawals remain exact instead of being completed by the guide', () => {
  for (const practice of ['selection', 'ban']) {
    const g = setup('player');
    let room = ownBanLesson(g);
    const playerId = room.demo.guide.playerId;
    const choice = draftChoices(room, playerId);
    const partial = { roleId: practice === 'selection' ? choice.roleId : null,
      roles: practice === 'ban' ? choice.roles : [] };
    room = g.action({ type: 'stage_draft', playerId, ...partial, confirmed: false, revision: room.revision });
    assert.equal(room.demo.guide.step, 'intro');
    assert.deepEqual(room.demo.guide.payload, partial);
    room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
    assert.equal(room.demo.guide.step, 'operate');
    assert.equal(room.demo.guide.waiting, true);
    for (let poll = 0; poll < 3; poll++) {
      room = g.tick();
      assert.deepEqual(room.demo.guide.payload, partial);
      assert.equal(room.current.picks[playerId] ?? null, partial.roleId);
      assert.deepEqual(room.current.bans[playerId] ?? [], partial.roles);
      assert.notEqual(room.current.banConfirmed[playerId], true);
    }
    room = g.action({ type: 'stage_draft', playerId, ...choice, confirmed: false, revision: room.revision });
    assert.deepEqual(room.demo.guide.payload, choice);
    room = g.action({ type: 'stage_draft', playerId, roleId: null, roles: [], confirmed: false, revision: room.revision });
    assert.equal(room.demo.guide.step, 'operate');
    assert.equal(room.demo.guide.waiting, true, 'withdrawal leaves manual practice available');
    assert.deepEqual(room.demo.guide.payload, { roleId: null, roles: [] });
    assert.equal(room.current.picks[playerId] ?? null, null);
    assert.deepEqual(room.current.bans[playerId] ?? [], []);
    assert.equal(g.entry.taught.has('draft:ban-pick'), false);
    room = g.tick();
    assert.deepEqual(room.demo.guide.payload, { roleId: null, roles: [] });
    assert.throws(() => g.action({ type: 'stage_draft', playerId, ...partial, confirmed: true, revision: room.revision }),
      { status: 409 }, 'the real engine rejects incomplete confirmation');
    assert.equal(finish(g).room.phase, 'finished', practice);
  }
});

test('confirming the eighth-ranked player hands the next two ban turns to quiet automation', () => {
  const g = setup('player');
  let room = ownBanLesson(g);
  const first = room.demo.guide;
  const choice = draftChoices(room, first.playerId);
  room = g.action({ type: 'stage_draft', playerId: first.playerId, ...choice,
    confirmed: true, revision: room.revision });
  assert.equal(room.demo.guide.kind, 'progress');
  assert.equal(room.current.picks[first.playerId], choice.roleId);
  assert.deepEqual(room.current.bans[first.playerId], choice.roles);
  assert.equal(room.current.banConfirmed[first.playerId], true);
  assert.equal(g.entry.taught.has('draft:ban-pick'), true);
  const nextPlayerId = room.current.draftTurnId;
  assert.equal(nextPlayerId, room.current.banOrder[1], 'confirmation passes the turn to the seventh-ranked player');
  room = finish(g, room => room.demo.guide?.kind === 'draft').room;
  assert.equal(room.demo.guide.playerId, nextPlayerId);
  assert.notEqual(room.demo.guide.manualDraft, true, 'another player is observed rather than controlled manually');
  assert.equal(room.demo.guide.observingDraft, true);
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.silent, true);
  assert.equal(room.demo.viewerPlayerId, first.playerId);
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  assert.equal(room.current.banConfirmed[nextPlayerId], true);
  room = finish(g, room => room.demo.guide?.kind === 'draft').room;
  assert.equal(room.demo.guide.playerId, room.current.banOrder[2]);
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.silent, true);
  assert.equal(finish(g).room.phase, 'finished');
});

test('crowd selection holds the native readiness lesson through clearing, replacement and stale confirmation', () => {
  const g = setup('player');
  let room = pickLesson(g, 'shared-first');
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  const playerId = room.demo.guide.playerId;
  const roleId = manualPickRole(room);
  room = g.action({ type: 'pick', roleId, revision: room.revision });
  const initialReady = room.demo.guide;
  assert.equal(initialReady.step, 'ready');
  assert.equal(room.demo.automation.lesson, 'draft:shared-first:ready');
  assert.equal(g.entry.taught.has('draft:shared-first'), false, 'temporary choices do not mark the lesson learned');
  room = g.action({ type: 'pick', roleId: null, revision: room.revision });
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.actionType, 'pick');
  assert.equal(room.current.pickReady?.[playerId], undefined);
  assert.throws(() => g.action({ type: 'confirm_pick_animal', draftRound: room.roundNumber,
    expectedRoleId: roleId, revision: room.revision }), { status: 409 });
  const unavailable = new Set([...Object.values(room.current.picks), ...Object.values(room.current.bans).flat()]);
  const replacement = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1)
    .find(id => ![8, 9, 16, roleId].includes(id) && !unavailable.has(id));
  room = g.action({ type: 'pick', roleId: replacement, revision: room.revision });
  assert.equal(room.demo.guide.step, 'ready');
  assert.notEqual(room.demo.guide.key, initialReady.key);
  g.entry.guide.states.get(g.id).active = null;
  room = g.tick();
  assert.equal(room.demo.guide.playerId, playerId, 'restored guidance remains on the selected player awaiting readiness');
  assert.equal(room.demo.guide.step, 'ready');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.current.pickReady?.[playerId], undefined);
  assert.throws(() => g.action({ type: 'confirm_pick_animal', draftRound: room.roundNumber,
    expectedRoleId: roleId, revision: room.revision }), { status: 409 });
  room = g.action({ type: 'confirm_pick_animal', draftRound: room.roundNumber,
    expectedRoleId: replacement, ready: false, revision: room.revision });
  const waiting = structuredClone(room.demo.guide);
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, waiting);
  assert.equal(room.current.pickReady?.[playerId], undefined);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: waiting.key }), { status: 409 });
  room = confirmCrowdPick(g, room);
  assert.equal(room.current.pickReady[playerId].roleId, replacement);
  assert.equal(room.demo.guide.selectionPractice, 'shared-priority');
  assert.equal(room.demo.guide.targetRoleId, replacement);
  assert.equal(g.entry.taught.has('draft:shared-first:ready'), true);
});

test('referee tutorial explains crowd choice then readiness before the bots issue native confirmations', () => {
  const g = setup('judge');
  let room = finish(g, current => current.roundNumber === 2 && current.phase === 'pick').room;
  const guide = structuredClone(room.demo.guide), locked = structuredClone(room.current.picks);
  assert.equal(guide.kind, 'orientation');
  assert.equal(guide.step, 'crowd-ready');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(Object.keys(locked).length, 3);
  assert.equal(Object.keys(room.current.pickReady ?? {}).length, 0);
  for (let poll = 0; poll < 3; poll++) {
    room = g.tick();
    assert.deepEqual(room.current.picks, locked);
    assert.deepEqual(room.demo.guide, guide);
  }
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'advance', revision: room.revision }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.deepEqual(room.current.picks, locked, 'reading the readiness explanation does not choose for any bot');
  const continuation = finish(g, current => current.roundNumber === 2 && current.phase === 'pregame');
  room = continuation.room;
  const confirmations = continuation.observations.filter(item => item.guide?.actionType === 'confirm_pick_animal');
  assert.equal(new Set(confirmations.map(item => item.guide.playerId)).size, 5);
  assert.equal(Object.keys(room.current.pickReady).length, 5);
  for (const [playerId, receipt] of Object.entries(room.current.pickReady)) {
    assert.equal(receipt.roundNumber, 2);
    assert.equal(receipt.roleId, room.current.picks[playerId]);
  }
});

test('shared selection uses the first-ranked player real choice and then lets the fifth-ranked player steal it', () => {
  const g = setup('player');
  let room = pickLesson(g, 'shared-first');
  const original = g.entry.openingPlayerId;
  const first = structuredClone(room.demo.guide), locked = structuredClone(room.current.picks);
  assert.equal(first.playerId, room.current.pickOrder.at(-1));
  assert.equal(first.selectionRank, 1);
  assert.equal(first.actionType, 'pick');
  assert.equal(first.step, 'intro');
  assert.equal(first.waiting, false);
  assert.equal(room.demo.viewerPlayerId, first.playerId);
  assert.equal(Object.keys(locked).length, 3, 'the other shared selectors have not been filled in before practice');
  assert.equal(g.entry.openingPlayerId, original, 'temporary teaching views never replace the seated visitor identity');
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().current.picks, locked);
  room = g.action({ type: 'demo_next', guideKey: first.key });
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.demo.automation.manual, true);
  assert.deepEqual(room.current.picks, locked, 'acknowledging the shared-selection description does not choose an animal');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: first.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  const selected = manualPickRole(room);
  room = g.action({ type: 'pick', playerId: first.playerId, roleId: selected, revision: room.revision });
  assert.equal(room.demo.guide.selectionPractice, 'shared-first');
  assert.equal(room.demo.guide.step, 'ready', 'a temporary pick still requires native readiness confirmation');
  assert.equal(room.demo.guide.actionType, 'confirm_pick_animal');
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.current.pickReady?.[first.playerId], undefined);
  const readyGuide = structuredClone(room.demo.guide);
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, readyGuide);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: readyGuide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  room = confirmCrowdPick(g, room);
  const priority = structuredClone(room.demo.guide);
  assert.equal(priority.kind, 'draft', 'the actual ready confirmation opens the next shared-selector introduction');
  assert.equal(priority.manualPick, true);
  assert.equal(priority.selectionPractice, 'shared-priority');
  assert.equal(priority.step, 'intro');
  assert.equal(priority.playerId, room.current.pickOrder[3]);
  assert.equal(priority.selectionRank, 5);
  assert.equal(priority.sourcePlayerId, first.playerId);
  assert.equal(priority.targetRoleId, selected, 'stealing targets the actual user choice');
  assert.equal(room.demo.viewerPlayerId, priority.playerId);
  assert.equal(room.current.picks[first.playerId], selected);
  assert.equal(room.current.pickReady[first.playerId].roleId, selected);
  const beforeSteal = structuredClone(room.current.picks);
  for (let poll = 0; poll < 3; poll++) {
    room = g.tick();
    assert.deepEqual(room.current.picks, beforeSteal);
    assert.deepEqual(room.demo.guide, priority);
  }
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: priority.key });
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.waiting, true);
  assert.deepEqual(room.current.picks, beforeSteal);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: priority.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  const other = manualPickRole({ ...room, demo: { ...room.demo, guide: { ...room.demo.guide, targetRoleId: null } } });
  room = g.action({ type: 'pick', playerId: priority.playerId, roleId: other, revision: room.revision });
  assert.equal(room.demo.guide.manualPick, true, 'a different legal choice does not complete the priority exercise');
  assert.equal(room.demo.guide.selectionPractice, 'shared-priority');
  assert.equal(room.demo.guide.waiting, true);
  assert.equal(room.current.picks[first.playerId], selected);
  room = confirmCrowdPick(g, room);
  assert.equal(room.demo.guide.step, 'operate', 'preparing a different animal does not complete priority practice');
  assert.equal(room.demo.guide.selectionPractice, 'shared-priority');
  room = g.action({ type: 'pick', playerId: priority.playerId, roleId: selected, revision: room.revision });
  assert.equal(room.current.picks[priority.playerId], selected);
  assert.equal(room.current.picks[first.playerId], undefined, 'ordinary pick priority removes the first-ranked player previous choice');
  assert.equal(room.current.pickReady[first.playerId], undefined, 'stealing invalidates the displaced player readiness');
  assert.equal(room.current.pickReady[priority.playerId], undefined, 'changing the priority animal clears its earlier readiness');
  assert.equal(room.demo.guide.selectionPractice, 'shared-priority');
  assert.equal(room.demo.guide.step, 'ready');
  assert.equal(room.demo.guide.actionType, 'confirm_pick_animal');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  const priorityReady = structuredClone(room.demo.guide);
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, priorityReady);
  room = confirmCrowdPick(g, room);
  assert.equal(room.current.pickReady[priority.playerId].roleId, selected);
  for (const [playerId, roleId] of Object.entries(locked)) assert.equal(room.current.picks[playerId], roleId);
  assert.equal(g.entry.openingPlayerId, original);
  const continued = finish(g, current => current.roundNumber === 2 && current.phase === 'pregame');
  room = continued.room;
  assert.ok(room.current.picks[first.playerId], 'the displaced first-ranked player receives another available animal');
  assert.notEqual(room.current.picks[first.playerId], selected);
  assert.equal(room.current.picks[priority.playerId], selected);
  assert.equal(new Set(Object.values(room.current.picks)).size, 8);
  assert.ok(continued.drafts.every(draft => !draft.manual), 'remaining shared selectors finish quietly after priority practice');
  assert.equal(finish(g).room.phase, 'finished');
});

for (const seed of [3, 8, 97]) {
  test(`natural score ordering with seed ${seed} teaches eighth/first/fifth views then silently chooses for the original third-round player`, () => {
    for (const targetNumber of [2, 3, 8]) {
      const g = setup('player', seed);
      chooseOpeningDeerTarget(g, targetNumber);
      const firstSettlement = finish(g, current => current.roundNumber === 1 && current.phase === 'settlement').room;
      const opening = g.entry.openingPlayerId;
      let room = ownBanLesson(g);
      const order = [...room.players].sort((a, b) => room.totals[a.id] - room.totals[b.id] || a.number - b.number).map(player => player.id);
      assert.deepEqual(room.current.pickOrder, order, 'tutorial viewpoints follow the real first-round score order');
      assert.deepEqual(room.current.banOrder, order.slice(0, 3));
      assert.ok(g.entry.engine.getPrivateRoom(g.id).rounds[0].results.every(result =>
        result.adjustment === (firstSettlement.current.adjustments[result.playerId] ?? 0)),
      'no invented penalty is used to force the opening deer into ban practice');
      const eighth = room.demo.guide.playerId;
      assert.equal(eighth, order[0]);
      assert.equal(room.demo.guide.selectionRank, 8);
      assert.equal(room.demo.viewerPlayerId, eighth);
      assert.equal(room.current.banOrder.indexOf(eighth), 0);
      assert.equal(g.entry.openingPlayerId, opening);
      assert.equal(g.entry.engine.demoOpeningPlayerId, opening);
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      assert.equal(room.demo.guide.waiting, true);
      const choices = draftChoices(room, eighth);
      assert.equal(choices.roles.length, 1);
      room = g.action({ type: 'stage_draft', playerId: eighth, ...choices, confirmed: true, revision: room.revision });
      room = pickLesson(g, 'shared-first');
      const first = room.demo.guide.playerId;
      assert.equal(first, order[7]);
      assert.equal(room.demo.viewerPlayerId, first);
      assert.ok(order.slice(0, 3).every(id => room.current.banConfirmed[id]));
      assert.deepEqual(order.slice(0, 3).map(id => room.current.bans[id].length), [1, 2, 3]);
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      const selected = manualPickRole(room);
      room = g.action({ type: 'pick', playerId: first, roleId: selected, revision: room.revision });
      assert.equal(room.demo.guide.step, 'ready');
      room = confirmCrowdPick(g, room);
      assert.equal(room.demo.guide.selectionPractice, 'shared-priority');
      const fifth = room.demo.guide.playerId;
      assert.equal(fifth, order[3]);
      assert.equal(room.demo.viewerPlayerId, fifth);
      assert.equal(room.demo.guide.targetRoleId, selected);
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      room = g.action({ type: 'pick', playerId: fifth, roleId: selected, revision: room.revision });
      assert.equal(room.demo.guide.step, 'ready');
      room = confirmCrowdPick(g, room);
      assert.equal(room.current.picks[first], undefined);
      assert.equal(room.current.picks[fifth], selected);
      room = finish(g, current => current.roundNumber === 3).room;
      assert.equal(room.demo.viewerPlayerId, opening, 'the third round restores the original seated visitor');
      assert.equal(g.entry.engine.demoOpeningPlayerId, opening);
      assert.equal(g.entry.engine.getPrivateRoom(g.id).rounds[1].picks[fifth], selected);
      assert.notEqual(g.entry.engine.getPrivateRoom(g.id).rounds[1].picks[first], selected, 'the stolen animal is not copied to the displaced selector');
      const third = finish(g, current => current.roundNumber === 3 && current.demo.guide?.kind === 'draft'
        && current.demo.guide.playerId === opening);
      room = third.room;
      assert.ok(third.drafts.filter(draft => draft.playerId !== opening).every(draft => !draft.manual));
      assert.equal(room.demo.guide.step, 'operate', 'already learned selection instructions do not repeat');
      assert.notEqual(room.demo.guide.manualDraft, true);
      assert.notEqual(room.demo.guide.manualPick, true);
      assert.equal(room.demo.guide.waiting, false);
      assert.equal(room.demo.automation.manual, false, 'round three quietly demonstrates the original player choice too');
      assert.equal(room.demo.automation.silent, true);
      assert.equal(room.demo.viewerPlayerId, opening);
      const before = structuredClone(room.current);
      for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().current, before);
      const roleId = room.demo.guide.payload.roleId, actionType = room.demo.guide.actionType;
      room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
      assert.equal(room.current.picks[opening], roleId);
      if (actionType === 'stage_draft') assert.equal(room.current.banConfirmed[opening], true);
      assert.equal(room.demo.viewerPlayerId, opening);
      assert.equal(finish(g).room.phase, 'finished', `seed ${seed}, deer target ${targetNumber}`);
    }
  });
}

test('later-round skills and receipts stay silent while selection practice temporarily changes only its teaching view', () => {
  for (const seed of [29, 97]) {
    const g = setup('player', seed);
    const room = finish(g, room => room.roundNumber === 2).room;
    const me = g.entry.openingPlayerId;
    assert.equal(room.demo.viewerPlayerId, room.current.pickOrder[0], 'the second-round ban lesson uses the actual eighth-ranked player');
    const result = finish(g);
    assert.equal(result.room.phase, 'finished');
    assert.ok(result.observations.length);
    assert.ok(result.observations.filter(item => item.round === 3).every(item => item.viewerPlayerId === me), 'third-round practice returns to the original visitor');
    const secondRoundSkills = result.observations.filter(item => item.round === 2 && ['pregame', 'playing', 'postgame'].includes(item.phase));
    assert.ok(secondRoundSkills.length);
    assert.equal(new Set(secondRoundSkills.map(item => item.viewerPlayerId)).size, 1, 'automatic skills never replace the selected teaching view');
    const skills = result.observations.filter(item => ['player', 'review'].includes(item.guide?.kind)
      || item.guide?.kind === 'progress' && item.guide.actionType === 'request_skill');
    assert.ok(skills.length);
    assert.ok(skills.every(item => item.operation.silent && !item.operation.manual));
    assert.ok(result.manual.every(operation => !['player', 'review', 'receipt'].includes(operation.kind)));
    assert.equal(result.observations.some(item => item.guide?.kind === 'receipt'), false);
    assert.ok(g.entry.engine.getPrivateRoom(g.id).rounds.slice(1).flatMap(round => round.skills).filter(request => request.collaboration)
      .every(request => request.collaboration.playerIds.every(id => request.collaboration.acknowledgedPlayerIds.includes(id))), 'the engine really completes recipients behind the fixed view');
  }
});

test('automation keys reject duplicate or stale steps, and pausing preserves the current choice', () => {
  const g = setup('player');
  let room = finish(g, room => room.demo.automation && !room.demo.automation.manual).room;
  const key = room.demo.automation.key;
  room = g.action({ type: 'demo_auto', automationKey: key });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: key }), { status: 409 });
  const guide = room.demo.guide;
  g.action({ type: 'demo_pause' });
  assert.equal(g.tick().demo.automation, null);
  assert.deepEqual(g.read().demo.guide, guide);
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, guide);
  assert.ok(room.demo.automation);
  const serialized = JSON.stringify(room.demo);
  for (const token of g.entry.controller.state(g.id).bots.values()) assert.equal(serialized.includes(token), false);
});

test('player practice submits the real chosen payload as the current bot and preserves private visibility between lessons', () => {
  const g = setup('player');
  let room = finish(g, room => room.phase === 'pregame' && room.demo.guide?.step === 'operate' && room.demo.guide.roleId === 4).room;
  const actor = room.demo.guide.playerId;
  assert.equal(room.demo.viewerPlayerId, actor);
  const target = room.players.find(player => player.number === 3).id;
  room = g.action({ type: 'request_skill', payload: { targetId: target }, revision: room.revision });
  const request = room.current.skills.find(item => item.playerId === actor && item.status === 'approved');
  assert.ok(request);
  assert.equal(request.automaticReason, 'score_only');
  assert.equal(request.payload.targetId, target);
  assert.equal(request.visibility, 'full');
  assert.equal(room.demo.guide.requestId, request.id);
  assert.equal(room.demo.guide.kind, 'review');
  assert.equal(room.demo.viewerPlayerId, actor);
  room = finish(g, room => room.demo.guide?.playerId && room.demo.guide.playerId !== actor).room;
  assert.equal(room.demo.viewerPlayerId, actor, 'a different introduction still uses the opening player identity');
  assert.equal(room.current.skills.find(item => item.id === request.id).visibility, 'full');
  room = finish(g, room => room.phase === 'playing' && room.demo.guide?.step === 'operate' && room.demo.guide.number === 2).room;
  const privateRequest = room.current.skills.find(item => item.id === request.id);
  assert.equal(privateRequest.visibility, 'status');
  assert.equal(privateRequest.payload, undefined);
  assert.notEqual(room.demo.viewerPlayerId, actor);
  assert.throws(() => g.action({ type: 'request_skill', playerId: actor, payload: { targetId: target }, revision: room.revision }), { status: 403 });
  const serialized = JSON.stringify(room);
  for (const token of g.entry.controller.state(g.id).bots.values()) assert.equal(serialized.includes(token), false);
});

test('player tutorials introduce skill progress once and keep later first-round skill steps silent until the receipt lesson', () => {
  const g = setup('player');
  const first = finish(g, room => room.phase === 'pregame' && room.demo.guide?.number === 5).room;
  const deer = first.players.find(player => player.number === 1).id;
  assert.equal(first.demo.viewerPlayerId, deer, 'the opening deer remains visible while other bots operate');
  assert.equal(first.demo.automation.manual, false);
  assert.equal(first.demo.automation.fast, true);
  const rest = finish(g);
  const firstRound = rest.manual.filter(operation => operation.round === 1);
  assert.ok(firstRound.every(operation => !operation.playerId || ['player:elimination', 'settlement:details', 'recipient:receipt'].includes(operation.lesson)
    || rest.room.players.find(player => player.id === operation.playerId).number <= 4));
  assert.ok(!firstRound.some(operation => operation.lesson === 'progress:skill'), 'the initial progress introduction already happened before the quiet steps');
  const full = finish(setup('player'));
  assert.equal(full.manual.filter(operation => operation.lesson === 'progress:skill').length, 1);
  const laterPreparation = full.observations.filter(item => item.round === 1 && item.phase === 'pregame'
    && ['player', 'review', 'progress'].includes(item.guide?.kind) && item.guide.number > 4);
  assert.ok(laterPreparation.some(item => item.guide.number === 5 && item.guide.step === 'operate'), 'the viper performs a real declaration');
  assert.ok(laterPreparation.some(item => item.guide.number === 6 && item.guide.step === 'operate'), 'the monkey performs a real declaration');
  assert.ok(laterPreparation.every(item => !item.operation.manual && item.operation.silent));
  const beforeReceipt = laterPreparation.filter(item => item.guide.number < 8);
  const fullDeer = full.room.players.find(player => player.number === 1).id;
  assert.ok(beforeReceipt.every(item => item.viewerPlayerId === fullDeer), 'quiet preparations preserve the opening deer seat');
});

test('referee settlement practice requires checking details and saving a real -3 correction before confirming the next game', () => {
  const g = setup('judge');
  let room = finish(g, room => room.phase === 'settlement').room;
  assert.equal(room.demo.guide.kind, 'settlement');
  assert.equal(room.demo.guide.step, 'details');
  assert.throws(() => g.action({ type: 'confirm_settlement', revision: room.revision }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  const playerId = room.demo.guide.playerId;
  assert.equal(room.demo.guide.step, 'adjustment');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
  room = g.action({ type: 'adjust', playerId, value: 5, note: '违规一次', revision: room.revision });
  assert.equal(room.demo.guide.step, 'adjustment', 'a bonus does not complete penalty practice');
  room = g.action({ type: 'adjust', playerId, value: -5, note: '违规一次', revision: room.revision });
  assert.equal(room.demo.guide.step, 'adjustment', 'the old -5 value does not complete the updated practice');
  room = g.action({ type: 'adjust', playerId, value: -3, note: '违规一次', revision: room.revision });
  assert.equal(room.current.adjustments[playerId], -3);
  assert.equal(room.demo.guide.step, 'adjustment-review');
  assert.equal(room.demo.guide.playerId, playerId);
  assert.equal(room.demo.guide.waiting, false);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.automation.lesson, 'settlement:adjustment-review');
  assert.equal(room.current.notes[playerId], '违规一次');
  const review = structuredClone(room.demo.guide), revision = room.revision;
  assert.throws(() => g.action({ type: 'confirm_settlement', revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (let poll = 0; poll < 4; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, review);
    assert.equal(room.revision, revision);
  }
  g.action({ type: 'demo_pause' });
  for (let poll = 0; poll < 3; poll++) assert.deepEqual(g.tick().demo.guide, review);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: review.key }), { status: 409 });
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, review);
  room = g.action({ type: 'demo_next', guideKey: review.key });
  assert.equal(room.demo.guide, null);
  assert.equal(room.demo.automation.payload.type, 'confirm_settlement');
  assert.equal(room.demo.automation.manual, true);
  room = g.action({ type: 'confirm_settlement', revision: room.revision });
  assert.equal(room.roundNumber, 2);
  assert.equal(room.rounds[0].results.find(result => result.playerId === playerId).adjustment, -3);
  const result = finish(g);
  assert.ok(result.manual.some(item => item.lesson === 'stage:settlement:final'));
});

test('the player draw introduction and the referee identity introduction each require one acknowledgement', () => {
  for (const mode of ['player', 'judge']) {
    const g = setup(mode);
    let room = finish(g, room => room.phase === 'lobby' && room.players.length === 8).room;
    assert.equal(room.phase, 'lobby');
    assert.equal(room.demo.guide.kind, 'orientation');
    assert.equal(room.demo.guide.step, 'room-setup');
    assert.equal(room.demo.automation.manual, true);
    for (let poll = 0; poll < 8; poll++) assert.deepEqual(g.tick().demo.guide, room.demo.guide);
    room = g.action(mode === 'judge' ? { type: 'draw', revision: room.revision }
      : { type: 'demo_next', guideKey: room.demo.guide.key });
    assert.equal(room.phase, 'draw');
    if (mode === 'player') {
      assert.equal(room.demo.guide.kind, 'orientation');
      assert.equal(room.demo.guide.step, 'draw');
      assert.equal(room.demo.automation.manual, true);
      assert.equal(g.entry.engine.getPrivateRoom(g.id).current.god.borrowedRoleId, null);
      for (let poll = 0; poll < 8; poll++) assert.deepEqual(g.tick().demo.guide, room.demo.guide);
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      room = refreshPractice(g, room);
    }
    assert.equal(room.demo.guide.kind, 'god', 'the native borrowing step is preserved');
    if (mode === 'player') {
      assert.equal(room.demo.automation.manual, false);
      assert.equal(room.demo.automation.silent, true);
    }
    room = g.action(mode === 'player' ? { type: 'demo_auto', automationKey: room.demo.automation.key }
      : { type: 'demo_next', guideKey: room.demo.guide.key });
    if (mode === 'judge') {
      assert.equal(room.demo.guide.step, 'operate');
      assert.equal(room.demo.guide.waiting, true);
      assert.equal(room.current.god.borrowedRoleId, null);
      room = g.action({ type: 'choose_god_role', roleId: room.demo.guide.payload.roleId, revision: room.revision });
    }
    assert.ok(g.entry.engine.getPrivateRoom(g.id).current.god.borrowedRoleId);
    assert.equal(room.demo.guide.kind, 'progress');
    if (mode === 'player') {
      assert.equal(room.demo.automation.manual, false);
      assert.equal(room.demo.automation.silent, true);
      room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
    } else {
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      assert.equal(room.demo.guide.kind, 'orientation');
      assert.equal(room.demo.guide.step, 'identities');
      assert.equal(room.demo.automation.manual, true);
      assert.equal(room.phase, 'draw');
      assert.equal(room.demo.guide.waiting, false);
      assert.throws(() => g.action({ type: 'advance', revision: room.revision }), { status: 409 });
      room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
      assert.equal(room.demo.guide.step, 'identities-confirm');
      assert.equal(room.demo.guide.waiting, true);
      assert.throws(() => g.action({ type: 'demo_next', guideKey: room.demo.guide.key }), { status: 409 });
      room = g.tick(7200);
      room = g.action({ type: 'advance', revision: room.revision });
    }
    assert.equal(room.phase, 'pregame');
    assert.deepEqual([...room.players].sort((a, b) => a.number - b.number).map(player => room.current.picks[player.id]), [4, 9, 20, 6, 13, 14, 17, 15]);
  }
});

test('the eighth pangolin notifies the field without the referee and teaches one actual receipt after the first seven lessons', () => {
  const g = setup('player');
  let room = finish(g, room => room.phase === 'pregame').room;
  const privateRoom = () => g.entry.engine.getPrivateRoom(g.id);
  const declaration = privateRoom().current.skills.find(item => item.automaticReason === 'entry_execution');
  const fullRequest = () => privateRoom().current.skills.find(item => item.id === declaration.id);
  const pangolin = privateRoom().players.find(player => player.number === 8).id;
  assert.equal(declaration.playerId, pangolin);
  assert.equal(declaration.status, 'approved');
  assert.equal(declaration.autoAccepted, true);
  assert.equal(declaration.collaboration.mode, 'two_step');
  const revision = room.revision;
  for (const payload of [{ type: 'notify_skill' }, { type: 'resolve_skill', approved: true }]) {
    assert.throws(() => g.action({ ...payload, requestId: declaration.id, revision }), { status: 409 });
  }
  assert.equal(privateRoom().revision, revision);
  const firstSeven = finish(g, room => room.demo.guide?.kind === 'player' && room.demo.guide.number === 8);
  room = firstSeven.room;
  assert.deepEqual([...new Set(firstSeven.observations.filter(item => item.guide?.kind === 'player' && item.guide.step === 'intro')
    .map(item => item.guide.number))], [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(firstSeven.observations.some(item => item.guide?.kind === 'receipt'), false);
  assert.deepEqual(fullRequest().collaboration.acknowledgedPlayerIds, [], 'no simulated receipt precedes the lesson');
  assert.equal(room.demo.viewerPlayerId, room.players.find(player => player.number === 1).id);
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  const guide = room.demo.guide, recipient = guide.playerId;
  assert.equal(room.phase, 'pregame');
  assert.equal(guide.kind, 'receipt');
  assert.equal(guide.sourcePlayerId, pangolin);
  assert.equal(guide.actionType, 'acknowledge_skill_collaboration');
  assert.equal(guide.roleId, 15);
  assert.equal(guide.requestId, declaration.id);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.viewerPlayerId, recipient);
  assert.equal(recipient, room.players.find(player => player.number === 1).id);
  assert.notEqual(recipient, pangolin);
  assert.equal(fullRequest().status, 'approved');
  assert.ok(fullRequest().acknowledgedAt);
  assert.ok(fullRequest().collaboration.playerIds.includes(recipient));
  assert.ok(runtimeSkillEffect(privateRoom(), fullRequest()).targetIds.includes(recipient));
  assert.equal(fullRequest().collaboration.playerIds.length, 7);
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (let poll = 0; poll < 10; poll++) {
    room = g.tick();
    assert.equal(room.demo.viewerPlayerId, recipient);
    assert.deepEqual(fullRequest().collaboration.acknowledgedPlayerIds, []);
  }
  const visibleRequest = room.current.skills.find(item => item.id === guide.requestId);
  assert.deepEqual(visibleRequest.collaboration.playerIds, [recipient], 'the recipient sees its native private collaboration projection');
  room = g.action({ type: 'acknowledge_skill_collaboration', requestId: guide.requestId, revision: room.revision });
  assert.equal(room.demo.viewerPlayerId, recipient);
  assert.equal(room.demo.automation, null, 'remaining recipients acknowledge quietly on bot ticks');
  assert.deepEqual(fullRequest().collaboration.acknowledgedPlayerIds, [recipient]);
  for (let poll = 0; poll < 12 && room.demo.guide?.kind === 'review'; poll++) {
    room = g.tick();
    assert.equal(room.demo.viewerPlayerId, recipient);
  }
  assert.ok(fullRequest().collaboration.playerIds.every(id => fullRequest().collaboration.acknowledgedPlayerIds.includes(id)));
  assert.equal(room.demo.automation.silent, true);
  assert.ok(fullRequest().collaboration.completedAt, 'all opening-rule receipts automatically finish the notification');
  assert.equal(fullRequest().executionConfirmed, true);
  assert.equal(finish(g).manual.filter(operation => operation.lesson === 'recipient:receipt').length, 0, 'later uses do not repeat the recipient tutorial');
});

test('an early pangolin receipt skips the recipient lesson and the other bots still confirm', () => {
  const g = setup('player');
  let room = finish(g, room => room.phase === 'pregame').room;
  const privateRoom = () => g.entry.engine.getPrivateRoom(g.id);
  const declaration = privateRoom().current.skills.find(item => item.automaticReason === 'entry_execution');
  const fullRequest = () => privateRoom().current.skills.find(item => item.id === declaration.id);
  const viewer = room.demo.viewerPlayerId;
  assert.equal(viewer, room.players.find(player => player.number === 1).id);
  room = g.action({ type: 'acknowledge_skill_collaboration', requestId: declaration.id, revision: room.revision });
  assert.deepEqual(fullRequest().collaboration.acknowledgedPlayerIds, [viewer]);
  const rest = finish(g, room => room.demo.guide?.kind === 'orientation' && room.demo.guide.step === 'pregame-ready');
  room = rest.room;
  assert.equal(rest.observations.some(item => item.guide?.kind === 'receipt'), false, 'no bot receipt is assigned to the visitor');
  assert.equal(room.demo.viewerPlayerId, viewer);
  assert.ok(fullRequest().collaboration.playerIds.every(id => fullRequest().collaboration.acknowledgedPlayerIds.includes(id)));
  assert.ok(fullRequest().collaboration.completedAt);
});

test('test observation can pause on actual randomized identities and inspect any native player view', () => {
  const g = setup('test');
  let room = finish(g, room => room.phase === 'draw').room;
  room = g.action({ type: 'demo_pause' });
  const revision = room.revision, picks = structuredClone(room.current.picks);
  for (let poll = 0; poll < 8; poll++) {
    room = g.tick();
    assert.equal(room.phase, 'draw');
    assert.equal(room.revision, revision);
    assert.deepEqual(room.current.picks, picks);
  }
  for (const player of room.players) {
    room = g.action({ type: 'demo_observer_view', playerId: player.id });
    assert.equal(room.demo.viewerPlayerId, player.id);
    assert.equal(room.demo.observer.view, player.id);
    assert.equal(room.current.god.borrowedRoleId, undefined, 'native player projection hides private borrowing choices');
    assert.equal(room.demo.guide, null);
    assert.equal(room.demo.automation, null);
  }
  room = g.action({ type: 'demo_observer_view', playerId: 'judge' });
  assert.equal(room.demo.viewerPlayerId, null);
  assert.equal(room.demo.observer.view, 'judge');
  assert.ok(Object.hasOwn(room.current.god, 'borrowedRoleId'), 'the referee projection retains the private borrowing choice');
  assert.equal(room.phase, 'draw');
  g.action({ type: 'demo_resume' });
  assert.equal(finish(g).room.phase, 'finished');
});

test('the first elimination is introduced at the actual role cards without changing the player practice seat', () => {
  const g = setup('player');
  let room = finish(g, room => room.demo.guide?.kind === 'elimination').room;
  const guide = room.demo.guide, viewer = room.demo.viewerPlayerId;
  assert.equal(room.phase, 'playing');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.current.rankings.includes(guide.playerId), false);
  for (let poll = 0; poll < 5; poll++) assert.equal(g.tick().demo.viewerPlayerId, viewer);
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.equal(room.demo.viewerPlayerId, viewer);
  assert.ok(room.current.rankings.includes(guide.playerId));
  assert.equal(finish(g).manual.filter(operation => operation.lesson === 'player:elimination').length, 0);
});

test('player settlement introduces recorded score details once and requires no referee penalty practice', () => {
  const g = setup('player');
  let room = finish(g, room => room.phase === 'settlement').room;
  const viewer = room.demo.viewerPlayerId;
  assert.equal(room.demo.guide.kind, 'settlement');
  assert.equal(room.demo.guide.step, 'details');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.current.skillResults.length, 8);
  assert.ok(room.current.skillResults.some(result => result.trace?.length), 'native score details retain individual effect records');
  assert.throws(() => g.action({ type: 'confirm_settlement', revision: room.revision }), { status: 409 });
  room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
  assert.equal(room.demo.guide, null);
  assert.equal(room.demo.viewerPlayerId, viewer);
  assert.equal(room.demo.automation.payload.type, 'confirm_settlement');
  assert.equal(room.demo.automation.manual, false);
  const result = finish(g);
  assert.equal(result.manual.some(operation => operation.lesson === 'settlement:adjustment'), false);
  assert.equal(result.manual.some(operation => operation.lesson === 'settlement:details'), false);
});

test('second-round ban practice stays on the eighth-ranked view through quiet other-player turns then switches to the first-ranked selector', () => {
  const g = setup('player');
  let room = ownBanLesson(g);
  const first = room.demo.guide;
  const opening = g.entry.openingPlayerId;
  assert.deepEqual(first.payload, { roleId: null, roles: [] });
  assert.equal(room.demo.viewerPlayerId, first.playerId);
  room = g.action({ type: 'demo_next', guideKey: first.key });
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.current.picks[first.playerId] ?? null, null);
  room = g.action({ type: 'stage_draft', playerId: first.playerId, ...draftChoices(room, first.playerId),
    confirmed: true, revision: room.revision });
  room = finish(g, room => room.demo.guide?.kind === 'draft').room;
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.silent, true);
  assert.equal(room.demo.guide.observingDraft, true);
  assert.equal(room.demo.viewerPlayerId, first.playerId, 'automatic ban turns do not take over the eighth-ranked practice view');
  room = pickLesson(g, 'shared-first');
  assert.equal(room.demo.viewerPlayerId, room.current.pickOrder.at(-1));
  assert.equal(room.demo.guide.selectionRank, 1);
  assert.equal(g.entry.openingPlayerId, opening, 'temporary lesson viewpoints preserve the original visitor');
});

test('player second settlement requires score overview then skill details acknowledgements before returning to the original third-round view', () => {
  const g = setup('player');
  let room = finish(g, current => current.phase === 'settlement' && current.roundNumber === 2).room;
  const overview = structuredClone(room.demo.guide), viewer = room.demo.viewerPlayerId;
  const revision = room.revision, adjustments = structuredClone(room.current.adjustments);
  assert.equal(overview.kind, 'settlement');
  assert.equal(overview.step, 'overview');
  assert.equal(overview.detailed, true);
  assert.equal(overview.waiting, false);
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.automation.lesson, 'settlement:overview');
  assert.ok(room.current.skillResults.length, 'the actual round has recorded animal skill results to inspect');
  assert.throws(() => g.action({ type: 'confirm_settlement', revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'advance', revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (let poll = 0; poll < 6; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, overview);
    assert.equal(room.demo.viewerPlayerId, viewer);
    assert.equal(room.revision, revision);
    assert.equal(room.roundNumber, 2);
  }
  g.action({ type: 'demo_pause' });
  for (let poll = 0; poll < 4; poll++) assert.deepEqual(g.tick().demo.guide, overview);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: overview.key }), { status: 409 });
  room = g.action({ type: 'demo_resume' });
  assert.deepEqual(room.demo.guide, overview);
  room = g.action({ type: 'demo_next', guideKey: overview.key });
  const guide = structuredClone(room.demo.guide);
  assert.equal(guide.kind, 'settlement');
  assert.equal(guide.step, 'skill-details');
  assert.equal(room.demo.automation.manual, true);
  assert.equal(room.demo.automation.lesson, 'settlement:skill-details');
  assert.equal(room.revision, revision, 'the overview acknowledgement does not settle or alter any score');
  assert.deepEqual(room.current.adjustments, adjustments);
  assert.throws(() => g.action({ type: 'demo_next', guideKey: overview.key }), { status: 409 });
  assert.throws(() => g.action({ type: 'confirm_settlement', revision }), { status: 409 });
  assert.throws(() => g.action({ type: 'demo_auto', automationKey: room.demo.automation.key }), { status: 409 });
  for (let poll = 0; poll < 3; poll++) {
    room = g.tick();
    assert.deepEqual(room.demo.guide, guide);
    assert.equal(room.demo.viewerPlayerId, viewer);
    assert.equal(room.revision, revision);
  }
  room = g.action({ type: 'demo_next', guideKey: guide.key });
  assert.equal(room.demo.guide, null);
  assert.equal(room.demo.automation.manual, false);
  assert.equal(room.demo.automation.kind, 'stage');
  assert.equal(room.demo.automation.payload.type, 'confirm_settlement');
  assert.deepEqual(room.current.adjustments, adjustments, 'the player lesson never enters referee penalty practice');
  assert.throws(() => g.action({ type: 'demo_next', guideKey: guide.key }), { status: 409 });
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  assert.equal(room.roundNumber, 3);
  assert.equal(room.phase, 'ban');
  assert.equal(room.demo.guide.kind, 'orientation');
  assert.equal(room.demo.guide.step, 'round-three');
  assert.equal(room.demo.viewerPlayerId, g.entry.openingPlayerId, 'round three restores the seated player before the BO introduction');
  const rest = finish(g);
  assert.equal(rest.manual.some(operation => operation.lesson === 'settlement:overview'), false);
  assert.equal(rest.manual.some(operation => operation.lesson === 'settlement:skill-details'), false, 'the second-round details gate never repeats');
  assert.equal(rest.manual.some(operation => operation.lesson === 'settlement:adjustment'), false);
});

test('automatic observation exposes native settlement details without applying tutorial penalties', () => {
  const g = setup('auto');
  const room = finish(g, room => room.phase === 'settlement').room;
  assert.equal(room.demo.guide, null);
  assert.equal(room.demo.automation, null);
  assert.equal(room.current.skillResults.length, 8);
  assert.ok(room.current.skillResults.every(result => Array.isArray(result.trace)), 'native per-effect scoring records remain available');
  assert.equal(Object.values(room.current.adjustments).some(value => value !== 0), false);
  const result = finish(g);
  assert.ok(result.room.rounds.every(round => round.results.every(score => score.adjustment === 0)), 'observation never invents a referee penalty');
  assert.equal(result.room.phase, 'finished');
});

test('round three introduces configurable BO once and quietly submits all animals from the original player seat', () => {
  for (const mode of ['judge', 'player']) {
    const g = setup(mode);
    let room = finish(g, room => room.roundNumber === 3).room;
    assert.equal(room.demo.guide.kind, 'orientation');
    assert.equal(room.demo.guide.step, 'round-three');
    assert.equal(room.demo.automation.manual, true);
    const viewer = room.demo.viewerPlayerId;
    if (mode === 'player') {
      assert.equal(viewer, g.entry.openingPlayerId);
      assert.equal(viewer, room.players.find(player => player.number === 1).id);
    }
    room = g.action({ type: 'demo_next', guideKey: room.demo.guide.key });
    const result = finish(g);
    assert.equal(result.observations.some(item => item.guide?.kind === 'orientation'), false, 'the BO introduction is not repeated on shared selection');
    const otherSkills = result.observations.filter(item => ['player', 'review'].includes(item.guide?.kind));
    assert.ok(otherSkills.length);
    assert.ok(otherSkills.every(item => !item.operation.manual && item.operation.silent));
    if (mode === 'player') {
      assert.ok(result.observations.every(item => item.viewerPlayerId === viewer), 'no third-round animal takes over the original visitor seat');
    }
  }
});

test('a manually chosen third-round kitten completes silently without taking over the opening deer seat', () => {
  const g = setup('player', 42);
  let room = finish(g, room => room.roundNumber === 3 && room.demo.guide?.kind === 'draft'
    && room.demo.guide.playerId === g.entry.openingPlayerId).room;
  const draft = room.demo.guide;
  room = g.action({ type: draft.actionType, roleId: 8,
    ...(draft.actionType === 'stage_draft' ? { roles: [], confirmed: false } : {}), revision: room.revision });
  assert.equal(room.current.picks[g.entry.openingPlayerId], 8, 'the ordinary player controls allow an explicit kitten choice');
  room = finish(g, room => room.roundNumber === 3 && room.phase === 'playing'
    && room.demo.guide?.kind === 'player' && room.demo.guide.roleId === 8 && room.demo.guide.step === 'intro').room;
  assert.equal(room.roundNumber, 3);
  assert.equal(room.phase, 'playing');
  const before = room.demo.viewerPlayerId;
  assert.equal(before, g.entry.openingPlayerId);
  assert.equal(room.demo.guide.roleId, 8);
  assert.equal(room.demo.automation.silent, true, 'already learned animal timing is not introduced again');
  assert.equal(room.demo.automation.manual, false);
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  const kitten = room.demo.guide.playerId;
  assert.equal(room.demo.guide.step, 'operate');
  assert.equal(room.demo.guide.actionType, 'request_skill');
  assert.equal(room.current.picks[kitten], 8);
  assert.equal(room.demo.viewerPlayerId, before, 'the actual animal operation does not switch the visitor perspective');
  assert.equal(room.demo.automation.silent, true);
  assert.equal(room.demo.automation.manual, false, 'third-round activation has no player form lesson');
  assert.ok(room.players.some(player => player.id === before));
  for (let poll = 0; poll < 4; poll++) assert.equal(g.tick().demo.viewerPlayerId, before);
  room = g.action({ type: 'demo_auto', automationKey: room.demo.automation.key });
  const requestId = room.demo.guide.requestId;
  assert.ok(g.entry.engine.getPrivateRoom(g.id).current.skills.some(request => request.id === requestId && request.playerId === kitten), 'the real kitten declaration is submitted behind the unchanged perspective');
  assert.equal(room.demo.viewerPlayerId, before);
  const result = finish(g);
  assert.equal(result.room.phase, 'finished');
  assert.ok(result.observations.every(item => item.viewerPlayerId === before), 'other animals do not take over the view after the kitten operation');
  const quiet = result.observations.filter(item => ['player', 'review', 'progress'].includes(item.guide?.kind)
    && item.guide.actionType === 'request_skill');
  assert.ok(quiet.length);
  assert.ok(quiet.every(item => item.operation.silent && !item.operation.manual));
});

test('later tutorial random picks avoid repeated table lessons and novice players also omit hawk', () => {
  for (const mode of ['player', 'judge']) {
    for (const seed of [1, 29, 97]) {
      const g = setup(mode, seed);
      assert.equal(finish(g).room.phase, 'finished', `${mode}, seed ${seed}`);
      const rounds = g.entry.engine.getPrivateRoom(g.id).rounds;
      assert.equal(rounds[0].picks[g.entry.engine.getPrivateRoom(g.id).players.find(player => player.number === 2).id], 9,
        'the first-round rabbit example is retained');
      for (const round of rounds.slice(1)) {
        const excluded = mode === 'player' ? [8, 9, 16] : [8, 9];
        assert.equal(Object.values(round.picks).some(role => excluded.includes(role)), false, `${mode}, seed ${seed}, round ${round.number}`);
        assert.equal(excluded.includes(round.god.borrowedRoleId), false, 'random god borrowing follows the same tutorial pool');
        assert.equal(Object.values(round.bans).flat().length, 6, 'normal selection and ban confirmations still complete');
      }
    }
  }
});

test('switching between tutorial and observer modes updates the later-round random pool', () => {
  for (const mode of ['auto', 'test']) {
    const g = setup('player');
    const later = { ...g.entry.engine.getPrivateRoom(g.id), roundNumber: 2 };
    assert.equal(g.entry.controller.chooseRole(later, [8, 9]), null);
    assert.equal(g.entry.controller.chooseRole(later, [16]), null);
    g.action({ type: 'demo_mode', mode });
    assert.ok([8, 9].includes(g.entry.controller.chooseRole(later, [8, 9])), 'observer choices include both animals');
    assert.equal(g.entry.controller.chooseRole(later, [16]), 16);
    g.action({ type: 'demo_mode', mode: 'judge' });
    assert.equal(g.entry.controller.chooseRole(later, [8, 9]), null);
    assert.equal(g.entry.controller.chooseRole(later, [16]), 16, 'referee teaching retains hawk');
  }
});

test('player and judge tutorials retain manual kitten, rabbit and hawk selections in later rounds', () => {
  for (const mode of ['player', 'judge']) {
    for (const roundNumber of [2, 3]) {
      for (const roleId of [8, 9, 16]) {
        let g, room;
        for (const seed of [42, 3, 8, 97]) {
          g = setup(mode, seed);
          room = finish(g, room => room.roundNumber === roundNumber && room.demo.guide?.kind === 'draft'
            && (mode === 'judge' || (roundNumber === 2 ? room.demo.guide.manualDraft
              : room.demo.guide.playerId === g.entry.openingPlayerId))).room;
          // Later random bans may legitimately exclude this animal. Exercise
          // manual selection in a naturally generated room where it is legal.
          const playerId = room.demo.guide.playerId;
          const banned = Object.entries(room.current.bans).filter(([id]) => id !== playerId).flatMap(([, roles]) => roles);
          if (!banned.includes(roleId)) break;
        }
        const guide = room.demo.guide;
        const payload = { type: guide.actionType, playerId: guide.playerId, roleId, revision: room.revision,
          ...(guide.actionType === 'stage_draft' ? { roles: [], confirmed: false } : {}) };
        assert.ok(!Object.entries(room.current.bans).filter(([id]) => id !== guide.playerId).flatMap(([, roles]) => roles).includes(roleId),
          `fixture ${mode} round ${roundNumber} role ${roleId} must leave the manually chosen animal available`);
        room = g.action(payload);
        assert.equal(room.current.picks[guide.playerId], roleId);
        if (guide.actionType === 'stage_draft') {
          assert.equal(room.demo.guide.payload.roleId, roleId, 'the guide retains the manual role');
          assert.equal(room.demo.guide.payload.roles.includes(roleId), false);
        }
        assert.equal(finish(g).room.phase, 'finished');
        assert.equal(g.entry.engine.getPrivateRoom(g.id).rounds[roundNumber - 1].picks[guide.playerId], roleId);
      }
    }
  }
});
