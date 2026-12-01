import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { writeSiteDocumentation } from './site-documentation.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-049', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, profiles: {}, checks: [], limitations: [
    'Hosted documentation generation and exact example compilation/input validation only; public deployment and console execution are separate gates.',
    'No generated SDK declarations, example source, emissions, full inputs or documentation bodies are returned in this metadata report.',
  ] };
function save() { mkdirSync('documentation-evidence', { recursive: true }); const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024); writeFileSync('documentation-evidence/report.json', text); }
let phase = 'hosted-policy';
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { compileResearch } = await import('../packages/compiler/src/research-policy.ts');
  const { loadCompilerPolicyInputs } = await import('./check-compiler-policy.mjs');
  const { ts, libraries, sdkDeclarations } = await loadCompilerPolicyInputs();
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { normalizeCostScenario } = await import('../packages/economics/src/scenario.ts');
  const { FinancialArithmetic } = await import('../packages/economics/src/decimal.ts');
  const { default: Decimal } = await import('decimal.js');
  const { hostMethods } = await import('../apps/headless/src/automation-profile.mjs');
  const identity = { releaseId: 'hosted-docs:' + process.env.GITHUB_SHA, sourceCommit: process.env.GITHUB_SHA,
    sdkVersion: 'protocol1:sha256:' + sha(sdkDeclarations), runtimeVersion: 'hosted-documentation-fixture' };
  for (const profile of ['r0', 'r1']) {
    phase = profile + '-generate'; const directory = '.documentation-' + profile;
    const inventory = await writeSiteDocumentation({ directory, identity, profile });
    const read = name => JSON.parse(readFileSync(path.join(directory, name), 'utf8'));
    const manifest = read('agent-manifest.json'), api = read(manifest.documents.api), example = manifest.examples[0];
    for (const [kind, url] of Object.entries(manifest.documents)) {
      assert.ok(!url.startsWith('/') && !url.includes('..') && !url.includes('://'), 'base-relative document: ' + kind);
      assert.ok(inventory.files.some(file => file.path === url));
    }
    assert.equal(api.profile, profile); assert.equal(api.identity.sourceCommit, process.env.GITHUB_SHA);
    for (const method of api.methods) {
      assert.ok(inventory.files.some(file => file.path === 'docs/methods/' + method.name + '.txt'));
      for (const id of [method.requestSchema, method.responseSchema]) assert.ok(inventory.files.some(file => file.path === 'schemas/v1/' + id.slice('urn:crystal:v1:'.length) + '.schema.json'));
    }
    phase = profile + '-compile-exact-published-example';
    const source = readFileSync(path.join(directory, example.source), 'utf8');
    const compilation = compileResearch(ts, { snapshot: { documentId: 'document:published-example', revision: 1, source, hash: sha(source) }, sdkDeclarations, libraries });
    const diagnostics = compilation.diagnostics.map(item => ({ code: item.code, category: item.category, line: item.start?.line, column: item.start?.column }));
    assert.equal(compilation.accepted, true); assert.deepEqual(diagnostics, []); assert.ok(compilation.emitted);
    const inputs = read(example.inputs);
    assert.equal(manifest.headless.url, 'headless/index.html');
    assert.equal(manifest.headless.status, profile === 'r1' ? 'available' : 'unavailable');
    assert.equal(manifest.headless.requiresNativeR1, true);
    if (profile === 'r0') { assert.deepEqual(inputs, {}); assert.equal(manifest.automation.status, 'unavailable'); }
    else {
      assert.equal(source, readFileSync('tests/contracts/r1-reference.ts', 'utf8'));
      assert.deepEqual(Object.keys(inputs), ['costScenarios']);
      normalizeCostScenario(inputs.costScenarios.baseline, validators, new FinancialArithmetic(Decimal));
      assert.deepEqual([...manifest.automation.methods].sort(), [...hostMethods].sort());
      assert.equal(api.methods.filter(method => method.surface === 'sdk' && method.availability === 'implemented').length, 28);
      assert.ok(api.methods.filter(method => method.contractStatus === 'pending').every(method => method.availability === 'unavailable'));
    }
    report.profiles[profile] = { sourceHash: sha(source), emittedHash: sha(compilation.emitted.javascript), inputHash: sha(JSON.stringify(inputs)), diagnostics,
      methodCount: api.methods.length, enabledSDK: api.methods.filter(method => method.surface === 'sdk' && method.availability === 'implemented').length,
      enabledHost: api.methods.filter(method => method.surface === 'host' && method.availability === 'implemented').length, inventory: inventory.files };
    report.checks.push({ name: profile + '-complete-base-relative-reference-and-exact-example', state: 'passed' }); save();
  }
  report.sourceHashes = Object.fromEntries(['scripts/site-documentation.mjs', 'scripts/check-site-documentation.mjs', 'apps/headless/src/sdk-profiles.json',
    'apps/headless/src/automation-profile.mjs', 'apps/web/src/tutorial.ts', 'tests/contracts/r1-reference.ts'].map(file => [file, sha(readFileSync(file))]));
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
