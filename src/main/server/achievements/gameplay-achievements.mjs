import { factRecordRows, factInput, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { isEffectiveCombatRecord, effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';
import { archivedRuleContext } from '#server/engine/archived-rule-context.mjs';
import { archivedExecutionConfirmed } from '#server/engine/rules/adapters/recorded-obligations.mjs';
import { finishedGameRoundFor, godSkillEffectState, runtimeSkillEffect } from '#server/engine/rules/adapters/archived-effects.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { resolveDeclarationIdentity, resolveAbilityReferenceIdentity } from '#server/engine/rules/kernel/declaration-inputs.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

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
const defaultReaders = { archivedExecutionConfirmed, finishedGameRoundFor, runtimeSkillEffect, godSkillEffectState, deriveGrants,
  eliminationRoundFor(room, playerId) {
    const outcome = createRoomFacts(room).get('eliminationRound', { playerId });
    return outcome.state === 'known' ? outcome.value : undefined;
  } };

function recipientTrace(round, result) {
  const trace = Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace;
  if (!Array.isArray(trace)) return Array.isArray(result.trace) ? [] : null;
  return trace.filter(entry => entry?.playerId === result.playerId);
}
function skillTrace(round, result, { declaration, instance, review }, animalKey) {
  const requestId = declaration?.id ?? review?.id ?? `instance:${instance.instanceId}`;
  return (recipientTrace(round, result) ?? []).filter(entry => entry.requestId === requestId &&
    entry.animalKey === animalKey && entry.sourceId === instance.subject &&
    (entry.actorType === 'god') === (instance.origin === 'symbiosis') &&
    (entry.ownerId == null || entry.ownerId === instance.owner));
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
  return (room.games ?? []).filter(round => round.confirmedAt && Array.isArray(round.results))
    .slice().sort((a, b) => String(a.confirmedAt).localeCompare(String(b.confirmedAt)) || (a.number ?? 0) - (b.number ?? 0));
}

function npcMatchNames(room, rounds, players) {
  const planned = Number(room.meta?.plannedGames);
  if (room.meta?.phase !== 'finished' || !Number.isInteger(planned) || planned < 2) return [];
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

/** Pure injected reader: definitions identify awards; callbacks inspect frozen
 * results and explicit declarations, reviews and grants from the archive. */
export function createGameplayAchievementReader({ animals = [], readers = {} } = {}) {
  if (!Array.isArray(animals)) throw new TypeError('Achievement animals must be an array');
  const byKey = new Map();
  for (const animal of animals) {
    if (!animal || typeof animal.key !== 'string' || byKey.has(animal.key)) throw new TypeError('Unique animal definitions required');
    byKey.set(animal.key, animal);
  }
  const definitions = publicDefinitions(animals);
  const read = { ...defaultReaders,
    finishedGameRoundFor: snapshot => finishedGameRoundFor(snapshot, { animals }),
    godSkillEffectState: (snapshot, declaration) => godSkillEffectState(snapshot, declaration, { animals }),
    runtimeSkillEffect: (snapshot, declaration, target) => runtimeSkillEffect(snapshot, declaration, target, { animals }),
    ...readers };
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
    if (!room || room.meta?.testMode?.demo || room.meta?.testMode?.tutorial || room.meta?.testRoom?.enabled) return [];
    const players = new Map([...(room.roster?.formerPlayers ?? []), ...(room.roster.players ?? [])]
      .filter(player => player?.id).map(player => [player.id, player]));
    const rounds = confirmedRounds(room), found = new Map();
    const roomKey = room.id ?? room.meta?.joinCode ?? room.meta?.createdAt ?? 'legacy';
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
        roster: { ...room.roster, players: [...results.keys()].map(id => players.get(id)).filter(Boolean),
          ...(round.godResult?.playerId ? { god: { id: round.godResult.playerId, name: round.godResult.judgeName } } : {}) } };
      const helpers = {
        nameOf, finite, positive,
        rawTrace: result => Array.isArray(result.trace) && result.trace.length ? result.trace : round.skillTrace ?? [],
        recipientTrace: result => recipientTrace(round, result),
        skillTrace: (result, carrier, key) => skillTrace(round, result, carrier, key),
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
      const owner = instance => instance.origin === 'symbiosis'
        ? !isAutomaticGod && round.godResult?.boundPlayerId === instance.subject
            && instance.owner === round.godResult.playerId ? nameOf(round.godResult.judgeName) : ''
        : nameOf(players.get(instance.subject)?.name);
      for (const row of factRecordRows({ current: round }, 'achievementClaims')) {
        const report = factInput(row);
        if (factReviewState(row) === 'approved' && Number.isInteger(report.coinCap) && report.coinCap >= 18 && results.has(report.playerId)) {
          const name = nameOf(players.get(report.playerId)?.name);
          remember({ name, id: 'golden_miner' }, eventKey, round.confirmedAt);
          if (report.coinCap >= 99) remember({ name, id: 'million_pounds' }, eventKey, round.confirmedAt);
        }
      }
      const activeUses = [], instances = read.deriveGrants(snapshot, { animals });
      const references = snapshot.current.records.decisions.declarationReviews.filter(review => review.abilityRef);
      const sameGrant = (identity, instance) => identity?.instanceId === instance.instanceId
        && identity.ownerId === instance.owner && identity.subjectId === instance.subject
        && identity.grantUseId === (instance.sourceUseId ?? null);
      const add = (declaration, instance, review, state) => {
        const animalKey = instance.animalKey;
        if (isAutomaticGod && instance.origin === 'symbiosis' || !results.has(instance.subject)) return;
        if (typeof byKey.get(animalKey)?.achievements?.forUse !== 'function') return;
        const picked = instance.origin === 'symbiosis'
          ? round.godResult?.borrowedAnimalKey ?? round.records.draft.godAnimalKey : round.records.draft.picks?.[instance.subject];
        // Frozen eligibility gate: retain the existing numeric-copy bug for a
        // separate behavior change, rather than changing awards during migration.
        if (picked !== animalKey && picked !== 7) return;
        if (state.awaitingBinding || state.effectStatus === 'ineffective') return;
        activeUses.push({ declaration, instance, review, animalKey, state });
      };
      for (const declaration of declarationUses(snapshot)) {
        const review = declarationReview(snapshot, declaration);
        if (review?.status !== 'approved' || declaration.kind === 'copy') continue;
        let identity, state;
        try {
          const resolved = resolveDeclarationIdentity(snapshot, declaration, { animals });
          if (resolved.diagnostics.length || !resolved.identity?.animalKey || resolved.identity.relationState) continue;
          identity = resolved.identity;
          state = read.godSkillEffectState(snapshot, declaration);
        } catch { continue; }
        const matches = instances.filter(instance => sameGrant(identity, instance));
        if (matches.length === 1) add(declaration, matches[0], review, state);
      }
      for (const instance of instances) {
        if (byKey.get(instance.animalKey)?.declare?.stages?.length !== 0 || instance.state !== 'active') continue;
        // Candidate coordinates only prevent an invalid/old J from turning into
        // the no-J path. They never bind it to a current grant or manufacture S.
        const aliases = references.filter(review => review.abilityRef.animalKey === instance.selectedAnimalKey
          && review.abilityRef.playerId === instance.subject
          && (review.abilityRef.ownerId ?? review.abilityRef.playerId) === instance.owner
          && (review.abilityRef.actorType === 'god') === (instance.origin === 'symbiosis'));
        if (aliases.length > 1) continue;
        const review = aliases[0] ?? null;
        if (review) {
          const resolved = resolveAbilityReferenceIdentity(snapshot, review, { animals });
          if (review.status !== 'approved' || resolved.diagnostics.length || !resolved.identity?.animalKey
            || resolved.identity.relationState || !sameGrant(resolved.identity, instance)) continue;
        }
        const effectStartRound = instance.grantWindow.from;
        let finalRound;
        try { finalRound = read.finishedGameRoundFor(snapshot); } catch { continue; }
        add(null, instance, review, instance.origin === 'symbiosis' ? {
          effectStartRound, awaitingBinding: instance.subject == null,
          effectStatus: finalRound != null && finalRound < effectStartRound ? 'ineffective' : 'active',
        } : {});
      }
      for (const carrier of activeUses) {
        const { declaration, instance, review, animalKey, state } = carrier;
        const result = results.get(instance.subject), data = declaration?.payload ?? {};
        const trace = helpers.skillTrace(result, carrier, animalKey), fromRound = state.effectStartRound ?? 1;
        let finalRound;
        try { finalRound = read.finishedGameRoundFor(snapshot) ?? 100; }
        catch { continue; }
        const context = { ...roundContext, snapshot, declaration, instance, review, animalKey, result, data, state, activeUses,
          diceRolls: round.records.declarations.diceRolls, trace, fromRound, finalRound, ownerName: owner(instance) };
        const animal = byKey.get(animalKey);
        for (const candidate of candidates(animal, animal.achievements.forUse, context)) {
          remember(candidate, eventKey, round.confirmedAt);
        }
      }
    }
    if (room.meta?.phase === 'finished' && Number(room.meta?.plannedGames) >= 2 && rounds.length >= 2) {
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
