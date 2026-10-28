import { readFile, writeFile } from 'node:fs/promises';

// Battlegrounds hero-selection renders (arched frame with default armor) from
// Blizzard's public card library. Each image URL is pinned per CardID, using
// the shared catalog's DBF IDs. The page hotlinks the CDN image; a hero without
// a render falls back to the roster's own arched frame.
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
  heroes[cardId] = { image, ...(Number.isSafeInteger(card.armor) && card.armor > 0 ? { armor: card.armor } : {}) };
}
const sorted = Object.fromEntries(Object.entries(heroes).sort(([a], [b]) => a.localeCompare(b, 'en')));
await writeFile(destination, `${JSON.stringify({ schemaVersion: 1, source: 'hearthstone.blizzard.com card library (battlegrounds heroes, zh_CN)',
  catalogBuild: catalog.build, generatedAt: new Date().toISOString(), heroes: sorted })}\n`);
console.log(`Pinned ${Object.keys(sorted).length} hero renders; ${missing.length} library heroes are not in catalog build ${catalog.build}.`);
