import { render } from 'preact';
import { openCreditReport } from '../cards/credit-feedback';
import { loadSiteData, mountInto, mountOverlays, type SiteData } from '../shell';
import { AnimalPage, DetailError } from './page';

/** /animal.html?id=<catalog id>; ?feedback=<id> opens one credit report, ?pending=1 is an old link to the catalog. */
export async function startAnimalPage(main: HTMLElement) {
  const params = new URLSearchParams(location.search);
  if (params.get('pending') === '1') {
    location.replace('/catalog#animals');
    return;
  }
  const fail = (title: string, message: string) => {
    main.textContent = '';
    render(<DetailError title={title} message={message} />, main);
    main.setAttribute('aria-busy', 'false');
  };
  let data: SiteData;
  try {
    data = await loadSiteData();
  } catch {
    fail('动物资料加载失败', '请重新载入页面，或返回主页查看当前图鉴。');
    return;
  }
  const raw = params.get('id') ?? '';
  const role = /^\d+$/.test(raw) ? data.catalog.roles.find(item => item.id === Number(raw)) : undefined;
  if (!role) {
    fail('未找到这只动物', '动物编号无效，请从首页图鉴选择动物。');
    return;
  }
  mountInto(main, data, <AnimalPage role={role} />);
  mountOverlays(data);
  main.setAttribute('aria-busy', 'false');
  const report = params.get('feedback');
  if (report) openCreditReport(report);
}
