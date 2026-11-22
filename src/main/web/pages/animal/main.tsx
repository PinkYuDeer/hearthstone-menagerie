import { render } from 'preact';
import { AnimalPage } from './detail';

const host = document.getElementById('animal-content');
if (!host) throw new Error('动物详情页缺少挂载位置');
// An unapproved animal has no detail page yet; the catalog lists it.
if (new URLSearchParams(location.search).get('pending') === '1') location.replace('/catalog#animals');
else {
  host.replaceChildren();
  render(<AnimalPage search={location.search} host={host} />, host);
}
