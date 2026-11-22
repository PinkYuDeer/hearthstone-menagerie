import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DiscussionStore } from '#server/community/discussions.mjs';
import { validateWorkshopZip, WORKSHOP_MAX_ARCHIVE_BYTES } from '#server/community/discussion-workshop-archive.mjs';
import { workshopZip, zipDataUrl, archiveUpload } from '#test/server/support/workshop-zip.mjs';
import { migrateWorkshopArchiveLimit } from '#server/community/discussion-workshop.mjs';

const author = { token: 'theme-owner', name: '主题作者#1000', role: 'player' },
  other = { token: 'theme-other', name: '他人#1001', role: 'player' };
const payload = (extra) => ({
  kind: 'workshop',
  workshopCategory: 'website-theme',
  title: '清晨主题',
  body: '让清晨的阳光进入园区。',
  ...extra
});
function fixture(t, options) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return { db, store: new DiscussionStore(db, options) };
}

test('ZIP validation accepts stored, deflated, descriptor and empty archives without extracting files', () => {
  for (const bytes of [
    workshopZip(),
    workshopZip([]),
    workshopZip([{ name: '主题.css', content: 'body {color:red}', method: 0 }]),
    workshopZip([{ name: 'theme.css', content: 'green', descriptor: true }])
  ]) {
    const result = validateWorkshopZip(zipDataUrl(bytes));
    assert.deepEqual(result.data, bytes);
    assert.equal(result.size, bytes.length);
    assert.match(result.sha256, /^[a-f0-9]{64}$/);
  }
  const legacy = workshopZip([{ name: 'theme.css', content: 'legacy', flags: 0 }]);
  assert.deepEqual(validateWorkshopZip(zipDataUrl(legacy)).data, legacy);
});

test('ZIP validation rejects forged, corrupt, truncated, encrypted, multi-disk and excessive archives', () => {
  const bytes = workshopZip([{ name: 'theme.css', content: 'green', method: 0 }]),
    corrupted = Buffer.from(bytes);
  corrupted[39] ^= 1;
  const disks = Buffer.from(bytes);
  disks.writeUInt16LE(1, disks.length - 18);
  const zip64 = Buffer.from(bytes);
  zip64.writeUInt16LE(0xffff, zip64.length - 12);
  const excessive = Buffer.from(bytes);
  excessive.writeUInt16LE(513, excessive.length - 14);
  excessive.writeUInt16LE(513, excessive.length - 12);
  const expansion = Buffer.from(bytes),
    directory = expansion.readUInt32LE(expansion.length - 6);
  expansion.writeUInt32LE(33 * 1024 * 1024, directory + 24);
  const deflated = workshopZip(),
    oldDirectory = deflated.readUInt32LE(deflated.length - 6),
    trailing = Buffer.concat([deflated.subarray(0, oldDirectory), Buffer.from('tail'), deflated.subarray(oldDirectory)]);
  trailing.writeUInt32LE(trailing.readUInt32LE(18) + 4, 18);
  trailing.writeUInt32LE(trailing.readUInt32LE(oldDirectory + 24) + 4, oldDirectory + 24);
  trailing.writeUInt32LE(oldDirectory + 4, trailing.length - 6);
  for (const data of [
    Buffer.from('not ZIP'),
    bytes.subarray(0, -1),
    Buffer.concat([bytes, Buffer.from('tail')]),
    corrupted,
    disks,
    zip64,
    excessive,
    expansion,
    trailing,
    workshopZip([{ name: 'theme.css', content: 'x', flags: 1 }]),
    workshopZip([{ name: 'theme.css', content: 'x', method: 12 }]),
    Buffer.alloc(WORKSHOP_MAX_ARCHIVE_BYTES + 1)
  ]) {
    assert.throws(() => validateWorkshopZip(zipDataUrl(data)), { status: 400 });
  }
  for (const url of ['data:text/plain;base64,AAAA', 'data:application/zip;base64,abc', 'data:application/zip;base64,'])
    assert.throws(() => validateWorkshopZip(url), { status: 400 });
});

test('ZIP paths, symlinks, duplicate names and inconsistent records are rejected', () => {
  for (const name of ['../escape', 'folder/../../escape', '/absolute', 'C:\\absolute', 'folder\\..\\escape', 'bad\0name'])
    assert.throws(() => validateWorkshopZip(zipDataUrl(workshopZip([{ name, content: 'x' }]))), { status: 400 });
  for (const entries of [[{ name: 'link', attributes: 0xa1ff0000 }], [{ name: 'same.css' }, { name: 'same.css' }]])
    assert.throws(() => validateWorkshopZip(zipDataUrl(workshopZip(entries))), { status: 400 });
  const mismatch = workshopZip();
  mismatch[30] ^= 1;
  assert.throws(() => validateWorkshopZip(zipDataUrl(mismatch)), { status: 400 });
});

test('theme ZIP accepts the full 20 MiB boundary and rejects one byte beyond it', () => {
  const overhead = workshopZip([{ name: 'theme.css', content: '', method: 0 }]).length;
  const bytes = workshopZip([{ name: 'theme.css', content: Buffer.alloc(WORKSHOP_MAX_ARCHIVE_BYTES - overhead, 65), method: 0 }]);
  assert.equal(bytes.length, 20 * 1024 * 1024);
  assert.equal(validateWorkshopZip(zipDataUrl(bytes)).size, bytes.length);
  assert.throws(() => validateWorkshopZip(zipDataUrl(Buffer.concat([bytes, Buffer.from([0])]))), { status: 400 });
});

test('archive limit migration rolls back schema and restores foreign keys on invalid legacy references', (t) => {
  const { db } = fixture(t);
  db.exec('PRAGMA foreign_keys=OFF');
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshop_archives'").get().sql;
  db.exec('DROP TABLE discussion_workshop_archives');
  db.exec(sql.replace('20971520', '8388608'));
  db.exec(
    "INSERT INTO discussion_workshop_archives VALUES('old','missing','old.zip',22,'old',zeroblob(22)); PRAGMA foreign_keys=ON"
  );
  assert.throws(() => migrateWorkshopArchiveLimit(db), /foreign key validation/);
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='discussion_workshop_archives'").get().sql, /8388608/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_workshop_archives').get().n, 1);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='discussion_workshop_archives_next'").get().n, 0);
});

test('one theme ZIP persists as metadata and bytes through reads and store restart', (t) => {
  const { db, store } = fixture(t),
    bytes = workshopZip(),
    topic = store.create(author, payload({ workshopArchive: archiveUpload('晨光.zip', bytes) })),
    archive = topic.workshopArchive;
  assert.equal(archive.name, '晨光.zip');
  assert.equal(archive.size, bytes.length);
  assert.equal(archive.url, `/api/discussions/archives/${archive.id}`);
  assert.equal(archive.data, undefined);
  assert.equal(archive.dataUrl, undefined);
  assert.deepEqual(Buffer.from(store.workshopArchive(archive.id).data), bytes);
  assert.equal(store.workshopArchive(archive.id).mimeType, 'application/zip');
  assert.deepEqual(store.list({ kind: 'workshop' }).items[0].workshopArchive, archive);
  assert.deepEqual(new DiscussionStore(db).get(topic.id).workshopArchive, archive);
  assert.throws(() => store.workshopArchive('missing'), { status: 404 });
});

test('theme ZIP edits preserve omission, reject foreign references atomically, replace, remove and cascade', (t) => {
  const { db, store } = fixture(t);
  let topic = store.create(author, payload({ workshopArchive: archiveUpload() }));
  const first = topic.workshopArchive;
  topic = store.update(topic.id, author, payload({ revision: topic.revision, body: '更新描述，保留主题包。' }));
  assert.deepEqual(topic.workshopArchive, first);
  topic = store.update(topic.id, author, payload({ revision: topic.revision, workshopArchive: { id: first.id } }));
  assert.deepEqual(topic.workshopArchive, first);
  const foreign = store.create(other, payload({ workshopArchive: archiveUpload() }));
  const before = store.get(topic.id);
  assert.throws(
    () =>
      store.update(topic.id, author, payload({ revision: topic.revision, workshopArchive: { id: foreign.workshopArchive.id } })),
    { status: 400 }
  );
  assert.deepEqual(store.get(topic.id), before);
  assert.throws(() => store.update(topic.id, other, payload({ revision: topic.revision, workshopArchive: null })), {
    status: 403
  });
  topic = store.update(
    topic.id,
    author,
    payload({
      revision: topic.revision,
      workshopArchive: archiveUpload('新主题.zip', workshopZip([{ name: 'new.css', content: 'blue' }]))
    })
  );
  assert.notEqual(topic.workshopArchive.id, first.id);
  assert.throws(() => store.workshopArchive(first.id), { status: 404 });
  const replacement = topic.workshopArchive;
  topic = store.update(topic.id, author, payload({ revision: topic.revision, workshopArchive: null }));
  assert.equal(topic.workshopArchive, null);
  assert.throws(() => store.workshopArchive(replacement.id), { status: 404 });
  topic = store.update(topic.id, author, payload({ revision: topic.revision, workshopArchive: archiveUpload() }));
  const removed = topic.workshopArchive;
  topic = store.update(topic.id, author, payload({ revision: topic.revision, workshopCategory: 'other' }));
  assert.equal(topic.workshopArchive, null);
  assert.throws(() => store.workshopArchive(removed.id), { status: 404 });
  topic = store.update(topic.id, author, payload({ revision: topic.revision, workshopArchive: archiveUpload() }));
  store.delete(topic.id, author, { revision: topic.revision });
  assert.equal(
    db.prepare('SELECT COUNT(*) n FROM discussion_workshop_archives').get().n,
    1,
    'only the other author archive remains'
  );
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('invalid theme ZIP payloads do not partially create topics and cannot attach to other categories', (t) => {
  const { db, store } = fixture(t);
  for (const changes of [
    { workshopArchive: [archiveUpload()] },
    { workshopArchive: { ...archiveUpload(), name: '../theme.zip' } },
    { workshopArchive: { ...archiveUpload(), name: 'theme.png' } },
    { workshopArchive: { ...archiveUpload(), name: 'bad\ud800.zip' } },
    { workshopArchive: { ...archiveUpload(), dataUrl: 'fake' } },
    { workshopCategory: 'skin-effect', workshopArchive: archiveUpload() },
    { workshopCategory: 'other', workshopArchive: archiveUpload() },
    { kind: 'website', requestType: 'new', animalName: '主题', workshopArchive: archiveUpload() }
  ])
    assert.throws(() => store.create(author, payload(changes)), { status: 400 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_topics').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_workshop_archives').get().n, 0);
});

test('an archive change can republish an expired theme while identical bytes and omitted archives cannot', (t) => {
  let now = Date.parse('2026-10-01');
  const { store } = fixture(t, { now: () => now });
  let topic = store.create(author, payload({ workshopArchive: archiveUpload() }));
  now += 15 * 86400000;
  store.expireTopics();
  topic = store.get(topic.id, author);
  for (const archive of [undefined, { id: topic.workshopArchive.id }, archiveUpload()])
    assert.throws(
      () =>
        store.update(
          topic.id,
          author,
          payload({ revision: topic.revision, ...(archive === undefined ? {} : { workshopArchive: archive }) })
        ),
      { status: 400 }
    );
  const revised = store.update(
    topic.id,
    author,
    payload({ revision: topic.revision, workshopArchive: archiveUpload('新主题.zip') })
  );
  assert.equal(revised.status, 'pending');
});
