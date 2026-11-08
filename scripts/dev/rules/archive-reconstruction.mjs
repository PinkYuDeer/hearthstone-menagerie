import { createHash } from 'node:crypto';
import { animalKeyFor, deriveScores, RULE_SET, settlementWriteback } from '#server/engine/rules/index.mjs';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';
import { archivedResultShapeIssues, compareArchivedResults } from '#scripts/dev/rules/archive-comparison.mjs';

const clone = value => structuredClone(value);
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const REQUIRED = ['rankings', 'picks', 'skills', 'combatEvents', 'battleReports', 'damageReports', 'eliminationRounds', 'god', 'results'];
const SCOPED = ['ingestFactPool', 'ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestSettlementLedger'];
const SCOPE_FIELDS = ['roomId', 'roomRound', 'attemptId', 'gameUuid'];
const MANUAL_SCOPE_FIELDS = ['roomId', 'roomRound', 'attemptId'];
const SEATS = 8;
const identity = value => typeof value === 'string' && value.length > 0 || typeof value === 'number' && Number.isFinite(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fullIds = values => Array.isArray(values) && values.length === SEATS && values.every(identity) && new Set(values).size === SEATS;
const fullRanks = rows => rows.every(row => Number.isSafeInteger(row.rank) && row.rank >= 1 && row.rank <= SEATS)
  && new Set(rows.map(row => row.rank)).size === SEATS;

class ArchivedInputError extends Error {
  constructor(category, fields, issues = []) { super(category); this.category = category; this.fields = fields; this.issues = issues; }
}
const invalid = fields => { throw new ArchivedInputError('invalid-archived-input', fields); };
const missing = fields => { throw new ArchivedInputError('missing-archived-input', fields); };
const conflict = fields => { throw new ArchivedInputError('conflicting-archived-scope', fields); };
const nullableId = value => value === null || identity(value);
function validScope(scope, fields) {
  return identity(scope.roomId) && Number.isSafeInteger(scope.roomRound) && scope.roomRound > 0
    && nullableId(scope.attemptId) && (!fields.includes('gameUuid') || nullableId(scope.gameUuid));
}

function archivedPlayers(sourceRoom, game) {
  if (!fullIds(game.rankings) || !Array.isArray(game.results) || !fullIds(game.results.map(row => row?.playerId))
    || !fullRanks(game.results) || game.results.some(row => !game.rankings.includes(row.playerId))) invalid(['rankings/results']);
  if (!Array.isArray(sourceRoom.players) || !Array.isArray(sourceRoom.formerPlayers ?? [])) invalid(['players/formerPlayers']);
  const candidates = [...sourceRoom.players, ...(sourceRoom.formerPlayers ?? [])];
  if (candidates.some(player => !identity(player?.id)) || new Set(candidates.map(player => player.id)).size !== candidates.length)
    invalid(['players.id']);
  const players = game.rankings.map(playerId => candidates.find(player => player.id === playerId));
  if (players.some(player => !player)) throw new ArchivedInputError('missing-archived-player', game.rankings.filter((_, position) => !players[position]));
  if (Object.hasOwn(game, 'physicalRankings') && (!Array.isArray(game.physicalRankings) || game.physicalRankings.length !== SEATS
    || game.physicalRankings.some(id => id !== null && !game.rankings.includes(id))
    || new Set(game.physicalRankings.filter(id => id !== null)).size !== game.physicalRankings.filter(id => id !== null).length))
    invalid(['physicalRankings']);
  return players;
}

function archivedScope(room, game) {
  const entries = SCOPED.filter(field => game[field] != null).map(field => [field, game[field].scope]);
  for (const [field, scope] of entries) {
    if (!object(scope) || !SCOPE_FIELDS.every(name => Object.hasOwn(scope, name))) missing([`${field}.scope`]);
    if (!validScope(scope, SCOPE_FIELDS)) invalid([`${field}.scope`]);
  }
  if (Object.hasOwn(game, 'companionAttemptId') && !nullableId(game.companionAttemptId)) invalid(['companionAttemptId']);
  if (entries.length) {
    const scope = entries[0][1];
    if (scope.roomId !== room.id || scope.roomRound !== game.number
      || entries.some(([, candidate]) => SCOPE_FIELDS.some(name => candidate[name] !== scope[name]))
      || Object.hasOwn(game, 'companionAttemptId') && game.companionAttemptId !== scope.attemptId)
      conflict(entries.map(([field]) => `${field}.scope`).concat('companionAttemptId'));
    // All identifiers come from this game's saved scope; never the live companion.
    room.current.companionAttemptId = scope.attemptId;
    room.formalCompanion = { version: 2, roomRound: scope.roomRound, gameUuid: scope.gameUuid };
  }
  const expected = { roomId: room.id, roomRound: game.number, attemptId: room.current.companionAttemptId ?? null };
  if (game.ruleFacts != null && !Array.isArray(game.ruleFacts)) invalid(['ruleFacts']);
  for (const [index, row] of (game.ruleFacts ?? []).entries()) {
    if (!object(row?.scope) || !MANUAL_SCOPE_FIELDS.every(name => Object.hasOwn(row.scope, name))) missing([`ruleFacts[${index}].scope`]);
    if (!validScope(row.scope, MANUAL_SCOPE_FIELDS)) invalid([`ruleFacts[${index}].scope`]);
    if (MANUAL_SCOPE_FIELDS.some(name => row.scope[name] !== expected[name])) conflict([`ruleFacts[${index}].scope`]);
  }
}

function archivedGod(game) {
  const saved = game.godResult;
  if (saved?.playerId != null && !identity(saved.playerId)) invalid(['godResult.playerId']);
  if (game.god?.borrowedRoleId != null && !identity(saved?.playerId)) missing(['godResult.playerId']);
  return saved?.playerId == null ? null : { id: saved.playerId, name: saved.judgeName ?? game.god?.judgeName ?? null,
    automatic: saved.automatic === true || game.god?.automatic === true };
}

/** Read only fields saved with this game; never borrow the live current or companion. */
export function reconstructArchivedGame(sourceRoom, index) {
  const game = sourceRoom.rounds?.[index];
  if (!game || game.rulesVersion !== '1013' || sourceRoom.workflowVersion !== 2)
    throw new ArchivedInputError('unsupported-version', ['rulesVersion', 'workflowVersion']);
  const absent = REQUIRED.filter(field => !Object.hasOwn(game, field));
  if (!Number.isSafeInteger(game.number) || game.number < 1) absent.push('number');
  if (!Array.isArray(sourceRoom.players) || !Array.isArray(sourceRoom.baseScores)) absent.push('players/baseScores');
  if (absent.length) missing(absent);
  const shapeIssues = archivedResultShapeIssues(game.results);
  if (shapeIssues.length) throw new ArchivedInputError('invalid-archived-input', shapeIssues.map(issue => issue.field), shapeIssues);
  const players = archivedPlayers(sourceRoom, game);
  if (sourceRoom.baseScores.length !== SEATS || sourceRoom.baseScores.some(value => typeof value !== 'number' || !Number.isFinite(value))) invalid(['baseScores']);
  if (!object(game.picks) || !object(game.eliminationRounds) || !object(game.god)
    || ['skills', 'combatEvents', 'battleReports', 'damageReports'].some(field => !Array.isArray(game[field]))) invalid(['archived-records']);
  const absentPicks = players.filter(player => game.picks[player.id] == null).map(player => `picks.${player.id}`);
  if (absentPicks.length) missing(absentPicks);
  try { players.forEach(player => animalKeyFor(game.picks[player.id], game.rulesVersion)); }
  catch (_error) { invalid(['picks']); }
  const current = clone(game);
  for (const field of ['results', 'number', 'confirmedAt', 'godResult', 'rankings', 'skillResults', 'skillTrace', 'settings']) delete current[field];
  // rankings/results are saved rule projections, not physical placement evidence.
  // Archives without a physical board need saved ruleFacts, the fact pool or ledgers.
  current.physicalRankings = clone(game.physicalRankings ?? []);
  current.adjustments = {};
  // The saved result row is the archive's explicit storage contract for this
  // independent human input only; never infer it from score totals or ranks.
  for (const result of game.results) {
    if (!Object.hasOwn(result, 'adjustment')) missing(['results.adjustment']);
    if (typeof result.adjustment !== 'number' || !Number.isFinite(result.adjustment)) invalid(['results.adjustment']);
    current.adjustments[result.playerId] = result.adjustment;
  }
  // The archive does not save notes separately; notes affect explanation text only (D1).
  current.notes = {};
  const room = { id: sourceRoom.id, workflowVersion: sourceRoom.workflowVersion, phase: 'settlement',
    roundNumber: game.number, baseScores: clone(sourceRoom.baseScores), players: clone(players),
    settings: clone(game.settings ?? {}), god: archivedGod(game), rounds: clone(sourceRoom.rounds.slice(0, index)), current };
  archivedScope(room, game);
  return room;
}

function derivationIssue(input, derivation) {
  const { settlement, terminal, needs = [], diagnostics = [] } = derivation;
  const results = settlement?.results;
  const details = { settlementState: settlement?.state ?? null, terminal, needs, diagnostics };
  if (terminal?.state === 'conflict' || needs.some(row => row.state === 'conflict')) return { category: 'conflicting-archived-evidence', ...details };
  if (diagnostics.length || !settlement || !['ready', 'blocked'].includes(settlement.state)) return { category: 'blocked-archived-derivation', ...details };
  if (needs.length || terminal?.state !== 'known') return { category: 'missing-archived-evidence', ...details };
  if (settlement.state !== 'ready') return { category: 'blocked-archived-derivation', ...details };
  const ids = input.players.map(player => player.id);
  if (!Array.isArray(results) || !fullIds(results.map(row => row?.playerId)) || !fullRanks(results)
    || results.some(row => !ids.includes(row.playerId))) return { category: 'invalid-derived-results', ...details };
  return null;
}

/** An unequal or incomplete archive is diagnostic data, never a golden fixture. */
export function inspectArchivedGame(sourceRoom, index, { metadata = {} } = {}) {
  const game = sourceRoom.rounds?.[index], identity = { roomId: sourceRoom.id, matchRound: game?.number ?? null };
  if (sourceRoom.workflowVersion !== 2 || game?.rulesVersion !== '1013')
    return { ...identity, status: 'unsupported', category: 'unsupported-version', rulesVersion: game?.rulesVersion ?? null, workflowVersion: sourceRoom.workflowVersion ?? null };
  let input;
  try { input = reconstructArchivedGame(sourceRoom, index); }
  catch (error) { return { ...identity, status: 'excluded', category: error.category ?? 'reconstruction-error', fields: error.fields ?? [],
    ...(error.issues?.length ? { issues: error.issues } : {}), message: error.message }; }
  let output;
  try {
    const derivation = deriveScores(RULE_SET, input), issue = derivationIssue(input, derivation);
    if (issue) return { ...identity, status: 'excluded', ...issue };
    const written = settlementWriteback(input, derivation);
    output = { ...written, results: written.skillResults };
  } catch (error) { return { ...identity, status: 'excluded', category: 'recalculation-error', message: error.message, errorName: error.name }; }
  const differences = compareArchivedResults(game.results, output.results);
  if (differences.length) return { ...identity, status: 'excluded', category: 'archived-result-mismatch', differences };
  return { ...identity, status: 'matched', record: {
    format: 'zoo-rules-golden-v1', kind: 'calcSettlement', input,
    metadata: { ...metadata, source: 'archive', ...identity,
      reconstruction: { companion: input.formalCompanion ? 'archived-ledger-scope-only' : 'not-archived-not-read', adjustments: 'saved-results', notes: 'D1-excluded' } },
    output, inputDigest: digest({ kind: 'calcSettlement', input }),
  } };
}
