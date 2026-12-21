import { runArtifactChecks } from '../tests/artifacts/cases.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { ArtifactStore, MemoryArtifactBackend, canonicalJson } from '../packages/artifacts/src/store.ts';
import { RunHandleRegistry } from '../packages/runner/src/bridge.ts';
import { artifactSource, artifactProvenance } from '../tests/artifacts/fixtures.ts';
const report = { schema: 1, task: 'CD-017', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceRef: process.env.GITHUB_REF, sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], limitations: ['Core fixtures use explicit unsaved memory storage. Real IndexedDB reload proof is a separate browser probe.', 'No scientific capability or portable export acceptance.'] };
const save = () => { mkdirSync('artifact-evidence', { recursive: true }); writeFileSync('artifact-evidence/report.json', JSON.stringify(report, null, 2) + '\n'); };
const check = async (name, action) => { await action(); report.checks.push({ name, state: 'passed' }); save(); };
const throwsCode = (action, code) => assert.throws(action, error => error.code === code);
const rejectsCode = async (action, code) => assert.rejects(action, error => error.code === code);
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(['packages/artifacts/src/index.ts', 'tests/artifacts/fixtures.ts', 'tests/artifacts/persistence-probe.ts'], { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'] });
  report.typeErrors = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })); save(); assert.deepEqual(report.typeErrors, []);
  const validators = await import(pathToFileURL(path.resolve('packages/contracts/generated/validators.mjs')).href);
  const result = await runArtifactChecks(validators, check);
  report.artifact = result.summary; report.rebound = result.rebound; report.durability = result.durability;
  report.fixtureHash = createHash('sha256').update(canonicalJson(result.rows)).digest('hex'); report.state = 'passed'; save();
} catch (error) { report.state = 'failed'; report.error = { name: error.name, message: error.message, stack: String(error.stack).slice(0, 12000) }; save(); throw error; }
