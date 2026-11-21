/** Source capabilities are supplied by adapters, without site or engine dependencies. */
import { SNAPSHOT_SECTIONS } from '#server/ingest/storage/observations.mjs';

const catalogs = new WeakSet();
const text = value => typeof value === 'string' && value.trim().length > 0;
const applies = (source, site) => !source.sites || source.sites.includes(site);
const names = (values, label) => {
  if (!Array.isArray(values) || Array.from(values).some(value => !text(value)) || Object.keys(values).length !== values.length)
    throw new TypeError(`${label} must be an array of nonempty names`);
  return Object.freeze([...new Set(values)]);
};
const sites = source => {
  if (source.sites === undefined) return {};
  const values = names(source.sites, 'Source sites');
  if (!values.length) throw new TypeError('Source sites must be nonempty');
  return { sites: values };
};
const readers = source => {
  if (!Array.isArray(source.readers) || !source.readers.length
      || Array.from(source.readers).some(read => typeof read !== 'function')
      || Object.keys(source.readers).length !== source.readers.length)
    throw new TypeError('Sources require callable fact reader bindings');
  return Object.freeze([...source.readers]);
};

function manualProvider(source) {
  if (!text(source?.formKey)) throw new TypeError('Manual sources require a formKey');
  const bindings = readers(source);
  const form = source.form;
  if (typeof source.validate !== 'function' && !(text(form?.reportType)
      && Array.isArray(form.fields) && form.fields.length > 0))
    throw new TypeError(`Manual source ${source.formKey} requires a form descriptor or validator`);
  return Object.freeze({ formKey: source.formKey, readers: bindings,
    ...(form ? { form } : {}), ...(source.validate ? { validate: source.validate } : {}), ...sites(source) });
}

/** Register the manual forms and their readers. Automatic input needs no registration: a fact names the sealed
 * snapshot lists it reads, and those lists are fixed by storage. */
export function createSourceCatalog({ manual = [] } = {}) {
  if (!Array.isArray(manual) || Object.keys(manual).length !== manual.length)
    throw new TypeError('Manual sources must be an array of capability registrations');
  const catalog = Object.freeze({ manual: Object.freeze(Array.from(manual, manualProvider)) });
  catalogs.add(catalog);
  return catalog;
}

/** Validate every applicable declaration and require at least one working source. */
export function sourceErrors(catalog, fact, site) {
  if (!catalogs.has(catalog)) return [`Fact ${fact.kind} requires a registered source catalog at ${site}`];
  const errors = [];
  let available = false;
  const manual = fact.sources.manual;
  if (manual && applies(manual, site)) {
    const providers = catalog.manual.filter(source => source.formKey === manual.formKey && applies(source, site));
    if (!providers.length) errors.push(`Fact ${fact.kind} manual form ${manual.formKey} is unavailable at ${site}`);
    else if (!providers.some(source => source.readers.includes(fact.read)))
      errors.push(`Fact ${fact.kind} has no reader for manual form ${manual.formKey} at ${site}`);
    else available = true;
  }
  const ingest = fact.sources.ingest;
  if (ingest && applies(ingest, site)) {
    const unknown = ingest.sections.filter(name => !Object.hasOwn(SNAPSHOT_SECTIONS, name));
    for (const name of unknown) errors.push(`Fact ${fact.kind} reads snapshot list ${name}, which storage does not seal`);
    if (!unknown.length) available = true;
  }
  if (!available) errors.push(`Fact ${fact.kind} has no source at ${site}`);
  return errors;
}
