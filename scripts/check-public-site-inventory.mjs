import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { projectPublicWorkbenchPacks } from './public-workbench-pack-projection.mjs';
import { assertPublicElectronicInventory } from './public-electronic-rights-projection.mjs';
import { checkPublicSolverInventory, publicSolverReceipts } from './check-public-solver-inventory.mjs';
import { projectPublicSolverCatalogue } from './project-public-solver-catalogue.mjs';
import { checkPublicDataViewerSource } from './check-public-dataviewer-source-origin.mjs';
import { versionDataViewerText } from './version-dataviewer-assets.mjs';
import { isPublicProfileVerification } from './public-profile-verification-identity.mjs';
import { publicInventoryFailureAnnotation } from './public-inventory-diagnostics.mjs';
import { publicCafesPayloadReceipts } from './public-cafes-payload-receipts.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// The native inventory also covers the projected packs. Their more specific
// origin is the independently verified pack receipt, registered below.
export function nativePublicOriginPath(relative) {
  if (relative.startsWith('data-packs/')) return null;
  return relative === 'index.html' ? 'workbench.html' : relative;
}

export function assertNativePackReceipts(nativeFiles, packs) {
  const nativePacks = nativeFiles.filter(file => file.path.startsWith('data-packs/'));
  const expected = new Map(packs.map(pack => [`data-packs/${pack.path}`, pack]));
  assert.equal(expected.size, packs.length);
  assert.equal(nativePacks.length, expected.size, 'native pack inventory must match the exact projected pack set');
  const seen = new Set();
  for (const file of nativePacks) {
    const pack = expected.get(file.path);
    assert.ok(pack && !seen.has(file.path), `unknown or duplicate native pack: ${file.path}`);
    assert.equal(file.bytes, pack.bytes);
    assert.equal(file.sha256, pack.sha256);
    seen.add(file.path);
  }
}

// Checks the actual pre-metadata site inventory. Other builder-specific
// staging and rights checks remain necessary for the generated runtime assets.
export function checkPublicSiteInventory(options) {
  let phase = 'initial';
  try {
    return checkPublicSiteInventoryImpl(options, value => { phase = value; });
  } catch (error) {
    if (isPublicProfileVerification(process.env)) console.log(publicInventoryFailureAnnotation(phase));
    throw error;
  }
}

function checkPublicSiteInventoryImpl({ root, files, stages, sourceRoot = process.cwd(), commit = process.env.GITHUB_SHA }, setPhase) {
  setPhase('path-safety');
  const byPath = new Map(files.map(file => [file.path, file]));
  assert.equal(byPath.size, files.length);
  for (const file of files) {
    assert.ok(!/(?:^|\/)(?:\.env[^/]*|private|secrets|node_modules|[^/]*\.(?:pem|key))$/iu.test(file.path));
    assert.ok(!/gansu[^/]*\.(?:wasm|zip|gz)$|\/gansu-runtime\//iu.test(file.path), 'held GANSU runtime is forbidden');
  }
  const readJson = relative => JSON.parse(readFileSync(path.join(root, ...relative.split('/')), 'utf8'));
  setPhase('withheld-catalogue');
  const sourceCatalogue = JSON.parse(readFileSync(path.join(sourceRoot, 'dataviewer/solvers/catalogue.json'), 'utf8'));
  const { catalogue, withheld } = projectPublicSolverCatalogue(sourceCatalogue, sourceRoot);
  assert.deepEqual(readJson('dataviewer/solvers/catalogue.json'), catalogue);
  assert.equal(readFileSync(path.join(root, 'dataviewer/solvers/public-runtime-availability.mjs'), 'utf8'),
    `export const WITHHELD_PUBLIC_SOLVERS = Object.freeze(${JSON.stringify(withheld.map(item => item.id))});\n`);
  assert.deepEqual(stages.publicSolverRuntimes.engines, ['nmajs', 'openmm', 'lammps']);
  for (const item of withheld) {
    assert.ok(!files.some(file => file.path.startsWith(`${item.directory}/`)), `held ${item.id} runtime found in site`);
  }
  setPhase('pack-receipts');
  const packs = projectPublicWorkbenchPacks(path.join(sourceRoot, 'apps/web/public/data-packs'));
  const actualPacks = files.filter(file => file.path.startsWith('data-packs/'));
  assert.equal(actualPacks.length, packs.length);
  for (const pack of packs) {
    const actual = byPath.get(`data-packs/${pack.path}`);
    assert.ok(actual); assert.equal(actual.bytes, pack.bytes); assert.equal(actual.sha256, pack.sha256);
  }
  setPhase('electronic-inventory');
  const manifest = readJson('dataviewer/orbitals/library.json');
  assertPublicElectronicInventory(manifest);
  assert.equal(manifest.datasets.length, 101);
  assert.equal(manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0), 9338);
  const historical = JSON.parse(readFileSync(path.join(sourceRoot, 'electronic-pipeline/fixtures/baseline-728871/library.json'), 'utf8'));
  const heldHashes = new Set(historical.datasets.filter(dataset => dataset.id !== 'materials-cloud-al-neutral')
    .flatMap(dataset => dataset.fields.map(field => field.sha256)));
  assert.ok(files.every(file => !heldHashes.has(file.sha256)), 'held electronic payload found in site');
  setPhase('native-build-inventory');
  const original = readJson('asset-inventory.json');
  assertNativePackReceipts(original.files, packs);
  for (const entry of original.files) {
    const actual = byPath.get(entry.path === 'index.html' ? 'workbench.html' : entry.path);
    assert.ok(actual, `missing original workbench file ${entry.path}`);
    assert.equal(actual.bytes, entry.bytes); assert.equal(actual.sha256, entry.sha256);
  }
  setPhase('renderer-notices');
  const notices = readJson('third-party/notices.json');
  for (const component of notices.components.filter(item => item.role === 'observed-browser-bundle')) {
    assert.ok(component.licenses.length, `missing browser license text for ${component.name}`);
    for (const license of component.licenses) {
      const actual = byPath.get(license.path);
      assert.ok(actual, `missing license ${license.path}`);
      assert.equal(actual.bytes, license.bytes); assert.equal(actual.sha256, license.sha256);
    }
  }
  const lock = JSON.parse(readFileSync(path.join(sourceRoot, 'package-lock.json'), 'utf8'));
  const renderer = lock.packages['node_modules/3dmol'];
  assert.equal(renderer.version, '3.0.0'); assert.equal(renderer.license, 'BSD-3-Clause');
  assert.match(renderer.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/u);
  const rendererSource = readFileSync(path.join(sourceRoot, 'node_modules/3dmol/build/3Dmol-min.js'));
  assert.equal(byPath.get('assets/dataviewer-3dmol.js')?.sha256, sha(rendererSource));
  const rendererNotice = notices.components.find(component => component.name === '3dmol' && component.version === '3.0.0');
  assert.equal(rendererNotice?.declaredLicense, 'BSD-3-Clause');
  const rendererLicense = sha(readFileSync(path.join(sourceRoot, 'node_modules/3dmol/LICENSE')));
  assert.ok(rendererNotice.licenses.some(license => license.sha256 === rendererLicense), 'renderer license text is not linked');
  const portal = readFileSync(path.join(sourceRoot, 'dataviewer-portal.html'));
  assert.equal(byPath.get('index.html')?.sha256, sha(portal));
  assert.equal(byPath.get('LICENSE')?.sha256, sha(readFileSync(path.join(sourceRoot, 'LICENSE'))));
  setPhase('solver-receipts');
  const solverInventory = checkPublicSolverInventory(files, stages);
  setPhase('source-transform');
  const sourceFiles = checkPublicDataViewerSource(files, { root: sourceRoot, commit });
  setPhase('scheduler');
  const scheduler = versionDataViewerText(stripTypeScriptTypes(readFileSync(path.join(sourceRoot,
    'packages/runner/src/scheduler.ts'), 'utf8'), { mode: 'strip' }), 'native-scheduler.mjs', commit);
  assert.equal(byPath.get('dataviewer/solvers/adapters/native-scheduler.mjs')?.sha256, sha(scheduler),
    'generated scheduler must match the first-party TypeScript source');
  // Every emitted path must be covered by an independently checked origin.
  setPhase('origin-registration');
  const origins = new Map();
  const register = (relative, origin) => {
    assert.ok(!origins.has(relative), `ambiguous public origin: ${relative}`);
    origins.set(relative, origin);
  };
  for (const file of sourceFiles) register(file.path, file.origin);
  for (const entry of original.files) {
    const relative = nativePublicOriginPath(entry.path);
    if (relative !== null) register(relative, 'native-build-inventory');
  }
  for (const entry of publicSolverReceipts(stages)) register(entry.path, 'pinned-solver-receipt');
  for (const pack of packs) register(`data-packs/${pack.path}`, 'indexed-workbench-pack');
  const cafesCatalogueRoot = path.join(sourceRoot, 'electronic-pipeline/fixtures/cafes-qm9/catalogue');
  const cafesReceipts = publicCafesPayloadReceipts(manifest,
    JSON.parse(readFileSync(path.join(cafesCatalogueRoot, 'catalogue.json'), 'utf8')),
    JSON.parse(readFileSync(path.join(cafesCatalogueRoot, 'stage-report.json'), 'utf8')), files);
  for (const receipt of cafesReceipts) register(receipt.path, 'validated-cafes-shared-payload');
  for (const dataset of manifest.datasets.filter(item => item.providerId !== 'cafes-qm9-spatial')) for (const field of dataset.fields) {
    assert.equal(typeof field.file, 'string');
    const relative = `dataviewer/orbitals/${field.file}`;
    if (!origins.has(relative)) register(relative, 'validated-electronic-field');
  }
  for (const relative of ['index.html', 'LICENSE', 'assets/dataviewer-3dmol.js', 'asset-inventory.json', 'release.json',
    'dataviewer/orbitals/library.json', 'dataviewer/orbitals/NOTICES.txt', 'dataviewer/orbitals/CAFES-QM9-NOTICE.txt',
    'dataviewer/solvers/catalogue.json', 'dataviewer/solvers/public-runtime-availability.mjs',
    'dataviewer/solvers/adapters/native-scheduler.mjs']) {
    if (!origins.has(relative)) register(relative, 'checked-builder-output');
  }
  setPhase('origin-completeness');
  for (const file of files) assert.ok(origins.has(file.path), `unclassified public site path: ${file.path}`);
  const originRows = files.map(file => ({ path: file.path, sha256: file.sha256, origin: origins.get(file.path) }));
  const originCounts = {};
  for (const row of originRows) originCounts[row.origin] = (originCounts[row.origin] ?? 0) + 1;
  return { files: files.length, bytes: files.reduce((sum, file) => sum + file.bytes, 0), solverInventory,
    verifiedDataViewerSourceFiles: sourceFiles.length, classifiedPaths: files.length, originCounts,
    originInventorySHA256: sha(JSON.stringify(originRows)),
    packFiles: packs.length, electronicDatasets: 101, electronicFields: 9338,
    scope: 'pack and staged solver closure, electronic withholding, workbench inventory, renderer and bundled license linkage',
    inventorySHA256: sha(JSON.stringify(files)) };
}
