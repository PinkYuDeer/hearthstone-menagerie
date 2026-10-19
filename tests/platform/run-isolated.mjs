// PostgreSQL acceptance against a disposable database on the workspace test
// instance. Never truncates the live-test database or prints its credentials.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';

const runtime = JSON.parse(await readFile(resolve('data/live-test/runtime.json'), 'utf8'));
const admin = new pg.Pool({ host: '127.0.0.1', port: 55434, user: 'postgres', password: runtime.pgPassword, database: 'zoo_live_test' });
const database = 'zoo_ui_' + randomUUID().replaceAll('-', '');
if (!/^zoo_ui_[a-f0-9]{32}$/.test(database)) throw new Error('Invalid disposable database name');
const reportDirectory = resolve('outputs/companion-interface-2026-10-19');
await mkdir(reportDirectory, { recursive: true });
let created = false;
try {
  await admin.query('CREATE DATABASE ' + database); created = true;
  const connection = new URL('postgres://postgres@127.0.0.1:55434/' + database);
  connection.password = runtime.pgPassword;
  const files = process.argv.slice(2).length ? process.argv.slice(2) : ['tests/platform/*.test.mjs'];
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files],
    { cwd: process.cwd(), env: { ...process.env, PLATFORM_TEST_DATABASE_URL: connection.href }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  const code = await new Promise((resolveExit, reject) => { child.on('error', reject); child.on('exit', resolveExit); });
  output = output.replaceAll(runtime.pgPassword, '[redacted]');
  await writeFile(resolve(reportDirectory, 'platform-tests.log'), output);
  console.log(output.split('\n').filter(line => /^(ℹ|# tests|# pass|# fail|# skipped|# duration|✖)/u.test(line)).join('\n'));
  if (code !== 0) { console.log(output.slice(-6000)); throw new Error('Platform tests failed; see platform-tests.log'); }
} finally {
  if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
  await admin.end();
}
