/** Temporary independent old/new projection for checklist stage one. */
import { roleForSkill, bearImmunityWindows, godSkillEffectState,
  finishedGameRoundFor, eliminationRoundFor, GOD_FIRST_EFFECT_ROUND } from '#server/engine/skills.mjs';
import { animalKeyFor, animalForUse, deriveGrants, symbiosisWindow,
  buildRoomTimeline, roomRecords } from '#server/engine/rules/index.mjs';
import { canonical } from '#scripts/dev/rules/golden-recorder.mjs';

const read = operation => { try { return { state: 'known', value: operation() ?? null }; }
  catch { return { state: 'invalid' }; } };
const ordered = values => values.map(canonical).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));

const grantFields = value => Object.fromEntries(['instanceId', 'animalKey', 'owner', 'subject',
  'origin', 'priority', 'grantWindow', 'state', 'sourceUseId'].map(key => [key, value[key]]));

// Temporary stage-one reference shape. Product protection is compiled from
// definition.intercept by createInteractions; this adapter is removed at switch.
function referenceBearWindows(instances, secondPlaceElimination) {
  return instances.filter(instance => instance.animalKey === 'bear' && instance.state === 'active'
    && (instance.origin !== 'symbiosis' || secondPlaceElimination == null
      || Number(secondPlaceElimination) >= instance.grantWindow.from)).map(instance => ({
    playerId: instance.subject, fromRound: instance.grantWindow.from,
    actorType: instance.origin === 'symbiosis' ? 'god' : 'player',
    ...(instance.origin === 'symbiosis' ? { ownerId: instance.owner } : {}),
  }));
}

function legacyActiveGrants(room) {
  const output = [], skills = room.current?.skills ?? [];
  const add = (animalKey, owner, subject, origin, first, sourceUseId = null) => output.push({
    instanceId: `${origin}:${owner}:${animalKey}`, animalKey, owner, subject, origin,
    priority: { native: 0, copy: 1, symbiosis: 2 }[origin],
    grantWindow: { from: first, until: 100, rounds: null, boundaries: null },
    state: subject == null ? 'pendingBinding' : 'active', sourceUseId,
  });
  function choice(selected, owner, subject, origin, first) {
    const selectedKey = animalKeyFor(selected);
    add(selectedKey, owner, subject, origin, first);
    if (selectedKey !== 'parrot') return;
    const copy = skills.find(use => use.status === 'approved' && (use.kind ?? use.payload?.mode) === 'copy'
      && (origin === 'symbiosis' ? use.actorType === 'god' && use.ownerId === owner
        : use.actorType !== 'god' && use.playerId === owner));
    if (!copy || copy.withdrawn) return;
    // Ask the old resolver which ability the accepted copy actually grants.
    const key = animalKeyFor(roleForSkill(room, { roleId: typeof selected === 'object' ? selected.roleId : selected,
      playerId: subject, ...(origin === 'symbiosis' ? { actorType: 'god', ownerId: owner } : {}),
      kind: 'use', payload: {} }));
    add(key, owner, subject, origin === 'symbiosis' ? 'symbiosis' : 'copy', first, copy.id ?? null);
  }
  for (const player of room.players ?? []) if (room.current?.picks?.[player.id] != null)
    choice(room.current.picks[player.id], player.id, player.id, 'native', 1);
  const god = room.current?.god;
  if (room.god?.id != null && god?.borrowedRoleId != null) {
    const first = Number(god.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1));
    if (!Number.isInteger(first) || first < 1 || first > 100) throw new RangeError('Invalid grant window');
    choice(god.borrowedRoleId, room.god.id, god.boundPlayerId ?? null, 'symbiosis', first);
  }
  return ordered(output);
}

function projection(room, { animal, instances, bears, god, finalRound, elimination, strictElimination }) {
  return {
    instances: read(instances),
    uses: ordered((room.current?.skills ?? []).map(use => ({ requestId: use.id ?? null,
      animal: read(() => animal(use)) }))),
    bears: read(() => ordered(bears())),
    godUses: ordered((room.current?.skills ?? []).filter(use => use.actorType === 'god').map(use => ({
      requestId: use.id ?? null, state: read(() => god(use)),
    }))),
    finalRound: read(finalRound),
    eliminations: ordered((room.players ?? []).map(player => ({ playerId: player.id,
      round: read(() => elimination(player.id)) }))),
    strictEliminations: ordered((room.players ?? []).map(player => ({ playerId: player.id,
      round: strictElimination(player.id) }))),
  };
}

export function legacyGrantsProjection(room) {
  return projection(room, { animal: use => animalKeyFor(roleForSkill(room, use)),
    instances: () => legacyActiveGrants(room),
    bears: () => bearImmunityWindows(room),
    god: use => {
      const state = godSkillEffectState(room, use);
      return { effectStartRound: state.effectStartRound, awaitingBinding: state.awaitingBinding };
    }, finalRound: () => finishedGameRoundFor(room), elimination: id => eliminationRoundFor(room, id),
    strictElimination: id => {
      const result = read(() => eliminationRoundFor(room, id));
      return result.state === 'known' && result.value === null ? { state: 'unknown', value: null } : result;
    } });
}

export function candidateGrantsProjection(room) {
  // Reading every declaration/decision/lock is part of 1.6, even when no scorer runs.
  roomRecords(room);
  const timeline = buildRoomTimeline(room);
  return projection(room, { animal: use => animalForUse(room, use),
    instances: () => ordered(deriveGrants(room).filter(instance => instance.state !== 'revoked').map(grantFields)),
    bears: () => referenceBearWindows(deriveGrants(room), timeline.eliminationRoundFor(room.current?.rankings?.[1])),
    god: use => {
      animalForUse(room, use);
      return { effectStartRound: symbiosisWindow(room).from, awaitingBinding: !room.current?.god?.boundPlayerId };
    }, finalRound: () => timeline.finishedGameRoundFor(), elimination: id => timeline.eliminationRoundFor(id),
    strictElimination: id => {
      const { state, value } = timeline.eliminationRound(id);
      return { state, value };
    } });
}

export function evaluateGolden(record) {
  try { return { output: candidateGrantsProjection(record.input) }; }
  catch (error) { return { error: { name: error.name, category: error.code ?? 'grants-adapter', status: null } }; }
}
