import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { manualInput } from '#server/engine/rules/facts/manual-input.mjs';
import { field } from '#server/engine/rules/facts/manual-input.mjs';
import { countField } from '#server/engine/rules/facts/manual-input.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { sameScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { mergeRows } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { requestAnimal } from '#server/engine/rules/adapters/fact-readers/legacy-timing.mjs';

function initialArmor(room, key = {}) {
  const { requestId, playerId } = keyObject(key);
  const requests = [];
  for (const row of room.current?.skills ?? []) {
    if (row.status !== 'approved' || requestId != null && row.id !== requestId || (row.kind ?? row.payload?.mode) === 'copy') continue;
    try { if (requestAnimal(room, row) === 'goshawk') requests.push(row); }
    catch { if (row.payload?.initialArmorByPlayer || row.payload?.awaitingArmor) return conflict('initial_armor_request_invalid'); }
  }
  return mergeRows(requests.map(row => {
    const data = room.current?.ingestHawkLedger, registration = sameScope(data?.scope, roomScope(room))
      ? data.registrations?.[`armor:${row.id}`] : null;
    return { ...row, authority: registration?.authority ?? row.ingestHawkArmorAuthority ?? 'human',
      status: row.ingestHawkSuspended || row.payload?.awaitingArmor
        || row.ingestHawkArmorAuthority === 'ingest_auto' && !registration ? 'pending'
        : registration && registration.status !== 'active' ? registration.status : row.status };
  }), row => {
    const values = row.payload?.initialArmorByPlayer, ids = (room.players ?? []).map(p => p.id);
    if (!values || ids.length !== 8 || Object.keys(values).length !== 8 || ids.some(id => !integer(values[id], 0))) return null;
    return playerId == null ? values : values[playerId] ?? null;
  }, 'hawk_armor');
}

const armorKeys = room => (room.current?.skills ?? []).filter(row => row.payload?.armorBased
  || row.payload?.initialArmorByPlayer || row.payload?.awaitingArmor)
  .map(row => ({ requestId: row.id }));

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  manual: manualInput({ title: '本局全员初始护甲', queryFields: ['playerId'],
    value: { initialArmorByPlayer: field('playerRecord', '全员初始护甲', { items: countField('初始护甲') }) },
    project: (value, _key, query) => query.playerId == null ? value.initialArmorByPlayer : value.initialArmorByPlayer[query.playerId] }),
  ...{"kind":"armor.initial","scope":"game","shape":{"initialArmorByPlayer":"record<player,integer>"},"boundary":"gameStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"hawk-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: initialArmor, keys: armorKeys, sourceModule: import.meta.url,
});
