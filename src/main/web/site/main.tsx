import { startAnimalPage } from './animal/start';
import { startCatalogPage } from './catalog/start';
import { startGuidePage } from './home/start';

/** One bundle for the catalog pages; each static document names its page on <body data-site-page>. */
const page = document.body.dataset.sitePage;
const animal = document.getElementById('animal-content');
const catalog = document.getElementById('catalog-content');
if (page === 'animal' && animal) void startAnimalPage(animal);
if (page === 'catalog' && catalog) void startCatalogPage(catalog);
if (page === 'guide') startGuidePage();
