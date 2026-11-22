import * as layout from '#server/paths.mjs';

export const PUBLIC_ORIGIN = 'https://test.pinkyudeer.asia';
export const ROOT = layout.repositoryRoot;

export function normalizePublicOrigin(value = PUBLIC_ORIGIN) {
  const url = new URL(value);
  // The distributed client is pinned to the domain already assigned by the host.
  if (url.origin !== PUBLIC_ORIGIN || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw new Error('正式内测公开地址必须为 ' + PUBLIC_ORIGIN);
  return url.origin;
}
