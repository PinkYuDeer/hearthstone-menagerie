(() => {
  'use strict';
  // The archived MMDD rule identifiers belong to the 2026 release series.
  // Format their labels while retaining the IDs used by statistics and links.
  const format = value => {
    const text = String(value ?? '');
    const match = /^(\d{2})(\d{2})$/.exec(text);
    if (!match) return text;
    const month = Number(match[1]), day = Number(match[2]);
    const date = new Date(Date.UTC(2026, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return text;
    return `v26.${month}.${day}`;
  };
  const formatText = value => String(value ?? '').replace(/\b\d{4}\b/g, (version, offset, text) =>
    text[offset - 1] === '#' ? version : format(version));
  window.ZooRulesVersions = { format, formatText };
})();
