import { recordResolutionProof, judgeResolutionProof, resolutionRefs, isJudgeDecisionProof,
  serializeResolution } from '#server/engine/rules/facts/support/resolution-proofs.mjs';
import { decisionRecords } from '#server/engine/rules/shared/decision-records.mjs';
/** 熊猫：名次低于主体者加分，高于主体者扣分，自己夺冠时额外加分。
 * 同时出局与逐人修正仅采用当前裁判裁定，默认不等待额外裁定。
 * 依据：图鉴「团宠」、用户 D5 与清单 2.6；最后确认：2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal, factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { animalObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

// 图鉴：完整保留执行后公开条目与照片署名，不改原文字。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 20,
  name: '熊猫',
  title: '一代宗师',
  status: '',
  skill: '团宠',
  effect: '熊猫护佑，名次两侧有奖有罚',
  brief: '名次低于你者 +1 分，高于你者 −1 分。',
  when: '进入对局自动生效',
  rules: '进入对局自动生效。最终名次低于你的其他玩家各 +1 分，高于你的其他玩家各 −1 分；自己为第 1 名时额外 +1 分，否则自身不加减分。',
  note: '默认按最终名次判断先后；只有裁判主动登记同时出局时另行裁定，无需等待时点确认。',
  position: '国宝控场不带怕的。',
  interactions: [
    "首局共生不追溯生效前已淘汰者的团宠积分。"
  ],
  changedVersion: '1007',
  photo: {
    id: 20,
    src: 'assets/animal-photos/panda.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Ailuropoda_melanoleuca.jpg',
    author: '20041027 tatsu',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
    position: '50% 65%',
  },
};

// 参数：夺冠条件与逐人团宠分，保持原数值。
const params = {
  // 技能主体触发自身额外奖励的最终名次，单位：名次。
  winnerRank: 1,
  // 名次较低者或夺冠主体的奖励，单位：分/人。
  reward: 1,
  // 名次较高者的惩罚，单位：分/人。
  penalty: -1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { winnerRank: { type: 'integer', minimum: 1 }, reward: { type: 'number', minimum: 0 },
    penalty: { type: 'number', maximum: 0 } } };

// 声明：进入对局自动生效，不接受主动申请或目标。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
  crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：真实名次决定分数方向，淘汰与终局时点决定晚授予是否生效。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 主体与各接收者的真实最终名次，用于高低关系与自身夺冠判断。
  'placement.final',
  // 各接收者的真实淘汰回合，用于排除共生生效前已出局者。
  'eliminationRound',
  // 真实或推导终局，为冠军及主体提供原计分时点。
  'game.terminal',
];

// 交互：团宠逐个接收者处理免疫、反弹和护甲，复制与共生各保留来源。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：原基础事实账本与可选裁判裁定，不把未裁定伪造为已确认。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'placement', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'placement.final' },
  { id: 'elimination', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'eliminationRound', when: { activationFromAfter: 1 } },
  { id: 'terminal', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'game.terminal' },
  { id: 'simultaneous-ruling', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'adjudicate_panda', decisionAudit: 'panda_adjudication', form({ players, playerId }) {
       const choice = ids => ({ type: 'string', enum: ids.map(row => row.id),
         optionLabels: Object.fromEntries(ids.map(row => [row.id, row.name])) });
       return { type: 'object', title: '团宠同时淘汰裁定', required: ['simultaneousPlayerIds', 'overrides'], properties: {
         simultaneousPlayerIds: { type: 'array', title: '与技能主体同时出局的选手', maxItems: 8, uniqueItems: true, items: choice(players) },
         overrides: { type: 'array', title: '逐人修正', maxItems: 8, items: { type: 'object', required: ['playerId', 'delta'], properties: {
           playerId: { ...choice(players.filter(row => row.id !== playerId)), title: '作用选手' },
           delta: { type: 'integer', enum: [params.penalty, 0, params.reward], title: '修正分数' },
           reason: { type: 'string', title: '修正原因', maxLength: 300 } } } } } };
     }, validate(data, { selected, players, params, previous, fail, note }) {
      if (Object.keys(data).some(key => !['overrides', 'simultaneousPlayerIds'].includes(key)))
        fail('团宠仅接受同时淘汰名单及人工修正');
      const use = selected.use;
      const overrides = structuredClone(data.overrides ?? previous?.overrides ?? use?.payload?.overrides ?? []);
      const simultaneousPlayerIds = structuredClone(data.simultaneousPlayerIds
        ?? previous?.simultaneousPlayerIds ?? use?.payload?.simultaneousPlayerIds ?? []);
      const player = id => players.some(player => player.id === id);
      if (data.overrides === null || data.simultaneousPlayerIds === null || !Array.isArray(overrides) || overrides.length > 8
        || !Array.isArray(simultaneousPlayerIds) || simultaneousPlayerIds.length > 8
        || new Set(simultaneousPlayerIds).size !== simultaneousPlayerIds.length || simultaneousPlayerIds.some(id => !player(id))
        || new Set(overrides.map(row => row?.playerId)).size !== overrides.length) fail('团宠裁定选手无效或重复');
      for (const row of overrides) {
        if (!row || Object.keys(row).some(key => !['playerId', 'delta', 'reason'].includes(key)) || !player(row.playerId)
          || row.playerId === selected.playerId || ![params.penalty, 0, params.reward].includes(row.delta))
          fail('团宠不能覆盖自身，修正仅允许−1、0、+1');
        row.reason = note(row.reason ?? '裁判确认淘汰时点', false, 300);
      }
      return { overrides, simultaneousPlayerIds };
    } },
];

/** @typedef {import('#server/engine/room/records/observation-input-types.js').OriginalObservationValue} OriginalValue */
/** @typedef {{playerId: string, delta: -1 | 0 | 1, reason: string}} PandaOverride */
/** @typedef {{overrides?: PandaOverride[], simultaneousPlayerIds?: string[]}} PandaReviewPayload */
/** @typedef {import('#server/engine/room/records/decision-record-types.js').DeclarationReview<{
 * payload?: PandaReviewPayload, pandaRulingProof?: {recordId: string}
 * }>} PandaReview */
/** Historical proof flags are audit-only; original JSON leaves are not current admission assertions.
 * @typedef {{recordType: 'settlementRegistration', recordId: OriginalValue, status?: OriginalValue,
 * automatic?: OriginalValue, initialized?: OriginalValue, reviewedDigest?: OriginalValue}} PandaRegistrationProof */
/** @typedef {import('#server/engine/room/records/observation-input-types.js').RegistrationInput<{
 * kind: 'panda', proof: PandaRegistrationProof, sourceWithdrawal: 'live' | 'withdrawn',
 * input: {source: 'recorded-human', overrides: OriginalValue, simultaneousPlayerIds: OriginalValue}
 * | {source: 'review-payload'} | {source: 'unattested-automatic'}
 * }>} PandaRegistrationInput */
const owns = (value, key) => value != null && Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, OriginalValue>} */
const inputObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactInput = (value, required, optional = []) => inputObject(value) && required.every(key => owns(value, key))
  && Object.keys(value).every(key => [...required, ...optional].includes(key));
/** @param {unknown} value @returns {boolean} */
const inputJson = value => value === null || typeof value === 'string' || typeof value === 'boolean'
  || typeof value === 'number' && Number.isFinite(value)
  || Array.isArray(value) && value.every(inputJson) || inputObject(value) && Object.values(value).every(inputJson);
/** Structural validation of the recorded input only; scoring still validates players and delta ranges.
 * @param {unknown} row @returns {row is PandaRegistrationInput} */
function registrationInput(row) {
  if (!exactInput(row, ['kind', 'useId', 'registrationKey', 'withdrawn', 'sourceWithdrawal', 'input', 'proof'])
    || row.kind !== 'panda' || typeof row.useId !== 'string' || !row.useId || typeof row.withdrawn !== 'boolean'
    || row.registrationKey !== `panda:${row.useId}` || !['live', 'withdrawn'].includes(row.sourceWithdrawal)
    || !exactInput(row.proof, ['recordType', 'recordId'], ['status', 'automatic', 'initialized', 'reviewedDigest'])
    || row.proof.recordType !== 'settlementRegistration' || !inputJson(row.proof) || !inputObject(row.input)) return false;
  const input = row.input;
  if (input.source !== 'recorded-human') return ['review-payload', 'unattested-automatic'].includes(input.source)
    && exactInput(input, ['source']);
  return exactInput(input, ['source', 'overrides', 'simultaneousPlayerIds'])
    && inputJson(input.overrides) && inputJson(input.simultaneousPlayerIds);
}
/** Authenticated writers apply this patch; neither the prior review nor the audit is mutated.
 * @param {Partial<PandaReview>} _previous
 * @param {import('#server/engine/room/records/decision-record-types.js').DecisionAuditRecord} update
 * @returns {Pick<PandaReview, 'pandaRulingProof'>} */
function reviewProof(_previous, update) {
  return update.kind != null && ['panda_adjudication', 'request_revision'].includes(update.kind) && update.id != null
    ? { pandaRulingProof: { recordId: update.id } } : {};
}

/** Evidence formatting stays under records, outside the shared scoring resolver. */
function proofMetadata({ identity, registration, record, recordField, domain }, origin) {
  const provenance = origin === 'judge'
    ? { recordType: 'judgeUpdate', recordId: record[recordField ?? 'recordId'] }
    : registration?.proof ?? { recordType: 'skill', recordId: `panda:${identity.useId}` };
  const fields = Object.fromEntries(['state', 'withdrawn', 'reason', 'overrides', 'simultaneousPlayerIds']
    .filter(key => Object.hasOwn(domain, key)).map(key => [key, domain[key]]));
  return { kind: 'pandaRuling', authority: 'human', provenance,
    reference: { kind: 'panda.ruling', key: { instanceId: identity.instanceId } }, fields };
}

// 领域候选仍直接使用原 J/O；证明句柄仅在输出 refs 或回执见证时序列化。
const list = value => Array.isArray(value) ? value : [];
function rulingInput({ identity, activation, registration, review, definition = animal }) {
  const common = { withdrawn: registration?.withdrawn === true };
  if (registration?.sourceWithdrawal === 'withdrawn') return { ...common, state: 'unknown',
    reason: 'withdrawn', overrides: [], simultaneousPlayerIds: [], proof: null };
  const adjudication = review?.pandaRulingProof;
  if (adjudication) return { ...common, state: 'known',
    overrides: review.payload?.overrides ?? [], simultaneousPlayerIds: review.payload?.simultaneousPlayerIds ?? [],
    proof: judgeResolutionProof({ definition, identity, activation, record: adjudication }) };
  const input = registration?.input;
  if (input?.source === 'unattested-automatic') return { ...common, state: 'unknown',
    reason: 'unproven_human_ruling', overrides: [], simultaneousPlayerIds: [], proof: null };
  return { ...common, state: 'known',
    overrides: input?.source === 'recorded-human' ? input.overrides : review?.payload?.overrides ?? [],
    simultaneousPlayerIds: input?.source === 'recorded-human'
      ? input.simultaneousPlayerIds : review?.payload?.simultaneousPlayerIds ?? [],
    proof: recordResolutionProof({ definition, identity, activation, registration }) };
}
const records = {
  registrationInput,
  reviewProof,
  proofMetadata,
  recordFields(site) { return site === 'declarationReview' ? ['pandaRulingProof'] : []; },
  resolutions(_room, _declaration, { id, registration, review }) {
    const row = rulingInput({ identity: id, registration, review, definition: animal });
    const proof = row.proof ?? recordResolutionProof({ definition: animal, identity: id, registration });
    return [serializeResolution(proof, row, { includeEvidence: row.proof != null })];
  },
  decisionPayload(_room, _use, { update, payload, pick }) {
    return update.kind === 'panda_adjudication' ? pick(payload, ['simultaneousPlayerIds', 'overrides']) : null;
  },
  decisions(_room, use, { registrations, pick }) {
    const saved = registrations[`panda:${use.id}`];
    const value = saved?.initialized ? { ...pick(saved, ['manualOverrides', 'manualSimultaneous']) }
      : pick(use.payload, ['overrides', 'simultaneousPlayerIds']);
    return Object.keys(value).length ? [{ useId: use.id, kind: 'pandaRuling', authority: 'human',
      withdrawn: saved?.withdrawn === true, ...value }] : [];
  },
  instanceResolutions(room, instance, { scope, provenance, sameScope }) {
    const ruling = list(decisionRecords(room)?.ruleHistory).findLast(row => row.kind === 'panda_adjudication'
      && row.instanceId === instance.instanceId && row.actor?.role === 'judge' && sameScope(row.scope, scope));
    if (!ruling) return [];
    return [{ kind: 'pandaRuling', state: 'known', authority: 'human', instanceId: instance.instanceId,
      useId: provenance.find(row => row.instanceId === instance.instanceId && row.animalKey === 'panda')?.useId ?? null,
      overrides: ruling.overrides, simultaneousPlayerIds: ruling.simultaneousPlayerIds, withdrawn: false,
      provenance: { recordType: 'judgeUpdate', recordId: ruling.id } }];
  },
  requiredTimings(_room, _use, { input, host, ranks, alive, hasGodImmunity }) {
    if (input.instance.origin === 'symbiosis') return ranks.slice(1).filter(id => !alive || alive.has(id));
    return input.instance.subject !== host && hasGodImmunity ? [host] : [];
  },
};

// 计分：先读取当前有效裁定，再按每位真实接收者的名次与生效窗口分别发出分数。
function rulings(activation, ctx) {
  // A passive alias is the original J row, not a synthesized S or a copied source model.
  const useId = activation.use?.id ?? activation.review?.id ?? null;
  const ruling = (ctx.records.decisions?.ruleHistory ?? []).findLast(row => row.kind === 'panda_adjudication'
    && row.instanceId === activation.instance.instanceId && row.actor?.role === 'judge' && row.scope
    && Object.keys(ctx.scope).every(key => row.scope[key] === ctx.scope[key]));
  let rows;
  if (ruling) {
    const original = [...ctx.links.links.filter(link => link.identity).map(link => link.identity), ...ctx.links.abilityReferences]
      .find(row => row.instanceId === activation.instance.instanceId && row.animalKey === 'panda');
    rows = [{ state: 'known', overrides: ruling.overrides, simultaneousPlayerIds: ruling.simultaneousPlayerIds,
      withdrawn: false, proof: judgeResolutionProof({ definition: activation.instance.definition ?? animal,
        identity: { instanceId: activation.instance.instanceId, useId: original?.useId ?? null },
        record: ruling, recordField: 'id' }) }];
  } else if (useId != null) {
    const identity = ctx.links.links.find(link => link.use.id === useId)?.identity
      ?? ctx.links.abilityReferences.find(row => row.useId === useId);
    rows = identity ? [rulingInput({ identity, activation,
      registration: ctx.observations.registrations.find(row => row.kind === 'panda' && row.useId === useId) ?? null,
      review: activation.review })] : [];
  } else rows = [];
  return rows.map(row => ({ ...row, refs: resolutionRefs(row.proof) }));
}
function rulingFor(activation, ctx) {
  // Optional rulings that no longer belong to the current scope are audit
  // history. Default placement scoring does not wait for a new ruling.
  const rows = rulings(activation, ctx).filter(row => row.state !== 'unknown');
  if (rows.length > 1) return { needs: [need(activation,
    { state: 'conflict', source: 'resolution', reason: 'panda_ruling_ambiguous' }, { kind: 'panda.ruling' })] };
  const row = rows[0];
  if (row && row.state !== 'known') return { needs: [need(activation, { ...row, source: 'resolution' },
    { kind: 'panda.ruling', key: { instanceId: activation.instance.instanceId } })] };
  const overrides = row?.overrides ?? [], simultaneous = row?.simultaneousPlayerIds ?? [];
  const valid = id => ctx.players.some(player => player.id === id);
  if (!Array.isArray(overrides) || !Array.isArray(simultaneous) || simultaneous.some(id => !valid(id))
    || new Set(simultaneous).size !== simultaneous.length || new Set(overrides.map(item => item.playerId)).size !== overrides.length
    || overrides.some(item => !valid(item.playerId) || item.playerId === activation.instance.subject
      || ![ctx.params.penalty, 0, ctx.params.reward].includes(item.delta))) throw new TypeError('Invalid panda ruling');
  const refs = row?.refs ?? [];
  return { needs: [], overrides: new Map(overrides.map(item => [item.playerId, item])), simultaneous: new Set(simultaneous), refs };
}
const animal = defineAnimal({
  catalog, key: 'panda', status: 'released', archetype: 'passiveTrigger',
  uses, interactions, params, paramsSchema, declare, registrations, records,
  execution: { obligations(activation, ctx) {
    const ruling = rulings(activation, ctx).find(row => row.state === 'known'
      && !row.withdrawn && isJudgeDecisionProof(row.proof));
    return [animalObligation(activation, { kind: 'decide', slot: 'simultaneous', audience: ['judge'], blocks: [],
      content: { placements: ctx.players.map(({ id }) => ({ playerId: id, rank: ctx.placement.rankOf(id).value })) },
      resolved: !!ruling, resolution: ruling ? serializeResolution(ruling.proof, ruling, { withRefs: true }) : null })];
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, own = ctx.placement.rankOf(subject), ruling = rulingFor(activation, ctx);
    if (own.state !== 'known') return { effects: [], needs: [need(activation, own,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (ruling.needs.length) return { effects: [], needs: ruling.needs };
    const delayed = activation.window.from > 1;
    // Entry membership is per recipient; one terminal round cannot decide it.
    const entry = delayed && Array.isArray(ctx.game.binding?.confirmedAlivePlayerIds)
      ? new Set(ctx.game.binding.confirmedAlivePlayerIds) : null;
    const effects = [], needs = [];
    for (const { id } of ctx.players) {
      const rank = ctx.placement.rankOf(id), death = ctx.timeline.eliminationRound(id);
      if (rank.state !== 'known') {
        needs.push(need(activation, rank, { kind: 'placement.final', key: { playerId: id } }));
        continue;
      }
      if (delayed && (entry && !entry.has(id) || death.state === 'known' && death.value < activation.window.from)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id, refs: [...rank.refs, ...(death.refs ?? [])],
          label: { key: 'beforeEntry' } }));
        continue;
      }
      if (id !== subject && ruling.simultaneous.has(id) && !ruling.overrides.has(id)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id,
          refs: ruling.refs, label: { key: 'simultaneous' } }));
        continue;
      }
      let delta, label, round = death.state === 'known' ? death.value : null,
        eventTime = factEventTime('eliminationRound', { playerId: id }),
        refs = [...own.refs, ...(id === subject ? [] : rank.refs), ...(death.refs ?? []), ...ruling.refs];
      const override = ruling.overrides.get(id);
      if (override) {
        delta = override.delta;
        label = 'ruling';
      } else if (id === subject) {
        delta = own.value === ctx.params.winnerRank ? ctx.params.reward : 0;
        label = delta ? 'winner' : 'own';
      } else {
        delta = rank.value > own.value ? ctx.params.reward : ctx.params.penalty;
        label = rank.value > own.value ? 'below' : 'above';
      }
      // The winner is never eliminated: its placement happens at the game end, whatever the window
      // (an elimination-round time would stay unknown and leave a partial interceptor undecidable).
      if (id === subject || rank.value === ctx.params.winnerRank) {
        const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
        if (timing.needs.length) {
          needs.push(...timing.needs);
          continue;
        }
        round = timing.round;
        eventTime = timing.eventTime;
        refs = [...refs, ...timing.refs];
      } else if (delayed && death.state !== 'known') {
        needs.push(need(activation, death, { kind: 'eliminationRound', key: { playerId: id } }));
        continue;
      }
      effects.push(score(activation, 'placement', id, delta, { round, eventTime, refs, label: { key: label },
        ...(id === subject ? {} : { displayRound: death.state === 'known' ? death.value : null }) }));
    }
    return { effects, needs };
  },
  // 成就：只认原已确认夺冠与团宠归档标签，不把新评分说明推定为旧证明。
  achievements: {
    definitions: [{ id: 'panda_savior', title: '救世英熊',
      description: '熊猫在同一局夺冠并实际触发团宠。', order: 14 }],
    forUse({ result, trace, ownerName }) {
      return result.rank === 1 && trace.some(entry =>
        /^(?:上帝共生 · )?熊猫·团宠：自己第 1 名(?:（.*）)?$/.test(entry.label ?? '')) && ownerName
        ? [{ name: ownerName, id: 'panda_savior' }] : [];
    },
  },
  // 文案与演示：保留原提示函数与文字，无专属演示数据。
  present: { catalogKey: 'panda', formKey: null, texts: {
    below: '团宠：最终名次低于技能主体', above: '团宠：最终名次高于技能主体',
    winner: '团宠：自己夺冠', own: '团宠：自己未夺冠，不自动加减分',
    simultaneous: '团宠：裁判确认同时出局', ruling: '团宠：采用裁判更正',
    beforeEntry: '团宠：共生生效前已淘汰，不追溯积分', outsideWindow: '团宠：本次不在能力有效窗口内',
  } },
  // 演示：原独立教学的候选与顺序，不参与真实计分或采集。
  demo: {
    opening: { order: 3 },
    lesson({ purpose, payload }) {
      return purpose === 'actionLabel' && payload?.type === 'adjudicate_panda' ? '登记熊猫判定' : null;
    },
  },
});
export default animal;
