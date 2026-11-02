import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import { animalRole } from './settlement-http-fixture.mjs';
import { startFormalBetaIngestV2 } from '../../tools/formal-beta/run-v2.mjs';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';
import { roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

export const COPY_OPENING_ANIMALS = Object.freeze({ cat: '小猫', rabbit: '兔子', fox: '狐狸',
  pangolin: '穿山甲', peacock: '孔雀' });
const rawCatalog = await readFile(new URL('../../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8');
const catalogSeed = JSON.parse(rawCatalog), cards = Object.create(null);
for (const group of catalogSeed.groups) for (const cardId of group.cardIds) cards[cardId] = Object.freeze({
  race: group.race, races: Object.freeze([...group.races]), tavernTier: group.tavernTier, rarity: group.rarity });
Object.freeze(cards);
const CATALOG = Object.freeze({ build: catalogSeed.build, revision: 1, sourceSha256: catalogSeed.sourceSha256,
  payloadSha256: createHash('sha256').update(rawCatalog).digest('hex'), cards });
const CARD = Object.freeze({ dragon: Object.keys(cards).find(id => cards[id].race === 'DRAGON'),
  elemental: Object.keys(cards).find(id => cards[id].race === 'ELEMENTAL') });
export const COPY_PAIRS = Object.freeze([3, 4, 1, 2, 6, 5, 8, 7]);

async function freePort() {
  const server = createNetServer().listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(done => server.close(done)); return port;
}
async function post(origin, path, payload, token, expected = null) {
  const response = await fetch(origin + path, { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload) });
  const value = await response.json();
  if (expected === null) assert(response.ok, `${path}: ${response.status} ${JSON.stringify(value)}`);
  else assert.equal(response.status, expected, `${path}: ${JSON.stringify(value)}`);
  return value;
}
async function bootstrap(t, nativeAnimal) {
  const root = workPath('tests'); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'copy-opening-run-v2-'));
  const websitePort = await freePort(), ingestPort = await freePort();
  const websiteOrigin = `http://127.0.0.1:${websitePort}`, ingestOrigin = `http://127.0.0.1:${ingestPort}`;
  const config = { dataDirectory: directory, websitePort, ingestPort, websiteOrigin, ingestOrigin,
    publicOrigin: websiteOrigin, host: '127.0.0.1', authEnabled: false };
  let db;
  const startRuntime = () => startFormalBetaIngestV2(config, { createWebsite: options => createServer({ ...options,
    ingestRoomEventPollMs: 0, ingestCompanionPollMs: 0, ssePublishIntervalMs: 0,
    getVerifiedCardCatalog: build => String(build) === CATALOG.build ? CATALOG : null,
    extension: context => { db = context.db; } }) });
  let runtime = await startRuntime(), engine = runtime.website.tournamentEngine;
  t.after(async () => { await runtime.stop(); await rm(directory, { recursive: true, force: true }); });
  const judge = await post(websiteOrigin, '/api/session', { name: 'CopyOpeningJudge#9200', role: 'judge' });
  const actors = [];
  for (let i = 0; i < 8; i++) actors.push(await post(websiteOrigin, '/api/session', { name: `CopyOpening${i + 1}#9200`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: 'Eight-source copied opening skills', plannedRounds: 1 }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}, expected = 200) => post(websiteOrigin, `/api/rooms/${roomId}/actions`,
    { type, ...payload, revision: room().revision }, actor.token, expected);
  for (let i = 0; i < 8; i++) await action(actors[i], 'join', { seat: i + 1 });
  const ids = room().players.map(player => player.id);
  const selected = [nativeAnimal, 'parrot', '小猫', '兔子', '狐狸', '小猫', '兔子', '狐狸'].map(animalRole);
  room().current.picks = Object.fromEntries(ids.map((id, index) => [id, selected[index]]));
  room().phase = 'pregame'; room().betaTest = { enabled: true, started: true, fullCompanionTest: true, requiredCompanions: 8 };
  room().settings.automaticReferee = true; room().settings.godWorkflowVersion = 1;
  return { get runtime() { return runtime; }, get engine() { return engine; }, get db() { return db; },
    directory, websiteOrigin, ingestOrigin, roomId, room, action, judge, actors, ids, sources: [], frames: [],
    living: (order = ids) => order.map((id, index) => ({ playerId: ids.indexOf(id) + 1,
      name: actors[ids.indexOf(id)].name, fullBattleTag: actors[ids.indexOf(id)].name,
      health: 30, armor: 0, tavernTier: 2, placement: index + 1 })),
    approve: async () => { for (const skill of room().current.skills.filter(row => row.status === 'pending'))
      await action(judge, 'resolve_skill', { requestId: skill.id, approved: true }); },
    acknowledge: async () => { for (const skill of room().current.skills) for (const id of skill.collaboration?.playerIds ?? [])
      if (!(skill.collaboration.acknowledgedPlayerIds ?? []).includes(id))
        await action(actors[ids.indexOf(id)], 'acknowledge_skill_collaboration', { requestId: skill.id }); },
    drain: () => runtime.website.drainIngestRoomEvents(),
    restart: async () => { await runtime.stop(); runtime = await startRuntime(); engine = runtime.website.tournamentEngine; },
  };
}
async function connectSources(g) {
  const feederToken = (await readFile(join(g.directory, 'feeder.token'), 'utf8')).trim();
  for (let i = 0; i < 8; i++) {
    const pairing = await post(g.ingestOrigin, '/ingest/v2/pairings', {}, null, 201);
    await post(g.websiteOrigin, '/internal/feeder/pairings', { roomId: g.roomId, battleTag: g.actors[i].name, code: pairing.code }, feederToken);
    const session = await post(g.ingestOrigin, '/ingest/v2/sessions', { deviceToken: pairing.deviceToken });
    const captureId = `copy-opening-capture-${i + 1}`, gameUuid = `agent-${captureId}`;
    await post(g.ingestOrigin, '/ingest/v2/captures', { captureId, gameUuid,
      context: { gameUuid, gameType: 'friendly', localRole: 'player', localPlayerId: i + 1, perspectiveOwner: i + 1 } }, session.sessionToken, 201);
    g.sources.push({ captureId, gameUuid, i, seq: 0, token: session.sessionToken });
  }
  g.send = async (source, inputs) => {
    const firstSeq = source.seq + 1;
    const events = inputs.map(input => { const seq = ++source.seq;
      return { seq, gameRound: 1, phase: 'combat', visibility: 'public', subjectPlayerId: source.i + 1,
        observedAt: '2026-11-01T12:00:00Z', ...input,
        evidence: { eventId: `${source.captureId}:${seq}`, source: 'anonymous-semantic-fixture', line: seq, ...input.evidence } }; });
    const frame = { schema: 2, captureId: source.captureId, firstSeq, lastSeq: source.seq, events };
    const result = await post(g.ingestOrigin, `/ingest/v2/captures/${source.captureId}/frames`, frame, source.token);
    assert.equal(result.ack, source.seq); return { source, frame };
  };
  g.replay = async frames => { for (const { source, frame } of frames)
    await post(g.ingestOrigin, `/ingest/v2/captures/${source.captureId}/frames`, frame, source.token); await g.drain(); };
  for (const source of g.sources) g.frames.push(await g.send(source, [
    { kind: 'session_context', phase: 'recruit', payload: { gameUuid: source.gameUuid, gameType: 'GT_BATTLEGROUNDS_FRIENDLY',
      localRole: 'player', localPlayerId: source.i + 1, perspectiveOwner: source.i + 1 } },
    { kind: 'game_started', phase: 'recruit', payload: { gameUuid: source.gameUuid, players: g.living() } },
    { kind: 'player_snapshot', phase: 'recruit', payload: { boundary: 'round_start', players: g.living() } },
  ]));
  await g.drain();
}

/** Only the inherited controlled draw/config are assigned. Both declarations,
 * the approved copy identity, every domain fact and the confirmed archive are
 * produced by the current run-v2 and website HTTP paths. */
export async function copyOpeningHttpFixture(t, animal) {
  assert(Object.hasOwn(COPY_OPENING_ANIMALS, animal));
  const nativeAnimal = COPY_OPENING_ANIMALS[animal];
  const g = await bootstrap(t, nativeAnimal);
  g.animal = animal;
  g.nativeRole = animalRole(nativeAnimal);
  g.use = owner => g.room().current.skills.findLast(row => row.kind === 'use'
    && row.actorType !== 'god' && row.playerId === g.ids[owner]
    && roleForSkill(g.room(), row) === g.nativeRole);
  g.copy = () => g.room().current.skills.find(row => row.kind === 'copy' && row.playerId === g.ids[1]);
  g.records = owner => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.requestId === g.use(owner)?.id);
  g.reports = owner => (g.room().current.battleReports ?? []).filter(row => row.skillRequestId === g.use(owner)?.id);
  g.penalties = () => (g.room().current.formalExecutionPenalties ?? []).filter(row => row.active);
  const before = structuredClone(g.room());
  await g.action(g.actors[1], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0],
    copiedRoleId: animalRole('狮子') } }, 400);
  assert.deepEqual(g.room(), before, 'a forged copy must not mutate the room');
  await g.action(g.actors[1], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
  await g.approve();
  assert.equal(g.copy().status, 'approved');
  assert.deepEqual(g.copy().payload, { mode: 'copy', targetId: g.ids[0], copiedRoleId: g.nativeRole });
  assert.equal(g.copy().roleId, animalRole('parrot'));
  assert.equal(g.copy().collaboration, undefined);
  assert.equal(g.records(1).length, 0); assert.equal(g.reports(1).length, 0);
  if (animal === 'peacock') {
    await copyDeclare(g, 0, { gameRounds: [4, 6, 8], tribes: ['龙'] });
    await copyDeclare(g, 1, { gameRounds: [5, 7, 9], tribes: ['元素'] });
  }
  if (animal === 'pangolin') {
    // Entry execution is the current server flow: approving a genuine copy
    // creates a separate automatic use. A client cannot manually duplicate it.
    assert.equal(g.use(0)?.automaticReason, 'entry_execution');
    assert.equal(g.use(1)?.automaticReason, 'entry_execution');
    for (const owner of [0, 1]) {
      if (!g.use(owner).collaboration) await g.action(g.judge, 'notify_skill', { requestId: g.use(owner).id });
      if (g.use(owner).status === 'pending') await g.action(g.judge, 'acknowledge_skill', { requestId: g.use(owner).id });
    }
    await g.action(g.actors[1], 'request_skill', { payload: { mode: 'use' } }, 409);
  }
  await g.acknowledge();
  const waiting = pregamePreparation(g.room()).waitingIds;
  assert(!waiting.includes(g.ids[0])); assert(!waiting.includes(g.ids[1]));
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting });
  assert.equal(g.room().phase, 'playing');
  await connectSources(g);
  return g;
}

export async function copyDeclare(g, owner, payload) {
  const previous = new Set(g.room().current.skills.map(row => row.id));
  await g.action(g.actors[owner], 'request_skill', { payload: { ...(owner === 1 ? { mode: 'use' } : {}), ...payload } });
  await g.approve(); await g.acknowledge();
  const use = g.use(owner);
  assert(use && !previous.has(use.id));
  assert.equal(use.status, 'approved'); assert.equal(use.kind, 'use');
  assert.equal(use.playerId, g.ids[owner]);
  if (owner === 1) {
    assert.equal(use.roleId, animalRole('parrot'));
    assert.equal(use.payload.copiedRoleId, g.nativeRole);
    assert.notEqual(use.id, g.copy().id);
  }
  return use;
}

export function copyRows(g, tiers = {}) {
  return g.living().map((row, index) => ({ ...row, tavernTier: tiers[index] ?? 2, playState: 'PLAYING' }));
}

export async function copyRecruit(g, round, { pairs = COPY_PAIRS, tiers = {} } = {}) {
  const frames = [], rows = copyRows(g, tiers);
  for (const source of g.sources) frames.push(await g.send(source, [
    { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
    { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary: 'round_start', players: rows } },
    { kind: 'combat_pairing', gameRound: round, phase: 'recruit', payload: { round,
      localPlayerId: source.i + 1, opponentPlayerId: pairs[source.i], source: 'next_opponent_player_id',
      boundary: 'next_opponent_observed', pairingScope: 'scheduled_in_recruit', ghost: false, players: rows } },
  ]));
  await g.drain(); return frames;
}

export function copyMinions(owner, count, tribe = 'dragon') {
  const cardId = CARD[tribe]; assert(cardId);
  return Array.from({ length: count }, (_, index) => ({ entityId: owner * 1000 + index + 1, cardId,
    cardType: 'MINION', controller: owner, zone: 'PLAY', definitionComplete: true, attack: 2, health: 3,
    metadata: { ...cards[cardId], catalogBuild: CATALOG.build, gameBuild: CATALOG.build,
      catalogSourceSha256: CATALOG.sourceSha256, catalogVersionStatus: 'build_match' } }));
}

export async function copyOpening(g, round, { boards = {}, pairs = COPY_PAIRS, tiers = {} } = {}) {
  const frames = [], rows = copyRows(g, tiers);
  for (const source of g.sources) {
    const owner = source.i + 1, opponent = pairs[source.i];
    frames.push(await g.send(source, [
      { kind: 'game_build_observed', gameRound: round, phase: 'recruit', payload: {
        build: CATALOG.build, catalogBuild: CATALOG.build, gameBuild: CATALOG.build,
        catalogStatus: 'build_match', catalogVersionStatus: 'build_match', catalogSourceSha256: CATALOG.sourceSha256 } },
      { kind: 'combat_start_protection', gameRound: round, phase: 'combat', payload: {
        trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: owner, opponentPlayerId: opponent,
        players: rows.map(row => ({ ...row, damageCap: 15, immune: false, iceBlock: false })) } },
      { kind: 'board_snapshot', gameRound: round, phase: 'combat', visibility: 'owner_private',
        evidence: { ownerPlayerId: owner }, payload: { trigger: 'combat_setup_complete', quality: 'complete',
          localPlayerId: owner, opponentPlayerId: opponent, friendlyBoardComplete: true, opponentBoardComplete: true,
          friendlyBoard: boards[owner] ?? [], opponentBoard: boards[opponent] ?? [] } },
    ]));
  }
  await g.drain(); return frames;
}

export async function copyTavernWindow(g, round, observations) {
  const frames = [], initialTiers = Object.fromEntries(g.sources.map(source => [source.i, observations(source).fromTier ?? 2]));
  frames.push(...await copyRecruit(g, round, { tiers: initialTiers }));
  const finalTiers = { ...initialTiers };
  for (const source of g.sources) {
    const config = observations(source), playerId = source.i + 1, tier = initialTiers[source.i], inputs = [];
    if (config.canUpgrade !== undefined) inputs.push({ kind: 'tavern_upgrade_affordability', gameRound: round,
      phase: 'recruit', visibility: 'owner_private', evidence: { ownerPlayerId: playerId }, payload: {
        playerId, round, trigger: 'round_start', quality: 'observed_complete', canUpgrade: config.canUpgrade,
        upgradeCost: 7, availableCoins: config.canUpgrade ? 8 : 1,
        boardMinionCount: 0, handMinionCount: 1, coinSpellCount: 0, bloodCoinSpellCount: 0,
        corruptedCoinSpellCount: 0, shortfall: config.canUpgrade ? -2 : 5,
        boardComplete: true, handComplete: true, tavernTier: tier, maximumTavernTier: null,
        board: [], hand: [{ entityId: 80000 + playerId, cardId: 'PRIVATE_COPY_OPENING_HAND',
          controller: playerId, zone: 'HAND', cardType: 'MINION', definitionComplete: true }],
        evidence: ['estimate:upgrade_cost-resources'] } });
    if (config.upgraded) {
      finalTiers[source.i]++;
      inputs.push({ kind: 'tavern_upgraded', gameRound: round, phase: 'recruit', payload: {
        playerId, action: 'upgrade_tavern', fromTier: tier, toTier: tier + 1, evidence: 'observed_tavern_tier_increase' } });
    }
    if (inputs.length) frames.push(await g.send(source, inputs));
  }
  await g.drain();
  frames.push(...await copyOpening(g, round, { tiers: finalTiers }));
  return frames;
}

export function copyAssertNoCopyFacts(g) {
  const copy = g.copy(); assert(copy);
  assert.equal(copy.executionConfirmed, undefined);
  for (const key of ['formalExecutionEvidence', 'formalUpgradeAssessments', 'ingestOpeningRegistrations', 'ingestPangolinRegistrations'])
    assert(!(g.room().current[key] ?? []).some(row => row.requestId === copy.id), key);
  assert(!(g.room().current.battleReports ?? []).some(row => row.skillRequestId === copy.id));
  assert(!g.penalties().some(row => row.sourceRequestIds.includes(copy.id)));
}

export async function copyFinalize(g, expected) {
  for (const source of g.sources) await g.send(source, [
    { kind: 'player_outcome', gameRound: 12, phase: 'complete', payload: { playerId: source.i + 1,
      playState: source.i === 0 ? 'WON' : 'LOST', eliminated: source.i !== 0,
      finalPlacement: source.i + 1, placementStatus: 'final', quality: 'complete', complete: true,
      terminalEvidence: 'observed_terminal_outcome', ...(source.i ? { eliminationRound: 12 } : {}) } },
    { kind: 'game_ended', gameRound: 12, phase: 'complete', payload: { gameUuid: source.gameUuid } },
  ]);
  await g.drain();
  assert.deepEqual(g.room().current.rankings, g.ids);
  copyAssertNoCopyFacts(g);
  await g.action(g.judge, 'finish_game');
  const preparation = postgamePreparation(g.room());
  assert.deepEqual(preparation.waitingIds, [], 'copy acceptance cannot conceal missing facts behind skips');
  assert.equal(preparation.pendingCount, 0);
  assert.equal(preparation.settlementReady, true);
  if (g.room().phase === 'postgame') await g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room().phase, 'settlement');
  const results = structuredClone(g.room().current.skillResults);
  for (const [index, fields] of Object.entries(expected)) {
    const row = results.find(value => value.playerId === g.ids[Number(index)]); assert(row);
    for (const [key, value] of Object.entries(fields)) assert.equal(row[key], value, `${g.animal}:${index}:${key}`);
  }
  await g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room().rounds.length, 1);
  const history = g.room().rounds[0]; assert(history.confirmedAt);
  const scoringFields = row => Object.fromEntries(['playerId', 'rank', 'baseScore', 'skillScore',
    'adjustment', 'penaltyScore', 'finalScore', 'trace'].map(key => [key, row[key]]));
  assert.deepEqual(history.results.map(scoringFields), results.map(scoringFields));
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds);
  for (const owner of [0, 1]) {
    const currentUse = g.use(owner), archived = history.skills.find(row => row.id === currentUse.id);
    assert(archived); assert.equal(archived.playerId, g.ids[owner]); assert.equal(archived.kind, 'use');
    assert.equal(archived.status, 'approved');
    assert.equal(history.skills.filter(row => row.id === archived.id).length, 1);
  }
  const archivedCopy = history.skills.find(row => row.id === g.copy().id);
  assert.equal(archivedCopy.kind, 'copy'); assert.equal(archivedCopy.payload.copiedRoleId, g.nativeRole);
  return history;
}

export const copyEffect = (g, owner) => runtimeSkillEffect(g.room(), g.use(owner));
