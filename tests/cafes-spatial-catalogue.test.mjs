import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { searchCafesSpatialCatalogue, validateCafesSpatialCatalogue } from '../dataviewer/clients/cafes-spatial-catalogue.mjs';

const hash = 'a'.repeat(64);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const record = (molecule, frame, formula, overrides = {}) => ({
  sample_id: `${molecule}:frame-${frame}`,
  molecule_id: molecule,
  formula,
  status: 'retained',
  artifact: `samples/${molecule}__frame-${frame}.json.gz`,
  raw_json_bytes: 800,
  raw_json_sha256: hash,
  gzip_bytes: 240,
  gzip_sha256: hash,
  ...overrides,
});
const unsupported = (molecule, frame, overrides = {}) => ({
  sample_id: `${molecule}:frame-${frame}`,
  molecule_id: molecule,
  status: 'unsupported',
  reason_code: 'missing_required_arrays',
  reason: 'missing_required_arrays:S',
  ...overrides,
});
const manifest = samples => ({
  record: 'https://zenodo.org/records/23068308',
  doi: '10.5281/zenodo.23068308',
  license: 'CC BY 4.0',
  samples,
});

test('deployed UI checker binds the loaded source molecule through its field state', () => {
  const checker = readFileSync(path.join(root, 'scripts/check-cafes-spatial-catalogue.mjs'), 'utf8');
  assert.match(checker, /state\?\.orbital\?\.sourceRecordId === id && state\?\.orbital\?\.datasetId === datasetId && state\?\.orbital\?\.fieldId === fieldId/u);
  assert.doesNotMatch(checker, /state\?\.recordId === id/u);
  assert.match(checker, /assert\.equal\(state\.orbital\.sourceRecordId, row\.moleculeId\)/u);
  assert.match(checker, /getState\?\.\(\)\?\.orbital\?\.sourceRecordId === 'qm9_000184'/u);
  assert.match(checker, /assert\.equal\(cancelState\.orbital\.sourceRecordId, 'qm9_000184'\)/u);
  assert.doesNotMatch(checker, /assert\.equal\(state\.recordId, row\.moleculeId\)|assert\.equal\(cancelState\.recordId, 'qm9_000184'\)/u);
});

test('rich field image assertions retain the actual source field state first', () => {
  const checker = readFileSync(path.join(root, 'scripts/check-cafes-spatial-catalogue.mjs'), 'utf8');
  assert.match(checker, /const occupied = mos\.filter\(field => field\.sourceOccupation > 0\)\.at\(-1\)/u);
  assert.match(checker, /evidence\.richFieldCases\.push\(item\); persist\(\);\s*if \(screenshot\)/u);
  assert.match(checker, /stageName = `rich-field-\$\{id\}-\$\{field\.id\}`/u);
  assert.match(checker, /core: mos\[0\].*latest: mos\.at\(-1\)/u);
  assert.match(checker, /cafes-broad-qm9_000001-mo-core-default\.png/u);
  assert.match(checker, /const lowerThreshold = Number\(await page\.locator\('#orbital-isovalue'\)\.getAttribute\('min'\)\)/u);
  assert.match(checker, /setIsovalueByKeyboard\(page, lowerThreshold\)/u);
  assert.match(checker, /Math\.abs\(loweredState\.orbital\.isovalue - lowerThreshold\) < 1e-9/u);
  assert.match(checker, /cafes-broad-qm9_000001-mo-last\.png/u);
  assert.match(checker, /\['qm9_000184', 'occupied', 'phase', 'cafes-broad-qm9_000184-mo\.png', true\]/u);
  assert.match(checker, /\['qm9_000214', 'latest', 'phase', 'cafes-broad-qm9_000214-mo\.png', true\]/u);
  assert.match(checker, /\['qm9_000214', 'density', 'density', null, true\]/u);
  assert.match(checker, /\['qm9_000230', 'occupied', 'phase', null, true\]/u);
  assert.match(checker, /cf4-core-default-and-lowered-contours-retained/u);
  assert.match(checker, /assert\.deepEqual\(completedRichIds, expectedRichIds, 'all twelve planned rich-check molecules must complete/u);
  assert.match(checker, /cafes-broad-qm9_000184-mo-core-lower-contour\.png/u);
  assert.match(checker, /await exportCurrent\(page, row, dataset, field\)/u);
  assert.match(checker, /const canvasScreenshot = screenshot \|\| \(richCanvasCaptured\.has\(id\) \? null : `cafes-broad-\$\{id\}-source-field\.png`\)/u);
  assert.match(checker, /evidenceImages: 25/u);
  assert.match(checker, /for \(const id of \['qm9_000001', 'qm9_000184', 'qm9_000230'\]\)/u);
  assert.match(checker, /const stem = `cafes-broad-\$\{id\}-mobile`/u);
  assert.match(checker, /const canvas = captureImage\(/u);
  assert.match(checker, /assert\.ok\(canvas\.sceneInk\.sceneInkPixels > 80/u);
  assert.match(checker, /assert\.deepEqual\(mobileCases\.map\(item => item\.moleculeId\), \['qm9_000001', 'qm9_000184', 'qm9_000230'\]\)/u);
  assert.match(checker, /assert\.deepEqual\(capturedImageNames, expectedImageNames/u);
  assert.match(checker, /requiredExportMolecules: \['qm9_000001', 'qm9_000184', 'qm9_000214', 'qm9_000230'\]/u);
  assert.doesNotMatch(checker, /assert\.ok\(state\.orbital\.min < 0 && state\.orbital\.max > 0/u);
});

test('verification-only mode binds checker commit separately from published product commit', () => {
  const checker = readFileSync(path.join(root, 'scripts/check-cafes-spatial-catalogue.mjs'), 'utf8');
  assert.match(checker, /expectedCheckerCommit: String\(process\.env\.EXPECTED_CHECKER_COMMIT \|\| ''\)/u);
  assert.match(checker, /const expectedWorkflowCommit = CONFIG\.expectedCheckerCommit \|\| CONFIG\.expectedCommit/u);
  assert.match(checker, /EXPECTED_CHECKER_COMMIT must pin the verification-only checker commit/u);
});

test('verification-only workflow separates the pinned product and checker commits without publishing', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-cafes-spatial-verify.yml'), 'utf8');
  const releaseWorkflow = readFileSync(path.join(root, '.github/workflows/dataviewer-pages.yml'), 'utf8');
  const checker = readFileSync(path.join(root, 'scripts/check-cafes-spatial-catalogue.mjs'));
  const checkerSha = createHash('sha256').update(checker).digest('hex');
  assert.match(workflow, /on:\s*\n\s+workflow_dispatch:/u);
  assert.match(workflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ inputs\.product_commit \}\}/u);
  assert.match(workflow, /EXPECTED_CHECKER_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /CAFES_EXPECTED_LIBRARY_SHA256: \$\{\{ inputs\.library_sha256 \}\}/u);
  assert.match(workflow, /PAGES_URL: https:\/\/wowo515151\.github\.io\/crystal-developer\//u);
  assert.match(workflow, /sha256sum --check --status/u);
  assert.match(workflow, new RegExp(`${checkerSha}\\s+scripts/check-cafes-spatial-catalogue\\.mjs`, 'iu'));
  assert.match(releaseWorkflow, new RegExp(`${checkerSha}\\s+scripts/check-cafes-spatial-catalogue\\.mjs`, 'iu'));
  assert.doesNotMatch(workflow, /actions\/deploy-pages|build-dataviewer-site|stage-verified-electronic-baseline|extract-cafes-molecular-samples/u);
  assert.match(workflow, /cafes-spatial-published-verification/u);
});

test('exact Hill formula returns retained structures and preserves isomer identity', () => {
  const catalogue = manifest([
    record('qm9_000001', '000001', 'C2H6O'),
    record('qm9_000002', '000002', 'C2H6O'),
    record('qm9_000003', '000003', 'C2H4O'),
    unsupported('qm9_000004', '000004'),
  ]);
  const result = searchCafesSpatialCatalogue(catalogue, 'C2H6O');
  assert.equal(result.status, 'matches');
  assert.equal(result.totalMatches, 2);
  assert.deepEqual(result.results.map(item => item.moleculeId), ['qm9_000001', 'qm9_000002']);
  assert.ok(result.results.every(item => item.formula === 'C2H6O'));
  assert.match(result.results[0].label, /^Source structure qm9_000001/u);
  assert.doesNotMatch(result.results[0].label, /ethanol|dimethyl ether/iu);
  assert.equal(result.provenance.doi, '10.5281/zenodo.23068308');
});

test('exact molecule ID returns only its source record even when another isomer has the same formula', () => {
  const result = searchCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'C2H6O'), record('qm9_000002', '000002', 'C2H6O'),
  ]), 'id:qm9_000002');
  assert.equal(result.totalMatches, 1);
  assert.deepEqual(result.results.map(item => item.moleculeId), ['qm9_000002']);
  assert.equal(result.results[0].sampleId, 'qm9_000002:frame-000002');
  assert.equal(result.results[0].provenance.sourceSampleId, result.results[0].sampleId);
});

test('exact Hill formulas accept multi-digit atom counts and reject explicit count one', () => {
  const catalogue = manifest([record('qm9_000001', '000001', 'C10H2')]);
  assert.equal(searchCafesSpatialCatalogue(catalogue, 'C10H2').totalMatches, 1);
  assert.throws(() => validateCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'C1H2'),
  ])), /invalid Hill formula/u);
});

test('query formula normalization maps NH3 to stored Hill formula H3N by exact atom counts', () => {
  const result = searchCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'H3N'), record('qm9_000002', '000002', 'H2N'),
  ]), 'NH3');
  assert.equal(result.query.input, 'NH3');
  assert.equal(result.query.value, 'H3N');
  assert.equal(result.totalMatches, 1);
  assert.equal(result.results[0].formula, 'H3N');
  assert.equal(result.results[0].moleculeId, 'qm9_000001');
});

test('query normalization never reduces empirical atom-count formulas', () => {
  const catalogue = manifest([
    record('qm9_000001', '000001', 'C2H6O'), record('qm9_000002', '000002', 'C4H12O'),
  ]);
  assert.deepEqual(searchCafesSpatialCatalogue(catalogue, 'C2H6O').results.map(item => item.moleculeId), ['qm9_000001']);
  assert.deepEqual(searchCafesSpatialCatalogue(catalogue, 'C4H12O').results.map(item => item.moleculeId), ['qm9_000002']);
});

test('unsupported exact IDs remain visible as unsupported with their original reason', () => {
  const result = searchCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'CH4'), unsupported('qm9_000002', '000002'),
  ]), 'qm9_000002');
  assert.equal(result.status, 'unsupported-only');
  assert.equal(result.empty, true);
  assert.equal(result.totalMatches, 0);
  assert.equal(result.totalUnsupportedMatches, 1);
  assert.deepEqual(result.matchingUnsupportedSampleIds, ['qm9_000002:frame-000002']);
  assert.deepEqual(result.unsupportedMatches, [{ moleculeId: 'qm9_000002', sampleId: 'qm9_000002:frame-000002',
    reasonCode: 'missing_required_arrays', reason: 'missing_required_arrays:S' }]);
  assert.match(result.message, /1 matching sample is marked unsupported/u);
});

test('empty exact formula and ID results report retained and unsupported catalogue counts', () => {
  const catalogue = manifest([record('qm9_000001', '000001', 'CH4'), unsupported('qm9_000002', '000002')]);
  const formulaResult = searchCafesSpatialCatalogue(catalogue, 'C2H6O');
  assert.equal(formulaResult.status, 'empty');
  assert.deepEqual(formulaResult.catalogueCounts, { total: 2, retained: 1, unsupported: 1 });
  assert.match(formulaResult.message, /1 retained, 1 unsupported/u);
  const idResult = searchCafesSpatialCatalogue(catalogue, 'qm9_000099');
  assert.equal(idResult.status, 'empty');
  assert.equal(idResult.totalMatches, 0);
});

test('display results are capped at 20 while total matches and truncation remain accurate', () => {
  const entries = Array.from({ length: 23 }, (_, index) => {
    const molecule = `qm9_${String(index + 1).padStart(6, '0')}`;
    return record(molecule, String(index).padStart(6, '0'), 'CH4');
  });
  const result = searchCafesSpatialCatalogue(manifest(entries), 'CH4', { limit: 99 });
  assert.equal(result.totalMatches, 23);
  assert.equal(result.displayLimit, 20);
  assert.equal(result.displayedCount, 20);
  assert.equal(result.results.length, 20);
  assert.equal(result.truncated, true);
});

test('retained entry must bind molecule ID, sample frame, and exact safe relative artifact path', () => {
  assert.throws(() => validateCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'CH4', { molecule_id: 'qm9_000002' }),
  ])), /molecule_id does not match/u);
  assert.throws(() => validateCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'CH4', { sample_id: 'qm9_000001:frame-000002' }),
  ])), /artifact is not its safe source-bound/u);
  assert.throws(() => validateCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'CH4', { artifact: '../samples/qm9_000001__frame-000001.json.gz' }),
  ])), /artifact is not its safe source-bound/u);
});

test('invalid/non-Hill formula metadata and inexact queries are rejected without fuzzy fallback', () => {
  assert.throws(() => validateCafesSpatialCatalogue(manifest([
    record('qm9_000001', '000001', 'H4C'),
  ])), /invalid Hill formula/u);
  const catalogue = manifest([record('qm9_000001', '000001', 'C2H6O')]);
  assert.throws(() => searchCafesSpatialCatalogue(catalogue, 'c2h6o'), /exact molecular formula/u);
  assert.throws(() => searchCafesSpatialCatalogue(catalogue, 'ethanol'), /exact molecular formula/u);
  assert.equal(searchCafesSpatialCatalogue(catalogue, 'C2H4O').totalMatches, 0);
});

test('manifest source provenance must remain bound to the CAFES-QM9 record', () => {
  assert.throws(() => validateCafesSpatialCatalogue({ ...manifest([]), doi: '10.5281/zenodo/other' }), /source record URL, DOI, and license/u);
  assert.throws(() => validateCafesSpatialCatalogue({ ...manifest([]), license: 'CC0-1.0' }), /source record URL, DOI, and license/u);
});
