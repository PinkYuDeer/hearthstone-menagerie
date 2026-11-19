/**
 * 取证约束：
 * `damage` 的确认时点为下一回合招募开始：严格战果经同源同区间、相邻回合的完整原子榜闭合，全跨度连续。金额只取战果的生命/
 * 护甲实际损失，榜单只证明闭合，恢复/自伤不会计入金额；投影双方各自的损失与胜负。双方对位/幽灵反证阻塞该战双方，不扩散到
 * 无关玩家。缺闭合时只保留反证，不能补成已知；无后续招募的最后一战目前由裁判补录，幽灵临时体不产生真人损失。
 */
import { factSource, factRequestId } from '#server/engine/rules/shared/fact-records.mjs';
import { factPlayerId, factGameRound, factId } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { keyObject } from '#server/engine/rules/facts/support/common.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { canonicalFactKey } from '#server/engine/rules/facts/support/common.mjs';
import { effectiveFactEvents } from '#server/engine/rules/facts/support/common.mjs';
import { withinProjection } from '#server/engine/rules/facts/support/common.mjs';
import { active } from '#server/engine/rules/facts/support/common.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations, intervalInterrupted } from '#server/ingest/storage/continuity.mjs';
import battleResultFact from '#server/engine/rules/facts/battle-result.mjs';
import recruitBoardFact from '#server/engine/rules/facts/board-recruit-start.mjs';

function automaticDamage(room, snapshot) {
  const raw = provenObservations(room, snapshot, 'combatResults', (record, gameRound) => ({
    key: { playerId: record.playerId, gameRound }, state: 'known', value: record.value,
  }));
  const boards = recruitBoardFact.automatic.extract(room, snapshot).filter(row => row.state === 'known');
  const battles = battleResultFact.automatic.extract(room, snapshot);
  const results = battles.filter(row => row.outcome != null);
  const observations = results.flatMap(result => {
    const actual = raw.find(row => row.sourceId === result.sourceId && row.seq === result.seq);
    const opponentId = result.value?.opponentId ?? result.partial?.opponentId ?? actual?.value?.opponentPlayerId;
    if (!opponentId || !actual || actual.state !== 'known' || !integer(actual.value.damageApplied, 0, 1_000_000)) return [];
    if (result.state === 'known' && result.value.ghost === true) return [];
    const source = snapshot.sources.find(source => source.sourceId === result.sourceId);
    const start = Math.min(result.seq, ...result.refs.flatMap(ref => ref.identity?.sourceId === result.sourceId
      ? [ref.identity.seq] : []));
    const closure = boards.filter(row => row.sourceId === result.sourceId && row.key.gameRound === result.key.gameRound + 1
      && row.intervalId === result.intervalId && row.seq > result.seq
      && !intervalInterrupted(snapshot, source, start, row.seq, result.intervalId,
        ['players', 'combatOpenings', 'combatResults'])).toSorted((a, b) => a.seq - b.seq)[0];
    const qualified = result.state === 'known' && result.value.ghost === false;
    // A real pairing concerns both players. Another authenticated opening may
    // refute that pairing, but cannot complete its missing result or closure.
    const counterevidence = qualified ? battles.filter(row => {
      if (row.key.gameRound !== result.key.gameRound) return false;
      const expectedOpponent = row.key.playerId === result.key.playerId ? opponentId
        : row.key.playerId === opponentId ? result.key.playerId : null;
      if (!expectedOpponent) return false;
      const pairing = row.value ?? row.partial;
      return row.state === 'conflict' || pairing?.ghost === true
        || pairing?.opponentId != null && pairing.opponentId !== expectedOpponent;
    }) : [];
    const conflicting = result.state === 'conflict' || counterevidence.length > 0;
    const closed = qualified && !!closure && !conflicting;
    return [[result.key.playerId, opponentId, result.outcome],
      [opponentId, result.key.playerId, { win: 'loss', loss: 'win', tie: 'tie' }[result.outcome]]]
      .map(([playerId, killerId, outcome]) => {
        const value = { killerId, outcome, damage: outcome === 'loss' ? actual.value.damageApplied : 0 };
        return { ...result, key: { playerId, gameRound: result.key.gameRound, occurrence: 1 },
          state: conflicting ? 'conflict' : closed ? 'known' : 'unknown',
          value: closed ? value : null, partial: !closed ? value : null,
          refs: [...result.refs, ...(closure?.refs ?? []), ...counterevidence.flatMap(row => row.refs)],
          ...(!closed ? { reason: conflicting ? 'damage_pairing_disagrees' : 'damage_round_unconfirmed' } : {}) };
      });
  });
  const pairings = battles.filter(row => row.outcome == null && (row.partial?.opponentId || row.state === 'conflict'))
    .map(row => ({ ...row, key: { ...row.key, occurrence: 1 }, value: null,
      partial: row.partial?.opponentId ? { killerId: row.partial.opponentId } : null,
      state: row.state === 'conflict' ? 'conflict' : 'unknown', reason: 'damage_result_unobserved' }));
  return [...observations, ...pairings];
}

const damageIdentity = entry => canonicalFactKey(Object.fromEntries(['killerId', 'gameRound', 'damage', 'outcome']
  .map(name => [name, entry[name] ?? null])));

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

const damageRows = (room, context) => [...factRecordRows(room, 'damageClaims').filter(currentRecord).flatMap(record => {
  const row = factInput(record);
  return (row.entries ?? []).map((entryData, entry) => ({ record, entryMeasurement: factSource(record) ? entryData : null, factCollection: 'damageReports', value: {
    id: factId(record), playerId: factPlayerId(record), noTrigger: row.noTrigger,
    factCollection: 'damageReports', reportId: factId(record), entry, entryData,
    requestId: factRequestId(record), gameRound: entryData.gameRound, killerId: entryData.killerId,
    occurrence: factSource(record) ? entryData.occurrence : entryData.occurrence ?? row.entries.slice(0, entry + 1).filter(other => other.gameRound === entryData.gameRound).length } }));
}), ...effectiveFactEvents(room, context).filter(record => currentRecord(record) && factInput(record).damage != null).map(record => {
  const row = factInput(record);
  return { record, factCollection: 'combatEvents', value: { id: factId(record), factCollection: 'combatEvents', damage: row.damage,
    killerId: row.killerId, gameRound: factGameRound(record), outcome: row.outcome, eventId: factId(record), entry: 0,
    occurrence: (factSource(record)?.coordinates.occurrence ?? row.occurrence) ?? 1, playerId: row.victimId, requestId: factRequestId(record) } };
})].filter(row => withinProjection(row, context));

const damageKeys = (room, context) => [...new Map(damageRows(room, context).filter(row => !factInput(row).noTrigger).map(row =>
  Number.isSafeInteger(factGameRound(row)) ? [JSON.stringify([factPlayerId(row), factGameRound(row), factInput(row).occurrence]),
    { playerId: factPlayerId(row), gameRound: factGameRound(row), occurrence: factInput(row).occurrence }]
    : [JSON.stringify([factInput(row).reportId, factInput(row).entry, factId(row)]), { reportId: factInput(row).reportId, entry: factInput(row).entry, id: factId(row),
      playerId: factPlayerId(row) }])).values()];

function damage(room, key = {}, context = {}) {
  const { entryId, entryIdentity, ...locator } = keyObject(key);
  const filter = locator.reportId != null && entryId == null && entryIdentity == null ? { entry: 0, ...locator } : locator;
  const current = damageRows(room, context).filter(row => !factInput(row).noTrigger);
  const matched = current.filter(row => selected(row, filter)
    && (entryId == null || factInput(row).entryData?.id === entryId)
    && (entryIdentity == null || factInput(row).entryData != null
      && JSON.stringify(canonicalFactKey(row.entryMeasurement?.reference.identity.entry ?? damageIdentity(factInput(row).entryData))) === JSON.stringify(canonicalFactKey(entryIdentity))));
  const rows = current.filter(row => matched.some(other => factPlayerId(row) === factPlayerId(other)
    && factGameRound(row) === factGameRound(other) && factInput(row).occurrence === factInput(other).occurrence));
  const result = mergeRows(rows, row => {
    const value = factInput(row).factCollection === 'damageReports' ? factInput(row).entryData : factInput(row);
    return { playerId: factPlayerId(row), gameRound: factGameRound(row), occurrence: factInput(row).occurrence,
      killerId: value.killerId ?? null, damage: value.damage ?? null, outcome: value.outcome ?? 'loss' };
  }, 'damageReports', references(room, 'damageReports'));
  if (result.state !== 'known') return result;
  const hit = result.value;
  if (!Number.isSafeInteger(hit.gameRound))
    return { ...result, state: 'unknown', value: null, reason: 'damage_timing_missing' };
  if (!['win', 'tie'].includes(hit.outcome) && (!Number.isFinite(hit.damage) || hit.damage < 0))
    return { ...result, state: 'unknown', value: null, reason: 'damage_value_missing' };
  return result;
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticDamage },
  manual: manualInput({ title: '实际损失',
    key: { playerId: playerField('损失者'), gameRound: roundField(),
      occurrence: field('integer', '同回合次序', { min: 1, max: 100 }) },
    value: { killerId: playerField('伤害来源'), damage: countField('实际损失数值'),
      outcome: field('enum', '战斗胜负', { options: ['win', 'loss', 'tie'], optionLabels: { win: '胜', loss: '负', tie: '平' } }) },
    check: (_room, key, value) => key.playerId !== value.killerId }),
  "kind":"damage","scope":"event","shape":{"playerId":"player","gameRound":"integer|null","damage":"integer|null"},"boundary":"recruitStart","coverage":"damage","visibility":"judge","sources":{"manual":{"formKey":"damage","authority":"judge"},"ingest":{"claimKinds":["battle.damage"],"sections":["battles","players"]}},"merge":"humanOverAuto",
  read: damage, keys: damageKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('damage'),
});
