import { ROLE_NAMES, GOD_ROLE_ID, DEFAULT_BASE_SCORES, validateSkillRequest, applySkill,
  activatePassiveSkills, bindGodDeclarations, validateCombatEvent, validateSkillBattleReport,
  confirmViperTarget, revisePendingSkill, calcSettlement, runtimeSkillEffect, skillNotices,
  pufferfishExplosions, pufferfishSettlementOrder, finishedGameRoundFor, skillStagesFor, assertSkillPhase } from '#server/engine/skills.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { CURRENT_LION_SELECTION, applyLionTargetEvidence, lionEvidenceDigest } from '#server/engine/lion-rule.mjs';
import { combatScope } from '#server/ingest/combat/ingest-combat-state.mjs';
import { gateCategory } from '#scripts/dev/rules/golden-recorder.mjs';

// Migration fixture exception: the old engine has no public animalKey scenario
// API. Only this temporary adapter translates names into its persisted IDs and
// assembles the room shell. Declarations and battle facts use public validators;
// passive records and corrections use the same exported operations as actions.
const names = { lion: '狮子', elephant: '大象', mouse: '鼠鼠', deer: '小鹿', turtle: '乌龟',
  weasel: '黄鼠狼', parrot: '鹦鹉', cat: '小猫', rabbit: '兔子', fox: '狐狸', bear: '熊',
  skunk: '臭鼬', viper: '蝮蛇', monkey: '猴子', pangolin: '穿山甲', goshawk: '苍鹰',
  wolf: '白狼', spider: '蜘蛛', 'mandarin-duck': '鸳鸯', panda: '熊猫', hedgehog: '刺猬',
  peacock: '孔雀', owl: '猫头鹰', rooster: '雄鸡', flamingo: '火烈鸟', pufferfish: '河豚', dog: '狗', koi: '锦鲤' };
const roleId = key => {
  const id = ROLE_NAMES.indexOf(names[key]);
  if (id < 1) throw new Error(`Unknown animalKey: ${key}`);
  return id;
};
const fixedAt = '2026-11-03T12:00:00.000Z';
const filler = ['cat', 'rabbit', 'fox', 'lion', 'viper', 'monkey', 'koi', 'weasel', 'deer', 'spider', 'peacock', 'owl', 'flamingo', 'mandarin-duck', 'mouse'];

function initialRoom(scenario) {
  const players = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `Fixture ${i + 1}`, number: i + 1, seat: i + 1 }));
  const used = new Set([...Object.values(scenario.pick), scenario.god?.animalKey]);
  const picks = Object.fromEntries(players.map(player => {
    const animal = scenario.pick[player.id] ?? filler.find(key => !used.has(key));
    used.add(animal); return [player.id, roleId(animal)];
  }));
  const roundNumber = scenario.matchRound ?? 2;
  return { id: `combination-${scenario.id}`, title: scenario.id, workflowVersion: 2, revision: 0,
    phase: 'playing', roundNumber, rounds: [], players, settings: { automaticReferee: true },
    baseScores: [...DEFAULT_BASE_SCORES], judge: { id: 'judge', name: 'Fixture judge' },
    judges: [{ id: 'judge', name: 'Fixture judge' }],
    ...(scenario.god ? { god: { id: 'god', name: 'Fixture god', roleId: GOD_ROLE_ID } } : {}),
    current: { rulesVersion: '1013', picks, rankings: scenario.rankings ?? players.map(p => p.id), skills: [],
      combatEvents: [], combatReports: [], battleReports: [], damageReports: [], postgameCombatChecks: [],
      adjustments: scenario.adjustments ?? {}, notes: {}, bans: {}, notices: [],
      eliminationRounds: { ...Object.fromEntries(players.slice(1).map(p => [p.id, 20])), ...scenario.eliminationRounds },
      ...(scenario.god ? { god: { borrowedRoleId: roleId(scenario.god.animalKey), boundPlayerId: scenario.god.host ?? null,
        boundAtGameRound: roundNumber === 1 ? 8 : 1, effectStartRound: roundNumber === 1 ? 9 : 1,
        alivePlayerIds: players.map(p => p.id) } } : {}) } };
}

function skill(room, ref) {
  const found = room.current.skills.find(s => s.id === ref)
    ?? room.current.skills.find(s => (ref === 'god' ? s.actorType === 'god' : s.playerId === ref && s.actorType !== 'god') && s.kind !== 'copy');
  if (!found) throw new Error(`Missing declaration: ${ref}`);
  return found;
}

function activate(room) {
  activatePassiveSkills(room, { enteringGame: true, at: fixedAt,
    createId: () => `passive-${room.current.skills.length}` });
}

function declare(room, step) {
  const draft = { id: step.id, playerId: step.actor === 'god' ? room.current.god.boundPlayerId : step.actor,
    payload: step.payload ?? {}, ...(step.kind ? { kind: step.kind } : {}),
    ...(step.lion ? { lionSelection: CURRENT_LION_SELECTION } : {}),
    ...(step.actor === 'god' ? { actorType: 'god', ownerId: room.god.id, roleId: room.current.god.borrowedRoleId } : {}) };
  const previousPhase = room.phase;
  room.phase = { pre: 'pregame', during: 'playing', post: 'postgame' }[skillStagesFor(room, draft)[0]];
  assertSkillPhase(room, draft);
  const request = { ...draft, ...validateSkillRequest(room, draft), status: 'approved' };
  room.current.skills.push(request); applySkill(room, request);
  room.phase = previousPhase; activate(room);
}

function withEngine(room, projections, action) {
  // This migration oracle drives the old engine's own commands; pin it directly
  // instead of mutating a shared engine's rooms map. The legacy engine is removed
  // together with this kit in stage 08.
  const engine = new TournamentEngine({ rooms: { [room.id]: room } }, { formalSettlementGuard: () => {} });
  engine.formalGameProjections = () => projections;
  engine.applyCompanionAction(room.id, action);
  return engine.getPrivateRoom(room.id);
}

function projection(room, playerId, facts) {
  return { roomId: room.id, roundNumber: room.roundNumber, ownerPlayerId: playerId,
    boundSessionId: 'fixture-session', localGamePlayerId: room.players.findIndex(p => p.id === playerId) + 1, identity: { status: 'verified' },
    bindings: Object.fromEntries(room.players.map((p, i) => [i + 1, p.id])), _journal: facts };
}

function decide(room, step) {
  const request = step.request ? skill(room, step.request) : null;
  if (step.type === 'bind') {
    room.current.god.boundPlayerId = step.playerId; bindGodDeclarations(room); activate(room);
  } else if (step.type === 'viper-target') confirmViperTarget(room, request, { targetId: step.playerId });
  else if (step.type === 'revise') revisePendingSkill(room, request, step.payload, {
    allowApproved: true, allowOutOfPhase: true, allowActualFoxOpponent: true });
  else if (step.type === 'complete') request.executionConfirmed = true;
  else if (step.type === 'lion-board' || step.type === 'lion-not-applicable') {
    const players = step.places?.map((playerId, i) => ({ playerId, place: i + 1, health: step.living.includes(playerId) ? 20 : 0 }));
    applyLionTargetEvidence(room, request, { gameRound: request.payload.effectiveRound, authority: 'human',
      status: players ? 'active' : 'not_applicable', ...(players ? { players } : { reason: 'game_ended_before_effect_round' }),
      evidenceDigest: lionEvidenceDigest({ scenario: room.id, step }) }, { at: fixedAt, by: 'judge' });
  } else if (step.type === 'fox-close') {
    const fact = { factId: 'next-recruit', kind: 'round_changed', payload: {
      kind: 'round_changed', sequence: 1, sessionId: 'fixture-session', gameRound: step.gameRound, phase: 'recruit', data: { round: step.gameRound } } };
    return withEngine(room, [projection(room, request.playerId, [fact])], {
      type: 'close_formal_fox_window', requestId: request.id, gameRound: step.gameRound });
  } else if (step.type === 'upgrade-exception') {
    const data = { round: step.gameRound, playerId: room.players.findIndex(p => p.id === step.playerId) + 1, trigger: 'round_start', quality: 'observed_complete',
      canUpgrade: false, upgradeCost: 7, availableCoins: 1, boardMinionCount: 0, handMinionCount: 0,
      coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 0, shortfall: 6,
      board: [], hand: [], boardComplete: true, handComplete: true, evidence: ['complete_resource_boundary'] };
    const fact = { factId: 'cannot-upgrade', kind: 'tavern_upgrade_affordability', payload: {
      kind: 'tavern_upgrade_affordability', sequence: 1, sessionId: 'fixture-session', gameRound: step.gameRound, phase: 'recruit', data } };
    const stream = projection(room, step.playerId, [fact]);
    return withEngine(room, [stream], { type: 'record_formal_upgrade_affordability', requestId: request.id,
      playerId: step.playerId, gameRound: step.gameRound, evidenceFactIds: ['cannot-upgrade'] });
  } else throw new Error(`Unknown decision: ${step.type}`);
  return room;
}

function fact(room, step) {
  if (step.type === 'combat') room.current.combatEvents.push(validateCombatEvent(room, step.value));
  else if (step.type === 'battle') {
    const request = skill(room, step.request);
    room.current.battleReports.push({ ...validateSkillBattleReport(room, request, step.value), id: step.id, status: 'approved' });
  } else if (step.type === 'eliminations') Object.assign(room.current.eliminationRounds, step.value);
  else if (step.type === 'combat-coverage') room.current.ingestCombatLedger = { scope: combatScope(room),
    evaluations: [{ requestId: skill(room, step.request).id, metric: 'kills', verdict: {
      state: step.closed ? 'no_trigger' : 'pending_evidence', window: { closed: step.closed }, evidence: { complete: step.closed } } }] };
  else if (step.type === 'puffer-order') {
    room.current.pufferfishPreviousRankings = Array(8).fill(null);
    room.current.pufferfishPreRankings = step.before;
    if (step.survivors) room.current.rankings = [...step.survivors, ...step.before.filter(id => !step.survivors.includes(id))];
    room.current.rankings = pufferfishSettlementOrder(room, step.before);
  } else if (step.type === 'penalty') {
    room.current.formalExecutionPenalties ??= [];
    room.current.formalExecutionPenalties.push({ playerId: step.playerId, active: true,
      requirement: step.requirement, delta: -3, sourceRequestIds: [skill(room, step.request).id] });
  } else throw new Error(`Unknown fact: ${step.type}`);
}

function call(operation, room) {
  try { return { output: operation(room) }; }
  catch (error) { return { error: { name: error.name, status: error.status ?? null,
    category: gateCategory(error), message: error.message } }; }
}

export function observeLegacy(room) {
  const operations = { calcSettlement, skillNotices, pregamePreparation, postgamePreparation };
  const calls = Object.fromEntries(Object.entries(operations).map(([kind, op]) => [kind, call(op, room)]));
  const settlement = calls.calcSettlement.output;
  const fields = ['targetIds', 'activeTargetIds', 'windowClosed', 'originalTargetIds', 'awaitingTarget', 'awaitingArmor', 'ineffective', 'immune',
    'effectRound', 'effectStartRound', 'reflectionRequestIds', 'reflected', 'reflectionCount', 'restrictionReversals'];
  const effects = {}, requests = {};
  for (const request of room.current.skills.filter(s => s.kind !== 'copy')) {
    const effect = runtimeSkillEffect(room, request);
    const view = Object.fromEntries(fields.map(key => [key, effect[key] ?? null]));
    const owner = request.actorType === 'god' ? 'god' : request.playerId;
    effects[request.id] = view; effects[owner] = view;
    requests[request.id] = { executionConfirmed: request.executionConfirmed === true,
      executionStatus: request.executionStatus ?? null, evidenceRevision: request.evidenceRevision ?? 0,
      lionTargetId: request.lionTargetId ?? null, foxClosed: !!request.foxWindow?.closedAt };
  }
  const traces = settlement?.trace ?? [];
  const traceRequestCounts = Object.fromEntries(room.current.skills.map(s => [s.id, traces.filter(t => t.requestId === s.id).length]));
  const rewards = traces.filter(t => t.reflectionReward).map(({ requestId, playerId, delta, reflectedRequestId,
    nonScoreReflection = false, finalAveragingReward = false, combatEventId = null }) => ({
      requestId, playerId, delta, reflectedRequestId, nonScoreReflection, finalAveragingReward, combatEventId }));
  return { room: structuredClone(room), calls, value: { scores: Object.fromEntries((settlement?.results ?? []).map(({ playerId, rank, baseScore, skillScore, adjustment, penaltyScore, finalScore }) => [playerId, { rank, baseScore, skillScore, adjustment, penaltyScore, finalScore }])),
    effects, requests, rewards, traceRequestCounts, settlementError: calls.calcSettlement.error ?? null,
    puffer: pufferfishExplosions(room).map(({ event, protectedPlayerIds, reversed }) => ({ eventId: event.id, protectedPlayerIds, reversed })),
    finalRound: finishedGameRoundFor(room) ?? null,
    upgradeAssessments: (room.current.formalUpgradeAssessments ?? []).map(({ playerId, gameRound, canUpgrade, shortfall, acceptedCannotUpgrade }) => ({ playerId, gameRound, canUpgrade, shortfall, acceptedCannotUpgrade })),
    executionEvidence: (room.current.formalExecutionEvidence ?? []).map(({ playerId, gameRound, requirement, verdict, details }) => ({ playerId, gameRound, requirement, verdict, cannotUpgrade: details?.cannotUpgrade ?? false })) } };
}

export function runLegacyScenario(scenario) {
  let room = initialRoom(scenario); activate(room);
  const checkpoints = [];
  for (const step of scenario.steps) {
    if (step.op === 'declare') declare(room, step);
    else if (step.op === 'fact') fact(room, step);
    else if (step.op === 'decide') room = decide(room, step);
    else if (step.op === 'check') checkpoints.push({ id: step.id, expected: step.expected, ...observeLegacy(room) });
    else throw new Error(`Unknown scenario operation: ${step.op}`);
  }
  return checkpoints;
}
