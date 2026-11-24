import { recordResolutionProof, confirmedTargetProof, judgeResolutionProof, boardResolutionProof,
  resolutionRefs, serializeResolution, serializeTargetBinding } from '#server/engine/rules/facts/support/resolution-proofs.mjs';
import { declarationUses, declarationReview, declarationIsWithdrawn } from '#server/engine/rules/shared/declaration-records.mjs';
/** 蝮蛇：赛前声明一组回合与当时名次，裁判核定真实目标；毒到别人扣分，命中自己加分。
 * 已确认目标与声明坐标共同决定计分；早于共生生效的命中不追溯。
 * 依据：图鉴「毒液」、D3/清单 2.6；最后确认：2026-11-11（仅整理，不改分）。 */
import { objectFields, playerChoice } from '#server/engine/rules/shared/observation-forms.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createHash } from 'node:crypto';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';

// 图鉴：执行后条目（含徽标状态）与照片署名完整保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 13, name: '蝮蛇', title: '生死有命', status: '', skill: '毒液', effect: '毒到别人扣分，毒到自己加分',
  brief: '指定回合与届时名次；命中自己时 −2 变 +2。', when: '赛前申报数字',
  rules: '赛前声明一组“游戏回合＋当时名次”。到指定回合后，按真实名次确定目标：命中其他玩家，该玩家 −2 分；命中自己，则自己 +2 分。',
  note: '仅声明一组数字；实际目标由裁判到指定回合核对。', position: '生死有命，富贵在天；毒入己身，反成助力。',
  interactions: [
    "按真实名次命中受免疫保护者时，保留命中记录但不产生分数变化；命中自己时原始技能分已是 +2 分，再按这笔 +2 分逐层处理反弹。"
  ],
  changedVersion: '1007',
  photo: { id: 13, src: 'assets/animal-photos/viper.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Gloydius_brevicaudus.jpg', author: 'Kim, Hyun-tae',
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0', position: '62% 50%' },
};

// 参数：声明坐标与固定命中分值，均沿原值。
const params = {
  // 一次声明的命中组数，单位：组。
  hitCount: 1,
  // 可声明的最早游戏回合，单位：回合。
  minimumRound: 1,
  // 可声明的最晚游戏回合，单位：回合。
  maximumRound: 100,
  // 可声明的最高排行榜名次，单位：名次。
  minimumRank: 1,
  // 可声明的最低排行榜名次，单位：名次。
  maximumRank: 8,
  // 命中实际技能主体时的奖励，单位：分。
  selfReward: 2,
  // 命中其他选手时的惩罚，单位：分。
  otherPenalty: -2,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false, properties: {
  hitCount: { type: 'integer', minimum: 1, maximum: 1 }, minimumRound: { type: 'integer', minimum: 1 },
  maximumRound: { type: 'integer', minimum: 1 }, minimumRank: { type: 'integer', minimum: 1 },
  maximumRank: { type: 'integer', minimum: 1 }, selfReward: { type: 'number', minimum: 0 },
  otherPenalty: { type: 'number', maximum: 0 },
} };

// 声明：赛前一次，先锁定回合与当时名次；实际目标延后由裁判核定。
function declaredHit(payload, ctx) {
  const hits = payload?.hits;
  const hit = Array.isArray(hits) && hits.length === ctx.params.hitCount ? { ...hits[0],
    ...(payload.gameRound == null ? {} : { gameRound: payload.gameRound }),
    ...(payload.targetRank == null ? {} : { targetRank: payload.targetRank }) } : payload;
  if (Array.isArray(hits) && hits.length !== ctx.params.hitCount || !hit
    || !Number.isSafeInteger(hit.gameRound) || hit.gameRound < ctx.params.minimumRound || hit.gameRound > ctx.params.maximumRound
    || !Number.isSafeInteger(hit.targetRank) || hit.targetRank < ctx.params.minimumRank || hit.targetRank > ctx.params.maximumRank)
    throw new TypeError('Viper requires one valid round and contemporaneous rank');
  return { gameRound: hit.gameRound, targetRank: hit.targetRank };
}
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'auto', crossGame: { noRepeatTarget: false },
  targets: { count: 1, allowSelf: true, directed: true, deferred: true },
  schema: { type: 'object', required: ['gameRound', 'targetRank'], additionalProperties: false, properties: {
    gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
      title: '命中回合', description: '指定毒液命中的游戏回合。', placeholder: '请输入游戏回合（1–100）' },
    targetRank: { type: 'integer', minimum: params.minimumRank, maximum: params.maximumRank,
      title: '当时名次', description: '指定该回合排行榜上的名次，目标按真实榜单确定。', placeholder: '请选择当时名次（1–8）' },
  } }, validate: declaredHit };

// 事实：此层只读已确认的目标裁定，不直接查询基础事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [];

// 交互：熊可阻止目标效果，每笔原始正负分仍逐接收者处理反弹与护甲。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'bearBlocks', immunity: 'perRecipient', reflection: 'flipScore',
  armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：使用真实声明与裁判目标确认命令，不新增计分或审批行为。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declaration', kind: 'declaration', actors: ['owner'], phases: ['pregame'], command: 'request_skill' },
  { id: 'god-declaration', kind: 'declaration', actors: ['judge'], phases: ['pregame'], command: 'request_god_skill' },
  { id: 'target', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    basis({ use, review, state, firstRound }) {
      const { gameRound } = use.payload;
      const targetId = review.payload?.targetId;
      const completed = targetId != null || ['confirmed', 'immune'].includes(state?.executionStatus);
      return gameRound < firstRound ? [] : [{ gameRound, completed: completed && !state?.awaitingTarget,
        needKind: 'viper.target', ...(targetId && { values: { payload: { targetId } } }) }];
    },
    form: ({ players, use }) => objectFields(`确认第${use.payload.gameRound}回合第${use.payload.targetRank}名的实际目标`,
      { payload: objectFields('实际命中', { targetId: playerChoice('选手', players) }) }),
    command: 'confirm_viper_target', targetConfirmationAudit: 'viper_target_confirmation', validate(payload, { selected, players, fail }) {
      if (!payload.payload || Object.keys(payload.payload).some(key => !['targetId', 'hits'].includes(key)))
        fail('毒液只补充实际目标');
      const declared = selected.use.payload?.hits ?? [selected.use.payload];
      if (declared.length !== 1) fail('毒液须对应一组已声明回合和名次', 409);
      const values = payload.payload.hits;
      if (values != null && (!Array.isArray(values) || values.length !== 1 || Object.keys(values[0]).some(key => key !== 'targetId')))
        fail('毒液补充不能更改声明坐标');
      const targetId = values?.[0]?.targetId ?? payload.payload.targetId;
      if (!players.some(player => player.id === targetId)) fail('毒液目标不在本房间');
      return { targetId };
    } },
];

/** @typedef {import('#server/engine/room/records/observation-input-types.js').OriginalObservationValue} OriginalValue */
/** @typedef {{gameRound: number, targetRank: number, targetId: string}} ViperRevisionBinding */
/** @typedef {{explicitTargetHistory: boolean,
 * lastRevision?: {recordId: string, binding?: ViperRevisionBinding}}} ViperTargetProof */
/** @typedef {import('#server/engine/room/records/decision-record-types.js').DeclarationReview<{
 * payload?: {targetId: string}, viperTargetProof?: ViperTargetProof
 * }>} ViperReview */
/** Historical flags retain original JSON; they never qualify the current target by themselves.
 * @typedef {{recordType: 'settlementRegistration', recordId: OriginalValue, status?: OriginalValue,
 * manual?: OriginalValue, automatic?: OriginalValue, withdrawn?: OriginalValue, appliedValue?: OriginalValue,
 * declarationDigest?: OriginalValue, appliedDigest?: OriginalValue, reviewedDigest?: OriginalValue}} ViperRegistrationProof */
/** @typedef {import('#server/engine/room/records/observation-input-types.js').RegistrationInput<{
 * kind: 'viper', hitIndex: 0, proof: ViperRegistrationProof,
 * source: 'manual-registration' | 'automatic-binding' | 'legacy-registration', declarationDigest?: OriginalValue,
 * applied?: {requestId?: OriginalValue, hitIndex?: OriginalValue, gameRound?: OriginalValue,
 * targetRank?: OriginalValue, targetId?: OriginalValue}
 * }>} ViperRegistrationInput */
const owns = (value, key) => value != null && Object.hasOwn(value, key);
/** @param {unknown} value @returns {value is Record<string, OriginalValue>} */
const inputObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactInput = (value, required, optional = []) => inputObject(value) && required.every(key => owns(value, key))
  && Object.keys(value).every(key => [...required, ...optional].includes(key));
/** @param {unknown} value @returns {boolean} */
const inputJson = value => value === null || typeof value === 'string' || typeof value === 'boolean'
  || typeof value === 'number' && Number.isFinite(value)
  || Array.isArray(value) && value.every(inputJson) || inputObject(value) && Object.values(value).every(inputJson);
/** @param {unknown} row @returns {row is ViperRegistrationInput} */
function registrationInput(row) {
  if (!exactInput(row, ['kind', 'useId', 'registrationKey', 'withdrawn', 'hitIndex', 'source', 'proof'],
    ['declarationDigest', 'applied']) || row.kind !== 'viper' || typeof row.useId !== 'string' || !row.useId
    || typeof row.withdrawn !== 'boolean' || row.hitIndex !== 0 || row.registrationKey !== `viper:${row.useId}:0`
    || !['manual-registration', 'automatic-binding', 'legacy-registration'].includes(row.source)
    || !exactInput(row.proof, ['recordType', 'recordId'], ['status', 'manual', 'automatic', 'withdrawn', 'appliedValue',
      'declarationDigest', 'appliedDigest', 'reviewedDigest'])
    || row.proof.recordType !== 'settlementRegistration' || !inputJson(row.proof)
    || owns(row, 'declarationDigest') && !inputJson(row.declarationDigest)) return false;
  return !owns(row, 'applied') || exactInput(row.applied, [], ['requestId', 'hitIndex', 'gameRound', 'targetRank', 'targetId'])
    && inputJson(row.applied);
}
/** @param {import('#server/engine/room/records/decision-record-types.js').DecisionAuditRecord} update
 * @returns {ViperRevisionBinding|null} */
function revisionBinding(update) {
  const payload = update.payload;
  if (!inputObject(payload)) return null;
  const hits = payload.hits;
  const hit = Array.isArray(hits) ? hits.length === 1
    ? { ...(inputObject(hits[0]) ? hits[0] : {}), ...Object.fromEntries(['gameRound', 'targetRank', 'targetId']
      .filter(key => owns(payload, key)).map(key => [key, payload[key]])) } : hits[0] : payload;
  if (!inputObject(hit) || typeof hit.gameRound !== 'number' || typeof hit.targetRank !== 'number'
    || !Number.isSafeInteger(hit.gameRound) || !Number.isSafeInteger(hit.targetRank)
    || typeof hit.targetId !== 'string' || hit.targetId === '') return null;
  return { gameRound: hit.gameRound, targetRank: hit.targetRank, targetId: hit.targetId };
}
/** @param {Partial<ViperReview>} previous
 * @param {import('#server/engine/room/records/decision-record-types.js').DecisionAuditRecord} update
 * @returns {Pick<ViperReview, 'viperTargetProof'>} */
function reviewProof(previous, update) {
  const payload = update.payload;
  const explicit = update.kind === 'viper_target_confirmation' || update.kind === 'request_revision'
    && (owns(payload, 'targetId') || (inputObject(payload) && Array.isArray(payload.hits)
      && payload.hits.some(hit => owns(hit, 'targetId'))));
  const revision = update.kind === 'request_revision' && update.id != null;
  if (!explicit && !revision) return {};
  const binding = revision ? revisionBinding(update) : null;
  return { viperTargetProof: { ...(previous.viperTargetProof ?? { explicitTargetHistory: false }),
    ...(explicit ? { explicitTargetHistory: true } : {}),
    ...(revision ? { lastRevision: { recordId: update.id, ...(binding ? { binding } : {}) } } : {}) } };
}

// 记录读取：原声明与目标来源解析在本定义内，不在评分时重验或补造来源。
const select = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]));

/** Source classification and witness shape belong to this records facet only. */
function proofMetadata(input, origin) {
  const { identity, activation, registration, domain } = input;
  let authority, provenance;
  if (origin === 'judge') {
    authority = 'human';
    provenance = { recordType: 'judgeUpdate', recordId: input.record[input.recordField ?? 'recordId'] };
  } else if (origin === 'board') {
    authority = input.observed.source;
    provenance = { recordType: 'physicalBoard', recordId: `board:${input.gameRound}`, refs: input.observed.refs ?? [] };
  } else {
    authority = (origin === 'confirmed' ? registration?.source !== 'automatic-binding'
      : registration?.source === 'manual-registration' || !registration) ? 'human' : 'automatic';
    const use = input.use ?? activation?.use;
    provenance = registration?.proof ?? { recordType: 'skill', recordId: `viper:${use.id}:0` };
  }
  return { kind: 'viperTarget', authority, provenance,
    reference: { kind: 'viper.target', key: { useId: identity.useId, hitIndex: 0 } },
    fields: select(domain, ['state', 'withdrawn', 'reason', 'hitIndex', 'gameRound', 'targetRank', 'targetId', 'pastGameEnd']),
    binding: { gameRound: domain.gameRound, targetRank: domain.targetRank, targetId: domain.targetId,
      targetAuthority: authority, refs: domain.refs } };
}

const digestHit = hit => createHash('sha256')
  .update(JSON.stringify({ gameRound: hit.gameRound, targetRank: hit.targetRank })).digest('hex');
function resolveTarget(players, use, { identity, activation, registration, review, diagnostic, clock,
  readTargetBoard, definition = animal }) {
  const hitIndex = 0, hit = { ...select(use.payload, ['gameRound', 'targetRank']), ...select(review?.payload, ['targetId']) };
  const manual = registration?.source === 'manual-registration', automatic = registration?.source === 'automatic-binding';
  const proofInput = { definition, identity, activation, use, registration };
  const row = { hitIndex, ...select(hit, ['gameRound', 'targetRank']), targetId: null, state: 'unknown',
    withdrawn: declarationIsWithdrawn(use) || registration?.withdrawn === true, proof: recordResolutionProof(proofInput) };
  const currentClock = clock.state === 'known' ? clock.value : null;
  row.pastGameEnd = currentClock?.phase === 'complete' && currentClock.gameRound < hit.gameRound;
  if (row.withdrawn) return [{ ...row, reason: 'withdrawn' }];
  const revision = review?.viperTargetProof?.lastRevision, revisedHit = revision?.binding;
  if (manual && revisedHit && hit.targetId != null && hit.targetId !== ''
    && ['gameRound', 'targetRank', 'targetId'].every(field => revisedHit[field] === hit[field]))
    return [{ ...row, targetId: hit.targetId, state: 'known',
      proof: judgeResolutionProof({ ...proofInput, record: revision }) }];
  if (registration?.declarationDigest && registration.declarationDigest !== digestHit(hit))
    return [{ ...row, reason: 'declaration_changed' }];
  const applied = registration?.applied;
  if (applied && (applied.requestId != null && applied.requestId !== use.id || applied.hitIndex != null && applied.hitIndex !== hitIndex
    || applied.gameRound != null && applied.gameRound !== hit.gameRound
    || applied.targetRank != null && applied.targetRank !== hit.targetRank))
    return [{ ...row, reason: 'declaration_changed' }];
  if (automatic && !applied) return [{ ...row, reason: 'missing_applied_value' }];
  if (automatic && !registration.declarationDigest && (applied?.gameRound !== hit.gameRound || applied?.targetRank !== hit.targetRank))
    return [{ ...row, reason: 'declaration_unproven' }];
  if (automatic && applied?.targetId !== hit.targetId) {
    diagnostic({ code: 'viper_resolution_target_mismatch', useId: use?.id ?? null, hitIndex });
    return [{ ...row, state: 'conflict', reason: 'target_mismatch' }];
  }
  const targetId = automatic ? applied?.targetId : hit.targetId;
  if (targetId != null && targetId !== '') return [{ ...row, targetId, state: 'known', proof: confirmedTargetProof(proofInput) }];
  const explicit = Object.hasOwn(hit, 'targetId') || manual || review?.viperTargetProof?.explicitTargetHistory === true;
  if (!explicit) {
    const observed = readTargetBoard(hit.gameRound), board = observed?.value?.players, ids = players.map(player => player.id);
    const complete = observed?.state === 'known' && Array.isArray(board) && board.length === 8
      && new Set(board.map(player => player.playerId)).size === 8 && new Set(board.map(player => player.place)).size === 8
      && board.every(player => ids.includes(player.playerId) && Number.isSafeInteger(player.place)
        && player.place >= 1 && player.place <= 8
        && Number.isFinite(player.health));
    const target = complete ? board.find(player => player.place === hit.targetRank && player.health > 0) : null;
    if (target) return [{ ...row, targetId: target.playerId, state: 'known',
      proof: boardResolutionProof({ ...proofInput, gameRound: hit.gameRound, observed }) }];
  }
  return [{ ...row, reason: 'awaiting_target' }];
}
const records = {
  registrationInput,
  reviewProof,
  proofMetadata,
  pendingState(need) { return need.query.kind === 'viper.target' ? 'target' : null; },
  recordFields(site) { return site === 'declarationReview' ? ['viperTargetProof'] : []; },
  resolutions(room, use, { id, registration, review, diagnostic, readGameClock, readTargetBoard }) {
    return resolveTarget(room.roster.players, use, { identity: id, registration, review, diagnostic, clock: readGameClock(room),
      definition: animal, readTargetBoard: gameRound => readTargetBoard(room, gameRound) })
      .map(row => serializeResolution(row.proof, row));
  },
  payloadInput(_room, _use, { payload, pick }) {
    const hits = Array.isArray(payload.hits) ? payload.hits
      : Object.hasOwn(payload, 'gameRound') || Object.hasOwn(payload, 'targetRank') ? [payload] : [];
    return { hits: hits.map(hit => pick(hit, ['gameRound', 'targetRank', 'targetId'])) };
  },
  decisions(_room, use, { registrations, pick }) {
    const output = [], declaration = declarationUses(_room).find(row => row.id === use.id);
    const hits = declaration ? [{ ...pick(declaration.payload, ['gameRound', 'targetRank']), ...pick(use.payload, ['targetId']) }] : [];
    for (const [hitIndex, hit] of hits.entries()) {
      const saved = registrations[`viper:${use.id}:${hitIndex}`];
      if (saved?.manual || saved?.withdrawn || hit.targetId != null && !saved?.automatic) output.push({
        useId: use.id, kind: 'viperTarget', authority: 'human', hitIndex,
        withdrawn: saved?.withdrawn === true, ...pick(hit, ['gameRound', 'targetRank', 'targetId']),
        ...pick(saved, ['reviewedDigest', 'appliedValue']) });
    }
    return output;
  },
  preparation(_room, use, { start }) {
    return use?.payload?.gameRound >= start;
  },
  godEffectState(room, request, { effectStartRound }) {
    const payload = request.payload ?? {};
    const hits = payload.hits?.length === 1 ? [{ ...payload.hits[0],
      ...(payload.gameRound == null ? {} : { gameRound: payload.gameRound }),
      ...(payload.targetRank == null ? {} : { targetRank: payload.targetRank }),
      ...(payload.targetId == null ? {} : { targetId: payload.targetId }) }]
      : payload.hits ?? [{ gameRound: payload.gameRound, targetRank: payload.targetRank, targetId: payload.targetId }];
    return room.meta?.gameNumber === 1 && hits.every(hit => Number(hit.gameRound) < effectStartRound)
      ? { ineffectiveReason: `毒液声明回合早于第 ${effectStartRound} 回合，本局不产生效果，无需补充目标。` } : {};
  },
};

// 计分：先核对声明和目标裁定，再按是否命中自己生成固定原始技能分。
const animal = defineAnimal({
  key: 'viper', status: 'released', archetype: 'declaredDeferredTarget', catalog,
  params, paramsSchema, declare, uses, interactions, registrations, records,
  resolve(activation, ctx) {
    const hit = declaredHit(activation.use?.payload, ctx),
      rows = resolveTarget(ctx.players, activation.use, { identity: activation.identity, activation,
        registration: ctx.observations.registrations.find(row => row.kind === 'viper' && row.useId === activation.use.id) ?? null,
        review: activation.review, diagnostic: ctx.diagnostic, clock: ctx.observations.clock,
        readTargetBoard: ctx.observations.readTargetBoard }).filter(row => row.hitIndex === 0)
        .map(row => ({ ...row, refs: resolutionRefs(row.proof) }));
    const refs = rows.flatMap(row => row.refs ?? []);
    // 生效前的声明不追溯，也不要求为无效命中补目标。
    if (hit.gameRound < activation.window.from) return { state: 'bound', value: { inactive: true, refs } };
    if (rows.length === 1 && rows[0].pastGameEnd) return { state: 'notApplicable' };
    const row = rows[0], invalidDeclaration = row && (row.gameRound !== hit.gameRound || row.targetRank !== hit.targetRank);
    if (rows.length !== 1 || invalidDeclaration || row.state !== 'known') {
      const outcome = { state: rows.length > 1 || invalidDeclaration || row?.state === 'conflict' ? 'conflict' : 'unknown',
        source: 'resolution', reason: rows.length > 1 ? 'viper_target_ambiguous' : invalidDeclaration ? 'declaration_changed'
          : row?.reason ?? 'awaiting_target', refs };
      return { state: 'need', needs: [need(activation, outcome, { kind: 'viper.target',
        key: { useId: activation.use.id, hitIndex: 0, ...hit },
        blocks: ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'] })] };
    }
    if (!ctx.players.some(player => player.id === row.targetId)) throw new TypeError('Invalid viper target');
    return { state: 'bound', value: serializeTargetBinding(row.proof, { ...hit, targetId: row.targetId, refs }) };
  },
  emit(activation, ctx, resolved) {
    // 「共生不追溯」：无效命中只保留说明，不生成技能分。
    if (resolved.inactive) return { effects: [note(activation, 'poison',
      { refs: resolved.refs, label: { key: 'beforeEntry' } })], needs: [] };
    const self = resolved.targetId === activation.instance.subject;
    // 「毒到别人扣分，毒到自己加分」：仅选择原固定参数，交互由共同管线处理。
    return { effects: [score(activation, 'poison', resolved.targetId, self ? ctx.params.selfReward : ctx.params.otherPenalty,
      { round: resolved.gameRound, refs: resolved.refs, label: { key: self ? 'self' : 'hit',
        args: { gameRound: resolved.gameRound, targetRank: resolved.targetRank } } })], needs: [] };
  },
  // 文案与演示：保留原命中、共生失效和窗口提示，不虚构专属演示。
  present: { catalogKey: 'viper', formKey: 'viper_declaration', inactiveNoticeKeys: ['beforeEntry'], texts: {
    hit: ({ gameRound, targetRank }) => `毒液：确认第${gameRound}回合当时第${targetRank}名`,
    self: ({ gameRound, targetRank }) => `毒液：第${gameRound}回合当时第${targetRank}名为自己，改为加分`,
    beforeEntry: '毒液：声明回合早于共生生效，不产生分数',
    outsideWindow: '毒液：命中不在本次能力有效窗口内',
  } },
  demo: {
    opening: { order: 5 },
    declarations({ start, choose }) {
      return [{ gameRound: Math.max(6, start) + Math.floor(choose([0, 1, 2, 3])),
        targetRank: choose([1, 2, 3, 4, 5, 6, 7, 8]) }];
    },
    plans({ purpose, room, request, choose }) {
      if (purpose !== 'target' || !['playing', 'postgame'].includes(room.meta?.phase) || !request
        || declarationReview(room, request)?.status !== 'approved'
        || declarationIsWithdrawn(request)
        || request.kind === 'copy'
        || declarationReview(room, request)?.payload?.targetId != null) return null;
      return [{ actor: 'judge', lesson: 'viper-target', payload: { type: 'confirm_viper_target', requestId: request.id,
        payload: { targetId: choose(room.roster.players).id } } }];
    },
    lesson({ purpose, room, request, guide, mode, payload }) {
      if (purpose === 'actionLabel') return payload?.type === 'confirm_viper_target' ? '裁判确认毒液目标' : null;
      if (purpose === 'guide') return mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && request
        ? { reviewStep: 'viper-live' } : {};
      if (purpose === 'lesson') return guide?.kind === 'review' && guide.step === 'viper-live'
        ? { key: 'review:viper-live', judgeOnboarding: mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' }
        : {};
      return {};
    },
  },
});
export default animal;
