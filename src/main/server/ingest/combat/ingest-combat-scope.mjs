import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { roleForSkill, godSkillEffectState, pufferfishDeathEvents } from "#server/engine/skills.mjs";
import { evaluateIngestDogScopes } from "#server/ingest/rules/ingest-dog-scope.mjs";
import { combatInteger as integer, combatHash as hash, combatOrdered as ordered,
  combatFreeze as freeze } from "./ingest-combat-common.mjs";

// Numeric identities terminate at the saved rules-version adapter.
const ANIMALS = { '1013': { 17: 'wolf', 18: 'spider', 21: 'hedgehog', 23: 'owl', 24: 'rooster', 25: 'flamingo', 26: 'pufferfish', 27: 'dog' } };
export function combatAnimalKey(room, request) {
  try { return ANIMALS[room.current?.rulesVersion]?.[roleForSkill(room, request)] ?? null; } catch { return null; }
}
const requestKind = request => request.kind ?? request.payload?.mode ?? 'use';
const reference = value => `combat-proof:${hash(value)}`;
const refsFor = values => [...new Set(values.filter(Boolean).map(reference))].sort();
const qualifying = battle => battle.state === 'satisfied' && battle.ghost === false;
const killRefs = kills => kills.flatMap(kill => kill.evidenceRefs);

function coverageFor(room, proof, subjectId, fromRound, { throughRound = null, wholeGame = false } = {}) {
  const death = proof.eliminations?.find(item => item.playerId === subjectId);
  const terminal = proof.ruleTerminalRound;
  const endpoints = [throughRound, death?.gameRound, terminal].filter(value => integer(value));
  const end = endpoints.length ? Math.min(...endpoints) : null;
  const effectiveEnd = end == null ? Math.max(fromRound, ...proof.battles.filter(item => item.playerId === subjectId).map(item => item.gameRound)) : Math.max(fromRound, end);
  const rounds = [], missing = [], conflicts = [], evidenceRefs = [];
  if (end != null && end < fromRound) {
    if (death?.gameRound === end) evidenceRefs.push(...death.evidenceRefs);
    else evidenceRefs.push({ kind: 'rule_terminal', gameRound: end });
  } else for (let gameRound = fromRound; gameRound <= effectiveEnd; gameRound++) {
    const rows = proof.battles.filter(item => item.playerId === subjectId && item.gameRound === gameRound);
    const decisive = rows.filter(item => qualifying(item) || item.state === 'not_applicable' && item.ghost === true);
    if (rows.some(item => item.state === 'conflict') || new Set(decisive.map(item => item.battleKey)).size > 1) {
      conflicts.push(`round:${gameRound}:combat_conflict`); rounds.push({ gameRound, classification: 'conflict' });
    } else if (!decisive.length) {
      missing.push(`round:${gameRound}:combat_result`); rounds.push({ gameRound, classification: 'missing' });
    } else {
      const battle = decisive[0]; evidenceRefs.push(...battle.evidenceRefs, ...battle.closureRefs);
      if (!battle.closed) missing.push(`round:${gameRound}:closure`);
      rounds.push({ gameRound, classification: battle.ghost ? 'not_applicable'
        : battle.outcome === 'win' && battle.lethal ? 'kill' : battle.outcome === 'loss' && battle.lethal ? 'killed' : 'no_kill',
      battleKey: battle.battleKey, evidenceDigest: battle.evidenceDigest, closed: battle.closed });
    }
  }
  if (end == null) missing.push('scope:terminal_boundary');
  for (const issue of proof.missing ?? []) if (['combat_snapshot_missing', 'combat_results_section_missing'].includes(issue.reason)) missing.push(issue.reason);
  for (const issue of proof.conflicts ?? []) if (['combat_snapshot_invalid', 'combat_scope_mismatch'].includes(issue.reason)) conflicts.push(issue.reason);
  return { subjectId, fromRound, throughRound: effectiveEnd, terminalRound: end,
    closed: end != null && !missing.length && !conflicts.length,
    emptyBeforeEffect: end != null && end < fromRound, wholeGame, rounds,
    missing: ordered(missing), conflicts: ordered(conflicts), evidenceRefs: ordered(evidenceRefs) };
}

function evaluation(room, request, animalKey, metric, coverage, { triggered = false, extraMissing = [], extraConflicts = [], evidenceRefs = [], privateDependencies = {} } = {}) {
  const missing = ordered([...coverage.missing, ...extraMissing]), conflicts = ordered([...coverage.conflicts, ...extraConflicts]);
  const refs = refsFor([...coverage.evidenceRefs, ...evidenceRefs]);
  // A conflict without two identifiable witnesses remains incomplete evidence.
  const conflict = conflicts.length > 0 && refs.length >= 2;
  const complete = coverage.closed && !missing.length && !conflicts.length;
  const state = conflict ? 'conflict' : complete ? triggered ? 'satisfied' : 'no_trigger' : 'pending_evidence';
  const closedBy = complete ? refs.at(-1) : null;
  const verdict = createAnimalVerdict({ animalKey, rulesVersion: String(room.current.rulesVersion), declarationId: request.id,
    state, window: { scope: coverage.wholeGame ? 'game' : 'effect_window', fromRound: coverage.fromRound,
      throughRound: coverage.throughRound, closed: complete, closedBy },
    evidence: { refs, complete, missing: conflict ? [] : [...missing, ...(!conflict ? conflicts : [])], conflicts: conflict ? conflicts : [] },
    reason: state === 'pending_evidence' ? (missing[0] ?? conflicts[0] ?? 'combat_scope_incomplete')
      : state === 'conflict' ? conflicts[0] : state === 'no_trigger' ? 'combat_complete_no_trigger' : 'combat_trigger_verified' });
  const dependency = { requestId: request.id, playerId: request.playerId, actorType: request.actorType ?? 'player',
    payload: structuredClone(request.payload ?? {}), coverage, ...privateDependencies };
  return { key: `scope:${request.id}:${metric}`, requestId: request.id, animalKey, metric, playerId: request.playerId,
    verdict, evidenceDigest: hash({ verdict, dependency }), privateDependencies: dependency };
}

function plan(logicalKey, recordType, request, evidence, domainAction, annotation = null) {
  return { logicalKey, recordType, requestId: request?.id ?? null, gameRound: domainAction.gameRound ?? evidence.gameRound ?? null,
    evidenceDigest: hash({ logicalKey, action: domainAction, annotation }),
    evidenceRefs: ordered(evidence.evidenceRefs ?? []), domainAction, annotation };
}
const checkPlan = (request, evaluated, noTrigger) => plan(`check:${request.id}`, 'postgame_check', request,
  { digest: evaluated.evidenceDigest, evidenceRefs: evaluated.privateDependencies.coverage.evidenceRefs },
  { type: 'submit_postgame_combat_check', skillRequestId: request.id, noTrigger });

/** Derive animal-specific finite windows and existing domain actions. Reliable
 * positive plans do not wait for unrelated future rounds or a complete window. */
export function evaluateIngestCombatScopes({ room, proof, requestId = null } = {}) {
  const evaluations = [], plans = [];
  for (const kill of proof.kills ?? []) if (kill.state === 'satisfied') plans.push(plan(kill.key, 'combat', null, kill,
    { type: 'record_combat', killerId: kill.killerId, victimId: kill.victimId, gameRound: kill.gameRound, lethal: true, ingestEvidenceVersion: 2 }));
  for (const trigger of proof.pufferfish?.triggers ?? []) if (trigger.state === 'satisfied') plans.push({
    logicalKey: trigger.key, recordType: 'combat', requestId: null, gameRound: trigger.gameRound,
    targetLogicalKey: trigger.killKey, evidenceDigest: trigger.evidenceDigest, evidenceRefs: trigger.evidenceRefs,
    domainAction: null, annotation: { pufferfishTrigger: { gameRound: trigger.gameRound,
      players: trigger.players, alivePlayerIds: trigger.alivePlayerIds, armors: trigger.armors,
      evidenceDigest: trigger.evidenceDigest } } });
  for (const request of room.current?.skills ?? []) {
    if (requestId && request.id !== requestId || request.status !== 'approved' || requestKind(request) === 'copy') continue;
    const animalKey = combatAnimalKey(room, request); if (!animalKey) continue;
    let effect; try { effect = godSkillEffectState(room, request); } catch { continue; }
    if (effect.awaitingBinding || effect.effectStatus === 'ineffective') continue;
    const fromRound = effect.effectStartRound ?? 1, source = request.playerId;
    if (!room.players.some(player => !player.managed && player.id === source)
      || request.actorType === 'god' && room.current.god?.boundPlayerId !== source) continue;
    const subject = ['spider', 'flamingo'].includes(animalKey) ? request.payload?.targetId : source;
    const coverage = coverageFor(room, proof, subject, fromRound);
    const battles = proof.battles.filter(item => item.playerId === source && item.gameRound >= fromRound
      && (proof.ruleTerminalRound == null || item.gameRound <= proof.ruleTerminalRound));
    const kills = proof.kills.filter(item => item.state === 'satisfied' && item.gameRound >= fromRound
      && (proof.ruleTerminalRound == null || item.gameRound <= proof.ruleTerminalRound));
    if (animalKey === 'pufferfish') {
      const trigger = proof.pufferfish?.triggers.find(item => item.playerId === source && item.requestIds.includes(request.id));
      const manual = room.current.pufferfishPreRankings && pufferfishDeathEvents(room).find(event => event.victimId === source
        && (event.ingestPufferfishManualTrigger || !event.ingestCombat || event.ingestCombat.authority === 'human'));
      const decided = manual || trigger?.state === 'satisfied';
      const actual = proof.kills.some(item => item.victimId === source && item.gameRound >= fromRound);
      const evidenceRefs = manual ? [{ kind: 'human_pufferfish_order', eventId: manual.id }]
        : trigger?.evidenceRefs ?? coverage.evidenceRefs;
      const finite = decided ? { ...coverage, fromRound: manual?.gameRound ?? trigger.gameRound,
        throughRound: manual?.gameRound ?? trigger.gameRound, closed: true, missing: [], conflicts: [], evidenceRefs }
        : { ...coverage, missing: [...coverage.missing, ...(trigger?.missing ?? []), ...(actual && !trigger ? ['pufferfish:trigger'] : [])],
          conflicts: [...coverage.conflicts, ...(trigger?.conflicts ?? [])], evidenceRefs };
      evaluations.push(evaluation(room, request, animalKey, 'blast', finite,
        { triggered: !!decided, privateDependencies: { triggerDigest: trigger?.evidenceDigest ?? null, human: !!manual } }));
    } else if (animalKey === 'wolf') {
      const targets = new Set(request.payload?.targetIds ?? [request.payload?.targetId]);
      if (request.actorType === 'god' && request.declaredBeforeBinding) targets.delete(source);
      const relevant = kills.filter(item => item.killerId === source && targets.has(item.victimId)
        || item.victimId === source && targets.has(item.killerId));
      evaluations.push(evaluation(room, request, animalKey, 'kills', coverage,
        { triggered: relevant.length > 0, evidenceRefs: killRefs(relevant), privateDependencies: { targetIds: [...targets].sort() } }));
    } else if (animalKey === 'spider' || animalKey === 'flamingo') {
      const relevant = kills.filter(item => animalKey === 'spider' ? item.victimId === subject : item.killerId === subject);
      const evaluated = evaluation(room, request, animalKey, 'kills', coverage,
        { triggered: relevant.length > 0, evidenceRefs: killRefs(relevant), privateDependencies: { killKeys: relevant.map(item => item.key) } });
      evaluations.push(evaluated);
      if (animalKey === 'spider' && ['postgame', 'settlement'].includes(room.phase)
        && ['satisfied', 'no_trigger'].includes(evaluated.verdict.state)) plans.push(checkPlan(request, evaluated, !relevant.length));
    } else if (animalKey === 'hedgehog') {
      const qualifyingBattles = battles.filter(item => qualifying(item) && item.outcome === 'loss'
        && item.damageRecipientId === source && item.damageApplied >= 10).sort((a, b) => a.gameRound - b.gameRound);
      const firstByOpponent = new Map();
      for (const battle of qualifyingBattles) if (!firstByOpponent.has(battle.opponentId)) firstByOpponent.set(battle.opponentId, battle);
      for (const battle of firstByOpponent.values()) plans.push(plan(`damage:${request.id}:${battle.opponentId}`, 'damage', request, battle,
        { type: 'report_skunk_damage', skillRequestId: request.id, playerId: source, noTrigger: false,
          entries: [{ killerId: battle.opponentId, gameRound: battle.gameRound, outcome: 'loss', damage: battle.damageApplied }], ingestEvidenceVersion: 2 }));
      const evaluated = evaluation(room, request, animalKey, 'damage', coverage,
        { triggered: firstByOpponent.size > 0, evidenceRefs: qualifyingBattles.flatMap(item => item.evidenceRefs),
          extraMissing: battles.filter(item => qualifying(item) && item.outcome === 'loss' && item.damageApplied === null)
            .map(item => `round:${item.gameRound}:actual_damage_loss`) });
      evaluations.push(evaluated);
      if (evaluated.verdict.state === 'no_trigger') plans.push(plan(`damage:${request.id}:no_trigger`, 'damage', request,
        { digest: evaluated.evidenceDigest, evidenceRefs: coverage.evidenceRefs },
        { type: 'report_skunk_damage', skillRequestId: request.id, playerId: source, noTrigger: true, entries: [], ingestEvidenceVersion: 2 }));
    } else if (animalKey === 'owl') {
      const relevant = battles.filter(item => qualifying(item) && item.gameRound !== request.payload?.gameRound);
      for (const battle of relevant) plans.push(plan(`battle:${request.id}:owl:${battle.gameRound}`, 'battle', request, battle,
        { type: 'record_skill_battle', skillRequestId: request.id, opponentId: battle.opponentId,
          gameRound: battle.gameRound, outcome: battle.outcome, ingestEvidenceVersion: 2 }));
      evaluations.push(evaluation(room, request, animalKey, 'battles', coverage,
        { triggered: relevant.some(item => item.gameRound < request.payload.gameRound ? item.outcome === 'loss' : item.outcome === 'win') }));
    } else if (animalKey === 'rooster') {
      const courage = battles.filter(item => qualifying(item) && item.damageRecipientId === item.opponentId && item.damageApplied >= 10
        && item.setup && !item.setupConflict && item.setup.opponentHealth > item.setup.selfHealth).sort((a, b) => a.gameRound - b.gameRound)[0];
      const setupMissing = battles.filter(item => qualifying(item) && item.damageRecipientId === item.opponentId && item.damageApplied >= 10 && !item.setup)
        .map(item => `round:${item.gameRound}:setup_health`);
      setupMissing.push(...battles.filter(item => qualifying(item) && item.outcome === 'win' && item.damageApplied === null)
        .map(item => `round:${item.gameRound}:actual_damage_loss`));
      const setupConflicts = battles.filter(item => item.setupConflict).map(item => `round:${item.gameRound}:setup_health_conflict`);
      if (courage) plans.push(plan(`battle:${request.id}:courage`, 'battle', request,
        { ...courage, evidenceRefs: [...courage.evidenceRefs, ...courage.setupRefs] },
        { type: 'record_skill_battle', skillRequestId: request.id, metric: 'courage', opponentId: courage.opponentId,
          gameRound: courage.gameRound, selfHealth: courage.setup.selfHealth, opponentHealth: courage.setup.opponentHealth,
          damage: courage.damageApplied, ingestEvidenceVersion: 2 }));
      evaluations.push(evaluation(room, request, animalKey, 'courage', coverage,
        { triggered: !!courage, extraMissing: courage ? [] : setupMissing, extraConflicts: setupConflicts }));
      const allKills = proof.kills.filter(item => item.state === 'satisfied' && item.killerId === source).sort((a, b) => a.gameRound - b.gameRound);
      const first = allKills[0], firstCoverage = coverageFor(room, proof, source, 1, { throughRound: first?.gameRound ?? null, wholeGame: true });
      const living = first && proof.roundEndLiving.find(item => item.gameRound === first.gameRound);
      const ren = evaluation(room, request, animalKey, 'ren', firstCoverage, { triggered: !!first && first.gameRound >= fromRound,
        extraMissing: first && first.gameRound >= fromRound && living?.state !== 'satisfied' ? ['ren:round_end_living'] : [],
        extraConflicts: living?.state === 'conflict' ? ['ren:round_end_living_conflict'] : [],
        evidenceRefs: [...(first?.evidenceRefs ?? []), ...(living?.evidenceRefs ?? [])],
        privateDependencies: { firstKillKey: first?.key ?? null, firstKillRound: first?.gameRound ?? null, fromRound, living: living ?? null } });
      evaluations.push(ren);
      if (first && first.gameRound >= fromRound && firstCoverage.closed && living?.state === 'satisfied') plans.push({
        logicalKey: `ren:${request.id}`, recordType: 'combat', requestId: request.id, gameRound: first.gameRound,
        evidenceDigest: hash({ requestId: request.id, firstKillKey: first.key, firstKillRound: first.gameRound, fromRound,
          alivePlayerIds: [...living.alivePlayerIds].sort(), classifications: firstCoverage.rounds.map(item => [item.gameRound, item.classification]) }),
        evidenceRefs: ordered([...first.evidenceRefs, ...living.evidenceRefs]),
        domainAction: null, targetLogicalKey: first.key,
        annotation: { alivePlayerIds: [...living.alivePlayerIds], ingestKillCoverageThroughRound: first.gameRound } });
      if (['postgame', 'settlement'].includes(room.phase) && ['satisfied', 'no_trigger'].includes(ren.verdict.state))
        plans.push(checkPlan(request, ren, !first || first.gameRound < fromRound));
      if (room.current.rankings?.[0] === source) {
        const armor = proof.terminalArmor.find(item => item.playerId === source);
        const armorCoverage = { ...coverage, closed: armor?.state === 'satisfied', fromRound,
          throughRound: Math.max(fromRound, armor?.gameRound ?? fromRound), missing: armor?.state === 'satisfied' ? [] : ['rooster:terminal_armor'],
          conflicts: armor?.state === 'conflict' ? ['rooster:terminal_armor_conflict'] : [], evidenceRefs: armor?.evidenceRefs ?? [] };
        evaluations.push(evaluation(room, request, animalKey, 'armor', armorCoverage, { triggered: armor?.state === 'satisfied', privateDependencies: { armor: armor ?? null } }));
        if (armor?.state === 'satisfied' && armor.gameRound >= fromRound) plans.push(plan(`battle:${request.id}:armored_win`, 'battle', request, armor,
          { type: 'record_skill_battle', skillRequestId: request.id, metric: 'armored_win', gameRound: armor.gameRound,
            armor: armor.armor, opponentId: room.current.rankings[1], ingestEvidenceVersion: 2 }));
      }
    }
  }
  const dog = evaluateIngestDogScopes({ room, proof, requestId });
  return freeze({ evaluations: ordered([...evaluations, ...dog.evaluations]), plans: ordered([...plans, ...dog.plans]) });
}
