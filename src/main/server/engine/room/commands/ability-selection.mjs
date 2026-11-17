/** @typedef {import('../records/room-record-types.js').DraftRoom} DraftRoom
 * @typedef {import('../records/room-record-types.js').DraftRecordPatch} DraftRecordPatch
 * @typedef {import('../records/room-record-types.js').DraftCommandResult} DraftCommandResult
 * @typedef {import('../records/room-record-types.js').AbilitySelection} AbilitySelection */
import { reject } from '#server/engine/room/authority.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { draftPick, selectionHolders, selectionRecord, drawSelectionOptions, assertSelectionChangeAllowed }
  from '#server/engine/rules/shared/ability-selection.mjs';

import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';

const clone = structuredClone;
const fields = (payload, allowed) => {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...allowed].includes(key))) {
    reject('能力形态选择包含无效字段');
  }
};
/** @param {DraftRoom} room */
export function selectionRefusal(room, holder, actor) {
  if (actor.role !== 'judge' && (!actor.playerId || holder.actorType === 'god' || actor.playerId !== holder.ownerId)) {
    return { reason: '只能选择自己的能力形态', status: 403 };
  }
  if (holder.actorType === 'god') {
    if (!(room.meta?.gameNumber === 1 && ['draw', 'pregame'].includes(room.meta?.phase)) && room.meta?.phase !== 'pregame') {
      return { reason: '当前阶段不能选择能力形态', status: 409 };
    }
  } else {
    if (room.meta?.phase !== 'pregame') return { reason: '当前阶段不能选择能力形态', status: 409 };
    if (room.roster.players.length !== 8 || room.roster.players.some(player => draftPick(room, player.id) == null)) {
      return { reason: '请先完成全部选手的动物选择', status: 409 };
    }
  }
  return null;
}
/** @param {DraftRoom} room */
function context(room, payload, ctx, supplied) {
  const animals = supplied ?? ctx.options.ruleSet?.animals ?? loadAllAnimals();
  const owned = ctx.actor.role === 'player' ? room.roster.players.find(player => player.id === ctx.actor.playerId) : null;
  const ownerId = payload.ownerId ?? owned?.id;
  const holder = selectionHolders(room, { animals }).find(item => item.ownerId === ownerId);
  if (!holder) reject('本局没有待选择的能力形态', 409);
  const refusal = selectionRefusal(room, holder, ctx.actor);
  if (refusal) reject(refusal.reason, refusal.status);
  return { animals, holder, record: selectionRecord(room, ownerId),
    definition: animals.find(animal => animal.key === holder.selectedAnimalKey) };
}
/** @param {DraftRoom} room */
function choice(room, payload, ctx, supplied, confirm) {
  fields(payload, ['ownerId', 'animalKey']);
  const found = context(room, payload, ctx, supplied);
  if (!found.record || found.record.animalKey !== found.holder.selectedAnimalKey) reject('服务器尚未生成能力候选', 409);
  if (!confirm && found.record.status === 'confirmed') reject('能力形态已由裁判确认，不能更改', 409);
  const chosen = payload.animalKey ?? (confirm ? found.record.chosenAnimalKey : null);
  if (chosen == null || !found.record.options.includes(chosen)) reject('只能选择服务器已锁定的候选动物', 409);
  if (found.record.status === 'confirmed' && chosen !== found.record.chosenAnimalKey) {
    assertSelectionChangeAllowed(room, found.holder);
  }
  return { ...found, record: found.record, chosen };
}
const stamp = (ctx, chosen) => ({ animalKey: chosen, actorRole: ctx.actor.role, actorId: ctx.actor.id, at: ctx.at });

/** @param {{ animals?: any[] }} [options] */
export function createAbilitySelectionCommands({ animals } = {}) {
  const recordPaths = ['current.records.draft.abilitySelections', 'current.records.declarations.uses',
     'current.records.decisions.declarationReviews'];
  const prepare = { type: 'prepare_animal_choice', authority: ['judge', 'player'], phases: ['draw', 'pregame'],
    recordPaths, noChange: true,
    /** @param {DraftRoom} room */
    validate(room, payload, ctx) {
      fields(payload, ['ownerId']);
      context(room, payload, ctx, animals);
    },
    /** @param {DraftRoom} room
     * @returns {DraftCommandResult} */
    write(room, payload, ctx) {
      const found = context(room, payload, ctx, animals);
      if (found.record?.animalKey === found.holder.selectedAnimalKey) return { changed: false };
      const options = drawSelectionOptions(found.definition, found.animals, ctx.randomInt, room);
      /** @type {AbilitySelection} */
      const record = { animalKey: found.holder.selectedAnimalKey, actorType: found.holder.actorType,
        options, chosenAnimalKey: null, status: 'drawn', drawnAt: ctx.at, history: [] };
      /** @type {DraftRecordPatch} */
      const patch = { 'current.records.draft.abilitySelections': { ...clone(room.current.records.draft.abilitySelections ?? {}),
        [found.holder.ownerId]: record } };
      return { patch };
    } };
  const select = confirm => ({ type: confirm ? 'confirm_animal_form' : 'choose_animal_form',
    authority: confirm ? ['judge'] : ['player'], phases: ['draw', 'pregame'], recordPaths,
    /** @param {DraftRoom} room */
    validate(room, payload, ctx) { choice(room, payload, ctx, animals, confirm); },
    /** @param {DraftRoom} room
     * @returns {DraftCommandResult} */
    write(room, payload, ctx) {
      const { holder, record: previous, chosen } = choice(room, payload, ctx, animals, confirm);
      /** @type {AbilitySelection} */
      const record = { ...clone(previous), chosenAnimalKey: chosen, status: confirm ? 'confirmed' : 'pending',
        history: [...clone(previous.history ?? []), stamp(ctx, chosen)],
        ...(confirm ? { confirmedAt: ctx.at, confirmedBy: ctx.actor.id } : { chosenAt: ctx.at }) };
      /** @type {DraftRecordPatch} */
      const patch = { 'current.records.draft.abilitySelections': { ...clone(room.current.records.draft.abilitySelections ?? {}), [holder.ownerId]: record } };
      if (confirm && previous.status === 'confirmed' && previous.chosenAnimalKey !== chosen) {
        const uses = clone(declarationUses(room)), skills = clone(room.current.records.decisions.declarationReviews ?? []);
        for (const use of uses) {
          const owns = holder.actorType === 'god' ? use.actorType === 'god' && use.ownerId === holder.ownerId
            : use.actorType !== 'god' && use.playerId === holder.ownerId;
          const review = /** @type {import('../records/decision-record-types.js').DeclarationReview} */
      (skills.find(row => row.id === use.id));
          if (!owns || review?.status === 'rejected') continue;
          review.status = 'rejected';
          use.withdrawal = { active: true, at: ctx.at, reason: 'ability_form_changed' };
        }
        patch['current.records.decisions.declarationReviews'] = skills;
        patch['current.records.declarations.uses'] = uses;
      }
      return { patch };
    } });
  return [prepare, select(false), select(true)];
}

export const ABILITY_SELECTION_COMMANDS = createAbilitySelectionCommands();
