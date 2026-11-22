/** 考拉：赛前秘密指定第1–7回合，全员在该回合不得从手牌打出牌或升级酒馆。
 * 裁判记录真实公布边界；没有倒计时观察就不假造战斗前3秒，不提前生成受众通知。
 * 依据：主站采纳议题（2026-11-06）与1107图鉴；移入beta不改原分数与公布规则。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { defineConstraint } from '#server/engine/rules/constraints/define.mjs';
import { constraint, note } from '#server/engine/rules/kernel/effects.mjs';
import { defineObligation } from '#server/engine/rules/kernel/obligations.mjs';
import { at } from '#server/engine/rules/shared/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { archivedGlobalConstraint } from '#server/engine/rules/shared/archived-constraint.mjs';

// 图鉴：主站执行后原对象与原照片逐字段搬入，仅照片路径改为稳定动物键。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 31, name: '考拉', emoji: '🐨', title: '树上睡神', status: '新角色', skill: '沉睡', effect: '我都没有睡饱...',
  brief: '赛前在第 1–7 回合里偷偷挑一回合，拉上所有人一起打盹：谁都不能出牌、升本，你也一样。',
  when: '赛前申报',
  rules: '赛前申报「沉睡」，秘密指定第 1–7 回合中的一回合，由裁判确认；整局 1 次。指定回合保密，'
    + '在其前一回合进入战斗前 3 秒由裁判向全场公布（指定第 1 回合时开局公布）。该回合全员（包含自己）沉睡：'
    + '准备阶段不得从手牌打出牌、不得升级酒馆；购买、刷新、冻结、出售、英雄技能、饰品与任务等选择不受限。'
    + '考拉在公布前出局则不生效。违规由裁判按场内限制修正，本技能不产生动物技能分。',
  note: '赛前申报回合，仅你和裁判可见；裁判在公布时点通知全场，相关选手确认收到。',
  position: '我都没有睡饱...。',
  interactions: [
    "每次有效场内反转，发动反弹者 +0.5；复制取得沉睡时另选回合，与原持有者各自独立；首局共生从第 9 回合起才生效，首局借用无效，第二局起按赛前申报。",
    "与「禁升」同回合时禁止升本优先；「必升」在沉睡回合不要求升级酒馆。"
  ],
  changedVersion: '1107',
  photo: { id: 31, src: 'assets/animal-photos/koala.webp',
    source: 'https://commons.wikimedia.org/wiki/File:Koala_climbing_tree.jpg', author: 'Diliff',
    license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0', position: '50% 45%' },
};

// 参数：秘密指定回合的上下界，单位：游戏回合。
const params = {
  // 第一次可指定的准备阶段回合。
  minimumRound: 1,
  // 最后一次可指定的准备阶段回合。
  maximumRound: 7,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
  properties: { minimumRound: { type: 'integer', minimum: 1 }, maximumRound: { type: 'integer', minimum: 1 } } };

// 声明：赛前一次秘密登记；首局共生第9回合起才生效，不能借用1–7回合沉睡。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: ['pre'], charges: 1, acceptance: 'judge', crossGame: { noRepeatTarget: false },
  available({ origin, fromRound, params }) { return origin !== 'symbiosis' || params.maximumRound >= fromRound; },
  targets: { count: 0, allowSelf: true, directed: false, visibility: 'owner_private' },
  schema: { type: 'object', required: ['gameRound'], additionalProperties: false, properties: {
    gameRound: { type: 'integer', minimum: params.minimumRound, maximum: params.maximumRound,
      title: '秘密沉睡回合', description: '指定第1–7回合，公布前仅本人和裁判可见。', placeholder: '请选择沉睡回合' } } },
  validate(payload, ctx) {
    if (!Number.isSafeInteger(payload.gameRound) || payload.gameRound < ctx.params.minimumRound
        || payload.gameRound > ctx.params.maximumRound) throw new TypeError('Invalid koala sleep round');
  },
};

// 事实：真实死亡限定公布资格；执行确认只证明公布后的限制，不把未知补完成。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 主体真实淘汰回合；同回合先后仍须人工时点记录，不能按回合号猜测。
  'eliminationRound',
  // 公布后的逐接收者、逐真实回合执行凭据。
  'execution.confirmed',
  // 已观察到的当前回合，只用于反弹收益与窗口是否已到，不替代3秒公布证据。
  'game.clock',
];

// 交互：四个局部规则互为反射逆；豁免不要求出牌、升本，也不伪造执行事实。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'constraint',
  armor: 'none', copy: 'allowed', symbiosis: 'window' };
/** @satisfies {import('../declaration-types.js').ConstraintDefinition['compliance']} */
const manualCompliance = { fact: 'execution.confirmed', check: value => value.confirmed === true ? 'satisfied' : 'unknown' };
/** @param {string} rule
 * @param {string} inverse
 * @param {string} requirement
 * @param {string} notice
 * @param {Pick<import('../declaration-types.js').ConstraintDefinition, 'exempt' | 'supersedes'>} [options] */
const localRule = (rule, inverse, requirement, notice, options = {}) => defineConstraint({
  rule, onReflect: { inverse }, compliance: manualCompliance, exceptions: [], params: {},
  penalty: { requirement, delta: -3 }, notice, ...options,
});
/** @satisfies {import('../declaration-types.js').AnimalDefinition['constraints']} */
const constraints = [
  localRule('card.noPlay', 'card.sleepExempt', 'do_not_play_card', '沉睡：不得从手牌打出牌'),
  localRule('card.sleepExempt', 'card.noPlay', 'sleep_card_exempt', '反弹豁免沉睡出牌限制', { exempt: true }),
  localRule('tavern.sleepNoUpgrade', 'tavern.sleepExempt', 'do_not_upgrade_tavern', '沉睡：不得升级酒馆',
    { supersedes: ['tavern.mustUpgrade'] }),
  localRule('tavern.sleepExempt', 'tavern.sleepNoUpgrade', 'sleep_upgrade_exempt', '反弹豁免沉睡升本限制', { exempt: true }),
];

const boundaryFor = gameRound => ({ observedRound: gameRound === 1 ? 1 : gameRound - 1,
  boundary: gameRound === 1 ? 'game_start' : 'before_combat_3s' });
const announcementBasis = ({ use }) => ({ gameRound: use.payload.gameRound, revision: use.revision ?? 0 });
function validateBoundary(payload, { use, room, fail }) {
  const expected = boundaryFor(use.payload.gameRound);
  if (payload.observedRound !== expected.observedRound || payload.boundary !== expected.boundary) {
    fail('请在沉睡的真实公布边界核对，不以当前回合推测战斗前3秒', 409);
  }
  if (room.meta?.phase !== 'playing') fail('请在开局或局中真实公布边界核对', 409);
  return payload;
}
/** @param {boolean} subjectAlive
 * @returns {import('../declaration-types.js').Schema} */
const inputSchema = subjectAlive => ({ type: 'object', title: subjectAlive ? '公布沉睡' : '取消沉睡',
  required: ['confirmed', 'subjectAlive', 'observedRound', 'boundary'], additionalProperties: false, properties: {
    confirmed: { type: 'boolean', enum: [true], title: '已核实真实公布时点' },
    subjectAlive: { type: 'boolean', enum: [subjectAlive], title: '公布时技能主体仍存活' },
    observedRound: { type: 'integer', minimum: 1, maximum: 7, title: '实际观察回合' },
    boundary: { type: 'string', enum: ['game_start', 'before_combat_3s'], title: '实际观察时点' },
  } });
const announcementChoices = ({ room, instance, use }) => {
  const open = Object.values(room.current.obligations ?? {}).some(row => row.instanceId === instance.instanceId
    && row.useId === use.id && row.slot === 'announcement' && row.state === 'open'
    && row.blocks.some(edge => edge.startsWith(`${room.meta.phase}->`)));
  return [{ participant: null, alternatives: ['released', 'cancelled'], blocking: open ? '裁判须核实沉睡公布或取消（二选一）' : null }];
};
const announcementForm = (subjectAlive, { use }) => {
  const schema = inputSchema(subjectAlive), expected = boundaryFor(use.payload.gameRound);
  return { ...schema, properties: { ...schema.properties,
    observedRound: { ...schema.properties?.observedRound, enum: [expected.observedRound] },
    boundary: { ...schema.properties?.boundary, enum: [expected.boundary],
      description: expected.boundary === 'game_start' ? '开局公布' : '上回合进入战斗前 3 秒公布' },
  } };
};

// 登记与核对：两个互斥人工结果保留全部历史，最后有效记录决定是否已公布。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'declare', kind: 'declaration', actors: ['owner'], phases: ['pregame'],
    command: 'request_skill', schema: declare.schema },
  { id: 'god-declare', kind: 'declaration', actors: ['judge'], phases: ['pregame'],
    command: 'request_god_skill', schema: declare.schema },
  { id: 'released', kind: 'execution', actors: ['judge'], phases: ['playing'], command: 'record_animal_input',
    schema: inputSchema(true), form: ctx => announcementForm(true, ctx), participants: announcementChoices,
    visibility: 'judge', basis: announcementBasis, validate: validateBoundary },
  { id: 'cancelled', kind: 'execution', actors: ['judge'], phases: ['playing'], command: 'record_animal_input',
    schema: inputSchema(false), form: ctx => announcementForm(false, ctx), participants: announcementChoices,
    visibility: 'judge', basis: announcementBasis, validate: validateBoundary },
];

// 计分：只公布真实有效的场内要求，逐接收者处理豁免与禁止升级优先级。
function announcement(activation, ctx) {
  const gameRound = activation.use.payload.gameRound, expected = boundaryFor(gameRound);
  const death = ctx.timeline.eliminationRound(activation.instance.subject);
  if (death.state === 'known' && death.value < expected.observedRound) return { state: 'cancelled', reason: 'deadBeforeAnnouncement' };
  if (death.state === 'conflict') return { state: 'unknown', reason: 'conflictingDeath' };
  const records = (ctx.records.facts?.abilityInputs ?? []).filter(row => row.actor?.role === 'judge' && row.useId === activation.use.id
    && row.instanceId === activation.instance.instanceId && canonicalText(row.scope) === canonicalText(ctx.scope)
    && row.basis?.gameRound === gameRound && row.basis.revision === (activation.use.revision ?? 0)
    && ['released', 'cancelled'].includes(row.registrationId)
    && row.payload?.confirmed === true && row.payload.observedRound === expected.observedRound
    && row.payload.boundary === expected.boundary && row.payload.subjectAlive === (row.registrationId === 'released'));
  const current = records.at(-1);
  return current ? { state: current.registrationId, record: current } : { state: 'unknown', reason: 'awaitingAnnouncement' };
}
export default defineAnimal({
  key: 'koala', status: 'released', archetype: 'declaredScore', catalog,
  params, paramsSchema, declare, uses, interactions, registrations, constraints,
  records: {
    signaturePath(input, path) {
      return Array.isArray(path) && path.length === 2 && path[0] === 'payload' && path[1] === 'observedRound'
        && input?.animalKey === 'koala' && ['released', 'cancelled'].includes(input.registrationId);
    },
    // 归档摘要：沉睡是全场限制（含自己），作用于申报的回合；被反弹的选手奇数层不受沉睡限制。
    effectRound(_room, _request, { data }) { return data.gameRound; },
    prepareEffect(room, _request, context) {
      return archivedGlobalConstraint(room, context, {
        label: ({ effectRound, protection }) => `第 ${effectRound} 回合全员沉睡：不得从手牌打出牌、不得升级酒馆`
          + `${protection.length ? '；熊受到巨型保护，不受本项限制' : ''}。`,
        flipped: '不受沉睡限制（也不要求出牌或升本）',
      });
    },
  },
  execution: { mode: 'notification', audience: 'affected', rules: constraints.map(row => row.rule),
    notice: { targets: 'global', omitWithoutTargets: true },
    obligations(activation, ctx) {
      if (activation.window.from > activation.use.payload.gameRound) return [];
      const result = announcement(activation, ctx);
      if (result.state !== 'unknown') return [];
      return [defineObligation({ useId: activation.use.id, instanceId: activation.instance.instanceId,
        kind: 'decide', slot: 'announcement', audience: [activation.instance.owner], visibility: ['judge', activation.instance.owner],
        receiptRole: null, blocks: ['playing->postgame', 'playing->settlement', 'postgame->settlement', 'settlement->committed'],
        content: { gameRound: activation.use.payload.gameRound, boundary: boundaryFor(activation.use.payload.gameRound),
          reason: result.reason }, resolved: false })];
    } },
  window: activation => at(activation.use.payload.gameRound),
  emit(activation, ctx) {
    const result = announcement(activation, ctx);
    if (result.state !== 'released') return { effects: result.state === 'cancelled'
      ? [note(activation, 'cancelled', { label: { key: result.reason ?? 'cancelled' } })] : [], needs: [] };
    const gameRound = activation.use.payload.gameRound;
    const refs = [{ kind: 'abilityInput', identity: { recordId: result.record.id }, source: 'human', visibility: 'judge' }];
    return { effects: ctx.players.flatMap(player => ['card.noPlay', 'tavern.sleepNoUpgrade'].map(rule =>
      constraint(activation, 'sleep', player.id, rule, { round: gameRound, discriminator: { playerId: player.id, gameRound, rule },
        window: { fromRound: gameRound, throughRound: gameRound }, refs, label: { key: 'sleep', args: { gameRound } } }))), needs: [] };
  },
  // 文案与演示：明确区分等待人工公布、已取消和正式限制，不自动代填裁判证据。
  present: { catalogKey: 'koala', formKey: 'koala_declaration', inactiveNoticeKeys: ['cancelled', 'deadBeforeAnnouncement'], texts: {
    sleep: ({ gameRound }) => `沉睡：第${gameRound}回合不得从手牌打出牌、不得升级酒馆`,
    cancelled: '沉睡：裁判确认公布前已经出局，本项不生效', deadBeforeAnnouncement: '沉睡：公布前已出局，本项不生效',
    outsideWindow: '沉睡：本次声明不在共生有效窗口内',
  } },
});
