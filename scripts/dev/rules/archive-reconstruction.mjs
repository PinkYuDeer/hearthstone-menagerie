import { calcSettlement } from '#server/engine/skills.mjs';
import { compareArchivedResults } from '#scripts/dev/rules/archive-comparison.mjs';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';

const clone = value => structuredClone(value);
const REQUIRED = ['rankings', 'picks', 'skills', 'combatEvents', 'battleReports', 'damageReports', 'eliminationRounds', 'god', 'results'];
const LEDGERS = ['ingestCombatLedger', 'ingestLionLedger', 'ingestHawkLedger', 'ingestSettlementLedger'];
const SCOPE_FIELDS = ['roomId', 'roomRound', 'attemptId', 'gameUuid'];

class ArchivedInputError extends Error {
  constructor(category, fields) { super(category); this.category = category; this.fields = fields; }
}

/** Read only fields saved with this game; never borrow the live current or companion. */
export function reconstructArchivedGame(sourceRoom, index) {
  const game = sourceRoom.rounds?.[index];
  if (!game || game.rulesVersion !== '1013' || sourceRoom.workflowVersion !== 2)
    throw new ArchivedInputError('unsupported-version', ['rulesVersion', 'workflowVersion']);
  const missing = REQUIRED.filter(field => !Object.hasOwn(game, field));
  if (!Number.isSafeInteger(game.number) || game.number < 1) missing.push('number');
  if (!Array.isArray(sourceRoom.players) || !Array.isArray(sourceRoom.baseScores)) missing.push('players/baseScores');
  if (missing.length) throw new ArchivedInputError('missing-archived-input', missing);
  if (!Array.isArray(game.results) || !Array.isArray(game.rankings))
    throw new ArchivedInputError('invalid-archived-input', ['results/rankings']);
  const candidates = [...sourceRoom.players, ...(sourceRoom.formerPlayers ?? [])];
  const players = game.rankings.map(playerId => candidates.find(player => player.id === playerId));
  if (players.some(player => !player)) throw new ArchivedInputError('missing-archived-player', game.rankings.filter((_, position) => !players[position]));
  const current = clone(game);
  for (const field of ['results', 'number', 'confirmedAt', 'godResult']) delete current[field];
  current.adjustments = {};
  for (const result of game.results) {
    if (!Object.hasOwn(result, 'adjustment')) throw new ArchivedInputError('missing-archived-input', ['results.adjustment']);
    current.adjustments[result.playerId] = clone(result.adjustment);
  }
  // The archive does not save notes separately; notes affect explanation text only (D1).
  current.notes = {};
  const room = { id: sourceRoom.id, workflowVersion: sourceRoom.workflowVersion, phase: 'settlement',
    roundNumber: game.number, baseScores: clone(sourceRoom.baseScores), players: clone(players),
    settings: clone(sourceRoom.settings ?? {}), god: clone(sourceRoom.god ?? null),
    rounds: clone(sourceRoom.rounds.slice(0, index)), current };
  const scopes = LEDGERS.map(field => game[field]?.scope).filter(Boolean);
  if (scopes.length) {
    const scope = scopes[0];
    const inconsistent = scopes.some(candidate => SCOPE_FIELDS.some(field => candidate[field] !== scope[field]));
    if (inconsistent || scope.roomId !== room.id || scope.roomRound !== game.number)
      throw new ArchivedInputError('conflicting-archived-scope', LEDGERS.filter(field => game[field]?.scope));
    if (!SCOPE_FIELDS.every(field => Object.hasOwn(scope, field)))
      throw new ArchivedInputError('missing-archived-input', ['ledger.scope']);
    // These identifiers are persisted in the accepted ledgers themselves. No latest snapshot is read.
    current.companionAttemptId = scope.attemptId;
    room.formalCompanion = { version: 2, roomRound: scope.roomRound, gameUuid: scope.gameUuid };
  }
  return room;
}

/** An unequal or incomplete archive is diagnostic data, never a golden fixture. */
export function inspectArchivedGame(sourceRoom, index, { calculate = calcSettlement, metadata = {} } = {}) {
  const game = sourceRoom.rounds?.[index], identity = { roomId: sourceRoom.id, matchRound: game?.number ?? null };
  if (sourceRoom.workflowVersion !== 2 || game?.rulesVersion !== '1013')
    return { ...identity, status: 'unsupported', category: 'unsupported-version', rulesVersion: game?.rulesVersion ?? null, workflowVersion: sourceRoom.workflowVersion ?? null };
  let input;
  try { input = reconstructArchivedGame(sourceRoom, index); }
  catch (error) { return { ...identity, status: 'excluded', category: error.category ?? 'reconstruction-error', fields: error.fields ?? [], message: error.message }; }
  let output;
  try { output = calculate(clone(input)); }
  catch (error) { return { ...identity, status: 'excluded', category: 'recalculation-error', message: error.message, errorName: error.name }; }
  const differences = compareArchivedResults(game.results, output?.results);
  if (differences.length) return { ...identity, status: 'excluded', category: 'archived-result-mismatch', differences };
  return { ...identity, status: 'matched', record: {
    format: 'zoo-rules-golden-v1', kind: 'calcSettlement', input,
    metadata: { ...metadata, source: 'archive', ...identity,
      reconstruction: { companion: input.formalCompanion ? 'archived-ledger-scope-only' : 'not-archived-not-read', adjustments: 'saved-results', notes: 'D1-excluded' } },
    output, inputDigest: digest({ kind: 'calcSettlement', input }),
  } };
}
