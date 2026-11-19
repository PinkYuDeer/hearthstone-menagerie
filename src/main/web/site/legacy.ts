/** The only place the catalog pages read site-wide classic scripts that other pages still load as globals:
 * navigation.js (account), theme-assets.js (cloud pictures), tutorial-versions.js and the achievement renderer
 * shared with the profile and god-bureau pages. Each is typed here and read once; components import these functions. */

export interface Account {
  name: string;
  tutorialVersions?: Record<string, number>;
}
export interface AchievementSection {
  total: number;
  items: { earned?: boolean }[];
  html: string;
}
export interface AchievementCollection {
  page: number;
  pageCount: number;
  collectionTotal: number;
  total: number;
  unlocked: number;
  html: string;
}
export type AchievementCategory = 'gameplay' | 'tutorial' | 'identity';
interface CollectionOptions {
  mode: 'catalog';
  category?: AchievementCategory;
  rarity?: string;
  page?: number;
  pageSize?: number;
  achievementStats: unknown;
}
export interface AchievementRenderer {
  render(account: Account | null, options: CollectionOptions): Record<AchievementCategory, AchievementSection>;
  renderCollection(account: Account | null, options: CollectionOptions): AchievementCollection;
  loadStats(): Promise<unknown>;
  rarityTiers: { id: string; label: string }[];
  mount(): void;
}
export interface ThemeAssets {
  prepare(options: { retry: boolean; signal: AbortSignal }): Promise<void>;
}
interface TutorialVersions {
  TUTORIAL_VERSIONS: Record<string, number>;
  tutorialVersionLabel(version: number | undefined): string;
}
interface Shared {
  ZooAccountReady?: Promise<Account | null>;
  ZooAchievementRenderer?: AchievementRenderer;
  ZooTutorialVersions?: TutorialVersions;
  ZOO_THEME_ASSETS?: ThemeAssets;
}

const shared = globalThis as unknown as Shared;

/** Signed-in account from the navigation request; null when signed out or accounts are off. */
export const accountReady = (): Promise<Account | null> => Promise.resolve(shared.ZooAccountReady ?? null).catch(() => null);
export const achievementRenderer = () => shared.ZooAchievementRenderer ?? null;
export const themeAssets = () => shared.ZOO_THEME_ASSETS ?? null;

/** “V1”-style label: the account's own tutorial version, else the current one. */
export function tutorialLabel(mode: string, account: Account | null): string {
  const versions = shared.ZooTutorialVersions;
  return versions?.tutorialVersionLabel(account?.tutorialVersions?.[mode] || versions.TUTORIAL_VERSIONS[mode]) || '';
}
