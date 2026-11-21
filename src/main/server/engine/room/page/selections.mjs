import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { selectionHolders, selectionRecord, canChangeSelection } from '#server/engine/rules/shared/ability-selection.mjs';
import { selectionRefusal } from '#server/engine/room/commands/ability-selection.mjs';

/** @import {PageRegistration, PageViewer} from './public-page.js' */
/** @import {DraftRoom} from '../records/room-record-types.js' */

/** Drawing, proposing and confirming a form are different actions. Reading this list never draws candidates.
 * @param {DraftRoom} room @param {PageViewer} viewer @returns {PageRegistration[]} */
export function selectionRegistrations(room, viewer, offer, options) {
  if (viewer.role === 'observer' || !['draw', 'pregame'].includes(room.meta.phase)) return [];
  const ruleSet = options.ruleSet ?? productionRuleSet();
  const names = new Map(ruleSet.animals.map(animal => [animal.key, animal.catalog.name]));
  /** @type {PageRegistration[]} */
  const rows = [];
  for (const holder of selectionHolders(room, ruleSet)) {
    if (selectionRefusal(room, holder, viewer)) continue;
    const { ownerId, selectedAnimalKey } = holder;
    const person = holder.actorType === 'god' ? room.roster.god : room.roster.players.find(player => player.id === ownerId);
    const pendingReason = room.meta.phase === 'pregame' ? `须确认${person?.name ?? '选手'}的能力形态` : null;
    const definition = ruleSet.animals.find(animal => animal.key === selectedAnimalKey);
    const record = selectionRecord(room, ownerId);
    const fixed = { ownerId };
    const subject = { ...(holder.playerId && { playerId: holder.playerId }), animalKey: selectedAnimalKey };
    const ready = record?.animalKey === selectedAnimalKey;
    for (const registration of definition.registrations ?? []) {
      const { command: type, kind } = registration;
      const id = `form:${ownerId}:${registration.id}`;
      if (type === 'prepare_animal_choice' && !ready && offer(type, fixed)) {
        rows.push({ id, kind, subject, title: '抽取能力候选', status: 'required', blocking: pendingReason,
          form: { type: 'object', properties: {} }, command: { type, payload: fixed } });
        continue;
      }
      if (!ready || !['choose_animal_form', 'confirm_animal_form'].includes(type)) continue;
      const judgeAction = type === 'confirm_animal_form';
      const confirmed = record.status === 'confirmed';
      const show = judgeAction ? viewer.role === 'judge' : viewer.playerId === ownerId;
      if (!show) continue;
      const chosen = record.chosenAnimalKey;
      const changeable = !confirmed || judgeAction && canChangeSelection(room, holder);
      const canSubmit = changeable && offer(type, fixed);
      const choices = record.options;
      const labels = Object.fromEntries(choices.map(key => [key, names.get(key) ?? key]));
      const title = judgeAction ? '确认能力形态' : '选择能力形态';
      const waiting = !judgeAction && record.status === 'pending';
      /** @type {PageRegistration} */
      const choice = { id, kind, subject, title: waiting ? '已提议，等裁判确认' : title,
        status: confirmed ? 'completed' : waiting ? 'waiting' : 'required', blocking: confirmed ? null : pendingReason,
        form: { type: 'object', required: ['animalKey'], properties: {
          animalKey: { type: 'string', title: '候选能力', enum: choices.slice(), optionLabels: labels } } },
        ...(chosen && { values: { animalKey: chosen } }), command: canSubmit && !waiting ? { type, payload: fixed } : null };
      rows.push(choice);
      if (waiting && canSubmit) rows.push({ ...choice, id: `${id}:edit`, title: '更改提议', status: 'available',
        command: { type, payload: fixed }, blocking: null });
    }
  }
  return rows;
}
