import { startAnimalPage } from './animal/start';

/** One bundle for the catalog pages; each static document names its page on <body data-site-page>. */
const page = document.body.dataset.sitePage;
const animal = document.getElementById('animal-content');
if (page === 'animal' && animal) void startAnimalPage(animal);
