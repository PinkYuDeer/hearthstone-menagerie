/** Pure round suppression compilation. Definitions supply candidate Effects;
 * callers retain ownership of command records and the single derivation cycle. */
import { canonicalText, immutable } from '#server/engine/rules/shared/immutable.mjs';
import { validateEffect } from '#server/engine/rules/kernel/effects.mjs';

const round = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const sameScope = (left, right) => left != null && right != null && canonicalText(left) === canonicalText(right);
const live = ({ use, review }) => ['pending', 'approved'].includes(review?.status ?? 'pending')
  && !use.withdrawal?.active && !use.withdrawal?.at && !use.withdrawal?.causeUseId && !review?.interruption;
const sourceUse = candidate => candidate.effect.source.useId ?? candidate.effect.source.instanceId;
const sourceOrder = (left, right) => left.effect.round - right.effect.round || left.acceptedOrder - right.acceptedOrder
  || String(sourceUse(left)).localeCompare(String(sourceUse(right)));
const windowIdentity = row => canonicalText([row.scope, row.sourceUseId, row.targetId, row.gameRound]);
const evidenceNeed = (effect, outcome, kind, key, reason) => ({
  key: `${effect.key}:suppression:${canonicalText([kind, key])}`, state: outcome.state,
  source: outcome.source ?? 'suppression', reason, query: { kind, key, op: 'get' }, refs: outcome.refs ?? [],
  audience: ['judge'], blocks: ['settlement->committed'],
});

/** A saved accepted declaration remains spent after a real interruption, even
 * if a later ordinary command rejects or withdraws the interrupted declaration. */
export function isUseSpent({ use, review }, runtimeState = {}) {
  return review?.interruption?.consumesCharge === true
    || runtimeState.interruptions?.some(row => row.useId === use.id && row.consumesCharge === true)
    || review?.status !== 'rejected' && !use.withdrawal?.active && !use.withdrawal?.at && !use.withdrawal?.causeUseId;
}

export function compileSuppression({ candidates, links, effectiveRounds, clock, scope, applyInteractions }) {
  const relevant = candidates.filter(candidate => sameScope(candidate.scope, scope));
  for (const candidate of relevant) {
    validateEffect(candidate.effect);
    if (candidate.effect.kind !== 'constraint' || !round(candidate.effect.round)
        || !Number.isSafeInteger(candidate.acceptedOrder) || candidate.acceptedOrder < 0) {
      throw new TypeError('Suppression candidates require a timed constraint and accepted record order');
    }
  }
  if (!relevant.length) return immutable({ scope, windows: [], interruptions: [], quarantinedUseIds: [], needs: [], announcements: [] });
  if (!['known', 'unknown', 'conflict'].includes(clock?.state)) throw new TypeError('Suppression requires a clock outcome');
  if (clock.state === 'known' && (!round(clock.value?.gameRound) || !['recruit', 'combat', 'complete'].includes(clock.value.phase))) {
    throw new TypeError('Suppression requires an explicit game round and clock phase');
  }
  if (typeof applyInteractions !== 'function') throw new TypeError('Suppression requires the current interaction pipeline');
  const windows = [], announcements = [], needs = clock.state === 'known' ? []
    : [evidenceNeed(relevant[0].effect, clock, 'game.clock', {}, 'suppression_clock_unresolved')];
  const effects = [], triggered = new Set(), quarantined = new Set();
  const interrupted = new Map(), effectiveSources = new Set(), seen = new Set();
  for (const candidate of [...relevant].sort(sourceOrder)) {
    const effect = candidate.effect, sourceUseId = sourceUse(candidate);
    const effective = clock.state === 'known' && clock.value.gameRound >= effect.round;
    if (!effective && !candidate.announce || interrupted.has(sourceUseId) || quarantined.has(sourceUseId)) continue;
    const source = links.links.find(link => link.use.id === sourceUseId);
    if (source && !live(source)) continue;
    const applied = applyInteractions(effect);
    if (!applied || !applied.effect || !Array.isArray(applied.needs)) {
      throw new TypeError('Suppression interaction result must contain an Effect and needs');
    }
    needs.push(...applied.needs);
    if (effective) for (const key of applied.triggered ?? []) triggered.add(key);
    if (applied.needs.length) continue;
    validateEffect(applied.effect);
    if (applied.effect.key !== effect.key || applied.effect.kind !== 'constraint'
        || applied.effect.round !== effect.round || canonicalText(applied.effect.source) !== canonicalText(effect.source)) {
      throw new TypeError('Suppression interactions cannot replace the source identity or effective round');
    }
    if (!effective) { announcements.push(applied.effect); continue; }
    effects.push(applied.effect, ...(applied.derived ?? []));
    if (applied.effect.immune) continue;
    const window = { sourceUseId, sourceInstanceId: effect.source.instanceId, targetId: applied.effect.recipient,
      gameRound: effect.round, scope, refs: applied.effect.refs ?? [], effect: applied.effect };
    const identity = windowIdentity(window);
    if (seen.has(identity)) continue;
    seen.add(identity); windows.push(window); effectiveSources.add(sourceUseId);
    for (const link of links.links) {
      const { use, identity } = link, effectiveRound = effectiveRounds.get(use.id);
      if (!identity || !live(link) || effectiveSources.has(use.id) || !['native', 'copy'].includes(identity.origin)
          || use.submittedPhase !== 'during' || identity.subjectId !== window.targetId
          || interrupted.has(use.id)) continue;
      if (round(use.submittedGameRound) && use.submittedGameRound > window.gameRound
          || round(effectiveRound) && effectiveRound < window.gameRound) continue;
      if (!round(use.submittedGameRound) || !round(effectiveRound)) {
        quarantined.add(use.id);
        needs.push(evidenceNeed(effect, { state: 'unknown' }, 'declaration.round', { useId: use.id },
          'suppression_declaration_round_missing'));
        continue;
      }
      if (use.submittedGameRound > window.gameRound || effectiveRound < window.gameRound) continue;
      interrupted.set(use.id, { useId: use.id, instanceId: identity.instanceId,
        sourceUseId, sourceInstanceId: window.sourceInstanceId, targetId: window.targetId,
        gameRound: window.gameRound, scope, consumesCharge: true });
    }
  }
  return immutable({ scope, windows, interruptions: [...interrupted.values()], quarantinedUseIds: [...quarantined],
    needs, effects, announcements, triggered: [...triggered] });
}

export function suppressedRounds({ windows, subjectId, origin, scope }) {
  return new Set(!['native', 'copy'].includes(origin) ? [] : windows.filter(window => sameScope(window.scope, scope)
    && window.targetId === subjectId).map(window => window.gameRound));
}

/** Used only on definition-declared per-round observations, before choosing a
 * once-per-game winner. It never filters placement, terminal or interceptor data. */
export function filterRoundObservations(rows, { windows, subjectId, origin, scope, roundOf }) {
  const rounds = suppressedRounds({ windows, subjectId, origin, scope });
  return rows.filter(row => !rounds.has(roundOf(row)));
}

export function assertDeclarationAllowed({ windows, subjectId, actorType, stage, kind, declarationRound, scope }) {
  if (stage !== 'during' || actorType === 'god' || kind === 'copy') return;
  if (!round(declarationRound)) throw new TypeError('During declaration requires its explicit game round');
  if (suppressedRounds({ windows, subjectId, origin: 'native', scope }).has(declarationRound)) {
    throw Object.assign(new Error('本回合动物技能受到抑制，不能提交场内声明'), { status: 409, code: 'ABILITY_SUPPRESSED' });
  }
}
