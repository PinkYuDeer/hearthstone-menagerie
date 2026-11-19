import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

export interface Person {
  name?: string;
  names?: string[];
  status?: string;
  sameAsAuthor?: boolean;
  sourceUrl?: string | null;
  label?: string;
  kind?: string;
}
export interface Diff {
  field?: string;
  label?: string;
  before?: string;
  after?: string;
}
export interface HistoryEvent {
  revisionId?: string;
  version?: string;
  date?: string;
  dateKind?: string;
  kind?: string;
  summary?: string;
  certainty?: string;
  pdfArchive?: string;
  before?: string;
  after?: string;
  diffs?: Diff[];
  sources?: { label?: string; url?: string }[];
  revisionAuthor?: Person;
}
export interface AnimalRecord {
  author?: Person;
  optimizer?: Person;
  history?: HistoryEvent[];
}
export type Records = Record<string, AnimalRecord>;

const json = async (url: string) => {
  const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('资料读取失败');
  return response.json() as Promise<unknown>;
};
const isRecords = (value: unknown): value is Records => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length > 0;

let credits: Promise<Records> | null = null;
let history: Promise<Records> | null = null;

/** Author and optimizer per animal: the small summary every card shows. */
export function loadCredits(): Promise<Records> {
  credits ??= json('/data/animal-credits.json').then(value => {
    if (!isRecords(value)) throw new Error('署名资料格式不完整');
    return value;
  }).catch(error => {
    credits = null;
    throw error;
  });
  return credits;
}

/** Full provenance, read only by the detail page. */
export function loadHistory(): Promise<Records> {
  history ??= json('/data/animal-history.json').then(value => {
    if (!isRecords(value) || Object.values(value).some(record => !record || typeof record !== 'object'
      || !Array.isArray(record.history) || !record.author || !record.optimizer)) throw new Error('历史资料格式不完整');
    return value;
  }).catch(error => {
    history = null;
    throw error;
  });
  return history;
}

export const confirmedName = (person: Person | undefined) => person?.status === 'confirmed' && !!person.name && person.name !== '待确认';

export function people(person: Person | undefined): string[] {
  const source = Array.isArray(person?.names) ? person.names : String(person?.name || '待确认').split('、');
  const names = [...new Set(source.map(name => String(name).trim()).filter(Boolean))];
  return names.length ? names : ['待确认'];
}

/** The optimizer line appears only for a confirmed, different person. */
export function showOptimizer(record: AnimalRecord | undefined): boolean {
  const person = record?.optimizer;
  return !person?.sameAsAuthor && confirmedName(person)
    && person!.name!.trim().normalize('NFC') !== String(record?.author?.name || '').trim().normalize('NFC');
}

const CreditsContext = createContext<Records>({});
export const CreditsProvider = CreditsContext.Provider;
export const useCredits = () => useContext(CreditsContext);
