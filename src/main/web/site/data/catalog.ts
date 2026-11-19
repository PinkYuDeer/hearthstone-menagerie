import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

export interface PolicyLink {
  policy: string;
  value: string;
  label: string;
  mechanismId: string;
}
export interface InteractionDisplay {
  policies: PolicyLink[];
  texts: string[];
}
interface Identity {
  name: string;
  title: string;
  skill: string;
  effect: string;
  brief: string;
  when: string;
  rules: string;
  note?: string;
  interactions: string[];
  interactionDisplay?: InteractionDisplay;
}
/** One animal as published by the rules catalog; the numeric id is the encyclopedia identity. */
export interface Role extends Identity {
  id: number;
  key: string;
  emoji?: string;
  status?: string;
  interactionTags?: { reflector?: boolean };
}
/** The judge's borrowed-ability seat shares the card layout but has no animal file. */
export interface GodRole extends Identity {
  id: 'god';
}
export type AnyRole = Role | GodRole;
export interface Photo {
  id: number;
  src: string;
  source: string;
  author: string;
  license: string;
  licenseUrl: string;
  position: string;
  detailPosition?: string;
}
export interface Timing {
  title: string;
  ids: number[];
  note?: string;
}
export interface Mechanism {
  id: string;
  policy: string;
  value: string;
  label: string;
  text: string;
}
export interface Catalog {
  roles: Role[];
  photos: Photo[];
  globals: {
    ZOO_VERSION: string;
    ZOO_TIMINGS: Timing[];
    ZOO_GOD: GodRole;
    ZOO_INTERACTION_MECHANISMS: Mechanism[];
  };
}

let pending: Promise<Catalog> | null = null;

/** The same generated catalog file the room page reads; one request per page. */
export function loadCatalog(): Promise<Catalog> {
  pending ??= fetch('/assets/animal-catalog.json', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then(async response => {
      if (!response.ok) throw new Error('图鉴暂未加载');
      const data = await response.json() as Catalog;
      if (!Array.isArray(data?.roles) || !data.roles.length || !Array.isArray(data.photos) || !data.globals) {
        throw new Error('图鉴资料不完整');
      }
      return data;
    })
    .catch(error => {
      pending = null;
      throw error;
    });
  return pending;
}

const CatalogContext = createContext<Catalog | null>(null);
export const CatalogProvider = CatalogContext.Provider;

export function useCatalog(): Catalog {
  const catalog = useContext(CatalogContext);
  if (!catalog) throw new Error('页面缺少图鉴资料');
  return catalog;
}

/** Animals plus the god seat, which rule text may name like any animal. */
export function referenceRoles(catalog: Catalog): AnyRole[] {
  const roles: AnyRole[] = [...catalog.roles, catalog.globals.ZOO_GOD];
  return roles.filter(role => role.name && (typeof role.id === 'number' ? Number.isSafeInteger(role.id) && role.id > 0 : true));
}

export const roleIndex = (role: AnyRole) => role.id === 'god' ? 'GOD' : String(role.id).padStart(2, '0');
export const animalUrl = (role: AnyRole) => role.id === 'god' ? '/manual.html#god-role' : `/animal.html?id=${role.id}`;
