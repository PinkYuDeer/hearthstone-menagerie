import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput, field, playerField, roundField } from '#server/engine/rules/facts/manual-input.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import { observedOpponent } from '#server/engine/rules/adapters/ingest-observations.mjs';

/** 招募开始看到的下一个对手，与战斗开始的实际对位分别保留。 */
export default defineFact({
  kind: 'opponent.next', scope: 'turnPlayer', shape: { opponentId: 'player', ghost: 'boolean' },
  lifecycle: 'round', boundary: 'recruitStart', coverage: null, visibility: 'owner_private', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'next-opponent', authority: 'judge' },
    ingest: { claimKinds: ['battle.pair'], sections: ['battles'] } },
  automatic: { latestPerSource: true, extract: (room, snapshot) => provenObservations(room, snapshot, 'pairings', (record, gameRound) => {
    const value = record.value;
    if (record.phase !== 'recruit' || value?.kind !== 'combat_pairing' || value.source !== 'next_opponent_player_id'
      || value.boundary !== 'next_opponent_observed' || value.pairingScope !== 'scheduled_in_recruit') return null;
    return observedOpponent(room, record, gameRound);
  }) },
  manual: manualInput({ title: '招募开始下一个对手',
    key: { playerId: playerField('选手'), gameRound: roundField() },
    value: { opponentId: playerField('下一个对手'), ghost: field('boolean', '对手是否为幽灵') },
    check: (_room, key, value) => key.playerId !== value.opponentId }),
  read: () => unknown('next_opponent_missing'), keys: () => [], sourceModule: import.meta.url,
});
