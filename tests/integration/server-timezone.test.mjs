import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

for (const entry of ['../../server.mjs', '../../services/platform/app.ts']) {
  test(`${entry} overrides the host timezone without changing UTC timestamps`, () => {
    const entryUrl = new URL(entry, import.meta.url).href;
    const source = `
      await import(${JSON.stringify(entryUrl)});
      const sample = new Date('2026-10-16T16:30:00.000Z');
      console.log(JSON.stringify({
        timezone: process.env.TZ,
        calendar: [sample.getFullYear(), sample.getMonth() + 1, sample.getDate(), sample.getHours(), sample.getMinutes()],
        iso: sample.toISOString(),
        elapsed: new Date(sample.getTime() + 7 * 86400000).getTime() - sample.getTime(),
      }));
    `;
    // Import the real entry modules, but never start a listener or open a database.
    for (const timezone of ['UTC', 'America/Los_Angeles', 'Pacific/Honolulu']) {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
        encoding: 'utf8', env: { ...process.env, TZ: timezone }, timeout: 15000,
      });
      assert.equal(result.status, 0, `${timezone}: ${result.stderr || result.error}`);
      const output = JSON.parse(result.stdout);
      assert.equal(output.timezone, 'Asia/Shanghai', timezone);
      assert.deepEqual(output.calendar, [2026, 10, 17, 0, 30], timezone);
      assert.equal(output.iso, '2026-10-16T16:30:00.000Z');
      assert.equal(output.elapsed, 7 * 86400000);
    }
  });
}
