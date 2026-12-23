import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkPublicDataViewerSource } from '../scripts/check-public-dataviewer-source-origin.mjs';
import { versionDataViewerText } from '../scripts/version-dataviewer-assets.mjs';

test('copied source identity is checked and unknown generated paths remain unclassified', () => {
  const path = 'dataviewer/fixtures/water.xyz';
  const bytes = readFileSync(path);
  const file = { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const options = { commit: 'a'.repeat(40), trackedPaths: [path] };
  assert.equal(checkPublicDataViewerSource([file, { path: 'dataviewer/generated.mjs' }], options).length, 1);
  assert.throws(() => checkPublicDataViewerSource([{ ...file, sha256: '0'.repeat(64) }], options));
  assert.equal(versionDataViewerText("import './x.mjs';", 'test.mjs', options.commit),
    `import './x.mjs?v=${options.commit}';`);
});
