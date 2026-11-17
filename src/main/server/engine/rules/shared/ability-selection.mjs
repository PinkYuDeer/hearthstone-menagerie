/** @typedef {import('../../room/records/room-record-types.js').DraftRoom} DraftRoom */
/** @typedef {import('./declaration-records.mjs').DeclarationReadRoom} DeclarationReadRoom */
import { animalDefinitionFor } from '#server/engine/rules/shared/animal-identity.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

const ownSource = (use, holder) => holder.actorType === 'god'
  ? use.actorType === 'god' && use.ownerId === holder.ownerId
  : use.actorType !== 'god' && use.playerId === holder.ownerId;
/** A player choice is only the value actually stored under that player's key. */
/** @param {DeclarationReadRoom} room */
export function draftPick(room, playerId) {
  const picks = room.current?.records?.draft?.picks;
  return picks != null && Object.hasOwn(picks, playerId) ? picks[playerId] : undefined;
}

/** @param {DeclarationReadRoom} room */
export function selectionRecord(room, ownerId) {
  const selections = room.current?.records?.draft?.abilitySelections;
  return selections != null && Object.hasOwn(selections, ownerId) ? selections[ownerId] ?? null : null;
}

/** The original public choice remains separate from its judge-confirmed ability.
 * Explicit definition sets are authoritative and never filled from the registry. */
/** @param {DeclarationReadRoom} room */
export function resolveSelectedAbility(room, source, options = {}) {
  const god = source.actorType === 'god';
  const ownerId = god ? source.ownerId ?? room.roster?.god?.id : source.playerId;
  const selected = source.animalKey ?? (god ? room.current?.records?.draft?.godAnimalKey : draftPick(room, ownerId));
  if (selected == null) return null;
  const definition = animalDefinitionFor(selected, options);
  if (!definition) return null;
  if (!definition.selection) return selected;
  const record = selectionRecord(room, ownerId), chosen = record?.chosenAnimalKey;
  if (chosen == null || record?.status !== 'confirmed' || record.animalKey !== selected || !record.options?.includes(chosen)
    || definition.selection.excludeSelf && chosen === selected) return null;
  const form = chosen == null ? null : animalDefinitionFor(chosen, options);
  return form?.status === 'released' ? chosen : null;
}

/** @param {DraftRoom} room */
export function selectionHolders(room, options = {}) {
  /** @type {{ ownerId: string, actorType: 'player' | 'god', playerId: string | null, selectedAnimalKey: string }[]} */
  const choices = room.roster.players.filter(player => draftPick(room, player.id) != null)
    .map(player => ({ ownerId: player.id, actorType: 'player', playerId: player.id,
      selectedAnimalKey: /** @type {string} */ (draftPick(room, player.id)) }));
  if (room.roster?.god?.id && room.current?.records?.draft?.godAnimalKey != null) choices.push({ ownerId: room.roster?.god?.id,
    actorType: 'god', playerId: room.current.god?.boundPlayerId ?? null,
    selectedAnimalKey: room.current.records?.draft?.godAnimalKey });
  return choices.filter(holder => animalDefinitionFor(holder.selectedAnimalKey, options)?.selection);
}

/** @param {DraftRoom} room */
export function drawSelectionOptions(definition, animals, randomInt, room) {
  const selected = definition.selection;
  if (!selected) throw new TypeError('Ability has no selection policy');
  const banned = selected.ignoreBans ? [] : Object.values(room.current?.records?.draft?.bans ?? {}).flat();
  const pool = animals.filter(animal => animal.status === 'released'
    && (!selected.excludeSelf || animal.key !== definition.key) && !banned.includes(animal.key))
    .toSorted((left, right) => left.catalog.id - right.catalog.id).map(animal => animal.key);
  if (pool.length < selected.count) throw Object.assign(new Error('可选动物不足以生成能力候选'), { status: 409 });
  const result = [];
  while (result.length < selected.count) {
    const index = randomInt(pool.length);
    if (!Number.isSafeInteger(index) || index < 0 || index >= pool.length) {
      throw Object.assign(new Error('服务器随机动物发生器返回无效结果'), { status: 500 });
    }
    result.push(pool.splice(index, 1)[0]);
  }
  return result;
}

/** A proposal/copy is a real input even before judge approval. It cannot be
 * erased by changing form, and changing an unused form never refunds a use. */
/** @param {DraftRoom} room */
export function canChangeSelection(room, holder) {
  return !declarationUses(room).some(use =>
    ownSource(use, holder)
    || (declarationReview(room, use)?.status !== 'rejected' || declarationReview(room, use)?.interruption?.consumesCharge === true)
      && holder.actorType !== 'god' && use.kind === 'copy'
      && use.payload?.targetId === holder.ownerId);
}

/** @param {DraftRoom} room */
export function assertSelectionChangeAllowed(room, holder) {
  if (!canChangeSelection(room, holder)) throw Object.assign(new Error('已按当前形态提交技能声明或被复制，不能再更改'), { status: 409 });
}
