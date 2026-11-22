import { RoomError } from '#server/engine/room/authority.mjs';
import { godRoleChoices, godRoleWindow } from '#server/engine/room/commands/draft.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';

/** A room setup command, not an animal declaration: any room judge can choose, even if only the God owner can activate it.
 * @param {import('./public-page.js').PageViewer} viewer
 * @param {(type:string,payload?:object)=>boolean} offer
 * @returns {import('./public-page.js').PageRegistration[]} */
export function setupRegistrations(room, viewer, offer, options = {}) {
  const type = 'choose_god_role';
  if (viewer.role !== 'judge' || !offer(type) || !godRoleWindow(room)) return [];
  const chosen = room.current.records.draft.godAnimalKey;
  const blocking = room.current.ruleProjection?.gates?.['pregame->playing']?.blockers.find(row => row.code === 'god_choice')?.message ?? null;
  let keys = [], reason = null;
  try { keys = godRoleChoices(room).keys; }
  catch (error) {
    if (!(error instanceof RoomError) || error.status >= 500) throw error;
    reason = error.message;
  }
  if (!keys.length && !reason) reason = '当前没有可选的上帝能力';
  const writable = keys.length > 0;
  const names = new Map((options.ruleSet ?? productionRuleSet()).animals.map(animal => [animal.key, animal.catalog.name]));
  const choices = writable ? keys : chosen ? [chosen] : [];
  return [{ id: 'setup:god-role', kind: 'declaration', title: chosen ? '本局上帝能力' : '选择本局上帝能力',
    status: chosen ? 'completed' : !writable ? 'waiting' : blocking ? 'required' : 'available', blocking,
    subject: {}, ...(chosen && { values: { animalKey: chosen } }), command: writable ? { type, payload: {} } : null,
    form: { type: 'object', additionalProperties: false, ...(reason && { description: reason }),
      required: choices.length ? ['animalKey'] : [], properties: choices.length ? {
        animalKey: { type: 'string', title: '借用能力', enum: choices, optionLabels: Object.fromEntries(choices.map(key => [key, names.get(key) ?? key])) },
      } : {} } }];
}
