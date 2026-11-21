/* The published catalog build product (assets/animal-catalog.json) and the animal history archive (data/animal-history.json).
   Pages only read these files; nothing here knows any particular animal. */
export interface PolicyTag {
  policy: string;
  value: string;
  label: string;
  mechanismId: string;
}
export interface Mechanism {
  id: string;
  policy: string;
  value: string;
  label: string;
  text: string;
}
interface Card {
  name: string;
  title: string;
  skill: string;
  effect: string;
  brief: string;
  when: string;
  rules: string;
  note?: string;
  interactions?: string[];
}
export interface Role extends Card {
  id: number;
  key: string;
  emoji?: string;
  status?: string;
  effectGroups?: string[];
  changedVersion?: string;
  interactionTags?: { reflector?: boolean };
  interactionDisplay?: { policies: PolicyTag[]; texts: string[] };
}
export interface God extends Card {
  id: 'god';
}
export type Entry = Role | God;
export interface Photo {
  id: number;
  src: string;
  source: string;
  author: string;
  license: string;
  licenseUrl: string;
  position?: string;
}
export interface Timing {
  title: string;
  ids: number[];
  note?: string;
}
export interface Catalog {
  roles: Role[];
  photos: Photo[];
  globals: {
    ZOO_VERSION: string;
    ZOO_TIMINGS: Timing[];
    ZOO_GOD?: God;
    ZOO_INTERACTION_MECHANISMS?: Mechanism[];
  };
}

export interface Person {
  name?: string;
  names?: string[];
  status?: string;
  sameAsAuthor?: boolean;
  sourceUrl?: string | null;
  label?: string;
  kind?: string;
}
export interface Source {
  label?: string;
  url?: string;
}
export interface Diff {
  label?: string;
  field?: string;
  before?: string;
  after?: string;
}
export interface Revision {
  version?: string;
  date?: string;
  dateKind?: string;
  summary?: string;
  before?: string;
  after?: string;
  sources?: Source[];
  certainty?: string;
  kind?: string;
  pdfArchive?: string;
  revisionId?: string;
  revisionAuthor?: Person;
  diffs?: Diff[];
}
export interface History {
  author?: Person;
  optimizer?: Person;
  history?: Revision[];
}
export type Histories = Readonly<Record<string, History>>;

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const request: Fetch = (input, init) => window.fetch(input, init);

async function readJson(url: string, fetcher: Fetch): Promise<unknown> {
  const response = await fetcher(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('资料读取失败');
  return response.json();
}

export async function loadCatalog(fetcher: Fetch = request): Promise<Catalog> {
  const data = await readJson('/assets/animal-catalog.json', fetcher) as Catalog;
  if (!Array.isArray(data?.roles) || !Array.isArray(data.photos) || !data.globals) throw new Error('图鉴资料不完整');
  return data;
}

export async function loadHistories(fetcher: Fetch = request): Promise<Histories> {
  const records = await readJson('/data/animal-history.json', fetcher) as Record<string, History> | null;
  const valid = (record: History) => record && typeof record === 'object' && Array.isArray(record.history)
    && record.author && record.optimizer;
  if (!records || typeof records !== 'object' || Array.isArray(records) || !Object.values(records).every(valid)) {
    throw new Error('历史资料格式不完整');
  }
  return records;
}

/** Catalog entries a text may mention: every animal and the referee's god seat. */
export function catalogEntries(catalog: Catalog): Entry[] {
  return catalog.globals.ZOO_GOD ? [...catalog.roles, catalog.globals.ZOO_GOD] : [...catalog.roles];
}

export const entryIndex = (entry: Entry) => entry.id === 'god' ? 'GOD' : String(entry.id).padStart(2, '0');
export const animalHref = (id: number) => `/animal.html?id=${id}`;
export const interactionTexts = (entry: Entry) => ('interactionDisplay' in entry ? entry.interactionDisplay?.texts : undefined)
  ?? entry.interactions ?? [];
export const interactionPolicies = (entry: Entry) => 'interactionDisplay' in entry ? entry.interactionDisplay?.policies ?? [] : [];

/** Archived MMDD rule identifiers belong to the 2026 release series; links and statistics keep the raw identifier. */
export function versionLabel(value: unknown) {
  const text = String(value ?? '');
  const match = /^(\d{2})(\d{2})$/.exec(text);
  if (!match) return text;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(2026, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return text;
  return `v26.${month}.${day}`;
}

export const versionText = (value: unknown) => String(value ?? '').replace(/\b\d{4}\b/g, (version, offset: number, text: string) =>
  text[offset - 1] === '#' ? version : versionLabel(version));
