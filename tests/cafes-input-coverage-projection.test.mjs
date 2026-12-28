import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CAFES_C2H6O_PARITY_SAMPLE_IDS, projectCafesInputCoverage } from '../scripts/report-cafes-input-coverage.mjs';

const hash = letter => letter.repeat(64);
const field = (role, index, occupation, letter) => role === 'density'
  ? { role, status: 'stored-input-matched', field: { index: null, quantity: 'electron-density' },
      groupIndices: [], matrixSHA256: hash(letter), selectedSHA256: hash(letter) }
  : { role, status: 'stored-input-matched', field: { index, occupation, energyHartree: -9.5 },
      groupIndices: [index, index + 1], matrixSHA256: hash(letter), selectedSHA256: hash(letter) };
const frame = (sampleId, n) => ({ sampleId, moleculeId: sampleId.slice(0, 10), formula: 'C2H6O',
  sourceRecordSHA256: hash(String(n)), geometryFrameSHA256: hash(String(n + 1)),
  atomOrderSHA256: hash(String(n + 2)), viewerSHA256: hash(String(n + 3)),
  basisSHA256: hash(String(n + 4)), aoOrderAndPhaseSHA256: hash(String(n + 5)),
  phaseConvention: 'as-stored-source-column',
  fields: [field('occupied', 1 + n, 2, String((n % 6) + 1)),
    field('empty', 5 + n, 0, String(((n + 1) % 6) + 1)), field('density', null, null, String(((n + 2) % 6) + 1))],
  cubeSHA256: hash('f'), sampledValues: Array(99).fill(1), sourcePath: 'sensitive/local/path',
  rights: { license: 'omitted from projection' } });
const input = () => {
  const rows = [frame(CAFES_C2H6O_PARITY_SAMPLE_IDS[0], 1), frame(CAFES_C2H6O_PARITY_SAMPLE_IDS[1], 2)];
  for (let n = 3; n <= 100; n++) rows.push({ sampleId: `unreported-${n}`, formula: 'other', fields: [
    { role: 'occupied', status: n === 3 ? 'withheld' : 'stored-input-matched' },
    { role: 'empty', status: n <= 4 ? 'withheld' : 'stored-input-matched' },
    { role: 'density', status: 'stored-input-matched' }
  ] });
  return { schema: 'cafes-input-coverage@1', frames: 100, rows };
};

test('projects the exact same-formula frame identities and only aggregate counts for the 100-frame cohort', () => {
  const result = projectCafesInputCoverage(input());
  assert.equal(result.schema, 'cafes-input-coverage-projection@1');
  assert.deepEqual(result.pairFrames.map(row => row.frame), [...CAFES_C2H6O_PARITY_SAMPLE_IDS]);
  assert.deepEqual(result.pairFrames.map(row => row.fields.map(item => item.role)),
    [['occupied', 'empty', 'density'], ['occupied', 'empty', 'density']]);
  assert.deepEqual(result.pairFrames[0].fields.slice(0, 2).map(item => [item.fieldInputStatus,item.sourceOrbitalIndex1Based,
    item.originalGroupIndices1Based, item.phaseConvention]), [
    ['stored-input-matched',2, [2, 3], 'as-stored-source-column'],
    ['stored-input-matched',6, [6, 7], 'as-stored-source-column']
  ]);
  assert.equal(result.pairFrames[0].fields[2].sourceOrbitalIndex1Based, null);
  assert.equal(result.pairFrames[0].fields[2].phaseConvention, 'not-applicable-spin-summed-source');
  assert.equal(result.pairFrames[0].inputAgreement.status, 'bound');
  assert.deepEqual(result.aggregate, { frameCount: 100, fields: [
    { role: 'occupied', requested: 100, matched: 99, withheld: 1 },
    { role: 'empty', requested: 100, matched: 98, withheld: 2 },
    { role: 'density', requested: 100, matched: 100, withheld: 0 }
  ] });
  assert.deepEqual(result.evaluatedFieldOutput, { status: 'not-included', browserNativeParity: 'not-run', scientificQualification: false });
  assert.equal(result.privacy.otherFrameIdentifiersIncluded, false);
  assert.deepEqual(Object.keys(result.pairFrames[0].inputAgreement).slice(1), [
    'sourceRecordSHA256', 'geometryFrameSHA256', 'atomOrderSHA256', 'viewerSHA256', 'basisSHA256', 'aoOrderAndPhaseSHA256'
  ]);
  const serialized = JSON.stringify(result);
  assert.equal(result.privacy.sampledValuesIncluded, false);
  assert.equal(result.privacy.sourcePathsIncluded, false);
  assert.equal(result.privacy.rightsAssertionsIncluded, false);
  for (const secret of ['unreported-', 'sensitive/local/path', 'cubeSHA256', 'formula', 'energyHartree'])
    assert.equal(serialized.includes(secret), false, secret);
});

test('rejects inventory drift, wrong pair frames, and a chosen RHF index outside its original tied group', () => {
  const wrongCount = input(); wrongCount.rows.pop();
  assert.throws(() => projectCafesInputCoverage(wrongCount), { code: 'PROJECTION_INVENTORY' });
  const wrongFrame = input(); wrongFrame.rows[1].sampleId = 'qm9_000015:frame-000255';
  assert.throws(() => projectCafesInputCoverage(wrongFrame), { code: 'PAIR_FRAME_IDENTITY' });
  const changedIndex = input(); changedIndex.rows[0].fields[0].field.index = 50;
  assert.throws(() => projectCafesInputCoverage(changedIndex), { code: 'PAIR_INPUT_BINDING' });
  const changedPhase = input(); changedPhase.rows[0].phaseConvention = 'inferred-sign';
  assert.throws(() => projectCafesInputCoverage(changedPhase), { code: 'PAIR_INPUT_BINDING' });
  const duplicateFrame = input(); duplicateFrame.rows[2].sampleId = CAFES_C2H6O_PARITY_SAMPLE_IDS[0];
  assert.throws(() => projectCafesInputCoverage(duplicateFrame), { code: 'PAIR_FRAME_IDENTITY' });
});

test('preserves a withheld pair field without leaking its reason text or values', () => {
  const source = input();
  source.rows[0].fields[2].status = 'withheld';
  source.rows[0].fields[2].reasons = ['private-path-and-provider-detail'];
  const result = projectCafesInputCoverage(source);
  assert.equal(result.pairFrames[0].fields[2].fieldInputStatus, 'withheld');
  assert.deepEqual(result.aggregate.fields[2], { role: 'density', requested: 100, matched: 99, withheld: 1 });
  assert.equal(JSON.stringify(result).includes('private-path-and-provider-detail'), false);
});

test('reviews the retained pair inventory and preserves the separate existing two-field hosted profile', () => {
  const root = new URL('../', import.meta.url);
  const read = path => readFileSync(new URL(path, root));
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const catalogueBytes = read('electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json');
  const stageBytes = read('electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json');
  const catalogue = JSON.parse(catalogueBytes), stage = JSON.parse(stageBytes);
  const pair = catalogue.samples.filter(row => ['qm9_000014', 'qm9_000015'].includes(row.molecule_id));
  assert.equal(catalogue.samples.length, 100);
  assert.equal(stage.payloads.length, 100);
  assert.deepEqual(pair.map(row => row.sample_id), [...CAFES_C2H6O_PARITY_SAMPLE_IDS]);
  assert.deepEqual(pair.map(row => row.formula), ['C2H6O', 'C2H6O']);
  assert.equal(digest(catalogueBytes), '26b7860c82a274ba178cccde5063534b14dde1dd4539217c4be0fad28dbedc6d');
  assert.equal(digest(stageBytes), '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e');
  const staged = pair.map(row => stage.payloads.find(asset => asset.sampleId === row.sample_id));
  assert.deepEqual(staged.map(row => row.geometryFrameSHA256), [
    '888245824984ace5ab5d4bcb7f6eea8f28584d9406181cf55f375dc2bf58d015',
    '40df34763648b0f0f40d99016bbb8f28fd13e731e56d43339bc2f3e4db8379b3'
  ]);

  const hosted = JSON.parse(read('evidence/cafes-browser-parity-hosted-20261223.json'));
  const verifier = read('scripts/verify-cafes-browser.mjs').toString('utf8');
  const pairContract = read('scripts/cafes-pair-parity-contract.mjs').toString('utf8');
  const fixture = read('tests/cafes-browser-fixture.mjs').toString('utf8');
  const workflow = read('.github/workflows/cafes-browser-parity.yml').toString('utf8');
  assert.deepEqual(hosted.results.map(row => [row.sample, row.field, row.index ?? null]), [
    ['qm9_000001:frame-000217', 'rhf-mo', 1], ['qm9_000002:frame-000226', 'ccsd-density', null]
  ]);
  assert.ok(verifier.includes("sampleId: 'qm9_000001:frame-000217', field: 'rhf-mo', index: 1, indices: [0, 1]"));
  assert.ok(verifier.includes("sampleId: 'qm9_000002:frame-000226', field: 'ccsd-density', indices: [0, 1]"));
  assert.ok(fixture.includes("['qm9_000001:frame-000217', 'rhf-mo', 1]"));
  assert.ok(fixture.includes("['qm9_000002:frame-000226', 'ccsd-density', null]"));
  for (const row of [
    "['qm9_000014:frame-000270', 'rhf-mo', 1]", "['qm9_000014:frame-000270', 'rhf-mo', 14]",
    "['qm9_000014:frame-000270', 'ccsd-density', null]", "['qm9_000015:frame-000254', 'rhf-mo', 1]",
    "['qm9_000015:frame-000254', 'rhf-mo', 14]", "['qm9_000015:frame-000254', 'ccsd-density', null]"
  ]) assert.ok(fixture.includes(row));
  assert.ok(workflow.includes('/payloads/qm9_000001__frame-000217.json.gz'));
  assert.ok(workflow.includes('/payloads/qm9_000002__frame-000226.json.gz'));
  for (const sampleId of CAFES_C2H6O_PARITY_SAMPLE_IDS) assert.ok(pairContract.includes(sampleId));
  for (const sampleId of CAFES_C2H6O_PARITY_SAMPLE_IDS)
    assert.ok(workflow.includes('/payloads/' + sampleId.replace(':', '__') + '.json.gz'));
  assert.ok(pairContract.includes('phaseInvariantAgreement'));
  assert.ok(pairContract.includes('densityNormalization'));
  assert.ok(pairContract.includes('gridError'));
  assert.ok(verifier.includes('cafes.catalogue.derived.parity.inspect'));
  assert.ok(verifier.includes('NATIVE_SDK_AGENT_GRID_PARITY'));
});
