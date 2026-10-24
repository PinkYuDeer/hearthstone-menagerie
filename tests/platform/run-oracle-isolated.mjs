// Create/drop only a random database on the formal-beta PostgreSQL instance.
// The formal database and its accounts are never mutated by this runner.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';

const runtime = JSON.parse(await readFile(resolve('data/formal-beta/runtime.json'), 'utf8'));
const database = 'zoo_oracle_collector_' + randomUUID().replaceAll('-', '');
if (!/^zoo_oracle_collector_[a-f0-9]{32}$/.test(database)) throw new Error('Invalid isolated test database');
const admin = new pg.Pool({ host: '127.0.0.1', port: 55435, user: 'postgres', password: runtime.pgPassword,
  database: 'postgres', connectionTimeoutMillis: 5000 });
const directory = resolve('outputs/oracle-collector');
await mkdir(directory, { recursive: true });
let created = false;
try {
  await admin.query('CREATE DATABASE ' + database); created = true;
  const connection = new URL('postgres://postgres@127.0.0.1:55435/' + database); connection.password = runtime.pgPassword;
  const files = process.argv.slice(2).length ? process.argv.slice(2) : [
    'tests/unit/oracle-native-login.test.mjs', 'tests/platform/native-oracle-collector.test.mjs',
    'tests/platform/native-account-authority.test.mjs', 'tests/platform/native-sessions.test.mjs', 'tests/platform/device-presence.test.mjs',
    'tests/platform/native-update-access.test.mjs',
    'tests/platform/native-web-authorization.test.mjs',
    'tests/platform/formal-room-consumer.test.mjs', 'tests/platform/formal-room-consumer-postgresql.test.mjs',
  ];
  const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...files], {
    cwd: process.cwd(), env: { ...process.env, PLATFORM_TEST_DATABASE_URL: connection.href }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output += data; });
  const code = await new Promise((resolveExit, reject) => { child.on('error', reject); child.on('exit', resolveExit); });
  output = output.replaceAll(runtime.pgPassword, '[redacted]').replaceAll(connection.href, '[isolated database]');
  await writeFile(resolve(directory, 'postgresql-tests.log'), output); process.stdout.write(output);
  if (code !== 0) process.exitCode = 1;
} finally {
  if (created) await admin.query('DROP DATABASE ' + database + ' WITH (FORCE)');
  await admin.end();
}
