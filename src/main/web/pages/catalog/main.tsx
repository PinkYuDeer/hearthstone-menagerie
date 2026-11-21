import { render } from 'preact';
import { CatalogApp } from './catalog-app';

const host = document.getElementById('catalog-content');
if (!host) throw new Error('图鉴页缺少挂载位置');
host.replaceChildren();
render(<CatalogApp />, host);
