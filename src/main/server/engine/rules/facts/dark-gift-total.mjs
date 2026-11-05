import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { intersect, from, until } from '#server/engine/rules/kernel/windows.mjs';
import { known, unknown, conflict, uniqueRefs, integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';

/** 累计是基础回合观察的推导，不另采集，也不登记动物是否达标。
 * 来源：图鉴苍鹰整局次数限制；R1.5 战斗结果时记录本回合次数。 */
export default defineFact({
  kind: 'darkGift.total', derived: true, inputKinds: ['darkGift.count'], scope: 'turnPlayer',
  shape: { used: 'integer', closed: 'boolean', fromRound: 'integer', throughRound: 'integer' },
  boundary: 'combatResult', coverage: null, visibility: 'owner_private', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'dark-gifts', authority: 'judge' }, ingest: { sections: ['selections'] } },
  keys: () => [], sourceModule: import.meta.url,
  read(_room, key, context) {
    const first = key.fromRound ?? 1, last = key.throughRound ?? key.gameRound;
    if (!integer(first) || !integer(last) || last < first) return unknown('gift_window_missing');
    const window = intersect(from(first), until(last)), query = { playerId: key.playerId };
    const observed = context.observe('darkGift.count', window, query);
    const refs = uniqueRefs(observed.refs ?? []);
    if (observed.items.some(row => row.state === 'conflict')) return { ...conflict('gift_count_conflict'), refs };
    if (observed.items.some(row => row.state !== 'known')) return { ...unknown('gift_count_incomplete'), refs };
    const rounds = new Map();
    for (const item of observed.items) {
      const value = item.value;
      if (!integer(value.gameRound) || !integer(value.used, 0, 1_000_000)) return { ...unknown('gift_count_incomplete'), refs };
      if (rounds.has(value.gameRound) && rounds.get(value.gameRound) !== value.used)
        return { ...conflict('gift_count_conflict'), refs };
      rounds.set(value.gameRound, value.used);
    }
    const coverage = context.coverage('darkGift.count', window, query);
    const complete = coverage.state === 'known' || Array.from({ length: last - first + 1 }, (_, index) => first + index)
      .every(gameRound => rounds.has(gameRound));
    if (!rounds.size && !complete) return { ...unknown('gift_count_missing'), refs };
    return known({ used: [...rounds.values()].reduce((sum, count) => sum + count, 0), closed: complete,
      fromRound: first, throughRound: last }, 'derived', { refs: uniqueRefs([...refs, ...(coverage.refs ?? [])]) });
  },
});
