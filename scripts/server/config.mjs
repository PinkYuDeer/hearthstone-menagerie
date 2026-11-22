import * as layout from '#server/paths.mjs';

export const PUBLIC_ORIGIN = 'https://test.pinkyudeer.asia';
/** The main site's public address; the same code serves it after the switchover (plan stage 08). */
export const MAIN_PUBLIC_ORIGIN = 'https://web.pinkyudeer.asia';
export const ROOT = layout.repositoryRoot;

/** The distributed client is pinned to the domain already assigned to each site. */
export function normalizePublicOrigin(value = PUBLIC_ORIGIN, expected = PUBLIC_ORIGIN) {
  const url = new URL(value);
  if (url.origin !== expected || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('公开地址必须为 ' + expected);
  return url.origin;
}
