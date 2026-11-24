import { factRecordRows, factInput } from '#server/engine/rules/shared/fact-records.mjs';
/** 刺猬：单回合受到达标伤害时，使每名真实攻击者在本能力下最多扣一次分。
 * 只读取已登记的伤害与有效窗口；缺失伤害、回合或完整范围时等待补证。
 * 依据：原图鉴；最后确认：2026-11-11（只整理，不改计分）。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until } from '#server/engine/rules/shared/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';

// 图鉴：执行原公开资料后的完整字段与照片逐项保留。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['catalog']} */
const catalog = {
  id: 21,
  name: "刺猬",
  title: "满身锋芒",
  status: "",
  skill: "反甲",
  effect: "刺多扎手，打我扣分！",
  brief: "单回合受到至少 10 点伤害，作用人 −1 分。",
  when: "进入对局自动生效",
  rules: "进入对局自动生效，无需申请。本局单回合对你造成至少 10 点伤害的作用人，结算时 −1 分；多回合伤害不累计，每项反甲对同一人最多扣 1 分。",
  note: "局中登记达标作用人，由裁判核对；回合与伤害可选填，填写伤害时须至少 10 点。未触发也应登记。",
  position: "以刺为甲，让重击付出代价。",
  interactions: [
    "多个独立反甲分别计分，同一作用人可在不同反甲下各扣 1 分；反弹不改变伤害阈值或每项对每人一次的限制。",
    "首局共生只登记第 9 回合起本项反甲生效窗口内的来源。"
  ],
  changedVersion: "1007",
  photo: {
    id: 21,
    src: "assets/animal-photos/hedgehog.webp",
    source: "https://commons.wikimedia.org/wiki/File:European_or_common_hedgehog_(Erinaceus_europaeus).jpg",
    author: "Dunpharlain",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
    position: "35% 48%"
  }
};

// 参数：沿用原阈值和分值，每项注明含义与单位。
const params = {
  // 单场战斗的达标伤害下界，单位：生命点；不同回合不累计。
  minDamage: 10,
  // 每名达标攻击者在本项反甲下的惩罚，单位：分。
  penalty: -1,
};
/** @satisfies {import('../declaration-types.js').AnimalDefinition['paramsSchema']} */
const paramsSchema = { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { minDamage: { type: 'number', minimum: 0 }, penalty: { type: 'number', maximum: 0 } } };

// 声明：被动进入对局自动生效，不接受发动申请、目标或声明表单。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['declare']} */
const declare = { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } };

// 事实：只声明原有依赖，缺证不补造完成。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['uses']} */
const uses = [
  // 真实攻击者、单回合伤害与战斗结果，决定本项反甲是否达标。
  'damage',
  // 真实或推导终局，限制观察范围并关闭无触发核对。
  'game.terminal',
];

// 交互：保留原免疫、反弹、护甲、复制和共生策略。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['interactions']} */
const interactions = { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' };

// 登记与核对：仅声明现有真实命令，不执行审批或保存完成状态。
/** @satisfies {import('../declaration-types.js').AnimalDefinition['registrations']} */
const registrations = [
  { id: 'damage', kind: 'battle-record', actors: ['owner', 'judge'], phases: ['playing', 'postgame'],
    command: 'report_skunk_damage', factKind: 'damage', damageAction: 'report',
    schema: { type: 'object', required: ['entries', 'noTrigger'], properties: {
      noTrigger: { type: 'boolean' }, entries: { type: 'array', maxItems: 100, title: '伤害明细', items: {
        type: 'object', additionalProperties: false, properties: {
          gameRound: { type: ['integer', 'null'], minimum: 1, maximum: 100, title: '实际游戏回合' },
          killerId: { type: ['string', 'null'] }, damage: { type: ['number', 'null'], minimum: 0, title: '单次实际损失' },
          outcome: { type: ['string', 'null'], enum: ['loss', 'win', 'tie', null], title: '回合结果须为loss、win或tie' } } } } } },
    validate({ entries, noTrigger }, { selected, players, fail }) {
      if (!noTrigger && !entries.length) fail('请登记实际明细或确认无触发，每次最多100条');
      if (noTrigger && entries.length) fail('无触发登记不能同时填写明细');
      const seen = new Set();
      return { entries: entries.map(entry => {
        const gameRound = entry.gameRound == null ? undefined : entry.gameRound, outcome = entry.outcome ?? 'loss';
        if (gameRound !== undefined) {
          if (seen.has(gameRound)) fail('同一回合伤害明细不能重复');
          seen.add(gameRound);
        }
        const result = gameRound === undefined ? { outcome } : { gameRound, outcome };
        if (outcome !== 'loss') {
          if (entry.killerId != null || entry.damage != null) fail('胜利或平局不填写伤害来源或伤害');
          return result;
        }
        if (entry.killerId != null) {
          const killer = players.find(row => row.id === entry.killerId);
          if (!killer) fail('选手不在本房间');
          if (killer.id === selected.playerId) fail('伤害来源不能是本人');
          result.killerId = killer.id;
        }
        if (entry.damage != null) result.damage = entry.damage;
        return result;
      }) };
    }},
  { id: 'damage-review', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame'],
    command: 'resolve_skunk_damage', factKind: 'damage', damageAction: 'resolve' },
  { id: 'damage-revision', kind: 'review', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'revise_skunk_damage', factKind: 'damage', damageAction: 'revise' },
  { id: 'damage-fact', kind: 'fact-record', actors: ['judge'], phases: ['pregame', 'playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'damage' },
  { id: 'damage-coverage', kind: 'fact-record', actors: ['judge'], phases: ['playing', 'postgame', 'settlement'],
    command: 'record_rule_fact', factKind: 'kill.coverage', metric: 'damage' },
];

// 计分：先核对真实事实及有效窗口，再按原顺序产生每笔技能分。
const refsOf = refs => [...new Map(refs.map(ref => [canonicalText(ref), ref])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref);

export default defineAnimal({
  key: 'hedgehog', status: 'released', archetype: 'passiveTrigger', catalog,
  params, paramsSchema, declare, uses, interactions, registrations,
  suppression: { observations: [{ kind: 'damage', subjectField: 'playerId' }] },
  emit(activation, ctx) {
    // 先限定终局与授予窗口，终局冲突不提前给出结果。
    const subject = activation.instance.subject, terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    const key = { playerId: subject }, observed = ctx.facts.observe('damage', window, key), grouped = new Map(), needs = [];
    // 逐条核实单场实际伤害；未决或缺值保留补证，不累计不同回合伤害。
    for (const item of observed.items) {
      if (item.state !== 'known') {
        needs.push(need(activation, item, { kind: 'damage', op: 'list', window, key }));
        continue;
      }
      const hit = item.value;
      if (hit.outcome != null && hit.outcome !== 'loss') continue;
      if (!Number.isFinite(hit.damage)) {
        needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'damage_value_missing' },
          { kind: 'damage', op: 'list', window, key }));
        continue;
      }
      if (hit.damage < ctx.params.minDamage) continue;
      // 同一反甲对同一攻击者只扣一次，采用最早达标回合并合并来源。
      const previous = grouped.get(hit.killerId), rounds = [previous?.gameRound, hit.gameRound].filter(value => value != null);
      grouped.set(hit.killerId, { ...hit, gameRound: rounds.length ? Math.min(...rounds) : null,
        refs: refsOf([...(previous?.refs ?? []), ...item.refs]) });
    }
    if (needs.length) return { effects: [], needs };
    // 已有达标攻击者时，各自发出原固定惩罚；后续交互管线处理技能分。
    if (grouped.size) return { effects: [...grouped.values()].map(hit => score(activation, 'damage', hit.killerId,
      ctx.params.penalty, { round: hit.gameRound, refs: hit.refs, ...(hit.gameRound == null ? { timing: hit.timing } : {}),
        label: { key: 'hit', args: { subject, minDamage: ctx.params.minDamage } } })), needs: [] };
    // 没有达标事件时，必须有完整观察范围才能确认本项未触发。
    const coverage = ctx.facts.coverage('damage', window, key);
    if (coverage.state !== 'known') return { effects: [], needs: [need(activation, coverage,
      { kind: 'damage', op: 'coverage', window, key })] };
    return { effects: [note(activation, 'no-trigger', { refs: refsOf([...observed.refs, ...coverage.refs]),
      label: { key: 'noTrigger' } })], needs: [] };
  },
  // 文案与演示：保留原提示函数与文字，不虚构专属演示步骤。
  present: { catalogKey: 'hedgehog', formKey: null, texts: {
    hit: ({ subject, minDamage }) => `反甲：对${subject}单回合造成至少${minDamage}伤害，同一攻击者本能力仅扣一次`,
    noTrigger: '反甲：完整证据确认没有符合条件的单回合伤害', outsideWindow: '反甲：伤害不在能力有效窗口内',
  } },
  demo: {
    plans(ctx) {
      const { room, source, request, start, others, choose, helpers } = ctx;
      if (ctx.purpose === 'report') {
        if (helpers.endedRound != null && Math.max(7, start) > helpers.endedRound
          || factRecordRows(room, 'damageClaims').map(factInput).some(report => report.skillRequestId === request.id)) return null;
        return [{ actor: 'owner', payload: { type: 'report_skunk_damage', skillRequestId: request.id,
          entries: [{ killerId: choose(others), gameRound: Math.max(7, start), damage: choose([10, 12, 15]) }] } }];
      }
      if (ctx.purpose === 'passive-report') {
        if (factRecordRows(room, 'damageClaims').map(factInput).some(report => report.playerId === source.playerId)) return null;
        return [{ actor: 'owner', payload: { type: 'report_skunk_damage', playerId: source.playerId,
          entries: [{ killerId: choose(room.roster.players.filter(player => player.id !== source.playerId).map(player => player.id)),
            gameRound: 7, damage: 12 }] } }];
      }
      return null;
    },
  },
});
