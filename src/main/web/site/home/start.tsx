import type { ComponentChildren } from 'preact';
import { Mechanisms, useMechanismHash } from '../cards/interactions';
import { RoleGrid } from '../cards/role-grid';
import { accountReady, tutorialLabel, type Account } from '../legacy';
import { loadSiteData, mountInto, mountOverlays, type SiteData } from '../shell';
import { startGodLight } from './god-light';
import { GodSkyCard, InteractionList, PhotoCredits, SkyCards, TimingList, TimingPreview } from './guide';
import { startGuideHash } from './guide-hash';
import { startHomepageLoader } from './loader';
import { startScene } from './scene';

function CommonMechanisms() {
  useMechanismHash();
  return <Mechanisms />;
}

function labelTutorials(account: Account | null) {
  for (const label of document.querySelectorAll<HTMLElement>('[data-tutorial-version]')) {
    label.textContent = tutorialLabel(label.dataset.tutorialVersion ?? '', account);
  }
}

/** The static rule text stays in the document; the parts read from the animal catalog are mounted into it. */
export function mountGuide(data: SiteData) {
  const islands: [Element | null, ComponentChildren][] = [
    [document.querySelector('[data-site-island="roles"]'), <RoleGrid roles={data.catalog.roles} />],
    [document.getElementById('timing-list'), <TimingList />],
    [document.getElementById('interaction-common-mechanisms'), <CommonMechanisms />],
    [document.getElementById('animal-interaction-list'), <InteractionList />],
    [document.getElementById('photo-credit-list'), <PhotoCredits />],
    [document.getElementById('sky-collection'), <SkyCards />],
  ];
  for (const [host, content] of islands) if (host) mountInto(host, data, content);
  const scene = document.getElementById('zoo-scene');
  const viewport = scene?.querySelector('.scene-viewport');
  if (scene && viewport) {
    const god = document.createElement('div');
    viewport.append(god);
    mountInto(god, data, <GodSkyCard />);
    startScene(scene);
    startGodLight(scene);
  }
  mountOverlays(data, <TimingPreview />);
  startGuideHash();
}

/** Home page and rule manual: one document layout, the same islands, behind the forest loader. */
export function startGuidePage() {
  labelTutorials(null);
  void accountReady().then(labelTutorials);
  let prepared: Promise<void> | null = null;
  const prepare = () => prepared ??= loadSiteData().then(mountGuide).catch(error => {
    prepared = null;
    throw error;
  });
  startHomepageLoader(prepare);
}
