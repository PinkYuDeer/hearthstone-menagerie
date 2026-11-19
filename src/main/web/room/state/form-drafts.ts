import { FilesToUpload, type Draft } from '../components/form-values';

/**
 * Unsent form drafts survive a page reload within this tab, as the old page kept them across its re-renders. A draft is keyed by
 * the page path and the registration's basis (id, command, subject, form, published values), so a changed basis never reuses it.
 * Chosen files cannot be stored and are dropped.
 */
const STORE = 'zoo_room_form_drafts';
const LIMIT = 40;
type Saved = Record<string, { at: number; draft: Draft }>;

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function read(): Saved {
  try {
    const value: unknown = JSON.parse(storage()?.getItem(STORE) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Saved : {};
  } catch {
    return {};
  }
}

function write(saved: Saved) {
  try {
    storage()?.setItem(STORE, JSON.stringify(saved));
  } catch {
    // A full or blocked storage only loses the reload copy; the draft on screen stays.
  }
}

function storable(value: Draft): Draft {
  if (value instanceof FilesToUpload) return undefined;
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, storable(child)]));
  return value;
}

export function draftKey(basis: string): string {
  return `${globalThis.location?.pathname ?? ''}|${basis}`;
}

export function loadDraft(key: string): Draft | undefined {
  return read()[key]?.draft;
}

export function saveDraft(key: string, draft: Draft) {
  const saved = read();
  saved[key] = { at: Date.now(), draft: storable(draft) };
  const kept = Object.entries(saved).sort((a, b) => b[1].at - a[1].at).slice(0, LIMIT);
  write(Object.fromEntries(kept));
}

export function clearDraft(key: string) {
  const saved = read();
  if (!Object.hasOwn(saved, key)) return;
  delete saved[key];
  write(saved);
}

/** Once the server stops offering a registration's command, every draft of that registration on this page is withdrawn. */
export function forgetRegistration(id: string) {
  const prefix = draftKey(JSON.stringify([id]).slice(0, -1));
  const saved = read();
  const kept = Object.entries(saved).filter(([key]) => !key.startsWith(`${prefix},`));
  if (kept.length !== Object.keys(saved).length) write(Object.fromEntries(kept));
}
