/** Synthetic source events through real public first-game actions and reducers.
 * No room mutation, restored business state or fabricated accepted fact pool. */
import assert from 'node:assert/strict';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { ANIMAL_KEYS, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { contentHash } from '#server/ingest/service/store.mjs';
import { applyIngestRoomEvents } from '#server/ingest/integration/ingest-room-projection.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';

let operation = 0;
const rawFields = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
export function evidenceGame(animalKey, {
  engineFactory = createTestEngine,
  applyEvidence = (engine, id, snapshot, options) => engine instanceof RoomEngine
    ? engine.reconcileRules(id, snapshot, options) : engine.applyIngestFactEvidence(id, snapshot, options),
  source = 'native', companionAnimals = [],
} = {}) {
  // These two animals are excluded from the real first-game draw. Borrow them
  // through the public God workflow instead of weakening the draw constraints.
  if (['lion', 'monkey'].includes(animalKey)) source = 'god';
  assert.ok(['native', 'god'].includes(source), 'evidence source must be native or god');
  const hostAnimal = source === 'god' ? (animalKey === 'deer' ? 'mouse' : 'deer') : animalKey;
  const first = [hostAnimal, ...companionAnimals, 'cat', 'rabbit', 'fox', 'weasel', 'viper', 'owl', 'peacock']
    .filter((key, index, values) => values.indexOf(key) === index && (source !== 'god' || key !== animalKey)).slice(0, 8);
  while (first.length < 8) first.push(ANIMAL_KEYS.find(key => !first.includes(key)
    && !['lion', 'monkey', 'pangolin', ...(source === 'god' ? [animalKey] : [])].includes(key)));
  const pool = [...first, ...ANIMAL_KEYS.filter(key => !first.includes(key))].map(key => legacyIdFor(key));
  const engine = engineFactory({}, { randomInt: max => max - 1, allowedAnimalRoleIds: pool, godWorkflowVersion: 1 });
  const newEngine = engine instanceof RoomEngine;
  const judge = engine.createSession({ role: 'judge', name: 'EvidenceJudge#1' });
  const roomId = engine.createRoom(judge.token, { title: `Synthetic evidence ${animalKey}` }).id;
  const actors = [];
  const raw = () => engine.getPrivateRoom(roomId);
  const act = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: raw().revision });
  for (let index = 0; index < 8; index++) {
    const actor = engine.createSession({ role: 'player', name: `EvidencePlayer${index + 1}#1` }); actors.push(actor); act(actor, 'join', { seat: index + 1 });
  }
  act(judge, 'draw'); act(judge, 'advance');
  const ids = raw().players.map(player => player.id);
  const plannedSubjectIndex = ids.findIndex(id => raw().current.picks[id] === legacyIdFor(hostAnimal));
  assert.ok(plannedSubjectIndex >= 0, `${animalKey}: deterministic real draw must select the requested host`);
  if (source === 'god') act(judge, 'choose_god_role', { roleId: legacyIdFor(animalKey) });
  else if (newEngine) {
    // The new lifecycle always requires a real God choice. An undeclared
    // non-passive monkey grant does not introduce another ability's effects.
    assert.equal(Object.values(raw().current.picks).includes(legacyIdFor('monkey')), false);
    act(judge, 'choose_god_role', { roleId: legacyIdFor('monkey') });
  }
  const subject = () => source === 'god' ? raw().current.god.boundPlayerId ?? ids[plannedSubjectIndex] : ids[plannedSubjectIndex];
  const subjectIndex = () => ids.indexOf(subject());
  const fact = (kind, key, value) => act(judge, 'record_rule_fact', { kind, key, value,
    operationId: `evidence-manual-operation-${++operation}` });
  const declare = (payload = {}, index = subjectIndex()) => {
    act(source === 'god' ? judge : actors[index], source === 'god' ? 'request_god_skill' : 'request_skill', { payload });
    const use = raw().current.skills.at(-1);
    if (use.status === 'pending') act(judge, 'resolve_skill', { requestId: use.id, approved: true });
    return raw().current.skills.find(row => row.id === use.id);
  };
  const start = () => {
    if (newEngine) {
      // Complete only actual pregame recipient work through the public delivery
      // and authenticated personal acknowledgement commands, never raw receipts.
      const roots = [...new Set(Object.values(raw().current.obligations ?? {}).filter(row => row.kind === 'acknowledge'
        && row.state === 'open' && row.blocks.includes('pregame->playing')).map(row => row.useId ?? row.instanceId))];
      for (const requestId of roots) {
        act(judge, 'notify_skill', { requestId });
        const audience = [...new Set(Object.values(raw().current.obligations).filter(row => row.useId === requestId
          && row.kind === 'acknowledge' && row.state === 'open').flatMap(row => row.audience))];
        for (const playerId of audience) act(actors[ids.indexOf(playerId)], 'acknowledge_skill_collaboration', { requestId });
      }
    }
    return act(judge, 'start_game');
  };
  // The caller supplies the actual round-eight public ranking. Never infer it
  // from the planned host or silently bind while making a declaration.
  const bindGod = payload => act(judge, 'bind_god', Array.isArray(payload)
    ? { gameRound: 8, rankings: payload } : payload);
  const gameUuid = 'animal-evidence-game';
  let gameBound = false;
  const bind = ({ gameRound = 4, phase = 'recruit' } = {}) => {
    if (gameBound) return;
    if (newEngine) return; // reconcileRules admits the sealed game scope itself.
    const result = applyIngestRoomEvents(engine, [{ cursor: 1, roomRev: 1, roomId, contextRevision: raw().revision,
      eventId: 'animal-evidence-clock', sealId: 'animal-evidence-seal',
      key: [roomId, 1, gameUuid, 'game', 'game.clock', 'all'].join('/'),
      value: { available: true, gameRound, phase, evidenceFactId: 'animal-evidence-clock' } }]);
    gameBound = true;
    return result;
  };
  const snapshot = (events, { localPlayerIndex = subjectIndex(), sourceIndex = 0, throughSeq } = {}) => {
    assert.ok(ids[localPlayerIndex], 'snapshot localPlayerIndex must identify an actual seat');
    const sourceId = `animal-evidence-source-${sourceIndex}`;
    const sourceContext = { gameUuid, gameType: 'friendly', localRole: 'player',
      localPlayerId: localPlayerIndex + 1, perspectiveOwner: localPlayerIndex + 1,
      intervalId: `animal-evidence-interval-${sourceIndex}` };
    const reducer = createSourceReducer({ captureId: sourceId, sourceContext, verify: true });
    const rows = events.map((event, index) => {
      const seq = event.seq ?? index + 1;
      return { visibility: 'public', ...event, seq,
        observedAt: event.observedAt ?? new Date(Date.UTC(2026, 0, 1, 0, 0, 0, seq)).toISOString(),
        evidence: { eventId: `animal-evidence-event-${sourceIndex}-${seq}-${contentHash(event).slice(0, 16)}`, ...event.evidence } };
    });
    // A cutoff only truncates original contiguous events: it cannot manufacture
    // a larger verified sequence number or fill missing evidence with summaries.
    const selected = rows.filter(event => throughSeq === undefined || event.seq <= throughSeq);
    assert.deepEqual(selected.map(event => event.seq).toSorted((a, b) => a - b),
      selected.map((_, index) => index + 1), 'snapshot events must have contiguous real source sequences');
    reducer.applyBatch(selected);
    const context = { roomId, roomRound: 1, gameUuid, revision: raw().revision,
      attemptId: raw().current.companionAttemptId ?? null,
      players: raw().players.map((player, index) => ({ ...player, accountId: `evidence-account-${index}` })),
      bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } };
    return createRuleSnapshot({ context, sources: [{ sourceId, accountId: `evidence-account-${localPlayerIndex}`,
      summary: structuredClone(reducer.getSummary()) }] });
  };
  const apply = (events, { localPlayerIndex, sourceIndex, throughSeq, ...options } = {}) => {
    // Establish the game's UUID once; later uploads must not rewind its clock.
    if (!newEngine && !gameBound) bind({ gameRound: events[0]?.gameRound ?? 4, phase: events[0]?.phase ?? 'recruit' });
    const value = snapshot(events, { localPlayerIndex, sourceIndex, throughSeq });
    const result = applyEvidence(engine, roomId, value, options);
    assert.equal(result.changed, true);
    if (newEngine) gameBound = true;
    return value;
  };
  const local = options => ({ localPlayerId: subjectIndex() + 1, ...options });
  return { engine, roomId, judge, actors, ids, source, gameUuid,
    get subject() { return subject(); }, get subjectIndex() { return subjectIndex(); },
    get localPlayerId() { return subjectIndex() + 1; }, rawPlayerId: index => index + 1,
    plannedSubject: ids[plannedSubjectIndex], plannedSubjectIndex,
    raw, act, fact, declare, start, bind, bindGod, snapshot, apply,
    combatOpening: options => combatOpening(local(options)), combatResult: options => combatResult(local(options)),
    activityUpgrade: options => activityUpgrade({ playerId: subjectIndex() + 1, ...options }),
    combatProtection: options => combatProtection(local(options)),
    facts: () => createRoomFacts(raw()), derive: () => deriveScores(RULE_SET, raw()) };
}
export function placementEvidence(playerId, rank, gameRound = 5) {
  return { kind: 'player_outcome', gameRound, phase: 'recruit', payload: { playerId, placement: rank,
    finalPlacement: rank, placementStatus: 'final', eliminated: true,
    evidence: ['stable_outcome_boundary:elimination_rank', 'persistent_hero_lethal_transition',
      `entity:${playerId + 100}:persistent_nonpositive_health`] } };
}
export function recruitmentBoard(players, gameRound = 1, options = {}) {
  return { kind: 'player_snapshot', gameRound, phase: 'recruit', payload: { boundary: 'round_start',
    quality: 'observed_partial', players, ...options } };
}

/** Raw Core board observation; catalog verification remains the real ingest
 * responsibility. Supply actual entities/build evidence, not accepted facts. */
export function combatOpening({ gameRound = 4, localPlayerId = 1, opponentPlayerId,
  players, friendlyBoard = [], opponentBoard = [], ...payload } = {}) {
  return { kind: 'board_snapshot', gameRound, phase: 'combat', visibility: 'owner_private',
    evidence: { ownerPlayerId: localPlayerId }, payload: rawFields({ round: gameRound, localPlayerId, opponentPlayerId,
      trigger: 'combat_setup_complete', quality: 'complete', players,
      localBoardComplete: true, friendlyBoardComplete: true, opponentBoardComplete: true,
      friendlyBoard, opponentBoard, ...payload }) };
}

/** Losses are observations, never inferred from attackValue or a lethal flag.
 * In particular the caller must supply healthLost/armorLost/damageApplied. */
export function combatResult({ gameRound = 4, localPlayerId = 1, opponentPlayerId,
  outcome = 'win', healthLost, armorLost, damageApplied, lethal = false,
  quality = 'observed', issues = [], source = { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
  ...payload } = {}) {
  return { kind: 'combat_result', gameRound, phase: 'combat', payload: rawFields({ round: gameRound,
    localPlayerId, opponentPlayerId, outcome, healthLost, armorLost, damageApplied,
    lethal, quality, issues, source, ...payload }) };
}

export function activityUpgrade({ gameRound = 4, playerId = 1, fromTier, toTier, ...payload } = {}) {
  return { kind: 'tavern_upgraded', gameRound, phase: 'recruit', payload: rawFields({ playerId,
    action: 'upgrade_tavern', fromTier, toTier, quality: 'observed',
    evidence: 'hero_tavern_tier_change', ...payload }) };
}

/** Core's observed protection tags, not a derived killable/survived decision.
 * Missing immune/iceBlock/damageCap observations deliberately stay missing. */
export function combatProtection({ gameRound = 4, localPlayerId = 1, opponentPlayerId, players,
  ...payload } = {}) {
  return { kind: 'combat_start_protection', gameRound, phase: 'combat', visibility: 'owner_private',
    evidence: { ownerPlayerId: localPlayerId }, payload: rawFields({ round: gameRound, localPlayerId, opponentPlayerId,
      trigger: 'combat_setup_complete', quality: 'observed_setup_boundary', players, ...payload }) };
}

// Test vocabulary only; these are the same raw event factories, not old
// business helpers or alternate accepted-summary representations.
export const upgradeEvidence = activityUpgrade;
export const protectionEvidence = combatProtection;
