import { createContext, type ComponentChildren } from 'preact';
import { useContext, useMemo } from 'preact/hooks';
import { catalogEntries, type Catalog, type Entry, type Histories, type Photo } from './catalog';

interface Site {
  catalog: Catalog;
  entries: Entry[];
  photos: ReadonlyMap<number, Photo>;
  histories: Histories | null;
}
const SiteData = createContext<Site | null>(null);

/** One loaded catalog (and, when it arrived, the history archive) for every component on the page. */
export function SiteProvider({ catalog, histories, children }: {
  catalog: Catalog;
  histories: Histories | null;
  children: ComponentChildren;
}) {
  const value = useMemo(() => ({
    catalog, histories, entries: catalogEntries(catalog), photos: new Map(catalog.photos.map(photo => [photo.id, photo])),
  }), [catalog, histories]);
  return <SiteData.Provider value={value}>{children}</SiteData.Provider>;
}

export function useSite(): Site {
  const site = useContext(SiteData);
  if (!site) throw new Error('页面缺少图鉴资料');
  return site;
}

export const findEntry = (entries: Entry[], id: string) => entries.find(entry => String(entry.id) === id);
