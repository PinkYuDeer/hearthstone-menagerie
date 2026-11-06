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
import { ingestObservations } from '#server/engine/rules/adapters/ingest-observations.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const initialQualities = new Set(['observed', 'observed_partial', 'complete', 'observed_complete',
  'log_local_binding', 'manual_identity_binding']);

function automaticInitialArmor(room, snapshot) {
  const observations = ingestObservations(room, snapshot, 'players', (record, gameRound) => {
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
  const groups = new Map(), ids = room.players.filter(player => !player.managed).map(player => player.id);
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

// Temporary explicit persisted-format decoder for migration. Declared consumers
// cannot use compatibility queries; a declaration is not a physical observation.
function legacyInitialArmor(room, key = {}) {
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

/** Source: rule-engine architecture §15.2, rules 1013/v2, confirmed 2026-11-03. */

export default defineFact({
  automatic: { extract: automaticInitialArmor },
  manual: manualInput({ title: '本局全员初始护甲', queryFields: ['playerId'],
    value: { initialArmorByPlayer: field('playerRecord', '全员初始护甲', { items: countField('初始护甲') }) },
    project: (value, _key, query) => query.playerId == null ? value.initialArmorByPlayer : value.initialArmorByPlayer[query.playerId] }),
  ...{"kind":"armor.initial","scope":"game","shape":{"initialArmorByPlayer":"record<player,integer>"},"boundary":"gameStart","coverage":null,"visibility":"judge","sources":{"manual":{"formKey":"hawk-armor","authority":"judge"},"ingest":{"claimKinds":["player.armor"],"sections":["players"]}},"merge":"humanOverAuto"},
  read: (room, key) => key.compatibility === true ? legacyInitialArmor(room, key) : unknown('initial_armor_unobserved'),
  keys: () => [], sourceModule: import.meta.url,
});
