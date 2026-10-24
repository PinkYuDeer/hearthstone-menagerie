import { createHash } from 'node:crypto';
import { cleanBattleTag, isBattleTag } from './battletag.mjs';
import { capturePlanForRoom } from './capture-plan.mjs';
import { GAME_EVENT_KINDS } from './capture-plan.mjs';
import { reduceLiveTestFacts } from './live-test-automation.mjs';
import { terminalLeaderboardProof } from './live-test-rankings.mjs';
import { bindBetaTestIdentities } from './beta-test-identities.mjs';
import { projectFormalRosterStatus } from './formal-roster-status.mjs';
import { projectFormalSelectionPreviews } from './formal-hero-selection.mjs';
import { formalPlayerEvidenceStreams } from './formal-shared-player-evidence.mjs';
import { formalGameCoverage } from './formal-game-coverage.mjs';
import { validMatchmaking, reduceMatchmaking, projectMatchmaking } from './formal-matchmaking.mjs';

const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() && value.length <= 512;
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const tag = value => isBattleTag(value) ? cleanBattleTag(value).normalize('NFC') : null;
const active = player => !player.managed && (player.membership ?? 'active') === 'active'
  && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8;
const same = (a, b) => canonical(a) === canonical(b);
const sourceKey = body => hash([body.captureId, body.runId]);
const blank = (roomId, roundNumber, attemptId = '') => ({ version: 1, roomId, roundNumber, attemptId, gameUuid: null,
  primarySource: null, sources: {}, applied: {}, review: {}, issues: [] });
const issue = (state, code) => { if (!state.issues.includes(code)) state.issues.push(code); };

function member(engine, account, roomId, playerId) {
  const room = engine.rooms[roomId];
  if (!room || room.liveTest) fail(403, 'formal_room_required');
  const player = room.players.find(item => active(item) && !item.testBot && tag(item.name) === tag(account.name)
    && tag(account.name) !== null && (!playerId || item.id === playerId));
  if (!player?.sessionToken) fail(403, 'active_player_membership_required');
  const actor = engine.session(player.sessionToken);
  if (actor.role !== 'player' || tag(actor.name) !== tag(account.name)) fail(403, 'seat_identity_mismatch');
  return { room, player };
}

/** Replace the isolated parser's placeholder seats with exact formal identities.
 * Placeholder IDs are never returned to the rules engine or the browser.
 */
function formalProjection(source, room) {
  const raw = source.projection;
  if (!raw || raw.identity?.status !== 'verified' || raw.ownerPlayerId !== source.playerId
      || raw.reviewRequired || raw.issues?.some(value => /conflict|mismatch|spectat/.test(value))) return null;
  const projection = structuredClone(raw), bindings = {}, roster = new Map();
  for (const player of room.players.filter(active)) {
    if (room.betaTest?.enabled && player.testBot && player.betaIdentityRound !== room.roundNumber) continue;
    const name = tag(player.name);
    if (!name || roster.has(name)) return null;
    roster.set(name, player.id);
  }
  const used = new Set();
  for (const participant of Object.values(projection.participants ?? {})) {
    const playerId = roster.get(tag(participant.fullBattleTag));
    participant.roomPlayerId = null;
    if (!playerId) continue;
    if (used.has(playerId)) return null;
    used.add(playerId); bindings[participant.gamePlayerId] = playerId; participant.roomPlayerId = playerId;
  }
  if (bindings[projection.localGamePlayerId] !== source.playerId) return null;
  projection.bindings = bindings;
  projection.settledEliminations = (projection.settledEliminations ?? []).flatMap(group =>
    group.placements.every(p => bindings[p.gamePlayerId]) ? [{ ...group,
      placements: group.placements.map(p => ({ ...p, playerId: bindings[p.gamePlayerId] })) }] : []);
  projection.effects = [];
  projection._effectProposals = {};
  projection._accountBindings = {};
  // Test-only seat allocation must not turn into a formal opponent identity.
  for (const battle of Object.values(projection.battles ?? {})) {
    battle.opponentId = bindings[battle.opponentGamePlayerId] ?? null;
    if (battle.status === 'proven' && !battle.opponentId) {
      battle.status = 'pending'; battle.pendingReasons = ['opponent_identity_pending'];
    }
  }
  projection.gameUuid = source.gameUuid;
  projection._journal = structuredClone(source.journal ?? raw._journal);
  return projection;
}

function eligibleSources(state, room) {
  if (state.issues.includes('beta_roster_conflict')) return [];
  return Object.entries(state.sources).flatMap(([key, source]) => {
    if (source.blocked || (state.gameUuid ? source.gameUuid !== state.gameUuid : key !== state.primarySource)) return [];
    const projection = formalProjection(source, room);
    return projection ? [projection] : [];
  });
}

function ownTerminalWindow(projection, at) {
  const valid = fact => Number.isSafeInteger(fact.payload.gameRound) && fact.payload.gameRound >= 1 && fact.payload.gameRound <= 100
    && Number.isFinite(Date.parse(fact.payload.observedAt)) && Date.parse(fact.payload.observedAt) <= at + 5000;
  const ends = projection._journal.filter(fact => fact.kind === 'game_ended' && fact.payload.phase === 'complete' && valid(fact));
  const outcomes = projection._journal.filter(fact => {
    const data = fact.payload.data, rank = data.finalPlacement ?? data.placement;
    return fact.kind === 'player_outcome' && data.playerId === projection.localGamePlayerId && valid(fact)
      && ['recruit', 'combat', 'complete'].includes(fact.payload.phase)
      && data.placementStatus === 'final' && Number.isSafeInteger(rank) && rank >= 1 && rank <= 8
      && data.eliminated === (rank > 1) && (rank > 1 || ends.length > 0)
      && Array.isArray(data.evidence) && data.evidence.some(value => ['stable_outcome_boundary:elimination_rank',
        'stable_outcome_boundary:elimination_leaderboard', 'stable_outcome_boundary:round_start', 'stable_outcome_boundary:game_end'].includes(value));
  });
  if (!outcomes.length && !ends.length) return null;
  const outcome = outcomes[0], ended = ends.at(-1);
  const round = outcome?.payload.gameRound ?? ended.payload.gameRound;
  const interruptedAfterOutcome = outcome ? projection._journal.find(fact =>
    ['coverage_gap', 'session_interrupted'].includes(fact.kind) && fact.payload.sequence > outcome.payload.sequence) : null;
  const sequence = Math.min(ended?.payload.sequence ?? Infinity,
    interruptedAfterOutcome ? interruptedAfterOutcome.payload.sequence - 1 : Infinity);
  // Outcomes can precede their final health/snapshot in the same combat. Keep
  // that same-round tail, but never a later round observed after elimination.
  return { round, sequence, rank: outcome ? outcome.payload.data.finalPlacement ?? outcome.payload.data.placement : null,
    barrierAt: Date.parse((outcome ?? ended).payload.observedAt), barrierSequence: (outcome ?? ended).payload.sequence };
}

function proposalsFor(projections, room) {
  const candidates = new Map(), conflicts = new Set(), values = new Map();
  const deathProof = room ? formalGameCoverage(room, formalPlayerEvidenceStreams(room, projections)) : null;
  const deathRound = playerId => deathProof?.conflicts.some(c=>c.playerId===playerId) ? undefined
    : deathProof?.deaths.find(d=>d.playerId===playerId)?.gameRound;
  const put = (key, value) => {
    const unique = values.get(key) ?? new Map();
    unique.set(canonical(value), value); values.set(key, unique);
    const previous = candidates.get(key);
    if (previous && !same(previous.value, value)) conflicts.add(key);
    else if (!previous) candidates.set(key, { key, value });
  };
  for (const projection of projections) {
    // Proofs retain their coverage at observation time. A later reconnect gap
    // must not retract earlier proven battles or confirmed placements.
    if (projection.reviewRequired
        || projection.issues.some(value => /conflict|mismatch|spectat/.test(value))) continue;
    for (const battle of Object.values(projection.battles ?? {})) {
      if (battle.status !== 'proven' || !battle.opponentId || !['win', 'loss', 'tie'].includes(battle.outcome)) continue;
      const pair = [projection.ownerPlayerId, battle.opponentId].sort();
      const outcome = projection.ownerPlayerId === pair[0] ? battle.outcome
        : ({ win: 'loss', loss: 'win', tie: 'tie' })[battle.outcome];
      put(`battle:${battle.gameRound}:${pair.join(':')}`, { type: 'battle', gameRound: battle.gameRound,
        playerId: pair[0], opponentId: pair[1], outcome });
    }
    for (const participant of Object.values(projection.participants)) {
      const rank = participant.finalPlacement;
      if (!participant.roomPlayerId || !Number.isInteger(rank) || rank < 2 || rank > 8
          || participant.eliminated !== true
          || !participant.placementEvidenceFactId) continue;
      put(`elimination:${participant.roomPlayerId}`, { type: 'elimination', playerId: participant.roomPlayerId,
        rank, ...(Number.isInteger(deathRound(participant.roomPlayerId)) ? {gameRound:deathRound(participant.roomPlayerId)} : {}) });
    }
    for (const group of projection.settledEliminations ?? []) {
      const placements = group.placements.map(p => ({ playerId: p.playerId, rank: p.rank,
        previousRank: p.previousRank, gameRound: p.gameRound })).sort((a, b) => a.previousRank - b.previousRank);
      if (placements.some(p => deathRound(p.playerId) !== p.gameRound)) continue;
      put(`settled_eliminations:${placements.map(p => p.playerId).sort().join(':')}`,
        { type: 'settled_eliminations', placements });
    }
    const terminal = !projection.gaps?.length && terminalLeaderboardProof(projection._journal, {
      sessionIds: [projection.boundSessionId, ...(projection.aliasSessionIds ?? [])] });
    if (terminal && terminal.players.every(player => projection.bindings[player.gamePlayerId])) {
      const placements = terminal.players.map(player => ({ playerId: projection.bindings[player.gamePlayerId],
        rank: player.rank, ...(Number.isInteger(deathRound(projection.bindings[player.gamePlayerId]))
          ? {gameRound:deathRound(projection.bindings[player.gamePlayerId])} : {}) }));
      if (new Set(placements.map(player => player.playerId)).size === 8)
        put('terminal_rankings', { type: 'terminal_rankings', gameRound: terminal.gameRound,
          placements: placements.sort((a, b) => a.rank - b.rank) });
    }
  }
  // A fully proven whole-game leaderboard may correct earlier same-round
  // elimination ranks as one group. Contradictory complete terminal proofs
  // still conflict and cannot be chosen by arrival order.
  const terminal = !conflicts.has('terminal_rankings') && candidates.get('terminal_rankings')?.value;
  for (const [groupKey, candidate] of candidates) if (candidate.value.type === 'settled_eliminations' && !conflicts.has(groupKey)) {
    const placements = candidate.value.placements;
    if (placements.some(p => [...(values.get(`elimination:${p.playerId}`)?.values() ?? [])]
        .some(v => v.gameRound !== p.gameRound || ![p.rank, p.previousRank].includes(v.rank)))) {
      conflicts.add(groupKey); continue;
    }
    for (const { previousRank, ...placement } of placements) {
      const key = `elimination:${placement.playerId}`, value = { type: 'elimination', ...placement };
      candidates.set(key, { key, value }); values.set(key, new Map([[canonical(value), value]])); conflicts.delete(key);
    }
  }
  if (terminal) for (const placement of terminal.placements) if (placement.rank > 1) {
    const key = `elimination:${placement.playerId}`;
    const value = { type: 'elimination', ...placement };
    candidates.set(key, { key, value });
    values.set(key, new Map([[canonical(value), value]]));
    conflicts.delete(key);
  }
  // Duplicate final ranks from different players must also block registration.
  const ranks = new Map();
  for (const [key, candidate] of candidates) if (candidate.value.type === 'elimination') {
    const rank = candidate.value.rank;
    if (ranks.has(rank)) { conflicts.add(key); conflicts.add(ranks.get(rank)); }
    else ranks.set(rank, key);
  }
  for (const [key, candidate] of candidates) if (candidate.value.type === 'settled_eliminations'
      && candidate.value.placements.some(p => conflicts.has(`elimination:${p.playerId}`))) conflicts.add(key);
  return { candidates, conflicts, values };
}

function effectsFor(state, projections, room) {
  const { candidates, conflicts, values } = proposalsFor(projections, room), effects = [];
  const terminal = !conflicts.has('terminal_rankings') && candidates.get('terminal_rankings')?.value;
  const settlements = [...candidates.values()].filter(c => c.value.type === 'settled_eliminations' && !conflicts.has(c.key)
    && !c.value.placements.some(p => state.review[`elimination:${p.playerId}`]));
  const settled = new Map(settlements.flatMap(c => c.value.placements).map(p => [p.playerId, p]));
  for (const key of conflicts) issue(state, `fact_conflict:${key}`);
  for (const [key, previous] of Object.entries(state.applied)) {
    const current = candidates.get(key)?.value;
    const corrected = previous.type === 'elimination' && (terminal?.placements.find(placement => placement.playerId === previous.playerId)
      ?? settled.get(previous.playerId));
    if (corrected && current && !conflicts.has(key) && previous.gameRound === corrected.gameRound && !state.review[key]) {
      state.applied[key] = current; continue;
    }
    if (conflicts.has(key) || current && !same(previous, current) || !current) {
      // Review approval covers the semantic alternatives seen at that time.
      // New proof sources and journal records do not change that decision;
      // another distinct value does, including a third or later alternative.
      const alternatives = new Map(values.get(key));
      alternatives.set(canonical(previous), previous);
      const digest = hash({ key, missing: !current,
        values: [...alternatives.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, value]) => value) });
      if (state.review[key]?.digest !== digest) {
        const effect = { key, type: 'review_required', previous, reason: 'evidence_conflict', digest };
        state.review[key] = effect; effects.push(effect);
      }
    }
  }
  for (const [key, candidate] of candidates) {
    if (conflicts.has(key) || state.review[key]) continue;
    if (candidate.value.type === 'settled_eliminations' && !settlements.includes(candidate)) continue;
    if (!state.applied[key]) { state.applied[key] = candidate.value; effects.push({ key, ...candidate.value }); }
  }
  return effects;
}

/**
 * Formal room authority adapter. The caller authenticates website/native accounts
 * and the internal fact-delivery transport before invoking this module.
 * db must be the SQLite handle used by transaction's persistExtra callback.
 */
export function createFormalCompanion({ engine, db, transaction, broadcast = () => {}, applyEffects,
  now = () => new Date().toISOString(), maxFactsPerSource = 50000, connectionTtlMs = 90000 } = {}) {
  if (!engine || !db || typeof transaction !== 'function') throw new TypeError('Formal companion authority dependencies required');
  db.exec(`CREATE TABLE IF NOT EXISTS formal_companion_states(
    room_id TEXT NOT NULL, round_number INTEGER NOT NULL, state TEXT NOT NULL, PRIMARY KEY(room_id,round_number));
    CREATE TABLE IF NOT EXISTS formal_companion_sessions(
    account_id TEXT NOT NULL, session_id TEXT NOT NULL, room_id TEXT NOT NULL, player_id TEXT NOT NULL,
    round_number INTEGER NOT NULL, account_name TEXT NOT NULL, game_uuid TEXT, canonical_session_id TEXT NOT NULL,
    PRIMARY KEY(account_id,session_id));
    CREATE TABLE IF NOT EXISTS formal_companion_captures(
    capture_id TEXT PRIMARY KEY, account_id TEXT NOT NULL, room_id TEXT NOT NULL, player_id TEXT NOT NULL,
    round_number INTEGER NOT NULL, canonical_session_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS formal_companion_deliveries(
    id TEXT PRIMARY KEY, digest TEXT NOT NULL, receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS formal_companion_evidence_archive(
    delivery_id TEXT PRIMARY KEY, room_id TEXT NOT NULL, round_number INTEGER NOT NULL,
    capture_id TEXT NOT NULL, session_id TEXT NOT NULL, reason TEXT NOT NULL,
    body TEXT NOT NULL, archived_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS formal_unassigned_games(
    account_id TEXT NOT NULL, session_id TEXT NOT NULL, rejected_at TEXT NOT NULL,
    PRIMARY KEY(account_id,session_id));
    CREATE TABLE IF NOT EXISTS formal_companion_session_attempts(
    account_id TEXT NOT NULL, session_id TEXT NOT NULL, attempt_id TEXT NOT NULL,
    PRIMARY KEY(account_id,session_id));
    CREATE TABLE IF NOT EXISTS formal_companion_connection_keys(
    account_id TEXT NOT NULL, session_id TEXT NOT NULL, connection_key TEXT NOT NULL,
    PRIMARY KEY(account_id,session_id));
    CREATE INDEX IF NOT EXISTS formal_companion_canonical_sessions ON formal_companion_sessions(account_id,canonical_session_id);
    CREATE TABLE IF NOT EXISTS formal_companion_attempt_states(
    room_id TEXT NOT NULL, round_number INTEGER NOT NULL, attempt_id TEXT NOT NULL,
    state TEXT NOT NULL, archived_at TEXT NOT NULL, PRIMARY KEY(room_id,round_number,attempt_id));`);
  const attemptFor = room => room?.current?.companionAttemptId ?? '';
  const load = (roomId, roundNumber) => {
    const row = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? AND round_number=?').get(roomId, roundNumber);
    const state = row ? JSON.parse(row.state) : null, room = engine.rooms[roomId];
    const attemptId = room?.roundNumber === roundNumber ? attemptFor(room) : state?.attemptId ?? '';
    return state && (state.attemptId ?? '') === attemptId ? state : blank(roomId, roundNumber, attemptId);
  };
  const save = state => {
    const prior = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? AND round_number=?').get(state.roomId, state.roundNumber);
    if (prior && (JSON.parse(prior.state).attemptId ?? '') !== (state.attemptId ?? ''))
      db.prepare('INSERT OR IGNORE INTO formal_companion_attempt_states(room_id,round_number,attempt_id,state,archived_at) VALUES(?,?,?,?,?)')
        .run(state.roomId, state.roundNumber, JSON.parse(prior.state).attemptId ?? '', prior.state, now());
    db.prepare('INSERT INTO formal_companion_states(room_id,round_number,state) VALUES(?,?,?) ON CONFLICT(room_id,round_number) DO UPDATE SET state=excluded.state')
      .run(state.roomId, state.roundNumber, JSON.stringify(state));
  };
  const pin = (accountId, sessionId) => db.prepare(`SELECT s.*,COALESCE(a.attempt_id,'') AS attempt_id FROM formal_companion_sessions s
    LEFT JOIN formal_companion_session_attempts a ON a.account_id=s.account_id AND a.session_id=s.session_id
    WHERE s.account_id=? AND s.session_id=?`).get(accountId, sessionId);
  const connectionKeys = (accountId, canonicalSessionId) => db.prepare(`SELECT DISTINCT k.connection_key FROM formal_companion_connection_keys k
    JOIN formal_companion_sessions s ON s.account_id=k.account_id AND s.session_id=k.session_id
    WHERE s.account_id=? AND s.canonical_session_id=?`).all(accountId, canonicalSessionId).map(row => row.connection_key);
  const requireAccount = account => { if (!text(account?.id) || !tag(account?.name)) fail(403, 'authenticated_website_account_required'); };
  const rejectUnassigned = (account, sessionId) => {
    if (!sessionId) return;
    db.prepare('INSERT OR IGNORE INTO formal_unassigned_games VALUES(?,?,?)').run(account.id, sessionId, now());
    db.prepare(`DELETE FROM formal_unassigned_games WHERE account_id=? AND session_id NOT IN
      (SELECT session_id FROM formal_unassigned_games WHERE account_id=? ORDER BY rejected_at DESC LIMIT 64)`).run(account.id, account.id);
  };
  function validateBinding(account, context) {
    requireAccount(account);
    const saved = text(context.gameSessionId) ? pin(account.id, context.gameSessionId) : null;
    if (!saved || saved.room_id !== context.roomId || saved.player_id !== context.playerId
        || saved.account_name !== account.name || context.gameUuid && saved.game_uuid && context.gameUuid !== saved.game_uuid) return false;
    try { member(engine, account, saved.room_id, saved.player_id); return true; } catch { return false; }
  }
  function archivedRoom(scope) {
    if (!scope || engine.rooms[scope.room_id]
        || !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='account_match_history'").get()) return null;
    const row = db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(scope.room_id);
    const room = row ? JSON.parse(row.state) : null;
    if (!room || room.id !== scope.room_id || room.liveTest || !['disbanded', 'finished'].includes(room.phase)
        || !Number.isInteger(room.roundNumber) || room.roundNumber < scope.round_number || !room.players?.some(player => player.id === scope.player_id
          && !player.managed && !player.testBot && tag(player.name) === tag(scope.account_name))) return null;
    return room;
  }
  function archivedCapture(context) {
    const capture = text(context.captureId) ? db.prepare('SELECT * FROM formal_companion_captures WHERE capture_id=?').get(context.captureId) : null;
    if (!capture) {
      // A handshake can be durable even when this capture has not delivered its
      // first fact. Reuse that exact saved selection after dissolution; missing
      // capture rows alone must not strand already committed observations.
      const row = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? ORDER BY round_number DESC LIMIT 1').get(context.roomId);
      const selected = row && JSON.parse(row.state).displayCaptures?.[context.playerId];
      const sessionId = context.gameSessionId ?? selected?.sessionId;
      if (!text(sessionId)) return null;
      const scope = pin(context.accountId, sessionId);
      const target = scope && archivedRoom(scope), current = selectedReceiver(context, target, true);
      if (!current || current.canonical_session_id !== scope.canonical_session_id
          || context.gameUuid && scope.game_uuid && context.gameUuid !== scope.game_uuid) return null;
      return scope;
    }
    if (!capture || capture.account_id !== context.accountId || capture.room_id !== context.roomId
        || capture.player_id !== context.playerId) return null;
    const scope = pin(capture.account_id, context.gameSessionId ?? capture.canonical_session_id);
    if (!scope || scope.room_id !== capture.room_id || scope.player_id !== capture.player_id
        || scope.round_number !== capture.round_number || scope.canonical_session_id !== capture.canonical_session_id
        || context.gameUuid && scope.game_uuid && context.gameUuid !== scope.game_uuid) return null;
    return archivedRoom(scope) ? scope : null;
  }
  function validateArchivedBinding(account, context) {
    requireAccount(account);
    const scope = archivedCapture({ ...context, accountId: account.id });
    return !!scope && tag(scope.account_name) === tag(account.name);
  }
  function selectedReceiver(body, target, archived = false) {
    if (!target) return null;
    const state = load(body.roomId, target.roundNumber), selected = state.displayCaptures?.[body.playerId];
    const current = selected && pin(body.accountId, selected.sessionId);
    if (selected?.accountId !== body.accountId || selected.captureId !== body.captureId
        || selected.roundNumber !== target.roundNumber || current?.room_id !== body.roomId
        || current.player_id !== body.playerId || current.round_number !== target.roundNumber
        || current.attempt_id !== attemptFor(target) || (state.attemptId ?? '') !== attemptFor(target)
        || current.account_name !== selected.accountName
        || body.roundNumber !== undefined && body.roundNumber !== target.roundNumber
        || archived && !archivedRoom(current)) return null;
    const capture = db.prepare('SELECT * FROM formal_companion_captures WHERE capture_id=?').get(body.captureId);
    if (capture && (capture.account_id !== body.accountId || capture.room_id !== body.roomId
        || capture.player_id !== body.playerId || capture.round_number !== current.round_number
        || capture.canonical_session_id !== current.canonical_session_id)) return null;
    return current;
  }
  function waitingMarkerScope(body, sessionId, sessions, scope, target, archived = false) {
    if (!target || sessions.length !== 1 || sessions[0] !== sessionId || !body.facts.length
        || !body.facts.every(fact => object(fact) && text(fact.factId) && fact.kind === 'coverage_gap'
          && object(fact.payload) && fact.payload.kind === fact.kind && fact.payload.historical === false
          && Number.isSafeInteger(fact.payload.sequence) && fact.payload.sequence >= 1
          && fact.payload.phase === 'unknown' && fact.payload.gameRound === null
          && object(fact.payload.data) && Object.keys(fact.payload.data).length === 1
          && fact.payload.data.reason === 'local_parser_state_lost_waiting_for_new_game'
          && !['raw', 'rawLog', 'rawBase64', 'lines'].some(key => Object.hasOwn(fact, key)
            || Object.hasOwn(fact.payload, key) || Object.hasOwn(fact.payload.data, key)))) return null;
    const current = selectedReceiver(body, target, archived);
    if (!current) return null;
    const unbound = !scope && !db.prepare('SELECT 1 FROM formal_companion_sessions WHERE session_id=? LIMIT 1').get(sessionId);
    const retired = scope && scope.room_id !== body.roomId && archivedRoom(scope)
      && tag(scope.account_name) === tag(current.account_name);
    if ((!unbound && !retired) || archived && !retired
        || !archived && target.phase === 'finished'
        || body.gameUuid !== undefined && (!text(body.gameUuid) || !scope?.game_uuid || body.gameUuid !== scope.game_uuid)) return null;
    return { current, original: retired ? scope : current, retired: !!retired };
  }
  // Presence is deliberately ephemeral: a server restart must not show an old
  // capture as a connected device. Only authenticated handshakes renew it.
  const contacts = new Map();
  const matchmaking = new Map();
  const contactKey = (roomId, playerId) => `${roomId}:${playerId}`;
  const connected = (roomId, playerId) => {
    const contact = contacts.get(contactKey(roomId, playerId)), room = engine.rooms[roomId];
    return contact?.roundNumber === room?.roundNumber && (contact?.companionAttemptId ?? '') === attemptFor(room)
      && Date.parse(now()) - (contact?.at ?? -Infinity) < connectionTtlMs;
  };
  // These are display observations only. Independent captures without a shared
  // UUID must never enter eligibleSources(), domain effects or the game clock.
  function ownRosterObservations(state, room) {
    if (state.issues.includes('beta_roster_conflict')) return [];
    const at = Date.parse(now());
    const captureKey = source => hash([source.captureId, source.sessionId, source.accountId, source.playerId]);
    const interruptions = new Map();
    for (const source of Object.values(state.sources)) {
      const key = captureKey(source);
      for (const fact of source.journal ?? []) {
        if (!['coverage_gap', 'session_interrupted'].includes(fact.kind)) continue;
        const observedAt = Date.parse(fact.payload.observedAt);
        // Every interpretation of this capture shares its interruption barrier.
        // An unclocked gap cannot safely prove any other run's current tail.
        const values = interruptions.get(key) ?? [];
        values.push(Number.isFinite(observedAt) ? observedAt : Infinity); interruptions.set(key, values);
      }
    }
    const observations = Object.values(state.sources).flatMap(source => {
      const contact = contacts.get(contactKey(room.id, source.playerId));
      const selected = state.displayCaptures?.[source.playerId];
      if (source.blocked || source.gameUuid
          || !selected || !Number.isFinite(at) || selected.roundNumber !== room.roundNumber
          || selected.accountId !== source.accountId || selected.sessionId !== source.sessionId
          || selected.captureId !== source.captureId) return [];
      try { member(engine, { id: selected.accountId, name: selected.accountName }, room.id, source.playerId); } catch { return []; }
      const projection = formalProjection(source, room);
      if (!projection || projection.boundSessionId !== selected.sessionId) return [];
      const terminal = ownTerminalWindow(projection, at);
      const authenticatedLive = contact && at >= contact.at && at - contact.at < connectionTtlMs && contact.gameActive === true
        && contact.roundNumber === room.roundNumber && contact.accountId === source.accountId
        && contact.sessionId === source.sessionId && contact.captureId === source.captureId;
      if (!terminal && !authenticatedLive) return [];
      const journal = projection._journal;
      const interruptedAt = Math.max(0, ...journal.filter(fact => ['coverage_gap', 'session_interrupted'].includes(fact.kind)
          && (!terminal || fact.payload.sequence <= terminal.barrierSequence && Date.parse(fact.payload.observedAt) <= terminal.barrierAt))
        .map(fact => fact.payload.sequence));
      const interruptionTime = Math.max(-Infinity, ...(interruptions.get(captureKey(source)) ?? [])
        .filter(value => !terminal || value === Infinity || value <= terminal.barrierAt));
      const terminalInterruptionTime = terminal ? Math.min(Infinity, ...(interruptions.get(captureKey(source)) ?? [])
        .filter(value => value > terminal.barrierAt)) : Infinity;
      const latestActivity = Math.max(-Infinity, ...journal.filter(fact => fact.payload.sequence > interruptedAt
          && ['game_started', 'round_changed', 'player_snapshot', 'board_snapshot', 'player_changed',
            'combat_pairing', 'combat_result', 'player_outcome', 'public_combat_history', 'public_combat_memory', 'selection_snapshot', 'selection_picked'].includes(fact.kind)
          && Number.isSafeInteger(fact.payload.gameRound) && fact.payload.gameRound >= 0 && fact.payload.gameRound <= 100
          && ['hero_selection', 'recruit', 'combat', 'complete'].includes(fact.payload.phase))
        .map(fact => Date.parse(fact.payload.observedAt)).filter(value => Number.isFinite(value)
          && value > interruptionTime && value <= at + 5000));
      // Core emits changes, so unchanged equipment may be several rounds old.
      // Activity freshens this selected source, never an HTTP replay or heartbeat.
      if (!terminal && at - latestActivity >= connectionTtlMs) return [];
      projection._journal = journal.filter(fact => {
        const observedAt = Date.parse(fact.payload.observedAt);
        return fact.payload.sequence > interruptedAt && Number.isFinite(observedAt)
          && observedAt > interruptionTime
          && observedAt <= at + 5000 && (!terminal
            || fact.payload.sequence <= terminal.sequence && fact.payload.gameRound <= terminal.round
              && observedAt < terminalInterruptionTime);
      });
      projection.bindings = { [projection.localGamePlayerId]: source.playerId };
      projection.roomId = room.id; projection.roundNumber = room.roundNumber;
      return projection._journal.length ? [{ projection, terminal, captureKey: captureKey(source) }] : [];
    });
    const finals = new Map();
    for (const observation of observations) if (observation.terminal) {
      const ranks = finals.get(observation.captureKey) ?? new Set();
      if (observation.terminal.rank !== null) ranks.add(observation.terminal.rank);
      finals.set(observation.captureKey, ranks);
    }
    // A still-running interpretation cannot revive an already finalized owner.
    return observations.filter(item => !finals.has(item.captureKey)
      || item.terminal && finals.get(item.captureKey).size <= 1).map(item => item.projection);
  }
  function connections(roomId) {
    const room = engine.rooms[roomId];
    return (room?.players ?? []).filter(p => active(p) && !p.testBot).map(p => {
      const online = connected(roomId, p.id), contact = contacts.get(contactKey(roomId, p.id));
      return { playerId: p.id, connected: online, verified: online,
        ...(online && contact?.roundNumber === room.roundNumber && contact.bindingReason
          ? { bindingReason: contact.bindingReason } : {}) };
    });
  }
  function expireConnections() {
    const rooms = new Set();
    for (const [key, value] of contacts) {
      if (!engine.rooms[value.roomId]) contacts.delete(key);
      else if (Date.parse(now()) - value.at >= connectionTtlMs) rooms.add(value.roomId);
    }
    for (const value of matchmaking.values()) if (!value.expired && value.stage !== 'idle'
        && engine.rooms[value.roomId] && Date.parse(now()) - value.at >= connectionTtlMs) rooms.add(value.roomId);
    return [...rooms];
  }
  function acknowledgeConnectionExpiry(roomId) {
    for (const [key, value] of contacts) if (value.roomId === roomId && Date.parse(now()) - value.at >= connectionTtlMs) contacts.delete(key);
    for (const value of matchmaking.values()) if (value.roomId === roomId && Date.parse(now()) - value.at >= connectionTtlMs) value.expired = true;
  }

  async function handshake(account, context = {}) {
    requireAccount(account);
    if (!object(context) || context.simulation !== undefined) fail(403, 'formal_simulation_forbidden');
    if (context.gameConnectionKey !== undefined && (typeof context.gameConnectionKey !== 'string' || !/^[0-9a-f]{64}$/.test(context.gameConnectionKey)
        || !text(context.gameSessionId))) fail(400, 'invalid_game_connection_key');
    if (context.matchmaking !== undefined && !validMatchmaking(context.matchmaking)) fail(400, 'invalid_formal_matchmaking');
    if (context.gameSessionId !== undefined && !text(context.gameSessionId)
        || context.gameUuid !== undefined && !text(context.gameUuid)
        || context.captureId !== undefined && !text(context.captureId)
        || context.gameActive !== undefined && typeof context.gameActive !== 'boolean'
        || context.gameActive === true && !text(context.gameSessionId)) fail(400, 'invalid_formal_game_identity');
    if (context.gameStartedAt !== undefined && (!text(context.gameStartedAt)
        || !Number.isFinite(Date.parse(context.gameStartedAt)) || Date.parse(context.gameStartedAt) > Date.parse(now()) + 5000)) fail(400, 'invalid_formal_game_start');
    const identity = { accountId: account.id, accountName: account.name };
    const previous = context.gameSessionId ? pin(account.id, context.gameSessionId) : null;
    if (!previous && context.gameSessionId && db.prepare('SELECT 1 FROM formal_unassigned_games WHERE account_id=? AND session_id=?').get(account.id, context.gameSessionId))
      return { ...identity, status: 'waiting_room', reason: 'game_started_before_membership', discardGame: true };
    let selected;
    if (previous) {
      try { selected = member(engine, account, previous.room_id, previous.player_id); } catch { return { ...identity, status: 'waiting_room', reason: 'saved_membership_unavailable' }; }
      if (previous.round_number !== selected.room.roundNumber || previous.attempt_id !== attemptFor(selected.room) || selected.room.phase === 'finished')
        return { ...identity, status: 'waiting_room', reason: 'saved_game_closed' };
      if (context.gameUuid && previous.game_uuid && context.gameUuid !== previous.game_uuid) fail(409, 'formal_game_uuid_conflict');
      const savedKeys = connectionKeys(account.id, previous.canonical_session_id);
      if (context.gameConnectionKey && savedKeys.some(key => context.gameConnectionKey !== key)) fail(409, 'formal_game_connection_conflict');
    } else {
      const memberships = Object.values(engine.rooms).flatMap(room => {
        if (room.liveTest || room.phase === 'finished') return [];
        try { return [member(engine, account, room.id)]; } catch { return []; }
      });
      if (memberships.length !== 1) {
        rejectUnassigned(account, context.gameSessionId);
        return { ...identity, status: memberships.length ? 'ambiguous_room' : 'waiting_room',
          ...(context.gameSessionId ? { discardGame: true, reason: 'game_without_unique_membership' } : {}) };
      }
      selected = memberships[0];
    }
    const { room, player } = selected;
    const eligibleAt = Math.max(...[room.createdAt, player.joinedAt].map(value => Date.parse(value)).filter(Number.isFinite), 0);
    if (!previous && context.gameStartedAt && Date.parse(context.gameStartedAt) < eligibleAt) {
      rejectUnassigned(account, context.gameSessionId);
      return { ...identity, status: 'waiting_room', reason: 'game_started_before_membership', discardGame: true };
    }
    let response;
    let nextState, nextPin, nextContact, nextMatchmaking, connectionChanged = false;
    await transaction(room.id, () => {
      member(engine, account, room.id, player.id);
      const fresh = engine.getPrivateRoom(room.id);
      if (fresh.phase === 'finished') {
        response = { ...identity, status: 'waiting_room', reason: 'saved_game_closed' }; return engine.getRoom(room.id);
      }
      const state = load(room.id, fresh.roundNumber);
      const waitForGameTransition = reason => {
        response = { ...identity, status: 'waiting_room', reason };
        nextContact = { roomId: room.id, playerId: player.id, accountId: account.id, accountName: account.name,
          roundNumber: fresh.roundNumber, companionAttemptId: attemptFor(fresh), sessionId: null, captureId: null, gameActive: false, bindingReason: reason };
        const priorContact = contacts.get(contactKey(room.id, player.id));
        connectionChanged = !connected(room.id, player.id)
          || Object.keys(nextContact).some(key => priorContact?.[key] !== nextContact[key]);
        if (connectionChanged) fresh.revision++;
        return engine.getRoom(room.id);
      };
      const old = context.gameSessionId ? pin(account.id, context.gameSessionId) : null;
      if (old && (old.round_number !== fresh.roundNumber || old.attempt_id !== attemptFor(fresh))) fail(409, 'formal_round_changed');
      // Room mutations may have queued behind another authenticated session.
      // Recheck canonical identity under the transaction, not just at entry.
      if (old && context.gameConnectionKey
          && connectionKeys(account.id, old.canonical_session_id).some(key => key !== context.gameConnectionKey))
        fail(409, 'formal_game_connection_conflict');
      if (context.gameSessionId && !old) {
        const prior = db.prepare(`SELECT s.* FROM formal_companion_sessions s
          LEFT JOIN formal_companion_session_attempts a ON a.account_id=s.account_id AND a.session_id=s.session_id
          WHERE s.account_id=? AND s.room_id=? AND s.round_number=? AND COALESCE(a.attempt_id,'')=?`)
          .all(account.id, room.id, fresh.roundNumber, attemptFor(fresh));
        const matchingRestorations = context.restoredGameSnapshot === true || context.joinedInProgress === true
          ? prior.filter(item => {
            // Native connection identity is a same-owner resume proof, never a
            // shared game UUID or permission to merge another player's facts.
            // Explicit contradictory UUIDs/keys always defeat either proof.
            const savedKeys = connectionKeys(account.id, item.canonical_session_id);
            if (context.gameUuid && item.game_uuid && context.gameUuid !== item.game_uuid
                || context.gameConnectionKey && savedKeys.some(key => context.gameConnectionKey !== key)) return false;
            return text(context.gameUuid) && (item.game_uuid === context.gameUuid || !item.game_uuid
              && Object.values(state.sources).some(source => source.accountId === account.id && source.playerId === player.id
                && source.sessionId === item.canonical_session_id && source.gameUuid === context.gameUuid))
              || context.gameConnectionKey && savedKeys.length === 1 && savedKeys[0] === context.gameConnectionKey;
          }) : [];
        // A remembered login may have lost its local previous-session label.
        // The authority can still recover one exact UUID within this account,
        // room, round and attempt. Never choose between canonical games by age.
        const restore = context.previousGameSessionId
          ? matchingRestorations.find(item => item.session_id === context.previousGameSessionId)
          : new Set(matchingRestorations.map(item => item.canonical_session_id)).size === 1 ? matchingRestorations[0] : null;
        if (prior.length && !restore) {
          return waitForGameTransition('another_game_in_round');
        }
        if (state.gameUuid && context.gameUuid && state.gameUuid !== context.gameUuid) {
          return waitForGameTransition('different_game_in_round');
        }
        nextPin = { accountId: account.id, accountName: account.name, sessionId: context.gameSessionId,
          roomId: room.id, playerId: player.id, roundNumber: fresh.roundNumber, gameUuid: context.gameUuid ?? null,
          canonicalSessionId: restore?.canonical_session_id ?? context.gameSessionId, attemptId: attemptFor(fresh) };
        if (context.gameUuid) state.gameUuid ??= context.gameUuid;
        nextState = state;
      } else if (old && context.gameUuid && !old.game_uuid) {
        if (state.gameUuid && state.gameUuid !== context.gameUuid) fail(409, 'formal_game_uuid_conflict');
        nextPin = { accountId: account.id, accountName: account.name, sessionId: old.session_id,
          roomId: room.id, playerId: player.id, roundNumber: fresh.roundNumber, gameUuid: context.gameUuid,
          canonicalSessionId: old.canonical_session_id, attemptId: attemptFor(fresh) };
        state.gameUuid ??= context.gameUuid; nextState = state;
      }
      let selectionChanged = false;
      if (text(context.captureId) && text(context.gameSessionId)) {
        const selectedCapture = { accountId: account.id, accountName: account.name,
          roundNumber: fresh.roundNumber, captureId: context.captureId,
          sessionId: nextPin?.canonicalSessionId ?? old?.canonical_session_id ?? null };
        selectionChanged = !same(state.displayCaptures?.[player.id] ?? null, selectedCapture);
        if (selectionChanged) {
          state.displayCaptures ??= {}; state.displayCaptures[player.id] = selectedCapture;
          nextState = state;
        }
      }
      response = { ...identity, status: 'ready', roomId: room.id, playerId: player.id, roundNumber: fresh.roundNumber,
        capturePlan: capturePlanForRoom(fresh),
        // The website commit can succeed before the platform commits its
        // binding. Return the same restore instruction on every retry so that
        // a lost response cannot mint a new capture for this approved alias.
        ...((nextPin?.canonicalSessionId ?? old?.canonical_session_id) !== context.gameSessionId
            && (nextPin?.canonicalSessionId ?? old?.canonical_session_id)
          ? { restorePreviousGameSessionId: nextPin?.canonicalSessionId ?? old.canonical_session_id } : {}) };
      nextContact = { roomId: room.id, playerId: player.id, accountId: account.id, accountName: account.name,
        roundNumber: fresh.roundNumber, companionAttemptId: attemptFor(fresh), sessionId: nextPin?.canonicalSessionId ?? old?.canonical_session_id ?? null,
        captureId: context.captureId ?? null, gameActive: context.gameActive === true, bindingReason: null };
      const priorMatchmaking = matchmaking.get(account.id);
      nextMatchmaking = reduceMatchmaking(priorMatchmaking, context.matchmaking,
        { ...nextContact, eligibleAt }, Date.parse(now()), connectionTtlMs);
      const priorContact = contacts.get(contactKey(room.id, player.id));
      // Device presence may already be online when its capture is first bound.
      // Publish every changed display scope, while timestamp-only heartbeats
      // merely renew presence and do not churn revisions or room broadcasts.
      connectionChanged = !connected(room.id, player.id) || selectionChanged
        || nextMatchmaking !== priorMatchmaking
        || Object.keys(nextContact).some(key => priorContact?.[key] !== nextContact[key]);
      if (context.bindingDiscovery === true) connectionChanged = false;
      if (connectionChanged) fresh.revision++;
      return engine.getRoom(room.id);
    }, updated => {
      if (!nextContact || context.bindingDiscovery === true && response.status === 'ready') return;
      contacts.set(contactKey(room.id, player.id), { ...nextContact, at: Date.parse(now()) });
      if (nextMatchmaking) matchmaking.set(account.id, nextMatchmaking);
      // One authenticated companion heartbeat cannot keep a departed room live.
      for (const [key, contact] of contacts) if (contact.accountId === account.id && contact.roomId !== room.id) contacts.delete(key);
      if (connectionChanged) broadcast(updated);
    }, { persistExtra: () => {
      if (nextState) save(nextState);
      if (nextPin) {
        db.prepare(`INSERT INTO formal_companion_sessions(account_id,session_id,room_id,player_id,round_number,account_name,game_uuid,canonical_session_id)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id,session_id) DO UPDATE SET game_uuid=excluded.game_uuid`)
        .run(nextPin.accountId, nextPin.sessionId, nextPin.roomId, nextPin.playerId, nextPin.roundNumber,
          nextPin.accountName, nextPin.gameUuid, nextPin.canonicalSessionId);
        db.prepare('INSERT OR IGNORE INTO formal_companion_session_attempts(account_id,session_id,attempt_id) VALUES(?,?,?)')
          .run(nextPin.accountId, nextPin.sessionId, nextPin.attemptId);
      }
      if (response.status === 'ready' && context.gameSessionId && context.gameConnectionKey)
        db.prepare('INSERT OR IGNORE INTO formal_companion_connection_keys(account_id,session_id,connection_key) VALUES(?,?,?)')
          .run(account.id, context.gameSessionId, context.gameConnectionKey);
    } });
    return response;
  }

  async function ingest(body) {
    if (!object(body) || ['deliveryId', 'roomId', 'accountId', 'playerId', 'captureId', 'runId'].some(key => !text(body[key]))
        || !Array.isArray(body.facts) || body.facts.length > 5000) fail(400, 'invalid_formal_fact_delivery');
    const digest = hash(body);
    let receipt, nextState, capturePin, effectPersistence, archivedEvidence;
    await transaction(body.roomId, () => {
      const old = db.prepare('SELECT digest,receipt FROM formal_companion_deliveries WHERE id=?').get(body.deliveryId);
      if (old) { if (old.digest !== digest) fail(409, 'formal_delivery_key_conflict'); receipt = JSON.parse(old.receipt); return engine.rooms[body.roomId] ? engine.getRoom(body.roomId) : null; }
      const room = engine.rooms[body.roomId];
      const sessions = [...new Set(body.facts.map(fact => fact?.payload?.sessionId).filter(Boolean))];
      const sessionId = body.gameSessionId ?? sessions[0];
      if (!text(sessionId)) fail(409, 'formal_handshake_required');
      const scope = pin(body.accountId, sessionId);
      if (!room) {
        // Both rooms can be dissolved before this capture's ordered outbox
        // recovers. Its saved authenticated display selection still proves the
        // current receiver; the one exact retired-session marker is archived
        // under its original room without relabelling either game's facts.
        const currentStateRow = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? ORDER BY round_number DESC LIMIT 1').get(body.roomId);
        const selected = currentStateRow && JSON.parse(currentStateRow.state).displayCaptures?.[body.playerId];
        const current = selected && pin(body.accountId, selected.sessionId);
        const target = current && archivedRoom(current);
        const marker = waitingMarkerScope(body, sessionId, sessions, scope, target, true);
        if (marker) {
          archivedEvidence = marker.original;
          // The persisted handshake selection, not the mis-scoped marker,
          // establishes this capture's canonical receiver for later facts.
          capturePin = { ...marker.current, captureId: body.captureId };
          receipt = { applied: false, ignored: true, archived: true, reason: 'formal_retired_parser_wait',
            roomId: body.roomId, roundNumber: marker.current.round_number };
          return null;
        }
        // A dissolved room retains its authenticated capture and game pins.
        // Preserve late evidence in that original history before acknowledging
        // it; never revive the room or apply it to a new membership.
        const archived = archivedCapture({ ...body, gameSessionId: sessionId });
        if (!archived || body.roundNumber !== undefined && body.roundNumber !== archived.round_number)
          fail(403, 'formal_capture_scope_forbidden');
        const allowed = db.prepare('SELECT session_id FROM formal_companion_sessions WHERE account_id=? AND room_id=? AND round_number=? AND canonical_session_id=?')
          .all(body.accountId, body.roomId, archived.round_number, archived.canonical_session_id).map(row => row.session_id);
        if (sessions.some(session => !allowed.includes(session))) fail(409, 'foreign_formal_session');
        const uuids = [...new Set([archived.game_uuid, body.gameUuid,
          ...body.facts.map(fact => fact?.payload?.data?.gameUuid)].filter(Boolean))];
        if (uuids.length > 1 || uuids.some(uuid => !text(uuid))) fail(409, 'formal_game_uuid_conflict');
        for (const fact of body.facts) {
          if (!object(fact) || !text(fact.factId) || !object(fact.payload) || !object(fact.payload.data)
              || !GAME_EVENT_KINDS.includes(fact.kind) || fact.payload.kind !== fact.kind || fact.payload.historical === true
              || !Number.isSafeInteger(fact.payload.sequence) || fact.payload.sequence < 1
              || !allowed.includes(fact.payload.sessionId)
              || ['raw', 'rawLog', 'rawBase64', 'lines'].some(key => Object.hasOwn(fact, key)
                || Object.hasOwn(fact.payload, key) || Object.hasOwn(fact.payload.data, key))) fail(400, 'invalid_formal_fact');
        }
        archivedEvidence = archived;
        receipt = { applied: false, archived: true, reason: 'formal_archived_game_evidence',
          roomId: archived.room_id, roundNumber: archived.round_number };
        return null;
      }
      if (room.liveTest) fail(403, 'formal_room_required');
      // A restarted native parser can report this waiting marker before any
      // game exists, with a temporary or already retired game session.
      // Once this exact capture has an authenticated current-game pin, confirm
      // the marker without creating a source so it cannot block that capture's
      // later game facts in the ordered outbox. No other foreign-session fact
      // may use this receipt path.
      const marker = waitingMarkerScope(body, sessionId, sessions, scope, room);
      if (marker) {
          member(engine, { id: body.accountId, name: marker.current.account_name }, body.roomId, body.playerId);
          // A restart can carry a retired game's session on this one waiting
          // marker. Quarantine the complete envelope under that original pin;
          // the new capture's subsequent game facts retain their own scope.
          archivedEvidence = marker.original;
          receipt = { applied: false, ignored: true, archived: true,
            reason: marker.retired ? 'formal_retired_parser_wait' : 'formal_unbound_waiting_observation',
            roomId: room.id, roundNumber: room.roundNumber };
          return engine.getRoom(room.id);
      }
      if (!scope || scope.room_id !== body.roomId || scope.player_id !== body.playerId) fail(403, 'formal_capture_scope_forbidden');
      const allowed = db.prepare('SELECT session_id FROM formal_companion_sessions WHERE account_id=? AND room_id=? AND round_number=? AND canonical_session_id=?')
        .all(body.accountId, body.roomId, scope.round_number, scope.canonical_session_id).map(row => row.session_id);
      if (sessions.some(session => !allowed.includes(session))) fail(409, 'foreign_formal_session');
      if (body.roundNumber !== undefined && body.roundNumber !== scope.round_number) fail(409, 'formal_round_mismatch');
      if (scope.round_number !== room.roundNumber || scope.attempt_id !== attemptFor(room) || room.phase === 'finished') {
        receipt = { applied: false, ignored: true, reason: 'formal_game_closed', roomId: room.id, roundNumber: scope.round_number };
        return engine.getRoom(room.id);
      }
      member(engine, { id: body.accountId, name: scope.account_name }, body.roomId, body.playerId);
      const pinned = db.prepare('SELECT * FROM formal_companion_captures WHERE capture_id=?').get(body.captureId);
      if (pinned && (pinned.account_id !== body.accountId || pinned.room_id !== body.roomId || pinned.player_id !== body.playerId
          || pinned.round_number !== scope.round_number || pinned.canonical_session_id !== scope.canonical_session_id)) fail(403, 'formal_capture_scope_forbidden');
      capturePin = { ...scope, captureId: body.captureId };
      const state = load(body.roomId, scope.round_number), key = sourceKey(body);
      const source = state.sources[key] ??= { captureId: body.captureId, runId: body.runId, accountId: body.accountId,
        playerId: body.playerId, sessionId: scope.canonical_session_id, gameUuid: scope.game_uuid, projection: null, journal: [] };
      if (source.accountId !== body.accountId || source.playerId !== body.playerId) fail(403, 'formal_capture_scope_forbidden');
      const uuids = [...new Set([scope.game_uuid, body.gameUuid, source.gameUuid,
        ...body.facts.map(fact => fact?.payload?.data?.gameUuid)].filter(Boolean))];
      if (uuids.length > 1 || uuids.some(value => !text(value))) fail(409, 'formal_game_uuid_conflict');
      source.gameUuid = uuids[0] ?? null;
      capturePin.gameUuid = source.gameUuid;
      if (source.gameUuid && state.gameUuid && source.gameUuid !== state.gameUuid) fail(409, 'formal_game_uuid_conflict');
      if (source.gameUuid) state.gameUuid ??= source.gameUuid;
      state.primarySource ??= key;
      const known = new Map((source.journal ?? []).map(fact => [fact.factId, hash(fact)]));
      const sequences = new Map((source.journal ?? []).map(fact => [fact.payload.sequence, fact.factId]));
      for (const fact of body.facts) {
        if (!object(fact) || !text(fact.factId) || !object(fact.payload) || !object(fact.payload.data)
            || !GAME_EVENT_KINDS.includes(fact.kind) || fact.payload.kind !== fact.kind || fact.payload.historical === true
            || !Number.isSafeInteger(fact.payload.sequence) || fact.payload.sequence < 1
            || !allowed.includes(fact.payload.sessionId)
            || ['raw', 'rawLog', 'rawBase64', 'lines'].some(key => Object.hasOwn(fact, key)
              || Object.hasOwn(fact.payload, key) || Object.hasOwn(fact.payload.data, key))) fail(400, 'invalid_formal_fact');
        if (known.has(fact.factId) && known.get(fact.factId) !== hash(fact)
            || sequences.has(fact.payload.sequence) && sequences.get(fact.payload.sequence) !== fact.factId) fail(409, 'formal_fact_key_conflict');
        if (!known.has(fact.factId)) source.journal.push(structuredClone(fact));
        known.set(fact.factId, hash(fact)); sequences.set(fact.payload.sequence, fact.factId);
      }
      if (known.size > maxFactsPerSource) fail(413, 'formal_fact_budget_exceeded');
      source.journal.sort((a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId));
      const aliases = Object.fromEntries(allowed.filter(value => value !== scope.canonical_session_id)
        .map(value => [value, scope.canonical_session_id]));
      source.projection = reduceLiveTestFacts(source.projection, { captureId: body.captureId, runId: body.runId,
        ownerPlayerId: body.playerId, ownerAccountName: scope.account_name,
        otherPlayerIds: Array.from({ length: 7 }, (_, index) => `formal-unbound:${index}`),
        gameSessionAliases: aliases, facts: body.facts });
      source.updatedAt = now();
      bindBetaTestIdentities(room, state);
      const projections = eligibleSources(state, room), effects = effectsFor(state, projections, room);
      // Domain effects and the saved parser/receipt must commit in one transaction.
      const result = applyEffects?.({ roomId: room.id, roundNumber: scope.round_number, effects,
        state: { ...state, projections } });
      if (result && typeof result.then === 'function') throw new TypeError('Formal effect application must be synchronous');
      if (result?.persistExtra !== undefined && typeof result.persistExtra !== 'function')
        throw new TypeError('Formal effect persistence must be a function');
      effectPersistence = result?.persistExtra;
      state.updatedAt = now(); nextState = state;
      engine.getPrivateRoom(room.id).revision++;
      receipt = { applied: true, roomId: room.id, roundNumber: scope.round_number, effects: effects.length,
        acceptedSources: projections.length, reviewRequired: Object.keys(state.review).length > 0 };
      return engine.getRoom(room.id);
    }, updated => { if (updated) broadcast(updated); }, { persistExtra: () => {
      effectPersistence?.();
      if (nextState) save(nextState);
      if (archivedEvidence) db.prepare(`INSERT INTO formal_companion_evidence_archive(
        delivery_id,room_id,round_number,capture_id,session_id,reason,body,archived_at) VALUES(?,?,?,?,?,?,?,?)`)
        .run(body.deliveryId, archivedEvidence.room_id, archivedEvidence.round_number, body.captureId,
          body.gameSessionId ?? body.facts[0]?.payload?.sessionId, receipt.reason, JSON.stringify(body), now());
      // Facts can prove the UUID before the next heartbeat. Commit it with the
      // journal so a crash in that window can still recover this exact game.
      if (capturePin?.gameUuid) db.prepare(`UPDATE formal_companion_sessions SET game_uuid=?
        WHERE account_id=? AND room_id=? AND player_id=? AND round_number=?
        AND canonical_session_id=? AND game_uuid IS NULL`)
        .run(capturePin.gameUuid, body.accountId, body.roomId, body.playerId, capturePin.round_number, capturePin.canonical_session_id);
      if (capturePin) db.prepare(`INSERT OR IGNORE INTO formal_companion_captures(capture_id,account_id,room_id,player_id,round_number,canonical_session_id) VALUES(?,?,?,?,?,?)`)
        .run(capturePin.captureId, body.accountId, body.roomId, body.playerId, capturePin.round_number, capturePin.canonical_session_id);
      db.prepare('INSERT OR IGNORE INTO formal_companion_deliveries(id,digest,receipt) VALUES(?,?,?)').run(body.deliveryId, digest, JSON.stringify(receipt));
    } });
    return receipt;
  }

  // Server-only: contains private semantic evidence, never merge into publicRoom.
  function projections(roomId, roundNumber = engine.rooms[roomId]?.roundNumber) {
    const room = engine.rooms[roomId];
    if (!room || room.liveTest || !Number.isInteger(roundNumber)) return [];
    return eligibleSources(load(roomId, roundNumber), room);
  }

  // Re-evaluate domain requirements after a declaration/manual action without
  // inventing new capture facts. The callback owns its domain keys/persistence,
  // and the caller invokes this inside the same room transaction as that action.
  function reconcile(roomId, callback = applyEffects) {
    const room = engine.rooms[roomId];
    if (!room || room.liveTest) fail(404, 'formal_room_not_found');
    const state = load(roomId, room.roundNumber);
    const result = callback?.({ roomId, roundNumber: room.roundNumber, effects: [],
      state: { ...state, projections: eligibleSources(state, room) } });
    if (result && typeof result.then === 'function') throw new TypeError('Formal effect application must be synchronous');
    const prior = db.prepare('SELECT state FROM formal_companion_states WHERE room_id=? AND round_number=?').get(roomId, room.roundNumber);
    if (!prior || (JSON.parse(prior.state).attemptId ?? '') === attemptFor(room)) return result;
    return { ...result, persistExtra: () => { result?.persistExtra?.(); save(state); } };
  }

  // The HTTP caller must derive viewer from its authenticated account/room session.
  function snapshot(roomId, viewer = {}) {
    const room = engine.rooms[roomId];
    if (!room || room.liveTest) fail(404, 'formal_room_not_found');
    if (viewer.isJudge !== true) {
      requireAccount({ id: viewer.accountId, name: viewer.accountName });
      member(engine, { id: viewer.accountId, name: viewer.accountName }, roomId, viewer.playerId);
    }
    const state = load(roomId, room.roundNumber), trusted = eligibleSources(state, room);
    // Scoring proofs survive disconnection. A live choice preview instead
    // belongs to the active, authenticated device's selected capture only.
    const livePreview = projection => {
      const contact = contacts.get(contactKey(roomId, projection.ownerPlayerId));
      return contact && connected(roomId, projection.ownerPlayerId) && contact.gameActive === true
        && contact.roundNumber === room.roundNumber && contact.sessionId === projection.boundSessionId
        && projection.captureId === contact.captureId;
    };
    const ownerObservations = ownRosterObservations(state, room);
    const ownSelectionObservations = ownerObservations.filter(livePreview);
    const trustedOwners = new Set(trusted.map(source => source.ownerPlayerId));
    const ownObservations = ownerObservations.filter(source => !trustedOwners.has(source.ownerPlayerId));
    const previewSources = trusted.filter(livePreview);
    // The persisted capture state owns this round/attempt's UUID. Formal rooms
    // do not copy it into current.formalCompanion; use a read-only scoped view
    // so a verified UUID-bearing source cannot fall between the two preview routes.
    const selectionRoom = { ...room, current: { ...room.current, formalCompanion: { gameUuid: state.gameUuid } } };
    const previewConnected = viewer.isJudge === true ? previewSources.length + ownSelectionObservations.length > 0
      : connected(roomId, viewer.playerId) && contacts.get(contactKey(roomId, viewer.playerId))?.gameActive === true;
    const local = trusted.filter(projection => viewer.isJudge === true || projection.ownerPlayerId === viewer.playerId);
    const terminal = trusted.some(projection => terminalLeaderboardProof(projection._journal,
      { sessionIds: [projection.boundSessionId, ...(projection.aliasSessionIds ?? [])] })
      && Object.keys(projection.bindings).length === 8 && !projection.gaps?.length && !projection.reviewRequired);
    const covered = new Set(trusted.flatMap(projection => Object.values(projection.bindings)));
    return { version: 1, roomId, roundNumber: room.roundNumber, connections: connections(roomId), connectedSources: Object.keys(state.sources).length,
      acceptedSources: trusted.length, gameEnded: terminal && Object.keys(state.review).length === 0,
      matchmaking: terminal ? null : projectMatchmaking(room, [...matchmaking.values()], contacts, Date.parse(now()), connectionTtlMs),
      reviewRequired: Object.keys(state.review).length > 0,
      rosterStatus: projectFormalRosterStatus(room, trusted, { ownObservations }),
      selectionPreviews: { ...projectFormalSelectionPreviews(selectionRoom,
        previewSources.map(projection => ({ ...projection, roomId, roundNumber: room.roundNumber })),
        { viewer: { ...viewer, authenticated: true }, ownObservations: ownSelectionObservations, now: now() }), connected: previewConnected },
      ownCapture: local.length ? 'verified' : 'missing',
      missing: room.players.filter(active).filter(player => !covered.has(player.id)).map(player => ({ playerId: player.id, kind: 'identity_or_capture' })),
      ...(viewer.isJudge === true ? { issues: [...state.issues], review: Object.values(state.review) } : {}) };
  }
  return { handshake, validateBinding, validateArchivedBinding, ingest, projections, reconcile, snapshot, connections, expireConnections, acknowledgeConnectionExpiry };
}
