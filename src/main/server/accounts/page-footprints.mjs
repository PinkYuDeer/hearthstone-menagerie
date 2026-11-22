const PAGES = Object.freeze({
  '/':'首页','/catalog':'图鉴','/animal.html':'动物详情','/manual.html':'规则手册',
  '/arena':'对战大厅与房间','/discussions':'动物议事厅','/profile':'个人主页',
  '/matches':'我的比赛','/garden-data':'全园数据详情','/god-bureau':'神明调度局',
  '/refresh-coins':'刷新币','/live-test.html':'测试视角','/live-dev.html':'开发视角',
});
const ALIASES = {'/index.html':'/','/catalog.html':'/catalog','/tournament.html':'/arena','/discussions.html':'/discussions','/profile.html':'/profile','/matches.html':'/matches','/garden-data.html':'/garden-data','/god-bureau.html':'/god-bureau','/refresh-coins.html':'/refresh-coins'};
const TABS = {achievements:'成就',stats:'赛事统计',animals:'使用过的动物',account:'账户',invites:'兑换码', 'garden-analytics':'全园大数据','coin-distribution':'发放刷新币'};
/** Bounded, canonical page keys. Do not retain account names, invite codes,
 * room tokens, searches or arbitrary client paths in the activity ledger. */
export function footprintPage(value) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') || value.startsWith('//') || /[\\\r\n]/.test(value)) return null;
  let url; try { url = new URL(value, 'https://zoo.invalid'); } catch { return null; }
  let path = ALIASES[url.pathname] ?? url.pathname;
  if (path.startsWith('/p/') || path.startsWith('/u/')) path = '/profile';
  if (path === '/' && (url.searchParams.has('r') || url.searchParams.has('room'))) path = '/arena';
  if (!Object.hasOwn(PAGES,path)) return null;
  const tab = url.hash.slice(1);
  if (path === '/profile' && Object.hasOwn(TABS,tab)) return {key:path+'#'+tab,label:'个人主页 · '+TABS[tab]};
  return {key:path,label:PAGES[path]};
}
export const footprintLabel = key => footprintPage(key)?.label ?? '历史页面';
