import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { startFormalBetaIngestV2 } from '../../tools/formal-beta/run-v2.mjs';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { ROLE_NAMES, roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

const UUID = 'settlement-http-game';
const names = { elephant: '大象', mouse: '鼠鼠', deer: '小鹿', turtle: '乌龟', weasel: '黄鼠狼',
  bear: '熊', skunk: '臭鼬', viper: '蝮蛇', monkey: '猴子', 'mandarin-duck': '鸳鸯', panda: '熊猫', koi: '锦鲤', parrot: '鹦鹉' };
export const animalRole = animal => ROLE_NAMES.indexOf(names[animal] ?? animal);
const portUnavailable = error => error.syscall === 'listen' && ['EACCES', 'EADDRINUSE'].includes(error.code);
async function freePort() {
  for (let attempt = 0; ; attempt++) {
    const server = createNetServer();
    try {
      server.listen(0, '127.0.0.1'); await once(server, 'listening');
      const port = server.address().port; await new Promise(done => server.close(done)); return port;
    } catch (error) {
      if (attempt >= 7 || !portUnavailable(error)) throw error;
    }
  }
}
async function json(origin, path, body, token, expected = null) {
  const response = await fetch(origin + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body) });
  const value = await response.json();
  if (expected === null) assert.ok(response.ok, `${path}: ${response.status} ${JSON.stringify(value)}`);
  else assert.equal(response.status, expected, `${path}: ${JSON.stringify(value)}`);
  return value;
}

export async function settlementHttpFixture(t, { animal = 'elephant', roles, dice = [6, 6],
  declarations, websiteOptions = {}, automaticReferee = true, godAnimal = null, godPayload, godHost = 7,
  captureGameUuid = () => UUID, start = true } = {}) {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'settlement-run-v2-'));
  const websitePort = await freePort(), ingestPort = await freePort();
  let websiteOrigin = `http://127.0.0.1:${websitePort}`, ingestOrigin = `http://127.0.0.1:${ingestPort}`;
  const config = { dataDirectory: directory, websitePort, ingestPort, websiteOrigin, ingestOrigin,
    publicOrigin: websiteOrigin, host: '127.0.0.1', authEnabled: false };
  let db, internalToken, randomCalls = 0;
  const rollInputs = [...dice];
  const randomInt = maximum => { randomCalls++; return maximum === 6 ? (rollInputs.shift() ?? dice.at(-1)) - 1 : maximum - 1; };
  const createRuntime = () => startFormalBetaIngestV2(config, { createWebsite: options => {
    internalToken = options.platformInternalToken;
    // This domain fixture drives HTTP without keeping eight browser SSE tabs
    // open. Dedicated presence tests cover the real ten-second departure;
    // keep that unrelated timer from racing a valid revision during replays.
    return createServer({ ...options, presenceGraceMs: 120_000, ...websiteOptions, engineOptions: { randomInt, ...websiteOptions.engineOptions },
      ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0, ssePublishIntervalMs: 0,
      extension: context => { db = context.db; } });
  } });
  async function startRuntime() {
    for (let attempt = 0; ; attempt++) {
      try { return await createRuntime(); }
      catch (error) {
        // Probing and releasing an ephemeral port cannot reserve it for the
        // real listeners. Concurrent tests or Windows exclusions can take it;
        // run-v2 closes failed runtimes before this bounded startup-only retry.
        if (attempt >= 7 || !portUnavailable(error) || error.cleanupError) throw error;
        console.warn(`Retrying fixture listener after ${error.code} on port ${error.port}`);
        config.websitePort = await freePort(); config.ingestPort = await freePort();
        websiteOrigin = config.websiteOrigin = config.publicOrigin = `http://127.0.0.1:${config.websitePort}`;
        ingestOrigin = config.ingestOrigin = `http://127.0.0.1:${config.ingestPort}`;
      }
    }
  }
  let runtime = await startRuntime(), engine = runtime.website.tournamentEngine;
  t.after(async () => { await runtime.stop(); await rm(directory, { recursive: true, force: true }); });
  const judge = await json(websiteOrigin, '/api/session', { name: 'SettlementJudge#9100', role: 'judge' });
  const actors = [];
  for (let i = 0; i < 8; i++) actors.push(await json(websiteOrigin, '/api/session', { name: `Settlement${i + 1}#9100`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: 'Eight-source settlement integration', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}, expected = 200) => json(websiteOrigin, `/api/rooms/${roomId}/actions`,
    { type, ...payload, revision: room().revision }, actor.token, expected);
  for (let i = 0; i < 8; i++) await action(actors[i], 'join', { seat: i + 1 });
  const ids = room().players.map(player => player.id);
  const selected = roles?.map(value => typeof value === 'string' ? animalRole(value) : value)
    ?? [animalRole(animal), ...[1, 8, 9, 10, 16, 17, 18, 14].filter(role => role !== animalRole(animal)).slice(0, 7)];
  // Only the controlled draw is assigned. All declarations, evidence, ranks,
  // timings, preparation and confirmation below use the current HTTP paths.
  room().current.picks = Object.fromEntries(ids.map((id, i) => [id, selected[i]]));
  room().phase = 'pregame'; room().betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  room().settings.automaticReferee = automaticReferee;
  room().settings.godWorkflowVersion = godAnimal ? 2 : 1;
  const request = (index = 0, role = null) => room().current.skills.findLast(skill => skill.playerId === ids[index]
    && skill.actorType !== 'god' && skill.kind !== 'copy' && (role === null || roleForSkill(room(), skill) === animalRole(role)));
  async function approve() {
    for (const skill of room().current.skills.filter(value => value.status === 'pending'))
      await action(judge, 'resolve_skill', { requestId: skill.id, approved: true });
  }
  async function acknowledge() {
    for (const skill of room().current.skills) for (const id of skill.collaboration?.playerIds ?? [])
      if (!(skill.collaboration.acknowledgedPlayerIds ?? []).includes(id))
        await action(actors[ids.indexOf(id)], 'acknowledge_skill_collaboration', { requestId: skill.id });
  }
  const defaults = { mouse: { targetId: ids[7] }, deer: { targetId: ids[7] }, skunk: { targetId: ids[0] },
    viper: { gameRound: 6, targetRank: 2 }, monkey: { predictions: ids.map((playerId, i) => ({ playerId, rank: i + 1 })) },
    'mandarin-duck': { targetId: ids[2] } };
  for (const declaration of declarations?.(ids) ?? (defaults[animal] ? [{ index: 0, payload: defaults[animal] }] : [])) {
    await action(actors[declaration.index], 'request_skill', { payload: declaration.payload });
    await approve();
  }
  if (godAnimal) {
    await action(judge, 'choose_god_role', { roleId: animalRole(godAnimal) });
    if (godPayload || defaults[godAnimal]) await action(judge, 'request_god_skill', { payload: godPayload?.(ids) ?? defaults[godAnimal] });
  }
  await approve(); await acknowledge();
  if (start) await action(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  const feederToken = (await readFile(join(directory, 'feeder.token'), 'utf8')).trim(), sources = [];
  for (let i = 0; i < 8; i++) {
    const pairing = await json(ingestOrigin, '/ingest/v2/pairings', {});
    await json(websiteOrigin, '/internal/feeder/pairings', { roomId, battleTag: actors[i].name, code: pairing.code }, feederToken);
    const session = await json(ingestOrigin, '/ingest/v2/sessions', { deviceToken: pairing.deviceToken });
    const captureId = `settlement-capture-${i + 1}`;
    const gameUuid = captureGameUuid(i);
    await json(ingestOrigin, '/ingest/v2/captures', { captureId, gameUuid,
      context: { gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: i + 1, perspectiveOwner: i + 1 } }, session.sessionToken);
    sources.push({ captureId, token: session.sessionToken, seq: 0, i, gameUuid });
  }
  async function send(source, inputs) {
    const firstSeq = source.seq + 1;
    const events = inputs.map(input => {
      const seq = ++source.seq;
      return { seq, gameRound: 1, phase: 'combat', visibility: 'public', subjectPlayerId: source.i + 1,
        observedAt: '2026-11-01T12:00:00Z', ...input,
        evidence: { eventId: `${source.captureId}:${seq}`, source: 'anonymous-semantic-fixture', line: seq, ...input.evidence } };
    });
    const body = { schema: 2, captureId: source.captureId, firstSeq, lastSeq: source.seq, events };
    const result = await json(ingestOrigin, `/ingest/v2/captures/${source.captureId}/frames`, body, source.token);
    assert.equal(result.ack, source.seq); return { source, frame: body };
  }
  const living = (order = ids) => order.map((id, i) => ({ playerId: ids.indexOf(id) + 1, name: actors[ids.indexOf(id)].name,
    fullBattleTag: actors[ids.indexOf(id)].name, health: 30, armor: 0, tavernTier: 5, placement: i + 1 }));
  const frames = [];
  for (const source of sources) frames.push(await send(source, [
    { kind: 'session_context', phase: 'recruit', payload: { gameUuid: source.gameUuid, gameType: 'GT_BATTLEGROUNDS_FRIENDLY',
      localRole: 'player', localPlayerId: source.i + 1, perspectiveOwner: source.i + 1 } },
    { kind: 'game_started', phase: 'recruit', payload: { gameUuid: source.gameUuid, players: living() } },
    { kind: 'player_snapshot', phase: 'recruit', payload: { boundary: 'round_start', players: living() } },
  ]));
  await runtime.website.drainIngestRoomEvents();
  if (godAnimal) {
    for (const source of sources) await send(source, [
      { kind: 'round_changed', gameRound: 8, phase: 'recruit', payload: { round: 8 } },
      { kind: 'player_snapshot', gameRound: 8, phase: 'recruit', payload: { boundary: 'round_start', players: living() } },
    ]);
    await runtime.website.drainIngestRoomEvents();
    if (!room().current.god.boundPlayerId) await action(judge, 'bind_god', { playerId: ids[godHost], gameRound: 8, alivePlayerIds: ids });
  }
  return { get runtime() { return runtime; }, get engine() { return engine; }, get db() { return db; },
    get randomCalls() { return randomCalls; }, directory,
    get websiteOrigin() { return websiteOrigin; }, get ingestOrigin() { return ingestOrigin; }, judge, actors, ids, sources, frames,
    roomId, room, action, request, approve, acknowledge, send, living,
    drain: () => runtime.website.drainIngestRoomEvents(),
    replay: async (values, { expected = 200 } = {}) => {
      const responses = [];
      for (const { source, frame } of values) responses.push(await json(ingestOrigin,
        `/ingest/v2/captures/${source.captureId}/frames`, frame, source.token, expected));
      await runtime.website.drainIngestRoomEvents(); return responses;
    },
    restart: async () => { await runtime.stop(); runtime = await startRuntime(); engine = runtime.website.tournamentEngine; },
    readSnapshot: async () => {
      const marker = runtime.ingest.store.readRoomEvents({ limit: 10000 }).filter(row => row.type === 'rule_snapshot').at(-1);
      assert.ok(marker); const response = await fetch(`${ingestOrigin}/internal/v2/rule-snapshots/${encodeURIComponent(marker.value.snapshotId)}`,
        { headers: { authorization: `Bearer ${internalToken}` } }); assert.equal(response.status, 200); return response.json();
    },
  };
}

export async function recruit(g, round, { order = g.ids, sources = g.sources, rows, observedAt } = {}) {
  const frames = [];
  for (const source of sources) frames.push(await g.send(source, [
    { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
    { kind: 'player_snapshot', gameRound: round, phase: 'recruit', ...(observedAt ? { observedAt } : {}),
      payload: { boundary: 'round_start', players: rows ?? g.living(order) } },
  ]));
  await g.drain(); return frames;
}
export function outcome(g, index, rank, eliminationRound, round, { settlement, status = 'final' } = {}) {
  return { kind: 'player_outcome', subjectPlayerId: index + 1, gameRound: round, phase: 'combat', payload: {
    playerId: index + 1, playState: rank === 1 ? 'WON' : 'LOST', eliminated: rank > 1, placement: rank,
    finalPlacement: rank, placementStatus: status, quality: 'complete', complete: true,
    evidence: ['stable_outcome_boundary:game_end'], ...(rank > 1 ? { eliminationRound } : {}), ...(settlement ? { settlement } : {}),
  } };
}
export async function finalOutcomes(g, { order = g.ids, round = 12, deaths = {}, sources = g.sources, drain = true } = {}) {
  const frames = [];
  for (const source of sources) {
    const rank = order.indexOf(g.ids[source.i]) + 1;
    frames.push(await g.send(source, [outcome(g, source.i, rank, deaths[source.i] ?? Math.max(1, round - rank + 2), round),
      { kind: 'game_ended', gameRound: round, phase: 'complete', payload: { gameUuid: source.gameUuid } }]));
  }
  if (drain) await g.drain(); return frames;
}
export async function settledGroup(g, members, { round = 6, id = 'core-settlement-1', sources = g.sources,
  drain = true, split = false } = {}) {
  const settlement = { id, observationRound: round, players: members.map(member => ({ playerId: member.index + 1,
    rank: member.rank, previousRank: member.previousRank, eliminationRound: member.deathRound })) };
  const frames = [];
  for (const source of sources) {
    const events = members.map(member => outcome(g, member.index, member.rank, member.deathRound, round, { settlement }));
    if (split) for (const event of events) frames.push(await g.send(source, [event]));
    else frames.push(await g.send(source, events));
  }
  if (drain) await g.drain(); return frames;
}
export async function prepare(g) {
  if (g.room().phase === 'playing') await g.action(g.judge, 'finish_game');
  if (g.room().phase === 'postgame') await g.action(g.judge, 'prepare_settlement',
    { skipPostgamePlayerIds: postgamePreparation(g.room()).waitingIds });
  assert.equal(g.room().phase, 'settlement'); return g.room().current.skillResults;
}
export async function confirm(g) {
  await prepare(g); await g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room().rounds.length, 1); assert.ok(g.room().rounds[0].confirmedAt);
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds); return stored.rounds[0];
}
export function cache(g) {
  return Object.fromEntries(['ingest_room_event_consumers', 'ingest_room_event_applications', 'ingest_rule_evidence',
    'ingest_rule_evidence_chunks', 'ingest_rule_evidence_heads'].map(table => [table, g.db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()]));
}
