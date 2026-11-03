// Formal beta has independent pages; main-only decimal/disbanded migrations do not exist here.
// Cover settlement adjustments and persisted account-seat recovery with beta's own tests.
// Keep this list explicit and reviewable. Smoke exercises complete files rather
// than filtering individual passing test names out of a failing test file.
export const smokeGroups = {
  '结算与排名': [
    'tests/unit/standings.test.mjs',
    'tests/unit/finish-match.test.mjs',
    'tests/unit/early-settlement.test.mjs',
    'tests/ui/settlement-adjustments-ui.test.mjs',
    'tests/ui/settlement-scoreboard.test.mjs',
  ],
  '选角与禁用': [
    'tests/unit/concurrent-draft.test.mjs',
    'tests/unit/first-round-draw.test.mjs',
    'tests/integration/sequential-draft.test.mjs',
    'tests/unit/pregame-withdrawal.test.mjs',
    'tests/ui/sequential-draft-ui.test.mjs',
  ],
  '技能自动判定': [
    'tests/unit/skills.test.mjs',
    'tests/unit/postgame-preparation.test.mjs',
    'tests/ui/postgame-ui.test.mjs',
    'tests/unit/mouse-condition.test.mjs',
    'tests/unit/deer-condition.test.mjs',
    'tests/unit/skunk-auto-passive.test.mjs',
    'tests/unit/elephant-automatic.test.mjs',
    'tests/integration/elephant-automatic.test.mjs',
    'tests/integration/fox-knowledge.test.mjs',
  ],
  '登录与邀请': [
    'tests/unit/accounts.test.mjs',
    'tests/integration/account-auth.test.mjs',
    'tests/integration/global-invites.test.mjs',
    'tests/integration/invite-revocation.test.mjs',
    'tests/integration/short-room-links.test.mjs',
    'tests/integration/battletag-session.test.mjs',
    // Log feeder replay devices: test-room-only seats behind a separate token.
    'tests/ingest/log-feeder.test.mjs',
  ],
  '持久化与恢复': [
    'tests/integration/sqlite-persistence.test.mjs',
    'tests/unit/account-identities-migration.test.mjs',
    'tests/unit/accepted-birds-migration.test.mjs',
    'tests/integration/account-seat-recovery.test.mjs',
    'tests/integration/seat-inheritance.test.mjs',
    'tests/ingest/leaderboard-current.test.mjs',
    'tests/ui/roster-leaderboard-order.test.mjs',
    // Every player's battles from the client's public combat list (memory bridge).
    'tests/ingest/public-combat-memory.test.mjs',
    'tests/ui/roster-record.test.mjs',
    'tests/formal-hero-selection.test.mjs',
    'tests/ui/hero-selection-preview.test.mjs',
  ],
  '私密信息可见性': [
    'tests/integration/skill-visibility.test.mjs',
    'tests/integration/profile-privacy.test.mjs',
    'tests/unit/god-bureau-privacy.test.mjs',
    'tests/unit/account-privacy.test.mjs',
    'tests/ui/settlement-public-skills.test.mjs',
  ],
  '伴侣更新': [
    'tests/companion-update-auth-chain.test.mjs',
    'tests/companion-update-compression.test.mjs',
    'tests/windows-optional-runtime.test.mjs',
  ],
};

export const smokeFiles = Object.values(smokeGroups).flat();
