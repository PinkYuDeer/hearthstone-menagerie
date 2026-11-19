/**
 * 取证约束：
 * `survival.killable` 在战果时点关联同源、本地主体、回合和区间的开场→保护→严格战果，全跨度连续；原始星级优先，空板潜力为
 * 零，免疫与伤害上限计入可击杀条件，冰箱单独保留。缺字段只作部分反证，独立来源不能拼完整链；倒序或战果后的保护不能当开场
 * 证据。生还范围按逐回合战果闭合，幽灵原始事实保留，狗沿用现行v2资格不计分。
 */
import { declarationUses, declarationReviews } from '#server/engine/rules/shared/declaration-records.mjs';
import { factPlayerId, factGameRound, factRequestId } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { known, unknown, conflict, mergeRows, selected, effectiveFactEvents, withinProjection, keyObject, uniqueRefs, human,
  integer }
  from '#server/engine/rules/facts/support/common.mjs';
import { currentRecord } from '#server/engine/rules/facts/support/qualification.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { provenObservations, intervalInterrupted } from '#server/ingest/storage/continuity.mjs';
import boardFact from '#server/engine/rules/facts/board-combat-start.mjs';
import battleFact from '#server/engine/rules/facts/battle-result.mjs';

const amount = value => integer(value, 0, 1_000_000);
const evidence = value => typeof value === 'string' && value.length > 0
  || Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.length > 0);
const sameTurn = (a, b) => a.sourceId === b.sourceId && a.key.playerId === b.key.playerId
  && a.key.gameRound === b.key.gameRound;

function protectionObservation(record, gameRound) {
  const v = record.value;
  if (record.phase !== 'combat' || v.trigger !== 'combat_setup_complete'
    || v.quality !== 'observed_setup_boundary' || v.complete === false) return null;
  const own = v.players?.filter(row => row.playerId === record.playerId) ?? [];
  const invalid = v.round != null && v.round !== gameRound || v.observedRound != null && v.observedRound !== gameRound
    || v.phase != null && v.phase !== 'combat' || own.length !== 1 || !evidence(own[0]?.evidence)
    || (record.missing ?? []).some(issue => /^(round|observedRound|phase|players):/.test(issue));
  return { key: { playerId: record.playerId, gameRound }, state: 'unknown', value: null, record,
    intervalId: record.sourceContext?.intervalId ?? null,
    ...(invalid ? { reason: 'combat_protection_unproven' } : { self: own[0] }) };
}

/** Freeze one opening/protection chain. Never combine fields from other sources. */
function startConditions(board, protection, opening) {
  const self = protection.self, partial = {}, v = opening?.value;
  if (!self) return { partial };
  if (typeof self.iceBlock === 'boolean') partial.hasIceBlock = self.iceBlock;
  if (self.immune === true) partial.killable = false;
  const pair = board?.value ?? board?.partial;
  if (pair?.opponentId) partial.opponentId = pair.opponentId;
  if (typeof pair?.ghost === 'boolean') partial.ghost = pair.ghost;
  if (!v || !pair?.opponentId) return { partial };
  const ownRows = v.players?.filter(row => row.playerId === protection.key.playerId) ?? [];
  const opponents = v.players?.filter(row => row.playerId === pair.opponentId) ?? [];
  const protectedOpponents = protection.record.value.players?.filter(row => row.playerId === pair.opponentId) ?? [];
  const disagreements = ['health', 'armor'].some(name => ownRows.length === 1
    && amount(ownRows[0][name]) && amount(self[name]) && ownRows[0][name] !== self[name]);
  const opponentTier = opponents.length === 1 && integer(opponents[0].tavernTier, 1, 7) ? opponents[0].tavernTier : null;
  const protectedTier = protectedOpponents.length === 1 && evidence(protectedOpponents[0].evidence)
    && integer(protectedOpponents[0].tavernTier, 1, 7) ? protectedOpponents[0].tavernTier : null;
  if (disagreements || opponentTier !== null && protectedTier !== null && opponentTier !== protectedTier)
    return { partial, conflict: true };
  const life = integer(self.health, 1, 1_000_000) && amount(self.armor) && amount(self.health + self.armor)
    ? self.health + self.armor : null;
  const units = board.state === 'known' ? board.value.opponentBoard : null;
  const tavern = opponentTier ?? protectedTier;
  const potential = units?.length === 0 ? 0 : units && tavern !== null
    && units.every(row => integer(row.tavernTier, 1, 7))
    ? tavern + units.reduce((sum, row) => sum + row.tavernTier, 0) : null;
  const cap = self.damageCapEnabled === false ? potential : self.damageCapEnabled === true
    && integer(self.damageCap, 1, 1_000_000) && potential !== null ? Math.min(potential, self.damageCap) : null;
  if (life !== null && (potential !== null && potential < life
    || self.damageCapEnabled === true && integer(self.damageCap, 1, 1_000_000) && self.damageCap < life))
    partial.killable = false;
  else if (self.immune === false && life !== null && cap !== null) partial.killable = cap >= life;
  return { partial, life };
}

function automaticSurvival(room, snapshot, options = {}) {
  const boards = boardFact.automatic.extract(room, snapshot, options);
  const protections = provenObservations(room, snapshot, 'protections', protectionObservation);
  const results = battleFact.automatic.extract(room, snapshot).filter(row => row.outcome != null);
  const sourceOf = row => snapshot.sources.find(source => source.sourceId === row.sourceId);
  const continuous = (a, b, sections) => sameTurn(a, b) && a.seq < b.seq && a.intervalId === b.intervalId
    && !intervalInterrupted(snapshot, sourceOf(a), a.seq, b.seq, a.intervalId, sections);
  const starts = protections.flatMap(protection => {
    if (!protection.self || protection.reason) return [{ ...protection, partial: null }];
    // Core's setup protection is emitted immediately after its opening. Once a
    // strict result is observed, later setup-labelled rows cannot be that start.
    if (results.some(result => sameTurn(result, protection) && result.seq <= protection.seq
      && (result.value || result.partial))) return [];
    const related = boards.map(board => {
      const record = sourceOf(board).rounds.find(round => round.round === board.key.gameRound)
        ?.sections.combatOpenings.find(record => record.seq === board.seq);
      return { ...board, intervalId: record?.sourceContext?.intervalId ?? null, record };
    }).filter(board => (board.value || board.partial || board.state === 'conflict')
      && continuous(board, protection, ['combatOpenings', 'protections']));
    if (!related.length) return [{ ...protection, partial: null, reason: 'combat_survival_opening_unproven' }];
    return related.map(board => {
      const conditions = startConditions(board, protection, board?.record);
      const { record: _record, self: _self, ...metadata } = protection;
      return { ...metadata, ...conditions, state: conditions.conflict || board?.state === 'conflict' ? 'conflict' : 'unknown',
        refs: [...protection.refs, ...(board?.refs ?? [])], startSeq: board?.seq ?? protection.seq,
        reason: 'combat_survival_result_missing' };
    });
  });
  const observations = results.flatMap(result => {
    // The shared extractor deliberately clears partials when raw ownership,
    // timing or continuity failed. Its audit metadata is not physical proof.
    if (!result.value && !result.partial) return [{ ...result, partial: null }];
    const related = starts.filter(start => continuous(start, result, ['combatOpenings', 'protections', 'combatResults'])
      && !intervalInterrupted(snapshot, sourceOf(start), start.startSeq, result.seq, start.intervalId,
        ['combatOpenings', 'protections', 'combatResults']));
    const raw = sourceOf(result).rounds.find(round => round.round === result.key.gameRound)
      ?.sections.combatResults.find(record => record.seq === result.seq)?.value;
    if (!raw || ![raw.healthLost, raw.armorLost, raw.damageApplied].every(amount))
      return [{ ...result, state: 'unknown', value: null, partial: null, reason: 'combat_survival_damage_invalid' }];
    const survived = result.outcome === 'loss' ? result.lethal === false : true;
    const pairing = result.value ?? result.partial ?? {};
    const partial = { ...(pairing.opponentId ? { opponentId: pairing.opponentId } : {}),
      ...(typeof pairing.ghost === 'boolean' ? { ghost: pairing.ghost } : {}), survived };
    return (related.length ? related : [null]).map(start => {
      const p = start?.partial ?? {}, refs = [...result.refs, ...(start?.refs ?? [])];
      const invalid = result.state === 'conflict' || start?.state === 'conflict'
        || p.opponentId != null && p.opponentId !== partial.opponentId
        || p.ghost != null && partial.ghost != null && p.ghost !== partial.ghost
        || start?.life != null && result.outcome === 'loss' && (result.lethal
          ? raw.damageApplied < start.life : raw.damageApplied >= start.life);
      // Nullable fields are not complete automatic observations. Two sources
      // may corroborate a partial, but cannot fill each other's missing fields.
      const complete = !invalid && result.state === 'known' && typeof p.killable === 'boolean'
        && typeof p.hasIceBlock === 'boolean' && !!start && !start.reason?.startsWith('combat_protection_');
      return { ...result, refs, state: invalid ? 'conflict' : complete ? 'known' : 'unknown',
        value: complete ? { opponentId: partial.opponentId, ghost: partial.ghost,
          survived, killable: p.killable ?? null, hasIceBlock: p.hasIceBlock ?? null } : null,
        partial: complete ? null : { ...p, ...partial }, reason: 'combat_survival_conditions_unproven' };
    });
  });
  return [...observations, ...starts.map(({ record: _record, self: _self, ...row }) => row)];
}

/** Raw survival, lethal potential and protection observations. No animal threshold or score. */
function observations(room, context = {}) {
  const reports = factRecordRows(room, 'battleClaims').filter(row => currentRecord(row)
    && withinProjection(row, context) && (factInput(row).metric === 'survival' || factInput(row).metric == null && factInput(row).killable != null))
    .map(record => {
      const input = factInput(record), requestId = factRequestId(record);
      const subjects = declarationUses(room).filter(use => use.id === requestId).map(use => use.playerId);
      for (const review of declarationReviews(room))
        if (review.id === requestId && review.abilityRef) subjects.push(review.abilityRef.playerId);
      return { record, collection: 'battleReports', value: { ...input,
        playerId: factPlayerId(record) ?? (subjects.length === 1 ? subjects[0] : undefined) } };
    });
  const physical = effectiveFactEvents(room, context).filter(row => currentRecord(row)
    && (factInput(row).lethal === false || factInput(row).hasIceBlock === true)
    && [factInput(row).killable, factInput(row).survivedKillable, factInput(row).couldBeKilled, factInput(row).hasIceBlock].some(value => typeof value === 'boolean'))
    .map(record => { const input = factInput(record); return { record, collection: 'combatEvents', value: { ...input,
      playerId: input.victimId, opponentId: input.killerId, survived: input.lethal === false,
      killable: input.killable ?? input.survivedKillable ?? input.couldBeKilled ?? null, hasIceBlock: input.hasIceBlock } }; });
  return [...reports, ...physical].filter(row => context.subjectId == null || factPlayerId(row) === context.subjectId);
}
function survivalKeys(room, context) {
  return [...new Map(observations(room, context).map(row => [JSON.stringify([factPlayerId(row), factGameRound(row)]),
    { playerId: factPlayerId(row), gameRound: factGameRound(row) }])).values()];
}
function survival(room, key, context = {}) {
  const query = keyObject(key);
  const current = observations(room, context);
  const matched = current.filter(row => selected(row, query));
  if (!matched.length) return unknown('fact_missing', 'survival');
  const sameEvent = current.filter(row => matched.some(other => factPlayerId(other) === factPlayerId(row) && factGameRound(other) === factGameRound(row)));
  const manual = sameEvent.filter(human), rows = manual.length ? manual : sameEvent;
  const outcomes = rows.map(row => mergeRows([row], value => factInput(value), row.collection,
    { refs: value => sourceRefs(room, value, value.collection) }));
  const refs = uniqueRefs(outcomes.flatMap(row => row.refs));
  const unresolved = outcomes.find(row => row.state === 'conflict') ?? outcomes.find(row => row.state !== 'known');
  if (unresolved) return { ...unresolved, refs };
  if (rows.some(row => !(room.roster.players ?? []).some(player => player.id === factPlayerId(row))))
    return { ...unknown('survival_subject_missing'), refs };
  if (rows.some(row => !Number.isSafeInteger(factGameRound(row))))
    return { ...unknown('survival_timing_missing'), refs };
  if (rows.some(row => factInput(row).opponentId === factPlayerId(row) || !(room.roster.players ?? []).some(player => player.id === factInput(row).opponentId)
    || ![true, false, null, undefined].includes(factInput(row).killable) || typeof factInput(row).survived !== 'boolean'
    || ![true, false, null, undefined].includes(factInput(row).hasIceBlock)))
    return { ...conflict('survival_observation_invalid'), refs };
  const values = {};
  for (const name of ['killable', 'survived', 'hasIceBlock', 'opponentId']) {
    const observed = [...new Set(rows.map(row => factInput(row)[name]).filter(value => value != null))];
    if (observed.length > 1) return { ...conflict('survival_observations_disagree'), refs };
    values[name] = observed[0] ?? null;
  }
  return known({ playerId: factPlayerId(rows[0]), gameRound: factGameRound(rows[0]), ...values },
    outcomes.some(row => row.source === 'human') ? 'human' : 'survival', { refs });
}

export default defineFact({
  automatic: { extract: automaticSurvival },
  manual: manualInput({ title: '战斗致死条件与保护', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('实际对手'),
      killable: field('boolean', '开战时是否可被击杀（计入免疫与伤害上限）', { nullable: true }),
      survived: field('boolean', '是否存活'), hasIceBlock: field('boolean', '是否有寒冰屏障', { nullable: true }),
      ghost: field('boolean', '对手是否为幽灵', { optional: true }) },
    check: (_room, key, value) => key.playerId !== value.opponentId }),
  kind: 'survival.killable', scope: 'turnPlayer', boundary: 'combatResult', coverage: 'survival',
  shape: { killable: 'boolean|null', survived: 'boolean', hasIceBlock: 'boolean|null', ghost: 'boolean|omitted' },
  visibility: 'owner_private', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'survival', authority: 'judge' },
    ingest: { claimKinds: ['battle.damage'], sections: ['battles', 'combatOpenings', 'protections', 'buildObservations'] } },
  read: survival, keys: survivalKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('survival'),
});
