import { render, type ComponentChildren } from 'preact';
import { CatalogProvider, loadCatalog, type Catalog } from './data/catalog';
import { CreditsProvider, loadCredits, type Records } from './data/credits';
import { CreditFeedbackDialog } from './cards/credit-feedback';
import { ReferencePreview } from './cards/references';

export interface SiteData {
  catalog: Catalog;
  credits: Records;
}

/** Credits only decorate cards; a missing summary leaves every author as “待确认” rather than failing the page. */
export const loadSiteData = async (): Promise<SiteData> => {
  const [catalog, credits] = await Promise.all([loadCatalog(), loadCredits().catch(() => ({}))]);
  return { catalog, credits };
};

export function Site({ data, children }: { data: SiteData; children: ComponentChildren }) {
  return <CatalogProvider value={data.catalog}><CreditsProvider value={data.credits}>{children}</CreditsProvider></CatalogProvider>;
}

/** Replace a static placeholder (loading text, noscript) with a component tree. */
export function mountInto(mount: Element, data: SiteData, content: ComponentChildren) {
  mount.textContent = '';
  render(<Site data={data}>{content}</Site>, mount);
}

/** Every catalog page shares the hover preview for animal names and the credit feedback dialog, outside any section. */
export function mountOverlays(data: SiteData, extra?: ComponentChildren) {
  const host = document.createElement('div');
  host.className = 'site-overlays';
  document.body.append(host);
  render(<Site data={data}><ReferencePreview /><CreditFeedbackDialog />{extra}</Site>, host);
}
