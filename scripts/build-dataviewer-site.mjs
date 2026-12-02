import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { assertHostedEnvironment } from './acquisition.mjs';

// Keep the native runner boundary before invoking the existing release builder.
assertHostedEnvironment();
assert.equal(process.env.RELEASE_PROFILE, 'r1', 'DataViewer site uses the R1 native build');
assert.equal(process.env.RELEASE_R1_ENABLED, 'true', 'DataViewer site requires explicit R1 enablement');

const root = process.cwd();
const dist = path.resolve(root, 'dist');
const evidenceDir = path.resolve(root, 'dataviewer-evidence');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const writeJson = (name, value) => writeFileSync(path.join(dist, name), JSON.stringify(value, null, 2) + '\n');

execFileSync(process.execPath, ['scripts/build-release.mjs'], { cwd: root, stdio: 'inherit', env: process.env });
assert.ok(existsSync(path.join(dist, 'index.html')), 'existing build must produce workbench at index.html');
assert.ok(existsSync(path.join(root, 'dataviewer-portal.html')), 'first-party portal is required');
assert.ok(existsSync(path.join(root, 'dataviewer/index.html')), 'first-party DataViewer is required');

renameSync(path.join(dist, 'index.html'), path.join(dist, 'workbench.html'));
cpSync(path.join(root, 'dataviewer-portal.html'), path.join(dist, 'index.html'));
cpSync(path.join(root, 'dataviewer'), path.join(dist, 'dataviewer'), { recursive: true, dereference: false, filter: source => {
  const relative = path.relative(path.join(root, 'dataviewer'), source);
  return !relative.split(path.sep).some(part => part === 'node_modules' || part.startsWith('.'));
} });

const molPath = path.join(root, 'node_modules/3dmol/build/3Dmol-min.js');
assert.ok(existsSync(molPath), 'locked 3dmol package lacks expected build/3Dmol-min.js');
const molStat = lstatSync(molPath);
assert.ok(molStat.isFile() && !molStat.isSymbolicLink(), '3dmol asset must be a regular package file');
const molDir = path.join(dist, 'assets');
mkdirSync(molDir, { recursive: true });
cpSync(molPath, path.join(molDir, 'dataviewer-3dmol.js'));

// Generated scientific volumes are supplied by the separately guarded hosted
// preparation/calculation stage. Validate them before adding them to the final
// site inventory so a missing, example-only, mismatched, or empty manifest can
// never quietly produce a structure-only release.
const orbitalRoot = path.join(dist, 'dataviewer/orbitals');
const orbitalManifestPath = path.join(orbitalRoot, 'library.json');
const orbitalEvidencePath = path.join(root, 'orbital-evidence/report.json');
assert.ok(existsSync(orbitalManifestPath), 'hosted orbital generation must produce dataviewer/orbitals/library.json');
assert.ok(existsSync(orbitalEvidencePath), 'hosted orbital generation evidence is required');
const orbitalManifestStat = lstatSync(orbitalManifestPath);
assert.ok(orbitalManifestStat.isFile() && !orbitalManifestStat.isSymbolicLink() && orbitalManifestStat.size <= 1024 * 1024,
  'orbital library manifest must be a bounded ordinary file');
const orbitalManifestBytes = readFileSync(orbitalManifestPath);
const orbitalManifest = JSON.parse(orbitalManifestBytes.toString('utf8'));
assert.equal(orbitalManifest.schema, 1, 'unsupported orbital library schema');
assert.ok(Array.isArray(orbitalManifest.datasets) && orbitalManifest.datasets.length >= 7, 'orbital library must include the reviewed molecular set and periodic diamond');
assert.equal(orbitalManifest.sourceCommit, process.env.GITHUB_SHA, 'orbital data must be bound to this source commit');
assert.equal(orbitalManifest.sourceRepository, process.env.GITHUB_REPOSITORY, 'orbital data must be bound to this repository');
assert.equal(orbitalManifest.sourceRef, process.env.GITHUB_REF, 'orbital data must be bound to this source ref');
assert.equal(String(orbitalManifest.workflowRunAttempt), process.env.GITHUB_RUN_ATTEMPT, 'orbital data must be bound to this workflow attempt');
assert.ok(typeof orbitalManifest.workflowRunId === 'string' && /^\d{1,20}$/.test(orbitalManifest.workflowRunId), 'orbital manifest needs hosted run provenance');
assert.ok(orbitalManifest.toolchain && typeof orbitalManifest.toolchain === 'object', 'orbital manifest must record the pinned toolchain');
assert.equal(typeof orbitalManifest.notices, 'string', 'orbital tool license notices must be retained');
const orbitalNoticesPath = path.join(orbitalRoot, orbitalManifest.notices);
assert.ok(path.dirname(orbitalNoticesPath) === orbitalRoot && existsSync(orbitalNoticesPath), 'orbital tool notices must stay inside the library');
const orbitalNoticesStat = lstatSync(orbitalNoticesPath);
assert.ok(orbitalNoticesStat.isFile() && !orbitalNoticesStat.isSymbolicLink() && orbitalNoticesStat.size <= 10 * 1024 * 1024,
  'orbital tool notices must be bounded ordinary text');
const orbitalNoticesBytes = readFileSync(orbitalNoticesPath);
assert.ok(!orbitalNoticesBytes.includes(0), 'orbital tool notices must be text');
const orbitalEvidence = JSON.parse(readFileSync(orbitalEvidencePath, 'utf8'));
assert.equal(orbitalEvidence.state, 'passed', 'orbital generator evidence must report a successful calculation');
assert.equal(orbitalEvidence.sourceCommit, process.env.GITHUB_SHA, 'orbital generator evidence must match this source commit');
assert.equal(orbitalEvidence.sourceRepository, process.env.GITHUB_REPOSITORY, 'orbital generator evidence must match this repository');
assert.equal(orbitalEvidence.sourceRef, process.env.GITHUB_REF, 'orbital generator evidence must match this source ref');
assert.equal(String(orbitalEvidence.workflowRunAttempt), process.env.GITHUB_RUN_ATTEMPT, 'orbital generator evidence must match this run attempt');
assert.equal(orbitalEvidence.workflowRunId, process.env.GITHUB_RUN_ID, 'orbital generator evidence must match this workflow run');
assert.equal(orbitalEvidence.manifestSHA256, sha256(orbitalManifestBytes), 'orbital generator evidence does not bind the final manifest');

const knownAtomicNumber = { H: 1, C: 6, N: 7, O: 8 };
const bohrAngstrom = 0.529177210903;
function parseXyzGeometry(dataset) {
  const geometry = dataset.geometry;
  assert.equal(geometry?.format, 'xyz', `dataset ${dataset.id} needs XYZ geometry`);
  assert.equal(geometry?.units, 'angstrom', `dataset ${dataset.id} geometry units must be angstrom`);
  assert.equal(sha256(Buffer.from(geometry.data, 'utf8')), geometry.sha256, `dataset ${dataset.id} geometry hash mismatch`);
  const lines = geometry.data.trim().split(/\r?\n/u);
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && lines.length === count + 2, `dataset ${dataset.id} XYZ geometry is malformed`);
  const atoms = lines.slice(2).map(line => {
    const [symbol, ...coordinates] = line.trim().split(/\s+/u);
    const xyz = coordinates.slice(0, 3).map(Number);
    assert.ok(Object.hasOwn(knownAtomicNumber, symbol) && xyz.length === 3 && xyz.every(Number.isFinite), `dataset ${dataset.id} contains unsupported geometry`);
    return { symbol, xyz };
  });
  return atoms;
}
function inspectCube(text, dataset) {
  assert.ok(text.length <= 16 * 1024 * 1024 && !text.includes('\0'), 'generated CUBE text exceeds its size bound or contains binary data');
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  assert.ok(lines.length >= 7, 'generated CUBE is missing its header');
  const atomHeader = lines[2].trim().split(/\s+/u).map(Number);
  const signedAtoms = atomHeader[0];
  assert.ok(Number.isSafeInteger(signedAtoms) && signedAtoms > 0 && signedAtoms <= 25_000, 'generated CUBE must use a bounded single-field atom header');
  const originBohr = atomHeader.slice(1, 4);
  assert.equal(originBohr.length, 3);
  assert.ok(originBohr.every(Number.isFinite), 'generated CUBE origin is invalid');
  const size = [], axesBohr = [];
  for (let index = 0; index < 3; index++) {
    const row = lines[3 + index].trim().split(/\s+/u).map(Number);
    assert.ok(Number.isSafeInteger(row[0]) && row[0] > 0 && row.length >= 4 && row.slice(1, 4).every(Number.isFinite), 'generated CUBE grid axis is invalid');
    size.push(row[0]); axesBohr.push(row.slice(1, 4));
  }
  const voxelCount = size.reduce((a, b) => a * b, 1);
  assert.ok(Number.isSafeInteger(voxelCount) && voxelCount > 0 && voxelCount <= 1_000_000, 'generated CUBE voxel count exceeds the viewer bound');
  const geometryAtoms = parseXyzGeometry(dataset);
  assert.equal(signedAtoms, geometryAtoms.length, `dataset ${dataset.id} field atom count differs from calculation geometry`);
  const cubeAtoms = [];
  for (let index = 0; index < signedAtoms; index++) {
    const row = lines[6 + index]?.trim().split(/\s+/u).map(Number);
    assert.ok(row && row.length >= 5 && row.slice(0, 5).every(Number.isFinite), 'generated CUBE atom row is invalid');
    cubeAtoms.push(row);
  }
  for (let index = 0; index < cubeAtoms.length; index++) {
    const atom = cubeAtoms[index], geometry = geometryAtoms[index];
    assert.equal(atom[0], knownAtomicNumber[geometry.symbol], `dataset ${dataset.id} CUBE atom order differs from geometry`);
    for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(atom[axis + 2] * bohrAngstrom - geometry.xyz[axis]) < 2e-5,
      `dataset ${dataset.id} CUBE atom coordinates differ from calculation geometry`);
  }
  const dataStart = 6 + signedAtoms;
  const tokens = lines.slice(dataStart).join(' ').trim().split(/\s+/u).filter(Boolean);
  assert.equal(tokens.length, voxelCount, 'generated single-field CUBE data count does not match grid');
  let minimum = Infinity, maximum = -Infinity;
  for (const token of tokens) {
    const value = Number(token);
    assert.ok(Number.isFinite(value), 'generated CUBE contains an invalid scalar');
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  return { size, originBohr, axesBohr, minimum, maximum };
}
const orbitalSummary = { datasets: [], fieldCount: 0, signedOrbitalCount: 0, positiveDensityCount: 0, periodicDiamond: false };
const seenDatasetIds = new Set();
for (const dataset of orbitalManifest.datasets) {
  assert.ok(dataset && typeof dataset.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(dataset.id) && !seenDatasetIds.has(dataset.id), 'orbital dataset IDs must be unique safe identifiers');
  seenDatasetIds.add(dataset.id);
  const geometry = parseXyzGeometry(dataset);
  assert.ok(dataset.calculation?.software && dataset.calculation?.version && dataset.calculation?.converged === true
    && Number.isFinite(dataset.calculation?.energyHartree) && Number.isSafeInteger(dataset.calculation?.electrons), `dataset ${dataset.id} lacks calculation provenance`);
  assert.ok(dataset.calculation.sourceGeometry?.url && /^[a-f0-9]{64}$/i.test(dataset.calculation.sourceGeometry?.sha256 || ''), `dataset ${dataset.id} needs source geometry provenance`);
  assert.ok(Array.isArray(dataset.references) && dataset.references.length >= 1, `dataset ${dataset.id} needs source references`);
  assert.ok(Array.isArray(dataset.fields) && dataset.fields.length >= 1, `dataset ${dataset.id} has no scientific fields`);
  for (const field of dataset.fields) {
    assert.ok(['orbital', 'electron-density', 'valence-electron-density'].includes(field.quantity), `dataset ${dataset.id} has an unsupported field type`);
    assert.ok(typeof field.file === 'string' && !field.file.startsWith('/') && !field.file.includes('\\')
      && field.file.split('/').every(part => part && part !== '.' && part !== '..' && /^[A-Za-z0-9._-]+$/.test(part)), `field ${field.id} has an unsafe path`);
    assert.ok(Number.isSafeInteger(field.bytes) && field.bytes > 0 && field.bytes <= 32 * 1024 * 1024
      && Number.isSafeInteger(field.textBytes) && field.textBytes > 0 && field.textBytes <= 16 * 1024 * 1024, `field ${field.id} exceeds its published size limit`);
    assert.match(field.sha256 || '', /^[a-f0-9]{64}$/i, `field ${field.id} lacks a compressed SHA-256`);
    assert.match(field.textSHA256 || '', /^[a-f0-9]{64}$/i, `field ${field.id} lacks a text SHA-256`);
    assert.ok(typeof field.units === 'string' && field.units.length > 0 && typeof field.label === 'string' && field.label.length > 0,
      `field ${field.id} needs units and a label`);
    const volumePath = path.resolve(orbitalRoot, field.file);
    assert.ok(volumePath.startsWith(orbitalRoot + path.sep), `field ${field.id} escapes the orbital data directory`);
    const stat = lstatSync(volumePath);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, `field ${field.id} must be an ordinary single-link file`);
    const compressed = readFileSync(volumePath);
    assert.equal(compressed.length, field.bytes, `field ${field.id} compressed byte count mismatch`);
    assert.equal(sha256(compressed), field.sha256.toLowerCase(), `field ${field.id} compressed hash mismatch`);
    const raw = field.compression === 'gzip' ? gunzipSync(compressed, { maxOutputLength: 16 * 1024 * 1024 }) : compressed;
    assert.equal(raw.length, field.textBytes, `field ${field.id} decompressed byte count mismatch`);
    assert.equal(sha256(raw), field.textSHA256.toLowerCase(), `field ${field.id} text hash mismatch`);
    const inspected = inspectCube(raw.toString('ascii'), dataset);
    assert.deepEqual(inspected.size, field.grid?.size, `field ${field.id} grid dimensions differ from manifest`);
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs(inspected.originBohr[axis] - field.grid.originBohr[axis]) < 1e-9, `field ${field.id} grid origin differs from manifest`);
      for (let component = 0; component < 3; component++) assert.ok(Math.abs(inspected.axesBohr[axis][component] - field.grid.axesBohr[axis][component]) < 1e-9,
        `field ${field.id} grid axes differ from manifest`);
    }
    assert.ok(Math.abs(inspected.minimum - field.minimum) < 1e-9 && Math.abs(inspected.maximum - field.maximum) < 1e-9,
      `field ${field.id} value range differs from manifest`);
    if (field.quantity === 'orbital') {
      assert.ok(inspected.maximum > 1e-5 || inspected.minimum < -1e-5, `orbital ${field.id} has no nonzero wavefunction values`);
      assert.ok(Number.isSafeInteger(field.orbitalIndex) && Number.isFinite(field.energyHartree) && Number.isFinite(field.energyEV)
        && Number.isFinite(field.occupation), `orbital ${field.id} lacks eigenvalue/occupation metadata`);
      orbitalSummary.signedOrbitalCount++;
    } else {
      assert.ok(inspected.maximum > 0 && inspected.minimum >= -1e-7, `density ${field.id} must be a nonnegative positive-valued field`);
      orbitalSummary.positiveDensityCount++;
    }
    orbitalSummary.fieldCount++;
  }
  orbitalSummary.datasets.push({ id: dataset.id, formula: dataset.formula, kind: dataset.kind, atoms: geometry.length,
    fields: dataset.fields.map(field => ({ id: field.id, quantity: field.quantity, bytes: field.bytes, sha256: field.sha256 })) });
}
const water = orbitalManifest.datasets.find(dataset => dataset.kind === 'molecule' && dataset.formula?.replace(/\s+/gu, '').toUpperCase() === 'H2O');
assert.ok(water, 'a real calculation-derived H2O molecular dataset is required');
assert.ok(water.fields.some(field => field.quantity === 'orbital' && /^HOMO\s*\(/i.test(field.label))
  && water.fields.some(field => field.quantity === 'orbital' && /^LUMO\s*\(/i.test(field.label)), 'water requires real HOMO and LUMO orbitals');
for (const field of water.fields.filter(field => field.quantity === 'orbital' && /^(?:HOMO|LUMO)\s*\(/i.test(field.label))) {
  const volumePath = path.resolve(orbitalRoot, field.file);
  const compressed = readFileSync(volumePath);
  const raw = field.compression === 'gzip' ? gunzipSync(compressed, { maxOutputLength: 16 * 1024 * 1024 }) : compressed;
  const values = inspectCube(raw.toString('ascii'), water);
  assert.ok(values.minimum < -1e-5 && values.maximum > 1e-5, `water ${field.label} must contain both calculated CUBE phase signs`);
}
assert.ok(water.fields.some(field => field.quantity === 'electron-density'), 'water requires a separately labelled total electron density');
const benzene = orbitalManifest.datasets.find(dataset => dataset.kind === 'molecule' && dataset.formula?.replace(/\s+/gu, '').toUpperCase() === 'C6H6');
assert.ok(benzene && benzene.fields.some(field => field.quantity === 'orbital' && /^HOMO\s*\(/i.test(field.label)), 'a second molecular orbital reference (benzene HOMO) is required');
assert.ok(orbitalManifest.datasets.filter(dataset => dataset.kind === 'molecule').length >= 5, 'multiple molecular calculations are required');
const diamond = orbitalManifest.datasets.find(dataset => dataset.kind === 'crystal' && dataset.formula?.replace(/\s+/gu, '').toUpperCase() === 'C');
assert.ok(diamond && diamond.geometry.latticeVectorsAngstrom && diamond.calculation.pseudopotential
  && Array.isArray(diamond.calculation.kPoints), 'periodic diamond needs a lattice and pseudopotential/k-point provenance');
const diamondAtoms = parseXyzGeometry(diamond);
assert.ok(diamondAtoms.length >= 2 && diamondAtoms.every(atom => atom.symbol === 'C'), 'periodic diamond must be a pure-carbon cell');
const lattice = diamond.geometry.latticeVectorsAngstrom;
assert.ok(lattice.length === 3 && lattice.every(row => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite)), 'diamond lattice vectors are invalid');
const distances = (a, b) => Math.hypot(...a.map((value, axis) => value - b[axis]));
for (const atom of diamondAtoms) {
  const neighbors = [];
  for (let other = 0; other < diamondAtoms.length; other++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    if (other === diamondAtoms.indexOf(atom) && i === 0 && j === 0 && k === 0) continue;
    const translated = [0, 1, 2].map(axis => diamondAtoms[other].xyz[axis] + i * lattice[0][axis] + j * lattice[1][axis] + k * lattice[2][axis]);
    const distance = distances(atom.xyz, translated);
    if (distance > 1e-6 && distance < 1.8) neighbors.push(distance);
  }
  assert.equal(neighbors.length, 4, 'periodic diamond geometry must have exactly four tetrahedral nearest neighbors per carbon');
}
assert.ok(diamond.fields.some(field => field.quantity === 'valence-electron-density'), 'periodic diamond needs a separately labelled valence electron-density field');
assert.ok(orbitalSummary.signedOrbitalCount >= 10 && orbitalSummary.positiveDensityCount >= 7, 'calculation library lacks the required real orbital and density fields');
orbitalSummary.periodicDiamond = true;

// The old R1 inventory is preserved as provenance. It describes the original
// workbench build and is expressly superseded for final-site path claims.
const priorInventory = JSON.parse(readFileSync(path.join(dist, 'asset-inventory.json'), 'utf8'));
const priorRelease = JSON.parse(readFileSync(path.join(dist, 'release.json'), 'utf8'));
const notices = JSON.parse(readFileSync(path.join(dist, 'third-party/notices.json'), 'utf8'));
const rendererNotice = notices.components.find(component => component.name === '3dmol');
assert.ok(rendererNotice && rendererNotice.licenses?.length > 0, 'pinned renderer license text must be retained');
function walk(directory, collected = [], prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    assert.ok(!entry.isSymbolicLink(), 'published tree must not contain symlinks');
    const relative = prefix + entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(absolute, collected, relative + '/');
    else {
      const stat = lstatSync(absolute);
      assert.ok(stat.isFile() && stat.nlink === 1, 'published files must be ordinary single-link files');
      const bytes = readFileSync(absolute);
      assert.ok(bytes.length <= 100 * 1024 * 1024, 'individual published file exceeds size bound');
      collected.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
  return collected;
}
const files = walk(dist);
const record = {
  schema: 1,
  application: 'Crystal DataViewer + CrystalDeveloper workbench',
  source: { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
    workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT },
  nativeBuild: { profile: 'r1', releaseId: priorRelease.releaseId, releasePath: 'release.json',
    releaseSHA256: sha256(readFileSync(path.join(dist, 'release.json'))) },
  routes: { portal: 'index.html', dataViewer: 'dataviewer/index.html', workbench: 'workbench.html',
    basePath: '/crystal-developer/' },
  supersedes: { path: 'asset-inventory.json', status: 'original-workbench-build-inventory; not the final-site inventory',
    originalInventorySHA256: sha256(readFileSync(path.join(dist, 'asset-inventory.json'))),
    originalInventoryFiles: priorInventory.files?.length ?? null,
    note: 'The preserved native R1 release metadata and asset inventory describe the pre-portal workbench build. site-inventory.json below describes the final published site.' },
  dataviewer3Dmol: { package: '3dmol@3.0.0', sourcePath: 'node_modules/3dmol/build/3Dmol-min.js',
    publishedPath: 'assets/dataviewer-3dmol.js', sha256: sha256(readFileSync(path.join(molDir, 'dataviewer-3dmol.js'))),
    declaredLicense: rendererNotice.declaredLicense, licenseTextStatus: rendererNotice.licenseTextStatus,
    licenseTexts: rendererNotice.licenses, noticesPath: 'third-party/notices.json' },
  orbitalLibrary: { path: 'dataviewer/orbitals/library.json', sha256: sha256(orbitalManifestBytes),
    sourceRepository: orbitalManifest.sourceRepository, sourceRef: orbitalManifest.sourceRef,
    sourceCommit: orbitalManifest.sourceCommit, workflowRunId: orbitalManifest.workflowRunId,
    workflowRunAttempt: orbitalManifest.workflowRunAttempt,
    datasets: orbitalSummary.datasets, datasetCount: orbitalSummary.datasets.length, fieldCount: orbitalSummary.fieldCount,
    signedOrbitalFieldCount: orbitalSummary.signedOrbitalCount, positiveDensityFieldCount: orbitalSummary.positiveDensityCount,
    periodicDiamondValidated: orbitalSummary.periodicDiamond,
    toolchain: orbitalManifest.toolchain, noticesPath: `dataviewer/orbitals/${orbitalManifest.notices}`,
    noticesSHA256: sha256(orbitalNoticesBytes), calculationEvidenceSHA256: sha256(readFileSync(orbitalEvidencePath)),
    note: 'The listed molecular-orbital fields are calculated wavefunction amplitudes; positive electron-density and valence-density fields are separate quantities.' },
  payloadBeforeSiteMetadata: files,
  inventory: { path: 'site-inventory.json', coverage: 'all final published files except site-inventory.json itself',
    selfReference: 'The final inventory digest is retained in hosted workflow evidence.' },
};
writeJson('site-release.json', record);
const finalFiles = walk(dist);
const publishedBytes = finalFiles.reduce((sum, file) => sum + file.bytes, 0)
  + Buffer.byteLength(JSON.stringify({ schema: 1, release: 'site-release.json', source: record.source,
    excluded: ['site-inventory.json'], files: finalFiles }, null, 2) + '\n');
assert.ok(publishedBytes <= 250 * 1024 * 1024, 'final site exceeds the 250 MiB publication bound');
writeJson('site-inventory.json', { schema: 1, release: 'site-release.json',
  source: record.source, excluded: ['site-inventory.json'], files: finalFiles });

const inventoryBytes = readFileSync(path.join(dist, 'site-inventory.json'));
const releaseBytes = readFileSync(path.join(dist, 'site-release.json'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'site-release.json'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'index.html'));
assert.ok(JSON.parse(inventoryBytes).files.some(file => file.path === 'dataviewer/index.html'));
const result = { schema: 1, state: 'packaged', sourceCommit: process.env.GITHUB_SHA,
  route: 'index.html', files: finalFiles.length + 1, publishedBytes,
  releaseSHA256: sha256(releaseBytes), inventorySHA256: sha256(inventoryBytes),
  inventoryPath: 'dist/site-inventory.json', releasePath: 'dist/site-release.json' };
mkdirSync(evidenceDir, { recursive: true });
writeFileSync(path.join(evidenceDir, 'build.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
