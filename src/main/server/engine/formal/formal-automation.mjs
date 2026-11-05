import { createHash } from 'node:crypto';
import { projectFormalAnimalAutomation, FORMAL_ANIMAL_REGISTRATION_FORMS } from "./formal-animal-automation.mjs";
import { BATTLE_TRIBES, roleForSkill, eliminationRoundFor } from "#server/engine/skills.mjs";
import { postgamePreparation } from "#server/engine/postgame.mjs";
import { projectFormalConflictReview, recordFormalConflictVote } from "./formal-conflict-review.mjs";
import { planFormalPlacementReconciliation, planSettledEliminationReconciliation } from "./formal-placement-reconciliation.mjs";
import { tickBetaTestBots } from "#server/tournament/beta-test-bots.mjs";
import { formalFinalPlacements } from "./formal-final-placements.mjs";
import { canConfirmAfterElimination } from "./formal-native-context.mjs";
import { formalPregameReadiness, formalPregameChoiceDigest } from "./formal-pregame-readiness.mjs";
import { registrationOwnedBy, visibleRegistrationRequirement, visibleRegistrationRecord } from "./formal-registration-visibility.mjs";
import { formalSkillClock } from "./formal-skill-timing.mjs";

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const members = room => room.players.filter(p => !p.managed && (p.membership ?? 'active') === 'active' && p.seat >= 1 && p.seat <= 8);
const empty = () => ({ version: 1, applied: {}, resolved: {}, issues: [], reviews: {} });

// A capture source is an auditor, not necessarily the owner of the skill.
// Keep the action's display data, but scope private skill details to its owner.
function registeredAction(room, proposal, at) {
  const payload = structuredClone(proposal.payload ?? {});
  const requestId = payload.skillRequestId ?? payload.requestId;
  const skill = room.current.skills.find(item => item.id === requestId);
  const playerIds = skill ? skill.actorType === 'god' ? [] : [skill.playerId]
    : [...new Set([payload.playerId, payload.killerId, payload.victimId, ...(proposal.ownerPlayerIds ?? [])].filter(Boolean))];
  return { type: proposal.type, payload, playerIds,
    ...(skill ? { skillRequestId: skill.id, playerId: skill.actorType === 'god' ? undefined : skill.playerId,
      visibility: 'owner_and_judge' } : {}),
    ...(proposal.type === 'bind_god' ? { playerIds: [], visibility: 'owner_and_judge' } : {}),
    ...(proposal.type==='record_formal_execution_evidence'?{playerId:payload.playerId,playerIds:[payload.playerId]}:{}),
    evidenceFactIds: proposal.evidenceFactIds, source: 'companion', at };
}

function registrationView(room, record) {
  const result = structuredClone(record);
  delete result.evidenceFactIds;
  const skill = room.current.skills.find(item => item.id === (result.skillRequestId ?? result.payload?.requestId ?? result.payload?.skillRequestId));
  // Read the authoritative, possibly corrected target rather than a stale
  // copy of the original automatic or manual submission.
  if (skill && (result.type === 'confirm_viper_target' || result.reportType === 'viper_target')) {
    result.payload = { hits: structuredClone(skill.payload?.hits ?? [skill.payload]).filter(Boolean) };
  }
  return result;
}

// The same schema is used by the shared room control and the authority. Only
// declared primitive fields reach an existing tournament validator.
export function validateFormalFields(fields, values, room, requestId) {
  if (!object(values) || Object.keys(values).some(key => !fields.some(field => (field.name ?? field.key) === key))) fail(400, '补录包含未声明字段');
  const playerIds = new Set(members(room).map(p => p.id));
  function check(field, value) {
    if (value === undefined || value === '') { if (field.optional) return; fail(400, `请填写 ${field.name ?? field.key}`); }
    const type = field.type ?? field.kind;
    if (field.const !== undefined && value !== field.const) fail(400, '补录确认值不符');
    if (['integer', 'animal_id'].includes(type) && (!Number.isSafeInteger(value) || value < (field.min ?? 0) || value > (field.max ?? (type === 'animal_id' ? 28 : 1000)))) fail(400, '补录数字超出范围');
    else if (type === 'number' && (!Number.isFinite(value) || value < (field.min ?? 0) || value > (field.max ?? 100000))) fail(400, '补录数字超出范围');
    else if (type === 'boolean' && typeof value !== 'boolean') fail(400, '请明确确认是或否');
    else if (type === 'player_id' && !playerIds.has(value)) fail(400, '补录选手不属于本局');
    else if (type === 'request_id' && value !== requestId) fail(400, '补录技能已变化');
    else if (type === 'enum' && !field.values.includes(value)) fail(400, '补录选项无效');
    else if (type === 'text' && (typeof value !== 'string' || value.length > 300)) fail(400, '补录说明最多300字');
    else if (type === 'player_number_map') {
      if (!object(value) || Object.keys(value).some(id => !playerIds.has(id)) || field.allPlayers && Object.keys(value).length !== playerIds.size) fail(400, '请补齐本局全部选手数值');
      for (const number of Object.values(value)) check({ ...field, type: 'number' }, number);
    } else if (['array', 'player_id_array', 'integer_array', 'tribe_array'].includes(type)) {
      if (!Array.isArray(value) || value.length < (field.minItems ?? 0) || value.length > (field.maxItems ?? 100)
          || field.unique && new Set(value.map(canonical)).size !== value.length) fail(400, '补录列表数量或重复项不符');
      for (const item of value) {
        if (type === 'array') validateFormalFields(field.items, item, room, requestId);
        else if (type === 'player_id_array') check({ type: 'player_id' }, item);
        else if (type === 'integer_array') check({ ...field, type: 'integer' }, item);
        else if (!BATTLE_TRIBES.includes(item)) fail(400, '请选择有效种族');
      }
    } else if (!['integer', 'animal_id', 'number', 'boolean', 'player_id', 'request_id', 'enum', 'text'].includes(type)) fail(400, '不支持的补录字段');
    if (field.greaterThan && !(value > values[field.greaterThan])) fail(400, '请核对双方实际数值');
  }
  for (const field of fields) check(field, values[field.name ?? field.key]);
  return structuredClone(values);
}

export function createFormalAutomation({ engine, db, projections = () => [], now = () => new Date().toISOString() }) {
  const pendingStates = new Map();
  db.exec('CREATE TABLE IF NOT EXISTS formal_automation_states(room_id TEXT NOT NULL,round_number INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(room_id,round_number))');
  db.exec(`CREATE TABLE IF NOT EXISTS formal_automation_attempt_states(
    room_id TEXT NOT NULL,round_number INTEGER NOT NULL,attempt_id TEXT NOT NULL,
    body TEXT NOT NULL,archived_at TEXT NOT NULL,PRIMARY KEY(room_id,round_number,attempt_id))`);
  const attemptFor = room => room?.current?.companionAttemptId ?? '';
  const stateKey = room => JSON.stringify([room.id, room.roundNumber, room.attemptId ?? attemptFor(room)]);
  const load = room => {
    const row = db.prepare('SELECT body FROM formal_automation_states WHERE room_id=? AND round_number=?').get(room.id, room.roundNumber);
    const state = row ? JSON.parse(row.body) : null, attemptId = attemptFor(room);
    return state && (state.attemptId ?? '') === attemptId ? { ...state, attemptId } : { ...empty(), attemptId };
  };
  const save = (scope, state) => {
    // persistExtra normally runs inside the room transaction. A savepoint also
    // keeps an independent caller from replacing a body without its archive.
    db.exec('SAVEPOINT formal_automation_save');
    try {
      const prior = db.prepare('SELECT body FROM formal_automation_states WHERE room_id=? AND round_number=?').get(scope.id, scope.roundNumber);
      const priorAttempt = prior ? JSON.parse(prior.body).attemptId ?? '' : null;
      const body = JSON.stringify({ ...state, attemptId: scope.attemptId });
      const archive = (attemptId, archivedBody) => db.prepare(`INSERT OR IGNORE INTO formal_automation_attempt_states
        (room_id,round_number,attempt_id,body,archived_at) VALUES(?,?,?,?,?)`).run(scope.id, scope.roundNumber, attemptId, archivedBody, now());
      const current = engine.getPrivateRoom(scope.id);
      if (current.roundNumber === scope.roundNumber ? attemptFor(current) !== scope.attemptId : prior && priorAttempt !== scope.attemptId) {
        // A delayed callback from a discarded game must not replace the new
        // game's active row. Preserve the original persisted body when present.
        archive(scope.attemptId, priorAttempt === scope.attemptId ? prior.body : body);
      } else {
        if (prior && priorAttempt !== scope.attemptId) archive(priorAttempt, prior.body);
        db.prepare('INSERT INTO formal_automation_states VALUES(?,?,?) ON CONFLICT(room_id,round_number) DO UPDATE SET body=excluded.body')
          .run(scope.id, scope.roundNumber, body);
      }
      db.exec('RELEASE SAVEPOINT formal_automation_save');
    } catch (error) {
      db.exec('ROLLBACK TO SAVEPOINT formal_automation_save; RELEASE SAVEPOINT formal_automation_save');
      throw error;
    }
  };
  const action = (id, type, payload) => engine.applyCompanionAction(id, { type, ...payload });
  const beta = room => engine.betaTestRoomsEnabled === true && room.betaTest?.enabled === true && room.betaTest?.started === true;
  const realMembers = room => members(room).filter(player => !beta(room) || !player.testBot);
  const realViewer = (room, viewer) => !viewer.isJudge && realMembers(room).some(player => player.id === viewer.playerId && !player.testBot);
  const delegated = (room, viewer, requirement) => beta(room) && !room.betaTest.fullCompanionTest && realViewer(room, viewer)
    && members(room).some(player => player.id === requirement.playerId && player.testBot === true);
  function captureIssues(room, state, captured) {
    if (beta(room) && captured.issues?.includes('beta_roster_conflict') && !state.issues.some(issue => issue.key === 'beta_roster_conflict'))
      state.issues.push({ key: 'beta_roster_conflict', blocking: true, canVote: false,
        reason: '采集名单与本局真实选手不一致，请核对实际对局与绑定名单', at: now() });
  }
  function botReady(room, state) {
    if (!beta(room) || room.phase !== 'pregame' || state.issues.length) return;
    state.pregameReady ??= {};
    for (const player of members(room).filter(player => player.testBot)) state.pregameReady[player.id] = formalPregameChoiceDigest(room, player.id);
  }
  function botReviews(room, state, output) {
    if (!beta(room) || !['postgame', 'settlement'].includes(room.phase) || output.requirements.length || state.issues.length) return;
    const digest = reviewDigest(room, state);
    for (const player of members(room).filter(player => player.testBot)) state.reviews[player.id] = digest;
  }
  function context(room, requirement) {
    const id = requirement.skillRequestId;
    return hash({ requirement: { ...requirement, registrationForms: undefined },
      skill: room.current.skills.find(s => s.id === id), rankings: room.current.rankings,
      reports: (room.current.battleReports ?? []).filter(r => r.skillRequestId === id),
      damage: (room.current.damageReports ?? []).filter(r => r.skillRequestId === id),
      checks: (room.current.postgameCombatChecks ?? []).filter(r => r.skillRequestId === id),
      lionTiming: requirement.kind === 'manual_lion_target' ? room.current.eliminationRounds : undefined,
      lionTargets: requirement.kind === 'manual_lion_target' ? room.current.formalLionTargets : undefined,
      execution:room.current.formalExecutionEvidence, penalties:room.current.formalExecutionPenalties, upgradeAssessments:room.current.formalUpgradeAssessments,
      kills: [17, 18, 24, 25, 26].includes(requirement.roleId) ? room.current.combatEvents : undefined });
  }
  function projection(room, sources, state) {
    const input = { room, projections: sources, appliedKeys: Object.keys(state.applied) };
    const output = projectFormalAnimalAutomation(input);
    const conflictDigest = hash(sources.map(p => ({ owner: p.ownerPlayerId, journal: p._journal })));
    const currentConflicts = new Map(output.requirements.filter(r => r.kind === 'evidence_conflict').map(r => [r.key, conflictDigest]));
    for (const saved of Object.values(state.resolvedConflicts ?? {})) {
      if (currentConflicts.has(saved.key) && saved.digest !== conflictDigest && !state.issues.some(i => i.key === saved.key))
        state.issues.push({ key: saved.key, digest: conflictDigest, reason: '采集证据已更新，需要重新核对', at: now() });
    }
    output.requirements = output.requirements.filter(r => {
      // An optional unused ability is a choice, not missing game evidence.
      // Pregame opt-outs have their own stage-aware readiness contract.
      if (r.kind === 'declaration') return false;
      if (r.kind === 'evidence_conflict') {
        if(r.judgeReview) return true;
        const saved = state.resolvedConflicts?.[r.key];
        return !(saved?.digest === conflictDigest && saved.reviewDigest === issueDigest(room, saved));
      }
      return state.resolved[r.key]?.context !== context(room, r);
    });
    for (const r of output.requirements.filter(r => r.kind === 'evidence_conflict' && !r.judgeReview)) {
      const old = state.issues.find(i => i.key === r.key);
      if (old) old.digest = conflictDigest;
      else state.issues.push({ key: r.key, digest: conflictDigest, reason: '采集证据不一致，请共同核对当前真实登记', at: now() });
    }
    const placements = formalFinalPlacements(room, output.requirements);
    output.requirements = placements.requirements;
    output.placementRegistration = placements.registration;
    const lionTimingNeeded = room.current.skills.some(request => request.status === 'approved'
      && (request.kind ?? request.payload?.mode) !== 'copy' && roleForSkill(room, request) === 1 && request.payload?.targetId == null
      && request.lionSelection !== 'last_survivor_at_recruit_start');
    if (lionTimingNeeded && ['playing', 'postgame', 'settlement'].includes(room.phase)) for (const p of members(room)) {
      const position = room.current.rankings?.indexOf(p.id);
      if (position > 0 && eliminationRoundFor(room, p.id) == null) output.requirements.push({
        key: `elimination-timing:${room.roundNumber}:${p.id}`, kind: 'elimination_timing', playerId: p.id,
        reason: '本局有狮子，需要确认你的实际出局回合，才能按真实出局顺序核对生效回合最后一个真实出局者。',
        registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[2].filter(f => f.reportType === 'elimination_round'),
        deadline: '实际出局后、局后共同核对前' });
    }
    return output;
  }
  function run({ roomId, effects = [], state: captured = {}, manualAction }, mutate) {
    let room = engine.getPrivateRoom(roomId), state = load(room);
    const initialState = canonical(state), initialRevision = room.revision;
    const scope = Object.freeze({ id: room.id, roundNumber: room.roundNumber, attemptId: attemptFor(room) });
    const inScope = candidate => candidate.id === scope.id && candidate.roundNumber === scope.roundNumber && attemptFor(candidate) === scope.attemptId;
    const sources = captured.projections ?? [];
    const scopedProjection = () => inScope(room) ? projection(room, sources, state) : { requirements: [], observations: [] };
    captureIssues(room, state, captured);
    function markManualPlacement(payload) {
      if (payload?.type === 'record_pufferfish_order') state.automaticPlacements = [];
      else if (['rank', 'record_elimination'].includes(payload?.type))
        state.automaticPlacements = (state.automaticPlacements ?? []).filter(p => p.rank !== payload.rank && p.playerId !== payload.playerId);
    }
    markManualPlacement(manualAction);
    for (const effect of effects) {
      if (effect.type === 'review_required') {
        const digest = hash(effect), old = state.issues.find(item => item.key === effect.key);
        if (old) old.digest = digest;
        else state.issues.push({ key: effect.key, digest, reason: '多方采集证据不一致，需要核对原始登记', at: now() });
      } else if (['elimination', 'terminal_rankings', 'settled_eliminations'].includes(effect.type) && ['playing', 'postgame'].includes(room.phase)) {
        if (effect.type === 'terminal_rankings') state.terminalProven = true;
        const placements = effect.type === 'elimination' ? [effect] : effect.placements;
        const terminalPlan = effect.type === 'terminal_rankings' ? planFormalPlacementReconciliation({
          rankings: room.current.rankings, automaticPlacements: state.automaticPlacements,
          terminalPlacements: placements, roundNumber: room.roundNumber, autoWinnerId: room.current.autoWinnerId })
          : effect.type === 'settled_eliminations' ? planSettledEliminationReconciliation({ rankings: room.current.rankings,
            automaticPlacements: state.automaticPlacements, placements, roundNumber: room.roundNumber }) : null;
        const conflict = terminalPlan ? !terminalPlan.ok : placements.some(p => room.current.rankings[p.rank - 1] && room.current.rankings[p.rank - 1] !== p.playerId
          || room.current.rankings.some((id, i) => id === p.playerId && i !== p.rank - 1));
        if (conflict) {
          const key = `placement:${hash(placements)}`;
          if (!state.issues.some(item => item.key === key)) state.issues.push({ key, reason: '采集名次与现有登记不同，请核对后更正名次', placements, at: now() });
          continue;
        }
        if (terminalPlan) {
          for (const planned of terminalPlan.actions) action(roomId, planned.type, planned);
          state.automaticPlacements = terminalPlan.automaticPlacements;
        }
        for (const p of placements.toSorted((a,b) => b.rank - a.rank)) {
          room = engine.getPrivateRoom(roomId);
          if (room.current.rankings[p.rank - 1] !== p.playerId) {
            action(roomId, 'rank', { playerId: p.playerId, rank: p.rank });
            state.automaticPlacements = (state.automaticPlacements ?? []).filter(old => old.rank !== p.rank && old.playerId !== p.playerId);
            state.automaticPlacements.push({ playerId: p.playerId, rank: p.rank, roundNumber: room.roundNumber, source: 'companion' });
          }
          if (p.rank > 1 && Number.isInteger(p.gameRound) && engine.getPrivateRoom(roomId).current.eliminationRounds?.[p.playerId] !== p.gameRound)
            action(roomId, 'set_elimination_round', { playerId: p.playerId, gameRound: p.gameRound });
        }
        state.applied[`base:${effect.key}`] = { type: effect.type, playerIds: placements.map(p => p.playerId), payload: { placements },
          source: 'companion', at: now() };
      }
    }
    // Each pass can create a declaration, accept it, then acknowledge its new
    // collaboration. Stop at a real participant or a real missing fact.
    for (let step = 0; step < (beta(room) ? 8 : 1); step++) {
      const revision = engine.getPrivateRoom(roomId).revision;
      if (beta(room)) tickBetaTestBots(engine, engine.getPrivateRoom(roomId), sources);
      room = engine.getPrivateRoom(roomId);
      if (engine.advanceFormalRoom && room.settings?.automaticReferee) {
        // Acceptance can change the readiness digest. A second bot pass handles
        // acknowledgements created by this acceptance before issuing readiness.
        if (beta(room)) {
          engine.acceptFormalDeclarations?.(roomId);
          tickBetaTestBots(engine, engine.getPrivateRoom(roomId), sources);
          room = engine.getPrivateRoom(roomId);
          botReady(room, state);
        }
        const progress = engine.advanceFormalRoom(roomId, { pregameReadyPlayerIds: formalPregameReadiness(room, state.pregameReady).confirmedPlayerIds });
        state.flowNotice = progress.waiting?.reason ?? null;
      }
      room = engine.getPrivateRoom(roomId);
      if (room.revision === revision || !inScope(room)) break;
    }
    room = engine.getPrivateRoom(roomId);
    // A corrected authoritative placement resolves only its exact discrepancy.
    if (inScope(room)) state.issues = state.issues.filter(issue => !issue.placements?.every(p => room.current.rankings[p.rank - 1] === p.playerId));
    let output = scopedProjection();
    const attempted = new Set();
    function applyReadyProposals() {
      // A kill can unlock a postgame check in the same delivery. Bound the
      // fixed point and never retry a rejected proposal in this transaction.
      for (let step = 0; step < 16; step++) {
        room = engine.getPrivateRoom(roomId);
        if (!inScope(room)) return;
        output = projection(room, sources, state);
        const ready = output.proposals.filter(p => !attempted.has(p.key));
        if (!ready.length) return;
        for (const proposal of ready) {
          attempted.add(proposal.key);
          try {
            action(roomId, proposal.type, proposal.payload);
            state.applied[proposal.key] = registeredAction(room, proposal, now());
            state.issues = state.issues.filter(issue => issue.key !== proposal.key);
          } catch (error) {
            if (!state.issues.some(item => item.key === proposal.key)) state.issues.push({ key: proposal.key,
              proposal: { type: proposal.type, payload: proposal.payload }, playerIds: proposal.ownerPlayerIds,
              reason: error.message, at: now() });
          }
        }
      }
    }
    applyReadyProposals();
    function finishIfReady() {
      room = engine.getPrivateRoom(roomId);
      if (!inScope(room)) return;
      const completeRanks = room.current.rankings?.length === 8 && new Set(room.current.rankings).size === 8
        && room.current.rankings.every(id => members(room).some(p => p.id === id));
      if ((state.terminalProven || room.settings?.automaticReferee && completeRanks) && room.phase === 'playing' && !state.issues.length) {
        try { action(roomId, 'finish_game', {}); state.flowNotice = null; }
        catch (error) { state.flowNotice = error.message; }
        room = engine.getPrivateRoom(roomId);
      }
    }
    finishIfReady();
    applyReadyProposals();
    output = scopedProjection();
    if (inScope(room)) botReviews(room, state, output);
    pendingStates.set(stateKey(scope), state);
    try {
      if (inScope(room)) mutate?.({ room, state, output, sources });
      // The last missing placement can arrive through this very submission.
      // Do not wait for another game event to open the eight-player review.
      finishIfReady();
      applyReadyProposals();
    }
    finally { pendingStates.delete(stateKey(scope)); }
    room = engine.getPrivateRoom(roomId);
    output = scopedProjection();
    if (inScope(room)) botReviews(room, state, output);
    state.requirements = output.requirements;
    state.observations = output.observations;
    const changed = canonical(state) !== initialState;
    if (changed && inScope(room) && beta(room) && room.revision === initialRevision) room.revision++;
    return { persistExtra: () => save(scope, state), state, output, changed };
  }
  function visible(id, viewer = {}, captured = {}) {
    const room = engine.getPrivateRoom(id), state = load(room), output = projection(room, captured.projections ?? [], state);
    captureIssues(room, state, captured);
    const own = item => registrationOwnedBy(item,viewer) || delegated(room,viewer,item);
    const pendingBattles = (output.sharedPlayerFacts?.conflicts ?? []).filter(conflict => conflict.kind === 'battle'
      && output.requirements.some(r => r.kind === 'evidence_conflict' && r.gameRound === conflict.gameRound));
    const needsReview = record => {
      const payload = record.payload ?? {}, skill = room.current.skills.find(s => s.id === (payload.skillRequestId ?? payload.requestId));
      const involved = [payload.killerId, payload.victimId, payload.opponentId, skill?.playerId, payload.playerId].filter(Boolean);
      return pendingBattles.some(conflict => conflict.gameRound === payload.gameRound && involved.some(id => conflict.playerIds.includes(id))
        || (payload.entries ?? []).some(entry => entry.gameRound === conflict.gameRound && conflict.playerIds.includes(entry.killerId)));
    };
    const digest = reviewDigest(room, state), players = members(room);
    return { enabled: true, ...captured, projections: undefined, gameClock: (()=>{const c=formalSkillClock(room,captured.projections??[]);return c?{gameRound:c.gameRound,phase:c.phase}:null;})(),
      requirements: output.requirements.map(r=>visibleRegistrationRequirement(r,viewer,delegated(room,viewer,r))).filter(Boolean).map(r => ({ ...r,
        canConfirmAfterElimination: canConfirmAfterElimination(room, r),
        ...(r.shared ? { manualPlayerIds: (r.missingPlayerIds ?? []).filter(playerId => viewer.isJudge || playerId === viewer.playerId || delegated(room, viewer, { playerId })) } : {}),
        canComplete: r.judgeOnly ? viewer.isJudge===true : r.shared ? viewer.isJudge === true || realViewer(room, viewer) : !!r.playerId && (delegated(room, viewer, r) || (viewer.isJudge || r.playerId === viewer.playerId)
          && (!r.selfOnly || !viewer.isJudge && r.playerId === viewer.playerId))
          && (['declaration', 'manual_completion'].includes(r.kind) || !!r.registrationForms?.some(f => f.actionType !== 'request_skill')),
        ...(delegated(room, viewer, r) ? { delegatedFor: { playerId: r.playerId,
          name: room.players.find(player => player.id === r.playerId)?.name, testBot: true } } : {}) })),
      registrations: [...Object.values(state.applied).filter(own).filter(r => !output.placementRegistration || !['elimination', 'terminal_rankings', 'rank', 'set_elimination_round'].includes(r.type))
        .map(r => ({ ...registrationView(room, r), ...(needsReview(r) ? { reviewRequired: true } : {}) })), ...[visibleRegistrationRecord(output.placementRegistration,viewer)].filter(Boolean)],
      sharedPlayerFacts: output.sharedPlayerFacts ? { scope: 'observed_at_least', complete: false,
        players: output.sharedPlayerFacts.players.map(player => Object.fromEntries(['playerId', 'currentHealth', 'currentArmor', 'initialArmor',
          'armorGained', 'healthLost', 'observedKills', 'heroDamageDealt', 'heroDamageTaken', 'complete'].filter(key => player[key] !== undefined).map(key => [key, player[key]]))) } : undefined,
      executionPenalties:(room.current.formalExecutionPenalties??[]).filter(r=>viewer.isJudge || r.playerId===viewer.playerId).map(r=>structuredClone(r)),
      executionConflicts:(room.current.formalExecutionEvidence??[]).filter(r=>r.verdict==='conflict' && (viewer.isJudge || r.playerId===viewer.playerId)).map(r=>structuredClone(r)),
      targetConflicts:viewer.isJudge?(room.current.skills??[]).flatMap(r=>(r.formalTargetConflicts??[]).filter(c=>!c.reviewedAt).map(c=>structuredClone(c))):[],
      upgradeAssessments:(room.current.formalUpgradeAssessments??[]).filter(r=>viewer.isJudge || r.playerId===viewer.playerId).map(r=>structuredClone(r)),
      manualReceipts: [...Object.values(state.resolved), ...Object.values(state.manualEntries ?? {})].filter(own).map(({ context, ...r }) => registrationView(room, r)),
      issues: state.issues.map(item => ({ key: item.key, reason: item.blocking ? item.reason : '采集记录存在差异，请全员核对当前真实登记',
        ...(item.blocking ? { blocking: true, canVote: false, resolved: false, confirmedPlayerIds: [], neededPlayerIds: [] }
          : { canVote: realViewer(room, viewer), ...projectFormalConflictReview({ players: room.players,
            betaTest: beta(room) ? room.betaTest : undefined, issueKey: item.key, digest: issueDigest(room, item), votes: state.conflictVotes }) }) })),
      reviewRequired: state.issues.length > 0,
      flowNotice: state.flowNotice,
      pregameReady: formalPregameReadiness(room, state.pregameReady),
      review: { confirmedPlayerIds: players.filter(p => state.reviews[p.id] === digest).map(p => p.id),
        neededPlayerIds: players.filter(p => state.reviews[p.id] !== digest).map(p => p.id) } };
  }
  function complete(input, viewer, body) {
    return run(input, ({ room, state, output }) => {
      if (!['playing', 'postgame', 'settlement'].includes(room.phase)) fail(409, '请在实际执行后或局后补录');
      const requirement = output.requirements.find(r => r.key === body.requirementKey);
      const sharedPlacement = requirement?.shared === true && requirement.kind === 'final_placements';
      const forBot = requirement && delegated(room, viewer, sharedPlacement ? { playerId: body.values?.playerId } : requirement);
      const permitted = requirement && (sharedPlacement ? viewer.isJudge || realViewer(room, viewer)
        : requirement.playerId && (forBot || viewer.isJudge || requirement.playerId === viewer.playerId));
      if (!permitted) fail(403, '只能补录本人待补信息');
      if(requirement.judgeOnly && !viewer.isJudge) fail(403,'请由裁判核对执行违规');
      if (requirement.selfOnly && !forBot && (viewer.isJudge || requirement.playerId !== viewer.playerId)) fail(403, '请由实际执行者本人补录，不能代为确认');
      if (requirement.kind === 'evidence_conflict') fail(409, '采集证据冲突，请先核对已有登记，不能用完成确认覆盖');
      if (body.complete !== true) fail(400, '请确认补录来自实际对局');
      const requestId = requirement.skillRequestId;
      let values;
      if (body.reportType === 'not_used') {
        if (requirement.kind !== 'declaration' || !['postgame', 'settlement'].includes(room.phase)) fail(409, '只能在局后确认本局未发动的可选技能');
        values = validateFormalFields([{name:'complete',type:'boolean',const:true}], body.values, room, requestId);
      } else if (body.reportType === 'completion') {
        if (requirement.kind !== 'manual_completion') fail(400, '本项必须补录具体事实，不能仅确认完成');
        if (![23, 26, 27].includes(requirement.roleId)) fail(400, '请使用实际事实对应的核对表单');
        if (!['postgame', 'settlement'].includes(room.phase) && !canConfirmAfterElimination(room, requirement)) fail(409, '请在局后确认整局完整性');
        values = validateFormalFields([{key:'complete',type:'boolean',const:true}, {key:'noTrigger',type:'boolean',optional:true}], body.values, room, requestId);
        if ([26, 27].includes(requirement.roleId)) {
          if (typeof values.noTrigger !== 'boolean') fail(400, '请明确本局是否触发');
          const triggered = requirement.roleId === 27 ? (room.current.battleReports ?? []).some(r => r.skillRequestId === requestId && r.status === 'approved')
            : !!room.current.pufferfishPlayerId;
          if (values.noTrigger === triggered) fail(400, '请先核对实际触发记录或补录本局触发');
        }
      } else {
        const form = requirement.registrationForms?.find(f => f.reportType === body.reportType && f.actionType !== 'request_skill');
        if (!form) fail(400, '请使用本项对应的补录表单');
        const requiredReport = requirement.kind === 'manual_evidence' ? ({13:'viper_target',24:'rooster_armor'})[requirement.roleId]
          : requirement.kind === 'manual_battle' ? 'peacock_battle' : null;
        if (requiredReport && body.reportType !== requiredReport) fail(400, '请补录本项所缺的具体事实');
        values = validateFormalFields(form.fields, body.values, room, requestId);
        if (requirement.kind === 'final_placements' && !viewer.isJudge && !forBot && values.playerId !== viewer.playerId) fail(403, '只能补录自己的最终名次');
        if (sharedPlacement && !requirement.missingPlayerIds.includes(values.playerId)) fail(409, '该选手已有名次，请在上方出局记录核对或更正');
        if (requirement.kind === 'elimination_timing' && !viewer.isJudge && values.playerId !== (forBot ? requirement.playerId : viewer.playerId)) fail(403, '只能补录自己的实际出局回合');
        if (body.reportType === 'upgrade_exception' && (!forBot && viewer.isJudge || values.playerId !== (forBot ? requirement.playerId : viewer.playerId))) fail(403, '请由实际无法升级的选手本人提交截图条件');
        if (values.complete && !['postgame','settlement'].includes(room.phase) && !canConfirmAfterElimination(room, requirement)) fail(409, '请在局后确认整局完整性');
        let payload = { ...values, skillRequestId: requestId };
        delete payload.complete;
        if (form.actionType === 'record_skill_battle') {
          if (body.reportType === 'rooster_courage') payload.metric = 'courage';
          if (body.reportType === 'rooster_armor') payload.metric = 'armored_win';
        }
        if (form.actionType === 'confirm_viper_target') payload = { requestId, payload: { targetId: values.targetId } };
        if (form.actionType === 'report_skunk_damage') payload.entries = values.entries.map(e => ({ ...e, outcome:'loss' }));
        if (form.actionType === 'complete_skill_collaboration') {
          if (values.completed === false) fail(400, '尚未实际执行，不能登记完成');
          payload = { requestId, playerId: requirement.playerId };
        }
        if (form.actionType === 'confirm_formal_rabbit_exception') payload = { requestId, ...values };
        if (form.actionType === 'bind_formal_fox_opponent') payload = { requestId, targetId: values.targetId, gameRound: values.gameRound };
        if (form.actionType === 'record_formal_lion_target') payload = { requestId, gameRound: values.gameRound,
          targetId: values.targetId ?? null, noElimination: values.noElimination };
        if (form.actionType === 'declare_hawk_armor') payload = { requestId, payload: values };
        if (form.actionType === 'adjudicate_panda') payload = { requestId, payload: values };
        if (form.actionType === 'revise_skill') fail(409, '请先使用现有技能详情控件更正声明，再确认补齐');
        if (form.actionType) {
          if (form.actionType === 'rank') state.automaticPlacements = (state.automaticPlacements ?? []).filter(p => p.rank !== payload.rank && p.playerId !== payload.playerId);
          action(room.id, form.actionType, payload);
        }
        if (['kill_completeness', 'flamingo_complete_kills'].includes(body.reportType)) {
          if (values.zeroKills === true && values.kills.length) fail(400, '零击杀与实际击杀登记矛盾');
          for (const kill of values.kills) {
            if (body.reportType === 'flamingo_complete_kills' && kill.killerId !== room.current.skills.find(r => r.id === requestId)?.payload.targetId) fail(400, '请仅补录技能目标的实际击杀');
            action(room.id, 'record_combat', { ...kill, skillRequestId: requestId });
          }
          if (body.reportType === 'flamingo_complete_kills') {
            const skill = room.current.skills.find(r => r.id === requestId);
            const kills = engine.getPrivateRoom(room.id).current.combatEvents.filter(e => e.killerId === skill.payload.targetId && e.lethal !== false);
            if (values.zeroKills !== (kills.length === 0) || values.targetKilledOwner !== kills.some(e => e.victimId === requirement.playerId)) fail(400, '整局击杀确认与已登记实际击杀矛盾');
          }
        }
      }
      room = engine.getPrivateRoom(room.id);
      const request = room.current.skills.find(r => r.id === requestId);
      if (requirement.kind === 'execution' && ['execution', 'upgrade_exception'].includes(body.reportType)
          && !(request?.executionConfirmed || request?.collaboration?.completedAt || request?.collaboration?.completedPlayerIds?.includes(requirement.playerId))) fail(409, '请先完成技能通知与实际执行登记');
      // This is an explicit human completeness claim, never a fabricated log
      // proof. Other players must review the resulting round before settlement.
      const finishes = requirement.kind === 'execution_violation' ? body.reportType==='execution_review' && values.complete===true
        : requirement.kind === 'manual_completion'
        ? values.complete === true || body.reportType === 'postgame_kills'
        : requirement.kind === 'manual_battle' ? body.reportType === 'peacock_battle' && values.gameRound === requirement.gameRound
        : requirement.kind === 'manual_evidence' ? [13,24].includes(requirement.roleId)
        : requirement.kind === 'kill_context' ? ['rooster_first_kill','pufferfish_trigger','pufferfish_order'].includes(body.reportType)
          && (room.current.combatEvents ?? []).some(e => e.killerId === requirement.candidate?.killerId && e.victimId === requirement.candidate?.victimId
            && e.gameRound === requirement.gameRound && Array.isArray(e.alivePlayerIds))
          && (requirement.roleId !== 26 || !!room.current.pufferfishPreRankings)
        : requirement.kind === 'declaration' ? body.reportType === 'not_used'
        : requirement.kind === 'execution' ? ['execution', 'upgrade_exception'].includes(body.reportType)
        : requirement.kind === 'manual_fox_opponent' ? body.reportType === 'fox_opponent'
        : requirement.kind === 'manual_initial_armor' ? false
        : requirement.kind === 'manual_lion_target' ? body.reportType === 'lion_target'
        : requirement.kind === 'timing_review' && body.reportType === 'panda_timing';
      if (finishes) state.resolved[requirement.key] = { key: requirement.key, playerId: requirement.playerId,
        skillRequestId: requestId, reportType: body.reportType, values, source: 'manual',
        ...(forBot ? { delegatedFor: { playerId: requirement.playerId, testBot: true } } : {}),
        submittedBy: viewer.playerId ?? 'judge', at: now(), context: context(room, requirement) };
      else {
        state.manualEntries ??= {};
        const key = hash([requirement.key, body.reportType, values]);
        state.manualEntries[key] = { key, playerId: sharedPlacement ? values.playerId : requirement.playerId, skillRequestId: requestId,
          ...(forBot ? { delegatedFor: { playerId: sharedPlacement ? values.playerId : requirement.playerId, testBot: true } } : {}),
          reportType: body.reportType, values, source: 'manual', submittedBy: viewer.playerId ?? 'judge', at: now() };
      }
      if (room.settings?.automaticReferee) engine.acceptFormalDeclarations?.(room.id);
      room.revision++;
    });
  }
  function reviewDigest(room, state) {
    return hash({ round: room.roundNumber, picks: room.current.picks, rankings: room.current.rankings,
      timings: room.current.eliminationRounds, lionTargets: room.current.formalLionTargets,
      skills: room.current.skills, battles: room.current.battleReports,
      kills: room.current.combatEvents, damage: room.current.damageReports, checks: room.current.postgameCombatChecks,
      execution:room.current.formalExecutionEvidence, penalties:room.current.formalExecutionPenalties, upgradeAssessments:room.current.formalUpgradeAssessments,
      resolved: state.resolved, manualEntries: state.manualEntries, applied: state.applied, issues: state.issues });
  }
  function pregame(input, viewer, body) {
    return run(input, ({ room, state }) => {
      if (viewer.isJudge || !members(room).some(p => p.id === viewer.playerId && (!beta(room) || !p.testBot))) fail(403, '请由本局选手本人确认');
      if (room.phase !== 'pregame' || !room.settings?.automaticReferee || body.confirmed !== true) fail(409, '请先完成本人赛前准备');
      const ready = formalPregameReadiness(room, state.pregameReady);
      if (!ready.declinablePlayerIds.includes(viewer.playerId) && !ready.declinedPlayerIds.includes(viewer.playerId))
        fail(409, '只有尚未发动的赛前主动技能可以确认本局不发动');
      state.pregameReady ??= {};
      state.pregameReady[viewer.playerId] = formalPregameChoiceDigest(room, viewer.playerId);
      botReady(room, state);
      const progress = engine.advanceFormalRoom(room.id, { pregameReadyPlayerIds: formalPregameReadiness(room, state.pregameReady).confirmedPlayerIds });
      state.flowNotice = progress.waiting?.reason ?? null;
      engine.getPrivateRoom(room.id).revision++;
    });
  }
  function issueDigest(room, issue) {
    return hash({ issue: issue.digest ?? issue.key, rankings: room.current.rankings, skills: room.current.skills,
      battles: room.current.battleReports, kills: room.current.combatEvents, timings: room.current.eliminationRounds });
  }
  function conflict(input, viewer, body) {
    return run(input, ({ room, state }) => {
      const issue = state.issues.find(item => item.key === body.issueKey);
      if (!issue) fail(409, '该差异已处理，请刷新本局记录');
      if (issue.blocking || issue.canVote === false) fail(409, '实际名单存在冲突，请先更正采集绑定，不能通过投票覆盖');
      const result = recordFormalConflictVote({ players: room.players, issueKey: issue.key, digest: issueDigest(room, issue),
        betaTest: beta(room) ? room.betaTest : undefined,
        votes: state.conflictVotes, playerId: viewer.playerId, isJudge: viewer.isJudge === true,
        confirmed: body.confirmed, note: body.note, at: now() });
      state.conflictVotes = result.votes;
      if (result.review.resolved) {
        state.resolvedConflicts ??= {};
        state.resolvedConflicts[issue.key] = { ...issue, reviewedAt: now(), reviewDigest: issueDigest(room, issue) };
        state.issues = state.issues.filter(item => item.key !== issue.key);
        const req = projectFormalAnimalAutomation({ room, projections: input.state?.projections ?? [] }).requirements.find(r => r.key === issue.key);
        if (req) state.resolved[req.key] = { key: req.key, source: 'group_review', playerId: req.playerId, context: context(room,req), at: now() };
      }
      room.revision++;
    });
  }
  function confirm(input, viewer) {
    const currentRoom = engine.getPrivateRoom(input.roomId);
    if (viewer.isJudge || !members(currentRoom).some(p => p.id === viewer.playerId && (!beta(currentRoom) || !p.testBot))) fail(403, '请由本局选手本人确认');
    return run(input, ({ room, state, output }) => {
      if (!['postgame', 'settlement'].includes(room.phase)) fail(409, '本局结束后才能共同核对结果');
      if (output.requirements.length || state.issues.length) fail(409, '请先补齐待补信息并处理证据冲突');
      state.reviews[viewer.playerId] = reviewDigest(room, state); room.revision++;
      botReviews(room, state, output);
      if (room.settings?.automaticReferee && members(room).length === 8
          && members(room).every(p => state.reviews[p.id] === reviewDigest(room, state))) {
        if (room.phase === 'postgame') action(room.id, 'prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(room).waitingIds });
        action(room.id, 'confirm_settlement', {});
      }
    });
  }
  function guard(room) {
    const state = pendingStates.get(stateKey(room)) ?? load(room);
    if (projection(room, projections(room.id), state).requirements.length || state.issues.length) fail(409, '仍有采集待补信息或证据冲突，请先完成本局核对');
    const digest = reviewDigest(room, state);
    if (members(room).length !== 8 || members(room).some(p => state.reviews[p.id] !== digest)) fail(409, '请等待本局八位选手共同确认结果');
  }
  return { run, visible, complete, confirm, conflict, pregame, guard };
}
