import { checkEarlyCandidate, penaltyCandidate, affordabilityCandidate, animalDecisionSource }
  from '#server/engine/room/commands/postgame-decisions.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { RoomError } from '#server/engine/room/authority.mjs';

/** A stale or ambiguous candidate is not an offer. Programming errors still surface. */
export function admitted(check) {
  try { return check(); } catch (error) {
    if (!(error instanceof RoomError) || error.status >= 500) throw error;
    return null;
  }
}
export const note = { type: 'string', title: '核对说明', maxLength: 500 };
export const form = (properties = {}, required = [], description = '') => ({ type: 'object', properties, required, description });
const yesNo = title => ({ title, type: 'boolean' });
const label = (room, id) => room.roster.players.find(p => p.id === id)?.name ?? '选手';

// Each form is backed by a qualified candidate at these exact coordinates, never an editable source ID.
export function decisionRows(room, ctx, offer, rules) {
  const rows = [], { decisions, facts } = room.current.records;
  function add(id, title, subject, type, payload, schema, done, other = {}) {
    if (!offer(type, payload)) return;
    rows.push({ id: `review:${id}`, kind: 'review', title, subject, command: { type, payload }, status: done ? 'completed' : 'available',
      blocking: null, form: schema, ...other });
  }
  const early = room.current.earlyGameEndConfirmation;
  if (early) {
    const { gameRound, evidenceDigest, confirmed } = early;
    const payload = { gameRound, evidenceDigest, decision: confirmed ? 'withdraw' : 'confirm', ...(!confirmed && { confirmedComplete: true }) };
    if (admitted(() => checkEarlyCandidate(room, payload, ctx))) {
      const title = confirmed ? '撤回提前终局确认' : '核对提前终局';
      add('early-end', title, { gameRound }, 'review_early_game_end', payload,
        form({ note }, [], `完整名次与淘汰回合指向第${gameRound}回合终局。`), confirmed,
        { confirmation: confirmed ? '确定撤回本局终点的人工确认？' : '已核对完整八人终局及淘汰时点？' });
    }
  }
  const seen = new Set();
  for (const raw of [...(room.observationInputs?.penalties ?? []), ...(room.current.ruleProjection?.executionPenalties ?? [])]) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const checked = admitted(() => penaltyCandidate(room, { penaltyId: raw.id }, ctx));
    if (!checked) continue;
    const { record, previousReview, rule } = checked;
    const subject = { playerId: record.playerId, gameRound: record.gameRound };
    const decision = previousReview?.obligationReview;
    const restriction = rule.notice.replace(/\{(\w+)\}/g, (_, key) => rule.params[key]);
    add(`penalty:${raw.id}`, '核对执行违规扣分', subject, 'review_formal_execution_penalty',
      { penaltyId: raw.id, version: previousReview?.version ?? record.version ?? 1 },
      form({ active: yesNo('保留扣分（否为撤回）'), note: { ...note, minLength: 1 } }, ['active', 'note'],
        `${label(room, record.playerId)}，第${record.gameRound}回合，${restriction}；扣分 ${record.delta}。`), Boolean(decision),
      decision ? { values: { active: decision.active, note: decision.note } } : {});
  }
  const uses = declarationUses(room), afford = 'review_formal_upgrade_affordability';
  for (const record of facts.entries.filter(row => row.kind === 'tavern.affordability' && row.value?.canUpgrade === false)) {
    for (const use of uses) {
      const { playerId, gameRound } = record.key;
      const state = room.current.ruleProjection?.executionStates?.[use.id];
      if (!state?.targetIds?.includes(playerId)) continue;
      const fixed = { requestId: use.id, playerId, gameRound };
      const candidate = admitted(() => affordabilityCandidate(room, { ...fixed, type: afford }));
      if (!candidate || candidate.id !== record.id) continue;
      const previous = decisions.ruleHistory.findLast(row => row.type === afford && row.factId === record.id
        && row.requestId === use.id && row.fromVersion === record.version - 1);
      add(`afford:${use.id}:${record.id}`, '核对无法升本例外', { playerId, gameRound, useId: use.id }, afford, fixed,
        form({ acceptedCannotUpgrade: yesNo('接受无法升本例外'), note }, ['acceptedCannotUpgrade'],
          `第${gameRound}回合${label(room, playerId)}无法升本；金币差额：${record.value.shortfall ?? '未登记'}。`), Boolean(previous),
        previous ? { values: { acceptedCannotUpgrade: previous.acceptedCannotUpgrade, note: previous.note } } : {});
    }
  }
  for (const row of Object.values(room.current.obligations ?? {})) {
    if (row.kind !== 'decide' || !['open', 'completed'].includes(row.state) || !row.visibility.includes('judge')) continue;
    const animal = rules.animals.find(animal => animal.key === row.content.animalKey);
    for (const reg of animal?.registrations ?? []) {
      // The animal defines its own form and validation; the page never dispatches by animal key.
      if (reg.kind !== 'review' || !reg.form || !reg.validate || !reg.phases.includes(room.meta.phase)) continue;
      const fixed = { instanceId: row.instanceId, ...(row.useId && { requestId: row.useId }) };
      if (!offer(reg.command, fixed)) continue;
      const source = admitted(() => animalDecisionSource(room, fixed, ctx, reg.command));
      if (!source) continue;
      const schema = reg.form({ players: room.roster.players, playerId: source.grant.subject });
      const answers = source.previous ?? source.review?.payload;
      const fields = Object.keys(schema.properties).filter(key => answers && Object.hasOwn(answers, key));
      add(`decision:${row.instanceId}:${reg.id}`, schema.title, { animalKey: animal.key, playerId: source.grant.subject }, reg.command,
        fixed, form({ payload: schema, note }, ['payload']), row.state === 'completed',
        fields.length ? { values: { payload: Object.fromEntries(fields.map(key => [key, answers[key]])) } } : {});
    }
  }
  return rows;
}
