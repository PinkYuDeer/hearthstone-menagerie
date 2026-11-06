/** Room write-back projection for the settlement transition: skill results,
 * trace and the god row. Result shape matches the old calcSettlement write
 * (skills.mjs:1921) so callers can switch without touching storage shape.
 * Source: beta-completion 02-engine-switch step 1 missing interface. */
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { GOD_ROLE_ID } from '#server/engine/rules/ruleset.mjs';

const finite = (value, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`Settlement ${label} must be finite`);
  return value;
};

function godRow(room, results) {
  const god = room?.god;
  if (!god) return null;
  const current = room.current?.god ?? {};
  const source = god.automatic ? null : results.find(row => row.playerId === current.boundPlayerId);
  return immutable({
    ...(source ?? { rank: null, baseScore: 0, skillScore: 0, skillDelta: 0, adjustment: 0, penaltyScore: 0,
      finalScore: 0, note: '本局未确认共生，不计积分', trace: [] }),
    kind: 'god', playerId: god.id, roleId: GOD_ROLE_ID, judgeName: god.name ?? null,
    borrowedRoleId: current.borrowedRoleId ?? null, boundPlayerId: current.boundPlayerId ?? null,
    ...(god.automatic ? { automatic: true } : {}),
  });
}

/** Pure projection; the authenticated transaction persists the returned fields. */
export function settlementWriteback(room, derivation) {
  const settlement = derivation?.settlement;
  if (!settlement || !Array.isArray(settlement.preview)) throw new TypeError('Settlement derivation required');
  const ids = new Set((room?.players ?? []).map(row => row.id));
  const skillResults = settlement.preview.map(row => {
    if (!ids.has(row.playerId)) throw new TypeError('Settlement result player missing from room');
    return immutable({ playerId: row.playerId, rank: row.rank, baseScore: finite(row.baseScore, 'baseScore'),
      skillScore: finite(row.skillScore, 'skillScore'), skillDelta: finite(row.skillDelta ?? row.skillScore, 'skillDelta'),
      adjustment: finite(row.adjustment, 'adjustment'), penaltyScore: finite(row.penaltyScore, 'penaltyScore'),
      finalScore: finite(row.finalScore, 'finalScore'), note: row.note ?? '', trace: row.trace ?? [] });
  });
  return immutable({ skillResults, skillTrace: settlement.trace ?? [], godResult: godRow(room, skillResults) });
}
