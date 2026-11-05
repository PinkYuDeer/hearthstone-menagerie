// Website-only fixed card identity data. No per-event rarity fields are needed.
import * as layout from '#server/paths.mjs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { writeCardVisualsData } from "./card-visuals-assets.mjs";

const [input, build] = process.argv.slice(2);
if (!input || !/^\d+$/.test(build ?? '')) throw new Error('Usage: node scripts/companion/update-web-card-visuals.mjs <cards.json> <build>');
const catalog = JSON.parse(await readFile(layout.companionPath(`Zoo.Collector.Core/Data/CardMetadata.${build}.json`), 'utf8'));
const bytes = await readFile(input);
if (createHash('sha256').update(bytes).digest('hex') !== catalog.sourceSha256) throw new Error('Full card source does not match the pinned catalog SHA256');
const cards = JSON.parse(bytes);
const byDbfId = new Map(cards.map(card => [card.dbfId, card]));
// ELITE controls the dragon even on Battlegrounds cards without a rarity, such
// as Titus, Brann and Moira. Never derive identity from names or ID suffixes.
const ids = cards.filter(card => card.type === 'MINION' && card.elite === true).map(card => card.id).sort();
if (ids.length < 100 || new Set(ids).size !== ids.length) throw new Error('Expected a complete, unique legendary minion list');
// Card faces are fixed website assets, never extra text in a game event. Some
// localized DB strings concatenate a quest's uncompleted/completed alternatives;
// show its base description rather than claiming the completed state is live.
function description(value = '') {
  let result = value.replace(/<i>[\s\S]*?<\/i>/g, '').replace(/<[^>]*>/g, '')
    .replace(/\[x\]/g, '').replace(/\\n/g, '\n').replace(/\{[^{}]*\}/g, '').trim();
  for (let index = 1; index < result.length; index++) {
    if (!/^\d/.test(result[index])) continue;
    const prefix = result.slice(0, index), rest = result.slice(index).replace(/^\d+/, '');
    if (rest === prefix) { result = prefix; break; }
  }
  return result;
}
const faces = Object.fromEntries(cards.filter(card => ['MINION', 'SPELL', 'BATTLEGROUND_SPELL', 'BATTLEGROUND_TRINKET', 'BATTLEGROUND_QUEST_REWARD', 'HERO_POWER', 'HERO'].includes(card.type)
  && (card.set === 'BATTLEGROUNDS' || card.techLevel || card.battlegroundsNormalDbfId || card.battlegroundsPremiumDbfId))
  .sort((a, b) => a.id.localeCompare(b.id)).map(card => [card.id, {
    name: card.name, type: card.type, text: description(card.text),
    ...(['HERO', 'HERO_POWER', 'BATTLEGROUND_TRINKET', 'BATTLEGROUND_QUEST_REWARD'].includes(card.type) ? { dbfId: card.dbfId } : {}),
    // HSJSON renders premium identities with _triple, not the normal ID plus
    // _triple (nor the unadorned premium ID). Old TB_BaconUps IDs need the same
    // explicit DBF relationship as modern _G identities; never guess suffixes.
    imageId: card.id + (card.battlegroundsNormalDbfId ? '_triple' : ''),
    ...(byDbfId.has(card.battlegroundsPremiumDbfId)
      ? { premiumImageId: byDbfId.get(card.battlegroundsPremiumDbfId).id + '_triple' } : {}),
  }]));
const outputBytes = await writeCardVisualsData({ build, sourceSha256: catalog.sourceSha256, dragonMinions: ids, faces });
console.log(`Generated ${ids.length} legendary identities and ${Object.keys(faces).length} card faces for website build ${build}; ${outputBytes} JSON bytes, no event fields.`);
