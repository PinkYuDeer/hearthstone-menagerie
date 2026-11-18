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

export interface ArenaIdentity {
  token: string;
  name: string;
  role: 'player' | 'judge';
  requiresBattleTag: boolean;
}

/** Persist the session returned by the server, never a requested name or an unconfirmed role. */
export function saveTabIdentity({ name, role, token }: ArenaIdentity) {
  const tab = JSON.stringify({ name, role, token });
  try {
    sessionStorage.setItem('zoo_tab_identity', tab);
  } catch {
    // The site's standard same-origin identity cookie is also read by tabRoomToken().
  }
  const flags = `; Path=/; SameSite=Lax; Max-Age=31536000${location.protocol === 'https:' ? '; Secure' : ''}`;
  for (const [key, value] of Object.entries({ zoo_display_name: name, zoo_display_role: role, zoo_discussion_token: token })) {
    document.cookie = `${key}=${encodeURIComponent(value)}${flags}`;
  }
  if (tabRoomToken() !== token) throw new Error('浏览器未能保存赛事身份，请允许本站使用会话存储后重试。');
}

export function forgetInvalidTabToken(token: string) {
  // Mask an expired fallback cookie in this tab, without erasing a newer identity in a different tab.
  if (tabRoomToken() !== token) return;
  try {
    sessionStorage.setItem('zoo_tab_identity', '{}');
  } catch {
    // Storage may be unavailable in a private browsing context.
  }
}
