/** Public settlement status contains only a reviewable conclusion, never proof or ownership. */
export function settlementEvidenceBlockers(room) {
  return (room.current?.ingestSettlementReviews ?? []).filter(item => item.status === 'pending').map(item => {
    const value = {};
    for (const key of ['id', 'requirement', 'playerId', 'requestId', 'hitIndex', 'gameRound', 'status',
      'reason', 'digest', 'canUseCurrent', 'canKeep', 'currentValue']) if (item[key] !== undefined) value[key] = structuredClone(item[key]);
    return value;
  });
}
