import type { Fetch } from './catalog';

/** The signed-in account as the server describes it; pages only pass it on (achievements, tutorial versions). */
export interface Account {
  name: string;
  tutorialVersions?: Partial<Record<'player' | 'judge', number>>;
}

export async function loadAccount(fetcher: Fetch): Promise<Account | null> {
  try {
    const response = await fetcher('/api/auth/me', { credentials: 'same-origin' });
    const data = await response.json() as { account?: Account | null; enabled?: boolean };
    return data.enabled && data.account ? data.account : null;
  } catch {
    return null;
  }
}
