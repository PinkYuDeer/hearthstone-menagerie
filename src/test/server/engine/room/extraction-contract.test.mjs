import { automaticFactPool } from '#server/engine/rules/automatic-observations.mjs';
import { selectedCompanionSnapshot } from '#server/ingest/integration/ingest-companion-projection.mjs';
import { currentSourceClock } from '#server/engine/rules/facts/game-clock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { FIXTURE_FILE, REGENERATE, fixtureText, generateExtractionRooms } from '#test/server/support/fixtures/extraction-rooms.mjs';
import { extractionScenario } from '#test/server/support/extraction.mjs';
import { opponentFactSnapshot, applyEvidence } from '#test/server/support/opponent-facts.mjs';
import { signedFactCatalog, boardUnit, combatBoardCapture, combatBoardSnapshot } from '#test/server/support/combat-board-facts.mjs';
import { outcome, terminal, capture as placementCapture } from '#test/server/support/ingest-cases/ingest-placement.mjs';
import { capture as damageCapture } from '#test/server/support/ingest-cases/ingest-damage.mjs';

test('抽取夹具契约：提交的房间上下文与真实命令重新生成的存储房间逐字相同', () => {
  const regenerated = fixtureText(generateExtractionRooms().rooms);
  assert.ok(regenerated === readFileSync(FIXTURE_FILE, 'utf8'),
    `src/test/server/support/fixtures/extraction-rooms.json is stale; regenerate it with: ${REGENERATE}`);
});

// A final coin-cap observation of seat 1 by its own companion, in the same capture as the other uploads.
const coinCapSnapshot = s => opponentFactSnapshot(s, { captures: [{ events: [{ section: 'coinCaps', seq: 6, round: 8, phase: 'complete',
  visibility: 'owner_private', value: { kind: 'coin_cap_snapshot', playerId: 1, coinCap: 25, coinCapEvidence: 'battlegrounds_gold_cap:3148',
    trigger: 'player_terminal:LOST', stateQuality: 'observed_tag_state', final: true } }] }] });
test('抽取路径契约：同一组上传经真实引擎 reconcile_rules 与经提取路径，接纳结果、事实池和读出的事实相同', async () => {
  const { scenarios } = generateExtractionRooms();
  const room = scenarios['deer-playing'], extraction = extractionScenario('deer-playing');
  const getVerifiedCardCatalog = await signedFactCatalog();
  const uploads = [
    ['opponent preview and opening', s => opponentFactSnapshot(s)],
    ['placement settlement and terminal board', s => opponentFactSnapshot(s, { throughSeq: 100,
      captures: [placementCapture([outcome(8, 7), ...terminal()])] })],
    ['damage result with next recruit board', s => opponentFactSnapshot(s, { captures: [damageCapture()] })],
    ['combat board with a signed card catalog', s => combatBoardSnapshot(s, [combatBoardCapture({ friendly: [boardUnit('DUAL', 1)] })]),
      { getVerifiedCardCatalog }],
    ['final coin cap of the uploading player', coinCapSnapshot],
  ];
  const compare = label => {
    const engineRoom = room.stored().room, extracted = extraction.stored().room;
    assert.deepEqual(automaticFactPool(extracted), automaticFactPool(engineRoom), `${label}: fact pool`);
    assert.deepEqual(selectedCompanionSnapshot(extracted), selectedCompanionSnapshot(engineRoom), `${label}: companion original`);
    assert.deepEqual(extracted.observationInputs.scope, engineRoom.observationInputs.scope, `${label}: companion scope`);
    assert.deepEqual(currentSourceClock(extracted), currentSourceClock(engineRoom), `${label}: companion clock`);
    const engineFacts = createRoomFacts(engineRoom), extractedFacts = createRoomFacts(extracted);
    for (const row of automaticFactPool(engineRoom).facts)
      assert.deepEqual(extractedFacts.get(row.kind, row.key), engineFacts.get(row.kind, row.key), `${label}: ${row.kind} ${JSON.stringify(row.key)}`);
  };
  let last = null;
  for (const [label, build, options] of uploads) {
    // The snapshot is built once from the fixture context and handed to both paths unchanged.
    const snapshot = build(extraction);
    assert.deepEqual(applyEvidence(extraction, snapshot, options), applyEvidence(room, snapshot, options), `${label}: changed`);
    compare(label);
    last = [snapshot, options];
  }
  assert.deepEqual(createRoomFacts(room.stored().room).get('coin.cap', { playerId: extraction.id(0) }).value?.coinCap, 25,
    'the coin-cap upload reaches the fact pool on both paths');
  // An exact replay of the last seal changes neither path.
  assert.deepEqual(applyEvidence(extraction, ...last), { changed: false });
  assert.deepEqual(applyEvidence(room, ...last), { changed: false });
  compare('exact replay');
});
