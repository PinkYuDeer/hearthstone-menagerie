/**
 * 取证约束：
 * 开战阵容数量核验本人完整开场、实体归属/类型/区域/位置及唯一性；完整空场才证明零。`minion.play` 复用数量推导，不从招募
 * 行为历史推断；无法上场的例外由裁判单独确认。
 */
import { executionEvidenceRows } from '#server/engine/rules/shared/decision-records.mjs';
import { factInput, factPlayerId, factGameRound } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { recordKeys } from '#server/engine/rules/facts/support/common.mjs';
import { executionScopeMatches } from '#server/engine/rules/facts/support/common.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import { isCombatStartObservation } from '#server/engine/rules/facts/opponent-actual.mjs';

const minionKeys = recordKeys('formalExecutionEvidence', row =>
  ['maximum_six_minions', 'play_minion', 'do_not_play_minion'].includes(factInput(row).requirement));

function executionRows(room, key, requirements) {
  return executionEvidenceRows(room).filter(record => selected(record, key) && integer(factGameRound(record))
    && factPlayerId(record) != null && requirements.includes(factInput(record).requirement)
    && executionScopeMatches(room, record));
}

function minionCount(room, key) {
  return mergeRows(executionRows(room, key, ['maximum_six_minions', 'play_minion', 'do_not_play_minion']), record => {
    const row = factInput(record);
    const details = row.details;
    // Rule requirements and verdicts cannot certify a physical board's completeness.
    return details?.windowClosed === true && details.boardComplete === true && integer(details.observedCount, 0, 7)
      ? { playerId: factPlayerId(record), gameRound: factGameRound(record), count: details.observedCount,
        cannotPlay: details.cannotPlay === true, closed: true } : null;
  }, 'formalExecutionEvidence', { refs: row => sourceRefs(room, row, 'formalExecutionEvidence') });
}

const boardSignature = board => JSON.stringify(board.map(entity => [entity?.entityId, entity?.controller,
  entity?.cardType === '4' ? 'MINION' : entity?.cardType, entity?.zone === '1' ? 'PLAY' : entity?.zone,
  entity?.position, entity?.definitionComplete]).sort((left, right) => left[0] - right[0]));

function automaticCount(record, gameRound) {
  if (!isCombatStartObservation(record)) return null;
  const v = record.value, key = { playerId: record.playerId, gameRound };
  const field = Object.hasOwn(v, 'friendlyBoard') ? 'friendlyBoard' : 'board', board = v[field];
  const aliasesAgree = !Object.hasOwn(v, 'friendlyBoard') || !Object.hasOwn(v, 'board')
    || Array.isArray(v.friendlyBoard) && Array.isArray(v.board) && boardSignature(v.friendlyBoard) === boardSignature(v.board);
  const completeFlags = ['friendlyBoardComplete', 'localBoardComplete'];
  const complete = v.localPlayerId === record.playerId && (v.round == null || v.round === gameRound)
    && aliasesAgree && completeFlags.some(name => v[name] === true)
    && completeFlags.every(name => !Object.hasOwn(v, name) || v[name] === true)
    && Array.isArray(board) && board.length <= 7 && Object.keys(board).length === board.length
    && new Set(board.map(entity => entity?.entityId)).size === board.length
    && new Set(board.map(entity => entity?.position)).size === board.length
    && board.every(entity => integer(entity?.entityId, 1, Number.MAX_SAFE_INTEGER) && entity.controller === record.playerId
      && integer(entity.position, 1, 7)
      && ['MINION', '4'].includes(entity.cardType) && ['PLAY', '1'].includes(entity.zone) && entity.definitionComplete === true)
    && !(record.missing ?? []).some(issue => ['round:', ...completeFlags.map(name => `${name}:`)].some(prefix => issue.startsWith(prefix))
      || issue.startsWith(`${field}:`)
      || issue.startsWith(`${field}.`) && /\.(entityId|controller|cardType|zone|position|definitionComplete):/.test(issue));
  // A board count does not establish an inability exception. A judge can add
  // that independent justification using the same generic manual fact.
  return { key, state: complete ? 'known' : 'unknown',
    value: complete ? { count: board.length, cannotPlay: false } : null, reason: 'complete_own_combat_board_missing' };
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: (room, snapshot) => provenObservations(room, snapshot, 'combatOpenings', automaticCount) },
  manual: manualInput({ title: '完整开战阵容数量', key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { count: field('integer', '实际随从数', { min: 0, max: 7 }), cannotPlay: field('boolean', '是否客观无法上场') },
    project: (value, key) => ({ ...value, ...key, closed: true }) }),
  "kind":"board.minionCount","scope":"turnPlayer","shape":{"count":"integer","cannotPlay":"boolean"},"boundary":"combatStart","coverage":null,"visibility":"owner_private","sources":{"manual":{"formKey":"minion-board","authority":"judge"},"ingest":{"claimKinds":["battle.pair"],"sections":["combatOpenings"]}},"merge":"humanOverAuto",
  read: minionCount, keys: minionKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('activities'),
});
