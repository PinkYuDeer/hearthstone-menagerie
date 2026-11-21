/**
 * 取证约束：
 * 战斗结束护甲只认本人伴侣在这一回合战果出来时读到的本人持久英雄绝对护甲；不用开场护甲减损失，也不借下一回合招募时的值。
 * 裁判补录（夺冠护甲战报）优先于自动值。
 */
import { factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, factReview, factReviewState, factWithdrawn } from '#server/engine/rules/shared/fact-records.mjs';
import { placementValues } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { terminal } from '#server/engine/rules/facts/game-terminal.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { withinProjection } from '#server/engine/rules/facts/support/common.mjs';
import { active } from '#server/engine/rules/facts/support/common.mjs';
import { recordKeys } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import { combatResultProven } from '#server/engine/rules/facts/support/combat-result.mjs';

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

function currentArmorContext(room, row, context) {
  const armorContext = factReview(row)?.armorContext;
  if (armorContext == null) return true;
  const finish = context?.get ? context.get('game.terminal', { kind: 'rules' }) : terminal(room, { kind: 'rules' });
  if (finish.state === 'conflict') return false;
  const end = finish.state === 'known' ? finish.value : null;
  const ranks = context?.get ? (room.roster.players ?? []).map(player => ({ id: player.id,
    outcome: context.get('placement.final', { playerId: player.id }) })) : null;
  const pair = ranks ? [1, 2].map(rank => ranks.find(item => item.outcome.state === 'known' && item.outcome.value === rank)?.id ?? null)
    : [placementValues(room)[0] ?? null, placementValues(room)[1] ?? null];
  return armorContext === JSON.stringify([...pair, end])
    || end != null && factGameRound(row) === end && armorContext === JSON.stringify([...pair, null]);
}

const terminalArmorKeys = (room, context = {}) => recordKeys('battleReports', row => currentRecord(row)
  && factInput(row).metric === 'armored_win' && currentArmorContext(room, row, context))(room);

function battles(room, key, predicate = () => true, context = {}) {
  return factRecordRows(room, 'battleClaims').filter(row => currentRecord(row) && withinProjection(row, context) && selected(row, key) && predicate(row));
}

function terminalArmor(room, key, context = {}) {
  return mergeRows(battles(room, key, row => factInput(row).metric === 'armored_win' && currentArmorContext(room, row, context), context), row => integer(factInput(row).armor, 0)
    ? { playerId: factPlayerId(row), gameRound: factGameRound(row), armor: factInput(row).armor } : null, 'battleReports', references(room, 'battleReports'));
}

function automaticArmor(record, gameRound) {
  const v = record.value;
  if (!combatResultProven(record, gameRound) || v.localPlayerId !== record.playerId || !integer(v.localArmor, 0, 100_000)
    || (record.missing ?? []).some(issue => issue.startsWith('localArmor'))) return null;
  return { key: { playerId: record.playerId, gameRound }, state: 'known', value: { armor: v.localArmor } };
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: (room, snapshot) => provenObservations(room, snapshot, 'combatResults', automaticArmor) },
  manual: manualInput({ title: '战斗结束护甲', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { armor: countField('战斗结束护甲') } }),
  "kind":"armor.terminal","scope":"turnPlayer","shape":{"armor":"integer","gameRound":"integer"},"boundary":"combatResult","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"terminal-armor","authority":"judge"},"ingest":{"sections":["combatResults"]}},"merge":"humanOverAuto",
  read: terminalArmor, keys: terminalArmorKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('armor'),
});
