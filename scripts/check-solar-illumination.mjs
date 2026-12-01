import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['solar-pipeline/convert-lasp-active.py', 'solar-pipeline/lasp-active-policy.json', 'tests/solar/test_lasp_active.py', 'packages/solar/src/illumination.ts', 'tests/solar/illumination.test.ts', 'docs/solar-active-reference.md', 'scripts/check-solar-illumination.mjs', '.github/workflows/solar-active-reference.yml'];
const dependencies = ['packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/spectra/src/constants.ts', 'packages/spectra/src/series.ts', 'solar-pipeline/lasp-am0-reviewed-source.json'];
const sha = text => createHash('sha256').update(text).digest('hex');
const report = { schema: 1, task: 'Native-solar-source-reference-foundation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limits: { sourceSamples: 4096, activeSamples: 2366, bundleBytes: 524288, nativeApprovals: 16 }, limitations: ['Synthetic native guards and source-reference capability only; no SLME, physical accuracy, model admission, browser equivalence or public activation.', 'The actual numeric proposal is hosted data only and remains unadopted; this test owner provisionally supplies its exact digests for boundary verification, not production admission.', 'Linear centre-supported full power is distinct from bin-edge rectangle power; no endpoint extension, thinning, renormalization or independent uncertainty aggregation.', 'Only fixed names/codes/positions/counts/hashes enter this report; no spectra, bundle text, source, compiled code or exception bodies.'] };
let activeCheck = 'hosted policy';
function save() { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 262144); mkdirSync('solar-illumination-evidence', { recursive: true }); writeFileSync('solar-illumination-evidence/report.json', text); }
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save(); activeCheck = 'strict native illumination and fixtures';
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(files.filter(f => f.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts'] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(item => { const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/'), file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined, position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined; return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) }; });
  save(); assert.equal(diagnostics.length, 0);
  const { runIlluminationChecks } = await import('../tests/solar/illumination.test.ts');
  const observe = async (name, work) => { assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name)); activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save(); };
  await runIlluminationChecks(observe, async text => sha(text));
  assert.equal(report.checks.length, 16);
  await observe('Actual hosted numeric envelope exact bytes and native capability agree', async () => {
    const filename = 'solar-active-reference-evidence/bundle.json'; assert.ok(statSync(filename).size <= 528384);
    const envelopeRaw = readFileSync(filename, 'utf8'), envelope = JSON.parse(envelopeRaw);
    for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) assert.equal(envelope[key], report[key]);
    assert.equal(envelope.state, 'unadopted-data-only-proposal'); assert.equal(envelope.schema, 1);
    assert.equal(typeof envelope.bundleText, 'string'); assert.ok(Buffer.byteLength(envelope.bundleText) <= 524288);
    assert.equal(Buffer.byteLength(envelope.bundleText), envelope.bundleBytes); assert.equal(sha(envelope.bundleText), envelope.bundleSHA256);
    const conversion = JSON.parse(readFileSync('solar-active-reference-evidence/report.json', 'utf8'));
    assert.equal(conversion.envelopeSHA256, sha(envelopeRaw)); assert.equal(conversion.bundleSHA256, envelope.bundleSHA256); assert.equal(conversion.independentPowerAgreement, true);
    const source = JSON.parse(readFileSync('solar-pipeline/lasp-am0-reviewed-source.json', 'utf8'));
    assert.equal(envelope.sourceSHA256, source.sha256); assert.equal(envelope.policySHA256, sha(readFileSync('solar-pipeline/lasp-active-policy.json')));
    const { NativeSolarAuthority } = await import('../packages/solar/src/illumination.ts');
    const authority = new NativeSolarAuthority([{ bundleSHA256: envelope.bundleSHA256, sourceSHA256: envelope.sourceSHA256, rightsSHA256: envelope.rightsSHA256, policySHA256: envelope.policySHA256, scope: 'source-reference' }], async text => sha(text));
    const token = await authority.admit(envelope.bundleText), value = authority.reference(token);
    assert.equal(value.activeSpectrum.samples.length, 2366); assert.equal(value.fullReferencePowerDecimal, conversion.fullPowerDecimal); assert.equal(value.fullReferenceSupportNm[1], 199999.5);
    report.actualProposal = { envelopeSHA256: sha(envelopeRaw), bundleSHA256: envelope.bundleSHA256, sourceSHA256: source.sha256, rightsSHA256: envelope.rightsSHA256, policySHA256: envelope.policySHA256, activeSamples: value.activeSpectrum.samples.length, fullPowerBytes: value.fullReferencePowerDecimal.length, scope: value.scope, scientificAdmission: value.scientificAdmission };
  });
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 17); report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { check: activeCheck, ...browserErrorMetadata(error), ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) }; process.exitCode = 1; }
report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))]));
save();
