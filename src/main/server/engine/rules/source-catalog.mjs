/** Source capabilities are supplied by adapters, without site or engine dependencies. */
const catalogs = new WeakSet();
const text = value => typeof value === 'string' && value.trim().length > 0;
const applies = (source, site) => !source.sites || source.sites.includes(site);
const names = (values, label, { optional = false } = {}) => {
  if (optional && values === undefined) return Object.freeze([]);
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

function ingestProvider(source) {
  const produce = source?.produce ?? source?.producer?.produce;
  if (typeof source?.read !== 'function' || typeof produce !== 'function')
    throw new TypeError('Ingest sources require callable producer and reader capabilities');
  const bindings = readers(source);
  const claimKinds = names(source.claimKinds, 'Ingest claimKinds', { optional: true });
  const sections = names(source.sections, 'Ingest sections', { optional: true });
  if (!claimKinds.length && !sections.length) throw new TypeError('Ingest sources must expose a claim or section');
  const producedKinds = source.producer ? names(source.producer.claimKinds, 'Producer claimKinds') : [];
  if (claimKinds.length && (source.producer?.produce !== produce
      || !claimKinds.every(kind => producedKinds.includes(kind))))
    throw new TypeError('Ingest claims must belong to the bound producer capability');
  const reader = source.read({}, { includePrivate: true });
  if (typeof reader?.claims !== 'function' || typeof reader.section !== 'function')
    throw new TypeError('Ingest reader must provide claims and section capabilities');
  for (const section of sections) {
    try {
      if (!Array.isArray(reader.section(section))) throw new TypeError('section must return records');
    } catch (cause) { throw new TypeError(`Ingest reader cannot read section ${section}`, { cause }); }
  }
  return Object.freeze({ read: source.read, produce, ...(source.producer
    ? { producer: Object.freeze({ produce, claimKinds: producedKinds }) } : {}),
    readers: bindings, claimKinds, sections, ...sites(source) });
}

/** Register real readers and input capabilities. Extend these arrays for an L2 source. */
export function createSourceCatalog({ manual = [], ingest = [] } = {}) {
  if (!Array.isArray(manual) || !Array.isArray(ingest)
      || Object.keys(manual).length !== manual.length || Object.keys(ingest).length !== ingest.length)
    throw new TypeError('Source channels must be arrays of capability registrations');
  const catalog = Object.freeze({ manual: Object.freeze(Array.from(manual, manualProvider)),
    ingest: Object.freeze(Array.from(ingest, ingestProvider)) });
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
    const providers = catalog.ingest.filter(source => applies(source, site));
    const bound = providers.filter(source => source.readers.includes(fact.read));
    let complete = true;
    for (const [field, label] of [['claimKinds', 'claim'], ['sections', 'section']])
      for (const name of ingest[field] ?? []) {
        if (!providers.some(source => source[field].includes(name))) {
          errors.push(`Fact ${fact.kind} ingest ${label} ${name} is unavailable at ${site}`); complete = false;
        } else if (!bound.some(source => source[field].includes(name))) {
          errors.push(`Fact ${fact.kind} has no reader for ingest ${label} ${name} at ${site}`); complete = false;
        }
      }
    if (complete) available = true;
  }
  if (!available) errors.push(`Fact ${fact.kind} has no source at ${site}`);
  return errors;
}
