import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { constants, createBrotliCompress } from 'node:zlib';

const clone = value => structuredClone(value);

function playerKey(player) {
  const id = player?.playerId;
  if (typeof id === 'string' && id.length) return `s:${id}`;
  if (Number.isFinite(id)) return `n:${id}`;
  throw new Error('player_snapshot playerId is missing');
}

function sortedPlayers(players) {
  return [...players.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, value]) => clone(value));
}

function playerChange(player) {
  const set = { ...clone(player) };
  delete set.playerId;
  return { playerId: player.playerId, set, unset: [] };
}

export function createIngestStreamEncoder({ baselinePlayers = [], epochFactory = () => randomBytes(16).toString('hex') } = {}) {
  const players = new Map(baselinePlayers.map(player => [playerKey(player), clone(player)]));
  let stream = null, output = [], emitted = 0, epoch = null, chunk = 64;

  function startEpoch() {
    stream?.destroy();
    stream = createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    output = []; emitted = 0; epoch = epochFactory(); chunk = 0;
    stream.on('data', value => output.push(value));
  }

  function deltaEvent(event) {
    if (event?.kind !== 'player_snapshot' || !Array.isArray(event.payload?.players)) return clone(event);
    const current = event.payload.players.map(player => [playerKey(player), clone(player)]);
    const full = current.some(([key]) => !players.has(key));
    let changes;
    if (full) {
      for (const [key, value] of current) players.set(key, value);
      changes = sortedPlayers(players).map(playerChange);
    } else {
      changes = current.map(([key, value]) => {
        const previous = players.get(key);
        const set = {};
        for (const [name, item] of Object.entries(value)) {
          if (name !== 'playerId' && !isDeepStrictEqual(previous?.[name], item)) set[name] = clone(item);
        }
        const unset = previous == null ? [] : Object.keys(previous)
          .filter(name => name !== 'playerId' && !Object.hasOwn(value, name));
        players.set(key, value);
        return { playerId: value.playerId, set, unset };
      });
    }
    const payload = clone(event.payload);
    delete payload.players;
    payload.stateDelta = { key: 'players', full, players: changes };
    return { ...clone(event), payload };
  }

  async function encode({ captureId, firstSeq, events }) {
    if (!captureId || !Number.isSafeInteger(firstSeq) || firstSeq < 1 || !Array.isArray(events) || !events.length)
      throw new Error('captureId, positive firstSeq, and events are required');
    if (chunk >= 64) startEpoch();
    const reset = chunk === 0, preFrameBaseline = sortedPlayers(players);
    const transformed = events.map(deltaEvent);
    const frame = { schema: 2, captureId, firstSeq, lastSeq: firstSeq + events.length - 1,
      stateEncoding: 'state-delta-v1', events: transformed };
    if (reset) frame.stateBaselines = { players: preFrameBaseline };
    const before = emitted;
    await new Promise((resolve, reject) => {
      stream.write(JSON.stringify(frame), error => {
        if (error) return reject(error);
        stream.flush(constants.BROTLI_OPERATION_FLUSH, flushError => flushError ? reject(flushError) : resolve());
      });
    });
    const all = Buffer.concat(output);
    if (all.length <= before) throw new Error('Brotli stream emitted no chunk bytes');
    emitted = all.length;
    const result = { body: all.subarray(before), epoch, chunk, reset, frame,
      baselinePlayers: sortedPlayers(players) };
    chunk++;
    return result;
  }

  return { encode, snapshot: () => sortedPlayers(players), close: () => stream?.destroy() };
}

export function streamHeaders(encoded) {
  return { 'content-type': 'application/octet-stream', 'x-ingest-codec': 'br-stream-v1',
    'x-ingest-epoch': encoded.epoch, 'x-ingest-chunk': String(encoded.chunk),
    ...(encoded.reset ? { 'x-ingest-reset': '1' } : {}) };
}
