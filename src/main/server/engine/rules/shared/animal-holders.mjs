import { contains } from '#server/engine/rules/shared/windows.mjs';

/** Only granted abilities in their actual effective window confer an exemption. */
export const animalHolderIds = (instances, animalKey, gameRound) => new Set(instances
  .filter(instance => instance.animalKey === animalKey && instance.state === 'active'
    && instance.subject != null && contains(instance.grantWindow, gameRound))
  .map(instance => instance.subject));

/** An exempt holder's reflected privilege becomes a prohibition, not an obligation to play. */
export const pangolinPlayRequired = (effect, playerId) =>
  !(effect.exemptPlayerIds ?? [effect.sourceId]).includes(playerId)
  && !!effect.restrictionReversals?.some(item => item.targetId === playerId && item.reversed);
