import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { convertDraftSection } from './draft.mjs';
import { convertDeclarationsSection } from './declarations.mjs';
import { convertFactsSection } from './facts.mjs';
import { convertDecisionsSection } from './decisions.mjs';
import { convertReceiptsSection } from './receipts.mjs';
import { convertObservationsSection } from './observations.mjs';
import { convertFactInputsSection } from './fact-inputs.mjs';
import { resolveObservationInputs } from '#server/engine/room/records/observation-resolution.mjs';
import { gameStatistics } from '#server/engine/room/records/game-statistics.mjs';

const steps = { draft: convertDraftSection, declarations: convertDeclarationsSection, facts: convertFactsSection,
  decisions: convertDecisionsSection, receipts: convertReceiptsSection, observations: convertObservationsSection,
  factInputs: convertFactInputsSection };
const own = (value, key) => value != null && Object.hasOwn(value, key);
const plain = value => value != null && typeof value === 'object' && !Array.isArray(value);
const frozenOutputs = ['results', 'godResult', 'rankings', 'skillTrace'];
const scoreFields = ['playerId', 'rank', 'baseScore', 'skillScore', 'adjustment', 'penaltyScore', 'finalScore', 'trace'];

// Duplicate current scores may use seat order, omit the alias and format the note differently.
function coreScoreRows(rows) {
  const result = new Map();
  for (const row of rows) {
    if (!plain(row) || !own(row, 'playerId') || result.has(row.playerId)) return null;
    result.set(row.playerId, Object.fromEntries(scoreFields.filter(field => own(row, field)).map(field => [field, row[field]])));
  }
  return result;
}

function sameScoreRows(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return isDeepStrictEqual(left, right);
  const before = coreScoreRows(left), saved = coreScoreRows(right);
  return before !== null && saved !== null && isDeepStrictEqual(before, saved);
}

function verifyFinishedOutputs(room, games, gameNumber, phase, label) {
  if (phase !== 'finished' || room.current == null) return;
  const archive = (games ?? []).filter(round => round?.number === gameNumber && round.confirmedAt);
  for (const field of [...frozenOutputs, 'skillResults']) {
    if (!own(room.current, field)) continue;
    const value = room.current[field];
    if (archive.length === 0 && (value == null || Array.isArray(value) && value.length === 0)) continue;
    assert.ok(archive.length === 1, `${label}: cannot drop current.${field} without one matching confirmed archive`);
    const target = field === 'skillResults' ? 'results' : field, archived = archive[0][target];
    const matches = target === 'results' ? sameScoreRows(value, archived) : isDeepStrictEqual(value, archived);
    assert.ok(matches, `${label}: current.${field} differs from its frozen archive`);
  }
}

/** Convert live and archived sections. Attempt snapshots are deliberately deferred to task 6. */
export function convertRoomRecords(input, { sourceView, label = 'room', convertedBoards = new Map() } = {}) {
  assert.ok(plain(input) && typeof input.id === 'string', `${label}: invalid room`);
  const oldRounds = own(input, 'rounds');
  assert.ok(!oldRounds || !own(input, 'games'), `${label}: both old rounds and new games`);
  const originalGames = oldRounds ? input.rounds : input.games;
  assert.ok(originalGames == null || Array.isArray(originalGames), `${label}: invalid archived rounds`);
  assert.ok(input.betaGameAttempts == null || Array.isArray(input.betaGameAttempts), `${label}: invalid attempt snapshots`);
  const oldGameNumber = own(input, 'roundNumber');
  assert.ok(!oldGameNumber || !own(input.meta, 'gameNumber'), `${label}: both old roundNumber and new gameNumber`);
  const gameNumber = oldGameNumber ? input.roundNumber : input.meta?.gameNumber;
  const oldPhase = own(input, 'phase');
  assert.ok(!oldPhase || !own(input.meta, 'phase'), `${label}: both old and new room phase`);
  const phase = oldPhase ? input.phase : input.meta?.phase;
  verifyFinishedOutputs(input, originalGames, gameNumber, phase, label === 'room' ? `room:${input.id}` : label);
  const room = structuredClone(input), discarded = [], references = [];
  const changes = Object.fromEntries(Object.keys(steps).map(key => [key, 0]));
  let sections = 0;
  const convert = (section, roomRound, formalOwner, sectionLabel, sectionKind) => {
    assert.ok(plain(section), `${sectionLabel}: invalid section`);
    assert.ok(Number.isSafeInteger(roomRound) && roomRound >= 0, `${sectionLabel}: invalid round coordinate`);
    sections++;
    const options = { room, roomRound, formalOwner, sectionKind, label: sectionLabel, discarded, convertedBoards, sourceView };
    for (const [name, step] of Object.entries(steps)) if (step(section, options)) changes[name]++;
    if (own(section.god, 'effectStartRound')) {
      const raw = section.god.effectStartRound;
      const value = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
      assert.ok(Number.isSafeInteger(value) && value >= 1 && value <= 100, `${sectionLabel}: invalid God effectStartRound`);
      if (value !== raw) {
        discarded.push({ label: sectionLabel, path: ['god', 'effectStartRound'], value: raw,
          reason: 'Original legacy digit-string God effect window; saved results and godResult are unchanged' });
        section.god.effectStartRound = value;
      }
    }
    for (const reference of section.records.observations.sources ?? []) {
      assert.ok(sourceView.resolve(reference), `${sectionLabel}: missing original observation`);
      references.push(reference);
    }
    // A game the companion never reached has no scope and no sources; there is nothing to resolve.
    const observations = section.records.observations;
    if (observations.scope !== null || observations.sources.length) {
      const inputs = resolveObservationInputs(room, section, roomRound, sourceView);
      assert.deepEqual(inputs.diagnostics, [], `${sectionLabel}: original observation would not resolve`);
    }
    assert.equal(own(section, 'skills'), false, `${sectionLabel}: old declaration leaves not fully converted`);
  };
  if (room.current != null) convert(room.current, gameNumber, room, `${label}.current`, 'current');
  else assert.equal(own(room, 'formalCompanion'), false, `${label}: formal record has no current round`);
  const games = oldRounds ? room.rounds : room.games;
  for (const [index, game] of (games ?? []).entries()) {
    const original = originalGames[index];
    convert(game, game?.number, game, `${label}.rounds[${index}]`, 'archive');
    for (const key of frozenOutputs) {
      assert.equal(own(game, key), own(original, key), `${label}: ${key} presence changed`);
      assert.ok(isDeepStrictEqual(game[key], original[key]), `${label}: ${key} changed`);
    }
  }
  assert.deepEqual(room.totals, input.totals, `${label}: totals changed`);
  assert.deepEqual(room.betaGameAttempts, input.betaGameAttempts, `${label}: deferred attempts changed`);
  for (const [from, to] of [
    ['plannedRounds', 'plannedGames'], ['baseScores', 'baseScores'], ['title', 'title'],
    ['joinCode', 'joinCode'], ['createdAt', 'createdAt'], ['settings', 'settings'], ['betaTest', 'testRoom'],
    ['betaGameAttempts', 'discardedAttempts'], ['revision', 'revision'], ['roundNumber', 'gameNumber'], ['phase', 'phase'],
    ['closedIncomplete', 'closedIncomplete'],
  ]) if (own(room, from)) {
    assert.ok(!own(room, 'meta') || plain(room.meta), `${label}: meta must be an object`);
    assert.equal(own(room.meta, to), false, `${label}: both old and new ${to}`);
    room.meta = { ...room.meta, [to]: room[from] };
    delete room[from];
    changes.meta = (changes.meta ?? 0) + 1;
  }
  for (const [from, group, to] of [
    ['orderBasis', 'settings', 'orderBasis'], ['liveTest', 'testMode', 'live'],
    ['demo', 'testMode', 'demo'], ['tutorial', 'testMode', 'tutorial'],
  ]) if (own(room, from)) {
    assert.ok(!own(room, 'meta') || plain(room.meta), `${label}: meta must be an object`);
    assert.ok(!own(room.meta, group) || plain(room.meta[group]), `${label}: meta.${group} must be an object`);
    assert.equal(own(room.meta?.[group], to), false, `${label}: both old and new ${to}`);
    room.meta = { ...room.meta, [group]: { ...room.meta?.[group], [to]: room[from] } };
    delete room[from];
    changes.meta = (changes.meta ?? 0) + 1;
  }
  for (const [from, path] of [
    ['players', ['players']], ['judgeName', ['creator', 'name']], ['judgeSessionToken', ['creator', 'sessionToken']], ['hostPlayerName', ['hostName']],
    ['formerPlayers', ['formerPlayers']], ['seatHistory', ['seatHistory']], ['judges', ['judges']],
    ['offlineDepartures', ['offlineDepartures']], ['lastMembershipChange', ['lastMembershipChange']],
  ]) if (own(room, from)) {
    assert.ok(!own(room, 'roster') || plain(room.roster), `${label}: roster must be an object`);
    let target = room.roster ??= {};
    for (const key of path.slice(0, -1)) {
      assert.ok(!own(target, key) || plain(target[key]), `${label}: roster.${key} must be an object`);
      target = target[key] ??= {};
    }
    const key = path.at(-1);
    assert.equal(own(target, key), false, `${label}: both old and new ${from}`);
    target[key] = room[from];
    delete room[from];
    changes.roster = (changes.roster ?? 0) + 1;
  }
  if (own(room, 'god')) {
    assert.ok(!own(room, 'roster') || plain(room.roster), `${label}: roster must be an object`);
    const roster = room.roster ??= {}, god = room.god;
    assert.ok(god === null || plain(god) && Object.keys(god).every(key => ['id', 'name', 'automatic'].includes(key)),
      `${label}: invalid original god identity`);
    if (own(roster, 'god')) {
      assert.ok(plain(roster.god) && plain(god) && Object.keys(god).every(key => !own(roster.god, key)),
        `${label}: both old and new god identity`);
      roster.god = { ...roster.god, ...god };
    } else roster.god = god;
    delete room.god;
    changes.roster = (changes.roster ?? 0) + 1;
  }
  if (oldRounds) {
    room.games = games;
    delete room.rounds;
    changes.games = 1;
  }
  if (own(room, 'lastJudgeChange')) { delete room.lastJudgeChange; changes.deleted = 1; }
  // Statistics pages only read numbers frozen on the game; older archives get them once here,
  // computed by the same settlement function over the game's own resolved observations.
  for (const game of room.games ?? []) if (game?.confirmedAt && Array.isArray(game.results) && !own(game, 'statistics')) {
    const resolved = { ...game };
    Object.defineProperty(resolved, 'observationInputs', { value: resolveObservationInputs(room, game, game.number, sourceView),
      enumerable: false });
    game.statistics = gameStatistics(room, resolved);
    changes.statistics = (changes.statistics ?? 0) + 1;
  }
  if (phase === 'finished' || phase === 'disbanded') {
    const caches = ['totals', 'winnerIds'].filter(field => own(room, field));
    const currentCaches = Object.keys(room.current ?? {}).filter(field => field !== 'records');
    if (caches.length + currentCaches.length) changes.projections = caches.length + currentCaches.length;
    for (const field of caches) delete room[field];
    if (currentCaches.length) room.current = { records: room.current.records };
  }
  return { room, sections, changes, discarded, references, deferredAttempts: room.meta?.discardedAttempts?.length ?? 0,
    changed: JSON.stringify(room) !== JSON.stringify(input) };
}
