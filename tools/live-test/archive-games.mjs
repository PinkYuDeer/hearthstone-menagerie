import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CREATE = /\bCREATE_GAME\s*$/;
const COMPLETE = /\btag=STATE\s+value=COMPLETE\b/;
const TURN = /\bEntity=GameEntity\s+tag=TURN\s+value=(\d+)\b/;
const RECONNECT = /\b(?:RECONNECT(?:ED|ING)?|CONNECTION_LOST|DISCONNECT(?:ED)?)\b/i;
const VISIBILITY = 'Local client Power.log only. A complete local game does not establish complete observation of the other seven players after the local player exits.';
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const now = () => new Date().toISOString();
const clockOf = (line) => /^\S\s+(\d\d:\d\d:\d\d\.\d+)/.exec(line)?.[1] ?? null;
// NTFS can change creation time when a renamed file replaces a recently deleted name.
// Keep file IDs as BigInt strings: Windows IDs can exceed Number.MAX_SAFE_INTEGER.
const identity = (stat) => `${stat.dev}:${stat.ino}`;
const writeJson = (file, value) => {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
};

export function inspectLog(bytes) {
  let offset = 0, lineNumber = 0;
  const starts = new Map(), ends = [], turns = [], reconnects = [];
  while (offset < bytes.length) {
    let end = bytes.indexOf(10, offset);
    if (end < 0) end = bytes.length - 1;
    const line = bytes.subarray(offset, end + 1).toString('utf8').trimEnd();
    lineNumber++;
    const point = { line: lineNumber, byteOffset: offset, logTime: clockOf(line) };
    if (CREATE.test(line)) {
      const key = clockOf(line) ?? `line-${lineNumber}`;
      if (!starts.has(key)) starts.set(key, { ...point, streams: 1 });
      else starts.get(key).streams++;
    }
    if (COMPLETE.test(line)) ends.push(point);
    const turn = TURN.exec(line);
    if (turn) turns.push({ ...point, turn: Number(turn[1]) });
    if (RECONNECT.test(line)) reconnects.push(point);
    offset = end + 1;
  }
  const turnValues = [...new Set(turns.map((t) => t.turn))];
  const missingTurns = turnValues.length ? Array.from({ length: Math.max(...turnValues) }, (_, i) => i + 1).filter((v) => !turnValues.includes(v)) : [];
  return {
    byteLength: bytes.length, sha256: sha(bytes), lineCount: lineNumber,
    createGameCount: starts.size, createGameEvents: [...starts.values()],
    stateCompleteCount: ends.length, stateCompleteEvents: ends,
    turnValues, firstTurn: turns[0] ?? null, lastTurn: turns.at(-1) ?? null, missingTurns,
    reconnectMarkerCount: reconnects.length, reconnectMarkers: reconnects,
    fileTailComplete: bytes.length === 0 || bytes.at(-1) === 10,
    localGameComplete: starts.size === 1 && ends.length > 0 && ends.at(-1).byteOffset > [...starts.values()][0].byteOffset && missingTurns.length === 0 && reconnects.length === 0 && (bytes.length === 0 || bytes.at(-1) === 10),
    visibility: VISIBILITY,
    assessmentLimit: 'Boundary, turn continuity, reconnect markers, and newline checks can detect some gaps; they do not prove that the game client emitted every event.'
  };
}

export class GameArchive {
  constructor({ runDir, maxGames = 3, startedAt = now() }) {
    this.runDir = path.resolve(runDir);
    fs.mkdirSync(this.runDir, { recursive: true });
    this.active = null;
    this.seenCreates = new Set();
    this.manifest = {
      version: 1, runDir: this.runDir, startedAt, updatedAt: now(),
      status: 'waiting_for_new_create_game', maxGames, completedGames: 0,
      scope: 'Explicitly authorized local raw-log retention for the next consecutive games only; no uploads.',
      visibility: VISIBILITY, games: [], sourceEvents: []
    };
    this.persist();
  }
  persist() {
    this.manifest.updatedAt = now();
    writeJson(path.join(this.runDir, 'manifest.json'), this.manifest);
  }
  sourceEvent(event) {
    this.manifest.sourceEvents.push({ observedAt: now(), ...event });
    if (event.breaksContinuity && this.active && (!event.sourceIdentity || this.active.sources.some((s) => s.identity === event.sourceIdentity))) this.active.gaps.push({ observedAt: now(), ...event });
    this.persist();
  }
  ingest(raw, source) {
    const line = raw.toString('utf8').trimEnd();
    if (CREATE.test(line)) {
      const key = `${source.session}:${clockOf(line) ?? sha(raw)}`;
      if (!this.seenCreates.has(key)) {
        this.seenCreates.add(key);
        if (this.active) this.finish('next_create_game');
        if (this.manifest.games.length >= this.manifest.maxGames) return false;
        const number = this.manifest.games.length + 1;
        const record = {
          number, file: `game-${String(number).padStart(2, '0')}.Power.log`,
          status: 'capturing', startedAt: now(), createGameLogTime: clockOf(line),
          endedAt: null, stateCompleteObservedAt: null, localGameComplete: false,
          gaps: [], byteLength: 0, sources: [], visibility: VISIBILITY
        };
        this.manifest.games.push(record);
        this.active = record;
        fs.writeFileSync(path.join(this.runDir, record.file), '');
        this.manifest.status = 'capturing';
        this.persist();
      }
    }
    if (!this.active) return true;
    fs.appendFileSync(path.join(this.runDir, this.active.file), raw);
    this.active.byteLength += raw.length;
    this.active.lastAppendAt = now();
    const sourceKey = `${source.path}:${source.identity}`;
    let segment = this.active.sources.find((s) => s.key === sourceKey);
    if (!segment) {
      segment = { key: sourceKey, path: source.path, identity: source.identity, firstByteOffset: source.offset, lastByteOffsetExclusive: source.offset + raw.length };
      this.active.sources.push(segment);
    } else segment.lastByteOffsetExclusive = source.offset + raw.length;
    if (COMPLETE.test(line)) {
      this.active.stateCompleteObservedAt = now();
      this.active.stateCompleteLogTime = clockOf(line);
      this.persist();
    }
    return true;
  }
  finish(reason) {
    if (!this.active) return;
    const record = this.active;
    const audit = inspectLog(fs.readFileSync(path.join(this.runDir, record.file)));
    Object.assign(record, audit, {
      endedAt: now(), endReason: reason,
      localGameComplete: audit.localGameComplete && record.gaps.length === 0,
      status: audit.localGameComplete && record.gaps.length === 0 ? 'complete_local_game' : 'incomplete_or_uncertain'
    });
    this.active = null;
    this.manifest.completedGames = this.manifest.games.filter((g) => g.localGameComplete).length;
    this.persist();
  }
}

function listSessions(logsRoot) {
  return fs.readdirSync(logsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^Hearthstone_/.test(d.name))
    .map((d) => path.join(logsRoot, d.name)).sort();
}

export class LogFollower {
  constructor({ logsRoot, checkpoint, archive }) {
    this.logsRoot = path.resolve(logsRoot);
    this.archive = archive;
    this.initialSessions = new Set((checkpoint.initialSessions ?? []).map((p) => path.resolve(p)));
    this.latestSession = path.resolve(checkpoint.latestSession);
    this.cursors = checkpoint.cursors ?? [];
    this.streams = new Map();
    this.pathIdentities = new Map();
    this.initializedPaths = new Set();
    this.started = false;
  }
  initialOffset(file, stat) {
    if (this.initializedPaths.has(file)) return 0;
    this.initializedPaths.add(file);
    const initial = this.cursors.find((c) => path.resolve(c.path) === file);
    if (!initial) return 0;
    // The frozen baseline also lets a late-starting follower distinguish an overwritten old log.
    if (this.archive.manifest.baseline?.sourcePath && path.resolve(this.archive.manifest.baseline.sourcePath) === file) {
      const base = fs.readFileSync(path.join(this.archive.runDir, this.archive.manifest.baseline.file));
      if (stat.size < base.length) return 0;
      const probe = Buffer.alloc(Math.min(base.length, 4096));
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, probe, 0, probe.length, base.length - probe.length); } finally { fs.closeSync(fd); }
      if (!probe.equals(base.subarray(base.length - probe.length))) return 0;
    }
    return Math.min(initial.length, stat.size);
  }
  poll() {
    try { return this.pollOnce(); }
    catch (error) {
      // A rename can happen between directory discovery, stat, and open. Retry the
      // next poll; an actually lost stream is assessed by source_disappeared.
      if (!['ENOENT', 'EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      this.archive.sourceEvent({ kind: 'source_poll_retry', code: error.code, path: error.path ?? null, breaksContinuity: false });
      return true;
    }
  }
  pollOnce() {
    const sessions = listSessions(this.logsRoot).filter((s) => s === this.latestSession || !this.initialSessions.has(s));
    const visible = new Set();
    for (const session of sessions) {
      // Old first preserves the final bytes of the previous game before the replacement's CREATE_GAME.
      for (const name of ['Power_old.log', 'Power.log']) {
        const file = path.join(session, name);
        let stat;
        try {
          const exact = fs.statSync(file, { bigint: true });
          stat = { dev: exact.dev, ino: exact.ino, size: Number(exact.size) };
        } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
        let id = `${session}:${identity(stat)}`;
        const previous = this.pathIdentities.get(file);
        this.pathIdentities.set(file, id);
        visible.add(id);
        let stream = this.streams.get(id);
        if (!stream) {
          let offset = this.initialOffset(file, stat);
          const duplicate = offset === 0 ? this.findCopiedStream(file, stat, session) : null;
          if (duplicate) offset = duplicate.offset;
          stream = { id, file, session, offset, pending: duplicate ? Buffer.from(duplicate.pending) : Buffer.alloc(0), anchor: null, prefix: null, copiedFromIdentity: duplicate?.id ?? null };
          this.streams.set(id, stream);
          this.archive.sourceEvent({ kind: 'source_opened', path: file, identity: id, byteOffset: offset, historicalBytesSkipped: offset, copiedFromIdentity: duplicate?.id ?? null });
        } else stream.file = file;
        if (previous && previous !== id && this.streams.get(previous)?.pending.length) {
          this.archive.sourceEvent({ kind: 'replacement_with_partial_line', path: file, sourceIdentity: previous, breaksContinuity: true });
        }
        const fd = fs.openSync(file, 'r');
        try {
          const opened = fs.fstatSync(fd, { bigint: true });
          if (identity(opened) !== identity(stat)) continue;
          stat.size = Number(opened.size);
          if (stat.size < stream.offset || (stream.anchor && !this.anchorMatches(fd, stream))) {
            const preservedCopy = [...this.streams.values()].find((s) => s.copiedFromIdentity === id && visible.has(s.id) && s.offset >= stream.offset);
            this.archive.sourceEvent({ kind: 'source_truncated_or_rewritten', path: file, sourceIdentity: id, previousByteOffset: stream.offset, preservedCopyIdentity: preservedCopy?.id ?? null, breaksContinuity: !preservedCopy });
            stream.offset = 0;
            stream.pending = Buffer.alloc(0);
            stream.anchor = null;
            stream.prefix = null;
          }
          if (!stream.prefix && stat.size) {
            stream.prefix = Buffer.alloc(Math.min(stat.size, 256));
            fs.readSync(fd, stream.prefix, 0, stream.prefix.length, 0);
          }
          if (!stream.anchor && stream.offset) {
            stream.anchor = Buffer.alloc(Math.min(stream.offset, 256));
            fs.readSync(fd, stream.anchor, 0, stream.anchor.length, stream.offset - stream.anchor.length);
          }
          while (stream.offset < stat.size) {
            const chunk = Buffer.alloc(Math.min(stat.size - stream.offset, 4 * 1024 * 1024));
            const count = fs.readSync(fd, chunk, 0, chunk.length, stream.offset);
            if (!count) break;
            const beforeOffset = stream.offset;
            stream.offset += count;
            const bytes = Buffer.concat([stream.pending, chunk.subarray(0, count)]);
            const baseOffset = beforeOffset - stream.pending.length;
            let start = 0, newline;
            while ((newline = bytes.indexOf(10, start)) >= 0) {
              const keepGoing = this.archive.ingest(bytes.subarray(start, newline + 1), { session, path: file, identity: id, offset: baseOffset + start });
              start = newline + 1;
              if (!keepGoing) return false;
            }
            stream.pending = Buffer.from(bytes.subarray(start));
            stream.anchor = chunk.subarray(Math.max(0, count - 256), count);
          }
        } finally { fs.closeSync(fd); }
      }
    }
    for (const [id, stream] of this.streams) {
      if (this.started && !visible.has(id) && !stream.disappeared) {
        stream.disappeared = true;
        this.archive.sourceEvent({ kind: 'source_disappeared', path: stream.file, sourceIdentity: id, consumedBytes: stream.offset, pendingBytes: stream.pending.length, breaksContinuity: true });
      }
      if (visible.has(id)) stream.disappeared = false;
    }
    this.started = true;
    if (this.archive.active) this.archive.persist();
    return true;
  }
  findCopiedStream(file, stat, session) {
    const fd = fs.openSync(file, 'r');
    try {
      for (const stream of this.streams.values()) {
        if (stream.session !== session || !stream.prefix?.length || !stream.anchor || !stream.offset || stat.size < stream.offset) continue;
        const prefix = Buffer.alloc(stream.prefix.length);
        fs.readSync(fd, prefix, 0, prefix.length, 0);
        if (prefix.equals(stream.prefix) && this.anchorMatches(fd, stream)) return stream;
      }
    } finally { fs.closeSync(fd); }
    return null;
  }
  anchorMatches(fd, stream) {
    const bytes = Buffer.alloc(stream.anchor.length);
    const count = fs.readSync(fd, bytes, 0, bytes.length, stream.offset - bytes.length);
    return count === bytes.length && bytes.equals(stream.anchor);
  }
  flushPartial() {
    for (const stream of this.streams.values()) {
      if (stream.pending.length && this.archive.active) {
        this.archive.ingest(stream.pending, { session: stream.session, path: stream.file, identity: stream.id, offset: stream.offset - stream.pending.length });
        stream.pending = Buffer.alloc(0);
      }
    }
  }
}

function argsOf(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!args[i]?.startsWith('--') || !args[i + 1]) throw new Error('Use --name value arguments.');
    out[args[i].slice(2)] = args[i + 1];
  }
  return out;
}

export async function main(args = process.argv.slice(2)) {
  const options = argsOf(args);
  const logsRoot = path.resolve(options['logs-root'] ?? 'C:/Program Files (x86)/Hearthstone/Logs');
  const runDir = path.resolve(options['run-dir'] ?? `data/live-test/saved-games/${now().replace(/[:.]/g, '-')}-three-games`);
  const maxGames = Number(options['max-games'] ?? 3);
  const pollMs = Number(options['poll-ms'] ?? 500);
  const settleMs = Number(options['settle-ms'] ?? 10000);
  const maxHours = Number(options['max-hours'] ?? 8);
  if (!Number.isInteger(maxGames) || maxGames < 1 || maxGames > 3 || pollMs < 50 || !Number.isFinite(pollMs) || settleMs < 0 || !Number.isFinite(settleMs) || !Number.isFinite(maxHours) || maxHours <= 0) throw new Error('Invalid bounded capture options.');
  fs.mkdirSync(runDir, { recursive: true });
  const lockPath = path.join(path.dirname(runDir), '.archive-games.lock');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    let alive = false;
    try { process.kill(lock.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }
    if (alive) throw new Error(`An archive watcher is already running (PID ${lock.pid}).`);
    fs.unlinkSync(lockPath);
  }
  const lockFd = fs.openSync(lockPath, 'wx');
  fs.writeFileSync(lockFd, JSON.stringify({ pid: process.pid, runDir, startedAt: now() }));
  fs.closeSync(lockFd);
  let archive, follower;
  try {
    const checkpointFile = path.join(runDir, 'start-checkpoint.json');
    let checkpoint;
    if (fs.existsSync(checkpointFile)) checkpoint = JSON.parse(fs.readFileSync(checkpointFile, 'utf8').replace(/^\uFEFF/, ''));
    else {
      const sessions = listSessions(logsRoot);
      if (!sessions.length) throw new Error('No Hearthstone log session directory found.');
      const cursors = [];
      for (const session of sessions) for (const name of ['Power_old.log', 'Power.log']) {
        const file = path.join(session, name);
        if (fs.existsSync(file)) cursors.push({ path: file, length: fs.statSync(file).size });
      }
      checkpoint = { version: 1, checkpointAt: now(), logsRoot, initialSessions: sessions, latestSession: sessions.at(-1), cursors };
      writeJson(checkpointFile, checkpoint);
    }
    if (fs.existsSync(path.join(runDir, 'manifest.json'))) throw new Error('This run already has a manifest; use a new run directory to avoid overwriting an archive.');
    archive = new GameArchive({ runDir, maxGames, startedAt: checkpoint.checkpointAt });
    archive.manifest.pid = process.pid;
    archive.manifest.watcherStartedAt = now();
    archive.manifest.logsRoot = logsRoot;
    archive.manifest.pollMs = pollMs;
    archive.manifest.settleMs = settleMs;
    archive.manifest.maxHours = maxHours;
    const baselinePath = options.baseline ?? checkpoint.baselineSnapshot;
    if (baselinePath && fs.existsSync(baselinePath)) {
      const baselineFile = 'baseline-source.Power_old.log';
      if (path.resolve(baselinePath) !== path.join(runDir, baselineFile)) fs.copyFileSync(baselinePath, path.join(runDir, baselineFile));
      archive.manifest.baseline = {
        file: baselineFile, sourcePath: checkpoint.baselineSource ?? options.baseline,
        archivedAt: now(), excludedFromFutureGameCount: true,
        ...inspectLog(fs.readFileSync(path.join(runDir, baselineFile)))
      };
      writeJson(path.join(runDir, 'baseline-audit.json'), archive.manifest.baseline);
    }
    archive.persist();
    follower = new LogFollower({ logsRoot, checkpoint, archive });
    let stopReason;
    const stop = () => { stopReason = 'signal'; };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(JSON.stringify({ event: 'archive_started', pid: process.pid, runDir, startedAt: checkpoint.checkpointAt, maxGames }));
    const deadline = Date.now() + maxHours * 3600000;
    while (!stopReason) {
      if (!follower.poll()) { stopReason = 'bounded_game_limit'; break; }
      const active = archive.active;
      if (archive.manifest.games.length === maxGames && active?.stateCompleteObservedAt && Date.now() - Date.parse(active.lastAppendAt) >= settleMs) { stopReason = 'target_complete_and_settled'; break; }
      if (Date.now() >= deadline) { stopReason = 'time_limit'; break; }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    follower.flushPartial();
    archive.finish(stopReason);
    archive.manifest.status = archive.manifest.completedGames === maxGames ? 'complete' : 'stopped_incomplete';
    archive.manifest.stoppedAt = now();
    archive.manifest.stopReason = stopReason;
    archive.persist();
    console.log(JSON.stringify({ event: 'archive_stopped', status: archive.manifest.status, gameCount: archive.manifest.games.length, completedGames: archive.manifest.completedGames, runDir }));
  } catch (error) {
    if (archive) {
      follower?.flushPartial();
      archive.finish('error');
      archive.manifest.status = 'error';
      archive.manifest.error = error.message;
      archive.persist();
    }
    throw error;
  } finally {
    if (fs.existsSync(lockPath) && JSON.parse(fs.readFileSync(lockPath, 'utf8')).pid === process.pid) fs.unlinkSync(lockPath);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
