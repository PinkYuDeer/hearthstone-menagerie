import { createHash, createPublicKey, verify } from 'node:crypto';
import { lstat, open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export const CARD_DATA_LIMITS = Object.freeze({ envelopeBytes: 4 * 1048576, payloadBytes: 3 * 1048576,
  catalogBytes: 2 * 1048576, cards: 100000, definitions: 10000 });
const bad = (message: string): never => { throw Object.assign(new Error('Invalid card data: ' + message), { statusCode: 503, code: 'card_data_invalid' }); };
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const hex = /^[a-f0-9]{64}$/;
export const validCardDataBuild = (value: any) => typeof value === 'string' && /^[1-9][0-9]{0,11}$/.test(value);
function base64(value: any, limit: number): Buffer {
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) bad('base64');
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== value) bad('base64');
  return bytes;
}
function json(bytes: Buffer) { try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { bad('JSON'); } }
export function cardDataPublicKey(value: any) {
  if (value?.type === 'public' && value.asymmetricKeyType === 'rsa' && value.asymmetricKeyDetails?.modulusLength >= 2048) return value;
  const n = base64(value?.modulus, 1024), e = base64(value?.exponent, 8);
  if (n.length < 256) bad('RSA key');
  return createPublicKey({ key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') }, format: 'jwk' });
}
const boundedString = (value: any, maximum = 128) => typeof value === 'string' && value.length > 0 && value.length <= maximum && !/[\x00-\x1f]/.test(value);
const definitionText = (value: any, maximum: number) => value === null || typeof value === 'string' && value.length <= maximum && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value);
function strings(value: any, maximum = 32) {
  if (!Array.isArray(value) || value.length > maximum || value.some(v => !boundedString(v)) || new Set(value).size !== value.length) bad('string list');
}
export function validateCardDataCatalogs(metadata: any, definitions: any, build: string) {
  const url = `https://api.hearthstonejson.com/v1/${build}/zhCN/cards.json`;
  for (const catalog of [metadata, definitions])
    if (catalog?.build !== build || catalog.locale !== 'zhCN' || catalog.sourceUrl !== url || !hex.test(catalog.sourceSha256)
      || !Number.isInteger(catalog.sourceCardCount) || catalog.sourceCardCount < 1 || catalog.sourceCardCount > CARD_DATA_LIMITS.cards) bad('catalog identity');
  if (metadata.schemaVersion !== 2 || metadata.sourceSha256 !== definitions.sourceSha256
    || metadata.sourceCardCount !== definitions.sourceCardCount || !Array.isArray(metadata.groups)
    || !metadata.groups.length || metadata.groups.length > CARD_DATA_LIMITS.cards) bad('catalog pair');
  const cards = new Map<string, any>();
  for (const group of metadata.groups) {
    if (!group || group.race !== null && !boundedString(group.race) || group.tavernTier !== null && (!Number.isInteger(group.tavernTier) || group.tavernTier < 1 || group.tavernTier > 100)
      || group.rarity !== null && !['COMMON', 'FREE', 'RARE', 'EPIC', 'LEGENDARY'].includes(group.rarity)) bad('metadata profile');
    strings(group.races);
    if (group.race !== null && !group.races.includes(group.race) || !Array.isArray(group.cardIds) || !group.cardIds.length) bad('metadata cards');
    for (const id of group.cardIds) {
      if (!boundedString(id) || cards.has(id) || cards.size >= CARD_DATA_LIMITS.cards) bad('card ID');
      cards.set(id, group);
    }
  }
  if (cards.size !== metadata.sourceCardCount || !definitions.definitions || typeof definitions.definitions !== 'object'
    || Array.isArray(definitions.definitions) || Object.keys(definitions.definitions).length > CARD_DATA_LIMITS.definitions) bad('catalog count');
  for (const [id, definition] of Object.entries(definitions.definitions) as [string, any][]) {
    if (!cards.has(id) || !definition || typeof definition.isDarkGift !== 'boolean'
      || !definitionText(definition.name, 2048) || !definitionText(definition.text, 32768)) bad('definition');
    strings(definition.mechanics, 128); strings(definition.referencedTags, 128);
  }
  return { metadata, definitions, cards };
}
export function verifyCardDataEnvelope(envelope: any, publicKey: any, expectedBuild?: string) {
  if (!envelope || envelope.schemaVersion !== 1 || Buffer.byteLength(JSON.stringify(envelope)) > CARD_DATA_LIMITS.envelopeBytes) bad('envelope');
  const payloadBytes = base64(envelope.payload, CARD_DATA_LIMITS.payloadBytes), signature = base64(envelope.signature, 1024);
  const key = cardDataPublicKey(publicKey);
  if (signature.length !== key.asymmetricKeyDetails.modulusLength / 8 || !verify('RSA-SHA256', payloadBytes, key, signature)) bad('signature');
  const payload = json(payloadBytes);
  if (payload?.schemaVersion !== 1 || payload.product !== 'Zoo Card Data' || !validCardDataBuild(payload.build)
    || expectedBuild !== undefined && payload.build !== expectedBuild || !Number.isInteger(payload.revision)
    || payload.revision < 1 || payload.revision > 2147483647 || typeof payload.issuedAt !== 'string'
    || !Number.isFinite(Date.parse(payload.issuedAt))) bad('payload identity');
  function catalog(value: any) {
    const bytes = base64(value?.data, CARD_DATA_LIMITS.catalogBytes);
    if (!Number.isInteger(value.bytes) || bytes.length !== value.bytes || !hex.test(value.sha256) || digest(bytes) !== value.sha256) bad('catalog hash');
    return json(bytes);
  }
  return { payload, ...validateCardDataCatalogs(catalog(payload.metadata), catalog(payload.definitions), payload.build), payloadSha256: digest(payloadBytes) };
}
async function noLinks(path: string) {
  let current = resolve(path);
  while (true) {
    if ((await lstat(current)).isSymbolicLink()) bad('linked path');
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
async function regularBytes(path: string, maximum: number) {
  await noLinks(path);
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > maximum) bad('file size or type');
    const bytes = await file.readFile();
    if (bytes.length > maximum) bad('file grew');
    return bytes;
  } finally { await file.close(); }
}
/** Only signed public packages are read. Runtime never loads a signing key. */
export function createCardDataService(options: any = {}) {
  const directory = options.cardDataDirectory ?? process.env.ZOO_CARD_DATA_DIRECTORY;
  const trustFile = options.cardDataTrustFile ?? process.env.ZOO_CARD_DATA_TRUST_FILE;
  const revisions = new Map<string, { revision: number, hash: string }>();
  return { async get(build: string) {
    if (!validCardDataBuild(build)) return null;
    if (!directory || !options.cardDataPublicKey && !trustFile) return null;
    try {
      const trust = options.cardDataPublicKey ?? json(await regularBytes(resolve(trustFile), 65536)).updatePublicKey;
      const bytes = await regularBytes(join(resolve(directory), build + '.json'), CARD_DATA_LIMITS.envelopeBytes);
      const checked = verifyCardDataEnvelope(json(bytes), trust, build), previous = revisions.get(build);
      if (previous && (checked.payload.revision < previous.revision || checked.payload.revision === previous.revision && checked.payloadSha256 !== previous.hash)) bad('revision rollback or collision');
      revisions.set(build, { revision: checked.payload.revision, hash: checked.payloadSha256 });
      if (revisions.size > 128) revisions.delete(revisions.keys().next().value!);
      return { bytes, etag: '"' + digest(bytes) + '"', ...checked };
    } catch (error: any) { if (error.code === 'ENOENT') return null; throw error; }
  } };
}

/** Optional server-side enrichment; callers must supply a verified exact-build package. */
export function enrichCardMetadata(checked: ReturnType<typeof verifyCardDataEnvelope> | null, build: string | null,
  cardId: string, tags: Record<string, string> = {}) {
  const profile = checked && checked.payload.build === build ? checked.cards.get(cardId) : undefined;
  const hasRace = Object.hasOwn(tags, 'CARDRACE'), hasTier = Object.hasOwn(tags, 'TECH_LEVEL');
  const numeric = (key: string) => /^-?\d+$/.test(tags[key] ?? '') && Number.isSafeInteger(Number(tags[key])) ? Number(tags[key]) : null;
  const race = hasRace ? tags.CARDRACE : profile?.race ?? null;
  const races = hasRace ? ['BLANK', 'INVALID'].includes(race) ? [] : profile && race === profile.race ? profile.races : race ? [race] : null : profile?.races ?? null;
  const raceSource = hasRace ? profile && race === profile.race ? 'log_primary_tag_with_catalog_races' : 'log_primary_tag' : profile ? 'catalog' : null;
  const tavernTier = hasTier ? numeric('TECH_LEVEL') : profile?.tavernTier ?? null;
  const tavernTierSource = hasTier ? 'log_tag' : tavernTier !== null ? 'catalog' : null;
  const evidence = ['CARDRACE', 'TECH_LEVEL', 'COST', 'INTERACTABLE_OBJECT_COST', 'BACON_SELL_VALUE'].filter(key => Object.hasOwn(tags, key));
  if (raceSource === 'catalog' || raceSource === 'log_primary_tag_with_catalog_races') evidence.push('catalog:races');
  if (tavernTierSource === 'catalog') evidence.push('catalog:TECH_LEVEL');
  evidence.push('catalog:' + (profile ? 'build_match' : 'card_unknown'));
  return { race, races, tavernTier, cost: numeric('COST'), buyCost: numeric('INTERACTABLE_OBJECT_COST'), sellValue: numeric('BACON_SELL_VALUE'),
    evidence, raceSource, tavernTierSource, gameBuild: build, catalogVersionStatus: profile ? 'build_match' : 'card_unknown',
    catalogBuild: profile ? build : null, catalogSourceSha256: profile ? checked!.metadata.sourceSha256 : null };
}
