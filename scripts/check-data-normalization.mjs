import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-038', kind: 'bounded-data-normalization-checks', state: 'running', startedAt: new Date().toISOString(),
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [],
  limitations: ['Synthetic fixtures and pinned independent geometry tooling; acquired-data normalization requires separate reviewed archive/field pins.',
    'No experimental phase match, measured-property transfer, trained-model quality or scientific feasibility claim.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); mkdirSync('data-normalization-evidence', { recursive: true }); writeFileSync('data-normalization-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  // Fixed repository-owned venv path, never a caller-supplied command or Python module path.
  const python = path.resolve('.python-data/bin/python');
  assert.equal(realpathSync(python), '/usr/bin/python3.12');
  const output = execFileSync(python, ['-I', '-B', 'data-pipeline/reference_checks.py'], { timeout: 120_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' });
  const evidence = JSON.parse(output); assert.equal(evidence.fixtureOnly, true); assert.equal(evidence.gemmiVersion, '0.7.5');
  report.python = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  report.checks = evidence.checks; report.referenceChecks = evidence.gemmiReferences; report.toolingInventory = evidence.toolingInventory;
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const roots = ['packages/core/src/structures.ts', 'packages/core/src/properties.ts'];
  const program = ts.createProgram(roots, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts'], types: [] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}),
    message: ts.flattenDiagnosticMessageText(item.messageText, '\n') }));
  assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { validateStructure } = await import('../packages/core/src/structures.ts');
  const { validatePropertyRecord, assessPropertyApplicability, convertQuantity } = await import('../packages/core/src/properties.ts');
  const { inspectJson } = await import('../packages/contracts/src/json.ts');
  const { runNativeValidationChecks } = await import('../tests/data-normalization/native-cases.mjs');
  report.checks.push(...await runNativeValidationChecks(evidence.normalizedFixture, validators,
    { validateStructure, validatePropertyRecord, assessPropertyApplicability, inspectJson }));
  const checkRecord = record => {
    assert.equal(validators.validateStructure(record.structure), true);
    const geometry = validateStructure(record.structure, validators);
    assert.ok(Math.abs(geometry.volumeAngstrom3 - record.volumeAngstrom3) < 1e-9);
    for (const observation of record.properties) {
      validatePropertyRecord(observation, validators);
      assert.equal(assessPropertyApplicability(observation, { subject: observation.subject, propertyId: observation.propertyId,
        unit: observation.unit, basis: observation.basis, conditions: observation.conditions }, validators).status, 'unknown');
    }
  };
  checkRecord(evidence.normalizedFixture); report.checks.push({ name: 'synthetic-adapter-output-generated-contract-and-native-geometry-property-validation', state: 'passed' });
  assert.equal(convertQuantity({ value: 1, unit: 'eV', basis: 'electron excitation' }, 'J').value, 1.602176634e-19);
  assert.equal(convertQuantity({ value: 1, unit: 'GPa' }, 'Pa').value, 1e9);
  report.checks.push({ name: 'exact-SI-definitions-preserve-energy-basis-and-GPa-scale', state: 'passed' });
  // Optional actual source normalization report must bind to this same source/run and reviewed data pin.
  if (process.argv.includes('--normalized-report')) {
    const actual = JSON.parse(readFileSync('data-normalization-evidence/acquisition.json', 'utf8'));
    const pins = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8'));
    for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) assert.equal(actual[key], report[key]);
    assert.equal(actual.state, 'passed'); assert.equal(actual.stage, 'normalize');
    assert.equal(actual.acquisition.sha256, pins.source.sha256); assert.match(pins.source.sha256, /^[0-9a-f]{64}$/);
    assert.equal(actual.normalization.nativeValidation.state, 'passed');
    assert.equal(actual.normalization.nativeValidation.records, actual.normalization.acceptedStructures);
    assert.equal(actual.normalization.nativeValidation.sha256, actual.normalization.curatedJSONLSHA256);
    for (const sample of actual.normalization.samples) checkRecord(sample);
    assert.ok(actual.normalization.acceptedStructures > 0, 'real-source normalization cannot pass with zero accepted records');
    report.sourceAcquisition = actual;
  }
  const files = ['scripts/check-data-normalization.mjs', ...['data-pipeline', 'tests/data-normalization'].flatMap(dir => readdirSync(dir).filter(name => /\.(?:py|mjs|json|lock)$/.test(name)).map(name => `${dir}/${name}`)), ...roots];
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.state = 'succeeded'; report.caseCount = report.checks.length + report.referenceChecks.length;
} catch (error) {
  report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 2048) }; process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
