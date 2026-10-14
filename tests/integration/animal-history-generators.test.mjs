import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';

const run = promisify(execFile);
const root = new URL('../../', import.meta.url);
const metadata = source => {
  const window = {};
  runInNewContext(source, { window });
  return JSON.parse(JSON.stringify(window.ZOO_ANIMAL_HISTORY));
};
const credits = records => Object.fromEntries(Object.values(records).flatMap(record => record.history.map(event => [event.revisionId, event.revisionAuthor])));

test('history generators preserve revision IDs, confirmed archive credits and the metadata backfill across reruns', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-history-generators-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const path of ['dist/js/roles.js', 'dist/js/animal-history.js', 'docs/rules-history/early-pdf-rules.json']) {
    const destination = join(directory, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(new URL(path, root), destination);
  }
  await mkdir(join(directory, 'dist/assets'), { recursive: true });
  const path = join(directory, 'dist/js/animal-history.js');
  const source = await readFile(path, 'utf8');
  // A future feedback resolution must survive rebuilding the PDF snapshots.
  const correction = '\nwindow.ZOO_ANIMAL_HISTORY[2].history.find(event => event.pdfArchive === "0930").revisionAuthor = { name: "已核实修订者#1001", names: ["已核实修订者#1001"], status: "confirmed", kind: "proposal", label: "修订作者", description: "本地测试已核实署名" };\n';
  await writeFile(path, source + correction);
  const baseline = metadata(source + correction);
  const expected = credits(baseline);
  const editorial = records => Object.values(records).flatMap(record => record.history.filter(event => event.kind === 'editorial'));
  assert.equal(editorial(baseline).length, 28);
  const runGenerator = async name => {
    await run(process.execPath, [fileURLToPath(new URL(`tools/rules/${name}.mjs`, root))], { cwd: directory, windowsHide: true });
    const generated = await readFile(path, 'utf8');
    const result = metadata(generated);
    assert.equal(Object.values(result).flatMap(record => record.history).length, Object.keys(expected).length);
    assert.deepEqual(credits(result), expected, name);
    assert.deepEqual(editorial(result), editorial(baseline), 'catalog description edits retain both snapshots across history rebuilds');
    for (const event of Object.values(result).flatMap(record => record.history)) {
      assert.ok(event.sources.every(source => !/\/manual\.html#animal-interaction-/.test(source.url)), 'retired manual supplements must not return');
      assert.ok((event.diffs || []).every(diff => diff.label !== '一句话口号'), 'old introduction labels must not return');
    }
    assert.equal(generated.split('// Revision credits are independent').length, 2, 'retain exactly one metadata backfill');
    return generated;
  };
  await runGenerator('import-pdf-history');
  await runGenerator('update-animal-credits');
  await runGenerator('import-pdf-history');
  const result = await runGenerator('update-animal-credits');
  // A new imported event with no metadata is still filled when the saved
  // bundle runs; the generator did not discard its future backfill behavior.
  const records = metadata(result);
  const archive = records[2].history.find(event => event.pdfArchive === 'initial');
  const id = archive.revisionId;
  delete archive.revisionId;
  delete archive.revisionAuthor;
  runInNewContext(result.slice(result.indexOf('// Revision credits are independent')), { window: { ZOO_ANIMAL_HISTORY: records } });
  assert.equal(archive.revisionId, id);
  assert.equal(archive.revisionAuthor.status, 'confirmed');
  assert.equal(archive.revisionAuthor.name, '念你一代宗师#51999');
});
