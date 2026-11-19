import { render } from 'preact';
import { loadSiteData, mountInto, mountOverlays } from '../shell';
import { CatalogPage } from './page';

/** /catalog: animals and achievements in two tabs. */
export async function startCatalogPage(main: HTMLElement) {
  try {
    const data = await loadSiteData();
    mountInto(main, data, <CatalogPage />);
    mountOverlays(data);
  } catch {
    main.textContent = '';
    render(<p class="catalog-empty" role="status">图鉴暂时无法读取，请重新载入页面，也可以<a href="/manual.html">阅读规则手册</a>。</p>, main);
  } finally {
    main.setAttribute('aria-busy', 'false');
  }
}
