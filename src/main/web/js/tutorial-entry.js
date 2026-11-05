(() => {
  'use strict';
  const update = account => {
    for (const label of document.querySelectorAll('[data-tutorial-version]')) {
      const mode = label.dataset.tutorialVersion;
      const version = account?.tutorialVersions?.[mode] || globalThis.ZooTutorialVersions?.TUTORIAL_VERSIONS?.[mode];
      label.textContent = globalThis.ZooTutorialVersions?.tutorialVersionLabel(version) || '';
    }
  };
  update(globalThis.ZooAccount?.account);
  if (globalThis.ZooAccountReady) Promise.resolve(globalThis.ZooAccountReady).then(update).catch(() => {});
})();
