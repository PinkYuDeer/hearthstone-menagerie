import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createLiveTestHttp } from '../lib/live-test-http.mjs';
import { BASE_EVENT_KINDS, DETAIL_EVENT_KINDS } from '../lib/capture-plan.mjs';

test('test-room detail subscriptions persist and reach the companion authority without removing referee events', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-capture-plan-'));
  const secret = 'capture-plan-internal-secret-at-least-32bytes';
  const upstream = createHttpServer((request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + secret);
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ roomId: decodeURIComponent(request.url.split('/').at(-1)), streams: [], events: [], totals: {}, lastCursor: '0' }));
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  const options = { dataFile: join(directory, 'rooms.json'), mengConfig: null, platformInternalToken: secret,
    platformAccountCookieName: 'zoo_live_test',
    extension: context => createLiveTestHttp(context, { internalToken: secret,
      platformOrigin: `http://127.0.0.1:${upstream.address().port}` }) };
  let server;
  async function start() {
    server = await createServer(options);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  }
  async function close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  t.after(async () => {
    await close(); upstream.closeAllConnections(); await new Promise(resolve => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  let origin = await start();
  await t.test('isolated collector views load shared rendering and fixed-host art without relaxing room policy', async () => {
    for (const method of ['GET', 'HEAD']) for (const page of ['/live-dev.html', '/collector-render-preview.html']) {
      const preview = await fetch(origin + page, { method });
      assert.equal(preview.status, 200);
      const policy = preview.headers.get('content-security-policy');
      assert.match(policy, /(?:^|; )img-src 'self' https:\/\/art\.hearthstonejson\.com$/);
      assert.match(policy, /connect-src 'self'/);
      assert.match(policy, /(?:^|; )font-src 'self';/);
      assert.doesNotMatch(policy, /unsafe-inline|https:\/\/\*/);
      const roomPage = await fetch(origin + '/live-test.html', { method });
      assert.doesNotMatch(roomPage.headers.get('content-security-policy'), /img-src/);
    }
    for (const asset of ['minion-frame', 'minion-frame-golden', 'minion-frame-taunt', 'minion-frame-taunt-golden', 'minion-legendary', 'minion-legendary-golden',
      'client-frame', 'client-frame-golden', 'client-legendary', 'client-portrait-mask', 'client-portrait-mask-golden',
      'client-taunt', 'client-taunt-golden', 'client-stats', 'client-stats-golden',
      'client-divine-shield', 'client-reborn', 'client-stealth', 'client-reborn-golden', 'client-stealth-golden', 'client-windfury',
      'client-shield-full', 'client-shield-cracks-1', 'client-shield-cracks-2', 'client-timewarp', 'client-hand-lock',
      'client-windfury-curl-1', 'client-windfury-curl-2', 'client-mega-windfury-curl-1', 'client-mega-windfury-curl-2', 'client-dark-gift',
      'native-idle-frame-gold-actual', 'native-idle-frame-gold-ornaments', 'native-idle-elite-normal', 'native-idle-elite-gold',
      'native-idle-portrait-mask-gold', 'native-idle-attack-gold', 'native-idle-health-gold',
      'native-hand-minion-frame-base', 'native-hand-spell-frame-base',
      'native-hand-minion-portrait-mask', 'native-hand-spell-portrait-mask',
      'native-hand-minion-name-banner-cropped', 'native-hand-spell-name-banner-cropped',
      'native-hand-race-banner-cropped', 'native-hand-attack', 'native-hand-health', 'native-tier-flag', 'native-tier-star',
      'combat-frame-golden', 'native-tier-1', 'native-tier-2', 'native-tier-3', 'native-tier-4', 'native-tier-5', 'native-tier-6', 'native-tier-7',
      'native-hand-minion-frame-gold-base-padded', 'native-hand-spell-frame-gold-base-padded',
      'native-hand-minion-portrait-mask-gold-padded', 'native-hand-spell-portrait-mask-gold-padded',
      'native-hand-minion-elite-gold-padded', 'native-hand-minion-name-banner-gold-cropped', 'native-hand-spell-name-banner-gold-cropped',
      'native-hand-minion-elite-normal-padded', 'native-hand-multi-race-banner-normal-cropped', 'native-hand-multi-race-banner-gold-cropped',
      'native-hand-race-banner-gold-cropped', 'native-hand-attack-gold', 'native-hand-health-gold',
      'minion-divine-shield', 'minion-stealth', 'minion-windfury', 'minion-reborn',
      'keyword-deathrattle', 'keyword-poisonous', 'keyword-venomous', 'keyword-lifesteal', 'keyword-rally']) {
      const revision = asset === 'keyword-deathrattle' ? '?v=0eb9c46f' : asset === 'client-hand-lock' ? '?v=20261020-2' : '';
      const image = await fetch(`${origin}/assets/battlegrounds/${asset}.png${revision}`);
      assert.equal(image.status, 200, asset);
      assert.match(image.headers.get('content-type'), /image\/png/);
      assert.match(image.headers.get('cache-control'), /public, max-age=86400/);
      const bytes = new Uint8Array(await image.arrayBuffer());
      assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    }
    for (const asset of ['client-divine-shield', 'client-reborn', 'client-stealth', 'client-reborn-golden', 'client-stealth-golden', 'client-windfury-curl-1', 'client-windfury-curl-2',
      'client-mega-windfury-curl-1', 'client-mega-windfury-curl-2',
      'client-shield-full', 'client-shield-cracks-1', 'client-shield-cracks-2', 'client-dark-gift', 'client-timewarp', 'client-hand-lock']) {
      const image = await fetch(`${origin}/assets/battlegrounds/${asset}.webp`);
      assert.equal(image.status, 200, asset); assert.match(image.headers.get('content-type'), /image\/webp/);
      assert.match(image.headers.get('cache-control'), /public, max-age=86400/);
      const bytes = Buffer.from(await image.arrayBuffer());
      assert.equal(bytes.subarray(0, 4).toString(), 'RIFF'); assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
      assert.ok(bytes.indexOf('ANIM') > 0, 'keyword asset contains an animation');
    }
    const font = await fetch(origin + '/assets/battlegrounds/numerals-chunkfive.otf');
    assert.equal(font.status, 200); assert.match(font.headers.get('content-type'), /font\/otf/);
    assert.match(font.headers.get('cache-control'), /public, max-age=86400/);
    assert.equal(new TextDecoder().decode(new Uint8Array(await font.arrayBuffer()).subarray(0, 4)), 'OTTO');
    const gameFont = await fetch(origin + '/assets/battlegrounds/numerals-client-zhcn.ttf?v=ba8eebda');
    assert.equal(gameFont.status, 200); assert.match(gameFont.headers.get('content-type'), /font\/ttf/);
    assert.match(gameFont.headers.get('cache-control'), /public, max-age=86400/);
    const fontBytes = new Uint8Array(await gameFont.arrayBuffer());
    assert.deepEqual([...fontBytes.subarray(0, 4)], [0, 1, 0, 0]);
    assert.equal(fontBytes.length, 3424);
    const visuals = await fetch(origin + '/js/battlegrounds-card-visuals.js');
    assert.equal(visuals.status, 200); assert.match(visuals.headers.get('content-type'), /javascript/);
    assert.match(await visuals.text(), /ZooCardVisuals/);
    const cardData = await fetch(origin + '/data/battlegrounds-card-visuals.json');
    assert.equal(cardData.status, 200); assert.match(cardData.headers.get('content-type'), /application\/json/);
    assert.equal((await cardData.json()).faces.BG_LOE_077.name, '布莱恩·铜须');
    const gifts = await fetch(origin + '/js/battlegrounds-dark-gifts.js');
    assert.equal(gifts.status, 200); assert.match(gifts.headers.get('content-type'), /javascript/);
    const definitions = await gifts.text();
    assert.match(definitions, /ZooDarkGiftCatalog/); assert.match(definitions, /鹰身人之爪/);
    for (const name of ['native-keyword-renderer', 'battlegrounds-native-effects', 'collector-card-renderer', 'collector-render-preview']) {
      const script = await fetch(`${origin}/js/${name}.js`);
      assert.equal(script.status, 200); assert.match(script.headers.get('content-type'), /javascript/);
      assert.doesNotMatch(await script.text(), /import\.meta|^export /m, 'deferred scripts work without a module loader');
    }
    const native = await fetch(origin + '/assets/battlegrounds/native-fx/native-keywords.json');
    assert.equal(native.status, 200); assert.match(native.headers.get('content-type'), /application\/json/);
    const textureFiles = new Set();
    const collectTextures = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.file === 'string' && value.file.startsWith('textures/')) textureFiles.add(value.file);
      Object.values(value).forEach(collectTextures);
    };
    collectTextures(await native.json()); assert.ok(textureFiles.size >= 15);
    assert.ok([...textureFiles].some(file => file.startsWith('textures/handlock-')), 'shared renderer loads hand-lock materials along with every keyword');
    for (const file of textureFiles) {
      const texture = await fetch(`${origin}/assets/battlegrounds/native-fx/${file}`);
      assert.equal(texture.status, 200, file); assert.match(texture.headers.get('content-type'), /image\/png/);
      assert.deepEqual([...new Uint8Array(await texture.arrayBuffer()).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    }
    const programs = await fetch(origin + '/assets/battlegrounds/native-fx/commonfx-programs.json');
    assert.equal(programs.status, 200); assert.ok(Object.keys(await programs.json()).length > 0);
    for (const path of ['client-hand-lock.png', 'client-hand-lock.webp', ...textureFiles]) {
      const asset = path.startsWith('textures/') ? `native-fx/${path}` : path;
      const image = await fetch(`${origin}/assets/battlegrounds/${asset}?v=20261020-2`, { method: 'HEAD' });
      assert.equal(image.status, 200, `unauthenticated HEAD ${asset}`);
      assert.match(image.headers.get('content-type'), /image\/(?:png|webp)/);
      assert.equal((await image.arrayBuffer()).byteLength, 0);
      assert.equal(image.headers.get('set-cookie'), null, 'public artwork never creates an account session');
    }
    const write = await fetch(origin + '/assets/battlegrounds/client-hand-lock.png', { method: 'POST' });
    assert.equal(write.status, 401, 'artwork allowlist applies only to GET and HEAD');
    assert.equal((await write.json()).code, 'ACCOUNT_REQUIRED');
    for (const path of ['native-fx/textures/unlisted.png', 'native-fx/runtime-source.mjs', 'native-fx/DELIVERY.md', 'hand-lock-registration.json'])
      assert.ok([401, 404].includes((await fetch(`${origin}/assets/battlegrounds/${path}`)).status), 'unlisted audit and texture files are never served');
    for (const path of ['/assets/battlegrounds/art/UNKNOWN_UNPINNED.jpg', '/assets/battlegrounds/art/__proto__.jpg'])
      assert.equal((await fetch(origin + path)).status, 404, 'unlisted IDs never select an upstream URL');
  });
  const claim = await fetch(origin + '/api/live-test/claim', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(claim.status, 200);
  const { roomId } = await claim.json(), cookie = claim.headers.getSetCookie()[0].split(';')[0];
  const post = (body, headers = { cookie }) => fetch(origin + '/api/live-test/capture-plan', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const get = () => fetch(origin + '/api/live-test/dev', { headers: { cookie } }).then(response => response.json());
  assert.deepEqual((await get()).capturePlan.eventKinds, [...BASE_EVENT_KINDS, ...DETAIL_EVENT_KINDS]);
  const firstDev = await fetch(origin + '/api/live-test/dev', { headers: { cookie } });
  const etag = firstDev.headers.get('etag'); assert.match(etag, /^"[a-f0-9]{64}"$/); await firstDev.arrayBuffer();
  const sameDev = await fetch(origin + '/api/live-test/dev', { headers: { cookie, 'if-none-match': etag } });
  assert.equal(sameDev.status, 304); assert.equal((await sameDev.arrayBuffer()).byteLength, 0);
  assert.equal((await fetch(origin + '/api/live-test/dev', { headers: { 'if-none-match': etag } })).status, 401,
    'conditional responses still require room authorization');
  assert.equal((await post({ eventKinds: [] }, {})).status, 401);
  assert.equal((await post({ eventKinds: [] }, { cookie, origin: 'https://other.example' })).status, 403);
  for (const eventKinds of [null, ['raw_log'], ['player_changed']])
    assert.equal((await post({ eventKinds })).status, 400);
  let response = await post({ eventKinds: ['recruitment_snapshot'] });
  assert.equal(response.status, 200);
  assert.equal((await fetch(origin + '/api/live-test/dev', { headers: { cookie, 'if-none-match': etag } })).status, 200,
    'changed subscriptions invalidate the conditional response');
  const selected = await response.json();
  assert.deepEqual(selected.capturePlan.eventKinds, [...BASE_EVENT_KINDS, 'recruitment_snapshot']);
  assert.deepEqual(selected.detailEventKinds, DETAIL_EVENT_KINDS);

  const principal = await fetch(origin + '/internal/platform/v1/principal', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret, 'x-platform-cookie': cookie },
    body: JSON.stringify({ roomId }) }).then(response => response.json());
  const validate = () => fetch(origin + '/internal/platform/v1/validate', { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret },
    body: JSON.stringify(principal) }).then(response => response.json());
  assert.equal((await validate()).capturePlan.revision, selected.capturePlan.revision);
  await close(); origin = await start();
  assert.equal((await get()).capturePlan.revision, selected.capturePlan.revision);
  assert.deepEqual((await validate()).capturePlan.eventKinds, selected.capturePlan.eventKinds);
  response = await post({ eventKinds: [] });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).capturePlan.eventKinds, BASE_EVENT_KINDS);
});
