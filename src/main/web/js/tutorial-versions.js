(function (root) {
  'use strict';

  // Advance each tutorial independently when its required lessons change.
  const TUTORIAL_VERSIONS = Object.freeze({ player: 1, judge: 1 });
  const TUTORIAL_CERTIFICATE_VERSION_WINDOW = 3;

  function normalizeTutorialVersions(source = TUTORIAL_VERSIONS) {
    const versions = { ...TUTORIAL_VERSIONS, ...source };
    for (const mode of ['player', 'judge']) {
      if (!Number.isSafeInteger(versions[mode]) || versions[mode] < 1) {
        throw new TypeError('教程版本须为正整数');
      }
    }
    return Object.freeze({ player: versions.player, judge: versions.judge });
  }

  function tutorialVersionLabel(version) {
    return Number.isSafeInteger(version) && version > 0 ? `V${version}` : '';
  }

  function tutorialCertificateStatus({ currentVersion, completedVersion = null, completedAt = null, certified = false }) {
    if (!Number.isSafeInteger(currentVersion) || currentVersion < 1) throw new TypeError('教程版本须为正整数');
    const completed = Number.isSafeInteger(completedVersion) && completedVersion > 0 ? completedVersion : null;
    const versionGap = completed === null ? null : Math.max(0, currentVersion - completed);
    const expired = Boolean(certified && (versionGap === null || versionGap >= TUTORIAL_CERTIFICATE_VERSION_WINDOW));
    return {
      certified: Boolean(certified), currentVersion, completedVersion: completed, completedAt,
      versionGap, expiresAfterVersions: TUTORIAL_CERTIFICATE_VERSION_WINDOW,
      expiresAtVersion: completed === null ? null : completed + TUTORIAL_CERTIFICATE_VERSION_WINDOW,
      expired, valid: Boolean(certified && !expired),
    };
  }

  root.ZooTutorialVersions = Object.freeze({ TUTORIAL_VERSIONS, TUTORIAL_CERTIFICATE_VERSION_WINDOW,
    normalizeTutorialVersions, tutorialVersionLabel, tutorialCertificateStatus });
})(globalThis);
