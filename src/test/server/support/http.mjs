import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { createServer } from '#server/server.mjs';
import { openRoomStore } from '#server/http/room-store.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { seedObservationSources } from '#test/server/support/observation-fixtures.mjs';
import { observationDocuments } from '#test/server/support/engine.mjs';
import { temporaryRoot } from '#server/paths.mjs';

export async function httpFixture(t, scenario, { authenticated = false, options = {} } = {}) {
  const root = join(temporaryRoot, 'tmp', 'beta-guard-http');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'case-'));
  const dataFile = join(directory, 'rooms.json');
  // This is persistence of a state reached entirely by public actions, not a
  // fabricated business structure or a production database copy.
  const state = scenario.engine.serialize();
  await writeFile(dataFile, JSON.stringify(state));
  const sources = observationDocuments(scenario.engine);
  if (sources.length) {
    const store = openRoomStore(options.sqliteFile ?? `${dataFile}.sqlite`, state);
    try {
      const repository = createObservationRepository({ db: store.db });
      repository.persistReferences(seedObservationSources(repository, sources));
    } finally { store.db.close(); }
  }
  const server = await createServer({ dataFile, authEnabled: authenticated, mengConfig: null, presenceGraceMs: 0, ...options });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeEventStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    if (!resolve(directory).startsWith(resolve(root) + sep)) throw new Error('Test cleanup escaped its own root');
    await rm(directory, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cookies = new Map();
  async function request(path, { actor, body, cookie } = {}) {
    cookie ??= cookies.get(actor?.name);
    const response = await fetch(origin + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { ...(actor ? { Authorization: `Bearer ${actor.token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json();
    return { status: response.status, data, cookie: response.headers.getSetCookie().find(value => value.startsWith('zoo_account='))?.split(';')[0] };
  }
  const id = scenario.roomId;
  async function view(actor) {
    const r = await request(`/api/rooms/${id}`, { actor });
    assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.room;
  }
  async function act(type, payload = {}, actor = scenario.judge) {
    const room = await view(actor);
    return request(`/api/rooms/${id}/actions`, { actor, body: { ...payload, type, revision: room.display.revision } });
  }
  async function register(actor, inviteCode) {
    const bootstrap = inviteCode ?? JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8')).code;
    const r = await request('/api/auth/register', { body: { name: actor.name, password: 'Guard-Http-2026-Strong!', inviteCode: bootstrap } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    cookies.set(actor.name, r.cookie);
    return r.data.account;
  }
  return { server, request, view, act, directory, register };
}
