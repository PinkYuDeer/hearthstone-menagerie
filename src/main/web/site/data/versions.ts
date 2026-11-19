/** The archived MMDD rule identifiers belong to the 2026 release series; links and statistics keep the raw id. */
export function versionLabel(value: unknown): string {
  const text = String(value ?? '');
  const match = /^(\d{2})(\d{2})$/.exec(text);
  if (!match) return text;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(2026, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return text;
  return `v26.${month}.${day}`;
}

/** Format bare release ids inside prose, but not issue numbers such as #1013. */
export const versionText = (value: unknown) => String(value ?? '').replace(/\b\d{4}\b/g, (version, offset: number, text: string) =>
  text[offset - 1] === '#' ? version : versionLabel(version));
