/**
 * 取证约束：
 * 全员初始护甲只取第一回合招募开始的完整八人原子帧；后续观察或逐人拼接不能补成初始值。
 */
import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { integer } from '#server/engine/rules/facts/support/common.mjs';
import { provenObservations } from '#server/ingest/storage/continuity.mjs';
import { unknown } from '#server/engine/rules/facts/support/common.mjs';

const initialQualities = new Set(['observed', 'observed_partial', 'complete', 'observed_complete',
  'log_local_binding', 'manual_identity_binding']);

function automaticInitialArmor(room, snapshot) {
  const observations = provenObservations(room, snapshot, 'players', (record, gameRound) => {
    const v = record.value;
    if (gameRound !== 1 || record.phase !== 'recruit' || v.kind !== 'player_snapshot' || v.boundary !== 'round_start') return null;
    const reliable = v.framePlayerCount === 8 && v.framePlayerIdsUnique === true && v.frameBoundary === 'round_start'
      && initialQualities.has(v.frameQuality) && initialQualities.has(v.quality)
      && v.frameComplete !== false && v.complete !== false && record.sourceContext.intervalId != null
      && integer(v.armor, 0, 1_000_000)
      && !(record.missing ?? []).some(issue => /^(armor|frame[A-Za-z]*|boundary|quality|complete):/.test(issue));
    return { key: {}, intervalId: record.sourceContext.intervalId ?? null, playerId: record.playerId,
      state: reliable ? 'known' : 'unknown', value: reliable ? v.armor : null };
  }, { ownView: false });
  const groups = new Map(), ids = room.roster.players.filter(player => !player.managed).map(player => player.id);
  for (const row of observations) {
    const id = JSON.stringify([row.sourceId, row.seq, row.intervalId, row.refs[0].identity.eventId]);
    const group = groups.get(id) ?? []; group.push(row); groups.set(id, group);
  }
  return [...groups.values()].map(rows => {
    const reliable = ids.length === 8 && rows.length === 8 && new Set(rows.map(row => row.playerId)).size === 8
      && rows.every(row => row.state === 'known' && ids.includes(row.playerId));
    const initialArmorByPlayer = reliable ? Object.fromEntries(rows.toSorted((a, b) => a.playerId.localeCompare(b.playerId))
      .map(row => [row.playerId, row.value])) : null;
    return { ...rows[0], state: reliable ? 'known' : 'unknown', value: reliable ? { initialArmorByPlayer } : null,
      refs: rows.flatMap(row => row.refs), ...(reliable ? {} : { reason: 'initial_armor_atomic_frame_incomplete' }) };
  });
}

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticInitialArmor },
  manual: manualInput({ title: '本局全员初始护甲', queryFields: ['playerId'],
    value: { initialArmorByPlayer: field('playerRecord', '全员初始护甲', { items: countField('初始护甲') }) },
    check: room => room.roster.players.length === 8,
    project: (value, _key, query) => query.playerId == null ? value.initialArmorByPlayer : value.initialArmorByPlayer[query.playerId] }),
  "kind":"armor.initial","scope":"game","shape":{"initialArmorByPlayer":"record<player,integer>"},"boundary":"gameStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"hawk-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto",
  read: () => unknown('initial_armor_unobserved'),
  keys: () => [], sourceModule: import.meta.url,
});
