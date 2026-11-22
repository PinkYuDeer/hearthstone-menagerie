import { createHash } from 'node:crypto';
import { animalKeyOf, deriveScores, productionRuleSet } from '#server/engine/rules/index.mjs';
import { settlementWriteback } from '#server/engine/room/projection.mjs';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';
import { RULES_VERSION } from '#server/engine/rules/shared/rule-constants.mjs';
// The current engine rederives games of its own rules and of 1013, whose rules it continues (1107 changed goshawk, dog,
// rabbit and cat; such games may differ by those rulings). Older versions are kept, never rederived.
const REDERIVED_VERSIONS = new Set(['1013', RULES_VERSION]);
import { cloneObservationRoom } from '#server/engine/room/clone-observation-room.mjs';
import { recordedObligations } from '#server/engine/rules/kernel/recorded-obligations.mjs';
import { archivedResultShapeIssues, compareArchivedResults } from '#scripts/dev/rules/archive-comparison.mjs';

const clone = value => structuredClone(value);
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const REQUIRED = { rankings: ['rankings'], picks: ['records', 'draft', 'picks'], skills: ['records', 'declarations', 'uses'],
  diceRolls: ['records', 'declarations', 'diceRolls'],
  combatEvents: ['records', 'facts', 'combatEvents'], battleReports: ['records', 'facts', 'battleClaims'],
  damageReports: ['records', 'facts', 'damageClaims'],
  eliminationRounds: ['records', 'facts', 'eliminationRounds'], god: ['god'], results: ['results'] };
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
  if (!Array.isArray(sourceRoom.roster.players) || !Array.isArray(sourceRoom.roster?.formerPlayers ?? [])) invalid(['players/formerPlayers']);
  const candidates = [...sourceRoom.roster.players, ...(sourceRoom.roster?.formerPlayers ?? [])];
  if (candidates.some(player => !identity(player?.id)) || new Set(candidates.map(player => player.id)).size !== candidates.length)
    invalid(['players.id']);
  const players = game.rankings.map(playerId => candidates.find(player => player.id === playerId));
  if (players.some(player => !player)) throw new ArchivedInputError('missing-archived-player', game.rankings.filter((_, position) => !players[position]));
  const placements = game.records?.facts?.physicalPlacements;
  if (Object.hasOwn(game.records?.facts ?? {}, 'physicalPlacements') && (!Array.isArray(placements) || placements.length !== SEATS
    || placements.some(id => id !== null && !game.rankings.includes(id))
    || new Set(placements.filter(id => id !== null)).size !== placements.filter(id => id !== null).length))
    invalid(['physicalRankings']);
  return players;
}

function archivedScope(room, game) {
  const scope = game.records?.observations?.scope;
  const entries = [['records.observations', scope]];
  const inputs = game.observationInputs;
  if (inputs != null) entries.push(['observationInputs', inputs.scope]);
  if (inputs?.snapshot != null) entries.push(['observationInputs.snapshot', inputs.snapshot]);
  for (const [index, admitted] of (inputs?.admittedSnapshotAdmissions ?? []).entries())
    entries.push([`observationInputs.admittedSnapshotAdmissions[${index}].snapshot`, admitted.snapshot]);
  for (const [key, record] of Object.entries(game.records?.receipts?.obligations ?? {})) {
    const defined = record?.history?.at(-1);
    if (defined?.kind === 'defined') entries.push([`obligationRecords.${key}.history.scope`, defined.scope]);
  }
  for (const [field, saved] of entries) {
    if (!object(saved) || !SCOPE_FIELDS.every(name => Object.hasOwn(saved, name))) missing([`${field}.scope`]);
    if (!validScope(saved, SCOPE_FIELDS)) invalid([`${field}.scope`]);
  }
  const attempt = game.records?.observations?.attempt;
  if (Object.hasOwn(attempt ?? {}, 'id') && !nullableId(attempt.id)) invalid(['records.observations.attempt.id']);
  if (scope.roomId !== room.id || scope.roomRound !== game.number
    || entries.some(([, candidate]) => SCOPE_FIELDS.some(name => candidate[name] !== scope[name]))
    || Object.hasOwn(attempt ?? {}, 'id') && attempt.id !== scope.attemptId)
    conflict(entries.map(([field]) => `${field}.scope`).concat('records.observations.attempt.id'));
  const expected = { roomId: room.id, roomRound: game.number, attemptId: scope.attemptId };
  const factEntries = game.records.facts.entries;
  if (factEntries != null && !Array.isArray(factEntries)) invalid(['ruleFacts']);
  for (const [index, row] of (factEntries ?? []).entries()) {
    if (!object(row?.scope) || !MANUAL_SCOPE_FIELDS.every(name => Object.hasOwn(row.scope, name))) missing([`ruleFacts[${index}].scope`]);
    if (!validScope(row.scope, MANUAL_SCOPE_FIELDS)) invalid([`ruleFacts[${index}].scope`]);
    if (MANUAL_SCOPE_FIELDS.some(name => row.scope[name] !== expected[name])) conflict([`ruleFacts[${index}].scope`]);
  }
}

function archivedExecutionContext(room, game) {
  const referees = game.records?.decisions?.referees;
  if (referees != null && (!Array.isArray(referees) || referees.some(row => !identity(row?.id))
    || new Set(referees.map(row => row.id)).size !== referees.length)) invalid(['referees']);
  room.roster.judges = (referees ?? []).map(({ id }) => ({ id }));
  const scope = game.records.observations.scope;
  try { room.current.obligations = recordedObligations(game.records?.receipts?.obligations, scope); }
  catch (_error) { invalid(['obligationRecords']); }
  const active = Object.values(room.current.obligations).filter(row => row.state !== 'withdrawn');
  const executions = active.filter(row => row.kind === 'confirmExecution');
  if (executions.some(row => typeof row.content.mechanical !== 'boolean')) missing(['obligationRecords.content.mechanical']);
  const modes = new Set(executions.map(row => row.content.mechanical));
  if (modes.size > 1) conflict(['obligationRecords.content.mechanical']);
  // The archive did not save the root mode flags. Its verified execution
  // definitions retain the policy actually in force; never read live flags.
  const receipts = active.flatMap(row => row.receipts).filter(row => row.actorRole === 'judge');
  if (receipts.length && !referees?.length) missing(['referees']);
  if (receipts.some(row => !room.roster.judges.some(judge => judge.id === row.actorId)))
    conflict(['referees', 'obligationRecords.receipts.actorId']);
  return Object.freeze(modes.size ? { mechanical: modes.has(true) } : {});
}

function archivedDraft(game, players) {
  const draft = game.records.draft;
  if (!object(draft) || !object(draft.picks)) invalid(['archived-records']);
  const absentPicks = players.filter(player => draft.picks[player.id] == null).map(player => `picks.${player.id}`);
  if (absentPicks.length) missing(absentPicks);
  try { players.forEach(player => animalKeyOf(draft.picks[player.id])); }
  catch (_error) { invalid(['picks']); }
  if (!Object.hasOwn(draft, 'godAnimalKey')) missing(['god.borrowedAnimalKey']);
  if (draft.godAnimalKey != null) {
    try { animalKeyOf(draft.godAnimalKey); } catch (_error) { invalid(['god.borrowedAnimalKey']); }
  }
  // Absent optional historical inputs stay absent; do not manufacture evidence.
  for (const [field, label] of [['bans', 'bans'], ['banConfirmations', 'banConfirmed'],
    ['pickConfirmations', 'pickReady'], ['drawConfirmations', 'animalDrawConfirmed'], ['abilitySelections', 'abilitySelections']]) {
    if (Object.hasOwn(draft, field) && !object(draft[field])) invalid([label]);
  }
  if (Object.hasOwn(draft, 'refreshes') && !Array.isArray(draft.refreshes)) invalid(['animalRefreshes']);
  for (const [field, label] of [['drawStartedAt', 'drawStartedAt'], ['godChosenAt', 'god.chosenAt']]) {
    if (Object.hasOwn(draft, field) && draft[field] !== null && !identity(draft[field])) invalid([label]);
  }
}

function archivedGod(game) {
  const saved = game.godResult;
  if (saved?.playerId != null && !identity(saved.playerId)) invalid(['godResult.playerId']);
  if (game.records.draft.godAnimalKey != null && !identity(saved?.playerId)) missing(['godResult.playerId']);
  if (saved?.playerId == null) return null;
  const automatic = saved.automatic === true || game.god?.automatic === true ? true
    : Object.hasOwn(saved, 'automatic') ? saved.automatic : game.god?.automatic;
  return { id: saved.playerId, name: saved.judgeName ?? game.god?.judgeName ?? null,
    ...(automatic === undefined ? {} : { automatic }) };
}

/** Read only fields saved with this game; never borrow the live current or companion. */
export function reconstructArchivedGame(sourceRoom, index) {
  const game = sourceRoom.games?.[index];
  if (!game || !REDERIVED_VERSIONS.has(game.records?.draft?.rulesVersion)) throw new ArchivedInputError('unsupported-version', ['rulesVersion']);
  const absent = Object.entries(REQUIRED).filter(([, path]) => {
    let value = game;
    for (const field of path) {
      if (!object(value) || !Object.hasOwn(value, field)) return true;
      value = value[field];
    }
    return false;
  }).map(([label]) => label);
  if (!Number.isSafeInteger(game.number) || game.number < 1) absent.push('number');
  const baseScores = sourceRoom.meta?.baseScores;
  if (!Array.isArray(sourceRoom.roster.players) || !Array.isArray(baseScores)) absent.push('players/baseScores');
  if (absent.length) missing(absent);
  const shapeIssues = archivedResultShapeIssues(game.results);
  if (shapeIssues.length) throw new ArchivedInputError('invalid-archived-input', shapeIssues.map(issue => issue.field), shapeIssues);
  const players = archivedPlayers(sourceRoom, game);
  if (baseScores.length !== SEATS || baseScores.some(value => typeof value !== 'number' || !Number.isFinite(value))) invalid(['baseScores']);
  if (!object(game.records?.facts?.eliminationRounds) || !object(game.god)
    || !Array.isArray(game.records?.declarations?.uses) || !Array.isArray(game.records?.declarations?.diceRolls)
    || ['combatEvents', 'battleClaims', 'damageClaims'].some(field => !Array.isArray(game.records.facts[field]))) invalid(['archived-records']);
  archivedDraft(game, players);
  if (game.records?.receipts?.obligations != null && !object(game.records?.receipts?.obligations)) invalid(['obligationRecords']);
  const current = cloneObservationRoom(game);
  for (const field of ['results', 'number', 'confirmedAt', 'godResult', 'rankings', 'skillResults', 'skillTrace', 'settings', 'obligations', 'observationInputs']) delete current[field];
  // rankings/results are saved rule projections, not physical placement evidence.
  // Archives without a saved F board need F.entries or authenticated O measurements.
  const decisions = current.records.decisions ??= {};
  decisions.scoreAdjustments = {};
  // The saved result row is the archive's explicit storage contract for this
  // independent human input only; never infer it from score totals or ranks.
  for (const result of game.results) {
    if (!Object.hasOwn(result, 'adjustment')) missing(['results.adjustment']);
    if (typeof result.adjustment !== 'number' || !Number.isFinite(result.adjustment)) invalid(['results.adjustment']);
    Object.defineProperty(decisions.scoreAdjustments, result.playerId, { value: result.adjustment,
      enumerable: true, configurable: true, writable: true });
  }
  // The archive does not save notes separately; notes affect explanation text only (D1).
  decisions.scoreNotes = {};
  const room = { id: sourceRoom.id,
    meta: { ...clone(sourceRoom.meta ?? {}), settings: clone(game.settings ?? {}), gameNumber: game.number, phase: 'settlement' },
    roster: { players: clone(players), god: archivedGod(game) },
    games: sourceRoom.games.slice(0, index).map(cloneObservationRoom), current };
  if (Object.hasOwn(game, 'observationInputs')) Object.defineProperty(room, 'observationInputs',
    { value: game.observationInputs, enumerable: false });
  archivedScope(room, game);
  const options = archivedExecutionContext(room, game);
  return Object.freeze({ room, options });
}

function derivationIssue(input, derivation) {
  const { settlement, terminal, needs = [], diagnostics = [] } = derivation;
  const results = settlement?.results;
  const details = { settlementState: settlement?.state ?? null, terminal, needs, diagnostics };
  if (terminal?.state === 'conflict' || needs.some(row => row.state === 'conflict')) return { category: 'conflicting-archived-evidence', ...details };
  if (diagnostics.length || !settlement || !['ready', 'blocked'].includes(settlement.state)) return { category: 'blocked-archived-derivation', ...details };
  if (needs.length || terminal?.state !== 'known') return { category: 'missing-archived-evidence', ...details };
  if (settlement.state !== 'ready') return { category: 'blocked-archived-derivation', ...details };
  const ids = input.roster.players.map(player => player.id);
  if (!Array.isArray(results) || !fullIds(results.map(row => row?.playerId)) || !fullRanks(results)
    || results.some(row => !ids.includes(row.playerId))) return { category: 'invalid-derived-results', ...details };
  return null;
}

/** An unequal or incomplete archive is diagnostic data, never a golden fixture. */
export function inspectArchivedGame(sourceRoom, index, { metadata = {} } = {}) {
  const game = sourceRoom.games?.[index], identity = { roomId: sourceRoom.id, matchRound: game?.number ?? null };
  if (!REDERIVED_VERSIONS.has(game?.records?.draft?.rulesVersion))
    return { ...identity, status: 'unsupported', category: 'unsupported-version', rulesVersion: game?.records?.draft?.rulesVersion ?? null };
  let input, options;
  try { ({ room: input, options } = reconstructArchivedGame(sourceRoom, index)); }
  catch (error) { return { ...identity, status: 'excluded', category: error.category ?? 'reconstruction-error', fields: error.fields ?? [],
    ...(error.issues?.length ? { issues: error.issues } : {}), message: error.message }; }
  let output;
  try {
    const derivation = deriveScores(productionRuleSet(), input, options), issue = derivationIssue(input, derivation);
    if (issue) return { ...identity, status: 'excluded', ...issue };
    const written = settlementWriteback(input, derivation);
    output = { ...written, results: written.skillResults };
  } catch (error) { return { ...identity, status: 'excluded', category: 'recalculation-error', message: error.message, errorName: error.name }; }
  const differences = compareArchivedResults(game.results, output.results);
  if (differences.length) return { ...identity, status: 'excluded', category: 'archived-result-mismatch', differences };
  return { ...identity, status: 'matched', record: {
    format: 'zoo-rules-golden-v1', kind: 'calcSettlement', input,
    metadata: { ...metadata, source: 'archive', ...identity,
      reconstruction: { companion: input.observationInputs?.scope ? 'archived-scope-and-execution-policy' : 'not-archived-not-read', adjustments: 'saved-results', notes: 'D1-excluded',
        ...(Object.hasOwn(options, 'mechanical') ? { mechanical: options.mechanical } : {}) } },
    output, inputDigest: digest({ kind: 'calcSettlement', input }),
  } };
}
