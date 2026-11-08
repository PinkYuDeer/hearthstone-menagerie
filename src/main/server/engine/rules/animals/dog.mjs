/** 狗：每个已确认可被击杀且实际存活的回合，获得一次配置分数。 */
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { score, note, need } from '#server/engine/rules/kernel/effects.mjs';
import { intersect, until, isEmpty } from '#server/engine/rules/kernel/windows.mjs';
import { canonical } from '#server/engine/rules/shared/immutable.mjs';
const params = { reward: 1 };
const refsOf = refs => [...new Map(refs.map(ref => [JSON.stringify(canonical(ref)), ref])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([, ref]) => ref);
export default defineAnimal({
  key: 'dog', status: 'released', archetype: 'passiveTrigger',
  uses: ['survival.killable', 'game.terminal', 'eliminationRound'],
  interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore',
    armor: 'perRecipient', copy: 'allowed', symbiosis: 'window' },
  params, paramsSchema: { type: 'object', required: Object.keys(params), additionalProperties: false,
    properties: { reward: { type: 'number', minimum: 0 } } },
  declare: { stages: [], charges: 0, acceptance: 'auto', targets: { count: 0, allowSelf: false, directed: false },
    crossGame: { noRepeatTarget: false }, schema: { type: 'object', properties: {}, additionalProperties: false } },
  present: { catalogKey: 'dog', formKey: null, texts: {
    survived: ({ gameRound, reward }) => `苟活加分：第${gameRound}回合开战时可被击杀且实际存活，+${reward}`,
    noTrigger: '苟活加分：完整证据确认没有符合条件的存活回合', outsideWindow: '苟活加分：不在能力生效窗口内',
  } },
  emit(activation, ctx) {
    const subject = activation.instance.subject, terminal = ctx.timeline.finalRound(), death = ctx.timeline.eliminationRound(subject);
    const endpoints = [[terminal, 'game.terminal', { kind: 'rules' }], [death, 'eliminationRound', { playerId: subject }]];
    const ends = endpoints.filter(([row]) => row.state === 'known').map(([row]) => row.value);
    const window = ends.length ? intersect(activation.window, until(Math.min(...ends))) : activation.window;
    const endpointRefs = refsOf(endpoints.filter(([row]) => row.state === 'known').flatMap(([row]) => row.refs));
    if (isEmpty(window)) return { effects: [note(activation, 'inactive', { refs: endpointRefs,
      label: { key: 'outsideWindow' } })], needs: [] };
    const needs = endpoints.filter(([row]) => row.state === 'conflict' || !ends.length)
      .map(([row, kind, key]) => need(activation, row, { kind, key }));
    if (endpoints.some(([row]) => row.state === 'conflict')) return { effects: [], needs };
    const key = { playerId: subject }, observed = ctx.facts.observe('survival.killable', window, key), grouped = new Map();
    for (const item of observed.items) {
      if (item.state !== 'known') { needs.push(need(activation, item,
        { kind: 'survival.killable', op: 'list', window, key })); continue; }
      const value = item.value;
      // Preserve the existing v2 rule: ghost battles remain auditable facts,
      // but do not qualify for 苟活加分.
      if (value.ghost === true) continue;
      // New facts preserve observations. The legacy boundary's derived trigger
      // remains readable until its record migration at 5b.
      let triggered = value.triggered;
      if (typeof triggered !== 'boolean') {
        if (value.hasIceBlock === true || value.survived === false || value.killable === false) triggered = false;
        else if (value.killable === true && value.survived === true && value.hasIceBlock === false) triggered = true;
        else {
          needs.push(need(activation, { ...item, state: 'unknown', value: null, reason: 'survival_observation_incomplete' },
            { kind: 'survival.killable', op: 'list', window, key }));
          continue;
        }
      }
      if (!triggered) continue;
      const gameRound = item.value.gameRound, previous = grouped.get(gameRound);
      grouped.set(gameRound, { ...item, refs: refsOf([...(previous?.refs ?? []), ...item.refs]) });
    }
    const effects = [...grouped.entries()].map(([gameRound, item]) => score(activation, 'survival', subject, ctx.params.reward,
      { discriminator: { playerId: subject, gameRound }, round: gameRound,
        refs: refsOf([...item.refs, ...endpointRefs]), label: { key: 'survived', args: { gameRound, reward: ctx.params.reward } } }));
    const coverage = ctx.facts.coverage('survival.killable', window, key);
    if (coverage.state !== 'known') needs.push(need(activation, coverage,
      { kind: 'survival.killable', op: 'coverage', window, key }));
    if (!effects.length && !needs.length) effects.push(note(activation, 'no-trigger', {
      refs: refsOf([...observed.refs, ...endpointRefs, ...coverage.refs]), label: { key: 'noTrigger' } }));
    return { effects, needs };
  },
});
