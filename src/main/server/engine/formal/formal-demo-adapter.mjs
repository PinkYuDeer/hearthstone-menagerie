import { combatRegistrationRecords, combatRegistrationRequirements } from "#server/ingest/combat/ingest-combat-display.mjs";
import { createHash } from 'node:crypto';
import { projectFormalAnimalAutomation } from "./formal-animal-automation.mjs";
import { validateFormalFields } from "./formal-automation.mjs";
import { formalFinalPlacements } from "./formal-final-placements.mjs";
import { canConfirmAfterElimination } from "./formal-native-context.mjs";
import { formalPregameReadiness, formalPregameChoiceDigest } from "./formal-pregame-readiness.mjs";
import { registrationOwnedBy, visibleRegistrationRequirement, visibleRegistrationRecord } from "./formal-registration-visibility.mjs";
import { demoSelectionPreviews } from "#server/tournament/demo-selection-previews.mjs";
import { projectRoomLiveStage } from "#server/ingest/integration/ingest-live-stage.mjs";
import { projectHeroSelectionVisibility } from "#server/engine/hero-selection-visibility.mjs";
import { ingestTavernUpgradeAnimalKey } from "#server/ingest/rules/ingest-tavern-upgrade-rule.mjs";
import { runtimeSkillEffect } from "#server/engine/skills.mjs";
import { RULES_VERSION } from "#server/engine/rules-version.mjs";
import { openingRegistrationRecords, openingRegistrationRequirements } from "#server/ingest/integration/ingest-registration-display.mjs";
import { settlementReviewCurrentValue, settlementRegistrationRecords, settlementRegistrationRequirements } from "#server/ingest/settlement/ingest-settlement-display.mjs";
import { lionRegistrationRecords, lionRegistrationRequirements } from "#server/ingest/rules/ingest-lion-display.mjs";
import { DEMO_MANUAL_FACT_ACTIONS, demoManualFactRequirements, demoManualFactRecords,
  applyDemoManualFact } from "./formal-demo-manual-facts.mjs";
import { projectDemoEarlyGameEnd, applyDemoEarlyGameEnd } from "./formal-demo-early-end.mjs";

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const playersFor = room => room.players.filter(p => !p.managed && (p.membership ?? 'active') === 'active' && Number.isInteger(p.seat) && p.seat >= 1 && p.seat <= 8);
const digestFor = room => hash({ round: room.roundNumber, picks: room.current.picks, skills: room.current.skills,
  rankings: room.current.rankings, battles: room.current.battleReports, kills: room.current.combatEvents,
  damage: room.current.damageReports, checks: room.current.postgameCombatChecks });
const blank = () => ({ resolved: {}, receipts: [], reviews: {}, pregameReady: {}, upgradeReviews: {}, executionPenaltyReviews: {}, executionEvidenceReviews: {}, targetConflictReviews: {}, ingestReviews: {}, pangolinExceptions: {} });
const executionConflictKey = item => JSON.stringify([item.requestId,item.playerId,item.gameRound,item.requirement]);
function demoExecutionConflicts(room, saved, viewer) {
  return (room.current.formalExecutionEvidence ?? []).filter(item => item.verdict === 'conflict'
    && (viewer.isJudge || item.playerId === viewer.playerId)
    && saved.executionEvidenceReviews?.[executionConflictKey(item)]?.conflictDigest !== item.conflictDigest)
    .map(item => ({ ...structuredClone(item), simulated: true }));
}
function demoTargetConflicts(room, saved, viewer) {
  if (!viewer.isJudge) return [];
  return (room.current.skills ?? []).flatMap(request => (request.formalTargetConflicts ?? [])
    .filter(item => !item.reviewedAt && saved.targetConflictReviews?.[item.scope]?.digest !== item.digest)
    .map(item => ({ ...structuredClone(item), requestId: request.id,
      roleId: item.roleId ?? Number(request.payload?.copiedRoleId || request.roleId), simulated: true })));
}
function demoIngestReviews(room, saved, viewer, kind) {
  if (!viewer.isJudge) return [];
  const key = { combat: 'ingestCombatReviews', battle: 'ingestBattleReviews', rule: 'ingestRuleReviews', settlement: 'ingestSettlementReviews', lion: 'ingestLionReviews' }[kind];
  const fields = ['id', 'requestId', 'reportType', 'reportId', 'playerId', 'opponentId', 'gameRound',
    'killerId', 'victimId', 'reason', 'digest', 'evidenceDigest', 'status', 'requirement', 'canKeep', 'canUseCurrent', 'currentTargetId', 'previousTargetId', 'version', 'kind', 'recordType', 'recordId', 'state'];
  return (room.current[key] ?? []).filter(item => item.status === 'pending'
    && (kind === 'lion' || item.kind === 'combat_evidence' || saved.ingestReviews?.[JSON.stringify([kind, item.id])]?.digest !== item.digest))
    .map(item => ({ ...Object.fromEntries(fields.filter(field => item[field] !== undefined).map(field => [field, structuredClone(item[field])])),
      ...(kind === 'settlement' && settlementReviewCurrentValue(room, item) ? { currentValue: settlementReviewCurrentValue(room, item) } : {}),
      ...(item.currentCounts ? { currentCounts: Object.fromEntries(['selfCount', 'opponentCount', 'opponentId', 'notApplicable']
        .filter(field => item.currentCounts[field] !== undefined).map(field => [field, structuredClone(item.currentCounts[field])])) } : {}), simulated: true }));
}
function demoPangolinExceptions(room, saved, viewer) {
  if (!viewer.isJudge) return [];
  return (room.current.formalExecutionEvidence ?? []).map(item => {
    const current = item.currentIngestEvidence;
    return current ? { ...item, details: { ...item.details, evidenceDigest: current.digest, observedCount: current.observedCount,
      boardComplete: current.boardComplete, windowClosed: current.windowClosed }, currentRequirement: current.requirement,
      currentState: current.state } : item;
  }).filter(item => item.requirement === 'play_minion'
    && (!item.currentState || ['satisfied', 'violated'].includes(item.currentState))
    && (!item.currentRequirement || item.currentRequirement === 'play_minion')
    && ['satisfied', 'violation'].includes(item.verdict) && item.details?.boardComplete === true
    && item.details.windowClosed === true && item.details.observedCount === 0 && item.details.evidenceDigest)
    .map(item => {
      const record = { requestId: item.requestId, playerId: item.playerId, gameRound: item.gameRound,
        requirement: item.requirement, verdict: item.verdict, details: { boardComplete: true, windowClosed: true,
          observedCount: 0, evidenceDigest: item.details.evidenceDigest, cannotPlay: item.details.cannotPlay === true } };
      const decision = saved.pangolinExceptions?.[executionConflictKey(item)];
      if (decision?.evidenceDigest === item.details.evidenceDigest) record.details.cannotPlay = decision.cannotPlay;
      return record;
    });
}
// Isolated teaching snapshots. They are derived only from the demo request and
// synthetic cards below; no collector, account wallet or real score is changed.
function demoUpgradeAssessments(room, players, saved, viewer) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return [];
  const ruleRoom = { ...room, current: { ...room.current, rulesVersion: room.current.rulesVersion ?? RULES_VERSION } };
  return (room.current.skills ?? []).filter(request => request.status === 'approved'
    && ingestTavernUpgradeAnimalKey(ruleRoom, request)).flatMap(request => {
    const animalKey = ingestTavernUpgradeAnimalKey(ruleRoom, request);
    const gameRound = Number(request.payload?.effectiveRound);
    if (!Number.isInteger(gameRound) || gameRound < 1) return [];
    const effect = runtimeSkillEffect(room, request);
    const mustUpgrade = person => effect.targetIds.includes(person.id)
      && (animalKey === 'rabbit') !== (effect.restrictionReversals?.some(item => item.targetId === person.id && item.reversed) === true);
    const target = players.find(person => person.id === request.playerId && mustUpgrade(person)) || players.find(mustUpgrade);
    if (!target || !viewer.isJudge && viewer.playerId !== target.id) return [];
    const example = (room.current.formalUpgradeAssessments ?? []).find(item => item.requestId === request.id
      && item.playerId === target.id && item.gameRound === gameRound);
    const evidenceDigest = example?.currentIngestEvidence?.digest || example?.evidenceDigest
      || hash({ request, targetId: target.id, gameRound, example: example ?? null });
    const stored = saved.upgradeReviews?.[`${request.id}:${target.id}:${gameRound}`];
    const review = stored?.evidenceDigest === evidenceDigest ? stored : null;
    return [{ requestId: request.id, playerId: target.id, gameRound, trigger: 'trinket_selection_completed',
      canUpgrade: false, upgradeCost: 10, availableCoins: 2,
      boardMinionCount: 1, handMinionCount: 1, coinSpellCount: 0, bloodCoinSpellCount: 0, corruptedCoinSpellCount: 1, shortfall: 4,
      board: [{ entityId: 91001, cardId: 'BGS_004', name: '演示随从', cardType: 'MINION', zone: 'PLAY', attack: 2, health: 3 }],
      hand: [{ entityId: 91002, cardId: 'BGS_004', name: '演示手牌随从', cardType: 'MINION', zone: 'HAND', keywordFlags: '10000' },
        { entityId: 91003, cardId: 'BG36_303', name: '腐蚀的铸币', cardType: 'BATTLEGROUND_SPELL', zone: 'HAND' }],
      ...(example ? structuredClone(example) : {}), evidenceDigest,
      acceptedCannotUpgrade: review?.acceptedCannotUpgrade ?? example?.acceptedCannotUpgrade ?? true,
      ...(review ? { reviewedAt: 'demo-review', reviewNote: review.note } : {}), simulated: true }];
  });
}
function demoExecutionPenalties(room, players, saved, viewer) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return [];
  return (room.current.skills ?? []).filter(request => request.status === 'approved'
    && Number(request.payload?.copiedRoleId || request.roleId) === 10 && request.kind !== 'copy').flatMap(request => {
    const target = players.find(person => person.id === request.payload?.targetId);
    if (!target || !viewer.isJudge && viewer.playerId !== target.id) return [];
    const id = `demo-fox:${request.id}:${target.id}`, review = saved.executionPenaltyReviews?.[id] ?? saved.foxPenaltyReviews?.[id];
    const conflict = (room.current.formalExecutionEvidence ?? []).find(item => item.requestId === request.id
      && item.playerId === target.id && item.requirement === 'maximum_six_minions' && item.verdict === 'conflict');
    const conclusion = conflict && saved.executionEvidenceReviews?.[executionConflictKey(conflict)];
    const unresolved = conflict && conclusion?.conflictDigest !== conflict.conflictDigest;
    return [{ id, roleId: 10, playerId: target.id, gameRound: Number(request.payload?.effectiveRound) || 6,
      requirement: 'maximum_six_minions', delta: -3, active: unresolved ? false : review?.active ?? (conclusion ? conclusion.verdict === 'violation' : true),
      sourceRequestIds: [request.id], reviews: review ? [{ note: review.note }] : [], simulated: true }];
  });
}
// Independent teaching values, never reconstructed from an account or capture.
// Every perspective renders these through the production roster component.
function demoRosterStatus(room, players) {
  if (!['playing', 'postgame', 'settlement'].includes(room.phase)) return { players: [] };
  const finished = room.phase !== 'playing';
  return { gameRound: finished ? 12 : 6, players: players.map((player, index) => {
    const final = (room.current.rankings ?? []).indexOf(player.id) + 1;
    const gameRank = finished && final > 0 ? final : index + 1;
    return { playerId: player.id, gameRank, leaderboardPlace: gameRank, leaderboardPlaceRound: finished ? 12 : 6,
      eliminated: finished ? gameRank > 1 : index >= 6,
      health: finished && gameRank > 1 || !finished && index >= 6 ? 0 : 30 - index * 3,
      armor: index % 3, tavernTier: finished ? 6 : 4,
      heroCardId: index === 0 ? 'BG35_HERO_001' : 'BG20_HERO_201',
      heroPowerCardId: index === 0 ? 'TB_BaconShop_HP_080' : 'BG20_HERO_201p',
      heroName: index === 0 ? '吉恩，狼人国王' : '沃金', heroPowerName: index === 0 ? '克尔苏加德的猫' : '灵魂互换',
      heroPowers: index === 0
        ? [{ dbId: 63320, cardId: 'TB_BaconShop_HP_080' }, { dbId: 117410, cardId: 'BG31_HERO_005p' }]
        : [{ dbId: 71464, cardId: 'BG20_HERO_201p' }],
      lesserTrinketDbId: index % 2 === 0 ? 112397 : 0, greaterTrinketDbId: finished && index % 2 === 0 ? 130838 : 0,
      darkGifts: index % 3 === 0 ? [{ cardId: 'BG36_MidGameEffect_000t13', count: 1 }] : [],
      darkGiftsUnknown: false, darkGiftsRound: finished ? 12 : 6,
      ...(index === 0 ? { tribe: { tribe: 'BEAST', count: 4 }, tribeRound: finished ? 12 : 6 } : {}),
      nativeTribe: { state: index % 3 === 1 ? 'mixed' : index % 3 === 2 ? 'unknown' : 'single',
        tribe: index % 3 === 0 ? 'BEAST' : null, ...(index % 3 === 0 ? { count: 4 } : {}),
        source: 'native_summary', sourceRound: null, observedRound: finished ? 12 : 6,
        firstObservedAt: '2026-11-03T00:00:00Z', changedObservedAt: '2026-11-03T00:00:00Z', observedAt: '2026-11-03T00:00:00Z' },
      ...(index === 1 ? { questRewards: [{ source: 'quest', dbId: 95867, cardId: 'BG24_Reward_350', completed: finished }] } : {}) };
  }) };
}
function scope(room, state = {}) {
  if (!room?.current || !Array.isArray(room.players) || !Number.isInteger(room.roundNumber) || !object(state)) fail(400, '演示记录范围无效');
  const saved = state.rounds?.[room.roundNumber];
  return { digest: digestFor(room), saved: object(saved) ? { ...blank(), ...saved } : blank() };
}
function requirementsFor(room, saved, digest) {
  const projected = projectFormalAnimalAutomation({ room, projections: [] });
  const requirements = combatRegistrationRequirements(room, lionRegistrationRequirements(room, settlementRegistrationRequirements(room, openingRegistrationRequirements(room, projected.requirements))))
    .filter(r => r.kind !== 'declaration' && saved.resolved[r.key] !== digest);
  return demoManualFactRequirements(room, saved, formalFinalPlacements(room, requirements).requirements);
}

// Simulated Battlegrounds lobby party built from the demo's own seats: seat 1
// hosts, a friend shows a full BattleTag and the rest show only the in-game
// name, as non-friends do. Ratings follow the production judge-only rule.
function demoParty(room, players, viewer) {
  if (['postgame', 'settlement', 'finished'].includes(room.phase) || !players.length
    || !(viewer.isJudge || players.some(player => player.id === viewer.playerId))) return null;
  return { reporterPlayerId: players[0].id, simulated: true, members: players.slice(0, 8).map((player, index) => {
    const fullTag = index < 2 && /#\d+$/.test(player.name);
    return { slot: index, status: index === 0 ? 'leader' : 'joined', readied: false,
      name: fullTag ? player.name : player.name.replace(/#\d+$/, ''), fullTag, playerId: player.id,
      ...(viewer.isJudge ? { duosRating: 6000 + (player.seat * 397) % 2500 } : {}) };
  }) };
}

/** Demo-only read model. It consumes only the independent demonstration room,
 * never a capture, account store, wallet, engine action, timer or database. */
export function projectFormalDemoCompanion({ room, state = {}, viewer = {}, mode = null, matchmakingStart = null, now = Date.now() } = {}) {
  const { saved, digest } = scope(room, state), players = playersFor(room);
  const own = item => registrationOwnedBy(item,viewer);
  // Independent demo clock/data; real captures and account assets are absent.
  const elapsed = room.phase === 'playing' && matchmakingStart?.roundNumber === room.roundNumber
    && !(room.current.rankings ?? []).some(Boolean) ? now - matchmakingStart.at : Infinity;
  const stage = elapsed >= 0 && elapsed < 3600 ? ['matching', 'connecting', 'waiting_hero_selection'][Math.floor(elapsed / 1200)] : null;
  const connecting = stage !== null;
  const initialHeroes = elapsed >= 3600 && elapsed < 14600;
  const requirements = requirementsFor(room, saved, digest).map(r=>visibleRegistrationRequirement(r,viewer)).filter(Boolean).map(r => r.shared ? { ...r,
    canComplete: viewer.isJudge || players.some(p => p.id === viewer.playerId),
    manualPlayerIds: r.missingPlayerIds.filter(id => viewer.isJudge || id === viewer.playerId) } : { ...r, canConfirmAfterElimination: canConfirmAfterElimination(room, r) });
  const result = { enabled: true, simulated: true, tutorialMode: ['player', 'judge'].includes(mode) ? mode : null,
    connections: players.slice(0, 1).map(player => ({ playerId: player.id, connected: true, verified: true })),
    party: demoParty(room, players, viewer),
    matchmaking: stage ? { stage, roomId: room.id, roundNumber: room.roundNumber, simulated: true } : null,
    connectedSources: 0, acceptedSources: 0, ownCapture: 'missing', rosterStatus: connecting || initialHeroes ? { players: [] } : demoRosterStatus(room, players),
    coinCaps: connecting || initialHeroes ? [] : players.filter(player => viewer.isJudge || player.id === viewer.playerId).map((player, index) => ({
      playerId: player.id, coinCap: player.id === players[0]?.id ? 18 : 10 + index,
      gameRound: ['postgame', 'settlement', 'finished'].includes(room.phase) ? 12 : 5,
      final: ['postgame', 'settlement', 'finished'].includes(room.phase),
      state: ['postgame', 'settlement', 'finished'].includes(room.phase) ? 'final' : 'observed', source: 'ingest' })),
    selectionPreviews: connecting ? { roomId: room.id, roundNumber: room.roundNumber, players: [], simulated: true }
      : demoSelectionPreviews(initialHeroes ? { ...room, phase: 'pregame' } : room, viewer),
    registrations: [formalFinalPlacements(room).registration, ...openingRegistrationRecords(room), ...settlementRegistrationRecords(room), ...lionRegistrationRecords(room), ...combatRegistrationRecords(room), ...demoManualFactRecords(room, saved)]
      .map(item => visibleRegistrationRecord(item, viewer)).filter(Boolean),
    requirements, earlyGameEndConfirmation: projectDemoEarlyGameEnd(room, saved, viewer),
    manualReceipts: saved.receipts.filter(own).map(item => structuredClone(item)),
    upgradeAssessments: demoUpgradeAssessments(room, players, saved, viewer),
    executionPenalties: demoExecutionPenalties(room, players, saved, viewer),
    executionConflicts: demoExecutionConflicts(room, saved, viewer), targetConflicts: demoTargetConflicts(room, saved, viewer),
    ingestCombatReviews: demoIngestReviews(room, saved, viewer, 'combat'), ingestBattleReviews: demoIngestReviews(room, saved, viewer, 'battle'),
    ingestRuleReviews: demoIngestReviews(room, saved, viewer, 'rule'),
    ingestSettlementReviews: demoIngestReviews(room, saved, viewer, 'settlement'),
    ingestLionReviews: demoIngestReviews(room, saved, viewer, 'lion'),
    pangolinExceptions: demoPangolinExceptions(room, saved, viewer),
    issues: [], reviewRequired: false,
    pregameReady: formalPregameReadiness(room, saved.pregameReady),
    review: { confirmedPlayerIds: players.filter(p => saved.reviews[p.id] === digest).map(p => p.id),
      neededPlayerIds: players.filter(p => saved.reviews[p.id] !== digest).map(p => p.id) } };
  const startedAt = matchmakingStart?.at ?? 0;
  const observedAt = new Date(startedAt + (connecting ? Math.floor(elapsed / 1200) * 1200 : initialHeroes ? 3600 : 14600)).toISOString();
  if (['postgame', 'settlement', 'finished'].includes(room.phase)) result.gameOver = { at: observedAt, simulated: true };
  const preview = { ...result, roomRound: room.roundNumber,
    rosterStatus: { ...result.rosterStatus, observedAt },
    ...(initialHeroes || room.phase === 'pregame' ? { gameUuid: 'demo-only-game' } : {}) };
  result.liveStage = projectRoomLiveStage({ ...room, formalCompanion: preview }, {
    matchmaking: stage ? [{ playerId: players[0]?.id ?? 'demo-only', matchmaking: {
      stage, attemptId: 'demo-only-match', observedAt } }] : [],
    selections: initialHeroes || room.phase === 'pregame' ? [{ selections: { events: [{
      sessionId: 'demo-only-game', gameRound: 0, phase: 'hero_selection', observedAt
    }] } }] : []
  }, null, now)?.value ?? null;
  return projectHeroSelectionVisibility(result, viewer, { phase: room.phase });
}

/** Rehearse receipt-only forms using an isolated value state. Lion target
 * reviews instead go through DemoRooms and its isolated domain engine. */
export function applyFormalDemoCompanion({ room, state = {}, viewer = {}, payload = {}, mode = null } = {}) {
  const { saved, digest } = scope(room, state), players = playersFor(room);
  if (!object(payload)) fail(400, '演示补录无效');
  if (payload.note !== undefined && (typeof payload.note !== 'string' || payload.note.length > 500)) fail(400, '核对说明最多500字');
  payload = { ...payload, note: payload.note?.trim() ?? '' };
  const participant = !viewer.isJudge && players.some(p => p.id === viewer.playerId);
  if (!viewer.isJudge && !participant) fail(403, '请使用当前演示选手或裁判视角');
  if (['ingest_lion_review', 'ingest_combat_evidence_review'].includes(payload.type)) {
    if (!viewer.isJudge || !['judge', 'test'].includes(mode)) fail(403, '仅演示裁判可复核狮子证据');
    fail(409, '狮子复核须通过隔离演示房间的正式领域动作');
  }
  const next = structuredClone(state); next.rounds ??= {};
  const round = structuredClone(saved);
  if (payload.type === 'review_early_game_end') {
    round.demoEarlyGameEnd = applyDemoEarlyGameEnd({ room, saved, viewer, mode, payload, fail });
  } else if (DEMO_MANUAL_FACT_ACTIONS.has(payload.type)) {
    round.manualFacts = applyDemoManualFact({ room, saved, viewer, mode, payload, fail });
  } else if (payload.type === 'pangolin_exception') {
    if (!viewer.isJudge) fail(403, '仅演示裁判可核对无法上怪例外');
    if (Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'playerId', 'gameRound', 'evidenceDigest', 'cannotPlay', 'note'].includes(key))
        || typeof payload.cannotPlay !== 'boolean' || typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请填写实际能力核对与说明');
    const record = demoPangolinExceptions(room, saved, viewer).find(item => item.requestId === payload.requestId
      && item.playerId === payload.playerId && item.gameRound === payload.gameRound && item.details.evidenceDigest === payload.evidenceDigest);
    if (!record) fail(409, '演示开战事实已更新');
    round.pangolinExceptions ??= {};
    round.pangolinExceptions[executionConflictKey(record)] = { evidenceDigest: payload.evidenceDigest,
      cannotPlay: payload.cannotPlay, note: payload.note.trim() };
  } else if (['ingest_combat_review', 'ingest_battle_review', 'ingest_rule_review', 'ingest_settlement_review'].includes(payload.type)) {
    if (!viewer.isJudge) fail(403, '仅演示裁判可复核战斗证据');
    const settlement = payload.type === 'ingest_settlement_review';
    const rule = settlement || payload.type === 'ingest_rule_review';
    if (Object.keys(payload).some(key => !['type', 'revision', 'reviewId', 'digest', rule ? 'decision' : 'approved', 'note'].includes(key))) fail(400, '战斗证据复核包含未知字段');
    if ((rule ? !['keep', 'withdraw', 'use_current'].includes(payload.decision) : typeof payload.approved !== 'boolean') || typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请选择裁决并填写复核说明');
    const kind = settlement ? 'settlement' : rule ? 'rule' : payload.type === 'ingest_combat_review' ? 'combat' : 'battle';
    const review = demoIngestReviews(room, saved, viewer, kind).find(item => item.id === payload.reviewId && item.digest === payload.digest);
    if (!review) fail(409, '演示战斗证据已更新');
    if (rule && payload.decision === 'keep' && review.canKeep !== true) fail(409, '原声明或作用目标已失效，只可撤销');
    if (rule && payload.decision === 'use_current' && (!settlement && review.requirement !== 'peacock_opening_counts' || review.canUseCurrent !== true)) fail(409, '当前证据尚不能自动登记');
    round.ingestReviews ??= {};
    round.ingestReviews[JSON.stringify([kind, review.id])] = { digest: review.digest,
      ...(rule ? { decision: payload.decision } : { approved: payload.approved }), note: payload.note.trim() };
  } else if (payload.type === 'upgrade_review') {
    if (!viewer.isJudge || typeof payload.acceptedCannotUpgrade !== 'boolean') fail(403, '仅演示裁判可核对升本条件');
    if (Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'playerId', 'gameRound', 'evidenceDigest', 'acceptedCannotUpgrade', 'note'].includes(key))) fail(400, '升本能力复核包含未知字段');
    if (typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请填写复核说明');
    const assessment = demoUpgradeAssessments(room, players, saved, viewer).find(item => item.requestId === payload.requestId
      && item.playerId === payload.playerId && item.gameRound === payload.gameRound && item.evidenceDigest === payload.evidenceDigest);
    if (!assessment || assessment.canUpgrade !== false || assessment.currentIngestEvidence
      && (assessment.currentIngestEvidence.canUpgrade !== false || ['conflict', 'not_applicable'].includes(assessment.currentIngestEvidence.state))) fail(409, '演示升本快照已更新');
    round.upgradeReviews ??= {};
    round.upgradeReviews[`${payload.requestId}:${payload.playerId}:${payload.gameRound}`] = { evidenceDigest: payload.evidenceDigest, acceptedCannotUpgrade: payload.acceptedCannotUpgrade,
      note: payload.note.trim() };
  } else if (payload.type === 'execution_evidence_review') {
    if (!viewer.isJudge) fail(403, '仅演示裁判可复核执行冲突');
    if (Object.keys(payload).some(key => !['type','revision','requestId','playerId','gameRound','requirement','conflictDigest','verdict','details','note'].includes(key))) fail(400, '执行复核包含未知字段');
    if (typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请填写执行复核说明');
    const conflict = demoExecutionConflicts(room, saved, viewer).find(item => executionConflictKey(item) === executionConflictKey(payload)
      && item.conflictDigest === payload.conflictDigest);
    if (!conflict) fail(409, '演示执行冲突已更新');
    const details = payload.details;
    if (!object(details) || Object.keys(details).some(key => !['windowClosed','boardComplete','observedCount','cannotPlay'].includes(key))
      || details.windowClosed !== true || !Number.isSafeInteger(details.observedCount) || details.observedCount < 0 || details.observedCount > 7) fail(400, '请核对完整开战随从数');
    let violation;
    if (conflict.requirement === 'maximum_six_minions') violation = details.observedCount > 6;
    else {
      if (!['play_minion','do_not_play_minion'].includes(conflict.requirement) || details.boardComplete !== true
          || details.cannotPlay !== undefined && typeof details.cannotPlay !== 'boolean'
          || details.cannotPlay === true && (details.observedCount !== 0 || conflict.requirement !== 'play_minion')) fail(400, '请核对完整开战阵容与无法上怪例外');
      violation = conflict.requirement === 'play_minion' ? details.observedCount === 0 && details.cannotPlay !== true : details.observedCount > 0;
    }
    if (payload.verdict !== (violation ? 'violation' : 'satisfied')) fail(400, '复核结论与实际执行不一致');
    round.executionEvidenceReviews ??= {};
    round.executionEvidenceReviews[executionConflictKey(conflict)] = { conflictDigest: payload.conflictDigest,
      verdict: payload.verdict, details: structuredClone(details), note: payload.note.trim() };
  } else if (payload.type === 'target_conflict_review') {
    if (!viewer.isJudge) fail(403, '仅演示裁判可核对技能目标差异');
    if (Object.keys(payload).some(key => !['type','revision','requestId','scope','digest','confirmed','note'].includes(key))) fail(400, '目标核对仅确认当前登记');
    if (payload.confirmed !== true || typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请确认当前登记并填写核对说明');
    const conflict = demoTargetConflicts(room, saved, viewer).find(item => item.requestId === payload.requestId
      && item.scope === payload.scope && item.digest === payload.digest);
    if (!conflict) fail(409, '演示技能目标差异已更新');
    round.targetConflictReviews ??= {};
    round.targetConflictReviews[conflict.scope] = { digest: conflict.digest, note: payload.note.trim() };
  } else if (['execution_penalty_review', 'fox_penalty_review'].includes(payload.type)) {
    if (!viewer.isJudge || typeof payload.active !== 'boolean') fail(403, '仅演示裁判可核对违规扣分');
    if (typeof payload.note !== 'string' || payload.note.length > 500) fail(400, '请填写罚分复核说明');
    if (!demoExecutionPenalties(room, players, saved, viewer).some(item => item.id === payload.penaltyId)) fail(409, '演示扣分记录已更新');
    round.executionPenaltyReviews ??= {};
    round.executionPenaltyReviews[payload.penaltyId] = { active: payload.active, note: payload.note.trim() };
  } else if (payload.type === 'pregame_ready') {
    if (!participant || room.phase !== 'pregame' || payload.confirmed !== true) fail(409, '请在赛前确认当前演示选手准备');
    const ready = formalPregameReadiness(room, round.pregameReady);
    if (!ready.declinablePlayerIds.includes(viewer.playerId) && !ready.declinedPlayerIds.includes(viewer.playerId))
      fail(409, '只有尚未发动的赛前主动技能可以确认本局不发动');
    round.pregameReady[viewer.playerId] = formalPregameChoiceDigest(room, viewer.playerId);
  } else if (payload.type === 'review') {
    if (!participant || !['postgame', 'settlement'].includes(room.phase)) fail(403, '请由局后演示选手本人核对');
    if (requirementsFor(room, round, digest).some(r => r.shared || r.playerId === viewer.playerId)) fail(409, '请先练习补齐本人的待补信息');
    round.reviews[viewer.playerId] = digest;
  } else if (payload.type === 'complete') {
    const requirement = requirementsFor(room, round, digest).find(r => r.key === payload.requirementKey);
    if (!requirement || !viewer.isJudge && !(requirement.shared && participant) && requirement.playerId !== viewer.playerId) fail(403, '只能练习当前演示身份的待补事项');
    if (!['playing', 'postgame', 'settlement'].includes(room.phase) || payload.complete !== true) fail(409, '请核对演示实际登记后补录');
    let fields;
    if (payload.reportType === 'not_used') {
      if (requirement.kind !== 'declaration' || !['postgame', 'settlement'].includes(room.phase)) fail(409, '仅局后可练习未发动确认');
      fields = [{ name: 'complete', type: 'boolean', const: true }];
    } else if (payload.reportType === 'completion') {
      if (requirement.kind !== 'manual_completion' || ![23, 26, 27].includes(requirement.roleId)) fail(400, '请使用本项事实表单');
      fields = [{ name: 'complete', type: 'boolean', const: true }, ...([26, 27].includes(requirement.roleId) ? [{ name: 'noTrigger', type: 'boolean' }] : [])];
    } else {
      const form = requirement.registrationForms?.find(f => f.reportType === payload.reportType && f.actionType !== 'request_skill');
      if (!form) fail(400, '请使用当前演示表单');
      fields = form.fields;
    }
    const values = validateFormalFields(fields, payload.values, room, requirement.skillRequestId);
    if (values.complete && !['postgame', 'settlement'].includes(room.phase) && !canConfirmAfterElimination(room, requirement)) fail(409, '整局完整性仅在局后练习');
    if (requirement.kind === 'final_placements' && (!viewer.isJudge && values.playerId !== viewer.playerId || !requirement.missingPlayerIds.includes(values.playerId))) fail(403, '只能练习待补的本人名次补录');
    if (values.completed === false) fail(400, '尚未执行不能确认完成');
    const key = hash([requirement.key, payload.reportType, values]);
    if (!round.receipts.some(r => r.key === key)) round.receipts.push({ key, playerId: requirement.shared ? values.playerId : requirement.playerId,
      skillRequestId: requirement.skillRequestId, reportType: payload.reportType, values, source: 'manual', simulated: true });
    const whole = values.complete === true || payload.reportType === 'not_used';
    if (whole || requirement.kind !== 'manual_completion') round.resolved[requirement.key] = digest;
  } else fail(400, '演示记录不支持此操作');
  next.rounds[room.roundNumber] = round;
  return { state: next, projection: projectFormalDemoCompanion({ room, state: next, viewer, mode }) };
}
