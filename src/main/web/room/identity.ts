/** Use the selected identity for this tab. Never use an account name or role as room authority. */
export function tabRoomToken(): string | null {
  try {
    const stored = sessionStorage.getItem('zoo_tab_identity');
    if (stored !== null) {
      const identity: unknown = JSON.parse(stored);
      return identity !== null && typeof identity === 'object' && 'token' in identity && typeof identity.token === 'string'
        ? identity.token || null : null;
    }
    const cookie = document.cookie.split('; ').find(value => value.startsWith('zoo_discussion_token='));
    return cookie ? decodeURIComponent(cookie.slice('zoo_discussion_token='.length)) || null : null;
  } catch {
    return null;
  }
}
