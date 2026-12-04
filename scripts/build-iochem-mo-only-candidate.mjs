import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';

// This creates an isolated local UI-test package. It never uploads or deploys.
assertHostedEnvironment();
assert.equal(process.env.RELEASE_PROFILE, 'r1');
assert.equal(process.env.RELEASE_R1_ENABLED, 'true');
assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/iu);

const root = process.cwd();
const dist = path.resolve('dist');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));

function ordinaryFile(relativePath, limit) {
  assert.match(relativePath, /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/u);
  assert.ok(relativePath.split('/').every(part => part !== '.' && part !== '..'));
  const absolute = path.resolve(root, 'dataviewer/orbitals', ...relativePath.split('/'));
  assert.ok(absolute.startsWith(path.resolve(root, 'dataviewer/orbitals') + path.sep));
  const stat = lstatSync(absolute);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
  assert.ok(stat.size <= limit);
  return readFileSync(absolute);
}

execFileSync(process.execPath, ['scripts/build-release.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
assert.ok(existsSync(path.join(dist, 'index.html')));
assert.ok(existsSync(path.join(root, 'dataviewer-portal.html')));
assert.ok(existsSync(path.join(root, 'dataviewer/index.html')));

const manifestBytes = readFileSync(path.join(root, 'dataviewer/orbitals/library.json'));
assert.ok(manifestBytes.length <= 1_000_000);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
assert.equal(manifest.binding?.sha, process.env.GITHUB_SHA);
assert.equal(manifest.datasets?.length, 1, 'candidate package must contain only the staged molecular MO dataset');
const dataset = manifest.datasets[0];
assert.equal(dataset.id, 'iochem-pubchem-000010270-stored-mos');
assert.equal(dataset.providerId, 'iochem-bd-pubchemdft');
assert.equal(dataset.source?.id, '000010270');
assert.equal(dataset.source?.url, 'https://iochem-bd.bsc.es/browse/handle/100/7732');
assert.equal(dataset.source?.doi, '10.19061/iochem-bd-6-3');
assert.match(dataset.source?.license || '', /CC BY 4\.0/u);
assert.equal(dataset.formula, 'C15H24');
assert.equal(dataset.geometry?.units, 'angstrom');
assert.equal(dataset.provenance?.sourceOutputSHA256, '78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf');
assert.equal(dataset.provenance?.noSolver, true);
assert.equal(dataset.fields?.length, 198);
assert.ok(dataset.fields.every(field => field.evaluator?.type === 'stored-gaussian-sp-mo'));
assert.ok(dataset.fields.some(field => field.id === 'source-mo-57' && field.occupancyMarker === 'O'));
assert.ok(dataset.fields.some(field => field.id === 'source-mo-58' && field.occupancyMarker === 'V'));
for (const field of dataset.fields) {
  assert.equal(field.evaluator?.sourceItemId, '000010270');
  assert.equal(field.evaluator?.sourceOutputSHA256, dataset.provenance.sourceOutputSHA256);
  assert.equal(field.geometryFrameSHA256, dataset.geometry.frameSHA256);
  const bytes = ordinaryFile(field.file, 8 * 1024 * 1024);
  assert.equal(bytes.length, field.bytes);
  assert.equal(sha256(bytes), field.sha256);
}

renameSync(path.join(dist, 'index.html'), path.join(dist, 'workbench.html'));
cpSync(path.join(root, 'dataviewer-portal.html'), path.join(dist, 'index.html'));
cpSync(path.join(root, 'dataviewer'), path.join(dist, 'dataviewer'), {
  recursive: true, dereference: false,
  filter: source => !path.relative(path.join(root, 'dataviewer'), source).split(path.sep)
    .some(part => part === 'node_modules' || part.startsWith('.')),
});
versionDataViewerAssets(path.join(dist, 'dataviewer'), process.env.GITHUB_SHA);
const molPath = path.join(root, 'node_modules/3dmol/build/3Dmol-min.js');
const molStat = lstatSync(molPath);
assert.ok(molStat.isFile() && !molStat.isSymbolicLink());
mkdirSync(path.join(dist, 'assets'), { recursive: true });
cpSync(molPath, path.join(dist, 'assets/dataviewer-3dmol.js'));

const packageReceipt = {
  schema: 1,
  state: 'candidate-packaged',
  deployable: false,
  sourceCommit: process.env.GITHUB_SHA,
  mode: 'staged-iochem-MO-only-candidate',
  libraryManifest: { bytes: manifestBytes.length, sha256: sha256(manifestBytes), datasetCount: 1, fieldCount: dataset.fields.length },
  limitations: ['The source density CUBE is omitted because its current exact hosted request returned HTTP 403; this package is for MO-only UI proof.'],
};
mkdirSync(path.join(root, 'dataviewer-evidence'), { recursive: true });
writeFileSync(path.join(root, 'dataviewer-evidence/iochem-mo-only-package.json'), JSON.stringify(packageReceipt, null, 2) + '\n');
console.log(JSON.stringify(packageReceipt));
