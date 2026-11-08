/** 雄鸡五德：图鉴与 D8；事实读取器确认资格，动物只计算五德。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { whole, until, intersect, contains } from '#server/engine/rules/kernel/windows.mjs';
import { scoreAtTerminal, factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { animalObligation, combatReviewObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

const params = { winnerRank: 1, wenReward: 2, wuReward: 1, minArmor: 0,
  minCourageDamage: 10, courageReward: 1, courageLimit: 1, renReward: 1, xinRankMultiplier: -1 };
const withTerminal = (refs, terminal) => [...refs, ...(terminal.state === 'known' ? terminal.refs : [])];
function coverageNeed(activation, ctx, kind, window, key) {
  const coverage = ctx.facts.coverage(kind, window, key);
  if (coverage.state === 'known' && coverage.value?.closed === true && coverage.value?.complete === true)
    return { coverage, needs: [] };
  return { coverage, needs: [need(activation, coverage.state === 'known'
    ? { ...coverage, state: 'unknown', reason: 'combat_coverage_incomplete' } : coverage,
  { kind, op: 'coverage', window, key })] };
}

function placementEffects(activation, ctx, terminal) {
  const subject = activation.instance.subject, own = ctx.placement.rankOf(subject), effects = [], needs = [];
  if (own.state !== 'known') return { effects, needs: [need(activation, own,
    { kind: 'placement.final', key: { playerId: subject } })] };
  if (own.value !== ctx.params.winnerRank) {
    const death = ctx.timeline.eliminationRound(subject);
    if (death.state === 'conflict') return { effects, needs: [need(activation, death,
      { kind: 'eliminationRound', key: { playerId: subject } })] };
    const timing = death.state === 'known' ? { round: death.value, refs: death.refs, needs: [],
      eventTime: factEventTime('eliminationRound', { playerId: subject }) }
      : scoreAtTerminal(activation, terminal);
    if (!timing.needs.length && (timing.round == null || contains(activation.window, timing.round)))
      effects.push(score(activation, 'xin', subject, own.value * ctx.params.xinRankMultiplier,
        { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...timing.refs], label: { key: 'xin', args: { rank: own.value } } }));
    return { effects, needs: timing.needs };
  }
  const timing = scoreAtTerminal(activation, terminal);
  needs.push(...timing.needs);
  if (!timing.needs.length) effects.push(score(activation, 'wen', subject, ctx.params.wenReward,
    { round: timing.round, eventTime: timing.eventTime, refs: [...own.refs, ...timing.refs], label: { key: 'wen' } }));
  const key = { playerId: subject, ...(terminal.state === 'known' ? { gameRound: terminal.value } : {}) };
  const armor = ctx.facts.get('armor.terminal', key);
  if (armor.state !== 'known') needs.push(need(activation, armor, { kind: 'armor.terminal', key }));
  else if (terminal.state === 'known' && armor.value.armor > ctx.params.minArmor
    && contains(activation.window, armor.value.gameRound))
    effects.push(score(activation, 'wu', subject, ctx.params.wuReward,
      { round: armor.value.gameRound, refs: withTerminal([...own.refs, ...armor.refs], terminal),
        label: { key: 'wu', args: { armor: armor.value.armor } } }));
  return { effects, needs };
}

function courageEffects(activation, ctx, window, terminal) {
  const subject = activation.instance.subject, key = { playerId: subject };
  const observed = ctx.facts.list('battle.courage', window, key), needs = [];
  for (const item of observed.items) if (item.state !== 'known')
    needs.push(need(activation, item, { kind: 'battle.courage', op: 'list', window, key }));
  const qualifying = observed.items.filter(item => item.state === 'known'
    && item.value.opponentHealth > item.value.selfHealth && item.value.damage >= ctx.params.minCourageDamage)
    .filter(item => {
      const legacy = item.value.eligibility;
      if (legacy) {
        if (legacy.state === 'known') return legacy.value;
        needs.push(need(activation, legacy, { kind: 'battle.courage', op: 'list', window, key }));
        return false;
      }
      const deaths = [item.value.playerId, item.value.opponentId].map(playerId => ({ playerId,
        outcome: ctx.timeline.eliminationRound(playerId) }));
      for (const row of deaths) if (row.outcome.state === 'conflict')
        needs.push(need(activation, row.outcome, { kind: 'eliminationRound', key: { playerId: row.playerId } }));
      return !deaths.some(row => row.outcome.state === 'conflict'
        || row.outcome.state === 'known' && row.outcome.value < item.value.gameRound);
    })
    .sort((a, b) => a.value.gameRound - b.value.gameRound || JSON.stringify(a.refs).localeCompare(JSON.stringify(b.refs)));
  // One proven trigger previews the fixed reward; an unresolved source still blocks settlement.
  if (qualifying.length) return { effects: qualifying.slice(0, ctx.params.courageLimit).map(item =>
    score(activation, 'yong', subject, ctx.params.courageReward,
      { round: item.value.gameRound, refs: withTerminal(item.refs, terminal),
        label: { key: 'yong', args: { gameRound: item.value.gameRound, opponentId: item.value.opponentId } } })), needs };
  if (needs.length) return { effects: [], needs };
  const closed = coverageNeed(activation, ctx, 'battle.courage', window, key);
  return { effects: closed.needs.length ? [] : [note(activation, 'no-courage',
    { refs: [...observed.refs, ...closed.coverage.refs], label: { key: 'noCourage' } })], needs: closed.needs };
}

function renEffects(activation, ctx, terminal) {
  const subject = activation.instance.subject, key = { playerId: subject }, first = ctx.facts.get('kill.first', key);
  if (first.state !== 'known') return { effects: [], needs: [need(activation, first, { kind: 'kill.first', key })] };
  if (first.value.gameRound == null) return { effects: [], needs: [] };
  if (!contains(activation.window, first.value.gameRound)) return { effects: [note(activation, 'ren-before-entry',
    { refs: first.refs, label: { key: 'renBeforeEntry' } })], needs: [] };
  return { effects: first.value.alivePlayerIds.map(recipient => score(activation, 'ren', recipient, ctx.params.renReward,
    { round: first.value.gameRound, refs: withTerminal(first.refs, terminal),
      label: { key: 'ren', args: { gameRound: first.value.gameRound, subject } } })), needs: [] };
}

export default defineAnimal({
  key: 'rooster', status: 'released', archetype: 'passiveTrigger',
  uses: ['placement.final', 'eliminationRound', 'game.terminal', 'armor.terminal', 'battle.courage', 'kill', 'kill.coverage', 'kill.first'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { winnerRank: { type: 'integer', minimum: 1 }, wenReward: { type: 'number', minimum: 0 },
      wuReward: { type: 'number', minimum: 0 }, minArmor: { type: 'number', minimum: 0 },
      minCourageDamage: { type: 'number', minimum: 0 }, courageReward: { type: 'number', minimum: 0 },
      courageLimit: { type: 'integer', minimum: 1, maximum: 1 }, renReward: { type: 'number', minimum: 0 },
      xinRankMultiplier: { type: 'number', maximum: 0 } } },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'rooster', formKey: null, texts: {
    wen: '五德·文：夺冠', wu: ({ armor }) => `五德·武：夺冠时仍有${armor}点护甲`,
    yong: ({ gameRound, opponentId }) => `五德·勇：第${gameRound}回合对更高生命的${opponentId}造成达标伤害`,
    ren: ({ gameRound, subject }) => `五德·仁：${subject}首次击杀的第${gameRound}回合结束后仍存活`,
    xin: ({ rank }) => `五德·信：最终第${rank}名`, noCourage: '五德·勇：完整证据确认本窗口没有达标战斗',
    renBeforeEntry: '五德·仁：首次击杀发生在能力生效前', outsideWindow: '五德：本次不在能力有效窗口内',
  } },
  coverageRequests(activation, ctx) {
    const subject = activation.instance.subject;
    const [first] = ctx.facts.observe('kill.first', whole(), { playerId: subject }).items;
    if (!first?.candidate) return [];
    return [{ slot: 'ren', metric: 'kills', factKind: 'kill', subjectId: subject,
      key: { playerId: subject, metric: 'kills' }, ...first.candidate, refs: first.refs,
      needs: first.state === 'known' ? [] : [need(activation, first, { kind: 'kill.first', key: { playerId: subject } })] }];
  },
  execution: { obligations(activation, ctx) {
    // Discover review work from observations; asking for coverage here would
    // require the very postgame attestation that this obligation requests.
    const subject = activation.instance.subject;
    const first = ctx.facts.observe('kill.first', whole(), { playerId: subject }).items[0]
      ?? { state: 'unknown', value: null };
    const terminal = ctx.timeline.finalRound();
    const rank = ctx.placement.rankOf(subject);
    let event = null;
    if (first.state === 'known' && first.value.gameRound != null) {
      const observedKills = ctx.facts.observe('kill', whole(), { id: first.value.id });
      event = observedKills.items.find(row => row.state === 'known')?.value ?? null;
    }
    const triggerEvents = [];
    if (event && contains(activation.window, event.gameRound)) {
      triggerEvents.push({
        id: event.id,
        killerId: event.killerId,
        victimId: event.victimId,
        gameRound: event.gameRound,
        alivePlayerIds: first.value.alivePlayerIds,
      });
    }
    const review = {
      triggerEvents,
      pending: { killerId: subject, beforeRound: event?.gameRound ?? null },
      ineffectiveKey: event && event.gameRound < activation.window.from ? 'renBeforeEntry' : null,
    };
    const work = [combatReviewObligation(activation, ctx, {
      first: { state: first.state, value: first.value },
      review,
      window: activation.window,
      terminal: terminal.value,
    })];
    if (rank.state === 'known' && rank.value === ctx.params.winnerRank
      && (terminal.state !== 'known' || contains(activation.window, terminal.value))) {
      const key = { playerId: subject, ...(terminal.state === 'known' ? { gameRound: terminal.value } : {}) };
      const armor = ctx.facts.get('armor.terminal', key), resolved = terminal.state === 'known' && armor.state === 'known';
      work.push(animalObligation(activation, { slot: 'armor', content: { terminal: terminal.value, rank: rank.value },
        resolved, resolution: resolved ? { kind: 'armor.terminal', ...armor } : null }));
    }
    return work;
  } },
  emit(activation, ctx) {
    const terminal = ctx.timeline.finalRound();
    if (terminal.state === 'conflict') return { effects: [], needs: [need(activation, terminal,
      { kind: 'game.terminal', key: { kind: 'rules' } })] };
    const window = terminal.state === 'known' ? intersect(activation.window, until(terminal.value)) : activation.window;
    const outcomes = [placementEffects(activation, ctx, terminal), courageEffects(activation, ctx, window, terminal),
      renEffects(activation, ctx, terminal)];
    return { effects: outcomes.flatMap(row => row.effects), needs: outcomes.flatMap(row => row.needs) };
  },
});
