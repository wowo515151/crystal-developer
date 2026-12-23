import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectPublicElectronicBaseline } from './public-electronic-rights-projection.mjs';

const ORIGINAL_MANIFEST_SHA256 = '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd';
const ORIGINAL_COMMIT = '728871f0e10bc60d63377e19cc2cc7e5a216afb9';
const ORIGINAL_RUN_ID = '47320501110';
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_FIELD_BYTES = 2_000_000;
const MAX_TOTAL_BYTES = 40_000_000;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const fixtureRoot = path.resolve('electronic-pipeline/fixtures/baseline-728871');
const outputRoot = path.resolve('dataviewer/orbitals');
const evidencePath = path.resolve('electronic-evidence/report.json');

function regularFile(file, maxBytes) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.size > 0 && stat.size <= maxBytes,
    `Expected a bounded ordinary file at ${path.basename(file)}.`);
  return readFileSync(file);
}
function safeRelative(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value.length > 0 && !value.startsWith('/') && !value.includes('\\'));
  assert.ok(value.split('/').every(part => part && part !== '.' && part !== '..'));
  return value;
}
function baselineNotices(manifest) {
  const archived = manifest.datasets.filter(item => item.providerId === 'archived-orbital-fields');
  const aluminum = manifest.datasets.find(item => item.providerId === 'materials-cloud-electron-density');
  const nio = manifest.datasets.find(item => item.providerId === 'materials-cloud-nio-spin-projectors');
  assert.ok(archived.length === 7 && aluminum && nio);
  return [
    'CrystalDeveloper DataViewer electronic field data notices', '',
    'Reused verified published baseline',
    `The ${ORIGINAL_COMMIT} library manifest and its ${manifest.datasets.reduce((sum, item) => sum + item.fields.length, 0)} field assets were verified against the published baseline from workflow run ${ORIGINAL_RUN_ID}. The 32 field files are reused byte-for-byte; this build does not issue provider requests for them.`,
    'The seven archived molecular/crystal reference datasets retain the source records, methods, geometry, and field bytes bound in library.json. Their fields are historical outputs; this release runs no solver.',
    `Archived dataset IDs: ${archived.map(item => item.id).join(', ')}.`,
    'Repository license: MIT; retain source geometry attribution and terms recorded with each dataset.', '',
    'Materials Cloud Archive data',
    `Aluminum source record: ${aluminum.source.url}; DOI: ${aluminum.source.doi}; license: ${aluminum.source.license}.`,
    `Aluminum creators: ${aluminum.source.creators.join('; ')}.`,
    'The documented neutral aluminum charge-density CUBE is retained as an electron-density field. The source CUBE and README do not establish whether it is valence-only or all-electron.',
    `NiO source record: ${nio.source.url}; DOI: ${nio.source.doi}; license: ${nio.source.license}.`,
    `NiO creators: ${nio.source.creators.join('; ')}.`,
    'One spin-down Wannier/projector CUBE is retained with the sampled geometry and source values. Scalar units were not supplied; probability-density, HOMO, energy, and occupation interpretations are disabled.',
    'The unresolved Al2O3 source candidate remains excluded because the source and reference CUBEs contain atomic number 0 at the same atom index; no element is inferred.',
    'ioChem-BD is not included in this release. A prior one-case stored-MO prototype remains historical evidence; no ioChem density was acquired and this build makes no ioChem request.',
    'No solver is installed, built, or run in this baseline reuse step. No endorsement by the data authors is implied.', '',
  ].join('\n');
}

export function stageVerifiedElectronicBaseline({ sourceRoot = fixtureRoot, destinationRoot = outputRoot,
  outputEvidencePath = evidencePath, identity = {}, publicRights = false } = {}) {
  const source = path.resolve(sourceRoot), destination = path.resolve(destinationRoot);
  const repository = identity.sourceRepository || process.env.GITHUB_REPOSITORY;
  const ref = identity.sourceRef || process.env.GITHUB_REF;
  const commit = identity.sourceCommit || process.env.GITHUB_SHA;
  const runId = String(identity.workflowRunId || process.env.GITHUB_RUN_ID || '');
  const runAttempt = String(identity.workflowRunAttempt || process.env.GITHUB_RUN_ATTEMPT || '');
  assert.equal(repository, 'wowo515151/crystal-developer');
  assert.equal(ref, 'refs/heads/main');
  assert.match(commit || '', /^[a-f0-9]{40}$/iu);
  assert.ok(/^\d+$/u.test(runId) && /^\d+$/u.test(runAttempt));

  const originalBytes = regularFile(path.join(source, 'library.json'), MAX_MANIFEST_BYTES);
  assert.equal(sha256(originalBytes), ORIGINAL_MANIFEST_SHA256, 'cached baseline manifest differs from the exact reviewed live manifest');
  const manifest = JSON.parse(originalBytes.toString('utf8'));
  assert.equal(manifest.sourceCommit, ORIGINAL_COMMIT);
  assert.equal(String(manifest.workflowRunId), ORIGINAL_RUN_ID);
  assert.equal(manifest.datasets.length, 9);
  const fieldCount = manifest.datasets.reduce((sum, dataset) => sum + dataset.fields.length, 0);
  assert.equal(fieldCount, 32);
  let withheld = [];
  if (publicRights) {
    const projection = projectPublicElectronicBaseline(manifest);
    manifest.datasets = projection.datasets;
    withheld = projection.withheld;
    manifest.publicAvailability = { profile: 'al-only-v1', withheld };
  }
  const expectedPaths = new Set();
  const verifiedAssets = [];
  let totalBytes = 0;
  for (const dataset of manifest.datasets) {
    for (const field of dataset.fields) {
      const relative = safeRelative(field.file);
      assert.ok(!expectedPaths.has(relative), `Duplicate baseline field path ${relative}.`);
      expectedPaths.add(relative);
      assert.ok(Number.isSafeInteger(field.bytes) && field.bytes > 0 && field.bytes <= MAX_FIELD_BYTES);
      assert.match(field.sha256 || '', /^[a-f0-9]{64}$/iu);
      const bytes = regularFile(path.join(source, relative), MAX_FIELD_BYTES);
      assert.equal(bytes.length, field.bytes, `${dataset.id}/${field.id} cached field byte count differs from its manifest`);
      assert.equal(sha256(bytes), field.sha256, `${dataset.id}/${field.id} cached field digest differs from its manifest`);
      totalBytes += bytes.length;
      assert.ok(totalBytes <= MAX_TOTAL_BYTES, 'reused baseline payload exceeds the aggregate cap');
      const target = path.join(destination, relative);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, bytes, { flag: 'wx' });
      verifiedAssets.push({ datasetId: dataset.id, fieldId: field.id, path: relative, bytes: bytes.length, sha256: field.sha256 });
    }
  }
  assert.equal(verifiedAssets.length, publicRights ? 1 : 32);

  // Only run binding fields change. Per-dataset source, license, geometry,
  // field definitions, and original field hashes stay byte-for-byte identical.
  manifest.binding = { repository, ref, sha: commit, runId, runAttempt: Number(runAttempt) };
  manifest.sourceRepository = repository;
  manifest.sourceRef = ref;
  manifest.sourceCommit = commit;
  manifest.workflowRunId = runId;
  manifest.workflowRunAttempt = runAttempt;
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  assert.ok(manifestBytes.length <= MAX_MANIFEST_BYTES);
  writeFileSync(path.join(destination, 'library.json'), manifestBytes, { flag: 'wx' });
  const noticeText = publicRights ? [
    'CrystalDeveloper DataViewer electronic field data notices', '',
    `Aluminum source: ${manifest.datasets[0].source.url}; DOI: ${manifest.datasets[0].source.doi}; CC BY 4.0.`,
    `Creators: ${manifest.datasets[0].source.creators.join('; ')}.`,
    'The retained neutral aluminum charge-density field has an explicit QE convention assumption. The valence versus all-electron convention remains unresolved.',
    'Other baseline fields are unavailable in the public package pending source eligibility and republication review.',
    'No solver is run in this baseline reuse step. No endorsement by the data authors is implied.', '',
  ].join('\n') : baselineNotices(manifest);
  const notices = Buffer.from(noticeText, 'utf8');
  assert.equal(manifest.notices, 'NOTICES.txt');
  writeFileSync(path.join(destination, manifest.notices), notices, { flag: 'wx' });

  const report = { schema: 1, state: 'passed', status: 'completed', mode: 'reused-verified-published-baseline',
    noSolvers: true, providerRequests: 0, baseline: { originalSourceCommit: ORIGINAL_COMMIT, originalWorkflowRunId: ORIGINAL_RUN_ID,
      originalManifestSHA256: ORIGINAL_MANIFEST_SHA256, datasetCount: 9, fieldCount: 32 },
    binding: { repository, ref, sourceCommit: commit, workflowRunId: runId, workflowRunAttempt: runAttempt },
    sourceRepository: repository, sourceRef: ref, workflowRunId: runId, workflowRunAttempt: runAttempt,
    sourceCommit: commit, manifestSHA256: sha256(manifestBytes), acquisitionManifestSHA256: ORIGINAL_MANIFEST_SHA256,
    manifestBytes: manifestBytes.length, datasetCount: 9, fieldCount: 32, payloadFilesWritten: verifiedAssets.length,
    verifiedPayloadBytes: totalBytes, noticesSHA256: sha256(notices), excludedDatasets: manifest.excludedDatasets,
    deferredSources: [{ provider: 'ioChem-BD', status: 'not-included-in-release', providerRequests: 0,
      reason: 'The reviewed nine-dataset baseline is reused. The prior one-case stored-MO prototype remains historical evidence; no ioChem density was acquired.' }],
    baselineReuse: { state: 'verified', assets: verifiedAssets } };
  if (publicRights) {
    report.publicRights = { profile: 'al-only-v1', withheld };
    report.datasetCount = manifest.datasets.length;
    report.fieldCount = verifiedAssets.length;
  }
  mkdirSync(path.dirname(outputEvidencePath), { recursive: true });
  writeFileSync(outputEvidencePath, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(stageVerifiedElectronicBaseline()));
}
