// One metadata source serves classic browser scripts and the server.
import '../dist/js/tutorial-versions.js';

export const { TUTORIAL_VERSIONS, TUTORIAL_CERTIFICATE_VERSION_WINDOW,
  normalizeTutorialVersions, tutorialVersionLabel, tutorialCertificateStatus } = globalThis.ZooTutorialVersions;
