import { randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, open, unlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';

const derive = promisify(scrypt);
const HASH_PATTERN = /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{64}$/;

export async function readManagementPasswordHash(path) {
  if (!path) return null;
  try {
    const credential = JSON.parse(await readFile(path, 'utf8'));
    if (credential.version !== 1 || !HASH_PATTERN.test(credential.passwordHash ?? '')) throw new Error('invalid');
    return credential.passwordHash;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('通用管理密码文件无效或无法读取');
  }
}

// Called only from the owner's local CLI. Existing credentials are reused;
// neither the password nor its hash is included in the returned value.
export async function createManagementLoginFile(path) {
  if (await readManagementPasswordHash(path)) return { path, created: false };
  const password = randomBytes(32).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  let file;
  try { file = await open(path, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST' && await readManagementPasswordHash(path)) return { path, created: false };
    throw error;
  }
  try {
    if (process.platform === 'win32') execFileSync('icacls', [path, '/inheritance:r', '/grant:r', `${userInfo().username}:(F)`], { stdio: 'pipe', windowsHide: true });
    await file.writeFile(JSON.stringify({
      version: 1, password, passwordHash: `scrypt$${salt}$${key.toString('hex')}`,
      createdAt: new Date().toISOString(),
    }, null, 2) + '\n', 'utf8');
    await file.sync();
  } catch (error) {
    await file.close();
    await unlink(path).catch(() => {});
    throw error;
  }
  await file.close();
  return { path, created: true };
}
