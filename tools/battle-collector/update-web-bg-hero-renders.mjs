import { readFile, writeFile } from 'node:fs/promises';

// Battlegrounds hero-selection renders (arched frame with default armor) from
// Blizzard's public card library. Each image URL is pinned per CardID, using
// the shared catalog's DBF IDs. The page hotlinks the CDN image; skins (no
// render) put their art in the same frame with the base hero's armor/health.
const catalogUrl = new URL('../../dist/data/battlegrounds-card-visuals.json', import.meta.url);
const destination = new URL('../../dist/data/battlegrounds-hero-renders.json', import.meta.url);
const api = 'https://hearthstone.blizzard.com/en-us/api/cards?gameMode=battlegrounds&bgCardType=hero&pageSize=200&page=';
const cdn = /^https:\/\/d15f34w2p8l1cc\.cloudfront\.net\/hearthstone\/[0-9a-f]{64}\.png$/;

const catalog = JSON.parse(await readFile(catalogUrl, 'utf8'));
const byDbf = new Map(Object.entries(catalog.faces).filter(([, face]) => face.type === 'HERO' && Number.isSafeInteger(face.dbfId))
  .map(([cardId, face]) => [face.dbfId, cardId]));
const cards = [];
for (let page = 1, pages = 1; page <= pages && page <= 10; page++) {
  const response = await fetch(api + page, { headers: { 'User-Agent': 'zoo-battlegrounds card-data updater' } });
  if (!response.ok) throw new Error(`Blizzard card library HTTP ${response.status}`);
  const body = await response.json();
  pages = Number.isSafeInteger(body.pageCount) ? body.pageCount : 1;
  cards.push(...(Array.isArray(body.cards) ? body.cards : []));
}
const heroes = {}, missing = [];
for (const card of cards) {
  const cardId = byDbf.get(card.id), image = card.battlegrounds?.image?.zh_CN;
  if (!cardId) { missing.push(card.id); continue; }
  if (typeof image !== 'string' || !cdn.test(image)) continue;
  heroes[cardId] = { image, ...(Number.isSafeInteger(card.armor) && card.armor > 0 ? { armor: card.armor } : {}),
    ...(Number.isSafeInteger(card.health) && card.health > 0 && card.health !== 30 ? { health: card.health } : {}) };
}
// Skins have no library render; the page frames their art itself in the
// selection frame of their tier (rare unless listed; rarity from the
// collector's pinned HSJSON metadata).
const metadata = JSON.parse(await readFile(new URL(`./src/Zoo.Collector.Core/Data/CardMetadata.${catalog.build}.json`, import.meta.url), 'utf8'));
const skinsOf = rarity => metadata.groups.filter(group => group.rarity === rarity)
  .flatMap(group => group.cardIds.filter(cardId => /_SKIN_[A-Za-z0-9]+$/.test(cardId) && catalog.faces[cardId]?.type === 'HERO')).sort();
const skinTiers = { epic: skinsOf('EPIC'), legendary: skinsOf('LEGENDARY') };
const sorted = Object.fromEntries(Object.entries(heroes).sort(([a], [b]) => a.localeCompare(b, 'en')));
await writeFile(destination, `${JSON.stringify({ schemaVersion: 1, source: 'hearthstone.blizzard.com card library (battlegrounds heroes, zh_CN)',
  catalogBuild: catalog.build, generatedAt: new Date().toISOString(), heroes: sorted, skinTiers })}\n`);
console.log(`Pinned ${Object.keys(sorted).length} hero renders, ${skinTiers.epic.length} epic and ${skinTiers.legendary.length} legendary skins; ${missing.length} library heroes are not in catalog build ${catalog.build}.`);
