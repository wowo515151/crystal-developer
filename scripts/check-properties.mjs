import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { runPropertyCases, densityFixture } from '../tests/properties/cases.ts';
import { validatePropertyRecord, physicalUnits, propertyDefinitions } from '../packages/core/src/properties.ts';

const report = { schema: 1, task: 'CD-026', kind: 'native-property-unit-evidence-core', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), cases: [], checks: [],
  limitations: ['Native internal property records only; public Property schemas and SDK services are not activated by this check.',
    'Physical values use finite IEEE754 numbers with explicit conversion tolerance; exact SI definitions do not imply exact binary representation.',
    'Only finite documented units and property definitions are supported. No inferred dimensions, amount basis, financial conversion, extrapolation, automatic phase/form transfer or implicit tensor reduction.',
    'Synthetic literal numerical fixtures are not measured-material evidence, a verified property-transfer model or a model-quality validation.',
    'IPTS-1948 coordinates and reported intervals retain their historical scale; no SI/ITS-90 correction model is implemented.',
    'Evidence contains fixed check names, codes, safe relative diagnostic positions, counts and hashes; no exception messages, stacks or diagnostic source text.'] };
let activeCheck = 'hosted-policy';
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); mkdirSync('properties-evidence', { recursive: true }); writeFileSync('properties-evidence/report.json', text); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  activeCheck = 'strict-native-property-typecheck';
  const { default: ts } = await import('typescript');
  const files = ['packages/core/src/properties.ts', 'tests/properties/cases.ts'];
  const program = ts.createProgram(files, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts'], types: [] });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 60).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
    const file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.equal(report.typeDiagnosticCount, 0);
  activeCheck = 'actual-generated-provenance-validator-load';
  const validators = await import('../packages/contracts/generated/validators.mjs');
  runPropertyCases(validators, row => { report.cases.push({ name: row.name, state: row.state }); save(); }, name => { activeCheck = name; });
  activeCheck = 'actual-generated-provenance-validator-rejects-invalid-taxonomy';
  const invalid = densityFixture(); invalid.provenance.review = 'invented';
  assert.equal(validators.validateProvenance(invalid.provenance), false);
  assert.throws(() => validatePropertyRecord(invalid, validators));
  report.cases.push({ name: 'actual-generated-provenance-validator-rejects-invalid-taxonomy', state: 'passed' });
  activeCheck = 'case-count-and-source-hashes';
  report.caseCount = report.cases.length; assert.equal(report.caseCount, 47);
  report.sourceHashes = Object.fromEntries([...files, 'packages/contracts/src/json.ts', 'packages/contracts/units.json', 'scripts/check-properties.mjs', 'docs/properties.md'].map(name => [name, sha(readFileSync(name))]));
  report.registry = { physicalUnits: Object.keys(physicalUnits), properties: Object.keys(propertyDefinitions), actualProvenanceValidator: true };
  report.checks = ['strict ES2022 semantic typecheck with skipLibCheck:false', 'bounded JSON inspection before semantic field access',
    'independent literal unit conversions including current SI eV factor and absolute/delta temperature distinction',
    'historical IPTS-1948 identity, scale-separated conversion/applicability and matching uncertainty intervals',
    'condition/evidence/subject/basis mismatches retain field-specific unknown or inapplicable reasons',
    'scalar, sampled-curve and typed tensor/field references remain distinct', 'unknown/reported/model uncertainty and source/derived-input provenance stay separate',
    'disagreement retained without averaging or preference; missing never becomes favorable zero'];
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.error = { check: activeCheck, ...browserErrorMetadata(error) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ state: report.state, cases: report.cases.length, typeDiagnostics: report.typeDiagnostics?.length }));
