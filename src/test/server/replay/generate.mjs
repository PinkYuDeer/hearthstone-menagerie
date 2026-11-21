/** Explicit generation only. Replay tests never import this file or any planner. */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DemoController } from '#server/tournament/demo.mjs';
import { seeded } from '#test/server/support/seeded.mjs';
import { commandRecorder, settledOutcome, replaySample, coverageOf, frozenCoreHash, animalAssignments } from './harness.mjs';
import { timedCoveragePlanner } from './coverage-plans.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

export const DEMO_SEEDS = Object.freeze([
  { mode: 'auto', seed: 22 }, { mode: 'auto', seed: 61 },
  { mode: 'judge', seed: 4 }, { mode: 'judge', seed: 11 }, { mode: 'player', seed: 35 },
]);

export const SUPPLEMENT_SEEDS = Object.freeze([{ mode: 'judge', seed: 16, timedCoverage: true }]);

/** Metadata observes an already established command/output core; it does not replace any expectation. */
export function describeCoverage(sample) {
  const report = coverageOf([sample]);
  const { format, name, ...body } = sample;
  return { format, name, covers: { animals: report.animals, policyValuesOnTriggeredSources: report.policies,
    observedEventKinds: [...new Set((sample.triggers ?? []).map(row => row.kind))].sort(),
    proof: Object.fromEntries(Object.entries(report.proof).map(([key, { game, command, kind }]) => [key, { game, command, kind }])) },
  frozenCoreSha256: frozenCoreHash(sample), ...body };
}

export function generateSample({ seed, mode, plannedRounds = 3, timedCoverage = false }) {
  const recorder = commandRecorder({ seed });
  const { engine } = recorder;
  const judge = engine.createSession({ name: 'ReplayJudge#1001', role: 'judge' });
  const first = engine.createRoom(judge.token, { title: `生产命令回放 ${mode}-${seed}`, plannedRounds });
  const controller = new DemoController(engine, { random: seeded(seed), mode, preferUnseen: true });
  for (let seat = 1; seat <= 8; seat++) controller.fillSeat(first.id, judge.token, seat);
  controller.act(first.id, judge.token, { type: 'draw' });
  const coveragePlan = timedCoverage ? timedCoveragePlanner() : () => null;
  let steps = 0;
  for (; steps < 1500; steps++) {
    const room = controller.room(first.id, judge.token);
    if (stored(room).phase === 'finished') break;
    const plan = coveragePlan(controller.internal(room), judge.token, controller) ?? controller.plan(room, judge.token)
      ?? controller.judgePlan(room, judge.token) ?? controller.stagePlan(room, judge.token);
    if (!plan) throw new Error(`${mode}-${seed}: no legal plan at ${stored(room).game}:${stored(room).phase}`);
    controller.applyPlan(first.id, judge.token, plan);
  }
  const view = recorder.finalRecords();
  if (stored(view).phase !== 'finished') throw new Error(`${mode}-${seed}: did not finish in ${steps} steps`);
  recorder.finish();
  const sample = { format: 'production-room-commands/v1', name: timedCoverage ? `coverage-timed-${seed}` : `${mode}-${seed}`, seed, mode,
    origin: { seeds: 'src/test/server/demo-seeds/', engine: 'RoomEngine',
      planning: 'DemoController; isolated synthetic judge facts, not Hearthstone observations',
      opening: 'ordinary draw, no teaching snapshot hook', randomness: 'separate engine and planner streams; engine entropy recorded' },
    events: recorder.events, expected: settledOutcome(view), assignments: animalAssignments(recorder.finalRecords()),
    evidence: recorder.evidence(), triggers: recorder.triggers() };
  replaySample(sample);
  return describeCoverage(sample);
}

export async function generate({ write = false, seeds = DEMO_SEEDS } = {}) {
  const samples = [];
  for (const item of seeds) {
    const sample = generateSample(item); samples.push(sample);
    console.log(JSON.stringify({ sample: sample.name, commands: sample.events.length,
      games: sample.expected.games.length, evidence: sample.evidence.length }));
    if (write) {
      const folder = new URL('./fixtures/', import.meta.url);
      await mkdir(folder, { recursive: true });
      await writeFile(new URL(`${sample.name}.json`, folder), `${JSON.stringify(sample)}\n`, { flag: 'wx' });
    }
  }
  const coverage = coverageOf(samples);
  console.log(JSON.stringify({ samples: samples.length, coverage }, null, 2));
  return { samples, coverage };
}

if (process.argv[1] && pathToFileURL(fileURLToPath(pathToFileURL(process.argv[1]))).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.some(value => !['--write', '--supplement'].includes(value)))
    throw new Error('Only --write and --supplement are accepted; existing goldens are never overwritten');
  await generate({ write: args.includes('--write'), seeds: args.includes('--supplement') ? SUPPLEMENT_SEEDS : DEMO_SEEDS });
}
