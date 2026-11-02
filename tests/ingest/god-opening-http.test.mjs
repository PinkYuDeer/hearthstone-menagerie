import test from 'node:test';
import assert from 'node:assert/strict';
import { godOpeningHttpFixture as fixture, godOpeningReplay, godOpeningFinalize,
  godOpeningLaterGame } from '../helpers/god-opening-http-fixture.mjs';
import { copyRecruit, copyOpening, copyMinions, copyTavernWindow } from '../helpers/copy-opening-http-fixture.mjs';

for (const mode of ['god', 'god-parrot']) for (const animal of ['cat', 'rabbit'])
  test(`E3 ${mode} ${animal} enters at eight, consumes only the real ninth-round window and archives actual penalty`, async t => {
    const g = await fixture(t, { animal, mode });
    const request = await g.declare({ gameRound: 8, effectiveRound: 9 });
    assert.equal(request.playerId, g.ids[7]); assert.equal(g.effect().effectiveFromRound, 9);
    const frames = await copyTavernWindow(g, 9, source => animal === 'cat'
      ? { upgraded: source.i === 7 }
      : source.i === 7 ? { upgraded: false, canUpgrade: true } : { upgraded: true });
    assert(g.records().every(row => row.gameRound === 9));
    assert.equal(g.records().find(row => row.playerId === g.ids[7]).verdict, 'violation');
    assert.equal(g.penalties().length, 1); assert.equal(g.penalties()[0].playerId, g.ids[7]);
    assert.deepEqual(g.penalties()[0].sourceRequestIds, [request.id]);
    await godOpeningReplay(g, frames);
    await godOpeningFinalize(g, { 7: { skillScore: 0, penaltyScore: -3, finalScore: -2 },
      0: { skillScore: 0, penaltyScore: 0, finalScore: 9 } });
  });

for (const mode of ['god', 'god-parrot'])
  test(`E3 ${mode} fox binds the actual ninth-round host opponent and archives its real seven-minion penalty`, async t => {
    const g = await fixture(t, { animal: 'fox', mode });
    const request = await g.declare({ gameRound: 8, effectiveRound: 9 });
    const frames = await copyRecruit(g, 9);
    assert.equal(g.use().payload.targetId, g.ids[6]);
    await g.acknowledge();
    frames.push(...await copyOpening(g, 9, { boards: { 7: copyMinions(7, 7) } }));
    frames.push(...await copyRecruit(g, 10));
    assert.equal(g.records().length, 1); assert.equal(g.records()[0].playerId, g.ids[6]);
    assert.equal(g.records()[0].gameRound, 9); assert.equal(g.records()[0].verdict, 'violation');
    assert.deepEqual(g.penalties()[0].sourceRequestIds, [request.id]);
    await godOpeningReplay(g, frames);
    await godOpeningFinalize(g, { 6: { skillScore: 0, penaltyScore: -3, finalScore: -1 },
      7: { skillScore: 0, penaltyScore: 0, finalScore: 1 } });
  });

for (const mode of ['god', 'god-parrot'])
  test(`E3 ${mode} peacock ignores declared eighth and scores exact ninth/tenth openings through persistent history`, async t => {
    const g = await fixture(t, { animal: 'peacock', mode }), frames = [];
    assert.deepEqual(g.use().payload.gameRounds, [8, 9, 10]);
    const eighth = g.room().current.ingestOpeningRegistrations.find(row => row.requestId === g.use().id && row.gameRound === 8);
    assert.equal(eighth.status, 'not_applicable');
    assert.equal(eighth.conclusion.reason, 'outside_actual_effect_window');
    assert.equal(eighth.conclusion.playerId, g.ids[7]);
    assert.equal(eighth.reportId, undefined);
    assert(!(g.room().current.ingestRuleReviews ?? []).some(row => row.requestId === g.use().id && row.status === 'pending'));
    for (const [round, self, other] of [[9, 2, 2], [10, 1, 2]]) {
      frames.push(...await copyRecruit(g, round));
      frames.push(...await copyOpening(g, round, { boards: {
        8: copyMinions(8, self), 7: copyMinions(7, other),
      } }));
      const report = g.reports().find(row => row.gameRound === round); assert(report);
      assert.equal(report.playerId, g.ids[7]); assert.equal(report.opponentId, g.ids[6]);
      assert.equal(report.selfCount, self); assert.equal(report.opponentCount, other);
    }
    assert.deepEqual(g.reports().map(row => row.gameRound), [9, 10]);
    await godOpeningReplay(g, frames);
    await godOpeningFinalize(g, { 7: { skillScore: 0, penaltyScore: 0, finalScore: 1 },
      6: { skillScore: 1, penaltyScore: 0, finalScore: 3 } });
  });

for (const mode of ['god', 'god-parrot'])
  test(`E3 ${mode} pangolin later-game real entry executes both first openings and archives exact penalties`, async t => {
    const g = await fixture(t, { animal: 'pangolin', mode });
    const first = await godOpeningFinalize(g, { 7: { skillScore: 0, penaltyScore: 0, finalScore: 1 } });
    await godOpeningLaterGame(g);
    const request = g.use();
    assert(g.effect().targetIds.includes(g.ids[2])); assert(!g.effect().targetIds.includes(g.ids[7]));
    await g.round(1, { boards: { 3: copyMinions(3, 1) } });
    await g.round(2, { boards: { 4: copyMinions(4, 1) } });
    assert.equal(g.records().length, 14);
    assert.deepEqual(g.records().filter(row => row.verdict === 'violation').map(row => [row.playerId, row.gameRound]),
      [[g.ids[2], 1], [g.ids[3], 2]]);
    assert(g.records().every(row => row.playerId !== g.ids[7] && [1, 2].includes(row.gameRound)));
    assert.equal(g.penalties().length, 2);
    assert(g.penalties().every(row => row.sourceRequestIds.includes(request.id)));
    if (mode === 'god-parrot') assert(g.penalties().every(row => row.sourceRequestIds.length === 2));
    await godOpeningReplay(g, g.godFrames);
    const second = await godOpeningFinalize(g, { 2: { skillScore: 0, penaltyScore: -3, finalScore: 3 },
      3: { skillScore: 0, penaltyScore: -3, finalScore: 2 }, 7: { skillScore: 0, penaltyScore: 0, finalScore: 1 } }, { round: 2 });
    assert.equal(g.room().rounds.length, 2); assert.deepEqual(g.room().rounds[0], first);
    assert.equal(second.formalExecutionEvidence.filter(row => row.requestId === request.id).length, 14);
  });

for (const mode of ['god', 'god-parrot'])
  test(`E3 ${mode} pangolin first-game round-nine entry never retroactively applies first-two openings or invents penalties`, async t => {
    const g = await fixture(t, { animal: 'pangolin', mode });
    assert(g.use(), 'real God declaration creates its actual approved use');
    await g.round(9, { boards: { 8: copyMinions(8, 7) } });
    assert.equal(g.records().length, 0); assert.equal(g.penalties().length, 0);
    await godOpeningReplay(g, g.godFrames);
    await godOpeningFinalize(g, { 7: { skillScore: 0, penaltyScore: 0, finalScore: 1 },
      0: { skillScore: 0, penaltyScore: 0, finalScore: 9 } });
  });
