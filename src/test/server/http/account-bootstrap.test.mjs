import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { temporaryRoot } from '#server/paths.mjs';
import { prepareAccountStartup } from '#server/http/account-bootstrap.mjs';

async function fixture(t) {
  const root = join(temporaryRoot, 'tmp', 'account-startup');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  t.after(async () => {
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  return { directory, developerInviteFile: join(directory, 'nested', 'owner-invite.json') };
}

const sessions = { first: { name: 'First#123' }, second: { name: 'Second#456' } };

test('账号启动关闭：不调用账号/引擎入口，不创建邀请码目录或文件', async t => {
  const h = await fixture(t);
  const unexpected = () => { throw new Error('Disabled account startup must not reach a dependency'); };
  await prepareAccountStartup({ enabled: false, getDeveloperInviteFile: unexpected,
    accounts: { bootstrapInvite: unexpected, pendingBootstrapInvite: unexpected, migrateLegacySessions: unexpected },
    engine: { sessionStates: unexpected } });
  assert.deepEqual(await readdir(h.directory), []);
  await assert.rejects(access(dirname(h.developerInviteFile)), { code: 'ENOENT' });
});

test('首次邀请码：bootstrap短路pending，原子替换已存文件后才读取并迁移原始会话', async t => {
  const h = await fixture(t);
  await mkdir(dirname(h.developerInviteFile), { recursive: true });
  const previous = Buffer.from('previous invite bytes');
  await writeFile(h.developerInviteFile, previous);
  // An open Windows file handle would itself block rename; compare file identity after closing all readers.
  const previousIdentity = await stat(h.developerInviteFile, { bigint: true });
  const invite = { code: 'isolated-first-invite', tier: 'developer', notice: 'not trusted caller notice' };
  const calls = [];
  await prepareAccountStartup({ enabled: true,
    getDeveloperInviteFile() { calls.push('path'); return h.developerInviteFile; },
    accounts: {
      bootstrapInvite() { calls.push('bootstrap'); return invite; },
      pendingBootstrapInvite() { throw new Error('A present bootstrap invite must short-circuit the pending lookup'); },
      async migrateLegacySessions(values) {
        calls.push('migrate');
        assert.deepEqual(values, Object.values(sessions));
        assert.equal(values[0], sessions.first, 'migration receives the original session values, not reconstructed actors');
        const written = JSON.parse(await readFile(h.developerInviteFile, 'utf8'));
        assert.equal(written.code, invite.code);
        assert.equal(written.tier, invite.tier);
        // test-rules-allow: text — the persisted secret warning is part of the extracted startup behavior.
        assert.equal(written.notice, '仅供网站所有者首次兑换开发者身份，请勿公开或提交版本管理。');
        const publishedIdentity = await stat(h.developerInviteFile, { bigint: true });
        assert.notEqual(publishedIdentity.ino, previousIdentity.ino,
          'publication replaces file identity rather than truncating the existing invite');
        assert.deepEqual(await readdir(dirname(h.developerInviteFile)), ['owner-invite.json']);
      },
    },
    engine: { sessionStates() { calls.push('sessions'); return sessions; } },
  });
  assert.deepEqual(calls, ['bootstrap', 'path', 'sessions', 'migrate']);
  assert.equal(invite.notice, 'not trusted caller notice', 'writing the warning does not mutate the account response');
});

test('待兑换邀请码：bootstrap为null或undefined才读取pending，创建父目录并发布后迁移', async t => {
  for (const missing of [null, undefined]) {
    const h = await fixture(t);
    const calls = [];
    const invite = { code: 'isolated-pending-invite', tier: 'developer' };
    await prepareAccountStartup({ enabled: true,
      getDeveloperInviteFile() { calls.push('path'); return h.developerInviteFile; },
      accounts: {
        bootstrapInvite() { calls.push('bootstrap'); return missing; },
        pendingBootstrapInvite() { calls.push('pending'); return invite; },
        async migrateLegacySessions(values) {
          calls.push('migrate');
          assert.deepEqual(values, []);
          assert.equal(JSON.parse(await readFile(h.developerInviteFile, 'utf8')).code, invite.code);
        },
      },
      engine: { sessionStates() { calls.push('sessions'); return {}; } },
    });
    assert.deepEqual(calls, ['bootstrap', 'pending', 'path', 'sessions', 'migrate']);
    assert.deepEqual(await readdir(dirname(h.developerInviteFile)), ['owner-invite.json']);
  }
});

test('没有邀请码：不解析或创建文件路径但仍等待会话迁移，并透传迁移错误', async () => {
  const calls = [];
  const failure = new Error('isolated migration failure');
  await assert.rejects(prepareAccountStartup({ enabled: true,
    getDeveloperInviteFile: () => assert.fail('No invite must not evaluate the file path'),
    accounts: {
      bootstrapInvite() { calls.push('bootstrap'); return null; },
      pendingBootstrapInvite() { calls.push('pending'); return null; },
      async migrateLegacySessions(values) {
        calls.push('migrate');
        assert.deepEqual(values, Object.values(sessions));
        throw failure;
      },
    },
    engine: { sessionStates() { calls.push('sessions'); return sessions; } },
  }), error => error === failure);
  assert.deepEqual(calls, ['bootstrap', 'pending', 'sessions', 'migrate']);
});

test('发布邀请码失败：rename错误保留原目标并移除临时文件，不读取或迁移会话', async t => {
  const h = await fixture(t);
  await mkdir(h.developerInviteFile, { recursive: true });
  const retained = join(h.developerInviteFile, 'keep.txt');
  await writeFile(retained, 'retained target directory');
  const calls = [];
  let failure;
  await assert.rejects(prepareAccountStartup({ enabled: true, getDeveloperInviteFile: () => h.developerInviteFile,
    accounts: {
      bootstrapInvite() { calls.push('bootstrap'); return { code: 'isolated-rename-failure' }; },
      pendingBootstrapInvite() { calls.push('pending'); },
      async migrateLegacySessions() { calls.push('migrate'); },
    },
    engine: { sessionStates() { calls.push('sessions'); return sessions; } },
  }), error => {
    failure = error;
    return error.syscall === 'rename' && error.dest === h.developerInviteFile;
  });
  assert.ok(failure.path.startsWith(h.developerInviteFile + '.'));
  assert.ok(failure.path.endsWith('.tmp'));
  await assert.rejects(access(failure.path), { code: 'ENOENT' });
  assert.deepEqual(await readdir(dirname(h.developerInviteFile)), ['owner-invite.json']);
  assert.equal(await readFile(retained, 'utf8'), 'retained target directory');
  assert.deepEqual(calls, ['bootstrap']);
});

test('序列化邀请码失败：原始错误不被临时清理覆盖，原文件不变且迁移未执行', async t => {
  const h = await fixture(t);
  await mkdir(dirname(h.developerInviteFile), { recursive: true });
  const previous = Buffer.from('existing isolated invite');
  await writeFile(h.developerInviteFile, previous);
  const failure = new Error('isolated serialization failure');
  const calls = [];
  await assert.rejects(prepareAccountStartup({ enabled: true, getDeveloperInviteFile: () => h.developerInviteFile,
    accounts: {
      bootstrapInvite() { return { toJSON() { throw failure; } }; },
      pendingBootstrapInvite() { calls.push('pending'); },
      async migrateLegacySessions() { calls.push('migrate'); },
    },
    engine: { sessionStates() { calls.push('sessions'); return sessions; } },
  }), error => error === failure);
  assert.deepEqual(await readFile(h.developerInviteFile), previous);
  assert.deepEqual(await readdir(dirname(h.developerInviteFile)), ['owner-invite.json']);
  assert.deepEqual(calls, []);
});

test('账号或会话读取失败：错误原样透传，后续依赖不调用且不创建邀请码文件', async t => {
  const h = await fixture(t);
  const failure = new Error('isolated bootstrap lookup failure');
  const calls = [];
  await assert.rejects(prepareAccountStartup({ enabled: true,
    getDeveloperInviteFile: () => assert.fail('A failed lookup must not evaluate the file path'),
    accounts: {
      bootstrapInvite() { calls.push('bootstrap'); throw failure; },
      pendingBootstrapInvite() { calls.push('pending'); },
      async migrateLegacySessions() { calls.push('migrate'); },
    },
    engine: { sessionStates() { calls.push('sessions'); return {}; } },
  }), error => error === failure);
  assert.deepEqual(calls, ['bootstrap']);
  assert.deepEqual(await readdir(h.directory), []);
  const sessionFailure = new Error('isolated session read failure');
  await assert.rejects(prepareAccountStartup({ enabled: true,
    getDeveloperInviteFile: () => assert.fail('No invite must not evaluate the file path'),
    accounts: {
      bootstrapInvite: () => null,
      pendingBootstrapInvite: () => null,
      async migrateLegacySessions() { calls.push('migrate'); },
    },
    engine: { sessionStates() { throw sessionFailure; } },
  }), error => error === sessionFailure);
  assert.deepEqual(calls, ['bootstrap']);
});
