import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { access, lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repositoryRoot, workRoot } from './work-root.mjs';

export function inside(root, path) {
  const part = relative(root, path);
  return part === '' || (!part.startsWith(`..${sep}`) && part !== '..' && !isAbsolute(part));
}

export async function assertSafePath(path, boundary) {
  if (!isAbsolute(path) || !isAbsolute(boundary) || !inside(boundary, path)) throw new Error(`Path outside absolute boundary: ${path}`);
  for (let cursor = path;; cursor = dirname(cursor)) {
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink() || (info.isFile() && info.nlink > 1)) throw new Error(`Refusing link: ${cursor}`);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (dirname(cursor) === cursor) break;
  }
}

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function inventory(path, boundary, hash = false) {
  const items = [];
  async function visit(target) {
    await assertSafePath(target, boundary);
    const info = await lstat(target);
    if (!info.isDirectory() && !info.isFile()) throw new Error(`Refusing special file: ${target}`);
    const item = { path: relative(path, target).replaceAll('\\', '/'), directory: info.isDirectory(), size: info.size, mtimeMs: info.mtimeMs, ino: String(info.ino) };
    if (hash && info.isFile()) item.sha256 = await digest(target);
    items.push(item);
    if (info.isDirectory()) for (const name of (await readdir(target)).sort()) await visit(join(target, name));
  }
  await visit(path);
  return items;
}

const moveNames = new Set(['work', 'outputs', 'test-output-1007.log']);
const rootLog = /^\.test-results[^/\\]*\.log$/;
const productName = name => moveNames.has(name) || rootLog.test(name);

async function verifyWorkspace(workspace) {
  await assertSafePath(workspace, workspace);
  await Promise.all(['AGENTS.md', 'package.json'].map(name => readFile(join(workspace, name))));
}

function summary(items) {
  return { files: items.filter(item => !item.directory).length, bytes: items.filter(item => !item.directory).reduce((total, item) => total + item.size, 0), newestMtime: Math.max(...items.map(item => item.mtimeMs)) };
}

export async function planWorkProducts({ workspace, externalRoot, mode = 'move', days = 30, now = Date.now() }) {
  if (!isAbsolute(workspace) || !isAbsolute(externalRoot)) throw new Error('Workspace and external root must be absolute.');
  workspace = resolve(workspace); externalRoot = resolve(externalRoot);
  if (inside(workspace, externalRoot) || inside(externalRoot, workspace)) throw new Error('Workspace and external root must be disjoint.');
  await verifyWorkspace(workspace);
  await assertSafePath(externalRoot, externalRoot);
  const destinationRoot = join(externalRoot, 'workspaces', basename(workspace));
  const plans = [];
  if (mode === 'move') {
    const tracked = execFileSync('git', ['-C', workspace, 'ls-files', '-z'], { encoding: 'utf8', windowsHide: true }).split('\0');
    for (const name of (await readdir(workspace)).sort().filter(productName)) {
      if (tracked.some(file => file === name || file.startsWith(`${name}/`))) throw new Error(`Refusing tracked product tree: ${name}`);
      const source = join(workspace, name), destination = join(destinationRoot, name);
      await assertSafePath(destination, externalRoot);
      try { await lstat(destination); throw new Error(`Destination already exists: ${destination}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const items = await inventory(source, workspace);
      plans.push({ source, destination, ...summary(items), items });
    }
  } else if (mode === 'archive') {
    const cutoff = now - days * 86400000;
    for (const category of ['work', 'outputs']) {
      const parent = join(destinationRoot, category);
      await assertSafePath(parent, externalRoot);
      let names;
      try { names = await readdir(parent); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      for (const name of names.sort()) {
        const source = join(parent, name), items = await inventory(source, externalRoot);
        const details = summary(items);
        if (!items[0].directory || details.newestMtime > cutoff) continue;
        const destination = join(externalRoot, 'archives', basename(workspace), category, `${name}-${new Date(now).toISOString().replace(/[:.]/g, '-')}.zip`);
        await assertSafePath(destination, externalRoot);
        plans.push({ source, destination, ...details, items });
      }
    }
  } else throw new Error('Mode must be move or archive.');
  return { version: 1, mode, workspace, externalRoot, createdAt: new Date(now).toISOString(), days, plans };
}

// Python's standard library provides ZIP64, streaming verification and CRC checks
// without adding a project dependency. Neither this helper nor dry-run extracts.
const zipProgram = String.raw`
import hashlib, json, os, stat, sys, zipfile
request=json.load(sys.stdin)
source=request['source']; destination=request['destination']; records=request['items']
def safe(path):
    cursor=os.path.abspath(path)
    while True:
        if os.path.lexists(cursor):
            info=os.lstat(cursor)
            if stat.S_ISLNK(info.st_mode) or getattr(info,'st_file_attributes',0)&0x400 or (stat.S_ISREG(info.st_mode) and info.st_nlink>1): raise RuntimeError('Refusing link: '+cursor)
        parent=os.path.dirname(cursor)
        if parent==cursor: break
        cursor=parent
def digest(stream):
    value=hashlib.sha256()
    for block in iter(lambda:stream.read(1024*1024),b''): value.update(block)
    return value.hexdigest()
safe(source); safe(destination)
with zipfile.ZipFile(destination,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as archive:
    for record in records:
        path=os.path.join(source,*record['path'].split('/')) if record['path'] else source
        safe(path)
        if not record['path']: continue
        archive.write(path,record['path']+('/' if record['directory'] else ''))
with zipfile.ZipFile(destination) as archive:
    expected={record['path']+('/' if record['directory'] else ''):record for record in records if record['path']}
    if len(archive.infolist())!=len(expected) or set(archive.namelist())!=set(expected): raise RuntimeError('ZIP inventory mismatch')
    for info in archive.infolist():
        record=expected[info.filename]
        if not record['directory']:
            with archive.open(info) as stream:
                if digest(stream)!=record['sha256']: raise RuntimeError('ZIP SHA256 mismatch: '+info.filename)
    if archive.testzip() is not None: raise RuntimeError('ZIP CRC mismatch')
print('Verified ZIP inventory, streamed SHA256 and CRC.')
`;

async function createVerifiedZip(plan) {
  const executable = process.env.ZOO_ARCHIVE_PYTHON || (process.platform === 'win32' ? 'python.exe' : 'python3');
  await new Promise((done, reject) => {
    const child = spawn(executable, ['-c', zipProgram], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? done() : reject(new Error(`ZIP creation/verification failed (${code}): ${output}`)));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(plan));
  });
}

export async function executePlan(report, { removeVerifiedSource = false } = {}) {
  await verifyWorkspace(report.workspace);
  await assertSafePath(report.externalRoot, report.externalRoot);
  // A plan is created in this process; persisted JSON is evidence, never executed.
  for (const plan of report.plans) {
    const boundary = report.mode === 'move' ? report.workspace : report.externalRoot;
    if (JSON.stringify(await inventory(plan.source, boundary)) !== JSON.stringify(plan.items)) throw new Error(`Source changed since preflight: ${plan.source}`);
  }
  const reports = join(report.externalRoot, 'manifests');
  await assertSafePath(reports, report.externalRoot);
  await mkdir(reports, { recursive: true });
  const reportPath = join(reports, `${basename(report.workspace)}-${report.mode}-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.json`);
  const save = () => writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'w' });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  for (const plan of report.plans) {
    await assertSafePath(plan.source, report.mode === 'move' ? report.workspace : report.externalRoot);
    await assertSafePath(plan.destination, report.externalRoot);
    try { await lstat(plan.destination); throw new Error(`Destination already exists: ${plan.destination}`); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await mkdir(dirname(plan.destination), { recursive: true });
    if (report.mode === 'move') {
      // No cross-volume copy/delete fallback. EXDEV leaves the source intact.
      if (JSON.stringify(await inventory(plan.source, report.workspace)) !== JSON.stringify(plan.items)) throw new Error(`Source changed before move: ${plan.source}`);
      await rename(plan.source, plan.destination);
      plan.status = 'moved';
    } else {
      plan.items = await inventory(plan.source, report.externalRoot, true);
      await createVerifiedZip(plan);
      if (JSON.stringify(await inventory(plan.source, report.externalRoot, true)) !== JSON.stringify(plan.items)) throw new Error(`Source changed during archive; retaining it: ${plan.source}`);
      plan.archiveSha256 = await digest(plan.destination);
      plan.status = 'verified-archive-source-retained';
      // Persist verification before any source deletion. A crash remains auditable.
      await save();
      if (removeVerifiedSource) {
        for (const item of [...plan.items].reverse()) {
          const target = join(plan.source, item.path);
          await assertSafePath(target, report.externalRoot);
          if (item.directory) await rmdir(target);
          else {
            if (await digest(target) !== item.sha256) throw new Error(`Source changed before removal: ${target}`);
            await unlink(target);
          }
        }
        plan.status = 'verified-archive-source-removed';
      }
    }
    await save();
  }
  report.completed = true;
  await save();
  return reportPath;
}

async function main() {
  const options = { workspace: repositoryRoot, externalRoot: workRoot(), mode: 'move', days: 30 };
  let apply = false, dryRun = false, removeVerifiedSource = false, allWorkspaces = false;
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--remove-verified-source') removeVerifiedSource = true;
    else if (arg === '--all-workspaces') allWorkspaces = true;
    else if (['--workspace', '--external-root', '--mode', '--days'].includes(arg)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing value: ${arg}`);
      options[{ '--workspace': 'workspace', '--external-root': 'externalRoot', '--mode': 'mode', '--days': 'days' }[arg]] = arg === '--days' ? Number(value) : value;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (!options.externalRoot) throw new Error('Specify an absolute --external-root on this platform.');
  if (apply && dryRun) throw new Error('Choose --apply or --dry-run.');
  if (!Number.isInteger(options.days) || options.days < 30) throw new Error('Archive age must be an integer of at least 30 days.');
  if (removeVerifiedSource && options.mode !== 'archive') throw new Error('--remove-verified-source requires --mode archive.');
  if (allWorkspaces && args.includes('--workspace')) throw new Error('Choose --workspace or --all-workspaces.');
  // The scheduled task covers the main site and its sibling beta workspace.
  const mainWorkspace = repositoryRoot.endsWith('-正式内测') ? repositoryRoot.slice(0, -'-正式内测'.length) : repositoryRoot;
  const workspaces = allWorkspaces ? [mainWorkspace, mainWorkspace + '-正式内测'] : [options.workspace];
  const logRoot = join(options.externalRoot, 'logs', 'archives');
  for (const workspace of workspaces) {
    await access(join(workspace, 'AGENTS.md')).catch(() => { throw new Error(`Archive workspace is unavailable: ${workspace}`); });
    const report = await planWorkProducts({ ...options, workspace });
    const lines = [JSON.stringify({ ...report, plans: report.plans.map(({ items, ...plan }) => plan), dryRun: !apply }, null, 2)];
    if (apply) lines.push(`Evidence manifest: ${await executePlan(report, { removeVerifiedSource })}`);
    else lines.push('DRY RUN: no files or directories changed. No archive created.');
    console.log(lines.join('\n'));
    if (apply && allWorkspaces) {
      await mkdir(logRoot, { recursive: true });
      const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('Z', '');
      await writeFile(join(logRoot, `${stamp}-${basename(workspace)}.log`), lines.join('\n') + '\n', { flag: 'wx' });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
