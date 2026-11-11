/** Rules-layer copy of the room fixture sourceScenario() (support/room.mjs): game two,
 * eight players A–H, God bound to seat 0 (A) from round 1. Inputs enter through the
 * kit's validated channels only (request/record/revise/withdraw/command/dice). */
import { scenario } from '#test/server/engine/rules/kit/scenario.mjs';

export const ids = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
/** Physical finishing order by seat used by the room cases: A finishes fourth. */
export const order = Object.freeze([1, 3, 2, 0, 4, 5, 6, 7]);
// The draft deals each animal once and God's animal to nobody else.
function dealt(animals, god) {
  if (new Set(animals).size !== animals.length || animals.includes(god)) throw new TypeError('Each animal is dealt once per game');
  return animals;
}
const fillers = ['deer', 'weasel', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat', 'rabbit', 'viper', 'peacock', 'owl'];

/** `picks`/`god` override the derived fixture (the intercept rooms use their own eight picks). */
export function fixture(key, source = 'native', { picks: given, god: givenGod, ruleSet, commandDefinitions = [] } = {}) {
  const picks = given ? [...given] : Array(8).fill(null);
  const god = givenGod ?? (source === 'god' ? key : key === 'peacock' ? 'owl' : 'peacock');
  if (!given) {
    picks[0] = source === 'copy' ? 'parrot' : source === 'god' ? (key === 'deer' ? 'mouse' : 'deer') : key;
    if (source === 'copy') picks[1] = key;
    if (key === 'parrot') picks[3] = 'mouse';
    if (['turtle', 'bear', 'skunk'].includes(key)) picks[2] = 'weasel';
    for (let index = 0; index < 8; index++) if (!picks[index]) picks[index] = fillers.find(candidate => candidate !== god && !picks.includes(candidate));
  }
  dealt(picks, god);
  const s = scenario({ id: `source-${key}-${source}`, ruleSet, commandDefinitions }).players([...ids]);
  picks.forEach((animal, index) => s.pick(ids[index], animal));
  return s.god(god, { bind: ids[0], fromRound: 1 });
}

/** Isolated native/copy/God source with the same physical roster and finishing
 * inputs as fixture(), without unrelated animal choices or global registration. */
export function sourceScoreFixture(key, source, { ruleSet } = {}) {
  const s = scenario({ id: `source-${key}-${source}`, ruleSet }).players([...ids]);
  if (source === 'native') s.pick('A', key);
  else if (source === 'copy') {
    s.pick('A', 'parrot').pick('B', key);
    s.request('A', { mode: 'copy', targetId: 'B' }, { id: 'grant', stage: 'pre' });
  } else s.god(key, { bind: 'A', fromRound: 1 });
  for (const [index, seat] of order.entries()) {
    s.record('placement.final', { playerId: ids[seat] }, { rank: index + 1 });
    if (index) s.record('eliminationRound', { playerId: ids[seat] }, { gameRound: 20 });
  }
  return s;
}

const combatFillers = ['cat', 'rabbit', 'fox', 'weasel', 'peacock', 'goshawk', 'viper', 'parrot'];
/** Rules-layer copy of publicCombatGame() (support/public-combat-game.mjs): game one,
 * `picks` by seat index plus its fillers, and an undeclared (inert) lion God bound to
 * seat 3 at round 8, i.e. effective from round 9. */
export function combatFixture({ picks = {}, id = 'combat', ruleSet, commandDefinitions = [] } = {}) {
  const used = new Set(Object.values(picks));
  const animals = ids.map((_id, index) => {
    const animal = picks[index] ?? combatFillers.find(key => !used.has(key));
    used.add(animal); return animal;
  });
  dealt(animals, 'lion');
  const s = scenario({ id, matchRound: 1, ruleSet, commandDefinitions }).players([...ids]);
  animals.forEach((animal, index) => s.pick(ids[index], animal));
  return s.god('lion', { bind: ids[3] });
}
