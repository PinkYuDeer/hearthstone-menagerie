import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { factRefs } from '#server/engine/rules/adapters/fact-readers/qualification.mjs';
import { combatKeys } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { kill } from '#server/engine/rules/adapters/fact-readers/combat.mjs';
import { contains } from '#server/engine/rules/kernel/windows.mjs';

function entries(room, key, context) {
  if (context.observe) return context.observe('kill', context.window, { victimId: key.victimId }).items
    .map(outcome => ({ coordinate: outcome.value ?? {}, outcome }));
  return combatKeys(room).filter(row => row.victimId === key.victimId
    && (!context.window || contains(context.window, row.gameRound)))
    .map(row => ({ coordinate: row, outcome: kill(room, row) }));
}

function causeKeys(room, context = {}) {
  if (context.observe) {
    const keys = context.observe('kill', context.window, context.query).items.filter(row => row.state !== 'known' || row.value.lethal === true).map(row => ({
      victimId: row.value?.victimId ?? row.refs?.[0]?.key?.victimId,
      gameRound: row.value?.gameRound ?? row.refs?.[0]?.key?.gameRound }));
    return [...new Map(keys.map(row => [row.victimId, row])).values()];
  }
  const grouped = new Map();
  for (const row of combatKeys(room)) {
    if (context.window && !contains(context.window, row.gameRound)) continue;
    const previous = grouped.get(row.victimId);
    if (!previous || row.gameRound < previous.gameRound) grouped.set(row.victimId,
      { victimId: row.victimId, gameRound: row.gameRound });
  }
  return [...grouped.values()];
}

function killCause(room, key = {}, context = {}) {
  const rows = entries(room, key, context), refs = factRefs(rows.flatMap(row => row.outcome.refs ?? []));
  if (!rows.length) return { ...unknown('fact_missing', 'kill.cause'), refs };
  const disputed = rows.find(row => row.outcome.state === 'conflict');
  const unavailable = rows.find(row => row.outcome.state !== 'known');
  if (disputed || unavailable) return { ...(disputed ?? unavailable).outcome, refs };
  const deaths = rows.map(row => row.outcome).filter(row => row.value.lethal === true);
  for (const { value } of deaths) if (!integer(value.gameRound) || value.killerId === value.victimId
    || !(room.players ?? []).some(player => player.id === value.killerId)) throw new TypeError('Invalid death cause');
  if (!deaths.length) return { ...unknown('fact_missing', 'kill.cause'), refs };
  const firstRound = Math.min(...deaths.map(row => row.value.gameRound));
  const first = deaths.filter(row => row.value.gameRound === firstRound), firstRefs = factRefs(first.flatMap(row => row.refs ?? []));
  const reason = new Set(first.map(row => row.value.killerId)).size > 1 ? 'kill_attribution_conflict'
    : first.some(row => typeof row.value.id !== 'string' || !row.value.id) ? 'kill_identity_missing' : null;
  if (reason) return { ...conflict(reason, 'kill.cause'), refs: firstRefs };
  const event = first.toSorted((left, right) => left.value.id.localeCompare(right.value.id))[0].value;
  return known({ id: event.id, killerId: event.killerId, victimId: event.victimId, gameRound: event.gameRound },
    first[0].source, { refs: firstRefs });
}


/** A victim's actual first death and its unique attribution, independently of score. */
export default defineFact({
  kind: 'kill.cause', derived: true, inputKinds: ['kill'], scope: 'player', shape: { id: 'event', killerId: 'player', victimId: 'player', gameRound: 'integer' },
  boundary: 'combatResult', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'combat', authority: 'judge' },
    ingest: { claimKinds: ['kill.actor', 'battle.result'], sections: ['battles', 'eliminations'] } },
  read: killCause, keys: causeKeys, sourceModule: import.meta.url,
});
