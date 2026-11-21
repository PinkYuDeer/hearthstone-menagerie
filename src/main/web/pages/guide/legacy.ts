/* Shared scripts these pages still lean on until the remaining pages move to components:
   tutorial-versions.js (also profile and bureau) is bundled; theme-assets.js (also the room page) is loaded by the page shell. */
import '../../js/tutorial-versions.js';
import type { Account } from '../shared/account';

type Mode = 'player' | 'judge';
interface TutorialVersions {
  TUTORIAL_VERSIONS: Record<Mode, number>;
  tutorialVersionLabel(version: number | undefined): string;
}
export interface CloudPictures {
  backdrop: string;
  foreground: string;
}
interface ThemeAssets {
  prepare(options: { retry?: boolean; signal?: AbortSignal }): Promise<unknown>;
  currentTheme(): 'light' | 'dark';
  manifest: Record<'light' | 'dark', CloudPictures>;
}
const shared = globalThis as unknown as { ZooTutorialVersions: TutorialVersions; ZOO_THEME_ASSETS?: ThemeAssets };

export function tutorialLabel(account: Account | null, mode: Mode) {
  const versions = shared.ZooTutorialVersions;
  return versions.tutorialVersionLabel(account?.tutorialVersions?.[mode] || versions.TUTORIAL_VERSIONS[mode]);
}

/** The theme's cloud pictures, prepared by theme-assets.js when it is on the page. */
export const themeAssets = () => shared.ZOO_THEME_ASSETS;
