import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata, staticInventory, withHostedBrowser } from './hosted-browser.mjs';
import { assertReleaseBinding } from './release-binding.mjs';

const sourceFiles = [
  'apps/web/src/main.tsx', 'apps/web/src/research-package-controls.tsx', 'apps/web/src/automation-console.tsx', 'apps/headless/src/workbench-session.ts',
  'apps/headless/src/workbench-automation.ts', 'apps/headless/src/automation.ts', 'apps/headless/src/automation-profile.mjs',
  'apps/headless/src/research-import-staging.ts', 'apps/headless/src/project-research-package.ts',
  'apps/headless/src/import-package-archive.ts', 'apps/web/src/import-archive-file.ts', 'apps/web/src/research-package-zip.ts',
  'tests/projects/import-package-archive.test.mjs', 'tests/projects/research-package-zip.test.mjs',
  'apps/headless/src/project-import-compat.ts', 'apps/headless/src/r1-runtime.worker.ts', 'apps/headless/src/r1-workbench.ts',
  'apps/headless/src/r1-bootstrap.ts', 'interface-fixture/vite.config.mjs', 'packages/projects/src/research-package.ts',
  'docs/research-package.md', 'docs/project-research-package.md',
  'packages/contracts/registry.json', 'packages/contracts/generated/manifest.json', 'packages/contracts/generated/dtos.d.ts',
  'packages/contracts/generated/validators.mjs', 'packages/contracts/generated/validators.d.mts',
  'packages/sdk/generated/crystal.d.ts', 'packages/contracts/schemas/v1/StageImportRequest.schema.json',
  'packages/contracts/schemas/v1/StageImportResult.schema.json', 'packages/contracts/schemas/v1/WriteImportChunkRequest.schema.json',
  'packages/contracts/schemas/v1/WriteImportChunkResult.schema.json', 'packages/contracts/schemas/v1/ImportResearchPackageRequest.schema.json',
  'packages/contracts/schemas/v1/ImportResearchPackageResult.schema.json', 'packages/data/published-packs.json', 'tests/runtime/build-assets.d.ts',
  'scripts/check-research-package-ui.mjs', '.github/workflows/research-package-ui.yml',
  'scripts/release-binding.mjs', 'scripts/build-release.mjs', 'scripts/check-headless.mjs', '.github/workflows/r0-release.yml'
];
const dependencyFiles = ['package.json', 'package-lock.json', 'scripts/generate-contracts.mjs', 'scripts/check-contracts.mjs', 'scripts/workflow-readiness.mjs', 'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'scripts/release-binding.mjs'];
const evidenceDirectory = 'research-package-ui-evidence', evidencePath = path.join(evidenceDirectory, 'report.json');
const sha = value => createHash('sha256').update(value).digest('hex');
const identity = () => ({ sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
  sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null });
const existingArtifactMode = process.argv.includes('--existing-artifact');
const report = { schema: 1, task: 'research-package-r1-ui', state: 'running',
  mode: existingArtifactMode ? 'existing-artifact' : 'fixture',
  targetMode: existingArtifactMode ? 'exact-production-r1-artifact' : 'r1-interface-fixture',
  ...identity(), checks: [], cleanupFailures: [],
  sourceHashes: {}, dependencyHashes: {}, limitations: [
    'Hosted R1 interface verification only; this is not scientific qualification, public activation, or replay admission.',
    ...(existingArtifactMode ? ['The exact already-built production R1 dist is served through secured loopback HTTPS without rebuilding; this is not public-origin deployment verification.'] : []),
    'The package, source, inputs, and failed imports remain in process memory or the host download buffer and are never uploaded.',
    'The import path creates a separate inert project; it does not execute package source or replace the active project.',
    'Original imported-package archive bytes are checked as inert user data; byte preservation does not establish rights, replay, or scientific qualification.',
    'Unavailable pack references, unretained artifact payloads, rights, runtime body, and scientific qualification remain explicitly unresolved.'
  ] };
let phase = 'guards', phaseStarted = Date.now();
const save = () => {
  mkdirSync(evidenceDirectory, { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024, 'REPORT_LIMIT');
  writeFileSync(evidencePath, text);
};
function stage(name) { report.phase = phase = name; phaseStarted = Date.now(); save(); }
function pass(name, observation = {}) { report.checks.push({ name, state: 'passed', observation, elapsedMs: Date.now() - phaseStarted }); save(); }
function requireThat(condition, code) {
  if (!condition) { const error = new Error(code); error.code = code; throw error; }
}
function hashes(files) { return Object.fromEntries(files.map(file => [file, sha(readFileSync(file))])); }

async function main(mode) {
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
    requireThat(process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main'
      && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? ''), 'HOSTED_GUARD_FAILED');
    requireThat(process.version === 'v24.22.3' && !!process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP), 'NODE_VERSION_REQUIRED');
    save();
    if (mode === 'preflight') { report.state = 'preflight-ready'; report.phase = 'complete'; save(); return; }
    requireThat(mode === 'run', 'MODE_INVALID');
    report.sourceHashes = hashes(sourceFiles); report.dependencyHashes = hashes(dependencyFiles); save();

    if (existingArtifactMode) {
      stage('exact-production-r1-bindings');
      const read = filename => JSON.parse(readFileSync(filename, 'utf8'));
      const buildReport = read('release-evidence/report.json');
      const releaseBytes = readFileSync('dist/release.json'), inventoryBytes = readFileSync('dist/asset-inventory.json');
      const expected = { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
        runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, releaseId: buildReport.releaseId,
        releaseSHA256: buildReport.releaseSHA256, inventorySHA256: buildReport.inventorySHA256,
        lockSHA256: sha(readFileSync('package-lock.json')), base: '/crystal-developer/', toolchain: buildReport.toolchain };
      const { release, inventory } = assertReleaseBinding({ releaseBytes, inventoryBytes }, expected);
      requireThat(buildReport.state === 'packaged-awaiting-existing-artifact-tests' && buildReport.profile === 'r1'
        && buildReport.sourceRepository === expected.repository && buildReport.sourceCommit === expected.commit
        && buildReport.sourceRef === expected.ref && buildReport.workflowRunId === expected.runId
        && buildReport.workflowRunAttempt === expected.attempt, 'RELEASE_BUILD_IDENTITY_MISMATCH');
      requireThat(sha(readFileSync('dist/release-inputs.json')) === release.inputs.sha256, 'RELEASE_INPUTS_HASH_MISMATCH');
      const inputs = read('dist/release-inputs.json');
      requireThat(inputs.build.builds === 1 && inputs.build.nativeProfile.r1Enabled === true
        && inputs.build.nativeProfile.allowLoopbackTestOrigin === false && release.capabilityScope?.nativeBuild?.r1Enabled === true,
      'PRODUCTION_R1_PROFILE_MISMATCH');
      const actual = staticInventory('dist')
        .filter(file => file.path !== 'asset-inventory.json').map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      const expectedAssets = inventory.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))
        .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      assert.deepEqual(actual, expectedAssets, 'production dist differs from release asset inventory');
      report.productionBinding = { repository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
        sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
        workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, releaseId: release.releaseId,
        releaseSHA256: expected.releaseSHA256, inventorySHA256: expected.inventorySHA256, lockSHA256: expected.lockSHA256,
        builds: inputs.build.builds, r1Enabled: true, allowLoopbackTestOrigin: false, productionAssetsMatchInventory: true };
      pass('Exact existing production R1 build and asset inventory are source bound');
    }

    stage('strict-dom-and-r1-worker');
    const { default: ts } = await import('typescript');
    const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true,
      allowSyntheticDefaultImports: true, jsx: ts.JsxEmit.ReactJSX, baseUrl: process.cwd(),
      paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*']
        .map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
    report.typeDiagnostics = [];
    for (const config of [
      { name: 'actual-r1-dom', files: ['apps/web/src/main.tsx'], types: ['vite/client', 'react', 'react-dom'],
        lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
      { name: 'actual-r1-worker', files: ['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], types: [],
        lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] },
    ]) {
      const program = ts.createProgram(config.files, { ...common, types: config.types, lib: config.lib });
      report.typeDiagnostics.push(...ts.getPreEmitDiagnostics(program).map(item => {
        const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
        const file = relative && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
        const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
        return { program: config.name, file, code: item.code, ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
      }));
    }
    save(); requireThat(report.typeDiagnostics.length === 0, 'STRICT_TYPECHECK_FAILED');

    if (!existingArtifactMode) process.env.CRYSTAL_INTERFACE_FIXTURE_PROFILE = 'r1';
    await withHostedBrowser({ configFile: existingArtifactMode ? undefined : 'interface-fixture/vite.config.mjs',
      dist: existingArtifactMode ? 'dist' : '.interface-dist-r1', port: 4203,
      existingArtifact: existingArtifactMode, secureFixture: existingArtifactMode,
      report, save, metadataOnlyErrors: true, browserProvisionTimeoutMs: 900_000,
      installOSDependencies: false, browserLaunchFailureHints: true }, async ({ context, url }) => {
      const page = await context.newPage();
      let archivePage;
      const request = page.getByRole('textbox', { name: 'JSON request', exact: true });
      const response = page.getByRole('textbox', { name: 'JSON response', exact: true });
      let ordinal = 0;
      const importCalls = () => page.evaluate(() => window.__researchPackageUIImportCalls);
      async function send(method, arguments_ = {}, expectedCode) {
        const requestId = 'research-package-ui:' + ++ordinal;
        await request.fill(JSON.stringify({ protocolVersion: 1, requestId, method, arguments: arguments_ }));
        await page.getByRole('button', { name: 'Run command', exact: true }).click();
        let envelope;
        for (let attempt = 0; attempt < 4800; attempt++) {
          const value = await response.inputValue(); requireThat(Buffer.byteLength(value) <= 1_048_576, 'RPC_RESPONSE_LIMIT');
          if (value) {
            try { const candidate = JSON.parse(value); if (candidate.requestId === requestId) { envelope = candidate; break; } } catch { /* wait for complete response text */ }
          }
          await page.waitForTimeout(25);
        }
        requireThat(Boolean(envelope), 'RPC_RESPONSE_TIMEOUT');
        if (expectedCode) { requireThat(!envelope.ok && envelope.error?.code === expectedCode, 'EXPECTED_PROTOCOL_ERROR_MISSING'); return envelope.error; }
        requireThat(envelope.ok === true, 'RPC_COMMAND_FAILED');
        return envelope.value;
      }
      async function downloadPackage(format = 'json') {
        const pending = page.waitForEvent('download');
        await page.getByRole('button', { name: `Export research package ${format.toUpperCase()}`, exact: true }).click();
        const download = await pending, filename = download.suggestedFilename();
        const target = await download.path(); requireThat(Boolean(target), 'PACKAGE_DOWNLOAD_MISSING');
        const stat = statSync(target); requireThat(stat.isFile() && stat.size >= 1 && stat.size <= (format === 'zip' ? 4_194_304 : 2_097_152), 'PACKAGE_BYTES_LIMIT');
        const bytes = readFileSync(target); return { filename, bytes, text: bytes.toString('utf8'), sha256: sha(bytes) };
      }
      async function waitForImportStatus(expected) {
        const status = page.getByTestId('research-package-message');
        for (let attempt = 0; attempt < 1200; attempt++) {
          const text = await status.textContent();
          if (text?.includes(expected)) return;
          await page.waitForTimeout(50);
        }
        requireThat(false, 'IMPORT_STATUS_TIMEOUT');
      }
      async function upload(text, name) {
        await page.locator('#research-package-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });
        await page.getByRole('button', { name: 'Import research package inertly', exact: true }).click();
      }
      async function uploadBytes(bytes, name, mimeType) {
        await page.locator('#research-package-file').setInputFiles({ name, mimeType, buffer: bytes });
        await page.getByRole('button', { name: 'Import research package inertly', exact: true }).click();
      }
      async function currentIdentity() {
        const source = await send('getSource'), inputs = await send('getInputs');
        const projectId = (await page.locator('[data-testid="project-controls"] .project-id').textContent())?.trim();
        requireThat(Boolean(projectId), 'ACTIVE_PROJECT_ID_MISSING');
        return { source, inputs, projectId };
      }
      try {
        stage('r1-ui-open');
        await page.goto(url);
        await page.getByTestId('research-package-controls').waitFor();
        // Observe the actual shared session boundary used by UI and API calls.
        await page.evaluate(() => {
          const session = window.crystalWorkbench;
          if (!session) throw new Error('UI_SESSION_MISSING');
          const original = session.automation.bind(session);
          window.__researchPackageUIImportCalls = 0;
          session.automation = (method, request) => {
            if (method === 'importResearchPackage') window.__researchPackageUIImportCalls++;
            return original(method, request);
          };
        });
        const capabilities = await send('getCapabilities');
        requireThat(capabilities.methods.includes('exportResearchPackage') && capabilities.methods.includes('stageImport')
          && capabilities.methods.includes('writeImportChunk') && capabilities.methods.includes('importResearchPackage'), 'RESEARCH_PACKAGE_CAPABILITIES_MISSING');
        let before = await currentIdentity(), smokeChanged = false;
        const noOpSource = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(_ctx: StudyContext): Promise<void> {}\n';
        try {
          const temporary = await send('setSource', { expectedRevision: before.source.revision, source: noOpSource });
          smokeChanged = true;
          const validation = await send('validate', { sourceRevision: temporary.revision, inputRevision: before.inputs.revision });
          requireThat(validation.accepted === true, 'WORKER_SMOKE_VALIDATION_FAILED');
          const queued = await send('submitRun', { sourceRevision: temporary.revision, inputRevision: before.inputs.revision,
            idempotencyKey: 'research-package-ui-worker-smoke', mode: 'visual' });
          let terminal;
          for (let attempt = 0; attempt < 1200; attempt++) {
            terminal = await send('getRun', { runId: queued.runId });
            if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(terminal.state)) break;
            await page.waitForTimeout(100);
          }
          requireThat(terminal?.state === 'succeeded', 'WORKER_SMOKE_FAILED');
        } finally {
          if (smokeChanged) {
            const current = await send('getSource');
            await send('setSource', { expectedRevision: current.revision, source: before.source.source });
          }
        }
        before = await currentIdentity(); requireThat(before.source.hash !== undefined, 'WORKER_SMOKE_RESTORE_FAILED');
        stage('package-export-download');
        const exported = await downloadPackage();
        requireThat(exported.filename === 'research-package.json', 'PACKAGE_FILENAME_INVALID');
        let manifest;
        try { manifest = JSON.parse(exported.text); } catch { requireThat(false, 'PACKAGE_JSON_INVALID'); }
        requireThat(manifest.format === 'crystal-research-package' && manifest.packageVersion === 1
          && manifest.completeness?.requestedState === 'incomplete' && manifest.replayCompatibility?.runtime === null
          && manifest.replayCompatibility?.state === 'requires-dependencies' && Array.isArray(manifest.entries)
          && Array.isArray(manifest.dependencies) && manifest.dependencies.some(row => row.availability !== 'included'), 'PACKAGE_SCOPE_INVALID');
        await waitForImportStatus('Research package downloaded.');
        pass('visible-export-download-host-inspection', { packageBytes: exported.bytes.length, packageSHA256: exported.sha256,
          entries: manifest.entries.length, dependencies: manifest.dependencies.length, hasUnavailableDependencies: true,
          runtimeBodyIncluded: false, actualWorker: true });

        stage('package-inert-file-import');
        const importedBefore = await currentIdentity(), importCallsBefore = await importCalls();
        const importedPackageText = ' \r\n\t' + exported.text + '\n \t';
        const importedPackageBytes = Buffer.from(importedPackageText, 'utf8');
        await upload(importedPackageText, exported.filename);
        await waitForImportStatus('Research package imported inertly as a separate project.');
        const summaryText = await page.getByTestId('research-package-import-summary').textContent();
        const importsAfterSuccess = await importCalls();
        requireThat(Boolean(summaryText) && importsAfterSuccess === importCallsBefore + 1, 'IMPORT_SUMMARY_OR_NATIVE_CALL_MISSING');
        requireThat(/Missing dependency count: [1-9][0-9]*/.test(summaryText), 'MISSING_DEPENDENCIES_NOT_VISIBLE');
        requireThat(summaryText.includes('DEPENDENCY_UNAVAILABLE') && summaryText.includes('RUNTIME_NOT_PINNED'), 'REPLAY_IDENTITY_BLOCKERS_NOT_VISIBLE');
        requireThat(/Imported: true · Executed: false · Current project unchanged: true · Replay performed: false · Scientific qualification: not-assessed/.test(summaryText), 'IMPORT_NOT_INERT');
        requireThat(/Durability: indexeddb; unsaved: false/.test(summaryText), 'IMPORTED_PROJECT_NOT_DURABLE');
        const importedAfter = await currentIdentity();
        requireThat(importedAfter.projectId === importedBefore.projectId && importedAfter.source.hash === importedBefore.source.hash
          && importedAfter.source.revision === importedBefore.source.revision && importedAfter.inputs.hash === importedBefore.inputs.hash
          && importedAfter.inputs.revision === importedBefore.inputs.revision, 'ACTIVE_PROJECT_CHANGED');
        const importedHeading = await page.getByTestId('research-package-import-summary').locator('strong').textContent();
        const importedProjectId = importedHeading?.replace('Separate project created:', '').trim();
        requireThat(Boolean(importedProjectId && importedProjectId !== importedAfter.projectId), 'IMPORTED_PROJECT_ID_INVALID');
        const popup = page.waitForEvent('popup');
        await page.getByRole('link', { name: 'Open imported project in new tab', exact: true }).click();
        archivePage = await popup;
        await archivePage.getByTestId('research-package-controls').waitFor();
        const openedProjectId = (await archivePage.locator('[data-testid="project-controls"] .project-id').textContent())?.trim();
        requireThat(openedProjectId === importedProjectId, 'IMPORTED_PROJECT_REOPEN_ID_MISMATCH');
        await archivePage.evaluate(() => {
          const session = window.crystalWorkbench;
          if (!session) throw new Error('ARCHIVE_UI_SESSION_MISSING');
          const original = session.automation.bind(session);
          window.__researchPackageUIArchiveReads = 0;
          session.automation = (method, request) => {
            if (method === 'readImportArchive') window.__researchPackageUIArchiveReads++;
            return original(method, request);
          };
          const createObjectURL = URL.createObjectURL.bind(URL);
          window.__researchPackageOriginalDownload = { count: 0, textPromise: undefined, size: 0, type: '' };
          URL.createObjectURL = blob => {
            if (blob instanceof Blob && blob.type.startsWith('application/json')) {
              const capture = window.__researchPackageOriginalDownload;
              capture.count++;
              capture.size = blob.size;
              capture.type = blob.type;
              capture.textPromise = blob.text();
            }
            return createObjectURL(blob);
          };
        });
        const archiveDownloadPromise = archivePage.waitForEvent('download');
        await archivePage.getByRole('button', { name: 'Download original imported package', exact: true }).click();
        const archiveDownload = await archiveDownloadPromise;
        requireThat(archiveDownload.suggestedFilename() === 'research-package-original.json', 'ORIGINAL_ARCHIVE_FILENAME_INVALID');
        const archiveCapture = await archivePage.evaluate(async () => {
          const capture = window.__researchPackageOriginalDownload;
          if (!capture || !capture.textPromise) return null;
          return { count: capture.count, size: capture.size, type: capture.type, text: await capture.textPromise,
            readCalls: window.__researchPackageUIArchiveReads };
        });
        requireThat(Boolean(archiveCapture) && archiveCapture.count === 1 && archiveCapture.type === 'application/json;charset=utf-8'
          && archiveCapture.size === importedPackageBytes.length && archiveCapture.readCalls > 0, 'ORIGINAL_ARCHIVE_DOWNLOAD_CAPTURE_FAILED');
        const downloadedArchiveBytes = Buffer.from(archiveCapture.text, 'utf8');
        requireThat(archiveCapture.text === importedPackageText && downloadedArchiveBytes.equals(importedPackageBytes), 'ORIGINAL_ARCHIVE_RAW_BYTES_CHANGED');
        const afterArchiveOpen = await currentIdentity();
        requireThat(afterArchiveOpen.projectId === importedBefore.projectId && afterArchiveOpen.source.hash === importedBefore.source.hash
          && afterArchiveOpen.source.revision === importedBefore.source.revision && afterArchiveOpen.inputs.hash === importedBefore.inputs.hash
          && afterArchiveOpen.inputs.revision === importedBefore.inputs.revision, 'ORIGINAL_PAGE_CHANGED_AFTER_ARCHIVE_READ');
        await archivePage.getByTestId('research-package-message').filter({ hasText: /Original imported package downloaded as inert user data/ }).waitFor();
        try { await archivePage.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
        catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'archive-page-dispose')); }
        await archivePage.close(); archivePage = undefined;
        pass('visible-file-import-inert-separate-project-current-unchanged', { activeProjectUnchanged: true,
          importedProjectReopened: true, archiveDurability: 'indexeddb', archiveTrust: 'inert-user-data',
          archiveReadCalls: archiveCapture.readCalls, originalPackageBytes: downloadedArchiveBytes.length,
          originalPackageSHA256: sha(downloadedArchiveBytes), originalWhitespacePreserved: true,
          packageBytes: exported.bytes.length, packageSHA256: exported.sha256,
          missingDependencies: manifest.dependencies.filter(row => row.availability !== 'included').length,
          replayIdentityPreflightBlocked: true, replayBlockers: ['DEPENDENCY_UNAVAILABLE', 'RUNTIME_NOT_PINNED'],
          importedInert: true, replayPerformed: false, scientificQualification: 'not-assessed',
          importedInertSummaryPresent: true, separateProjectIdCreated: true, nativeImportCalls: importsAfterSuccess });

        stage('malformed-and-tampered-import-rejection');
        const tampered = JSON.parse(exported.text);
        const nativeEntry = tampered.entries.find(row => row.path === 'project/native-project.json.txt');
        requireThat(Boolean(nativeEntry && typeof nativeEntry.data === 'string'), 'PACKAGE_NATIVE_ENTRY_MISSING');
        nativeEntry.data = 'globalThis.__research_package_source_was_executed__ = true;';
        const failuresBefore = await currentIdentity(), nativeCallsBefore = await importCalls();
        await upload('{"format":', 'malformed.json'); await waitForImportStatus('Package operation failed (VALIDATION_FAILED).');
        await upload(JSON.stringify(tampered), 'tampered.json'); await waitForImportStatus('Package operation failed (INTEGRITY_MISMATCH).');
        const failuresAfter = await currentIdentity();
        const importsAfterFailures = await importCalls();
        requireThat(importsAfterFailures === nativeCallsBefore && failuresAfter.projectId === failuresBefore.projectId && failuresAfter.source.hash === failuresBefore.source.hash
          && failuresAfter.source.revision === failuresBefore.source.revision && failuresAfter.inputs.hash === failuresBefore.inputs.hash
          && failuresAfter.inputs.revision === failuresBefore.inputs.revision, 'REJECTED_IMPORT_CHANGED_OR_DISPATCHED');
        pass('malformed-and-tampered-files-rejected-before-native-import-with-active-project-unchanged', { rejectedFiles: 2,
          activeProjectUnchanged: true, nativeImportCallsFromInvalidFiles: importsAfterFailures - nativeCallsBefore,
          sourceHash: failuresAfter.source.hash, inputHash: failuresAfter.inputs.hash });

        stage('zip-export-and-inert-file-import');
        const zipExport = await downloadPackage('zip');
        requireThat(zipExport.filename === 'research-package.crystal.zip' && zipExport.bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])), 'PACKAGE_ZIP_INVALID');
        await waitForImportStatus('Research package ZIP downloaded.');
        const invalidZipBefore = await currentIdentity(), invalidZipCallsBefore = await importCalls();
        const malformedZip = Buffer.from(zipExport.bytes); malformedZip[malformedZip.length - 1] = 1;
        await uploadBytes(malformedZip, 'malformed.crystal.zip', 'application/zip');
        await waitForImportStatus('Package operation failed (VALIDATION_FAILED).');
        const invalidZipAfter = await currentIdentity(), invalidZipCallsAfter = await importCalls();
        requireThat(invalidZipCallsAfter === invalidZipCallsBefore && invalidZipAfter.projectId === invalidZipBefore.projectId
          && invalidZipAfter.source.hash === invalidZipBefore.source.hash && invalidZipAfter.inputs.hash === invalidZipBefore.inputs.hash,
          'MALFORMED_ZIP_REACHED_NATIVE_IMPORT');
        const retentionCallsBefore = await importCalls(), retentionActiveBefore = await currentIdentity();
        await page.evaluate(() => {
          const original = indexedDB.open.bind(indexedDB);
          window.__restoreZipArchiveOpen = () => { indexedDB.open = original; };
          indexedDB.open = function(name, version) {
            if (name === 'crystal-original-zip-archives-v1') throw new DOMException('Synthetic quota boundary', 'QuotaExceededError');
            return original(name, version);
          };
        });
        await uploadBytes(zipExport.bytes, zipExport.filename, 'application/zip');
        await waitForImportStatus('Exact original ZIP preservation is unavailable; keep the source file.');
        const retentionSummary = await page.getByTestId('research-package-import-summary').textContent();
        const retentionCallsAfter = await importCalls(), retentionActiveAfter = await currentIdentity();
        requireThat(retentionCallsAfter === retentionCallsBefore + 1 && /Imported: true/.test(retentionSummary)
          && /Executed: false/.test(retentionSummary) && retentionActiveAfter.projectId === retentionActiveBefore.projectId
          && retentionActiveAfter.source.hash === retentionActiveBefore.source.hash, 'ZIP_RETENTION_FAILURE_UNDONE_OR_MISREPORTED_IMPORT');
        await page.evaluate(() => window.__restoreZipArchiveOpen?.());
        const zipImportBefore = await currentIdentity(), zipImportCallsBefore = await importCalls();
        await uploadBytes(zipExport.bytes, zipExport.filename, 'application/zip');
        await waitForImportStatus('Research package ZIP imported inertly as a separate project.');
        const zipImportSummary = await page.getByTestId('research-package-import-summary').textContent();
        const zipImportCallsAfter = await importCalls();
        requireThat(Boolean(zipImportSummary) && zipImportCallsAfter === zipImportCallsBefore + 1
          && /Missing dependency count: [1-9][0-9]*/.test(zipImportSummary), 'ZIP_IMPORT_NOT_STAGED_OR_EXPLICITLY_INCOMPLETE');
        const zipImportAfter = await currentIdentity();
        requireThat(zipImportAfter.projectId === zipImportBefore.projectId && zipImportAfter.source.hash === zipImportBefore.source.hash
          && zipImportAfter.source.revision === zipImportBefore.source.revision && zipImportAfter.inputs.hash === zipImportBefore.inputs.hash
          && zipImportAfter.inputs.revision === zipImportBefore.inputs.revision, 'ZIP_IMPORT_CHANGED_ACTIVE_PROJECT');
        const zipHeading = await page.getByTestId('research-package-import-summary').locator('strong').textContent();
        const zipProjectId = zipHeading?.replace('Separate project created:', '').trim();
        requireThat(Boolean(zipProjectId && zipProjectId !== zipImportAfter.projectId), 'ZIP_IMPORTED_PROJECT_ID_INVALID');
        const zipPopup = page.waitForEvent('popup');
        await page.getByRole('link', { name: 'Open imported project in new tab', exact: true }).click();
        archivePage = await zipPopup; await archivePage.getByTestId('research-package-controls').waitFor();
        const zipButton = archivePage.getByRole('button', { name: 'Download original imported ZIP file', exact: true });
        await zipButton.waitFor();
        await archivePage.evaluate(() => {
          const session = window.crystalWorkbench;
          if (!session) throw new Error('ZIP_ARCHIVE_SESSION_MISSING');
          const original = session.automation.bind(session); window.__zipArchiveReadCalls = 0;
          session.automation = (method, request) => {
            if (method === 'readImportArchive') window.__zipArchiveReadCalls++;
            return original(method, request);
          };
          const create = URL.createObjectURL.bind(URL);
          window.__originalZipDownload = { size: 0, type: '' };
          URL.createObjectURL = blob => {
            if (blob instanceof Blob && blob.type === 'application/zip') {
              const capture = window.__originalZipDownload; capture.size = blob.size; capture.type = blob.type;
            }
            return create(blob);
          };
        });
        const zipDownloadWait = archivePage.waitForEvent('download'); await zipButton.click();
        const originalZipDownload = await zipDownloadWait;
        requireThat(originalZipDownload.suggestedFilename() === 'research-package-original.crystal.zip', 'ZIP_ARCHIVE_FILENAME_INVALID');
        const zipArchiveCapture = await archivePage.evaluate(() => {
          const capture = window.__originalZipDownload;
          return capture?.size ? { size: capture.size, type: capture.type, nativeReads: window.__zipArchiveReadCalls } : null;
        });
        const originalZipPath = await originalZipDownload.path();
        requireThat(Boolean(originalZipPath), 'ZIP_ORIGINAL_FILE_MISSING');
        const originalZipBytes = readFileSync(originalZipPath);
        requireThat(Boolean(zipArchiveCapture) && zipArchiveCapture.type === 'application/zip'
          && zipArchiveCapture.size === zipExport.bytes.length && originalZipBytes.equals(zipExport.bytes)
          && zipArchiveCapture.nativeReads > 0, 'ZIP_ORIGINAL_BYTES_NOT_PRESERVED');
        await archivePage.getByTestId('research-package-message').filter({ hasText: /Original imported ZIP downloaded byte-for-byte/ }).waitFor();
        try { await archivePage.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
        catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'zip-archive-page-dispose')); }
        await archivePage.close(); archivePage = undefined;
        pass('zip-roundtrip-staged-inert-and-original-bytes-preserved-after-reopen', { zipBytes: zipExport.bytes.length,
          zipSHA256: zipExport.sha256, originalBytes: originalZipBytes.length, originalSHA256: sha(originalZipBytes),
          importedProjectReopened: true, activeProjectUnchanged: true, nativeImportCalls: zipImportCallsAfter - zipImportCallsBefore,
          archiveBoundToNativePackage: true, missingDependenciesVisible: true, sourceNotExecuted: true,
          sidecarStorageFailure: 'native inert import succeeded with explicit keep-source warning' });
      } finally {
        if (archivePage) {
          try { await archivePage.evaluate(async () => { await window.crystalWorkbench?.dispose(); }); }
          catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'archive-page-dispose')); }
          try { await archivePage.close(); } catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'archive-page-close')); }
        }
        try { await page.evaluate(async () => { window.__restoreZipArchiveOpen?.(); await window.crystalWorkbench?.dispose(); }); }
        catch (error) { report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')); }
        await page.close(); save();
      }
    });
    for (const key of ['pageErrors', 'consoleErrors', 'externalRequests', 'requestFailures', 'cleanupFailures', 'hostedCleanupFailures'])
      requireThat((report[key] ?? []).length === 0, 'BROWSER_CLEANUP_OR_PAGE_ERROR');
    report.state = 'succeeded'; report.phase = 'complete'; save();
  } catch (error) {
    report.state = 'failed'; report.phase = phase; report.failure = { ...browserErrorMetadata(error),
      ...(typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/.test(error.code) ? { code: error.code } : {}) };
    report.elapsedMs = Date.now() - phaseStarted;
    save(); process.exitCode = 1;
  }
}

await main(process.argv[2]);
