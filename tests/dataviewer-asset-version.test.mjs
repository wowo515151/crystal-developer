import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionDataViewerAssets } from '../scripts/version-dataviewer-assets.mjs';

test('release cache key covers static, dynamic and transitive relative module imports', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'crystal-assets-'));
  const sha = 'a'.repeat(40);
  try {
    mkdirSync(path.join(directory, 'clients'));
    mkdirSync(path.join(directory, 'solvers'));
    mkdirSync(path.join(directory, 'solvers', 'adapters'));
    writeFileSync(path.join(directory, 'solvers/index.html'), '<script src="./app.mjs"></script><link href="./shell.css">');
    writeFileSync(path.join(directory, 'solvers/app.mjs'), "import * as OCL from '../../assets/openchemlib.js'; const worker = new Worker(new URL('./worker.mjs', import.meta.url)); const resources = new URL('../../assets/resources.json', import.meta.url);");
    writeFileSync(path.join(directory, 'solvers/adapters/first-party-signed-torsion-geometry-adapter.mjs'), "const workerUrl = new URL('./first-party-signed-torsion-geometry-worker.mjs', import.meta.url); export const worker = new Worker(workerUrl, { type: 'module' });");
    writeFileSync(path.join(directory, 'solvers/adapters/first-party-signed-torsion-geometry-worker.mjs'), 'export const workerReady = true;');
    writeFileSync(path.join(directory, 'index.html'), '<link href="./style.css"><script src="../assets/dataviewer-3dmol.js"></script><script src="./app.mjs"></script>');
    writeFileSync(path.join(directory, 'app.mjs'), "import { x } from './clients/index.mjs'; const api = await import('./clients/index.mjs'); const data = './data.json';");
    writeFileSync(path.join(directory, 'clients/index.mjs'), "export { x } from '../common.mjs';");
    writeFileSync(path.join(directory, 'common.mjs'), 'export const x = 1;');
    versionDataViewerAssets(directory, sha);
    assert.equal((readFileSync(path.join(directory, 'app.mjs'), 'utf8').match(/index.mjs\?v=/gu) || []).length, 2);
    assert.match(readFileSync(path.join(directory, 'clients/index.mjs'), 'utf8'), new RegExp(`common\\.mjs\\?v=${sha}`));
    assert.equal((readFileSync(path.join(directory, 'index.html'), 'utf8').match(/\?v=/gu) || []).length, 3);
    assert.match(readFileSync(path.join(directory, 'app.mjs'), 'utf8'), /'\.\/data\.json'/u);
    assert.equal((readFileSync(path.join(directory, 'solvers/index.html'), 'utf8').match(/\?v=/gu) || []).length, 2);
    assert.equal((readFileSync(path.join(directory, 'solvers/app.mjs'), 'utf8').match(/\?v=/gu) || []).length, 3);
    assert.match(readFileSync(path.join(directory, 'solvers/adapters/first-party-signed-torsion-geometry-adapter.mjs'), 'utf8'), new RegExp(`first-party-signed-torsion-geometry-worker\\.mjs\\?v=${sha}`));
    versionDataViewerAssets(directory, sha);
    assert.equal((readFileSync(path.join(directory, 'solvers/app.mjs'), 'utf8').match(/\?v=/gu) || []).length, 3, 'versioning remains idempotent');
  } finally { rmSync(directory, { recursive: true }); }
});
