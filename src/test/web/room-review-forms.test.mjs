import test from 'node:test';
import assert from 'node:assert/strict';
import { lobby, rank, sourceScenario, confirmEntryNotices, confirmOpenNotices } from '#test/server/support/room.mjs';
import { roleId } from '#test/server/support/animals.mjs';
import { openingSnapshot } from '#test/server/support/opening.mjs';
import { applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { openPage, fill } from '#test/web/support/page.mjs';
import { combatCoverageMarkup } from '#web/js/tournament/manual-evidence.js';
import { actions } from '#web/js/tournament/runtime.js';

// Judge review forms fed by companion evidence (key-behaviours “页面” W07, W11). The
// companion part enters through the sealed evidence entry (the stage 08b extraction
// path, support/opening.mjs); everything else is real room commands.

test('W07 early game end: companion game one ended before God binding → judge confirms the candidate → review_early_game_end', async () => {
  const s = lobby({});
  s.act('draw'); s.act('advance'); s.act('choose_god_role', { roleId: roleId('bear') });
  confirmEntryNotices(s); s.act('start_game');
  applyEvidence(s, openingSnapshot(s, { round: 4 }));
  // Everyone but the winner is out in round 6, before the round-8 God binding.
  rank(s, [0, 1, 2, 3, 4, 5, 6, 7], Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(seat => [seat, 6])));
  const p = openPage(s, 'judge');
  const candidate = p.ui.room.current.earlyGameEndConfirmation;
  assert.equal(candidate.gameRound, 6);
  const form = p.mount(actions.earlyGameEndMarkup()).querySelector('.early-game-end-form');
  fill(form, { decision: 'confirm', confirmedComplete: true, note: '第 6 回合已决出冠军' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['review_early_game_end', { decision: 'confirm', gameRound: 6, evidenceDigest: candidate.evidenceDigest,
    confirmedComplete: true, note: '第 6 回合已决出冠军' }]]);
  assert.equal(p.ui.room.current.earlyGameEndConfirmation.confirmed, true);
  for (const who of [0, 'observer']) assert.equal(openPage(s, who).mount(actions.earlyGameEndMarkup()).querySelector('form'), null);
});

test('W11 combat scope: spider kills over the whole game, no trigger → judge confirms the complete range → review_combat_coverage', async () => {
  const s = sourceScenario('spider', 'native');
  s.act('request_skill', { payload: { targetId: s.id(3) } }, s.players[0]);
  confirmOpenNotices(s); s.act('start_game'); rank(s); confirmOpenNotices(s); s.act('finish_game');
  const p = openPage(s, 'judge');
  const [row] = p.ui.room.current.combatCoverageRequirements;
  assert.equal(row.canConfirm, true);
  const form = p.mount(combatCoverageMarkup({ isJudge: true })).querySelector('.combat-manual-scope-form');
  fill(form, { noTrigger: 'true', decision: 'confirm', note: '全局无投毒击杀' });
  await p.submit(form);
  assert.deepEqual(p.calls, [['review_combat_coverage', { requestId: row.requestId, slot: 'kills', digest: row.digest,
    decision: 'confirm', confirmedComplete: true, noTrigger: true, note: '全局无投毒击杀', operationId: form.dataset.operation }]]);
  assert.equal(p.ui.room.current.combatCoverageRequirements[0].confirmed, true);
  assert.equal(combatCoverageMarkup({ isJudge: false }), '');
});
