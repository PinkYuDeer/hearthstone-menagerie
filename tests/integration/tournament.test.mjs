import { hawkArmorAction } from '../helpers/hawk-armor-fixture.mjs';
import { ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../../lib/skills.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer, lanUrls } from '../../server.mjs';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';
import { prepareEntryNoticesAsync, completeEntryNoticesAsync } from '../helpers/integration-entry-notices.mjs';

function semanticCurrent(current) {
  const value = structuredClone(current);
  for (const skill of value.skills) if (skill.runtimeEffect?.targetIds) skill.runtimeEffect.targetIds.sort();
  return value;
}

async function harness(t, serverOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-tournament-'));
  const dataFile = join(directory, 'rooms.json');
  // This suite also exercises historical screenshot approval and manually
  // notified execution. Modern two-step gates have dedicated default-engine
  // coverage in two-step-execution.test.mjs.
  const server = await createServer({ authEnabled: false, ...serverOptions, dataFile, persistenceMode: 'legacy', engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, executionWorkflowVersion: 1, draftWorkflowVersion: 2, ...serverOptions.engineOptions } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeEventStreams();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  async function api(path, { method = 'GET', token, body, status = 200 } = {}) {
    const response = await fetch(`${base}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const value = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(value)}`);
    return value;
  }
  const session = async (name, role) => api('/api/session', { method: 'POST', body: { name: name.includes('#') ? name : `${name}#1000`, role }, status: 201 });
  return { api, session, server, dataFile, directory, base };
}

async function populatedRoom(h, plannedRounds = 3, title = '八人 BO3') {
  const judge = await h.session('裁判', 'judge');
  const players = await Promise.all(Array.from({ length: 8 }, (_, index) => h.session(`选手${index + 1}`, 'player')));
  let { room } = await h.api('/api/rooms', { method: 'POST', token: judge.token, body: { title, plannedRounds }, status: 201 });
  const rawAction = async (actor, type, payload = {}, status = 200) => {
    const result = await h.api(`/api/rooms/${room.id}/actions`, { method: 'POST', token: actor.token, body: hawkArmorAction(room, actor, { type, revision: room.revision, ...payload }), status });
    // Keep the fixture's audit assertions on the authorized judge view. The
    // action result itself remains the submitting actor's HTTP projection.
    if (result.room) ({ room } = await h.api(`/api/rooms/${room.id}`, { token: judge.token }));
    return result;
  };
  // A judge may pre-register a player; joining claims the stable seat identity.
  await rawAction(judge, 'set_seat', { seat: 1, name: players[0].name });
  const stableId = room.players[0].id;
  for (const [index, player] of players.entries()) await rawAction(player, 'join', { seat: index + 1 });
  assert.equal(room.players[0].id, stableId);
  const playerActors = new Map(room.players.map((player, index) => [player.id, players[index]]));
  const entryGame = { judge, actors: players, action: rawAction, actorForId: id => playerActors.get(id), get room() { return room; } };
  const action = async (actor, type, payload = {}, status = 200) => {
    if (type === 'start_game' && status === 200) await prepareEntryNoticesAsync(entryGame);
    const result = await rawAction(actor, type, payload, status);
    if (type === 'start_game' && status === 200) await completeEntryNoticesAsync(entryGame);
    return result;
  };
  return { judge, players, action, engine: h.server.tournamentEngine, refresh: async () => { ({ room } = await h.api(`/api/rooms/${room.id}`, { token: judge.token })); }, actorForId: id => playerActors.get(id), get room() { return room; } };
}

async function startFirstRound(game, { startGame = true, useHedgehog = false, skillRoles = null } = {}) {
  if (game.room.workflowVersion !== 2) {
    await game.action(game.judge, 'draw');
    assert.equal(game.room.phase, 'draw');
    assert.deepEqual([...game.room.players.map((player) => player.number)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
    await game.action(game.judge, 'draw');
  }
  await game.action(game.judge, 'begin_ban');
  const order = [...game.room.current.banOrder];
  for (const [index, playerId] of order.entries()) await game.action(game.judge, 'ban', { playerId, roles: [index + 1] });
  await game.action(game.judge, 'advance');
  if (game.room.workflowVersion === 2) {
    assert.equal(game.room.phase, 'draw');
    await game.action(game.judge, 'draw');
    await game.action(game.judge, 'draw');
    if (skillRoles) {
      // Skill/evidence fixtures declare their own identities; the production
      // opening draw excludes lion and monkey and has separate coverage.
      game.engine.getPrivateRoom(game.room.id).current.picks = Object.fromEntries(game.room.players.map((player, index) => [player.id, skillRoles[index]]));
      await game.refresh();
    }
    await game.action(game.judge, 'advance');
    assert.equal(game.room.phase, 'pregame');
    if (useHedgehog) {
      // These damage-report fixtures keep the historical stable seat layout
      // while explicitly selecting the animal that now owns the armor ability.
      const current = game.engine.getPrivateRoom(game.room.id).current;
      for (const [playerId, roleId] of Object.entries(current.picks)) if (roleId === 12) current.picks[playerId] = 21;
      await game.refresh();
    }
    if (startGame) await game.action(game.judge, 'start_game');
  }
  assert.equal(game.room.phase, game.room.workflowVersion === 2 && !startGame ? 'pregame' : 'playing');
  assert.equal(new Set(Object.values(game.room.current.picks)).size, 8);
  assert.ok(Object.values(game.room.current.picks).every((role) => role > 8));
}

async function startLaterRound(game) {
  const banned = [...game.room.current.banOrder];
  assert.equal(banned.length, 2);
  await game.action(game.judge, 'ban', { playerId: banned[0], roles: [1, 2, 3, 4] });
  await game.action(game.judge, 'ban', { playerId: banned[1], roles: [4, 5, 6, 7] }, 409);
  await game.action(game.judge, 'ban', { playerId: banned[1], roles: [5, 6, 7, 8] });
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'pick');
  const order = [...game.room.current.pickOrder];
  for (const [index, playerId] of order.entries()) await game.action(game.judge, 'pick', { playerId, roleId: index + 9 });
  // An already chosen identity may be changed during the pick stage.
  await game.action(game.judge, 'pick', { playerId: order[0], roleId: 20 });
  await game.action(game.judge, 'pick', { playerId: order[0], roleId: 9 });
  await game.action(game.judge, 'advance');
  if (game.room.workflowVersion === 2) {
    assert.equal(game.room.phase, 'pregame');
    await game.action(game.judge, 'start_game');
  }
  assert.equal(game.room.phase, 'playing');
}

async function acknowledgeFoxKnowledge(game) {
  for (const request of game.room.current.skills.filter(item => item.collaboration?.mode === 'acknowledgement' && !item.collaboration.completedAt)) {
    for (const playerId of request.collaboration.playerIds) {
      const actor = game.actorForId(playerId);
      assert.ok(actor, 'knowledge must be acknowledged by the actual target session');
      await game.action(actor, 'acknowledge_skill_collaboration', { requestId: request.id });
    }
  }
}

async function rankAll(game, ids) {
  for (const [index, playerId] of ids.entries()) await game.action(game.players[index], 'rank', { rank: index + 1, playerId });
  await acknowledgeFoxKnowledge(game);
  if (game.room.workflowVersion === 2) await game.action(game.judge, 'finish_game');
  await confirmPostgameCombat(game);
  await game.action(game.judge, 'prepare_settlement');
  assert.equal(game.room.phase, 'settlement');
}

async function confirmPostgameCombat(game) {
  for (const check of game.room.current.postgamePreparation?.combatChecks ?? []) {
    if (check.status === 'waiting') await game.action(game.judge, 'submit_postgame_combat_check', { skillRequestId: check.skillRequestId, noTrigger: !check.hasTrigger });
  }
}

async function selectLaterRoles(game, roleIds) {
  const ids = game.room.players.map((player) => player.id);
  assert.equal(new Set(roleIds).size, 8);
  const selected = new Map(ids.map((id, index) => [id, roleIds[index]]));
  const banned = Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1).filter((id) => !roleIds.includes(id)).slice(0, 8);
  await game.action(game.judge, 'ban', { playerId: game.room.current.banOrder[0], roles: banned.slice(0, 4) });
  await game.action(game.judge, 'ban', { playerId: game.room.current.banOrder[1], roles: banned.slice(4) });
  await game.action(game.judge, 'advance');
  for (const playerId of game.room.current.pickOrder) await game.action(game.judge, 'pick', { playerId, roleId: selected.get(playerId) });
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'pregame');
  return ids;
}

async function secondRoundWithRoles(h, roleIds) {
  const game = await populatedRoom(h, 2);
  await startFirstRound(game);
  await rankAll(game, game.room.players.map((player) => player.id));
  await game.action(game.judge, 'confirm_settlement');
  const ids = await selectLaterRoles(game, roleIds);
  return { game, ids };
}

test('complete BO3 lifecycle, cumulative order, revisions, negative corrections and overtime highest-score tie breaker', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h);
  assert.deepEqual(game.room.baseScores, [9, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(game.room.orderBasis, 'total');
  assert.equal(game.room.settings.skunkDamageMode, 'single');
  const ids = game.room.players.map((player) => player.id);
  const unrelatedJudge = await h.session('其他裁判', 'judge');
  await game.action(unrelatedJudge, 'draw', {}, 403);
  await game.action(game.players[0], 'draw', {}, 403);
  await game.action(game.players[0], 'join', { seat: 2 }, 409);
  const duplicate = await h.session('选手1', 'player');
  await game.action(duplicate, 'join', { seat: 3 }, 409);
  await game.action(game.players[0], 'rename', { playerId: ids[1], name: '冒名' }, 403);
  await game.action(game.players[1], 'rename', { name: '选手1#1000' }, 409);
  await game.action(game.players[1], 'rename', { name: '新名字#1000' });
  assert.equal((await h.api('/api/session', { token: game.players[1].token })).name, '新名字#1000');
  const stale = game.room.revision - 1;
  await game.action(game.judge, 'draw', { revision: stale }, 409);
  await startFirstRound(game);
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] });
  await game.action(game.players[1], 'rank', { rank: 2, playerId: ids[0] }, 409);
  await game.action(game.players[1], 'rank', { rank: 1, playerId: null });
  await rankAll(game, ids);
  await game.action(game.judge, 'adjust', { playerId: ids[0], value: -2, note: '判罚' });
  await game.action(game.judge, 'back_to_results');
  assert.equal(game.room.phase, game.room.workflowVersion === 2 ? 'postgame' : 'playing');
  await game.action(game.judge, 'prepare_settlement');
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.phase, 'ban');
  assert.equal(game.room.roundNumber, 2);
  assert.equal(game.room.rounds.length, 1);
  assert.equal(game.room.totals[ids[0]], 7);
  assert.equal(game.room.rounds[0].results[0].adjustment, -2);
  const totals = { ...game.room.totals };
  await game.action(game.judge, 'confirm_settlement', {}, 409);
  assert.deepEqual(game.room.totals, totals);
  await startLaterRound(game);
  await rankAll(game, [...ids.slice(1), ids[0]]);
  await game.action(game.judge, 'confirm_settlement');
  // Final round two last place differs from the cumulative lowest two.
  assert.deepEqual(game.room.current.banOrder, [ids[7], ids[6]]);
  await startLaterRound(game);
  await rankAll(game, ids);
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.phase, 'finished');
  assert.deepEqual(game.room.winnerIds, [ids[1]]);
  assert.equal(game.room.totals[ids[1]], 23);
  await game.action(game.judge, 'confirm_settlement', {}, 409);
  const beforeOvertime = { ...game.room.totals };
  await game.action(game.judge, 'add_overtime');
  assert.deepEqual(game.room.totals, beforeOvertime);
  assert.equal(game.room.plannedRounds, 4);
  assert.equal(game.room.roundNumber, 4);
  await startLaterRound(game);
  await rankAll(game, ids);
  await game.action(game.judge, 'adjust', { playerId: ids[0], value: 4, note: '加赛补分' });
  await game.action(game.judge, 'confirm_settlement');
  assert.deepEqual(game.room.winnerIds, [ids[0]], 'equal totals are resolved by the best confirmed settlement, including the overtime correction');
  assert.equal(game.room.totals[ids[0]], 30);
  assert.equal(game.room.totals[ids[1]], 30);
  assert.deepEqual(game.room.standingStats[ids[0]], { total: 30, highest: 13, last: 13, rounds: 4, scores: [7, 1, 9, 13] });
  assert.deepEqual(game.room.standingStats[ids[1]], { total: 30, highest: 9, last: 7, rounds: 4, scores: [7, 9, 7, 7] });
  assert.equal(game.room.rounds.length, 4);
  const fetched = await h.api(`/api/rooms/${game.room.id}`);
  assert.equal(JSON.stringify(fetched).includes('sessionToken'), false);
  assert.equal(JSON.stringify(fetched).includes(game.judge.token), false);
  const listed = await h.api('/api/rooms');
  assert.equal(listed.rooms[0].occupied, 8);
  assert.equal(listed.rooms[0].phase, 'finished');
  assert.equal(listed.rooms[0].players, undefined);
  const state = JSON.parse(await readFile(h.dataFile, 'utf8'));
  assert.equal(state.rooms[game.room.id].rounds.length, 4);
  // Legacy room persistence keeps JSON; discussions use their SQLite sidecar.
  assert.deepEqual((await readdir(h.directory)).sort(), ['backups', 'rooms.json', 'rooms.json.sqlite']);
  assert.ok((await readdir(join(h.directory, 'backups'))).some(name => name.startsWith('pre-start-') && name.endsWith('.sqlite')));
  const restored = new TournamentEngine(state);
  const recovered = restored.getRoom(game.room.id);
  const recoveredView = projectRoom(recovered, roomViewer(restored, restored.getPrivateRoom(game.room.id), restored.session(game.judge.token)));
  assert.deepEqual(recovered.rounds, state.rooms[game.room.id].rounds, 'restore preserves the complete private historical audit');
  for (const field of ['id', 'title', 'judgeName', 'plannedRounds', 'baseScores', 'orderBasis', 'workflowVersion', 'settings', 'phase', 'revision', 'roundNumber', 'players', 'rounds', 'totals', 'winnerIds', 'createdAt', 'judges', 'god']) assert.deepEqual(recoveredView[field], game.room[field], `restored ${field}`);
  for (const field of ['bans', 'banConfirmed', 'picks', 'banOrder', 'pickOrder', 'rankings', 'eliminationRounds', 'adjustments', 'notes', 'combatEvents', 'damageReports', 'notices', 'skillResults', 'skillTrace', 'god', 'godResult', 'timingRequiredPlayerIds', 'timingMissingPlayerIds']) assert.deepEqual(recovered.current[field], game.room.current[field], `restored current.${field}`);
  assert.deepEqual(recovered.current.skills, game.room.current.skills.map(({ visibility, runtimeEffect, ...skill }) => skill), 'restore retains all passive audit data; visibility and runtime execution are only HTTP projections');
  assert.deepEqual(Object.keys(game.room.current.skillStates).sort(), [...ids, game.room.god.id].sort());
  assert.equal(game.room.current.skillStates[game.room.players.find(player => game.room.current.picks[player.id] === 11).id].status, 'approved');
  assert.ok(Object.entries(game.room.current.skillStates).filter(([id]) => !game.room.current.skills.some(skill => skill.playerId === id)).every(([, state]) => state.status === 'unnecessary' && state.label === '无需发动'));
  assert.equal(restored.session(game.players[0].token).name, '选手1#1000');
  const recoveredJudge = restored.createSession({ name: '裁判#1000', role: 'judge' });
  assert.equal(restored.action(game.room.id, recoveredJudge.token, { type: 'add_overtime', revision: game.room.revision }).phase, 'ban');
});

test('simultaneous first-come BAN ownership, reconnect ownership, token privacy, HTTP validation and LAN info', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  const originalPlayer = game.players[0];
  const reconnected = await h.session(originalPlayer.name, 'player');
  const originalId = game.room.players[0].id;
  await game.action(reconnected, 'join', { seat: 1 });
  assert.equal(game.room.players[0].id, originalId);
  await game.action(originalPlayer, 'rename', { name: '旧会话' }, 403);
  await game.action(game.judge, 'begin_ban');
  const firstId = game.room.current.banOrder[0];
  const otherIndex = game.room.players.findIndex((player) => player.id !== firstId && player.seat !== 1);
  await game.action(game.players[otherIndex], 'ban', { roles: [1] });
  const first = game.room.players.find((player) => player.id === firstId);
  const firstActor = first.seat === 1 ? reconnected : game.players[first.seat - 1];
  await game.action(firstActor, 'ban', { roles: [1] }, 409);
  await game.action(firstActor, 'ban', { roles: [2] });
  await game.action(game.players[otherIndex], 'ban', { roles: [3] });
  await game.action(firstActor, 'ban', { roles: [1] });
  await h.api(`/api/rooms/${game.room.id}/actions`, { method: 'POST', body: { type: 'rank', rank: 1, playerId: originalId, revision: game.room.revision }, status: 403 });
  await h.api('/api/session', { method: 'POST', body: { name: '坏\n名字', role: 'player' }, status: 400 });
  await h.api('/api/rooms', { method: 'POST', token: game.judge.token, body: { title: '坏积分', baseScores: [1], plannedRounds: 3 }, status: 400 });
  await h.api('/api/rooms', { method: 'POST', token: originalPlayer.token, body: { title: '越权', plannedRounds: 1 }, status: 403 });
  await h.api('/api/rooms/no-room', { status: 404 });
  const info = await h.api('/api/info');
  assert.equal(info.port, h.server.address().port);
  assert.equal(info.localhost, `http://localhost:${info.port}`);
  assert.ok(info.urls.every((url) => /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(url)));
  const readerAbort = new AbortController();
  const stream = await fetch(`${h.base}/api/rooms/${game.room.id}/events?token=${reconnected.token}`, { signal: readerAbort.signal });
  assert.equal(stream.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  const reader = stream.body.getReader();
  const initial = new TextDecoder().decode((await reader.read()).value);
  assert.ok(initial.includes('data: '));
  assert.equal(initial.includes('sessionToken'), false);
  await game.action(firstActor, 'ban', { roles: [4] });
  const update = new TextDecoder().decode((await reader.read()).value);
  assert.ok(update.includes(`"revision":${game.room.revision}`));
  readerAbort.abort();
  await h.api(`/api/rooms/${game.room.id}/events?token=invalid`, { status: 403 });
});

test('HTTP BAN choices submit automatically: eight concurrent first-game choices and later two four-choice lists await only the judge', async t => {
  const h = await harness(t);
  const game = await populatedRoom(h, 2);
  let room = game.room;
  async function action(actor, type, payload = {}, status = 200) {
    const result = await h.api(`/api/rooms/${room.id}/actions`, { method: 'POST', token: actor.token, body: hawkArmorAction(room, actor, { type, revision: room.revision, ...payload }), status });
    if (result.room) ({ room } = await h.api(`/api/rooms/${room.id}`, { token: game.judge.token }));
    return result;
  }
  await action(game.judge, 'begin_ban');
  const draft = { type: 'ban', draftRound: 1, draftPhase: 'ban', revision: room.revision, confirmed: false };
  await Promise.all(game.players.map((actor, index) => h.api(`/api/rooms/${room.id}/actions`, { method: 'POST', token: actor.token, body: { ...draft, roles: [index + 1] } })));
  ({ room } = await h.api(`/api/rooms/${room.id}`, { token: game.judge.token }));
  assert.equal(room.phase, 'ban', 'choosing does not advance the tournament');
  assert.equal(new Set(Object.values(room.current.bans).flat()).size, 8);
  assert.ok(room.current.banOrder.every(id => room.current.banConfirmed[id]));
  await action(game.players[0], 'advance', {}, 403);
  await action(game.judge, 'advance');
  assert.equal(room.phase, 'draw');
  assert.deepEqual(room.players.map(player => player.number).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(new Set(Object.values(room.current.picks)).size, 8);
  assert.ok(Object.values(room.current.picks).every(roleId => roleId > 8));
  assert.ok(Number.isFinite(Date.parse(room.current.drawStartedAt)));
  const [playerView, secondView] = await Promise.all(game.players.slice(0, 2).map(actor => h.api(`/api/rooms/${room.id}`, { token: actor.token })));
  assert.deepEqual(playerView.room.current.picks, room.current.picks);
  assert.deepEqual(secondView.room.current.picks, room.current.picks);
  assert.equal(playerView.room.current.drawStartedAt, room.current.drawStartedAt);
  assert.equal(secondView.room.current.drawStartedAt, room.current.drawStartedAt);
  const drawnSave = JSON.parse(await readFile(h.dataFile, 'utf8'));
  assert.equal(drawnSave.rooms[room.id].current.drawStartedAt, room.current.drawStartedAt);
  const restoredDraw = new TournamentEngine(drawnSave).getRoom(room.id);
  assert.equal(restoredDraw.current.drawStartedAt, room.current.drawStartedAt);
  assert.deepEqual(restoredDraw.current.picks, room.current.picks);
  await action(game.judge, 'advance');
  const entryGame = { judge: game.judge, actors: game.players, action, get room() { return room; } };
  await prepareEntryNoticesAsync(entryGame);
  await action(game.judge, 'start_game');
  await completeEntryNoticesAsync(entryGame);
  for (const [index, player] of room.players.entries()) await action(game.judge, 'rank', { rank: index + 1, playerId: player.id });
  await action(game.judge, 'finish_game');
  await action(game.judge, 'prepare_settlement');
  await action(game.judge, 'confirm_settlement');
  assert.equal(room.roundNumber, 2);
  assert.equal(room.phase, 'ban');
  const actorFor = id => game.players.find(actor => actor.name === room.players.find(player => player.id === id).name);
  const [first, second] = room.current.banOrder;
  const outsider = game.players.find(actor => ![actorFor(first), actorFor(second)].includes(actor));
  await action(outsider, 'ban', { roles: [1, 2, 3, 4] }, 403);
  await action(actorFor(first), 'ban', { roles: [1, 2, 3] });
  await action(actorFor(second), 'ban', { roles: [5, 6, 7], confirmed: false });
  await action(game.judge, 'advance', {}, 409);
  await action(actorFor(first), 'ban', { roles: [1, 2, 3, 4], confirmed: false });
  await action(actorFor(second), 'ban', { roles: [5, 6, 7, 8], confirmed: false });
  assert.equal(room.phase, 'ban');
  await action(actorFor(second), 'advance', {}, 403);
  await action(game.judge, 'advance');
  assert.equal(room.phase, 'pick');
  const stored = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[room.id];
  assert.deepEqual(stored.current.bans[first], [1, 2, 3, 4]);
  assert.deepEqual(stored.current.bans[second], [5, 6, 7, 8]);
  assert.equal(stored.rounds.length, 1);
});

test('HTTP judge can choose a remaining God animal during the draw reveal while player views keep its choice private', async t => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  await game.action(game.judge, 'begin_ban');
  for (const [index, playerId] of game.room.current.banOrder.entries()) await game.action(game.judge, 'ban', { playerId, roles: [index + 1], confirmed: false });
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'draw');
  const start = game.room.current.drawStartedAt;
  const picks = structuredClone(game.room.current.picks);
  const unused = Array.from({ length: 20 }, (_, index) => index + 1).find(roleId => !Object.values(game.room.current.bans).flat().includes(roleId) && !Object.values(picks).includes(roleId));
  await game.action(game.players[0], 'choose_god_role', { roleId: unused }, 403);
  await game.action(game.judge, 'choose_god_role', { roleId: 1 }, 409);
  await game.action(game.judge, 'choose_god_role', { roleId: Object.values(picks)[0] }, 409);
  await game.action(game.judge, 'choose_god_role', { roleId: unused });
  assert.equal(game.room.current.god.borrowedRoleId, unused);
  assert.equal(game.room.phase, 'draw');
  assert.equal(game.room.current.drawStartedAt, start);
  assert.deepEqual(game.room.current.picks, picks);
  const publicPlayer = (await h.api(`/api/rooms/${game.room.id}`, { token: game.players[0].token })).room;
  assert.equal(Object.hasOwn(publicPlayer.current.god, 'borrowedRoleId'), false);
  assert.deepEqual(publicPlayer.current.picks, picks);
  await game.action(game.judge, 'draw');
  assert.equal(game.room.current.god.borrowedRoleId, null);
  assert.equal(game.room.current.god.chosenAt, undefined);
  assert.ok(Date.parse(game.room.current.drawStartedAt) > Date.parse(start));
  const saved = JSON.parse(await readFile(h.dataFile, 'utf8')).rooms[game.room.id];
  assert.equal(saved.current.god.borrowedRoleId, null);
  assert.equal(saved.current.god.chosenAt, undefined);
});

test('skills are owned requests with judge approval, automatic score, combat changes and pending settlement guard', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const game = await populatedRoom(h, 1, '技能结算');
  await startFirstRound(game, { startGame: false, skillRoles: [10, 11, 12, 13, 14, 15, 16, 17] });
  const roleOwner = (role) => game.room.players.find((player) => game.room.current.picks[player.id] === role);
  const actorFor = (player) => game.players[player.seat - 1];
  const fox = roleOwner(16);
  const skunk = roleOwner(12);
  const monkey = roleOwner(14);
  const wolf = roleOwner(17);
  assert.ok(fox && skunk && monkey && wolf);
  await game.action(game.judge, 'request_skill', { payload: { targetId: skunk.id } }, 403);
  await game.action(actorFor(fox), 'request_skill', { payload: { targetId: skunk.id } });
  let request = game.room.current.skills.at(-1);
  assert.equal(request.playerId, fox.id);
  assert.equal(request.roleId, 16);
  await game.action(actorFor(fox), 'request_skill', { payload: { targetId: wolf.id } }, 409);
  await game.action(actorFor(skunk), 'resolve_skill', { requestId: request.id, approved: true }, 403);
  await game.action(game.judge, 'resolve_skill', { requestId: request.id, approved: false, note: '目标修订' });
  assert.equal(game.room.current.skills.at(-1).status, 'rejected');
  await game.action(actorFor(fox), 'request_skill', { payload: { targetId: skunk.id } });
  request = game.room.current.skills.at(-1);
  await game.action(game.judge, 'resolve_skill', { requestId: request.id, approved: true });
  await game.action(game.judge, 'resolve_skill', { requestId: request.id, approved: true }, 409);
  await game.action(actorFor(wolf), 'request_skill', { payload: { targetIds: [fox.id, ...game.room.players.filter(player => ![wolf.id, fox.id].includes(player.id) && game.room.current.picks[player.id] !== 11).slice(0, 2).map(player => player.id)] } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await game.action(actorFor(monkey), 'request_skill', { payload: { winnerId: game.room.players[0].id, lastId: wolf.id } });
  request = game.room.current.skills.at(-1);
  await game.action(game.judge, 'start_game', {}, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: request.id, approved: true });
  await game.action(game.judge, 'start_game');
  await game.action(game.judge, 'record_combat', { killerId: wolf.id, victimId: fox.id, gameRound: 12, damage: 15 });
  const combat = game.room.current.combatEvents.at(-1);
  assert.equal(combat.lethal, true);
  await game.action(game.judge, 'remove_combat', { eventId: combat.id });
  assert.equal(game.room.current.combatEvents.length, 0);
  await game.action(game.judge, 'record_combat', { killerId: wolf.id, victimId: fox.id, gameRound: 12, damage: 5, lethal: false });
  const ids = game.room.players.map((player) => player.id);
  await rankAll(game, ids);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === wolf.id).skillScore, 0);
  await game.action(game.judge, 'adjust', { playerId: monkey.id, value: -1, note: '额外判罚' });
  await game.action(game.judge, 'confirm_settlement');
  const result = game.room.rounds[0].results.find((item) => item.playerId === monkey.id);
  assert.equal(result.skillScore, 3);
  assert.equal(result.adjustment, -1);
  assert.equal(result.finalScore, result.baseScore + 2);
  assert.equal(game.room.rounds[0].skills.filter(skill => !skill.automatic).length, 4);
  assert.equal(game.room.rounds[0].skills.filter(skill => skill.automatic && skill.roleId === 11).length, 1);
  assert.equal(game.room.rounds[0].combatEvents[0].lethal, false);
});

test('LAN invitation URLs omit benchmark, link-local and virtual adapters and prefer physical LAN', async (t) => {
  const ip = (address, extra = {}) => ({ address, family: 'IPv4', internal: false, ...extra });
  const interfaces = {
    Mihomo: [ip('198.18.0.1')],
    'vEthernet (Default Switch)': [ip('172.29.128.1')],
    'Hyper-V network': [ip('192.168.4.1')],
    WSL: [ip('172.20.128.1')],
    'Work VPN': [ip('10.0.0.9')],
    tun0: [ip('10.8.0.2')],
    Docker: [ip('172.17.0.1')],
    '以太网 2': [ip('169.254.241.77')],
    '测试网卡': [ip('198.19.255.254'), ip('127.0.0.1'), ip('0.0.0.0'), ip('239.1.1.1'), ip('300.1.1.1')],
    Public: [ip('203.0.113.8')],
    WLAN: [ip('192.168.1.10'), ip('fe80::1', { family: 'IPv6' })],
    OtherLAN: [ip('10.1.2.3')],
    '以太网': [ip('192.168.1.11'), ip('192.168.1.11')],
    Loopback: [ip('192.168.9.1', { internal: true })],
  };
  const expected = ['192.168.1.11', '192.168.1.10', '10.1.2.3', '203.0.113.8'];
  assert.deepEqual(lanUrls(4173, interfaces), expected.map((address) => `http://${address}:4173`));
  assert.deepEqual(lanUrls(4173, { Mihomo: interfaces.Mihomo, '以太网 2': interfaces['以太网 2'] }), []);
  const h = await harness(t, { networkInterfaces: () => interfaces });
  const info = await h.api('/api/info');
  assert.deepEqual(info.urls, expected.map((address) => `http://${address}:${info.port}`));
});

test('judge seat edits and renames preserve player identity and session ownership', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  const original = { ...game.room.players[0] };
  const owner = game.players[0];
  await game.action(game.judge, 'set_seat', { seat: 1, name: original.name });
  assert.deepEqual(game.room.players[0], original);
  assert.equal((await h.api('/api/session', { token: owner.token })).name, original.name);
  await game.action(game.judge, 'set_seat', { seat: 1, name: '裁判改昵称#1000' });
  assert.equal(game.room.players[0].id, original.id);
  assert.equal(game.room.players[0].connected, true);
  assert.equal((await h.api('/api/session', { token: owner.token })).name, '裁判改昵称#1000');
  await game.action(owner, 'join', { seat: 1 });
  await game.action(owner, 'rename', { name: '本人改昵称#1000' });
  await game.action(game.judge, 'rename', { playerId: original.id, name: '裁判再改昵称#1000' });
  assert.equal((await h.api('/api/session', { token: owner.token })).name, '裁判再改昵称#1000');
  await game.action(owner, 'join', { seat: 1 });
  assert.equal(game.room.players[0].id, original.id);
  await game.action(game.judge, 'rename', { playerId: original.id, name: game.room.players[1].name }, 409);
  assert.equal((await h.api('/api/session', { token: owner.token })).name, '裁判再改昵称#1000');
  await startFirstRound(game);
  await game.action(game.judge, 'rename', { playerId: original.id, name: '对局新昵称#1000' });
  await game.action(owner, 'rank', { rank: 1, playerId: original.id });
  assert.equal((await h.api('/api/session', { token: owner.token })).name, '对局新昵称#1000');
  const persisted = JSON.parse(await readFile(h.dataFile, 'utf8'));
  assert.equal(persisted.rooms[game.room.id].players[0].id, original.id);
  assert.equal(persisted.rooms[game.room.id].players[0].sessionToken, owner.token);
  assert.equal(persisted.sessions[owner.token].name, '对局新昵称#1000');
});

test('seat moves swap occupied seats or fill an empty seat without changing player identity or game records', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  // This fixture preserves the original draw-before-ban workflow.
  h.server.tournamentEngine.getPrivateRoom(game.room.id).workflowVersion = 1;
  const ids = game.room.players.map((player) => player.id);
  const outsider = await h.session('旁观裁判', 'judge');
  await game.action(game.players[0], 'move_seat', { playerId: ids[1], seat: 3 }, 403);
  await game.action(outsider, 'move_seat', { playerId: ids[0], seat: 3 }, 403);
  await game.action(game.players[0], 'move_seat', { seat: 0 }, 400);
  await game.action(game.players[0], 'move_seat', { seat: 2 });
  assert.equal(game.room.players.find((player) => player.id === ids[0]).seat, 2);
  assert.equal(game.room.players.find((player) => player.id === ids[1]).seat, 1);
  assert.equal(game.room.lastMembershipChange.type, 'move_seat');
  assert.equal(game.room.lastMembershipChange.playerId, ids[0]);
  await game.action(game.players[0], 'rename', { name: '换座后本人#1000' });
  await game.action(game.judge, 'draw');
  const numbers = Object.fromEntries(game.room.players.map((player) => [player.id, player.number]));
  const banOrder = [...game.room.current.banOrder];
  await game.action(game.judge, 'move_seat', { playerId: ids[0], seat: 3 });
  assert.equal(game.room.phase, 'draw');
  assert.deepEqual(Object.fromEntries(game.room.players.map((player) => [player.id, player.number])), Object.fromEntries(game.room.players.map((player) => [player.id, numbers[player.id]])));
  assert.deepEqual(game.room.current.banOrder, banOrder);
  await game.action(game.judge, 'begin_ban');
  for (const [index, playerId] of banOrder.entries()) await game.action(game.judge, 'ban', { playerId, roles: [index + 1] });
  await game.action(game.judge, 'advance');
  await game.action(game.judge, 'rank', { rank: 1, playerId: ids[0] });
  const current = structuredClone(game.room.current);
  const entryNotice = current.skills.find(skill => skill.roleId === 15);
  assert.ok(entryNotice, 'the seat-movement regression includes a live global entry notice');
  const totals = { ...game.room.totals };
  await game.action(game.players[0], 'move_seat', { seat: 5 });
  assert.deepEqual(semanticCurrent(game.room.current), semanticCurrent(current), 'seat movement keeps recipients, evidence revision and acknowledgement audit unchanged');
  const movedNotice = game.room.current.skills.find(skill => skill.id === entryNotice.id);
  assert.equal(movedNotice.evidenceRevision, entryNotice.evidenceRevision);
  assert.deepEqual(movedNotice.collaboration, entryNotice.collaboration);
  assert.deepEqual(game.room.totals, totals);
  assert.equal(game.room.players.find((player) => player.id === ids[0]).number, numbers[ids[0]]);
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] });
  const otherRoom = await populatedRoom(h, 1, '空位换座');
  const moving = otherRoom.room.players[0];
  await otherRoom.action(otherRoom.players[7], 'leave');
  await otherRoom.action(otherRoom.players[0], 'move_seat', { seat: 8 });
  assert.equal(otherRoom.room.players.find((player) => player.id === moving.id).seat, 8);
  assert.equal(otherRoom.room.players.some((player) => player.seat === 1), false);
});

test('pregame leave and kick delete the seat and totals, and draw departures reset the draw', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  h.server.tournamentEngine.getPrivateRoom(game.room.id).workflowVersion = 1;
  const ids = game.room.players.map((player) => player.id);
  await game.action(game.players[0], 'leave', { playerId: ids[1] }, 403);
  await game.action(game.players[0], 'kick', { playerId: ids[1] }, 403);
  await game.action(game.players[0], 'leave', { playerId: ids[0] });
  assert.equal(game.room.players.length, 7);
  assert.equal(game.room.players.some((player) => player.id === ids[0]), false);
  assert.equal(Object.hasOwn(game.room.totals, ids[0]), false);
  assert.equal(game.room.lastMembershipChange.type, 'leave');
  assert.equal(game.room.lastMembershipChange.name, '选手1#1000');
  assert.equal((await h.api('/api/rooms')).rooms.find((room) => room.id === game.room.id).occupied, 7);
  await game.action(game.players[0], 'rename', { name: '已退场' }, 403);
  const firstVacancy = game.room.seatHistory['1'];
  await game.action(game.players[0], 'join', { seat: 1, inheritPlayerId: firstVacancy.playerId, confirmInheritance: true });
  assert.notEqual(game.room.players.find((player) => player.seat === 1).id, ids[0]);
  await game.action(game.judge, 'draw');
  assert.equal(game.room.current.banOrder.length, 8);
  await game.action(game.judge, 'kick', { playerId: ids[1] });
  assert.equal(game.room.phase, 'lobby');
  assert.equal(game.room.players.length, 7);
  assert.ok(game.room.players.every((player) => player.number === null));
  assert.equal(game.room.current.banOrder.length, 0);
  assert.ok(game.room.current.rankings.every((id) => id === null));
  assert.equal(Object.hasOwn(game.room.totals, ids[1]), false);
  assert.equal(game.room.lastMembershipChange.type, 'kick');
  await game.action(game.judge, 'begin_ban', {}, 409);
  await game.action(game.judge, 'draw', {}, 409);
  // A lobby kick removes the old entrant and imposes no later name ban.
  const secondVacancy = game.room.seatHistory['2'];
  await game.action(game.players[1], 'join', { seat: 2, inheritPlayerId: secondVacancy.playerId, confirmInheritance: true });
  assert.notEqual(game.room.players.find((player) => player.seat === 2).id, ids[1]);
  await game.action(game.judge, 'draw');
  await game.action(game.players[2], 'leave');
  assert.equal(game.room.phase, 'lobby');
  assert.ok(game.room.players.every((player) => player.number === null));
  assert.equal(game.room.current.banOrder.length, 0);
});

test('started-game departures retain scoring records, left entrants can return, and kicked entrants need judge restoration', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  const ids = game.room.players.map((player) => player.id);
  await startFirstRound(game, { startGame: false });
  await game.action(game.judge, 'start_game');
  await game.action(game.players[0], 'request_skill', { payload: { targetId: ids[2] } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await acknowledgeFoxKnowledge(game);
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] });
  const currentBefore = structuredClone(game.room.current);
  const number = game.room.players[0].number;
  await game.action(game.players[0], 'leave');
  let departed = game.room.players.find((player) => player.id === ids[0]);
  assert.equal(departed.membership, 'left');
  assert.equal(departed.seat, null);
  assert.equal(departed.connected, false);
  assert.equal(departed.number, number);
  assert.equal(game.room.players.length, 8);
  assert.deepEqual(semanticCurrent(game.room.current), semanticCurrent(currentBefore));
  assert.equal(game.room.totals[ids[0]], 0);
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] }, 403);
  await game.action(game.players[0], 'move_seat', { seat: 1 }, 403);
  const newcomer = await h.session('赛事新名字', 'player');
  await game.action(newcomer, 'join', { seat: 1 }, 409);
  await game.action(game.players[0], 'join', { seat: 2 }, 409);
  await game.action(game.players[0], 'join', { seat: 1 });
  assert.equal(game.room.players.find((player) => player.id === ids[0]).membership, 'active');
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] });
  await game.action(game.judge, 'kick', { playerId: ids[0] });
  assert.equal(game.room.players.find((player) => player.id === ids[0]).membership, 'kicked');
  assert.deepEqual(semanticCurrent(game.room.current), semanticCurrent(currentBefore));
  await game.action(game.players[0], 'join', { seat: 1 }, 403);
  const freshSameName = await h.session('选手1', 'player');
  await game.action(freshSameName, 'join', { seat: 1 }, 403);
  await game.action(game.players[0], 'restore_player', { playerId: ids[0], seat: 1 }, 403);
  const unrelatedJudge = await h.session('其他恢复裁判', 'judge');
  await game.action(unrelatedJudge, 'restore_player', { playerId: ids[0], seat: 1 }, 403);
  await game.action(game.judge, 'restore_player', { playerId: ids[0], seat: 2 }, 409);
  await game.action(game.judge, 'restore_player', { playerId: ids[0], seat: 1 });
  departed = game.room.players.find((player) => player.id === ids[0]);
  assert.equal(departed.membership, 'active');
  assert.equal(departed.connected, false);
  assert.equal(game.room.lastMembershipChange.type, 'restore_player');
  await game.action(game.players[0], 'rename', { name: '尚未认领' }, 403);
  await game.action(game.players[0], 'join', { seat: 1 });
  await game.action(game.judge, 'kick', { playerId: ids[1] });
  await game.action(game.players[2], 'leave');
  assert.equal((await h.api('/api/rooms')).rooms.find((room) => room.id === game.room.id).occupied, 6);
  for (const [index, playerId] of ids.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'finish_game');
  await game.action(game.judge, 'prepare_settlement');
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.phase, 'finished');
  assert.equal(game.room.totals[ids[1]], 7);
  assert.equal(game.room.totals[ids[2]], 6);
  const historical = structuredClone(game.room.rounds);
  const totalBefore = { ...game.room.totals };
  await game.action(game.players[3], 'leave');
  assert.equal(game.room.players.length, 8);
  assert.deepEqual(game.room.rounds, historical);
  assert.deepEqual(game.room.totals, totalBefore);
  await game.action(game.players[4], 'move_seat', { seat: 4 });
  assert.deepEqual(game.room.rounds, historical);
  assert.deepEqual(game.room.totals, totalBefore);
  const persisted = JSON.parse(await readFile(h.dataFile, 'utf8'));
  const privateKicked = persisted.rooms[game.room.id].players.find((player) => player.id === ids[1]);
  assert.equal(privateKicked.sessionToken, null);
  assert.equal(privateKicked.membership, 'kicked');
  assert.equal(privateKicked.seat, null);
  assert.equal(persisted.rooms[game.room.id].rounds[0].results.length, 8);
});

test('legacy storage migrates seated entrants to active and never grants ownership to missing seats', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  const legacy = h.server.tournamentEngine.serialize();
  for (const player of legacy.rooms[game.room.id].players) delete player.membership;
  const engine = new TournamentEngine(legacy);
  assert.ok(engine.getRoom(game.room.id).players.every((player) => player.membership === 'active'));
  assert.equal(engine.listRooms()[0].occupied, 8);
  assert.equal(Object.hasOwn(legacy.rooms[game.room.id].players[0], 'membership'), false);
  const seatlessId = legacy.rooms[game.room.id].players[0].id;
  legacy.rooms[game.room.id].players[0].seat = null;
  engine.restore(legacy);
  assert.equal(engine.listRooms()[0].occupied, 7);
  const seatless = engine.getRoom(game.room.id).players.find((player) => player.id === seatlessId);
  assert.equal(seatless.membership, 'left');
  assert.equal(seatless.connected, false);
  assert.throws(() => engine.action(game.room.id, game.players[0].token, { type: 'rename', name: '无座位', revision: game.room.revision }), (error) => error.status === 403);
  assert.throws(() => engine.action(game.room.id, game.judge.token, { type: 'draw', revision: game.room.revision }), (error) => error.status === 409);
  const invalidDraw = engine.serialize();
  invalidDraw.rooms[game.room.id].phase = 'draw';
  engine.restore(invalidDraw);
  assert.throws(() => engine.action(game.room.id, game.judge.token, { type: 'begin_ban', revision: game.room.revision }), (error) => error.status === 409);
  const recovered = engine.action(game.room.id, game.players[0].token, { type: 'join', seat: 1, revision: game.room.revision });
  assert.equal(recovered.players.find((player) => player.id === seatlessId).membership, 'active');
  assert.equal(engine.listRooms()[0].occupied, 8);
});

test('workflow two bans by seat before draw, gates pre/during/post skills, and preserves cumulative pick order', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const game = await populatedRoom(h, 2);
  assert.equal(game.room.workflowVersion, 2);
  const ids = game.room.players.map((player) => player.id);
  const actors = new Map(ids.map((id, index) => [id, game.players[index]]));
  await game.action(game.judge, 'draw', {}, 409);
  await game.action(game.players[0], 'move_seat', { seat: 2 });
  await game.action(game.judge, 'begin_ban');
  assert.deepEqual(game.room.current.banOrder, [ids[1], ids[0], ...ids.slice(2)]);
  assert.ok(game.room.players.every((player) => player.number === null));
  await game.action(game.judge, 'advance', {}, 409);
  for (const [index, playerId] of game.room.current.banOrder.entries()) await game.action(actors.get(playerId), 'ban', { roles: [index + 1] });
  const bans = structuredClone(game.room.current.bans);
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'draw');
  assert.equal(Object.keys(game.room.current.picks).length, 8);
  assert.ok(Number.isFinite(Date.parse(game.room.current.drawStartedAt)));
  await game.action(game.judge, 'draw');
  await game.action(game.judge, 'draw');
  assert.deepEqual(game.room.current.bans, bans);
  assert.equal(new Set(game.room.players.map((player) => player.number)).size, 8);
  assert.ok(Object.values(game.room.current.picks).every((role) => role > 8));
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'pregame');
  const foxId = ids.find((id) => game.room.current.picks[id] === 16);
  await game.action(actors.get(foxId), 'request_skill', { payload: { targetId: ids[7] } });
  const preRequest = game.room.current.skills.at(-1);
  await game.action(actors.get(ids[7]), 'reply_skill', { requestId: preRequest.id, note: '目标不能自动获得协作权限' }, 403);
  await game.action(game.judge, 'require_skill_evidence', { requestId: preRequest.id, required: true });
  const screenshot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  const uploadResponse = await fetch(`${h.base}/api/rooms/${game.room.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${actors.get(ids[7]).token}`, 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('阵容证明.png'), 'X-Skill-Request': preRequest.id }, body: screenshot });
  const uploaded = await uploadResponse.json();
  assert.equal(uploadResponse.status, 201, JSON.stringify(uploaded));
  await game.action(actors.get(ids[7]), 'reply_skill', { requestId: preRequest.id, note: '已确认阵容限制', attachments: [uploaded.attachment.id] });
  assert.equal(game.room.current.skills.at(-1).status, 'pending');
  await game.action(game.judge, 'start_game', {}, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: preRequest.id, approved: true });
  await game.action(game.players[0], 'start_game', {}, 403);
  await game.action(game.judge, 'start_game');
  const skunkId = ids.find((id) => game.room.current.picks[id] === 12);
  await game.action(actors.get(skunkId), 'request_skill', { payload: { targetId: ids[0] } }, 409);
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.judge, 'finish_game', {}, 409);
  for (const [index, playerId] of ids.entries()) await game.action(actors.get(playerId), 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'notify_skill', { requestId: preRequest.id });
  await game.action(actors.get(ids[7]), 'complete_skill_collaboration', { requestId: preRequest.id });
  await game.action(game.judge, 'finish_game');
  assert.equal(game.room.phase, 'settlement', 'no postgame declarations skips directly to scoring');
  await game.action(game.judge, 'back_to_results');
  assert.equal(game.room.phase, 'postgame');
  await game.action(game.players[0], 'rank', { rank: 1, playerId: ids[0] }, 403);
  await game.action(game.judge, 'rank', { rank: 1, playerId: null });
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.judge, 'rank', { rank: 1, playerId: ids[0] });
  await game.action(game.judge, 'prepare_settlement');
  await game.action(game.judge, 'confirm_settlement');
  assert.deepEqual(game.room.current.banOrder, [ids[7], ids[6]]);
  assert.deepEqual(game.room.current.pickOrder, [...ids].reverse());
  await game.action(game.judge, 'ban', { playerId: ids[7], roles: [9, 10, 11, 12] });
  await game.action(game.judge, 'ban', { playerId: ids[6], roles: [13, 14, 15, 16] });
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'pick');
  for (const [index, playerId] of game.room.current.pickOrder.entries()) await game.action(actors.get(playerId), 'pick', { roleId: index + 1 });
  await game.action(game.judge, 'advance');
  assert.equal(game.room.phase, 'pregame');
  const lionId = ids[7];
  const weaselId = ids[2];
  await game.action(actors.get(lionId), 'request_skill', { payload: { gameRound: 10 } }, 409);
  await game.action(actors.get(weaselId), 'request_skill', { payload: { targetId: ids[0] } }, 409);
  await game.action(game.judge, 'start_game');
  await game.action(actors.get(lionId), 'request_skill', { payload: { gameRound: 10 } });
  const duringRequest = game.room.current.skills.at(-1);
  for (const [index, playerId] of ids.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'finish_game', {}, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: duringRequest.id, approved: false });
  await game.action(game.judge, 'finish_game');
  await game.action(actors.get(weaselId), 'request_skill', { payload: { targetId: ids[0] } });
  const postRequest = game.room.current.skills.at(-1);
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: postRequest.id, approved: true });
  await game.action(game.judge, 'prepare_settlement');
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === weaselId).skillScore, 1);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[0]).skillScore, -1);
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.phase, 'finished');
  assert.equal(game.room.rounds[0].skills.find(skill => skill.id === preRequest.id).replies[0].note, '已确认阵容限制');
});

test('reply ownership and judge-required screenshot evidence block approval until each target supplies valid attachments', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false, skillRoles: [10, 11, 12, 13, 14, 15, 16, 17] });
  const monkey = game.room.players.find((player) => game.room.current.picks[player.id] === 14);
  const owner = game.players[monkey.seat - 1];
  const targetA = game.room.players[0];
  const targetB = game.room.players[7];
  await game.action(owner, 'request_skill', { payload: { winnerId: targetA.id, lastId: targetB.id } });
  const requestId = game.room.current.skills.at(-1).id;
  const anonymousRequest = (await h.api(`/api/rooms/${game.room.id}`)).room.current.skills.find((request) => request.id === requestId);
  assert.equal(anonymousRequest.visibility, 'status');
  assert.equal(anonymousRequest.payload, undefined);
  const targetRequest = (await h.api(`/api/rooms/${game.room.id}`, { token: game.players[0].token })).room.current.skills.find((request) => request.id === requestId);
  assert.equal(targetRequest.visibility, 'status', 'being named as a target does not disclose another player\'s declaration');
  assert.equal(targetRequest.payload, undefined);
  const judgeRequest = (await h.api(`/api/rooms/${game.room.id}`, { token: game.judge.token })).room.current.skills.find((request) => request.id === requestId);
  assert.deepEqual(judgeRequest.payload, { winnerId: targetA.id, lastId: targetB.id });
  await game.action(game.players[1], 'reply_skill', { requestId, note: '无关选手不能回复' }, 403);
  await game.action(owner, 'require_skill_evidence', { requestId, required: true }, 403);
  await game.action(game.judge, 'require_skill_evidence', { requestId, required: true });
  assert.deepEqual(game.room.current.skills.at(-1).requiredEvidenceFromIds, [targetA.id, targetB.id]);
  const collaborationRequest = (await h.api(`/api/rooms/${game.room.id}`, { token: game.players[0].token })).room.current.skills.find((request) => request.id === requestId);
  assert.equal(collaborationRequest.visibility, 'collaboration');
  assert.equal(collaborationRequest.payload, undefined);
  assert.deepEqual(collaborationRequest.requiredEvidenceFromIds, [targetA.id]);
  await game.action(owner, 'reply_skill', { requestId, note: '申请人文字回复' });
  await game.action(game.judge, 'reply_skill', { requestId, note: '裁判文字回复' });
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true }, 409);
  const upload = async (actor, name) => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const response = await fetch(`${h.base}/api/rooms/${game.room.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent(name), 'X-Skill-Request': requestId }, body: png });
    const value = await response.json();
    assert.equal(response.status, 201, JSON.stringify(value));
    return value.attachment;
  };
  const proofA = await upload(game.players[0], 'a-proof.png');
  const proofB = await upload(game.players[7], 'b-proof.png');
  await game.action(game.players[0], 'reply_skill', { requestId, attachments: ['unknown-proof'] }, 400);
  await game.action(game.players[0], 'reply_skill', { requestId, attachments: [proofA.id, proofA.id] }, 400);
  await game.action(game.players[0], 'reply_skill', { requestId, attachments: [proofA.id] });
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true }, 409);
  await game.action(game.players[7], 'reply_skill', { requestId, attachments: [proofB.id] });
  // Judge corrections must not approve a new target using the old target's proof.
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true, payload: { lastId: game.room.players[6].id } }, 409);
  assert.equal(game.room.current.skills.at(-1).status, 'pending');
  assert.equal(game.room.current.skills.at(-1).payload.lastId, targetB.id);
  assert.deepEqual(game.room.current.skills.at(-1).requiredEvidenceFromIds, [targetA.id, targetB.id]);
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true });
  assert.equal(game.room.current.skills.at(-1).replies.at(-1).attachments[0].id, proofB.id);
  await game.action(game.judge, 'require_skill_evidence', { requestId, required: false }, 409);
  const fox = game.room.players.find((player) => game.room.current.picks[player.id] === 16);
  await game.action(game.players[fox.seat - 1], 'request_skill', { payload: { targetId: targetB.id } });
  const secondId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'require_skill_evidence', { requestId: secondId, required: true });
  await game.action(game.judge, 'require_skill_evidence', { requestId: secondId, required: false });
  await game.action(game.judge, 'resolve_skill', { requestId: secondId, approved: true });
  await game.action(game.judge, 'start_game');
  await rankAll(game, game.room.players.map((player) => player.id));
  await game.action(game.judge, 'confirm_settlement');
  const historical = game.room.rounds[0].skills.find((request) => request.id === requestId);
  assert.equal(historical.evidenceRequired, true);
  assert.equal(historical.replies.length, 4);
  assert.equal(JSON.stringify(historical).includes(owner.token), false);
});

test('viper pregame declaration starts play, but finish requires fixed-round targets confirmed by the judge', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false });
  const viper = game.room.players.find((player) => game.room.current.picks[player.id] === 13);
  const owner = game.players[viper.seat - 1];
  await game.action(owner, 'request_skill', { payload: { gameRound: 7, targetRank: 2 } });
  const requestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true });
  assert.equal(game.room.current.skills.at(-1).executionStatus, 'awaiting_target');
  await game.action(game.judge, 'confirm_viper_target', { requestId, payload: { targetId: game.room.players[0].id } }, 409);
  await game.action(game.judge, 'start_game');
  const ids = game.room.players.map((player) => player.id);
  for (const [index, playerId] of ids.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'finish_game', {}, 409);
  await game.action(owner, 'confirm_viper_target', { requestId, payload: { targetId: ids[0] } }, 403);
  await game.action(game.judge, 'confirm_viper_target', { requestId, payload: { gameRound: 8, targetId: ids[0] } }, 409);
  await game.action(game.judge, 'confirm_viper_target', { requestId, payload: { targetId: ids[0] } });
  assert.equal(game.room.current.skills.at(-1).executionStatus, 'confirmed');
  await game.action(game.judge, 'finish_game');
  await game.action(game.judge, 'prepare_settlement');
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[0]).skillScore, -2);
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[0].skills.find(skill => skill.id === requestId).payload.gameRound, 7);
});

test('workflow migration upgrades untouched lobby rooms and preserves legacy active games through restart and settlement', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  const lobbyState = h.server.tournamentEngine.serialize();
  delete lobbyState.rooms[game.room.id].workflowVersion;
  assert.equal(new TournamentEngine(lobbyState).getRoom(game.room.id).workflowVersion, 2);
  h.server.tournamentEngine.getPrivateRoom(game.room.id).workflowVersion = 1;
  game.room.workflowVersion = 1;
  await startFirstRound(game);
  const startedState = h.server.tournamentEngine.serialize();
  delete startedState.rooms[game.room.id].workflowVersion;
  const restarted = new TournamentEngine(startedState);
  assert.equal(restarted.getRoom(game.room.id).workflowVersion, 1);
  h.server.tournamentEngine.restore(restarted.serialize());
  assert.equal((await h.api(`/api/rooms/${game.room.id}`)).room.phase, 'playing');
  const fox = game.room.players.find((player) => game.room.current.picks[player.id] === 10);
  await game.action(game.players[fox.seat - 1], 'request_skill', { payload: { targetId: game.room.players[7].id } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await rankAll(game, game.room.players.map((player) => player.id));
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.workflowVersion, 1);
  assert.equal(game.room.phase, 'finished');
  assert.equal(game.room.rounds.length, 1);
});

test('judge observer screenshots explicitly satisfy target evidence without permitting player, request or changed-target forgery', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false, skillRoles: [10, 11, 12, 13, 14, 15, 16, 17] });
  const monkey = game.room.players.find((player) => game.room.current.picks[player.id] === 14);
  const bear = game.room.players.find((player) => game.room.current.picks[player.id] === 11);
  const owner = game.players[monkey.seat - 1];
  const targetA = game.room.players[0];
  const targetB = game.room.players[7];
  const outsideTarget = game.room.players[6];
  const upload = async (requestId, name) => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const response = await fetch(`${h.base}/api/rooms/${game.room.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${game.judge.token}`, 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent(name), 'X-Skill-Request': requestId }, body: png });
    const value = await response.json();
    assert.equal(response.status, 201, JSON.stringify(value));
    assert.deepEqual(value.attachment.uploadedBy, { name: game.judge.name, role: 'judge', playerId: null });
    return value.attachment;
  };
  await game.action(owner, 'request_skill', { payload: { winnerId: targetA.id, lastId: targetB.id } });
  const requestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'require_skill_evidence', { requestId, required: true });
  const proof = await upload(requestId, '裁判观战.png');
  await game.action(owner, 'reply_skill', { requestId, evidenceForIds: [targetA.id], attachments: [proof.id] }, 403);
  await game.action(game.players[0], 'reply_skill', { requestId, attachments: [proof.id] }, 403);
  await game.action(game.judge, 'reply_skill', { requestId, note: '只有文字不能代交', evidenceForIds: [targetA.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId, evidenceForIds: [outsideTarget.id], attachments: [proof.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId, evidenceForIds: [targetA.id, targetA.id], attachments: [proof.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId, evidenceForIds: ['foreign-player'], attachments: [proof.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId, attachments: [proof.id] });
  assert.deepEqual(game.room.current.skills.at(-1).replies.at(-1).evidenceForIds, []);
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true }, 409);
  await game.action(game.judge, 'reply_skill', { requestId, note: '裁判观战已核对两名目标', evidenceForIds: [targetB.id, targetA.id], attachments: [proof.id] });
  const delegated = game.room.current.skills.at(-1).replies.at(-1);
  assert.equal(delegated.playerId, null);
  assert.equal(delegated.role, 'judge');
  assert.deepEqual(delegated.evidenceForIds, [targetA.id, targetB.id]);
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true, payload: { lastId: outsideTarget.id } }, 409);
  assert.equal(game.room.current.skills.at(-1).status, 'pending');
  assert.equal(game.room.current.skills.at(-1).payload.lastId, targetB.id);
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true });
  await game.action(game.players[bear.seat - 1], 'request_skill', { payload: {} });
  const bearRequestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'require_skill_evidence', { requestId: bearRequestId, required: true });
  assert.deepEqual(game.room.current.skills.at(-1).requiredEvidenceFromIds, [bear.id]);
  await game.action(game.judge, 'reply_skill', { requestId: bearRequestId, evidenceForIds: [bear.id], attachments: [proof.id] }, 400);
  const bearProof = await upload(bearRequestId, '裁判核对巨型.png');
  await game.action(game.judge, 'reply_skill', { requestId: bearRequestId, evidenceForIds: [targetA.id], attachments: [bearProof.id] }, 400);
  await game.action(game.judge, 'reply_skill', { requestId: bearRequestId, evidenceForIds: [bear.id], attachments: [bearProof.id] });
  await game.action(game.judge, 'resolve_skill', { requestId: bearRequestId, approved: true });
  await game.action(game.judge, 'start_game');
  await rankAll(game, game.room.players.map((player) => player.id));
  await game.action(game.judge, 'confirm_settlement');
  const historical = game.room.rounds[0].skills.find((request) => request.id === requestId);
  assert.deepEqual(historical.replies.at(-1).evidenceForIds, [targetA.id, targetB.id]);
  const storedHistorical = h.server.tournamentEngine.getPrivateRoom(game.room.id).rounds[0].skills.find((request) => request.id === requestId);
  assert.equal(JSON.stringify(storedHistorical).includes(game.judge.token), false, 'viewer credentials never enter the saved audit history');
  assert.equal(new URL(historical.replies.at(-1).attachments[0].url, h.base).searchParams.get('token'), game.judge.token, 'the authorized viewer receives its own attachment access URL');
});

test('parrot approval separates copying from copied postgame use, preserves both in history, and resets for overtime', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const roles = [7, 6, 9, 13, 11, 18, 20, 1];
  const { game, ids } = await secondRoundWithRoles(h, roles);
  const owner = game.players[0];
  const use = { mode: 'use', targetId: ids[7] };
  await game.action(owner, 'request_skill', { payload: use }, 400);
  await game.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: ids[1] } });
  const rejected = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId: rejected, approved: false });
  await game.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: ids[1] } });
  const copyId = game.room.current.skills.at(-1).id;
  await game.action(owner, 'request_skill', { payload: use }, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: copyId, approved: true });
  assert.equal(game.room.current.skills.at(-1).payload.copiedRoleId, 6);
  await game.action(owner, 'request_skill', { payload: { mode: 'copy', targetId: ids[2] } }, 409);
  await game.action(owner, 'request_skill', { payload: use }, 409);
  await game.action(game.judge, 'start_game');
  await game.action(owner, 'request_skill', { payload: use }, 409);
  for (const [index, playerId] of ids.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'finish_game');
  await game.action(owner, 'request_skill', { payload: use });
  const useId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.judge, 'resolve_skill', { requestId: useId, approved: true });
  await game.action(owner, 'request_skill', { payload: use }, 409);
  await game.action(game.judge, 'prepare_settlement');
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[0]).skillScore, 0, 'copied theft +1 and automatic panda −1');
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[7]).skillScore, 0, 'copied theft −1 and automatic panda +1');
  await game.action(game.judge, 'confirm_settlement');
  const historical = structuredClone(game.room.rounds[1]);
  assert.equal(historical.picks[ids[0]], 7);
  assert.equal(historical.skills.find((skill) => skill.id === copyId).payload.copiedRoleId, 6);
  assert.equal(historical.skills.find((skill) => skill.id === useId).payload.copiedRoleId, 6);
  assert.equal(historical.skills.find((skill) => skill.id === useId).roleId, 7);
  await game.action(game.judge, 'add_overtime');
  assert.equal(game.room.current.skills.length, 0);
  await selectLaterRoles(game, roles);
  await game.action(owner, 'request_skill', { payload: use }, 400);
  assert.deepEqual(game.room.rounds[1], historical);
});

test('spider points follow actual lethal events, immune killers and combat corrections without death notices or invented eliminations', async (t) => {
  const h = await harness(t);
  const { game, ids } = await secondRoundWithRoles(h, [18, 11, 17, 21, 20, 7, 4, 19]);
  for (const [index, payload] of [[0, { targetId: ids[7] }], [1, {}], [2, { targetIds: [ids[7], ids[6], ids[5]] }], [3, {}]]) {
    await game.action(game.players[index], 'request_skill', { payload });
    await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  }
  const spiderId = game.room.current.skills.find((skill) => skill.playerId === ids[0]).id;
  await game.action(game.judge, 'start_game');
  await game.action(game.judge, 'record_combat', { killerId: ids[2], victimId: ids[7], gameRound: 11, damage: 6, lethal: false });
  assert.equal(game.room.current.notices.filter((notice) => notice.requestId === spiderId).length, 0);
  await game.action(game.judge, 'record_combat', { killerId: ids[2], victimId: ids[7], gameRound: 12, damage: 15, lethal: true });
  const killId = game.room.current.combatEvents.at(-1).id;
  const deathNotice = game.room.current.notices.find((notice) => notice.eventId === killId);
  assert.equal(deathNotice, undefined);
  await game.action(game.players[2], 'reply_skill', { requestId: spiderId, note: '观战通知不能自动授予技能协作权限' }, 403);
  await game.action(game.players[0], 'reply_skill', { requestId: spiderId, note: '申请人正在向裁判核对同时死亡' });
  await game.action(game.players[6], 'reply_skill', { requestId: spiderId, note: '无关选手不能加入协作' }, 403);
  assert.ok(game.room.current.rankings.every((id) => id === null), 'a poison notice requires the judge to register the actual elimination order');
  await game.action(game.judge, 'remove_combat', { eventId: killId });
  assert.equal(game.room.current.notices.some((notice) => notice.eventId === killId), false);
  await game.action(game.players[2], 'reply_skill', { requestId: spiderId, note: '已删除记录不能沿用协作权限' }, 403);
  await game.action(game.judge, 'record_combat', { killerId: ids[1], victimId: ids[7], gameRound: 12, damage: 15, lethal: true });
  const immuneKill = game.room.current.combatEvents.at(-1).id;
  assert.equal(game.room.current.notices.find((notice) => notice.eventId === immuneKill), undefined);
  for (const damage of [5, 5]) await game.action(game.judge, 'record_combat', { killerId: ids[2], victimId: ids[3], gameRound: 10, damage, lethal: false });
  await rankAll(game, ids);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[2]).skillScore, -1, 'only automatic panda applies; two five-damage hits and a removed wolf kill do not score');
  const immuneScore = game.room.current.skillResults.find((result) => result.playerId === ids[1]);
  assert.equal(immuneScore.skillScore, 0);
  assert.ok(immuneScore.trace.some(entry => entry.roleId === 18 && entry.immune && entry.attemptedDelta === -2));
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[1].combatEvents.some((event) => event.id === killId), false);
  assert.equal(game.room.rounds[1].skills.filter((skill) => skill.status === 'approved').length, 5, 'four submitted abilities and automatic panda');
});

test('v2 rooms always use single-hit skunk regardless of a stale cumulative client setting', () => {
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: '裁判', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: '单次伤害赛事', settings: { skunkDamageMode: 'cumulative' } });
  assert.equal(room.workflowVersion, 2);
  assert.equal(room.settings.skunkDamageMode, 'single');
});

test('direct engine replies require applicant ownership or explicit screenshot collaboration; targets, notices and God hosts cannot bypass authorization', async (t) => {
  const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false });
  await prepareEntryNoticesAsync(game);
  const engine = h.server.tournamentEngine;
  const roomId = game.room.id;
  const ids = game.room.players.map((player) => player.id);
  const owner = game.room.players.find((player) => game.room.current.picks[player.id] === 16);
  const ownerActor = game.players[owner.seat - 1];
  const targetIndex = game.room.players.findIndex((player) => player.id !== owner.id && player.seat !== 8 && game.room.current.picks[player.id] !== 11);
  const targetId = ids[targetIndex];
  const targetActor = game.players[targetIndex];
  const hostActor = game.players[7];
  const direct = (actor, type, payload = {}) => engine.action(roomId, actor.token, hawkArmorAction(engine.getPrivateRoom(roomId), actor, { ...payload, type, revision: engine.getPrivateRoom(roomId).revision }));
  const denied = (actor, requestId) => {
    const before = engine.serialize();
    assert.throws(() => direct(actor, 'reply_skill', { requestId, note: '不能绕过 HTTP 回复权限' }), (error) => error.status === 403 && error.message === '只有技能申请人、被要求协作提交截图的选手或本房间裁判可以回复');
    assert.deepEqual(engine.serialize(), before, 'unauthorized direct calls do not alter requests or revisions');
  };
  let room = direct(ownerActor, 'request_skill', { payload: { targetId } });
  const requestId = room.current.skills.at(-1).id;
  denied(targetActor, requestId);
  room = direct(ownerActor, 'reply_skill', { requestId, note: '申请人可以向裁判补充说明' });
  assert.equal(room.current.skills.at(-1).replies.at(-1).playerId, owner.id);
  direct(game.judge, 'require_skill_evidence', { requestId, required: true });
  room = direct(targetActor, 'reply_skill', { requestId, note: '被裁判要求提交截图的目标可协作' });
  assert.equal(room.current.skills.at(-1).replies.at(-1).playerId, targetId);
  direct(game.judge, 'require_skill_evidence', { requestId, required: false });
  denied(targetActor, requestId);
  room = direct(game.judge, 'resolve_skill', { requestId, approved: true });
  assert.ok(room.current.notices.some((notice) => notice.requestId === requestId && notice.targetIds.includes(targetId)));
  denied(targetActor, requestId);
  direct(game.judge, 'choose_god_role', { roleId: 19 });
  room = direct(game.judge, 'request_god_skill', { payload: { targetId } });
  const godRequestId = room.current.skills.at(-1).id;
  denied(targetActor, godRequestId);
  direct(game.judge, 'require_skill_evidence', { requestId: godRequestId, required: true });
  direct(targetActor, 'reply_skill', { requestId: godRequestId, note: 'God 目标同样只有显式截图协作权限' });
  direct(game.judge, 'require_skill_evidence', { requestId: godRequestId, required: false });
  direct(game.judge, 'resolve_skill', { requestId: godRequestId, approved: true });
  direct(game.judge, 'start_game');
  room = direct(game.judge, 'bind_god', { gameRound: 8, playerId: ids[7] });
  const godRequest = room.current.skills.find((request) => request.id === godRequestId);
  assert.equal(godRequest.actorType, 'god');
  assert.equal(godRequest.playerId, ids[7], 'binding sets the skill subject to the host');
  assert.equal(godRequest.ownerId, room.god.id, 'the God scoring identity remains the applicant');
  denied(hostActor, godRequestId);
  denied(targetActor, godRequestId);
  direct(game.judge, 'reply_skill', { requestId: godRequestId, note: '本房间裁判仍可处理 God 申请' });
});

test('panda late adjudication records judge corrections, recalculates settlement, and preserves immunity and copied-role identity', async (t) => {
  const h = await harness(t);
  const roles = [11, 4, 9, 18, 20, 7, 17, 19];
  const { game, ids } = await secondRoundWithRoles(h, roles);
  await game.action(game.players[4], 'request_skill', { payload: { simultaneousPlayerIds: [ids[3]] } }, 400);
  await game.action(game.players[4], 'request_skill', { payload: {} });
  const pandaId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId: pandaId, approved: true });
  const approvedAt = game.room.current.skills.at(-1).resolvedAt;
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { simultaneousPlayerIds: [ids[3]] } }, 409);
  await game.action(game.players[0], 'request_skill', { payload: {} });
  const bearId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId: bearId, approved: true });
  await game.action(game.judge, 'start_game');
  await game.action(game.players[4], 'adjudicate_panda', { requestId: pandaId, payload: { simultaneousPlayerIds: [ids[3]] } }, 403);
  await game.action(game.judge, 'adjudicate_panda', { requestId: bearId, payload: { simultaneousPlayerIds: [ids[3]] } }, 409);
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { targetId: ids[3] } }, 400);
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { overrides: [{ playerId: ids[4], delta: 1 }] } }, 400);
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { simultaneousPlayerIds: [ids[3]], overrides: [{ playerId: ids[1], delta: 1, reason: '观战确认该选手先于熊猫淘汰' }] }, note: '已核对观战记录' });
  let request = game.room.current.skills.find((skill) => skill.id === pandaId);
  assert.equal(request.status, 'approved');
  assert.equal(request.resolvedAt, approvedAt);
  assert.equal(request.judgeUpdates.length, 1);
  assert.equal(request.judgeUpdates[0].note, '已核对观战记录');
  await game.action(game.players[4], 'request_skill', { payload: {} }, 409);
  await rankAll(game, ids);
  const score = (id) => game.room.current.skillResults.find((result) => result.playerId === id).skillScore;
  assert.equal(score(ids[0]), 0, 'bear immunity still applies to panda adjudication');
  assert.equal(score(ids[1]), 1);
  assert.equal(score(ids[2]), -1);
  assert.equal(score(ids[3]), 0);
  assert.equal(score(ids[4]), 0);
  assert.equal(score(ids[5]), 1);
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { overrides: [{ playerId: ids[1], delta: -1, reason: '根据截图修正淘汰顺序' }] }, note: '最终复核' });
  assert.equal(score(ids[1]), -1, 'the settlement view updates without adding a new skill activation');
  assert.equal(score(ids[3]), 0, 'partial adjudication keeps the previously recorded simultaneous group');
  await game.action(game.judge, 'adjudicate_panda', { requestId: pandaId, payload: { overrides: [{ playerId: ids[1], delta: 2 }] } }, 400);
  request = game.room.current.skills.find((skill) => skill.id === pandaId);
  assert.equal(request.judgeUpdates.length, 2, 'a failed correction does not create an audit record or alter scoring');
  await game.action(game.judge, 'confirm_settlement');
  const historical = structuredClone(game.room.rounds[1]);
  assert.equal(historical.skills.find((skill) => skill.id === pandaId).judgeUpdates.length, 2);
  await game.action(game.judge, 'add_overtime');
  await selectLaterRoles(game, roles);
  await game.action(game.players[5], 'request_skill', { payload: { mode: 'copy', targetId: ids[4] } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  const copiedPanda = game.room.current.skills.find(skill => skill.playerId === ids[5] && skill.kind === 'use').id;
  await game.action(game.players[5], 'request_skill', { payload: { mode: 'use' } }, 409);
  await game.action(game.judge, 'start_game');
  await game.action(game.judge, 'adjudicate_panda', { requestId: copiedPanda, payload: { simultaneousPlayerIds: [ids[2]] }, note: '鹦鹉团宠核对' });
  const copied = game.room.current.skills.find((skill) => skill.id === copiedPanda);
  assert.equal(copied.roleId, 7);
  assert.equal(copied.payload.mode, 'use');
  assert.equal(copied.payload.copiedRoleId, 20);
  assert.equal(copied.automatic, true);
  assert.equal(copied.judgeUpdates.filter(update => update.kind === 'panda_adjudication').length, 1);
  assert.deepEqual(game.room.rounds[1], historical);
});

test('all twenty-one animals pass public request, judge approval, stage execution, scoring or notice, and historical settlement', async (t) => {
  const exercised = new Set();
  const groups = [
    { roles: [1, 2, 3, 4, 5, 6, 7, 8], scores: [-1, 2, -6, 3, 0, 1, 7, 6] },
    { roles: [9, 10, 11, 21, 13, 14, 15, 16], scores: [-1, 0, 0, 0, 0, 3, -2, 0] },
    { roles: [17, 18, 19, 20, 1, 2, 3, 4], scores: [1, -2, 0, 0, 1, 3, 1, 1] },
  ];
  for (const [groupIndex, group] of groups.entries()) {
    const h = await harness(t, { engineOptions: { randomInt: () => 0, godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
    const { game, ids } = await secondRoundWithRoles(h, group.roles);
    const totals = { ...game.room.totals };
    const use = async (index, payload = {}, supplement) => {
      const entry = group.roles[index] === 15 ? game.room.current.skills.find(item => item.playerId === ids[index] && item.automaticReason === 'entry_execution') : null;
      if (!entry) await game.action(game.players[index], 'request_skill', { payload });
      const requestId = entry?.id ?? game.room.current.skills.at(-1).id;
      assert.equal(game.room.current.skills.find(item => item.id === requestId).status, 'pending');
      assert.deepEqual(game.room.totals, totals, 'skill applications do not increment settled totals');
      await game.action(game.judge, 'resolve_skill', { requestId, approved: true, ...(supplement ? { payload: supplement } : {}) });
      const request = game.room.current.skills.find((skill) => skill.id === requestId);
      assert.equal(request.status, 'approved');
      exercised.add(group.roles[index]);
      return request;
    };
    let ranked;
    if (groupIndex === 0) {
      await use(2, { targetId: ids[7] });
      await use(3, { targetId: ids[0] });
      await use(4, { targetId: ids[5] });
      await use(6, { mode: 'copy', targetId: ids[3] });
      const copied = await use(6, { mode: 'use', targetId: ids[0] });
      assert.equal(copied.payload.copiedRoleId, 4);
      await game.action(game.judge, 'start_game');
      const lion = await use(0, { gameRound: 10 });
      const elephant = game.room.current.skills.find(request => request.playerId === ids[1] && request.roleId === 2);
      assert.equal(elephant.status, 'approved'); assert.equal(elephant.automatic, true);
      assert.equal(elephant.payload.rank, undefined, 'unregistered placement cannot trigger promotion');
      exercised.add(2);
      await use(7, { targetId: ids[5], effectiveRound: 6 });
      await game.action(game.judge, 'record_lion_survivor_board', { requestId: lion.id, gameRound: 11,
        players: ids.map((playerId, index) => ({ playerId, place: index + 1, health: 40 })),
        confirmed: true, note: '第11回合招募开始完整真实榜，末位存活者为第8席' });
      assert.notEqual(game.room.current.skills.find(request => request.id === lion.id).executionConfirmed, true);
      await game.action(game.players[7], 'acknowledge_skill_collaboration', { requestId: lion.id });
      await game.action(game.judge, 'complete_skill_collaboration', { requestId: lion.id });
      ranked = [ids[0], ids[2], ids[3], ids[1], ...ids.slice(4)];
      assert.deepEqual(game.room.current.notices.map((notice) => notice.roleId).sort((a, b) => a - b), [1, 8], '乌龟已改为积分被动，不产生英雄指挥通知');
    } else if (groupIndex === 1) {
      await use(2);
      await use(3);
      const poison = await use(4, { gameRound: 7, targetRank: 2 });
      await use(5, { winnerId: ids[0], lastId: ids[7] });
      await use(6, { targetId: ids[0] });
      await use(7, { targetId: ids[0] });
      await game.action(game.judge, 'start_game');
      await use(1, { targetId: ids[3], gameRound: 3 });
      const rabbit = await use(0, { effectiveRound: 4 }, { targetId: ids[3], canUpgrade: false });
      const rabbitNotice = game.room.current.notices.find((notice) => notice.requestId === rabbit.id);
      assert.equal(rabbitNotice.consumed, true);
      assert.equal(rabbitNotice.ineffective, true);
      assert.equal(rabbitNotice.immune, false);
      assert.equal(game.room.current.notices.find((notice) => notice.roleId === 10).immune, false);
      await game.action(game.judge, 'confirm_viper_target', { requestId: poison.id, payload: { targetId: ids[6] } });
      for (const [index, damage] of [4, 10].entries()) await game.action(game.judge, 'record_combat', { killerId: ids[0], victimId: ids[3], gameRound: index + 8, damage, lethal: false });
      ranked = ids;
      assert.ok(game.room.current.notices.some((notice) => notice.roleId === 15));
      assert.ok(game.room.current.notices.some((notice) => notice.roleId === 16));
    } else {
      await use(0, { targetIds: [ids[7], ids[6], ids[5]] });
      await use(1, { targetId: ids[7] });
      await use(2, { targetId: ids[1] });
      await use(3);
      await game.action(game.judge, 'start_game');
      await game.action(game.judge, 'record_combat', { killerId: ids[0], victimId: ids[7], gameRound: 10, damage: 20, lethal: true });
      const death = game.room.current.notices.find((notice) => notice.eventId);
      assert.equal(death, undefined);
      assert.equal(game.room.current.notices.some(notice => notice.roleId === 18), false);
      ranked = [ids[1], ids[2], ids[3], ids[4], ids[5], ids[6], ids[0], ids[7]];
    }
    assert.ok(game.room.current.rankings.every((id) => id === null), 'in-game notices do not invent Hearthstone placements');
    for (const [index, playerId] of ranked.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
    await acknowledgeFoxKnowledge(game);
    await game.action(game.judge, 'finish_game');
    if (groupIndex === 0) await use(5, { targetId: ids[0] });
    await confirmPostgameCombat(game);
    await game.action(game.judge, 'prepare_settlement');
    assert.deepEqual(ids.map((id) => game.room.current.skillResults.find((result) => result.playerId === id).skillScore), group.scores, `animal group ${groupIndex + 1}`);
    await game.action(game.judge, 'confirm_settlement');
    assert.equal(game.room.phase, 'finished');
    const round = game.room.rounds[1];
    assert.deepEqual(ids.map((id) => round.results.find((result) => result.playerId === id).skillScore), group.scores);
    assert.ok(round.skills.every((skill) => skill.status === 'approved'));
    assert.equal(JSON.stringify(round).includes(game.judge.token), false);
    const persisted = JSON.parse(await readFile(h.dataFile, 'utf8'));
    const restored = new TournamentEngine(persisted);
    const recovered = restored.getRoom(game.room.id);
    assert.deepEqual(recovered.rounds[1], persisted.rooms[game.room.id].rounds[1], 'private animal evidence survives restoration');
    const recoveredView = projectRoom(recovered, roomViewer(restored, restored.getPrivateRoom(game.room.id), restored.session(game.judge.token)));
    assert.deepEqual(recoveredView.rounds[1], round);
  }
  const h = await harness(t, { engineOptions: { godWorkflowVersion: 1, autoConfirmScoreSkills: false } });
  const { game, ids } = await secondRoundWithRoles(h, [12, 21, 11, 2, 3, 4, 6, 20]);
  await game.action(game.players[0], 'request_skill', { payload: { targetId: ids[0] } });
  const reflection = game.room.current.skills.at(-1);
  assert.equal(reflection.status, 'pending');
  await game.action(game.judge, 'resolve_skill', { requestId: reflection.id, approved: true });
  assert.equal(game.room.current.skills.find(skill => skill.id === reflection.id).roleId, 12);
  exercised.add(12);
  await game.action(game.judge, 'start_game');
  await rankAll(game, ids);
  assert.equal(game.room.current.skillResults.find(result => result.playerId === ids[0]).skillScore, 1, 'new skunk reverses the automatic panda penalty on itself');
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[1].skills.find(skill => skill.id === reflection.id).payload.targetId, ids[0]);
  assert.deepEqual([...exercised].sort((a, b) => a - b), Array.from({ length: 21 }, (_, index) => index + 1));
});

test('skunk reports accept optional source details, cap each source once, preserve win/tie, and gate play/postgame completion', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false, useHedgehog: true });
  const skunk = game.room.players.find((player) => game.room.current.picks[player.id] === 21);
  const owner = game.players[skunk.seat - 1];
  const ids = game.room.players.map((player) => player.id);
  const source = ids.find((id) => id !== skunk.id);
  const other = ids.find((id) => id !== skunk.id && id !== source);
  const below = ids.find((id) => ![skunk.id, source, other].includes(id));
  await game.action(game.judge, 'report_skunk_damage', { playerId: skunk.id, entries: [{ gameRound: 1, killerId: source, damage: 5 }] }, 409);
  await game.action(owner, 'request_skill', { payload: {} });
  const skillRequestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId: skillRequestId, approved: true });
  await game.action(game.judge, 'start_game');
  await game.action(game.players[0], 'report_skunk_damage', { playerId: skunk.id, entries: [{ gameRound: 1, killerId: source, damage: 5 }] }, 403);
  await game.action(owner, 'report_skunk_damage', { entries: [{ gameRound: 1, killerId: skunk.id, damage: 5 }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [{ killerId: source, damage: 9 }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [{ killerId: source }, { killerId: source, gameRound: 5 }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [{ killerId: source, gameRound: 0 }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [] }, 400);
  await game.action(owner, 'report_skunk_damage', { noTrigger: 'true', entries: [] }, 400);
  await game.action(owner, 'report_skunk_damage', { noTrigger: true, entries: [{ killerId: source }] }, 400);
  await game.action(owner, 'report_skunk_damage', { skillRequestId: 'unknown-skill', entries: [{ killerId: source }] }, 409);
  await game.action(game.judge, 'report_skunk_damage', { skillRequestId, playerId: other, entries: [{ killerId: source }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [{ gameRound: 1, outcome: 'win', killerId: source }] }, 400);
  await game.action(owner, 'report_skunk_damage', { entries: [{ gameRound: 1, outcome: 'unknown' }] }, 400);
  await game.action(owner, 'report_skunk_damage', { skillRequestId, entries: [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }, { killerId: source }] });
  let report = game.room.current.damageReports.at(-1);
  const reportId = report.id;
  assert.equal(report.status, 'pending');
  assert.equal(report.skillRequestId, skillRequestId);
  assert.equal(report.actorType, 'player');
  assert.equal(report.ownerId, skunk.id);
  assert.equal(report.noTrigger, false);
  assert.deepEqual(report.entries[2], { killerId: source, gameRound: null, damage: null, outcome: 'loss' });
  assert.deepEqual(report.submittedBy, { name: owner.name, role: 'player', playerId: skunk.id });
  assert.equal(game.room.current.combatEvents.length, 0);
  await game.action(owner, 'resolve_skunk_damage', { reportId, approved: true }, 403);
  for (const [index, playerId] of ids.entries()) await game.action(game.judge, 'rank', { rank: index + 1, playerId });
  await game.action(game.judge, 'finish_game', {}, 409);
  await game.action(game.judge, 'resolve_skunk_damage', { reportId, approved: true, note: '观战确认来源和扣血' });
  report = game.room.current.damageReports.at(-1);
  assert.equal(report.status, 'approved');
  assert.equal(report.eventIds.length, 0);
  assert.equal(game.room.current.combatEvents.length, 0, 'a source report never fabricates combat facts');
  await game.action(game.judge, 'resolve_skunk_damage', { reportId, approved: true }, 409);
  await game.action(game.judge, 'report_skunk_damage', { playerId: skunk.id, entries: [{ gameRound: 3, killerId: source, damage: 10 }, { gameRound: 3, killerId: other, damage: 10 }] });
  assert.equal(game.room.current.damageReports.at(-1).status, 'approved');
  await game.action(game.judge, 'record_combat', { killerId: source, victimId: skunk.id, gameRound: 3, damage: 10, lethal: false });
  await game.action(owner, 'report_skunk_damage', { entries: [{ gameRound: 7, outcome: 'loss', killerId: below, damage: 20 }] });
  const rejected = game.room.current.damageReports.at(-1).id;
  await game.action(game.judge, 'resolve_skunk_damage', { reportId: rejected, approved: false, note: '来源记错' });
  for (const gameRound of [6, 7]) await game.action(game.judge, 'record_combat', { killerId: below, victimId: skunk.id, gameRound, damage: 5, lethal: false });
  await game.action(game.judge, 'finish_game');
  assert.equal(game.room.phase, 'settlement');
  await game.action(game.judge, 'back_to_results');
  await game.action(owner, 'report_skunk_damage', { noTrigger: true, entries: [] });
  report = game.room.current.damageReports.at(-1);
  assert.equal(report.noTrigger, true);
  assert.deepEqual(report.entries, []);
  assert.equal(report.status, 'pending');
  await game.action(game.judge, 'prepare_settlement', {}, 409);
  await game.action(game.judge, 'resolve_skunk_damage', { reportId: report.id, approved: true });
  await game.action(game.judge, 'report_skunk_damage', { playerId: skunk.id, noTrigger: true });
  assert.deepEqual(game.room.current.damageReports.at(-1).entries, []);
  assert.equal(game.room.current.damageReports.at(-1).status, 'approved');
  await game.action(game.judge, 'prepare_settlement');
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === source).skillScore, -1);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === other).skillScore, 0, 'automatic bear immunity blocks反甲');
  assert.ok(game.room.current.skillResults.find(result => result.playerId === other).trace.some(entry => entry.roleId === 21 && entry.immune && entry.attemptedDelta === -1));
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === below).skillScore, 0, 'rejected reports and two subthreshold hits cannot trigger反甲');
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[0].damageReports.length, 5);
  assert.equal(game.room.rounds[0].damageReports[0].entries[0].outcome, 'win');
  assert.equal(game.room.rounds[0].damageReports[0].entries[1].outcome, 'tie');
  assert.equal(game.room.rounds[0].damageReports[3].noTrigger, true);
  assert.equal(JSON.stringify(game.room.rounds[0].damageReports).includes(owner.token), false);
  const restored = new TournamentEngine(JSON.parse(await readFile(h.dataFile, 'utf8')));
  assert.deepEqual(restored.getRoom(game.room.id).rounds[0].damageReports, game.room.rounds[0].damageReports);
});

test('parrot copied skunk reports remain independent of combat records and deduplicate qualifying sources', async (t) => {
  const h = await harness(t);
  const { game, ids } = await secondRoundWithRoles(h, [7, 21, 11, 9, 13, 14, 18, 20]);
  await game.action(game.players[0], 'request_skill', { payload: { mode: 'copy', targetId: ids[1] } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  const copiedReflection = game.room.current.skills.find(skill => skill.playerId === ids[0] && skill.kind === 'use');
  assert.equal(copiedReflection.automatic, true);
  assert.equal(copiedReflection.status, 'approved');
  assert.equal(copiedReflection.payload.copiedRoleId, 21);
  await game.action(game.judge, 'start_game');
  await game.action(game.players[0], 'report_skunk_damage', { entries: [{ gameRound: 9, killerId: ids[7], damage: 10 }] });
  const reportId = game.room.current.damageReports.at(-1).id;
  // This models a combat record arriving through an older saved state while a report awaits approval.
  const state = h.server.tournamentEngine.getPrivateRoom(game.room.id);
  state.current.combatEvents.push({ id: 'older-combat', killerId: ids[6], victimId: ids[0], gameRound: 9, damage: 5, lethal: false });
  await game.action(game.judge, 'resolve_skunk_damage', { reportId, approved: true });
  assert.equal(game.room.current.damageReports.at(-1).status, 'approved');
  assert.equal(game.room.current.combatEvents.length, 1);
  await game.action(game.judge, 'report_skunk_damage', { playerId: ids[0], entries: [{ killerId: ids[7] }] });
  await rankAll(game, ids);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[7]).skillScore, -1);
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === ids[6]).skillScore, -1, 'automatic panda applies; the five-damage hit still does not trigger反甲');
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[1].damageReports[0].playerId, ids[0]);
});

test('skunk reports accept all one hundred win/tie rounds without fabricating blood loss', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false, useHedgehog: true });
  const skunk = game.room.players.find((player) => game.room.current.picks[player.id] === 21);
  await game.action(game.players[skunk.seat - 1], 'request_skill', { payload: {} });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await game.action(game.judge, 'start_game');
  const entries = Array.from({ length: 100 }, (_, index) => ({ gameRound: index + 1, outcome: index % 2 ? 'tie' : 'win' }));
  await game.action(game.judge, 'report_skunk_damage', { playerId: skunk.id, entries: [...entries, { gameRound: 101, outcome: 'tie' }] }, 400);
  await game.action(game.judge, 'report_skunk_damage', { playerId: skunk.id, entries });
  assert.equal(game.room.current.damageReports[0].status, 'approved');
  assert.equal(game.room.current.damageReports[0].entries.length, 100);
  assert.equal(game.room.current.damageReports[0].eventIds.length, 0);
  assert.equal(game.room.current.combatEvents.length, 0);
  await rankAll(game, game.room.players.map((player) => player.id));
  assert.ok(game.room.current.skillResults.every((result) => result.skillScore === 0));
  await game.action(game.judge, 'confirm_settlement');
  assert.equal(game.room.rounds[0].damageReports[0].entries[99].gameRound, 100);
});

test('legacy pending skunk reports retain subthreshold losses and win/tie on approval without accumulating damage or fabricating events', async (t) => {
  const h = await harness(t);
  const game = await populatedRoom(h, 1);
  await startFirstRound(game, { startGame: false, useHedgehog: true });
  const skunk = game.room.players.find((player) => game.room.current.picks[player.id] === 21);
  const source = game.room.players.find((player) => player.id !== skunk.id).id;
  await game.action(game.players[skunk.seat - 1], 'request_skill', { payload: {} });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await game.action(game.judge, 'start_game');
  const saved = h.server.tournamentEngine.serialize();
  const entries = [{ gameRound: 1, outcome: 'win' }, { gameRound: 2, outcome: 'tie' }, { gameRound: 3, killerId: source, damage: 6, outcome: 'loss' }, { gameRound: 4, killerId: source, damage: 4, outcome: 'loss' }];
  saved.rooms[game.room.id].current.damageReports = [{ id: 'legacy-skunk-report', playerId: skunk.id, submittedBy: { name: '旧客户端选手', role: 'player', playerId: skunk.id }, status: 'pending', entries: structuredClone(entries), eventIds: [], createdAt: '2026-09-01T00:00:00.000Z', resolvedAt: null, judgeNote: '' }];
  saved.rooms[game.room.id].settings.skunkDamageMode = 'cumulative';
  h.server.tournamentEngine.restore(saved);
  assert.deepEqual(h.server.tournamentEngine.getRoom(game.room.id).current.damageReports[0].entries, entries);
  await game.action(game.judge, 'resolve_skunk_damage', { reportId: 'legacy-skunk-report', approved: true });
  assert.deepEqual(game.room.current.damageReports[0].entries, entries, 'approval preserves legacy facts without applying new-entry validation');
  assert.deepEqual(game.room.current.damageReports[0].eventIds, []);
  assert.equal(game.room.current.combatEvents.length, 0);
  await rankAll(game, game.room.players.map((player) => player.id));
  assert.equal(game.room.current.skillResults.find((result) => result.playerId === source).skillScore, 0, 'legacy 6 + 4 cannot meet the new single-hit threshold');
  await game.action(game.judge, 'confirm_settlement');
  assert.deepEqual(game.room.rounds[0].damageReports[0].entries, entries);
  const restored = new TournamentEngine(JSON.parse(await readFile(h.dataFile, 'utf8')));
  assert.deepEqual(restored.getRoom(game.room.id).rounds[0].damageReports, game.room.rounds[0].damageReports);
});

test('judge pending target revisions unlock legitimate screenshots, refresh evidence recipients, and do not approve or consume the skill', async (t) => {
  const h = await harness(t, { engineOptions: { autoConfirmScoreSkills: false } });
  const { game, ids } = await secondRoundWithRoles(h, [10, 9, 11, 12, 13, 14, 15, 16]);
  await game.action(game.judge, 'start_game');
  await game.action(game.players[0], 'request_skill', { payload: { effectiveRound: 4 } });
  const original = game.room.current.skills.at(-1);
  const requestId = original.id;
  assert.deepEqual(original.targetIds, []);
  await game.action(game.judge, 'require_skill_evidence', { requestId, required: true });
  assert.deepEqual(game.room.current.skills.at(-1).requiredEvidenceFromIds, [ids[0]]);
  const upload = async (actor, status = 201) => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
    const response = await fetch(`${h.base}/api/rooms/${game.room.id}/attachments`, { method: 'POST', headers: { Authorization: `Bearer ${actor.token}`, 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('上本金币截图.png'), 'X-Skill-Request': requestId }, body: png });
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value));
    return value.attachment;
  };
  await upload(game.players[1], 403);
  const ownProof = await upload(game.players[0]);
  await game.action(game.players[0], 'reply_skill', { requestId, attachments: [ownProof.id] });
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true, payload: { targetId: ids[1], canUpgrade: true } }, 409);
  assert.deepEqual(game.room.current.skills.at(-1).targetIds, [], 'failed approval cannot grant unconfirmed targets any access');
  await game.action(game.players[0], 'revise_skill', { requestId, payload: { targetId: ids[1] } }, 403);
  const otherJudge = await h.session('其他裁判', 'judge');
  await game.action(otherJudge, 'revise_skill', { requestId, payload: { targetId: ids[1] } }, 403);
  const foreign = await populatedRoom(h, 1, '另一个独立房间');
  await game.action(game.judge, 'revise_skill', { requestId, payload: { targetId: foreign.room.players[0].id } }, 400);
  await startFirstRound(foreign);
  await foreign.action(foreign.judge, 'revise_skill', { requestId, payload: { targetId: foreign.room.players[0].id } }, 400);
  await game.action(game.judge, 'revise_skill', { requestId, payload: { targetId: ids[1] }, note: '下回合实际对手已确认' });
  let request = game.room.current.skills.at(-1);
  assert.equal(request.id, original.id);
  assert.equal(request.createdAt, original.createdAt);
  assert.equal(request.status, 'pending');
  assert.equal(request.resolvedAt, null);
  assert.deepEqual(request.targetIds, [ids[1]]);
  assert.deepEqual(request.requiredEvidenceFromIds, [ids[1]]);
  assert.equal(request.judgeUpdates[0].kind, 'request_revision');
  assert.equal(game.room.current.skills.filter(skill => !skill.automatic).length, 1);
  assert.equal(game.room.current.skills.filter(skill => skill.automatic && skill.roleId === 11).length, 1);
  await game.action(game.players[0], 'request_skill', { payload: { effectiveRound: 5 } }, 409);
  await upload(game.players[2], 403);
  const proofA = await upload(game.players[1]);
  await game.action(game.players[1], 'reply_skill', { requestId, attachments: [proofA.id], note: '对手已提供金币面板' });
  await game.action(game.judge, 'revise_skill', { requestId, payload: { targetId: ids[4] }, note: '根据对阵信息更正对手' });
  request = game.room.current.skills.at(-1);
  assert.deepEqual(request.requiredEvidenceFromIds, [ids[4]]);
  assert.equal(request.replies.length, 2, 'historical replies remain visible but do not satisfy a new target requirement');
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true, payload: { canUpgrade: true } }, 409);
  await upload(game.players[1], 403);
  await game.action(game.players[1], 'reply_skill', { requestId, note: '旧目标不能继续参与' }, 403);
  const proofB = await upload(game.players[4]);
  await game.action(game.players[4], 'reply_skill', { requestId, attachments: [proofB.id] });
  await game.action(game.judge, 'resolve_skill', { requestId, approved: true, payload: { canUpgrade: true } });
  assert.equal(game.room.current.skills.at(-1).status, 'approved');
  await game.action(game.judge, 'revise_skill', { requestId, payload: { effectiveRound: 5 }, note: '裁判在结算前修正申报回合' });
  assert.equal(game.room.current.skills.at(-1).payload.effectiveRound, 5);
  await game.action(game.players[0], 'request_skill', { payload: { effectiveRound: 5 } });
  const secondRequestId = game.room.current.skills.at(-1).id;
  await game.action(game.judge, 'resolve_skill', { requestId: secondRequestId, approved: true, payload: { targetId: ids[3], canUpgrade: false } });
  await game.action(game.players[0], 'request_skill', { payload: { effectiveRound: 6, targetId: ids[3] } });
  await game.action(game.judge, 'resolve_skill', { requestId: game.room.current.skills.at(-1).id, approved: true });
  await game.action(game.players[0], 'request_skill', { payload: { effectiveRound: 7 } }, 409);
  await rankAll(game, ids);
  await game.action(game.judge, 'confirm_settlement');
  const historical = game.room.rounds[1].skills.find((skill) => skill.id === requestId);
  assert.equal(historical.judgeUpdates.filter(update => update.kind === 'request_revision').length, 3);
  assert.deepEqual(historical.targetIds, [ids[4]]);
  assert.equal(historical.replies.at(-1).attachments[0].id, proofB.id);
});
