/** Rank commands record the real finish order. They never turn an animal's projected score rank into an observation. */
import { placementRefusal, rankAvailable, eliminationRefusal, eliminated, bindingRefusal } from '#server/engine/room/commands/playing.mjs';

/** @import {PageRegistration,PageForm} from './public-page.js' */
const empty = { type: /** @type {const} */ ('object'), properties: {} };
const round = { type: /** @type {const} */ ('integer'), title: '实际淘汰回合', minimum: 1, maximum: 100 };
/** @param {Record<string,PageForm>} properties @returns {PageForm} */
const form = properties => ({ type: 'object', properties, required: Object.keys(properties) });
const known = (readings, id) => readings?.find(row => row.playerId === id && row.outcome.state === 'known')?.outcome.value;

/** @returns {PageRegistration[]} */
export function placementRegistrations(room, viewer, offer) {
  /** @type {PageRegistration[]} */
  const output = [];
  const { players } = room.roster;
  const now = room.current.ruleProjection;
  if (!now || !['playing', 'postgame', 'settlement'].includes(room.meta.phase)) return output;
  const registrar = !placementRefusal(room, viewer);
  /** @param {string[]} ids @returns {PageForm} */
  const playerChoices = (ids, nullable = false) => ({ type: nullable ? ['string', 'null'] : 'string', title: '选手',
    enum: nullable ? [...ids, null] : ids, choicesFrom: 'participants' });
  if (registrar && offer('rank')) for (let rank = 1; rank <= players.length; rank++) {
    const ids = players.map(person => person.id).filter(id => rankAvailable(room, rank, id));
    const observed = now.physicalPlacements.filter(row => row.outcome.state === 'known' && row.outcome.value === rank);
    const playerId = observed.length === 1 ? observed[0].playerId : null;
    // A known placement can also come from the companion or the sole remaining survivor.
    const missing = playerId === null && !room.current.rankings?.[rank - 1];
    output.push({ id: `rank:${rank}`, kind: 'fact-record', title: `实际第 ${rank} 名`,
      status: playerId ? 'completed' : missing ? 'required' : 'available', form: form({ playerId: playerChoices(ids, true) }),
      command: { type: 'rank', payload: { rank } }, values: { playerId }, subject: { ...(playerId && { playerId }) },
      blocking: missing ? '请补全实际名次' : null });
  }
  const out = eliminated(room);
  for (const { id: playerId, name } of players) {
    const payload = { playerId }, subject = { playerId };
    if (registrar && offer('record_elimination', payload) && !eliminationRefusal(room, playerId)) {
      output.push({ id: `out:${playerId}`, kind: 'fact-record', title: `登记${name}出局`, status: 'available',
        form: empty, command: { type: 'record_elimination', payload }, subject, blocking: null });
    }
    if (registrar && out.includes(playerId)) {
      if (offer('undo_elimination', payload)) output.push({ id: `undo-out:${playerId}`, kind: 'fact-record',
        title: `撤回${name}的出局登记`, status: 'available', form: empty,
        confirmation: `撤回${name}的出局登记及相应淘汰时点？`, command: { type: 'undo_elimination', payload }, subject, blocking: null });
      if (out.length > 1 && offer('move_elimination', payload)) output.push({ id: `move-out:${playerId}`, kind: 'fact-record',
        title: `调整${name}的出局顺序`, status: 'available', form: form({ rank: { type: 'integer', title: '调整至名次',
          minimum: 9 - out.length, maximum: 8 } }), command: { type: 'move_elimination', payload }, subject, blocking: null });
    }
    if (!offer('set_elimination_round', payload)) continue;
    const time = known(now.physicalEliminations, playerId);
    const needed = room.current.timingMissingPlayerIds?.includes(playerId);
    if (time == null && !needed && !(known(now.physicalPlacements, playerId) > 1)) continue;
    output.push({ id: `death-round:${playerId}`, kind: 'fact-record', title: `${name}的实际淘汰回合`,
      status: time != null ? 'completed' : needed ? 'required' : 'available', command: { type: 'set_elimination_round', payload },
      form: form({ gameRound: { ...round, type: ['integer', 'null'], description: '清空可撤回错误的时点。' } }),
      ...(time != null && { values: { gameRound: time } }), subject, blocking: needed ? '推进前须核对该选手的淘汰时点' : null });
  }
  if (room.current.records.draft.godAnimalKey && offer('bind_god') && !bindingRefusal(room)) {
    const blocking = now.lifecycle?.preparationInputs.bindingNotRequired ? null : '完赛前须确认第 8 回合的共生对象';
    output.push({ id: 'binding', kind: 'fact-record', title: '补录第 8 回合的共生对象', status: blocking ? 'required' : 'available',
      form: form({ playerId: { ...playerChoices(players.map(row => row.id)), title: '第 8 回合开始时排名最后的选手' } }),
      command: { type: 'bind_god', payload: { gameRound: 8 } }, subject: { gameRound: 8 }, blocking });
  }
  return output;
}
