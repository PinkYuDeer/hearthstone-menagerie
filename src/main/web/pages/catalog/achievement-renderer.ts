/* The achievement cards still come from the shared legacy renderer (also used by the profile and the bureau).
   Importing its scripts here runs them in order; the profile page will move them into components. */
import '../../js/tutorial-versions.js';
import '../../js/achievements.js';
import '../../js/prestige-materials.js';
import '../../js/achievement-renderer.js';
import type { Account } from '../shared/account';

export type Category = 'gameplay' | 'tutorial' | 'identity';
interface Section {
  total: number;
  items: { earned?: boolean }[];
  html: string;
}
export interface Collection {
  total: number;
  collectionTotal: number;
  unlocked: number;
  page: number;
  pageCount: number;
  html: string;
}
export type Stats = object;
interface Page {
  category: Category;
  rarity: string;
  page: number;
  pageSize: number;
}
interface Options {
  mode: 'catalog';
  achievementStats: Stats | null;
}
export interface AchievementRenderer {
  render(account: Account | null, options: Options): Record<Category, Section>;
  renderCollection(account: Account | null, options: Options & Page): Collection;
  rarityTiers: readonly { id: string; label: string }[];
  loadStats(): Promise<Stats | null>;
  mount(): void;
}

export const achievementRenderer = (globalThis as unknown as { ZooAchievementRenderer: AchievementRenderer }).ZooAchievementRenderer;
