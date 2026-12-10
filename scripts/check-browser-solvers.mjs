import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { sceneInkMetrics, spherePaletteFootprintMetrics } from './dataviewer-band-metrics.mjs';
import { buildSphereProjectionNoticeAnnotation } from '../dataviewer/solvers/adapters/sphere-viewer-projection-notice.mjs';
import { assertQftRHFManifestPaths } from './publish-qft-rhf-runtime.mjs';

const BASE = process.env.PAGES_URL || '';
const EXPECTED_COMMIT = String(process.env.EXPECTED_SOURCE_COMMIT || '').toLowerCase();
const EXPECTED_CHECKER_COMMIT = String(process.env.EXPECTED_CHECKER_COMMIT || '').toLowerCase();
const BROWSER_CHANNEL = process.env.BROWSER_CHANNEL || '';
const OUTPUT = path.resolve(process.env.SOLVER_EVIDENCE_DIR || 'dataviewer-evidence');
const IMAGE_DIR = path.join(OUTPUT, 'solver-browser-images');
const REPORT = path.join(OUTPUT, 'solver-browser.json');
const SITE_ROOT = path.resolve('dist');
const MAX_JSON = 1_000_000;
const MAX_PNG = 8 * 1024 * 1024;
const IMAGE_NAMES = new Set(['openchemlib-water-mmff94.png', 'qft-rhf-sto3g-h2.png', 'nmajs-gnm-path.png', 'openmm-lj-pair.png', 'lammps-lj-pair.png', 'webgpu-q-cpu-h2.png', 'huckel-pi-benzene.png', 'huckel-fused-six-six.png', 'huckel-fused-five-seven.png', 'first-party-gnm-cube.png', 'first-party-anm-tetrahedron.png', 'first-party-distance-geometry-tetrahedron.png', 'first-party-proper-superposition.png', 'first-party-mass-inertia.png', 'first-party-point-charge-coulomb.png', 'first-party-coulomb-field-probes.png', 'first-party-debye-point-scattering.png', 'first-party-pair-distance-histogram.png', 'first-party-signed-torsion-geometry.png', 'lammps-harmonic-valence.png', 'lammps-harmonic-dihedral-cis-plus-n1.png', 'lammps-harmonic-dihedral-trans-plus-n1.png', 'lammps-harmonic-dihedral-orthogonal-minus-n2.png', 'lammps-harmonic-dihedral-orthogonal-plus-n0.png', 'lammps-harmonic-dihedral-cis-minus-n0.png', 'lammps-harmonic-dihedral-two-components-mixed-bond.png', 'first-party-anm-mass-unit-full.png', 'first-party-anm-mass-uniform4-full.png', 'first-party-anm-mass-heavy-apex-full.png', 'first-party-anm-mass-heavy-apex-lowest-pair.png', 'first-party-anm-mass-heavy-apex-spring4.png', 'first-party-morse-bond-graph.png', 'first-party-graph-automorphism.png', 'openchemlib-benzene-mmff94.png', 'nmajs-gnm-star.png', 'first-party-sphere-union-area-overlap.png', 'first-party-sphere-union-area-max-bounds.png', 'first-party-coulomb-matrix-spectrum-ordinary.png', 'first-party-coulomb-matrix-spectrum.png', 'rdkit-structural-descriptors-methane.png', 'first-party-linear-rigid-rotor.png', 'first-party-cell-reciprocal-plane-geometry.png', 'first-party-fractional-phase-sum.png']);
const fractionalPhaseSummaryPattern = /^Finite dimensionless complex phase sum for \d+ caller-defined generic points at integer index \(-?\d+, -?\d+, -?\d+\)\.$/u;
const LAMMPS_ASSET_PREFIX = 'assets/solvers/lammps-js-1.6.2-c6e5499/';
const LAMMPS_ARCHIVE_MAX_BYTES = 100 * 1024 * 1024;
const LAMMPS_MODULE_MAX_BYTES = 20 * 1024 * 1024;
const LAMMPS_SOURCE_MANIFEST_MAX_BYTES = 16 * 1024 * 1024;
const LAMMPS_NOTICE_MAX_BYTES = 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const evidence = { schema: 1, kind: 'browser-molecular-solver-release-check', state: 'running', startedAt: new Date().toISOString(),
  verificationScope: BASE ? 'actual-published-origin-read-only' : 'packaged-site-before-publication',
  expectedSourceCommit: EXPECTED_COMMIT || null, baseUrl: BASE || null, browser: null, knownCase: null, checks: [], images: [], viewerDiagnostics: {}, failure: null,
  limits: { jsonBytes: MAX_JSON, pngBytes: MAX_PNG, images: [...IMAGE_NAMES] },
  limitations: ['OCL has one bounded water geometry reference and six formula/count checks; the seeded ensemble adds a bounded status/energy/geometry contract without frozen target energies or a unique-conformer oracle. Its force-field table selector has no independent variant-specific energy oracle. QFT and webgpu-q have independent H2 RHF/STO-3G energy references. GNM, ANM, and explicit LJ checks use independent graph and pair-potential references.',
    'A run with PAGES_URL performs read-only verification against that published origin; a run without PAGES_URL checks the exact local packaged site before deployment.',
    'Signed torsion checks compare the frozen six-case geometric convention and centered generic points; they do not validate molecules or chemical chirality.',
    'Strict ordinary representative screenshots are the visual evidence; Sphere maximum-bounds and Coulomb 24-site images are explicitly unqualified diagnostics, providing no extreme-fit, per-site-visibility, or full-range qualification.',
    'Rigid-rotor levels and adjacent gaps are mathematical ideal point-mass results; gaps are not claims of allowed or observable spectral lines. No selection-rule, intensity, population, spin-weight, vibrational, distortion, or experimental-accuracy claim is checked.',
    'Fractional phase-sum outputs use caller-supplied generic dimensionless weights and fractional points; they are not physical diffraction, reflection permission, scattering factors, measured intensities, powder patterns, or material identification. The fixed references do not promise uniform numerical accuracy.'] };
let browser, server, localBase, diagnosticPage;
let activePhase = 'preflight';
let activeSubcheck = 'startup';
let browserSignals = { pageErrors: [], consoleErrors: [], externalRequests: [], sameOriginHttpFailures: [], sameOriginHttpFailureCount: 0,
  sameOriginRequestFailures: [], sameOriginRequestFailureCount: 0 };

function setDiagnosticPhase(phase, subcheck) {
  activePhase = String(phase).slice(0, 80);
  activeSubcheck = String(subcheck).slice(0, 120);
}

function save() {
  mkdirSync(OUTPUT, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(evidence, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_JSON, 'solver evidence exceeds the bounded JSON budget');
  writeFileSync(REPORT, bytes);
}
function check(name, details = {}) {
  assert.ok(!Object.hasOwn(details, 'name') && !Object.hasOwn(details, 'state'), 'check detail fields cannot replace report identity/state');
  evidence.checks.push({ name, state: 'passed', ...details }); save();
}
function escapeWorkflowCommandField(value, maximum) {
  return String(value ?? '').slice(0, maximum).replace(/%/gu, '%25').replace(/\r/gu, '%0D').replace(/\n/gu, '%0A');
}
function buildFailureAnnotation(failure, checks) {
  const completedChecks = Array.isArray(checks) ? checks.length : 0;
  const lastPassedName = completedChecks > 0 ? checks[completedChecks - 1]?.name : 'none';
  const fields = [
    `phase=${escapeWorkflowCommandField(failure?.phase, 80)}`,
    `subcheck=${escapeWorkflowCommandField(failure?.subcheck, 120)}`,
    `name=${escapeWorkflowCommandField(failure?.name, 80)}`,
    `message=${escapeWorkflowCommandField(failure?.message, 600)}`,
    `completedChecks=${completedChecks}`,
    `lastPassed=${escapeWorkflowCommandField(lastPassedName, 120)}`,
  ];
  return `::error title=Packaged browser solver check failed::${fields.join('; ')}\n`;
}
function emitFailureAnnotation(failure, checks) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  process.stderr.write(buildFailureAnnotation(failure, checks));
}
function emitSphereProjectionNotice(diagnostic) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  try { process.stderr.write(buildSphereProjectionNoticeAnnotation(diagnostic)); }
  catch { process.stderr.write('::warning title=Sphere projection telemetry unavailable::Unable to format bounded diagnostic notice; complete telemetry remains in evidence\n'); }
}
// WORKFLOW_FAILURE_ANNOTATION_HELPERS_END

function finite(value, label) { assert.equal(Number.isFinite(value), true, `${label} must be finite`); return value; }
function rationalNumber(value) {
  const [numerator, denominator = '1'] = String(value).split('/');
  return Number(numerator) / Number(denominator);
}
function parseXyz(text) {
  const lines = String(text).replace(/\r\n?/gu, '\n').trim().split('\n');
  const count = Number(lines[0]);
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 300 && lines.length === count + 2, 'returned XYZ atom count/rows are invalid');
  const atoms = lines.slice(2).map((line, index) => {
    const [element, xText, yText, zText, ...rest] = line.trim().split(/\s+/u);
    assert.equal(rest.length, 0, `XYZ atom ${index + 1} must have exactly four columns`);
    assert.match(element, /^[A-Z][a-z]?$/u);
    return { element, position: [xText, yText, zText].map((v, axis) => finite(Number(v), `XYZ atom ${index + 1} coordinate ${axis + 1}`)) };
  });
  return { count, atoms };
}
function assertOpenChemLibVarietyResult(result, fixtureCase) {
  const forceFieldTable = fixtureCase.input.forceFieldTable === undefined ? 'MMFF94' : fixtureCase.input.forceFieldTable;
  const initialLabel = 'Initial ' + forceFieldTable + ' total energy';
  const minimizedLabel = 'Minimized ' + forceFieldTable + ' total energy';
  assert.equal(result?.metrics?.length, 5, fixtureCase.id + ' metric count');
  assert.deepEqual(result.metrics.map(item => item.label), [initialLabel,minimizedLabel,'Energy change','Minimizer return code','Explicit atom count']);
  const metricMap = new Map(result.metrics.map(item => [item.label, item]));
  const initialMetric = metricMap.get(initialLabel);
  const minimizedMetric = metricMap.get(minimizedLabel);
  const changeMetric = metricMap.get('Energy change');
  const returnMetric = metricMap.get('Minimizer return code');
  const atomMetric = metricMap.get('Explicit atom count');
  for (const item of [initialMetric, minimizedMetric, changeMetric]) assert.equal(item?.units, 'kcal/mol');
  const initial = finite(initialMetric?.value, fixtureCase.id + ' initial energy');
  const minimized = finite(minimizedMetric?.value, fixtureCase.id + ' minimized energy');
  const change = finite(changeMetric?.value, fixtureCase.id + ' energy change');
  assert.equal(returnMetric?.value, 0, fixtureCase.id + ' must report successful convergence');
  assert.equal(atomMetric?.value, fixtureCase.expectedExplicitAtoms, fixtureCase.id + ' explicit atom count');
  assert.ok(minimized <= initial + 1e-8, fixtureCase.id + ' minimization must not raise its starting energy beyond tolerance');
  assert.equal(change, minimized - initial, fixtureCase.id + ' energy change must equal the returned-energy difference');
  assert.equal(result?.structure?.format, 'xyz');
  assert.equal(result?.structure?.label, 'Minimized ' + forceFieldTable + ' geometry (XYZ)');
  assert.equal(result?.provenance?.forceFieldTable, forceFieldTable);
  assert.equal(result?.provenance?.method, forceFieldTable + ' molecular mechanics geometry minimization');
  assert.ok(String(result?.summary).includes(forceFieldTable + ' minimization'));
  const xyz = parseXyz(result.structure.data);
  assert.equal(xyz.count, fixtureCase.expectedExplicitAtoms);
  const formula = Object.fromEntries([...xyz.atoms.reduce((counts, atom) => counts.set(atom.element, (counts.get(atom.element) ?? 0) + 1), new Map())].sort(([a], [b]) => a.localeCompare(b)));
  assert.deepEqual(formula, fixtureCase.expectedFormula, fixtureCase.id + ' formula-derived atom counts');
  return { initialEnergyKcalMol: initial, minimizedEnergyKcalMol: minimized, energyChangeKcalMol: change,
    atomCount: xyz.count, formula, forceFieldTable, coordinateRowsFinite: true };
}
// OPEN_CHEMLIB_VARIETY_ASSERTION_HELPER_END
function assertOpenChemLibEnsembleResult(result, label) {
  assert.ok(Array.isArray(result?.metrics) && result.metrics.length <= 200, label + ' metric list is within the shared cap');
  const metricLabels = result.metrics.map(item => item.label);
  assert.equal(new Set(metricLabels).size, metricLabels.length, label + ' metric labels are unique');
  for (const metric of result.metrics) {
    assert.equal(typeof metric.label, 'string');
    assert.ok(metric.label.length > 0 && metric.label.length <= 120, label + ' metric label is within the shared cap');
    assert.equal(typeof metric.units, 'string');
    assert.ok(metric.units.length <= 80, label + ' metric units are within the shared cap');
    finite(metric.value, label + ' metric ' + metric.label);
  }
  const metricMap = new Map(result.metrics.map(item => [item.label, item]));
  const value = (name) => finite(metricMap.get(name)?.value, label + ' ' + name);
  const attempts = value('Conformer attempts'), successes = value('Successful minimizations');
  const count = result?.provenance?.conformerCount;
  assert.equal(count, 2, label + ' requested two candidates');
  assert.equal(attempts, count, label + ' reports every attempt');
  assert.ok(successes >= 1 && successes <= attempts, label + ' has at least one successful candidate');
  assert.equal(result?.provenance?.conformerSeeds, '1,2', label + ' discloses fixed seeds');
  assert.equal(result?.provenance?.forceFieldTable, 'MMFF94');
  assert.match(result?.summary || '', /may duplicate/u, label + ' discloses candidates may duplicate');
  assert.match(result?.summary || '', /not a global-minimum search/u, label + ' disclaims global-minimum status');
  const statuses = String(result?.provenance?.candidateStatuses || '').split(';').map(item => item.split(':'));
  assert.equal(statuses.length, attempts, label + ' provenance has one status per attempt');
  const seenSeeds = new Set();
  const successfulCandidates = new Map();
  const successfulSeeds = [];
  for (const [seedText, status] of statuses) {
    const seed = Number(seedText);
    assert.ok([1, 2].includes(seed), label + ' seed is within the fixed requested prefix');
    assert.equal(seenSeeds.has(seed), false, label + ' attempt seeds are unique');
    seenSeeds.add(seed);
    const statusCode = value(`Candidate seed ${seed} status code`);
    assert.ok(Number.isSafeInteger(statusCode) && statusCode >= 1 && statusCode <= 7, label + ' status code is explicit');
    assert.equal((statusCode === 1), status === 'success', label + ' status text and code agree');
    if (statusCode === 1) {
      successfulSeeds.push(seed);
      const initial = value(`Candidate seed ${seed} initial energy`);
      const minimized = value(`Candidate seed ${seed} minimized energy`);
      const change = value(`Candidate seed ${seed} energy change`);
      assert.equal(change, minimized - initial, label + ' successful energy change is finite and exact');
      assert.equal(value(`Candidate seed ${seed} minimizer return code`), 0, label + ' successful candidate converged');
      successfulCandidates.set(seed, { initial, minimized, change });
    }
  }
  assert.equal(successfulSeeds.length, successes, label + ' success count matches statuses');
  const selectedSeed = value('Selected conformer seed');
  assert.ok(successfulSeeds.includes(selectedSeed), label + ' selection comes from a successful candidate');
  const selectedInitial = value('Selected initial total energy');
  const selectedMinimized = value('Selected minimized total energy');
  const selectedChange = value('Selected energy change');
  assert.equal(selectedChange, selectedMinimized - selectedInitial, label + ' selected energy change is finite and exact');
  const selectedAttempt = successfulCandidates.get(selectedSeed);
  assert.ok(selectedAttempt, label + ' selected candidate has emitted per-attempt energies');
  assert.equal(selectedInitial, selectedAttempt.initial, label + ' selected initial energy matches its attempt');
  assert.equal(selectedMinimized, selectedAttempt.minimized, label + ' selected minimized energy matches its attempt');
  assert.equal(selectedChange, selectedAttempt.change, label + ' selected energy change matches its attempt');
  const minimumEnergy = Math.min(...[...successfulCandidates.values()].map(candidate => candidate.minimized));
  assert.equal(selectedMinimized, minimumEnergy, label + ' selected candidate is lowest among successful attempts');
  const lowestSeed = Math.min(...[...successfulCandidates.entries()].filter(([, candidate]) => candidate.minimized === minimumEnergy).map(([seed]) => seed));
  assert.equal(selectedSeed, lowestSeed, label + ' equal-energy tie selects the lowest seed');
  assert.equal(value('Selected minimizer return code'), 0, label + ' selected candidate converged');
  assert.equal(result?.provenance?.selectedSeed, selectedSeed);
  assert.equal(result?.provenance?.selectedMinimizerReturnCode, 0);
  assert.equal(result?.structure?.format, 'xyz');
  assert.match(result?.structure?.label || '', /sampled set only/u);
  const xyz = parseXyz(result.structure.data);
  assert.equal(xyz.count, 9, label + ' selected CCO geometry contains nine explicit atoms');
  return { attemptCount: attempts, successfulCandidateCount: successes, statuses: result.provenance.candidateStatuses,
    selectedSeed, selectedEnergyKcalMol: selectedMinimized, energyChangeKcalMol: selectedChange,
    selectedXYZAtoms: xyz.count, allNumericMetricsFinite: result.metrics.every(item => Number.isFinite(item.value)) };
}
// OPEN_CHEMLIB_ENSEMBLE_ASSERTION_HELPER_END
function distance(a, b) { return Math.hypot(...a.map((v, i) => v - b[i])); }
function waterGeometry(xyz) {
  assert.equal(xyz.count, 3, 'water must contain exactly three explicit atoms');
  assert.deepEqual(xyz.atoms.map(atom => atom.element).sort(), ['H', 'H', 'O']);
  const oxygen = xyz.atoms.find(atom => atom.element === 'O').position;
  const hydrogens = xyz.atoms.filter(atom => atom.element === 'H').map(atom => atom.position);
  const bonds = hydrogens.map(h => distance(oxygen, h));
  const vectors = hydrogens.map(h => h.map((v, i) => v - oxygen[i]));
  const cosine = vectors[0].reduce((sum, value, i) => sum + value * vectors[1][i], 0) / (bonds[0] * bonds[1]);
  const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  // Accepted gas-phase water structure is approximately 0.957 Å and 104.5°.
  // These bounded tolerances cover a MMFF94 minimum without permitting a
  // collapsed or arbitrarily positioned three-atom result.
  for (const bond of bonds) assert.ok(bond >= 0.86 && bond <= 1.06, `water O-H bond ${bond} Å is outside the reference envelope`);
  assert.ok(angle >= 94 && angle <= 114, `water H-O-H angle ${angle}° is outside the reference envelope`);
  return { ohBondLengthsAngstrom: bonds, hohAngleDegrees: angle, reference: { ohAngstrom: 0.957, angleDegrees: 104.5, tolerance: { bondAngstrom: 0.1, angleDegrees: 10 } } };
}
// WORKFLOW_IMAGE_CAPTURE_HELPERS_BEGIN
const EXTREME_VISUAL_WARNING = 'extreme-coordinate visual fit/visibility unverified';
function recordImage(name, bytes, diagnostic = null) {
  assert.ok(IMAGE_NAMES.has(name), 'PNG filename outside the fixed evidence allowlist');
  assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MAX_PNG, 'PNG exceeds size bound');
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG', 'screenshot must be a PNG');
  const sceneInk = sceneInkMetrics(bytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } });
  const paletteFootprints = name === 'first-party-sphere-union-area-max-bounds.png' && sceneInk.sceneInkPixels <= 5_000
    ? spherePaletteFootprintMetrics(bytes) : null;
  const fullFrameSceneInkPixels = sceneInk.sceneInkPixels > 5_000 ? null
    : sceneInkMetrics(bytes, { region: { left: 0, right: 1, top: 0, bottom: 1 } }).sceneInkPixels;
  mkdirSync(IMAGE_DIR, { recursive: true });
  writeFileSync(path.join(IMAGE_DIR, name), bytes);
  const item = { name, bytes: bytes.length, sha256: sha256(bytes), sceneInk,
    ...(paletteFootprints ? { paletteFootprints } : {}),
    ...(diagnostic ? { visualDisposition: 'unqualified-extreme-coordinate-diagnostic', visualWarning: diagnostic,
      sceneInkThresholdApplied: false, fullFrameSceneInkPixels } : {}) };
  evidence.images.push(item); save();
  const groupSummary = group => {
    const bounds = group.bounds ? group.bounds.minX + ',' + group.bounds.minY + '-' + group.bounds.maxX + ',' + group.bounds.maxY : 'none';
    const top = group.largestComponents[0];
    const component = top ? top.area + ':' + top.width + 'x' + top.height + ':m' + top.interiorMarginPx + ':o' + top.occupancy.toFixed(2) : 'none';
    return group.name + '=' + group.candidatePixels + '/' + group.componentCount + '@' + bounds + ';top=' + component
      + (group.degenerateColorRay ? ':degenerate' : '');
  };
  // The allowlisted image name and 8 MP decoder bound constrain every integer;
  // this compact summary keeps confidence/ambiguity visible before details.
  const paletteSummary = paletteFootprints
    ? ';diag=' + paletteFootprints.confidence + ';amb=' + paletteFootprints.ambiguousPalettePixels + ';'
      + paletteFootprints.groups.map(groupSummary).join(';') + ';limits=transparency,lighting,antialiasing,labels,color-management' : '';
  const failureMessage = '3D canvas screenshot is blank, too small, or contains too little scene ink; case=' + name
    + '; width=' + sceneInk.width + '; height=' + sceneInk.height + '; roiSceneInkPixels=' + sceneInk.sceneInkPixels
    + '; fullFrameSceneInkPixels=' + fullFrameSceneInkPixels + '; requiredGreaterThan=5000' + paletteSummary;
  return { item, failureMessage };
}
function capture(name, bytes) {
  const { item, failureMessage } = recordImage(name, bytes);
  assert.ok(item.sceneInk.sceneInkPixels > 5_000, failureMessage);
  return item;
}
function captureDiagnostic(name, bytes) {
  const { item } = recordImage(name, bytes, EXTREME_VISUAL_WARNING);
  assert.ok(Number.isSafeInteger(item.sceneInk.width) && item.sceneInk.width > 0
    && Number.isSafeInteger(item.sceneInk.height) && item.sceneInk.height > 0,
  'extreme-coordinate diagnostic must retain positive finite PNG dimensions');
  return item;
}
// WORKFLOW_IMAGE_CAPTURE_HELPERS_END
function lammpsFileMaximum(relativePath) {
  assert.ok(typeof relativePath === 'string' && relativePath.startsWith(LAMMPS_ASSET_PREFIX));
  const relative = relativePath.slice(LAMMPS_ASSET_PREFIX.length);
  if (relative === 'source/lammps-corresponding-source.tar.gz') return LAMMPS_ARCHIVE_MAX_BYTES;
  if (relative === 'engine/cpp/lammps.js') return LAMMPS_MODULE_MAX_BYTES;
  if (relative === 'source/lammps-source-packet-manifest.json') return LAMMPS_SOURCE_MANIFEST_MAX_BYTES;
  if (relative.startsWith('notices/')) return LAMMPS_NOTICE_MAX_BYTES;
  return 4 * 1024 * 1024;
}
async function boundedResponseBytes(response, maximum, label) {
  const declared = Number(response.headers.get('content-length'));
  assert.ok(!Number.isFinite(declared) || declared <= maximum, `${label} declared length exceeds its size limit`);
  const reader = response.body?.getReader(); assert.ok(reader, `${label} response body is missing`);
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximum) { await reader.cancel(); throw new Error(`${label} exceeds its size limit`); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}
function validateEnv() {
  assertHostedEnvironment();
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main', 'pilot is restricted to the reviewed default branch');
  assert.match(EXPECTED_COMMIT, /^[a-f0-9]{40}$/u, 'EXPECTED_SOURCE_COMMIT must be a full commit SHA');
  if (EXPECTED_CHECKER_COMMIT) {
    assert.match(EXPECTED_CHECKER_COMMIT, /^[a-f0-9]{40}$/u, 'EXPECTED_CHECKER_COMMIT must be a full commit SHA');
    if (process.env.GITHUB_SHA) assert.equal(EXPECTED_CHECKER_COMMIT, process.env.GITHUB_SHA.toLowerCase());
  }
  assert.ok(!BROWSER_CHANNEL || BROWSER_CHANNEL === 'chrome');
  if (BASE) {
    const url = new URL(BASE);
    assert.equal(url.protocol, 'https:'); assert.equal(url.origin, 'https://wowo515151.github.io');
    assert.equal(url.pathname.replace(/\/+$/u, ''), '/crystal-developer');
    assert.equal(url.search + url.hash + url.username + url.password, '');
  }
}
function servePilot() {
  assert.ok(lstatSync(SITE_ROOT).isDirectory() && !lstatSync(SITE_ROOT).isSymbolicLink());
  server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname); }
    catch { response.writeHead(400).end(); return; }
    const relative = pathname.replace(/^\/+/, '').replace(/^crystal-developer\//u, '') || 'index.html';
    const normalized = path.posix.normalize(relative);
    if (normalized === '..' || normalized.startsWith('../') || normalized.includes('\\') || !['GET', 'HEAD'].includes(request.method || '')) {
      response.writeHead(400).end(); return;
    }
    const indexed = normalized.endsWith('/') ? `${normalized}index.html` : normalized;
    const target = path.resolve(SITE_ROOT, ...indexed.split('/'));
    if (!target.startsWith(SITE_ROOT + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const stat = lstatSync(target);
      const publicRelative = indexed.replaceAll('\\', '/');
      const maximum = publicRelative.startsWith(LAMMPS_ASSET_PREFIX)
        ? lammpsFileMaximum(publicRelative) : 16 * 1024 * 1024;
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) throw new Error('unbounded file');
      const mime = ({ '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain' })[path.extname(target)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': `${mime}; charset=utf-8`, 'cache-control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : readFileSync(target));
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}/crystal-developer/`)));
}
async function run() {
  validateEnv();
  const gnmCubeFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-gnm-cube-reference.json', import.meta.url));
  const gnmCubeFixtureSha256 = sha256(gnmCubeFixtureBytes);
  assert.equal(gnmCubeFixtureSha256, '729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a', 'frozen first-party GNM cube fixture changed');
  const gnmCubeFixture = JSON.parse(gnmCubeFixtureBytes.toString('utf8'));
  assert.equal(gnmCubeFixture.schema, 'crystaldeveloper.first-party-gnm-cube-closed-form-reference.v1');
  assert.deepEqual(gnmCubeFixture.protocol.inputFieldsExactly, ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount']);
  assert.deepEqual(gnmCubeFixture.cases.map(item => item.input.name), [
    'cube-edges-cutoff-4-1', 'cube-distance-1-or-2-cutoff-5-5', 'cube-disconnected-cutoff-3-0', 'cube-partial-degenerate-selected-mode-1',
  ]);
  const gnmCorrelationFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-gnm-correlation-reference-v2.json', import.meta.url));
  const gnmCorrelationFixtureSha256 = sha256(gnmCorrelationFixtureBytes);
  assert.equal(gnmCorrelationFixtureSha256, '31d2fd78c30b4639d5a385d7c4290e006000d4cea3eb954da47d7133afaa259b', 'frozen GNM correlation reference changed');
  const gnmCorrelationFixture = JSON.parse(gnmCorrelationFixtureBytes.toString('utf8'));
  assert.equal(gnmCorrelationFixture.cases.length, 5);
  assert.equal(gnmCorrelationFixture.tolerances.absoluteNormalizedCorrelation, 1e-9);
  assert.equal(gnmCorrelationFixture.tolerances.absoluteCovariance, 1e-9);
  assert.deepEqual(gnmCorrelationFixture.cases.map(item => item.input.name), [
    'correlation-cube-edges-modes3', 'correlation-cube-edges-modes6', 'correlation-cube-edges-modes7',
    'correlation-cube-dense-modes4', 'correlation-cube-dense-modes7',
  ]);
  check('first-party-gnm-correlation-reference-fixture-is-frozen-before-browser-comparison', {
    sha256: gnmCorrelationFixtureSha256, caseCount: gnmCorrelationFixture.cases.length,
    correlationTolerance: gnmCorrelationFixture.tolerances.absoluteNormalizedCorrelation,
    covarianceTolerance: gnmCorrelationFixture.tolerances.absoluteCovariance,
  });
  const gnm1crnInputBytes = readFileSync(new URL('../tests/fixtures/first-party-gnm-1crn-input.json', import.meta.url));
  const gnm1crnReferenceBytes = readFileSync(new URL('../tests/fixtures/first-party-gnm-1crn-reference.json', import.meta.url));
  const gnm1crnInputSha256 = sha256(gnm1crnInputBytes);
  const gnm1crnReferenceSha256 = sha256(gnm1crnReferenceBytes);
  assert.equal(gnm1crnInputSha256, 'c34df0b43d1f9933d20e1e3ed1cf677e3aa99425e1eb02c90cfe7d85de2bb413', 'canonical first-party 1CRN input fixture changed');
  assert.equal(gnm1crnReferenceSha256, '7b733a200d93f72a1d8caac544d7d885e82762cac697bf3cfe39ea681865114d', 'canonical first-party 1CRN reference fixture changed');
  const gnm1crnInput = JSON.parse(gnm1crnInputBytes.toString('utf8'));
  const gnm1crnReference = JSON.parse(gnm1crnReferenceBytes.toString('utf8'));
  assert.equal(gnm1crnInput.name, '1crn-chain-a-ca');
  assert.equal(gnm1crnReference.inputSha256, '6023e51ec347341033223ee9c21549b77737de5c034bbeee6ab8ae877f33057b', 'reference binds its original metadata-bearing scientific input file bytes');
  assert.equal(gnmCubeFixture.priorRegression.inputSha256.toLowerCase(), '9fa8dca6cfa3f0c7dd6b219fec37751994debc3e3071b62bf5186e31c7b9baf4', 'cube receipt preserves the original four-field browser input file byte hash separately');
  assert.equal(gnm1crnReference.relativeFluctuationComparisonTolerance, 0.0002);
  check('first-party-gnm-reference-fixtures-are-frozen-before-browser-comparison', {
    cubeSha256: gnmCubeFixtureSha256, cubeCases: gnmCubeFixture.cases.length,
    oneCrnInputSha256: gnm1crnInputSha256, oneCrnReferenceSha256: gnm1crnReferenceSha256,
    fullOriginalReferenceInputSha256: gnm1crnReference.inputSha256,
    originalOneCrnInputBytesSha256: gnmCubeFixture.priorRegression.inputSha256,
    oneCrnTolerance: gnm1crnReference.relativeFluctuationComparisonTolerance,
  });
  const huckelFixtureBytes = readFileSync(new URL('../tests/fixtures/huckel-analytic-reference.json', import.meta.url));
  const huckelFixtureSha256 = sha256(huckelFixtureBytes);
  assert.equal(huckelFixtureSha256, '7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac', 'frozen first-party Hückel reference fixture changed');
  const huckelFixture = JSON.parse(huckelFixtureBytes.toString('utf8'));
  assert.equal(huckelFixture.schema, 'crystaldeveloper.first-party-huckel-closed-form-reference.v1');
  assert.deepEqual(huckelFixture.cases.map(item => item.input.name), ['benzene-c6-cycle', 'open-c6-zigzag-chain', 'square-c4-frontier-degeneracy-negative']);
  check('first-party-huckel-analytic-reference-fixture-is-frozen', { sha256: huckelFixtureSha256, caseCount: huckelFixture.cases.length });
  const huckelFusedFixtureBytes = readFileSync(new URL('../tests/fixtures/huckel-fused-graph-reference.json', import.meta.url));
  const huckelFusedFixtureSha256 = sha256(huckelFusedFixtureBytes);
  assert.equal(huckelFusedFixtureSha256, 'db99fdbf12d6fd2aa6b406122244af857ebd8a743d59573e428e25ff38418b31');
  assert.equal(huckelFusedFixtureBytes.length, 74731);
  assert.equal(huckelFusedFixtureBytes.includes(0x0d), false);
  const huckelFusedFixture = JSON.parse(huckelFusedFixtureBytes.toString('utf8'));
  assert.equal(huckelFusedFixture.schema, 'crystaldeveloper.huckel-fused-graph-independent-reference.v1');
  assert.equal(huckelFusedFixture.state, 'generated-analytic-development-fixtures-not-target-observations');
  assert.deepEqual(huckelFusedFixture.cases.map(item => item.input.name), ['fused-six-six-c10', 'fused-five-seven-c10']);
  assert.deepEqual(huckelFusedFixture.cases.map(item => item.expectedMetricsExcludingResidual.length), [37, 37]);
  assert.deepEqual(huckelFusedFixture.cases.map(item => item.scalarCounts.exactCountMetrics), [4, 4]);
  assert.deepEqual(huckelFusedFixture.cases.map(item => item.scalarCounts.suppliedCoordinateComponents), [30, 30]);
  assert.deepEqual([huckelFusedFixture.tolerances.orbitalEnergyEv, huckelFusedFixture.tolerances.totalPiEnergyEv,
    huckelFusedFixture.tolerances.frontierGapEv, huckelFusedFixture.tolerances.sitePopulation, huckelFusedFixture.tolerances.bondOrder],
    [1e-9, 1e-9, 1e-9, 1e-9, 1e-9]);
  check('first-party-huckel-fused-graph-reference-fixture-is-frozen-and-bound', {
    sha256: huckelFusedFixtureSha256, bytes: huckelFusedFixtureBytes.length, caseIds: huckelFusedFixture.cases.map(item => item.input.name),
    analyticMetricScalars: huckelFusedFixture.cases.reduce((sum, item) => sum + item.scalarCounts.analyticScalars, 0),
    exactCountMetrics: huckelFusedFixture.cases.reduce((sum, item) => sum + item.scalarCounts.exactCountMetrics, 0),
    suppliedCoordinateComponents: huckelFusedFixture.cases.reduce((sum, item) => sum + item.scalarCounts.suppliedCoordinateComponents, 0),
    frozenComparisonTolerances: huckelFusedFixture.tolerances, sourceOnly: true,
  });
  const anmFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-anm-tetrahedron-reference.json', import.meta.url));
  const anmFixtureSha256 = sha256(anmFixtureBytes);
  assert.equal(anmFixtureSha256, '91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1', 'frozen first-party ANM reference fixture changed');
  const anmFixture = JSON.parse(anmFixtureBytes.toString('utf8'));
  assert.equal(anmFixture.status, 'frozen-original-analytic-reference-before-target-observation');
  assert.deepEqual(anmFixture.inputsExactlyFiveFields, ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale']);
  assert.deepEqual(anmFixture.positiveCases.map(item => item.input.name), ['anm-tetrahedron-full-gamma1', 'anm-tetrahedron-full-gamma2']);
  assert.deepEqual(anmFixture.negativeCases.map(item => item.input.name), [
    'anm-tetrahedron-partial-degenerate-mode', 'anm-tetrahedron-disconnected-cutoff', 'anm-planar-k4-extra-zero-mode',
  ]);
  assert.equal(anmFixture.tolerances.positiveEigenvaluesAbsolute, 1e-9);
  assert.equal(anmFixture.tolerances.relativeFluctuationsAbsolute, 1e-9);
  check('first-party-anm-reference-fixture-is-frozen-before-browser-comparison', {
    sha256: anmFixtureSha256, positiveCaseCount: anmFixture.positiveCases.length, negativeCaseCount: anmFixture.negativeCases.length,
    eigenvalueTolerance: anmFixture.tolerances.positiveEigenvaluesAbsolute,
    relativeFluctuationTolerance: anmFixture.tolerances.relativeFluctuationsAbsolute,
  });
  const distanceFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-distance-geometry-reference.json', import.meta.url));
  const distanceFixtureSha256 = sha256(distanceFixtureBytes);
  assert.equal(distanceFixtureSha256, '8a36548a096718208f1e391cec4910e740bf1ab132091f75bd963d9a4c33ffe4', 'frozen first-party distance-geometry fixture changed');
  const distanceFixture = JSON.parse(distanceFixtureBytes.toString('utf8'));
  assert.equal(distanceFixture.schema, 'crystaldeveloper.original-complete-distance-geometry-reference.v1');
  assert.deepEqual(distanceFixture.fields, ['name', 'squaredDistancesAngstrom2', 'siteLabels']);
  assert.equal(distanceFixture.positiveCases.length, 4); assert.equal(distanceFixture.negativeCases.length, 2);
  assert.equal(distanceFixture.tolerances.positiveEigenvaluesAbsoluteAngstrom2, 1e-9);
  assert.equal(distanceFixture.tolerances.normalizedSquaredDistanceReconstructionMaximum, 1e-9);
  assert.equal(distanceFixture.tolerances.centroidAbsoluteAngstrom, 1e-9);
  check('first-party-distance-geometry-analytic-reference-fixture-is-frozen-before-browser-comparison', { sha256: distanceFixtureSha256, positiveCaseCount: distanceFixture.positiveCases.length, negativeCaseCount: distanceFixture.negativeCases.length, tolerances: distanceFixture.tolerances });
  const properSuperpositionFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-proper-rigid-superposition-reference.json', import.meta.url));
  const properSuperpositionFixtureSha256 = sha256(properSuperpositionFixtureBytes);
  assert.equal(properSuperpositionFixtureSha256, 'c706f4716327ab14b288fc20dd0bd218f9fab213ec33a01d6261504630b52acd', 'frozen first-party proper-superposition fixture changed');
  const properSuperpositionFixture = JSON.parse(properSuperpositionFixtureBytes.toString('utf8'));
  assert.deepEqual(properSuperpositionFixture.inputProtocol.exactFields, ['name', 'sourceCoordinatesAngstrom', 'targetCoordinatesAngstrom', 'siteLabels']);
  assert.deepEqual(properSuperpositionFixture.cases.map(item => item.name), [
    'tetra-proper-rotation-translation', 'tetra-scale-fixed-at-one', 'anisotropic-tetra-reflection-proper-only', 'planar-noncollinear-triangle',
  ]);
  assert.equal(properSuperpositionFixture.negativeCases[0].name, 'collinear-nonunique');
  assert.equal(properSuperpositionFixture.frozenTolerances.rotationMatrixAbsolute, '1e-9');
  assert.equal(properSuperpositionFixture.frozenTolerances.translationAngstromAbsolute, '1e-9');
  assert.equal(properSuperpositionFixture.frozenTolerances.perPairResidualDistanceAngstromAbsolute, '1e-9');
  assert.equal(properSuperpositionFixture.frozenTolerances.rmsdAngstromAbsolute, '1e-9');
  const weightedProperSuperpositionBytes = readFileSync(new URL('../tests/fixtures/first-party-weighted-proper-superposition-reference.json', import.meta.url));
  const weightedProperSuperpositionSha256 = sha256(weightedProperSuperpositionBytes);
  assert.equal(weightedProperSuperpositionSha256, 'b7d45d107dd895e7e8255cc619913b0f7319725eac6e57eb40df1fe82c2da3d2', 'frozen weighted proper-superposition fixture changed');
  assert.equal(weightedProperSuperpositionBytes.length, 82531);
  const weightedProperSuperpositionFixture = JSON.parse(weightedProperSuperpositionBytes.toString('utf8'));
  assert.deepEqual(weightedProperSuperpositionFixture.cases.map(item => item.id), ['weighted-tetra-exact-rigid','weighted-axis-compromise','weighted-axis-compromise-scale2','weighted-axis-reflection-proper-only']);
  assert.deepEqual(weightedProperSuperpositionFixture.cases.map(item => item.numericReferenceScalarCountPerActorPhase), [17,25,25,25]);
  assert.equal(weightedProperSuperpositionFixture.numericReferenceScalarCountPerActorPhase, 92);
  assert.equal(weightedProperSuperpositionFixture.conditionalBothActorsBothPhasesReferenceScalarCount, 368);
  assert.equal(weightedProperSuperpositionFixture.frozenTolerances.alignedCoordinatesAngstromAbsolute, '1e-9');
  check('first-party-weighted-proper-superposition-frozen-reference-fixture-is-bound', {
    fixtureSha256: weightedProperSuperpositionSha256, fixtureBytes: weightedProperSuperpositionBytes.length,
    caseIds: weightedProperSuperpositionFixture.cases.map(item => item.id), siteCounts: weightedProperSuperpositionFixture.cases.map(item => item.input.siteLabels.length),
    metricCounts: weightedProperSuperpositionFixture.cases.map(item => item.binary64Expected.metrics.length),
    coordinateScalarsPerCase: weightedProperSuperpositionFixture.cases.map(item => item.binary64Expected.alignedSourceCoordinatesAngstrom.flat().length),
    referenceComparisonsPerActorPhase: 92, conditionalBothActorsBothPhases: 368, diagnosticsIncluded: false,
  });
  const properObliqueBytes = readFileSync(new URL('../tests/fixtures/first-party-proper-rigid-superposition-oblique-reference.json', import.meta.url));
  const properObliqueSha256 = sha256(properObliqueBytes);
  assert.equal(properObliqueSha256, 'e801ebf99bf3f02e0f0043e08e5e06b6ef49e5fc908e8eac3ee62bb5bcb8919b', 'frozen supplemental oblique superposition fixture changed');
  assert.equal(properObliqueBytes.length, 1945, 'supplemental oblique fixture must use its pinned LF serialization');
  const properObliqueFixture = JSON.parse(properObliqueBytes.toString('utf8'));
  assert.equal(properObliqueFixture.RMSD, 0);
  assert.equal(properObliqueFixture.tolerances.alignedCoordinateAbsolute, 1e-9);
  check('first-party-proper-superposition-frozen-exact-fixtures-and-tolerances', {
    primarySha256: properSuperpositionFixtureSha256, positiveCaseCount: properSuperpositionFixture.cases.length,
    negativeCaseCount: properSuperpositionFixture.negativeCases.length, supplementalObliqueSha256: properObliqueSha256,
    supplementalObliqueRole: 'script-only general-quaternion coordinate reference', tolerances: properSuperpositionFixture.frozenTolerances,
  });
  const massInertiaFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-mass-inertia-reference.json', import.meta.url));
  const massInertiaFixtureSha256 = sha256(massInertiaFixtureBytes);
  assert.equal(massInertiaFixtureSha256, 'c67720e480b8d60cbd1d141a042332d9f7ad21106c92d885f3df2726c65103a3', 'frozen first-party mass-inertia fixture changed');
  const massInertiaFixture = JSON.parse(massInertiaFixtureBytes.toString('utf8'));
  assert.deepEqual(massInertiaFixture.inputProtocol.exactFields, ['name', 'coordinatesAngstrom', 'massesDalton', 'siteLabels']);
  assert.equal(massInertiaFixture.cases.length, 6);
  assert.equal(massInertiaFixture.outputProtocol.metricCount, 15);
  assert.equal(massInertiaFixture.frozenProspectiveTolerances.tensorAndMomentAbsoluteDaltonAngstrom2, '1e-09');
  assert.equal(massInertiaFixture.frozenProspectiveTolerances.tensorAndMomentRelative, '1e-10');
  const massInertiaDiagnosticBytes = readFileSync(new URL('../tests/fixtures/first-party-mass-inertia-small-transverse-reference.json', import.meta.url));
  const massInertiaDiagnosticSha256 = sha256(massInertiaDiagnosticBytes);
  assert.equal(massInertiaDiagnosticSha256, '6500293ecb83b2f1db069be4a829685366b7ec221a11f41347e4478a881f93e0', 'small-transverse diagnostic fixture changed');
  const massInertiaDiagnostic = JSON.parse(massInertiaDiagnosticBytes.toString('utf8'));
  assert.match(massInertiaDiagnostic.state, /diagnostic regression after source inspection before root execution; not held-out/u);
  assert.equal(massInertiaDiagnostic.tolerance.absolute, 1e-9);
  assert.equal(massInertiaDiagnostic.tolerance.relative, 1e-10);
  check('first-party-mass-inertia-six-frozen-fixtures-and-post-inspection-diagnostic-are-bound', {
    primarySha256: massInertiaFixtureSha256, bytes: massInertiaFixtureBytes.length, caseNames: massInertiaFixture.cases.map(item => item.name),
    metricCount: massInertiaFixture.outputProtocol.metricCount, originalTolerances: massInertiaFixture.frozenProspectiveTolerances,
    diagnosticSha256: massInertiaDiagnosticSha256, diagnosticBytes: massInertiaDiagnosticBytes.length,
    diagnosticRole: 'post-inspection numerical-stability regression only; not a held-out or curated fixture',
    diagnosticTolerance: massInertiaDiagnostic.tolerance,
  });
  const rigidRotorFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-linear-rigid-rotor-reference.json', import.meta.url));
  const rigidRotorFixtureSha256 = sha256(rigidRotorFixtureBytes);
  assert.equal(rigidRotorFixtureSha256, '49cba91e166156e235cc19abd4f13f4e216de3e11d4046d6a093b02eb01dfa94');
  assert.equal(rigidRotorFixtureBytes.length, 2515);
  assert.equal(rigidRotorFixtureBytes.includes(0x0d), false);
  const rigidRotorFixture = JSON.parse(rigidRotorFixtureBytes.toString('utf8'));
  assert.deepEqual(rigidRotorFixture.cases.map(item => item.name), [
    'two-one-dalton-sites', 'symmetric-three-site-linear', 'translated-unequal-diatomic-linear',
  ]);
  assert.equal(rigidRotorFixture.comparisonTolerance.absoluteCmInverse, '1e-12');
  assert.equal(rigidRotorFixture.comparisonTolerance.relative, '2e-13');
  const openmmLJFixtureBytes = readFileSync(new URL('../tests/fixtures/openmm-lj-curated-reference.json', import.meta.url));
  const openmmLJFixtureSha256 = sha256(openmmLJFixtureBytes);
  assert.equal(openmmLJFixtureSha256, 'e369866f9c6ac5fccad987d3bf1672cdf01b13472f187927f3aba8f6fee2bd7d');
  assert.equal(openmmLJFixtureBytes.length, 8302);
  const openmmLJFixture = JSON.parse(openmmLJFixtureBytes.toString('utf8'));
  assert.equal(openmmLJFixture.cases.length, 4);
  assert.deepEqual(openmmLJFixture.cases.map(item => item.id), [
    'lj-attractive-reference', 'lj-zero-energy-repulsive-force', 'lj-attractive-tail-double-epsilon', 'lj-repulsive-short-range',
  ]);
  assert.deepEqual(openmmLJFixture.prospectiveTolerances, {
    energyAbsoluteKjMol: 1e-7, energyRelative: 1e-10, forceAbsoluteKjMolNm: 1e-6,
    forceRelative: 1e-10, coordinateAbsoluteAngstrom: 1e-8,
    comparison: 'abs(actual-expected) <= absolute + relative*abs(expected); fixed before new curated-case runtime observations; no tolerance fitting.',
  });
  check('openmm-lj-curated-fixture-is-bound', { sha256: openmmLJFixtureSha256, bytes: openmmLJFixtureBytes.length,
    cases: openmmLJFixture.cases.map(item => item.id), prospectiveTolerances: openmmLJFixture.prospectiveTolerances,
    sourceContext: 'Existing OpenMM route only; historical route source and default prior observation are unchanged.' });
  const openmmHarmonicFixtureBytes = readFileSync(new URL('../tests/fixtures/openmm-harmonic-bond-curated-reference.json', import.meta.url));
  const openmmHarmonicFixtureSha256 = sha256(openmmHarmonicFixtureBytes);
  assert.equal(openmmHarmonicFixtureSha256, '7fa47123311b592a28c99b68712d783d0e42092994a8fb292f8b7c56c98ca7b5');
  assert.equal(openmmHarmonicFixtureBytes.length, 10900);
  const openmmHarmonicFixture = JSON.parse(openmmHarmonicFixtureBytes.toString('utf8'));
  assert.deepEqual(openmmHarmonicFixture.cases.map(item => item.id), [
    'bond-equilibrium', 'bond-stretched', 'bond-compressed', 'bond-stiffness-doubled',
  ]);
  assert.deepEqual(openmmHarmonicFixture.prospectiveTolerances, {
    energyAbsoluteKjMol: 1e-7, energyRelative: 1e-10, forceAbsoluteKjMolNm: 1e-6,
    forceRelative: 1e-10, coordinateAbsoluteAngstrom: 1e-8, coordinateRelative: 0,
    comparison: 'abs(actual-expected)<=absolute+relative*abs(expected); chosen before any nonzero-bond runtime observation, using the existing OpenMM curated Reference-platform policy, not fitted.',
  });
  check('openmm-harmonic-bond-exact-reference-and-tolerances-are-bound', {
    sha256: openmmHarmonicFixtureSha256, bytes: openmmHarmonicFixtureBytes.length,
    caseIds: openmmHarmonicFixture.cases.map(item => item.id),
    referenceValuesPerActorPhase: openmmHarmonicFixture.primaryReadoutReferenceTotalsOneActorPhase.total,
    conditionalBothActorsBothPhases: openmmHarmonicFixture.conditionalBothActorsBothPhases.primaryReadoutComparisons,
    prospectiveTolerances: openmmHarmonicFixture.prospectiveTolerances,
    scope: 'Frozen rational development reference only; native runtime values remain independently observed.',
  });
  const openmmAngleFixtureBytes = readFileSync(new URL('../tests/fixtures/openmm-harmonic-angle-curated-reference.json', import.meta.url));
  const openmmAngleFixtureSha256 = sha256(openmmAngleFixtureBytes);
  assert.equal(openmmAngleFixtureSha256, '798c0fb4a655fa4a1028542fefe0cb9e5af24f6bb9b29bf13423359f0dce226f');
  assert.equal(openmmAngleFixtureBytes.length, 50025);
  const openmmAngleFixture = JSON.parse(openmmAngleFixtureBytes.toString('utf8'));
  assert.equal(openmmAngleFixture.cases.length, 4);
  assert.deepEqual(openmmAngleFixture.cases.map(item => item.id), [
    'angle-equilibrium-right', 'angle-widened-sixty', 'angle-compressed-sixty', 'angle-stiffness-doubled-sixty',
  ]);
  assert.deepEqual(openmmAngleFixture.tolerances, {
    energyKjMol: 1e-9, forceKjMolNm: 1e-7, positionsAngstrom: 1e-8, relativeTolerance: 0,
  });
  check('openmm-harmonic-angle-reference-fixture-and-four-inputs-are-bound', {
    sha256: openmmAngleFixtureSha256, bytes: openmmAngleFixtureBytes.length,
    caseIds: openmmAngleFixture.cases.map(item => item.id),
    inputs: openmmAngleFixture.cases.map(item => item.input),
    referenceComparisonsPerActorPhase: openmmAngleFixture.totals.referenceComparisonsPerActorPhase,
    conditionalReferenceComparisonsBothActorsBothPhases: openmmAngleFixture.totals.conditionalReferenceComparisonsBothActorsBothPhases,
    separateDiagnosticComponentsPerActorPhase: openmmAngleFixture.totals.separateDiagnosticRequirements,
    tolerances: openmmAngleFixture.tolerances,
    referenceFixtureState: openmmAngleFixture.state,
  });
  const lammpsLJFixtureBytes = readFileSync(new URL('../tests/fixtures/lammps-lj-curated-reference.json', import.meta.url));
  const lammpsLJFixtureSha256 = sha256(lammpsLJFixtureBytes);
  assert.equal(lammpsLJFixtureSha256, 'fa97bc574efdcfcfbb516a5b39a12640ad4e055edfbb3f2aa3a32075852181e0');
  assert.equal(lammpsLJFixtureBytes.length, 24323);
  const lammpsLJFixture = JSON.parse(lammpsLJFixtureBytes.toString('utf8'));
  assert.equal(lammpsLJFixture.schema, 'original-lammps-lj-analytic-reference-v1');
  assert.equal(lammpsLJFixture.state, 'frozen-analytic-development-reference-before-any-new-case-engine-comparison');
  assert.equal(lammpsLJFixture.cases.length, 4);
  assert.ok(lammpsLJFixture.cases.every(item => item.metrics.length === 7));
  const harmonicFixtureBytes = readFileSync(new URL('../tests/fixtures/lammps-harmonic-valence-reference.json', import.meta.url));
  const harmonicFixtureSha256 = sha256(harmonicFixtureBytes);
  assert.equal(harmonicFixtureSha256, '59502e763f862de9f3cb6d6b6f1465d00cc168fae8713d5db4a542841b12b724');
  assert.equal(harmonicFixtureBytes.length, 47417);
  const harmonicFixture = JSON.parse(harmonicFixtureBytes.toString('utf8'));
  assert.equal(harmonicFixture.cases.length, 4);
  assert.equal(harmonicFixture.metricScalarCount, 12);
  assert.equal(harmonicFixture.centeredCoordinateScalarCount, 30);
  check('lammps-curated-analytic-reference-fixture-is-frozen-and-bound', {
    sha256: lammpsLJFixtureSha256, bytes: lammpsLJFixtureBytes.length,
    caseIds: lammpsLJFixture.cases.map(item => item.id), metricCountPerCase: 7,
    metricTolerances: lammpsLJFixture.tolerancePolicy.metric,
    geometryTolerances: lammpsLJFixture.tolerancePolicy.geometry,
    sourceContext: 'Existing LAMMPS route and previously observed default; four analytical development examples only, with no new-engine or molecular-accuracy claim.',
  });
  const pointChargeFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-point-charge-coulomb-reference.json', import.meta.url));
  const pointChargeFixtureSha256 = sha256(pointChargeFixtureBytes);
  assert.equal(pointChargeFixtureSha256, '230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003');
  assert.equal(pointChargeFixtureBytes.length, 58182);
  const pointChargeFixture = JSON.parse(pointChargeFixtureBytes.toString('utf8'));
  assert.equal(pointChargeFixture.schema, 'crystaldeveloper.point-charge-coulomb-reference.v1');
  assert.equal(pointChargeFixture.cases.length, 4);
  assert.deepEqual(pointChargeFixture.cases.map(item => item.id), [
    'repulsive-pair-3-4-5', 'attractive-pair-3-4-5', 'mixed-charge-triangle', 'oblique-scaled-triangle',
  ]);
  assert.deepEqual(pointChargeFixture.cases.map(item => item.metricsInContractOrder.length), [19, 19, 23, 23]);
  check('first-party-point-charge-coulomb-frozen-fixture-binding', {
    sha256: pointChargeFixtureSha256, bytes: pointChargeFixtureBytes.length,
    caseIds: pointChargeFixture.cases.map(item => item.id), metricCounts: pointChargeFixture.cases.map(item => item.metricsInContractOrder.length),
    coordinateComponents: pointChargeFixture.cases.map(item => item.centeredCoordinates.length * 3),
    role: 'Frozen exact first-party development reference; no physical molecular model claim.',
  });
  const firstPartyDebyeFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-debye-point-scattering-reference.json', import.meta.url));
  const firstPartyDebyeFixtureSha256 = sha256(firstPartyDebyeFixtureBytes);
  assert.equal(firstPartyDebyeFixtureSha256, 'f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581');
  assert.equal(firstPartyDebyeFixtureBytes.length, 48707);
  assert.equal(firstPartyDebyeFixtureBytes.includes(0x0d), false);
  const firstPartyDebyeFixture = JSON.parse(firstPartyDebyeFixtureBytes.toString('utf8'));
  assert.equal(firstPartyDebyeFixture.schema, 'crystaldeveloper.debye-point-scattering-reference.v1');
  assert.equal(firstPartyDebyeFixture.state, 'frozen-original-pre-target-reference');
  assert.equal(firstPartyDebyeFixture.caseCount, 4);
  assert.equal(firstPartyDebyeFixture.orderedMetricCount, 28);
  assert.equal(firstPartyDebyeFixture.centeredCoordinateComponentCount, 30);
  assert.deepEqual(firstPartyDebyeFixture.cases.map(item => item.expectedOutput.metrics.length), [7, 7, 7, 7]);
  assert.deepEqual(firstPartyDebyeFixture.cases.map(item => item.expectedOutput.nodes.length * 3), [6, 6, 9, 9]);
  const firstPartyDebyeQFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-debye-q-response-reference.json', import.meta.url));
  const firstPartyDebyeQFixtureSha256 = sha256(firstPartyDebyeQFixtureBytes);
  assert.equal(firstPartyDebyeQFixtureSha256, '40fc70ecab6a4b1d97e27cdc82c47d085553ca759842049dd7fc41c1525978bb');
  assert.equal(firstPartyDebyeQFixtureBytes.length, 7681);
  assert.equal(firstPartyDebyeQFixtureBytes.includes(0x0d), false);
  const firstPartyDebyeQFixture = JSON.parse(firstPartyDebyeQFixtureBytes.toString('utf8'));
  assert.equal(firstPartyDebyeQFixture.schema, 'crystaldeveloper.debye-q-response-reference.v1');
  assert.equal(firstPartyDebyeQFixture.state, 'frozen-independent-original-reference-exact-binary64-inputs');
  assert.equal(firstPartyDebyeQFixture.caseCount, 2);
  assert.deepEqual(firstPartyDebyeQFixture.tolerances, firstPartyDebyeFixture.tolerances);
  assert.equal(firstPartyDebyeQFixture.metricValueCount, 12);
  assert.equal(firstPartyDebyeQFixture.centeredCoordinateComponentCount, 18);
  assert.deepEqual(firstPartyDebyeQFixture.cases.map(item => item.id), ['debye-equal-line-triplet-q-response', 'debye-signed-line-triplet-q-response']);
  assert.deepEqual(firstPartyDebyeQFixture.cases.map(item => item.input.name), ['equal-line-triplet-q-response', 'signed-line-triplet-q-response']);
  assert.deepEqual(firstPartyDebyeQFixture.cases.map(item => item.input.qValuesReduced), [[0,1.5707963267948966,3.141592653589793,6.283185307179586],[0,1.5707963267948966,3.141592653589793,6.283185307179586]]);
  assert.deepEqual(firstPartyDebyeQFixture.cases.map(item => item.qBinary64Identities), [['0x0.0p+0','0x1.921fb54442d18p+0','0x1.921fb54442d18p+1','0x1.921fb54442d18p+2'], ['0x0.0p+0','0x1.921fb54442d18p+0','0x1.921fb54442d18p+1','0x1.921fb54442d18p+2']]);
  check('first-party-debye-point-scattering-frozen-reference-fixture-is-bound', {
    sha256: firstPartyDebyeFixtureSha256, bytes: firstPartyDebyeFixtureBytes.length,
    caseIds: firstPartyDebyeFixture.cases.map(item => item.input.name), metricValues: 28,
    centeredCoordinateComponents: 30, toleranceRule: firstPartyDebyeFixture.tolerances.rule,
    qResponseFixture: { sourceOnly: true, sha256: firstPartyDebyeQFixtureSha256, bytes: firstPartyDebyeQFixtureBytes.length, cases: firstPartyDebyeQFixture.cases.length, rootReferenceSha256: '7b624a935f295757fed5a9a502a8ac4034a6ae6d7b9805d791f3f89f5eb01530' },
    scope: 'Four original fixed cases plus two exact-binary64 q-response point references; no uniform-domain, physical, or experimental accuracy claim.',
  });
  const pairHistogramFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-pair-distance-histogram-reference.json', import.meta.url));
  const pairHistogramFixtureSha256 = sha256(pairHistogramFixtureBytes);
  assert.equal(pairHistogramFixtureSha256, '78f29379a53d26e2f639d256a67f6b5608c57ca473b51a56171bb268b8c381be');
  assert.equal(pairHistogramFixtureBytes.length, 3291);
  assert.equal(pairHistogramFixtureBytes.includes(0x0d), false);
  const pairHistogramFixture = JSON.parse(pairHistogramFixtureBytes.toString('utf8'));
  assert.equal(pairHistogramFixture.schema, 'crystaldeveloper.first-party-pair-distance-histogram-reference.v1');
  assert.equal(pairHistogramFixture.cases.length, 4);
  assert.deepEqual(pairHistogramFixture.cases.map(item => item.id), [
    'integer-square-distance-interior-bin-fixture', 'interior-edge-and-final-edge-boundary-fixture',
    'coincident-pair-underflow-and-overflow-accounting', 'coincident-pair-included-at-first-edge',
  ]);
  check('first-party-pair-distance-histogram-frozen-hand-reference-fixture-bound', {
    sha256: pairHistogramFixtureSha256, bytes: pairHistogramFixtureBytes.length,
    caseIds: pairHistogramFixture.cases.map(item => item.id), sourceOnly: true,
    scope: 'Root-reviewed hand-derived raw unordered point-pair counts; no normalized RDF/PDF or chemistry claim.',
  });
  const sphereUnionFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-sphere-union-area-reference.json', import.meta.url));
  const sphereUnionFixtureSha256 = sha256(sphereUnionFixtureBytes);
  assert.equal(sphereUnionFixtureSha256, '42dbe097002714db3ed67515af035df83f2d9b0e2e4802aaeed690710e3a5df2');
  assert.equal(sphereUnionFixtureBytes.length, 3415);
  assert.equal(sphereUnionFixtureBytes.includes(0x0d), false);
  const sphereUnionFixture = JSON.parse(sphereUnionFixtureBytes.toString('utf8'));
  assert.equal(sphereUnionFixture.schema, 'crystaldeveloper.first-party-sphere-union-area-reference.v2');
  assert.equal(sphereUnionFixture.cases.length, 7);
  assert.deepEqual(sphereUnionFixture.cases.map(item => item.id), [
    'single-expanded-sphere', 'disjoint-spheres', 'unequal-concentric-containment',
    'equal-partial-overlap-x-axis', 'equal-partial-overlap-oblique-axis',
    'near-concentric-radii-at-origin', 'near-concentric-radii-translated',
  ]);
  check('first-party-sphere-union-area-source-only-analytic-fixture-bound', {
    sha256: sphereUnionFixtureSha256, bytes: sphereUnionFixtureBytes.length,
    caseIds: sphereUnionFixture.cases.map(item => item.id), sourceOnly: true,
    scope: 'Three exact geometric cases, two fixed overlap references and two near-concentric containment cases; no physical solvent or global accuracy claim.',
  });
  const coulombSpectrumFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-coulomb-matrix-spectrum-reference.json', import.meta.url));
  const coulombSpectrumFixtureSha256 = sha256(coulombSpectrumFixtureBytes);
  assert.equal(coulombSpectrumFixtureSha256, 'fa55020b365649a3967bb5bf55f8f65d2979eb775663002ad398be85f5e39f00');
  assert.equal(coulombSpectrumFixtureBytes.length, 1944);
  assert.equal(coulombSpectrumFixtureBytes.includes(0x0d), false);
  const coulombSpectrumFixture = JSON.parse(coulombSpectrumFixtureBytes.toString('utf8'));
  assert.equal(coulombSpectrumFixture.schema, 'crystaldeveloper.first-party-coulomb-matrix-spectrum-reference.v1');
  assert.deepEqual(coulombSpectrumFixture.cases.map(item => item.id), ['homonuclear-hydrogen-pair', 'equilateral-hydrogen-trimer-degenerate-spectrum']);
  check('first-party-coulomb-matrix-spectrum-source-only-analytic-fixture-bound', {
    sourceOnly: true, path: 'tests/fixtures/first-party-coulomb-matrix-spectrum-reference.json',
    bytes: 1944, sha256: coulombSpectrumFixtureSha256, caseIds: coulombSpectrumFixture.cases.map(item => item.id),
    note: 'Exposed analytic development references; not blind validation or browser observations. Fixture body stays outside the public site.',
  });
  const firstPartySignedTorsionFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-signed-torsion-geometry-reference.json', import.meta.url));
  const firstPartySignedTorsionFixtureSha256 = sha256(firstPartySignedTorsionFixtureBytes);
  assert.equal(firstPartySignedTorsionFixtureSha256, 'd6ddbe62a0ade9bfc3bd3cc473a0deb32574478b211ef99d8dc2c5a0d58e7a56');
  assert.equal(firstPartySignedTorsionFixtureBytes.length, 111621);
  assert.equal(firstPartySignedTorsionFixtureBytes.includes(0x0d), false, 'torsion fixture must retain LF bytes');
  const firstPartySignedTorsionFixture = JSON.parse(firstPartySignedTorsionFixtureBytes.toString('utf8'));
  assert.equal(firstPartySignedTorsionFixture.schemaVersion, 2);
  assert.equal(firstPartySignedTorsionFixture.state, 'pre-target-independent-signed-torsion-analytic-reference');
  assert.equal(firstPartySignedTorsionFixture.caseCount, 6);
  assert.equal(firstPartySignedTorsionFixture.metricScalarCount, 28);
  assert.equal(firstPartySignedTorsionFixture.centeredCoordinateScalarCount, 84);
  assert.equal(firstPartySignedTorsionFixture.scalarCountPerActorPerPhase, 112);
  assert.equal(firstPartySignedTorsionFixture.observedTargetScalars, 0);
  assert.deepEqual(firstPartySignedTorsionFixture.cases.map(item => item.metrics.length), [4, 4, 4, 4, 4, 8]);
  assert.deepEqual(firstPartySignedTorsionFixture.cases.map(item => item.input.torsions.length), [1, 1, 1, 1, 1, 2]);
  check('first-party-signed-torsion-geometry-frozen-six-case-reference-bound', {
    fixtureSha256: firstPartySignedTorsionFixtureSha256, fixtureBytes: firstPartySignedTorsionFixtureBytes.length,
    caseIds: firstPartySignedTorsionFixture.cases.map(item => item.id), metricValues: firstPartySignedTorsionFixture.metricScalarCount,
    centeredCoordinateComponents: firstPartySignedTorsionFixture.centeredCoordinateScalarCount,
    scalarCountPerActorPerPhase: firstPartySignedTorsionFixture.scalarCountPerActorPerPhase,
    observedTargetScalarsBeforeThisChecker: firstPartySignedTorsionFixture.observedTargetScalars,
    tolerances: firstPartySignedTorsionFixture.comparison, scope: 'Frozen analytic geometry development examples, not molecular validation.',
  });
  const firstPartyGraphAutomorphismFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-graph-automorphism-reference.json', import.meta.url));
  const firstPartyGraphAutomorphismFixtureSha256 = sha256(firstPartyGraphAutomorphismFixtureBytes);
  assert.equal(firstPartyGraphAutomorphismFixtureSha256, '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291');
  assert.equal(firstPartyGraphAutomorphismFixtureBytes.length, 19764);
  assert.equal(firstPartyGraphAutomorphismFixtureBytes.includes(0x0d), false);
  const firstPartyGraphAutomorphismFixture = JSON.parse(firstPartyGraphAutomorphismFixtureBytes.toString('utf8'));
  assert.equal(firstPartyGraphAutomorphismFixture.schema, 'crystaldeveloper.first-party-graph-automorphism-reference.v1');
  assert.deepEqual(firstPartyGraphAutomorphismFixture.cases.map(item => item.id), ['path3-uncolored','triangle-uncolored','cycle4-uncolored','cycle4-alternating-classes']);
  assert.equal(firstPartyGraphAutomorphismFixture.counts.metricsPerActorPerPhase, 62);
  assert.equal(firstPartyGraphAutomorphismFixture.counts.coordinateComponentsPerActorPerPhase, 42);
  assert.equal(firstPartyGraphAutomorphismFixture.counts.combinedComparisonsPerActorPerPhase, 104);
  assert.equal(firstPartyGraphAutomorphismFixture.counts.conditionalBothActorsBothPhases, 416);
  const openChemLibVarietyFixtureBytes = readFileSync(new URL('../tests/fixtures/openchemlib-mmff94-variety-contract.json', import.meta.url));
  const openChemLibVarietyFixtureSha256 = sha256(openChemLibVarietyFixtureBytes);
  assert.equal(openChemLibVarietyFixtureSha256, '467cb199e2791ddbafaa4572e9aa98ae4ba25e21141365adf1b268d83b38a5bf');
  assert.equal(openChemLibVarietyFixtureBytes.length, 2040);
  assert.equal(openChemLibVarietyFixtureBytes.includes(0x0d), false);
  const openChemLibVarietyFixture = JSON.parse(openChemLibVarietyFixtureBytes.toString('utf8'));
  assert.equal(openChemLibVarietyFixture.schema, 'crystaldeveloper.openchemlib-mmff94-variety-contract.v2');
  assert.deepEqual(openChemLibVarietyFixture.cases.map(item => item.id), ['ocl-methane','ocl-ethane','ocl-cyclopropane','ocl-benzene','ocl-aniline-mmff94s','ocl-aniline-mmff94s-plus']);
  const firstPartyMorseBondGraphFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-morse-bond-graph-reference.json', import.meta.url));
  const firstPartyMorseBondGraphFixtureSha256 = sha256(firstPartyMorseBondGraphFixtureBytes);
  assert.equal(firstPartyMorseBondGraphFixtureSha256, '54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c');
  assert.equal(firstPartyMorseBondGraphFixtureBytes.length, 60236);
  assert.equal(firstPartyMorseBondGraphFixtureBytes.includes(0x0d), false);
  const firstPartyMorseBondGraphFixture = JSON.parse(firstPartyMorseBondGraphFixtureBytes.toString('utf8'));
  assert.equal(firstPartyMorseBondGraphFixture.schema, 'crystaldeveloper.first-party-morse-bond-graph-reference.v1');
  assert.equal(firstPartyMorseBondGraphFixture.state, 'exposed-analytic-development-reference-not-target-or-browser-observations');
  const morseFixtureIds = ['morse-equilibrium-pair', 'morse-stretched-pair', 'morse-compressed-pair', 'morse-three-four-five-triangle'];
  assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.id), morseFixtureIds);
  assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.metricsInContractOrder.length), [21, 21, 21, 31]);
  assert.deepEqual(firstPartyMorseBondGraphFixture.cases.map(item => item.centeredCoordinates.length * 3), [6, 6, 6, 9]);
  assert.deepEqual(firstPartyMorseBondGraphFixture.countSummary, {
    cases: 4, metricsPerCase: [21, 21, 21, 31], metricValuesPerActorPhase: 94,
    coordinateComponentsPerActorPhase: 27, combinedScalarReferencesPerActorPhase: 121,
    conditionalComparisonsBothActorsBothPhases: 484,
    meaning: 'Frozen development expectations, not browser observations or retained CI values.',
  });
  check('first-party-morse-bond-graph-frozen-fixture-binding', {
    sha256: firstPartyMorseBondGraphFixtureSha256, bytes: firstPartyMorseBondGraphFixtureBytes.length,
    caseIds: firstPartyMorseBondGraphFixture.cases.map(item => item.id),
    metricValuesPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.metricValuesPerActorPhase,
    coordinateComponentsPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.coordinateComponentsPerActorPhase,
    combinedReferencesPerActorPhase: firstPartyMorseBondGraphFixture.countSummary.combinedScalarReferencesPerActorPhase,
    conditionalBothActorsBothPhases: firstPartyMorseBondGraphFixture.countSummary.conditionalComparisonsBothActorsBothPhases,
    tolerances: firstPartyMorseBondGraphFixture.frozenTolerance,
    role: 'Frozen exposed analytic development expectations; no observed target result or molecular-accuracy claim.',
  });
  const assertMorseBondGraph = (result, fixtureCase, actor) => {
    const prefix = fixtureCase.id + ' ' + actor;
    const expected = fixtureCase.metricsInContractOrder;
    assert.equal(result.structure, null, prefix + ': graph result must not carry molecular structure');
    assert.equal(result.metrics.length, expected.length, prefix + ': exact metric count');
    const actualMetrics = result.metrics.map((metric, index) => {
      const reference = expected[index];
      assert.equal(metric.label, reference.label, prefix + ': metric ' + index + ' label');
      assert.equal(metric.units, reference.unit, prefix + ': metric ' + index + ' units');
      finite(metric.value, prefix + ': metric ' + index + ' value');
      const tolerance = reference.tolerance;
      assert.ok(Math.abs(metric.value - reference.expected) <= tolerance.absolute + tolerance.relative * Math.abs(reference.expected),
        prefix + ': ' + reference.label + ' differs from the frozen analytic development value');
      return { label: metric.label, units: metric.units, value: metric.value };
    });
    const exactLabels = ['Site count', 'Bond count', 'Supplied dissociation energy D', 'Supplied range parameter alpha', 'Supplied equilibrium distance'];
    for (let index = 0; index < exactLabels.length; index++) {
      assert.equal(expected[index].label, exactLabels[index], prefix + ': exact base metric order');
      assert.deepEqual(expected[index].tolerance, { absolute: 0, relative: 0 }, prefix + ': exact base metric tolerance');
    }
    const coordinates = fixtureCase.centeredCoordinates;
    assert.deepEqual(result.network.nodeLabels, coordinates.map(item => item.siteLabel), prefix + ': exact caller labels/order');
    assert.deepEqual(result.network.edges, fixtureCase.input.bonds.map(pair => [Math.min(pair[0], pair[1]), Math.max(pair[0], pair[1])]), prefix + ': canonical explicit edges in caller edge order');
    assert.equal(Object.hasOwn(result.network, 'nodeValues'), true, prefix + ': nodeValues is an own normalized field');
    assert.equal(result.network.nodeValues, null, prefix + ': no scalar coloring');
    assert.equal(result.network.nodeValueMeaning, '', prefix + ': no node-value claim');
    assert.equal(result.network.nodeCoordinatesAngstrom.length, coordinates.length, prefix + ': centered site count');
    let coordinateCount = 0;
    const centered = result.network.nodeCoordinatesAngstrom.map((point, site) => {
      assert.equal(point.length, 3, prefix + ': coordinate triple ' + site);
      return point.map((value, axis) => {
        finite(value, prefix + ': coordinate ' + site + '/' + axis);
        const reference = coordinates[site].components[axis];
        assert.ok(Math.abs(value - reference.expected) <= coordinates[site].tolerance.absolute,
          prefix + ': centered coordinate ' + site + '/' + axis + ' differs from the frozen mean-centered value');
        coordinateCount++;
        return value;
      });
    });
    assert.deepEqual(result.network.edges.map(edge => [Number.isSafeInteger(edge[0]), Number.isSafeInteger(edge[1])]),
      result.network.edges.map(() => [true, true]), prefix + ': safe integer graph endpoints');
    assert.match(result.network.coordinatesMeaning, /supplied coordinates in Angstrom.*arithmetic mean.*display/iu);
    assert.match(result.network.edgeMeaning, /caller-supplied.*Morse.*bond.*no inferred/iu);
    assert.match(result.summary, /no molecular parameterization.*physical accuracy is inferred/iu);
    assert.match(result.provenance.model, /explicit supplied undirected edges.*omitted edges have no interaction/iu);
    assert.match(result.provenance.energyConvention, /D.*exp.*equilibrium.*asymptote/iu);
    assert.match(result.provenance.scope, /static.*no minimization.*topology change/iu);
    return { metrics: actualMetrics, centeredCoordinates: centered, nodeLabels: [...result.network.nodeLabels],
      edges: result.network.edges, nodeValues: result.network.nodeValues,
      metricComparisons: actualMetrics.length, coordinateComparisons: coordinateCount };
  };
  // MORSE_PURE_ASSERTION_HELPER_END
  const { chromium } = await import('playwright');
  if (!BASE) localBase = await servePilot();
  const base = BASE || localBase;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const projectLicenseBytes = readFileSync(new URL('../LICENSE', import.meta.url));
  const expectedProjectLicenseSha256 = sha256(projectLicenseBytes);
  const projectLicenseUrl = new URL('LICENSE', normalizedBase).href;
  const assetsUrl = new URL('assets/solvers/packages.json', normalizedBase);
  const metadataResponse = await fetch(assetsUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(metadataResponse.status, 200, 'staged pinned solver package record must exist');
  const metadataBytes = Buffer.from(await metadataResponse.arrayBuffer());
  assert.ok(metadataBytes.length > 0 && metadataBytes.length <= 256 * 1024, 'published OCL package record must fit the metadata size bound');
  const packageRecord = JSON.parse(metadataBytes.toString('utf8'));
  assert.equal(packageRecord.sourceCommit, EXPECTED_COMMIT, 'staged package assets must bind to the requested source commit');
  const openchemlib = packageRecord.packages?.find(pkg => pkg.name === 'openchemlib' && pkg.version === '9.26.0');
  assert.ok(openchemlib && openchemlib.license === 'BSD-3-Clause');
  assert.ok(openchemlib.files?.some(file => file.publishedPath === 'assets/solvers/openchemlib.js' && /^[a-f0-9]{64}$/u.test(file.sha256)));
  assert.ok(openchemlib.files?.some(file => file.publishedPath === 'assets/solvers/resources.json' && /^[a-f0-9]{64}$/u.test(file.sha256)));
  evidence.package = { name: openchemlib.name, version: openchemlib.version, license: openchemlib.license, integrity: openchemlib.integrity,
    sourceCommit: packageRecord.sourceCommit, assets: openchemlib.files.map(({ publishedPath, bytes, sha256: digest }) => ({ publishedPath, bytes, sha256: digest })) };
  check('pinned-ocl-package-metadata-and-source-commit');
  const qftRuntimeUrl = new URL('assets/solvers/qft-c82e243ed7324d488d46ab55031cff3575680d55/runtime-manifest.json', normalizedBase);
  const qftManifestResponse = await fetch(qftRuntimeUrl, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(qftManifestResponse.status, 200, 'versioned pinned QFT runtime manifest must exist');
  const qftManifestBytes = Buffer.from(await qftManifestResponse.arrayBuffer());
  assert.ok(qftManifestBytes.length > 0 && qftManifestBytes.length <= 64 * 1024);
  const qftManifest = JSON.parse(qftManifestBytes.toString('utf8'));
  assert.equal(qftManifest.kind, 'qft-rhf-sto3g-browser-runtime');
  assert.equal(qftManifest.sourceCommit, EXPECTED_COMMIT, 'versioned QFT assets must bind to this tested site commit');
  assert.equal(qftManifest.upstream?.commit, 'c82e243ed7324d488d46ab55031cff3575680d55');
  assert.equal(qftManifest.license?.spdx, 'MIT');
  assert.equal(qftManifest.license?.sha256, '7b6d7d5ceee7d437dbbeb7fe78954f7c693b985f4ca6c176ef8eddc24cf31750');
  assert.equal(qftManifest.coreImportOrder?.length, 12);
  assert.equal(qftManifest.files?.length, 12);
  assertQftRHFManifestPaths(qftManifest);
  assert.ok(qftManifest.files.every(file => /^[a-f0-9]{40}$/u.test(file.blobSha) && /^[a-f0-9]{64}$/u.test(file.sha256)));
  evidence.qftRuntime = { upstreamCommit: qftManifest.upstream.commit, tree: qftManifest.upstream.tree,
    license: qftManifest.license.spdx, licenseSha256: qftManifest.license.sha256, coreModules: qftManifest.files.length };
  check('versioned-qft-runtime-manifest-matches-pinned-source-and-license', evidence.qftRuntime);

  async function getPinnedManifest(relativePath, expectedSchema, maximumBytes = 128 * 1024) {
    const response = await fetch(new URL(relativePath, normalizedBase), { redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200, `pinned runtime manifest ${relativePath} must exist`);
    const bytes = await boundedResponseBytes(response, maximumBytes, relativePath);
    assert.ok(bytes.length > 0);
    const manifest = JSON.parse(bytes.toString('utf8'));
    assert.equal(manifest.schema, expectedSchema);
    assert.equal(manifest.source?.commit, EXPECTED_COMMIT, 'public runtime manifest must bind to the tested site source commit');
    return manifest;
  }
  async function verifyPublishedFile(record, { maximumBytes = 4 * 1024 * 1024, timeoutMs = 15000 } = {}) {
    assert.ok(record && typeof record.path === 'string' && record.path.startsWith('assets/solvers/'));
    assert.ok(Number.isSafeInteger(record.bytes) && record.bytes > 0 && record.bytes <= maximumBytes);
    assert.match(record.sha256 || '', /^[a-f0-9]{64}$/u);
    const response = await fetch(new URL(record.path, normalizedBase), { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    assert.equal(response.status, 200, `published pinned solver file ${record.path} must exist`);
    const bytes = await boundedResponseBytes(response, maximumBytes, record.path);
    assert.equal(bytes.length, record.bytes, `published byte count differs for ${record.path}`);
    assert.equal(sha256(bytes), record.sha256, `published SHA-256 differs for ${record.path}`);
    return bytes;
  }
  const nmaManifest = await getPinnedManifest('assets/solvers/nmajs-cb63218e4b611aec61b421d31e6eb1828567b382/runtime-manifest.json', 'crystaldeveloper.nmajs-public-runtime.v1');
  assert.equal(nmaManifest.upstream?.commit, 'cb63218e4b611aec61b421d31e6eb1828567b382');
  assert.equal(nmaManifest.upstream?.applicationLicense, 'MIT');
  assert.ok(nmaManifest.files?.length >= 7);
  assert.ok(nmaManifest.files.some(file => file.path.endsWith('/notices/LAPACKE-Intel-LICENSE.txt')));
  for (const record of nmaManifest.files) await verifyPublishedFile(record);
  evidence.nmaRuntime = { upstreamCommit: nmaManifest.upstream.commit, tree: nmaManifest.upstream.tree,
    license: nmaManifest.upstream.applicationLicense, publishedFilesVerified: nmaManifest.files.length };
  check('published-nmajs-manifest-and-exact-runtime-files-match-source-pins', evidence.nmaRuntime);

  const openmmManifest = await getPinnedManifest('assets/solvers/openmm-molarium-v1.0.0/runtime-manifest.json', 'crystaldeveloper.openmm-public-runtime.v1');
  assert.equal(openmmManifest.upstream?.version, '1.0.0');
  assert.match(openmmManifest.runtime?.openmmVersion || '', /^8\.2(?:\.0)?$/u);
  assert.equal(openmmManifest.runtime?.platform, 'Reference');
  assert.equal(openmmManifest.upstream?.bridgeSourceMatchesAssetHashes, false);
  assert.ok(openmmManifest.files?.some(file => file.path.endsWith('/runtime/molarium-openmm.wasm')));
  assert.ok(openmmManifest.files?.some(file => file.path.endsWith('/notices/NOTICE.txt')));
  for (const record of openmmManifest.files) await verifyPublishedFile(record);
  evidence.openmmRuntime = { upstreamVersion: openmmManifest.upstream.version, openmmVersion: openmmManifest.runtime.openmmVersion,
    bridgeSourceMatchesAssetHashes: false, publishedFilesVerified: openmmManifest.files.length };
  check('published-openmm-manifest-and-exact-runtime-files-match-versioned-pins', evidence.openmmRuntime);

  const webgpuManifest = await getPinnedManifest('assets/solvers/webgpu-q-v0.12.0/aad6fc7525488242b0665a7e0c5df019a1810b02/runtime-manifest.json', 'crystaldeveloper.webgpu-q-public-runtime.v1');
  assert.equal(webgpuManifest.upstream?.commit, 'aad6fc7525488242b0665a7e0c5df019a1810b02');
  assert.equal(webgpuManifest.upstream?.release, 'v0.12.0');
  assert.equal(webgpuManifest.build?.executionProfile, 'CPU-only RHF/STO-3G entry point; WebGPU device path not invoked');
  assert.equal(webgpuManifest.build?.optionalGpuHelpersScanned, false);
  const webgpuFiles = [webgpuManifest.build?.output, ...(webgpuManifest.notices || [])];
  assert.ok(webgpuFiles.length >= 5);
  for (const record of webgpuFiles) await verifyPublishedFile(record);
  evidence.webgpuQRuntime = { upstreamCommit: webgpuManifest.upstream.commit, release: webgpuManifest.upstream.release,
    selectedExecution: webgpuManifest.build.executionProfile, optionalGpuHelpersScanned: false, publishedFilesVerified: webgpuFiles.length };
  check('published-webgpu-q-manifest-binds-cpu-bundle-and-original-notices', evidence.webgpuQRuntime);

  const lammpsManifestPath = `${LAMMPS_ASSET_PREFIX}runtime-manifest.json`;
  const lammpsManifest = await getPinnedManifest(lammpsManifestPath, 'crystaldeveloper.lammps-public-runtime.v1', 256 * 1024);
  assert.equal(lammpsManifest.upstream?.wrapper?.commit, 'c6e5499716c87ba688d60e9b90edbc49d5fb748c');
  assert.equal(lammpsManifest.upstream?.native?.commit, '098ffdefa525cabc82272925de02e9884f58c657');
  assert.equal(lammpsManifest.upstream?.wrapper?.npmPackage, 'lammps.js@1.6.2');
  assert.equal(lammpsManifest.upstream?.wrapper?.npmIntegrity, 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==');
  assert.equal(lammpsManifest.upstream?.wrapper?.publishedMetadataLicense, 'MIT');
  assert.equal(lammpsManifest.upstream?.wrapper?.sourceLicense, 'GPL-2.0');
  assert.equal(lammpsManifest.upstream?.native?.sourceLicense, 'GPL-2.0');
  assert.equal(lammpsManifest.selectedBuild?.variant, 'serial');
  assert.equal(lammpsManifest.selectedBuild?.lammpsPackage, 'MOLECULE');
  assert.equal(lammpsManifest.selectedBuild?.mpi, 'MPI stubs');
  assert.equal(lammpsManifest.selectedBuild?.completeness?.gitlinkCounts?.unresolvedSelected, 0);
  assert.match(lammpsManifest.selectedBuild?.rebuildLimitation || '', /does not execute the upstream build/u);
  assert.equal(lammpsManifest.selectedBuild?.sourceArchive, `${LAMMPS_ASSET_PREFIX}source/lammps-corresponding-source.tar.gz`);
  assert.equal(lammpsManifest.selectedBuild?.sourcePacketManifest, `${LAMMPS_ASSET_PREFIX}source/lammps-source-packet-manifest.json`);
  assert.match(lammpsManifest.selectedBuild?.sourceArchiveSha256 || '', /^[a-f0-9]{64}$/u);
  assert.match(lammpsManifest.selectedBuild?.sourceInventorySha256 || '', /^[a-f0-9]{64}$/u);
  assert.equal(lammpsManifest.selectedBuild?.recipeUrl, 'https://github.com/andeplane/lammps.js/blob/c6e5499716c87ba688d60e9b90edbc49d5fb748c/cpp/build.py');
  assert.match(lammpsManifest.selectedBuild?.recipeSha256 || '', /^[a-f0-9]{64}$/u);
  assert.deepEqual(lammpsManifest.notices?.originalLicenses, ['lammps.js GPL-2.0', 'LAMMPS GPL-2.0', 'project MIT', '3dmol BSD-3-Clause']);
  const lammpsArchiveRecord = lammpsManifest.files?.find(file => file.path === lammpsManifest.selectedBuild.sourceArchive);
  const lammpsInventoryRecord = lammpsManifest.files?.find(file => file.path === lammpsManifest.selectedBuild.sourcePacketManifest);
  assert.ok(lammpsArchiveRecord && lammpsArchiveRecord.sha256 === lammpsManifest.selectedBuild.sourceArchiveSha256);
  assert.ok(lammpsInventoryRecord && lammpsInventoryRecord.sha256 === lammpsManifest.selectedBuild.sourceInventorySha256);
  const requiredLammpsFiles = [
    `${LAMMPS_ASSET_PREFIX}engine/client.js`, `${LAMMPS_ASSET_PREFIX}engine/worker.js`,
    `${LAMMPS_ASSET_PREFIX}engine/cpp/lammps.js`, `${LAMMPS_ASSET_PREFIX}source/lammps-corresponding-source.tar.gz`,
    `${LAMMPS_ASSET_PREFIX}source/lammps-source-packet-manifest.json`,
    `${LAMMPS_ASSET_PREFIX}notices/lammps.js-GPL-2.0-LICENSE.txt`, `${LAMMPS_ASSET_PREFIX}notices/LAMMPS-GPL-2.0-LICENSE.txt`,
    `${LAMMPS_ASSET_PREFIX}notices/project-MIT-LICENSE.txt`, `${LAMMPS_ASSET_PREFIX}notices/lammps.js-package.json`,
    `${LAMMPS_ASSET_PREFIX}notices/3dmol-BSD-3-Clause-LICENSE.txt`, `${LAMMPS_ASSET_PREFIX}notices/THIRD_PARTY_NOTICES.txt`,
  ];
  assert.ok(Array.isArray(lammpsManifest.files) && requiredLammpsFiles.every(path => lammpsManifest.files.some(file => file.path === path)));
  let publicSourceInventory = null;
  for (const record of lammpsManifest.files) {
    const maximumBytes = lammpsFileMaximum(record.path);
    const timeoutMs = record.path === lammpsManifest.selectedBuild.sourceArchive ? 60_000 : 15_000;
    const bytes = await verifyPublishedFile(record, { maximumBytes, timeoutMs });
    if (record.path === lammpsManifest.selectedBuild.sourcePacketManifest) publicSourceInventory = bytes;
  }
  assert.ok(publicSourceInventory && publicSourceInventory.length <= LAMMPS_SOURCE_MANIFEST_MAX_BYTES);
  assert.equal(sha256(publicSourceInventory), lammpsManifest.selectedBuild.sourceInventorySha256);
  const sourcePacketManifest = JSON.parse(publicSourceInventory.toString('utf8'));
  assert.equal(sourcePacketManifest.schema, 'crystaldeveloper.lammps-corresponding-source-packet.v1');
  assert.equal(sourcePacketManifest.context, 'pages');
  assert.equal(sourcePacketManifest.sourceCommit, EXPECTED_COMMIT);
  assert.equal(sourcePacketManifest.upstream?.wrapper?.commit, 'c6e5499716c87ba688d60e9b90edbc49d5fb748c');
  assert.equal(sourcePacketManifest.upstream?.native?.commit, '098ffdefa525cabc82272925de02e9884f58c657');
  assert.equal(sourcePacketManifest.archive?.sha256, lammpsManifest.selectedBuild.sourceArchiveSha256);
  assert.equal(sourcePacketManifest.sourceCompleteness?.gitlinkCounts?.unresolvedSelected, 0);
  const buildRecipeEntry = sourcePacketManifest.inventory?.find(file => file.path === 'source/upstream/lammps.js/cpp/build.py');
  assert.ok(buildRecipeEntry && buildRecipeEntry.sha256 === lammpsManifest.selectedBuild.recipeSha256);
  evidence.lammpsRuntime = { wrapperCommit: lammpsManifest.upstream.wrapper.commit, nativeCommit: lammpsManifest.upstream.native.commit,
    selectedBuild: lammpsManifest.selectedBuild.variant, lammpsPackage: lammpsManifest.selectedBuild.lammpsPackage,
    sourceArchiveBytes: lammpsArchiveRecord.bytes, sourceArchiveSha256: lammpsArchiveRecord.sha256,
    sourceInventoryBytes: publicSourceInventory.length, sourceInventorySha256: sha256(publicSourceInventory),
    recipeSha256: lammpsManifest.selectedBuild.recipeSha256, sourceFilesVerified: sourcePacketManifest.inventory.length,
    runtimeAndNoticeFilesVerified: lammpsManifest.files.length };
  check('published-lammps-runtime-source-archive-build-recipe-and-full-notices-match-pinned-manifest', evidence.lammpsRuntime);

  browser = await chromium.launch({ headless: true, ...(BROWSER_CHANNEL ? { channel: BROWSER_CHANNEL } : {}) });
  evidence.browser = { engine: BROWSER_CHANNEL || 'Playwright Chromium', version: browser.version() };
  const page = await browser.newPage({ viewport: { width: 1365, height: 1000 }, deviceScaleFactor: 1 });
  const graphAutomorphismWorkerUrls = [];
  let graphAutomorphismWorkerUrlOverflow = 0;
  const rigidRotorWorkerUrls = [];
  let rigidRotorWorkerUrlOverflow = 0;
  const cellReciprocalPlaneWorkerUrls = [];
  let cellReciprocalPlaneWorkerUrlOverflow = 0;
  const fractionalPhaseSumWorkerUrls = [];
  let fractionalPhaseSumWorkerUrlOverflow = 0;
  const morseWorkerUrls = [];
  let morseWorkerUrlOverflow = 0;
  page.on('worker', worker => {
    const url = worker.url();
    if (url.includes('first-party-graph-automorphism-worker.mjs')) {
      if (graphAutomorphismWorkerUrls.length < 32) graphAutomorphismWorkerUrls.push(url);
      else graphAutomorphismWorkerUrlOverflow++;
    }
  });
  page.on('worker', worker => {
    const url = worker.url();
    if (!url.includes('first-party-linear-rigid-rotor-worker.mjs')) return;
    if (rigidRotorWorkerUrls.length < 32) rigidRotorWorkerUrls.push(url);
    else rigidRotorWorkerUrlOverflow++;
  });
  page.on('worker', worker => {
    const url = worker.url();
    if (!url.includes('first-party-cell-reciprocal-plane-worker.mjs')) return;
    if (cellReciprocalPlaneWorkerUrls.length < 32) cellReciprocalPlaneWorkerUrls.push(url);
    else cellReciprocalPlaneWorkerUrlOverflow++;
  });
  page.on('worker', worker => {
    const url = worker.url();
    if (!url.includes('first-party-fractional-phase-sum-worker.mjs')) return;
    if (fractionalPhaseSumWorkerUrls.length < 32) fractionalPhaseSumWorkerUrls.push(url);
    else fractionalPhaseSumWorkerUrlOverflow++;
  });
  page.on('worker', worker => {
    const url = worker.url();
    if (url.includes('first-party-morse-bond-graph-worker.mjs')) {
      if (morseWorkerUrls.length < 32) morseWorkerUrls.push(url);
      else morseWorkerUrlOverflow++;
    }
  });
  diagnosticPage = page;
  const pairHistogramWorkerUrls = [];
  let pairHistogramWorkerUrlOverflow = 0;
  page.on('worker', worker => {
    if (!worker.url().includes('first-party-pair-distance-histogram-worker.mjs')) return;
    if (pairHistogramWorkerUrls.length < 32) pairHistogramWorkerUrls.push(worker.url());
    else pairHistogramWorkerUrlOverflow++;
  });
  const sphereUnionWorkerUrls = [];
  let sphereUnionWorkerUrlOverflow = 0;
  page.on('worker', worker => {
    if (!worker.url().includes('first-party-sphere-union-area-worker.mjs')) return;
    if (sphereUnionWorkerUrls.length < 32) sphereUnionWorkerUrls.push(worker.url());
    else sphereUnionWorkerUrlOverflow++;
  });
  const coulombSpectrumWorkerUrls = [];
  let coulombSpectrumWorkerUrlOverflow = 0;
  page.on('worker', worker => {
    if (!worker.url().includes('first-party-coulomb-matrix-spectrum-worker.mjs')) return;
    if (coulombSpectrumWorkerUrls.length < 32) coulombSpectrumWorkerUrls.push(worker.url());
    else coulombSpectrumWorkerUrlOverflow++;
  });
  const rdkitWorkerUrls = [];
  let rdkitWorkerUrlOverflow = 0;
  const rdkitAssetRequests = [];
  page.on('worker', worker => {
    if (!worker.url().includes('rdkit-descriptors-worker.js')) return;
    if (rdkitWorkerUrls.length < 32) rdkitWorkerUrls.push(worker.url());
    else rdkitWorkerUrlOverflow++;
  });
  page.on('request', request => {
    const url = request.url();
    if (!url.includes('rdkit-2026.9.3-minimal.')) return;
    if (rdkitAssetRequests.length < 16) rdkitAssetRequests.push(url);
  });
  const signedTorsionWorkerUrls = [];
  const openmmHarmonicWorkerUrls = [];
  const openmmHarmonicAngleWorkerUrls = [];
  let signedTorsionWorkerUrlOverflow = 0;
  page.on('worker', worker => {
    const url = worker.url();
    if (url.includes('openmm-harmonic-bond-worker.mjs') && openmmHarmonicWorkerUrls.length < 32) openmmHarmonicWorkerUrls.push(url);
    if (url.includes('openmm-harmonic-angle-worker.mjs') && openmmHarmonicAngleWorkerUrls.length < 32) openmmHarmonicAngleWorkerUrls.push(url);
    if (url.includes('first-party-signed-torsion-geometry-worker.mjs')) {
      if (signedTorsionWorkerUrls.length < 128) signedTorsionWorkerUrls.push(url);
      else signedTorsionWorkerUrlOverflow++;
    }
  });
  await page.addInitScript(() => {
    const key = 'crystal-solver-check-csp-v1';
    let report = { count: 0, events: [] };
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (saved && Number.isSafeInteger(saved.count) && Array.isArray(saved.events)) report = saved;
    } catch {}
    window.__solverCheckCspViolations = report.events;
    document.addEventListener('securitypolicyviolation', event => {
      report.count++;
      if (report.events.length < 64) {
        const blocked = String(event.blockedURI || '');
        const blockedCategory = blocked === 'inline' ? 'inline' : blocked === 'eval' ? 'eval'
          : blocked.startsWith('data:') ? 'data' : blocked.startsWith('blob:') ? 'blob'
            : blocked.startsWith(location.origin) ? 'same-origin' : blocked ? 'other' : 'none';
        report.events.push({ path: location.pathname.slice(0, 200), solverId: new URL(location.href).searchParams.get('solver')?.slice(0, 80) || null,
          directive: String(event.violatedDirective || '').slice(0, 80), blockedCategory });
      }
      window.__solverCheckCspViolations = report.events;
      try { sessionStorage.setItem(key, JSON.stringify(report)); } catch {}
    }, { passive: true });
  });
  const pageErrors = browserSignals.pageErrors, consoleErrors = browserSignals.consoleErrors, externalRequests = browserSignals.externalRequests;
  page.on('pageerror', error => pageErrors.push(String(error.message).slice(0, 300)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300)); });
  const expectedOrigin = new URL(normalizedBase).origin;
  page.on('request', request => { try { const url = new URL(request.url()); if (['http:', 'https:'].includes(url.protocol) && url.origin !== expectedOrigin) externalRequests.push(request.url().slice(0, 300)); } catch { externalRequests.push('invalid-url'); } });
  page.on('response', response => {
    try {
      const url = new URL(response.url());
      if (url.origin === expectedOrigin && response.status() >= 400) {
        browserSignals.sameOriginHttpFailureCount++;
        if (browserSignals.sameOriginHttpFailures.length < 8) browserSignals.sameOriginHttpFailures.push({ path: url.pathname.slice(0, 240), status: response.status() });
      }
    } catch {}
  });
  page.on('requestfailed', request => {
    try {
      const url = new URL(request.url());
      if (url.origin === expectedOrigin) {
        browserSignals.sameOriginRequestFailureCount++;
        const failure = request.failure()?.errorText || '';
        const code = failure.match(/ERR_[A-Z0-9_]+/u)?.[0] || 'request-failed';
        if (browserSignals.sameOriginRequestFailures.length < 8) browserSignals.sameOriginRequestFailures.push({ path: url.pathname.slice(0, 240), failureCode: code });
      }
    } catch {}
  });
  const directoryUrl = new URL('dataviewer/solvers/', normalizedBase).href;
  await page.goto(directoryUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const projectLicense = await page.evaluate(async url => {
    const response = await fetch(url, { credentials: 'same-origin', redirect: 'error' });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return { status: response.status, bytes: bytes.length, sha256: [...digest].map(value => value.toString(16).padStart(2, '0')).join('') };
  }, projectLicenseUrl);
  assert.equal(projectLicense.status, 200, 'the first-party Hückel license link must resolve in the packaged and published site');
  assert.equal(projectLicense.bytes, projectLicenseBytes.length);
  assert.equal(projectLicense.sha256, expectedProjectLicenseSha256, 'published first-party license bytes must match the checked-in project LICENSE');
  check('first-party-huckel-license-resolves-to-exact-project-license-bytes', {
    publishedPath: 'LICENSE', bytes: projectLicense.bytes, sha256: projectLicense.sha256,
  });
  await page.waitForFunction(() => document.querySelectorAll('#research-catalogue-list .research-candidate').length === 29, null, { timeout: 30000 });
  assert.equal(await page.locator('#directory .solver-card').count(), 24, 'only the twenty-four integrated browser routes should appear in the directory');
  assert.match(await page.locator('#research-catalogue-title').textContent(), /29 candidates · 24 runnable here/u);
  assert.equal(await page.locator('#research-catalogue-list .research-state.implemented').count(), 24);
  assert.equal(await page.locator('#research-catalogue-list .research-state.research-only').count(), 0);
  assert.equal(await page.locator('#research-catalogue-list .research-state.skipped').count(), 5);
  await page.waitForFunction(() => document.querySelectorAll('#archived-research-candidate-list .research-candidate').length === 7);
  const archivedText = await page.locator('#archived-research-candidate-list').textContent();
  assert.match(archivedText, /AlphaFold Server[\s\S]*no verified automation or authorized integration path/u);
  assert.match(archivedText, /TeraChem Cloud via TWS[\s\S]*catalogue reprioritization/u);
  assert.match(archivedText, /PySCF via ChemCompute[\s\S]*catalogue reprioritization[\s\S]*service was not accessed/u);
  assert.match(archivedText, /GAMESS via ChemCompute[\s\S]*No supported automation API or project authorization/u);
  assert.match(archivedText, /Psi4 via ChemCompute[\s\S]*No supported automation API or project authorization/u);
  assert.equal(await page.locator('#archived-research-candidate-list a[href^="https://"]').count(), 7);
  assert.equal(await page.locator('#archived-research-candidate-list .research-state.archived').count(), 7);
  assert.equal(await page.locator('#archived-research-candidate-list .research-state.implemented').count(), 0, 'archived history must never be presented as a current implemented route');
  assert.match(archivedText, /AlphaFold2 WebGPU\/WASM.*[\s\S]*optional remote MSA transfer[\s\S]*no app, service, model, or source was accessed/u);
  assert.match(archivedText, /MACE via SimpleAtom.*scoped reprioritization.*not a MACE feasibility finding.*no external service was accessed/u);
  check('published-research-directory-separates-twenty-four-integrated-routes-from-five-current-deferred-candidates', {
    candidateCount: 29, implementedCount: 24, researchOnlyCount: 0, skippedCount: 5,
    archivedCandidateCount: 7, archivedCandidateIds: ['alphafold3-server', 'terachem-cloud-tws', 'chemcompute-gamess', 'chemcompute-psi4', 'chemcompute-pyscf', 'alphafold2-gnps-browser', 'mace-simpleatom'],
  });

  const pageUrl = new URL('dataviewer/solvers/?solver=openchemlib-mmff94', normalizedBase).href;
  await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === 'openchemlib-mmff94'));
  assert.equal(await page.locator('#solver-state').textContent(), 'EVIDENCE-BACKED ADAPTER');
  assert.equal(await page.locator('#gnm-correlation-control').isHidden(), true, 'GNM-only selector must stay hidden on other solver routes');
  check('solver-directory-and-human-input-ready');

  // Known reference: gas-phase H2O equilibrium is about 0.957 Å / 104.5°.
  // The coordinate envelope is independent of the package's energy output.
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const water = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  const waterMetrics = Object.fromEntries(water.metrics.map(metric => [metric.label, metric]));
  const initialEnergy = finite(waterMetrics['Initial MMFF94 total energy']?.value, 'initial water energy');
  const finalEnergy = finite(waterMetrics['Minimized MMFF94 total energy']?.value, 'minimized water energy');
  assert.equal(waterMetrics['Initial MMFF94 total energy']?.units, 'kcal/mol');
  assert.equal(waterMetrics['Minimized MMFF94 total energy']?.units, 'kcal/mol');
  assert.equal(waterMetrics['Minimizer return code']?.value, 0);
  assert.equal(waterMetrics['Explicit atom count']?.value, 3);
  assert.ok(finalEnergy <= initialEnergy + 1e-8, 'MMFF94 optimization must not raise the starting force-field energy');
  const xyz = parseXyz(water.structure?.data);
  const referenceGeometry = waterGeometry(xyz);
  evidence.knownCase = { input: { smiles: 'O', maxIterations: 1000 }, initialMMFF94KcalMol: initialEnergy,
    minimizedMMFF94KcalMol: finalEnergy, energyDidNotIncrease: true, atomCount: xyz.count, geometry: referenceGeometry,
    referenceSource: { title: 'On equilibrium structures of the water molecule', doi: '10.1063/1.1924506',
      url: 'https://doi.org/10.1063/1.1924506', published: 2005 } };
  capture('openchemlib-water-mmff94.png', await page.locator('#viewer-host canvas').first().screenshot());
  check('water-mmff94-numeric-and-independent-geometry-reference', evidence.knownCase);

  // Changed human input followed by the equivalent safe JSON script API.
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'CCO', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const humanChanged = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  assert.equal(humanChanged.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 9);
  const scripted = await page.evaluate(async () => await window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCO', maxIterations: 1000, forceFieldTable: 'MMFF94' }));
  assert.equal(scripted.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 9);
  assert.equal(humanChanged.provenance?.forceFieldTable, 'MMFF94', 'omitted table defaults to MMFF94');
  assert.equal(scripted.provenance?.forceFieldTable, 'MMFF94', 'explicit default selects MMFF94');
  assert.equal(scripted.structure?.format, 'xyz');
  const metricValue = (result, label) => finite(result.metrics.find(metric => metric.label === label)?.value, label);
  const humanInitial = metricValue(humanChanged, 'Initial MMFF94 total energy');
  const humanFinal = metricValue(humanChanged, 'Minimized MMFF94 total energy');
  const scriptInitial = metricValue(scripted, 'Initial MMFF94 total energy');
  const scriptFinal = metricValue(scripted, 'Minimized MMFF94 total energy');
  assert.ok(Math.abs(humanInitial - scriptInitial) <= 1e-10, 'human and JSON paths must reproduce the initial energy for fixed-seed ethanol');
  assert.ok(Math.abs(humanFinal - scriptFinal) <= 1e-10, 'human and JSON paths must reproduce the minimized energy for fixed-seed ethanol');
  const humanXyz = parseXyz(humanChanged.structure.data), scriptXyz = parseXyz(scripted.structure.data);
  assert.equal(humanXyz.count, scriptXyz.count);
  let maxCoordinateDeltaAngstrom = 0;
  for (let atom = 0; atom < humanXyz.count; atom++) {
    assert.equal(humanXyz.atoms[atom].element, scriptXyz.atoms[atom].element);
    maxCoordinateDeltaAngstrom = Math.max(maxCoordinateDeltaAngstrom, distance(humanXyz.atoms[atom].position, scriptXyz.atoms[atom].position));
  }
  assert.ok(maxCoordinateDeltaAngstrom <= 1e-8, `fixed-seed ethanol geometry differs by ${maxCoordinateDeltaAngstrom} Å`);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(scripted, null, 2));
  check('changed-human-input-and-json-script-energy-coordinate-parity', { changedAtomCount: 9,
    initialEnergyAbsDeltaKcalMol: Math.abs(humanInitial - scriptInitial), minimizedEnergyAbsDeltaKcalMol: Math.abs(humanFinal - scriptFinal),
    maxCoordinateDeltaAngstrom, coordinateUnits: 'angstrom', sameApiResultDisplayed: true });



  const assertHumanFailureClearedPriorResult = async (label) => {
    const raw = (await page.locator('#raw-output').textContent()).trim();
    const exportDisabled = await page.locator('#export-button').isDisabled();
    const metrics = await page.locator('#metric-body').textContent();
    const viewerStatus = (await page.locator('#viewer-status').textContent()).trim();
    const geometryNote = (await page.locator('#geometry-note').textContent()).trim();
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(raw, '{}', label + ': raw result must be empty');
    assert.equal(exportDisabled, true, label + ': JSON export must be disabled');
    assert.match(metrics, /No numeric results yet/u, label + ': metrics must be cleared');
    assert.equal(viewerStatus, 'NO MODEL', label + ': geometry must be cleared');
    assert.match(geometryNote, /A structure appears only when the selected adapter returns geometry/u, label + ': geometry note must reset');
    assert.equal(scriptState.hasResult, false, label + ': script state must have no result');
    assert.equal(scriptState.result, null, label + ': script result must be null');
    assert.equal((await page.locator('#run-status').getAttribute('data-kind')), 'error');
    return { raw, exportDisabled, metricsCleared: /No numeric results yet/u.test(metrics), viewerStatus,
      scriptHasResult: scriptState.hasResult, scriptResult: scriptState.result };
  };
  await page.locator('#input-json').fill('{invalid json');
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /Input is not valid JSON/u);
  const malformedAfterSuccess = await assertHumanFailureClearedPriorResult('malformed JSON after successful ethanol result without Clear');
  check('successful-human-result-followed-by-malformed-json-clears-output-export-and-geometry-without-clear', malformedAfterSuccess);

  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const resultBeforeContractError = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  assert.equal(resultBeforeContractError.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 3);
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 1000, forceFieldTable: 'MMFF94s++' }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /forceFieldTable must be/u);
  const invalidTableAfterSuccess = await assertHumanFailureClearedPriorResult('invalid force-field table after successful water result without Clear');
  await page.evaluate(async () => {
    const url = new URL('adapters/openchemlib-worker.mjs', window.location.href);
    const worker = new Worker(url, { type: 'module' });
    try {
      const reply = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('invalid-table worker probe timed out')), 5000);
        worker.addEventListener('message', event => { clearTimeout(timer); resolve(event.data); }, { once: true });
        worker.postMessage({ smiles: 'O', maxIterations: 1000, forceFieldTable: 'MMFF94s++' });
      });
      if (reply?.ok !== false || !String(reply.error).includes('forceFieldTable must be')) throw new Error('worker did not reject an invalid force-field table');
      return true;
    } finally { worker.terminate(); }
  });
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 1000 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  await page.locator('#input-json').fill(JSON.stringify({ smiles: 'O', maxIterations: 5001 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /maxIterations must be an integer/u);
  const contractErrorAfterSuccess = await assertHumanFailureClearedPriorResult('adapter input-contract rejection after successful water result without Clear');
  check('successful-human-result-followed-by-adapter-contract-rejection-clears-output-export-and-geometry-without-clear', {
    precedingAtomCount: 3, invalidTableAfterSuccess, directWorkerInvalidTableRejectedBeforeInitialization: true, ...contractErrorAfterSuccess,
  });

  const pendingClear = await page.evaluate(async () => {
    const promise = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    document.querySelector('#clear-button').click();
    const [settled] = await Promise.allSettled([promise]);
    return { state: settled.status, name: settled.reason?.name, hasResult: window.CrystalSolvers.getState().hasResult,
      raw: document.querySelector('#raw-output').textContent.trim(), exportDisabled: document.querySelector('#export-button').disabled };
  });
  assert.equal(pendingClear.state, 'rejected'); assert.equal(pendingClear.name, 'AbortError');
  assert.equal(pendingClear.hasResult, false); assert.equal(pendingClear.raw, '{}'); assert.equal(pendingClear.exportDisabled, true);
  check('clear-aborts-pending-worker-without-late-output');

  const overlapping = await page.evaluate(async () => {
    const first = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    const latest = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'O', maxIterations: 1000 });
    const results = await Promise.allSettled([first, latest]);
    return { first: { state: results[0].status, name: results[0].reason?.name }, latest: results[1],
      shown: window.CrystalSolvers.getState().result };
  });
  assert.equal(overlapping.first.state, 'rejected'); assert.equal(overlapping.first.name, 'AbortError');
  assert.equal(overlapping.latest.status, 'fulfilled');
  assert.equal(overlapping.latest.value.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 3);
  assert.equal(overlapping.shown.metrics.find(metric => metric.label === 'Explicit atom count')?.value, 3);
  check('overlapping-script-runs-abort-old-and-retain-newest-result');

  await page.locator('#input-json').fill('{invalid json');
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /Run failed:/u);
  check('invalid-human-json-error-is-visible');

  const cancelResult = await page.evaluate(async () => {
    const pending = window.CrystalSolvers.run('openchemlib-mmff94', { smiles: 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', maxIterations: 4000 });
    document.querySelector('#cancel-button').click();
    const settled = await Promise.allSettled([pending]);
    return { state: settled[0].status, name: settled[0].reason?.name, message: settled[0].reason?.message };
  });
  assert.equal(cancelResult.state, 'rejected'); assert.equal(cancelResult.name, 'AbortError');
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === true);
  check('worker-cancellation-settles-as-abort-error', { cancellationResult: cancelResult.state, rejectionName: cancelResult.name });

  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const state = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(state.hasResult, false);
  check('clear-removes-numeric-export-and-geometry-state');

  assert.deepEqual(pageErrors, []); assert.deepEqual(consoleErrors, [], 'browser console must not report application or asset failures');
  assert.deepEqual(externalRequests, [], 'solver browser pages must not send molecular input or calculation requests off-origin');
  check('no-page-or-console-errors');
  check('no-external-browser-requests', { requestCount: externalRequests.length });

  const qftVarietyFixtureBytes = readFileSync(new URL('../tests/fixtures/qft-rhf-sto3g-curated-inputs.json', import.meta.url));
  const qftVarietyFixtureSha256 = sha256(qftVarietyFixtureBytes);
  assert.equal(qftVarietyFixtureSha256, 'cf35eca385e2f9e19078b73a40b327713cf885e0cff37d24d9ed654560fd140e', 'frozen QFT curated-input fixture changed');
  const qftVarietyFixture = JSON.parse(qftVarietyFixtureBytes.toString('utf8'));
  assert.equal(qftVarietyFixture.schema, 'crystaldeveloper.qft-rhf-sto3g-curated-inputs.v1');
  assert.deepEqual(qftVarietyFixture.cases.map(item => item.id), [
    'qft-water-bent-single-point', 'qft-methane-tetrahedral-single-point', 'qft-ammonia-pyramidal-single-point',
  ]);
  // RHF/STO-3G H2 single-point case. The linear molecule lies on X so the
  // two atoms remain separated in the saved 3D view screenshot.
  const qftUrl = new URL('dataviewer/solvers/?solver=qft-rhf-sto3g', normalizedBase).href;
  await page.goto(qftUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === 'qft-rhf-sto3g'));
  assert.equal(await page.locator('#solver-state').textContent(), 'EVIDENCE-BACKED ADAPTER');
  const h2Input = { xyzText: '2\nH2 at 0.735 angstrom along X\nH 0.000000 0.000000 0.000000\nH 0.735000 0.000000 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' };
  await page.locator('#input-json').fill(JSON.stringify(h2Input));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  const h2Human = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  const metric = (result, label) => result.metrics.find(item => item.label === label);
  const total = finite(metric(h2Human, 'RHF total energy (electronic + nuclear)')?.value, 'H2 RHF total energy');
  const electronic = finite(metric(h2Human, 'Electronic energy')?.value, 'H2 electronic energy');
  const nuclear = finite(metric(h2Human, 'Nuclear repulsion energy')?.value, 'H2 nuclear repulsion');
  assert.equal(metric(h2Human, 'RHF total energy (electronic + nuclear)')?.units, 'Eh');
  assert.equal(metric(h2Human, 'RHF convergence')?.value, 1);
  assert.ok(metric(h2Human, 'SCF iterations')?.value > 0);
  assert.ok(Math.abs(total - (electronic + nuclear)) <= 1e-8, 'reported RHF energy decomposition must close within 1e-8 Eh');
  const reference = -1.116998996754004;
  assert.ok(Math.abs(total - reference) <= 2e-5, `RHF/STO-3G H2 energy ${total} Eh is outside the independently documented reference envelope`);
  const h2Xyz = parseXyz(h2Human.structure?.data);
  assert.equal(h2Xyz.count, 2); assert.deepEqual(h2Xyz.atoms.map(atom => atom.element), ['H', 'H']);
  assert.ok(Math.abs(h2Xyz.atoms[0].position[0] - h2Xyz.atoms[1].position[0]) >= 0.7, 'linear H2 atoms must be separated along X in returned geometry');
  assert.ok(Math.abs(h2Xyz.atoms[0].position[1] - h2Xyz.atoms[1].position[1]) < 1e-8);
  assert.ok(Math.abs(h2Xyz.atoms[0].position[2] - h2Xyz.atoms[1].position[2]) < 1e-8);
  assert.match(h2Human.structure.label, /not optimized/u);
  const qftImage = capture('qft-rhf-sto3g-h2.png', await page.locator('#viewer-host canvas').first().screenshot());
  evidence.qftReference = { totalEnergyHartree: total, electronicEnergyHartree: electronic, nuclearRepulsionHartree: nuclear,
    decompositionResidualHartree: total - (electronic + nuclear), converged: true, iterations: metric(h2Human, 'SCF iterations').value,
    reference: { totalEnergyHartree: reference, toleranceHartree: 2e-5, source: 'Qiskit Nature electronic-structure tutorial (PySCF RHF/STO-3G H2)' },
    geometry: { atoms: h2Xyz.count, separationAngstrom: distance(h2Xyz.atoms[0].position, h2Xyz.atoms[1].position), orientation: 'X', image: qftImage.name, imageSha256: qftImage.sha256 } };
  check('qft-h2-rhf-sto3g-matches-independent-energy-reference-and-separated-xyz', evidence.qftReference);

  const h2Script = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), h2Input);
  assert.equal(metric(h2Script, 'RHF total energy (electronic + nuclear)')?.value, total);
  assert.equal(h2Script.structure?.data, h2Human.structure.data);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(h2Script, null, 2));
  check('qft-human-and-script-input-produce-identical-h2-result');

  const changedInput = { ...h2Input, xyzText: h2Input.xyzText.replace('0.735000', '0.800000') };
  const changed = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), changedInput);
  const changedEnergy = finite(metric(changed, 'RHF total energy (electronic + nuclear)')?.value, 'changed H2 energy');
  assert.notEqual(changedEnergy, total, 'changing H2 bond length must change the single-point RHF energy');
  assert.equal(metric(changed, 'RHF convergence')?.value, 1);
  check('qft-changed-geometry-produces-a-different-converged-energy', { originalTotalEnergyHartree: total, changedTotalEnergyHartree: changedEnergy });

  const waterInput = { xyzText: '3\nH2O supplied geometry\nO 0.000000 0.000000 0.000000\nH 0.957200 0.000000 0.000000\nH -0.239987 0.926627 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' };
  const qftWater = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), waterInput);
  const qftWaterTotal = finite(metric(qftWater, 'RHF total energy (electronic + nuclear)')?.value, 'water RHF total energy');
  assert.equal(metric(qftWater, 'RHF convergence')?.value, 1);
  assert.ok(Number.isSafeInteger(metric(qftWater, 'SCF iterations')?.value) && metric(qftWater, 'SCF iterations').value > 0);
  assert.ok(Math.abs(qftWaterTotal - (finite(metric(qftWater, 'Electronic energy')?.value, 'water electronic energy') + finite(metric(qftWater, 'Nuclear repulsion energy')?.value, 'water nuclear energy'))) <= 1e-8);
  check('qft-water-finite-converged-behavior-only', { atomCount: parseXyz(qftWater.structure.data).count, totalEnergyHartree: qftWaterTotal, noIndependentEnergyClaim: true });

  await page.locator('#input-json').fill(JSON.stringify({ ...h2Input, charge: 1 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /neutral molecules only/u);
  check('qft-rejects-charge-outside-verified-scope');
  await page.locator('#input-json').fill(JSON.stringify(h2Input));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 120000 });
  assert.equal(await page.locator('#export-button').isDisabled(), false);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(download.suggestedFilename(), 'solver-result.json');
  check('qft-json-export-uses-common-solver-control');

  const qftPending = await page.evaluate(async () => {
    const xyz = ['8', 'cancel bounded RHF worker', ...Array.from({ length: 8 }, (_, i) => `H ${i * 0.75} 0 0`)].join('\n');
    const pending = window.CrystalSolvers.run('qft-rhf-sto3g', { xyzText: xyz, charge: 0, multiplicity: 1, basis: 'STO-3G' });
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  });
  assert.equal(qftPending.state, 'rejected'); assert.equal(qftPending.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('qft-worker-cancellation-and-clear');

  const metricSecondPass = (result, label) => finite(result.metrics.find(item => item.label === label)?.value, label);
  const openSolver = async id => {
    setDiagnosticPhase('solver-route', `${id}:navigate`);
    await page.goto(new URL(`dataviewer/solvers/?solver=${encodeURIComponent(id)}`, normalizedBase).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    setDiagnosticPhase('solver-route', `${id}:input-visible`);
    await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
    setDiagnosticPhase('solver-route', `${id}:registry-ready`);
    await page.waitForFunction(value => typeof window.CrystalSolvers?.run === 'function' && window.CrystalSolvers.list().some(item => item.id === value), id);
  };
  const runHuman = async value => {
    const solverId = await page.evaluate(() => new URL(location.href).searchParams.get('solver') || 'unknown');
    setDiagnosticPhase('solver-human-input', `${solverId}:fill`);
    await page.locator('#input-json').fill(JSON.stringify(value));
    return runLoadedHuman(solverId);
  };
  const runLoadedHuman = async (solverId = 'unknown', timeoutMs = 45000) => {
    setDiagnosticPhase('solver-human-input', `${solverId}:click-run`);
    await page.locator('#run-button').click();
    setDiagnosticPhase('solver-human-input', `${solverId}:terminal-status`);
    await page.waitForFunction(() => ['success', 'error'].includes(document.querySelector('#run-status')?.dataset.kind), null, { timeout: timeoutMs });
    const status = await page.locator('#run-status').evaluate(node => ({ kind: node.dataset.kind || 'unknown', text: (node.textContent || '').trim().slice(0, 320) }));
    if (status.kind !== 'success') {
      evidence.solverFailure = { solverId, statusKind: status.kind, statusText: status.text };
      save();
      throw new Error(`${solverId} run reached error status: ${status.text || 'no status text'}`);
    }
    setDiagnosticPhase('solver-human-input', `${solverId}:read-result`);
    return page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  };
  const loadCuratedExample = async (solverId, exampleId, expectedInput) => {
    const exposed = await page.evaluate(({ route, id }) => {
      const listed = window.CrystalSolvers.list().find(item => item.id === route)?.examples?.find(item => item.id === id);
      const direct = window.CrystalSolvers.getExample(route, id);
      return { listed, direct };
    }, { route: solverId, id: exampleId });
    assert.ok(exposed.listed && exposed.direct, `${solverId} must expose curated example ${exampleId} to scripts`);
    assert.deepEqual(exposed.listed.input, expectedInput, `${exampleId} script-list input must match the frozen case`);
    assert.deepEqual(exposed.direct.input, expectedInput, `${exampleId} getExample input must match the frozen case`);
    await page.locator('#curated-example').selectOption(exampleId);
    await page.locator('#sample-button').click();
    assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), expectedInput,
      `${exampleId} chooser input must match the script and frozen case`);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', `${exampleId} must clear old result JSON`);
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u, `${exampleId} must clear old metrics`);
    assert.match(await page.locator('#result-summary').textContent(), /Results will appear when a supported adapter runs/u,
      `${exampleId} must clear the old summary`);
    assert.equal(await page.locator('#export-button').isDisabled(), true, `${exampleId} must disable stale result export`);
    assert.equal(await page.evaluate(() => window.CrystalSolvers.getState().hasResult), false, `${exampleId} must clear script-visible result state`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${exampleId} must clear old geometry`);
    assert.match(await page.locator('#geometry-note').textContent(), /A structure appears only when the selected adapter returns geometry/u);
    return exposed.direct;
  };

  // Use the fully initialized navigation, human-run, and curated-example helpers for the existing QFT route.
  await openSolver('qft-rhf-sto3g');
  const qftVarietyTotals = new Map([['qft-water-bent-single-point', qftWaterTotal]]);
  for (const fixtureCase of qftVarietyFixture.cases) {
    setDiagnosticPhase('qft-curated-case', `${fixtureCase.id}:load-and-run`);
    await loadCuratedExample('qft-rhf-sto3g', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('qft-rhf-sto3g', 120000);
    const script = fixtureCase.id === 'qft-water-bent-single-point'
      ? qftWater
      : await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), fixtureCase.input);
    const totalValue = finite(metric(human, 'RHF total energy (electronic + nuclear)')?.value, `${fixtureCase.formula} RHF total energy`);
    const electronicValue = finite(metric(human, 'Electronic energy')?.value, `${fixtureCase.formula} electronic energy`);
    const nuclearValue = finite(metric(human, 'Nuclear repulsion energy')?.value, `${fixtureCase.formula} nuclear repulsion`);
    assert.equal(metric(human, 'RHF convergence')?.value, 1);
    assert.ok(Math.abs(totalValue - (electronicValue + nuclearValue)) <= 1e-8);
    assert.equal(metric(human, 'Electron count')?.value, fixtureCase.electronCount);
    const parsedGeometry = parseXyz(human.structure?.data);
    assert.equal(parsedGeometry.count, fixtureCase.atomCount);
    assert.deepEqual(parsedGeometry.atoms.map(atom => atom.element), fixtureCase.elements);
    assert.equal(human.structure?.data, fixtureCase.input.xyzText);
    assert.match(human.structure?.label || '', /not optimized/u);
    assert.deepEqual(human.metrics.map(item => ({ label: item.label, value: item.value, units: item.units })),
      script.metrics.map(item => ({ label: item.label, value: item.value, units: item.units })));
    assert.equal(human.structure?.data, script.structure?.data);
    qftVarietyTotals.set(fixtureCase.id, totalValue);
    check(`qft-curated-human-script-parity-${fixtureCase.id}`, {
      formula: fixtureCase.formula, atomCount: fixtureCase.atomCount, electronCount: fixtureCase.electronCount,
      finiteConverged: true, energyDecompositionResidualHartree: totalValue - (electronicValue + nuclearValue),
      suppliedGeometryPreserved: true, noIndependentAbsoluteEnergyOracle: true,
    });
  }
  for (const control of qftVarietyFixture.metamorphicControls) {
    setDiagnosticPhase('qft-metamorphic-case', `${control.id}:script-run`);
    const result = await page.evaluate(async input => await window.CrystalSolvers.run('qft-rhf-sto3g', input), control.input);
    const transformedEnergy = finite(metric(result, 'RHF total energy (electronic + nuclear)')?.value, `${control.formula} transformed RHF total energy`);
    const transformedElectronic = finite(metric(result, 'Electronic energy')?.value, `${control.formula} transformed electronic energy`);
    const transformedNuclear = finite(metric(result, 'Nuclear repulsion energy')?.value, `${control.formula} transformed nuclear repulsion`);
    const sourceEnergy = qftVarietyTotals.get(control.sourceCaseId);
    assert.ok(Number.isFinite(sourceEnergy));
    assert.equal(metric(result, 'RHF convergence')?.value, 1);
    assert.equal(metric(result, 'Electron count')?.value, control.electronCount);
    assert.ok(Math.abs(transformedEnergy - (transformedElectronic + transformedNuclear)) <= 1e-8);
    assert.ok(Math.abs(transformedEnergy - sourceEnergy) <= qftVarietyFixture.oracles.metamorphicTotalEnergyToleranceHartree,
      `${control.id} total energy must be invariant to rigid motion/equivalent row permutation within the frozen bound`);
    const transformedGeometry = parseXyz(result.structure?.data);
    assert.equal(transformedGeometry.count, control.atomCount);
    assert.deepEqual(transformedGeometry.atoms.map(atom => atom.element), control.elements);
    assert.match(result.structure?.label || '', /not optimized/u);
    assert.equal(result.structure?.data, control.input.xyzText);
    check(`qft-metamorphic-${control.id}`, {
      sourceCaseId: control.sourceCaseId, formula: control.formula, atomCount: control.atomCount,
      electronCount: control.electronCount, toleranceHartree: qftVarietyFixture.oracles.metamorphicTotalEnergyToleranceHartree,
      noIndependentAbsoluteEnergyOracle: true,
    });
  }

  await openSolver('openchemlib-mmff94');
  const openChemLibVarietyObservations = {};
  for (const fixtureCase of openChemLibVarietyFixture.cases) {
    setDiagnosticPhase('openchemlib-variety-case', `${fixtureCase.id}:load-curated-example`);
    await loadCuratedExample('openchemlib-mmff94', fixtureCase.id, fixtureCase.input);
    setDiagnosticPhase('openchemlib-variety-case', `${fixtureCase.id}:human-run`);
    const human = await runLoadedHuman('openchemlib-mmff94');
    const humanObserved = assertOpenChemLibVarietyResult(human, fixtureCase);
    setDiagnosticPhase('openchemlib-variety-case', `${fixtureCase.id}:script-run`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('openchemlib-mmff94', input), fixtureCase.input);
    const scriptObserved = assertOpenChemLibVarietyResult(scripted, fixtureCase);
    assert.equal(human.metrics.length, scripted.metrics.length);
    for (let index = 0; index < human.metrics.length; index++) {
      assert.equal(human.metrics[index].label, scripted.metrics[index].label);
      assert.equal(human.metrics[index].units, scripted.metrics[index].units);
      const label = human.metrics[index].label;
      if ([`Initial ${humanObserved.forceFieldTable} total energy`,`Minimized ${humanObserved.forceFieldTable} total energy`,'Energy change'].includes(label))
        assert.ok(Math.abs(human.metrics[index].value - scripted.metrics[index].value) <= 1e-10, fixtureCase.id + ': human/script energy parity');
      else assert.equal(human.metrics[index].value, scripted.metrics[index].value, fixtureCase.id + ': exact count/status parity');
    }
    const humanXyz = parseXyz(human.structure.data), scriptXyz = parseXyz(scripted.structure.data);
    assert.equal(humanXyz.count, scriptXyz.count);
    let maxCoordinateDeltaAngstrom = 0;
    for (let atom = 0; atom < humanXyz.count; atom++) {
      assert.equal(humanXyz.atoms[atom].element, scriptXyz.atoms[atom].element);
      maxCoordinateDeltaAngstrom = Math.max(maxCoordinateDeltaAngstrom, distance(humanXyz.atoms[atom].position, scriptXyz.atoms[atom].position));
    }
    assert.ok(maxCoordinateDeltaAngstrom <= openChemLibVarietyFixture.tolerances.humanScriptCoordinateParityMaximumAngstrom);
    assert.equal((await page.locator('#raw-output').textContent()), JSON.stringify(human, null, 2));
    assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
    assert.notEqual((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
    let screenshot = null;
    if (fixtureCase.id === 'ocl-benzene') {
      screenshot = capture('openchemlib-benzene-mmff94.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => { const frame=document.querySelector('.viewer-frame')?.getBoundingClientRect(); const canvas=document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame:{left:frame.left,top:frame.top,right:frame.right,bottom:frame.bottom}, canvas:{left:canvas.left,top:canvas.top,right:canvas.right,bottom:canvas.bottom} } : null; });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1, 'benzene scene remains contained');
    }
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportStream = await download.createReadStream(); assert.ok(exportStream);
    const chunks = []; let exportBytes = 0; for await (const chunk of exportStream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(chunk); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human, fixtureCase.id + ': bounded JSON export matches displayed result');
    const observation = { input: fixtureCase.input, human: humanObserved, script: scriptObserved, maxCoordinateDeltaAngstrom,
      exportMatchesHuman: true, exportBytes, ...(screenshot ? { screenshot: screenshot.name, viewerContained: true } : {}) };
    openChemLibVarietyObservations[fixtureCase.id] = observation;
    check(`openchemlib-${fixtureCase.id}-human-script-export-and-bounded-xyz`, { case: observation,
      fixtureSha256: fixtureCase.id === 'ocl-methane' ? openChemLibVarietyFixtureSha256 : undefined, noFrozenTargetEnergy: true });
  }

  const nmajsVarietyFixtureBytes = readFileSync(new URL('../tests/fixtures/nmajs-gnm-analytical-variety-reference.json', import.meta.url));
  const nmajsVarietyFixtureSha256 = 'ddee582669c66b9844522ef18266028aede7e08cc1595c475b160c707c7e9a17';
  assert.equal(createHash('sha256').update(nmajsVarietyFixtureBytes).digest('hex'), nmajsVarietyFixtureSha256);
  const nmajsVarietyFixture = JSON.parse(nmajsVarietyFixtureBytes.toString('utf8'));
  const pathInput = { name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]], cutoffAngstrom: 4.1, modeCount: 2 };
  setDiagnosticPhase('nmajs-first-case', 'open-solver');
  await openSolver('nmajs-gnm');
  setDiagnosticPhase('nmajs-first-case', 'human-path-run');
  const pathHuman = await runHuman(pathInput);
  assert.equal(pathHuman.network?.edges.length, 2);
  assert.match(pathHuman.network?.edgeMeaning || '', /not a chemical bond/u);
  const pathEigenvalues = [metricSecondPass(pathHuman, 'GNM nonzero eigenvalue 1'), metricSecondPass(pathHuman, 'GNM nonzero eigenvalue 2')];
  assert.ok(Math.abs(pathEigenvalues[0] - 1) < 2e-4 && Math.abs(pathEigenvalues[1] - 3) < 2e-4,
    `GNM path spectrum ${pathEigenvalues} differs from the independent graph Laplacian`);
  const pathFluctuations = [1, 2, 3].map(index => metricSecondPass(pathHuman, `GNM relative fluctuation node ${index}`));
  for (const [actual, expected] of pathFluctuations.map((value, index) => [value, [5 / 9, 2 / 9, 5 / 9][index]])) assert.ok(Math.abs(actual - expected) < 2e-4);
  const nmaImage = capture('nmajs-gnm-path.png', await page.locator('#viewer-host canvas').first().screenshot());
  setDiagnosticPhase('nmajs-first-case', 'script-path-result');
  const pathScript = await page.evaluate(async input => await window.CrystalSolvers.run('nmajs-gnm', input), pathInput);
  assert.deepEqual(pathScript.metrics, pathHuman.metrics);
  assert.deepEqual(pathScript.network.edges, [[0, 1], [1, 2]]);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(pathScript, null, 2));
  const triangleInput = { name: 'three-node-triangle', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [1.9, 3.2908965343808667, 0]], cutoffAngstrom: 4.1, modeCount: 2 };
  setDiagnosticPhase('nmajs-fixture-checks', 'script-triangle-result');
  const triangle = await page.evaluate(async input => await window.CrystalSolvers.run('nmajs-gnm', input), triangleInput);
  const triangleEigenvalues = [metricSecondPass(triangle, 'GNM nonzero eigenvalue 1'), metricSecondPass(triangle, 'GNM nonzero eigenvalue 2')];
  assert.ok(triangleEigenvalues.every(value => Math.abs(value - 3) < 2e-4));
  assert.equal(triangle.network.edges.length, 3);
  check('nmajs-path-and-triangle-match-independent-graph-spectrum-fluctuation-and-contact-references', {
    pathEigenvalues, pathFluctuations, triangleEigenvalues, triangleContacts: triangle.network.edges.length, image: nmaImage.name, imageSha256: nmaImage.sha256, analyticalVarietyFixtureSha256: nmajsVarietyFixtureSha256,
  });
  for (const fixtureCase of nmajsVarietyFixture.cases) {
    setDiagnosticPhase('nmajs-analytical-variety', `${fixtureCase.id}:human-run`);
    await loadCuratedExample('nmajs-gnm', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('nmajs-gnm');
    const eigenvalues = fixtureCase.positiveEigenvalues.map((_, index) => metricSecondPass(human, `GNM nonzero eigenvalue ${index + 1}`));
    const fluctuations = fixtureCase.relativeFluctuations.map((_, index) => metricSecondPass(human, `GNM relative fluctuation node ${index + 1}`));
    assert.deepEqual(human.network.edges, fixtureCase.edges);
    assert.deepEqual(human.network.nodeCoordinatesAngstrom, fixtureCase.input.coordinatesAngstrom);
    assert.deepEqual(human.network.nodeLabels, fixtureCase.input.coordinatesAngstrom.map((_, index) => String(index + 1)));
    assert.ok(human.metrics.filter(item => item.label.startsWith('GNM nonzero eigenvalue ')).every(item => item.units === 'dimensionless Kirchhoff graph value'));
    assert.ok(human.metrics.filter(item => item.label.startsWith('GNM relative fluctuation node ')).every(item => item.units === 'relative, uncalibrated'));
    assert.ok(eigenvalues.every((value,index) => Math.abs(value-fixtureCase.positiveEigenvalues[index]) < nmajsVarietyFixture.tolerances.eigenvalueAbsolute));
    assert.ok(fluctuations.every((value,index) => Math.abs(value-fixtureCase.relativeFluctuations[index]) < nmajsVarietyFixture.tolerances.relativeFluctuationAbsolute));
    const script = await page.evaluate(async input => window.CrystalSolvers.run('nmajs-gnm', input), fixtureCase.input);
    assert.deepEqual(script.metrics, human.metrics); assert.deepEqual(script.network, human.network);
    assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(script, null, 2));
    let screenshot = null;
    if (fixtureCase.id === 'nmajs-gnm-three-leaf-star') screenshot = capture('nmajs-gnm-star.png', await page.locator('#viewer-host canvas').first().screenshot());
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json'); const stream = await download.createReadStream(); assert.ok(stream);
    const chunks=[]; let byteCount=0; for await (const chunk of stream) { byteCount+=chunk.length; assert.ok(byteCount<=MAX_JSON); chunks.push(chunk); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human);
    check(`nmajs-${fixtureCase.id}-human-script-export-contact-spectrum-and-fluctuation-reference`, { input:fixtureCase.input, edges:human.network.edges, eigenvalues, fluctuations, expectedPositiveEigenvaluesExact:fixtureCase.positiveEigenvaluesExact, expectedRelativeFluctuationsExact:fixtureCase.relativeFluctuationsExact, fixtureSha256:nmajsVarietyFixtureSha256, scriptMatchesHuman:true, exportMatchesHuman:true, exportBytes:byteCount, ...(screenshot?{screenshot:screenshot.name}:{}), abstractGraphReferenceOnly:true, noEigenvectorBasisOrSignOracle:true });
  }

  const disconnected = await page.evaluate(async input => {
    try { await window.CrystalSolvers.run('nmajs-gnm', input); return { rejected: false }; }
    catch (error) { return { rejected: true, message: String(error.message).slice(0, 200) }; }
  }, { ...pathInput, cutoffAngstrom: 2 });
  assert.equal(disconnected.rejected, true); assert.match(disconnected.message, /connected/u);
  check('nmajs-rejects-disconnected-contact-graph');
  const pendingNma = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('nmajs-gnm', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, { name: 'bounded-64-node-network', coordinatesAngstrom: Array.from({ length: 64 }, (_, index) => [index * 3, 0, 0]), cutoffAngstrom: 3.1, modeCount: 4 });
  assert.equal(pendingNma.state, 'rejected'); assert.equal(pendingNma.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('nmajs-worker-cancellation-and-clear');

  const ljInput = { separationAngstrom: 4.5, sigmaNm: 0.3, epsilonKjMol: 1 };
  await openSolver('openmm-lj-pair');
  const ljHuman = await runHuman(ljInput);
  const ljEnergy = metricSecondPass(ljHuman, 'OpenMM potential energy');
  assert.equal(ljHuman.metrics.find(item => item.label === 'OpenMM potential energy')?.units, 'kJ/mol');
  assert.match(ljHuman.provenance.version, /^8\.2(?:\.0)?$/u);
  assert.match(ljHuman.provenance.openmmVersion, /^8\.2(?:\.0)?$/u);
  assert.equal(ljHuman.provenance.version, ljHuman.provenance.openmmVersion, 'result provenance must preserve the raw runtime version consistently');
  assert.ok(Math.abs(ljEnergy - (-0.3203365942785745)) < 1e-7, `OpenMM LJ energy ${ljEnergy} misses analytic reference`);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Force on left site, X') - 3.860096103487184) < 1e-6);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Force on right site, X') + 3.860096103487184) < 1e-6);
  assert.ok(Math.abs(metricSecondPass(ljHuman, 'Equal-and-opposite force residual')) < 1e-10);
  assert.match(ljHuman.network?.edgeMeaning || '', /not a chemical bond/u);
  const ljImage = capture('openmm-lj-pair.png', await page.locator('#viewer-host canvas').first().screenshot());
  const ljScript = await page.evaluate(async input => await window.CrystalSolvers.run('openmm-lj-pair', input), ljInput);
  assert.deepEqual(ljScript.metrics, ljHuman.metrics);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(ljScript, null, 2));
  const changedLJ = await page.evaluate(async input => await window.CrystalSolvers.run('openmm-lj-pair', input), { ...ljInput, separationAngstrom: 6 });
  assert.ok(Math.abs(metricSecondPass(changedLJ, 'OpenMM potential energy') - (-0.0615234375)) < 1e-9);
  assert.notEqual(metricSecondPass(changedLJ, 'OpenMM potential energy'), ljEnergy);
  check('openmm-lj-energy-force-units-script-parity-and-changed-separation', {
    openmmVersion: ljHuman.provenance.openmmVersion, energyKjMol: ljEnergy, rightForceKjMolNm: metricSecondPass(ljHuman, 'Force on right site, X'),
    changedSeparationEnergyKjMol: metricSecondPass(changedLJ, 'OpenMM potential energy'), image: ljImage.name, imageSha256: ljImage.sha256,
  });
  const openmmCuratedObservations = [];
  const expectedOpenmmMetricShape = [
    ['OpenMM potential energy', 'kJ/mol'], ['Analytic LJ energy reference', 'kJ/mol'], ['Energy residual', 'kJ/mol'],
    ['Force on left site, X', 'kJ/(mol nm)'], ['Force on right site, X', 'kJ/(mol nm)'],
    ['Analytic right-site X force', 'kJ/(mol nm)'], ['Equal-and-opposite force residual', 'kJ/(mol nm)'],
    ['Supplied site separation', 'angstrom'], ['Site count', 'generic LJ sites'],
  ];
  for (const fixtureCase of openmmLJFixture.cases) {
    await loadCuratedExample('openmm-lj-pair', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('openmm-lj-pair');
    assert.deepEqual(human.metrics.map(({ label, units }) => [label, units]), expectedOpenmmMetricShape,
      `${fixtureCase.id}: report the existing ordered nine metrics and X-force outputs`);
    const metric = label => metricSecondPass(human, label);
    const { prospectiveTolerances: tolerance } = openmmLJFixture;
    const expectedEnergy = rationalNumber(fixtureCase.expected.energyKjMol);
    const expectedLeft = rationalNumber(fixtureCase.expected.leftForceXKjMolNm);
    const expectedRight = rationalNumber(fixtureCase.expected.rightForceXKjMolNm);
    const within = (actual, expected, absolute, relative = 0) => assert.ok(
      Number.isFinite(actual) && Math.abs(actual - expected) <= absolute + relative * Math.abs(expected),
      `${fixtureCase.id}: ${actual} differs from frozen ${expected}`);
    for (const label of ['OpenMM potential energy', 'Analytic LJ energy reference']) {
      within(metric(label), expectedEnergy, tolerance.energyAbsoluteKjMol, tolerance.energyRelative);
    }
    within(metric('Energy residual'), fixtureCase.expected.energyResidual, tolerance.energyAbsoluteKjMol, tolerance.energyRelative);
    within(metric('Force on left site, X'), expectedLeft, tolerance.forceAbsoluteKjMolNm, tolerance.forceRelative);
    within(metric('Force on right site, X'), expectedRight, tolerance.forceAbsoluteKjMolNm, tolerance.forceRelative);
    within(metric('Analytic right-site X force'), expectedRight, tolerance.forceAbsoluteKjMolNm, tolerance.forceRelative);
    within(metric('Equal-and-opposite force residual'), fixtureCase.expected.equalAndOppositeForceResidual,
      tolerance.forceAbsoluteKjMolNm, tolerance.forceRelative);
    within(metric('Supplied site separation'), fixtureCase.input.separationAngstrom, tolerance.coordinateAbsoluteAngstrom);
    assert.equal(metric('Site count'), 2);
    assert.deepEqual(human.network.nodeLabels, fixtureCase.expected.labels);
    assert.deepEqual(human.network.edges, fixtureCase.expected.edges);
    assert.equal(human.network.nodeValues, null);
    assert.match(human.network.edgeMeaning, /nonbonded LJ pair interaction.*not a chemical bond/u);
    assert.equal(human.network.nodeCoordinatesAngstrom.length, 2, `${fixtureCase.id}: return both supplied site triples`);
    const expectedCoordinates = fixtureCase.expected.positionsAngstrom.map(point => point.map(rationalNumber));
    for (let site = 0; site < 2; site++) {
      assert.equal(human.network.nodeCoordinatesAngstrom[site].length, 3, `${fixtureCase.id}: each supplied site has three coordinates`);
      for (let axis = 0; axis < 3; axis++) within(human.network.nodeCoordinatesAngstrom[site][axis], expectedCoordinates[site][axis], tolerance.coordinateAbsoluteAngstrom);
    }
    let viewerContained = null;
    if (fixtureCase.id === openmmLJFixture.cases[0].id) {
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      viewerContained = Boolean(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1);
      assert.equal(viewerContained, true, 'default OpenMM canvas remains inside its visible viewer frame');
    }
    const script = await page.evaluate(async input => window.CrystalSolvers.run('openmm-lj-pair', input), fixtureCase.input);
    assert.deepEqual(script, human, `${fixtureCase.id}: script API and human result must match`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert.deepEqual(exported, human, `${fixtureCase.id}: exported JSON must match the human result`);
    openmmCuratedObservations.push({ id: fixtureCase.id, input: fixtureCase.input,
      energyKjMol: metric('OpenMM potential energy'), energyResidualKjMol: metric('Energy residual'),
      leftForceXKjMolNm: metric('Force on left site, X'), rightForceXKjMolNm: metric('Force on right site, X'),
      equalAndOppositeResidualKjMolNm: metric('Equal-and-opposite force residual'),
      positionsAngstrom: human.network.nodeCoordinatesAngstrom, labels: human.network.nodeLabels,
      edges: human.network.edges, humanMetrics: human.metrics,
      humanPositionsAngstrom: human.network.nodeCoordinatesAngstrom,
      scriptMetrics: script.metrics, scriptPositionsAngstrom: script.network.nodeCoordinatesAngstrom,
      provenance: human.provenance,
      viewerContained, exportFileName: download.suggestedFilename(), humanScriptParity: true, exportMatchesHuman: true });
  }
  assert.equal(openmmCuratedObservations.length, 4);
  assert.ok(openmmCuratedObservations.every(item => item.humanScriptParity && item.exportMatchesHuman));
  check('openmm-lj-four-curated-cases-match-frozen-reference-with-human-script-and-export', {
    fixtureSha256: openmmLJFixtureSha256, caseObservations: openmmCuratedObservations,
    defaultViewerContained: openmmCuratedObservations[0].viewerContained,
    forceOutputScope: 'left and right X components only; no Y/Z force components are exposed or claimed',
    geometryScope: 'two generic sites at the supplied coordinates; no optimization or chemical interpretation',
    defaultSceneImage: ljImage.name, defaultSceneImageSha256: ljImage.sha256,
  });
  const harmonicMetricShape = [
    ['OpenMM harmonic-bond potential energy', 'kJ/mol'],
    ['Force on left site, X', 'kJ/(mol nm)'], ['Force on left site, Y', 'kJ/(mol nm)'], ['Force on left site, Z', 'kJ/(mol nm)'],
    ['Force on right site, X', 'kJ/(mol nm)'], ['Force on right site, Y', 'kJ/(mol nm)'], ['Force on right site, Z', 'kJ/(mol nm)'],
  ];
  const harmonicObservations = [];
  const harmonicReferenceCounts = { human: 0, script: 0 };
  const withinHarmonic = (actual, expected, absolute, relative, label) => assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= absolute + relative * Math.abs(expected),
    `${label}: ${actual} differs from frozen ${expected}`);
  for (const fixtureCase of openmmHarmonicFixture.cases) {
    await loadCuratedExample('openmm-lj-pair', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('openmm-lj-pair');
    const script = await page.evaluate(async input => window.CrystalSolvers.run('openmm-lj-pair', input), fixtureCase.input);
    const tolerance = openmmHarmonicFixture.prospectiveTolerances;
    const expectedMetrics = [fixtureCase.expectedExact.energyKjMol, ...fixtureCase.expectedExact.forcesKjMolNm.flat()]
      .map(rationalNumber);
    const expectedCoordinates = fixtureCase.expectedExact.positionsAngstrom.map(point => point.map(rationalNumber));
    const verifyActor = (result, actor) => {
      assert.deepEqual(result.metrics.map(({ label, units }) => [label, units]), harmonicMetricShape,
        `${fixtureCase.id} ${actor}: native seven-metric order and units`);
      for (let index = 0; index < expectedMetrics.length; index += 1) {
        withinHarmonic(result.metrics[index].value, expectedMetrics[index], index === 0 ? tolerance.energyAbsoluteKjMol : tolerance.forceAbsoluteKjMolNm,
          index === 0 ? tolerance.energyRelative : tolerance.forceRelative, `${fixtureCase.id} ${actor} metric ${index + 1}`);
        harmonicReferenceCounts[actor] += 1;
      }
      assert.deepEqual(result.network.nodeLabels, ['site-1', 'site-2']);
      assert.deepEqual(result.network.edges, [[0, 1]]);
      assert.equal(result.network.nodeValues, null);
      assert.equal(result.network.edgeMeaning, 'One explicitly supplied generic harmonic interaction; not inferred chemistry or a chemical bond assignment.');
      assert.match(result.network.coordinatesMeaning, /Actual native position getter values/u);
      assert.equal(result.network.nodeCoordinatesAngstrom.length, 2);
      for (let site = 0; site < 2; site += 1) {
        assert.equal(result.network.nodeCoordinatesAngstrom[site].length, 3);
        for (let axis = 0; axis < 3; axis += 1) {
          withinHarmonic(result.network.nodeCoordinatesAngstrom[site][axis], expectedCoordinates[site][axis],
            tolerance.coordinateAbsoluteAngstrom, tolerance.coordinateRelative, `${fixtureCase.id} ${actor} site ${site + 1} axis ${axis + 1}`);
          harmonicReferenceCounts[actor] += 1;
        }
      }
      assert.equal(result.provenance.platform, 'Reference');
      assert.match(result.provenance.openmmVersion, /^8\.2(?:\.0)?$/u);
      assert.equal(result.provenance.sourceAssetCorrespondence, false);
      return {
        metrics: result.metrics.map(item => item.value), coordinatesAngstrom: result.network.nodeCoordinatesAngstrom,
        diagnosticsForceBalanceKjMolNm: [result.provenance.forceBalanceXKjMolNm, result.provenance.forceBalanceYKjMolNm, result.provenance.forceBalanceZKjMolNm],
      };
    };
    const humanValues = verifyActor(human, 'human');
    const scriptValues = verifyActor(script, 'script');
    assert.deepEqual(script, human, `${fixtureCase.id}: human and script native results match`);
    const resetCamera = page.locator('#reset-camera');
    assert.equal(await resetCamera.isDisabled(), false, `${fixtureCase.id}: geometry camera controls are active`);
    const sceneBytes = await page.locator('#viewer-host canvas').first().screenshot();
    assert.ok(Buffer.isBuffer(sceneBytes) && sceneBytes.length > 0 && sceneBytes.length <= MAX_PNG,
      `${fixtureCase.id}: in-memory scene screenshot stays inside the existing PNG byte limit`);
    assert.equal(sceneBytes.toString('ascii', 1, 4), 'PNG');
    const sceneInk = sceneInkMetrics(sceneBytes, { region: { left: 0.12, right: 0.88, top: 0.12, bottom: 0.88 } });
    assert.ok(sceneInk.sceneInkPixels > 5_000, `${fixtureCase.id}: two-site view has meaningful scene ink`);
    const sceneMeaning = await page.evaluate(() => ({
      overlayHidden: document.querySelector('#viewer-overlay')?.hidden,
      viewerStatus: document.querySelector('#viewer-status')?.textContent,
      geometryNote: document.querySelector('#geometry-note')?.textContent,
    }));
    assert.equal(sceneMeaning.overlayHidden, true, `${fixtureCase.id}: result overlay is dismissed`);
    assert.match(sceneMeaning.viewerStatus || '', /GRAPH · INTERACTIVE 3D/u);
    assert.match(sceneMeaning.geometryNote || '', /One explicitly supplied generic harmonic interaction; not inferred chemistry or a chemical bond assignment\./u);
    await resetCamera.click();
    const frame = await page.evaluate(() => {
      const bounds = element => { const rect = element?.getBoundingClientRect(); return rect && { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }; };
      return { frame: bounds(document.querySelector('.viewer-frame')), canvas: bounds(document.querySelector('#viewer-host canvas')) };
    });
    assert.ok(frame.frame && frame.canvas && frame.canvas.left >= frame.frame.left - 1 && frame.canvas.top >= frame.frame.top - 1
      && frame.canvas.right <= frame.frame.right + 1 && frame.canvas.bottom <= frame.frame.bottom + 1,
    `${fixtureCase.id}: generic two-site scene is visible inside the camera frame`);
    harmonicObservations.push({ id: fixtureCase.id, input: fixtureCase.input, human: humanValues, script: scriptValues,
      humanScriptParity: true, viewerContained: true, sceneInkPixels: sceneInk.sceneInkPixels });
  }
  assert.deepEqual(harmonicReferenceCounts, { human: 52, script: 52 });
  assert.equal(harmonicObservations.length, 4);
  assert.ok(openmmHarmonicWorkerUrls.length >= 1, 'harmonic mode must create its own disposable worker');
  const harmonicWorkerCreations = openmmHarmonicWorkerUrls.map(name => {
    const url = new URL(name);
    assert.equal(url.origin, expectedOrigin);
    assert.equal(url.searchParams.get('v'), EXPECTED_COMMIT);
    return { origin: url.origin, version: url.searchParams.get('v') };
  });
  check('openmm-harmonic-four-cases-match-native-references-human-script-and-3d', {
    fixtureSha256: openmmHarmonicFixtureSha256, observations: harmonicObservations,
    nativePrimaryReferenceComparisons: harmonicReferenceCounts,
    conditionalBothActorsBothPhases: 208,
    separatelyRecordedForceBalanceDiagnostics: harmonicObservations.map(item => ({ id: item.id, values: item.human.diagnosticsForceBalanceKjMolNm })),
    workerCreations: harmonicWorkerCreations,
    workerOriginSameOrigin: true, workerVersionQueryBoundToExpectedCommit: true,
    scope: 'Native energy, six native force components and six native returned coordinates per case; diagnostic force balance is separate. No geometry changes are required between stiffness-only cases.',
  });
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#raw-output').textContent(), '{}', 'clear after valid harmonic output removes raw result');
  assert.equal(await page.locator('#export-button').isDisabled(), true, 'clear after valid harmonic output disables export');
  assert.equal(await page.locator('#viewer-overlay').isVisible(), true, 'clear after valid harmonic output removes the scene');
  assert.equal(await page.locator('#viewer-status').textContent(), 'NO MODEL');
  const pendingHarmonic = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('openmm-lj-pair', input);
    document.querySelector('#cancel-button').click();
    const settled = await Promise.race([Promise.allSettled([pending]), new Promise(resolve => setTimeout(() => resolve('timeout'), 2000))]);
    return { settled: settled === 'timeout' ? 'timeout' : settled[0].status,
      errorName: settled === 'timeout' ? null : settled[0].reason?.name,
      raw: document.querySelector('#raw-output')?.textContent,
      exportDisabled: document.querySelector('#export-button')?.disabled,
      overlayHidden: document.querySelector('#viewer-overlay')?.hidden,
      viewerStatus: document.querySelector('#viewer-status')?.textContent };
  }, openmmHarmonicFixture.cases[0].input);
  assert.equal(pendingHarmonic.settled, 'rejected', 'immediate harmonic worker cancellation is bounded and rejects');
  assert.equal(pendingHarmonic.errorName, 'AbortError');
  assert.equal(pendingHarmonic.raw, '{}', 'cancelled harmonic request leaves no stale raw result');
  assert.equal(pendingHarmonic.exportDisabled, true, 'cancelled harmonic request leaves no export');
  assert.equal(pendingHarmonic.overlayHidden, false, 'cancelled harmonic request leaves no visible model');
  assert.equal(pendingHarmonic.viewerStatus, 'NO MODEL');
  await page.locator('#input-json').fill(JSON.stringify({ mode: 'harmonic-bond', separationAngstrom: 2, equilibriumDistanceNm: 0.2, forceConstantKjMolNm2: 100, extra: true }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /exactly/u);
  assert.equal(await page.locator('#raw-output').textContent(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(await page.locator('#viewer-overlay').isVisible(), true);
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#raw-output').textContent(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(await page.locator('#viewer-status').textContent(), 'NO MODEL');
  check('openmm-harmonic-valid-clear-immediate-cancel-invalid-clear');
  await page.locator('#input-json').fill(JSON.stringify({ ...ljInput, extra: true }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /exactly/u);
  check('openmm-rejects-extra-fields-with-visible-error');
  const pendingLJ = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('openmm-lj-pair', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]); return { state: settled.status, name: settled.reason?.name };
  }, ljInput);
  assert.equal(pendingLJ.state, 'rejected'); assert.equal(pendingLJ.name, 'AbortError');
  await page.locator('#clear-button').click(); check('openmm-worker-cancellation-and-clear');

  const angleMetricShape = openmmAngleFixture.cases[0].expectedMetrics.map(({ label, units }) => [label, units]);
  const anglePositionShape = openmmAngleFixture.cases[0].expectedPositionScalars.map(({ label, units }) => [label, units]);
  const angleObservations = [];
  const angleReferenceCounts = { humanEnergyAndForce: 0, humanNativePositionTransport: 0, scriptEnergyAndForce: 0, scriptNativePositionTransport: 0 };
  const angleDiagnosticCounts = { human: 0, script: 0 };
  const angleWithin = (actual, expected, absolute, label) => assert.ok(Number.isFinite(actual)
    && Math.abs(actual - expected) <= absolute, `${label}: ${actual} differs from frozen ${expected}`);
  const angleDiagnostics = result => {
    const force = result.metrics.slice(1).map(item => item.value);
    const positionsNm = result.network.nodeCoordinatesAngstrom.flat().map(value => value / 10);
    const forceBalanceKjMolNm = [0, 1, 2].map(axis => force[axis] + force[3 + axis] + force[6 + axis]);
    const cross = (left, right) => [left[1] * right[2] - left[2] * right[1],
      left[2] * right[0] - left[0] * right[2], left[0] * right[1] - left[1] * right[0]];
    const leftArm = positionsNm.slice(0, 3).map((value, axis) => value - positionsNm[3 + axis]);
    const rightArm = positionsNm.slice(6, 9).map((value, axis) => value - positionsNm[3 + axis]);
    const leftTorque = cross(leftArm, force.slice(0, 3));
    const rightTorque = cross(rightArm, force.slice(6, 9));
    const torqueAboutSite2KjMol = leftTorque.map((value, axis) => value + rightTorque[axis]);
    return { forceBalanceKjMolNm, torqueAboutSite2KjMol };
  };
  for (const fixtureCase of openmmAngleFixture.cases) {
    await loadCuratedExample('openmm-lj-pair', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('openmm-lj-pair');
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'openmm-lj-pair');
    assert.equal(humanState.hasResult, true);
    assert.deepEqual(humanState.result, human);
    assert.deepEqual(human.metrics.map(({ label, units }) => [label, units]), angleMetricShape);
    assert.deepEqual(fixtureCase.expectedPositionScalars.map(({ label, units }) => [label, units]), anglePositionShape);
    for (let index = 0; index < fixtureCase.expectedMetrics.length; index += 1) {
      angleWithin(human.metrics[index].value, fixtureCase.expectedMetrics[index].value,
        index === 0 ? openmmAngleFixture.tolerances.energyKjMol : openmmAngleFixture.tolerances.forceKjMolNm,
        `${fixtureCase.id} human metric ${index + 1}`);
      angleReferenceCounts.humanEnergyAndForce += 1;
    }
    const actualPositions = human.network.nodeCoordinatesAngstrom.flat();
    assert.deepEqual(human.network.nodeLabels, ['site-1', 'site-2', 'site-3']);
    assert.deepEqual(human.network.edges, [[0, 1], [1, 2]]);
    assert.equal(human.network.nodeValues, null);
    assert.equal(human.structure, null);
    assert.equal(human.network.label, 'OpenMM three-site explicit harmonic-angle interaction');
    assert.match(human.network.coordinatesMeaning, /Actual native position getter values matching the caller-defined Angstrom scaffold/u);
    assert.match(human.network.edgeMeaning, /Two arms of one explicitly supplied generic angle.*not inferred chemistry/u);
    assert.equal(actualPositions.length, 9);
    for (let index = 0; index < fixtureCase.expectedPositionScalars.length; index += 1) {
      angleWithin(actualPositions[index], fixtureCase.expectedPositionScalars[index].value,
        openmmAngleFixture.tolerances.positionsAngstrom, `${fixtureCase.id} human position ${index + 1}`);
      angleReferenceCounts.humanNativePositionTransport += 1;
    }
    assert.equal(human.provenance.platform, 'Reference');
    assert.match(human.provenance.openmmVersion, /^8\.2(?:\.0)?$/u);
    assert.equal(human.provenance.sourceAssetCorrespondence, false);
    assert.equal(human.provenance.inputMode, 'harmonic-angle');
    assert.equal(human.provenance.siteCount, 3);
    assert.equal(human.provenance.angleCount, 1);
    const humanDiagnostics = angleDiagnostics(human);
    assert.ok(humanDiagnostics.forceBalanceKjMolNm.every(value => Number.isFinite(value) && Math.abs(value) <= 1e-6));
    assert.ok(humanDiagnostics.torqueAboutSite2KjMol.every(value => Number.isFinite(value) && Math.abs(value) <= 1e-7));
    angleDiagnosticCounts.human += 6;
    assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
    assert.equal(await page.locator('#viewer-status').textContent(), 'GRAPH · INTERACTIVE 3D');
    assert.equal(await page.locator('#reset-camera').isDisabled(), false);
    const scene = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
      const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
      return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
        canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
    });
    assert.ok(scene && scene.canvas.left >= scene.frame.left - 1 && scene.canvas.top >= scene.frame.top - 1
      && scene.canvas.right <= scene.frame.right + 1 && scene.canvas.bottom <= scene.frame.bottom + 1,
    `${fixtureCase.id}: angle geometry remains contained in the viewer`);
    await page.locator('#reset-camera').click();
    await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let exportBytes = 0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(chunk); }
    assert.ok(exportBytes > 0);
    const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    assert.deepEqual(exported, human);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('openmm-lj-pair', input), fixtureCase.input);
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId, 'openmm-lj-pair');
    assert.equal(scriptState.hasResult, true);
    assert.deepEqual(scriptState.result, scripted);
    assert.deepEqual(scripted.metrics.map(({ label, units }) => [label, units]), angleMetricShape);
    for (let index = 0; index < fixtureCase.expectedMetrics.length; index += 1) {
      angleWithin(scripted.metrics[index].value, fixtureCase.expectedMetrics[index].value,
        index === 0 ? openmmAngleFixture.tolerances.energyKjMol : openmmAngleFixture.tolerances.forceKjMolNm,
        `${fixtureCase.id} script metric ${index + 1}`);
      angleReferenceCounts.scriptEnergyAndForce += 1;
    }
    const scriptPositions = scripted.network.nodeCoordinatesAngstrom.flat();
    assert.deepEqual(scripted.network.nodeLabels, ['site-1', 'site-2', 'site-3']);
    assert.deepEqual(scripted.network.edges, [[0, 1], [1, 2]]);
    assert.equal(scripted.network.nodeValues, null);
    assert.equal(scripted.structure, null);
    assert.equal(scriptPositions.length, 9);
    for (let index = 0; index < fixtureCase.expectedPositionScalars.length; index += 1) {
      angleWithin(scriptPositions[index], fixtureCase.expectedPositionScalars[index].value,
        openmmAngleFixture.tolerances.positionsAngstrom, `${fixtureCase.id} script position ${index + 1}`);
      angleReferenceCounts.scriptNativePositionTransport += 1;
    }
    const scriptDiagnostics = angleDiagnostics(scripted);
    assert.ok(scriptDiagnostics.forceBalanceKjMolNm.every(value => Number.isFinite(value) && Math.abs(value) <= 1e-6));
    assert.ok(scriptDiagnostics.torqueAboutSite2KjMol.every(value => Number.isFinite(value) && Math.abs(value) <= 1e-7));
    angleDiagnosticCounts.script += 6;
    assert.deepEqual(scripted, human);
    angleObservations.push({ id: fixtureCase.id, input: fixtureCase.input,
      humanMetrics: human.metrics.map(({ label, units, value }) => ({ label, units, value })),
      scriptMetrics: scripted.metrics.map(({ label, units, value }) => ({ label, units, value })),
      humanPositionsAngstrom: actualPositions, scriptPositionsAngstrom: scripted.network.nodeCoordinatesAngstrom.flat(),
      humanState: { activeSolverId: humanState.activeSolverId, hasResult: humanState.hasResult, matchesHuman: true },
      scriptState: { activeSolverId: scriptState.activeSolverId, hasResult: scriptState.hasResult, matchesScript: true },
      export: { fileName: download.suggestedFilename(), bytes: exportBytes, matchesHuman: true },
      network: { label: human.network.label, nodeLabels: human.network.nodeLabels, edges: human.network.edges,
        nodeValues: human.network.nodeValues }, structure: human.structure,
      humanDiagnostics, scriptDiagnostics, viewerContained: true });
  }
  assert.deepEqual(angleReferenceCounts, { humanEnergyAndForce: 40, humanNativePositionTransport: 36,
    scriptEnergyAndForce: 40, scriptNativePositionTransport: 36 });
  assert.deepEqual(angleDiagnosticCounts, { human: 24, script: 24 });
  assert.equal(angleObservations.length, 4);
  assert.ok(openmmHarmonicAngleWorkerUrls.length >= 1, 'harmonic-angle mode must create its disposable worker');
  const angleWorkerCreations = openmmHarmonicAngleWorkerUrls.map(name => {
    const url = new URL(name);
    assert.equal(url.origin, expectedOrigin);
    assert.equal(url.searchParams.get('v'), EXPECTED_COMMIT);
    return { origin: url.origin, version: url.searchParams.get('v') };
  });
  await page.locator('#input-json').fill(JSON.stringify({ ...openmmAngleFixture.cases[0].input, extra: true }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.equal(await page.locator('#run-status').getAttribute('data-kind'), 'error');
  assert.equal(await page.locator('#raw-output').textContent(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(await page.locator('#viewer-overlay').isVisible(), true);
  assert.equal(await page.locator('#viewer-status').textContent(), 'NO MODEL');
  const pendingAngle = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('openmm-lj-pair', input);
    document.querySelector('#cancel-button').click();
    const settled = await Promise.race([Promise.allSettled([pending]), new Promise(resolve => setTimeout(() => resolve('timeout'), 2000))]);
    return { settled: settled === 'timeout' ? 'timeout' : settled[0].status,
      errorName: settled === 'timeout' ? null : settled[0].reason?.name,
      raw: document.querySelector('#raw-output')?.textContent,
      exportDisabled: document.querySelector('#export-button')?.disabled,
      overlayHidden: document.querySelector('#viewer-overlay')?.hidden,
      viewerStatus: document.querySelector('#viewer-status')?.textContent };
  }, openmmAngleFixture.cases[0].input);
  assert.equal(pendingAngle.settled, 'rejected');
  assert.equal(pendingAngle.errorName, 'AbortError');
  assert.equal(pendingAngle.raw, '{}');
  assert.equal(pendingAngle.exportDisabled, true);
  assert.equal(pendingAngle.overlayHidden, false);
  assert.equal(pendingAngle.viewerStatus, 'NO MODEL');
  await page.locator('#clear-button').click();
  check('openmm-harmonic-angle-four-cases-native-human-script-and-export-match-frozen-references', {
    fixtureSha256: openmmAngleFixtureSha256, fixtureBytes: openmmAngleFixtureBytes.length,
    caseObservations: angleObservations, actualReferenceCountsByActor: angleReferenceCounts,
    actualReferenceComparisonsPerActorPhase: { human: 76, script: 76 },
    actualReferenceComparisonsBothActorsInThisPhase: 152,
    conditionalReferenceComparisonsBothActorsBothPhases: 304,
    separateDiagnosticComponentsPerActorPhase: 24, actualDiagnosticComponentsByActor: angleDiagnosticCounts,
    actualDiagnosticComponentsBothActorsInThisPhase: 48, conditionalDiagnosticsBothActorsBothPhases: 96,
    invalidExtraFieldClearedOutput: true, cancellationClearedOutput: true,
    workerCreations: angleWorkerCreations, workerOriginSameOrigin: true,
    workerVersionQueryBoundToExpectedCommit: true,
    scope: 'Actual native energy, nine native force components and nine native positions for one supplied three-site angle. Force-balance and torque checks are separate diagnostics; sites and interaction arms are not atom identities or inferred chemical bonds. No optimization, dynamics or molecular-accuracy claim.',
  });

  const cpuH2Input = { xyzText: '2\nH2 at 0.735 angstrom along X\nH -0.367500 0.000000 0.000000\nH 0.367500 0.000000 0.000000',
    charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G' };
  await openSolver('webgpu-q-cpu-h2');
  const cpuH2Human = await runHuman(cpuH2Input);
  const cpuH2Total = metricSecondPass(cpuH2Human, 'RHF/STO-3G total energy (electronic + nuclear)');
  const cpuH2Electronic = metricSecondPass(cpuH2Human, 'Electronic energy (derived from total − Vnn)');
  const cpuH2Nuclear = metricSecondPass(cpuH2Human, 'Nuclear repulsion energy');
  assert.equal(cpuH2Human.provenance.execution, 'CPU-only same-origin worker; WebGPU/GPU not used');
  assert.equal(cpuH2Human.provenance.convergence, true);
  assert.ok(Math.abs(cpuH2Total - (-1.116998996754004)) <= 2e-5);
  assert.ok(Math.abs(cpuH2Nuclear - 0.71996899442585027) <= 1e-9);
  assert.ok(Math.abs(cpuH2Total - (cpuH2Electronic + cpuH2Nuclear)) < 1e-8);
  assert.equal(metricSecondPass(cpuH2Human, 'Independent RHF/STO-3G H2 total reference at 0.735 angstrom'), -1.116998996754004);
  assert.ok(metricSecondPass(cpuH2Human, 'Absolute reference residual at matching 0.735 angstrom geometry') <= 2e-5);
  const cpuH2Xyz = parseXyz(cpuH2Human.structure?.data);
  assert.equal(cpuH2Xyz.count, 2); assert.ok(distance(cpuH2Xyz.atoms[0].position, cpuH2Xyz.atoms[1].position) > 0.7);
  assert.match(cpuH2Human.structure.label, /not optimized/u);
  const webgpuImage = capture('webgpu-q-cpu-h2.png', await page.locator('#viewer-host canvas').first().screenshot());
  const cpuH2Script = await page.evaluate(async input => await window.CrystalSolvers.run('webgpu-q-cpu-h2', input), cpuH2Input);
  assert.equal(metricSecondPass(cpuH2Script, 'RHF/STO-3G total energy (electronic + nuclear)'), cpuH2Total);
  assert.equal(cpuH2Script.structure.data, cpuH2Human.structure.data);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(cpuH2Script, null, 2));
  const changedCpuH2Input = { ...cpuH2Input, xyzText: '2\nH2 at 0.8 angstrom along X\nH -0.400000 0.000000 0.000000\nH 0.400000 0.000000 0.000000' };
  const changedGeometry = parseXyz(changedCpuH2Input.xyzText);
  assert.ok(Math.abs(distance(changedGeometry.atoms[0].position, changedGeometry.atoms[1].position) - 0.8) < 1e-12,
    'changed-geometry fixture must actually use 0.8 angstrom separation');
  const changedCpuH2 = await page.evaluate(async input => await window.CrystalSolvers.run('webgpu-q-cpu-h2', input), changedCpuH2Input);
  const changedCpuH2Total = metricSecondPass(changedCpuH2, 'RHF/STO-3G total energy (electronic + nuclear)');
  assert.notEqual(changedCpuH2Total, cpuH2Total);
  assert.ok(Math.abs(changedCpuH2Total - (-1.1108503977151405)) <= 2e-5);
  assert.equal(changedCpuH2.metrics.some(item => item.label.includes('reference residual') || item.label.includes('total reference')), false,
    'the 0.735 angstrom reference must not be presented as matching the changed geometry');
  await page.locator('#input-json').fill(JSON.stringify({ ...cpuH2Input, charge: 1 }));
  await page.locator('#run-button').click(); await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /neutral singlet/u);
  check('webgpu-q-cpu-h2-reference-decomposition-script-parity-changed-geometry-and-scope-error', {
    totalEnergyEh: cpuH2Total, electronicEnergyEh: cpuH2Electronic, nuclearRepulsionEh: cpuH2Nuclear,
    changedGeometryEnergyEh: changedCpuH2Total, image: webgpuImage.name, imageSha256: webgpuImage.sha256,
  });
  const pendingCpuH2 = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('webgpu-q-cpu-h2', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]); return { state: settled.status, name: settled.reason?.name };
  }, cpuH2Input);
  assert.equal(pendingCpuH2.state, 'rejected'); assert.equal(pendingCpuH2.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('webgpu-q-worker-cancellation-and-clear');

  const lammpsInput = { initialDistance: 1.5, epsilon: 1, sigma: 1, cutoff: 2.5, maxIterations: 1000 };
  await openSolver('lammps-lj-pair');
  const lammpsHuman = await runHuman(lammpsInput);
  const checkLammpsReference = (result, request, label) => {
    const metric = name => metricSecondPass(result, name);
    const exactInitial = 4 * request.epsilon * ((request.sigma / request.initialDistance) ** 12 - (request.sigma / request.initialDistance) ** 6);
    const expectedTransportDistance = Math.abs(Math.fround(4 + request.initialDistance) - Math.fround(4));
    assert.ok(Math.abs(metric('Initial LJ pair energy') - exactInitial) <= 2e-8,
      `${label} initial raw LJ energy differs from the analytic requested-distance reference`);
    assert.equal(metric('Analytic initial energy reference'), exactInitial);
    assert.ok(Math.abs(metric('Initial exported pair separation') - expectedTransportDistance / request.sigma) <= 1e-10,
      `${label} Float32 exported separation differs from the independent binary32 coordinate oracle`);
    assert.ok(Math.abs(metric('Minimized LJ pair energy') + request.epsilon) <= 2e-6,
      `${label} minimized energy differs from the analytic minimum`);
    assert.ok(Math.abs(metric('Minimized pair separation') - 2 ** (1 / 6)) <= 2e-5,
      `${label} minimized reduced separation differs from the analytic minimum`);
    assert.equal(metric('Analytic minimum energy reference'), -request.epsilon);
    assert.equal(metric('Analytic minimum separation reference'), 2 ** (1 / 6));
    assert.equal(result.network?.nodeCoordinatesAngstrom?.length, 2);
    assert.deepEqual(result.network?.edges, [[0, 1]]);
    assert.match(result.network?.label || '', /schematic display only/u);
    assert.match(result.network?.edgeMeaning || '', /not a chemical bond/u);
    assert.ok(Math.abs(distance(result.network.nodeCoordinatesAngstrom[0], result.network.nodeCoordinatesAngstrom[1])
      - metric('Minimized pair separation')) <= 1e-10, `${label} schematic geometry must be derived from Float32 positions`);
    assert.match(result.provenance?.transport || '', /Float32Array/u);
    assert.match(result.provenance?.parameterization || '', /no Argon/u);
    assert.match(result.provenance?.energyReporting || '', /not normalized/u);
    return { exactInitialEnergy: exactInitial, initialEnergy: metric('Initial LJ pair energy'),
      expectedFloat32SeparationOverSigma: expectedTransportDistance / request.sigma,
      returnedFloat32SeparationOverSigma: metric('Initial exported pair separation'),
      minimizedEnergy: metric('Minimized LJ pair energy'), minimizedSeparationOverSigma: metric('Minimized pair separation') };
  };
  const lammpsBaseReference = checkLammpsReference(lammpsHuman, lammpsInput, 'human base case');
  const lammpsFrameBounds = await page.evaluate(() => {
    const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
    const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    if (!frame || !canvas) return null;
    return { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom, width: canvas.width, height: canvas.height } };
  });
  assert.ok(lammpsFrameBounds?.canvas.width > 0 && lammpsFrameBounds.canvas.height > 0);
  assert.ok(lammpsFrameBounds.canvas.left >= lammpsFrameBounds.frame.left - 1
    && lammpsFrameBounds.canvas.top >= lammpsFrameBounds.frame.top - 1
    && lammpsFrameBounds.canvas.right <= lammpsFrameBounds.frame.right + 1
    && lammpsFrameBounds.canvas.bottom <= lammpsFrameBounds.frame.bottom + 1,
  'LAMMPS graph canvas must remain inside its visible 3D frame');
  const lammpsImage = capture('lammps-lj-pair.png', await page.locator('#viewer-host canvas').first().screenshot());
  const lammpsScript = await page.evaluate(async input => await window.CrystalSolvers.run('lammps-lj-pair', input), lammpsInput);
  assert.deepEqual(lammpsScript.metrics, lammpsHuman.metrics);
  assert.deepEqual(lammpsScript.network, lammpsHuman.network);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(lammpsScript, null, 2));
  const changedLammpsInput = { initialDistance: 1.4, epsilon: 1.2, sigma: 1.1, cutoff: 3, maxIterations: 1200 };
  const changedLammpsHuman = await runHuman(changedLammpsInput);
  const changedLammpsReference = checkLammpsReference(changedLammpsHuman, changedLammpsInput, 'changed human case');
  assert.notEqual(changedLammpsReference.initialEnergy, lammpsBaseReference.initialEnergy,
    'changing separation and reduced parameters must change the analytic LJ pair energy');
  const changedLammpsScript = await page.evaluate(async input => await window.CrystalSolvers.run('lammps-lj-pair', input), changedLammpsInput);
  assert.deepEqual(changedLammpsScript.metrics, changedLammpsHuman.metrics);
  assert.deepEqual(changedLammpsScript.network, changedLammpsHuman.network);
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(changedLammpsScript, null, 2));
  await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
  const [lammpsDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(lammpsDownload.suggestedFilename(), 'solver-result.json');
  check('lammps-analytic-pair-minimum-float32-transport-changed-input-and-human-script-parity', {
    base: lammpsBaseReference, changed: changedLammpsReference,
    humanScriptInitialEnergyEqual: true, humanScriptMinimizedEnergyEqual: true,
    screenshot: lammpsImage.name, screenshotSha256: lammpsImage.sha256, viewerContained: true,
    exportFileName: lammpsDownload.suggestedFilename(),
  });
  await page.locator('#input-json').fill(JSON.stringify({ ...lammpsInput, script: 'print(unsafe)' }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error');
  assert.match(await page.locator('#run-status').textContent(), /exactly/u);
  check('lammps-rejects-arbitrary-input-script-fields');
  const pendingLammps = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('lammps-lj-pair', { ...input, maxIterations: 5000 });
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, lammpsInput);
  assert.equal(pendingLammps.state, 'rejected'); assert.equal(pendingLammps.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('lammps-cancel-and-clear-abort-worker-and-remove-result');
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'LAMMPS same-origin workers must not trigger CSP violations');
  check('lammps-strict-csp-remains-clean');

  const lammpsCuratedObservations = [];
  for (const fixtureCase of lammpsLJFixture.cases) {
    await loadCuratedExample('lammps-lj-pair', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('lammps-lj-pair');
    assert.equal(human.metrics.length, fixtureCase.metrics.length, `${fixtureCase.id} human result must have all seven metrics`);
    const validateCuratedResult = (result, actor) => {
      assert.equal(result.metrics.length, fixtureCase.metrics.length, `${fixtureCase.id} ${actor} result metric count`);
      for (let index = 0; index < fixtureCase.metrics.length; index++) {
        const expected = fixtureCase.metrics[index];
        const actual = result.metrics[index];
        assert.equal(actual.label, expected.label, `${fixtureCase.id} ${actor} metric order/label ${index}`);
        assert.equal(actual.units, expected.units, `${fixtureCase.id} ${actor} units for ${expected.label}`);
        finite(actual.value, `${fixtureCase.id} ${actor} ${expected.label}`);
        assert.ok(Math.abs(actual.value - expected.expected) <= expected.absoluteTolerance,
          `${fixtureCase.id} ${actor} ${expected.label}: ${actual.value} differs from ${expected.expected} by more than ${expected.absoluteTolerance}`);
      }
      const coordinates = result.network?.nodeCoordinatesAngstrom;
      const expectedCoordinates = fixtureCase.scene.expectedCoordinatesDisplayAngstrom;
      assert.equal(coordinates?.length, 2, `${fixtureCase.id} ${actor} must return two display sites`);
      for (let point = 0; point < 2; point++) {
        assert.equal(coordinates[point].length, 3);
        for (let axis = 0; axis < 3; axis++) {
          finite(coordinates[point][axis], `${fixtureCase.id} ${actor} coordinate ${point}/${axis}`);
          const tolerance = axis === 0 ? fixtureCase.scene.tolerances.xCoordinateAbsolute
            : fixtureCase.scene.tolerances.yAndZCoordinateAbsolute;
          assert.ok(Math.abs(coordinates[point][axis] - expectedCoordinates[point][axis]) <= tolerance,
            `${fixtureCase.id} ${actor} coordinate ${point}/${axis} differs from the fixed-frame reference`);
        }
      }
      for (let axis = 0; axis < 3; axis++) {
        assert.ok(Math.abs(coordinates[0][axis] + coordinates[1][axis]) <= fixtureCase.scene.tolerances.centerCoordinateSumAbsolute,
          `${fixtureCase.id} ${actor} displayed pair must be centered`);
      }
      assert.ok(Math.abs(distance(coordinates[0], coordinates[1]) - result.metrics[4].value)
        <= fixtureCase.scene.tolerances.sceneDistanceVsReportedNormalizedDistanceAbsolute,
      `${fixtureCase.id} ${actor} scene distance must agree with sigma-normalized reported separation`);
      assert.deepEqual(result.network.edges, [[0, 1]]);
      assert.deepEqual(result.network.nodeLabels, ['site-1', 'site-2']);
      assert.equal(result.network.nodeValues, null);
      assert.match(result.network.label, /schematic display only/u);
      assert.match(result.network.edgeMeaning, /not a chemical bond/u);
      assert.match(result.provenance?.transport || '', /Float32Array/u);
      assert.match(result.provenance?.energyReporting || '', /not normalized/u);
      assert.match(result.provenance?.displayGeometry || '', /Centered Float32 positions scaled at 1 display-only Å per reduced σ/u);
      assert.match(result.provenance?.parameterization || '', /no Argon/u);
      assert.match(result.provenance?.scope || '', /local minimization only/u);
      return {
        expectedMetricValues: fixtureCase.metrics.map(metric => metric.expected),
        actualMetricValues: result.metrics.map(metric => metric.value),
        rawMetrics: result.metrics.map(metric => ({ label: metric.label, value: metric.value, units: metric.units })),
        expectedCoordinates: expectedCoordinates.flat(),
        actualCoordinates: coordinates.flat(),
      };
    };
    const humanObservation = validateCuratedResult(human, 'human');
    await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportedBytes = readFileSync(await download.path());
    const exported = JSON.parse(exportedBytes.toString('utf8'));
    assert.deepEqual(exported, human, `${fixtureCase.id} exported JSON must exactly match the human result`);
    const scripted = await page.evaluate(async input => await window.CrystalSolvers.run('lammps-lj-pair', input), fixtureCase.input);
    const scriptObservation = validateCuratedResult(scripted, 'script');
    assert.deepEqual(scripted.metrics, human.metrics, `${fixtureCase.id} human/script metrics parity`);
    assert.deepEqual(scripted.network, human.network, `${fixtureCase.id} human/script geometry parity`);
    lammpsCuratedObservations.push({ id: fixtureCase.id, input: fixtureCase.input, units: fixtureCase.metrics.map(metric => metric.units),
      human: humanObservation, script: scriptObservation,
      export: { fileName: download.suggestedFilename(), bytes: exportedBytes.length, sha256: sha256(exportedBytes), matchesHumanExactly: true },
      displayMeaning: { label: human.network.label, nodeLabels: human.network.nodeLabels, nodeValues: human.network.nodeValues,
        edgeMeaning: human.network.edgeMeaning, displayGeometry: human.provenance.displayGeometry,
        parameterization: human.provenance.parameterization, scope: human.provenance.scope,
        energyReporting: human.provenance.energyReporting, transport: human.provenance.transport },
    });
  }
  assert.equal(lammpsCuratedObservations.length, 4);
  check('lammps-four-curated-cases-match-frozen-analytic-references-with-human-script-and-export', {
    caseCount: lammpsCuratedObservations.length, metricCountPerCase: 7,
    expectedScalarCountPerPhase: 104,
    observedScalarCountPerPhase: 104,
    combinedExpectedAndObservedScalarCountPerPhase: 208,
    expectedObservedScalarCountAcrossBuildAndDeployedPhases: 208,
    normalizedLengthUnits: 'σ (reduced LJ length)', rawEnergyUnits: 'reduced LJ energy units; not divided by supplied epsilon',
    defaultCanvas: { screenshot: lammpsImage.name, sha256: lammpsImage.sha256, containedInFrame: true, fromBaselineCase: true },
    cases: lammpsCuratedObservations,
  });


  check('lammps-harmonic-reference-fixture-pinned-and-four-cases-bound', {
    sha256: harmonicFixtureSha256, bytes: harmonicFixtureBytes.length, caseCount: harmonicFixture.cases.length,
    expectedMetricScalars: harmonicFixture.metricScalarCount, expectedCenteredCoordinateScalars: harmonicFixture.centeredCoordinateScalarCount,
    tolerances: harmonicFixture.comparison, sourceOnly: true,
  });
  const harmonicDihedralReferenceCases = [{"id":"dihedral-cis-plus-n1","input":{"name":"dihedral-cis-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]},"metrics":[{"label":"Total harmonic valence energy","value":4.0,"exact":"4","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":4.0,"exact":"4","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-0.5,0.5,0.0],[-0.5,-0.5,0.0],[0.5,-0.5,0.0],[0.5,0.5,0.0]],"nodeLabels":["P1","P2","P3","P4"],"edges":[],"nodeValues":null}},{"id":"dihedral-trans-plus-n1","input":{"name":"dihedral-trans-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,-1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]},"metrics":[{"label":"Total harmonic valence energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":0.0,"exact":"0","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-0.5,1.0,0.0],[-0.5,0.0,0.0],[0.5,0.0,0.0],[0.5,-1.0,0.0]],"nodeLabels":["P1","P2","P3","P4"],"edges":[],"nodeValues":null}},{"id":"dihedral-orthogonal-minus-n2","input":{"name":"dihedral-orthogonal-minus-n2","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.5,"sign":-1,"multiplicity":2}]},"metrics":[{"label":"Total harmonic valence energy","value":3.0,"exact":"3","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":3.0,"exact":"3","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-0.5,0.75,-0.25],[-0.5,-0.25,-0.25],[0.5,-0.25,-0.25],[0.5,-0.25,0.75]],"nodeLabels":["P1","P2","P3","P4"],"edges":[],"nodeValues":null}},{"id":"dihedral-orthogonal-plus-n0","input":{"name":"dihedral-orthogonal-plus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.25,"sign":1,"multiplicity":0}]},"metrics":[{"label":"Total harmonic valence energy","value":2.5,"exact":"5/2","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":2.5,"exact":"5/2","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-0.5,0.75,-0.25],[-0.5,-0.25,-0.25],[0.5,-0.25,-0.25],[0.5,-0.25,0.75]],"nodeLabels":["P1","P2","P3","P4"],"edges":[],"nodeValues":null}},{"id":"dihedral-cis-minus-n0","input":{"name":"dihedral-cis-minus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":3,"sign":-1,"multiplicity":0}]},"metrics":[{"label":"Total harmonic valence energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":0.0,"exact":"0","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-0.5,0.5,0.0],[-0.5,-0.5,0.0],[0.5,-0.5,0.0],[0.5,0.5,0.0]],"nodeLabels":["P1","P2","P3","P4"],"edges":[],"nodeValues":null}},{"id":"dihedral-two-components-mixed-bond","input":{"name":"dihedral-two-components-mixed-bond","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0],[4,1,0],[4,0,0],[5,0,0],[5,-1,0]],"siteLabels":["P1","P2","P3","P4","P5","P6","P7","P8"],"bonds":[{"i":0,"j":1,"forceConstant":2,"equilibriumDistance":0.5},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1},{"i":4,"j":5,"forceConstant":0,"equilibriumDistance":1},{"i":5,"j":6,"forceConstant":0,"equilibriumDistance":1},{"i":6,"j":7,"forceConstant":0,"equilibriumDistance":1}],"angles":[{"i":0,"center":1,"j":2,"forceConstant":3,"equilibriumDegrees":90}],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":0.5,"sign":1,"multiplicity":2},{"i":4,"j":5,"k":6,"l":7,"forceConstant":0.75,"sign":-1,"multiplicity":3}]},"metrics":[{"label":"Total harmonic valence energy","value":3.0,"exact":"3","units":"reduced LJ energy units"},{"label":"Harmonic bond energy","value":0.5,"exact":"1/2","units":"reduced LJ energy units"},{"label":"Harmonic angle energy","value":0.0,"exact":"0","units":"reduced LJ energy units"},{"label":"Harmonic dihedral energy","value":2.5,"exact":"5/2","units":"reduced LJ energy units"}],"network":{"nodeCoordinatesAngstrom":[[-2.5,0.75,0.0],[-2.5,-0.25,0.0],[-1.5,-0.25,0.0],[-1.5,0.75,0.0],[1.5,0.75,0.0],[1.5,-0.25,0.0],[2.5,-0.25,0.0],[2.5,-1.25,0.0]],"nodeLabels":["P1","P2","P3","P4","P5","P6","P7","P8"],"edges":[],"nodeValues":null}}];
const harmonicDihedralExpectedScalarCounts = { cases: 6, energyMetricsPerActorPhase: 24, centeredCoordinateComponentsPerActorPhase: 84, comparisonsPerActorPhase: 108, actorComparisonsPerPhase: 216, projectedAcrossBuildAndDeployedPhases: 432 };
  const harmonicInputs = [
    { exampleId: 'harmonic-bond-baseline', input: { name: 'bond-baseline', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [] } },
    { exampleId: 'harmonic-bond-force-constant-scale', input: { name: 'bond-force-constant-scale', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:4,equilibriumDistance:1.5 }], angles: [] } },
    { exampleId: 'harmonic-angle-right-angle', input: { name: 'angle-right-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
    { exampleId: 'harmonic-combined-bond-and-angle', input: { name: 'combined-bond-and-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
  ];
  const harmonicDihedralInputs = harmonicDihedralReferenceCases.map(item => ({ exampleId: item.id, input: item.input }));
  const harmonicListing = await page.evaluate(() => window.CrystalSolvers.list().find(item => item.id === 'lammps-lj-pair'));
  const harmonicExamples = harmonicListing?.examples || [];
  assert.equal(harmonicExamples.filter(item => item.id.startsWith('harmonic-')).length, 4);
  assert.deepEqual(harmonicInputs.map(item => harmonicExamples.find(example => example.id === item.exampleId)?.input), harmonicInputs.map(item => item.input));
  assert.ok(harmonicExamples.some(item => item.id === 'baseline'), 'existing LJ baseline remains listed');
  check('lammps-harmonic-curated-choices-show-exact-schema-and-existing-lj-choice-remains', {
    harmonicChoiceCount: 4, harmonicInputKeys: ['name','coordinatesReduced','siteLabels','bonds','angles'],
    existingLJBaselineRetained: true,
  });

  const harmonicDihedralById = new Map(harmonicDihedralReferenceCases.map(item => [item.id, item]));
  const listedDihedralExamples = harmonicExamples.filter(item => harmonicDihedralById.has(item.id));
  assert.equal(listedDihedralExamples.length, 6);
  assert.deepEqual(harmonicDihedralInputs.map(item => harmonicExamples.find(example => example.id === item.exampleId)?.input), harmonicDihedralInputs.map(item => item.input));
  assert.ok(harmonicExamples.some(item => item.id === 'baseline'), 'existing LJ baseline remains listed');
  check('lammps-harmonic-dihedral-six-frozen-cases-and-six-key-inputs-bound', {
    caseIds: listedDihedralExamples.map(item => item.id), caseCount: 6, inputKeys: ['name','coordinatesReduced','siteLabels','bonds','angles','dihedrals'],
    energyMetricCountPerActorPhase: 24, centeredCoordinateComponentsPerActorPhase: 84, sourceOnlyExpectations: true,
  });

  const harmonicById = new Map(harmonicFixture.cases.map(item => [item.id, item]));
  const harmonicObserved = [];
  const assertHarmonic = (result, requested, ref, actor) => {
    assert.equal(result.metrics.length, 3);
    const metrics = result.metrics.map((metric, index) => {
      const expected = ref.metrics[index];
      assert.equal(metric.label, expected.label); assert.equal(metric.units, expected.units);
      finite(metric.value, `${requested.name} ${actor} metric ${index}`);
      const tol = harmonicFixture.comparison.energy;
      assert.ok(Math.abs(metric.value - expected.value) <= tol.absolute + tol.relative * Math.abs(expected.value),
        `${requested.name} ${actor} metric ${index} differs from frozen source oracle`);
      return { label: metric.label, value: metric.value, units: metric.units };
    });
    const coordinates = result.network?.nodeCoordinatesAngstrom;
    const expectedCoordinates = ref.centeredSuppliedCoordinates.map(node => node.value);
    assert.equal(coordinates?.length, requested.siteLabels.length);
    for (let site = 0; site < coordinates.length; site++) for (let axis = 0; axis < 3; axis++) {
      finite(coordinates[site][axis], `${requested.name} ${actor} coordinate ${site}/${axis}`);
      assert.ok(Math.abs(coordinates[site][axis] - expectedCoordinates[site][axis]) <= harmonicFixture.comparison.centeredSuppliedCoordinates.absolute);
    }
    assert.deepEqual(result.network.nodeLabels, requested.siteLabels);
    assert.deepEqual(result.network.edges, []); assert.equal(result.network.nodeValues, null);
    assert.match(result.provenance?.scope || '', /no forces, minimization, or dynamics/u);
    return { metrics, coordinates: coordinates.map(point => [...point]), labels: [...result.network.nodeLabels], edges: result.network.edges, nodeValues: result.network.nodeValues };
  };
  await openSolver('lammps-lj-pair');
  let harmonicImage = null;
  for (const item of harmonicInputs) {
    const fixtureId = item.input.name;
    const ref = harmonicById.get(fixtureId); assert.ok(ref, `reference for ${fixtureId}`);
    await loadCuratedExample('lammps-lj-pair', item.exampleId, item.input);
    const human = await runLoadedHuman('lammps-lj-pair');
    const humanValues = assertHarmonic(human, item.input, ref, 'human');
    if (!harmonicImage) harmonicImage = capture('lammps-harmonic-valence.png', await page.locator('#viewer-host canvas').first().screenshot());
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('lammps-lj-pair', input), item.input);
    const scriptValues = assertHarmonic(scripted, item.input, ref, 'script');
    assert.deepEqual(scripted, human, `${fixtureId}: human/script full result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert.deepEqual(exported, human, `${fixtureId}: export JSON parity`);
    harmonicObserved.push({ id: fixtureId, expected: ref.metrics.map(metric => metric.value), human: humanValues, script: scriptValues, exportMatchesHuman: true });
  }
  assert.equal(harmonicObserved.length, 4);
  const harmonicPerPhaseScalars = harmonicObserved.reduce((sum, item) => sum + item.human.metrics.length + item.script.metrics.length
    + item.human.coordinates.flat().length + item.script.coordinates.flat().length, 0);
  assert.equal(harmonicPerPhaseScalars, 84);
  assert.ok(harmonicImage, 'harmonic scene capture must follow a harmonic result');
  check('lammps-harmonic-four-cases-human-script-metrics-coordinates-and-export-parity', {
    cases: harmonicObserved, uniqueFrozenExpectedScalars: 42, observedScalarsAcrossHumanAndScriptThisPhase: harmonicPerPhaseScalars,
    projectedObservedScalarsAcrossBuildAndDeployedPhases: 168, metricTolerance: harmonicFixture.comparison.energy,
    coordinateTolerance: harmonicFixture.comparison.centeredSuppliedCoordinates,
    screenshot: harmonicImage.name, screenshotSha256: harmonicImage.sha256,
  });
  const defaultHarmonic = harmonicInputs[0].input;
  const firstHarmonic = await runHuman(defaultHarmonic);
  const harmonicBounds = await page.evaluate(() => {
    const frame=document.querySelector('.viewer-frame')?.getBoundingClientRect(), canvas=document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    return frame&&canvas ? { frame:{left:frame.left,top:frame.top,right:frame.right,bottom:frame.bottom}, canvas:{left:canvas.left,top:canvas.top,right:canvas.right,bottom:canvas.bottom} } : null;
  });
  assert.ok(harmonicBounds && harmonicBounds.canvas.left>=harmonicBounds.frame.left-1 && harmonicBounds.canvas.top>=harmonicBounds.frame.top-1
    && harmonicBounds.canvas.right<=harmonicBounds.frame.right+1 && harmonicBounds.canvas.bottom<=harmonicBounds.frame.bottom+1);
  assert.deepEqual(firstHarmonic.network.nodeLabels, defaultHarmonic.siteLabels);
  assert.deepEqual(firstHarmonic.network.edges, []); assert.equal(firstHarmonic.network.nodeValues, null);
  check('lammps-harmonic-human-view-shows-centered-finite-caller-sites-without-edges', {
    labels: firstHarmonic.network.nodeLabels, edges: firstHarmonic.network.edges, nodeValues: firstHarmonic.network.nodeValues, viewerContained: true,
  });

  const assertHarmonicDihedral = (result, fixtureCase, actor) => {
    assert.equal(result.metrics.length, 4, `${fixtureCase.id} ${actor}: four requested scalar energies`);
    const metrics = result.metrics.map((metric, index) => {
      const expected = fixtureCase.metrics[index];
      assert.equal(metric.label, expected.label); assert.equal(metric.units, expected.units);
      finite(metric.value, `${fixtureCase.id} ${actor} metric ${index}`);
      assert.ok(Math.abs(metric.value - expected.value) <= 1e-9, `${fixtureCase.id} ${actor} metric ${index} differs from exact analytic reference`);
      return { label: metric.label, value: metric.value, units: metric.units };
    });
    const network = result.network;
    const coordinates = network?.nodeCoordinatesAngstrom;
    assert.equal(coordinates?.length, fixtureCase.network.nodeCoordinatesAngstrom.length);
    for (let site = 0; site < coordinates.length; site++) for (let axis = 0; axis < 3; axis++) {
      finite(coordinates[site][axis], `${fixtureCase.id} ${actor} coordinate ${site}/${axis}`);
      assert.ok(Math.abs(coordinates[site][axis] - fixtureCase.network.nodeCoordinatesAngstrom[site][axis]) <= 1e-12,
        `${fixtureCase.id} ${actor} centered coordinate differs from frozen reference`);
    }
    assert.deepEqual(network?.nodeLabels, fixtureCase.network.nodeLabels);
    assert.deepEqual(network?.edges, []); assert.equal(network?.nodeValues, null);
    assert.equal(network?.label, 'Caller-supplied reduced points · schematic display only (1 display Å per reduced length)');
    assert.equal(network?.edgeMeaning, 'No edges displayed; explicit topology is supplied separately by the caller.');
    assert.match(result.summary || '', /caller-supplied generic points/u);
    assert.match(result.summary || '', /No species, chemistry, or physical parameterization is inferred/u);
    assert.equal(coordinates.length, fixtureCase.input.siteLabels.length);
    const raw = { metrics, coordinates: coordinates.map(point => [...point]), labels: [...network.nodeLabels], edges: network.edges, nodeValues: network.nodeValues };
    return raw;
  };
  const harmonicDihedralObservations = [];
  let harmonicDihedralImages = [];
  await openSolver('lammps-lj-pair');
  const harmonicEvidenceCard = page.locator('.evidence-card');
  if (await harmonicEvidenceCard.getAttribute('open') === null) await harmonicEvidenceCard.locator('summary').click();
  const harmonicDihedralDisclosure = await page.locator('#evidence-content').innerText();
  assert.ok(harmonicDihedralDisclosure.includes('K[1 + d cos(n phi)]'));
  assert.ok(harmonicDihedralDisclosure.includes('normal Chrome checks require four independent native energy values and include n=0 cases'));
  assert.ok(harmonicDihedralDisclosure.includes('does not qualify signed torsion orientation'));
  for (const fixtureCase of harmonicDihedralReferenceCases) {
    await loadCuratedExample('lammps-lj-pair', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('lammps-lj-pair');
    const humanObserved = assertHarmonicDihedral(human, fixtureCase, 'human');
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'lammps-lj-pair', `${fixtureCase.id} human state solver`);
    assert.equal(humanState.hasResult, true, `${fixtureCase.id} human API state has result`);
    assert.deepEqual(humanState.result, human, `${fixtureCase.id} human API state matches displayed result`);
    assert.equal((await page.locator('#run-status').getAttribute('data-kind')), 'success');
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    assert.equal(await page.locator('#viewer-overlay').isHidden(), true);
    assert.equal(await page.locator('#reset-camera').isDisabled(), false);
    assert.equal(await page.locator('#export-button').isDisabled(), false);
    const geometryNote = await page.locator('#geometry-note').textContent();
    assert.ok(geometryNote.includes(human.network.label), `${fixtureCase.id} geometry note names the actual network`);
    assert.ok(geometryNote.includes(human.network.edgeMeaning), `${fixtureCase.id} geometry note explains explicit topology`);
    assert.ok(geometryNote.includes(human.network.coordinatesMeaning), `${fixtureCase.id} geometry note explains supplied coordinates`);
    assert.ok(geometryNote.includes('This visualization does not imply chemical bonds or unique motion directions.'));
    const screenshot = capture(`lammps-harmonic-${fixtureCase.id}.png`, await page.locator('#viewer-host canvas').first().screenshot());
    const bounds = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
      const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
      return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom }, canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
    });
    assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
      && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1, 'dihedral schematic remains inside viewer');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportStream = await download.createReadStream();
    assert.ok(exportStream, `${fixtureCase.id} exported JSON stream must exist`);
    const exportChunks = [];
    let exportByteCount = 0;
    for await (const chunk of exportStream) {
      exportByteCount += chunk.length;
      assert.ok(exportByteCount <= MAX_JSON, `${fixtureCase.id} exported JSON exceeds the bounded JSON limit`);
      exportChunks.push(chunk);
    }
    assert.ok(exportByteCount > 0, `${fixtureCase.id} exported JSON must be nonempty`);
    const exported = JSON.parse(Buffer.concat(exportChunks).toString('utf8'));
    assert.deepEqual(exported, human, `${fixtureCase.id} export matches human result`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('lammps-lj-pair', input), fixtureCase.input);
    const scriptObserved = assertHarmonicDihedral(scripted, fixtureCase, 'script');
    assert.deepEqual(scripted, human, `${fixtureCase.id} human/script full result parity`);
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId, 'lammps-lj-pair', `${fixtureCase.id} script state solver`);
    assert.equal(scriptState.hasResult, true, `${fixtureCase.id} script API state has result`);
    assert.deepEqual(scriptState.result, scripted, `${fixtureCase.id} script API state matches result`);
    assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(scripted, null, 2), `${fixtureCase.id} raw JSON text matches script result`);
    assert.equal((await page.locator('#run-status').getAttribute('data-kind')), 'success');
    harmonicDihedralImages.push({ name: screenshot.name, sha256: screenshot.sha256, viewerContained: true });
    harmonicDihedralObservations.push({ id: fixtureCase.id, expectedMetrics: fixtureCase.metrics, human: humanObserved, script: scriptObserved,
      humanApiState: { activeSolverId: humanState.activeSolverId, hasResult: humanState.hasResult, result: humanState.result },
      scriptApiState: { activeSolverId: scriptState.activeSolverId, hasResult: scriptState.hasResult, result: scriptState.result },
      exportMatchesHumanExactly: true, exportBytes: exportByteCount, screenshot: screenshot.name, screenshotSha256: screenshot.sha256, viewerContained: true,
      viewerStatus: 'GRAPH · INTERACTIVE 3D', overlayHidden: true, resetCameraEnabled: true, geometryNote });
  }
  const harmonicDihedralScalarsPerPhase = harmonicDihedralObservations.reduce((sum, item) => sum
    + item.human.metrics.length + item.script.metrics.length + item.human.coordinates.flat().length + item.script.coordinates.flat().length, 0);
  assert.equal(harmonicDihedralScalarsPerPhase, 216);
  check('lammps-harmonic-dihedral-six-cases-human-script-metrics-coordinates-export-and-contained-scenes', {
    cases: harmonicDihedralObservations, caseCount: 6, uniqueFrozenReferenceScalarsPerActorPhase: 108,
    observedScalarsAcrossHumanAndScriptThisPhase: harmonicDihedralScalarsPerPhase,
    projectedObservedScalarsAcrossBuildAndDeployedPhases: 432,
    energyTolerance: { absolute: 1e-9, relative: 0 }, centeredCoordinateTolerance: { absolute: 1e-12, relative: 0 },
    screenshots: harmonicDihedralImages, screenshotCount: harmonicDihedralImages.length,
    disclosureVisible: true, disclosureDescribesVerificationGate: true,
    interpretation: 'generic centered caller points; no inferred atoms, bonds, signed torsion orientation, or molecular force-field mapping',
  });

  const validAngleHarmonic = { name:'angle-valid-reset', coordinatesReduced:[[0,0,0],[2,0,0],[2,2,0]], siteLabels:['A','B','C'], bonds:[], angles:[{i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60}] };
  const invalidHarmonicTopologies = [
    { id:'self-bond', valid:defaultHarmonic, input:{...defaultHarmonic,bonds:[{i:0,j:0,forceConstant:2,equilibriumDistance:1.5}]} },
    { id:'duplicate-bond', valid:defaultHarmonic, input:{...defaultHarmonic,bonds:[{i:0,j:1,forceConstant:2,equilibriumDistance:1.5},{i:0,j:1,forceConstant:2,equilibriumDistance:1.5}]} },
    { id:'reversed-equivalent-angle', valid:validAngleHarmonic, input:{...validAngleHarmonic,angles:[{i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60},{i:2,center:1,j:0,forceConstant:2,equilibriumDegrees:60}]} },
    { id:'out-of-range-bond', valid:defaultHarmonic, input:{...defaultHarmonic,bonds:[{i:0,j:2,forceConstant:2,equilibriumDistance:1.5}]} },
  ];
  const invalidHarmonicObservations=[];
  for (const invalidCase of invalidHarmonicTopologies) {
    await runHuman(invalidCase.valid);
    await page.locator('#input-json').fill(JSON.stringify(invalidCase.input)); await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const statusText=(await page.locator('#run-status').textContent()).trim();
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
    assert.equal(await page.locator('#export-button').isDisabled(), true);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
    const invalidState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(invalidState.hasResult, false); assert.equal(invalidState.result, null);
    invalidHarmonicObservations.push({id:invalidCase.id,status:statusText.slice(0,200),successPrecededError:true,allStaleOutputsCleared:true});
  }
  check('lammps-harmonic-invalid-topology-rejected-and-clears-stale-output', { cases:invalidHarmonicObservations, caseCount:invalidHarmonicObservations.length });

  const harmonicHookProbe = await page.evaluate(async input => {
    let getterCalls=0,toJSONCalls=0;
    const coordinates=[[0,0,0],[2,0,0]];
    Object.defineProperty(coordinates[1], '0', { enumerable:true, configurable:true, get(){ getterCalls++; return 2; } });
    const getterDescriptor=Object.getOwnPropertyDescriptor(coordinates[1],'0');
    getterDescriptor.get.call(coordinates[1]);
    const getterPositiveControlCalls=getterCalls; getterCalls=0;
    const getterInput={...input, coordinatesReduced:coordinates};
    const weights=input.bonds.slice(); Object.defineProperty(weights,'toJSON',{value(){toJSONCalls++;return weights;}});
    const toJSONDescriptor=Object.getOwnPropertyDescriptor(weights,'toJSON');
    toJSONDescriptor.value.call(weights);
    const toJSONPositiveControlCalls=toJSONCalls; toJSONCalls=0;
    const toJSONInput={...input,bonds:weights};
    const attempt=async value=>{try{await window.CrystalSolvers.run('lammps-lj-pair',value);return 'resolved';}catch(e){return e?.name||'error';}};
    const getter=await attempt(getterInput), toJSON=await attempt(toJSONInput);
    return {getter,toJSON,getterCalls,toJSONCalls,getterPositiveControlCalls,toJSONPositiveControlCalls};
  }, defaultHarmonic);
  assert.deepEqual(harmonicHookProbe, { getter:'TypeError', toJSON:'TypeError', getterCalls:0, toJSONCalls:0, getterPositiveControlCalls:1, toJSONPositiveControlCalls:1 });
  check('lammps-harmonic-accessors-and-tojson-rejected-with-zero-invocations', harmonicHookProbe);

  await runHuman(defaultHarmonic);
  const harmonicPending = await page.evaluate(async input => {
    const pending=window.CrystalSolvers.run('lammps-lj-pair',input);
    document.querySelector('#cancel-button').click(); const [result]=await Promise.allSettled([pending]);
    return {state:result.status,name:result.reason?.name};
  }, { ...defaultHarmonic, angles:[{i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60}], coordinatesReduced:[[0,0,0],[2,0,0],[2,2,0]],siteLabels:['A','B','C'],bonds:[] });
  assert.deepEqual(harmonicPending,{state:'rejected',name:'AbortError'});
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(),'{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(),true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(),'NO MODEL');
  const clearedHarmonicState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(clearedHarmonicState.hasResult,false); assert.equal(clearedHarmonicState.result,null);
  const harmonicWorkerCsp = await page.evaluate(() => window.__solverCheckCspViolations || []);
  assert.deepEqual(harmonicWorkerCsp, []);
  check('lammps-harmonic-cancel-error-clear-and-same-origin-worker-csp', { cancellation:harmonicPending, invalidInputErrorCleared:true, cleared:true, cspViolations:harmonicWorkerCsp.length, workerURL:'same-origin relative module worker' });

  const huckelCases = Object.fromEntries(huckelFixture.cases.map(item => [item.input.name, item]));
  const assertHuckelReference = (result, fixtureCase, label) => {
    const reference = fixtureCase.reference;
    const metrics = new Map(result.metrics.map(metric => [metric.label, metric]));
    const metricValue = metricLabel => finite(metrics.get(metricLabel)?.value, `${label} ${metricLabel}`);
    assert.equal(metrics.get('Total pi-electronic energy')?.units, 'eV (pi-electronic only)');
    assert.ok(Math.abs(metricValue('Total pi-electronic energy') - reference.totalPiEnergyEv) <= huckelFixture.tolerances.totalPiEnergyEv,
      `${label} total pi energy differs from frozen analytic reference`);
    const energies = reference.orbitalEnergiesEv.map((_, index) => metricValue(`Orbital ${index + 1} energy`));
    energies.forEach((value, index) => assert.ok(Math.abs(value - reference.orbitalEnergiesEv[index]) <= huckelFixture.tolerances.orbitalEnergyEv,
      `${label} orbital ${index + 1} differs from frozen analytic reference`));
    reference.sitePopulations.forEach((expected, index) => assert.ok(Math.abs(metricValue(`Pi population at C${index + 1}`) - expected) <= huckelFixture.tolerances.sitePopulation,
      `${label} population C${index + 1} differs from frozen analytic reference`));
    reference.edgeBondOrders.forEach(({ edge, piBondOrder }) => {
      const value = metricValue(`Pi bond order edge ${edge[0] + 1}-${edge[1] + 1}`);
      assert.ok(Math.abs(value - piBondOrder) <= huckelFixture.tolerances.bondOrder,
        `${label} bond order ${edge.join('-')} differs from frozen analytic reference`);
    });
    assert.ok(metricValue('Maximum eigenpair residual') <= 1e-10, `${label} eigenpair residual exceeds the first-party bound`);
    assert.equal(result.network?.label, `Hückel pi graph · ${fixtureCase.input.name}`);
    assert.deepEqual(result.network?.nodeCoordinatesAngstrom, fixtureCase.input.coordinatesAngstrom, `${label} display coordinates must remain exactly as supplied`);
    assert.deepEqual(result.network?.nodeLabels, fixtureCase.input.coordinatesAngstrom.map((_, index) => `C${index + 1}`));
    assert.deepEqual(result.network?.edges, fixtureCase.input.conjugationEdges, `${label} graph edges and their caller order must be preserved`);
    assert.match(result.network?.edgeMeaning || '', /topology defines the Hamiltonian/u);
    assert.match(result.summary || '', /coordinates are display-only/u);
    return { totalPiEnergyEv: metricValue('Total pi-electronic energy'), orbitalEnergiesEv: energies,
      sitePopulations: reference.sitePopulations.map((_, index) => metricValue(`Pi population at C${index + 1}`)),
      edgeBondOrders: reference.edgeBondOrders.map(({ edge }) => metricValue(`Pi bond order edge ${edge[0] + 1}-${edge[1] + 1}`)),
      maxEigenpairResidualEv: metricValue('Maximum eigenpair residual') };
  };
  const assertHuckelFusedReference = (result, fixtureCase, label) => {
    const expectedMetrics = fixtureCase.expectedMetricsExcludingResidual;
    assert.equal(result.metrics.length, 38, `${label} must retain 37 ordered references plus one residual diagnostic`);
    assert.deepEqual(result.metrics.slice(0, 37).map(({ label: metricLabel, units }) => ({ label: metricLabel, units })),
      expectedMetrics.map(({ label: metricLabel, units }) => ({ label: metricLabel, units })), `${label} ordered metric labels and units`);
    const countLabels = new Set(['Site count', 'Conjugation edge count', 'Electron count', 'Occupied orbital count']);
    const observedMetrics = result.metrics.slice(0, 37).map((metric, index) => {
      const expected = expectedMetrics[index];
      if (countLabels.has(expected.label)) assert.equal(metric.value, expected.value, `${label} ${expected.label}`);
      else {
        const tolerance = expected.label.startsWith('Orbital ') ? huckelFusedFixture.tolerances.orbitalEnergyEv
          : expected.label === 'Total pi-electronic energy' ? huckelFusedFixture.tolerances.totalPiEnergyEv
            : expected.label === 'Closed-shell frontier gap' ? huckelFusedFixture.tolerances.frontierGapEv
              : expected.label.startsWith('Pi population') ? huckelFusedFixture.tolerances.sitePopulation
                : huckelFusedFixture.tolerances.bondOrder;
        assert.ok(Math.abs(metric.value - expected.value) <= tolerance, `${label} ${expected.label} differs from the frozen analytic reference`);
      }
      return { label: metric.label, units: metric.units, value: metric.value };
    });
    const residual = result.metrics[37];
    assert.equal(residual.label, 'Maximum eigenpair residual');
    assert.equal(residual.units, 'eV (2-norm)');
    const residualValue = finite(residual.value, `${label} residual`);
    assert.ok(residualValue >= 0 && residualValue <= 1e-10, `${label} residual must be nonnegative and within the existing bound`);
    assert.equal(result.network?.label, `Hückel pi graph · ${fixtureCase.input.name}`);
    assert.deepEqual(result.network?.nodeCoordinatesAngstrom, fixtureCase.input.coordinatesAngstrom);
    assert.deepEqual(result.network?.nodeLabels, fixtureCase.expectedNetwork.nodeLabels);
    assert.deepEqual(result.network?.edges, fixtureCase.input.conjugationEdges);
    assert.equal(result.network?.nodeValues?.length, 10);
    assert.match(result.network?.nodeValueMeaning || '', /closed-shell pi population per carbon pz site in this Hückel model; not spatially calibrated density/u);
    result.network.nodeValues.forEach((value, index) => assert.ok(Math.abs(value - fixtureCase.expectedNetwork.nodeValues[index]) <= huckelFusedFixture.tolerances.sitePopulation));
    assert.match(result.network?.edgeMeaning || '', /topology defines the Hamiltonian/u);
    assert.match(result.summary || '', /coordinates are display-only/u);
    return { metrics: observedMetrics, residual: { label: residual.label, units: residual.units, value: residual.value },
      nodeCoordinatesAngstrom: result.network.nodeCoordinatesAngstrom, nodeLabels: result.network.nodeLabels,
      edges: result.network.edges, nodeValues: result.network.nodeValues, summary: result.summary, edgeMeaning: result.network.edgeMeaning };
  };
  const benzeneInput = huckelCases['benzene-c6-cycle'].input;
  await openSolver('huckel-pi');
  const huckelLicenseLink = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await huckelLicenseLink.count(), 1);
  assert.equal(await huckelLicenseLink.evaluate(link => link.href), projectLicenseUrl, 'Hückel notice link must resolve to the copied project LICENSE');
  await loadCuratedExample('huckel-pi', 'benzene-c6-cycle', benzeneInput);
  const benzeneHuman = await runLoadedHuman('huckel-pi');
  const benzeneReference = assertHuckelReference(benzeneHuman, huckelCases['benzene-c6-cycle'], 'benzene human input');
  const huckelImage = capture('huckel-pi-benzene.png', await page.locator('#viewer-host canvas').first().screenshot());
  const huckelBounds = await page.evaluate(() => {
    const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
    const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
  });
  assert.ok(huckelBounds && huckelBounds.canvas.left >= huckelBounds.frame.left - 1
    && huckelBounds.canvas.top >= huckelBounds.frame.top - 1 && huckelBounds.canvas.right <= huckelBounds.frame.right + 1
    && huckelBounds.canvas.bottom <= huckelBounds.frame.bottom + 1, 'Hückel graph canvas must remain inside its visible 3D frame');
  await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
  const [huckelDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(huckelDownload.suggestedFilename(), 'solver-result.json');
  const benzeneScript = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('huckel-pi', 'benzene-c6-cycle');
    return window.CrystalSolvers.run('huckel-pi', example.input);
  });
  assert.deepEqual(benzeneScript, benzeneHuman, 'human JSON and script API must return the same benzene result');
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(benzeneScript, null, 2));
  check('huckel-benzene-human-and-script-match-frozen-spectrum-populations-bond-orders-and-graph', {
    ...benzeneReference, inputName: benzeneInput.name, nodeCount: benzeneScript.network.nodeLabels.length,
    edgeCount: benzeneScript.network.edges.length, suppliedCoordinatesPreserved: true,
    screenshot: huckelImage.name, screenshotSha256: huckelImage.sha256, viewerContained: true,
    exportFileName: huckelDownload.suggestedFilename(), fixtureSha256: huckelFixtureSha256,
  });

  const chainInput = huckelCases['open-c6-zigzag-chain'].input;
  for (const fixtureCase of huckelFusedFixture.cases) {
    const input = fixtureCase.input;
    await loadCuratedExample('huckel-pi', input.name, input);
    const human = await runLoadedHuman('huckel-pi');
    const humanStatus = await page.locator('#run-status').getAttribute('data-kind');
    assert.equal(humanStatus, 'success');
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'huckel-pi');
    assert.equal(humanState.hasResult, true);
    assert.deepEqual(humanState.result, human, `${input.name} human API state must hold the displayed result`);
    const humanObserved = assertHuckelFusedReference(human, fixtureCase, `${input.name} human`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    assert.equal(await page.locator('#viewer-overlay').isHidden(), true);
    assert.equal(await page.locator('#reset-camera').isDisabled(), false);
    const geometryNote = await page.locator('#geometry-note').textContent();
    assert.ok(geometryNote.includes(human.network.label), `${input.name} geometry note must identify the current supplied graph`);
    assert.match(geometryNote, /user-specified conjugation graph edge.*not inferred from coordinates/u);
    assert.match(geometryNote, /closed-shell pi population per carbon pz site in this Hückel model; not spatially calibrated density/u);
    const imageName = input.name === 'fused-six-six-c10' ? 'huckel-fused-six-six.png' : 'huckel-fused-five-seven.png';
    const screenshot = capture(imageName, await page.locator('#viewer-host canvas').first().screenshot());
    const bounds = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
      const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
      return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
        canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
    });
    assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
      && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      `${input.name} canvas must remain inside the visible 3D frame`);
    const visibleRaw = JSON.parse(await page.locator('#raw-output').textContent());
    assert.deepEqual(visibleRaw, human, `${input.name} displayed human JSON must match the captured human result`);
    await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportStream = await download.createReadStream();
    assert.ok(exportStream, `${input.name} exported JSON stream must exist`);
    const exportChunks = [];
    let exportByteCount = 0;
    for await (const chunk of exportStream) {
      exportByteCount += chunk.length;
      assert.ok(exportByteCount <= MAX_JSON, `${input.name} exported JSON exceeds the existing one-megabyte bound`);
      exportChunks.push(chunk);
    }
    assert.ok(exportByteCount > 0, `${input.name} export must contain JSON bytes`);
    assert.deepEqual(JSON.parse(Buffer.concat(exportChunks, exportByteCount).toString('utf8')), human, `${input.name} exported JSON must match the human result`);
    const scripted = await page.evaluate(async name => {
      const example = window.CrystalSolvers.getExample('huckel-pi', name);
      return window.CrystalSolvers.run('huckel-pi', example.input);
    }, input.name);
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId, 'huckel-pi');
    assert.equal(scriptState.hasResult, true);
    assert.deepEqual(scriptState.result, scripted, `${input.name} API state must hold the scripted result`);
    assert.equal(await page.locator('#run-status').getAttribute('data-kind'), 'success', `${input.name} UI status remains successful after the script call`);
    assert.deepEqual(scripted, human, `${input.name} human and script API results must match`);
    const scriptObserved = assertHuckelFusedReference(scripted, fixtureCase, `${input.name} script`);
    check(`huckel-${input.name}-human-script-match-frozen-metrics-coordinates-and-graph`, {
      inputName: input.name, fixtureSha256: huckelFusedFixtureSha256, human: humanObserved, script: scriptObserved,
      humanApiState: { activeSolverId: humanState.activeSolverId, hasResult: humanState.hasResult, result: humanState.result },
      scriptApiState: { activeSolverId: scriptState.activeSolverId, hasResult: scriptState.hasResult, result: scriptState.result },
      humanScriptParity: true, humanStatus, renderedStatus: 'GRAPH · INTERACTIVE 3D', overlayHidden: true, resetCameraEnabled: true, geometryNote,
      exportedBytes: exportByteCount, exportedResultParity: true, suppliedCoordinatesAndEdgesPreserved: true, viewerContained: true,
      screenshot: screenshot.name, screenshotSha256: screenshot.sha256, exportFileName: download.suggestedFilename(),
      analyticMetricScalarCount: 33, exactCountMetricCount: 4, suppliedCoordinateComponents: 30, residualBound: 1e-10,
      modelScope: 'closed-shell pi-only Hückel graph model; schematic supplied points; not a total molecular energy or physical prediction',
    });
  }

  const cancelledByChooser = await page.evaluate(async () => {
    const input = { name: 'chooser-cancel-path', coordinatesAngstrom: Array.from({ length: 32 }, (_, index) => [index * 1.4, 0, 0]),
      conjugationEdges: Array.from({ length: 31 }, (_, index) => [index, index + 1]), electronCount: 32, alphaEv: 0, betaEv: -1 };
    const pending = window.CrystalSolvers.run('huckel-pi', input).then(
      () => ({ state: 'resolved' }), error => ({ state: 'rejected', name: error.name }));
    const select = document.querySelector('#curated-example');
    select.value = 'open-c6-zigzag-chain';
    document.querySelector('#sample-button').click();
    return pending;
  });
  assert.deepEqual(cancelledByChooser, { state: 'rejected', name: 'AbortError' }, 'loading an example must abort an older script run');
  await loadCuratedExample('huckel-pi', chainInput.name, chainInput);
  const chain = await runLoadedHuman('huckel-pi');
  const chainReference = assertHuckelReference(chain, huckelCases['open-c6-zigzag-chain'], 'open-chain changed topology');
  assert.notEqual(chainReference.totalPiEnergyEv, benzeneReference.totalPiEnergyEv, 'changing the conjugation topology must change the model energy');
  assert.equal(await page.locator('#raw-output').textContent(), JSON.stringify(chain, null, 2));
  const chainScript = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('huckel-pi', 'open-c6-zigzag-chain');
    return window.CrystalSolvers.run('huckel-pi', example.input);
  });
  assert.deepEqual(chainScript, chain, 'open-chain human and script examples must return the same result');
  check('huckel-open-c6-chain-matches-full-frozen-spectrum-populations-and-caller-edge-order', {
    ...chainReference, inputName: chainInput.name, topologyChangedEnergy: true, suppliedCoordinatesPreserved: true,
    chooserLoaded: true, humanScriptParity: true, chooserAbortedOlderRun: true,
  });

  await page.locator('#clear-button').click();
  const squareInput = huckelCases['square-c4-frontier-degeneracy-negative'].input;
  await page.locator('#input-json').fill(JSON.stringify(squareInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 45000 });
  const degeneracyStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(degeneracyStatus, /HUCKEL_INPUT_OR_MODEL_REJECTED/u);
  assert.match(degeneracyStatus, /partially occupied degenerate frontier/iu);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(await page.locator('#viewer-status').textContent(), 'NO MODEL');
  check('huckel-square-c4-partial-frontier-degeneracy-is-rejected-without-stale-or-exportable-results', {
    status: degeneracyStatus.slice(0, 320), rawOutputEmpty: true, exportDisabled: true, viewerHasNoModel: true,
  });

  await page.locator('#clear-button').click();
  await page.locator('#input-json').fill(JSON.stringify({ ...benzeneInput, electronCount: 5 }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.match(await page.locator('#run-status').textContent(), /Electron count must be even/u);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  check('huckel-invalid-odd-electron-input-is-visible-and-does-not-create-a-result');

  await page.locator('#clear-button').click();
  const cancelInput = { name: 'cancel-32-site-path', coordinatesAngstrom: Array.from({ length: 32 }, (_, index) => [index * 2, 0, 0]),
    conjugationEdges: Array.from({ length: 31 }, (_, index) => [index, index + 1]), electronCount: 32, alphaEv: 0, betaEv: -1 };
  const pendingHuckel = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('huckel-pi', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, cancelInput);
  assert.equal(pendingHuckel.state, 'rejected'); assert.equal(pendingHuckel.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(await page.locator('#viewer-status').textContent(), 'NO MODEL');
  check('huckel-cancellation-and-clear-remove-worker-results-and-geometry');
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'first-party Hückel worker must not trigger CSP violations');
  check('huckel-first-party-worker-strict-csp-remains-clean');

  const gnmCases = Object.fromEntries(gnmCubeFixture.cases.map(item => [item.input.name, item]));
  const gnmMetric = (result, label) => finite(result.metrics.find(item => item.label === label)?.value, label);
  const expectedContactPairs = input => {
    const pairs = [];
    for (let left = 0; left < input.coordinatesAngstrom.length; left++) {
      for (let right = left + 1; right < input.coordinatesAngstrom.length; right++) {
        const a = input.coordinatesAngstrom[left], b = input.coordinatesAngstrom[right];
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < input.cutoffAngstrom) pairs.push([left, right]);
      }
    }
    return pairs;
  };
  const assertGNMReference = (result, fixtureCase, label) => {
    const { input, reference } = fixtureCase;
    assert.equal(reference.accepted, true);
    const eigenvalues = reference.laplacianEigenvalues.slice(1).map((_, index) => gnmMetric(result, `GNM positive eigenvalue ${index + 1}`));
    assert.equal(eigenvalues.length, input.modeCount, `${label} must return every selected positive eigenvalue`);
    eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - reference.laplacianEigenvalues[index + 1]) <= gnmCubeFixture.protocol.eigenvalueTolerance,
      `${label} eigenvalue ${index + 1} differs from the frozen reference`));
    const fluctuations = reference.dimensionlessFullRelativeFluctuations.map((_, index) => gnmMetric(result, `GNM relative fluctuation site ${index + 1}`));
    fluctuations.forEach((value, index) => assert.ok(Math.abs(value - reference.dimensionlessFullRelativeFluctuations[index]) <= gnmCubeFixture.protocol.relativeFluctuationTolerance,
      `${label} fluctuation at site ${index + 1} differs from the frozen reference`));
    assert.equal(gnmMetric(result, 'Contact count'), reference.contactCount);
    assert.equal(result.network?.edges.length, reference.contactCount);
    assert.deepEqual(result.network?.edges, expectedContactPairs(input), `${label} contact pairs must match the supplied geometry and strict cutoff`);
    assert.deepEqual(result.network?.nodeCoordinatesAngstrom, input.coordinatesAngstrom, `${label} coordinates must remain exactly as supplied`);
    assert.deepEqual(result.network?.nodeLabels, input.coordinatesAngstrom.map((_, index) => `S${index + 1}`));
    assert.deepEqual(result.network?.nodeValues, fluctuations);
    assert.match(result.network?.edgeMeaning || '', /spatial contact.*not a chemical bond/u);
    assert.match(result.network?.coordinatesMeaning || '', /define the spatial contacts and are shown as supplied/u);
    assert.match(result.network?.nodeValueMeaning || '', /not a calibrated B-factor/u);
    assert.equal(result.metrics.find(item => item.label === 'GNM positive eigenvalue 1')?.units, 'dimensionless Kirchhoff eigenvalue');
    assert.equal(result.metrics.find(item => item.label === 'GNM relative fluctuation site 1')?.units, 'relative uncalibrated model value');
    assert.ok(gnmMetric(result, 'Maximum eigenpair residual') <= 1e-9, `${label} eigenpair residual exceeds the frozen numeric tolerance`);
    return { eigenvalues, fluctuations, contactCount: result.network.edges.length };
  };

  const cubeInput = gnmCases['cube-edges-cutoff-4-1'].input;
  await openSolver('first-party-gnm');
  assert.equal(await page.locator('#gnm-correlation-control').isVisible(), true, 'GNM-only correlation selector must be visible on this route');
  assert.equal(await page.locator('#gnm-correlation-reference').inputValue(), '', 'correlation row must default to off');
  const gnmCorrelationHelp = await page.locator('#gnm-correlation-help').textContent();
  assert.match(gnmCorrelationHelp, /signed.*numeric results only/iu, 'live GNM help must explain the signed numeric correlation values');
  assert.match(gnmCorrelationHelp, /3D view continues to show relative fluctuations/iu, 'live GNM help must distinguish the fluctuation visualization');
  const gnmLicenseLink = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await gnmLicenseLink.count(), 1);
  assert.equal(await gnmLicenseLink.evaluate(link => link.href), projectLicenseUrl, 'GNM notice link must resolve to the exact project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), cubeInput, 'GNM UI example must match the frozen four-field cube input');
  await loadCuratedExample('first-party-gnm', 'cube-edges-cutoff-4-1', cubeInput);
  const cubeHuman = await runLoadedHuman('first-party-gnm');
  const cubeValues = assertGNMReference(cubeHuman, gnmCases['cube-edges-cutoff-4-1'], 'cube cutoff 4.1 human input');
  await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
  const [gnmDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(gnmDownload.suggestedFilename(), 'solver-result.json');
  const exportedGnmPath = await gnmDownload.path();
  assert.ok(exportedGnmPath);
  assert.deepEqual(JSON.parse(readFileSync(exportedGnmPath, 'utf8')), cubeHuman, 'downloaded GNM JSON must equal the visible result');
  const cubeScript = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('first-party-gnm', 'cube-edges-cutoff-4-1');
    return window.CrystalSolvers.run('first-party-gnm', example.input);
  });
  assert.deepEqual(cubeScript, cubeHuman, 'GNM human, script, and exported result must agree');
  assert.match(await page.locator('#geometry-note').textContent(), /not a chemical bond.*relative uncalibrated/u);
  const cubeImage = capture('first-party-gnm-cube.png', await page.locator('#viewer-host canvas').first().screenshot());
  const cubeBounds = await page.evaluate(() => {
    const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
    const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
  });
  assert.ok(cubeBounds && cubeBounds.canvas.left >= cubeBounds.frame.left - 1 && cubeBounds.canvas.top >= cubeBounds.frame.top - 1
    && cubeBounds.canvas.right <= cubeBounds.frame.right + 1 && cubeBounds.canvas.bottom <= cubeBounds.frame.bottom + 1,
  'first-party GNM cube must remain inside the visible viewer');
  assert.equal(new Set(cubeHuman.network.nodeLabels).size, 8, 'the cube screenshot must represent eight distinctly labeled sites');
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
  check('first-party-gnm-cube-human-script-export-and-contained-labeled-3d-match-analytic-reference', {
    ...cubeValues, inputName: cubeInput.name, nodeCount: cubeHuman.network.nodeLabels.length,
    suppliedCoordinatesPreserved: true, contactsAreSpatialNotChemicalBonds: true,
    screenshot: cubeImage.name, screenshotSha256: cubeImage.sha256, viewerContained: true,
    exportFileName: gnmDownload.suggestedFilename(), fixtureSha256: gnmCubeFixtureSha256,
  });

  const fullCorrelationCase = gnmCorrelationFixture.cases.find(item => item.input.name === 'correlation-cube-edges-modes6');
  assert.ok(fullCorrelationCase);
  const assertCorrelationRow = (result, referenceCase, baseline, referenceSite, label) => {
    const exactRow = referenceCase.normalizedCorrelationExact[referenceSite - 1];
    const siteCount = referenceCase.input.coordinatesAngstrom.length;
    assert.equal(gnmMetric(result, 'GNM correlation reference site'), referenceSite, `${label} reference site metric`);
    assert.equal(result.metrics.length, baseline.metrics.length + 1 + siteCount,
      `${label} must append exactly one reference index and one numeric value per site`);
    let maxCorrelationError = 0, maxCovarianceError = 0;
    const row = exactRow.map((exact, site) => {
      const metricLabel = `GNM normalized correlation site ${referenceSite} to site ${site + 1}`;
      const value = gnmMetric(result, metricLabel);
      assert.equal(result.metrics.find(item => item.label === metricLabel)?.units, 'dimensionless selected-mode correlation');
      const expected = rationalNumber(exact);
      const correlationError = Math.abs(value - expected);
      maxCorrelationError = Math.max(maxCorrelationError, correlationError);
      assert.ok(correlationError <= gnmCorrelationFixture.tolerances.absoluteNormalizedCorrelation,
        `${label} ${metricLabel} differs from frozen rational row: ${value} vs ${expected}`);
      const expectedCovariance = rationalNumber(referenceCase.covarianceExact[referenceSite - 1][site]);
      const actualCovariance = value * Math.sqrt(baseline.network.nodeValues[referenceSite - 1] * baseline.network.nodeValues[site]);
      const covarianceError = Math.abs(actualCovariance - expectedCovariance);
      maxCovarianceError = Math.max(maxCovarianceError, covarianceError);
      assert.ok(covarianceError <= gnmCorrelationFixture.tolerances.absoluteCovariance,
        `${label} derived covariance(${referenceSite - 1},${site}) exceeds frozen tolerance: ${covarianceError}`);
      return value;
    });
    assert.deepEqual(result.network, baseline.network, `${label} must preserve geometry and fluctuation-based view values`);
    assert.match(result.provenance.correlationInterpretation, /scalar.*not.*directions.*trajectories/u);
    return { values: row, maxCorrelationError, maxCovarianceError };
  };
  const remainingScriptCases = gnmCorrelationFixture.cases.filter(item => item !== fullCorrelationCase);
  const remainingRows = [];
  let maxScriptCorrelationError = 0, maxScriptCovarianceError = 0;
  for (const referenceCase of remainingScriptCases) {
    const baseline = await page.evaluate(input => window.CrystalSolvers.run('first-party-gnm', input), referenceCase.input);
    const result = await page.evaluate(input => window.CrystalSolvers.run('first-party-gnm', {
      ...input, correlationReferenceSite: 1,
    }), referenceCase.input);
    const compared = assertCorrelationRow(result, referenceCase, baseline, 1, `${referenceCase.input.name} script row`);
    maxScriptCorrelationError = Math.max(maxScriptCorrelationError, compared.maxCorrelationError);
    maxScriptCovarianceError = Math.max(maxScriptCovarianceError, compared.maxCovarianceError);
    remainingRows.push({ caseName: referenceCase.input.name, referenceSite: 1, normalizedCorrelations: compared.values });
  }
  check('first-party-gnm-script-correlation-rows-cover-remaining-frozen-cases-and-derived-covariances', {
    fixtureSha256: gnmCorrelationFixtureSha256, cases: remainingRows,
    maxAbsoluteCorrelationError: maxScriptCorrelationError, maxAbsoluteDerivedCovarianceError: maxScriptCovarianceError,
    caseCount: remainingScriptCases.length, rowsCompared: remainingScriptCases.length, valuesCompared: remainingScriptCases.length * 8,
  });
  await page.locator('#input-json').fill(JSON.stringify(fullCorrelationCase.input));
  const correlationBaseline = await runLoadedHuman('first-party-gnm');
  const assertGnmOutputCleared = async label => {
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', `${label}: stale raw output must clear`);
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u, `${label}: metrics must clear`);
    assert.equal(await page.locator('#export-button').isDisabled(), true, `${label}: stale export must disable`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${label}: geometry must clear`);
    assert.equal(await page.evaluate(() => window.CrystalSolvers.getState().hasResult), false, `${label}: script state must clear`);
  };
  const gnmCorrelationSelect = page.locator('#gnm-correlation-reference');
  await gnmCorrelationSelect.selectOption('1');
  assert.equal(JSON.parse(await page.locator('#input-json').inputValue()).correlationReferenceSite, 1);
  await assertGnmOutputCleared('selecting S1');
  const correlationS1Human = await runLoadedHuman('first-party-gnm');
  const correlationS1 = assertCorrelationRow(correlationS1Human, fullCorrelationCase, correlationBaseline, 1, 'human S1 row').values;
  const [correlationDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  const correlationDownloadPath = await correlationDownload.path();
  assert.ok(correlationDownloadPath, 'GNM correlation export must have a bounded downloadable file');
  assert.deepEqual(JSON.parse(readFileSync(correlationDownloadPath, 'utf8')), correlationS1Human,
    'correlation JSON export must equal the visible human result');
  const correlationS1Script = await page.evaluate(async () => {
    const input = JSON.parse(document.querySelector('#input-json').value);
    return window.CrystalSolvers.run('first-party-gnm', input);
  });
  assert.deepEqual(correlationS1Script, correlationS1Human, 'human, script, and export S1 rows must match exactly');

  await gnmCorrelationSelect.selectOption('8');
  assert.equal(JSON.parse(await page.locator('#input-json').inputValue()).correlationReferenceSite, 8);
  await assertGnmOutputCleared('selecting S8');
  const correlationS8Human = await runLoadedHuman('first-party-gnm');
  const correlationS8 = assertCorrelationRow(correlationS8Human, fullCorrelationCase, correlationBaseline, 8, 'human S8 row').values;
  const correlationS8Script = await page.evaluate(async () => {
    const input = JSON.parse(document.querySelector('#input-json').value);
    return window.CrystalSolvers.run('first-party-gnm', input);
  });
  assert.deepEqual(correlationS8Script, correlationS8Human, 'human and script S8 rows must match exactly');
  check('first-party-gnm-human-reference-row-selection-matches-frozen-correlations-and-preserves-fluctuation-view', {
    referenceCase: fullCorrelationCase.input.name, fixtureSha256: gnmCorrelationFixtureSha256,
    s1NormalizedCorrelations: correlationS1, s8NormalizedCorrelations: correlationS8,
    fullRowHumanScriptParity: true, exportMatchesHuman: true, geometryAndFluctuationsUnchanged: true,
    oneBasedReferenceMetric: true, correlationsAreNumericMetricsOnly: true, liveHelpPreservesNumericVersus3DMeaning: true,
  });

  await gnmCorrelationSelect.selectOption('');
  const restoredInput = JSON.parse(await page.locator('#input-json').inputValue());
  assert.deepEqual(restoredInput, fullCorrelationCase.input, 'No correlation row removes only the optional field and restores the four-field input');
  await assertGnmOutputCleared('selecting No correlation row');
  const restoredFourFieldResult = await runLoadedHuman('first-party-gnm');
  assert.deepEqual(restoredFourFieldResult, correlationBaseline, 'No correlation row must restore exact four-field output');
  check('first-party-gnm-reference-choice-clears-result-and-no-row-restores-four-field-output', {
    fourFieldInputRestored: true, resultDeepEqualToFourFieldBaseline: true, selectionClearedOldOutput: true,
  });

  const changedCutoff = gnmCases['cube-distance-1-or-2-cutoff-5-5'].input;
  await loadCuratedExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5', changedCutoff);
  assert.equal(await gnmCorrelationSelect.inputValue(), '', 'loading a curated GNM example resets the optional reference selector');
  const cutoff55 = await runLoadedHuman('first-party-gnm');
  const cutoff55Values = assertGNMReference(cutoff55, gnmCases['cube-distance-1-or-2-cutoff-5-5'], 'cube cutoff 5.5 changed input');
  assert.notDeepEqual(cutoff55.network.edges, cubeHuman.network.edges, 'changing the cutoff must change the contact graph');
  const cutoff55Script = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5');
    return window.CrystalSolvers.run('first-party-gnm', example.input);
  });
  assert.deepEqual(cutoff55Script, cutoff55, 'GNM cutoff 5.5 human and script examples must return the same result');
  check('first-party-gnm-changed-cutoff-matches-24-contact-spectrum-and-fluctuation-reference', {
    ...cutoff55Values, inputName: changedCutoff.name, changedInputResponse: true, chooserLoaded: true,
    humanScriptParity: true, fixtureSha256: gnmCubeFixtureSha256,
  });

  const expectGnmUiError = async (input, pattern, label) => {
    await page.locator('#clear-button').click();
    await page.locator('#input-json').fill(JSON.stringify(input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.match(status, pattern, label);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', `${label}: rejected request must not leave stale output`);
    assert.equal(await page.locator('#export-button').isDisabled(), true, `${label}: rejected request must not be exportable`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${label}: rejected request must clear geometry`);
    return status;
  };
  const disconnectedStatus = await expectGnmUiError(gnmCases['cube-disconnected-cutoff-3-0'].input, /connected/u, 'disconnected graph must be rejected');
  check('first-party-gnm-disconnected-graph-rejects-and-clears-result-export-and-viewer', { status: disconnectedStatus.slice(0, 280) });
  const partialStatus = await expectGnmUiError(gnmCases['cube-partial-degenerate-selected-mode-1'].input, /split a degenerate/u, 'partial degenerate selection must be rejected');
  check('first-party-gnm-partial-degenerate-mode-selection-rejects-without-stale-result', { status: partialStatus.slice(0, 280) });
  const invalidStatus = await expectGnmUiError({ ...cubeInput, unexpected: true }, /exactly/u, 'GNM input must enforce the exact four-field contract');
  check('first-party-gnm-invalid-four-field-input-is-visible-and-does-not-leave-output', { status: invalidStatus.slice(0, 280) });

  await page.locator('#input-json').fill(JSON.stringify({ ...cubeInput, correlationReferenceSite: 1 }));
  await runLoadedHuman('first-party-gnm');
  const zeroVarianceInput = {
    name: 'path-three-single-mode-zero-variance', coordinatesAngstrom: [[0, 0, 0], [1.5, 0, 0], [3, 0, 0]],
    cutoffAngstrom: 2, modeCount: 1, correlationReferenceSite: 1,
  };
  await page.locator('#input-json').fill(JSON.stringify(zeroVarianceInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const zeroVarianceStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(zeroVarianceStatus, /positive selected-mode variance/u);
  await assertGnmOutputCleared('requested zero-variance row without manual clear');

  await page.locator('#input-json').fill(JSON.stringify(cubeInput));
  await runLoadedHuman('first-party-gnm');
  const invalidCorrelationInput = { ...cubeInput, correlationReferenceSite: 9 };
  await page.locator('#input-json').fill(JSON.stringify(invalidCorrelationInput));
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), invalidCorrelationInput,
    'manual invalid reference input must not be silently coerced or dropped');
  assert.equal(await gnmCorrelationSelect.inputValue(), '__invalid-current-reference__', 'invalid JSON field must be represented honestly in the selector');
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const invalidCorrelationStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(invalidCorrelationStatus, /Correlation reference site/u);
  await assertGnmOutputCleared('out-of-range reference without manual clear');
  check('first-party-gnm-requested-zero-variance-and-invalid-reference-clear-without-manual-clear', {
    zeroVarianceStatus: zeroVarianceStatus.slice(0, 240), invalidReferenceStatus: invalidCorrelationStatus.slice(0, 240),
    priorPositiveResultWasCleared: true, invalidReferencePreservedUntilRun: true,
  });
  const malformedGnmJson = '{"coordinatesAngstrom":';
  await page.locator('#input-json').fill(malformedGnmJson);
  assert.equal(await page.locator('#input-json').inputValue(), malformedGnmJson, 'malformed manual JSON must remain untouched');
  assert.equal(await gnmCorrelationSelect.isDisabled(), true, 'selector must disable when the JSON cannot be parsed');
  assert.match(await page.locator('#gnm-correlation-help').textContent(), /Selector unavailable/u);
  check('first-party-gnm-malformed-manual-json-disables-selector-without-rewrite');

  await page.locator('#clear-button').click();
  const cancelGnmInput = { name: 'cancel-bounded-64-site-path',
    coordinatesAngstrom: Array.from({ length: 64 }, (_, index) => [index * 3, 0, 0]), cutoffAngstrom: 3.1, modeCount: 63 };
  const pendingGnm = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-gnm', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, cancelGnmInput);
  assert.equal(pendingGnm.state, 'rejected'); assert.equal(pendingGnm.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-gnm-cancel-and-clear-abort-worker-and-remove-result-and-geometry');

  const oneCrnHuman = await runHuman(gnm1crnInput);
  assert.deepEqual(oneCrnHuman.network.nodeCoordinatesAngstrom, gnm1crnInput.coordinatesAngstrom, '1CRN input coordinates must be preserved');
  assert.equal(oneCrnHuman.network.edges.length, gnm1crnReference.contactCount);
  assert.equal(gnmMetric(oneCrnHuman, 'Contact count'), 186);
  const oneCrnEdges = gnm1crnReference.contactPairsResidueNumbers.map(([left, right]) => [left - 1, right - 1]);
  assert.deepEqual(oneCrnHuman.network.edges, oneCrnEdges, 'all 186 spatial contacts must match the frozen one-based pairs');
  const oneCrnSpectrum = oneCrnHuman.metrics.filter(item => /^GNM positive eigenvalue \d+$/u.test(item.label)).map(item => item.value);
  assert.equal(oneCrnSpectrum.length, 45, '1CRN must return its full positive Laplacian spectrum');
  assert.ok(oneCrnSpectrum.every(value => Number.isFinite(value) && value > 0));
  assert.ok(Math.abs(oneCrnSpectrum.reduce((sum, value) => sum + value, 0) - 372) < 1e-8, '1CRN spectrum trace must equal twice the 186-contact count');
  const oneCrnDegrees = Array(46).fill(0);
  for (const [left, right] of oneCrnEdges) { oneCrnDegrees[left]++; oneCrnDegrees[right]++; }
  const oneCrnExpectedTraceSquared = oneCrnDegrees.reduce((sum, degree) => sum + degree * degree, 0) + 372;
  assert.ok(Math.abs(oneCrnSpectrum.reduce((sum, value) => sum + value * value, 0) - oneCrnExpectedTraceSquared) < 1e-7,
    '1CRN squared-spectrum trace must match the frozen graph degree invariant');
  const oneCrnExpectedFluctuations = gnm1crnReference.relativeFluctuationReference.map(row => row.value);
  const oneCrnActualFluctuations = gnm1crnInput.coordinatesAngstrom.map((_, index) => gnmMetric(oneCrnHuman, `GNM relative fluctuation site ${index + 1}`));
  for (let index = 0; index < oneCrnExpectedFluctuations.length; index++) {
    const relativeError = Math.abs(oneCrnActualFluctuations[index] - oneCrnExpectedFluctuations[index]) / Math.abs(oneCrnExpectedFluctuations[index]);
    assert.ok(relativeError <= gnm1crnReference.relativeFluctuationComparisonTolerance,
      `previously exposed 1CRN site ${index + 1} relative fluctuation ${relativeError} exceeds frozen tolerance`);
  }
  check('first-party-gnm-prior-1crn-regression-matches-contact-set-full-spectrum-invariants-and-frozen-fluctuations', {
    inputName: gnm1crnInput.name, nodeCount: 46, contactCount: 186, positiveEigenvalueCount: oneCrnSpectrum.length,
    contactPairsZeroBased: oneCrnHuman.network.edges, positiveEigenvalues: oneCrnSpectrum,
    relativeFluctuations: oneCrnActualFluctuations,
    spectrumTrace: oneCrnSpectrum.reduce((sum, value) => sum + value, 0), spectrumSquaredTrace: oneCrnSpectrum.reduce((sum, value) => sum + value * value, 0),
    maximumRelativeFluctuationError: Math.max(...oneCrnActualFluctuations.map((value, index) => Math.abs(value - oneCrnExpectedFluctuations[index]) / Math.abs(oneCrnExpectedFluctuations[index]))),
    tolerance: gnm1crnReference.relativeFluctuationComparisonTolerance, inputFixtureSha256: gnm1crnInputSha256,
    referenceFixtureSha256: gnm1crnReferenceSha256, priorRegressionOnly: true,
  });
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'first-party GNM module workers must not trigger CSP violations');
  check('first-party-gnm-same-origin-worker-strict-csp-remains-clean');

  const anmCases = Object.fromEntries([...anmFixture.positiveCases, ...anmFixture.negativeCases].map(item => [item.input.name, item]));
  const anmMetric = (result, label) => finite(result.metrics.find(item => item.label === label)?.value, label);
  const assertAnmReference = (result, fixtureCase, label) => {
    const { input, expected } = fixtureCase;
    assert.deepEqual(Object.keys(input).sort(), [...anmFixture.inputsExactlyFiveFields].sort(), `${label} must use the exact five-field contract`);
    const eigenvalues = expected.positiveEigenvalues.map((_, index) => anmMetric(result, `ANM positive eigenvalue ${index + 1}`));
    eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - expected.positiveEigenvalues[index]) <= anmFixture.tolerances.positiveEigenvaluesAbsolute,
      `${label} eigenvalue ${index + 1} differs from the frozen analytical reference`));
    const fluctuations = expected.relativeFluctuations.map((_, index) => anmMetric(result, `ANM relative fluctuation site ${index + 1}`));
    fluctuations.forEach((value, index) => assert.ok(Math.abs(value - expected.relativeFluctuations[index]) <= anmFixture.tolerances.relativeFluctuationsAbsolute,
      `${label} site ${index + 1} differs from the frozen relative fluctuation reference`));
    assert.equal(anmMetric(result, 'Contact count'), expected.contacts.length);
    assert.equal(anmMetric(result, 'Rigid zero mode count'), expected.zeroModeCount);
    assert.equal(anmMetric(result, 'Selected positive mode count'), input.modeCount);
    assert.deepEqual(result.network?.edges, expected.contacts, `${label} must expose the exact distance-defined contacts`);
    assert.deepEqual(result.network?.nodeCoordinatesAngstrom, input.coordinatesAngstrom, `${label} must preserve supplied Angstrom coordinates`);
    assert.deepEqual(result.network?.nodeLabels, input.coordinatesAngstrom.map((_, index) => `S${index + 1}`));
    assert.deepEqual(result.network?.nodeValues, fluctuations);
    assert.match(result.network?.edgeMeaning || '', /central-force contact.*not a chemical bond/u);
    assert.match(result.network?.coordinatesMeaning || '', /define contact inclusion, central-force unit directions, and display positions; geometry is not optimized/u);
    assert.match(result.network?.nodeValueMeaning || '', /relative uncalibrated.*not a calibrated B-factor/u);
    assert.match(result.provenance?.limits || '', /not an nmaJS fallback or repair/u);
    assert.match(result.provenance?.limits || '', /No atomistic energy, molecular dynamics, mass-weighted frequencies/u);
    assert.equal(result.metrics.find(item => item.label === 'ANM positive eigenvalue 1')?.units, 'arbitrary model spring-scale units');
    assert.equal(result.metrics.find(item => item.label === 'ANM relative fluctuation site 1')?.units, 'relative uncalibrated model value');
    assert.ok(anmMetric(result, 'Maximum eigenpair residual') <= 1e-9, `${label} eigenpair residual exceeds the numerical sanity bound`);
    return { eigenvalues, fluctuations, contactCount: expected.contacts.length, zeroModeCount: expected.zeroModeCount };
  };
  const anmInput = anmCases['anm-tetrahedron-full-gamma1'].input;
  await openSolver('first-party-anm');
  const anmLicenseLink = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await anmLicenseLink.count(), 1);
  assert.equal(await anmLicenseLink.evaluate(link => link.href), projectLicenseUrl, 'ANM license notice must resolve to the project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), anmInput, 'ANM page default must match the frozen five-field reference input');
  await loadCuratedExample('first-party-anm', 'anm-tetrahedron-full-gamma1', anmInput);
  const anmHuman = await runLoadedHuman('first-party-anm');
  const anmValues = assertAnmReference(anmHuman, anmCases['anm-tetrahedron-full-gamma1'], 'tetrahedron gamma 1 human input');
  await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
  const [anmDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(anmDownload.suggestedFilename(), 'solver-result.json');
  const exportedAnmPath = await anmDownload.path();
  assert.ok(exportedAnmPath);
  assert.deepEqual(JSON.parse(readFileSync(exportedAnmPath, 'utf8')), anmHuman, 'downloaded ANM JSON must equal the visible result');
  const anmScript = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('first-party-anm', 'anm-tetrahedron-full-gamma1');
    return window.CrystalSolvers.run('first-party-anm', example.input);
  });
  assert.deepEqual(anmScript, anmHuman, 'ANM human, script, and exported result must agree');
  const anmGeometryNote = await page.locator('#geometry-note').textContent();
  assert.match(anmGeometryNote, /central-force contact/u);
  assert.match(anmGeometryNote, /relative uncalibrated/u);
  assert.match(anmGeometryNote, /not a chemical bond/u);
  const anmImage = capture('first-party-anm-tetrahedron.png', await page.locator('#viewer-host canvas').first().screenshot());
  const anmBounds = await page.evaluate(() => {
    const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
    const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
  });
  assert.ok(anmBounds && anmBounds.canvas.left >= anmBounds.frame.left - 1 && anmBounds.canvas.top >= anmBounds.frame.top - 1
    && anmBounds.canvas.right <= anmBounds.frame.right + 1 && anmBounds.canvas.bottom <= anmBounds.frame.bottom + 1,
  'ANM tetrahedron screenshot must remain inside the visible viewer');
  assert.equal(anmHuman.network.nodeLabels.length, 4);
  assert.equal(new Set(anmHuman.network.nodeLabels).size, 4, 'ANM screenshot must contain four distinct site labels');
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
  check('first-party-anm-tetrahedron-human-script-export-and-contained-labeled-3d-match-frozen-reference', {
    ...anmValues, inputName: anmInput.name, positiveEigenvalues: anmValues.eigenvalues, relativeFluctuations: anmValues.fluctuations,
    suppliedCoordinatesPreserved: true, nodeLabels: anmHuman.network.nodeLabels, screenshot: anmImage.name,
    screenshotSha256: anmImage.sha256, viewerContained: true, exportFileName: anmDownload.suggestedFilename(), fixtureSha256: anmFixtureSha256,
  });

  const gamma2Input = anmCases['anm-tetrahedron-full-gamma2'].input;
  await loadCuratedExample('first-party-anm', 'anm-tetrahedron-full-gamma2', gamma2Input);
  const gamma2 = await runLoadedHuman('first-party-anm');
  const gamma2Values = assertAnmReference(gamma2, anmCases['anm-tetrahedron-full-gamma2'], 'tetrahedron gamma 2 script input');
  gamma2Values.eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - 2 * anmValues.eigenvalues[index]) <= anmFixture.tolerances.positiveEigenvaluesAbsolute));
  gamma2Values.fluctuations.forEach((value, index) => assert.ok(Math.abs(value - anmValues.fluctuations[index] / 2) <= anmFixture.tolerances.relativeFluctuationsAbsolute));
  assert.notDeepEqual(gamma2Values.eigenvalues, anmValues.eigenvalues, 'changing springScale must change eigenvalues');
  const gamma2Script = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('first-party-anm', 'anm-tetrahedron-full-gamma2');
    return window.CrystalSolvers.run('first-party-anm', example.input);
  });
  assert.deepEqual(gamma2Script, gamma2, 'ANM gamma 2 human and script examples must return the same result');
  check('first-party-anm-gamma2-matches-double-spectrum-and-half-fluctuation-reference', {
    inputName: gamma2Input.name, positiveEigenvalues: gamma2Values.eigenvalues, relativeFluctuations: gamma2Values.fluctuations,
    eigenvaluesDoubled: true, fluctuationsHalved: true, chooserLoaded: true, humanScriptParity: true, fixtureSha256: anmFixtureSha256,
  });

  const expectAnmUiError = async (input, pattern, label) => {
    await page.locator('#clear-button').click();
    await page.locator('#input-json').fill(JSON.stringify(input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.match(status, pattern, label);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', `${label}: rejected request must not leave stale output`);
    assert.equal(await page.locator('#export-button').isDisabled(), true, `${label}: rejected request must not be exportable`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${label}: rejected request must clear geometry`);
    return status;
  };
  const partialAnmStatus = await expectAnmUiError(anmCases['anm-tetrahedron-partial-degenerate-mode'].input, /split a degenerate/u,
    'ANM mode selection must reject partial degeneracy');
  const disconnectedAnmStatus = await expectAnmUiError(anmCases['anm-tetrahedron-disconnected-cutoff'].input, /connected/u,
    'ANM must reject a disconnected graph');
  const planarAnmStatus = await expectAnmUiError(anmCases['anm-planar-k4-extra-zero-mode'].input, /exactly 6 rigid zero modes/u,
    'ANM must reject the planar K4 extra zero mode');
  const malformedAnmStatus = await expectAnmUiError({ ...anmInput, unexpected: true }, /exactly/u,
    'ANM input must enforce the exact five-field contract');
  check('first-party-anm-disconnected-planar-extra-mode-and-partial-degeneracy-reject-without-stale-output', {
    partialStatus: partialAnmStatus.slice(0, 280), disconnectedStatus: disconnectedAnmStatus.slice(0, 280),
    planarStatus: planarAnmStatus.slice(0, 280), malformedStatus: malformedAnmStatus.slice(0, 280),
    outputClearedForEach: true, exportDisabledForEach: true, viewerClearedForEach: true,
  });

  await page.locator('#clear-button').click();
  const cancelAnmInput = { name: 'cancel-bounded-20-site-path',
    coordinatesAngstrom: Array.from({ length: 20 }, (_, index) => [index * 2, 0, 0]), cutoffAngstrom: 2.1, modeCount: 54, springScale: 1 };
  const pendingAnm = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-anm', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, cancelAnmInput);
  assert.equal(pendingAnm.state, 'rejected'); assert.equal(pendingAnm.name, 'AbortError');
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-anm-cancel-and-clear-remove-worker-result-and-geometry');
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'first-party ANM module worker must not trigger CSP violations');
  check('first-party-anm-same-origin-worker-strict-csp-remains-clean');

  const massWeightedAnmCases = [{"id":"mass-anm-tetrahedron-unit-full","input":{"name":"mass-anm-tetrahedron-unit-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[1,1,1,1]},"expectedMetrics":[{"label":"Site count","value":4,"units":"supplied sites","exact":"4"},{"label":"Contact count","value":6,"units":"undirected spatial contacts","exact":"6"},{"label":"Rigid zero mode count","value":6,"units":"three translations and three rotations","exact":"6"},{"label":"Selected positive mode count","value":6,"units":"modes","exact":"6"},{"label":"Mass-weighted ANM positive eigenvalue 1","value":1.0,"units":"arbitrary spring-scale per relative-mass units","exact":"1","decimal100":"1"},{"label":"Mass-weighted ANM positive eigenvalue 2","value":1.0,"units":"arbitrary spring-scale per relative-mass units","exact":"1","decimal100":"1"},{"label":"Mass-weighted ANM positive eigenvalue 3","value":2.0,"units":"arbitrary spring-scale per relative-mass units","exact":"2","decimal100":"2"},{"label":"Mass-weighted ANM positive eigenvalue 4","value":2.0,"units":"arbitrary spring-scale per relative-mass units","exact":"2","decimal100":"2"},{"label":"Mass-weighted ANM positive eigenvalue 5","value":2.0,"units":"arbitrary spring-scale per relative-mass units","exact":"2","decimal100":"2"},{"label":"Mass-weighted ANM positive eigenvalue 6","value":4.0,"units":"arbitrary spring-scale per relative-mass units","exact":"4","decimal100":"4"},{"label":"Relative model angular-frequency factor 1","value":1.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1)","decimal100":"1"},{"label":"Relative model angular-frequency factor 2","value":1.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1)","decimal100":"1"},{"label":"Relative model angular-frequency factor 3","value":1.4142135623730951,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(2)","decimal100":"1.414213562373095048801688724209698078569671875376948073176679737990732478462107038850387534327641573"},{"label":"Relative model angular-frequency factor 4","value":1.4142135623730951,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(2)","decimal100":"1.414213562373095048801688724209698078569671875376948073176679737990732478462107038850387534327641573"},{"label":"Relative model angular-frequency factor 5","value":1.4142135623730951,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(2)","decimal100":"1.414213562373095048801688724209698078569671875376948073176679737990732478462107038850387534327641573"},{"label":"Relative model angular-frequency factor 6","value":2.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4)","decimal100":"2"}],"expectedFullResultMetricCount":17,"expectedNetwork":{"nodeCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"nodeLabels":["S1","S2","S3","S4"],"edges":[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]],"nodeValues":null},"residualDiagnostic":{"label":"Maximum mass-weighted eigenpair residual","units":"spring-scaled mass-weighted Hessian (2-norm)","finite":true,"nonnegative":true,"bound":"1e-9*max(1,springScale*||D0||infinity)","includedInExpectedMetrics":false,"includedInReferenceComparisonTotals":false,"upperBoundExact":"1/250000000","upperBound":4e-09}},{"id":"mass-anm-tetrahedron-uniform4-full","input":{"name":"mass-anm-tetrahedron-uniform4-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,4,4,4]},"expectedMetrics":[{"label":"Site count","value":4,"units":"supplied sites","exact":"4"},{"label":"Contact count","value":6,"units":"undirected spatial contacts","exact":"6"},{"label":"Rigid zero mode count","value":6,"units":"three translations and three rotations","exact":"6"},{"label":"Selected positive mode count","value":6,"units":"modes","exact":"6"},{"label":"Mass-weighted ANM positive eigenvalue 1","value":0.25,"units":"arbitrary spring-scale per relative-mass units","exact":"1/4","decimal100":"0.25"},{"label":"Mass-weighted ANM positive eigenvalue 2","value":0.25,"units":"arbitrary spring-scale per relative-mass units","exact":"1/4","decimal100":"0.25"},{"label":"Mass-weighted ANM positive eigenvalue 3","value":0.5,"units":"arbitrary spring-scale per relative-mass units","exact":"1/2","decimal100":"0.5"},{"label":"Mass-weighted ANM positive eigenvalue 4","value":0.5,"units":"arbitrary spring-scale per relative-mass units","exact":"1/2","decimal100":"0.5"},{"label":"Mass-weighted ANM positive eigenvalue 5","value":0.5,"units":"arbitrary spring-scale per relative-mass units","exact":"1/2","decimal100":"0.5"},{"label":"Mass-weighted ANM positive eigenvalue 6","value":1.0,"units":"arbitrary spring-scale per relative-mass units","exact":"1","decimal100":"1"},{"label":"Relative model angular-frequency factor 1","value":0.5,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1/4)","decimal100":"0.5"},{"label":"Relative model angular-frequency factor 2","value":0.5,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1/4)","decimal100":"0.5"},{"label":"Relative model angular-frequency factor 3","value":0.7071067811865476,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1/2)","decimal100":"0.7071067811865475244008443621048490392848359376884740365883398689953662392310535194251937671638207864"},{"label":"Relative model angular-frequency factor 4","value":0.7071067811865476,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1/2)","decimal100":"0.7071067811865475244008443621048490392848359376884740365883398689953662392310535194251937671638207864"},{"label":"Relative model angular-frequency factor 5","value":0.7071067811865476,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1/2)","decimal100":"0.7071067811865475244008443621048490392848359376884740365883398689953662392310535194251937671638207864"},{"label":"Relative model angular-frequency factor 6","value":1.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1)","decimal100":"1"}],"expectedFullResultMetricCount":17,"expectedNetwork":{"nodeCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"nodeLabels":["S1","S2","S3","S4"],"edges":[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]],"nodeValues":null},"residualDiagnostic":{"label":"Maximum mass-weighted eigenpair residual","units":"spring-scaled mass-weighted Hessian (2-norm)","finite":true,"nonnegative":true,"bound":"1e-9*max(1,springScale*||D0||infinity)","includedInExpectedMetrics":false,"includedInReferenceComparisonTotals":false,"upperBoundExact":"1/1000000000","upperBound":1e-09}},{"id":"mass-anm-tetrahedron-heavy-apex-full","input":{"name":"mass-anm-tetrahedron-heavy-apex-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,1,1,1]},"expectedMetrics":[{"label":"Site count","value":4,"units":"supplied sites","exact":"4"},{"label":"Contact count","value":6,"units":"undirected spatial contacts","exact":"6"},{"label":"Rigid zero mode count","value":6,"units":"three translations and three rotations","exact":"6"},{"label":"Selected positive mode count","value":6,"units":"modes","exact":"6"},{"label":"Mass-weighted ANM positive eigenvalue 1","value":0.7784997659176544,"units":"arbitrary spring-scale per relative-mass units","exact":"(21-sqrt(73))/16","decimal100":"0.7784997659176543020080219796100183478378465419041698598807092966392719487920438511824392481183119106"},{"label":"Mass-weighted ANM positive eigenvalue 2","value":0.7784997659176544,"units":"arbitrary spring-scale per relative-mass units","exact":"(21-sqrt(73))/16","decimal100":"0.7784997659176543020080219796100183478378465419041698598807092966392719487920438511824392481183119106"},{"label":"Mass-weighted ANM positive eigenvalue 3","value":1.0,"units":"arbitrary spring-scale per relative-mass units","exact":"1","decimal100":"1"},{"label":"Mass-weighted ANM positive eigenvalue 4","value":1.8465002340823458,"units":"arbitrary spring-scale per relative-mass units","exact":"(21+sqrt(73))/16","decimal100":"1.846500234082345697991978020389981652162153458095830140119290703360728051207956148817560751881688089"},{"label":"Mass-weighted ANM positive eigenvalue 5","value":1.8465002340823458,"units":"arbitrary spring-scale per relative-mass units","exact":"(21+sqrt(73))/16","decimal100":"1.846500234082345697991978020389981652162153458095830140119290703360728051207956148817560751881688089"},{"label":"Mass-weighted ANM positive eigenvalue 6","value":3.5,"units":"arbitrary spring-scale per relative-mass units","exact":"7/2","decimal100":"3.5"},{"label":"Relative model angular-frequency factor 1","value":0.8823263375405125,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21-sqrt(73))/16)","decimal100":"0.8823263375405124457459486872393741232688706891872178625175689782058839289086518718118066153484305278"},{"label":"Relative model angular-frequency factor 2","value":0.8823263375405125,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21-sqrt(73))/16)","decimal100":"0.8823263375405124457459486872393741232688706891872178625175689782058839289086518718118066153484305278"},{"label":"Relative model angular-frequency factor 3","value":1.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(1)","decimal100":"1"},{"label":"Relative model angular-frequency factor 4","value":1.3588599023013173,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21+sqrt(73))/16)","decimal100":"1.358859902301317336943976540580476913050691871408855932456475292059722548676024433092019168777135907"},{"label":"Relative model angular-frequency factor 5","value":1.3588599023013173,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21+sqrt(73))/16)","decimal100":"1.358859902301317336943976540580476913050691871408855932456475292059722548676024433092019168777135907"},{"label":"Relative model angular-frequency factor 6","value":1.8708286933869707,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(7/2)","decimal100":"1.870828693386970692791874366158274650878009903889363473151872733660017578153469513988404947597189786"}],"expectedFullResultMetricCount":17,"expectedNetwork":{"nodeCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"nodeLabels":["S1","S2","S3","S4"],"edges":[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]],"nodeValues":null},"residualDiagnostic":{"label":"Maximum mass-weighted eigenpair residual","units":"spring-scaled mass-weighted Hessian (2-norm)","finite":true,"nonnegative":true,"bound":"1e-9*max(1,springScale*||D0||infinity)","includedInExpectedMetrics":false,"includedInReferenceComparisonTotals":false,"upperBoundExact":"1/250000000","upperBound":4e-09}},{"id":"mass-anm-tetrahedron-heavy-apex-lowest-pair","input":{"name":"mass-anm-tetrahedron-heavy-apex-lowest-pair","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":2,"springScale":1,"relativeMasses":[4,1,1,1]},"expectedMetrics":[{"label":"Site count","value":4,"units":"supplied sites","exact":"4"},{"label":"Contact count","value":6,"units":"undirected spatial contacts","exact":"6"},{"label":"Rigid zero mode count","value":6,"units":"three translations and three rotations","exact":"6"},{"label":"Selected positive mode count","value":2,"units":"modes","exact":"2"},{"label":"Mass-weighted ANM positive eigenvalue 1","value":0.7784997659176544,"units":"arbitrary spring-scale per relative-mass units","exact":"(21-sqrt(73))/16","decimal100":"0.7784997659176543020080219796100183478378465419041698598807092966392719487920438511824392481183119106"},{"label":"Mass-weighted ANM positive eigenvalue 2","value":0.7784997659176544,"units":"arbitrary spring-scale per relative-mass units","exact":"(21-sqrt(73))/16","decimal100":"0.7784997659176543020080219796100183478378465419041698598807092966392719487920438511824392481183119106"},{"label":"Relative model angular-frequency factor 1","value":0.8823263375405125,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21-sqrt(73))/16)","decimal100":"0.8823263375405124457459486872393741232688706891872178625175689782058839289086518718118066153484305278"},{"label":"Relative model angular-frequency factor 2","value":0.8823263375405125,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt((21-sqrt(73))/16)","decimal100":"0.8823263375405124457459486872393741232688706891872178625175689782058839289086518718118066153484305278"}],"expectedFullResultMetricCount":9,"expectedNetwork":{"nodeCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"nodeLabels":["S1","S2","S3","S4"],"edges":[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]],"nodeValues":null},"residualDiagnostic":{"label":"Maximum mass-weighted eigenpair residual","units":"spring-scaled mass-weighted Hessian (2-norm)","finite":true,"nonnegative":true,"bound":"1e-9*max(1,springScale*||D0||infinity)","includedInExpectedMetrics":false,"includedInReferenceComparisonTotals":false,"upperBoundExact":"1/250000000","upperBound":4e-09}},{"id":"mass-anm-tetrahedron-heavy-apex-spring4","input":{"name":"mass-anm-tetrahedron-heavy-apex-spring4","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":4,"relativeMasses":[4,1,1,1]},"expectedMetrics":[{"label":"Site count","value":4,"units":"supplied sites","exact":"4"},{"label":"Contact count","value":6,"units":"undirected spatial contacts","exact":"6"},{"label":"Rigid zero mode count","value":6,"units":"three translations and three rotations","exact":"6"},{"label":"Selected positive mode count","value":6,"units":"modes","exact":"6"},{"label":"Mass-weighted ANM positive eigenvalue 1","value":3.1139990636706174,"units":"arbitrary spring-scale per relative-mass units","exact":"4*((21-sqrt(73))/16)","decimal100":"3.113999063670617208032087918440073391351386167616679439522837186557087795168175404729756992473247642"},{"label":"Mass-weighted ANM positive eigenvalue 2","value":3.1139990636706174,"units":"arbitrary spring-scale per relative-mass units","exact":"4*((21-sqrt(73))/16)","decimal100":"3.113999063670617208032087918440073391351386167616679439522837186557087795168175404729756992473247642"},{"label":"Mass-weighted ANM positive eigenvalue 3","value":4.0,"units":"arbitrary spring-scale per relative-mass units","exact":"4*(1)","decimal100":"4"},{"label":"Mass-weighted ANM positive eigenvalue 4","value":7.386000936329383,"units":"arbitrary spring-scale per relative-mass units","exact":"4*((21+sqrt(73))/16)","decimal100":"7.386000936329382791967912081559926608648613832383320560477162813442912204831824595270243007526752356"},{"label":"Mass-weighted ANM positive eigenvalue 5","value":7.386000936329383,"units":"arbitrary spring-scale per relative-mass units","exact":"4*((21+sqrt(73))/16)","decimal100":"7.386000936329382791967912081559926608648613832383320560477162813442912204831824595270243007526752356"},{"label":"Mass-weighted ANM positive eigenvalue 6","value":14.0,"units":"arbitrary spring-scale per relative-mass units","exact":"4*(7/2)","decimal100":"14.0"},{"label":"Relative model angular-frequency factor 1","value":1.764652675081025,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*((21-sqrt(73))/16))","decimal100":"1.764652675081024891491897374478748246537741378374435725035137956411767857817303743623613230696861056"},{"label":"Relative model angular-frequency factor 2","value":1.764652675081025,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*((21-sqrt(73))/16))","decimal100":"1.764652675081024891491897374478748246537741378374435725035137956411767857817303743623613230696861056"},{"label":"Relative model angular-frequency factor 3","value":2.0,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*(1))","decimal100":"2"},{"label":"Relative model angular-frequency factor 4","value":2.7177198046026345,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*((21+sqrt(73))/16))","decimal100":"2.717719804602634673887953081160953826101383742817711864912950584119445097352048866184038337554271814"},{"label":"Relative model angular-frequency factor 5","value":2.7177198046026345,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*((21+sqrt(73))/16))","decimal100":"2.717719804602634673887953081160953826101383742817711864912950584119445097352048866184038337554271814"},{"label":"Relative model angular-frequency factor 6","value":3.7416573867739413,"units":"square root of arbitrary spring-scale per relative-mass units","exact":"sqrt(4*(7/2))","decimal100":"3.741657386773941385583748732316549301756019807778726946303745467320035156306939027976809895194379572"}],"expectedFullResultMetricCount":17,"expectedNetwork":{"nodeCoordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"nodeLabels":["S1","S2","S3","S4"],"edges":[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]],"nodeValues":null},"residualDiagnostic":{"label":"Maximum mass-weighted eigenpair residual","units":"spring-scaled mass-weighted Hessian (2-norm)","finite":true,"nonnegative":true,"bound":"1e-9*max(1,springScale*||D0||infinity)","includedInExpectedMetrics":false,"includedInReferenceComparisonTotals":false,"upperBoundExact":"1/62500000","upperBound":1.6e-08}}];
  const massWeightedAnmReferenceSha256 = '19494be4185ab7532f6e03e45831703ff7c0a65c2c8a378f9ab5ebc7273b2fa1';
  check('first-party-anm-mass-weighted-reference-cases-and-tolerances-are-bound', { referenceSha256: massWeightedAnmReferenceSha256, caseIds: massWeightedAnmCases.map(item => item.id), referenceComparisonsPerActorPhase: 132, conditionalBothActorsBothPhases: 528, browserRowsObserved: false });
  const assertMassWeightedAnm = (result, item, who) => {
    assert.deepEqual(Object.keys(item.input), ['name','coordinatesAngstrom','cutoffAngstrom','modeCount','springScale','relativeMasses']);
    assert.equal(result.metrics.length, item.expectedFullResultMetricCount);
    assert.equal(result.metrics.length, item.expectedMetrics.length + 1);
    for (let i = 0; i < item.expectedMetrics.length; i++) {
      const actual = result.metrics[i], expected = item.expectedMetrics[i];
      assert.equal(actual.label, expected.label, `${who} ${item.id} metric ${i} label`);
      assert.equal(actual.units, expected.units, `${who} ${item.id} metric ${i} units`);
      if (i < 4) assert.equal(actual.value, expected.value, `${who} ${item.id} exact count ${i}`);
      else assert.ok(Number.isFinite(actual.value) && Math.abs(actual.value - expected.value) <= 1e-9, `${who} ${item.id} spectral/frequency metric ${i} differs from frozen reference`);
    }
    const residual = result.metrics.at(-1);
    assert.equal(residual.label, item.residualDiagnostic.label); assert.equal(residual.units, item.residualDiagnostic.units);
    assert.ok(Number.isFinite(residual.value) && residual.value >= 0 && residual.value <= item.residualDiagnostic.upperBound);
    assert.equal(item.residualDiagnostic.includedInReferenceComparisonTotals, false);
    result.network?.nodeCoordinatesAngstrom.forEach((point, site) => point.forEach((value, axis) => assert.ok(Number.isFinite(value) && Math.abs(value - item.expectedNetwork.nodeCoordinatesAngstrom[site][axis]) <= 1e-12)));
    assert.deepEqual(result.network?.nodeCoordinatesAngstrom, item.expectedNetwork.nodeCoordinatesAngstrom);
    assert.deepEqual(result.network?.nodeLabels, item.expectedNetwork.nodeLabels);
    assert.deepEqual(result.network?.edges, item.expectedNetwork.edges);
    assert.equal(result.network?.nodeValues, null); assert.equal(result.structure, null);
    assert.match(result.network?.coordinatesMeaning || '', /Supplied Angstrom coordinates define contacts.*display positions/u);
    assert.match(result.network?.edgeMeaning || '', /Distance-defined central-force model contact; not a chemical bond/u);
    assert.match(result.network?.nodeValueMeaning || '', /No covariance, fluctuation score or displacement eigenvector/u);
    assert.equal(result.provenance?.relativeMasses, item.input.relativeMasses.join(', '));
    assert.match(result.provenance?.limits || '', /physical frequencies, calibrated B-factors, covariance/u);
    return { metrics: result.metrics.map(({ label, units, value }) => ({ label, units, value })), coordinatesAngstrom: result.network.nodeCoordinatesAngstrom, edges: result.network.edges, nodeLabels: result.network.nodeLabels, residual: residual.value };
  };
  const massAnmActorEvidence = [];
  for (const item of massWeightedAnmCases) {
    await loadCuratedExample('first-party-anm', item.id, item.input);
    const human = await runLoadedHuman('first-party-anm');
    const humanActual = assertMassWeightedAnm(human, item, 'human');
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'first-party-anm'); assert.equal(humanState.hasResult, true); assert.deepEqual(humanState.result, human);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    assert.equal(await page.locator('#viewer-overlay').isVisible(), false); assert.equal(await page.locator('#reset-camera').isEnabled(), true);
    const canvas = page.locator('#viewer-host canvas').first();
    const geometryNote = await page.locator('#geometry-note').textContent();
    assert.match(geometryNote, /Supplied Angstrom coordinates define contacts/u);
    assert.match(geometryNote, /not a chemical bond/u);
    const bounds = await page.evaluate(() => { const f=document.querySelector('.viewer-frame')?.getBoundingClientRect(), c=document.querySelector('#viewer-host canvas')?.getBoundingClientRect(); return f&&c ? {f:{l:f.left,t:f.top,r:f.right,b:f.bottom},c:{l:c.left,t:c.top,r:c.right,b:c.bottom}} : null; });
    assert.ok(bounds && bounds.c.l >= bounds.f.l-1 && bounds.c.t >= bounds.f.t-1 && bounds.c.r <= bounds.f.r+1 && bounds.c.b <= bounds.f.b+1);
    const imageName = `first-party-anm-${item.id.replace('mass-anm-tetrahedron-','mass-')}.png`;
    const image = capture(imageName, await canvas.screenshot());
    await page.waitForFunction(() => document.querySelector('#export-button')?.disabled === false);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream); const chunks=[]; let byteCount=0;
    for await (const chunk of stream) { byteCount += chunk.length; assert.ok(byteCount <= MAX_JSON); chunks.push(chunk); }
    const exported=JSON.parse(Buffer.concat(chunks).toString('utf8')); assert.deepEqual(exported,human);
    const scripted = await page.evaluate(input => window.CrystalSolvers.run('first-party-anm', input), item.input);
    const scriptActual = assertMassWeightedAnm(scripted,item,'script');
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId,'first-party-anm'); assert.equal(scriptState.hasResult,true); assert.deepEqual(scriptState.result,scripted);
    assert.deepEqual(scripted,human);
    massAnmActorEvidence.push({ id:item.id, humanActual, scriptActual, humanState:{activeSolverId:humanState.activeSolverId,hasResult:humanState.hasResult,resultMatchesHuman:true}, scriptState:{activeSolverId:scriptState.activeSolverId,hasResult:scriptState.hasResult,resultMatchesScript:true}, exportFileName:download.suggestedFilename(), exportBytes:byteCount, exportMatchesHuman:true, image:{name:image.name,sha256:image.sha256}, viewerContained:true, humanGeometryNote:geometryNote });
  }
  const retainedHumanComparisons = massAnmActorEvidence.reduce((sum, item) => sum + item.humanActual.metrics.length - 1 + item.humanActual.coordinatesAngstrom.flat().length, 0);
  const retainedScriptComparisons = massAnmActorEvidence.reduce((sum, item) => sum + item.scriptActual.metrics.length - 1 + item.scriptActual.coordinatesAngstrom.flat().length, 0);
  assert.equal(retainedHumanComparisons, 132); assert.equal(retainedScriptComparisons, 132);
  check('first-party-anm-five-mass-weighted-human-script-export-cases-match-frozen-reference-and-contained-3d', { referenceSha256:massWeightedAnmReferenceSha256, cases:massAnmActorEvidence, referenceComparisonsPerActorPhase:132, retainedActualHumanComparisons:retainedHumanComparisons, retainedActualScriptComparisons:retainedScriptComparisons, conditionalBothActorsBothPhases:528, residualDiagnostics:massAnmActorEvidence.map(x=>({id:x.id,value:x.humanActual.residual})), physicalFrequencyClaim:false, distinctCasesObserved:massAnmActorEvidence.length });

  const distanceCases = new Map(distanceFixture.positiveCases.map(item => [item.input.name, item]));
  const assertDistanceGeometryReference = (result, fixtureCase, label) => {
    const { input, expected } = fixtureCase;
    const metric = name => metricValue(result, name);
    assert.equal(metric('Embedding rank'), expected.rank, label + ' embedding rank');
    assert.deepEqual(input.squaredDistancesAngstrom2, expected.squaredDistancesAngstrom2, label + ' frozen complete distance matrix');
    assert.ok(metric('Maximum normalized squared-distance residual') <= distanceFixture.tolerances.normalizedSquaredDistanceReconstructionMaximum,
      label + ' pairwise reconstruction residual');
    assert.ok(metric('Coordinate centroid norm') <= distanceFixture.tolerances.centroidAbsoluteAngstrom, label + ' centroid');
    const eigenvalues = Array.from({ length: expected.rank }, (_, index) => metric('Positive Gram eigenvalue ' + (index + 1)));
    eigenvalues.forEach((value, index) => assert.ok(Math.abs(value - expected.positiveGramEigenvaluesAngstrom2[index])
      <= distanceFixture.tolerances.positiveEigenvaluesAbsoluteAngstrom2, label + ' frozen positive Gram spectrum'));
    const coordinates = result.network?.nodeCoordinatesAngstrom;
    assert.equal(coordinates?.length, input.siteLabels.length, label + ' coordinate count');
    assert.deepEqual(result.network?.nodeLabels, input.siteLabels, label + ' exact caller labels');
    for (let left = 0; left < coordinates.length; left++) for (let right = left + 1; right < coordinates.length; right++) {
      const actual = coordinates[left].reduce((sum, value, axis) => sum + (value - coordinates[right][axis]) ** 2, 0);
      const supplied = input.squaredDistancesAngstrom2[left][right];
      assert.ok(Math.abs(actual - supplied) / Math.max(1, supplied)
        <= distanceFixture.tolerances.normalizedSquaredDistanceReconstructionMaximum, label + ' distance pair ' + left + '/' + right);
    }
    assert.match(result.network?.edgeMeaning || '', /distance constraint.*not a chemical bond/u);
    return { rank: expected.rank, positiveGramEigenvaluesAngstrom2: eigenvalues, coordinates, nodeLabels: result.network.nodeLabels,
      maxNormalizedSquaredDistanceResidual: metric('Maximum normalized squared-distance residual'),
      centroidNormAngstrom: metric('Coordinate centroid norm') };
  };
  const distanceInput = distanceCases.get('regular-tetrahedron').input;
  await openSolver('first-party-distance-geometry');
  const distanceLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await distanceLicense.count(), 1);
  assert.equal(await distanceLicense.evaluate(link => link.href), projectLicenseUrl, 'distance-geometry license must resolve to project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), distanceInput, 'distance-geometry default must match the frozen tetrahedron input');
  await loadCuratedExample('first-party-distance-geometry', 'regular-tetrahedron', distanceInput);
  const distanceHuman = await runLoadedHuman('first-party-distance-geometry');
  const tetraValues = assertDistanceGeometryReference(distanceHuman, distanceCases.get('regular-tetrahedron'), 'tetrahedron human run');
  const [distanceDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(distanceDownload.suggestedFilename(), 'solver-result.json');
  const distanceExportPath = await distanceDownload.path();
  assert.ok(distanceExportPath);
  assert.deepEqual(JSON.parse(readFileSync(distanceExportPath, 'utf8')), distanceHuman, 'distance-geometry export equals visible result');
  const distanceScript = await page.evaluate(async () => {
    const example = window.CrystalSolvers.getExample('first-party-distance-geometry', 'regular-tetrahedron');
    return window.CrystalSolvers.run('first-party-distance-geometry', example.input);
  });
  assert.deepEqual(distanceScript, distanceHuman, 'distance-geometry human, script, and export agree');
  const distanceImage = capture('first-party-distance-geometry-tetrahedron.png', await page.locator('#viewer-host canvas').first().screenshot());
  const distanceBounds = await page.evaluate(() => {
    const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
    const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
    return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
      canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
  });
  assert.ok(distanceBounds && distanceBounds.canvas.left >= distanceBounds.frame.left - 1 && distanceBounds.canvas.top >= distanceBounds.frame.top - 1
    && distanceBounds.canvas.right <= distanceBounds.frame.right + 1 && distanceBounds.canvas.bottom <= distanceBounds.frame.bottom + 1,
  'distance-geometry tetrahedron remains contained in the viewer');
  assert.equal(new Set(distanceHuman.network.nodeLabels).size, 4);
  assert.match(await page.locator('#geometry-note').textContent(), /distance constraint/u);
  check('first-party-distance-geometry-tetrahedron-human-script-export-and-contained-labeled-3d-match-frozen-reference', {
    ...tetraValues, inputName: distanceInput.name, screenshot: distanceImage.name, screenshotSha256: distanceImage.sha256,
    viewerContained: true, exportFileName: distanceDownload.suggestedFilename(), fixtureSha256: distanceFixtureSha256,
  });
  for (const name of ['planar-square', 'collinear-three', 'regular-tetrahedron-scale2']) {
    const fixtureCase = distanceCases.get(name);
    await loadCuratedExample('first-party-distance-geometry', name, fixtureCase.input);
    const human = await runLoadedHuman('first-party-distance-geometry');
    const actual = assertDistanceGeometryReference(human, fixtureCase, name + ' human run');
    const script = await page.evaluate(async id => {
      const example = window.CrystalSolvers.getExample('first-party-distance-geometry', id);
      return window.CrystalSolvers.run('first-party-distance-geometry', example.input);
    }, name);
    assert.deepEqual(script, human, name + ' human/script parity');
    check('first-party-distance-geometry-' + name + '-matches-frozen-complete-distance-reference', {
      inputName: name, ...actual, humanScriptParity: true, suppliedInputGeometry: true, fixtureSha256: distanceFixtureSha256,
    });
  }
  const expectDistanceUiError = async (input, pattern, label) => {
    await page.locator('#clear-button').click();
    await page.locator('#input-json').fill(JSON.stringify(input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.match(status, pattern, label);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', label + ': no stale result JSON');
    assert.equal(await page.locator('#export-button').isDisabled(), true, label + ': export remains disabled');
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', label + ': geometry cleared');
    return status;
  };
  const negativeStatuses = [];
  for (const fixtureCase of distanceFixture.negativeCases) {
    negativeStatuses.push(await expectDistanceUiError(fixtureCase.input,
      fixtureCase.input.name === 'non-euclidean-three' ? /negative eigenvalue/u : /greater than three/u, fixtureCase.input.name));
  }
  negativeStatuses.push(await expectDistanceUiError({ ...distanceInput, extra: true }, /exactly/u, 'extra field'));
  check('first-party-distance-geometry-non-euclidean-rank-four-and-invalid-input-reject-without-stale-output', {
    statuses: negativeStatuses.map(value => value.slice(0, 240)), outputClearedForEach: true, exportDisabledForEach: true, viewerClearedForEach: true,
  });
  await page.locator('#clear-button').click();
  const cancelDistanceInput = { name: 'cancel-distance-path', siteLabels: Array.from({ length: 20 }, (_, index) => 'S' + (index + 1)),
    squaredDistancesAngstrom2: Array.from({ length: 20 }, (_, left) => Array.from({ length: 20 }, (_, right) => left === right ? 0 : (left - right) ** 2)) };
  const pendingDistance = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-distance-geometry', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, cancelDistanceInput);
  assert.deepEqual(pendingDistance, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-distance-geometry-cancel-and-clear-abort-worker-and-remove-output-and-geometry');
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'distance-geometry module worker must not trigger CSP violations');
  check('first-party-distance-geometry-same-origin-worker-strict-csp-remains-clean');

  const properCases = new Map(properSuperpositionFixture.cases.map(item => [item.name, item]));
  const properTolerance = Number(properSuperpositionFixture.frozenTolerances.perPairResidualDistanceAngstromAbsolute);
  const assertProperSuperpositionReference = (result, fixtureCase, label) => {
    const { input, alignedSourceCoordinatesAngstrom, perPairResidualSquaredAngstrom2, rmsdSquaredAngstrom2 } = fixtureCase;
    assert.equal(result.schema, 1, `${label}: result schema`);
    const getMetric = name => metricValue(result, name);
    assert.equal(result.metrics.length, input.siteLabels.length + 1, `${label}: one RMSD plus each pair residual`);
    const actualRmsd = getMetric('RMSD');
    assert.ok(Math.abs(actualRmsd - Math.sqrt(rationalNumber(rmsdSquaredAngstrom2))) <= properTolerance, `${label}: RMSD`);
    const actualResiduals = input.siteLabels.map(site => getMetric(`Fit residual ${site}`));
    actualResiduals.forEach((value, index) => {
      assert.equal(result.metrics.find(item => item.label === `Fit residual ${input.siteLabels[index]}`).units, 'Å');
      assert.ok(Math.abs(value - Math.sqrt(rationalNumber(perPairResidualSquaredAngstrom2[index]))) <= properTolerance,
        `${label}: residual for ${input.siteLabels[index]}`);
    });
    assert.equal(result.metrics.find(item => item.label === 'RMSD').units, 'Å');
    assert.deepEqual(result.network.nodeLabels, input.siteLabels, `${label}: caller labels and order`);
    assert.deepEqual(result.network.edges, [], `${label}: no graph edges or bond inference`);
    assert.equal(Object.hasOwn(result.network, 'targetCoordinatesAngstrom'), false, `${label}: target coordinates are not overlaid or returned`);
    const coordinates = result.network.nodeCoordinatesAngstrom;
    assert.equal(coordinates.length, input.siteLabels.length, `${label}: aligned point count`);
    alignedSourceCoordinatesAngstrom.forEach((point, index) => point.forEach((value, axis) => {
      assert.ok(Math.abs(coordinates[index][axis] - rationalNumber(value)) <= properTolerance,
        `${label}: aligned coordinate ${index}/${axis}`);
    }));
    assert.match(result.network.coordinatesMeaning, /same-index target set/u, `${label}: geometry meaning`);
    assert.match(result.network.edgeMeaning, /No graph edges/u, `${label}: edge meaning`);
    assert.match(result.provenance.method, /fixed scale 1/u, `${label}: method provenance`);
    assert.match(result.provenance.properRotationConstraint, /determinant \+1/u, `${label}: proper rotation constraint`);
    assert.match(result.provenance.limits, /No scale fitting.*atom matching/u, `${label}: claim limits`);
    return { rmsdAngstrom: actualRmsd, residualDistancesAngstrom: actualResiduals, alignedCoordinatesAngstrom: coordinates,
      nodeLabels: result.network.nodeLabels, edgeCount: result.network.edges.length };
  };
  const defaultProperInput = properCases.get('tetra-proper-rotation-translation').input;
  await openSolver('first-party-proper-superposition');
  const properLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await properLicense.count(), 1);
  assert.equal(await properLicense.evaluate(link => link.href), projectLicenseUrl,
    'proper-superposition notice must resolve to the copied project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), defaultProperInput,
    'proper-superposition default must match its frozen proper-rotation case');
  const properHumanResults = {};
  for (const name of properSuperpositionFixture.cases.map(item => item.input.name)) {
    const fixtureCase = properCases.get(name);
    await loadCuratedExample('first-party-proper-superposition', name, fixtureCase.input);
    const human = await runLoadedHuman('first-party-proper-superposition');
    const values = assertProperSuperpositionReference(human, fixtureCase, `${name} human input`);
    const script = await page.evaluate(async ({ id, input }) => window.CrystalSolvers.run(id, input),
      { id: 'first-party-proper-superposition', input: fixtureCase.input });
    assert.deepEqual(script, human, `${name}: human and script results`);
    properHumanResults[name] = { ...values, humanScriptParity: true };
    if (name === 'tetra-proper-rotation-translation') {
      const properImage = capture('first-party-proper-superposition.png', await page.locator('#viewer-host canvas').first().screenshot());
      const properBounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(properBounds && properBounds.canvas.left >= properBounds.frame.left - 1 && properBounds.canvas.top >= properBounds.frame.top - 1
        && properBounds.canvas.right <= properBounds.frame.right + 1 && properBounds.canvas.bottom <= properBounds.frame.bottom + 1,
      'proper-superposition point scene must remain inside its visible 3D frame');
      assert.match(await page.locator('#geometry-note').textContent(), /target points are not overlaid/u);
      properHumanResults[name].screenshot = properImage.name;
      properHumanResults[name].screenshotSha256 = properImage.sha256;
      properHumanResults[name].viewerContained = true;
    }
    const [properDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(properDownload.suggestedFilename(), 'solver-result.json');
    const properExportPath = await properDownload.path();
    assert.ok(properExportPath);
    assert.deepEqual(JSON.parse(readFileSync(properExportPath, 'utf8')), human, `${name}: JSON export equals human result`);
    properHumanResults[name].exportMatchesHuman = true;
    properHumanResults[name].exportFileName = properDownload.suggestedFilename();
  }
  const weightedProperClose = (actual, expected, label) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-9, `${label}: frozen absolute tolerance`);
  const assertWeightedProperResult = (result, fixtureCase, actor) => {
    const expected = fixtureCase.binary64Expected;
    assert.equal(result.metrics.length, expected.metrics.length, `${fixtureCase.id}/${actor}: metric count`);
    const actualMetrics = result.metrics.map(({ label, units, value }) => ({ label, units, value }));
    for (let i = 0; i < expected.metrics.length; i++) {
      const wanted = expected.metrics[i]; const actual = actualMetrics[i];
      assert.equal(actual.label, wanted.label, `${fixtureCase.id}/${actor}: metric ${i} label`);
      assert.equal(actual.units, wanted.units, `${fixtureCase.id}/${actor}: metric ${i} units`);
      weightedProperClose(actual.value, wanted.value, `${fixtureCase.id}/${actor}: ${wanted.label}`);
    }
    const coordinates = result.network?.nodeCoordinatesAngstrom;
    assert.deepEqual(result.network?.nodeLabels, fixtureCase.input.siteLabels, `${fixtureCase.id}/${actor}: caller labels/order`);
    assert.deepEqual(result.network?.edges, [], `${fixtureCase.id}/${actor}: point set has no graph edges`);
    assert.equal(result.network?.nodeValues, null, `${fixtureCase.id}/${actor}: normalized point network carries no node coloring`);
    assert.deepEqual(coordinates?.map(point => point.length), fixtureCase.input.siteLabels.map(() => 3));
    expected.alignedSourceCoordinatesAngstrom.forEach((point, site) => point.forEach((value, axis) =>
      weightedProperClose(coordinates[site][axis], value, `${fixtureCase.id}/${actor}: aligned coordinate ${site}/${axis}`)));
    return { metrics: actualMetrics, alignedSourceCoordinatesAngstrom: coordinates, nodeLabels: result.network.nodeLabels,
      edges: result.network.edges };
  };
  await openSolver('first-party-proper-superposition');
  const weightedProperActorEvidence = [];
  for (const fixtureCase of weightedProperSuperpositionFixture.cases) {
    await loadCuratedExample('first-party-proper-superposition', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-proper-superposition');
    const humanActual = assertWeightedProperResult(human, fixtureCase, 'human');
    const humanTextareaInput = JSON.parse(await page.locator('#input-json').inputValue());
    assert.deepEqual(humanTextareaInput, fixtureCase.input);
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'first-party-proper-superposition');
    assert.equal(humanState.hasResult, true); assert.deepEqual(humanState.result, human);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
    assert.equal(await page.locator('#reset-camera').isEnabled(), true);
    assert.match(await page.locator('#geometry-note').textContent(), /target points are not overlaid/u);
    const bounds = await page.evaluate(() => { const f=document.querySelector('.viewer-frame')?.getBoundingClientRect(), c=document.querySelector('#viewer-host canvas')?.getBoundingClientRect(); return f&&c ? {f:{l:f.left,t:f.top,r:f.right,b:f.bottom},c:{l:c.left,t:c.top,r:c.right,b:c.bottom}} : null; });
    assert.ok(bounds && bounds.c.l >= bounds.f.l-1 && bounds.c.t >= bounds.f.t-1 && bounds.c.r <= bounds.f.r+1 && bounds.c.b <= bounds.f.b+1,
      `${fixtureCase.id}: aligned-point canvas remains inside its frame`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks=[]; let exportBytes=0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON, `${fixtureCase.id}: JSON export bound`); chunks.push(chunk); }
    assert.ok(exportBytes > 0);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human, `${fixtureCase.id}: bounded export matches human result`);
    const scripted = await page.evaluate(input => window.CrystalSolvers.run('first-party-proper-superposition', input), fixtureCase.input);
    const scriptActual = assertWeightedProperResult(scripted, fixtureCase, 'script');
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId, 'first-party-proper-superposition');
    assert.equal(scriptState.hasResult, true); assert.deepEqual(scriptState.result, scripted);
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human/script output parity`);
    weightedProperActorEvidence.push({ id: fixtureCase.id, humanActual, scriptActual,
      humanState: { activeSolverId: humanState.activeSolverId, hasResult: humanState.hasResult, resultMatchesHuman: true },
      scriptState: { activeSolverId: scriptState.activeSolverId, hasResult: scriptState.hasResult, resultMatchesScript: true },
      humanTextareaInput, scriptInput: fixtureCase.input, exportFileName: download.suggestedFilename(), exportBytes, exportMatchesHuman: true, viewerContained: true });
  }
  const weightedActualMetrics = weightedProperActorEvidence.reduce((sum,item) => sum+item.humanActual.metrics.length+item.scriptActual.metrics.length,0);
  const weightedActualCoordinates = weightedProperActorEvidence.reduce((sum,item) => sum+item.humanActual.alignedSourceCoordinatesAngstrom.flat().length+item.scriptActual.alignedSourceCoordinatesAngstrom.flat().length,0);
  assert.equal(weightedActualMetrics, 52); assert.equal(weightedActualCoordinates, 132);
  assert.equal(weightedActualMetrics + weightedActualCoordinates, 184);
  const uniformBase = await page.evaluate(input => window.CrystalSolvers.run('first-party-proper-superposition', input), defaultProperInput);
  const uniformInput = { ...defaultProperInput, relativeWeights: Array(defaultProperInput.siteLabels.length).fill(1) };
  const uniformWeighted = await page.evaluate(input => window.CrystalSolvers.run('first-party-proper-superposition', input), uniformInput);
  assert.equal(uniformBase.metrics[0].label, 'RMSD'); assert.equal(uniformWeighted.metrics[0].label, 'Weighted RMSD');
  assert.equal(uniformBase.metrics[0].units, uniformWeighted.metrics[0].units);
  uniformBase.metrics.forEach((metric,index) => weightedProperClose(uniformWeighted.metrics[index].value,metric.value,`uniform weights metric ${index}`));
  assert.deepEqual(uniformWeighted.metrics.slice(1).map(({label,units})=>({label,units})),uniformBase.metrics.slice(1).map(({label,units})=>({label,units})));
  assert.deepEqual(uniformWeighted.network.nodeCoordinatesAngstrom,uniformBase.network.nodeCoordinatesAngstrom);
  const weightedScalePair=weightedProperActorEvidence.filter(item=>item.id.includes('axis-compromise'));
  assert.equal(weightedScalePair.length,2);
  weightedScalePair[0].humanActual.metrics.forEach((metric,index)=>weightedProperClose(weightedScalePair[1].humanActual.metrics[index].value,metric.value,`scaled priority metric ${index}`));
  assert.deepEqual(weightedScalePair[1].humanActual.alignedSourceCoordinatesAngstrom,weightedScalePair[0].humanActual.alignedSourceCoordinatesAngstrom);
  check('first-party-proper-superposition-four-weighted-human-script-export-cases-match-frozen-reference', {
    fixtureSha256: weightedProperSuperpositionSha256, cases: weightedProperActorEvidence,
    numericReferenceScalarsPerActorPhase: 92, conditionalBothActorsBothPhases: 368,
    retainedActualMetricsPerActorPhase: weightedActualMetrics/2, retainedActualCoordinatesPerActorPhase: weightedActualCoordinates/2,
    retainedActualScalarsHumanAndScriptThisPhase: weightedActualMetrics + weightedActualCoordinates,
    uniformWeightsMatchOriginal: true, scaledPriorityTwinMatch: true, diagnosticsIncluded: false, physicalClaim: false,
  });

  const expectWeightedUiError = async (input, label) => {
    await runHuman(weightedProperSuperpositionFixture.cases[0].input);
    await page.locator('#input-json').fill(JSON.stringify(input)); await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status=(await page.locator('#run-status').textContent()).trim();
    assert.match(status,/relative\s*weights?|nonunique orientation/i,`${label}: weighted validation/model error`);
    assert.equal((await page.locator('#raw-output').textContent()).trim(),'{}',`${label}: raw result cleared`);
    assert.match(await page.locator('#metric-body').textContent(),/No numeric results yet/u,`${label}: metrics cleared`);
    assert.equal(await page.locator('#export-button').isDisabled(),true,`${label}: export disabled`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(),'NO MODEL',`${label}: geometry cleared`);
    const state=await page.evaluate(()=>window.CrystalSolvers.getState()); assert.equal(state.hasResult,false); assert.equal(state.result,null);
    return status.slice(0,240);
  };
  const malformedWeights={...weightedProperSuperpositionFixture.cases[0].input,relativeWeights:[1,0,2,3]};
  const weightedCollinear={name:'weighted-collinear-nonunique',sourceCoordinatesAngstrom:[[-1,0,0],[0,0,0],[1,0,0]],targetCoordinatesAngstrom:[[2,0,0],[3,0,0],[4,0,0]],siteLabels:['S1','S2','S3'],relativeWeights:[1,2,3]};
  const weightedErrorStatuses=[await expectWeightedUiError(malformedWeights,'invalid relative weights'),await expectWeightedUiError(weightedCollinear,'weighted nonunique fit')];
  check('first-party-proper-superposition-weighted-invalid-and-nonunique-inputs-clear-success-without-manual-clear', {
    statuses:weightedErrorStatuses,successBeforeEachError:true,outputExportMetricsStateAndGeometryCleared:true,
  });

  const obliqueSource = properObliqueFixture.sourceExact.map(point => point.map(rationalNumber));
  const obliqueTarget = properObliqueFixture.targetExact.map(point => point.map(rationalNumber));
  const obliqueInput = { name: 'oblique-general-quaternion-supplement', sourceCoordinatesAngstrom: obliqueSource,
    targetCoordinatesAngstrom: obliqueTarget, siteLabels: ['S1', 'S2', 'S3', 'S4'] };
  const obliqueResult = await page.evaluate(async input => window.CrystalSolvers.run('first-party-proper-superposition', input), obliqueInput);
  const obliqueCoordinates = obliqueResult.network?.nodeCoordinatesAngstrom;
  assert.deepEqual(obliqueResult.network?.nodeLabels, obliqueInput.siteLabels);
  assert.deepEqual(obliqueResult.network?.edges, []);
  obliqueTarget.forEach((point, index) => point.forEach((value, axis) => {
    assert.ok(Math.abs(obliqueCoordinates[index][axis] - value) <= properObliqueFixture.tolerances.alignedCoordinateAbsolute,
      `supplemental oblique aligned coordinate ${index}/${axis}`);
  }));
  const obliqueRmsd = metricValue(obliqueResult, 'RMSD');
  assert.ok(Math.abs(obliqueRmsd) <= properObliqueFixture.tolerances.RMSDAbsolute);
  const obliqueResiduals = obliqueInput.siteLabels.map(label => metricValue(obliqueResult, `Fit residual ${label}`));
  obliqueResiduals.forEach((residual, index) => assert.ok(Math.abs(residual) <= properObliqueFixture.tolerances.RMSDAbsolute,
    `supplemental oblique residual ${obliqueInput.siteLabels[index]}`));
  check('first-party-proper-superposition-four-human-script-positive-fixtures-export-and-contained-labeled-points', {
    inputNames: Object.keys(properHumanResults), cases: properHumanResults,
    fixtureSha256: properSuperpositionFixtureSha256, screenshot: properHumanResults['tetra-proper-rotation-translation'].screenshot,
    screenshotSha256: properHumanResults['tetra-proper-rotation-translation'].screenshotSha256,
  });
  check('first-party-proper-superposition-supplemental-oblique-script-case-matches-frozen-general-quaternion-reference', {
    fixtureSha256: properObliqueSha256, inputName: obliqueInput.name,
    comparisonTolerances: { alignedCoordinateAbsolute: properObliqueFixture.tolerances.alignedCoordinateAbsolute,
      rmsdAngstromAbsolute: properObliqueFixture.tolerances.RMSDAbsolute,
      perPairResidualAngstromAbsolute: properObliqueFixture.tolerances.RMSDAbsolute },
    rmsdAngstrom: obliqueRmsd, alignedCoordinatesAngstrom: obliqueCoordinates, callerLabels: obliqueResult.network.nodeLabels,
    perPairResidualsAngstrom: obliqueResiduals, scriptInputOnly: true,
  });

  const expectProperUiError = async (input, pattern, label) => {
    await runHuman(defaultProperInput);
    await page.locator('#input-json').fill(JSON.stringify(input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.match(status, pattern, label);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', `${label}: previous result JSON cleared automatically`);
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u, `${label}: previous numeric metrics cleared automatically`);
    assert.equal(await page.locator('#export-button').isDisabled(), true, `${label}: export disabled`);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${label}: previous geometry cleared automatically`);
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.hasResult, false, `${label}: script-visible hasResult cleared`);
    assert.equal(scriptState.result, null, `${label}: script-visible result is null`);
    return status;
  };
  const collinearInput = properSuperpositionFixture.negativeCases[0].input;
  const collapsedInput = { name: 'collapsed-nonunique', sourceCoordinatesAngstrom: [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
    targetCoordinatesAngstrom: [[1, 2, 3], [1, 2, 3], [1, 2, 3]], siteLabels: ['S1', 'S2', 'S3'] };
  const unknownFieldInput = { ...defaultProperInput, extraField: true };
  const properNegativeStatuses = [
    await expectProperUiError(collinearInput, /FIRST_PARTY_PROPER_SUPERPOSITION_INPUT_OR_MODEL_REJECTED.*nonunique orientation/is, 'collinear nonunique fit'),
    await expectProperUiError(collapsedInput, /FIRST_PARTY_PROPER_SUPERPOSITION_INPUT_OR_MODEL_REJECTED.*nonunique orientation/is, 'collapsed nonunique fit'),
    await expectProperUiError(unknownFieldInput, /exactly: name, sourceCoordinatesAngstrom, targetCoordinatesAngstrom, siteLabels/u, 'unknown field'),
  ];
  check('first-party-proper-superposition-collinear-collapsed-and-extra-field-errors-clear-success-without-manual-clear', {
    statuses: properNegativeStatuses.map(status => status.slice(0, 240)), successBeforeEveryError: true,
    outputExportGeometryAndScriptStateCleared: true,
  });

  await runHuman(defaultProperInput);
  const pendingProper = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-proper-superposition', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, defaultProperInput);
  assert.deepEqual(pendingProper, { state: 'rejected', name: 'AbortError' });
  await runHuman(defaultProperInput);
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const properClearedState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(properClearedState.hasResult, false);
  assert.equal(properClearedState.result, null);
  check('first-party-proper-superposition-cancel-and-clear-remove-worker-result-export-and-geometry', {
    numericMetricsPlaceholderCleared: true, exportedResultCleared: true, geometryCleared: true, scriptResultIsNull: true,
  });
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'proper-superposition worker must not trigger CSP violations');
  check('first-party-proper-superposition-same-origin-worker-strict-csp-remains-clean');

  const massTolerance = massInertiaFixture.frozenProspectiveTolerances;
  const massMetricLabels = massInertiaFixture.outputProtocol.metricLabelsInOrder;
  const massUnits = ['sites', 'Da', 'Å', 'Å', 'Å', ...Array(9).fill('Da Å²'), 'Å'];
  const massClose = (actual, expected, absolute, relative = 0, label = 'mass-inertia value') => {
    const exact = rationalNumber(expected);
    assert.ok(Number.isFinite(actual) && Math.abs(actual - exact) <= Number(absolute) + Number(relative) * Math.abs(exact),
      `${label}: expected ${actual} within ${absolute}+${relative}*|${exact}|`);
  };
  const assertMassInertiaResult = (result, input, expected, label) => {
    assert.equal(result.schema, 1, `${label}: schema`);
    assert.equal(result.metrics.length, 15, `${label}: exactly fifteen metrics`);
    assert.deepEqual(result.metrics.map(item => item.label), massMetricLabels, `${label}: ordered metric labels`);
    const expectedValues = [input.siteLabels.length, expected.exactTotalMassDalton,
      ...expected.exactCenterOfMassAngstrom,
      ...['Ixx', 'Iyy', 'Izz', 'Ixy', 'Ixz', 'Iyz'].map(name => expected.sixIndependentTensorComponentsDaAngstrom2[name]),
      ...expected.principalMomentsSortedDaAngstrom2, Math.sqrt(rationalNumber(expected.radiusOfGyrationSquaredAngstrom2))];
    result.metrics.forEach((entry, index) => {
      assert.equal(entry.units, massUnits[index], `${label}: units for ${entry.label}`);
      const isMassTensor = index >= 5 && index <= 13;
      const absolute = index === 1 ? massTolerance.totalMassAbsoluteDalton
        : isMassTensor ? massTolerance.tensorAndMomentAbsoluteDaltonAngstrom2
          : index === 14 ? massTolerance.radiusGyrationAbsoluteAngstrom : massTolerance.comAndCenteredCoordinateAbsoluteAngstrom;
      const relative = isMassTensor ? massTolerance.tensorAndMomentRelative
        : index === 14 ? massTolerance.radiusGyrationRelative : 0;
      massClose(entry.value, expectedValues[index], absolute, relative, `${label}: ${entry.label}`);
    });
    assert.deepEqual(result.network.nodeLabels, expected.expectedGeometry.nodeLabels, `${label}: caller label order`);
    assert.deepEqual(result.network.edges, [], `${label}: no inferred graph or bonds`);
    assert.deepEqual(result.network.nodeValues, expected.expectedGeometry.nodeValues.map(rationalNumber), `${label}: relative supplied-mass display values`);
    assert.ok(Array.isArray(result.network.nodeCoordinatesAngstrom), `${label}: centered geometry is an array`);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, input.siteLabels.length, `${label}: one point per input site`);
    result.network.nodeCoordinatesAngstrom.forEach((point, row) => {
      assert.ok(Array.isArray(point), `${label}: point ${row} is an array`);
      assert.equal(point.length, 3, `${label}: point ${row} is a coordinate triple`);
      point.forEach((value, axis) => finite(value, `${label}: point ${row}/${axis}`));
    });
    expected.expectedGeometry.nodeCoordinatesCenteredAngstrom.forEach((point, row) => point.forEach((value, axis) =>
      massClose(result.network.nodeCoordinatesAngstrom[row][axis], value, massTolerance.comAndCenteredCoordinateAbsoluteAngstrom,
        0, `${label}: centered point ${row}/${axis}`)));
    assert.equal(Object.hasOwn(result.network, 'axes'), false, `${label}: no principal axes`);
    assert.equal(Object.hasOwn(result.network, 'principalAxes'), false, `${label}: no eigenbasis`);
    assert.match(result.network.coordinatesMeaning, /supplied-mass center of mass/u, `${label}: centered geometry meaning`);
    assert.match(result.network.nodeValueMeaning, /relative supplied mass.*not physical atomic radius/u, `${label}: mass display meaning`);
    assert.match(result.network.edgeMeaning, /No graph edges.*no bonds are inferred/u, `${label}: no-edge meaning`);
    assert.match(result.provenance.limits, /no atom identity.*or physical-accuracy claim/u, `${label}: explicit model limits`);
    return { metrics: result.metrics, centeredCoordinatesAngstrom: result.network.nodeCoordinatesAngstrom,
      labels: result.network.nodeLabels, relativeMassValues: result.network.nodeValues, edges: result.network.edges };
  };
  const massCases = new Map(massInertiaFixture.cases.map(item => [item.name, item]));
  const defaultMassCase = massCases.get('anisotropic-tetra-equal-mass');
  await openSolver('first-party-mass-inertia');
  const massLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await massLicense.count(), 1);
  assert.equal(await massLicense.evaluate(link => link.href), projectLicenseUrl,
    'mass-inertia notice must resolve to the copied project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), defaultMassCase.input,
    'mass-inertia default input must match the frozen anisotropic tetrahedron');
  const massHumanResults = {};
  for (const reference of massInertiaFixture.cases) {
    await loadCuratedExample('first-party-mass-inertia', reference.name, reference.input);
    const human = await runLoadedHuman('first-party-mass-inertia');
    const humanValues = assertMassInertiaResult(human, reference.input, reference, `${reference.name} human`);
    const script = await page.evaluate(async ({ id, input }) => window.CrystalSolvers.run(id, input),
      { id: 'first-party-mass-inertia', input: reference.input });
    assert.deepEqual(script, human, `${reference.name}: human and script output parity`);
    const [massDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(massDownload.suggestedFilename(), 'solver-result.json');
    const massExportPath = await massDownload.path();
    assert.ok(massExportPath);
    assert.deepEqual(JSON.parse(readFileSync(massExportPath, 'utf8')), human, `${reference.name}: JSON export equals displayed result`);
    massHumanResults[reference.name] = { ...humanValues, humanScriptParity: true, exportMatchesHuman: true,
      exportFileName: massDownload.suggestedFilename() };
    if (reference.name === defaultMassCase.name) {
      const massImage = capture('first-party-mass-inertia.png', await page.locator('#viewer-host canvas').first().screenshot());
      const massBounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(massBounds && massBounds.canvas.left >= massBounds.frame.left - 1 && massBounds.canvas.top >= massBounds.frame.top - 1
        && massBounds.canvas.right <= massBounds.frame.right + 1 && massBounds.canvas.bottom <= massBounds.frame.bottom + 1,
      'mass-inertia point set remains contained in the visible 3D frame');
      assert.equal(human.network.nodeLabels.length, 4);
      assert.deepEqual(human.network.edges, []);
      massHumanResults[reference.name].screenshot = massImage.name;
      massHumanResults[reference.name].screenshotSha256 = massImage.sha256;
      massHumanResults[reference.name].viewerContained = true;
    }
  }
  check('first-party-mass-inertia-six-human-script-export-fixtures-and-contained-labeled-points', {
    fixtureSha256: massInertiaFixtureSha256, cases: massHumanResults,
    screenshot: massHumanResults[defaultMassCase.name].screenshot,
    screenshotSha256: massHumanResults[defaultMassCase.name].screenshotSha256,
    metricLabels: massMetricLabels, metricUnits: massUnits, model: 'supplied point-mass geometry descriptors only',
  });

  const diagnosticMassInput = massInertiaDiagnostic.input;
  const diagnosticResult = await page.evaluate(async input => window.CrystalSolvers.run('first-party-mass-inertia', input), diagnosticMassInput);
  const diagnosticExpected = {
    exactTotalMassDalton: massInertiaDiagnostic.exactExpected.totalMassDalton,
    exactCenterOfMassAngstrom: massInertiaDiagnostic.exactExpected.centerOfMassAngstrom,
    sixIndependentTensorComponentsDaAngstrom2: Object.fromEntries(['Ixx', 'Iyy', 'Izz', 'Ixy', 'Ixz', 'Iyz']
      .map(label => [label, massInertiaDiagnostic.exactExpected[label]])),
    principalMomentsSortedDaAngstrom2: [
      rationalNumber(massInertiaDiagnostic.exactExpected.Ixx), rationalNumber(massInertiaDiagnostic.exactExpected.Iyy),
      rationalNumber(massInertiaDiagnostic.exactExpected.Izz),
    ].sort((a, b) => a - b),
    radiusOfGyrationSquaredAngstrom2: massInertiaDiagnostic.exactExpected.RgSquared,
    expectedGeometry: { nodeCoordinatesCenteredAngstrom: diagnosticMassInput.coordinatesAngstrom,
      nodeLabels: diagnosticMassInput.siteLabels, edges: [], nodeValues: [1, 1, 1, 1] },
  };
  const diagnosticValues = assertMassInertiaResult(diagnosticResult, diagnosticMassInput, diagnosticExpected,
    'small-transverse post-inspection diagnostic');
  check('first-party-mass-inertia-small-transverse-diagnostic-matches-componentwise-frozen-reference', {
    fixtureSha256: massInertiaDiagnosticSha256, diagnosticOnly: true, postInspectionNotHeldOut: true,
    comparison: 'all fifteen derived scalars and centered coordinates; tensor and principal moments use the frozen componentwise absolute-plus-relative rule',
    componentTolerance: massInertiaDiagnostic.tolerance, ...diagnosticValues,
  });

  const expectMassUiError = async input => {
    await runHuman(defaultMassCase.input);
    await page.locator('#input-json').fill(JSON.stringify(input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.match(status, /mass|positive|finite|FIRST_PARTY_MASS_INERTIA/u);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}', 'invalid mass input clears result JSON');
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u, 'invalid mass input clears metric rows');
    assert.equal(await page.locator('#export-button').isDisabled(), true, 'invalid mass input disables export');
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', 'invalid mass input clears geometry');
    const state = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(state.hasResult, false);
    assert.equal(state.result, null);
    return status;
  };
  const invalidMassInput = { ...defaultMassCase.input, massesDalton: [0, 1, 1, 1] };
  const invalidMassStatus = await expectMassUiError(invalidMassInput);
  check('first-party-mass-inertia-invalid-input-clears-successful-results-and-geometry', {
    status: invalidMassStatus.slice(0, 240), invalidMass: 0, successPrecededError: true,
    outputMetricsExportGeometryAndScriptStateCleared: true,
  });

  await runHuman(defaultMassCase.input);
  const pendingMass = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-mass-inertia', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, defaultMassCase.input);
  assert.deepEqual(pendingMass, { state: 'rejected', name: 'AbortError' });
  await runHuman(defaultMassCase.input);
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const clearedMassState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(clearedMassState.hasResult, false);
  assert.equal(clearedMassState.result, null);
  check('first-party-mass-inertia-cancel-and-clear-abort-worker-and-remove-output-and-geometry', {
    cancellation: 'AbortError', numericMetricsPlaceholderCleared: true, exportedResultCleared: true,
    geometryCleared: true, scriptResultIsNull: true,
  });
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'mass-inertia worker must not trigger CSP violations');
  check('first-party-mass-inertia-same-origin-worker-strict-csp-remains-clean');

  const pointChargeObservations = {};
  const assertPointCharge = (result, fixtureCase, actor) => {
    const expectedMetrics = fixtureCase.metricsInContractOrder;
    assert.equal(result.metrics.length, expectedMetrics.length, `${fixtureCase.id} ${actor}: metric count`);
    const actualMetrics = result.metrics.map((item, index) => {
      const expected = expectedMetrics[index];
      assert.equal(item.label, expected.label, `${fixtureCase.id} ${actor}: metric ${index} label`);
      assert.equal(item.units, expected.unit, `${fixtureCase.id} ${actor}: metric ${index} units`);
      finite(item.value, `${fixtureCase.id} ${actor}: metric ${index}`);
      const tolerance = expected.tolerance;
      assert.ok(Math.abs(item.value - expected.expected) <= tolerance.absolute + tolerance.relative * Math.abs(expected.expected),
        `${fixtureCase.id} ${actor}: ${expected.label} must match its frozen analytical reference`);
      return { label: item.label, units: item.units, value: item.value };
    });
    const expectedCoordinates = fixtureCase.centeredCoordinates.map(point => point.expected);
    assert.deepEqual(result.network.nodeLabels, fixtureCase.input.siteLabels, `${fixtureCase.id} ${actor}: caller labels`);
    assert.deepEqual(result.network.edges, [], `${fixtureCase.id} ${actor}: no inferred graph or bonds`);
    assert.equal(result.network.nodeValues, null, `${fixtureCase.id} ${actor}: no encoded charge/color values`);
    assert.match(result.network.coordinatesMeaning, /arithmetic center.*display uses one Angstrom per reduced length only/u, `${fixtureCase.id} ${actor}: display scope`);
    assert.match(result.network.edgeMeaning, /no chemical bonds are inferred/iu, `${fixtureCase.id} ${actor}: edge scope`);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, expectedCoordinates.length);
    const actualCoordinates = result.network.nodeCoordinatesAngstrom.map((point, site) => point.map((value, axis) => {
      finite(value, `${fixtureCase.id} ${actor}: coordinate ${site}/${axis}`);
      const expected = expectedCoordinates[site][axis];
      const coordinateTolerance = fixtureCase.centeredCoordinates[site].tolerance;
      assert.ok(Math.abs(value - expected) <= coordinateTolerance.absolute
        + coordinateTolerance.relative * Math.abs(expected), `${fixtureCase.id} ${actor}: centered coordinate ${site}/${axis}`);
      return value;
    }));
    assert.match(result.provenance.limits, /no chemical parameterization, dielectric, solvent, periodic model, cutoff, softening, optimization, dynamics, quantum calculation, or molecular-accuracy claim/u);
    return { metrics: actualMetrics, centeredCoordinates: actualCoordinates, nodeLabels: [...result.network.nodeLabels],
      edges: result.network.edges, nodeValues: result.network.nodeValues };
  };
  const defaultPointCase = pointChargeFixture.cases[0];
  await openSolver('first-party-point-charge-coulomb');
  const pointLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await pointLicense.count(), 1, 'first-party point-charge route must expose the project license');
  assert.equal(await pointLicense.evaluate(link => link.href), projectLicenseUrl, 'point-charge notice link must resolve to the copied project LICENSE');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), defaultPointCase.input,
    'point-charge default input matches the first frozen case');
  for (const fixtureCase of pointChargeFixture.cases) {
    await loadCuratedExample('first-party-point-charge-coulomb', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-point-charge-coulomb');
    const humanObserved = assertPointCharge(human, fixtureCase, 'human');
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-point-charge-coulomb', input), fixtureCase.input);
    const scriptObserved = assertPointCharge(scripted, fixtureCase, 'script');
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human and script result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportedPath = await download.path(); assert.ok(exportedPath);
    assert.deepEqual(JSON.parse(readFileSync(exportedPath, 'utf8')), human, `${fixtureCase.id}: export matches human result`);
    pointChargeObservations[fixtureCase.id] = { input: fixtureCase.input, human: humanObserved, script: scriptObserved,
      exportMatchesHuman: true, exportFileName: download.suggestedFilename() };
    if (fixtureCase.id === defaultPointCase.id) {
      const image = capture('first-party-point-charge-coulomb.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      'default supplied point geometry remains contained in the 3D frame');
      assert.deepEqual(human.network.nodeLabels, ['L', 'R']);
      pointChargeObservations[fixtureCase.id].screenshot = image.name;
      pointChargeObservations[fixtureCase.id].screenshotSha256 = image.sha256;
      pointChargeObservations[fixtureCase.id].viewerContained = true;
    }
  }
  check('first-party-point-charge-coulomb-four-curated-cases-human-script-export-and-contained-default-scene', {
    fixtureSha256: pointChargeFixtureSha256, cases: pointChargeObservations,
    expectedScalarCountPerActorAndPhase: 114, actualHumanAndScriptScalarCountPerPhase: 228,
    valuesMeaning: 'Reduced-unit static point-charge descriptors only; this is not a physical molecular energy or force claim.',
  });

  const coulombProbeFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-coulomb-field-probes-reference.json', import.meta.url));
  const coulombProbeFixtureSha256 = sha256(coulombProbeFixtureBytes);
  assert.equal(coulombProbeFixtureSha256, 'f0cbb43bf31680b3a81a081858fd46ce97b88b6c23a19a5b34eeac15a5dd102b');
  assert.equal(coulombProbeFixtureBytes.length, 108742);
  assert.equal(coulombProbeFixtureBytes.includes(0x0d), false);
  const coulombProbeFixture = JSON.parse(coulombProbeFixtureBytes.toString('utf8'));
  const coulombProbeIds = ['probe-equal-pair-midpoint-and-off-axis', 'probe-dipole-midpoint-and-equator',
    'probe-oblique-three-dimensional', 'probe-oblique-double-length'];
  assert.equal(coulombProbeFixture.cases.length, 4);
  assert.deepEqual(coulombProbeFixture.cases.map(item => item.id), coulombProbeIds);
  assert.ok(coulombProbeFixture.cases.every(item => item.metricsInContractOrder.length === 27
    && item.centeredCoordinates.length === 4));
  check('first-party-point-charge-coulomb-probe-frozen-fixture-binding', {
    sha256: coulombProbeFixtureSha256, bytes: coulombProbeFixtureBytes.length,
    caseIds: coulombProbeFixture.cases.map(item => item.id),
    metricsPerCase: coulombProbeFixture.cases.map(item => item.metricsInContractOrder.length),
    centeredCoordinateComponentsPerCase: coulombProbeFixture.cases.map(item => item.centeredCoordinates.length * 3),
    referenceValuesPerActorPhase: 156, conditionalBothActorsBothPhases: 624, browserRowsObserved: false,
    role: 'Frozen reduced-unit analytic references; no calibrated molecular electrostatics claim.',
  });

  const assertCoulombProbe = (result, fixtureCase, actor) => {
    const expected = fixtureCase.metricsInContractOrder;
    assert.equal(result.metrics.length, expected.length, `${fixtureCase.id} ${actor}: metric count`);
    const metrics = result.metrics.map((item, index) => {
      const reference = expected[index];
      assert.equal(item.label, reference.label, `${fixtureCase.id} ${actor}: metric ${index} label`);
      assert.equal(item.units, reference.unit, `${fixtureCase.id} ${actor}: metric ${index} units`);
      finite(item.value, `${fixtureCase.id} ${actor}: metric ${index}`);
      const tolerance = reference.tolerance;
      assert.ok(Math.abs(item.value - reference.expected) <= tolerance.absolute + tolerance.relative * Math.abs(reference.expected),
        `${fixtureCase.id} ${actor}: ${reference.label} differs from frozen analytic reference`);
      return { label: item.label, units: item.units, value: item.value };
    });
    const coordinates = fixtureCase.centeredCoordinates;
    assert.deepEqual(result.network.nodeLabels, coordinates.map(item => item.siteLabel), `${fixtureCase.id} ${actor}: source then query labels`);
    assert.deepEqual(result.network.edges, [], `${fixtureCase.id} ${actor}: no graph edges`);
    assert.equal(result.network.nodeValues, null, `${fixtureCase.id} ${actor}: no charge/color field`);
    assert.match(result.network.coordinatesMeaning, /source-only unweighted arithmetic center.*no physical length/u);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, 4);
    const centered = result.network.nodeCoordinatesAngstrom.map((point, index) => point.map((value, axis) => {
      finite(value, `${fixtureCase.id} ${actor}: coordinate ${index}/${axis}`);
      const expectedValue = coordinates[index].expected[axis];
      assert.ok(Math.abs(value - expectedValue) <= coordinates[index].tolerance.absolute,
        `${fixtureCase.id} ${actor}: centered coordinate ${index}/${axis}`);
      return value;
    }));
    assert.match(result.provenance.queryPolicy, /Uncharged query points report the source-charge potential and signed field/u);
    return { metrics, centeredCoordinates: centered, nodeLabels: [...result.network.nodeLabels], edges: result.network.edges,
      nodeValues: result.network.nodeValues };
  };
  const coulombProbeObservations = {};
  await openSolver('first-party-point-charge-coulomb');
  for (const fixtureCase of coulombProbeFixture.cases) {
    await loadCuratedExample('first-party-point-charge-coulomb', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-point-charge-coulomb');
    const humanObserved = assertCoulombProbe(human, fixtureCase, 'human');
    if (fixtureCase.id === coulombProbeIds[0]) {
      assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
      assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
      assert.equal(await page.locator('#reset-camera').isEnabled(), true);
      const image = capture('first-party-coulomb-field-probes.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      'query point scene remains within the viewer frame');
      coulombProbeObservations[fixtureCase.id] = { image: image.name, imageSha256: image.sha256, viewerContained: true };
    }
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-point-charge-coulomb', input), fixtureCase.input);
    const scriptObserved = assertCoulombProbe(scripted, fixtureCase, 'script');
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human/script result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportStream = await download.createReadStream(); assert.ok(exportStream);
    const exportChunks = []; let exportBytes = 0;
    for await (const chunk of exportStream) {
      exportBytes += chunk.length;
      assert.ok(exportBytes <= MAX_JSON, `${fixtureCase.id}: exported JSON stays within the existing byte cap`);
      exportChunks.push(chunk);
    }
    assert.ok(exportBytes > 0, `${fixtureCase.id}: export is nonempty`);
    assert.deepEqual(JSON.parse(Buffer.concat(exportChunks).toString('utf8')), human, `${fixtureCase.id}: export matches human`);
    coulombProbeObservations[fixtureCase.id] = { ...coulombProbeObservations[fixtureCase.id], input: fixtureCase.input,
      human: humanObserved, script: scriptObserved, exportMatchesHuman: true, exportFileName: download.suggestedFilename(), exportBytes };
  }
  check('first-party-point-charge-coulomb-four-probe-cases-human-script-export-and-contained-scene', {
    fixtureSha256: coulombProbeFixtureSha256, cases: coulombProbeObservations,
    expectedMetricsPerCase: 27, actualHumanAndScriptMetricValuesPerPhase: 216,
    expectedCoordinateComponentsPerCase: 12, actualHumanAndScriptCoordinateComponentsPerPhase: 96,
    valuesMeaning: 'Static arbitrary reduced k=1 source potential and signed field only; no physical calibration or molecular-accuracy claim.',
  });

  const probeStressInput = { name: 'bounded-32-sources-15-queries',
    coordinatesReduced: Array.from({ length: 32 }, (_, i) => [1.5 * (i % 4), 1.5 * (Math.floor(i / 4) % 4), 1.5 * Math.floor(i / 16)]),
    chargesReduced: Array.from({ length: 32 }, (_, i) => i % 2 ? -0.5 : 0.75),
    siteLabels: Array.from({ length: 32 }, (_, i) => `S${i}`),
    probeCoordinatesReduced: Array.from({ length: 15 }, (_, i) => [100 + i, 100, 100]),
    probeLabels: Array.from({ length: 15 }, (_, i) => `Q${i}`) };
  const probeStress = await page.evaluate(async input => window.CrystalSolvers.run('first-party-point-charge-coulomb', input), probeStressInput);
  assert.equal(probeStress.metrics.length, 199);
  assert.ok(probeStress.metrics.every(item => Number.isFinite(item.value)));
  assert.deepEqual(probeStress.network.nodeLabels, [...probeStressInput.siteLabels, ...probeStressInput.probeLabels]);
  assert.deepEqual(probeStress.network.edges, []);
  assert.equal(probeStress.network.nodeValues, null);
  const validProbeInput = coulombProbeFixture.cases[0].input;
  const invalidProbeCases = [
    { id: 'source-probe-coincidence', expectedStatusFragment: 'source-probe pair', input: { ...validProbeInput, name: 'invalid-source-probe', probeCoordinatesReduced: [[-3, 0, 0], [0, 4, 0]] } },
    { id: 'probe-probe-coincidence', expectedStatusFragment: 'probe pair', input: { ...validProbeInput, name: 'invalid-probe-probe', probeCoordinatesReduced: [[0, 4, 0], [0, 4, 0]] } },
    { id: 'source-probe-duplicate-label', expectedStatusFragment: 'Source and probe labels must be globally unique', input: { ...validProbeInput, name: 'invalid-duplicate-label', probeLabels: ['SrcL', 'QryY'] } },
    { id: 'probe-coordinate-out-of-range', expectedStatusFragment: 'Probe coordinates must be finite triples', input: { ...validProbeInput, name: 'invalid-probe-bound', probeCoordinatesReduced: [[201, 0, 0], [0, 4, 0]] } },
  ];
  const invalidProbeObservations = {};
  for (const invalidCase of invalidProbeCases) {
    await runHuman(validProbeInput);
    await page.locator('#input-json').fill(JSON.stringify(invalidCase.input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const invalidStatus = (await page.locator('#run-status').textContent()).trim();
    assert.match(invalidStatus, /source-probe pair|probe pair|labels must be globally unique|Probe coordinates must be|0\.001|RangeError/u);
    assert.ok(invalidStatus.includes(invalidCase.expectedStatusFragment), `${invalidCase.id}: expected the intended validation reason`);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
    assert.equal(await page.locator('#export-button').isDisabled(), true);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
    const state = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(state.hasResult, false);
    invalidProbeObservations[invalidCase.id] = { status: invalidStatus.slice(0, 200),
      clearedRawMetricsExportGeometryAndScriptState: true, precededByValidHumanResult: true };
  }
  check('first-party-point-charge-coulomb-probe-maximum-count-and-success-then-invalid-clear', {
    stressSources: 32, stressProbes: 15, stressMetricCount: probeStress.metrics.length,
    stressNodeCount: probeStress.network.nodeLabels.length, metricLimit: 200, nodeLimit: 64,
    invalidCases: invalidProbeObservations, allInvalidCasesFollowedValidSuccess: true,
  });

  const stressInput = { name: 'bounded-32-site-grid', coordinatesReduced: Array.from({ length: 32 }, (_, i) => [1.5 * (i % 4), 1.5 * (Math.floor(i / 4) % 4), 1.5 * Math.floor(i / 16)]),
    chargesReduced: Array.from({ length: 32 }, (_, i) => i % 2 ? -0.5 : 0.75), siteLabels: Array.from({ length: 32 }, (_, i) => `S${i}`) };
  const stress = await page.evaluate(async input => window.CrystalSolvers.run('first-party-point-charge-coulomb', input), stressInput);
  assert.equal(stress.metrics.length, 139);
  assert.ok(stress.metrics.every(item => Number.isFinite(item.value)));
  const stressExpectedDescriptors = [
    ...pointChargeFixture.cases[0].metricsInContractOrder.slice(0, 11).map(({ label, unit }) => ({ label, units: unit })),
    ...stressInput.siteLabels.flatMap(label => [
      { label: `Potential at ${label}`, units: 'reduced potential' },
      { label: `Force at ${label}, X`, units: 'reduced force' },
      { label: `Force at ${label}, Y`, units: 'reduced force' },
      { label: `Force at ${label}, Z`, units: 'reduced force' },
    ]),
  ];
  assert.deepEqual(stress.metrics.map(({ label, units }) => ({ label, units })), stressExpectedDescriptors,
    '32-site result must retain the exact ordered metric descriptors and units');
  assert.deepEqual(stress.network.nodeLabels, stressInput.siteLabels, '32-site result preserves every caller label in order');
  assert.deepEqual(stress.network.edges, []);
  check('first-party-point-charge-coulomb-32-site-139-metric-contract-bound', {
    siteCount: 32, metricCount: stress.metrics.length, finiteMetrics: true, allCallerLabels: true,
    resultLimit: 200, curatedFixtureCase: false,
  });

  const tooCloseInput = { name: 'too-close-pair', coordinatesReduced: [[0, 0, 0], [0.0005, 0, 0]],
    chargesReduced: [1, -1], siteLabels: ['L', 'R'] };
  await runHuman(defaultPointCase.input);
  await page.locator('#input-json').fill(JSON.stringify(tooCloseInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const tooCloseStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(tooCloseStatus, /separation|0\.001|RangeError|FIRST_PARTY_POINT_CHARGE_COULOMB/u);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).hasResult, false);
  check('first-party-point-charge-coulomb-success-then-too-close-pair-clears-output-export-and-geometry', {
    status: tooCloseStatus.slice(0, 200), successPrecededError: true, invalidPairDistanceReduced: 0.0005,
    errorOutputMetricsExportGeometryAndScriptStateCleared: true,
  });

  await runHuman(defaultPointCase.input);
  const pointPending = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-point-charge-coulomb', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, stressInput);
  assert.deepEqual(pointPending, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).hasResult, false);
  check('first-party-point-charge-coulomb-cancel-and-clear-abort-worker-and-remove-result', {
    cancellation: 'AbortError', outputMetricsExportGeometryAndScriptStateCleared: true,
  });

  const unsafeProbes = await page.evaluate(async () => {
    let getterCalls = 0; let toJSONCalls = 0;
    const coordinates = [[0, 0, 0], [1, 0, 0]];
    Object.defineProperty(coordinates[1], '0', { enumerable: true, configurable: true, get() { getterCalls++; return 1; } });
    const getterInput = { name: 'getter', coordinatesReduced: coordinates, chargesReduced: [1, -1], siteLabels: ['L', 'R'] };
    const toJSONCharges = [1, -1]; Object.defineProperty(toJSONCharges, 'toJSON', { value() { toJSONCalls++; return [1, -1]; } });
    const jsonInput = { name: 'to-json', coordinatesReduced: [[0, 0, 0], [1, 0, 0]], chargesReduced: toJSONCharges, siteLabels: ['L', 'R'] };
    const probeGetterCoordinates = [[0, 2, 0]];
    Object.defineProperty(probeGetterCoordinates[0], '0', { enumerable: true, configurable: true, get() { getterCalls++; return 0; } });
    const probeGetterInput = { name: 'probe-getter', coordinatesReduced: [[0, 0, 0], [2, 0, 0]], chargesReduced: [1, -1], siteLabels: ['L', 'R'], probeCoordinatesReduced: probeGetterCoordinates, probeLabels: ['Q'] };
    const probeToJSONLabels = ['Q']; Object.defineProperty(probeToJSONLabels, 'toJSON', { value() { toJSONCalls++; return ['Q']; } });
    const probeJsonInput = { name: 'probe-to-json', coordinatesReduced: [[0, 0, 0], [2, 0, 0]], chargesReduced: [1, -1], siteLabels: ['L', 'R'], probeCoordinatesReduced: [[0, 1, 0]], probeLabels: probeToJSONLabels };
    const attempt = async input => { try { await window.CrystalSolvers.run('first-party-point-charge-coulomb', input); return 'resolved'; }
      catch { return 'rejected'; } };
    return { getterState: await attempt(getterInput), toJSONState: await attempt(jsonInput),
      probeGetterState: await attempt(probeGetterInput), probeToJSONState: await attempt(probeJsonInput), getterCalls, toJSONCalls };
  });
  assert.deepEqual(unsafeProbes, { getterState: 'rejected', toJSONState: 'rejected', probeGetterState: 'rejected',
    probeToJSONState: 'rejected', getterCalls: 0, toJSONCalls: 0 });
  check('first-party-point-charge-coulomb-script-accessors-and-tojson-rejected-without-invocation', unsafeProbes);
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'point-charge worker must not trigger CSP violations');
  check('first-party-point-charge-coulomb-same-origin-worker-strict-csp-remains-clean');

  const debyeCases = firstPartyDebyeFixture.cases;
  const assertDebye = (result, fixtureCase, actor) => {
    const expectedMetrics = fixtureCase.expectedOutput.metrics;
    const qCount = fixtureCase.input.qValuesReduced.length;
    assert.equal(result.metrics.length, 3 + 2 * qCount, `${fixtureCase.input.name} ${actor}: metric count`);
    const actualMetrics = result.metrics.map((item, index) => {
      finite(item.value, `${fixtureCase.input.name} ${actor}: metric ${index}`);
      return { label: item.label, value: item.value, units: item.units };
    });
    for (let index = 0; index < expectedMetrics.length; index++) {
      const item = result.metrics[index];
      const expected = expectedMetrics[index];
      assert.equal(item.label, expected.label, `${fixtureCase.input.name} ${actor}: metric ${index} label`);
      assert.equal(item.units, expected.units, `${fixtureCase.input.name} ${actor}: metric ${index} units`);
      const tolerance = index === 0 ? firstPartyDebyeFixture.tolerances.siteCount
        : index === 1 ? firstPartyDebyeFixture.tolerances.totalWeight : firstPartyDebyeFixture.tolerances.intensity;
      assert.ok(Math.abs(item.value - expected.value) <= tolerance.absolute + tolerance.relative * Math.abs(expected.value),
        `${fixtureCase.input.name} ${actor}: ${expected.label} differs from frozen interval-derived reference`);
    }
    const selfIndex = 2 + qCount;
    const selfMetric = result.metrics[selfIndex];
    const expectedSelf = fixtureCase.input.weightsReduced.reduce((sum, weight) => sum + weight * weight, 0);
    assert.equal(selfMetric.label, 'Self contribution', `${fixtureCase.input.name} ${actor}: self label`);
    assert.equal(selfMetric.units, 'reduced amplitude squared', `${fixtureCase.input.name} ${actor}: self units`);
    assert.equal(selfMetric.value, expectedSelf, `${fixtureCase.input.name} ${actor}: supplied-weight self sum`);
    const decomposition = fixtureCase.input.qValuesReduced.map((q, index) => {
      const intensity = result.metrics[2 + index];
      const cross = result.metrics[selfIndex + 1 + index];
      assert.equal(intensity.label, `Intensity at q=${String(q)}`, `${fixtureCase.input.name} ${actor}: legacy q label`);
      assert.equal(cross.label, `Pair interference at q=${String(q)}`, `${fixtureCase.input.name} ${actor}: pair q label`);
      assert.equal(cross.units, 'reduced amplitude squared', `${fixtureCase.input.name} ${actor}: pair units`);
      let expectedCross = 0;
      for (let first = 0; first < fixtureCase.input.weightsReduced.length; first++) {
        for (let second = first + 1; second < fixtureCase.input.weightsReduced.length; second++) {
          const a = fixtureCase.input.coordinatesReduced[first];
          const b = fixtureCase.input.coordinatesReduced[second];
          const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          const argument = q * distance;
          const sinc = argument === 0 ? 1 : Math.sin(argument) / argument;
          expectedCross += 2 * fixtureCase.input.weightsReduced[first] * fixtureCase.input.weightsReduced[second] * sinc;
        }
      }
      const tolerance = firstPartyDebyeFixture.tolerances.intensity;
      assert.ok(Math.abs(cross.value - expectedCross) <= tolerance.absolute + tolerance.relative * Math.abs(expectedCross),
        `${fixtureCase.input.name} ${actor}: direct signed pair-term reference`);
      const decompositionAllowance = tolerance.absolute + tolerance.relative * (Math.abs(selfMetric.value) + Math.abs(cross.value));
      assert.ok(Math.abs(intensity.value - selfMetric.value - cross.value) <= decompositionAllowance,
        `${fixtureCase.input.name} ${actor}: component-scaled I≈S+C`);
      return { q: String(q), self: selfMetric.value, pairInterference: cross.value, intensity: intensity.value };
    });
    const expectedNodes = fixtureCase.expectedOutput.nodes;
    assert.deepEqual(result.network.nodeLabels, expectedNodes.map(node => node.label), `${fixtureCase.input.name} ${actor}: caller labels`);
    assert.deepEqual(result.network.edges, [], `${fixtureCase.input.name} ${actor}: no inferred bonds or graph edges`);
    assert.equal(result.network.nodeValues, null, `${fixtureCase.input.name} ${actor}: no encoded scalar field`);
    assert.match(result.network.coordinatesMeaning, /unweighted arithmetic center.*display uses one Angstrom per reduced length only/u);
    assert.match(result.network.edgeMeaning, /No graph edges.*no bonds are inferred/u);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, expectedNodes.length);
    const centeredCoordinatesAngstrom = result.network.nodeCoordinatesAngstrom.map((point, site) => point.map((value, axis) => {
      finite(value, `${fixtureCase.input.name} ${actor}: coordinate ${site}/${axis}`);
      const expected = expectedNodes[site].coordinatesReduced[axis];
      const tolerance = firstPartyDebyeFixture.tolerances.centeredCoordinate;
      assert.ok(Math.abs(value - expected) <= tolerance.absolute + tolerance.relative * Math.abs(expected),
        `${fixtureCase.input.name} ${actor}: centered coordinate ${site}/${axis}`);
      return value;
    }));
    assert.match(result.provenance.limits, /no physical calibration, form factors, species assignment.*molecular-accuracy claim/u);
    return { metrics: actualMetrics, decomposition, centeredCoordinatesAngstrom, nodeLabels: [...result.network.nodeLabels],
      edges: result.network.edges, nodeValues: result.network.nodeValues };
  };
  const assertDebyeTable = async (decomposition, actor) => {
    assert.equal(await page.locator('#debye-decomposition-output').isVisible(), true,
      `Debye ${actor}: decomposition table is visible`);
    const renderedRows = await page.locator('#debye-decomposition-body tr').evaluateAll(rows =>
      rows.map(row => Array.from(row.cells, cell => cell.textContent)));
    const expectedRows = decomposition.map(row => [row.q, String(row.self), String(row.pairInterference), String(row.intensity)]);
    assert.deepEqual(renderedRows, expectedRows, `Debye ${actor}: visible table follows validated metrics`);
  };
  const debyeObservations = {};
  const defaultDebyeCase = debyeCases[0];
  await openSolver('first-party-debye-point-scattering');
  const debyeLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
  assert.equal(await debyeLicense.count(), 1, 'first-party Debye route must expose the project license');
  assert.equal(await debyeLicense.evaluate(link => link.href), projectLicenseUrl,
    'Debye notice link must resolve to the copied project MIT license');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), defaultDebyeCase.input,
    'Debye default input matches the first frozen reference case');
  for (const fixtureCase of debyeCases) {
    await loadCuratedExample('first-party-debye-point-scattering', fixtureCase.input.name, fixtureCase.input);
    const human = await runLoadedHuman('first-party-debye-point-scattering');
    const humanObserved = assertDebye(human, fixtureCase, 'human');
    await assertDebyeTable(humanObserved.decomposition, 'human');
    assert.deepEqual((await page.evaluate(() => window.CrystalSolvers.getState())).result, human,
      `${fixtureCase.input.name}: script-visible state matches human result`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-debye-point-scattering', input), fixtureCase.input);
    const scriptObserved = assertDebye(scripted, fixtureCase, 'script');
    await assertDebyeTable(scriptObserved.decomposition, 'script');
    assert.deepEqual(scripted, human, `${fixtureCase.input.name}: human/script full result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportPath = await download.path(); assert.ok(exportPath);
    const exported = JSON.parse(readFileSync(exportPath, 'utf8'));
    assert.deepEqual(exported, human, `${fixtureCase.input.name}: exported full JSON equals human result`);
    const expectedNodes = fixtureCase.expectedOutput.nodes;
    const expected = { metrics: fixtureCase.expectedOutput.metrics.map(item => ({
      label: item.label, value: item.value, units: item.units })),
      centeredCoordinatesAngstrom: expectedNodes.map(node => [...node.coordinatesReduced]),
      metricTolerances: fixtureCase.expectedOutput.metrics.map((_, index) => index === 0
        ? firstPartyDebyeFixture.tolerances.siteCount : index === 1
          ? firstPartyDebyeFixture.tolerances.totalWeight : firstPartyDebyeFixture.tolerances.intensity),
      centeredCoordinateTolerance: firstPartyDebyeFixture.tolerances.centeredCoordinate };
    debyeObservations[fixtureCase.input.name] = { input: fixtureCase.input, expected,
      human: humanObserved, script: scriptObserved, exportMatchesHuman: true,
      exportFileName: download.suggestedFilename() };
    if (fixtureCase === defaultDebyeCase) {
      const image = capture('first-party-debye-point-scattering.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      'default Debye point scene remains contained in the 3D frame');
      assert.deepEqual(human.network.nodeLabels, ['A', 'B']);
      assert.deepEqual(human.network.edges, []);
      assert.equal(human.network.nodeValues, null);
      assert.equal(human.network.nodeCoordinatesAngstrom.length, 2);
      assert.ok(Math.abs(human.network.nodeCoordinatesAngstrom[0][0] + human.network.nodeCoordinatesAngstrom[1][0]) <= 1e-10);
      debyeObservations[fixtureCase.input.name].screenshot = image.name;
      debyeObservations[fixtureCase.input.name].screenshotSha256 = image.sha256;
      debyeObservations[fixtureCase.input.name].viewerContained = true;
    }
  }
  const debyeActualScalarCountPerPhase = Object.values(debyeObservations).reduce((sum, item) => sum
    + [item.human, item.script].reduce((count, actor) => count + actor.metrics.length
      + actor.centeredCoordinatesAngstrom.reduce((n, row) => n + row.length, 0), 0), 0);
  assert.equal(debyeActualScalarCountPerPhase, 164);
  check('first-party-debye-point-scattering-four-curated-cases-human-script-export-and-contained-default-scene', {
    fixtureSha256: firstPartyDebyeFixtureSha256, cases: debyeObservations,
    uniqueFrozenExpectedScalars: 82, expectedScalarCountPerPhase: 164, actualScalarCountPerPhase: debyeActualScalarCountPerPhase,
    expectedAndActualCombinedScalarCountPerPhase: 328,
    projectedActualScalarCountAcrossBuildAndDeployedPhases: 328,
    exportEvidenceScope: 'The checker parsed the full downloaded JSON and compared it with the human result; only equality and filename are retained, not exported bytes, digest, or payload.',
    valuesMeaning: 'Static isotropic intensity plus reduced self and signed pair-interference components for generic caller-supplied weights and q; no physical or experimental scattering claim.',
  });
  const debyeQObservations = {};
  for (const fixtureCase of firstPartyDebyeQFixture.cases) {
    await loadCuratedExample('first-party-debye-point-scattering', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-debye-point-scattering');
    const humanObserved = assertDebye(human, fixtureCase, 'human');
    await assertDebyeTable(humanObserved.decomposition, 'human q-response');
    assert.deepEqual((await page.evaluate(() => window.CrystalSolvers.getState())).result, human,
      `${fixtureCase.input.name}: q-response script-visible state matches human result`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-debye-point-scattering', input), fixtureCase.input);
    const scriptObserved = assertDebye(scripted, fixtureCase, 'script');
    await assertDebyeTable(scriptObserved.decomposition, 'script q-response');
    assert.deepEqual(scripted, human, `${fixtureCase.input.name}: human/script full result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportPath = await download.path(); assert.ok(exportPath);
    const exported = JSON.parse(readFileSync(exportPath, 'utf8'));
    assert.deepEqual(exported, human, `${fixtureCase.input.name}: exported full JSON equals human result`);
    const expectedNodes = fixtureCase.expectedOutput.nodes;
    const expected = { metrics: fixtureCase.expectedOutput.metrics.map(item => ({ label: item.label, value: item.value, units: item.units })),
      centeredCoordinatesAngstrom: expectedNodes.map(node => [...node.coordinatesReduced]),
      metricTolerances: fixtureCase.expectedOutput.metrics.map((_, index) => index === 0
        ? firstPartyDebyeFixture.tolerances.siteCount : index === 1
          ? firstPartyDebyeFixture.tolerances.totalWeight : firstPartyDebyeFixture.tolerances.intensity),
      centeredCoordinateTolerance: firstPartyDebyeFixture.tolerances.centeredCoordinate };
    debyeQObservations[fixtureCase.id] = { input: fixtureCase.input, qBinary64Identities: fixtureCase.qBinary64Identities,
      analyticIntensity: fixtureCase.analyticIntensity, expected, human: humanObserved, script: scriptObserved,
      exportMatchesHuman: true, exportFileName: download.suggestedFilename() };
  }
  const debyeQScalarsPerCaseAcrossActors = fixtureCase => 2 * (fixtureCase.expectedOutput.metrics.length
    + 1 + fixtureCase.input.qValuesReduced.length
    + fixtureCase.expectedOutput.nodes.reduce((sum, node) => sum + node.coordinatesReduced.length, 0));
  assert.equal(firstPartyDebyeQFixture.cases.reduce((sum, fixtureCase) => sum + debyeQScalarsPerCaseAcrossActors(fixtureCase), 0), 80);
  check('first-party-debye-point-scattering-equal-line-triplet-q-response-human-script-export', {
    fixtureSha256: firstPartyDebyeQFixtureSha256, rootReferenceSha256: firstPartyDebyeQFixture.rootReference.sha256,
    case: debyeQObservations['debye-equal-line-triplet-q-response'], uniqueFrozenExpectedScalars: 20,
      scalarComparisonsPerPhase: debyeQScalarsPerCaseAcrossActors(firstPartyDebyeQFixture.cases[0]),
      additionalAnalyticDecompositionScalars: 1 + firstPartyDebyeQFixture.cases[0].input.qValuesReduced.length,
    sourceOnlyFixture: true, valuesMeaning: 'The frozen values are reduced static isotropic point-model intensities; the appended self/pair terms follow the fixed analytic triplet formulas. No physical or experimental claim.',
  });
  check('first-party-debye-point-scattering-signed-line-triplet-q-response-human-script-export', {
    fixtureSha256: firstPartyDebyeQFixtureSha256, rootReferenceSha256: firstPartyDebyeQFixture.rootReference.sha256,
    case: debyeQObservations['debye-signed-line-triplet-q-response'], uniqueFrozenExpectedScalars: 20,
    additionalAnalyticDecompositionScalars: 1 + firstPartyDebyeQFixture.cases[1].input.qValuesReduced.length,
    scalarComparisonsPerPhase: debyeQScalarsPerCaseAcrossActors(firstPartyDebyeQFixture.cases[1]),
    sourceOnlyFixture: true, valuesMeaning: 'The frozen values are reduced static isotropic point-model intensities; the appended self/pair terms follow the fixed analytic triplet formulas. No physical or experimental claim.',
  });

  const debyeTetrahedronInput = {
    name: 'debye-equal-tetrahedron-decomposition',
    coordinatesReduced: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    weightsReduced: [1, 1, 1, 1], qValuesReduced: [0, 1.1107207345395915, 1.666081101809387],
    siteLabels: ['A', 'B', 'C', 'D'],
  };
  await loadCuratedExample('first-party-debye-point-scattering', 'debye-equal-tetrahedron-decomposition', debyeTetrahedronInput);
  const tetrahedronHuman = await runLoadedHuman('first-party-debye-point-scattering');
  const expectedTetraLabels = ['Site count', 'Total supplied reduced weight',
    ...debyeTetrahedronInput.qValuesReduced.map(q => `Intensity at q=${String(q)}`),
    'Self contribution', ...debyeTetrahedronInput.qValuesReduced.map(q => `Pair interference at q=${String(q)}`)];
  const expectedTetraValues = [4, 4, 16, 4, 4 - 8 / Math.PI, 4, 12, 0, -8 / Math.PI];
  const expectedTetraUnits = ['sites', 'reduced amplitude', ...Array(7).fill('reduced amplitude squared')];
  assert.equal(tetrahedronHuman.metrics.length, 9);
  assert.deepEqual(tetrahedronHuman.metrics.map(({ label }) => label), expectedTetraLabels);
  assert.deepEqual(tetrahedronHuman.metrics.map(({ units }) => units), expectedTetraUnits);
  for (let index = 0; index < expectedTetraValues.length; index++) {
    const expected = expectedTetraValues[index];
    const tolerance = index === 0 ? firstPartyDebyeFixture.tolerances.siteCount
      : index === 1 ? firstPartyDebyeFixture.tolerances.totalWeight : firstPartyDebyeFixture.tolerances.intensity;
    assert.ok(Math.abs(tetrahedronHuman.metrics[index].value - expected)
      <= tolerance.absolute + tolerance.relative * Math.abs(expected), `tetrahedron metric ${index}`);
  }
  for (let index = 0; index < 3; index++) {
    const intensity = tetrahedronHuman.metrics[2 + index].value;
    const self = tetrahedronHuman.metrics[5].value;
    const cross = tetrahedronHuman.metrics[6 + index].value;
    const componentAllowance = 1e-12 + 1e-10 * (Math.abs(self) + Math.abs(cross));
    assert.ok(Math.abs(intensity - self - cross) <= componentAllowance, `tetrahedron I≈S+C ${index}`);
  }
  assert.deepEqual(tetrahedronHuman.network.nodeCoordinatesAngstrom, debyeTetrahedronInput.coordinatesReduced);
  assert.deepEqual(tetrahedronHuman.network.nodeLabels, debyeTetrahedronInput.siteLabels);
  assert.deepEqual(tetrahedronHuman.network.edges, []);
  assert.equal(tetrahedronHuman.network.nodeValues, null);
  assert.match(tetrahedronHuman.network.coordinatesMeaning, /unweighted arithmetic center.*display uses one Angstrom per reduced length only/u);
  const tetrahedronDecomposition = debyeTetrahedronInput.qValuesReduced.map((q, index) => ({
    q: String(q), self: tetrahedronHuman.metrics[5].value,
    pairInterference: tetrahedronHuman.metrics[6 + index].value, intensity: tetrahedronHuman.metrics[2 + index].value,
  }));
  await assertDebyeTable(tetrahedronDecomposition, 'tetrahedron human');
  const tetrahedronScript = await page.evaluate(async input => window.CrystalSolvers.run('first-party-debye-point-scattering', input), debyeTetrahedronInput);
  assert.deepEqual(tetrahedronScript, tetrahedronHuman, 'tetrahedron human/script result parity');
  await assertDebyeTable(tetrahedronDecomposition, 'tetrahedron script');
  assert.deepEqual((await page.evaluate(() => window.CrystalSolvers.getState())).result, tetrahedronHuman,
    'tetrahedron script-visible state matches human result');
  const [tetrahedronDownload] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
  assert.equal(tetrahedronDownload.suggestedFilename(), 'solver-result.json');
  const tetrahedronExportPath = await tetrahedronDownload.path(); assert.ok(tetrahedronExportPath);
  assert.deepEqual(JSON.parse(readFileSync(tetrahedronExportPath, 'utf8')), tetrahedronHuman,
    'tetrahedron exported JSON equals human result');
  check('first-party-debye-point-scattering-tetrahedron-self-pair-interference-human-script-export', {
    curatedInput: debyeTetrahedronInput, expectedMetricLabels: expectedTetraLabels,
    expectedMetricValues: expectedTetraValues, expectedPairFormula: 'C(q)=12*sinc(2*sqrt(2)*q)',
    qBinary64: ['0x0.0p+0', '0x1.1c5831add62e4p+0', '0x1.aa844a84c1455p+0'],
    centeredCoordinates: true, emptyEdges: true, humanScriptAndExportParity: true,
    scope: 'One hand-derived fixed reduced-unit tetrahedron oracle; no physical calibration or uniform accuracy claim.',
  });

  const stressDebyeInput = { name: 'bounded-32-site-64-q-grid',
    coordinatesReduced: Array.from({ length: 32 }, (_, i) => [i % 4, Math.floor(i / 4) % 4, Math.floor(i / 16)]),
    weightsReduced: Array.from({ length: 32 }, (_, i) => i % 2 ? -0.5 : 0.75),
    qValuesReduced: Array.from({ length: 64 }, (_, i) => i * 20 / 63),
    siteLabels: Array.from({ length: 32 }, (_, i) => `S${i}`) };
  const stressDebye = await page.evaluate(async input => window.CrystalSolvers.run('first-party-debye-point-scattering', input), stressDebyeInput);
  assert.equal(stressDebye.metrics.length, 131);
  assert.ok(stressDebye.metrics.every(item => Number.isFinite(item.value)));
  assert.deepEqual(stressDebye.metrics.map(item => item.label), ['Site count', 'Total supplied reduced weight',
    ...stressDebyeInput.qValuesReduced.map(q => `Intensity at q=${String(q)}`), 'Self contribution',
    ...stressDebyeInput.qValuesReduced.map(q => `Pair interference at q=${String(q)}`)]);
  assert.deepEqual(stressDebye.metrics.map(item => item.units), ['sites', 'reduced amplitude', ...Array(129).fill('reduced amplitude squared')]);
  assert.deepEqual(stressDebye.network.nodeLabels, stressDebyeInput.siteLabels);
  assert.equal(await page.locator('#debye-decomposition-output').isVisible(), true);
  assert.equal(await page.locator('#debye-decomposition-body tr').count(), 64);
  check('first-party-debye-point-scattering-32-site-64-q-input-respects-131-metric-budget', {
    siteCount: 32, qCount: 64, metricCount: stressDebye.metrics.length, allFinite: true,
    labelsAndUnitsBound: true, noAdditionalAnalyticalOracleClaim: true,
  });

  const invalidDebyeInput = { ...defaultDebyeCase.input, qValuesReduced: [0.5, 0.5] };
  await runHuman(defaultDebyeCase.input);
  await page.locator('#input-json').fill(JSON.stringify(invalidDebyeInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const invalidDebyeStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(invalidDebyeStatus, /strictly increasing|duplicate|RangeError|DEBYE/u);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#debye-decomposition-output').isVisible(), false);
  assert.equal(await page.locator('#debye-decomposition-body tr').count(), 0);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const invalidDebyeState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(invalidDebyeState.hasResult, false); assert.equal(invalidDebyeState.result, null);
  check('first-party-debye-point-scattering-invalid-q-after-success-clears-output-export-and-geometry', {
    invalidQValues: invalidDebyeInput.qValuesReduced, successPrecededError: true,
    status: invalidDebyeStatus.slice(0, 220), outputMetricsExportGeometryAndScriptStateCleared: true,
  });

  await runHuman(defaultDebyeCase.input);
  const pendingDebye = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-debye-point-scattering', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, stressDebyeInput);
  assert.deepEqual(pendingDebye, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#debye-decomposition-output').isVisible(), false);
  assert.equal(await page.locator('#debye-decomposition-body tr').count(), 0);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const clearedDebyeState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(clearedDebyeState.hasResult, false); assert.equal(clearedDebyeState.result, null);
  check('first-party-debye-point-scattering-cancel-and-clear-remove-worker-result-and-geometry', {
    cancellation: 'AbortError', outputMetricsExportGeometryAndScriptStateCleared: true,
  });

  const debyeUnsafeProbes = await page.evaluate(async () => {
    let getterCalls = 0; let toJSONCalls = 0;
    const coordinates = [[0, 0, 0], [1, 0, 0]];
    const getter = function() { getterCalls++; return 1; };
    Object.defineProperty(coordinates[1], '0', { enumerable: true, configurable: true, get: getter });
    Object.getOwnPropertyDescriptor(coordinates[1], '0').get.call(coordinates[1]);
    const getterPositiveControlCalls = getterCalls; getterCalls = 0;
    const getterInput = { name: 'getter', coordinatesReduced: coordinates, weightsReduced: [1, -1], qValuesReduced: [0, 1], siteLabels: ['A', 'B'] };
    const weights = [1, -1]; Object.defineProperty(weights, 'toJSON', { value() { toJSONCalls++; return [1, -1]; } });
    Object.getOwnPropertyDescriptor(weights, 'toJSON').value.call(weights);
    const toJSONPositiveControlCalls = toJSONCalls; toJSONCalls = 0;
    const jsonInput = { name: 'to-json', coordinatesReduced: [[0, 0, 0], [1, 0, 0]], weightsReduced: weights, qValuesReduced: [0, 1], siteLabels: ['A', 'B'] };
    const attempt = async input => {
      try { await window.CrystalSolvers.run('first-party-debye-point-scattering', input); return { state: 'resolved', errorName: null }; }
      catch (error) { return { state: 'rejected', errorName: error?.name ?? null }; }
    };
    return { getter: await attempt(getterInput), toJSON: await attempt(jsonInput), getterCalls, toJSONCalls,
      getterPositiveControlCalls, toJSONPositiveControlCalls };
  });
  assert.deepEqual(debyeUnsafeProbes, { getter: { state: 'rejected', errorName: 'TypeError' },
    toJSON: { state: 'rejected', errorName: 'TypeError' }, getterCalls: 0, toJSONCalls: 0,
    getterPositiveControlCalls: 1, toJSONPositiveControlCalls: 1 });
  check('first-party-debye-point-scattering-accessors-and-tojson-rejected-without-invocation', debyeUnsafeProbes);
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'Debye worker must not trigger CSP violations');
  check('first-party-debye-point-scattering-same-origin-worker-strict-csp-remains-clean');

  const pairHistogramExpectedMetrics = fixtureCase => {
    const { input, expected } = fixtureCase;
    const distances = [];
    let firstIndex = -1, secondIndex = -1, maximum = -Infinity;
    for (let first = 0; first < input.coordinatesAngstrom.length; first++) {
      for (let second = first + 1; second < input.coordinatesAngstrom.length; second++) {
        const a = input.coordinatesAngstrom[first], b = input.coordinatesAngstrom[second];
        const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        distances.push(distance);
        if (distance > maximum) { maximum = distance; firstIndex = first; secondIndex = second; }
      }
    }
    const sumSquares = fixtureCase.exactPairSquaredDistancesAngstrom2.reduce((sum, value) => sum + value, 0);
    const summary = [Math.min(...distances), distances.reduce((sum, value) => sum + value, 0) / distances.length,
      Math.sqrt(sumSquares / distances.length), maximum];
    const bins = expected.binCounts;
    const labels = ['Point count','Total unordered pair count','Binned pair count','Underflow pair count','Overflow pair count','Nonempty bin count'];
    const values = [input.coordinatesAngstrom.length, expected.totalUnorderedPairCount,
      bins.reduce((sum, count) => sum + count, 0), expected.underflowPairCount, expected.overflowPairCount,
      bins.filter(count => count > 0).length];
    const units = ['points','unordered pairs','unordered pairs','unordered pairs','unordered pairs','bins'];
    for (let index = 0; index < bins.length; index++) {
      const upper = input.binEdgesAngstrom[index + 1];
      const closing = index === bins.length - 1 ? ']' : ')';
      labels.push(`Bin ${index + 1} pair count [${String(input.binEdgesAngstrom[index])}, ${String(upper)}${closing} Å`);
      values.push(bins[index]); units.push('unordered pairs');
    }
    const summaryLabels = ['Minimum pair separation','Mean pair separation','RMS pair separation','Maximum pair separation'];
    for (let index = 0; index < summaryLabels.length; index++) {
      labels.push(summaryLabels[index]); values.push(summary[index]); units.push('Å');
    }
    return { labels, values, units, pairMeasurement: {
      kind: 'geometric-point-pair-distance', firstIndex, secondIndex,
      firstLabel: input.siteLabels[firstIndex], secondLabel: input.siteLabels[secondIndex],
      distanceAngstrom: maximum, meaning: 'Geometric point-pair measurement; not a chemical bond.',
    } };
  };
  const assertPairHistogram = async (result, fixtureCase, actor) => {
    const reference = pairHistogramExpectedMetrics(fixtureCase);
    assert.equal(result.metrics.length, reference.values.length, `${fixtureCase.id} ${actor}: metric count`);
    result.metrics.forEach((item, index) => {
      assert.equal(item.label, reference.labels[index], `${fixtureCase.id} ${actor}: metric label ${index}`);
      assert.equal(item.units, reference.units[index], `${fixtureCase.id} ${actor}: metric units ${index}`);
      const countMetric = index < reference.values.length - 4;
      if (countMetric) assert.equal(item.value, reference.values[index], `${fixtureCase.id} ${actor}: exact integer reference ${index}`);
      else {
        const expected = reference.values[index], scale = Math.max(Math.abs(item.value), Math.abs(expected));
        assert.ok(scale === 0 ? item.value === expected : Math.abs(item.value - expected) <= 1e-12 * scale,
          `${fixtureCase.id} ${actor}: pair summary agrees with the frozen analytic reference ${index}`);
      }
    });
    assert.deepEqual(result.pairMeasurement, reference.pairMeasurement);
    assert.deepEqual(result.network.nodeLabels, fixtureCase.input.siteLabels);
    assert.deepEqual(result.network.edges, []); assert.equal(result.network.nodeValues, null);
    assert.match(result.network.coordinatesMeaning, /display only; histogram uses the original coordinates/u);
    const center = [0,1,2].map(axis => fixtureCase.input.coordinatesAngstrom.reduce((sum, point) => sum + point[axis], 0) / fixtureCase.input.coordinatesAngstrom.length);
    result.network.nodeCoordinatesAngstrom.forEach((point, index) => point.forEach((value, axis) => {
      finite(value, `${fixtureCase.id} ${actor}: centered coordinate`);
      assert.ok(Math.abs(value - (fixtureCase.input.coordinatesAngstrom[index][axis] - center[axis])) <= 1e-12);
    }));
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'PAIR MEASUREMENT · INTERACTIVE 3D');
    assert.match(await page.locator('#geometry-note').textContent(), /Maximum point-pair measurement.*not a bond/u);
    assert.match(result.provenance.limits, /no chemistry.*RDF\/g\(r\).*physical PDF/u);
    return { metrics: result.metrics.map(item => ({ label: item.label, value: item.value, units: item.units })),
      centeredCoordinatesAngstrom: result.network.nodeCoordinatesAngstrom, labels: result.network.nodeLabels };
  };
  await openSolver('first-party-pair-distance-histogram');
  const pairHistogramCases = pairHistogramFixture.cases;
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), pairHistogramCases[0].input,
    'the first interior-bin hand reference is the default');
  const pairHistogramObservations = {};
  for (let caseIndex = 0; caseIndex < pairHistogramCases.length; caseIndex++) {
    const fixtureCase = pairHistogramCases[caseIndex];
    const chooserInput = JSON.parse(JSON.stringify(fixtureCase.input));
    await loadCuratedExample('first-party-pair-distance-histogram', fixtureCase.id, chooserInput);
    const human = await runLoadedHuman('first-party-pair-distance-histogram');
    const humanValues = await assertPairHistogram(human, fixtureCase, 'human');
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-pair-distance-histogram', input), chooserInput);
    assert.deepEqual(await assertPairHistogram(scripted, fixtureCase, 'script'), humanValues);
    assert.deepEqual(scripted, human);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportPath = await download.path(); assert.ok(exportPath);
    assert.deepEqual(JSON.parse(readFileSync(exportPath, 'utf8')), human);
    pairHistogramObservations[fixtureCase.id] = { input: fixtureCase.input, expected: fixtureCase.expected,
      humanAndScriptMatch: true, exportMatchesHuman: true };
    if (caseIndex === 0) {
      const image = capture('first-party-pair-distance-histogram.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1);
      pairHistogramObservations[fixtureCase.id].screenshot = image.name;
    }
  }
  check('first-party-pair-distance-histogram-four-hand-cases-human-script-export-and-default-scene', {
    fixtureSha256: pairHistogramFixtureSha256, cases: pairHistogramObservations,
    maxReferenceComparisonsPerActor: 42, valuesMeaning: 'Raw unweighted counts plus all-pair geometric summary values; no bond or RDF meaning.',
  });

  const histogramStressInput = { name: 'maximum-points-and-bins',
    coordinatesAngstrom: Array.from({ length: 32 }, (_, index) => [index % 4, Math.floor(index / 4) % 4, Math.floor(index / 16)]),
    siteLabels: Array.from({ length: 32 }, (_, index) => `S${index}`), binEdgesAngstrom: Array.from({ length: 33 }, (_, index) => index) };
  const histogramStress = await page.evaluate(async input => window.CrystalSolvers.run('first-party-pair-distance-histogram', input), histogramStressInput);
  assert.equal(histogramStress.metrics.length, 42); assert.ok(histogramStress.metrics.every(item => Number.isFinite(item.value)));
  assert.equal(histogramStress.metrics[1].value, 496);
  assert.equal(histogramStress.metrics.slice(6, -4).reduce((sum, item) => sum + item.value, 0)
    + histogramStress.metrics[3].value + histogramStress.metrics[4].value, 496);
  assert.equal(histogramStress.metrics.at(-1).value, histogramStress.pairMeasurement.distanceAngstrom);
  check('first-party-pair-distance-histogram-32-point-32-bin-42-metric-bound', {
    points: 32, bins: 32, metrics: histogramStress.metrics.length, expectedPairCount: 496,
    accountingConserved: true, valuesFinite: true,
  });

  const invalidHistogramInput = { ...pairHistogramCases[0].input, binEdgesAngstrom: [0, 0, 1] };
  await runHuman(pairHistogramCases[0].input);
  await page.locator('#input-json').fill(JSON.stringify(invalidHistogramInput)); await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const invalidHistogramState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(invalidHistogramState.hasResult, false); assert.equal(invalidHistogramState.result, null);
  check('first-party-pair-distance-histogram-invalid-input-after-success-clears-output-metrics-export-and-geometry', {
    duplicateEdges: invalidHistogramInput.binEdgesAngstrom, successPrecededError: true, stateCleared: true,
  });

  await runHuman(pairHistogramCases[0].input);
  const pendingHistogram = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-pair-distance-histogram', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, histogramStressInput);
  assert.deepEqual(pendingHistogram, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  const clearedHistogramState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(clearedHistogramState.hasResult, false); assert.equal(clearedHistogramState.result, null);
  check('first-party-pair-distance-histogram-cancel-and-clear-remove-worker-result-and-geometry', {
    cancellation: 'AbortError', clearRemovesOutputMetricsExportAndGeometry: true,
  });

  const histogramUnsafeProbes = await page.evaluate(async () => {
    let getterCalls = 0; let toJSONCalls = 0;
    const coordinates = [[0,0,0],[1,0,0]];
    Object.defineProperty(coordinates[1], '0', { enumerable: true, configurable: true, get() { getterCalls++; return 1; } });
    Object.getOwnPropertyDescriptor(coordinates[1], '0').get.call(coordinates[1]); const getterPositiveControl = getterCalls; getterCalls = 0;
    const labels = ['A','B']; Object.defineProperty(labels, 'toJSON', { value() { toJSONCalls++; return ['A','B']; } });
    Object.getOwnPropertyDescriptor(labels, 'toJSON').value.call(labels); const toJSONPositiveControl = toJSONCalls; toJSONCalls = 0;
    const attempt = async input => { try { await window.CrystalSolvers.run('first-party-pair-distance-histogram', input); return 'resolved'; } catch { return 'rejected'; } };
    const base = { name: 'unsafe probe', coordinatesAngstrom: coordinates, siteLabels: ['A','B'], binEdgesAngstrom: [0,2] };
    const getterState = await attempt(base);
    const jsonState = await attempt({ name: 'unsafe json', coordinatesAngstrom: [[0,0,0],[1,0,0]], siteLabels: labels, binEdgesAngstrom: [0,2] });
    return { getterState, jsonState, getterCalls, toJSONCalls, getterPositiveControl, toJSONPositiveControl };
  });
  assert.deepEqual(histogramUnsafeProbes, { getterState: 'rejected', jsonState: 'rejected', getterCalls: 0,
    toJSONCalls: 0, getterPositiveControl: 1, toJSONPositiveControl: 1 });
  check('first-party-pair-distance-histogram-accessors-and-tojson-rejected-without-invocation', histogramUnsafeProbes);

  const histogramWorkerObservations = pairHistogramWorkerUrls.map(raw => {
    const url = new URL(raw); return { origin: url.origin, version: url.searchParams.get('v') };
  });
  assert.ok(histogramWorkerObservations.length >= 1); assert.equal(pairHistogramWorkerUrlOverflow, 0);
  for (const item of histogramWorkerObservations) { assert.equal(item.origin, new URL(normalizedBase).origin); assert.equal(item.version, EXPECTED_COMMIT); }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-pair-distance-histogram-same-origin-versioned-worker-strict-csp', {
    workerObservations: histogramWorkerObservations, workerCount: histogramWorkerObservations.length, workerUrlOverflow: pairHistogramWorkerUrlOverflow,
    sameOrigin: true, versionBoundToExpectedCommit: true, cspViolations: 0,
  });

  const sphereCase = id => sphereUnionFixture.cases.find(item => item.id === id);
  const assertSphereGeometry = (result, input, actor) => {
    assert.equal(result.sphereGeometry?.kind, 'sampled-expanded-spheres', `${actor}: typed sphere geometry`);
    assert.equal(result.network, null, `${actor}: no generic network output`);
    assert.deepEqual(result.sphereGeometry.centersAngstrom, input.coordinatesAngstrom, `${actor}: centers remain caller coordinates`);
    assert.deepEqual(result.sphereGeometry.siteLabels, input.siteLabels, `${actor}: labels remain caller labels`);
    const probe = input.probeRadiusAngstrom ?? 0.25;
    assert.deepEqual(result.sphereGeometry.expandedRadiiAngstrom, input.sphereRadiiAngstrom.map(radius => radius + probe), `${actor}: display radii match the expanded input`);
    assert.equal(result.sphereGeometry.samplesPerSphere, input.samplesPerSphere ?? 1024);
    assert.ok(result.sphereGeometry.estimatedAreasAngstrom2.every(Number.isFinite));
    return result.sphereGeometry;
  };
  const sphereDefault = { name: 'Single sphere', coordinatesAngstrom: [[0,0,0]], siteLabels: ['A'], sphereRadiiAngstrom: [1] };
  await openSolver('first-party-sphere-union-area');
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), sphereDefault,
    'the one-site caller sphere is the route default and remains accepted by the geometry result type');
  const singleSphereHuman = await runLoadedHuman('first-party-sphere-union-area');
  const singleSphereGeometry = assertSphereGeometry(singleSphereHuman, sphereDefault, 'single human');
  assert.equal(singleSphereGeometry.centersAngstrom.length, 1);
  assert.equal(singleSphereGeometry.expandedRadiiAngstrom[0], 1.25);
  const singleSphereScript = await page.evaluate(async input => window.CrystalSolvers.run('first-party-sphere-union-area', input), sphereDefault);
  assert.deepEqual(singleSphereScript, singleSphereHuman);
  const sphereCuratedObservations = {};
  for (const fixtureCase of ['disjoint-spheres', 'equal-partial-overlap-x-axis', 'unequal-concentric-containment'].map(sphereCase)) {
    const chooserInput = JSON.parse(JSON.stringify(fixtureCase.input));
    await loadCuratedExample('first-party-sphere-union-area', fixtureCase.id, chooserInput);
    const human = await runLoadedHuman('first-party-sphere-union-area');
    const geometry = assertSphereGeometry(human, fixtureCase.input, `human ${fixtureCase.id}`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-sphere-union-area', input), chooserInput);
    assert.deepEqual(assertSphereGeometry(scripted, fixtureCase.input, `script ${fixtureCase.id}`), geometry);
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human and script results match`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportPath = await download.path(); assert.ok(exportPath);
    assert.deepEqual(JSON.parse(readFileSync(exportPath, 'utf8')), human);
    sphereCuratedObservations[fixtureCase.id] = { humanScriptMatch: true, exportMatchesHuman: true,
      expandedRadiiAngstrom: geometry.expandedRadiiAngstrom, centersAngstrom: geometry.centersAngstrom };
    if (fixtureCase.id === 'equal-partial-overlap-x-axis') {
      const expectedTotal = fixtureCase.expected.totalAreaPiMultiple * Math.PI;
      const actualTotal = human.metrics.find(row => row.label === 'Total estimated exposed area')?.value;
      assert.ok(Number.isFinite(actualTotal));
      assert.ok(Math.abs(actualTotal - expectedTotal) / expectedTotal <= fixtureCase.expected.relativeAreaErrorBound,
        'fixed x-overlap output remains inside its fixture-specific analytical cap tolerance');
      const screenshot = capture('first-party-sphere-union-area-overlap.png', await page.locator('#viewer-host canvas').first().screenshot());
      sphereCuratedObservations[fixtureCase.id].screenshot = screenshot.name;
    }
  }
  check('first-party-sphere-union-area-single-and-three-curated-human-script-export-parity', {
    fixtureSha256: sphereUnionFixtureSha256, defaultSingleSiteAccepted: true,
    curatedCases: sphereCuratedObservations, numericReferenceScope: 'Only fixture-declared exact cases and the fixed x-overlap tolerance; no general accuracy claim.',
  });

  const sphereBoundsInput = { name: 'maximum radius and translated centers',
    coordinatesAngstrom: [[1000,-1000,1000],[-1000,1000,-1000]], siteLabels: ['FarA','FarB'],
    sphereRadiiAngstrom: [50,50], probeRadiusAngstrom: 5, samplesPerSphere: 256 };
  const sphereBoundsResult = await page.evaluate(async input => window.CrystalSolvers.run('first-party-sphere-union-area', input), sphereBoundsInput);
  const sphereBoundsGeometry = assertSphereGeometry(sphereBoundsResult, sphereBoundsInput, 'maximum display bounds');
  assert.deepEqual(sphereBoundsGeometry.expandedRadiiAngstrom, [55,55]);
  assert.ok(await page.locator('#viewer-host canvas').count() > 0, 'maximum-bounds sphere geometry is presented in the 3D canvas');
  assert.equal(await page.locator('#reset-camera').isDisabled(), false, 'maximum-bounds camera reset is available');
  await page.locator('#reset-camera').click();
  setDiagnosticPhase('solver-visual-capture', 'first-party-sphere-union-area:maximum-bounds-capture');
  const sphereProjectionTelemetry = await page.evaluate(() => typeof window.CrystalSolvers?.getViewerProjectionDiagnostic === 'function'
    ? window.CrystalSolvers.getViewerProjectionDiagnostic()
    : { schema: 'crystaldeveloper.viewer-projection-diagnostic.v1', status: 'unavailable', reason: 'diagnostic-hook-unavailable' });
  evidence.viewerDiagnostics.sphereUnionAreaMaximumBounds = sphereProjectionTelemetry;
  save();
  emitSphereProjectionNotice(sphereProjectionTelemetry);
  const maxBoundsScreenshot = captureDiagnostic('first-party-sphere-union-area-max-bounds.png', await page.locator('#viewer-host canvas').first().screenshot());
  check('first-party-sphere-union-area-maximum-bounds-display-diagnostic-unqualified', {
    centersAngstrom: sphereBoundsGeometry.centersAngstrom, expandedRadiiAngstrom: sphereBoundsGeometry.expandedRadiiAngstrom,
    cameraReset: true, canvasPresent: true, screenshot: maxBoundsScreenshot.name,
    visualDisposition: maxBoundsScreenshot.visualDisposition, visualWarning: maxBoundsScreenshot.visualWarning,
    meaning: 'Numeric bounds and reset are exercised; extreme-coordinate visual fit/visibility remain unverified.',
  });

  const invalidSphereInput = { ...sphereDefault, sphereRadiiAngstrom: [0] };
  await runHuman(sphereDefault);
  await page.locator('#input-json').fill(JSON.stringify(invalidSphereInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const sphereCancel = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-sphere-union-area', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, { name: 'cancel active sphere worker', coordinatesAngstrom: Array.from({ length: 24 }, (_, index) => [index * 4, 0, 0]),
    siteLabels: Array.from({ length: 24 }, (_, index) => `S${index}`), sphereRadiiAngstrom: Array.from({ length: 24 }, () => 50),
    probeRadiusAngstrom: 5, samplesPerSphere: 4096 });
  assert.deepEqual(sphereCancel, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const sphereWorkerObservations = sphereUnionWorkerUrls.map(raw => {
    const url = new URL(raw); return { origin: url.origin, version: url.searchParams.get('v') };
  });
  assert.ok(sphereWorkerObservations.length >= 1);
  assert.equal(sphereUnionWorkerUrlOverflow, 0);
  for (const item of sphereWorkerObservations) { assert.equal(item.origin, new URL(normalizedBase).origin); assert.equal(item.version, EXPECTED_COMMIT); }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-sphere-union-area-invalid-abort-clear-and-same-origin-worker-csp', {
    invalidRejectedBeforeWorker: true, cancellation: 'AbortError', clearRemovesOutputExportAndGeometry: true,
    workerCount: sphereWorkerObservations.length, workerUrlOverflow: sphereUnionWorkerUrlOverflow,
    sameOrigin: true, versionBoundToExpectedCommit: true, cspViolations: 0,
  });

  const signedTorsionFixture = firstPartySignedTorsionFixture;
  const signedTorsionCases = signedTorsionFixture.cases;
  const assertSignedTorsion = (result, fixtureCase, actor) => {
    assert.equal(result.metrics.length, fixtureCase.metrics.length, `${fixtureCase.id} ${actor}: metric count`);
    const actualMetrics = result.metrics.map((item, index) => {
      const expected = fixtureCase.metrics[index];
      assert.equal(item.label, expected.label, `${fixtureCase.id} ${actor}: metric ${index} label`);
      assert.equal(item.units, expected.units, `${fixtureCase.id} ${actor}: metric ${index} units`);
      finite(item.value, `${fixtureCase.id} ${actor}: metric ${index}`);
      const metricIndex = index % 4;
      const tolerance = metricIndex === 0 ? 1e-9 : metricIndex === 1 ? 1e-8 : 1e-9;
      assert.ok(Math.abs(item.value - expected.value) <= tolerance,
        `${fixtureCase.id} ${actor}: ${expected.label} differs from its frozen analytic value`);
      return { label: item.label, value: item.value, units: item.units };
    });
    assert.equal(result.network.nodeLabels.length, fixtureCase.input.siteLabels.length);
    assert.deepEqual(result.network.nodeLabels, fixtureCase.input.siteLabels, `${fixtureCase.id} ${actor}: exact caller labels`);
    assert.deepEqual(result.network.edges, [], `${fixtureCase.id} ${actor}: no inferred edges`);
    assert.equal(result.network.nodeValues, null, `${fixtureCase.id} ${actor}: no scalar point values`);
    assert.equal(result.network.nodeCoordinatesAngstrom.length, fixtureCase.centeredSuppliedCoordinates.length);
    const centeredCoordinates = result.network.nodeCoordinatesAngstrom.map((point, site) => point.map((value, axis) => {
      finite(value, `${fixtureCase.id} ${actor}: centered coordinate ${site}/${axis}`);
      const expected = fixtureCase.centeredSuppliedCoordinates[site].valueAngstrom[axis];
      assert.ok(Math.abs(value - expected) <= 1e-10,
        `${fixtureCase.id} ${actor}: centered coordinate ${site}/${axis} differs from frozen mean-centering`);
      return value;
    }));
    assert.match(result.network.coordinatesMeaning, /arithmetic-mean-centered copy of the caller-supplied Angstrom coordinates/iu);
    assert.match(result.network.edgeMeaning, /No connectivity supplied or inferred/u);
    assert.match(result.summary, /no atom identity, connectivity, energy, force, chemical chirality, or biological interpretation/u);
    assert.match(result.provenance.model, /no atom typing or inferred bonds/u);
    return { metrics: actualMetrics, centeredCoordinates, nodeLabels: [...result.network.nodeLabels], edges: result.network.edges, nodeValues: result.network.nodeValues };
  };
  await openSolver('first-party-coulomb-matrix-spectrum');
  const coulombDefault = coulombSpectrumFixture.cases[0].input;
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), coulombDefault);
  const coulombObserved = [];
  for (const fixtureCase of coulombSpectrumFixture.cases) {
    let ordinaryScreenshot = null;
    await loadCuratedExample('first-party-coulomb-matrix-spectrum', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-coulomb-matrix-spectrum');
    assert.notEqual((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL', `${fixtureCase.id}: XYZ structure reached the viewer`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-coulomb-matrix-spectrum', input), fixtureCase.input);
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human and script results match`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportPath = await download.path();
    assert.ok(exportPath);
    assert.deepEqual(JSON.parse(readFileSync(exportPath, 'utf8')), human, `${fixtureCase.id}: downloaded JSON equals validated human result`);
    assert.equal(human.structure?.format, 'xyz');
    assert.equal(human.structure?.units, 'Å');
    const xyzRows = human.structure.data.trim().split('\n');
    assert.equal(Number(xyzRows[0]), fixtureCase.input.atomicNumbers.length);
    const symbols = fixtureCase.input.atomicNumbers.map(number => ({ 1: 'H', 2: 'He', 3: 'Li', 4: 'Be', 5: 'B', 6: 'C', 7: 'N', 8: 'O', 9: 'F', 10: 'Ne', 11: 'Na', 12: 'Mg', 13: 'Al', 14: 'Si', 15: 'P', 16: 'S', 17: 'Cl', 18: 'Ar' })[number]);
    assert.deepEqual(xyzRows.slice(2).map(row => row.trim().split(/\s+/u)[0]), symbols, 'XYZ preserves supplied element numbers/order');
    const displayedPoints = xyzRows.slice(2).map(row => row.trim().split(/\s+/u).slice(1).map(Number));
    assert.ok(displayedPoints.flat().every(value => Number.isFinite(value) && Math.abs(value) <= 106));
    for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(displayedPoints.reduce((sum, row) => sum + row[axis], 0)) <= 2e-9,
      `${fixtureCase.id}: display coordinates are centered`);
    const expected = fixtureCase.expectedEigenvaluesAscending;
    assert.equal(human.metrics.length, expected.length + 3);
    assert.equal(metric(human, 'Atom count')?.value, expected.length);
    assert.equal(metric(human, 'Coulomb-matrix trace')?.units, 'descriptor units');
    assert.equal(metric(human, 'Coulomb-matrix Frobenius norm')?.units, 'descriptor units');
    assert.ok(Math.abs(metric(human, 'Coulomb-matrix trace').value - fixtureCase.expectedTrace) <= 2e-11);
    assert.ok(Math.abs(metric(human, 'Coulomb-matrix Frobenius norm').value - fixtureCase.expectedFrobeniusNorm) <= 2e-11);
    expected.forEach((value, index) => {
      const row = metric(human, `Sorted eigenvalue ${index + 1}`);
      assert.equal(row.units, 'descriptor units');
      assert.ok(Math.abs(row.value - value) <= 2e-11, `${fixtureCase.id}: eigenvalue ${index + 1}`);
    });
    if (fixtureCase.id === 'homonuclear-hydrogen-pair') {
      assert.ok(await page.locator('#viewer-host canvas').count() > 0, 'ordinary hydrogen-pair geometry is presented in the 3D canvas');
      assert.equal(await page.locator('#reset-camera').isDisabled(), false, 'ordinary hydrogen-pair camera reset is available');
      await page.locator('#reset-camera').click();
      const ordinaryShot = capture('first-party-coulomb-matrix-spectrum-ordinary.png',
        await page.locator('#viewer-host canvas').first().screenshot());
      ordinaryScreenshot = { name: ordinaryShot.name, sceneInkPixels: ordinaryShot.sceneInk.sceneInkPixels,
        visualDisposition: 'ordinary-representative-scene-ink-checked' };
    }
    coulombObserved.push({ caseId: fixtureCase.id, humanScriptParity: true, exportMatchesValidatedResult: true,
      metricCount: human.metrics.length, xyzUnit: human.structure?.units, viewerShown: true,
      suppliedElementsAndCenteredCoordinates: true, ...(ordinaryScreenshot ? { ordinaryScreenshot } : {}) });
  }
  const maxCoulombCoordinates = [];
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) {
    maxCoulombCoordinates.push([-100 + x * 0.25, -100 + y * 0.25, -100 + z * 0.25]);
  }
  const maxCoulombInput = { name: '24-site-display-extent', atomicNumbers: Array(24).fill(1),
    coordinatesBohr: [...maxCoulombCoordinates.slice(0, 23), [100, 100, 100]],
    siteLabels: Array.from({ length: 24 }, (_, index) => `H${index + 1}`) };
  await page.locator('#input-json').fill(JSON.stringify(maxCoulombInput));
  const maxCoulombHuman = await runLoadedHuman('first-party-coulomb-matrix-spectrum');
  const maxCoulombScript = await page.evaluate(async input => window.CrystalSolvers.run('first-party-coulomb-matrix-spectrum', input), maxCoulombInput);
  assert.deepEqual(maxCoulombScript, maxCoulombHuman, 'maximum-size human and script results match');
  assert.equal(maxCoulombHuman.metrics.length, 27);
  assert.equal(maxCoulombHuman.structure?.format, 'xyz');
  assert.notEqual((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.ok(await page.locator('#viewer-host canvas').count() > 0, 'maximum-size XYZ is presented in the 3D canvas');
  const maxXyzRows = maxCoulombHuman.structure.data.trim().split('\n');
  assert.equal(Number(maxXyzRows[0]), 24);
  const maxDisplayedPoints = maxXyzRows.slice(2).map(row => row.trim().split(/\s+/u).slice(1).map(Number));
  const maxDisplayedExtentAngstrom = Math.max(...maxDisplayedPoints.flat().map(Math.abs));
  assert.ok(maxDisplayedExtentAngstrom > 100 && maxDisplayedExtentAngstrom <= 106,
    `maximum accepted centered XYZ extent is bounded, got ${maxDisplayedExtentAngstrom} Å`);
  for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(maxDisplayedPoints.reduce((sum, row) => sum + row[axis], 0)) <= 2e-8,
    `maximum-size display coordinates are centered on axis ${axis}`);
  assert.equal(await page.locator('#reset-camera').isDisabled(), false, 'maximum-extent camera reset is available');
  await page.locator('#reset-camera').click();
  const maxCoulombShot = captureDiagnostic('first-party-coulomb-matrix-spectrum.png',
    await page.locator('#viewer-host canvas').first().screenshot());
  coulombObserved.push({ caseId: 'maximum-accepted-24-site-display-extent', humanScriptParity: true,
    metricCount: maxCoulombHuman.metrics.length, all24AtomsInXYZ: true, centered: true,
    maxDisplayExtentAngstrom: maxDisplayedExtentAngstrom, viewerShown: true, cameraReset: true,
    sceneInkPixels: maxCoulombShot.sceneInk.sceneInkPixels, screenshot: maxCoulombShot.name,
    visualDisposition: maxCoulombShot.visualDisposition, visualWarning: maxCoulombShot.visualWarning,
    visualFitDisposition: 'extreme-coordinate visual fit/visibility unverified' });
  check('first-party-coulomb-matrix-spectrum-curated-plus-24-site-human-script-export-and-centered-xyz', {
    fixtureSha256: coulombSpectrumFixtureSha256, cases: coulombObserved,
    limits: 'Two frozen small analytic references; maximum-size case checks declared numeric/display bounds only. No blind validation, broad accuracy, physical observable, or route qualification.',
  });
  const invalidCoulomb = { ...coulombDefault, coordinatesBohr: [[0,0,0], [0,0,0]] };
  await page.locator('#input-json').fill(JSON.stringify(invalidCoulomb));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const pendingCoulomb = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-coulomb-matrix-spectrum', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, { name: 'cancel bounded spectrum worker', atomicNumbers: Array(24).fill(6),
    coordinatesBohr: Array.from({ length: 24 }, (_, index) => [index * 1.5, 0, 0]),
    siteLabels: Array.from({ length: 24 }, (_, index) => `C${index + 1}`) });
  assert.deepEqual(pendingCoulomb, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const coulombWorkerObservations = coulombSpectrumWorkerUrls.map(raw => {
    const url = new URL(raw); return { origin: url.origin, version: url.searchParams.get('v') };
  });
  assert.ok(coulombWorkerObservations.length >= 1);
  assert.equal(coulombSpectrumWorkerUrlOverflow, 0);
  for (const item of coulombWorkerObservations) { assert.equal(item.origin, new URL(normalizedBase).origin); assert.equal(item.version, EXPECTED_COMMIT); }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-coulomb-matrix-spectrum-invalid-cancel-clear-and-same-origin-worker-csp', {
    invalidRejectedBeforeWorker: true, cancellation: 'AbortError', clearRemovesOutputExportAndGeometry: true,
    workerCount: coulombWorkerObservations.length, workerUrlOverflow: coulombSpectrumWorkerUrlOverflow,
    sameOrigin: true, versionBoundToExpectedCommit: true, cspViolations: 0,
  });

  const rdkitFixtureBytes = readFileSync(new URL('../tests/fixtures/rdkit-descriptors-reference.json', import.meta.url));
  const rdkitFixtureSha256 = '57354a3e1087813f7995f2937be883f463e4f94782743c9ba9eaafb033e8d37f';
  assert.equal(sha256(rdkitFixtureBytes), rdkitFixtureSha256, 'RDKit fixture bytes must match the frozen hand-authored source pin');
  const rdkitFixture = JSON.parse(rdkitFixtureBytes.toString('utf8'));
  const rdkitTolerance = rdkitFixture.tolerances.averageMolecularWeightDaAbsolute;
  const assertRDKitDescriptor = (result, fixtureCase, label) => {
    assert.equal(result.metrics.length, 3, `${label}: exactly three disclosed metrics`);
    assert.equal(result.provenance.engine, 'RDKit.js', `${label}: pinned runtime provenance`);
    assert.equal(result.provenance.packageName, '@rdkit/rdkit', `${label}: package identity`);
    assert.equal(result.provenance.packageVersion, '2026.9.3', `${label}: package version`);
    assert.equal(result.provenance.descriptor, 'amw', `${label}: descriptor identity`);
    const [atomMetric, bondMetric, massMetric] = result.metrics;
    assert.equal(atomMetric.label, 'Supplied V2000 atom records (explicit atoms)');
    assert.equal(atomMetric.units, 'atoms'); assert.equal(atomMetric.value, fixtureCase.atomCount);
    assert.equal(bondMetric.label, 'Supplied V2000 bond records');
    assert.equal(bondMetric.units, 'bonds'); assert.equal(bondMetric.value, fixtureCase.bondCount);
    assert.equal(massMetric.label, 'RDKit average molecular-weight descriptor');
    assert.equal(massMetric.units, 'Da'); finite(massMetric.value, `${label}: amw`);
    const massDeltaDa = Math.abs(massMetric.value - fixtureCase.expectedAverageMolecularWeightDa);
    assert.ok(massDeltaDa <= rdkitTolerance, `${label}: independent hand-sum mass delta ${massDeltaDa} Da exceeds frozen ${rdkitTolerance} Da`);
    assert.equal(result.structure.format, 'mol');
    assert.equal(result.structure.data, fixtureCase.input.molBlock, `${label}: viewer receives exact original geometry bytes`);
    assert.equal(result.structure.units, 'angstrom');
    return { metrics: result.metrics, massDeltaDa, suppliedAtomCount: fixtureCase.atomCount, suppliedBondRecords: fixtureCase.bondCount,
      exactOriginalMolBlockReturned: true, coordinateUnits: 'angstrom' };
  };
  await openSolver('rdkitjs-structural-descriptors');
  const rdkitObservations = [];
  for (const fixtureCase of rdkitFixture.cases) {
    await loadCuratedExample('rdkitjs-structural-descriptors', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('rdkitjs-structural-descriptors', 60000);
    const humanObserved = assertRDKitDescriptor(human, fixtureCase, fixtureCase.id + ':human');
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('rdkitjs-structural-descriptors', input), fixtureCase.input);
    const scriptObserved = assertRDKitDescriptor(scripted, fixtureCase, fixtureCase.id + ':script');
    assert.deepEqual(human.metrics.map(item => [item.label, item.units]), scripted.metrics.map(item => [item.label, item.units]));
    assert.deepEqual(human.metrics.slice(0, 2).map(item => item.value), scripted.metrics.slice(0, 2).map(item => item.value));
    assert.ok(Math.abs(human.metrics[2].value - scripted.metrics[2].value) <= 1e-12, fixtureCase.id + ': human/script descriptor parity');
    assert.equal((await page.locator('#raw-output').textContent()), JSON.stringify(human, null, 2));
    assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'MOL · INTERACTIVE 3D', 'viewer must load the supplied MOL scene');
    let screenshot = null;
    if (fixtureCase.id === 'rdkit-methane-v2000') screenshot = capture('rdkit-structural-descriptors-methane.png', await page.locator('#viewer-host canvas').first().screenshot());
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let exportBytes = 0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(chunk); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human, fixtureCase.id + ': export matches human output');
    rdkitObservations.push({ caseId: fixtureCase.id, input: fixtureCase.input, human: humanObserved, script: scriptObserved,
      exportMatchesHuman: true, exportBytes, ...(screenshot ? { screenshot: screenshot.name, sceneInkPixels: screenshot.sceneInk.sceneInkPixels } : {}) });
  }
  check('rdkitjs-three-v2000-human-script-mass-count-and-supplied-geometry', {
    fixtureSha256: rdkitFixtureSha256, cases: rdkitObservations,
    toleranceDa: rdkitTolerance, independentHandSums: true,
    classicWrapperLoadedThroughOwnedImportScriptsBootstrap: true,
    limits: 'Three original hand-authored structures only; no downloaded structures or observed RDKit reference values before hosted scoring. No chemistry or general accuracy qualification.',
  });

  const rdkitWorkerCountBeforeInvalid = rdkitWorkerUrls.length;
  const invalidRDKitInput = { molBlock: rdkitFixture.cases[0].input.molBlock.replace('CrystalDeveloper 3D', 'CrystalDeveloper 2D') };
  await page.locator('#input-json').fill(JSON.stringify(invalidRDKitInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal(rdkitWorkerUrls.length, rdkitWorkerCountBeforeInvalid, 'invalid V2000 dimensionality is rejected before worker creation');
  const pendingRDKit = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('rdkitjs-structural-descriptors', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name };
  }, rdkitFixture.cases[1].input);
  assert.deepEqual(pendingRDKit, { state: 'rejected', name: 'AbortError' });
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const rdkitWorkerObservations = rdkitWorkerUrls.map(raw => {
    const url = new URL(raw); return { origin: url.origin, packageVersion: url.searchParams.get('engine'), sourceCommit: url.searchParams.get('v'), path: url.pathname };
  });
  assert.equal(rdkitWorkerUrlOverflow, 0);
  assert.ok(rdkitWorkerObservations.length >= 1, 'RDKit calculations must create an owned module worker');
  for (const worker of rdkitWorkerObservations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.equal(worker.packageVersion, '2026.9.3');
    assert.equal(worker.sourceCommit, EXPECTED_COMMIT);
  }
  const uniqueRDKitAssets = [...new Set(rdkitAssetRequests)].map(raw => {
    const url = new URL(raw); return { origin: url.origin, path: url.pathname, packageVersion: url.searchParams.get('engine'), sourceCommit: url.searchParams.get('v') };
  });
  assert.ok(uniqueRDKitAssets.some(asset => asset.path.endsWith('/rdkit-2026.9.3-minimal.js')));
  assert.ok(uniqueRDKitAssets.some(asset => asset.path.endsWith('/rdkit-2026.9.3-minimal.wasm')));
  for (const asset of uniqueRDKitAssets) { assert.equal(asset.origin, new URL(normalizedBase).origin); assert.equal(asset.packageVersion, '2026.9.3'); assert.equal(asset.sourceCommit, EXPECTED_COMMIT); }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('rdkitjs-invalid-cancel-clear-and-same-origin-worker-wasm-csp', {
    invalidRejectedBeforeWorker: true, cancellation: 'AbortError', clearRemovesOutputExportAndGeometry: true,
    workerUrls: rdkitWorkerObservations, workerUrlOverflow: rdkitWorkerUrlOverflow,
    runtimeAssets: uniqueRDKitAssets, sameOrigin: true, packageVersionToken: '2026.9.3', sourceCommitBound: true, cspViolations: 0,
  });

  await openSolver('first-party-signed-torsion-geometry');
  const evidenceDisclosure = page.locator('details.evidence-card');
  const evidenceDisclosureWasOpen = await evidenceDisclosure.evaluate(element => element.open);
  const evidenceDisclosureSummary = evidenceDisclosure.locator('summary');
  if (!evidenceDisclosureWasOpen) await evidenceDisclosureSummary.click();
  try {
    await page.locator('#evidence-content').waitFor({ state: 'visible' });
    const signedTorsionLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
    assert.equal(await signedTorsionLicense.count(), 1);
    assert.equal(await signedTorsionLicense.evaluate(link => link.href), projectLicenseUrl);
    assert.match(await page.locator('#evidence-content').innerText(),
      /Inputs are caller-ordered generic points\. No atom identity, atom matching, connectivity, energy, force, chemical stereochemistry, chirality, or biological interpretation is inferred\./u);
  } finally {
    if (!evidenceDisclosureWasOpen) await evidenceDisclosureSummary.click();
  }
  const torsionApiChoices = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-signed-torsion-geometry');
    const examples = route?.examples ?? [];
    return { inputExample: route?.inputExample ?? null, examples: examples.map(item => ({ id: item.id, label: item.label, input: item.input })),
      getterExample: window.CrystalSolvers.getExample('first-party-signed-torsion-geometry', examples[0]?.id) };
  });
  assert.equal(torsionApiChoices.examples.length, 6);
  const expectedIds = signedTorsionCases.map(item => item.id);
  assert.deepEqual(torsionApiChoices.examples.map(item => item.id), expectedIds);
  const exactInputKeys = ['coordinatesAngstrom', 'name', 'siteLabels', 'torsions'];
  for (let i = 0; i < signedTorsionCases.length; i++) {
    assert.deepEqual(Object.keys(torsionApiChoices.examples[i].input).sort(), exactInputKeys);
    assert.deepEqual(torsionApiChoices.examples[i].input, signedTorsionCases[i].input);
    assert.deepEqual(Object.keys(torsionApiChoices.examples[i]).sort(), ['id', 'input', 'label']);
  }
  assert.deepEqual(torsionApiChoices.inputExample, signedTorsionCases[0].input);
  assert.deepEqual(torsionApiChoices.getterExample.input, signedTorsionCases[0].input);
  assert.deepEqual(Object.keys(torsionApiChoices.getterExample.input).sort(), exactInputKeys, 'curated examples expose inputs only, not oracle outputs');
  const currentCuratedTotal = await page.evaluate(() => window.CrystalSolvers.list().reduce((sum, route) => sum + route.examples.length, 0));
  assert.equal(currentCuratedTotal, 121);
  check('first-party-signed-torsion-geometry-six-input-only-curated-choices-and-schema', {
    caseIds: torsionApiChoices.examples.map(item => item.id), exampleCount: 6, exactInputKeys, getterReturnsFreshInputCopy: true,
    expectedOutputsEmbeddedInExamples: false, currentCuratedTotal,
  });

  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), signedTorsionCases[0].input);
  const torsionObservations = {};
  for (const fixtureCase of signedTorsionCases) {
    await loadCuratedExample('first-party-signed-torsion-geometry', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-signed-torsion-geometry');
    const humanObserved = assertSignedTorsion(human, fixtureCase, 'human');
    let humanDefaultView = null;
    if (fixtureCase.id === signedTorsionCases[0].id) {
      const image = capture('first-party-signed-torsion-geometry.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      'default centered caller-point geometry must remain inside the 3D frame');
      assert.deepEqual(human.network.nodeLabels, signedTorsionCases[0].input.siteLabels);
      assert.deepEqual(human.network.edges, []);
      humanDefaultView = { screenshot: image.name, screenshotSha256: image.sha256, viewerContained: true };
    }
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-signed-torsion-geometry', input), fixtureCase.input);
    const scriptedObserved = assertSignedTorsion(scripted, fixtureCase, 'script');
    assert.deepEqual(scripted, human, `${fixtureCase.id}: human and script result parity`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportedPath = await download.path(); assert.ok(exportedPath);
    assert.deepEqual(JSON.parse(readFileSync(exportedPath, 'utf8')), human, `${fixtureCase.id}: export matches human result`);
    torsionObservations[fixtureCase.id] = { input: fixtureCase.input, human: humanObserved, script: scriptedObserved,
      exportMatchesHuman: true, exportFileName: download.suggestedFilename(), ...(humanDefaultView || {}) };
  }
  check('first-party-signed-torsion-geometry-six-cases-human-script-metrics-coordinates-and-export-parity', {
    fixtureSha256: firstPartySignedTorsionFixtureSha256, cases: torsionObservations,
    expectedScalarCountPerActorAndPhase: 112, actualHumanAndScriptScalarCountPerPhase: 224,
    projectedBothActorsAndPhases: 448, scope: 'Exact analytic generic-point geometry checks; no molecular or chemical validation claim.',
  });
  check('first-party-signed-torsion-geometry-contained-human-supplied-point-scene-without-edges', {
    defaultCase: signedTorsionCases[0].id, labels: signedTorsionCases[0].input.siteLabels, edges: [], nodeValues: null,
    screenshot: torsionObservations[signedTorsionCases[0].id].screenshot,
    screenshotSha256: torsionObservations[signedTorsionCases[0].id].screenshotSha256, viewerContained: true,
    geometryScope: 'Centered supplied generic points only; no bonds or chemical interpretation.',
  });

  const torsionStressInput = {
    ...structuredClone(signedTorsionCases[5].input), name: 'signed-torsion-64-site-two-query-bound',
    coordinatesAngstrom: Array.from({ length: 64 }, (_, index) => signedTorsionCases[5].input.coordinatesAngstrom[index % 8].slice()),
    siteLabels: Array.from({ length: 64 }, (_, index) => `S${index}`),
  };
  const torsionStress = await page.evaluate(async input => window.CrystalSolvers.run('first-party-signed-torsion-geometry', input), torsionStressInput);
  assert.equal(torsionStress.metrics.length, 8);
  assert.ok(torsionStress.metrics.every(item => Number.isFinite(item.value)));
  assert.deepEqual(torsionStress.metrics.map(({ label, units }) => ({ label, units })), [
    { label: 'Torsion 1 angle in radians', units: 'rad' }, { label: 'Torsion 1 angle in degrees', units: 'degrees' },
    { label: 'Torsion 1 sine', units: 'dimensionless' }, { label: 'Torsion 1 cosine', units: 'dimensionless' },
    { label: 'Torsion 2 angle in radians', units: 'rad' }, { label: 'Torsion 2 angle in degrees', units: 'degrees' },
    { label: 'Torsion 2 sine', units: 'dimensionless' }, { label: 'Torsion 2 cosine', units: 'dimensionless' },
  ]);
  assert.deepEqual(torsionStress.network.nodeLabels, torsionStressInput.siteLabels);
  assert.equal(torsionStress.network.nodeCoordinatesAngstrom.length, 64);
  assert.ok(torsionStress.network.nodeCoordinatesAngstrom.flat().every(Number.isFinite));
  assert.deepEqual(torsionStress.network.edges, []);
  check('first-party-signed-torsion-geometry-64-site-two-query-finite-shape-budget', {
    siteCount: 64, torsionCount: 2, metricCount: torsionStress.metrics.length, finiteMetrics: true,
    centeredCoordinateComponents: torsionStress.network.nodeCoordinatesAngstrom.length * 3, allCallerLabels: true,
    metricLimit: 200, curatedReferenceCase: false,
  });

  await runHuman(signedTorsionCases[1].input);
  await page.locator('#input-json').fill('{malformed');
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const malformedHumanState = await page.evaluate(() => ({ raw: document.querySelector('#raw-output')?.textContent?.trim(),
    metricText: document.querySelector('#metric-body')?.textContent, exportDisabled: document.querySelector('#export-button')?.disabled,
    viewerStatus: document.querySelector('#viewer-status')?.textContent?.trim(), statusKind: document.querySelector('#run-status')?.dataset.kind,
    hasNullResult: window.CrystalSolvers.getState().result === null }));
  assert.equal(malformedHumanState.raw, '{}');
  assert.match(malformedHumanState.metricText, /No numeric results yet/u);
  assert.equal(malformedHumanState.exportDisabled, true);
  assert.equal(malformedHumanState.viewerStatus, 'NO MODEL');
  assert.equal(malformedHumanState.statusKind, 'error');
  assert.equal(malformedHumanState.hasNullResult, true);

  const rejectionProbes = await page.evaluate(async validInput => {
    let getterCalls = 0, toJSONCalls = 0, getterPositiveCalls = 0, toJSONPositiveCalls = 0;
    const getterControl = {}; Object.defineProperty(getterControl, 'value', { get() { getterPositiveCalls++; return 1; } }); void getterControl.value;
    const jsonControl = { toJSON() { toJSONPositiveCalls++; return {}; } }; JSON.stringify(jsonControl);
    const sample = () => structuredClone(validInput);
    const inclusiveBoundaryInput = sample();
    inclusiveBoundaryInput.coordinatesAngstrom = [[0, 0.001, 0], [0, 0, 0], [0.001, 0, 0], [0.001, 0.001, 0]];
    let inclusiveBoundaryAccepted = false;
    try {
      const result = await window.CrystalSolvers.run('first-party-signed-torsion-geometry', inclusiveBoundaryInput);
      inclusiveBoundaryAccepted = result.metrics.length === 4 && result.metrics.every(item => Number.isFinite(item.value));
    } catch {}
    const cases = [];
    const add = (name, input, expectedLayer = 'structural', expectedMessage = null) => cases.push({ name, input, expectedLayer, expectedMessage });
    add('null-top-level', null);
    add('custom-top-level-prototype', Object.assign(Object.create({ inherited: true }), sample()));
    add('extra-key', { ...sample(), unexpected: 1 });
    const missing = sample(); delete missing.name; add('missing-key', missing);
    const malformedCoordinates = sample(); malformedCoordinates.coordinatesAngstrom = null; add('null-coordinate-array', malformedCoordinates);
    const emptyCoordinates = sample(); emptyCoordinates.coordinatesAngstrom = []; add('empty-coordinate-array', emptyCoordinates);
    const malformedQueries = sample(); malformedQueries.torsions = null; add('null-query-array', malformedQueries);
    const emptyQueries = sample(); emptyQueries.torsions = []; add('empty-query-array', emptyQueries);
    const nonfinite = sample(); nonfinite.coordinatesAngstrom[0][0] = Infinity; add('nonfinite-coordinate', nonfinite);
    const outOfRange = sample(); outOfRange.coordinatesAngstrom[0][0] = 200.001; add('coordinate-over-bound', outOfRange);
    const sparseCoordinate = sample(); delete sparseCoordinate.coordinatesAngstrom[0][1]; add('sparse-coordinate', sparseCoordinate);
    const extraCoordinateKey = sample(); extraCoordinateKey.coordinatesAngstrom.extra = 1; add('extra-coordinate-array-key', extraCoordinateKey);
    const sparseQuery = sample(); delete sparseQuery.torsions[0][1]; add('sparse-query', sparseQuery);
    const extraQueryKey = sample(); extraQueryKey.torsions.extra = 1; add('extra-query-array-key', extraQueryKey);
    const repeated = sample(); repeated.torsions[0] = [0, 1, 2, 0]; add('repeated-index', repeated);
    const oob = sample(); oob.torsions[0] = [0, 1, 2, 8]; add('out-of-range-index', oob);
    const duplicate = sample(); duplicate.torsions = [[0,1,2,3],[0,1,2,3]]; add('duplicate-query', duplicate);
    const reversed = sample(); reversed.torsions = [[0,1,2,3],[3,2,1,0]]; add('reversed-query', reversed);
    const collapsed = sample(); collapsed.coordinatesAngstrom[2] = collapsed.coordinatesAngstrom[1].slice();
    add('collapsed-central-arm', collapsed, 'worker-model', 'Central torsion arm must be at least 0.001 Angstrom.');
    const tinyCenter = sample(); tinyCenter.coordinatesAngstrom[2] = [0.0009,0,0];
    add('central-arm-below-threshold', tinyCenter, 'worker-model', 'Central torsion arm must be at least 0.001 Angstrom.');
    const tinyTerminal = sample(); tinyTerminal.coordinatesAngstrom[0] = [0,0.0009,0];
    add('terminal-arm-below-threshold', tinyTerminal, 'worker-model', 'First terminal torsion arm must be at least 0.001 Angstrom.');
    const collinear = sample(); collinear.coordinatesAngstrom = [[2,0,0],[0,0,0],[1,0,0],[3,0,0]];
    add('collinear-projected-arm', collinear, 'worker-model', 'First projected terminal arm must be at least 0.001 Angstrom.');
    const tinyLeftProjection = sample(); tinyLeftProjection.coordinatesAngstrom[0] = [1,0.0009,0];
    add('left-projection-below-threshold', tinyLeftProjection, 'worker-model', 'First projected terminal arm must be at least 0.001 Angstrom.');
    const tinyRightProjection = sample(); tinyRightProjection.coordinatesAngstrom[3] = [2,0.0009,0];
    add('right-projection-below-threshold', tinyRightProjection, 'worker-model', 'Second projected terminal arm must be at least 0.001 Angstrom.');
    const accessor = sample(); Object.defineProperty(accessor, 'name', { enumerable: true, configurable: true, get() { getterCalls++; return 'unsafe'; } }); add('accessor-field', accessor);
    const hook = sample(); Object.defineProperty(hook.coordinatesAngstrom, 'toJSON', { value() { toJSONCalls++; return []; } }); add('own-tojson-hook', hook);
    const reports = [];
    for (const probe of cases) {
      await window.CrystalSolvers.run('first-party-signed-torsion-geometry', structuredClone(validInput));
      let rejected = false, errorName = null, errorMessage = null;
      try { await window.CrystalSolvers.run('first-party-signed-torsion-geometry', probe.input); }
      catch (error) {
        rejected = true;
        errorName = error?.name ?? null;
        errorMessage = String(error?.message || '').replace(/[\u0000-\u001f\u007f\u001b]/gu, ' ').replace(/\s+/gu, ' ').slice(0, 240);
      }
      const state = window.CrystalSolvers.getState();
      reports.push({ name: probe.name, expectedLayer: probe.expectedLayer, expectedMessage: probe.expectedMessage,
        rejected, errorName, errorMessage,
        raw: document.querySelector('#raw-output')?.textContent?.trim(),
        metricText: document.querySelector('#metric-body')?.textContent,
        exportDisabled: document.querySelector('#export-button')?.disabled,
        viewerStatus: document.querySelector('#viewer-status')?.textContent?.trim(), statusKind: document.querySelector('#run-status')?.dataset.kind,
        resultIsNull: state.result === null });
    }
    return { inclusiveBoundaryAccepted, reports, getterCalls, toJSONCalls, getterPositiveCalls, toJSONPositiveCalls };
  }, signedTorsionCases[1].input);
  assert.equal(malformedHumanState.statusKind, 'error');
  assert.equal(rejectionProbes.inclusiveBoundaryAccepted, true, 'an exactly 0.001 Å central, terminal, and projected arm is valid');
  assert.ok(rejectionProbes.reports.every(item => {
    const correctFailureLayer = item.expectedLayer === 'worker-model'
      ? item.errorName === 'Error' && item.errorMessage?.startsWith('FIRST_PARTY_SIGNED_TORSION_GEOMETRY_INPUT_OR_MODEL_REJECTED (calculation):')
        && item.errorMessage.includes(item.expectedMessage)
      : ['TypeError', 'RangeError'].includes(item.errorName);
    return item.rejected && correctFailureLayer && item.errorMessage?.length <= 240
      && item.raw === '{}' && /No numeric results yet/u.test(item.metricText) && item.exportDisabled && item.viewerStatus === 'NO MODEL'
      && item.statusKind === 'error' && item.resultIsNull;
  }),
    'every invalid script input must be rejected after success and clear numeric, export, geometry, and script state');
  assert.equal(rejectionProbes.getterCalls, 0); assert.equal(rejectionProbes.toJSONCalls, 0);
  assert.equal(rejectionProbes.getterPositiveCalls, 1); assert.equal(rejectionProbes.toJSONPositiveCalls, 1);
  check('first-party-signed-torsion-geometry-invalid-schema-geometry-and-hooks-after-success-clear-output', {
    malformedHumanJSON: malformedHumanState, inclusiveBoundaryAccepted: rejectionProbes.inclusiveBoundaryAccepted, invalidScriptProbes: rejectionProbes.reports,
    invalidCount: rejectionProbes.reports.length, priorSuccessBeforeEveryInvalid: true,
    getterCalls: rejectionProbes.getterCalls, toJSONCalls: rejectionProbes.toJSONCalls,
    getterPositiveControlCalls: rejectionProbes.getterPositiveCalls, toJSONPositiveControlCalls: rejectionProbes.toJSONPositiveCalls,
    errorOutputMetricsExportGeometryAndScriptStateCleared: true,
  });

  await runHuman(signedTorsionCases[1].input);
  const torsionPending = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-signed-torsion-geometry', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { state: settled.status, name: settled.reason?.name,
      raw: document.querySelector('#raw-output')?.textContent?.trim(),
      noMetrics: /No numeric results yet/u.test(document.querySelector('#metric-body')?.textContent || ''),
      exportDisabled: document.querySelector('#export-button')?.disabled,
      viewerStatus: document.querySelector('#viewer-status')?.textContent?.trim(), resultIsNull: window.CrystalSolvers.getState().result === null };
  }, signedTorsionCases[5].input);
  assert.equal(torsionPending.state, 'rejected'); assert.equal(torsionPending.name, 'AbortError');
  assert.equal(torsionPending.raw, '{}'); assert.equal(torsionPending.noMetrics, true);
  assert.equal(torsionPending.exportDisabled, true); assert.equal(torsionPending.viewerStatus, 'NO MODEL'); assert.equal(torsionPending.resultIsNull, true);
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).result, null);
  check('first-party-signed-torsion-geometry-cancel-and-clear-remove-result-and-geometry', {
    cancellation: 'AbortError', outputMetricsExportGeometryAndScriptStateCleared: true,
  });

  assert.equal(signedTorsionWorkerUrlOverflow, 0, 'worker creation observation must not overflow its bounded URL list');
  const torsionWorkerCreations = signedTorsionWorkerUrls.map(name => {
      const url = new URL(name);
      return { url: name, origin: url.origin, version: url.searchParams.get('v'), expectedCommit: EXPECTED_COMMIT };
    });
  assert.ok(torsionWorkerCreations.length >= 1, 'the registered torsion calculation must create its module worker');
  for (const worker of torsionWorkerCreations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.equal(worker.version, EXPECTED_COMMIT);
  }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), [], 'torsion worker must not trigger CSP violations');
  check('first-party-signed-torsion-geometry-same-origin-versioned-worker-strict-csp', {
    workerCreations: torsionWorkerCreations, workerCreationOverflow: signedTorsionWorkerUrlOverflow,
    workerOriginSameOrigin: true, workerVersionQueryBoundToExpectedCommit: true, cspViolations: 0,
  });

  await openSolver('first-party-morse-bond-graph');
  const morseApi = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-morse-bond-graph');
    return { route, directDefault: window.CrystalSolvers.getExample('first-party-morse-bond-graph', 'morse-three-four-five-triangle') };
  });
  assert.ok(morseApi.route);
  assert.deepEqual(morseApi.route.examples.map(item => item.id), morseFixtureIds);
  assert.deepEqual(morseApi.route.examples.map(item => Object.keys(item).sort()), morseFixtureIds.map(() => ['id', 'input', 'label']));
  assert.deepEqual(morseApi.route.examples.map(item => item.input), firstPartyMorseBondGraphFixture.cases.map(item => item.input));
  const morsePrettyLabels = ['Morse bond: equilibrium', 'Morse bond: stretched', 'Morse bond: compressed', 'Morse bonds: 3-4-5 triangle'];
  assert.deepEqual(morseApi.route.examples.map(item => item.label), morsePrettyLabels);
  assert.deepEqual(morseApi.route.inputExample, firstPartyMorseBondGraphFixture.cases[3].input, 'triangle is the input-only default');
  assert.deepEqual(morseApi.directDefault.input, firstPartyMorseBondGraphFixture.cases[3].input);
  assert.deepEqual(JSON.parse(await page.locator('#input-json').inputValue()), firstPartyMorseBondGraphFixture.cases[3].input);
  const morseDisclosure = page.locator('details.evidence-card');
  const morseDisclosureWasOpen = await morseDisclosure.evaluate(element => element.open);
  if (!morseDisclosureWasOpen) await morseDisclosure.locator('summary').click();
  try {
    await page.locator('#evidence-content').waitFor({ state: 'visible' });
    const morseLicense = page.locator('#evidence-content a').filter({ hasText: 'View bundled license.' });
    assert.equal(await morseLicense.count(), 1);
    assert.equal(await morseLicense.evaluate(link => link.href), projectLicenseUrl);
    assert.match(await page.locator('#evidence-content').innerText(), /does not assign atoms or chemistry.*infer connectivity.*physical or molecular accuracy/iu);
  } finally {
    if (!morseDisclosureWasOpen) await morseDisclosure.locator('summary').click();
  }
  const morseObservations = {};
  let humanMetricComparisons = 0;
  let scriptMetricComparisons = 0;
  let humanCoordinateComparisons = 0;
  let scriptCoordinateComparisons = 0;
  for (const fixtureCase of firstPartyMorseBondGraphFixture.cases) {
    await loadCuratedExample('first-party-morse-bond-graph', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-morse-bond-graph');
    const humanObserved = assertMorseBondGraph(human, fixtureCase, 'human');
    humanMetricComparisons += humanObserved.metricComparisons;
    humanCoordinateComparisons += humanObserved.coordinateComparisons;
    let triangleScene = null;
    if (fixtureCase.id === 'morse-three-four-five-triangle') {
      assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
      assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
      assert.equal(await page.locator('#reset-camera').isEnabled(), true);
      const image = capture('first-party-morse-bond-graph.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1,
      'default centered caller graph must remain within its 3D frame');
      triangleScene = { screenshot: image.name, screenshotSha256: image.sha256, viewerContained: true,
        resetCameraEnabled: true, exactLabels: human.network.nodeLabels, exactEdges: human.network.edges };
    }
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-morse-bond-graph', input), fixtureCase.input);
    const scriptObserved = assertMorseBondGraph(scripted, fixtureCase, 'script');
    scriptMetricComparisons += scriptObserved.metricComparisons;
    scriptCoordinateComparisons += scriptObserved.coordinateComparisons;
    assert.deepEqual(scripted, human, fixtureCase.id + ': human and script result parity');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const exportStream = await download.createReadStream(); assert.ok(exportStream);
    const exportChunks = []; let exportBytes = 0;
    for await (const chunk of exportStream) {
      exportBytes += chunk.length;
      assert.ok(exportBytes <= MAX_JSON, fixtureCase.id + ': exported JSON remains inside the 1,000,000-byte cap');
      exportChunks.push(chunk);
    }
    assert.ok(exportBytes > 0);
    assert.deepEqual(JSON.parse(Buffer.concat(exportChunks).toString('utf8')), human, fixtureCase.id + ': bounded export matches human result');
    morseObservations[fixtureCase.id] = { input: fixtureCase.input, human: humanObserved, script: scriptObserved,
      exportMatchesHuman: true, exportFileName: download.suggestedFilename(), exportBytes,
      ...(triangleScene ? { triangleScene } : {}) };
  }
  assert.equal(humanMetricComparisons, 94);
  assert.equal(scriptMetricComparisons, 94);
  assert.equal(humanCoordinateComparisons, 27);
  assert.equal(scriptCoordinateComparisons, 27);
  check('first-party-morse-bond-graph-four-cases-human-script-export-and-contained-scene', {
    fixtureSha256: firstPartyMorseBondGraphFixtureSha256, cases: morseObservations,
    expectedReferenceMetricValuesPerActorPhase: 94, expectedReferenceCoordinateComponentsPerActorPhase: 27,
    actualHumanMetricComparisons: humanMetricComparisons, actualScriptMetricComparisons: scriptMetricComparisons,
    actualHumanCoordinateComparisons: humanCoordinateComparisons, actualScriptCoordinateComparisons: scriptCoordinateComparisons,
    conditionalReferenceScalarsBothActorsBothPhases: 484, triangleDefaultAndContainedScene: true,
    valuesMeaning: 'Static caller-specified Morse graph model energy and signed forces; no molecular parameterization or accuracy claim.',
  });

  const morseStressInput = {
    name: 'bounded-16-sites-24-explicit-edges',
    coordinatesAngstrom: Array.from({ length: 16 }, (_, index) => [index, 0, 0]),
    siteLabels: Array.from({ length: 16 }, (_, index) => 'S' + index),
    bonds: [
      ...Array.from({ length: 15 }, (_, index) => [index, index + 1]),
      ...Array.from({ length: 9 }, (_, index) => [index, index + 2]),
    ],
    dissociationEnergyKjMol: 2, rangeInverseAngstrom: 0.1, equilibriumDistanceAngstrom: 2,
  };
  const morseStress = await page.evaluate(async input => window.CrystalSolvers.run('first-party-morse-bond-graph', input), morseStressInput);
  assert.equal(morseStress.metrics.length, 146);
  assert.ok(morseStress.metrics.every(item => Number.isFinite(item.value)));
  assert.equal(morseStress.network.nodeCoordinatesAngstrom.length, 16);
  assert.equal(morseStress.network.edges.length, 24);
  assert.equal(morseStress.network.nodeValues, null);
  const invalidMorseCases = [
    { id: 'short-bonded-separation', expectedStatusFragment: 'Morse bond graph bonded separation must be at least 0.1 Angstrom.', input: {
      ...firstPartyMorseBondGraphFixture.cases[3].input, name: 'invalid-short-bond', coordinatesAngstrom: [[0,0,0],[0.05,0,0],[0,4,0]] } },
    { id: 'reversed-duplicate-edge', expectedStatusFragment: 'Morse bond graph edges must be unique regardless of endpoint order.', input: {
      ...firstPartyMorseBondGraphFixture.cases[3].input, name: 'invalid-reversed-duplicate', bonds: [[0,1],[1,0],[1,2]] } },
    { id: 'out-of-range-edge-index', expectedStatusFragment: 'Morse bond graph edge indices must be distinct and within the supplied site list.', input: {
      ...firstPartyMorseBondGraphFixture.cases[3].input, name: 'invalid-edge-index', bonds: [[0,1],[0,2],[1,3]] } },
    { id: 'exponent-out-of-domain', expectedStatusFragment: 'Morse bond graph exponent x must be within [-8, 40].', input: {
      ...firstPartyMorseBondGraphFixture.cases[0].input, name: 'invalid-exponent-domain', coordinatesAngstrom: [[0,0,0],[0.99,0,0]],
      rangeInverseAngstrom: 4, equilibriumDistanceAngstrom: 3 } },
  ];
  const invalidMorseObservations = {};
  for (const invalidCase of invalidMorseCases) {
    const validHuman = await runHuman(firstPartyMorseBondGraphFixture.cases[3].input);
    assertMorseBondGraph(validHuman, firstPartyMorseBondGraphFixture.cases[3], 'human-success-before-' + invalidCase.id);
    await page.locator('#input-json').fill(JSON.stringify(invalidCase.input));
    await page.locator('#run-button').click();
    await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
    const status = (await page.locator('#run-status').textContent()).trim();
    assert.ok(status.includes(invalidCase.expectedStatusFragment), invalidCase.id + ': intended validation failure is visible');
    assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
    assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
    assert.equal(await page.locator('#export-button').isDisabled(), true);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
    const state = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(state.hasResult, false);
    assert.equal(state.result, null);
    invalidMorseObservations[invalidCase.id] = { status: status.slice(0, 240),
      intendedValidationFragment: invalidCase.expectedStatusFragment,
      clearedRawMetricsExportViewerAndScriptState: true, precededByValidHumanTriangle: true };
  }
  assert.equal(morseWorkerUrlOverflow, 0);
  const morseWorkerObservations = morseWorkerUrls.map(rawUrl => {
    const url = new URL(rawUrl);
    return { origin: url.origin, version: url.searchParams.get('v') };
  });
  assert.ok(morseWorkerObservations.length >= 1);
  for (const worker of morseWorkerObservations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.equal(worker.version, EXPECTED_COMMIT);
  }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-morse-bond-graph-maximum-count-and-success-then-invalid-clear', {
    maximumSites: 16, maximumEdges: 24, maximumMetricCount: morseStress.metrics.length,
    maximumNodeCount: morseStress.network.nodeCoordinatesAngstrom.length, maximumEdgeCount: morseStress.network.edges.length,
    invalidCases: invalidMorseObservations, allInvalidCasesPrecededByValidHumanTriangle: true,
    workerUrls: morseWorkerObservations, workerUrlOverflow: morseWorkerUrlOverflow,
    workerOriginSameOrigin: true, workerVersionQueryBoundToExpectedCommit: true, cspViolations: 0,
  });
  const assertGraphAutomorphism = (result, fixtureCase, actor) => {
    const prefix = fixtureCase.id + ' ' + actor;
    assert.equal(result.structure, null, prefix + ': structure is null');
    assert.equal(result.metrics.length, fixtureCase.expectedMetrics.length, prefix + ': exact metric count');
    const metrics = result.metrics.map((actual, index) => {
      const expected = fixtureCase.expectedMetrics[index];
      assert.equal(actual.label, expected.label, prefix + ': ordered metric label ' + index);
      assert.equal(actual.units, expected.units, prefix + ': ordered metric units ' + index);
      finite(actual.value, prefix + ': finite metric ' + index);
      assert.equal(actual.value, expected.value, prefix + ': exact integer metric ' + index);
      return { label: actual.label, units: actual.units, value: actual.value };
    });
    assert.deepEqual(result.network.nodeLabels, fixtureCase.expectedNetwork.nodeLabels, prefix + ': caller labels/order');
    assert.deepEqual(result.network.edges, fixtureCase.expectedNetwork.edges, prefix + ': explicit edges');
    assert.equal(result.network.nodeValues, null, prefix + ': no scalar coloring');
    assert.equal(result.network.nodeValueMeaning, '', prefix + ': no node values');
    assert.equal(result.network.nodeCoordinatesAngstrom.length, fixtureCase.expectedNetwork.nodeCoordinatesAngstrom.length);
    let coordinateCount = 0;
    const coordinates = result.network.nodeCoordinatesAngstrom.map((point, site) => point.map((value, axis) => {
      finite(value, prefix + ': coordinate ' + site + '/' + axis);
      assert.ok(Math.abs(value - fixtureCase.expectedNetwork.nodeCoordinatesAngstrom[site][axis]) <= 1e-12,
        prefix + ': centered display coordinate ' + site + '/' + axis);
      coordinateCount++;
      return value;
    }));
    assert.match(result.network.coordinatesMeaning, /caller-supplied.*centered for display only.*labels do not define automorphisms/iu);
    assert.match(result.network.edgeMeaning, /caller-supplied abstract graph edge.*not necessarily a chemical bond/iu);
    assert.match(result.provenance.limits, /At most eight vertices and 40,320 candidate permutations/iu);
    return { actualMetrics: metrics, actualCenteredCoordinates: coordinates, metricComparisons: metrics.length,
      coordinateComparisons: coordinateCount, labels: [...result.network.nodeLabels],
      edges: result.network.edges.map(edge => [...edge]), nodeValues: result.network.nodeValues };
  };
  // GRAPH_AUTOMORPHISM_PURE_ASSERTION_HELPER_END
  check('first-party-graph-automorphism-reference-fixture-frozen-and-bound', {
    sha256: firstPartyGraphAutomorphismFixtureSha256, bytes: firstPartyGraphAutomorphismFixtureBytes.length,
    caseIds: firstPartyGraphAutomorphismFixture.cases.map(item => item.id), metricsPerActorPhase: 62,
    coordinateComponentsPerActorPhase: 42, combinedReferencesPerActorPhase: 104,
    conditionalBothActorsBothPhases: 416, rawBrowserObservations: 0, sourceOnly: true,
  });
  await openSolver('first-party-graph-automorphism');
  const graphApi = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-graph-automorphism');
    return { route, directDefault: window.CrystalSolvers.getExample('first-party-graph-automorphism', 'cycle4-uncolored') };
  });
  assert.ok(graphApi.route);
  const graphIds = ['path3-uncolored','triangle-uncolored','cycle4-uncolored','cycle4-alternating-classes'];
  assert.deepEqual(graphApi.route.examples.map(item => item.id), graphIds);
  assert.deepEqual(graphApi.route.examples.map(item => item.label), ['Path of three vertices','Triangle (one class)','Cycle of four vertices','Cycle with alternating classes']);
  assert.deepEqual(graphApi.route.examples.map(item => item.input), firstPartyGraphAutomorphismFixture.cases.map(item => item.input));
  assert.deepEqual(graphApi.route.inputExample, firstPartyGraphAutomorphismFixture.cases[2].input);
  assert.deepEqual(graphApi.directDefault.input, firstPartyGraphAutomorphismFixture.cases[2].input);
  const graphObservations = {}; let graphHumanMetrics = 0; let graphScriptMetrics = 0;
  let graphHumanCoordinates = 0; let graphScriptCoordinates = 0; let graphDefaultScene = null;
  for (const fixtureCase of firstPartyGraphAutomorphismFixture.cases) {
    await loadCuratedExample('first-party-graph-automorphism', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-graph-automorphism');
    const humanObserved = assertGraphAutomorphism(human, fixtureCase, 'human');
    graphHumanMetrics += humanObserved.metricComparisons; graphHumanCoordinates += humanObserved.coordinateComparisons;
    const humanState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(humanState.activeSolverId, 'first-party-graph-automorphism');
    assert.equal(humanState.hasResult, true); assert.deepEqual(humanState.result, human);
    if (fixtureCase.id === 'cycle4-uncolored') {
      assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
      assert.equal(await page.locator('#viewer-overlay').isVisible(), false);
      assert.equal(await page.locator('#reset-camera').isEnabled(), true);
      const image = capture('first-party-graph-automorphism.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1);
      graphDefaultScene = { screenshot: image.name, screenshotSha256: image.sha256, viewerContained: true,
        labels: humanObserved.labels, edges: humanObserved.edges, resetCameraEnabled: true };
    }
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-graph-automorphism', input), fixtureCase.input);
    const scriptObserved = assertGraphAutomorphism(scripted, fixtureCase, 'script');
    graphScriptMetrics += scriptObserved.metricComparisons; graphScriptCoordinates += scriptObserved.coordinateComparisons;
    const scriptState = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(scriptState.activeSolverId, 'first-party-graph-automorphism');
    assert.equal(scriptState.hasResult, true); assert.deepEqual(scriptState.result, scripted);
    assert.deepEqual(scripted, human, fixtureCase.id + ': human/script parity');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let bytes = 0;
    for await (const chunk of stream) { bytes += chunk.length; assert.ok(bytes <= MAX_JSON); chunks.push(chunk); }
    assert.ok(bytes > 0); assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human);
    graphObservations[fixtureCase.id] = { input: fixtureCase.input, human: humanObserved, script: scriptObserved,
      humanApiState: { activeSolverId: humanState.activeSolverId, hasResult: humanState.hasResult },
      scriptApiState: { activeSolverId: scriptState.activeSolverId, hasResult: scriptState.hasResult },
      exportMatchesHuman: true, exportFileName: download.suggestedFilename(), exportBytes: bytes };
  }
  assert.equal(graphHumanMetrics, 62); assert.equal(graphScriptMetrics, 62);
  assert.equal(graphHumanCoordinates, 42); assert.equal(graphScriptCoordinates, 42);
  check('first-party-graph-automorphism-four-cases-human-script-export-and-centered-geometry-match-reference', {
    fixtureSha256: firstPartyGraphAutomorphismFixtureSha256, cases: graphObservations,
    actualHumanMetricComparisons: graphHumanMetrics, actualScriptMetricComparisons: graphScriptMetrics,
    actualHumanCoordinateComparisons: graphHumanCoordinates, actualScriptCoordinateComparisons: graphScriptCoordinates,
    conditionalComparisonsBothActorsBothPhases: 416, humanDefaultContainedScene: graphDefaultScene,
    meanings: 'Graph classes and explicit edges define the automorphism action; display coordinates and labels are excluded from it.',
  });
  const completeGraphInput = { name: 'bounded-k8-complete', coordinatesAngstrom: [[0,0,0],[1,0,0],[2,0,0],[3,0,0],[4,0,0],[5,0,0],[6,0,0],[7,0,0]], siteLabels: ['A','B','C','D','E','F','G','H'], vertexClasses: [0,0,0,0,0,0,0,0], edges: [] };
  for (let left = 0; left < 8; left++) for (let right = left + 1; right < 8; right++) completeGraphInput.edges.push([left,right]);
  const k8 = await page.evaluate(async input => window.CrystalSolvers.run('first-party-graph-automorphism', input), completeGraphInput);
  assert.equal(k8.metrics.length, 29); assert.equal(k8.metrics[3].value, 40320);
  assert.equal(k8.network.nodeCoordinatesAngstrom.length, 8); assert.equal(k8.network.edges.length, 28);
  assert.deepEqual(k8.network.nodeLabels, completeGraphInput.siteLabels); assert.equal(k8.network.nodeValues, null);
  const emptyGraphInput = { name: 'bounded-empty-four', coordinatesAngstrom: [[0,0,0],[1,0,0],[2,0,0],[3,0,0]], siteLabels: ['E1','E2','E3','E4'], vertexClasses: [0,0,1,1], edges: [] };
  const emptyGraph = await page.evaluate(async input => window.CrystalSolvers.run('first-party-graph-automorphism', input), emptyGraphInput);
  assert.equal(emptyGraph.metrics[3].value, 4); assert.deepEqual(emptyGraph.network.edges, []);
  assert.equal(emptyGraph.network.nodeCoordinatesAngstrom.length, 4); assert.deepEqual(emptyGraph.network.nodeLabels, emptyGraphInput.siteLabels);
  assert.equal(emptyGraph.network.nodeValues, null);
  const invalid = { ...firstPartyGraphAutomorphismFixture.cases[2].input, name: 'invalid-duplicate-edge', edges: [[0,1],[0,1],[1,2],[2,3]] };
  const validBeforeInvalid = await runHuman(firstPartyGraphAutomorphismFixture.cases[2].input);
  assertGraphAutomorphism(validBeforeInvalid, firstPartyGraphAutomorphismFixture.cases[2], 'human-success-before-invalid');
  await page.locator('#input-json').fill(JSON.stringify(invalid)); await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  const graphInvalidStatus = (await page.locator('#run-status').textContent()).trim();
  assert.match(graphInvalidStatus, /Graph automorphism edges must be unique regardless of endpoint order/u);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  const invalidState = await page.evaluate(() => window.CrystalSolvers.getState());
  assert.equal(invalidState.activeSolverId, 'first-party-graph-automorphism');
  assert.equal(invalidState.hasResult, false); assert.equal(invalidState.result, null);
  const graphWorkerObservations = graphAutomorphismWorkerUrls.map(raw => { const url = new URL(raw); return { origin: url.origin, version: url.searchParams.get('v') }; });
  assert.equal(graphAutomorphismWorkerUrlOverflow, 0); assert.ok(graphWorkerObservations.length >= 1);
  for (const worker of graphWorkerObservations) { assert.equal(worker.origin, new URL(normalizedBase).origin); assert.equal(worker.version, EXPECTED_COMMIT); }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-graph-automorphism-bounded-enumeration-disconnected-validity-and-error-clear', {
    completeK8: { vertexCount: 8, edgeCount: 28, groupOrder: k8.metrics[3].value, metricCount: k8.metrics.length },
    emptyEdgeGraph: { vertexCount: 4, edgeCount: 0, classes: 2, groupOrder: emptyGraph.metrics[3].value, accepted: true },
    invalidAfterValid: { status: graphInvalidStatus.slice(0, 240), actualClearedOutputMetricsViewerAndApi: true },
    workerUrls: graphWorkerObservations, workerUrlOverflow: graphAutomorphismWorkerUrlOverflow,
    sameOriginWorker: true, versionBoundToExpectedCommit: true, cspViolations: 0,
  });

  const cspReport = await page.evaluate(() => {
    try { return JSON.parse(sessionStorage.getItem('crystal-solver-check-csp-v1') || '{"count":0,"events":[]}'); }
    catch { return { count: -1, events: [{ kind: 'report-unavailable' }] }; }
  });
  assert.equal(cspReport.count, 0, `solver pages must not emit CSP violations: ${JSON.stringify(cspReport.events.slice(0, 8))}`);
  setDiagnosticPhase('openchemlib-ensemble', 'human-navigate');
  await page.goto(new URL('dataviewer/solvers/?solver=openchemlib-mmff94', normalizedBase).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('#input-json').waitFor({ state: 'visible', timeout: 20000 });
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function');
  const ensembleInput = { smiles: 'CCO', maxIterations: 1000, forceFieldTable: 'MMFF94', conformerCount: 2 };
  setDiagnosticPhase('openchemlib-ensemble', 'human-input-fill');
  await page.locator('#input-json').fill(JSON.stringify(ensembleInput));
  setDiagnosticPhase('openchemlib-ensemble', 'human-submit');
  await page.locator('#run-button').click();
  setDiagnosticPhase('openchemlib-ensemble', 'human-terminal-status');
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 60000 });
  setDiagnosticPhase('openchemlib-ensemble', 'human-result-read');
  const humanEnsemble = await page.evaluate(() => JSON.parse(document.querySelector('#raw-output').textContent));
  setDiagnosticPhase('openchemlib-ensemble', 'human-result-contract');
  const humanEnsembleSummary = assertOpenChemLibEnsembleResult(humanEnsemble, 'human ensemble');
  setDiagnosticPhase('openchemlib-ensemble', 'human-viewer-status');
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'XYZ · INTERACTIVE 3D', 'human ensemble selected XYZ is loaded in the viewer');
  setDiagnosticPhase('openchemlib-ensemble', 'script-run');
  const scriptedEnsemble = await page.evaluate(async input => await window.CrystalSolvers.run('openchemlib-mmff94', input), ensembleInput);
  setDiagnosticPhase('openchemlib-ensemble', 'script-terminal-status');
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'success', null, { timeout: 60000 });
  setDiagnosticPhase('openchemlib-ensemble', 'script-result-contract');
  const scriptEnsembleSummary = assertOpenChemLibEnsembleResult(scriptedEnsemble, 'script ensemble');
  setDiagnosticPhase('openchemlib-ensemble', 'human-script-parity');
  assert.equal(scriptEnsembleSummary.selectedSeed, humanEnsembleSummary.selectedSeed, 'human and script select the same fixed-seed sample result');
  assert.equal(scriptEnsembleSummary.selectedEnergyKcalMol, humanEnsembleSummary.selectedEnergyKcalMol, 'human and script selected energies match');
  assert.equal(scriptEnsembleSummary.energyChangeKcalMol, humanEnsembleSummary.energyChangeKcalMol, 'human and script selected finite changes match');
  assert.equal(scriptedEnsemble.structure.data, humanEnsemble.structure.data, 'human and script selected XYZ bytes match for fixed seeds');
  setDiagnosticPhase('openchemlib-ensemble', 'script-output-display');
  assert.equal((await page.locator('#raw-output').textContent()).trim(), JSON.stringify(scriptedEnsemble, null, 2));
  setDiagnosticPhase('openchemlib-ensemble', 'script-viewer-status');
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'XYZ · INTERACTIVE 3D', 'script ensemble selected XYZ is loaded in the viewer');
  setDiagnosticPhase('openchemlib-ensemble', 'evidence-row');
  check('openchemlib-seeded-ensemble-human-script-finite-status-selected-xyz-parity', {
    input: ensembleInput, human: humanEnsembleSummary, script: scriptEnsembleSummary,
    humanScriptSameSelectedCandidate: true, displayedScriptResult: true, selectedXYZRendered: true,
    scope: 'Four-or-fewer fixed-seed generated candidates under MMFF94; candidates may duplicate; no global-minimum or population claim.',
  });

  setDiagnosticPhase('first-party-linear-rigid-rotor', 'human-navigate');
  await openSolver('first-party-linear-rigid-rotor');
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function'
    && window.CrystalSolvers.list().some(item => item.id === 'first-party-linear-rigid-rotor'));
  const rotorApi = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-linear-rigid-rotor');
    return { route, direct: window.CrystalSolvers.getExample('first-party-linear-rigid-rotor', route?.examples?.[0]?.id) };
  });
  assert.ok(rotorApi.route);
  assert.deepEqual(rotorApi.route.examples.map(item => item.id), rigidRotorFixture.cases.map(item => item.name));
  assert.deepEqual(rotorApi.route.examples.map(item => item.input), rigidRotorFixture.cases.map(item => item.input));
  assert.deepEqual(rotorApi.route.inputExample, rigidRotorFixture.cases[0].input);
  assert.deepEqual(rotorApi.direct.input, rigidRotorFixture.cases[0].input);
  const rotorTolerance = rigidRotorFixture.comparisonTolerance;
  const assertRotor = (result, fixtureCase, actor) => {
    const prefix = `${fixtureCase.name} ${actor}`;
    assert.equal(result.structure, null);
    const compare = (actual, expected, label) => {
      finite(actual, `${prefix} ${label}`);
      assert.ok(Math.abs(actual - expected) <= Number(rotorTolerance.absoluteCmInverse)
        + Number(rotorTolerance.relative) * Math.abs(expected), `${prefix} ${label} frozen reference tolerance`);
    };
    compare(result.rotor.rotationalConstantCmInverse, Number(fixtureCase.rotationalConstantCmInverse), 'B');
    compare(result.rotor.perpendicularMomentDaltonAngstrom2, Number(fixtureCase.perpendicularMomentDaltonAngstrom2), 'moment');
    assert.equal(result.rotor.maximumJ, fixtureCase.input.maximumJ);
    assert.equal(result.rotor.levels.length, fixtureCase.input.maximumJ + 1);
    assert.equal(result.rotor.adjacentLevelGaps.length, fixtureCase.input.maximumJ);
    compare(result.rotor.levels[0].energyCmInverse, 0, 'J0');
    compare(result.rotor.levels[1].energyCmInverse, Number(fixtureCase.levelJ1CmInverse), 'J1');
    compare(result.rotor.levels[2].energyCmInverse, Number(fixtureCase.levelJ2CmInverse), 'J2');
    result.rotor.adjacentLevelGaps.forEach((row, index) => {
      assert.equal(row.lowerJ, index); assert.equal(row.upperJ, index + 1);
      compare(row.gapCmInverse, 2 * Number(fixtureCase.rotationalConstantCmInverse) * (index + 1), `gap-${index}`);
    });
    assert.deepEqual(result.network.nodeLabels, fixtureCase.input.siteLabels);
    assert.deepEqual(result.network.edges, []);
    const totalMass = fixtureCase.input.massesDalton.reduce((sum, value) => sum + value, 0);
    const center = [0, 1, 2].map(axis => fixtureCase.input.coordinatesAngstrom.reduce((sum, point, index) =>
      sum + point[axis] * fixtureCase.input.massesDalton[index], 0) / totalMass);
    const centered = result.network.nodeCoordinatesAngstrom.map((point, site) => point.map((value, axis) => {
      finite(value, `${prefix} coordinate ${site}/${axis}`);
      assert.ok(Math.abs(value - (fixtureCase.input.coordinatesAngstrom[site][axis] - center[axis])) <= 1e-12,
        `${prefix} coordinate ${site}/${axis} is translated by COM only`);
      return value;
    }));
    assert.match(result.network.coordinatesMeaning, /translated by the supplied-mass center of mass only/u);
    assert.match(result.network.edgeMeaning, /No graph edges; no bonds are inferred/u);
    assert.match(result.provenance.tableMeaning, /not allowed or observable spectral lines/u);
    return { B: result.rotor.rotationalConstantCmInverse, perpendicularMoment: result.rotor.perpendicularMomentDaltonAngstrom2,
      levels: result.rotor.levels.map(row => row.energyCmInverse), gaps: result.rotor.adjacentLevelGaps.map(row => row.gapCmInverse),
      centeredCoordinates: centered, labels: [...result.network.nodeLabels], edgeCount: result.network.edges.length };
  };
  check('first-party-linear-rigid-rotor-reference-fixture-frozen-and-three-inputs-bound', {
    sha256: rigidRotorFixtureSha256, bytes: rigidRotorFixtureBytes.length, cases: rigidRotorFixture.cases.map(item => item.name),
    inputOnlyCuratedExamples: true, sourceOnlyReference: true,
  });
  const rotorObservations = {};
  let rotorScene = null;
  for (const fixtureCase of rigidRotorFixture.cases) {
    setDiagnosticPhase('first-party-linear-rigid-rotor', `${fixtureCase.name}-human`);
    await loadCuratedExample('first-party-linear-rigid-rotor', fixtureCase.name, fixtureCase.input);
    const human = await runLoadedHuman('first-party-linear-rigid-rotor');
    const humanObserved = assertRotor(human, fixtureCase, 'human');
    const state = await page.evaluate(() => window.CrystalSolvers.getState());
    assert.equal(state.activeSolverId, 'first-party-linear-rigid-rotor'); assert.equal(state.hasResult, true);
    assert.deepEqual(state.result, human);
    assert.deepEqual(JSON.parse((await page.locator('#raw-output').textContent()).trim()), human);
    assert.equal(await page.locator('#rotor-output').isVisible(), true);
    assert.equal(await page.locator('#rotor-level-body tr').count(), fixtureCase.input.maximumJ + 1);
    assert.equal(await page.locator('#rotor-gap-body tr').count(), fixtureCase.input.maximumJ);
    assert.match(await page.locator('#rotor-notice').textContent(), /not allowed or observable spectral lines/u);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    if (fixtureCase.name === rigidRotorFixture.cases[0].name) {
      const image = capture('first-party-linear-rigid-rotor.png', await page.locator('#viewer-host canvas').first().screenshot());
      const bounds = await page.evaluate(() => {
        const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
        const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
        return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
          canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom } } : null;
      });
      assert.ok(bounds && bounds.canvas.left >= bounds.frame.left - 1 && bounds.canvas.top >= bounds.frame.top - 1
        && bounds.canvas.right <= bounds.frame.right + 1 && bounds.canvas.bottom <= bounds.frame.bottom + 1);
      rotorScene = { screenshot: image.name, sha256: image.sha256, sceneInkPixels: image.sceneInk.sceneInkPixels,
        contained: true, siteCount: fixtureCase.input.siteLabels.length, edges: human.network.edges.length };
    }
    setDiagnosticPhase('first-party-linear-rigid-rotor', `${fixtureCase.name}-script-and-export`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-linear-rigid-rotor', input), fixtureCase.input);
    const scriptObserved = assertRotor(scripted, fixtureCase, 'script');
    assert.deepEqual(scripted, human);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), JSON.stringify(scripted, null, 2));
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let exportBytes = 0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(Buffer.from(chunk)); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human);
    rotorObservations[fixtureCase.name] = { human: humanObserved, script: scriptObserved, parity: true,
      apiState: true, rawOutputMatches: true, levelsAndGapsVisible: true, exportBytes };
  }
  check('first-party-linear-rigid-rotor-three-cases-match-frozen-values-human-script-tables-export-and-contained-scene', {
    fixtureSha256: rigidRotorFixtureSha256, cases: rotorObservations, ordinaryScene: rotorScene,
    comparisonRule: 'abs(actual-expected) <= frozen absolute + frozen relative*abs(expected); no tolerance fitting',
    gapsAreMathematicalOnly: true, noBondsOrAxesInferred: true,
  });
  setDiagnosticPhase('first-party-linear-rigid-rotor', 'invalid-cancel-clear');
  const defaultRotorInput = rigidRotorFixture.cases[0].input;
  await runHuman(defaultRotorInput);
  await page.locator('#input-json').fill(JSON.stringify({ ...defaultRotorInput, massesDalton: [0, 1] }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#rotor-output').isVisible(), false);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).result, null);
  await runHuman(defaultRotorInput);
  const cancelled = await page.evaluate(async input => {
    const pending = window.CrystalSolvers.run('first-party-linear-rigid-rotor', input);
    document.querySelector('#cancel-button').click();
    const [settled] = await Promise.allSettled([pending]);
    return { status: settled.status, name: settled.reason?.name };
  }, defaultRotorInput);
  assert.deepEqual(cancelled, { status: 'rejected', name: 'AbortError' });
  assert.equal(await page.locator('#rotor-output').isVisible(), false);
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  await runHuman(defaultRotorInput); await page.locator('#clear-button').click();
  assert.equal(await page.locator('#rotor-output').isVisible(), false);
  assert.equal((await page.locator('#rotor-level-body').textContent()).trim(), '');
  assert.equal((await page.locator('#rotor-gap-body').textContent()).trim(), '');
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-linear-rigid-rotor-invalid-cancel-and-clear-remove-tables-export-and-geometry', {
    invalidClearedAllOutput: true, cancellation: cancelled, cancelClearedTablesAndRaw: true,
    explicitClearRemovedTablesExportAndGeometry: true,
  });
  const rotorWorkerObservations = rigidRotorWorkerUrls.map(raw => ({ raw, origin: new URL(raw).origin, pathname: new URL(raw).pathname }));
  assert.equal(rigidRotorWorkerUrlOverflow, 0); assert.ok(rotorWorkerObservations.length >= 1);
  for (const worker of rotorWorkerObservations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.ok(worker.pathname.endsWith('/dataviewer/solvers/adapters/first-party-linear-rigid-rotor-worker.mjs'));
  }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-linear-rigid-rotor-same-origin-module-worker-and-strict-CSP-clean', {
    workerUrls: rotorWorkerObservations, workerUrlOverflow: rigidRotorWorkerUrlOverflow, sameOriginModuleWorker: true, cspViolations: 0,
  });

  setDiagnosticPhase('first-party-cell-reciprocal-plane-geometry', 'fixture-and-route-binding');
  const cellGeometryFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-cell-reciprocal-plane-reference.json', import.meta.url));
  const cellGeometryFixtureSha256 = sha256(cellGeometryFixtureBytes);
  assert.equal(cellGeometryFixtureBytes.length, 8441);
  assert.equal(cellGeometryFixtureSha256, '88ae07969ba511ebeb4a55662f6f0aed07839d7f77610f613586ccf7d7ed0f0a');
  const cellGeometryFixture = JSON.parse(cellGeometryFixtureBytes.toString('utf8'));
  assert.deepEqual(cellGeometryFixture.cases.map(item => item.id), ['cubic-2A-111', 'orthorhombic-2-3-4A-210', 'skew-2-1-2-3A-111']);
  assert.equal(cellGeometryFixture.cases.length, 3);
  await openSolver('first-party-cell-reciprocal-plane-geometry');
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function'
    && window.CrystalSolvers.list().some(item => item.id === 'first-party-cell-reciprocal-plane-geometry'));
  const cellGeometryApi = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-cell-reciprocal-plane-geometry');
    return { route, direct: window.CrystalSolvers.getExample('first-party-cell-reciprocal-plane-geometry', route?.examples?.[0]?.id) };
  });
  assert.ok(cellGeometryApi.route);
  assert.deepEqual(cellGeometryApi.route.examples.map(item => item.id), cellGeometryFixture.cases.map(item => item.id));
  assert.deepEqual(cellGeometryApi.route.examples.map(item => item.input), cellGeometryFixture.cases.map(item => item.input));
  assert.deepEqual(cellGeometryApi.route.inputExample, cellGeometryFixture.cases[0].input);
  assert.deepEqual(cellGeometryApi.direct.input, cellGeometryFixture.cases[0].input);
  check('first-party-cell-reciprocal-plane-three-frozen-inputs-exactly-bound', {
    fixtureSha256: cellGeometryFixtureSha256, bytes: cellGeometryFixtureBytes.length,
    caseIds: cellGeometryFixture.cases.map(item => item.id), exactInputOnlyCurations: true,
    noNameField: cellGeometryFixture.cases.every(item => !Object.hasOwn(item.input, 'name')),
  });

  const cellFixtureTolerance = cellGeometryFixture.tolerances;
  const cellMetric = (result, label, units) => {
    const matches = result.metrics.filter(item => item.label === label);
    assert.equal(matches.length, 1, `one ${label} metric`);
    assert.equal(matches[0].units, units);
    finite(matches[0].value, `${label} is finite`);
    return matches[0].value;
  };
  const compareCellVector = (actual, expected, label) => {
    assert.equal(actual.length, expected.length, `${label} vector length`);
    actual.forEach((value, index) => {
      finite(value, `${label}[${index}]`);
      if (expected[index] === 0) {
        assert.ok(Math.abs(value) <= Number(cellFixtureTolerance.zeroVectorComponentAbsoluteAngstromOrAngstromInv), `${label}[${index}] zero-component tolerance`);
      } else {
        assert.ok(Math.abs(value - expected[index]) / Math.abs(expected[index]) <= Number(cellFixtureTolerance.nonzeroScalarRelative), `${label}[${index}] relative tolerance`);
      }
    });
  };
  const expectedCellCorners = input => {
    const basis = [input.latticeVectorsAngstrom.a, input.latticeVectorsAngstrom.b, input.latticeVectorsAngstrom.c];
    return Array.from({ length: 8 }, (_, index) => {
      const fractional = [index & 1 ? 1 : 0, index & 2 ? 1 : 0, index & 4 ? 1 : 0];
      return [0, 1, 2].map(axis => basis.reduce((sum, vector, column) => sum + fractional[column] * vector[axis], 0));
    });
  };
  const expectedCellEdges = () => {
    const edges = [];
    for (let index = 0; index < 8; index++) for (const bit of [1, 2, 4]) {
      if ((index & bit) === 0) edges.push([index, index | bit]);
    }
    return edges;
  };
  const cellGeometryObservations = {};
  let cellGeometryOrdinaryScene = null;
  for (const fixtureCase of cellGeometryFixture.cases) {
    setDiagnosticPhase('first-party-cell-reciprocal-plane-geometry', `${fixtureCase.id}-human`);
    await loadCuratedExample('first-party-cell-reciprocal-plane-geometry', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-cell-reciprocal-plane-geometry');
    const expected = fixtureCase.expected;
    const volume = cellMetric(human, 'Cell volume', 'Å³');
    assert.ok(Math.abs(volume - expected.volumeAngstrom3) <= Number(cellFixtureTolerance.integerCellVolumeAbsoluteAngstrom3));
    const magnitude = cellMetric(human, 'Reciprocal-vector magnitude |g|', 'Å⁻¹');
    const expectedMagnitude = Number(expected.gMagnitudeDecimal50);
    assert.ok(Math.abs(magnitude - expectedMagnitude) / Math.abs(expectedMagnitude) <= Number(cellFixtureTolerance.nonzeroScalarRelative));
    const spacing = cellMetric(human, 'Plane spacing d(hkl)', 'Å');
    const expectedSpacing = Number(expected.dSpacingDecimal50);
    assert.ok(Math.abs(spacing - expectedSpacing) / Math.abs(expectedSpacing) <= Number(cellFixtureTolerance.nonzeroScalarRelative));
    assert.ok(cellMetric(human, 'Cell condition estimate', 'dimensionless') <= 1e6);
    assert.equal(human.metrics.length, 4);
    assert.match(human.summary, new RegExp(`Primitive Miller indices \\(${fixtureCase.input.millerIndices.join(', ')}\\)`,'u'));
    assert.match(human.summary, /no 2pi factor/u);
    assert.equal(human.structure, null);
    assert.ok(human.network);
    assert.equal(human.network.nodeValues, null);
    assert.equal(human.network.nodeCoordinatesAngstrom.length, 8 + fixtureCase.input.fractionalSites.length + 2);
    assert.equal(human.network.nodeCoordinatesAngstrom.length <= 22, true);
    assert.equal(human.network.edges.length, 13);
    assert.deepEqual(human.network.nodeLabels.slice(0, 8), ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7']);
    assert.deepEqual(human.network.nodeLabels.slice(8, 8 + fixtureCase.input.fractionalSites.length),
      fixtureCase.input.fractionalSites.map((_, index) => `P${index}`));
    assert.deepEqual(human.network.nodeLabels.slice(-2), ['Nminus', 'Nplus']);
    assert.deepEqual(human.network.edges.slice(0, 12), expectedCellEdges());
    assert.deepEqual(human.network.edges[12], [8 + fixtureCase.input.fractionalSites.length, 9 + fixtureCase.input.fractionalSites.length]);
    const corners = expectedCellCorners(fixtureCase.input);
    const basis = [fixtureCase.input.latticeVectorsAngstrom.a, fixtureCase.input.latticeVectorsAngstrom.b, fixtureCase.input.latticeVectorsAngstrom.c];
    const center = [0, 1, 2].map(axis => basis.reduce((sum, vector) => sum + vector[axis] / 2, 0));
    const edgeLengths = basis.map(vector => Math.hypot(...vector));
    const indicatorLength = 0.5 * Math.max(...edgeLengths);
    const halfOffset = indicatorLength / 2;
    const g = expected.gAngstromInv;
    const gMagnitude = Number(expected.gMagnitudeDecimal50);
    const endpoints = [
      center.map((value, axis) => value - g[axis] / gMagnitude * halfOffset),
      center.map((value, axis) => value + g[axis] / gMagnitude * halfOffset),
    ];
    corners.forEach((point, index) => compareCellVector(human.network.nodeCoordinatesAngstrom[index], point, `${fixtureCase.id} cell corner ${index}`));
    compareCellVector(human.network.nodeCoordinatesAngstrom[8], expected.siteCartesianAngstrom, `${fixtureCase.id} supplied generic point`);
    endpoints.forEach((point, index) => compareCellVector(human.network.nodeCoordinatesAngstrom[9 + index], point, `${fixtureCase.id} normal endpoint ${index}`));
    assert.match(human.network.edgeMeaning, /none are chemical bonds/u);
    assert.match(human.network.coordinatesMeaning, /caller-defined generic fractional points/u);
    assert.equal(human.provenance.millerH, fixtureCase.input.millerIndices[0]);
    assert.equal(human.provenance.millerK, fixtureCase.input.millerIndices[1]);
    assert.equal(human.provenance.millerL, fixtureCase.input.millerIndices[2]);
    assert.equal(human.provenance.fractionalSiteLabel0, fixtureCase.input.fractionalSites[0].label);
    assert.deepEqual((await page.evaluate(() => window.CrystalSolvers.getState())).result, human);
    assert.deepEqual(JSON.parse((await page.locator('#raw-output').textContent()).trim()), human);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    const canvasBounds = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
      const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
      return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
        canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom, width: canvas.width, height: canvas.height } } : null;
    });
    assert.ok(canvasBounds && canvasBounds.canvas.width > 0 && canvasBounds.canvas.height > 0);
    assert.ok(canvasBounds.canvas.left >= canvasBounds.frame.left - 1 && canvasBounds.canvas.top >= canvasBounds.frame.top - 1
      && canvasBounds.canvas.right <= canvasBounds.frame.right + 1 && canvasBounds.canvas.bottom <= canvasBounds.frame.bottom + 1);
    if (fixtureCase.id === cellGeometryFixture.cases[0].id) {
      const screenshot = capture('first-party-cell-reciprocal-plane-geometry.png', await page.locator('#viewer-host canvas').first().screenshot());
      assert.ok(screenshot.sceneInk.sceneInkPixels > 5_000, 'ordinary cell-geometry scene uses the existing strict ink threshold');
      cellGeometryOrdinaryScene = { screenshot: screenshot.name, sha256: screenshot.sha256,
        sceneInkPixels: screenshot.sceneInk.sceneInkPixels, contained: true, nodeCount: human.network.nodeLabels.length,
        edgeCount: human.network.edges.length };
    }
    setDiagnosticPhase('first-party-cell-reciprocal-plane-geometry', `${fixtureCase.id}-script-and-export`);
    const scripted = await page.evaluate(async input => window.CrystalSolvers.run('first-party-cell-reciprocal-plane-geometry', input), fixtureCase.input);
    assert.deepEqual(scripted, human);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), JSON.stringify(scripted, null, 2));
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let exportBytes = 0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(Buffer.from(chunk)); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human);
    cellGeometryObservations[fixtureCase.id] = { humanScriptParity: true, rawOutputMatches: true, exportBytes,
      metrics: human.metrics.map(item => item.value), nodeCount: human.network.nodeLabels.length, edgeCount: human.network.edges.length,
      cellCornersAndNormalMatchFrozenGeometry: true, containedVisibleCanvas: true };
  }
  check('first-party-cell-reciprocal-plane-three-cases-human-script-api-raw-export-and-geometry-match-frozen-references', {
    fixtureSha256: cellGeometryFixtureSha256, cases: cellGeometryObservations, ordinaryScene: cellGeometryOrdinaryScene,
    comparison: 'Frozen Decimal geometry references; relative 1e-12 for nonzero scalar values; zero vector components use their field-unit 1e-12 absolute bound; integer volumes use fixed 1e-12 absolute comparison.',
    scene: '8 corners, caller generic points, and 2 direction-only normal endpoints; 12 cell lines plus one normal indicator; no atoms, bonds, or plane surface.',
  });

  setDiagnosticPhase('first-party-cell-reciprocal-plane-geometry', 'success-invalid-clear-lifecycle');
  const firstCellInput = cellGeometryFixture.cases[0].input;
  await runHuman(firstCellInput);
  await page.locator('#input-json').fill(JSON.stringify({ ...firstCellInput, millerIndices: [2, 2, 2] }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  await runHuman(firstCellInput);
  await page.evaluate(() => {
    window.__cellGeometryNativeWorker = window.Worker;
    window.__cellGeometryHeldWorker = null;
    window.Worker = class CellGeometryHeldWorker {
      constructor(url, options) { this.url = String(url); this.options = options; this.terminationCount = 0; window.__cellGeometryHeldWorker = this; }
      addEventListener() {}
      postMessage(message) { this.message = message; }
      terminate() { this.terminationCount++; }
    };
  });
  await page.locator('#input-json').fill(JSON.stringify(firstCellInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === false, null, { timeout: 20000 });
  await page.locator('#cancel-button').click();
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === true, null, { timeout: 20000 });
  const cellCancellation = await page.evaluate(() => {
    const worker = window.__cellGeometryHeldWorker;
    const result = window.CrystalSolvers.getState();
    return { workerUrl: worker?.url, terminationCount: worker?.terminationCount, postedType: worker?.message?.type,
      statusText: document.querySelector('#run-status')?.textContent?.trim(), raw: document.querySelector('#raw-output')?.textContent?.trim(),
      metricText: document.querySelector('#metric-body')?.textContent?.trim(), exportDisabled: document.querySelector('#export-button')?.disabled,
      viewerStatus: document.querySelector('#viewer-status')?.textContent?.trim(), hasResult: result.hasResult, result: result.result };
  });
  assert.equal(cellCancellation.postedType, 'run');
  assert.equal(cellCancellation.terminationCount, 1, 'UI cancellation terminates the pending same-route worker exactly once');
  assert.match(cellCancellation.statusText, /Cancellation requested/u);
  assert.equal(cellCancellation.raw, '{}');
  assert.match(cellCancellation.metricText, /No numeric results yet/u);
  assert.equal(cellCancellation.exportDisabled, true);
  assert.equal(cellCancellation.viewerStatus, 'NO MODEL');
  assert.equal(cellCancellation.hasResult, false);
  assert.equal(cellCancellation.result, null);
  await page.evaluate(() => { window.Worker = window.__cellGeometryNativeWorker; delete window.__cellGeometryNativeWorker; });
  const replacementAfterCancel = await runHuman(firstCellInput);
  assert.equal(cellMetric(replacementAfterCancel, 'Cell volume', 'Å³'), cellGeometryFixture.cases[0].expected.volumeAngstrom3,
    'a real same-origin worker completes a valid replacement after UI cancellation');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).hasResult, true);
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-cell-reciprocal-plane-success-invalid-and-clear-remove-all-output-and-geometry', {
    invalidAfterSuccessClearsAll: true, uiCancellationSettledAndTerminatedWorkerOnce: true,
    validReplacementAfterCancellation: true, explicitClearRemovesOutputAndGeometry: true,
  });

  const cellGeometryWorkerObservations = cellReciprocalPlaneWorkerUrls.map(raw => ({ raw, origin: new URL(raw).origin, pathname: new URL(raw).pathname }));
  assert.equal(cellReciprocalPlaneWorkerUrlOverflow, 0);
  assert.ok(cellGeometryWorkerObservations.length >= 4);
  for (const worker of cellGeometryWorkerObservations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.ok(worker.pathname.endsWith('/dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-worker.mjs'));
  }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-cell-reciprocal-plane-same-origin-module-worker-and-strict-CSP-clean', {
    workerUrls: cellGeometryWorkerObservations, workerUrlOverflow: cellReciprocalPlaneWorkerUrlOverflow,
    sameOriginModuleWorker: true, cspViolations: 0,
  });

  setDiagnosticPhase('first-party-fractional-phase-sum', 'frozen-fixture-and-route-binding');
  const fractionalPhaseFixtureBytes = readFileSync(new URL('../tests/fixtures/first-party-fractional-phase-sum-reference.json', import.meta.url));
  const fractionalPhaseFixtureSha256 = sha256(fractionalPhaseFixtureBytes);
  assert.equal(fractionalPhaseFixtureBytes.length, 2613);
  assert.equal(fractionalPhaseFixtureSha256, '5fa58c8428060de8588fe95ec7859f5dc0c0c681e2b456ce53095e7e3ed601c9');
  const fractionalPhaseFixture = JSON.parse(fractionalPhaseFixtureBytes.toString('utf8'));
  assert.deepEqual(fractionalPhaseFixture.cases.map(item => item.id), [
    'zero-index-weight-sum', 'half-translation-odd-cancellation', 'half-translation-even-parity',
    'unequal-signed-quarter-phase', 'skew-cell-quarter-phase',
  ]);
  assert.equal(fractionalPhaseFixture.cases.length, 5);
  await openSolver('first-party-fractional-phase-sum');
  await page.waitForFunction(() => typeof window.CrystalSolvers?.run === 'function'
    && window.CrystalSolvers.list().some(item => item.id === 'first-party-fractional-phase-sum'));
  const fractionalPhaseApi = await page.evaluate(() => {
    const route = window.CrystalSolvers.list().find(item => item.id === 'first-party-fractional-phase-sum');
    return { route, direct: window.CrystalSolvers.getExample('first-party-fractional-phase-sum', route?.examples?.[0]?.id) };
  });
  assert.ok(fractionalPhaseApi.route);
  assert.deepEqual(fractionalPhaseApi.route.examples.map(item => item.id), fractionalPhaseFixture.cases.map(item => item.id));
  assert.deepEqual(fractionalPhaseApi.route.examples.map(item => item.input), fractionalPhaseFixture.cases.map(item => item.input));
  assert.deepEqual(fractionalPhaseApi.route.inputExample, fractionalPhaseFixture.cases[0].input);
  assert.deepEqual(fractionalPhaseApi.direct.input, fractionalPhaseFixture.cases[0].input);
  check('first-party-fractional-phase-sum-five-frozen-inputs-exactly-bound', {
    fixtureSha256: fractionalPhaseFixtureSha256, bytes: fractionalPhaseFixtureBytes.length,
    caseIds: fractionalPhaseFixture.cases.map(item => item.id), exactInputOnlyCurations: true,
    noNameField: fractionalPhaseFixture.cases.every(item => !Object.hasOwn(item.input, 'name')),
    fixedReferenceTolerance: fractionalPhaseFixture.tolerance,
  });

  const phaseFixtureTolerance = fractionalPhaseFixture.tolerance;
  const phaseMetric = (result, index, label) => {
    const metric = result.metrics[index];
    assert.ok(metric, `${label} metric exists`);
    assert.equal(metric.label, label);
    assert.equal(metric.units, 'dimensionless');
    finite(metric.value, `${label} is finite`);
    return metric.value;
  };
  const phaseClose = (actual, expected, label) => {
    const error = Math.abs(actual - expected);
    const bound = phaseFixtureTolerance.absolute + phaseFixtureTolerance.relative * Math.abs(expected);
    assert.ok(error <= bound, `${label}: absolute error ${error} <= frozen fixed-case bound ${bound}`);
  };
  const directCellPoint = (input, fractional) => {
    const basis = [input.latticeVectorsAngstrom.a, input.latticeVectorsAngstrom.b, input.latticeVectorsAngstrom.c];
    return [0, 1, 2].map(axis => basis.reduce((sum, vector, column) => sum + fractional[column] * vector[axis], 0));
  };
  const canonicalPhaseEdges = () => {
    const edges = [];
    for (let corner = 0; corner < 8; corner++) for (const bit of [1, 2, 4]) {
      if ((corner & bit) === 0) edges.push([corner, corner | bit]);
    }
    return edges;
  };
  const fractionalPhaseObservations = {};
  let fractionalPhaseOrdinaryScene = null;
  for (const fixtureCase of fractionalPhaseFixture.cases) {
    setDiagnosticPhase('first-party-fractional-phase-sum', `${fixtureCase.id}-human`);
    await loadCuratedExample('first-party-fractional-phase-sum', fixtureCase.id, fixtureCase.input);
    const human = await runLoadedHuman('first-party-fractional-phase-sum');
    assert.equal(human.metrics.length, 3);
    phaseClose(phaseMetric(human, 0, 'Real part of S(h)'), fixtureCase.expected.real, `${fixtureCase.id} real`);
    phaseClose(phaseMetric(human, 1, 'Imaginary part of S(h)'), fixtureCase.expected.imaginary, `${fixtureCase.id} imaginary`);
    phaseClose(phaseMetric(human, 2, 'Squared amplitude |S(h)|^2'), fixtureCase.expected.squaredAmplitude, `${fixtureCase.id} squared magnitude`);
    assert.match(human.summary, fractionalPhaseSummaryPattern);
    assert.match(human.summary, new RegExp(`integer index \\(${fixtureCase.input.millerIndices.join(', ')}\\)`,'u'));
    assert.equal(human.structure, null);
    assert.ok(human.network);
    const input = fixtureCase.input;
    const expectedLabels = ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', ...input.fractionalSites.map((_, index) => `P${index}`)];
    const expectedCoordinates = Array.from({ length: 8 }, (_, index) => directCellPoint(input,
      [index & 1 ? 1 : 0, index & 2 ? 1 : 0, index & 4 ? 1 : 0]));
    expectedCoordinates.push(...input.fractionalSites.map(site => directCellPoint(input, site.fractionalCoordinates)));
    assert.deepEqual(human.network.nodeLabels, expectedLabels);
    assert.deepEqual(human.network.nodeCoordinatesAngstrom, expectedCoordinates);
    assert.deepEqual(human.network.edges, canonicalPhaseEdges());
    assert.equal(human.network.edges.length, 12);
    assert.ok(human.network.edges.every(([first, second]) => first < 8 && second < 8));
    assert.equal(human.network.nodeValues, null);
    assert.match(human.network.edgeMeaning, /not chemical bonds/u);
    assert.match(human.network.coordinatesMeaning, /generic fractional points/u);
    assert.equal(human.provenance.millerTupleJson, JSON.stringify(input.millerIndices));
    assert.equal(human.provenance.fractionalSiteLabelsJson, JSON.stringify(input.fractionalSites.map(site => site.label)));
    assert.equal(human.provenance.fractionalSiteWeightsReducedJson, JSON.stringify(input.fractionalSites.map(site => site.weightReduced)));
    assert.equal(human.provenance.pointIndexConvention, 'P0..P(n-1) follow the caller site order; paired label and weight JSON arrays use that same order.');
    assert.deepEqual((await page.evaluate(() => window.CrystalSolvers.getState())).result, human);
    assert.deepEqual(JSON.parse((await page.locator('#raw-output').textContent()).trim()), human);
    assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'GRAPH · INTERACTIVE 3D');
    const frameBounds = await page.evaluate(() => {
      const frame = document.querySelector('.viewer-frame')?.getBoundingClientRect();
      const canvas = document.querySelector('#viewer-host canvas')?.getBoundingClientRect();
      return frame && canvas ? { frame: { left: frame.left, top: frame.top, right: frame.right, bottom: frame.bottom },
        canvas: { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom, width: canvas.width, height: canvas.height } } : null;
    });
    assert.ok(frameBounds && frameBounds.canvas.width > 0 && frameBounds.canvas.height > 0);
    assert.ok(frameBounds.canvas.left >= frameBounds.frame.left - 1 && frameBounds.canvas.top >= frameBounds.frame.top - 1
      && frameBounds.canvas.right <= frameBounds.frame.right + 1 && frameBounds.canvas.bottom <= frameBounds.frame.bottom + 1);
    if (fixtureCase === fractionalPhaseFixture.cases[0]) {
      const screenshot = capture('first-party-fractional-phase-sum.png', await page.locator('#viewer-host canvas').first().screenshot());
      assert.ok(screenshot.sceneInk.sceneInkPixels > 5_000, 'ordinary phase-sum view keeps the existing strict centered-ROI ink threshold');
      fractionalPhaseOrdinaryScene = { screenshot: screenshot.name, sha256: screenshot.sha256,
        sceneInkPixels: screenshot.sceneInk.sceneInkPixels, nodeCount: human.network.nodeLabels.length,
        cellEdgeCount: human.network.edges.length, contained: true };
    }
    setDiagnosticPhase('first-party-fractional-phase-sum', `${fixtureCase.id}-script-and-export`);
    const scripted = await page.evaluate(async value => window.CrystalSolvers.run('first-party-fractional-phase-sum', value), fixtureCase.input);
    assert.deepEqual(scripted, human);
    assert.equal((await page.locator('#raw-output').textContent()).trim(), JSON.stringify(scripted, null, 2));
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-button').click()]);
    assert.equal(download.suggestedFilename(), 'solver-result.json');
    const stream = await download.createReadStream(); assert.ok(stream);
    const chunks = []; let exportBytes = 0;
    for await (const chunk of stream) { exportBytes += chunk.length; assert.ok(exportBytes <= MAX_JSON); chunks.push(Buffer.from(chunk)); }
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), human);
    fractionalPhaseObservations[fixtureCase.id] = { humanScriptParity: true, apiStateRawExportParity: true,
      exportBytes, metrics: human.metrics.map(item => item.value), nodeCount: expectedLabels.length, cellEdgeCount: 12 };
  }
  check('first-party-fractional-phase-sum-five-cases-human-script-api-raw-export-and-scene-match-frozen-references', {
    fixtureSha256: fractionalPhaseFixtureSha256, cases: fractionalPhaseObservations, ordinaryScene: fractionalPhaseOrdinaryScene,
    comparison: 'Five frozen fixed-case Re/Im/squared-amplitude references with absolute 2e-12 plus relative 1e-12*abs(expected); not a uniform numerical-accuracy guarantee.',
    scene: 'Eight mathematical cell corners, caller-defined generic points, and 12 supplied-cell boundary segments; no point edges or physical structure inference.',
  });

  setDiagnosticPhase('first-party-fractional-phase-sum', 'invalid-cancel-clear-and-replacement');
  const firstFractionalInput = fractionalPhaseFixture.cases[0].input;
  await runHuman(firstFractionalInput);
  await page.locator('#input-json').fill(JSON.stringify({ ...firstFractionalInput, millerIndices: [21, 0, 0] }));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#run-status')?.dataset.kind === 'error', null, { timeout: 20000 });
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  await page.evaluate(() => {
    window.__fractionalPhaseNativeWorker = window.Worker;
    window.__fractionalPhaseHeldWorker = null;
    window.Worker = class FractionalPhaseHeldWorker {
      constructor(url, options) { this.url = String(url); this.options = options; this.terminationCount = 0; window.__fractionalPhaseHeldWorker = this; }
      addEventListener() {}
      postMessage(message) { this.message = message; }
      terminate() { this.terminationCount++; }
    };
  });
  await page.locator('#input-json').fill(JSON.stringify(firstFractionalInput));
  await page.locator('#run-button').click();
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === false, null, { timeout: 20000 });
  await page.locator('#cancel-button').click();
  await page.waitForFunction(() => document.querySelector('#cancel-button')?.disabled === true, null, { timeout: 20000 });
  const phaseCancellation = await page.evaluate(() => {
    const worker = window.__fractionalPhaseHeldWorker;
    const state = window.CrystalSolvers.getState();
    return { workerUrl: worker?.url, terminationCount: worker?.terminationCount, postedType: worker?.message?.type,
      statusText: document.querySelector('#run-status')?.textContent?.trim(), raw: document.querySelector('#raw-output')?.textContent?.trim(),
      metrics: document.querySelector('#metric-body')?.textContent?.trim(), exportDisabled: document.querySelector('#export-button')?.disabled,
      viewerStatus: document.querySelector('#viewer-status')?.textContent?.trim(), hasResult: state.hasResult, result: state.result };
  });
  assert.equal(phaseCancellation.postedType, 'run');
  assert.equal(phaseCancellation.terminationCount, 1);
  assert.match(phaseCancellation.statusText, /Cancellation requested/u);
  assert.equal(phaseCancellation.raw, '{}');
  assert.match(phaseCancellation.metrics, /No numeric results yet/u);
  assert.equal(phaseCancellation.exportDisabled, true);
  assert.equal(phaseCancellation.viewerStatus, 'NO MODEL');
  assert.equal(phaseCancellation.hasResult, false);
  assert.equal(phaseCancellation.result, null);
  await page.evaluate(() => { window.Worker = window.__fractionalPhaseNativeWorker; delete window.__fractionalPhaseNativeWorker; });
  const replacement = await runHuman(firstFractionalInput);
  phaseClose(phaseMetric(replacement, 0, 'Real part of S(h)'), fractionalPhaseFixture.cases[0].expected.real, 'replacement real');
  assert.equal((await page.evaluate(() => window.CrystalSolvers.getState())).hasResult, true);
  await page.locator('#clear-button').click();
  assert.equal((await page.locator('#raw-output').textContent()).trim(), '{}');
  assert.match(await page.locator('#metric-body').textContent(), /No numeric results yet/u);
  assert.equal(await page.locator('#export-button').isDisabled(), true);
  assert.equal((await page.locator('#viewer-status').textContent()).trim(), 'NO MODEL');
  check('first-party-fractional-phase-sum-cancel-invalid-after-success-clear-and-replacement', {
    invalidAfterSuccessClearsAll: true, heldWorkerCancellationSettledAndTerminatedOnce: true,
    nativeReplacementCompleted: true, clearRemovesRawMetricsExportAndGeometry: true,
  });

  const fractionalPhaseWorkerObservations = fractionalPhaseSumWorkerUrls.map(raw => ({ raw, origin: new URL(raw).origin, pathname: new URL(raw).pathname }));
  assert.equal(fractionalPhaseSumWorkerUrlOverflow, 0);
  assert.ok(fractionalPhaseWorkerObservations.length >= 12);
  for (const worker of fractionalPhaseWorkerObservations) {
    assert.equal(worker.origin, new URL(normalizedBase).origin);
    assert.ok(worker.pathname.endsWith('/dataviewer/solvers/adapters/first-party-fractional-phase-sum-worker.mjs'));
  }
  assert.deepEqual(await page.evaluate(() => window.__solverCheckCspViolations || []), []);
  check('first-party-fractional-phase-sum-same-origin-module-worker-strict-CSP-clean', {
    workerUrls: fractionalPhaseWorkerObservations, workerUrlOverflow: fractionalPhaseSumWorkerUrlOverflow,
    sameOriginModuleWorker: true, cspViolations: 0,
  });
  assert.deepEqual(pageErrors, [], 'solver browser run must not report application or asset errors');
  assert.deepEqual(consoleErrors, [], 'solver browser run must not report console errors');
  assert.deepEqual(externalRequests, [], 'solver molecular inputs and calculations must remain same-origin');
  assert.equal(browserSignals.sameOriginHttpFailureCount, 0, 'same-origin requests must not return HTTP errors');
  check('all-twenty-four-solver-routes-zero-page-console-external-http-and-csp-errors', {
    adapterRouteCount: 24, pageErrorCount: pageErrors.length, consoleErrorCount: consoleErrors.length,
    externalRequestCount: externalRequests.length, sameOriginHttpFailureCount: browserSignals.sameOriginHttpFailureCount,
    sameOriginHttpFailureSamples: browserSignals.sameOriginHttpFailures.slice(0, 8),
    sameOriginRequestFailureCount: browserSignals.sameOriginRequestFailureCount,
    sameOriginRequestFailureSamples: browserSignals.sameOriginRequestFailures.slice(0, 8),
    requestFailureScope: 'Diagnostic only; may include worker termination during explicit cancellation or clear.',
    cspViolationCount: (await page.evaluate(() => window.__solverCheckCspViolations || [])).length,
  });
  setDiagnosticPhase('first-party-linear-rigid-rotor', 'evidence-row-count');
  assert.equal(evidence.checks.length, 191, 'the source-defined checker includes four bounded fractional phase-sum checks; no hosted run has been executed here');
}

try {
  await run();
  evidence.state = 'passed';
} catch (error) {
  evidence.state = 'failed'; evidence.failure = { message: String(error?.message || error).slice(0, 1000), name: error?.name || 'Error' };
  evidence.failurePhase = activePhase;
  evidence.failureSubcheck = activeSubcheck;
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    emitFailureAnnotation({ phase: evidence.failurePhase, subcheck: evidence.failureSubcheck,
      name: evidence.failure.name, message: evidence.failure.message }, evidence.checks);
  }
  if (diagnosticPage && !diagnosticPage.isClosed()) {
    try {
      evidence.pageState = await diagnosticPage.evaluate(() => {
        const status = document.querySelector('#run-status');
        const frame = document.querySelector('.viewer-frame');
        const canvas = document.querySelector('#viewer-host canvas');
        const state = status ? { kind: String(status.dataset.kind || 'unknown').slice(0, 24), text: String(status.textContent || '').trim().slice(0, 320) } : null;
        const rect = element => {
          if (!element) return null;
          const box = element.getBoundingClientRect();
          return { left: Math.round(box.left), top: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) };
        };
        return {
          path: location.pathname.slice(0, 240),
          solverId: new URL(location.href).searchParams.get('solver')?.slice(0, 80) || null,
          status: state,
          runDisabled: Boolean(document.querySelector('#run-button')?.disabled),
          cancelDisabled: Boolean(document.querySelector('#cancel-button')?.disabled),
          rawOutputChars: Math.min(document.querySelector('#raw-output')?.textContent?.length || 0, 100000),
          viewer: { frame: rect(frame), canvas: rect(canvas) },
          cspViolations: (window.__solverCheckCspViolations || []).slice(0, 8),
        };
      });
    } catch { evidence.pageState = { unavailable: true }; }
  }
  evidence.browserDiagnostics = {
    pageErrors: browserSignals.pageErrors.slice(0, 8),
    consoleErrors: browserSignals.consoleErrors.slice(0, 8),
    externalRequestCount: browserSignals.externalRequests.length,
    sameOriginHttpFailureCount: browserSignals.sameOriginHttpFailureCount,
    sameOriginHttpFailures: browserSignals.sameOriginHttpFailures.slice(0, 8),
    sameOriginRequestFailureCount: browserSignals.sameOriginRequestFailureCount,
    sameOriginRequestFailures: browserSignals.sameOriginRequestFailures.slice(0, 8),
    cspViolations: Array.isArray(evidence.pageState?.cspViolations) ? evidence.pageState.cspViolations.slice(0, 8) : [],
  };
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  try { if (server) await new Promise(resolve => server.close(resolve)); } catch {}
  save();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && evidence.state !== 'passed') {
  if (process.env.GITHUB_ACTIONS !== 'true') console.error(evidence.failure?.message || 'solver browser check failed');
}



