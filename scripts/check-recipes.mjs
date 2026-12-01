import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { nativeRecipeChecks } from '../tests/recipes/native-cases.mjs';
import { reviewSolidStateRecipe } from '../recipe-pipeline/semantic-review.ts';
import { semanticRecipeChecks } from '../tests/recipes/semantic-cases.mjs';
const files = ['recipe-pipeline/pipeline.py', 'recipe-pipeline/adapter.py', 'recipe-pipeline/solid_state_v3.py', 'recipe-pipeline/reviewed-pins.json', 'recipe-pipeline/native-review.ts', 'recipe-pipeline/semantic-review.ts', 'tests/recipes/checks.py', 'tests/recipes/native-cases.mjs', 'tests/recipes/semantic-cases.mjs', 'scripts/check-recipes.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-039-fixture-checks', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  sourceHashes: Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])), checks: [], limitations: ['Synthetic data-only boundary and actual native scientific guard checks; no acquired dataset fields are guessed from these fixture field names.', 'Every source projection remains text_mined/unreviewed/unresolved and quarantined, including nominally balanced examples.', 'No payload/package/source/model acquisition, source prose publication or public SDK activation in this fixture checker.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 512 * 1024); mkdirSync('recipe-check-evidence', { recursive: true }); writeFileSync('recipe-check-evidence/report.json', text); };
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const evidence = JSON.parse(execFileSync('/usr/bin/python3', ['-I', '-B', 'tests/recipes/checks.py'], { timeout: 120000, maxBuffer: 512 * 1024, encoding: 'utf8' }));
  assert.equal(evidence.fixtureOnly, true); assert.equal(evidence.networkUsed, false); report.python = evidence.python; report.checks.push(...evidence.checks); save();
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['recipe-pipeline/native-review.ts', 'recipe-pipeline/semantic-review.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeErrors, []);
  const { default: Fraction } = await import('fraction.js'), validators = await import('../packages/contracts/generated/validators.mjs');
  const contracts = { validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance, elements: JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum };
  const arithmetic = () => new RationalArithmetic(Fraction), observe = check => { report.checks.push(check); save(); };
  nativeRecipeChecks(contracts, arithmetic, observe); semanticRecipeChecks(evidence.semanticFixture, contracts, arithmetic, observe);
  if (process.argv.includes('--normalized-report')) {
    const actual = JSON.parse(readFileSync('recipe-evidence/report.json', 'utf8')), pins = JSON.parse(readFileSync('recipe-pipeline/reviewed-pins.json', 'utf8'));
    for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) assert.equal(actual[key], report[key]);
    assert.equal(actual.command, 'normalize'); assert.equal(actual.state, 'normalized-source-metadata-only'); assert.equal(actual.acquisition.sha256, pins.source.sha256); assert.match(pins.source.sha256, /^[a-f0-9]{64}$/);
    const normalizedPath = 'recipe-evidence/normalized-source-metadata.jsonl', digest = createHash('sha256');
    for await (const chunk of createReadStream(normalizedPath)) digest.update(chunk);
    assert.equal(digest.digest('hex'), actual.normalization.normalizedSHA256);
    const counts = { rawSourceRecords: actual.normalization.rawRecords, acceptedSourceMetadata: actual.normalization.acceptedSearchMetadata, rejectedProjection: actual.normalization.rejectedProjection, nativeReviewed: 0, nativeRejected: 0, nominalElementConserved: 0, notConserved: 0, indeterminate: 0, unsupported: 0, processSchemaValidated: 0, processRejectedOrUnsupported: 0, nativeQuarantinedMetadata: 0, quarantinedPlannerRecords: actual.normalization.rawRecords, executablePlannerInputs: 0 }, reasons = {}, seen = new Set();
    const lines = createInterface({ input: createReadStream(normalizedPath, { encoding: 'utf8' }), crlfDelay: Infinity });
    for await (const line of lines) {
      assert.ok(Buffer.byteLength(line) <= 1024 * 1024); assert.ok(counts.nativeReviewed + counts.nativeRejected < 100000);
      try {
        const result = reviewSolidStateRecipe(JSON.parse(line), contracts, arithmetic, { sha256: pins.source.sha256 }); assert.equal(result.planning, 'quarantined'); assert.equal(seen.has(result.id), false); seen.add(result.id); counts.nativeReviewed++;
        counts[{ 'nominal-conserved': 'nominalElementConserved', 'not-conserved': 'notConserved', indeterminate: 'indeterminate', unsupported: 'unsupported' }[result.elementBalance]]++;
        counts[result.process.schema === 'validated' ? 'processSchemaValidated' : 'processRejectedOrUnsupported']++; counts.nativeQuarantinedMetadata++;
        for (const code of result.reasons) reasons[code] = (reasons[code] ?? 0) + 1;
      } catch (error) { if (!['VALIDATION_FAILED', 'UNSUPPORTED_CAPABILITY', 'RESOURCE_LIMIT', 'SERIALIZATION_INVALID'].includes(error.code)) throw error; counts.nativeRejected++; counts.nativeQuarantinedMetadata++; reasons['NATIVE_REJECTED:' + error.code] = (reasons['NATIVE_REJECTED:' + error.code] ?? 0) + 1; }
    }
    assert.equal(counts.rawSourceRecords, counts.acceptedSourceMetadata + counts.rejectedProjection); assert.equal(counts.acceptedSourceMetadata, counts.nativeReviewed + counts.nativeRejected); assert.equal(counts.nativeQuarantinedMetadata, counts.acceptedSourceMetadata); assert.equal(counts.quarantinedPlannerRecords, counts.rawSourceRecords); assert.ok(counts.nominalElementConserved > 0); assert.ok(counts.processSchemaValidated > 0);
    report.actualSource = { sha256: pins.source.sha256, normalizedSHA256: actual.normalization.normalizedSHA256, counts, reasonCounts: reasons, rights: pins.source.license, mappingReview: pins.mapping.mappingReview };
  }
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { message: String(error.message).slice(0, 4096) }; console.error(error); process.exitCode = 1; }
save();
