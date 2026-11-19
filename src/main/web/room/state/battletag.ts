/** The site-wide Battle.net ID rule (js/battletag.js): name#digits, at most 24 characters, no control characters. */
export function isBattleTag(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const name = value.trim();
  return [...name].length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name) && /^[^#\s](?:[^#]*[^#\s])?#[0-9]+$/u.test(name);
}

/** A player's public profile page; only a complete Battle.net ID has one. */
export function profileHref(name: string): string | null {
  return isBattleTag(name) ? `/p/${encodeURIComponent(name.trim())}` : null;
}

/** Writes text to the clipboard, falling back to a hidden selection where the async clipboard is unavailable. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const field = document.createElement('textarea');
  const active = document.activeElement as HTMLElement | null;
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;left:-9999px;top:0;';
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('copy unavailable');
  } finally {
    field.remove();
    active?.focus?.({ preventScroll: true });
  }
}
