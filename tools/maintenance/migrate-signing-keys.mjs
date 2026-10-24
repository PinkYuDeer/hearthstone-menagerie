import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, rm } from 'node:fs/promises';
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const executeFile = promisify(execFile);
const ownWorkspace = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const siteNames = ['main-companion', 'main-formal-beta', 'formal-beta'];
const missing = error => error?.code === 'ENOENT';
const fingerprint = publicKey => createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
const fail = message => { throw new Error(`Signing-key migration: ${message}`); };
const inside = (path, parent) => { const rel = relative(parent, path); return !rel || !rel.startsWith('..') && !isAbsolute(rel); };

async function noLinks(path, allowMissing = false) {
  let current = resolve(path);
  for (;;) {
    try { if ((await lstat(current)).isSymbolicLink()) fail(`linked path refused: ${current}`); }
    catch (error) { if (!allowMissing || !missing(error)) throw error; }
    const parent = dirname(current); if (parent === current) return; current = parent;
  }
}

async function inspectKey(path) {
  await noLinks(path);
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16384) fail(`invalid key file: ${path}`);
    const pem = await handle.readFile();
    let key;
    try { key = createPrivateKey(pem); } catch { fail(`unreadable existing RSA key: ${path}`); }
    if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048) fail(`invalid RSA key: ${path}`);
    const publicKey = createPublicKey(key), challenge = randomBytes(32);
    if (!verify('RSA-SHA256', challenge, publicKey, sign('RSA-SHA256', challenge, key))) fail('key self-check failed');
    return { pem, fingerprint: fingerprint(publicKey), publicKey };
  } finally { await handle.close(); }
}

async function existingKey(path) {
  try { return await inspectKey(path); } catch (error) { if (missing(error)) return null; throw error; }
}

// Set a protected ACL with exactly the current owner's SID. Never rely on the
// inherited permissions of AppData or the backup disk. No PEM enters a command.
async function ownerOnly(path, directory) {
  if (process.platform !== 'win32') {
    await chmod(path, directory ? 0o700 : 0o600);
    const stat = await lstat(path);
    if ((stat.mode & 0o777) !== (directory ? 0o700 : 0o600)) fail('owner permissions could not be verified');
    return;
  }
  const literal = "'" + path.replaceAll("'", "''") + "'";
  const script = `$ErrorActionPreference='Stop'; $path=${literal};
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User;
    $entry=New-Object IO.${directory ? 'DirectoryInfo' : 'FileInfo'}($path);
    if($entry.GetAccessControl().GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) { throw 'Current user does not own the key path' };
    $acl=New-Object Security.AccessControl.${directory ? 'DirectorySecurity' : 'FileSecurity'};
    $acl.SetAccessRuleProtection($true,$false);
    $rule=New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl',${directory ? "'ContainerInherit,ObjectInherit'" : "'None'"},'None','Allow');
    $acl.AddAccessRule($rule);
    # Use Framework APIs so a pwsh parent's PSModulePath cannot prevent Windows
    # PowerShell from loading the Security module used by Set-Acl/Get-Acl.
    $entry.SetAccessControl($acl); $check=$entry.GetAccessControl();
    $rules=@($check.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]));
    if($check.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value -or
       -not $check.AreAccessRulesProtected -or $rules.Count -ne 1 -or
       $rules[0].IdentityReference.Value -ne $sid.Value -or $rules[0].IsInherited -or
       $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl') { throw 'Owner ACL verification failed' };
    Write-Output 'OWNER_ACL_VERIFIED';`;
  let stdout;
  try { ({ stdout } = await executeFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30000 })); }
  catch { fail(`could not apply and verify owner ACL: ${path}; original source retained`); }
  if (stdout.trim() !== 'OWNER_ACL_VERIFIED') fail('owner ACL verification failed');
}

async function secureCopy(path, original) {
  await noLinks(path, true);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await ownerOnly(dirname(path), true);
  const existing = await existingKey(path);
  if (existing && existing.fingerprint !== original.fingerprint) fail(`destination has a different trust root: ${path}`);
  if (!existing) {
    const handle = await open(path, 'wx', 0o600);
    try { await handle.writeFile(original.pem); await handle.sync(); } finally { await handle.close(); }
  }
  await ownerOnly(path, false);
  const copied = await inspectKey(path);
  if (copied.fingerprint !== original.fingerprint || !copied.pem.equals(original.pem)) fail(`copy differs from existing key: ${path}`);
}

async function verifyFeed(path, publicKey) {
  let raw;
  try { await noLinks(path); raw = await readFile(path, 'utf8'); } catch (error) { if (missing(error)) return false; throw error; }
  let envelope;
  try { envelope = JSON.parse(raw); } catch { fail(`unreadable signed feed: ${path}`); }
  if (envelope.schemaVersion !== 1 || typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string'
      || !verify('RSA-SHA256', Buffer.from(envelope.payload, 'base64'), publicKey, Buffer.from(envelope.signature, 'base64')))
    fail(`existing feed does not verify with the source key: ${path}`);
  return true;
}

export function signingMigrationPaths({ workspace = ownWorkspace, betaWorkspace = workspace + '-正式内测',
  signingRoot = process.env.APPDATA && join(process.env.APPDATA, 'ZooSigning'), backupRoot = 'D:/zoo-backups/signing', sites = siteNames } = {}) {
  if (!signingRoot) fail('set APPDATA or provide --signing-root');
  const roots = [resolve(workspace), resolve(betaWorkspace)];
  signingRoot = resolve(signingRoot); backupRoot = resolve(backupRoot);
  if (roots.some(root => inside(signingRoot, root) || inside(backupRoot, root))
      || roots.some(root => inside(root, signingRoot) || inside(root, backupRoot))
      || inside(signingRoot, backupRoot) || inside(backupRoot, signingRoot)
      || signingRoot === dirname(signingRoot) || backupRoot === dirname(backupRoot)) fail('signing and backup roots must be separate paths outside both workspaces');
  if (!Array.isArray(sites) || !sites.length || new Set(sites).size !== sites.length || sites.some(site => !siteNames.includes(site))) fail('unknown or duplicate site');
  const definitions = {
    'main-companion': { root: roots[0], key: 'data/companion-update-signing/private-key.pem',
      feeds: ['data/companion-updates/stable.json', 'data/live-test/companion-updates/stable.json'] },
    'main-formal-beta': { root: roots[0], key: 'data/formal-beta/update-signing/private-key.pem', feeds: ['data/formal-beta/companion-updates/stable.json'] },
    'formal-beta': { root: roots[1], key: 'data/formal-beta/update-signing/private-key.pem', feeds: ['data/formal-beta/companion-updates/stable.json'] }
  };
  return sites.map(site => ({ site, source: join(definitions[site].root, definitions[site].key),
    destination: join(signingRoot, site, 'private-key.pem'), backupDirectory: join(backupRoot, site),
    feeds: definitions[site].feeds.map(path => join(definitions[site].root, path)) }));
}

export async function migrateSigningKeys(options = {}) {
  const plans = signingMigrationPaths(options), preflight = [];
  // Validate every trust root before mutating any source, including conflicts.
  for (const plan of plans) {
    await noLinks(plan.destination, true); await noLinks(plan.backupDirectory, true);
    const source = await existingKey(plan.source), destination = await existingKey(plan.destination);
    if (!source && !destination) fail(`original key and migrated copy both missing: ${plan.site}`);
    if (source && destination && (!source.pem.equals(destination.pem) || source.fingerprint !== destination.fingerprint)) fail(`destination conflicts with source: ${plan.site}`);
    const key = source ?? destination;
    const verifiedFeeds = [];
    for (const path of plan.feeds) if (await verifyFeed(path, key.publicKey)) verifiedFeeds.push(path);
    if (!verifiedFeeds.length) fail(`no existing signed feed proves the trust root: ${plan.site}`);
    const backup = join(plan.backupDirectory, key.fingerprint, 'private-key.pem');
    const oldBackup = await existingKey(backup);
    if (oldBackup && !oldBackup.pem.equals(key.pem)) fail(`backup conflicts with source: ${plan.site}`);
    preflight.push({ plan, source, key, backup, verifiedFeeds });
  }
  const result = [];
  for (const { plan, source, key, backup, verifiedFeeds } of preflight) {
    if (options.execute === true) {
      await secureCopy(plan.destination, key);
      // Secure both backup ancestors; the local-disk backup is not offline.
      await mkdir(plan.backupDirectory, { recursive: true, mode: 0o700 });
      await ownerOnly(plan.backupDirectory, true);
      await secureCopy(backup, key);
      const current = await inspectKey(plan.destination), saved = await inspectKey(backup);
      if (current.fingerprint !== key.fingerprint || saved.fingerprint !== key.fingerprint) fail('final verification failed; source retained');
      if (source) {
        // Re-read immediately before deletion to catch a changed source.
        const original = await inspectKey(plan.source);
        if (!original.pem.equals(key.pem)) fail('source changed; retained for investigation');
        await rm(plan.source);
      }
    }
    result.push({ site: plan.site, source: plan.source, destination: plan.destination, backup,
      publicKeySha256: key.fingerprint, verifiedFeeds, sourceRemoved: options.execute === true && !!source,
      alreadyMigrated: !source, ownerPermissionsVerified: options.execute === true });
  }
  return { dryRun: options.execute !== true, keys: result, offlineBackup: 'pending: copy to USB or a password manager; D: is a local backup only',
    environment: 'No persistent environment variables changed. Bind each command to its own site key.' };
}

export function parseSigningMigrationArguments(argv) {
  const options = {}, names = { workspace: 'workspace', 'beta-workspace': 'betaWorkspace', 'signing-root': 'signingRoot', 'backup-root': 'backupRoot' };
  const seen = new Set();
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index].replace(/^--/, '');
    if (!argv[index].startsWith('--') || seen.has(name)) fail('invalid or duplicate argument');
    seen.add(name);
    if (name === 'execute' || name === 'dry-run') {
      if (seen.has(name === 'execute' ? 'dry-run' : 'execute')) fail('choose --execute or --dry-run');
      options.execute = name === 'execute';
    } else if (names[name] || name === 'site') {
      const value = argv[++index];
      if (!value?.trim() || value.startsWith('--')) fail('missing argument value');
      if (name === 'site') options.sites = [value]; else options[names[name]] = value;
    } else fail('unknown argument');
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await migrateSigningKeys(parseSigningMigrationArguments(process.argv.slice(2))), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
