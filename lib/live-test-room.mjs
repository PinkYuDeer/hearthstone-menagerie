import { createHash, randomUUID } from 'node:crypto';
import { cleanBattleTag, isBattleTag } from './battletag.mjs';
import { ROLE_NAMES } from './skills.mjs';
import { TournamentError } from './tournament.mjs';
import { terminalLeaderboardProof } from './live-test-rankings.mjs';

export const LIVE_TEST_ROLES = Object.freeze([23, 2, 5, 11, 20, 4, 12, 19]);

const requireLiveTest = room => {
  if (!room?.liveTest?.ownerPlayerId) throw new TournamentError('这不是实际游戏测试房间', 409);
  return room;
};

const plainObject = value => value && typeof value === 'object' && !Array.isArray(value);
const displayText = value => typeof value === 'string' ? value : null;
const observedNumber = value => Number.isFinite(value) ? value : null;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const friendlyIssue = value => {
  const code = String(value).split(':')[0];
  const messages = {
    invalid_fact: '有一条采集记录格式不完整，暂未用于自动登记。',
    invalid_event_envelope: '有一条采集记录缺少必要资料，暂未用于自动登记。',
    historical_fact_rejected: '检测到历史游戏记录，已保留在本次测试之外。',
    event_sequence_conflict: '采集记录顺序存在冲突，请核对后继续。',
    missing_session_id: '尚未确认这条记录属于哪一局游戏。',
    missing_create_game: '缺少本局开始记录，正在等待完整游戏资料。',
    player_identity_conflict: '有一名玩家的战网名存在冲突，正在等待核对。',
    player_account_conflict: '有一名玩家的游戏身份存在冲突，正在等待核对。',
    coverage_gap: '采集资料出现缺口，受影响的战斗与名次需要核对。',
    invalid_game_round: '有一条游戏回合记录不一致，暂未采用。',
    game_round_regression: '检测到较早的游戏回合记录，当前进度已保留。',
    invalid_battle_round: '有一场战斗的回合资料不一致，暂未计分。',
    spectating_session_rejected: '检测到观战资料，请切回本人实际参与的游戏。',
    local_identity_conflict: '尚未确定本人在本局中的唯一身份，请核对游戏账号。',
    local_identity_changed: '本局观察身份发生变化，请核对后重新开始测试。',
    foreign_session: '收到另一局的记录，已隔离保存并等待对应对局同步。',
    stream_changed_reset_required: '采集来源已变化，正在等待对应对局的独立记录。',
    owner_battletag_mismatch: '观测到的战网 ID 与测试账户不同，请核对当前游戏账号。',
    no_available_test_seat: '本局出现额外玩家身份，暂时无法匹配测试席位。',
    placement_conflict: '有两名玩家的实际名次发生冲突，请核对最终结果。',
    elimination_conflict: '出局记录与存活状态不一致，请核对实际结果。',
  };
  return messages[code] ?? (/\p{Script=Han}/u.test(String(value)) ? String(value)
    : '有一条观测资料需要核对，暂未用于自动登记。');
};

/**
 * Internal factory: the caller must authenticate accountName before handing the
 * returned owner session to a browser. Managed sessions are domain actors, not
 * registered accounts, and their names deliberately cannot be BattleTags.
 * Persistence and the formal-history exclusion belong to the server transaction.
 */
export function createLiveTestRoom(engine, { accountName, simulationSeating = false } = {}) {
  const name = cleanBattleTag(accountName).normalize('NFC');
  const createdTokens = [];
  let roomId;
  const session = (name, role, managed = false) => {
    const actor = engine.createSession({ name, role });
    createdTokens.push(actor.token);
    if (managed) engine.sessions[actor.token].managed = true;
    return actor;
  };
  try {
    const suffix = randomUUID().slice(0, 8);
    const judge = session(`测试裁判·${suffix}`, 'judge', true);
    const owner = session(name, 'player');
    const bots = LIVE_TEST_ROLES.slice(1).map((_, index) => session(`测试席${index + 2}·${suffix}`, 'player', true));
    let room = engine.createRoom(judge.token, { title: '实际游戏测试 · 猫头鹰', plannedRounds: 1 });
    roomId = room.id;
    const action = (actor, type, payload = {}) => {
      room = engine.action(roomId, actor.token, { ...payload, type, revision: engine.getPrivateRoom(roomId).revision });
      return room;
    };
    const actors = [owner, ...bots];
    for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });

    // Only this new test room receives a fixed draw. Subsequent declarations
    // and entering play still run through the original domain validators.
    const initial = engine.getPrivateRoom(roomId);
    const ownerPlayerId = initial.players.find(player => player.sessionToken === owner.token).id;
    const managedPlayerIds = initial.players.filter(player => player.id !== ownerPlayerId).map(player => player.id);
    initial.liveTest = { version: 1, scenario: 'owl-6', ownerPlayerId, ownerAccountName: name,
      managedPlayerIds, gameStarted: false, status: 'waiting_for_game' };
    initial.settings.godWorkflowVersion = 1;
    for (const player of initial.players) player.managed = player.id !== ownerPlayerId;
    if (simulationSeating) {
      initial.title = '日志模拟 · 八席入座';
      initial.liveTest.scenario = 'simulation-8-owls';
      return { roomId, playerId: ownerPlayerId, judgeToken: judge.token, playerToken: owner.token,
        managedPlayerIds: [...managedPlayerIds], room: engine.getRoom(roomId) };
    }
    initial.current.picks = {};
    for (const [index, player] of initial.players.entries()) {
      player.number = player.seat;
      initial.current.picks[player.id] = LIVE_TEST_ROLES[index];
    }
    initial.current.drawStartedAt = new Date().toISOString();
    initial.phase = 'draw';
    action(judge, 'advance');

    const request = (actor, payload) => {
      action(actor, 'request_skill', { payload });
      const skill = room.current.skills.at(-1);
      if (skill.status === 'pending') action(judge, 'resolve_skill', { requestId: skill.id, approved: true });
    };
    request(owner, { gameRound: 6 });
    request(bots[4], { targetId: ownerPlayerId });
    request(bots[5], { targetId: managedPlayerIds[5] });
    request(bots[6], { targetId: ownerPlayerId });
    action(judge, 'start_game');

    return { roomId, playerId: ownerPlayerId, judgeToken: judge.token, playerToken: owner.token,
      managedPlayerIds: [...managedPlayerIds], room, summary: matchSummary(room) };
  } catch (error) {
    // Factory failures must not leave a partial room or orphaned internal actors.
    if (roomId) delete engine.rooms[roomId];
    for (const token of createdTokens) delete engine.sessions[token];
    throw error;
  }
}

// The duplicate animal fixture is private to a workspace simulation. Formal
// room selection and its uniqueness checks continue through the normal engine.
export function assignSimulationOwls(engine, roomId) {
  const room = requireLiveTest(engine.getPrivateRoom(roomId)), meta = room.liveTest;
  if (!meta.simulation || meta.scenario !== 'simulation-8-owls') throw new TournamentError('仅可给模拟准备房分配动物', 403);
  if (meta.simulation.setupState === 'ready') return engine.getRoom(roomId);
  if (meta.simulation.setupState !== 'seating' || room.phase !== 'lobby' || room.players.length !== 8
      || room.players.some(player => !player.sessionToken) || Object.keys(room.current.picks).length
      || meta.automation?.boundSessionId) throw new TournamentError('模拟入座状态已变化，请重新打开模拟房', 409);
  const before = structuredClone(room);
  try {
    for (const player of room.players) {
      player.number = player.seat;
      room.current.picks[player.id] = 23;
    }
    room.current.drawStartedAt = new Date(Date.now() - 8000).toISOString();
    room.current.animalDrawConfirmed = Object.fromEntries(room.players.map(player => [player.id,
      { confirmedAt: new Date().toISOString(), confirmedBy: 'workspace_simulation' }]));
    room.phase = 'draw';
    const act = (token, type, payload = {}) => engine.action(roomId, token,
      { ...payload, type, revision: engine.getPrivateRoom(roomId).revision });
    act(room.judgeSessionToken, 'advance');
    for (const player of room.players) {
      const result = act(player.sessionToken, 'request_skill', { payload: { gameRound: 6 } });
      const skill = result.current.skills.findLast(item => item.playerId === player.id && item.roleId === 23);
      if (skill?.status === 'pending') act(room.judgeSessionToken, 'resolve_skill', { requestId: skill.id, approved: true });
    }
    act(room.judgeSessionToken, 'start_game');
    const ready = engine.getPrivateRoom(roomId);
    ready.title = '日志模拟 · 八只猫头鹰';
    ready.liveTest.simulation.setupState = 'ready';
    ready.liveTest.simulation.assignedAt = new Date().toISOString();
    ready.revision++;
    return engine.getRoom(roomId);
  } catch (error) { engine.rooms[roomId] = before; throw error; }
}

/** Public, token-free status for the test page; accepts private or public rooms. */
export function matchSummary(room) {
  requireLiveTest(room);
  const meta = room.liveTest;
  const managed = new Set(meta.managedPlayerIds ?? []);
  const automation = plainObject(meta.automation) ? meta.automation : {};
  const observations = Object.values(automation.participants ?? {}).filter(plainObject);
  const players = room.players.map(player => {
    const observed = observations.find(item => item.roomPlayerId === player.id) ?? {};
    const fullBattleTag = displayText(observed.fullBattleTag);
    const rank = (room.current.rankings.indexOf(player.id) + 1) || null;
    return { id: player.id, playerId: player.id, name: player.name, seat: player.seat, managed: managed.has(player.id),
      roleId: room.current.picks[player.id], roleName: ROLE_NAMES[room.current.picks[player.id]],
      animalName: ROLE_NAMES[room.current.picks[player.id]],
      displayName: fullBattleTag ?? displayText(observed.displayName ?? observed.name)
        ?? (player.id === meta.ownerPlayerId ? displayText(meta.displayName) ?? player.name : '等待识别的对手'),
      fullBattleTag, observedBattleTag: fullBattleTag,
      health: observedNumber(observed.health), armor: observedNumber(observed.armor), rank,
      ...Object.fromEntries(['heroCardId', 'heroPowerDbId', 'heroPowerCardId', 'heroPowers', 'lesserTrinketDbId', 'greaterTrinketDbId']
        .filter(key => Object.hasOwn(observed, key)).map(key => [key, observed[key]])),
      // A persistent death is useful even before a safe placement boundary is
      // available. Keep the rank unknown until the separate placement proof.
      eliminated: rank != null && rank > 1 || observed.eliminated === true && !!observed.deathEvidenceFactId,
      eliminationStatus: rank != null && rank > 1 ? 'rank_confirmed'
        : observed.eliminated === true && observed.deathEvidenceFactId ? 'observed_rank_pending' : null,
      eliminationRound: room.current.eliminationRounds?.[player.id]
        ?? (observed.eliminated === true ? observed.firstObservedDeathRound ?? null : null) };
  });
  const ownerSkill = (room.current.skills ?? []).find(skill => skill.playerId === meta.ownerPlayerId
    && skill.actorType !== 'god' && skill.roleId === 23 && skill.status === 'approved');
  const battles = Object.entries(automation.battles ?? {}).filter(([, battle]) => plainObject(battle))
    .map(([round, battle]) => {
      const gameRound = observedNumber(battle.gameRound ?? Number(round));
      // Older projections discarded pairing IDs when damage was insufficient
      // to prove a winner. Recover only unanimous observed pairings for display;
      // this does not approve or change any skill report.
      const observedOpponentIds = [...new Set((automation._journal ?? [])
        .filter(fact => fact.kind === 'combat_result' && fact.payload?.sessionId === automation.boundSessionId
          && fact.payload.gameRound === gameRound && fact.payload.data?.localPlayerId === automation.localGamePlayerId)
        .map(fact => fact.payload.data.opponentPlayerId).filter(value => Number.isSafeInteger(value) && value > 0
          && value !== automation.localGamePlayerId))];
      const opponentGamePlayerId = battle.opponentGamePlayerId
        ?? (observedOpponentIds.length === 1 ? observedOpponentIds[0] : null);
      const observedOpponent = observations.find(item => item.gamePlayerId === opponentGamePlayerId);
      const opponentId = displayText(battle.opponentId ?? battle.opponentRoomPlayerId ?? observedOpponent?.roomPlayerId);
      const report = ownerSkill && (room.current.battleReports ?? []).find(item => item.skillRequestId === ownerSkill.id
        && item.status === 'approved' && item.gameRound === gameRound
        && (meta.manualBattleReviews?.[gameRound]?.confirmed || (!opponentId || item.opponentId === opponentId) && (!battle.outcome || item.outcome === battle.outcome)));
      const boundary = ownerSkill?.payload?.gameRound ?? 6;
      const baseDelta = !report ? null : gameRound < boundary && report.outcome === 'loss' ? -0.5
        : gameRound > boundary && report.outcome === 'win' ? 0.5 : 0;
      const finalTrace = report && room.current.skillTrace?.filter(entry => entry.battleReportId === report.id && entry.playerId === meta.ownerPlayerId);
      const skillDelta = report && ['settlement', 'finished'].includes(room.phase) ? (finalTrace ?? []).reduce((sum, entry) => sum + entry.delta, 0) : null;
      return { gameRound,
      opponentId: report?.opponentId ?? opponentId,
      outcome: displayText(report?.outcome ?? battle.outcome),
      status: report ? 'effective' : displayText(battle.status), reportId: report?.id ?? null, skillDelta, baseDelta,
      confirmation: report ? meta.manualBattleReviews?.[gameRound]?.confirmed ? 'human' : 'observed' : null,
      evidenceFactId: displayText(battle.evidenceFactId),
      evidenceFactIds: (battle.evidenceFactIds ?? []).filter(value => typeof value === 'string'),
      pendingReasons: (battle.pendingReasons ?? []).filter(value => typeof value === 'string').map(friendlyIssue),
      skillSummary: report ? baseDelta === 0 ? '本次战斗未触发梦呓加减分'
        : `梦呓条件已确认，基础变化 ${baseDelta > 0 ? '+' : '−'}0.5；免疫、反弹及平分以局后结算为准。` : '等待战斗登记确认',
      opponentName: players.find(player => player.id === (report?.opponentId ?? opponentId))?.displayName
        ?? displayText(observedOpponent?.fullBattleTag)
        ?? displayText(observedOpponent?.name)
        ?? (Number.isSafeInteger(opponentGamePlayerId) ? `玩家 ${opponentGamePlayerId} · 名称待确认` : '对手待确认'),
      hasGap: battle.hasGap === true };
    })
    .sort((a, b) => (a.gameRound ?? 0) - (b.gameRound ?? 0));
  const phase = room.phase === 'finished' || automation.phase === 'complete' ? 'complete'
    : ['hero_selection', 'recruit', 'combat'].includes(automation.phase) ? automation.phase : 'waiting';
  const issueCodes = [...(automation.issues ?? []).filter(value => typeof value === 'string'),
    ...(meta.effectIssues ?? []).map(issue => displayText(issue.message)).filter(Boolean)];
  const identityPending = automation.phase === 'awaiting_local_perspective'
    || automation.identity?.status && !['verified', 'observed_full_battletag'].includes(automation.identity.status)
      && (automation.boundSessionId || automation.gameRound > 0);
  const status = meta.simulation?.setupState === 'seating' ? 'simulation_seating' : room.phase === 'finished' ? 'completed'
    : phase === 'complete' || meta.reviewRequired || automation.reviewRequired || issueCodes.length || battles.some(battle => ['conflict', 'review_required'].includes(battle.status)) ? 'review_required'
    : identityPending ? 'identity_pending' : phase === 'waiting' ? 'waiting_for_game' : 'collecting';
  return { roomId: room.id, joinCode: room.joinCode, title: room.title, roomTitle: room.title,
    gameSessionId: displayText(automation.boundSessionId ?? meta.gameSessionId),
    gameSessionAliases: Object.keys(meta.gameSessionAliases ?? {}),
    ...(meta.simulation ? { simulation: structuredClone(meta.simulation) } : {}),
    playerId: meta.ownerPlayerId, webPath: '/live-test.html?roomId=' + encodeURIComponent(room.id), updatedAt: meta.updatedAt ?? null,
    canReview: automation.ended === true && room.phase !== 'finished',
    phase, tournamentPhase: room.phase,
    revision: room.revision, roundNumber: room.roundNumber,
    ownerPlayerId: meta.ownerPlayerId, gameStarted: meta.gameStarted === true || automation.gameStarted === true
      || typeof automation.boundSessionId === 'string',
    animalName: ROLE_NAMES[room.current.picks[meta.ownerPlayerId]],
    gameRound: observedNumber(automation.gameRound ?? automation.round),
    status,
    skillSummary: displayText(automation.skillSummary) ?? ownerSkill?.summary ?? '',
    players, participants: players, battles,
    issues: [...new Set(issueCodes.map(friendlyIssue))],
    rankings: [...room.current.rankings],
    pendingSkills: (room.current.skills ?? []).filter(skill => skill.status === 'pending').length,
    waitingCollaborations: (room.current.skills ?? []).filter(skill => skill.collaboration
      && !skill.collaboration.completedAt && !skill.collaboration.judgeNotificationConfirmation).length,
    results: structuredClone(room.current.skillResults ?? []), totals: { ...room.totals } };
}

/** On-demand history; never attach the growing ledger to ordinary status polls. */
export function roundRankingsSummary(room) {
  requireLiveTest(room);
  const automation = room.liveTest.automation ?? {};
  const participants = Object.values(automation.participants ?? {}).filter(plainObject);
  const validRank = value => Number.isInteger(value) && value >= 1 && value <= 8 ? value : null;
  const rounds = Object.values(automation.roundRankings ?? {}).filter(frame => plainObject(frame)
    && Number.isInteger(frame.gameRound) && frame.gameRound >= 1 && frame.gameRound <= 100)
    .sort((a, b) => a.gameRound - b.gameRound).map(frame => ({ gameRound: frame.gameRound,
      phases: Object.fromEntries(['recruit', 'combat'].filter(phase => plainObject(frame.phases?.[phase])).map(phase => {
        const source = frame.phases[phase];
        return [phase, { coverage: source.coverage === 'complete' ? 'complete' : 'partial', hasGap: source.hasGap === true,
          evidenceFactIds: (source.evidenceFactIds ?? []).filter(value => typeof value === 'string').slice(0, 24),
          players: (Array.isArray(source.players) ? source.players : []).filter(player => plainObject(player)
            && Number.isSafeInteger(player.gamePlayerId) && player.gamePlayerId > 0).slice(0, 8).map(player => {
            const known = participants.find(item => item.gamePlayerId === player.gamePlayerId);
            return { gamePlayerId: player.gamePlayerId,
              displayName: displayText(known?.fullBattleTag ?? known?.name) ?? `玩家 ${player.gamePlayerId}`,
              placement: validRank(player.placement), finalPlacement: validRank(player.finalPlacement),
              finalPlacementConflict: player.finalPlacementConflict === true,
              health: observedNumber(player.health), eliminated: typeof player.eliminated === 'boolean' ? player.eliminated : null,
              evidenceFactId: displayText(player.evidenceFactId), placementEvidenceFactId: displayText(player.placementEvidenceFactId),
              finalPlacementEvidenceFactId: displayText(player.finalPlacementEvidenceFactId),
              sequence: observedNumber(player.sequence), observedAt: displayText(player.observedAt) };
          }) }];
      })) }));
  return { roomId: room.id, revision: room.revision,
    gameSessionId: displayText(automation.boundSessionId ?? room.liveTest.gameSessionId), rounds };
}

function validateTerminalRankings(room, input) {
  const automation = room.liveTest.automation;
  const accepted = new Set([automation?.boundSessionId, ...(automation?.aliasSessionIds ?? [])].filter(Boolean));
  const journal = automation?._journal;
  const proof = Array.isArray(journal) && terminalLeaderboardProof(journal, { sessionIds: [...accepted] });
  if (!automation?.ended || !accepted.size || input.sessionId != null && !accepted.has(input.sessionId)
      || !proof || input.snapshotFactId !== proof.snapshotFactId || input.endedFactId !== proof.endedFactId
      || input.evidenceFactId !== proof.endedFactId || input.gameRound !== proof.gameRound)
    throw new TournamentError('终局名次需要本局完整的八人终局凭据');
  const participants = Object.values(automation.participants ?? {});
  if (room.players.length !== 8 || participants.length !== 8 || !Array.isArray(input.placements) || input.placements.length !== 8
      || !['verified', 'observed_full_battletag'].includes(automation.identity?.status)
      || automation.bindings?.[automation.localGamePlayerId] !== room.liveTest.ownerPlayerId)
    throw new TournamentError('终局名次尚未完成八名选手的身份映射');
  const gameIds = new Set(proof.players.map(player => player.gamePlayerId));
  const conflicts = new Set(['event_sequence_conflict', 'owner_battletag_mismatch', 'local_identity_changed']);
  if ((automation.issues ?? []).some(value => conflicts.has(value)
      || [...gameIds].some(gameId => ['player_identity_conflict', 'player_account_conflict', 'elimination_conflict']
        .some(prefix => value === `${prefix}:${gameId}`)) || String(value).startsWith('placement_conflict:'))
      || (automation._reviewedEffectKeys ?? []).some(key => key.startsWith(`elimination:${automation.boundSessionId}:`)
        || key.startsWith(`terminal:${automation.boundSessionId}:`)))
    throw new TournamentError('终局名次仍有身份或出局证据冲突，等待核对', 409);

  // Re-derive the earliest death from the selected journal rather than trusting
  // the effect's round or its copy of the participant state.
  const deaths = new Map(), revived = new Set();
  const selected = journal.filter(fact => accepted.has(fact.payload?.sessionId) && fact.payload.historical !== true)
    .sort((a, b) => a.payload.sequence - b.payload.sequence || a.factId.localeCompare(b.factId));
  for (const fact of selected) {
    const data = fact.payload.data;
    const rows = fact.kind === 'player_snapshot' && Array.isArray(data.players) ? data.players
      : fact.kind === 'player_changed' && plainObject(data.after) ? [{ ...data.after, playerId: data.playerId }]
      : fact.kind === 'player_outcome' ? [data] : [];
    for (const row of rows) {
      if (!gameIds.has(row?.playerId)) continue;
      const eliminated = fact.kind === 'player_outcome' ? row.eliminated
        : Number.isFinite(row.health) ? row.health <= 0 : null;
      if (typeof eliminated !== 'boolean') continue;
      if (!eliminated && deaths.has(row.playerId)) revived.add(row.playerId);
      const gameRound = fact.payload.gameRound;
      if (eliminated && !deaths.has(row.playerId) && Number.isInteger(gameRound) && gameRound >= 1 && gameRound <= 100)
        deaths.set(row.playerId, { gameRound, evidenceFactId: fact.factId });
    }
  }
  if (revived.size) throw new TournamentError('终局名次与此前存活或出局状态冲突，等待核对', 409);

  const placements = [], playerIds = new Set(), ranks = new Set(), mappedGameIds = new Set();
  const eliminationRounds = { ...(room.current.eliminationRounds ?? {}) };
  for (const item of input.placements) {
    const proven = plainObject(item) && proof.players.find(player => player.gamePlayerId === item.gamePlayerId);
    const participant = proven && participants.find(player => player.gamePlayerId === item.gamePlayerId);
    const death = proven && deaths.get(item.gamePlayerId);
    const expectedRound = death?.gameRound ?? proof.gameRound;
    const expectedEvidence = death?.evidenceFactId ?? proven?.outcomeFactId;
    if (!proven || !plainObject(participant) || item.rank !== proven.rank
        || !room.players.some(player => player.id === item.playerId) || participant.roomPlayerId !== item.playerId
        || automation.bindings?.[item.gamePlayerId] !== item.playerId || !isBattleTag(participant.fullBattleTag)
        || participant.health !== proven.health || participant.eliminated !== (proven.rank > 1)
        || participant.finalPlacement !== proven.rank
        || playerIds.has(item.playerId) || mappedGameIds.has(item.gamePlayerId) || ranks.has(item.rank)
        || proven.rank > 1 && (!death || death.gameRound > proof.gameRound)
        || proven.rank === 1 && death
        || item.gameRound !== expectedRound || item.evidenceFactId !== expectedEvidence
        || item.placementEvidenceFactId !== proven.outcomeFactId)
      throw new TournamentError('终局名次的选手、名次、淘汰回合或事实凭据不完整');
    const previousRound = eliminationRounds[item.playerId];
    if (previousRound != null && (proven.rank === 1 || previousRound !== expectedRound))
      throw new TournamentError('终局名次不能更改已登记的真实淘汰回合', 409);
    if (proven.rank > 1) eliminationRounds[item.playerId] = expectedRound;
    playerIds.add(item.playerId); mappedGameIds.add(item.gamePlayerId); ranks.add(item.rank);
    placements.push(structuredClone(item));
  }
  if (playerIds.size !== 8 || mappedGameIds.size !== 8 || ranks.size !== 8)
    throw new TournamentError('终局名次必须一次包含八名不同选手的 1–8 名');
  return { placements: placements.sort((a, b) => a.rank - b.rank) };
}

/**
 * Apply only effects already associated with this owner/game by the trusted
 * reducer. The server owns the surrounding persistence transaction. Each effect
 * is atomic even when a domain action after the first one rejects its input.
 */
export function applyLiveTestEffects(engine, roomId, effects = []) {
  requireLiveTest(engine.getPrivateRoom(roomId));
  if (!Array.isArray(effects)) throw new TournamentError('测试房观测效果须为列表');
  for (const effect of effects) {
    const room = engine.getPrivateRoom(roomId);
    const input = plainObject(effect) ? effect : {};
    const sessionId = input.sessionId ?? room.liveTest.automation?.boundSessionId ?? room.liveTest.automation?.sessionId ?? null;
    const id = digest([input.type ?? null, sessionId, input.gameRound ?? null, input.playerId ?? null,
      input.rank ?? null, input.opponentId ?? null, input.outcome ?? null, input.evidenceFactId ?? null,
      ...(input.type === 'terminal_rankings' ? [input.snapshotFactId ?? null, input.endedFactId ?? null,
        Array.isArray(input.placements) ? input.placements.map(item => [item?.playerId ?? null, item?.gamePlayerId ?? null,
          item?.rank ?? null, item?.gameRound ?? null, item?.evidenceFactId ?? null, item?.placementEvidenceFactId ?? null])
          .sort((a, b) => (a[2] ?? 0) - (b[2] ?? 0)) : null] : []),
      ...(input.type === 'review_required' && input.targetType === 'terminal_rankings'
        ? [input.targetType, input.snapshotFactId ?? null, input.endedFactId ?? null] : [])]);
    if (room.liveTest.appliedEffects?.[id]) continue;
    const before = structuredClone(room);
    try {
      if (input.type === 'review_required') {
        if (!['playing', 'postgame'].includes(room.phase))
          throw new TournamentError('本局已进入结算，新的观测冲突等待核对', 409);
        engine.judge(room, engine.session(room.judgeSessionToken));
        const meta = room.liveTest;
        let terminalAudit = null;
        if (input.targetType === 'terminal_rankings') {
          terminalAudit = meta.terminalRankingCorrections?.findLast(item => item.sessionId === sessionId
            && item.snapshotFactId === input.snapshotFactId && item.endedFactId === input.endedFactId
            && item.evidenceFactId === input.previousEvidenceFactId);
          if (!terminalAudit || !Array.isArray(input.placements) || input.placements.length !== 8
              || new Set(input.placements.map(item => item?.playerId)).size !== 8
              || input.placements.some(item => !plainObject(item) || !terminalAudit.placements.some(saved =>
                saved.playerId === item.playerId && saved.gamePlayerId === item.gamePlayerId && saved.rank === item.rank
                  && saved.gameRound === item.gameRound && saved.evidenceFactId === item.evidenceFactId
                  && saved.placementEvidenceFactId === item.placementEvidenceFactId)))
            throw new TournamentError('未找到本房间对应的终局登记，无法撤销其他终局名次', 409);
        }
        meta.effectIssues ??= [];
        meta.effectIssues.push({ id, type: input.type, evidenceFactId: input.evidenceFactId,
          message: '新的对局证据与已登记记录不一致，已暂停该记录，等待局后核对。' });
        meta.reviewRequired = true;
        if (input.targetType === 'skill_battle') {
          for (const report of room.current.battleReports ?? []) if (report.gameRound === input.gameRound && report.playerId === meta.ownerPlayerId && report.status === 'approved') {
            report.status = 'withdrawn'; report.withdrawnAt = new Date().toISOString();
            report.judgeNote = '采集证据出现冲突，等待局后核对';
          }
        } else if (terminalAudit && !terminalAudit.invalidatedAt) {
          const players = new Set(terminalAudit.rankings);
          room.current.rankings = room.current.rankings.map(playerId => players.has(playerId) ? null : playerId);
          for (const playerId of players) delete room.current.eliminationRounds[playerId];
          room.current.autoWinnerId = null;
          terminalAudit.invalidatedAt = new Date().toISOString();
          terminalAudit.invalidationEvidenceFactId = input.evidenceFactId;
          terminalAudit.invalidationRevision = room.revision + 1;
        } else if (input.targetType === 'elimination' && typeof input.playerId === 'string') {
          const index = room.current.rankings.indexOf(input.playerId);
          if (index >= 0) room.current.rankings[index] = null;
          delete room.current.eliminationRounds[input.playerId];
          if (room.current.autoWinnerId) {
            const winnerIndex = room.current.rankings.indexOf(room.current.autoWinnerId);
            if (winnerIndex >= 0) room.current.rankings[winnerIndex] = null;
            room.current.autoWinnerId = null;
          }
        }
        meta.appliedEffects ??= {}; meta.appliedEffects[id] = { id, type: input.type, evidenceFactId: input.evidenceFactId };
        room.revision++; continue;
      }
      if (!['skill_battle', 'elimination', 'terminal_rankings'].includes(input.type)) throw new TournamentError('不支持的测试房观测效果');
      if (!Number.isInteger(input.gameRound) || input.gameRound < 1 || input.gameRound > 100)
        throw new TournamentError('缺少有效的真实游戏回合');
      if (typeof input.evidenceFactId !== 'string' || !input.evidenceFactId.trim() || input.evidenceFactId.length > 512)
        throw new TournamentError('缺少本次观测的事实凭据');
      if (!['playing', 'postgame'].includes(room.phase)) throw new TournamentError('本局已进入结算，新的观测效果等待核对', 409);
      const actorToken = room.judgeSessionToken;
      engine.judge(room, engine.session(actorToken));
      const action = (type, payload) => engine.action(roomId, actorToken,
        { ...payload, type, revision: engine.getPrivateRoom(roomId).revision });
      let reportId = null;
      if (input.type === 'skill_battle') {
        if (!['win', 'loss', 'tie'].includes(input.outcome)) throw new TournamentError('缺少有效的战斗结果');
        if (!room.players.some(player => player.id === input.opponentId) || input.opponentId === room.liveTest.ownerPlayerId)
          throw new TournamentError('实际对手尚未映射到测试席位');
        const skill = room.current.skills.find(item => item.playerId === room.liveTest.ownerPlayerId
          && item.actorType !== 'god' && item.roleId === 23 && item.status === 'approved');
        if (!skill) throw new TournamentError('未找到已确认的本人猫头鹰技能', 409);
        const previous = (room.current.battleReports ?? []).find(report => report.skillRequestId === skill.id
          && report.gameRound === input.gameRound && ['pending', 'approved'].includes(report.status));
        if (previous && (previous.status !== 'approved' || previous.opponentId !== input.opponentId || previous.outcome !== input.outcome))
          throw new TournamentError('该回合已有不同的战斗登记，等待核对', 409);
        if (!previous) action('record_skill_battle', { skillRequestId: skill.id, gameRound: input.gameRound,
          opponentId: input.opponentId, outcome: input.outcome });
        const saved = engine.getPrivateRoom(roomId).current.battleReports.find(report => report.skillRequestId === skill.id
          && report.gameRound === input.gameRound && report.status === 'approved');
        saved.evidenceFactId ??= input.evidenceFactId;
        saved.evidenceFactIds = [...new Set([...(saved.evidenceFactIds ?? []), saved.evidenceFactId, input.evidenceFactId])];
        reportId = saved.id;
      } else if (input.type === 'terminal_rankings') {
        const { placements } = validateTerminalRankings(room, input);
        const previousRankings = [...room.current.rankings];
        room.current.rankings = placements.map(item => item.playerId);
        room.current.autoWinnerId = null;
        // New timings retain the engine's skill updates and derived refreshes;
        // existing timings have already been verified and stay untouched.
        for (const item of placements) if (item.rank > 1 && before.current.eliminationRounds?.[item.playerId] == null)
          action('set_elimination_round', { playerId: item.playerId, gameRound: item.gameRound });
        const ranked = engine.getPrivateRoom(roomId), meta = ranked.liveTest;
        meta.eliminationEvidence ??= {};
        for (const item of placements) {
          const old = meta.eliminationEvidence[item.playerId];
          meta.eliminationEvidence[item.playerId] = { rank: item.rank, gameRound: item.gameRound,
            evidenceFactId: item.evidenceFactId, placementEvidenceFactId: item.placementEvidenceFactId,
            evidenceFactIds: [...new Set([...(old?.evidenceFactIds ?? []), item.evidenceFactId,
              item.placementEvidenceFactId, input.snapshotFactId, input.endedFactId])] };
        }
        meta.terminalRankingCorrections ??= [];
        meta.terminalRankingCorrections.push({ id, sessionId, snapshotFactId: input.snapshotFactId,
          endedFactId: input.endedFactId, evidenceFactId: input.evidenceFactId,
          previousRevision: before.revision, revision: Math.max(ranked.revision, before.revision + 1),
          previousRankings, rankings: [...ranked.current.rankings], placements,
          changes: placements.map(item => ({ playerId: item.playerId, gamePlayerId: item.gamePlayerId,
            previousRank: previousRankings.indexOf(item.playerId) + 1 || null, rank: item.rank,
            gameRound: item.gameRound })), appliedAt: new Date().toISOString() });
      } else {
        if (!room.players.some(player => player.id === input.playerId)) throw new TournamentError('出局选手尚未映射到测试席位');
        if (!Number.isInteger(input.rank) || input.rank < 1 || input.rank > 8)
          throw new TournamentError('真实名次须为第 1–8 名');
        if (input.rank === 1) {
          const participants = Object.values(room.liveTest.automation?.participants ?? {});
          const winner = participants.find(p => p.roomPlayerId === input.playerId);
          const soleSurvivor = participants.length === 8 && participants.every(p => Number.isFinite(p.health))
            && participants.filter(p => p.health > 0).length === 1;
          if (!(room.liveTest.automation?.ended && winner?.health > 0
              && (winner.finalPlacement === 1 || winner.finalPlacement == null && winner.placement === 1 && soleSurvivor)))
            throw new TournamentError('冠军需要明确的终局存活和第一名证据');
        }
        const previousRank = room.current.rankings.indexOf(input.playerId) + 1;
        const rankOwner = room.current.rankings[input.rank - 1];
        if (previousRank && previousRank !== input.rank || rankOwner && rankOwner !== input.playerId)
          throw new TournamentError('已有不同的选手或名次登记，等待核对', 409);
        const previousRound = room.current.eliminationRounds?.[input.playerId];
        if (previousRound != null && previousRound !== input.gameRound)
          throw new TournamentError('已有不同的真实淘汰回合，等待核对', 409);
        if (!previousRank) action('rank', { rank: input.rank, playerId: input.playerId });
        if (previousRound == null && input.rank > 1) action('set_elimination_round', { playerId: input.playerId, gameRound: input.gameRound });
        const meta = engine.getPrivateRoom(roomId).liveTest;
        meta.eliminationEvidence ??= {};
        const previousEvidence = meta.eliminationEvidence[input.playerId]?.evidenceFactIds ?? [];
        meta.eliminationEvidence[input.playerId] = { rank: input.rank, gameRound: input.gameRound,
          evidenceFactId: input.evidenceFactId, placementEvidenceFactId: input.placementEvidenceFactId ?? null,
          evidenceFactIds: [...new Set([...previousEvidence, input.evidenceFactId, input.placementEvidenceFactId].filter(Boolean))] };
      }
      const updated = engine.getPrivateRoom(roomId);
      updated.liveTest.appliedEffects ??= {};
      updated.liveTest.appliedEffects[id] = { id, type: input.type, sessionId, gameRound: input.gameRound,
        evidenceFactId: input.evidenceFactId, reportId, appliedAt: new Date().toISOString() };
      if (updated.revision === before.revision) updated.revision += 1;
    } catch (error) {
      engine.rooms[roomId] = before;
      // Runtime/storage failures are retried by the durable outbox. Only domain
      // validation conflicts become manual review items.
      if (!(error instanceof TournamentError)) throw error;
      before.liveTest.effectIssues ??= [];
      if (!before.liveTest.effectIssues.some(issue => issue.id === id)) {
        before.liveTest.effectIssues.push({ id, type: displayText(input.type), evidenceFactId: displayText(input.evidenceFactId),
          message: error.message, createdAt: new Date().toISOString() });
        before.revision += 1;
      }
    }
  }
  return engine.getRoom(roomId);
}
