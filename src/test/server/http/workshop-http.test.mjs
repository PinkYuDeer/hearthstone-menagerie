import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { deflateSync } from 'node:zlib';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '#server/server.mjs';
import { temporaryPath as workPath } from '#server/paths.mjs';
import { workshopZip, archiveUpload } from '#test/server/support/workshop-zip.mjs';

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(width = 160, height = 160) {
  const chunk = (type, data) => {
    const kind = Buffer.from(type),
      out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length);
    kind.copy(out, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(Buffer.concat([kind, data])), out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const pixels = randomBytes(height * (width * 4 + 1));
  for (let row = 0; row < height; row++) pixels[row * (width * 4 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
const proposal = (extra) => ({
  kind: 'workshop',
  workshopCategory: 'skin-effect',
  title: '同系列星云',
  body: '让同一片星云覆盖座位、积分榜与冠军，文字区域保留清晰对比。',
  ...extra
});
const slots = ['seat', 'leaderboard-long', 'leaderboard-short', 'champion'];
async function fixture(t) {
  const root = workPath('scratch', 'tests');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'workshop-http-'));
  let server;
  const start = async () => {
    server = await createServer({ dataFile: join(directory, 'rooms.json'), mengConfig: null });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  };
  await start();
  t.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  const api = async (path, { user, body, method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...(user ? { Cookie: user.cookie, Authorization: `Bearer ${user.token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const bytes = Buffer.from(await response.arrayBuffer()),
      type = response.headers.get('Content-Type');
    return {
      status: response.status,
      data: type?.includes('application/json') && bytes.length ? JSON.parse(bytes) : null,
      bytes,
      headers: response.headers,
      cookie: response.headers
        .getSetCookie()
        .find((value) => value.startsWith('zoo_account='))
        ?.split(';')[0]
    };
  };
  const register = async (name, inviteCode) => {
    const r = await api('/api/auth/register', { body: { name, password: 'Workshop-HTTP-Test!2026', inviteCode } });
    assert.equal(r.status, 201);
    const user = { ...r.data.account, cookie: r.cookie };
    user.token = (await api('/api/session', { user, body: { role: 'player' } })).data.token;
    return user;
  };
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const dev = await register('工坊开发#1800', invite.code),
    owner = await register('工坊作者#1801', server.accounts.createInvite(dev.id).code),
    other = await register('工坊他人#1802', server.accounts.createInvite(dev.id).code);
  return {
    api,
    owner,
    other,
    directory,
    restart: async () => {
      await stop();
      await start();
    }
  };
}

test('workshop HTTP supports four optional PNG slots, filters, exact image reads, owner edits and restart', async (t) => {
  const h = await fixture(t),
    image = png();
  assert.ok(image.length > 65536);
  const images = slots.map((slot) => ({
    slot,
    name: `${slot}.png`,
    dataUrl: 'data:image/png;base64,' + image.toString('base64')
  }));
  const created = await h.api('/api/discussions', { user: h.owner, body: proposal({ workshopImages: images }) });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  let topic = created.data.discussion;
  assert.equal(topic.workshopCategory, 'skin-effect');
  assert.equal(topic.workshopImages.length, 4);
  assert.doesNotMatch(JSON.stringify(topic), /data:image|dataUrl/);
  const first = topic.workshopImages[0];
  assert.equal((await h.api(first.url)).status, 401);
  const loaded = await h.api(first.url, { user: h.other });
  assert.equal(loaded.status, 200);
  assert.deepEqual(loaded.bytes, image);
  assert.match(loaded.headers.get('Content-Type'), /^image\/png/);
  assert.equal(loaded.headers.get('X-Content-Type-Options'), 'nosniff');
  const head = await h.api(first.url, { user: h.other, method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(Number(head.headers.get('Content-Length')), image.length);
  assert.equal((await h.api(first.url, { user: h.owner, method: 'POST', body: {} })).status, 405);
  const theme = await h.api('/api/discussions', {
    user: h.owner,
    body: proposal({ workshopCategory: 'website-theme', title: '清晨主题', workshopImages: [] })
  });
  assert.equal(theme.status, 201);
  const miscellaneous = await h.api('/api/discussions', {
    user: h.owner,
    body: proposal({ workshopCategory: 'other', title: '其他创意', workshopImages: [] })
  });
  assert.equal(miscellaneous.status, 201);
  assert.equal(miscellaneous.data.discussion.workshopCategory, 'other');
  assert.equal(
    (await h.api('/api/discussions?kind=workshop&workshopCategory=other', { user: h.other })).data.items[0].id,
    miscellaneous.data.discussion.id
  );
  assert.equal(
    (
      await h.api('/api/discussions', {
        user: h.owner,
        body: proposal({ workshopCategory: 'other', workshopImages: [images[0]] })
      })
    ).status,
    400
  );
  const filtered = await h.api('/api/discussions?kind=workshop&workshopCategory=skin-effect', { user: h.other });
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.total, 1);
  assert.equal(filtered.data.items[0].id, topic.id);
  assert.equal((await h.api('/api/discussions', { user: h.owner, body: proposal({ body: ' ' }) })).status, 400);
  assert.equal(
    (await h.api('/api/discussions', { user: h.owner, body: proposal({ workshopImages: [...images, images[0]] }) })).status,
    400
  );
  assert.equal(
    (
      await h.api('/api/discussions', {
        user: h.owner,
        body: proposal({ workshopImages: [{ ...images[0], dataUrl: 'data:image/png;base64,ZmFrZQ==' }] })
      })
    ).status,
    400
  );
  assert.equal(
    (
      await h.api('/api/discussions', {
        user: h.owner,
        body: proposal({ kind: 'website', requestType: 'new', animalName: '说明', body: 'a'.repeat(70000), workshopImages: [] })
      })
    ).status,
    413
  );
  const patch = await h.api('/api/discussions/' + topic.id, {
    user: h.owner,
    method: 'PATCH',
    body: proposal({ revision: topic.revision, body: '更新同系列的留白描述，保留原有四幅图。' })
  });
  assert.equal(patch.status, 200, JSON.stringify(patch.data));
  topic = patch.data.discussion;
  assert.equal(topic.workshopImages[0].id, first.id);
  assert.equal(
    (
      await h.api('/api/discussions/' + topic.id, {
        user: h.other,
        method: 'PATCH',
        body: proposal({ revision: topic.revision, workshopImages: [] })
      })
    ).status,
    403
  );
  await h.restart();
  assert.equal(
    (await h.api('/api/discussions/' + miscellaneous.data.discussion.id, { user: h.owner })).data.discussion.workshopCategory,
    'other'
  );
  topic = (await h.api('/api/discussions/' + topic.id, { user: h.owner })).data.discussion;
  assert.equal(topic.workshopImages.length, 4);
  assert.deepEqual((await h.api(first.url, { user: h.other })).bytes, image);
  const cleared = await h.api('/api/discussions/' + topic.id, {
    user: h.owner,
    method: 'PATCH',
    body: proposal({ revision: topic.revision, workshopImages: [] })
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.discussion.workshopImages.length, 0);
  assert.equal((await h.api(first.url, { user: h.other })).status, 404);
  const reclassified = await h.api('/api/discussions/' + topic.id, {
    user: h.owner,
    method: 'PATCH',
    body: proposal({ revision: cleared.data.discussion.revision, workshopCategory: 'other' })
  });
  assert.equal(reclassified.status, 200);
  assert.equal(reclassified.data.discussion.workshopCategory, 'other');
  const db = new DatabaseSync(join(h.directory, 'rooms.json.sqlite'), { readOnly: true });
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('website theme ZIP uploads are authenticated attachments with HEAD, owner edits and persistence', async (t) => {
  const h = await fixture(t),
    bytes = workshopZip([{ name: 'theme.css', content: randomBytes(9 * 1024 * 1024), method: 0 }]);
  const created = await h.api('/api/discussions', {
    user: h.owner,
    body: proposal({ workshopCategory: 'website-theme', workshopArchive: archiveUpload('晨光主题.zip', bytes) })
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  let topic = created.data.discussion;
  const archive = topic.workshopArchive;
  assert.equal(archive.size, bytes.length);
  assert.equal(archive.name, '晨光主题.zip');
  assert.doesNotMatch(JSON.stringify(archive), /dataUrl|base64/);
  for (const method of ['GET', 'HEAD']) assert.equal((await h.api(archive.url, { method })).status, 401);
  const downloaded = await h.api(archive.url, { user: h.other });
  assert.equal(downloaded.status, 200);
  assert.deepEqual(downloaded.bytes, bytes);
  assert.equal(downloaded.headers.get('Content-Type'), 'application/zip');
  assert.equal(downloaded.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(downloaded.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(downloaded.headers.get('Content-Disposition'), /^attachment; filename="workshop-theme\.zip"; filename\*=UTF-8''%/);
  const head = await h.api(archive.url, { user: h.other, method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.bytes.length, 0);
  assert.equal(Number(head.headers.get('Content-Length')), bytes.length);
  const cookieOnly = await h.api(archive.url, { user: h.other, headers: { Authorization: '' } });
  assert.equal(cookieOnly.status, 200);
  assert.deepEqual(cookieOnly.bytes, bytes);
  assert.equal((await h.api(archive.url, { user: h.other, method: 'HEAD', headers: { Authorization: '' } })).status, 200);
  const denied = await h.api(archive.url, { user: h.owner, method: 'POST', body: {} });
  assert.equal(denied.status, 405);
  assert.equal(denied.headers.get('Allow'), 'GET, HEAD');
  assert.equal((await h.api('/api/discussions/archives/missing', { user: h.owner })).status, 404);
  assert.equal(
    (
      await h.api('/api/discussions', {
        user: h.owner,
        body: proposal({ workshopCategory: 'skin-effect', workshopArchive: archiveUpload() })
      })
    ).status,
    400
  );
  assert.equal(
    (
      await h.api('/api/discussions', {
        user: h.owner,
        body: proposal({
          workshopCategory: 'website-theme',
          workshopArchive: { name: 'theme.zip', dataUrl: 'data:application/zip;base64,ZmFrZQ==' }
        })
      })
    ).status,
    400
  );
  const changed = await h.api('/api/discussions/' + topic.id, {
    user: h.other,
    method: 'PATCH',
    body: proposal({ workshopCategory: 'website-theme', revision: topic.revision, workshopArchive: null })
  });
  assert.equal(changed.status, 403);
  const patch = await h.api('/api/discussions/' + topic.id, {
    user: h.owner,
    method: 'PATCH',
    body: proposal({ workshopCategory: 'website-theme', revision: topic.revision, body: '更新主题说明，保留压缩包。' })
  });
  assert.equal(patch.status, 200);
  topic = patch.data.discussion;
  assert.deepEqual(topic.workshopArchive, archive);
  await h.restart();
  topic = (await h.api('/api/discussions/' + topic.id, { user: h.owner })).data.discussion;
  assert.deepEqual(topic.workshopArchive, archive);
  assert.deepEqual((await h.api(archive.url, { user: h.other })).bytes, bytes);
  assert.equal((await h.api('/api/auth/logout', { user: h.other, body: {} })).status, 200);
  for (const method of ['GET', 'HEAD'])
    assert.equal((await h.api(archive.url, { user: h.other, method, headers: { Authorization: '' } })).status, 401);
  const cleared = await h.api('/api/discussions/' + topic.id, {
    user: h.owner,
    method: 'PATCH',
    body: proposal({ workshopCategory: 'other', revision: topic.revision })
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.data.discussion.workshopArchive, null);
  assert.equal((await h.api(archive.url, { user: h.owner })).status, 404);
});
