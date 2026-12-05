import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from '../../../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../../../scripts/bootstrap-policy.mjs';

const ROOT = path.resolve('.');
const ISOLATED = path.resolve('solver-pipeline/occ-runtime');
const DIST = path.resolve('dist');
const DEST = path.join(DIST, 'assets/solvers/occ-gfn2');
const NOTICE_DIR = path.join(DIST, 'third-party/occ-gfn2');
const DESCRIPTOR = JSON.parse(readFileSync('solver-pipeline/occ-runtime-lock-proposal.json', 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const readRegular = (filename, max = 100 * 1024 * 1024) => {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= max, `bounded regular file required: ${filename}`);
  return readFileSync(filename);
};
const exactPath = (root, filename) => {
  const resolved = path.resolve(root, filename);
  assert.ok(resolved.startsWith(root + path.sep), `path escaped isolated root: ${filename}`);
  return resolved;
};

assertHostedEnvironment();
assert.equal(process.cwd(), ROOT, 'release bundler must run from the repository root');
assert.equal(path.relative(ROOT, ISOLATED).split(path.sep)[0], 'solver-pipeline');
assertNoRootExtensions(ROOT);
assertNoRootExtensions(ISOLATED);
assert.equal(process.version, 'v24.22.3');
assert.equal(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(), '11.19.1');
assert.equal(process.env.NPM_CONFIG_IGNORE_SCRIPTS, 'true');
assert.equal(process.env.NPM_CONFIG_AUDIT, 'false');
assert.equal(process.env.NPM_CONFIG_FUND, 'false');
assert.equal(sha256(readRegular(path.join(ROOT, 'package.json'), 256 * 1024)), DESCRIPTOR.unchangedRootPins.manifestSha256,
  'root package manifest changed from the reviewed baseline');
assert.equal(sha256(readRegular(path.join(ROOT, 'package-lock.json'), 32 * 1024 * 1024)), DESCRIPTOR.unchangedRootPins.lockSha256,
  'root package lock changed from the reviewed baseline');

const manifestBytes = readRegular(path.join(ISOLATED, 'package.json'), 16 * 1024);
const lockBytes = readRegular(path.join(ISOLATED, 'package-lock.json'), 256 * 1024);
assert.equal(sha256(manifestBytes), DESCRIPTOR.approvedLock.manifestSha256, 'isolated package manifest differs from the reviewed manifest');
assert.equal(sha256(lockBytes), DESCRIPTOR.approvedLock.sha256, 'isolated lock differs from the reviewed lock');
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const lock = JSON.parse(lockBytes.toString('utf8'));
assert.equal(manifest.private, true);
assert.equal(manifest.engines.node, '24.22.3');
assert.equal(manifest.engines.npm, '11.19.1');
assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
assert.deepEqual(lock.packages[''].devDependencies, manifest.devDependencies);
for (const [location, specification] of Object.entries({
  'node_modules/xtb-wasm': { name: 'xtb-wasm', version: '2.0.0', integrity: DESCRIPTOR.engine.integrity },
  'node_modules/openchemlib': { name: 'openchemlib', version: '9.26.0', integrity: DESCRIPTOR.peerDependency.integrity },
  'node_modules/xtb-wasm/node_modules/@peterspackman/occjs': { name: '@peterspackman/occjs', version: '0.9.6' },
})) {
  const record = lock.packages[location];
  assert.ok(record, `reviewed runtime lock lacks ${location}`);
  assert.equal(record.version, specification.version);
  if (specification.integrity) assert.equal(record.integrity, specification.integrity);
  const packageFile = exactPath(ISOLATED, path.join(location, 'package.json'));
  const installed = JSON.parse(readRegular(packageFile, 128 * 1024).toString('utf8'));
  assert.equal(installed.name, specification.name); assert.equal(installed.version, specification.version);
}
const occPath = path.join(ISOLATED, 'node_modules/xtb-wasm/node_modules/@peterspackman/occjs');
const assetPins = [
  { source: path.join(occPath, 'dist/occjs.wasm'), sha256: DESCRIPTOR.enginePayload.wasmSha256, published: 'occjs.wasm' },
  { source: path.join(occPath, 'dist/occjs.data'), sha256: DESCRIPTOR.enginePayload.dataSha256, published: 'occjs.data' },
];
const binaryEvidence = assetPins.map(asset => {
  const bytes = readRegular(asset.source, 80 * 1024 * 1024);
  assert.equal(sha256(bytes), asset.sha256, `pinned ${asset.published} asset hash changed`);
  return { path: asset.published, bytes: bytes.length, sha256: asset.sha256 };
});

mkdirSync(DEST, { recursive: true });
const viteEntry = pathToFileURL(exactPath(ISOLATED, 'node_modules/vite/dist/node/index.js')).href;
const { build } = await import(viteEntry);
const buildResult = await build({
  configFile: false,
  root: ISOLATED,
  base: './',
  optimizeDeps: { exclude: ['@peterspackman/occjs', 'xtb-wasm'] },
  worker: { format: 'es' },
  build: {
    target: 'es2022', outDir: DEST, emptyOutDir: true, sourcemap: false, assetsInlineLimit: 0,
    lib: { entry: path.join(ISOLATED, 'entry.mjs'), formats: ['es'], fileName: () => 'occ-gfn2-runtime.js' },
    rollupOptions: { output: { entryFileNames: 'occ-gfn2-runtime.js', chunkFileNames: 'chunks/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } },
  },
});
assert.ok(Array.isArray(buildResult) && buildResult.length === 1);
const entryPath = path.join(DEST, 'occ-gfn2-runtime.js');
const entryBytes = readRegular(entryPath, 2 * 1024 * 1024);

const runtimeRecords = [];
function walk(directory, prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const filename = path.join(directory, entry.name), relative = prefix + entry.name;
    const stat = lstatSync(filename);
    assert.ok(!stat.isSymbolicLink(), 'runtime bundle must not contain symlinks');
    if (entry.isDirectory()) walk(filename, relative + '/');
    else {
      const bytes = readRegular(filename, 100 * 1024 * 1024);
      runtimeRecords.push({ path: `assets/solvers/occ-gfn2/${relative}`, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
}
walk(DEST);
assert.ok(runtimeRecords.some(file => file.path.endsWith('/occ-gfn2-runtime.js')));
assert.ok(runtimeRecords.some(file => file.path.endsWith('.wasm')));
assert.ok(runtimeRecords.some(file => file.path.endsWith('.data')));
assert.ok(!runtimeRecords.some(file => file.path.endsWith('.map')));

mkdirSync(path.join(NOTICE_DIR, 'licenses'), { recursive: true });
const productionPackages = Object.entries(lock.packages)
  .filter(([location, record]) => location.startsWith('node_modules/') && !record.dev && !record.optional)
  .sort(([a], [b]) => a.localeCompare(b, 'en'));
const licenses = [], components = [];
for (const [location, locked] of productionPackages) {
  const packageDir = exactPath(ISOLATED, path.join(location));
  const packageJSON = JSON.parse(readRegular(path.join(packageDir, 'package.json'), 128 * 1024).toString('utf8'));
  assert.equal(packageJSON.version, locked.version, `installed version mismatch: ${location}`);
  const licenseCandidates = readdirSync(packageDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^(?:licen[cs]e|copying|notice)(?:\.[A-Za-z0-9._-]+)?$/iu.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
  assert.ok(licenseCandidates.length > 0, `runtime dependency is missing a full license/notice file: ${location}`);
  const componentLicenses = [];
  for (const candidate of licenseCandidates) {
    const bytes = readRegular(path.join(packageDir, candidate.name), 1024 * 1024);
    const prefix = sha256(Buffer.from(location)).slice(0, 12);
    const filename = `${prefix}-${candidate.name.replace(/[^A-Za-z0-9._-]/gu, '_')}.txt`;
    const target = path.join(NOTICE_DIR, 'licenses', filename);
    writeFileSync(target, bytes, { flag: 'wx' });
    const record = { path: `third-party/occ-gfn2/licenses/${filename}`, bytes: bytes.length, sha256: sha256(bytes) };
    licenses.push(record); componentLicenses.push(record);
  }
  components.push({ name: packageJSON.name, version: packageJSON.version,
    declaredLicense: packageJSON.license ?? 'UNDECLARED', lockIntegrity: locked.integrity ?? null,
    packageLocation: location, licenses: componentLicenses });
}
for (const expected of ['xtb-wasm', 'openchemlib', '@peterspackman/occjs']) {
  assert.ok(components.some(component => component.name === expected), `license inventory omits ${expected}`);
}
cpSync('solver-pipeline/occ-runtime/DISTRIBUTION-NOTICE.md', path.join(NOTICE_DIR, 'SOURCE-NOTICE.md'));
const sourceCommit = String(process.env.GITHUB_SHA || '').toLowerCase();
const sourceRepository = String(process.env.GITHUB_REPOSITORY || '');
assert.match(sourceCommit, /^[a-f0-9]{40}$/u);
assert.equal(sourceRepository, 'wowo515151/crystal-developer');
const sourcePath = file => `https://github.com/${sourceRepository}/blob/${sourceCommit}/${file}`;
const noticePath = path.join(NOTICE_DIR, 'SOURCE-NOTICE.md');
const firstPartyNotice = `\n\n## License route for the combined OCC adapter\n\nThe OCC runtime and first-party OCC adapter glue in the proposed bundle would use the GPL-3.0-or-later route. This decision applies to the combined runtime/glue contribution and does not replace the root project's MIT license for separately covered project material. The full GPL text is included as \`licenses/GNU-GPL-3.0-or-later.txt\`; the original \`Copyright (c) 2026 Warren\` MIT notice is also retained as \`licenses/CrystalDeveloper-MIT.txt\`.\n\n## Exact first-party corresponding-source files for this release\n\n- [OCC runtime entry](<${sourcePath('solver-pipeline/occ-runtime/entry.mjs')}>)\n- [OCC engine adapter and input boundary](<${sourcePath('solver-pipeline/occ-runtime/occ-gfn2-adapter.mjs')}>)\n- [Shared solver-page OCC adapter](<${sourcePath('dataviewer/solvers/adapters/occ-gfn2-adapter.mjs')}>)\n- [Isolated exact package manifest](<${sourcePath('solver-pipeline/occ-runtime/package.json')}>) and [lock](<${sourcePath('solver-pipeline/occ-runtime/package-lock.json')}>)\n- [Pinned browser bundler and license packet builder](<${sourcePath('solver-pipeline/occ-runtime/proposal/build-occ-browser-asset.mjs')}>)\n- [Hosted static-site build and browser acceptance workflow](<${sourcePath('.github/workflows/dataviewer-pages.yml')}>)\n\nThese proposal links identify the first-party files for a future bundle. Public publication is deferred until matching native source closure is available; no upstream recipe link alone is treated as proof that all floating native dependency sources match the shipped WASM.\n`;
writeFileSync(noticePath, readRegular(noticePath, 64 * 1024).toString('utf8') + firstPartyNotice, { flag: 'w' });
const wrapperLicenseBytes = readRegular(path.join(ISOLATED, 'node_modules/xtb-wasm/LICENSE'), 1024 * 1024);
assert.equal(sha256(wrapperLicenseBytes), DESCRIPTOR.engine.licenseSha256, 'xtb-wasm GPL license text hash changed');
assert.match(wrapperLicenseBytes.toString('utf8'), /GNU GENERAL PUBLIC LICENSE[\s\S]*Version 3/u, 'xtb-wasm license asset is not the complete GPL-3.0 text');
const explicitGplPath = path.join(NOTICE_DIR, 'licenses/GNU-GPL-3.0-or-later.txt');
writeFileSync(explicitGplPath, wrapperLicenseBytes, { flag: 'wx' });
const gplTextRecord = { path: 'third-party/occ-gfn2/licenses/GNU-GPL-3.0-or-later.txt', bytes: wrapperLicenseBytes.length, sha256: sha256(wrapperLicenseBytes) };
licenses.push(gplTextRecord);
const rootMitBytes = readRegular(path.join(ROOT, 'LICENSE'), 64 * 1024);
assert.match(rootMitBytes.toString('utf8'), /^MIT License[\s\S]*Copyright \(c\) 2026 Warren/u);
const mitTarget = path.join(NOTICE_DIR, 'licenses/CrystalDeveloper-MIT.txt');
writeFileSync(mitTarget, rootMitBytes, { flag: 'wx' });
const mitTextRecord = { path: 'third-party/occ-gfn2/licenses/CrystalDeveloper-MIT.txt', bytes: rootMitBytes.length, sha256: sha256(rootMitBytes) };
licenses.push(mitTextRecord);
async function acquirePinnedLicense({ name, sourcePath, url, sha256: expectedSha256, license }) {
  assert.ok(url.startsWith(`https://raw.githubusercontent.com/peterspackman/occ/${DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit}/`),
    `${name} license URL must use the reviewed OCC source commit`);
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 200, `${name} license source must be available from its pinned OCC commit`);
  const reader = response.body.getReader(), chunks = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      assert.ok(total > 0 && total <= 64 * 1024, `${name} license text exceeds its size bound`);
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  assert.equal(sha256(bytes), expectedSha256, `${name} source license hash changed`);
  assert.match(bytes.toString('utf8'), /copyright/iu, `${name} license text lacks its expected content marker`);
  const filename = `${name}-LICENSE.txt`;
  writeFileSync(path.join(NOTICE_DIR, 'licenses', filename), bytes, { flag: 'wx' });
  const record = { path: `third-party/occ-gfn2/licenses/${filename}`, bytes: bytes.length, sha256: expectedSha256 };
  licenses.push(record);
  components.push({ name, version: DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit,
    declaredLicense: license, packageLocation: sourcePath, licenses: [record], sourceUrl: url, sourceCommit: DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit });
  return record;
}
const nativeLicenseRecords = await Promise.all([
  acquirePinnedLicense({ name: 'gau2grid', sourcePath: 'src/3rdparty/gau2grid/LICENSE',
    url: 'https://raw.githubusercontent.com/peterspackman/occ/b3779c33db14dbef7a1d501e3080a8bc6c23d684/src/3rdparty/gau2grid/LICENSE',
    sha256: '7c3479c688a4a5d5d46d812e374d8f6a6d7a894deaca52e07c900f63e183be61', license: 'BSD-3-Clause' }),
  acquirePinnedLicense({ name: 'libecpint', sourcePath: 'src/3rdparty/libecpint/LICENSE',
    url: 'https://raw.githubusercontent.com/peterspackman/occ/b3779c33db14dbef7a1d501e3080a8bc6c23d684/src/3rdparty/libecpint/LICENSE',
    sha256: 'bde719c30ab558b34fcff5ac4b18f2f411d78a419762fcbfe985debb08ec982c', license: 'MIT' }),
]);
components.sort((a, b) => String(a.packageLocation).localeCompare(String(b.packageLocation), 'en'));
appendFileSync(noticePath, `\n\n## Native dependency license texts\n\nThe pinned OCC source build records these vendored native dependencies. Their original license files are retained byte-for-byte in this site and hash-checked against the exact OCC source commit during the hosted release build:\n\n- [gau2grid license at OCC ${DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit}](<https://github.com/peterspackman/occ/blob/${DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit}/src/3rdparty/gau2grid/LICENSE>) — BSD-3-Clause\n- [libecpint license at OCC ${DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit}](<https://github.com/peterspackman/occ/blob/${DESCRIPTOR.enginePayload.binaryBuildProvenance.occSourceCommit}/src/3rdparty/libecpint/LICENSE>) — MIT\n`);
const noticeBytes = readRegular(noticePath, 64 * 1024);

const runtimeManifest = {
  schema: 1,
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT },
  package: { name: manifest.name, version: manifest.version, manifestSha256: sha256(manifestBytes), lockSha256: sha256(lockBytes),
    node: process.version, npm: '11.19.1', vite: manifest.devDependencies.vite },
  engine: { name: 'xtb-wasm', version: DESCRIPTOR.engine.version, integrity: DESCRIPTOR.engine.integrity,
    bundledEngine: { name: '@peterspackman/occjs', version: DESCRIPTOR.enginePayload.version,
      declaredLicense: DESCRIPTOR.enginePayload.license, binaryBuildProvenance: DESCRIPTOR.enginePayload.binaryBuildProvenance },
    assets: binaryEvidence, entry: { path: 'assets/solvers/occ-gfn2/occ-gfn2-runtime.js', bytes: entryBytes.length, sha256: sha256(entryBytes) } },
  dependencies: components, runtimeFiles: runtimeRecords, notices: { sourceNotice: 'third-party/occ-gfn2/SOURCE-NOTICE.md',
    sourceNoticeSha256: sha256(noticeBytes), distributionLicense: 'GPL-3.0-or-later',
    firstPartyCopyright: 'Copyright (c) 2026 Warren', fullLicenseTexts: licenses,
    nativeSourceLicenseTexts: nativeLicenseRecords,
    matchingSourceLinks: [
      { name: 'occ-runtime-entry', url: sourcePath('solver-pipeline/occ-runtime/entry.mjs') },
      { name: 'occ-engine-adapter', url: sourcePath('solver-pipeline/occ-runtime/occ-gfn2-adapter.mjs') },
      { name: 'shared-ui-adapter', url: sourcePath('dataviewer/solvers/adapters/occ-gfn2-adapter.mjs') },
      { name: 'isolated-package-manifest', url: sourcePath('solver-pipeline/occ-runtime/package.json') },
      { name: 'isolated-lock', url: sourcePath('solver-pipeline/occ-runtime/package-lock.json') },
  { name: 'browser-bundler-and-license-packet', url: sourcePath('solver-pipeline/occ-runtime/proposal/build-occ-browser-asset.mjs') },
      { name: 'hosted-release-workflow', url: sourcePath('.github/workflows/dataviewer-pages.yml') },
    ] },
  limitations: ['Static same-origin JavaScript/WASM bundle; no external requests or server calculation.',
    'Runtime scientific evidence remains bounded to neutral closed-shell water; chemical accuracy outside that fixture is not asserted.',
    'License/source notices describe the shipped components; they do not grant an exception to applicable GPL terms.'],
};
writeFileSync(path.join(DEST, 'runtime-manifest.json'), JSON.stringify(runtimeManifest, null, 2) + '\n', { flag: 'wx' });

const noticesPath = path.join(DIST, 'third-party/notices.json');
const notices = JSON.parse(readRegular(noticesPath, 2 * 1024 * 1024).toString('utf8'));
assert.equal(notices.schema, 1);
notices.components.push(...components.map(component => ({ ...component, role: 'occ-gfn2-browser-runtime', licenseTextStatus: 'included' })));
notices.components.push({ name: 'CrystalDeveloper OCC runtime and adapter glue', version: sourceCommit,
  role: 'occ-gfn2-combined-browser-runtime', declaredLicense: 'GPL-3.0-or-later',
  licenseTextStatus: 'full GPL text included; root MIT notice separately retained', licenses: [gplTextRecord, mitTextRecord] });
writeFileSync(noticesPath, JSON.stringify(notices, null, 2) + '\n');

console.log(JSON.stringify({ state: 'passed', entry: runtimeManifest.engine.entry,
  runtimeFileCount: runtimeRecords.length, productionPackageCount: components.length, licenseTextCount: licenses.length,
  wasmSha256: binaryEvidence.find(asset => asset.path === 'occjs.wasm').sha256,
  dataSha256: binaryEvidence.find(asset => asset.path === 'occjs.data').sha256 }, null, 2));
