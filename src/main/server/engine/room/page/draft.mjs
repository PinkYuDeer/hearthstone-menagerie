import { RoomError } from '#server/engine/room/authority.mjs';
import { allowedAnimals, canConfirmPick, crowdPickReady, draftPoolPolicy, draftSeat } from '#server/engine/room/commands/draft.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';

/** @import {PageRegistration, PageDisplay, PageViewer, PageForm} from './public-page.js' */
/** No unconfirmed choices or counts here: identities are shown only by the viewer-clipped participant list.
 * @returns {PageDisplay['draft']} */
export function draftDisplay(room) {
  const stage = room.meta.phase, current = room.current;
  if (stage !== 'ban' && stage !== 'pick') return undefined;
  const order = current.pickOrder.map((playerId, index) => ({ playerId, priority: index + 1,
    banCount: current.banOrder.indexOf(playerId) + 1,
    status: current.lockedPickIds.includes(playerId) ? 'locked' : stage === 'pick' && crowdPickReady(room, playerId) ? 'ready'
      : stage === 'pick' || current.draftTurnId === playerId ? 'choosing' : 'waiting' }));
  return { turnId: current.draftTurnId, order, pool: allowedAnimals(room) };
}

/** @type {PageForm} */
const noFields = { type: 'object', properties: {}, additionalProperties: false };

/** @param {PageViewer} viewer @param {(type:string, payload?:object)=>boolean} offer @returns {PageRegistration[]} */
export function draftRegistrations(room, viewer, offer, options = {}) {
  const draftPhase = room.meta.phase, draftRound = room.meta.gameNumber;
  if (viewer.role === 'observer' || !['ban', 'pick'].includes(draftPhase)) return [];
  const staged = draftPhase === 'ban', type = staged ? 'stage_draft' : 'pick';
  const { current } = room, { draft } = current.records;
  const seats = staged ? [current.draftTurnId] : viewer.role === 'judge' ? current.pickOrder : [viewer.playerId];
  const pool = allowedAnimals(room), animals = options.ruleSet?.animals ?? productionRuleSet().animals;
  const names = new Map(animals.map(animal => [animal.key, animal.catalog.name]));
  /** @type {PageRegistration[]} */
  const rows = [];
  for (const seat of seats) {
    if (!seat || viewer.role !== 'judge' && viewer.playerId !== seat) continue;
    const playerId = seat;
    try { draftSeat(room, viewer, draftPhase, playerId); }
    catch (error) {
      if (!(error instanceof RoomError) || error.status >= 500) throw error;
      continue;
    }
    const animalKey = draft.picks[playerId] ?? null, roles = draft.bans[playerId] ?? [];
    const ready = crowdPickReady(room, playerId), fixed = { playerId, draftPhase, draftRound, expectedAnimalKey: animalKey };
    const subject = { playerId }, common = { subject, kind: /** @type {const} */ ('declaration') };
    const policy = draftPoolPolicy(room, draftPhase, playerId, viewer.role !== 'judge');
    const choices = pool.filter(key => !policy.refusal(key));
    const labels = Object.fromEntries(choices.map(key => [key, names.get(key) ?? key]));
    /** @type {PageForm} */
    const choose = { type: 'string', title: '本局动物', enum: choices, optionLabels: labels };
    if (staged) {
      const required = current.banOrder.indexOf(playerId) + 1;
      const basis = { ...fixed, expectedBans: [...roles] };
      const payload = { ...basis, confirmed: false };
      if (!offer(type, payload)) continue;
      rows.push({ ...common, id: `draft:stage:${playerId}`, title: '暂存选择与禁用', status: 'available', blocking: null,
        form: { ...noFields, required: ['animalKey', 'roles'], description: '暂存后仍可更改；选择和禁用不能是同一动物。', properties: {
          animalKey: { ...choose, type: ['string', 'null'], enum: [...choices, null], optionLabels: { ...labels, null: '暂不选择' } },
          roles: { type: 'array', title: '禁用动物', items: { ...choose, title: '禁用' }, minItems: 0, maxItems: required, uniqueItems: true },
        } }, values: { animalKey, roles: [...roles] }, command: { type, payload } });
      if (animalKey && roles.length === required) {
        const lock = { ...basis, animalKey, roles: [...roles], confirmed: true };
        if (offer(type, lock)) rows.push({ ...common, id: `draft:lock:${playerId}`, title: '锁定本次选择与禁用', status: 'required',
          blocking: '锁定后才能继续选禁', form: noFields, command: { type, payload: lock }, confirmation: '确认锁定已暂存的选择与禁用？本阶段不能撤销。' });
      }
      continue;
    }
    const basis = { ...fixed, expectedReady: ready };
    if (choices.length && offer(type, basis)) rows.push({ ...common, id: `draft:pick:${playerId}`, title: animalKey ? '更改本局动物' : '选择本局动物',
      status: animalKey ? 'completed' : 'required', blocking: animalKey ? null : '须完成本局选角', command: { type, payload: basis },
      form: { ...noFields, required: ['animalKey'], properties: { animalKey: choose }, description: '多人同时选择时，以提交时的真实优先级决定。' },
      ...(animalKey && { values: { animalKey } }) });
    if (animalKey && offer(type, basis)) rows.push({ ...common, id: `draft:clear:${playerId}`, title: '撤回本局选择', status: 'available',
      blocking: null, form: noFields, command: { type, payload: { ...basis, animalKey: null } } });
    const confirmation = { ...fixed, ready: !ready };
    if (viewer.role === 'player' && canConfirmPick(room, playerId) && offer('confirm_pick_animal', confirmation)) {
      rows.push({ ...common, id: `draft:ready:${playerId}`, title: ready ? '取消准备就绪' : '确认本人准备就绪', status: ready ? 'completed' : 'required',
        blocking: ready ? null : '等待本人准备或裁判明确确认名单', form: noFields, command: { type: 'confirm_pick_animal', payload: confirmation } });
    }
  }
  return rows;
}
