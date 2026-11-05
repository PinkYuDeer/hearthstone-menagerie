import { createHash } from 'node:crypto';
import { finishedGameRoundFor, godSkillEffectState, roleForSkill } from "#server/engine/skills.mjs";

// Legacy roles are interpreted only at the saved rules-version boundary.
const ANIMALS_BY_VERSION = { '1013': { 21: 'hedgehog', 23: 'owl' } };
const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const loss = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const inverse = outcome => ({ win: 'loss', loss: 'win', tie: 'tie' })[outcome];
const relevantKinds = new Set(['battle.actual', 'battle.pair', 'battle.result', 'battle.public',
  'battle.ghost', 'elimination.round', 'leaderboard.snapshot']);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value;
const digest = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const actualValue = battle => ({ playerId: battle.playerId, opponentPlayerId: battle.opponentPlayerId,
  gameRound: battle.gameRound, outcome: battle.outcome, healthLost: battle.healthLost, armorLost: battle.armorLost,
  damageApplied: battle.damageApplied, lethal: battle.lethal, ghost: battle.ghost });
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function source(room, request) {
  if (!request || request.status !== 'approved' || (request.kind ?? request.payload?.mode) === 'copy') return null;
  let animalKey, effect;
  try {
    animalKey = ANIMALS_BY_VERSION[room.current?.rulesVersion]?.[roleForSkill(room, request)];
    effect = godSkillEffectState(room, request);
  } catch { return null; }
  if (!animalKey || !room.players.some(player => !player.managed && player.id === request.playerId)
      || effect.awaitingBinding || effect.effectStatus === 'ineffective'
      || request.actorType === 'god' && room.current.god?.boundPlayerId !== request.playerId) return null;
  return { request, animalKey, playerId: request.playerId, fromRound: effect.effectStartRound ?? 1 };
}

function declaration(room, request) {
  return { rulesVersion: room.current.rulesVersion, id: request?.id, roleId: request?.roleId,
    playerId: request?.playerId, actorType: request?.actorType, status: request?.status,
    payload: structuredClone(request?.payload), effect: source(room, request) ? godSkillEffectState(room, request) : null };
}

function reviewsFor(room, gameRound, pair) {
  return (room.formalCompanion.reviews ?? []).filter(item => relevantKinds.has(item.kind)
    && (item.gameRound == null || item.gameRound === gameRound)
    && (pair.includes(item.playerId) || item.kind === 'leaderboard.snapshot'));
}

function proof(room, gameRound, pair) {
  const formal = room.formalCompanion, ids = room.players.filter(player => !player.managed).map(player => player.id);
  if (!round(gameRound) || pair.length !== 2 || pair[0] === pair[1] || pair.some(id => !ids.includes(id)))
    return { reason: 'invalid_real_players' };
  const board = formal.leaderboards?.[gameRound];
  if (ids.length !== 8 || board?.boundary !== 'round_start' || board.phase !== 'recruit'
      || !Array.isArray(board.players) || board.players.length !== 8
      || new Set(board.players.map(row => row.playerId)).size !== 8
      || board.players.some(row => !ids.includes(row.playerId) || !Number.isFinite(row.health))
      || pair.some(id => !(board.players.find(row => row.playerId === id)?.health > 0)))
    return { reason: 'round_start_living_players_unproven' };
  const finalRound = finishedGameRoundFor(room);
  if (finalRound != null && gameRound > finalRound) return { reason: 'battle_after_game_end' };
  if (pair.some(id => [room.current.eliminationRounds?.[id],
    formal.rosterStatus?.players?.find(row => row.playerId === id)?.eliminationRound].some(value => round(value) && value < gameRound)))
    return { reason: 'previously_eliminated_player' };
  if (reviewsFor(room, gameRound, pair).length) return { reason: 'source_evidence_requires_review' };
  const all = Object.values(formal.actualBattles ?? {}).filter(item => item.gameRound === gameRound
    && (pair.includes(item.playerId) || pair.includes(item.opponentPlayerId)));
  if (!all.length) return { reason: 'actual_battle_unproven' };
  const normalized = [];
  for (const item of all) {
    if (!pair.includes(item.playerId) || !pair.includes(item.opponentPlayerId) || item.playerId === item.opponentPlayerId)
      return { reason: 'conflicting_opponents' };
    if (item.ghost !== false || !inverse(item.outcome) || typeof item.lethal !== 'boolean'
        || ![item.healthLost, item.armorLost, item.damageApplied].every(loss)
        || item.healthLost + item.armorLost !== item.damageApplied
        || !Array.isArray(item.evidenceRefs) || !item.evidenceRefs.length
        || item.evidenceRefs.some(ref => typeof ref !== 'string' || !ref)) return { reason: 'actual_loss_proof_incomplete' };
    if (item.outcome === 'tie' && (item.damageApplied !== 0 || item.lethal)) return { reason: 'conflicting_tie' };
    normalized.push({ ...actualValue(item), playerId: pair[0], opponentPlayerId: pair[1],
      outcome: item.playerId === pair[0] ? item.outcome : inverse(item.outcome) });
  }
  if (normalized.some(item => !same(item, normalized[0]))) return { reason: 'conflicting_actual_battles' };
  const battle = normalized[0];
  for (const item of Object.values(formal.battles ?? {}).filter(item => item.gameRound === gameRound)) {
    const opponents = [item.opponentPlayerId, item.publicOpponentPlayerId].filter(Boolean);
    if (!pair.includes(item.playerId) && !opponents.some(id => pair.includes(id))) continue;
    if (item.ghost) return { reason: 'ghost_opponent' };
    if (!pair.includes(item.playerId) || opponents.some(id => !pair.includes(id) || id === item.playerId))
      return { reason: 'conflicting_opponents' };
    if (inverse(item.result) && item.result !== (item.playerId === pair[0] ? battle.outcome : inverse(battle.outcome)))
      return { reason: 'conflicting_battle_result' };
  }
  return { battle, evidenceRefs: [...new Set(all.flatMap(item => item.evidenceRefs))].sort() };
}

function reportFor(room, registration) {
  return (room.current[registration.reportType === 'damage' ? 'damageReports' : 'battleReports'] ?? [])
    .find(item => item.id === registration.reportId);
}

export function ingestBattleEvidenceDigest(room, registration) {
  const pair = [registration.playerId, registration.opponentId].sort();
  const request = room.current.skills.find(item => item.id === registration.requestId);
  const evidence = proof(room, registration.gameRound, pair);
  const formal = room.formalCompanion;
  const records = values => Object.values(values ?? {}).filter(item => item.gameRound <= registration.gameRound
    && [item.playerId, item.opponentPlayerId, item.publicOpponentPlayerId].some(id => pair.includes(id)))
    .map(({ evidenceRefs: _refs, ...item }) => canonical(item)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return digest({ request: declaration(room, request), evidence: { reason: evidence.reason, battle: evidence.battle },
    actual: records(formal.actualBattles), pairings: records(formal.battles),
    boards: Object.fromEntries(Object.entries(formal.leaderboards ?? {}).filter(([key]) => Number(key) <= registration.gameRound)),
    deaths: pair.map(playerId => [playerId, room.current.eliminationRounds?.[playerId],
      formal.rosterStatus?.players?.find(row => row.playerId === playerId)?.eliminationRound]),
    reviews: reviewsFor(room, registration.gameRound, pair).map(item => [item.kind, item.playerId, item.gameRound, item.value]).sort(),
    report: reportFor(room, registration) });
}

function review(room, registration, reason) {
  const currentDigest = ingestBattleEvidenceDigest(room, registration);
  if (registration.reviewedDigest === currentDigest) return;
  const records = room.current.ingestBattleReviews ??= [];
  const previous = records.find(item => item.provenanceKey === registration.key);
  if (previous?.status === 'pending' && previous.digest === currentDigest) return;
  const record = { id: `ingest-battle:${registration.key}`, provenanceKey: registration.key,
    requestId: registration.requestId, reportType: registration.reportType, reportId: registration.reportId,
    playerId: registration.playerId, opponentId: registration.opponentId, gameRound: registration.gameRound,
    reason, digest: currentDigest, status: 'pending' };
  if (previous) Object.assign(previous, record); else records.push(record);
  const formal = room.formalCompanion, key = JSON.stringify(['battle.registration', registration.key, reason, currentDigest]);
  const reviews = formal.reviews ??= [];
  if (!reviews.some(item => item.key === key)) reviews.push({ key, kind: 'battle.registration',
    playerId: registration.playerId, gameRound: registration.gameRound,
    value: { requestId: registration.requestId, opponentId: registration.opponentId }, reason });
  formal.reviewCount = reviews.length;
}

function expectedPayload(active, battle) {
  const { request, animalKey, playerId, fromRound } = active;
  if (battle.gameRound < fromRound || ![battle.playerId, battle.opponentPlayerId].includes(playerId)) return null;
  const opponentId = battle.playerId === playerId ? battle.opponentPlayerId : battle.playerId;
  const outcome = battle.playerId === playerId ? battle.outcome : inverse(battle.outcome);
  if (animalKey === 'hedgehog') return outcome === 'loss' && battle.damageApplied >= 10
    ? { type: 'report_skunk_damage', skillRequestId: request.id, playerId, noTrigger: false,
      entries: [{ killerId: opponentId, gameRound: battle.gameRound, outcome: 'loss', damage: battle.damageApplied }] } : null;
  return battle.gameRound !== request.payload?.gameRound
    ? { type: 'record_skill_battle', skillRequestId: request.id, opponentId, gameRound: battle.gameRound, outcome } : null;
}

function earlierQualifyingDamage(room, active, registration) {
  if (active?.animalKey !== 'hedgehog') return false;
  const pair = [registration.playerId, registration.opponentId].sort();
  return Object.values(room.formalCompanion.actualBattles ?? {}).some(item => {
    if (item.gameRound >= registration.gameRound || !pair.includes(item.playerId) || !pair.includes(item.opponentPlayerId)) return false;
    const prior = proof(room, item.gameRound, pair);
    return !!(prior.battle && expectedPayload(active, prior.battle));
  });
}

/** Actual outcomes and qualifying losses enter the existing scoring ledgers.
 * No empty window is completed here. Stored provenance prevents a replay from
 * restoring a judge's withdrawn report; changed facts instead require review.
 */
export function registerIngestBattles(engine, room) {
  if (room.workflowVersion !== 2 || !['playing', 'postgame', 'settlement'].includes(room.phase)
      || room.formalCompanion?.version !== 2) return { registered: 0 };
  for (const registration of Object.values(room.formalCompanion.battleRegistrations ?? {})) {
    if (registration.manualOverride) continue;
    const request = room.current.skills.find(item => item.id === registration.requestId), active = source(room, request);
    const evidence = proof(room, registration.gameRound, [registration.playerId, registration.opponentId].sort());
    const report = reportFor(room, registration), payload = active && evidence.battle && expectedPayload(active, evidence.battle);
    const earlier = earlierQualifyingDamage(room, active, registration);
    const reason = !report || report.status !== 'approved' ? 'registered_battle_changed_requires_review'
      : !same(declaration(room, request), registration.declaration) ? 'battle_declaration_changed_requires_review'
        : earlier ? 'earlier_qualifying_damage_requires_review'
        : evidence.reason ?? (!payload || !same(payload, registration.payload) ? 'registered_battle_evidence_changed' : null);
    if (reason || (room.current.ingestBattleReviews ?? []).some(item => item.provenanceKey === registration.key && item.status === 'pending'))
      review(room, registration, reason ?? 'battle_evidence_updated_requires_review');
  }
  let registered = 0;
  const pairs = new Map();
  for (const battle of Object.values(room.formalCompanion.actualBattles ?? {})) {
    const pair = [battle.playerId, battle.opponentPlayerId].sort();
    pairs.set(JSON.stringify([battle.gameRound, pair]), { gameRound: battle.gameRound, pair });
  }
  for (const { gameRound, pair } of [...pairs.values()].sort((a, b) => a.gameRound - b.gameRound || a.pair.join(':').localeCompare(b.pair.join(':')))) {
    const evidence = proof(room, gameRound, pair);
    if (!evidence.battle) continue;
    for (const requestId of room.current.skills.map(item => item.id)) {
      let current = engine.rooms[room.id] ?? room;
      const request = current.current.skills.find(item => item.id === requestId), active = source(current, request);
      if (!active) continue;
      const payload = expectedPayload(active, evidence.battle);
      if (!payload) continue;
      const { animalKey, playerId } = active, opponentId = pair.find(id => id !== playerId);
      const key = `${request.id}:${animalKey}:${animalKey === 'hedgehog' ? opponentId : gameRound}`;
      if (current.formalCompanion.battleRegistrations?.[key]) continue;
      const reportType = animalKey === 'hedgehog' ? 'damage' : 'battle';
      const existing = (current.current[reportType === 'damage' ? 'damageReports' : 'battleReports'] ?? [])
        .some(item => item.skillRequestId === request.id && (reportType === 'damage'
          ? item.noTrigger === true || item.entries?.some(entry => entry.killerId === opponentId) : item.gameRound === gameRound));
      if (existing) continue;
      const reports = current.current[reportType === 'damage' ? 'damageReports' : 'battleReports'] ?? [];
      const priorIds = new Set(reports.map(item => item.id));
      try {
        engine.applyCompanionAction(room.id, { ...payload, ingestEvidenceVersion: 2 });
        current = engine.rooms[room.id] ?? room;
        const saved = current.current[reportType === 'damage' ? 'damageReports' : 'battleReports']
          .find(item => !priorIds.has(item.id) && item.skillRequestId === request.id && item.status === 'approved');
        if (!saved?.id) throw new Error('ingest_battle_registration_not_persisted');
        (current.formalCompanion.battleRegistrations ??= {})[key] = { key, requestId: request.id, animalKey,
          playerId, opponentId, gameRound, reportType, reportId: saved.id, payload,
          declaration: declaration(current, request), evidenceRefs: evidence.evidenceRefs };
        registered++;
      } catch (error) {
        if (!Number.isInteger(error?.status) || error.status < 400 || error.status > 499) throw error;
        const formal = (engine.rooms[room.id] ?? room).formalCompanion;
        const reviewKey = JSON.stringify(['battle.registration.rejected', key, error.message]);
        formal.reviews ??= [];
        if (!formal.reviews.some(item => item.key === reviewKey)) formal.reviews.push({ key: reviewKey,
          kind: 'battle.registration', playerId, gameRound, value: { requestId: request.id }, reason: error.message });
        formal.reviewCount = formal.reviews.length;
      }
    }
  }
  return { registered };
}
