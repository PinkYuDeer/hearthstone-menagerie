// Run the complete manifest, starting costly HTTP/crypto fixtures first. FIFO
// left skill visibility until 45s of the 55s budget in Windows run 40098102890.
const estimatedCostMs = new Map([
  ['tests/integration/skill-visibility.test.mjs', 40000],
  ['tests/integration/account-auth.test.mjs', 35000],
  ['tests/unit/accounts.test.mjs', 15000],
  ['tests/integration/short-room-links.test.mjs', 14900],
  ['tests/integration/battletag-session.test.mjs', 13100],
  ['tests/integration/sequential-draft.test.mjs', 6300],
  ['tests/integration/fox-knowledge.test.mjs', 5500],
  ['tests/unit/god-bureau-privacy.test.mjs', 5000],
  ['tests/integration/profile-privacy.test.mjs', 2400],
  ['tests/integration/global-invites.test.mjs', 2100],
  ['tests/integration/invite-revocation.test.mjs', 2000],
  ['tests/integration/sqlite-persistence.test.mjs', 1400],
]);

export const SMOKE_BUDGET_MS = 55000;

export function scheduleSmokeFiles(files) {
  return [...files].sort((left, right) => (estimatedCostMs.get(right) ?? 0) - (estimatedCostMs.get(left) ?? 0));
}

export function smokeFileDeadlineMs(file, platform) {
  // These full HTTP files contain multiple tutorial/privacy flows. Give them
  // room on hosted Windows while retaining the independent 55s suite cutoff.
  return platform === 'win32' && [
    'tests/integration/skill-visibility.test.mjs',
    'tests/integration/account-auth.test.mjs',
  ].includes(file) ? 45000 : 25000;
}
