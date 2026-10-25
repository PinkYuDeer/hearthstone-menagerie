import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('public data exceptions admit only reviewed reference files and keep runtime files ignored', () => {
  const ignored = path => {
    const result = spawnSync('git', ['check-ignore', '--no-index', '--quiet', path], { cwd: new URL('../..', import.meta.url), windowsHide: true });
    assert.ok([0, 1].includes(result.status), result.stderr?.toString());
    return result.status === 0;
  };
  assert.equal(ignored('dist/data/animal-history.json'), false);
  assert.equal(ignored('dist/data/battlegrounds-card-visuals.json'), false);
  for (const path of ['data/runtime.json', 'dist/data/accidental-session.json', 'dist/data/nested/private.json']) assert.equal(ignored(path), true, path);
});
