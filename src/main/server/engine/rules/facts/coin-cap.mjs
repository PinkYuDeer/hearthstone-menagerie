/**
 * 取证约束：
 * 铸币上限只认本人伴侣读到的铸币上限标签（证据 `battlegrounds_gold_cap:3148`）。每个来源取它最后一条；
 * 来源之间数值不同是冲突，有一条读法不可靠就缺证；全部来源都标明是完赛时的值才算完赛值，否则只是对局中的观察值。
 * 本人登记、裁判核准的完赛上限优先于自动值。数值只有本人和裁判可见。
 */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField } from '#server/engine/rules/facts/manual-input.mjs';
import { factRecordRows, factInput, factPlayerId, factReviewState } from '#server/engine/rules/shared/fact-records.mjs';
import { sourceRefs } from '#server/engine/rules/facts/support/record-refs.mjs';
import { known, unknown, human, uniqueRefs, rosterKeys, integer } from '#server/engine/rules/facts/support/common.mjs';
import { observationRef } from '#server/ingest/storage/continuity.mjs';

const cap = value => integer(value, 0, 1000);
const finalTrigger = value => /^(?:player_terminal:(?:WON|LOST|TIED|CONCEDED)|persistent_hero_lethal_transition|local_concession|game_end)$/.test(value ?? '');
const reliable = row => row.missing.length === 0 && row.value.kind === 'coin_cap_snapshot'
  && cap(row.value.coinCap) && row.value.coinCapEvidence === 'battlegrounds_gold_cap:3148'
  && ['observed_tag_state', 'post_gap_partial'].includes(row.value.stateQuality)
  && (row.value.final === false || row.value.final === true && finalTrigger(row.value.trigger));

/** Each source's latest observation of the player; a repeated sequence with other contents stays a conflict. */
function latestPerSource(snapshot, playerId) {
  const latest = [];
  for (const source of snapshot.sources) {
    const rows = source.rounds.flatMap(round => (round.sections.coinCaps ?? [])
      .filter(record => record.playerId === playerId).map(record => ({ ...record, gameRound: round.round })));
    const sequence = Math.max(0, ...rows.map(row => row.seq));
    for (const row of rows.filter(row => row.seq === sequence)) latest.push({ ...row, sourceId: source.sourceId });
  }
  return latest;
}

function automaticCaps(room, snapshot) {
  return (room.roster.players ?? []).filter(player => !player.managed).flatMap(player => {
    const rows = latestPerSource(snapshot, player.id);
    if (!rows.length) return [];
    const key = { playerId: player.id };
    const refs = rows.map(row => {
      const ref = observationRef(snapshot.sources.find(source => source.sourceId === row.sourceId), row);
      return { source: 'automatic', authority: 'automatic', identity: ref, evidenceRefs: [{ ...ref, snapshotDigest: snapshot.digest }] };
    });
    const values = new Set(rows.filter(reliable).map(row => JSON.stringify([row.value.coinCap, row.value.final])));
    if (values.size > 1) return [{ key, state: 'unknown', value: null, reason: 'coin_cap_conflict', refs }];
    if (rows.some(row => !reliable(row))) return [{ key, state: 'unknown', value: null, reason: 'coin_cap_pending_evidence', refs }];
    const gameRound = Math.max(...rows.map(row => row.gameRound)) || null;
    return [{ key, state: 'known', refs, sourceId: rows[0].sourceId, seq: rows[0].seq,
      value: { coinCap: rows[0].value.coinCap, final: rows.every(row => row.value.final), gameRound } }];
  });
}

/** A participant's own report, once the judge approved it, is the final cap; of several approved ones the highest. */
function reportedCap(room, key) {
  const rows = factRecordRows(room, 'achievementClaims').filter(row => factPlayerId(row) === key.playerId
    && factReviewState(row) === 'approved' && cap(factInput(row).coinCap));
  if (!rows.length) return unknown('fact_missing', 'reported');
  const coinCap = Math.max(...rows.map(row => factInput(row).coinCap));
  return known({ coinCap, final: true, gameRound: null, playerId: key.playerId }, rows.some(human) ? 'human' : 'reported',
    { refs: uniqueRefs(rows.flatMap(row => sourceRefs(room, row, 'achievementClaims'))) });
}

export default defineFact({
  automatic: { extract: automaticCaps },
  manual: manualInput({ title: '铸币上限', key: { playerId: playerField('选手') },
    value: { coinCap: field('integer', '铸币上限', { min: 0, max: 1000 }), final: field('boolean', '是否完赛时的值'),
      gameRound: field('integer', '观察回合', { min: 1, max: 100, optional: true, nullable: true }) } }),
  kind: 'coin.cap', scope: 'player', shape: { coinCap: 'integer', final: 'boolean', gameRound: 'integer|null' },
  boundary: 'gameEnd', coverage: null, visibility: 'owner_private',
  sources: { manual: { formKey: 'coin-cap', authority: 'judge' }, ingest: { sections: ['coinCaps'] } }, merge: 'humanOverAuto',
  read: reportedCap, keys: rosterKeys, sourceModule: import.meta.url,
});
