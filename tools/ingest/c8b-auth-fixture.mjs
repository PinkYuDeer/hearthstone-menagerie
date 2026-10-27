import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, join, parse, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { workRoot } from '../maintenance/work-root.mjs';

const COOKIE = 'zoo_account=';
const execFileAsync = promisify(execFile);
const WINDOWS_PRIVATE_ACL = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:ZOO_C8B_ACL_PATH
$isDirectory = $env:ZOO_C8B_ACL_KIND -eq 'directory'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl = if ($isDirectory) {
  [System.IO.Directory]::GetAccessControl($target)
} else { [System.IO.File]::GetAccessControl($target) }
$acl.SetAccessRuleProtection($true, $false)
foreach ($entry in @($acl.Access)) { $acl.RemoveAccessRuleAll($entry.IdentityReference) }
$inheritance = if ($isDirectory) {
  [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
} else { [System.Security.AccessControl.InheritanceFlags]::None }
$rule = [System.Security.AccessControl.FileSystemAccessRule]::new(
  $identity,
  [System.Security.AccessControl.FileSystemRights]::FullControl,
  $inheritance,
  [System.Security.AccessControl.PropagationFlags]::None,
  [System.Security.AccessControl.AccessControlType]::Allow
)
[void]$acl.AddAccessRule($rule)
if ($isDirectory) {
  [System.IO.Directory]::SetAccessControl($target, $acl)
} else { [System.IO.File]::SetAccessControl($target, $acl) }
`;

function positive(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function isOutside(root, candidate) {
  const path = relative(root, candidate).replaceAll('\\', '/');
  return path === '..' || path.startsWith('../');
}

async function existingPathParts(path) {
  const { root } = parse(path), parts = path.slice(root.length).split(/[\\/]+/).filter(Boolean);
  const found = [root];
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(`C8b credential path contains a reparse link: ${current}`);
      found.push(current);
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
  }
  return found;
}

async function externalPath(value) {
  if (typeof value !== 'string' || !value) throw new Error('C8b credential output path is required');
  const root = resolve(workRoot()), output = resolve(value);
  if (output === root || isOutside(root, output)) throw new Error('C8b credentials must stay under ZOO_WORK_ROOT');
  await existingPathParts(output);
  const realRoot = await realpath(root);
  const existing = await existingPathParts(dirname(output));
  const realParent = await realpath(existing.at(-1));
  if (realParent !== realRoot && isOutside(realRoot, realParent))
    throw new Error('C8b credential path escapes ZOO_WORK_ROOT through a reparse link');
  return output;
}

/** Applies a DACL containing only the current Windows user. Arguments are
 * passed out-of-band from a constant script so credential paths cannot become
 * PowerShell source. Exported for the command-boundary unit test. */
export async function secureCredentialPath(path, { directory = false, platform = process.platform,
  run = execFileAsync } = {}) {
  await chmod(path, directory ? 0o700 : 0o600);
  if (platform !== 'win32') return;
  await run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PRIVATE_ACL],
    { windowsHide: true, encoding: 'utf8', env: { ...process.env, ZOO_C8B_ACL_PATH: path,
      ZOO_C8B_ACL_KIND: directory ? 'directory' : 'file' } });
}

const password = () => `${randomBytes(24).toString('base64url')}!A1`;

async function inGroups(values, concurrency, operation) {
  let next = 0, failure = null;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (!failure && next < values.length) {
      const index = next++;
      try { await operation(values[index], index); }
      catch (error) { failure ??= error; }
    }
  }));
  if (failure) throw failure;
}

function fixturePlan(rooms, sourcesPerRoom) {
  const playerCount = rooms * sourcesPerRoom;
  return { schema: 1, state: 'provisioning', createdAt: new Date().toISOString(), rooms, sourcesPerRoom,
    judge: { name: 'C8bJudge#9000', password: password() },
    players: Array.from({ length: playerCount }, (_, index) => ({
      name: `C8bPlayer${String(index + 1).padStart(3, '0')}#${String(1001 + index)}`,
      password: password(),
    })) };
}

async function existingCredentials(path, { rooms, sourcesPerRoom }) {
  let value;
  try { value = JSON.parse(await readFile(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('C8b credential file is not valid JSON', { cause: error });
  }
  const expectedPlayers = rooms * sourcesPerRoom;
  if (value?.schema !== 1 || !['provisioning', 'ready', undefined].includes(value.state)
      || value.rooms !== rooms || value.sourcesPerRoom !== sourcesPerRoom
      || typeof value.judge?.name !== 'string' || typeof value.judge?.password !== 'string'
      || !Array.isArray(value.players) || value.players.length !== expectedPlayers
      || value.players.some(item => typeof item?.name !== 'string' || typeof item?.password !== 'string'))
    throw new Error('C8b credential file does not match the requested account fixture');
  return value;
}

async function atomicPrivateJson(path, value, securePath) {
  await mkdir(dirname(path), { recursive: true });
  await externalPath(path);
  await securePath(dirname(path), { directory: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await securePath(temporary, { directory: false });
    await rename(temporary, path);
    await securePath(path, { directory: false });
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

async function loginIfPresent(accounts, entry) {
  try { return await accounts.login({ name: entry.name, password: entry.password }); }
  catch (error) { if (error.code === 'LOGIN_INVALID') return null; throw error; }
}

async function provision(accounts, plan, onProvisioned) {
  let judge = await loginIfPresent(accounts, plan.judge);
  if (!judge) {
    const invite = accounts.pendingBootstrapInvite();
    if (!invite) throw new Error('C8b judge account exists with different credentials or bootstrap is unavailable');
    judge = await accounts.register({ ...plan.judge, inviteCode: invite.code });
  }
  accounts.grantTutorialAchievement(judge.account.id, 'judge');
  await onProvisioned?.({ kind: 'judge', index: 0, accountId: judge.account.id });
  const players = new Array(plan.players.length);
  await inGroups(plan.players, 4, async (entry, index) => {
    let result = await loginIfPresent(accounts, entry);
    if (!result) {
      const invite = accounts.createInvite(judge.account.id, { tier: 'ordinary' });
      result = await accounts.register({ ...entry, inviteCode: invite.code });
    }
    players[index] = { accountId: result.account.id, name: result.account.name, password: entry.password, token: result.token };
    await onProvisioned?.({ kind: 'player', index, accountId: result.account.id });
  });
  return { judge: { accountId: judge.account.id, name: judge.account.name,
    password: plan.judge.password, token: judge.token }, players };
}

/** Creates only disposable C8b identities in the isolated v2 AccountStore.
 * A password-only recovery plan is durably stored before the first account
 * mutation, making every later login-or-create step restartable. */
export async function ensureC8bAuthFixture({ accounts, outputPath, internalToken, rooms = 10, sourcesPerRoom = 8,
  securePath = secureCredentialPath, onProvisioned } = {}) {
  if (!accounts || typeof accounts.register !== 'function') throw new Error('C8b AccountStore is required');
  if (typeof internalToken !== 'string' || internalToken.length < 24) throw new Error('C8b internal token is invalid');
  if (typeof securePath !== 'function') throw new TypeError('C8b credential path security callback is required');
  const path = await externalPath(outputPath);
  rooms = positive(rooms, 'rooms'); sourcesPerRoom = positive(sourcesPerRoom, 'sourcesPerRoom');
  let stored = await existingCredentials(path, { rooms, sourcesPerRoom });
  const created = !stored;
  if (!stored) {
    stored = fixturePlan(rooms, sourcesPerRoom);
    await atomicPrivateJson(path, stored, securePath);
  }
  const credentials = await provision(accounts, stored, onProvisioned);
  const judgeAccount = accounts.authenticate(credentials.judge.token);
  if (!judgeAccount?.canJudge) throw new Error('C8b judge fixture did not receive current judge certification');
  const players = credentials.players.map(item => ({ accountId: item.accountId, name: item.name,
    password: item.password, accountCookie: COOKIE + item.token }));
  const output = { schema: 1, state: 'ready', createdAt: stored.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(), rooms, sourcesPerRoom,
    judge: { accountId: credentials.judge.accountId, name: credentials.judge.name,
      password: credentials.judge.password, accountCookie: COOKIE + credentials.judge.token }, players,
    environment: { ZOO_C8B_INTERNAL_TOKEN: internalToken,
      ZOO_C8B_ACCOUNT_COOKIE: COOKIE + credentials.judge.token,
      ZOO_C8B_PLAYER_IDENTITIES: JSON.stringify(players.map(({ accountId, name, accountCookie }) =>
        ({ accountId, name, accountCookie }))) } };
  await atomicPrivateJson(path, output, securePath);
  return { path, created, judgeAccountId: credentials.judge.accountId, playerCount: players.length };
}
