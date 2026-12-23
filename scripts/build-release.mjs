import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { assertHostedEnvironment, inventoryInstalled } from './acquisition.mjs';
import { assertNoRootExtensions, validateLock, validateManifest } from './bootstrap-policy.mjs';
import { writeSiteDocumentation } from './site-documentation.mjs';
import { projectPublicWorkbenchPacks } from './public-workbench-pack-projection.mjs';
import { PUBLIC_RIGHTS_PROFILE } from './public-electronic-rights-projection.mjs';
import { releaseHTMLInputs, releaseHTMLOutputs, entryStaticShell } from './release-entries.mjs';
import { describeModuleChunk, productionModuleInventory } from './release-modules.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { assertDerivedMonacoBundle, assertMonacoLicenseNotice, assertMonacoReleaseEnvironment,
  isMonacoReleaseWorkflow, monacoDerivationNotice, validateMonacoPatchEvidence } from './monaco-dompurify-release.mjs';

// This guard precedes every package import, build, and installed-code operation.
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const root = realpathSync(process.cwd()), dist = path.resolve('dist'), evidence = path.resolve('release-evidence'), licenseScratch = path.resolve('.release-license-texts');
const sha = value => createHash('sha256').update(value).digest('hex');
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));
const encoded = value => JSON.stringify(value, null, 2) + '\n';
const write = (filename, value) => { mkdirSync(path.dirname(filename), { recursive: true }); writeFileSync(filename, encoded(value)); };
const report = { schema: 1, task: 'CD-019', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceRef: process.env.GITHUB_REF, sourceCommit: process.env.GITHUB_SHA, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), checks: [],
  limitations: ['Packaging measurements are not browser transfer/timing or deployed Pages evidence.',
    'Runtime availability follows the explicit native build profile; scientific acceptance is not asserted by packaging.',
    'A secret-pattern scan cannot prove absence of every possible private datum.'] };
const save = () => write(path.join(evidence, 'report.json'), report);
let monacoProvenance = null;
let monacoBundleProof = null;
let monacoNotice = null;
function identity(name, fallback, pattern) { const value = process.env[name] ?? fallback; assert.equal(typeof value, 'string', name); assert.match(value, pattern, name); return value; }
function checkedFile(filename, limit = 100 * 1024 * 1024) {
  const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'ordinary nonlinked file required: ' + filename);
  assert.ok(stat.size <= limit, 'file size limit exceeded'); return readFileSync(filename);
}
function walk(directory, prefix = '') {
  const stat = lstatSync(directory); assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), 'ordinary directory required');
  return readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en')).flatMap(entry => {
    assert.ok(!entry.isSymbolicLink(), 'symlink forbidden');
    assert.ok(!entry.name.startsWith('.') && !['node_modules', 'private', 'secrets'].includes(entry.name.toLowerCase()), 'private/dependency path forbidden');
    const relative = prefix + entry.name, full = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(full, relative + '/');
    return [{ path: relative, full, content: checkedFile(full) }];
  });
}
function inventory(files) { return files.map(file => ({ path: file.path, bytes: file.content.length, gzipBytes: gzipSync(file.content, { level: 9 }).length, sha256: sha(file.content) })); }
const codeExt = /\.(?:js|css|html|wasm)$/;
try {
  save();
  const r1Flag = process.env.RELEASE_R1_ENABLED ?? 'false';
  assert.ok(['true', 'false'].includes(r1Flag), 'release R1 flag must be explicit');
  report.profile = r1Flag === 'true' ? 'r1' : 'r0';
  if (process.env.RELEASE_PROFILE !== undefined) {
    assert.ok(['r0', 'r1'].includes(process.env.RELEASE_PROFILE), 'release profile must be r0 or r1');
    assert.equal(process.env.RELEASE_PROFILE, report.profile, 'release profile and native R1 flag disagree');
  }
  const source = {
    repository: identity('RELEASE_SOURCE_REPOSITORY', process.env.GITHUB_REPOSITORY, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    commit: identity('RELEASE_SOURCE_COMMIT', process.env.GITHUB_SHA, /^[0-9a-f]{40}$/),
    ref: process.env.GITHUB_REF,
    workflowRunId: identity('RELEASE_WORKFLOW_RUN_ID', process.env.GITHUB_RUN_ID, /^[1-9][0-9]*$/),
    workflowRunAttempt: identity('RELEASE_WORKFLOW_RUN_ATTEMPT', process.env.GITHUB_RUN_ATTEMPT, /^[1-9][0-9]*$/),
    workflow: process.env.GITHUB_WORKFLOW, workflowRef: process.env.GITHUB_WORKFLOW_REF,
  };
  assert.equal(source.repository, process.env.GITHUB_REPOSITORY); assert.equal(source.commit, process.env.GITHUB_SHA);
  assert.equal(source.workflowRunId, process.env.GITHUB_RUN_ID); assert.equal(source.workflowRunAttempt, process.env.GITHUB_RUN_ATTEMPT);
  const checkoutSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(checkoutSha, source.commit, 'checkout/source mismatch');
  if (isMonacoReleaseWorkflow(process.env)) {
    assertMonacoReleaseEnvironment(process.env, checkoutSha);
    const patchReport = json('dompurify-derived-patch-evidence/report.json');
    const patchedBytes = checkedFile('node_modules/monaco-editor/esm/vs/base/browser/dompurify/dompurify.js', 4096);
    monacoProvenance = validateMonacoPatchEvidence({ report: patchReport, env: process.env, lock: json('package-lock.json'), patchedBytes });
    report.monacoSanitizer = { state: monacoProvenance.state, originalVendorSHA256: monacoProvenance.derivation.originalVendorSHA256,
      derivedShimSHA256: monacoProvenance.derivation.derivedShimSHA256, replacementVersion: monacoProvenance.replacement.version };
    report.checks.push({ name: 'exact-reviewed-monaco-sanitizer-derivation-before-build', state: 'passed' }); save();
  }
  const base = identity('RELEASE_BASE', '/crystal-developer/', /^\/(?:[A-Za-z0-9_-]+\/)?$/);
  const releaseId = identity('RELEASE_ID', report.profile + '-' + source.commit.slice(0, 12) + '-' + source.workflowRunId + '-' + source.workflowRunAttempt, /^[A-Za-z0-9_.-]{1,160}$/);
  const manifest = json('package.json'), lock = json('package-lock.json'); validateManifest(manifest); validateLock(lock, manifest);
  assert.equal(process.version, 'v' + manifest.engines.node);
  const npmVersion = execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(); assert.equal(npmVersion, manifest.engines.npm);
  const toolchain = { node: process.version, npm: npmVersion, vite: json('node_modules/vite/package.json').version,
    typescript: json('node_modules/typescript/package.json').version, monaco: json('node_modules/monaco-editor/package.json').version,
    quickjs: json('node_modules/quickjs-emscripten-core/package.json').version, quickjsVariant: json('node_modules/@jitl/quickjs-wasmfile-release-sync/package.json').version };
  assert.equal(toolchain.typescript, manifest.dependencies.typescript); assert.equal(toolchain.quickjs, manifest.dependencies['quickjs-emscripten-core']);
  const inputPaths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean).sort();
  const sourceFiles = inputPaths.map(name => { assert.ok(!path.isAbsolute(name) && !name.split('/').includes('..')); const bytes = checkedFile(path.join(root, name)); return { path: name, bytes: bytes.length, sha256: sha(bytes) }; });
  const generated = ['packages/contracts/generated/manifest.json', 'packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.mjs', 'packages/sdk/generated/crystal.d.ts'].map(name => ({ path: name, sha256: sha(checkedFile(name)) }));
  const inputs = { schema: 1, source, releaseId, base, lockSHA256: sha(checkedFile('package-lock.json')), manifestSHA256: sha(checkedFile('package.json')),
    actionPinsSHA256: sha(checkedFile('policy/action-pins.json')), installPolicySHA256: sha(checkedFile('policy/install-scripts.json')),
    licenseReviewSHA256: sha(checkedFile('policy/license-sources.json')), toolchain, generated, sourceFiles,
    build: { config: 'apps/web/vite.config.mjs', productionSourceMaps: false, mode: 'production', builds: 1,
      htmlInputs: releaseHTMLInputs, htmlOutputs: releaseHTMLOutputs,
      ...(monacoProvenance ? { monacoSanitizerDerivation: monacoProvenance } : {}) } };
  const bundled = new Map(), chunks = new Map(), moduleRecords = [];
  function inventoryPlugin(lane) { return { name: 'crystal-release-inventory-' + lane, generateBundle(_options, bundle) {
    for (const item of Object.values(bundle)) {
      if (item.type === 'chunk') {
        chunks.set(item.fileName, { lane, path: item.fileName, isEntry: item.isEntry, imports: item.imports, dynamicImports: item.dynamicImports });
        if (lane === 'worker') moduleRecords.push(describeModuleChunk(item, { lane, root, lock }));
        for (const id of Object.keys(item.modules ?? {})) {
          const clean = id.replaceAll('\\', '/').split('?')[0], marker = clean.indexOf('/node_modules/');
          if (marker < 0) continue;
          const relative = clean.slice(marker + 1);
          const location = Object.keys(lock.packages).filter(name => name && !lock.packages[name].link && relative.startsWith(name + '/')).sort((a, b) => b.length - a.length)[0];
          assert.ok(location, 'bundled dependency is absent from lock: ' + relative);
          if (!bundled.has(location)) bundled.set(location, new Set()); bundled.get(location).add(item.fileName);
        }
      }
    }
  }, writeBundle(_options, bundle) {
    if (lane !== 'main') return;
    for (const item of Object.values(bundle)) {
      if (item.type !== 'chunk') continue;
      chunks.set(item.fileName, { lane, path: item.fileName, isEntry: item.isEntry, imports: item.imports, dynamicImports: item.dynamicImports });
      moduleRecords.push(describeModuleChunk(item, { lane, root, lock }));
    }
  } }; }
  const { build } = await import('vite');
  const nativeBuildIdentity = { releaseId, sourceCommit: source.commit,
    sdkVersion: 'protocol-1:' + generated.find(item => item.path.endsWith('crystal.d.ts')).sha256,
    runtimeVersion: 'quickjs-emscripten-core@' + toolchain.quickjs + ';release-sync@' + toolchain.quickjsVariant };
  inputs.build.nativeProfile = { r1Enabled: r1Flag === 'true', allowLoopbackTestOrigin: false, identity: nativeBuildIdentity };
  report.phase = 'production-build';
  const rightsProfile = process.env.DATAVIEWER_PUBLIC_RIGHTS_PROFILE;
  assert.ok(rightsProfile === undefined || rightsProfile === PUBLIC_RIGHTS_PROFILE, 'unknown public rights profile');
  const publicRights = rightsProfile === PUBLIC_RIGHTS_PROFILE;
  await build({ configFile: path.resolve('apps/web/vite.config.mjs'), base, mode: 'production',
    ...(publicRights ? { publicDir: false } : {}), build: { outDir: dist, emptyOutDir: true, sourcemap: false },
    define: { __CRYSTAL_RELEASE_IDENTITY__: JSON.stringify(nativeBuildIdentity), __CRYSTAL_R1_ENABLED__: r1Flag,
      __CRYSTAL_ALLOW_LOOPBACK_TEST__: 'false' },
    plugins: [inventoryPlugin('main')], worker: { plugins: () => [inventoryPlugin('worker')] } });
  if (publicRights) {
    const files = projectPublicWorkbenchPacks(path.resolve('apps/web/public/data-packs'), path.join(dist, 'data-packs'));
    report.checks.push({ name: 'exact-rights-filtered-workbench-packs', state: 'passed', files });
  }
  report.checks.push({ name: 'single-production-build', state: 'passed' }); save();
  report.phase = 'module-inventory';
  report.moduleRecords = { total: moduleRecords.length, main: moduleRecords.filter(record => record.lane === 'main').length,
    worker: moduleRecords.filter(record => record.lane === 'worker').length };
  assert.ok(moduleRecords.some(record => record.lane === 'main'));
  const writtenJavaScript = walk(dist).filter(file => file.path.endsWith('.js')).map(file => ({ path: file.path,
    sha256: sha(file.content), bytes: file.content.length }));
  const modules = productionModuleInventory({ source, releaseId, records: moduleRecords, writtenFiles: writtenJavaScript });
  if (monacoProvenance) {
    monacoBundleProof = assertDerivedMonacoBundle(modules, monacoProvenance);
    report.checks.push({ name: 'fixed-dompurify-and-derived-monaco-modules-bound-to-published-javascript', state: 'passed' });
    report.monacoSanitizer.bundleProof = monacoBundleProof;
    save();
  }
  write(path.join(dist, 'module-inventory.json'), modules);
  report.moduleInventorySHA256 = sha(checkedFile(path.join(dist, 'module-inventory.json')));
  report.checks.push({ name: 'actual-module-inventory-bound-to-written-javascript', state: 'passed' }); save();
  for (const filename of Object.values(releaseHTMLOutputs)) checkedFile(path.join(dist, filename));
  report.checks.push({ name: 'actual-production-html-entries', state: 'passed' }); save();
  report.documentation = await writeSiteDocumentation({ directory: dist, identity: nativeBuildIdentity, profile: r1Flag === 'true' ? 'r1' : 'r0' });
  report.checks.push({ name: 'base-relative-profile-documentation', state: 'passed' }); save();
  // Inventory helper retains only actual installed license/NOTICE text, never executable package files.
  const installed = inventoryInstalled(lock, root, licenseScratch, json('policy/license-sources.json').reviews);
  const missing = installed.inventory.filter(item => item.state === 'installed' && item.licenseTextStatus === 'missing_requires_review'); assert.deepEqual(missing, [], 'missing reviewed license texts');
  const components = installed.inventory.map(item => {
    const componentId = 'component-' + sha(item.location).slice(0, 16);
    const licenses = (item.licenses ?? []).map(license => {
      const input = path.resolve(licenseScratch, license.evidencePath); assert.ok(input.startsWith(licenseScratch + path.sep));
      const bytes = checkedFile(input, 1024 * 1024); assert.equal(sha(bytes), license.sha256);
      const name = path.basename(license.installedPath).replace(/[^A-Za-z0-9._-]/g, '_');
      const relative = 'third-party/licenses/' + componentId + '/' + license.sha256.slice(0, 16) + '-' + name + '.txt';
      const destination = path.join(dist, relative); mkdirSync(path.dirname(destination), { recursive: true }); writeFileSync(destination, bytes);
      return { path: relative, bytes: bytes.length, sha256: license.sha256 };
    });
    return { id: componentId, name: item.name ?? item.location.slice(item.location.lastIndexOf('node_modules/') + 13), version: item.version,
      packageLocation: item.location, state: item.state, role: bundled.has(item.location) ? 'observed-browser-bundle' : item.state === 'installed' ? 'build-tool-or-unused-installed' : 'optional-not-installed',
      emittedChunks: [...(bundled.get(item.location) ?? [])].sort(), declaredLicense: item.declaredLicense ?? 'UNKNOWN', licenseTextStatus: item.licenseTextStatus ?? 'not-installed',
      packageMetadataSHA256: item.metadataSHA256 ?? null, integrity: item.lockedIntegrity ?? lock.packages[item.location]?.integrity ?? null,
      licenseSourceReview: item.reviewedLicenseSource ?? null, licenses };
  });
  if (monacoProvenance) {
    const licenseComponents = assertMonacoLicenseNotice(components, monacoProvenance);
    monacoNotice = monacoDerivationNotice(monacoProvenance, monacoBundleProof, licenseComponents);
    report.monacoSanitizer.licenseTextStatus = licenseComponents.dompurify.licenseTextStatus;
    report.monacoSanitizer.retainedLicenseTexts = {
      monaco: licenseComponents.monaco.licenses,
      dompurify: licenseComponents.dompurify.licenses
    };
    report.checks.push({ name: 'derived-monaco-and-dompurify-licenses-retained-in-publication', state: 'passed' }); save();
  }
  assert.ok(components.some(component => component.name === 'quickjs-emscripten-core' && component.role === 'observed-browser-bundle'), 'runtime attribution absent');
  assert.ok(components.some(component => component.name === 'typescript' && component.role === 'observed-browser-bundle'), 'compiler attribution absent');
  assert.ok(components.some(component => component.name === 'monaco-editor' && component.role === 'observed-browser-bundle'), 'editor/worker attribution absent');
  const sbom = { schema: 1, format: 'Crystal component inventory (SPDX-like; not certified SPDX)', releaseId, source, components,
    ...(monacoNotice ? { derivedComponents: [monacoNotice] } : {}),
    methodology: 'Actual installed package metadata/lock plus main and worker bundler module IDs. Browser-observed means a module contributed to an emitted chunk; other installed packages are not claimed shipped as executable code. All installed license texts retained conservatively.',
    limitations: ['Bundler attribution is not an independent byte-level dependency audit.', 'License declarations are package metadata; retained texts and reviewed upstream exceptions remain the compliance evidence.'] };
  write(path.join(dist, 'sbom.json'), sbom);
  write(path.join(dist, 'third-party/notices.json'), { schema: 1, releaseId,
    components: components.filter(component => component.state === 'installed').map(component => ({ name: component.name, version: component.version, role: component.role, declaredLicense: component.declaredLicense, licenses: component.licenses, licenseTextStatus: component.licenseTextStatus })),
    ...(monacoNotice ? { derivedComponents: [monacoNotice] } : {}) });
  copyFileSync('LICENSE', path.join(dist, 'LICENSE.txt'));
  write(path.join(dist, 'release-inputs.json'), inputs);
  const payload = walk(dist);
  const extensions = new Set(['.html', '.js', '.css', '.json', '.wasm', '.ttf', '.woff', '.woff2', '.txt', '.svg', '.png', '.ico', '.ts']);
  const secretPatterns = [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/, /\bAKIA[0-9A-Z]{16}\b/];
  for (const file of payload) {
    assert.ok(extensions.has(path.extname(file.path).toLowerCase()), 'unapproved published file type: ' + file.path);
    if (file.path.endsWith('.ts')) assert.ok(file.path === 'sdk/v1/crystal.d.ts' || /^examples\/[A-Za-z0-9_-]+\.ts$/.test(file.path), 'only documented SDK declarations and study examples may be published as TypeScript');
    assert.ok(!/(?:^|\/)(?:package-lock\.json|package\.json|\.env[^/]*|[^/]*\.pem|[^/]*\.key)$/i.test(file.path), 'private/build configuration forbidden');
    if (!/\.(?:wasm|ttf|woff2?|png|ico)$/.test(file.path)) for (const pattern of secretPatterns) assert.ok(!pattern.test(file.content.toString('utf8')), 'potential secret/private key in ' + file.path);
  }
  const payloadInventory = inventory(payload);
  const byteByPath = new Map(payloadInventory.map(item => [item.path, item]));
  const entryShells = Object.fromEntries(Object.entries(releaseHTMLOutputs).map(([name, htmlPath]) => {
    const shell = entryStaticShell({ html: checkedFile(path.join(dist, htmlPath)).toString('utf8'), htmlPath, base, chunks });
    const files = shell.files.map(filename => {
      const item = byteByPath.get(filename); assert.ok(item, 'initial chunk missing: ' + filename); return item;
    });
    return [name, { html: shell.html, entryChunks: shell.entryChunks, files, gzipBytes: files.reduce((sum, item) => sum + item.gzipBytes, 0) }];
  }));
  const shellFiles = entryShells.workbench.files;
  const code = payloadInventory.filter(item => codeExt.test(item.path));
  const totalBytes = payloadInventory.reduce((sum, item) => sum + item.bytes, 0), gzipBytes = payloadInventory.reduce((sum, item) => sum + item.gzipBytes, 0);
  const budget = { methodology: 'Actual gzip level9 bytes of each emitted file, summed. These are compression measurements, not observed HTTP transfer encodings or browser startup timing.',
    shell: { files: shellFiles, gzipBytes: shellFiles.reduce((sum, item) => sum + item.gzipBytes, 0), targetBytes: 350 * 1024, editableReadiness: 'requires existing-artifact browser test' },
    headlessShell: { ...entryShells.headless, targetBytes: 350 * 1024,
      readiness: 'Static HTML/module closure only; actual minimal-entry behavior and loaded modules require the separate headless browser gate.' },
    allExecutableCode: { bytes: code.reduce((sum, item) => sum + item.bytes, 0), gzipBytes: code.reduce((sum, item) => sum + item.gzipBytes, 0), desktopFirstUseTargetBytes: 6 * 1024 * 1024, simpleFirstUseTargetBytes: 3 * 1024 * 1024, interpretation: 'All emitted code is a conservative upper bound, not a measured per-mode first-use request set.' },
    staticSite: { bytes: totalBytes, sumGzipBytes: gzipBytes, targetBytes: 250 * 1024 * 1024 }, starterFixture: { observation: 'Tutorial fixture is bundled into application chunks; isolated compressed transfer is not separately measured.', targetBytes: 250 * 1024 },
    remaining: ['Cold/warm per-mode requests and timings', 'actual Pages content encoding', 'declared desktop/network and physical mobile profiles'] };
  budget.shell.withinTarget = budget.shell.gzipBytes <= budget.shell.targetBytes;
  budget.headlessShell.withinTarget = budget.headlessShell.gzipBytes <= budget.headlessShell.targetBytes;
  budget.staticSite.withinTarget = totalBytes <= budget.staticSite.targetBytes;
  const release = { schema: 1, application: 'CrystalDeveloper', releaseId,
    scope: r1Flag === 'true' ? 'R1 finite native catalogue and synthetic planning/economics profile; scientific acceptance not asserted' : 'R0 synthetic tutorial integration',
    source, createdAt: new Date().toISOString(), base, toolchain,
    inputs: { path: 'release-inputs.json', sha256: sha(checkedFile(path.join(dist, 'release-inputs.json'))), lockSHA256: inputs.lockSHA256, sdkDeclarationSHA256: generated.find(item => item.path.endsWith('crystal.d.ts')).sha256,
      contractManifestSHA256: generated.find(item => item.path.endsWith('manifest.json')).sha256 },
    sbom: { path: 'sbom.json', sha256: sha(checkedFile(path.join(dist, 'sbom.json'))) }, notices: 'third-party/notices.json', help: 'help/index.html',
    moduleInventory: { path: 'module-inventory.json', sha256: report.moduleInventorySHA256 },
    compiler: { typescript: toolchain.typescript, monaco: toolchain.monaco, modes: ['monaco', 'standalone'], sdkProtocolVersion: 1 },
    ...(monacoNotice ? { derivedBrowserComponents: [monacoNotice] } : {}),
    runtime: { quickjs: toolchain.quickjs, variant: '@jitl/quickjs-wasmfile-release-sync@' + toolchain.quickjsVariant, isolation: 'dedicated Worker + bounded QuickJS context', guestSourceMaps: 'retained per compiled snapshot; production bundle maps omitted' },
    capabilityScope: { tutorial: 'synthetic_fixture',
      nativeBuild: { r1Enabled: r1Flag === 'true', entries: releaseHTMLOutputs,
        minimalHeadless: r1Flag === 'true' ? 'enabled-by-native-profile' : 'unavailable-native-r1-disabled' },
      unavailable: r1Flag === 'true' ? ['novel-candidate property/stability predictions', 'R2 campaigns and models']
        : ['real material catalogues', 'property/stability predictions', 'synthesis planning', 'cost evaluation', 'headless public JSON automation protocol'],
      scientificAcceptance: false },
    dataModelManifests: [], payload: payloadInventory, budget,
    inventory: { path: 'asset-inventory.json', rule: 'The final inventory hashes every published file except asset-inventory.json itself. This release embeds payload hashes made before release.json, avoiding a self-reference. Exact inventory/archive digests are recorded outside the site in trusted workflow evidence.' } };
  write(path.join(dist, 'release.json'), release);
  const finalFiles = walk(dist); const finalInventory = inventory(finalFiles);
  assert.ok(!finalInventory.some(item => item.path === 'asset-inventory.json'), 'output directory reused unexpectedly');
  const finalTotal = finalInventory.reduce((sum, item) => sum + item.bytes, 0);
  assert.ok(finalTotal <= budget.staticSite.targetBytes, '250MiB published site budget exceeded');
  write(path.join(dist, 'asset-inventory.json'), { schema: 1, releaseId, source, excluded: ['asset-inventory.json'], files: finalInventory });
  const actualPublishedBytes = walk(dist).reduce((sum, item) => sum + item.content.length, 0); assert.ok(actualPublishedBytes <= budget.staticSite.targetBytes, 'final inventory exceeds site budget');
  report.releaseId = releaseId; report.base = base; report.toolchain = toolchain; report.budget = budget;
  report.publishedBytes = actualPublishedBytes; report.publishedFiles = finalFiles.length + 1; report.components = { total: components.length, bundled: components.filter(item => item.role === 'observed-browser-bundle').length, retainedLicenseBytes: installed.retainedLicenseBytes };
  report.releaseSHA256 = sha(checkedFile(path.join(dist, 'release.json'))); report.inventorySHA256 = sha(checkedFile(path.join(dist, 'asset-inventory.json')));
  report.checks.push({ name: 'static-path-link-type-secret-and-license-checks', state: 'passed' }, { name: 'noncircular-final-inventory', state: 'passed' }, { name: 'published-static-byte-budget', state: 'passed' });
  report.shellBudget = budget.shell.withinTarget ? 'within-initial-target' : 'exceeded-needs-explicit-budget-review';
  report.state = 'packaged-awaiting-existing-artifact-tests'; report.finishedAt = new Date().toISOString(); save();
  console.log(JSON.stringify({ releaseId, dist: 'dist', files: report.publishedFiles, bytes: actualPublishedBytes, report: 'release-evidence/report.json', next: 'Test this exact dist without rebuilding before upload or deployment.' }));
} catch (error) {
  report.state = 'failed'; report.error = browserErrorMetadata(error); save(); process.exitCode = 1;
  console.log(JSON.stringify({ state: 'failed', code: report.error.code, phase: report.phase ?? 'packaging' }));
}
