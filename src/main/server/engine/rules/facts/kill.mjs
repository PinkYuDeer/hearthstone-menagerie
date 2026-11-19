/**
 * 取证约束：
 * 实际击杀以严格致死战果为候选，经同源下一招募完整原子榜确认受害者死亡；非致死后自伤/投降和幽灵不归因战斗。双方视角按受
 * 害者/回合归并，已有死者、后续存活或非致死反证保留冲突。存活名单仅取同一确认榜，不能证明此前没有击杀；最后一战缺新榜时
 * 仍可人工补录。
 */
import { factPlayerId, factGameRound, factId, factRequestId } from '#server/engine/rules/shared/fact-records.mjs';
import { factRecordRows, factInput, factReviewState, factWithdrawn } from '#server/engine/rules/shared/fact-records.mjs';
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { metricCoverage } from '#server/engine/rules/facts/kill-coverage.mjs';
import { selected } from '#server/engine/rules/facts/support/common.mjs';
import { mergeRows } from '#server/engine/rules/facts/support/common.mjs';
import { effectiveFactEvents } from '#server/engine/rules/facts/support/common.mjs';
import { withinProjection } from '#server/engine/rules/facts/support/common.mjs';
import { active } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import damageFact from '#server/engine/rules/facts/damage.mjs';
import recruitBoardFact from '#server/engine/rules/facts/board-recruit-start.mjs';

function automaticKills(room, snapshot) {
  const raw = provenObservations(room, snapshot, 'combatResults', (record, gameRound) => ({
    key: { playerId: record.playerId, gameRound }, state: 'known', value: record.value,
  }));
  const boards = recruitBoardFact.automatic.extract(room, snapshot).filter(row => row.state === 'known');
  const events = damageFact.automatic.extract(room, snapshot).flatMap(damage => {
    const value = damage.value ?? damage.partial;
    if (value?.outcome !== 'loss' || !value.killerId) return [];
    const result = raw.find(row => row.sourceId === damage.sourceId && row.seq === damage.seq);
    if (result?.state !== 'known' || typeof result.value.lethal !== 'boolean') return [];
    return [{ ...damage, key: { victimId: damage.key.playerId, gameRound: damage.key.gameRound },
      killerId: value.killerId, lethal: result.value.lethal }];
  });
  const positives = events.filter(row => row.lethal);
  return events.filter(row => positives.some(positive => positive.key.victimId === row.key.victimId
    && positive.key.gameRound === row.key.gameRound)).map(event => {
    const value = { killerId: event.killerId, lethal: event.lethal };
    // A nonlethal result never creates a kill. It only refutes an already
    // observed lethal candidate for this exact victim and physical turn.
    if (!event.lethal) return { ...event, state: 'unknown', value: null, partial: value, reason: 'kill_lethal_disagrees' };
    const closure = boards.find(board => board.sourceId === event.sourceId && board.key.gameRound === event.key.gameRound + 1
      && board.intervalId === event.intervalId && board.seq > event.seq
      && event.refs.some(ref => ref.identity.sourceId === board.sourceId && ref.identity.seq === board.seq));
    const counterevidence = boards.filter(board => {
      const victim = board.value.players.find(player => player.playerId === event.key.victimId);
      const killer = board.value.players.find(player => player.playerId === event.killerId);
      return victim && (board.key.gameRound <= event.key.gameRound ? victim.health <= 0 : victim.health > 0)
        || board.key.gameRound <= event.key.gameRound && killer?.health <= 0;
    });
    const nonlethal = events.filter(row => !row.lethal && row.key.victimId === event.key.victimId
      && row.key.gameRound === event.key.gameRound);
    const conflicting = event.state === 'conflict' || counterevidence.length > 0 || nonlethal.length > 0;
    const confirmed = event.state === 'known' && closure && !conflicting
      && closure.value.players.find(player => player.playerId === event.key.victimId)?.health <= 0;
    const alivePlayerIds = closure?.value.players.filter(player => player.health > 0).map(player => player.playerId).sort();
    return { ...event, state: conflicting ? 'conflict' : confirmed ? 'known' : 'unknown',
      value: confirmed ? { ...value, alivePlayerIds } : null, partial: confirmed ? null : value,
      refs: [...event.refs, ...counterevidence.flatMap(row => row.refs), ...nonlethal.flatMap(row => row.refs)],
      reason: conflicting ? 'kill_survival_or_pairing_disagrees' : 'kill_next_recruit_unconfirmed' };
  });
}

const references = (room, collection) => ({ refs: row => sourceRefs(room, row, row.factCollection ?? collection) });

const currentRecord = row => active(row) && !factWithdrawn(row)
  && !['rejected', 'withdrawn', 'superseded', 'suspended', 'revoked'].includes(factReviewState(row));

const killRows = (room, context) => [...effectiveFactEvents(room, context).filter(row => factInput(row).lethal !== false)
  .map(row => ({ ...row, factCollection: 'combatEvents' })),
...factRecordRows(room, 'combatClaims').filter(row => currentRecord(row) && withinProjection(row, context) && factInput(row).lethal !== false
  && ['pending', 'conflict'].includes(factReviewState(row))).map(row => ({ ...row, factCollection: 'combatReports' }))];

const combatKeys = (room, context) => killRows(room, context).map(row => ({
  id: factId(row), requestId: factRequestId(row), playerId: factPlayerId(row), gameRound: factGameRound(row),
  opponentId: factInput(row).opponentId, killerId: factInput(row).killerId, victimId: factInput(row).victimId, metric: factInput(row).metric,
}));

function kill(room, key, context = {}) {
  const rows = killRows(room, context).filter(row => selected(row, key));
  return mergeRows(rows, row => ({ id: factId(row), killerId: factInput(row).killerId, victimId: factInput(row).victimId,
    gameRound: factGameRound(row), lethal: true, alivePlayerIds: factInput(row).alivePlayerIds ?? null,
    ...Object.fromEntries(['ingestEvidenceVersion', 'ingestKillCoverageThroughRound']
      .filter(name => Object.hasOwn(factInput(row), name)).map(name => [name, factInput(row)[name]])) }), 'combatEvents', references(room, 'combatEvents'));
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticKills },
  manual: manualInput({ title: '实际击杀', key: { victimId: playerField('被击杀者'), gameRound: roundField() },
    value: { killerId: playerField('击杀者'), lethal: field('boolean', '是否致死'),
      alivePlayerIds: field('array', '该回合结束仍在场的选手', { optional: true, maxItems: 8, unique: true,
        unordered: true, items: playerField('仍在场的选手') }) },
    check: (_room, key, value) => value.lethal === true && key.victimId !== value.killerId,
    project: (value, key) => ({ ...key, ...value, id: JSON.stringify(['kill', key.victimId, key.gameRound]) }) }),
  "kind":"kill","scope":"event","shape":{"killerId":"player","victimId":"player","gameRound":"integer","lethal":"boolean"},"boundary":"recruitStart","coverage":"kills","visibility":"judge","sources":{"manual":{"formKey":"combat","authority":"judge"},"ingest":{"claimKinds":["kill.actor","battle.result"],"sections":["battles","eliminations","players"]}},"merge":"humanOverAuto",
  read: kill, keys: combatKeys, sourceModule: import.meta.url, readCoverage: metricCoverage('kills'),
});
