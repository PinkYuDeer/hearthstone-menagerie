/** Stage 07 task 4: one-call CPU profiles for the slowest full-game commands.
 * Run from the repository root: node scripts/dev/rules/command-profile.mjs
 * The V8 profiler is the same engine behind `node --cpu-prof`; start/stop is
 * scoped to exactly one engine.action so a 229-command game does not average
 * every command into one profile. Raw .cpuprofile files and a top-10 self-time
 * report are written under zoo-work/logs/beta-new-engine-20261107/.
 * Measurement only: no production code or test assertions change.
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Session } from 'node:inspector';
import { RoomEngine } from '#server/engine/room/engine.mjs';

const TARGETS = ['prepare_settlement', 'finish_game', 'complete_skill_collaboration',
  'record_rule_fact', 'acknowledge_skill_collaboration'];
const PLANNED_ROUNDS = 3, SEED = 29;
const OUTPUT_DIR = join(process.cwd(), '..', 'zoo-work', 'logs', 'beta-new-engine-20261107');
const OUTPUT_FILE = join(OUTPUT_DIR, 'perf-command-profile-20261109.txt');
const PROFILE_PREFIX = 'perf-command-profile-20261109';

function seeded(seed) {
  return () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
}
function selfTimes(profile) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const totals = new Map();
  if (Array.isArray(profile.samples) && Array.isArray(profile.timeDeltas)) {
    for (let index = 0; index < profile.samples.length; index++) {
      const id = profile.samples[index];
      totals.set(id, (totals.get(id) ?? 0) + (profile.timeDeltas[index] ?? 0));
    }
  } else for (const node of profile.nodes) if (node.hitCount) totals.set(node.id, node.hitCount);
  const byFunction = new Map();
  let profilerOverheadMs = 0;
  for (const [id, micros] of totals) {
    const callFrame = nodes.get(id)?.callFrame;
    if (!callFrame) continue;
    // The inspector's own start/stop RPC runs inside the sampled window
    // (`post`, node:inspector). It equals the profiler overhead, not command work.
    if ((callFrame.url || '').startsWith('node:inspector')) { profilerOverheadMs += micros / 1000; continue; }
    const functionName = callFrame.functionName || '(anonymous)';
    const key = `${functionName}|${callFrame.url}|${callFrame.lineNumber}`;
    const row = byFunction.get(key) ?? { functionName, url: callFrame.url || '', line: (callFrame.lineNumber ?? -1) + 1, selfMs: 0 };
    row.selfMs += micros / 1000;
    byFunction.set(key, row);
  }
  const totalMs = [...byFunction.values()].reduce((sum, row) => sum + row.selfMs, 0);
  return { totalMs, profilerOverheadMs,
    rows: [...byFunction.values()].sort((left, right) => right.selfMs - left.selfMs).slice(0, 10) };
}
async function main() {
  const { DemoController } = await import('#server/tournament/demo.mjs');
  await mkdir(OUTPUT_DIR, { recursive: true });
  const random = seeded(SEED);
  const engine = new RoomEngine({}, { randomInt: maximum => Math.floor(random() * maximum) });
  const judge = engine.createSession({ name: 'ProfileJudge#1001', role: 'judge' });
  const room = engine.createRoom(judge.token, { title: 'performance command profile', plannedRounds: PLANNED_ROUNDS });
  const controller = new DemoController(engine, { random });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(room.id, judge.token);
  const session = new Session();
  session.connect();
  const post = (method, params) => new Promise((resolve, reject) =>
    session.post(method, params, (error, result) => error ? reject(error) : resolve(result)));
  await post('Profiler.enable');
  await post('Profiler.setSamplingInterval', { interval: 100 });
  const probes = new Map();
  const act = (type) => controller.act(room.id, judge.token, { type });
  const run = async (plan, current) => {
    const command = plan.payload?.type;
    if (!TARGETS.includes(command) || probes.has(command)) {
      controller.applyPlan(room.id, judge.token, plan, current);
      return;
    }
    await post('Profiler.start');
    const started = performance.now();
    controller.applyPlan(room.id, judge.token, plan, current);
    const wallMs = performance.now() - started;
    const { profile } = await post('Profiler.stop');
    probes.set(command, { command, wallMs, profile, roundNumber: current.meta.gameNumber, phase: current.meta.phase });
  };
  await act('draw');
  await act('advance');
  for (let steps = 0; steps < 800 && probes.size < TARGETS.length; steps++) {
    const current = controller.privateRoom(room.id);
    if (current.meta.phase === 'finished') break;
    const plan = controller.plan(current, judge.token) ?? controller.judgePlan(current, judge.token)
      ?? controller.stagePlan(current, judge.token);
    assert.ok(plan, `no demo plan at ${current.meta.gameNumber}:${current.meta.phase} (${controller.waiting(current)})`);
    await run(plan, current);
  }
  session.disconnect();
  const missing = TARGETS.filter(command => !probes.has(command));
  assert.deepEqual(missing, [], `profiles missing for: ${missing.join(', ')}`);
  const lines = ['# 阶段07任务4 单命令 CPU profile（2026-11-09）',
    `# repo HEAD: ${process.env.PERF_HEAD ?? 'unknown'}  node: ${process.version}  os: ${process.platform}`,
    `# scenario: real RoomEngine + DemoController public actions, plannedRounds=${PLANNED_ROUNDS}, seed=${SEED}`,
    '# profiler: node:inspector Profiler (same V8 engine as `node --cpu-prof`), sampling interval 100 µs;',
    '# one Profiler.start/stop around exactly one engine.action per command; raw .cpuprofile saved next to this file.',
    ''];
  const ordered = [...probes.values()].sort((left, right) => right.wallMs - left.wallMs);
  for (const probe of ordered) {
    const rawName = `${PROFILE_PREFIX}-${probe.command}.cpuprofile`;
    await writeFile(join(OUTPUT_DIR, rawName), JSON.stringify(probe.profile));
    const stats = selfTimes(probe.profile);
    lines.push(`## ${probe.command}`,
      `round=${probe.roundNumber} phase=${probe.phase} wallMs=${probe.wallMs.toFixed(3)} actionSelfMs=${stats.totalMs.toFixed(3)} profilerOverheadMs=${stats.profilerOverheadMs.toFixed(3)} samples=${probe.profile.samples?.length ?? 0}`,
      `raw=${rawName}`, '');
    stats.rows.forEach((row, index) => {
      const share = stats.totalMs > 0 ? (row.selfMs / stats.totalMs * 100).toFixed(1) : '0.0';
      lines.push(`${String(index + 1).padStart(2)}. ${row.functionName}  self=${row.selfMs.toFixed(3)}ms (${share}%)  ${row.url}:${row.line}`);
    });
    lines.push('');
  }
  await writeFile(OUTPUT_FILE, `${lines.join('\n')}\n`);
  process.stdout.write(`${JSON.stringify({ output: OUTPUT_FILE, commands: ordered.map(probe => probe.command) })}\n`);
}
await main();
