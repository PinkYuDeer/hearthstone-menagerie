/** The judge's “待补证” list (stage 09 task 4): a read-only projection of the
 * derivation's unmet needs. No record is written; each item names the base fact
 * whose manual registration satisfies it, with the key prefilled from the need.
 *
 * - A `get` need names its fact directly (its own kind) or through its refs
 *   (`goshawk.armor` → `armor.initial`, `fox.opponent` → `opponent.actual`).
 * - A `coverage` need is closed by the range fact `kill.coverage` for the same
 *   player and metric over the need's window.
 * - Placements, elimination rounds and the game end belong to the result flow
 *   (登记出局 / 名次), which has its own prompts; they are not repeated here.
 * - The first-game symbiosis host (`god.binding`, stage 08) is not a rule fact:
 *   its derivation need points at the God panel's bind_god form (`entry: 'god-binding'`). */
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { GOD_BOARD_ROUND } from '#server/engine/rules/adapters/god-binding.mjs';

const MANUAL = new Map(FACT_DEFINITIONS.filter(fact => fact.manual).map(fact => [fact.kind, fact]));
const COVERAGE_FACT = 'kill.coverage';
const RESULT_FLOW = new Set(['placement.final', 'eliminationRound', 'game.terminal']);

function prefill(fact, ...sources) {
  const names = Object.keys(fact.manual.fields?.key ?? {}), key = {};
  for (const source of sources) for (const name of names) if (source?.[name] != null && key[name] == null) key[name] = source[name];
  return key;
}

function entry(need) {
  const query = need.query ?? {};
  if (query.kind === 'god.binding') return { factKind: null, entry: 'god-binding', label: '首局共生对象', key: { gameRound: GOD_BOARD_ROUND } };
  if (query.op === 'coverage') {
    const metric = query.key?.metric ?? MANUAL.get(query.kind)?.coverage ?? null;
    return { factKind: COVERAGE_FACT, key: { playerId: query.key?.playerId, metric,
      fromRound: query.window?.from ?? null, throughRound: query.window?.until ?? null } };
  }
  const refs = need.refs ?? [];
  const factKind = MANUAL.has(query.kind) ? query.kind : refs.map(ref => ref.kind).find(kind => MANUAL.has(kind)) ?? null;
  if (!factKind) return { factKind: null, key: {} };
  return { factKind, key: prefill(MANUAL.get(factKind), query.key, refs.find(ref => ref.kind === factKind)?.key) };
}

/** Unmet needs the judge can register by hand, one item per fact coordinate. */
export function evidenceNeeds(room) {
  const items = [], seen = new Set();
  for (const need of room.current?.ruleProjection?.lifecycle?.needs ?? []) {
    if (need.state === 'known' || !(need.audience ?? ['judge']).includes('judge')) continue;
    const { factKind, key, ...extra } = entry(need);
    if (RESULT_FLOW.has(factKind)) continue;
    const identity = JSON.stringify([factKind ?? need.query?.kind, key]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    items.push({ id: need.key, need: need.query?.kind ?? null, op: need.query?.op ?? null, reason: need.reason ?? null,
      factKind, key, requestId: need.query?.key?.requestId ?? null, blocks: [...(need.blocks ?? [])], ...extra });
  }
  return items;
}
