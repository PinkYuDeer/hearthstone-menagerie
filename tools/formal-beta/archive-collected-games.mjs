import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, lstat, readdir } from 'node:fs/promises';
import { resolve, join, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { reduceLiveTestFacts } from '../../lib/live-test-automation.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
export const COLLECTED_SAMPLE_ROOT = join(ROOT, 'tools/battle-collector/samples/collected-games');
const DEFAULT_DATABASE = join(ROOT, 'data/formal-beta/rooms.json.sqlite');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const bytes = value => JSON.stringify(value, null, 2) + '\n';
const fail = code => { throw new Error(code); };
const activeSnapshots = new Map();
const positiveRank = value => Number.isInteger(value) && value >= 1 && value <= 8;
const validFact = fact => object(fact) && typeof fact.factId === 'string' && object(fact.payload)
  && fact.payload.kind === fact.kind && Number.isSafeInteger(fact.payload.sequence) && fact.payload.sequence > 0
  && typeof fact.payload.sessionId === 'string' && object(fact.payload.data) && fact.payload.historical !== true;

function inside(path) {
  const full = resolve(path), rel = relative(COLLECTED_SAMPLE_ROOT, full);
  if (rel.startsWith('..') || isAbsolute(rel)) fail('sample_output_outside_private_root');
  return full;
}
async function noLinks(path) {
  let current = inside(path);
  for (;;) {
    try { if ((await lstat(current)).isSymbolicLink()) fail('sample_path_contains_link'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (current === ROOT) break;
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}

// Whitelist SELECTs only: no migrations, authentication settings or room tokens.
export function readCollectedRounds({ database = DEFAULT_DATABASE, roomId, roundNumber } = {}) {
  const db = new DatabaseSync(resolve(database), { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; BEGIN');
    const rows = db.prepare("SELECT room_id,round_number,json_extract(state,'$.sources') AS sources FROM formal_companion_states ORDER BY room_id,round_number").all();
    return rows.filter(row => (!roomId || row.room_id === roomId) && (roundNumber === undefined || row.round_number === roundNumber)).map(row => {
      const saved = db.prepare("SELECT id,json_extract(state,'$.phase') AS phase,(SELECT json_group_array(json_object('id',json_extract(value,'$.id'),'name',json_extract(value,'$.name'),'seat',json_extract(value,'$.seat'))) FROM json_each(rooms.state,'$.players')) AS players FROM rooms WHERE id=?").get(row.room_id);
      const sessions = db.prepare('SELECT account_id,session_id,canonical_session_id,account_name FROM formal_companion_sessions WHERE room_id=? AND round_number=?').all(row.room_id, row.round_number);
      return { room: saved ? { id: saved.id, phase: saved.phase, players: JSON.parse(saved.players) } : { id: row.room_id, players: [] }, roundNumber: row.round_number,
        state: { sources: JSON.parse(row.sources ?? '{}') }, sessions };
    });
  } finally { if (db.isTransaction) db.exec('ROLLBACK'); db.close(); }
}

function anonymizer(scope, originals) {
  const digest = (kind, value) => sha(scope + ':' + kind + ':' + value);
  const id = (kind, value) => value == null ? value : `${kind}-${digest(kind, value).slice(0, 20)}`;
  const name = value => {
    const match = /^(.*?)#(\d+)$/.exec(value), base = match?.[1] ?? value;
    const label = 'Player' + digest('name', base).slice(0, 8);
    return match ? label + '#' + (1000 + Number(BigInt('0x' + digest('tag', value).slice(0, 12)) % 900000n)) : label;
  };
  const personal = new Set(originals.filter(value => typeof value === 'string' && value));
  const collect = value => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!object(value)) return;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string' && item && (/^(battleTag|fullBattleTag|playerName|watchedPlayerName|ownerAccountName|accountName)$/i.test(key)
          || key === 'name' && !Object.hasOwn(value, 'cardId') && (Object.hasOwn(value, 'playerId') || Object.hasOwn(value, 'gamePlayerId')))) personal.add(item);
      collect(item);
    }
  };
  const decimal = value => (BigInt('0x' + digest('decimal', value).slice(0, 16)) || 1n).toString();
  const transform = (value, key = '') => {
    if (/password|secret|token|credential|cookie|authorization/i.test(key)) return '[redacted]';
    if (/^(raw|rawLog|rawBase64|lines)$/i.test(key)) fail('raw_data_not_allowed_in_semantic_sample');
    if (Array.isArray(value)) return value.map(item => transform(item));
    if (object(value)) {
      if (typeof value.hi === 'string' && typeof value.lo === 'string' && Object.keys(value).every(k => ['hi', 'lo'].includes(k)))
        return { hi: value.hi === '0' ? '0' : decimal('hi:' + value.hi), lo: value.lo === '0' ? '0' : decimal(value.hi + ':' + value.lo) };
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, transform(v, k)]));
    }
    if (typeof value !== 'string') return value;
    if (personal.has(value)) return name(value);
    if (/^(accountId|ownerAccountId)$/.test(key)) return id('account', value);
    if (/^(playerId|ownerPlayerId|roomPlayerId|observerPlayerId)$/.test(key)) return id('player', value);
    if (/sessionId$/i.test(key)) return id('session', value);
    if (/^(gameUuid|previousGameUuid)$/.test(key)) return id('game', value);
    if (/^(sourceId|sourceEpoch)$/.test(key)) return id('source', value);
    if (/^(captureId|runId|factId|eventId)$/.test(key)) return id(key.replace(/Id$/, ''), value);
    let result = value;
    for (const original of [...personal].sort((a, b) => b.length - a.length))
      if (original.length >= 3 && result.includes(original)) result = result.replaceAll(original, name(original));
    return result;
  };
  return { collect, transform, id, name };
}

export function replayCollectedSource(source) {
  const options = { captureId: source.captureId, runId: source.runId,
    ownerPlayerId: source.playerId, ownerAccountName: source.ownerAccountName,
    otherPlayerIds: Array.from({ length: 7 }, (_, i) => `unbound:${source.playerId}:${i + 1}`),
    gameSessionAliases: source.gameSessionAliases ?? {} };
  const projection = reduceLiveTestFacts(null, { ...options, facts: source.journal });
  const trusted = state => Number.isInteger(state.localGamePlayerId) && ['verified', 'observed_full_battletag'].includes(state.identity?.status)
    && !state.issues.some(code => /local_identity_conflict|owner_battletag_mismatch|spectating_session_rejected/.test(code));
  // A later spectator marker can make the current reducer reject a formerly
  // completed session when replayed in one batch. Preserve that actual result,
  // while evaluating earlier own terminal evidence using its verified prefix.
  let terminalProjection = projection, terminalJournal = source.journal, terminalIdentityBasis = 'full_journal_replay';
  const spectatorAt = source.journal.findIndex(f => f.payload.data.isSpectating === true
    || f.payload.data.perspective?.isSpectating === true || f.kind === 'spectator_ended');
  if (!trusted(projection) && spectatorAt > 0) {
    const prefix = source.journal.slice(0, spectatorAt), before = reduceLiveTestFacts(null, { ...options, facts: prefix });
    if (trusted(before)) { terminalProjection = before; terminalJournal = prefix; terminalIdentityBasis = 'verified_pre_spectator_prefix'; }
  }
  const accepted = new Set([terminalProjection.boundSessionId, ...Object.keys(source.gameSessionAliases ?? {})]);
  const own = terminalJournal.filter(f => validFact(f) && accepted.has(f.payload.sessionId));
  const local = terminalProjection.localGamePlayerId, identityObserved = trusted(terminalProjection);
  const finals = identityObserved ? own.filter(f => f.kind === 'player_outcome' && f.payload.data.playerId === local
    && f.payload.data.placementStatus === 'final' && positiveRank(f.payload.data.finalPlacement)
    && (f.payload.data.eliminated === true && f.payload.data.finalPlacement >= 2
      || f.payload.data.playState === 'WON' && f.payload.data.finalPlacement === 1)
    && f.payload.data.evidence?.some(e => /^stable_outcome_boundary:(elimination_rank|elimination_leaderboard|round_start|game_end)$/.test(e))) : [];
  const placements = [...new Set(finals.map(f => f.payload.data.finalPlacement))];
  const ended = identityObserved && own.some(f => f.kind === 'game_ended');
  const eliminationSigns = identityObserved ? own.filter(f => {
    const data = f.payload.data;
    const rows = f.kind === 'player_snapshot' ? data.players ?? []
      : f.kind === 'player_changed' && data.playerId === local ? [{ ...data.after, playerId: local }]
      : f.kind === 'player_outcome' ? [data] : [];
    return rows.some(row => row.playerId === local && (row.eliminated === true || ['LOST', 'CONCEDED'].includes(row.playState)
      || Number.isFinite(row.health) && row.health <= 0));
  }) : [];
  return { projection, result: { facts: source.journal.length, retainedFacts: projection._journal.length,
    identityStatus: projection.identity.status, localGamePlayerId: local, gameRound: projection.gameRound, phase: projection.phase,
    participantCount: Object.keys(projection.participants).length, battles: Object.keys(projection.battles).length,
    issueCodes: [...new Set(projection.issues.map(code => code.split(':')[0]))].sort(),
    started: source.journal.some(f => validFact(f) && f.kind === 'game_started'), gameEnded: ended,
    lifecycleEvents: { gameStarted: source.journal.filter(f => f.kind === 'game_started').length,
      gameEnded: source.journal.filter(f => f.kind === 'game_ended').length },
    ownFinalOutcome: placements.length === 1, ownFinalPlacement: placements.length === 1 ? placements[0] : null,
    terminal: ended || placements.length === 1,
    terminalIdentityBasis, terminalOwnerGamePlayerId: local, terminalPrefixFacts: terminalJournal.length,
    terminalParsing: ended || placements.length === 1 ? 'confirmed'
      : eliminationSigns.length ? 'observed_elimination_unconfirmed' : 'terminal_not_observed_in_received_semantics',
    ownEliminationSignalCount: eliminationSigns.length,
    terminalEvidence: [...finals.map(f => f.factId), ...own.filter(f => ended && f.kind === 'game_ended').map(f => f.factId)],
    replaySha256: sha(canonical(projection)) } };
}

function coverageFor(sources) {
  const live = sources.filter(s => s.journal.length), owners = new Set(live.map(s => s.accountId));
  const count = key => new Set(live.filter(s => s.replay[key]).map(s => s.accountId)).size;
  const starts = count('started'), ends = count('gameEnded'), terminal = count('terminal');
  const uuids = new Set(live.map(s => s.gameUuid).filter(Boolean));
  const gaps = live.reduce((n, s) => n + s.journal.filter(f => f.kind === 'coverage_gap').length, 0);
  const interruptions = live.reduce((n, s) => n + s.journal.filter(f => f.kind === 'session_interrupted').length, 0);
  const reasons = [];
  if (owners.size !== 8) reasons.push('missing_event_owners');
  if (live.length !== owners.size) reasons.push('multiple_event_sources_per_owner');
  if (live.some(s => new Set(s.journal.map(f => s.gameSessionAliases?.[f.payload.sessionId] ?? f.payload.sessionId)).size !== 1))
    reasons.push('multiple_sessions_per_source');
  if (starts !== owners.size) reasons.push('missing_owner_start');
  if (terminal !== owners.size) reasons.push('owner_terminal_unconfirmed');
  if (gaps) reasons.push('observed_coverage_gaps');
  if (interruptions) reasons.push('observed_session_interruptions');
  if (uuids.size !== 1 || live.some(s => !s.gameUuid)) reasons.push('shared_game_uuid_unproven');
  return { expectedOwners: 8, eventOwners: owners.size, startOwners: starts, gameEndedOwners: ends,
    lifecycleEvents: { gameStarted: live.reduce((n, s) => n + s.replay.lifecycleEvents.gameStarted, 0),
      gameEnded: live.reduce((n, s) => n + s.replay.lifecycleEvents.gameEnded, 0) },
    ownFinalOutcomeOwners: count('ownFinalOutcome'), terminalOwners: terminal, missingEventOwners: Math.max(0, 8 - owners.size),
    unconfirmedOwnerTerminals: owners.size - terminal,
    observedEliminationUnconfirmedOwners: new Set(live.filter(s => s.replay.terminalParsing === 'observed_elimination_unconfirmed').map(s => s.accountId)).size,
    inputCompleteness: 'Received semantic facts are retained; raw-log completeness is not established by this archive.',
    coverageGapEvents: gaps, sessionInterruptionEvents: interruptions,
    complete: reasons.length === 0, incompleteReasons: reasons,
    meaning: 'Received semantic evidence only. Owner elimination with final placement or own game_ended closes that owner; eight game_ended events are not required. Shared-game and tournament coverage remain independently constrained.' };
}

export function buildCollectedSample({ room, roundNumber, state, sessions = [] }) {
  if (!Number.isInteger(roundNumber) || roundNumber < 1 || !object(state.sources)) fail('invalid_collected_round');
  const scope = sha('collected-semantic:' + room.id + ':' + roundNumber);
  const players = (room.players ?? []).filter(p => Number.isInteger(p.seat) && p.seat >= 1 && p.seat <= 8);
  const anon = anonymizer(scope, [...players.map(p => p.name), ...sessions.map(s => s.account_name)]);
  const raw = Object.values(state.sources).sort((a, b) => String(a.accountId).localeCompare(String(b.accountId)) || String(a.captureId).localeCompare(String(b.captureId)) || String(a.runId).localeCompare(String(b.runId)));
  raw.forEach(s => anon.collect(s.journal));
  const sources = raw.map(s => {
    if (['accountId', 'playerId', 'captureId', 'runId', 'sessionId'].some(key => typeof s[key] !== 'string' || !s[key] || s[key].length > 512))
      fail('invalid_source_owner_envelope');
    if (!Array.isArray(s.journal) || s.journal.some(f => !validFact(f))) fail('invalid_semantic_journal');
    const pins = sessions.filter(p => p.account_id === s.accountId && p.canonical_session_id === s.sessionId);
    const name = pins[0]?.account_name ?? players.find(p => p.id === s.playerId)?.name ?? null;
    const aliases = Object.fromEntries(pins.filter(p => p.session_id !== s.sessionId).map(p => [anon.id('session', p.session_id), anon.id('session', s.sessionId)]));
    const source = anon.transform({ accountId: s.accountId, playerId: s.playerId, captureId: s.captureId, runId: s.runId,
      sessionId: s.sessionId, gameUuid: s.gameUuid ?? null, ownerAccountName: name,
      journal: [...s.journal].sort((a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId)) });
    source.gameSessionAliases = aliases;
    source.replay = replayCollectedSource(source).result;
    return source;
  });
  return { schemaVersion: 1, format: 'collected-client-semantic-v1', rawIncluded: false, anonymized: true,
    room: { roomId: anon.id('room', room.id), roundNumber, phase: room.phase ?? null,
      players: players.map(p => ({ playerId: anon.id('player', p.id), accountName: anon.name(p.name), seat: p.seat })).sort((a, b) => a.seat - b.seat) },
    coverage: coverageFor(sources), sources };
}

function manifestFor(sample) {
  const sources = sample.sources.map(source => {
    const data = bytes(source);
    return { file: `source-${sha(source.captureId + ':' + source.runId).slice(0, 20)}.json`, accountId: source.accountId,
      playerId: source.playerId, facts: source.journal.length, bytes: Buffer.byteLength(data), sha256: sha(data), replay: source.replay };
  });
  const body = { schemaVersion: sample.schemaVersion, format: sample.format, rawIncluded: false, anonymized: true,
    room: sample.room, coverage: sample.coverage, sources };
  return { ...body, contentSha256: sha(canonical(body)) };
}

async function readOptional(path) {
  try { await noLinks(path); return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function publishActive(scopeRoot, scope, target, manifest) {
  const pointerFile = join(scopeRoot, 'latest.json'), old = await readOptional(pointerFile);
  if (old && (old.tool !== 'archive-collected-games.v1' || old.scope !== scope
      || !/^snapshot-[a-f0-9]{20}$/.test(old.current)
      || old.previous !== null && !/^snapshot-[a-f0-9]{20}$/.test(old.previous))) fail('invalid_active_sample_pointer');
  const current = target.slice(scopeRoot.length + 1);
  const previous = old?.current === current ? old.previous : old?.current ?? null;
  const pointer = { tool: 'archive-collected-games.v1', scope, current, previous,
    contentSha256: manifest.contentSha256, frozen: manifest.coverage.complete };
  const temp = inside(join(scopeRoot, `.pointer-${randomUUID()}.tmp`));
  try { await writeFile(temp, bytes(pointer), { flag: 'wx' }); await rename(temp, pointerFile); }
  catch (error) { await rm(inside(temp), { force: true }); throw error; }
  for (const entry of await readdir(scopeRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^snapshot-[a-f0-9]{20}$/.test(entry.name) || [current, previous].includes(entry.name)) continue;
    const retired = inside(join(scopeRoot, entry.name)); await noLinks(retired);
    const rel = relative(scopeRoot, retired);
    if (isAbsolute(rel) || rel.startsWith('..') || rel !== entry.name) fail('unsafe_active_sample_retirement');
    const owned = await readOptional(join(retired, 'manifest.json'));
    // Only snapshots created by this tool in this exact watch scope can retire.
    if (owned?.watchOwner !== 'archive-collected-games.v1' || owned.watchScope !== scope
        || entry.name !== `snapshot-${owned.contentSha256?.slice(0, 20)}`) continue;
    await rm(retired, { recursive: true, force: true });
  }
}

export async function archiveCollectedGames({ database = DEFAULT_DATABASE, outputDirectory = COLLECTED_SAMPLE_ROOT, roomId, roundNumber, active = false } = {}) {
  const output = inside(outputDirectory); await noLinks(output);
  const rounds = readCollectedRounds({ database, roomId, roundNumber }), results = [];
  for (const round of rounds) {
    // Hash only the read-only input selected above, including every dependency
    // used by anonymization. Unchanged watch ticks do not replay or rewrite it.
    const cacheKey = active ? JSON.stringify([resolve(database), output, round.room.id, round.roundNumber]) : null;
    const inputDigest = active ? sha(canonical(round)) : null;
    const cached = activeSnapshots.get(cacheKey);
    if (cached?.inputDigest === inputDigest) {
      results.push({ ...cached.result, created: false, unchanged: true });
      continue;
    }
    const sample = buildCollectedSample(round), manifest = manifestFor(sample);
    const scope = `${sample.room.roomId}-round-${sample.room.roundNumber}`;
    const parent = active ? inside(join(output, '.watch', scope)) : output;
    const target = inside(join(parent, active ? `snapshot-${manifest.contentSha256.slice(0, 20)}` : `${scope}-${manifest.contentSha256.slice(0, 20)}`));
    await noLinks(target);
    let created = false;
    try { await noLinks(join(target, 'manifest.json')); await readFile(join(target, 'manifest.json')); await verifyCollectedSample(target); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!await readOptional(join(target, 'manifest.json'))) {
      await mkdir(parent, { recursive: true });
      const temporary = inside(join(parent, `.archive-${randomUUID()}.tmp`));
      await mkdir(temporary);
      try {
        for (let i = 0; i < sample.sources.length; i++) await writeFile(join(temporary, manifest.sources[i].file), bytes(sample.sources[i]), { flag: 'wx' });
        await writeFile(join(temporary, 'manifest.json'), bytes({ ...manifest, archivedAt: new Date().toISOString(),
          ...(active ? { watchOwner: 'archive-collected-games.v1', watchScope: scope } : {}) }), { flag: 'wx' });
        await rename(temporary, target); created = true;
      } catch (error) { await noLinks(temporary); await rm(inside(temporary), { recursive: true, force: true }); throw error; }
    }
    if (active) await publishActive(parent, scope, target, manifest);
    const result = { directory: target, created, ...(active ? { active: true, frozen: manifest.coverage.complete } : {}), coverage: manifest.coverage };
    results.push(result);
    if (active) activeSnapshots.set(cacheKey, { inputDigest, result });
  }
  return results;
}

export async function verifyCollectedSample(directory) {
  const root = inside(directory); await noLinks(root);
  await noLinks(join(root, 'manifest.json'));
  const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.format !== 'collected-client-semantic-v1' || manifest.rawIncluded !== false
      || manifest.anonymized !== true || !Array.isArray(manifest.sources)) fail('invalid_sample_manifest');
  const sources = [], files = new Set();
  for (const entry of manifest.sources) {
    if (!/^source-[a-f0-9]{20}\.json$/.test(entry.file) || files.has(entry.file)) fail('invalid_sample_source_path');
    files.add(entry.file); const file = join(root, entry.file); await noLinks(file);
    const data = await readFile(file);
    if (data.length !== entry.bytes || sha(data) !== entry.sha256) fail('sample_source_hash_mismatch');
    const source = JSON.parse(data);
    if (!Array.isArray(source.journal) || source.journal.some(f => !validFact(f))) fail('invalid_sample_journal');
    const actual = replayCollectedSource(source).result;
    if (canonical(actual) !== canonical(source.replay) || canonical(actual) !== canonical(entry.replay)) fail('sample_replay_mismatch');
    sources.push(source);
  }
  const sample = { ...manifest, sources, coverage: coverageFor(sources) }, actual = manifestFor(sample);
  if (actual.contentSha256 !== manifest.contentSha256) fail('sample_manifest_hash_mismatch');
  return { verified: true, directory: root, contentSha256: manifest.contentSha256,
    coverage: actual.coverage, facts: sources.reduce((n, s) => n + s.journal.length, 0),
    sources: actual.sources.map(s => ({ playerId: s.playerId, ...s.replay })) };
}

export async function main(args = process.argv.slice(2)) {
  const options = {}; let watch = false, verify;
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--watch') { watch = true; continue; }
    const names = { '--database': 'database', '--output': 'outputDirectory', '--room': 'roomId', '--round': 'roundNumber' };
    if (key === '--verify') { verify = args[++i]; if (!verify) fail('missing_verify_directory'); continue; }
    if (!names[key] || args[i + 1] === undefined) fail('invalid_archive_argument');
    options[names[key]] = key === '--round' ? Number(args[++i]) : args[++i];
  }
  if (options.roundNumber !== undefined && (!Number.isSafeInteger(options.roundNumber) || options.roundNumber < 1)) fail('invalid_round');
  if (verify) { if (watch) fail('verify_cannot_watch'); console.log(JSON.stringify(await verifyCollectedSample(verify))); return; }
  let stopped = false;
  const stop = () => { stopped = true; };
  if (watch) { process.once('SIGINT', stop); process.once('SIGTERM', stop); }
  try {
    do {
      try { const results = await archiveCollectedGames({ ...options, active: watch }); for (const result of results) if (result.created || !watch) console.log(JSON.stringify(result)); }
      catch (error) { if (!watch) throw error; console.error(JSON.stringify({ error: 'semantic_archive_poll_failed' })); }
      if (watch && !stopped) await delay(15_000);
    } while (watch && !stopped);
  } finally { process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { console.error('semantic_archive_failed'); process.exitCode = 1; });
