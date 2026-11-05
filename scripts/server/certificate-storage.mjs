import { createHash, randomBytes } from 'node:crypto';
import { link, mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function storageError(code) {
  return Object.assign(new Error(code.toLowerCase()), { code });
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

async function nativeGuard(filename) {
  const normalized = process.platform === 'win32' ? resolve(filename).toLowerCase() : resolve(filename);
  const digest = createHash('sha256').update(normalized).digest();
  const server = createServer(socket => socket.destroy());
  // Windows named pipes are owned by the kernel and disappear on process exit.
  // Other platforms use an exclusive loopback listener; collisions fail closed.
  const address = process.platform === 'win32'
    ? { path: `\\\\.\\pipe\\zoo-formal-acme-${digest.toString('hex')}`, exclusive: true }
    : { host: '127.0.0.1', port: 49152 + digest.readUInt16BE(0) % 16384, exclusive: true };
  await new Promise((fulfill, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE' ? storageError('ELOCKED') : error));
    server.listen(address, fulfill);
  });
  server.unref();
  return () => new Promise((fulfill, reject) => server.close(error => error ? reject(error) : fulfill()));
}

/** Atomic ownership plus PID-checked recovery of an interrupted issuance. */
export async function acquireIssuanceLock(filename) {
  await mkdir(dirname(filename), { recursive: true });
  const releaseGuard = await nativeGuard(filename);
  const owner = randomBytes(24).toString('hex');
  const temporary = `${filename}.${process.pid}.${owner}.tmp`;
  let published = false;
  try {
    try {
      const existing = JSON.parse(await readFile(filename, 'utf8'));
      if (!Number.isSafeInteger(existing.pid) || existing.pid <= 0 || typeof existing.owner !== 'string') {
        throw storageError('ELOCKINVALID');
      }
      if (processIsAlive(existing.pid)) throw storageError('ELOCKED');
      await unlink(filename);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await writeFile(temporary, JSON.stringify({ pid: process.pid, owner, createdAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 });
    await link(temporary, filename);
    published = true;
    await unlink(temporary);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    if (published) await unlink(filename).catch(() => {});
    await releaseGuard();
    throw error;
  }
  return async function release() {
    try {
      const current = JSON.parse(await readFile(filename, 'utf8'));
      if (current.pid === process.pid && current.owner === owner) await unlink(filename);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    } finally {
      await releaseGuard();
    }
  };
}

/** Persist a private key once; renewal must always reuse the persisted bytes. */
export async function readOrCreatePrivateKey(filename, createKey) {
  try {
    return await readFile(filename);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const key = await createKey();
  const temporary = `${filename}.${process.pid}.${randomBytes(16).toString('hex')}.tmp`;
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(key);
    await file.sync();
    await file.close();
    file = undefined;
    try {
      await link(temporary, filename);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  } finally {
    await file?.close();
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
  return readFile(filename);
}

async function replaceFile(temporary, filename) {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(temporary, filename);
      return;
    } catch (error) {
      // Windows readers and virus scanners can briefly deny replacement. Keep
      // the complete old file in place while waiting, then fail without deleting it.
      if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 19) throw error;
      await delay(Math.min(20 * (attempt + 1), 100));
    }
  }
}

/** Write and validate a complete same-directory replacement before publication. */
export async function atomicWriteCertificate(filename, contents, { validate = () => {} } = {}) {
  const temporary = `${filename}.${process.pid}.${randomBytes(16).toString('hex')}.tmp`;
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(contents);
    await file.sync();
    await file.close();
    file = undefined;
    await validate(await readFile(temporary));
    await replaceFile(temporary, filename);
  } finally {
    await file?.close();
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}
