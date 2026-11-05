import { effectiveCombatEvents } from "#server/ingest/combat/ingest-combat-state.mjs";
import { roleForSkill, godSkillEffectState, finishedGameRoundFor, roosterRenSurvivorIds } from "./skills.mjs";

// Resolve saved numeric identities only at the matching rules-version boundary.
const POSTGAME_ANIMALS = { '1013': { 18: 'spider', 24: 'rooster' } };

/** Each copied/borrowed use has its own final check of the shared real kills. */
export function postgameCombatFacts(room, request) {
  const roleId = roleForSkill(room, request);
  const animalKey = POSTGAME_ANIMALS[room.current?.rulesVersion]?.[roleId] ?? null;
  const rooster = animalKey === 'rooster';
  const fromRound = godSkillEffectState(room, request).effectStartRound ?? 1;
  const finalRound = finishedGameRoundFor(room) ?? 100;
  const events = effectiveCombatEvents(room).filter(event => event.lethal !== false &&
    (rooster ? event.killerId === request.playerId : event.victimId === request.payload?.targetId))
    .sort((a, b) => Number(a.gameRound) - Number(b.gameRound));
  // A borrowed rooster's first actual kill before its ability starts is still
  // the first kill; later kills never replace it as a Ren trigger.
  const triggeringEvents = (rooster ? events.slice(0, 1) : events)
    .filter(event => Number(event.gameRound) >= fromRound && Number(event.gameRound) <= finalRound);
  const fingerprint = JSON.stringify({ roleId, playerId: request.playerId, targetId: request.payload?.targetId ?? null,
    fromRound, finalRound, events: events.map(({ id, killerId, victimId, gameRound, lethal, alivePlayerIds, ingestEvidenceVersion, ingestKillCoverageThroughRound }) =>
      ({ id, killerId, victimId, gameRound, lethal: lethal !== false, alivePlayerIds: alivePlayerIds ? [...alivePlayerIds].sort() : null,
        ingestEvidenceVersion: ingestEvidenceVersion ?? null, ingestKillCoverageThroughRound: ingestKillCoverageThroughRound ?? null })),
    deaths: rooster ? effectiveCombatEvents(room).filter(event => event.lethal !== false)
      .map(event => ({ victimId: event.victimId, gameRound: Number(event.gameRound) })).sort((a, b) => String(a.victimId).localeCompare(String(b.victimId)) || a.gameRound - b.gameRound) : [],
    rankings: room.current?.rankings ?? [], eliminationRounds: Object.entries(room.current?.eliminationRounds ?? {}).sort(([a], [b]) => a.localeCompare(b)) });
  const triggerEvents = triggeringEvents.map(event => {
    const result = { id: event.id, gameRound: event.gameRound, killerId: event.killerId, victimId: event.victimId };
    if (rooster) {
      result.alivePlayerIds = roosterRenSurvivorIds(room, event);
    }
    return result;
  });
  const ineffectiveReason = rooster && events[0] && Number(events[0].gameRound) < fromRound
    ? `首次真正淘汰发生在第 ${events[0].gameRound} 回合，早于本项技能第 ${fromRound} 回合生效，不触发五德·仁。` : '';
  const hasPendingCombat = (room.current?.combatReports ?? []).some(report => report.status === 'pending' &&
    (report.skillRequestId === request.id || (rooster ? report.killerId === request.playerId || triggeringEvents[0] && Number(report.gameRound) <= Number(triggeringEvents[0].gameRound) : report.victimId === request.payload?.targetId)));
  return { animalKey, fromRound, finalRound, hasTrigger: triggeringEvents.length > 0, hasPendingCombat,
    trigger: triggerEvents[0] ?? null, triggerEvents, ineffectiveReason, fingerprint };
}

