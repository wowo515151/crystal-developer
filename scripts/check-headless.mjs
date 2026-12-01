import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { withHostedBrowser, browserErrorMetadata } from './hosted-browser.mjs';
import { assertReleaseBinding } from './release-binding.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const existingArtifactMode = process.argv.includes('--existing-artifact');
const enabledDirectory = existingArtifactMode ? 'dist' : '.headless-enabled-dist';
const enabledModuleInventory = existingArtifactMode ? 'module-inventory.json' : 'headless-module-inventory.json';
const files = [
  'apps/web/headless/index.html', 'apps/web/headless/main.ts', 'headless-fixture/vite.config.mjs',
  'apps/web/src/ui-profile.ts', 'apps/web/src/console-json.ts', 'apps/web/src/main.tsx',
  'apps/headless/src/automation.ts', 'apps/headless/src/workbench-automation.ts',
  'apps/headless/src/workbench-session.ts', 'apps/headless/src/r1-native.ts',
  'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json',
  'scripts/check-headless.mjs', 'docs/headless.md', '.github/workflows/headless.yml',
  'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs', 'scripts/build-release.mjs', 'scripts/release-modules.mjs',
  'scripts/hosted-tls.test.mjs', 'scripts/release-modules.test.mjs', '.github/workflows/headless-artifact.yml',
];
const report = { schema: 1, task: 'CD-052-minimal-headless-browser', state: 'running', mode: existingArtifactMode ? 'existing-artifact' : 'fixture',
  kind: existingArtifactMode ? 'existing-production-headless-verification' : 'native-flag-headless-fixture',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, checks: [], cleanupFailures: [],
  limitations: [
    existingArtifactMode ? 'Exact previously built production-profile dist; runtime/loopback flags and all artifact bytes remain unchanged.'
      : 'Explicit fixture native build flags only; no public activation or deployed-origin acceptance.',
    ...(existingArtifactMode ? ['Loopback HTTPS uses a temporary selfsigned certificate trusted only by this Playwright context; not public-PKI/deployed-origin acceptance.'] : []),
    'Actual public headless and visual entries share WorkbenchSession and the native controller/compiler/Worker.',
    'No source/emission/source-map/project/artifact/result body is retained in the JSON report.',
    'Scientific comparison normalizes only declared issued evaluation/route/cost IDs and their exact lineage references; scientific hashes and source evidence remain exact.',
    'Loaded-package proof comes from actual Rollup module inventories matched to requested chunk content hashes, including Workers; distribution filenames alone are insufficient.',
  ],
};
const save = () => {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * 1024 * 1024);
  mkdirSync('headless-evidence', { recursive: true }); writeFileSync('headless-evidence/report.json', text);
};
const pass = name => { report.checks.push({ name, state: 'passed' }); save(); };
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function normalize(rows) {
  const identities = new Map();
  for (const row of rows) {
    const subject = row.specimenId;
    assert.equal(typeof subject, 'string');
    assert.match(row.id, /^evaluation:/); assert.match(row.routeId, /^route:/); assert.match(row.cost.id, /^cost:/);
    assert.equal(row.cost.routeId, row.routeId);
    for (const [value, role] of [[row.id, 'evaluation'], [row.routeId, 'route'], [row.cost.id, 'cost']]) {
      assert.ok(!identities.has(value)); identities.set(value, 'issued:' + role + ':' + subject);
    }
  }
  const visit = value => {
    if (typeof value === 'string') return identities.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return rows.map(visit).sort((a, b) => a.specimenId.localeCompare(b.specimenId));
}
function firstDifference(a, b, location = '$') {
  if (a === b) return undefined;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return location;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const key of keys) {
    if (!Object.hasOwn(a, key) || !Object.hasOwn(b, key)) return location + '.' + key;
    const result = firstDifference(a[key], b[key], location + '.' + key);
    if (result) return result;
  }
  return undefined;
}
function loadedInventory(directory, scriptURLs, workerURLs, baseURL, inventoryFile = 'headless-module-inventory.json') {
  report.phase = 'loaded-inventory-read';
  const filename = path.join(directory, inventoryFile);
  const bytes = readFileSync(filename), inventory = JSON.parse(bytes);
  report.inventoryMetadata = { context: path.basename(directory), bytes: bytes.length, chunks: inventory.chunks.length,
    requestedScripts: scriptURLs.size, requestedWorkers: workerURLs.size, schema: inventory.schema,
    sourceCommitMatches: inventory.sourceCommit === process.env.GITHUB_SHA };
  save();
  assert.equal(inventory.sourceCommit, process.env.GITHUB_SHA);
  const prefix = new URL(baseURL).pathname;
  const chunks = [];
  for (const address of new Set([...scriptURLs, ...workerURLs])) {
    report.phase = 'loaded-chunk-identity';
    const url = new URL(address);
    assert.equal(url.origin, new URL(baseURL).origin); assert.ok(url.pathname.startsWith(prefix));
    const relative = decodeURIComponent(url.pathname.slice(prefix.length));
    assert.ok(relative.split('/').every(part => part && part !== '..' && part !== '.'));
    const hash = sha256(readFileSync(path.join(directory, relative)));
    const records = inventory.chunks.filter(chunk => chunk.codeSHA256 === hash);
    const named = inventory.chunks.filter(chunk => chunk.file === relative);
    report.receiptCheck = { pathSHA256: sha256(relative), actualCodeSHA256: hash,
      matchingHashRecords: records.length, matchingNameRecords: named.length,
      namedCodeSHA256: named.map(item => item.codeSHA256).filter(value => /^[a-f0-9]{64}$/.test(value)).slice(0, 8),
      namedGenerateSHA256: named.map(item => item.generateCodeSHA256).filter(value => /^[a-f0-9]{64}$/.test(value ?? '')).slice(0, 8) };
    save();
    assert.ok(records.length > 0, 'Loaded chunk lacks an exact actual-module receipt');
    if (existingArtifactMode) assert.ok(records.every(record => Array.isArray(record.writtenFiles)
      && record.writtenFiles.some(file => file.path === relative && file.sha256 === hash)));
    const modules = new Map(records.flatMap(chunk => chunk.modules).map(item => [item.idSHA256, item]));
    chunks.push({ path: relative, sha256: hash, modules: [...modules.values()] });
  }
  const packages = [...new Set(chunks.flatMap(chunk => chunk.modules.map(item => item.packageName).filter(Boolean)))].sort();
  return { inventorySHA256: sha256(bytes), chunks, packages, workers: new Set(workerURLs).size };
}
function assertMinimal(inventory) {
  const forbidden = new Set(['react', 'react-dom', 'scheduler', 'monaco-editor', '3dmol', 'cytoscape', 'chart.js', '@tanstack/react-table']);
  assert.deepEqual(inventory.packages.filter(name => forbidden.has(name)), []);
  assert.ok(inventory.chunks.every(chunk => chunk.modules.every(module => !module.path
    || !/apps\/web\/src\/(?:main|scientific-views|scientific-table|crystal-view|automation-console)\.tsx$/.test(module.path))));
}
function observePage(page) {
  const scripts = new Set(), workers = new Set(), packs = new Set();
  page.on('response', response => { const address = response.url();
    if (new URL(address).pathname.endsWith('.js')) scripts.add(address);
    if (new URL(address).pathname.includes('/data-packs/')) packs.add(address);
  });
  page.on('worker', worker => { workers.add(worker.url()); });
  return { scripts, workers, packs };
}
async function closeHeadless(page) {
  await page.getByRole('button', { name: 'Close session', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'closed');
  assert.equal(await page.evaluate(() => window.crystalDeveloper === undefined), true);
}
async function beginActiveRun(page, suffix) {
  const result = await page.evaluate(async suffix => {
    const api = window.crystalDeveloper;
    const current = await api.getSource(), input = await api.getInputs();
    const source = await api.setSource({ expectedRevision: current.revision,
      source: 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{await ctx.log({level:"info",message:"headless-active-ready"});while(true){}}\n' });
    const submitted = await api.submitRun({ sourceRevision: source.revision, inputRevision: input.revision,
      idempotencyKey: 'headless-active:' + suffix, mode: 'headless' });
    const deadline = performance.now() + 30000;
    while (performance.now() < deadline) {
      const run = await api.getRun({ runId: submitted.runId });
      if (run.state === 'running') {
        const page = await api.readEvents({ runId: submitted.runId, after: 0, limit: 128 });
        if (Array.isArray(page.events) && page.events.some(event => event && typeof event === 'object'
          && event.type === 'log' && event.payload?.message === 'headless-active-ready')) return true;
      }
      if (['failed', 'cancelled', 'timed_out', 'succeeded'].includes(run.state)) return false;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return false;
  }, suffix);
  assert.equal(result, true);
  const deadline = Date.now() + 3000;
  while (page.workers().length === 0 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(page.workers().length > 0);
}
async function drained(page) {
  const deadline = Date.now() + 10000;
  while (page.workers().length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(page.workers().length, 0);
}
async function execute(page, source, mode, suffix) {
  return page.evaluate(async ({ source, mode, suffix }) => {
    const api = window.crystalDeveloper;
    if (!api) return { ok: false, phase: 'FACADE', code: 'UNAVAILABLE' };
    let phase = 'SOURCE';
    try {
      const current = await api.getSource(), input = await api.getInputs();
      const snapshot = await api.setSource({ expectedRevision: current.revision, source });
      if (snapshot.source !== source) return { ok: false, phase, code: 'SOURCE_MISMATCH' };
      phase = 'SUBMIT';
      const submitted = await api.submitRun({ sourceRevision: snapshot.revision, inputRevision: input.revision,
        idempotencyKey: 'headless-comparison:' + suffix, mode });
      phase = 'POLL';
      const deadline = performance.now() + 120000;
      let run;
      do {
        run = await api.getRun({ runId: submitted.runId });
        if (['succeeded', 'failed', 'cancelled', 'timed_out'].includes(run.state)) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      } while (performance.now() < deadline);
      if (run.state !== 'succeeded') return { ok: false, phase, code: run.terminalReason?.code ?? 'RUN_FAILED' };
      phase = 'ARTIFACTS';
      const rows = [];
      const evaluation = run.artifacts.find(item => item.name === 'evaluations');
      if (evaluation) {
        let offset = 0, more;
        do {
          const page = await api.readArtifact({ runId: run.runId, artifactId: evaluation.id, offset, limit: 1000 });
          rows.push(...page.rows); offset += page.rows.length; more = page.truncated;
        } while (more);
      }
      const readJson = async artifact => {
        let offset = 0, text = '';
        for (let part = 0; part < 2500; part++) {
          const page = await api.readArtifact({ runId: run.runId, artifactId: artifact.id, offset, limit: 1000 });
          const chunk = page.rows[0];
          if (chunk?.format !== 'json-text' || typeof chunk.text !== 'string' || typeof chunk.nextOffset !== 'number') throw new Error('FORMAT');
          text += chunk.text;
          if (!page.truncated) return JSON.parse(text);
          if (chunk.nextOffset <= offset) throw new Error('CURSOR'); offset = chunk.nextOffset;
        }
        throw new Error('BOUND');
      };
      const descriptors = [];
      for (const artifact of run.artifacts.filter(item => item.kind === 'view')) descriptors.push(await readJson(artifact));
      const acknowledgement = run.artifacts.find(item => item.name === 'view-ack');
      return { ok: true, sourceHash: snapshot.hash, sourceRevision: snapshot.revision,
        inputHash: input.hash, inputRevision: input.revision, rows, descriptors,
        ...(acknowledgement ? { ack: await readJson(acknowledgement) } : {}) };
    } catch (error) {
      const code = error && typeof error === 'object' && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code) ? error.code : 'UNCLASSIFIED';
      return { ok: false, phase, code };
    }
  }, { source, mode, suffix });
}

try {
  report.phase = 'guards'; assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.ok(process.argv.slice(2).every(argument => argument === '--existing-artifact') && process.argv.slice(2).length <= 1);
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  report.phase = 'strict';
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'], baseUrl: process.cwd(),
    paths: Object.fromEntries(['colors', 'GLViewer', 'GLShape', 'Label', 'specs', 'GLModel', 'WebGL', 'WebGL/*'].map(name => [name, ['node_modules/3dmol/build/types/' + name]])) };
  const programs = [
    ts.createProgram(['apps/web/headless/main.ts'], { ...common, types: ['vite/client'] }),
    ts.createProgram(['apps/web/src/main.tsx'], { ...common, jsx: ts.JsxEmit.ReactJSX, types: ['vite/client', 'react', 'react-dom'] }),
    ts.createProgram(['apps/headless/src/r1-runtime.worker.ts', 'tests/runtime/build-assets.d.ts'], {
      ...common, types: [], lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.webworker.d.ts'] }),
  ];
  report.typeDiagnostics = programs.flatMap(program => ts.getPreEmitDiagnostics(program)).slice(0, 100).map(item => ({
    code: item.code, file: item.file?.fileName,
    ...(item.file && item.start !== undefined ? (() => { const p = item.file.getLineAndCharacterOfPosition(item.start); return { line: p.line + 1, column: p.character + 1 }; })() : {}),
  }));
  save(); assert.deepEqual(report.typeDiagnostics, []); pass('Strict actual headless/visual/Worker source');
  if (!existingArtifactMode) {
    process.env.HEADLESS_FIXTURE_ENABLED = 'false'; report.phase = 'disabled-build';
    await withHostedBrowser({ configFile: 'headless-fixture/vite.config.mjs', dist: '.headless-disabled-dist', port: 4193,
      report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
      report.phase = 'disabled-output-path'; save();
      assert.ok(existsSync('.headless-disabled-dist/headless/index.html'));
      const page = await context.newPage(), requests = observePage(page);
      try {
        report.phase = 'disabled-navigation'; save();
        await page.goto(url + 'headless/?profile=r1&enabled=true');
        await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'unavailable');
        report.phase = 'disabled-startup-guards';
        const facadeMissing = await page.evaluate(() => window.crystalDeveloper === undefined);
        report.disabledStartup = { facadeMissing, workers: requests.workers.size, packs: requests.packs.size, scripts: requests.scripts.size };
        save(); assert.equal(facadeMissing, true);
        assert.equal(requests.workers.size, 0); assert.equal(requests.packs.size, 0);
        report.disabled = loadedInventory('.headless-disabled-dist', requests.scripts, requests.workers, url);
        report.phase = 'disabled-module-package-guards'; save();
        assertMinimal(report.disabled); assert.deepEqual(report.disabled.packages, []);
        pass('Disabled native flag loads no session/science/dependency/Worker/pack');
        await closeHeadless(page); pass('Disabled page cleanup is idempotent and owned');
      } finally { await page.close(); }
    });
    process.env.HEADLESS_FIXTURE_ENABLED = 'true';
  } else {
    report.phase = 'exact-production-bindings';
    const read = filename => JSON.parse(readFileSync(filename, 'utf8'));
    const buildReport = read('release-evidence/report.json');
    const releaseBytes = readFileSync('dist/release.json'), inventoryBytes = readFileSync('dist/asset-inventory.json');
    const expected = { repository: process.env.GITHUB_REPOSITORY, ref: process.env.GITHUB_REF, commit: process.env.GITHUB_SHA,
      runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT, releaseId: buildReport.releaseId,
      releaseSHA256: buildReport.releaseSHA256, inventorySHA256: buildReport.inventorySHA256,
      lockSHA256: sha256(readFileSync('package-lock.json')), base: '/crystal-developer/', toolchain: buildReport.toolchain };
    const { release, inventory } = assertReleaseBinding({ releaseBytes, inventoryBytes }, expected);
    assert.equal(buildReport.state, 'packaged-awaiting-existing-artifact-tests');
    assert.equal(sha256(readFileSync('dist/release-inputs.json')), release.inputs.sha256);
    const inputs = read('dist/release-inputs.json');
    assert.equal(inputs.build.builds, 1); assert.equal(inputs.build.nativeProfile.r1Enabled, true);
    assert.equal(inputs.build.nativeProfile.allowLoopbackTestOrigin, false);
    assert.equal(release.moduleInventory.path, enabledModuleInventory);
    const moduleBytes = readFileSync(path.join('dist', enabledModuleInventory));
    assert.equal(sha256(moduleBytes), release.moduleInventory.sha256);
    assert.equal(sha256(moduleBytes), buildReport.moduleInventorySHA256);
    assert.equal(inventory.files.find(file => file.path === enabledModuleInventory)?.sha256, release.moduleInventory.sha256);
    const modules = JSON.parse(moduleBytes);
    assert.equal(modules.kind, 'production-release-module-inventory');
    assert.equal(modules.releaseId, release.releaseId); assert.equal(modules.sourceCommit, process.env.GITHUB_SHA);
    for (const key of ['repository', 'ref', 'commit', 'workflowRunId', 'workflowRunAttempt']) assert.equal(modules.source[key], release.source[key]);
    report.productionBinding = { releaseId: release.releaseId, releaseSHA256: sha256(releaseBytes),
      inventorySHA256: sha256(inventoryBytes), moduleInventorySHA256: sha256(moduleBytes),
      builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false };
    pass('Exact single production build and unchanged native HTTPS flags are hash bound');
  }
  report.phase = 'enabled-equivalence';
  const reference = readFileSync('tests/contracts/r1-reference.ts', 'utf8');
  assert.equal(sha256(reference), JSON.parse(readFileSync('tests/contracts/r1-reference.json', 'utf8')).scriptSha256);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  await withHostedBrowser({ configFile: existingArtifactMode ? undefined : 'headless-fixture/vite.config.mjs', dist: enabledDirectory, port: 4194,
    existingArtifact: existingArtifactMode, secureFixture: existingArtifactMode,
    report, save, metadataOnlyErrors: true }, async ({ context, url }) => {
    assert.ok(existsSync(path.join(enabledDirectory, 'headless/index.html')));
    assert.ok(existsSync(path.join(enabledDirectory, 'index.html'))); pass('Actual Vite output contains both intended HTML entries');
    if (existingArtifactMode) {
      const actual = report.assets.filter(file => file.path !== 'asset-inventory.json').map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      const inventory = JSON.parse(readFileSync('dist/asset-inventory.json', 'utf8'));
      const expected = inventory.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      assert.deepEqual(actual, expected);
    }
    const headless = await context.newPage(), visual = await context.newPage();
    const headlessRequests = observePage(headless), visualRequests = observePage(visual);
    try {
      await headless.goto(url + 'headless/'); await headless.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready');
      await visual.goto(url + '?profile=r1&mode=monaco'); await visual.waitForFunction(() => Boolean(window.crystalDeveloper));
      const expectedCSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
      const observedCSP = {};
      for (const [name, page] of [['headless', headless], ['visual', visual]]) {
        const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
        assert.equal(policy, expectedCSP); observedCSP[name] = policy;
      }
      report.observedMetaCSP = observedCSP;
      assert.equal(await headless.evaluate(() => document.querySelectorAll('canvas,.monaco-editor').length), 0);
      assert.equal(await headless.evaluate(() => window.crystalDeveloper.getRun({ runId: 'run:never-started' }).then(() => false, error => error.code === 'RUN_NOT_FOUND')), true);
      pass('Minimal entry installs the public facade without an automatic study or renderer');
      // Align actual document revision counters through public CAS operations,
      // rather than normalizing away a source-revision mismatch.
      const revisions = await Promise.all([headless, visual].map(page => page.evaluate(() => window.crystalDeveloper.getSource().then(value => value.revision))));
      const target = Math.max(...revisions) + 2;
      for (const page of [headless, visual]) await page.evaluate(async target => {
        const api = window.crystalDeveloper; let source = await api.getSource();
        while (source.revision < target - 1) source = await api.setSource({ expectedRevision: source.revision, source: '// bounded revision alignment ' + source.revision });
      }, target);
      const a = await execute(headless, reference, 'headless', 'reference');
      const b = await execute(visual, reference, 'visual', 'reference');
      for (const [name, value] of [['headless', a], ['visual', b]]) {
        if (!value.ok) report.nativeFailure = { mode: name, phase: value.phase, code: value.code };
        assert.equal(value.ok, true);
        assert.equal(value.sourceHash, sha256(reference)); assert.equal(value.rows.length, 2);
        assert.ok(value.rows.every(validators.validateEvaluationRow));
        assert.ok(value.rows.every(row => row.properties.conditions.temperature.value === 500
          && row.properties.conditions.temperature.unit === 'K' && row.properties.conditions.form === 'dense-polycrystalline-pellet'
          && row.provenance.origin === 'synthetic_fixture' && row.cost.completeness === 'scenario_total'));
      }
      assert.equal(a.sourceRevision, b.sourceRevision); assert.equal(a.inputRevision, b.inputRevision); assert.equal(a.inputHash, b.inputHash);
      const normalizedA = normalize(a.rows), normalizedB = normalize(b.rows);
      const difference = firstDifference(normalizedA, normalizedB);
      if (difference) report.comparisonDifference = /^[A-Za-z0-9_$.[\]-]{1,512}$/.test(difference) ? difference : 'withheld-field-path';
      assert.equal(difference, undefined);
      report.equivalence = { sourceHash: a.sourceHash, inputHash: a.inputHash, sourceRevision: a.sourceRevision,
        inputRevision: a.inputRevision, scientificRows: a.rows.length, scientificDataSHA256: sha256(canonical(normalizedA)),
        headlessDescriptorKinds: a.descriptors.map(item => item.kind).sort(), visualDescriptorKinds: b.descriptors.map(item => item.kind).sort() };
      pass('Exact original reference agrees on all normalized scientific fields/conditions/provenance/hashes');
      assert.ok(a.descriptors.length > 0 && a.descriptors.every(item => item.renderStatus === 'not_requested'));
      assert.ok(b.descriptors.every(item => item.renderStatus === 'pending'));
      pass('Headless descriptors are successful data outputs with rendering not requested');
      const ackSource = 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{const ack=await ctx.view.table({id:"ack-table",data:{rows:[{id:"row:ack",value:"1.00000000000000000001"}]}});await ctx.output.json({name:"view-ack",value:ack});}\n';
      const ackA = await execute(headless, ackSource, 'headless', 'ack'), ackB = await execute(visual, ackSource, 'visual', 'ack');
      assert.equal(ackA.ok, true); assert.equal(ackB.ok, true);
      assert.equal(ackA.ack.renderStatus, 'not_requested'); assert.equal(ackB.ack.renderStatus, 'pending');
      pass('Actual SDK view acknowledgements distinguish headless presentation without science failure');
      report.headlessLoaded = loadedInventory(enabledDirectory, headlessRequests.scripts, headlessRequests.workers, url, enabledModuleInventory);
      assertMinimal(report.headlessLoaded); assert.ok(report.headlessLoaded.workers >= 2);
      const visualInventory = loadedInventory(enabledDirectory, visualRequests.scripts, visualRequests.workers, url, enabledModuleInventory);
      assert.ok(visualInventory.packages.includes('react') && visualInventory.packages.includes('monaco-editor'));
      report.visualLoaded = { inventorySHA256: visualInventory.inventorySHA256, chunks: visualInventory.chunks.length,
        workers: visualInventory.workers, packages: visualInventory.packages };
      pass('Loaded main/Worker module receipts exclude all graphical packages from actual headless execution');
      report.phase = 'active-close';
      await beginActiveRun(headless, 'close');
      await closeHeadless(headless); await drained(headless);
      pass('Explicit close removes facade and drains actual active compiler/VM/session resources');
      report.phase = 'pagehide-disposal';
      await headless.goto(url + 'headless/');
      await headless.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready');
      await beginActiveRun(headless, 'pagehide');
      const oldWorkers = headless.workers();
      const workerClosures = oldWorkers.map(worker => worker.waitForEvent('close', { timeout: 10000 }));
      await headless.goto(url + 'headless/?reopened=1');
      await Promise.all(workerClosures);
      await headless.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready');
      assert.equal(await headless.evaluate(() => document.querySelectorAll('canvas,.monaco-editor').length), 0);
      await closeHeadless(headless); await drained(headless);
      report.headlessLoaded = loadedInventory(enabledDirectory, headlessRequests.scripts, headlessRequests.workers, url, enabledModuleInventory);
      assertMinimal(report.headlessLoaded);
      pass('Pagehide closes old active Workers and a fresh inert session can reopen');
      await visual.evaluate(() => window.crystalWorkbench.dispose());
    } finally {
      await headless.close().catch(error => report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')));
      await visual.close().catch(error => report.cleanupFailures.push(browserErrorMetadata(error, 'cleanup')));
    }
  });
  assert.deepEqual(report.cleanupFailures, []);
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha256(readFileSync(file))]));
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = browserErrorMetadata(error); process.exitCode = 1;
  const directory = existingArtifactMode ? 'dist' : process.env.HEADLESS_FIXTURE_ENABLED === 'true' ? '.headless-enabled-dist' : '.headless-disabled-dist';
  const filename = path.join(directory, existingArtifactMode ? enabledModuleInventory : 'headless-module-inventory.json');
  try {
    if (existsSync(filename)) {
      const bytes = readFileSync(filename);
      if (bytes.length <= 4 * 1024 * 1024) {
        const metadata = JSON.parse(bytes);
        if (Array.isArray(metadata.finalMainBindings)) report.finalWriteBindings = {
          count: metadata.finalMainBindings.length,
          mismatches: metadata.finalMainBindings.filter(item => item.codeSHA256 !== item.writtenSHA256).slice(0, 8).map(item => ({
            pathSHA256: sha256(String(item.file)), codeSHA256: /^[a-f0-9]{64}$/.test(item.codeSHA256) ? item.codeSHA256 : null,
            writtenSHA256: /^[a-f0-9]{64}$/.test(item.writtenSHA256) ? item.writtenSHA256 : null,
            writtenBytes: Number.isSafeInteger(item.writtenBytes) ? item.writtenBytes : null,
          })),
        };
      }
    }
  } catch { report.receiptDiagnosticsUnavailable = true; }
}
save();
