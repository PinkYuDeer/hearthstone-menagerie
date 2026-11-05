/** One-way legacy trace projection. Source: checklist 2.5, 1013/v2, 2026-11-03. */
import { legacyIdFor, ANIMAL_NAMES, LEGACY_ANIMAL_IDS } from '#server/engine/rules/ruleset.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';

const externalFields = ['immune', 'attemptedDelta', 'turtleAdjusted', 'reflected', 'originalDelta',
  'reflectedByRequestIds', 'duckBindings', 'combatEventId', 'battleReportId', 'reflectionReward',
  'reflectedRequestId', 'reflectedPlayerId', 'nonScoreReflection', 'finalAveragingReward', 'reflectionLayerIndex', 'backlash', 'flamingoShared'];
const battleFacts = new Set(['battle.result', 'tribe.count', 'survival.killable', 'battle.courage', 'armor.terminal']);

function labelFor(effect, definition) {
  const message = typeof effect.label === 'string' ? { key: effect.label } : effect.label;
  const template = definition?.present?.texts?.[message?.key];
  const text = typeof template === 'function' ? template(message?.args ?? {}) : template ?? message?.key ?? '';
  return `${effect.source.origin === 'symbiosis' ? '上帝共生 · ' : ''}${ANIMAL_NAMES[effect.source.animalKey] ?? effect.source.animalKey}·${text}`;
}

export function legacyTrace(effects, { definitions, untimedRound, defaultRound = untimedRound }) {
  return immutable(effects.filter(effect => effect.kind === 'score' || effect.kind === 'note').map(effect => {
    const { source } = effect;
    const entry = { playerId: effect.recipient, sourceId: source.subjectId,
      requestId: source.useId ?? source.legacyRequestId ?? `instance:${source.instanceId}`,
      animalKey: source.animalKey, roleId: Object.hasOwn(LEGACY_ANIMAL_IDS, source.animalKey) ? legacyIdFor(source.animalKey) : null,
      delta: effect.delta ?? 0,
      effectRound: Object.hasOwn(effect, 'displayRound') ? effect.displayRound ?? untimedRound : effect.kind === 'note'
        ? effect.label?.key === 'outsideWindow' ? defaultRound : effect.round ?? defaultRound
        : effect.round ?? untimedRound,
      label: labelFor(effect, definitions.find(definition => definition.key === source.animalKey)) };
    if (source.origin === 'symbiosis') Object.assign(entry, { actorType: 'god', ownerId: source.ownerId });
    for (const field of externalFields) if (Object.hasOwn(effect, field)) entry[field] = effect[field];
    const reports = [...new Set((effect.refs ?? []).filter(ref => battleFacts.has(ref.kind))
      .map(ref => ref.identity?.reportId).filter(id => id != null))];
    if (!Object.hasOwn(entry, 'battleReportId') && reports.length === 1) entry.battleReportId = reports[0];
    const firstKills = [...new Set((effect.refs ?? []).filter(ref => ref.kind === 'kill.first')
      .map(ref => ref.identity?.eventId).filter(id => id != null))];
    if (!Object.hasOwn(entry, 'combatEventId') && firstKills.length === 1) entry.combatEventId = firstKills[0];
    return entry;
  }));
}
