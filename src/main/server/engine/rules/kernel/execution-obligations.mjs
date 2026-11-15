/** Constraint work is grouped by logical use and original affected player.
 * Source: architecture §§6–7 / checklist 4.1,4.3, confirmed 2026-11-05. */
/** @typedef {import('../../room/records/receipt-record-types.js').ExecutionEffect} ExecutionEffect */
/** @typedef {import('../../room/records/receipt-record-types.js').ExecutionContent} ExecutionContent */
/** @typedef {import('../../room/records/receipt-record-types.js').ObligationDefinition} ObligationDefinition */
/** @typedef {import('../../room/records/receipt-record-types.js').RAMProjectedObligations} RAMProjectedObligations */
import { defineObligation, reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { evaluateConstraint } from '#server/engine/rules/constraints/define.mjs';
import { canonical, frozenInPlace, immutable } from '#server/engine/rules/shared/immutable.mjs';

const encoded = value => JSON.stringify(canonical(value));
/** @param {import('../../room/records/receipt-record-types.js').ExecutionEffectSource} source */
const root = source => source.useId ?? source.legacyRequestId ?? source.instanceId;
const exits = ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'];
const sourceMatches = (activation, source) => activation.instance.instanceId === source.instanceId
  && (activation.use?.id ?? activation.source?.legacyRequestId ?? null) === (source.useId ?? source.legacyRequestId ?? null);

/** @type {(keyof import('../../room/records/receipt-record-types.js').ExecutionSource)[]} */
const sourceFields = ['instanceId', 'animalKey', 'origin', 'ownerId', 'subjectId', 'useId', 'grantUseId', 'legacyRequestId'];
// The resolved identity changes execution; the originally selected animal is
// presentation metadata and must not invalidate an otherwise identical receipt.
/** @param {import('../../room/records/receipt-record-types.js').ExecutionSource} source
 * @returns {import('../../room/records/receipt-record-types.js').ExecutionSource} */
const executionSource = source => Object.fromEntries(sourceFields.filter(field => Object.hasOwn(source, field))
  .map(field => [field, source[field]]));

/** @param {ExecutionEffect[]} effects
 * @returns {import('../../room/records/receipt-record-types.js').ExecutionInstruction[]} */
function instructionsFor(effects) {
  const rows = new Map();
  for (const effect of effects) {
    const from = effect.window?.fromRound ?? effect.round, until = effect.window?.throughRound ?? effect.round;
    for (let gameRound = from; gameRound <= until; gameRound++) {
      const row = { playerId: effect.recipient, rule: effect.rule, gameRound,
        layers: (effect.reflectionLayers ?? []).map(layer => ({ key: layer.key, nonScoreReward: layer.nonScoreReward,
          selfReflection: layer.selfReflection, source: executionSource(layer.source) })) };
      rows.set(encoded(row), row);
    }
  }
  return [...rows.values()].sort((a, b) => a.gameRound - b.gameRound || encoded(a).localeCompare(encoded(b)));
}

/** @param {ObligationDefinition} row @param {RAMProjectedObligations} recorded */
const reconcileOne = (row, recorded) => reconcileObligations([row], recorded[row.key] ? { [row.key]: recorded[row.key] } : {})[row.key];

/** @param {ExecutionEffect} effect
 * @returns {effect is ExecutionEffect & {notificationWindow:{fromRound:number;throughRound:number|null}}} */
const notificationEffect = effect => !!effect.notificationWindow;
/** @param {ExecutionEffect[]} effects
 * @param {import('../../room/records/receipt-record-types.js').ExecutionInstruction[]} instructions
 * @returns {(import('../../room/records/receipt-record-types.js').ExecutionInstruction|
 * import('../../room/records/receipt-record-types.js').NotificationInstruction)[]} */
function notificationInstructions(effects, instructions) {
  const ranged = effects.filter(notificationEffect);
  if (ranged.length !== effects.length) return instructions;
  const output = [];
  const ordered = ranged.toSorted((a, b) => a.notificationWindow.fromRound - b.notificationWindow.fromRound);
  for (const effect of ordered) {
    const row = { playerId: effect.recipient, rule: effect.rule, ...effect.notificationWindow,
      layers: (effect.reflectionLayers ?? []).map(layer => ({ key: layer.key, nonScoreReward: layer.nonScoreReward,
        selfReflection: layer.selfReflection, source: executionSource(layer.source) })) };
    const previous = output.at(-1);
    if (previous && previous.throughRound === row.fromRound - 1 && previous.playerId === row.playerId
      && previous.rule === row.rule && encoded(previous.layers) === encoded(row.layers)) previous.throughRound = row.throughRound;
    else if (!output.some(item => encoded(item) === encoded(row))) output.push(row);
  }
  return output;
}

/** @param {import('../../room/records/receipt-record-types.js').ReceiptRecords} records
 * @param {string[]} judgeIds
 * @param {ObligationDefinition} ack @param {RAMProjectedObligations} recorded
 * @param {import('../../room/records/receipt-record-types.js').ExecutionActivation} owner
 * @param {import('../../room/records/receipt-record-types.js').ReceiptScope} scope */
function notificationConfirmation(records, judgeIds, ack, recorded, owner, scope) {
  const current = reconcileOne(ack, recorded);
  return (records.notificationConfirmations ?? []).find(row => row.kind === 'notificationConfirmation'
    && row.allPlayersInformed === true && typeof row.id === 'string' && row.id && typeof row.at === 'string' && row.at
    && row.useId === ack.useId && row.instanceId === ack.instanceId && row.key === ack.key
    && row.digest === ack.digest && row.generation === current.generation
    && encoded(row.audience) === encoded(ack.audience) && encoded(row.scope) === encoded(scope)
    && (row.actor?.role === 'judge' && judgeIds.includes(row.actor.id)
      || row.actor?.role === 'player' && row.actor.playerId === owner.instance.owner
        && row.actor.id === row.actor.playerId && owner.instance.origin !== 'symbiosis')) ?? null;
}

/** Only qualified rule facts or a receipt for this exact digest can conclude
 * execution. A declaration, notification or old aggregate flag cannot.
 * @param {import('../../room/records/receipt-record-types.js').ExecutionDerivationInput} input */
export function deriveExecutionObligations({ effects, announcements = [], activations, contextFor, constraints,
  records, game, recorded = {} }) {
  /** @type {Map<string, import('../../room/records/receipt-record-types.js').ExecutionGroup>} */
  const grouped = new Map();
  /** @type {ObligationDefinition[]} */
  const wanted = [];
  const groups = [];
  const candidates = [...effects.map(effect => ({ effect, forecast: false })),
    ...announcements.map(effect => ({ effect, forecast: true }))];
  for (const { effect, forecast } of candidates.filter(({ effect }) => effect.kind === 'constraint' && !effect.immune)) {
    const owner = activations.find(activation => sourceMatches(activation, effect.source));
    if (!owner?.instance.definition.execution) continue;
    const originalRecipient = effect.originalRecipient ?? effect.recipient;
    const key = encoded([root(effect.source), originalRecipient]);
    if (!grouped.has(key)) grouped.set(key, { key, owner, originalRecipient, forecast, effects: [] });
    const group = grouped.get(key);
    if (group) group.effects.push(effect);
  }
  for (const group of grouped.values()) {
    const { owner, originalRecipient } = group, source = group.effects[0].source;
    const facet = owner.instance.definition.execution;
    if (!facet?.mode) throw new TypeError('Undefined obligation content');
    const requireEvidence = owner.review?.evidenceRequired === true, mechanical = game.mechanical === true;
    const binding = game.binding;
    const godBinding = binding?.boundPlayerId && owner.instance.origin === 'symbiosis'
      ? { boundPlayerId: binding.boundPlayerId,
        ...(Object.hasOwn(binding, 'bindingSource') ? { bindingSource: binding.bindingSource } : {}),
        ...(Object.hasOwn(binding, 'boundAtGameRound') ? { boundAtGameRound: binding.boundAtGameRound } : {}) } : null;
    const instructions = instructionsFor(group.effects);
    const required = instructions.filter(instruction => constraints.find(row => row.rule === instruction.rule)?.exempt !== true);
    const effectiveReversal = group.effects.some(effect => effect.reflected &&
      (originalRecipient !== source.subjectId || constraints.find(row => row.rule === (effect.originalRule ?? effect.rule))?.onReflect.inverse));
    if (!required.length) {
      const clock = contextFor(owner).facts.get('game.clock');
      const effective = clock.state === 'known' && Number.isSafeInteger(clock.value?.gameRound)
        && instructions.every(instruction => clock.value.gameRound >= instruction.gameRound);
      groups.push({ ...group, instructions, executionKey: null, evidenceKeys: [], effectiveReversal,
        actual: effective, confirmed: false, notification: false,
        observations: instructions.map(() => ({ state: 'notApplicable', refs: [] })),
        useId: root(source), instanceId: source.instanceId, noEffect: !effectiveReversal, completed: effective });
      continue;
    }
    const audience = [...new Set(required.map(row => row.playerId))].sort();
    const ranges = group.effects.map(effect => effect.executionRange).filter(Boolean);
    const executionRange = ranges[0] ?? null;
    if (ranges.some(range => encoded(range) !== encoded(executionRange))) throw new TypeError('Continuous execution ranges disagree');
    // These contents are built here, owned by the derivation and never mutated:
    // freezing them once lets every derived obligation share the frozen copy.
    /** @type {ExecutionContent} */
    const contentValue = { originalRecipient, instructions: required, evidenceRevision: owner.review?.evidenceRevision ?? 0,
      requireEvidence, mode: facet.mode, mechanical,
      ...(godBinding ? { godBinding } : {}),
      ...(executionRange ? { executionRange } : {}) };
    /** @type {ExecutionContent} */
    const content = frozenInPlace(contentValue);
    const common = { useId: root(source), instanceId: source.instanceId, audience,
      slot: `execution:${encoded(originalRecipient)}`, visibility: ['judge', ...audience], content };
    /** @type {ExecutionContent} */
    const notificationValue = executionRange ? { originalRecipient,
      instructions: notificationInstructions(group.effects.filter(effect =>
        constraints.find(row => row.rule === effect.rule)?.exempt !== true), required), evidenceRevision: content.evidenceRevision,
      requireEvidence: content.requireEvidence, mode: content.mode, mechanical: content.mechanical,
      ...(content.godBinding ? { godBinding: content.godBinding } : {}) } : content;
    /** @type {ExecutionContent} */
    const notificationContent = frozenInPlace(notificationValue);
    const notificationCommon = { ...common, content: notificationContent };
    const finite = !executionRange || executionRange.state === 'known' && Number.isSafeInteger(executionRange.throughRound);
    const closed = group.effects.every(effect => effect.windowClosed === true);
    const optionalReceipt = facet.acknowledgementBlocksProgress === false;
    const receiptOnly = optionalReceipt && !mechanical && !requireEvidence;
    const blocks = closed && !mechanical && !requireEvidence || receiptOnly ? [] : exits;
    const executionRole = finite ? 'judge' : null;
    const template = defineObligation({ ...common, kind: 'confirmExecution', receiptRole: executionRole, blocks });
    const receiptKey = { requestId: root(source), obligationKey: template.key, obligationDigest: template.digest };
    const ownDeclaration = facet.applicantAcknowledges === true && owner.instance.origin === 'native' && owner.use != null
      && audience.length === 1 && audience[0] === owner.instance.owner && owner.review?.status === 'approved';
    const notice = defineObligation({ ...notificationCommon, kind: 'notify', receiptRole: 'system', blocks: [] });
    const pendingAck = defineObligation({ ...notificationCommon, kind: 'acknowledge', receiptRole: 'audience',
      blocks: [...(mechanical || optionalReceipt ? [] : blocks),
        ...(facet.pregameAcknowledgement ? ['pregame->playing'] : [])],
      resolved: ownDeclaration, resolution: ownDeclaration ? frozenInPlace({ kind: 'ownDeclaration', useId: owner.use?.id }) : null });
    const confirmation = notificationConfirmation(records.receipts ?? {}, game.judgeIds ?? [], pendingAck, recorded, owner, contextFor(owner).scope);
    const ack = confirmation && !ownDeclaration ? defineObligation({ ...pendingAck, resolved: true,
      resolution: frozenInPlace({ ...confirmation }) }) : pendingAck;
    wanted.push(notice, ack);
    if (group.forecast) {
      groups.push({ ...group, instructions, executionKey: null, evidenceKeys: [], effectiveReversal,
        actual: false, confirmed: false, notification: false, observations: [], useId: common.useId,
        instanceId: common.instanceId, noEffect: false, completed: false });
      continue;
    }
    const evidence = requireEvidence ? audience.map(playerId => defineObligation({ ...common, audience: [playerId],
      kind: 'evidence', receiptRole: finite ? 'evidence' : null, blocks, content: frozenInPlace({ ...content, playerId }),
      // Evidence uploads after cutover bind their proof to this semantic digest.
      // Legacy screenshots are admitted only by the one-time migration adapter.
      resolved: false })) : [];
    wanted.push(...evidence);
    const ctx = contextFor(owner), observations = instructions.map(instruction => {
      const definition = constraints.find(row => row.rule === instruction.rule);
      if (!definition) return { state: 'unknown', refs: [] };
      return evaluateConstraint(definition, ctx.facts, { ...(definition.compliance.fact === 'execution.confirmed'
        ? receiptKey : { requestId: root(source) }), playerId: instruction.playerId,
        gameRound: instruction.gameRound }, { ...instruction, window: owner.window });
    });
    const actual = finite && observations.length > 0 && observations.every(row => ['satisfied', 'violated', 'notApplicable'].includes(row.state));
    // Existing manual adjudications are exposed by the qualified fact reader;
    // they remain separate from the server's derived completion conclusion.
    const manual = owner.instance.definition.uses.includes('execution.confirmed')
      ? audience.map(playerId => ctx.facts.get('execution.confirmed', { ...receiptKey, playerId })) : [];
    const confirmed = finite && manual.length > 0 && manual.every(row => row.state === 'known' && row.value.confirmed === true);
    const ackState = reconcileOne(ack, recorded);
    const notification = finite && ['notification', 'acknowledgement'].includes(facet.mode) && !mechanical && !requireEvidence
      && ackState.state === 'completed';
    /** @type {import('../../room/records/receipt-record-types.js').HistoricalSignedObject|null} */
    let proof = null;
    if (actual) proof = { kind: 'compliance', observations };
    else if (confirmed) proof = { kind: 'judge', observations: manual };
    else if (notification) proof = { kind: 'acknowledgement', key: ack.key, digest: ack.digest };
    if (proof) frozenInPlace(proof);
    const execution = defineObligation({ ...common, kind: 'confirmExecution', receiptRole: executionRole, blocks,
      resolved: proof != null, resolution: proof });
    wanted.push(execution);
    groups.push({ ...group, instructions, executionKey: execution.key, evidenceKeys: evidence.map(row => row.key), effectiveReversal,
      actual, confirmed, notification, observations, useId: common.useId, instanceId: common.instanceId,
      noEffect: observations.every(row => row.state === 'notApplicable') });
  }
  const obligationState = reconcileObligations(wanted, recorded);
  return immutable({ obligations: wanted, obligationState, groups: groups.map(({ owner: _owner, ...group }) => ({ ...group,
    completed: group.executionKey == null ? group.completed : obligationState[group.executionKey].state === 'completed'
      && group.evidenceKeys.every(key => obligationState[key].state === 'completed') })) });
}

/** One reward per logical affected player and layer, never per window segment.
 * A changing chain is retained in the execution digest and cannot inherit an
 * earlier receipt. This emits data; the normal derived-effect policy handles it. */
export function completedReflectionRewards(execution, layers) {
  const rewards = [];
  for (const group of execution.groups.filter(row => row.completed && !row.noEffect && row.effectiveReversal)) {
    const seen = new Map();
    for (const effect of group.effects.toSorted((a, b) => a.round - b.round || a.key.localeCompare(b.key))) for (const layer of effect.reflectionLayers ?? []) {
      if (layer.selfReflection) continue;
      // A layer's final effective chain determines its signed share. Repeated
      // segments with an identical layer cannot issue additional rewards.
      seen.set(layer.key, { layer, effect });
    }
    for (const { layer, effect } of seen.values()) {
      const compiled = layers.find(row => row.key === layer.key);
      if (!compiled) throw new TypeError('Completed reflection has no registered layer');
      rewards.push({ groupKey: group.key, originalRecipient: group.originalRecipient,
        layer: compiled, delta: layer.nonScoreReward, effect });
    }
  }
  return rewards;
}
