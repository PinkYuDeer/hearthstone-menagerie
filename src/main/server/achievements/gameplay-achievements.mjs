import { isEffectiveCombatRecord, effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';
import { archivedRuleContext } from '#server/engine/archived-rule-context.mjs';
import { currentLionBinding, eliminationRoundFor, evaluateLionSurvivorBoard,
  finishedGameRoundFor, godSkillEffectState, roleForSkill, runtimeSkillEffect } from '#server/engine/record-readers.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';

const COMMON_DEFINITIONS = [
  { id: 'golden_miner', title: '黄金矿工', description: '本局结束时铸币上限至少 18，伴侣自动核验，缺少记录时由裁判确认。', order: 8 },
  { id: 'million_pounds', title: '百万英镑',
    description: '本局结束时铸币上限至少 99，伴侣自动核验，缺少记录时由裁判确认。你是说...你把银行撬开了？', order: 9 },
  { id: 'being_targeted', title: '被...被针对了！',
    description: 'BO2 及以上赛事结束时，实际参赛至少两局且每局均为第 8 名，或每局最终结算分均为负数。', order: 13 },
  { id: 'hello_npc', title: 'NPC，你好！',
    description: '完整 BO2 及以上赛事结束时，实际参赛至少两局，且逐笔没有动物技能带来的正负积分。', order: 19 },
];
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFC') : '';
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const automaticGod = round => round.godResult?.automatic === true || round.god?.automatic === true;
const defaultReaders = { finishedGameRoundFor, eliminationRoundFor, runtimeSkillEffect, currentLionBinding,
  evaluateLionSurvivorBoard, godSkillEffectState, roleForSkill };

function recipientTrace(round, result) {
  const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace;
  if (!Array.isArray(trace)) return Array.isArray(result.trace) ? [] : null;
  return trace.filter(entry => entry?.playerId === result.playerId);
}
function skillTrace(round, result, skill, animalKey) {
  return (recipientTrace(round, result) ?? []).filter(entry => entry.requestId === skill.id &&
    entry.animalKey === animalKey && entry.sourceId === skill.playerId &&
    (entry.actorType === 'god') === (skill.actorType === 'god') &&
    (entry.ownerId == null || skill.ownerId == null || entry.ownerId === skill.ownerId));
}

function publicDefinitions(animals) {
  const ids = new Set(), orders = new Set();
  const definitions = [...COMMON_DEFINITIONS, ...animals.flatMap(animal => animal.achievements?.definitions ?? [])];
  for (const definition of definitions) {
    if (!definition || typeof definition.id !== 'string' || !definition.id.trim()
        || typeof definition.title !== 'string' || !definition.title.trim()
        || typeof definition.description !== 'string' || !definition.description.trim()
        || !Number.isSafeInteger(definition.order) || definition.order < 1) {
      throw new TypeError('Achievement definitions require id, title, description and positive order');
    }
    if (ids.has(definition.id)) throw new TypeError(`Duplicate achievement id: ${definition.id}`);
    if (orders.has(definition.order)) throw new TypeError(`Duplicate achievement order: ${definition.order}`);
    ids.add(definition.id);
    orders.add(definition.order);
  }
  return Object.freeze(Object.fromEntries(definitions.toSorted((left, right) => left.order - right.order)
    .map(({ id, title, description }) => [id, Object.freeze({ id, title, description })])));
}

function confirmedRounds(room) {
  return (room.rounds ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .slice().sort((a, b) => String(a.confirmedAt).localeCompare(String(b.confirmedAt)) || (a.number ?? 0) - (b.number ?? 0));
}

function npcMatchNames(room, rounds, players) {
  const planned = Number(room.plannedRounds);
  if (room.phase !== 'finished' || !Number.isInteger(planned) || planned < 2) return [];
  const games = new Map();
  for (const round of rounds) {
    if (!Number.isInteger(round.number) || round.number < 1 || round.number > planned) return [];
    if (games.has(round.number) && JSON.stringify(games.get(round.number)) !== JSON.stringify(round)) return [];
    games.set(round.number, round);
  }
  if (games.size !== planned) return [];
  const played = new Map();
  const add = (name, round, result, recipient) => {
    if (!name) return;
    if (!played.has(name)) played.set(name, []);
    played.get(name).push({ round, result, recipient });
  };
  for (const round of games.values()) {
    for (const result of round.results) add(nameOf(players.get(result.playerId)?.name), round, result, result);
    const god = round.godResult;
    const bound = round.results.find(result => result.playerId === god?.boundPlayerId);
    if (bound && !automaticGod(round)) add(nameOf(god.judgeName), round, god, bound);
  }
  const zero = ({ round, result, recipient }) => {
    if (!Number.isInteger(result.rank) || result.rank < 1 || result.rank > 8) return false;
    const traces = [recipient.trace, round.skillTrace, ...(result !== recipient ? [result.trace] : [])].filter(Array.isArray);
    if (!traces.length) return false;
    const trace = traces.flat().filter(entry => entry?.playerId === recipient.playerId || entry?.playerId === result.playerId);
    if (trace.some(entry => !finite(entry.delta) || entry.delta !== 0)) return false;
    if (!finite(recipient.skillScore ?? recipient.skillDelta) || !finite(result.skillScore ?? result.skillDelta)) return false;
    return [recipient.skillScore, recipient.skillDelta, result.skillScore, result.skillDelta]
      .every(value => value == null || finite(value) && value === 0);
  };
  return [...played].filter(([, entries]) => entries.length >= 2 &&
    new Set(entries.map(entry => entry.round.number)).size === entries.length && entries.every(zero)).map(([name]) => name);
}

/** Pure injected reader: definitions identify awards; callbacks only inspect the
 * confirmed archive DTO. No rule pipeline, account store or room command runs. */
export function createGameplayAchievementReader({ animals = [], readers = {} } = {}) {
  if (!Array.isArray(animals)) throw new TypeError('Achievement animals must be an array');
  const byKey = new Map();
  for (const animal of animals) {
    if (!animal || typeof animal.key !== 'string' || byKey.has(animal.key)) throw new TypeError('Unique animal definitions required');
    byKey.set(animal.key, animal);
  }
  const definitions = publicDefinitions(animals);
  const read = { ...defaultReaders, ...readers };
  const roundReaders = animals.filter(animal => typeof animal.achievements?.perRound === 'function')
    .toSorted((left, right) => (left.achievements.roundOrder ?? 0) - (right.achievements.roundOrder ?? 0));
  const awardIds = new Map(animals.map(animal => [animal.key,
    new Set((animal.achievements?.definitions ?? []).map(definition => definition.id))]));
  function candidates(animal, callback, context) {
    const values = callback(context) ?? [];
    if (!Array.isArray(values)) throw new TypeError('Achievement callbacks must return an award array');
    for (const candidate of values) {
      if (!candidate || !awardIds.get(animal.key).has(candidate.id)) {
        throw new TypeError(`Animal ${animal.key} cannot award undeclared achievement: ${candidate?.id}`);
      }
    }
    return values;
  }

  function events(room) {
    if (!room || room.demo || room.tutorial || room.betaTest?.enabled) return [];
    const players = new Map([...(room.formerPlayers ?? []), ...(room.players ?? [])]
      .filter(player => player?.id).map(player => [player.id, player]));
    const rounds = confirmedRounds(room), found = new Map();
    const roomKey = room.id ?? room.joinCode ?? room.createdAt ?? 'legacy';
    const remember = ({ name, id }, eventKey, earnedAt) => {
      if (!name) return;
      const definition = definitions[id];
      if (!definition) throw new TypeError(`Unknown achievement id: ${id}`);
      const key = JSON.stringify([name, id, eventKey]);
      if (!found.has(key)) found.set(key, { name, id, title: definition.title, earnedAt, eventKey });
    };
    for (const [index, round] of rounds.entries()) {
      const eventKey = JSON.stringify(['room', roomKey, 'round', round.number ?? index + 1]);
      const results = new Map(round.results.map(result => [result.playerId, result]));
      const ranks = new Map(round.results.map(result => [result.playerId, result.rank]));
      const isAutomaticGod = automaticGod(round);
      let savedContext, savedCombatEvents;
      const snapshotForRound = () => savedContext ??= { ...archivedRuleContext(room, round),
        ...(round.godResult?.playerId ? { god: { id: round.godResult.playerId, name: round.godResult.judgeName } } : {}),
        players: [...results.keys()].map(id => players.get(id)).filter(Boolean) };
      const helpers = {
        nameOf, finite, positive,
        rawTrace: result => Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [],
        recipientTrace: result => recipientTrace(round, result),
        skillTrace: (result, skill, key) => skillTrace(round, result, skill, key),
        traceEntryAllowed: entry => !(isAutomaticGod && entry.actorType === 'god'),
        definition: key => byKey.get(key),
        get combatEvents() { return savedCombatEvents ??= effectiveCombatEvents(snapshotForRound()); },
        isEffectiveCombatRecord,
        readers: read,
      };
      const roundContext = { room, round, players, results, ranks, automaticGod: isAutomaticGod, helpers };
      // These readers formerly ran before per-use validation; a missing final
      // round must not become a new global gate for trace-only awards.
      for (const animal of roundReaders) {
        for (const candidate of candidates(animal, animal.achievements.perRound, roundContext)) {
          remember(candidate, eventKey, round.confirmedAt);
        }
      }
      const snapshot = snapshotForRound();
      savedCombatEvents ??= effectiveCombatEvents(snapshot);
      const owner = skill => skill.actorType === 'god'
        ? !isAutomaticGod && round.godResult?.boundPlayerId === skill.playerId
            && (!skill.ownerId || skill.ownerId === round.godResult.playerId) ? nameOf(round.godResult.judgeName) : ''
        : nameOf(players.get(skill.playerId)?.name);
      for (const report of round.achievementReports ?? []) {
        if (report.status === 'approved' && Number.isInteger(report.coinCap) && report.coinCap >= 18 && results.has(report.playerId)) {
          const name = nameOf(players.get(report.playerId)?.name);
          remember({ name, id: 'golden_miner' }, eventKey, round.confirmedAt);
          if (report.coinCap >= 99) remember({ name, id: 'million_pounds' }, eventKey, round.confirmedAt);
        }
      }
      const activeUses = [];
      for (const skill of round.skills ?? []) {
        if (skill.status !== 'approved' || (skill.kind ?? skill.payload?.mode) === 'copy') continue;
        if (isAutomaticGod && skill.actorType === 'god') continue;
        if (!results.has(skill.playerId)) continue;
        let animalKey, state;
        try {
          animalKey = read.roleForSkill(snapshot, skill);
          state = read.godSkillEffectState(snapshot, skill);
        } catch { continue; }
        if (typeof byKey.get(animalKey)?.achievements?.forUse !== 'function') continue;
        const picked = skill.actorType === 'god'
          ? round.godResult?.borrowedAnimalKey ?? round.records.draft.godAnimalKey : round.records.draft.picks?.[skill.playerId];
        // Frozen eligibility gate: retain the existing numeric-copy bug for a
        // separate behavior change, rather than changing awards during migration.
        if (picked !== animalKey && picked !== 7) continue;
        if (skill.effectStatus === 'ineffective' || skill.awaitingBinding) continue;
        if (state.awaitingBinding || state.effectStatus === 'ineffective') continue;
        activeUses.push({ skill, animalKey, state });
      }
      for (const { skill, animalKey, state } of activeUses) {
        const result = results.get(skill.playerId), data = skill.payload ?? {};
        const trace = helpers.skillTrace(result, skill, animalKey), fromRound = state.effectStartRound ?? 1;
        let finalRound;
        try { finalRound = read.finishedGameRoundFor(snapshot) ?? 100; }
        catch { continue; }
        const context = { ...roundContext, snapshot, skill, animalKey, result, data, state, activeUses, trace, fromRound, finalRound,
          ownerName: owner(skill) };
        const animal = byKey.get(animalKey);
        for (const candidate of candidates(animal, animal.achievements.forUse, context)) {
          remember(candidate, eventKey, round.confirmedAt);
        }
      }
    }
    if (room.phase === 'finished' && Number(room.plannedRounds) >= 2 && rounds.length >= 2) {
      const names = new Set([...players.values()].map(player => nameOf(player.name))
        .concat(rounds.filter(round => !automaticGod(round)).map(round => nameOf(round.godResult?.judgeName))).filter(Boolean));
      for (const name of names) {
        const played = rounds.map(round => [
          ...round.results.filter(result => nameOf(players.get(result.playerId)?.name) === name),
          ...(!automaticGod(round) && nameOf(round.godResult?.judgeName) === name ? [round.godResult] : []),
        ]).filter(results => results.length);
        if (played.length < 2 || played.some(results => results.length !== 1)) continue;
        const results = played.flat();
        if (!results.every(result => result.rank === 8) && !results.every(result => finite(result.finalScore) && result.finalScore < 0)) continue;
        remember({ name, id: 'being_targeted' }, JSON.stringify(['room', roomKey, 'match']), rounds.at(-1).confirmedAt);
      }
    }
    for (const name of npcMatchNames(room, rounds, players)) {
      remember({ name, id: 'hello_npc' }, JSON.stringify(['room', roomKey, 'match']), rounds.at(-1).confirmedAt);
    }
    return [...found.values()];
  }

  function firstUnlocks(room) {
    const earned = new Map();
    for (const { eventKey: _eventKey, ...candidate } of events(room)) {
      const key = JSON.stringify([candidate.name, candidate.id]);
      if (!earned.has(key)) earned.set(key, candidate);
    }
    return [...earned.values()];
  }
  return Object.freeze({ definitions, events, firstUnlocks });
}

// The complete achievement service is the production assembly boundary. Tests
// inject a small definition set directly and never infer absent animals.
const production = createGameplayAchievementReader({ animals: loadAllAnimals() });
export const GAMEPLAY_ACHIEVEMENTS = production.definitions;
export const gameplayAchievementEvents = room => production.events(room);
export const gameplayAchievements = room => production.firstUnlocks(room);
