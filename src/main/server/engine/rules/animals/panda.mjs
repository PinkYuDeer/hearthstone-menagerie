/** 熊猫：图鉴“团宠”、D5与清单2.6；1013/v2，确认2026-11-03。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { scoreAtTerminal, factEventTime } from '#server/engine/rules/shared/terminal-effect.mjs';
import { animalObligation } from '#server/engine/rules/shared/postgame-obligations.mjs';

const params = { winnerRank: 1, reward: 1, penalty: -1 };
function rulingFor(activation, ctx) {
  // Optional rulings that no longer belong to the current scope are audit
  // history. Default placement scoring does not wait for a new ruling.
  const rows = ctx.resolutions.filter(row => row.kind === 'pandaRuling' && row.state !== 'unknown');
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
export default defineAnimal({
  catalog: { id: 20, name: '熊猫' },
  key: 'panda', status: 'released', archetype: 'passiveTrigger',
  uses: ['placement.final', 'eliminationRound', 'game.terminal'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { winnerRank: { type: 'integer', minimum: 1 }, reward: { type: 'number', minimum: 0 }, penalty: { type: 'number', maximum: 0 } } },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'panda', formKey: null, texts: {
    below: '团宠：最终名次低于技能主体', above: '团宠：最终名次高于技能主体',
    winner: '团宠：自己夺冠', own: '团宠：自己未夺冠，不自动加减分',
    simultaneous: '团宠：裁判确认同时出局', ruling: '团宠：采用裁判更正',
    beforeEntry: '团宠：共生生效前已淘汰，不追溯积分', outsideWindow: '团宠：本次不在能力有效窗口内',
  } },
  execution: { obligations(activation, ctx) {
    const ruling = ctx.resolutions.find(row => row.kind === 'pandaRuling' && row.state === 'known'
      && !row.withdrawn && row.provenance?.recordType === 'judgeUpdate');
    return [animalObligation(activation, { kind: 'decide', slot: 'simultaneous', audience: ['judge'], blocks: [],
      content: { placements: ctx.players.map(({ id }) => ({ playerId: id, rank: ctx.placement.rankOf(id).value })) },
      resolved: !!ruling, resolution: ruling ?? null })];
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, own = ctx.placement.rankOf(subject), ruling = rulingFor(activation, ctx);
    if (own.state !== 'known') return { effects: [], needs: [need(activation, own,
      { kind: 'placement.final', key: { playerId: subject } })] };
    if (ruling.needs.length) return { effects: [], needs: ruling.needs };
    const delayed = activation.window.from > 1;
    // Entry membership is per recipient; one terminal round cannot decide it.
    const entry = delayed && Array.isArray(ctx.binding?.confirmedAlivePlayerIds) ? new Set(ctx.binding.confirmedAlivePlayerIds) : null;
    const effects = [], needs = [];
    for (const { id } of ctx.players) {
      const rank = ctx.placement.rankOf(id), death = ctx.timeline.eliminationRound(id);
      if (rank.state !== 'known') { needs.push(need(activation, rank, { kind: 'placement.final', key: { playerId: id } })); continue; }
      if (delayed && (entry && !entry.has(id) || death.state === 'known' && death.value < activation.window.from)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id, refs: [...rank.refs, ...(death.refs ?? [])],
          label: { key: 'beforeEntry' } })); continue;
      }
      if (id !== subject && ruling.simultaneous.has(id) && !ruling.overrides.has(id)) {
        effects.push(note(activation, 'placement', { recipient: id, discriminator: id, refs: ruling.refs, label: { key: 'simultaneous' } })); continue;
      }
      let delta, label, round = death.state === 'known' ? death.value : null, eventTime = factEventTime('eliminationRound', { playerId: id }),
        refs = [...own.refs, ...(id === subject ? [] : rank.refs), ...(death.refs ?? []), ...ruling.refs];
      const override = ruling.overrides.get(id);
      if (override) { delta = override.delta; label = 'ruling'; }
      else if (id === subject) { delta = own.value === ctx.params.winnerRank ? ctx.params.reward : 0; label = delta ? 'winner' : 'own'; }
      else { delta = rank.value > own.value ? ctx.params.reward : ctx.params.penalty; label = rank.value > own.value ? 'below' : 'above'; }
      // The winner is never eliminated: its placement happens at the game end, whatever the window
      // (an elimination-round time would stay unknown and leave a partial interceptor undecidable).
      if (id === subject || rank.value === ctx.params.winnerRank) {
        const timing = scoreAtTerminal(activation, ctx.timeline.finalRound());
        if (timing.needs.length) { needs.push(...timing.needs); continue; }
        round = timing.round; eventTime = timing.eventTime; refs = [...refs, ...timing.refs];
      } else if (delayed && death.state !== 'known') {
        needs.push(need(activation, death, { kind: 'eliminationRound', key: { playerId: id } })); continue;
      }
      effects.push(score(activation, 'placement', id, delta, { round, eventTime, refs, label: { key: label },
        ...(id === subject ? {} : { displayRound: death.state === 'known' ? death.value : null }) }));
    }
    return { effects, needs };
  },
});
