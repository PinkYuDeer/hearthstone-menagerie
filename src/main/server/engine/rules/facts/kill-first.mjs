import { defineFact } from '#server/engine/rules/facts/define.mjs';
import { known } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { unknown } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { conflict } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { integer } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { keyObject } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { whole } from '#server/engine/rules/kernel/windows.mjs';
import { until } from '#server/engine/rules/kernel/windows.mjs';
import { contains } from '#server/engine/rules/kernel/windows.mjs';
import { canonicalText } from '#server/engine/rules/shared/immutable.mjs';
import { uniqueRefs } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { rosterKeys } from '#server/engine/rules/adapters/fact-readers/common.mjs';

const encoded = value => canonicalText(value);

const ordered = values => [...new Set(values)].sort((a, b) => String(a).localeCompare(String(b)));

const firstKillKeys = rosterKeys;

const withRefs = (outcome, refs) => ({ ...outcome, refs: uniqueRefs(refs) });

function fallbackRoster(players, subject, firstRound, dead, deaths, context) {
  const ranks = players.map(({ id }) => ({ id, fact: context.get('placement.final', { playerId: id }) }));
  const boundary = Math.min(...ranks.filter(row => dead.has(row.id) && row.fact.state === 'known').map(row => row.fact.value));
  const living = ranks.filter(row => !dead.has(row.id) && (deaths.get(row.id)?.state === 'known'
    && deaths.get(row.id).value > firstRound || row.fact.state === 'known' && row.fact.value < boundary)).map(row => row.id);
  const own = ranks.find(row => row.id === subject).fact;
  if (!dead.has(subject) && (own.state !== 'known' || own.value < boundary)) living.push(subject);
  return { roster: ordered(living), refs: [...ranks.flatMap(row => row.fact.state === 'known' ? row.fact.refs : []),
    ...[...deaths.values()].flatMap(death => death.state === 'known' && death.value > firstRound ? death.refs : [])] };
}

function firstKill(room, key = {}, context = {}) {
  const subject = keyObject(key).playerId ?? context.subjectId;
  if (!(room.roster.players ?? []).some(player => player.id === subject)) throw new TypeError('Invalid first-kill subject');
  const terminal = context.get('game.terminal', { kind: 'rules' });
  const gameWindow = terminal.state === 'known' ? until(terminal.value) : whole();
  // Without a kill the subject can only have killed until it left: the window closes at the earlier of game end
  // and its own elimination round. The postgame checklist reads this window instead of computing its own.
  const ownDeath = context.get('eliminationRound', { playerId: subject });
  const ends = [terminal, ownDeath].filter(fact => fact.state === 'known').map(fact => fact.value);
  const noTriggerWindow = ends.length ? until(Math.min(...ends)) : whole();
  const observed = context.observe('kill', gameWindow), refs = [...(observed.refs ?? []), ...(terminal.refs ?? [])];
  if (ownDeath.state === 'known') refs.push(...(ownDeath.refs ?? []));
  const all = observed.items.filter(item => item.state === 'known');
  for (const { value } of all) if (!value || !integer(value.gameRound) || value.killerId === value.victimId
    || [value.killerId, value.victimId].some(id => !(room.roster.players ?? []).some(player => player.id === id)))
    throw new TypeError('Invalid first-kill combat fact');
  const kills = all.filter(item => item.value.lethal === true && item.value.killerId === subject)
    .sort((a, b) => a.value.gameRound - b.value.gameRound || String(a.value.id).localeCompare(String(b.value.id)));
  const firstRound = kills[0]?.value.gameRound, first = kills.filter(item => item.value.gameRound === firstRound);
  let coverageWindow = noTriggerWindow, prefixRequired = false;
  const candidate = { window: noTriggerWindow, noTrigger: !kills.length, ready: false };
  const finish = outcome => ({ ...withRefs(outcome, [...refs, ...(outcome.refs ?? [])]), candidate });
  if (terminal.state === 'conflict') return finish(terminal);
  const unresolved = observed.items.find(item => item.state === 'conflict') ?? observed.items.find(item => item.state !== 'known');
  if (unresolved) return finish(unresolved);
  const automatic = first.some(item => item.source === 'automatic' || item.value.ingestEvidenceVersion === 2);
  const explicit = first.filter(item => Array.isArray(item.value.alivePlayerIds));
  if (kills.length) {
    prefixRequired = true; coverageWindow = until(firstRound);
    candidate.window = coverageWindow;
    candidate.endpoint = { factKind: 'kill', key: { killerId: subject }, gameRound: firstRound };
  }
  const empty = { id: null, playerId: subject, gameRound: null, alivePlayerIds: [] };
  const value = kills.length ? { id: first[0].value.id, playerId: subject, gameRound: firstRound,
    alivePlayerIds: [] } : empty;
  if (value.id != null) refs.push({ kind: 'kill.first', identity: { eventId: value.id },
    key: { playerId: subject }, source: first[0].source });
  // First is selected over the entire game. An earlier trigger never becomes a later one.
  if (kills.length && context.grantWindow && !contains(context.grantWindow, firstRound)) {
    candidate.ready = true;
    if (context.mode !== 'observe') {
      const proof = context.coverage('kill.coverage', coverageWindow, { playerId: subject, metric: 'kills' });
      refs.push(...(proof.refs ?? []));
      if (proof.state !== 'known') return finish(proof);
      if (proof.value?.closed !== true || proof.value?.complete !== true)
        return finish(unknown('combat_coverage_incomplete', proof.source));
    }
    return finish(known(value, observed.source));
  }
  if (kills.length) {
    const dead = new Set(), deaths = new Map();
    for (const player of room.roster.players) {
      const death = context.get('eliminationRound', { playerId: player.id }); deaths.set(player.id, death);
      if (death.state === 'conflict') return finish(death);
      if (death.state === 'known' && death.value <= firstRound) { dead.add(player.id); refs.push(...death.refs); }
    }
    for (const item of all) if (item.value.lethal === true && item.value.gameRound <= firstRound) {
      dead.add(item.value.victimId); refs.push(...item.refs);
    }
    if (automatic && !explicit.length) return finish(unknown('rooster_first_kill_roster_missing', observed.source));
    const own = context.get('placement.final', { playerId: subject });
    const fallback = explicit.length ? null : fallbackRoster(room.roster.players, subject, firstRound, dead, deaths, context);
    if (fallback) refs.push(...fallback.refs);
    const normalized = explicit.length ? explicit.map(item => {
      const victim = context.get('placement.final', { playerId: item.value.victimId });
      refs.push(...(victim.refs ?? []));
      const sourceSurvives = own.state !== 'known' || victim.state !== 'known' || own.value < victim.value;
      const candidates = item.value.alivePlayerIds;
      if (new Set(candidates).size !== candidates.length || candidates.some(id => !room.roster.players.some(player => player.id === id)))
        throw new TypeError('Invalid first-kill round-end roster');
      return ordered([...candidates, ...(sourceSurvives && item.source !== 'automatic' ? [subject] : [])]
        .filter(id => !dead.has(id) && (id !== subject || sourceSurvives)));
    }) : [fallback.roster];
    if (new Set(normalized.map(encoded)).size !== 1)
      return finish(conflict('rooster_first_kill_roster_conflict', observed.source));
    value.alivePlayerIds = normalized[0];
  }
  candidate.ready = (ends.length > 0 || prefixRequired) && !!coverageWindow;
  // Candidate discovery is a pure observation; settlement independently reads the existing proof.
  if (context.mode !== 'observe' && (!kills.length || prefixRequired)) {
    const proof = context.coverage('kill.coverage', coverageWindow, { playerId: subject, metric: 'kills' });
    refs.push(...(proof.refs ?? []));
    if (proof.state !== 'known') return finish(proof);
    if (proof.value?.closed !== true || proof.value?.complete !== true)
      return finish(unknown('combat_coverage_incomplete', proof.source));
  }
  return finish(known(value, observed.source));
}


export default defineFact({
  kind: 'kill.first', derived: true, inputKinds: ['kill'], scope: 'player',
  shape: { id: 'event|null', playerId: 'player', gameRound: 'integer|null', alivePlayerIds: 'players' },
  boundary: 'combatResult', coverage: null, visibility: 'judge', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'combat', authority: 'judge' },
    ingest: { claimKinds: ['kill.actor', 'battle.result'], sections: ['battles', 'eliminations'] } },
  read: firstKill, keys: firstKillKeys, sourceModule: import.meta.url,
});
