import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest, validateLock, assertNoRootExtensions } from './bootstrap-policy.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');
const out = 'acquisition-evidence';
const scratch = '.acquisition';
const stateFile = path.join(out, 'report.json');
const limits = { licenseBytes: 1024 * 1024, totalLicenseBytes: 64 * 1024 * 1024 };
const licenseName = /^(?:licen[cs]e|notice|copying|copyright|third[-_]?party[-_]?(?:notices?|licen[cs]es?))(?:[._-].*)?$/i;
const codeExtension = /\.(?:[cm]?js|[cm]?ts|tsx|jsx|py|sh|bat|cmd|ps1|exe|dll|wasm|so|dylib)$/i;

export function assertHostedEnvironment(env = process.env) {
  assert.equal(env.GITHUB_ACTIONS, 'true', 'dependency execution is restricted to GitHub Actions');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted', 'self-hosted and workstation execution are forbidden');
  assert.equal(env.RUNNER_OS, 'Linux', 'this acquisition profile requires hosted Linux');
}
function confined(root, relative) {
  assert.equal(typeof relative, 'string');
  assert.ok(relative && !relative.includes('\\') && !path.posix.isAbsolute(relative));
  assert.ok(relative.split('/').every(part => part && part !== '..' && part !== '.'));
  const full = path.resolve(root, relative);
  const resolvedRoot = realpathSync(root);
  const resolved = realpathSync(full);
  assert.ok(resolved.startsWith(resolvedRoot + path.sep), 'path escapes installed package root');
  return full;
}
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));
function writeReport(report) {
  mkdirSync(out, { recursive: true });
  writeFileSync(stateFile, JSON.stringify(report, null, 2) + '\n');
}
function report() { return json(stateFile); }

export function inventoryInstalled(lock, root, evidenceRoot, reviewedSources = []) {
  const inventory = [];
  let totalBytes = 0;
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (!location || entry.link || !location.includes('node_modules/')) continue;
    const target = path.join(root, location);
    if (!existsSync(target)) {
      assert.ok(entry.optional, 'missing required installed package: ' + location);
      inventory.push({ location, version: entry.version, state: 'optional-not-installed' });
      continue;
    }
    const packageRoot = confined(root, location);
    assert.ok(lstatSync(packageRoot).isDirectory() && !lstatSync(packageRoot).isSymbolicLink(), 'package root must be ordinary directory');
    const metadataPath = confined(packageRoot, 'package.json');
    const bytes = readFileSync(metadataPath);
    assert.ok(bytes.length <= 1024 * 1024, 'oversized package metadata');
    const metadata = JSON.parse(bytes);
    assert.equal(metadata.version, entry.version, 'installed version differs from committed lock: ' + location);
    const expectedName = entry.name ?? location.slice(location.lastIndexOf('node_modules/') + 'node_modules/'.length);
    assert.equal(metadata.name, expectedName, 'installed name differs from committed lock: ' + location);
    const licenses = [];
    const candidates = readdirSync(packageRoot, { withFileTypes: true }).filter(item => licenseName.test(item.name));
    for (const candidate of candidates) {
      assert.ok(!candidate.isSymbolicLink(), 'license link refused');
      const collect = (relative, depth = 0) => {
        assert.ok(depth <= 3, 'license directory depth exceeded');
        const filename = confined(packageRoot, relative);
        const stat = lstatSync(filename);
        assert.ok(!stat.isSymbolicLink(), 'license symlink refused');
        if (stat.isDirectory()) {
          for (const child of readdirSync(filename, { withFileTypes: true })) collect(relative + '/' + child.name, depth + 1);
          return;
        }
        assert.ok(stat.isFile(), 'license must be ordinary text');
        if (codeExtension.test(relative)) return;
        assert.ok(stat.size <= limits.licenseBytes, 'license size limit');
        const content = readFileSync(filename);
        assert.ok(!content.includes(0), 'binary data refused in text evidence');
        totalBytes += content.length;
        assert.ok(totalBytes <= limits.totalLicenseBytes, 'total license evidence limit');
        const outputRelative = 'licenses/' + location + '/' + relative + '.txt';
        const destination = path.join(evidenceRoot, outputRelative);
        mkdirSync(path.dirname(destination), { recursive: true });
        writeFileSync(destination, content);
        licenses.push({ installedPath: location + '/' + relative, evidencePath: outputRelative, sha256: sha256(content), bytes: content.length });
      };
      collect(candidate.name);
    }
    inventory.push({
      location, name: metadata.name, version: metadata.version, state: 'installed',
      metadataSHA256: sha256(bytes), lockedIntegrity: entry.integrity, resolved: entry.resolved,
      declaredLicense: metadata.license ?? entry.license ?? 'UNKNOWN',
      installScripts: Object.keys(metadata.scripts ?? {}).filter(name => ['preinstall', 'install', 'postinstall', 'prepare'].includes(name)),
      licenses, licenseTextStatus: licenses.length ? 'retained' : 'missing_requires_review'
    });
  }
  for (const item of inventory.filter(value => value.licenseTextStatus === 'missing_requires_review')) {
    const review = reviewedSources.find(value => value.targetLocation === item.location);
    if (!review) continue;
    assert.equal(item.version, review.targetVersion, 'reviewed license target version changed');
    assert.equal(item.lockedIntegrity, review.targetIntegrity, 'reviewed license target integrity changed');
    const source = inventory.find(value => value.location === review.sourceLocation);
    assert.ok(source && source.state === 'installed', 'reviewed license source not installed');
    assert.equal(source.version, review.sourceVersion, 'reviewed license source version changed');
    assert.equal(source.declaredLicense, item.declaredLicense, 'reviewed license identities differ');
    assert.ok(source.licenses.some(value => value.sha256 === review.sourceLicenseSHA256), 'reviewed license source bytes changed');
    item.licenses = source.licenses;
    item.licenseTextStatus = 'retained-from-reviewed-upstream';
    item.reviewedLicenseSource = review;
  }
  return { inventory, retainedLicenseBytes: totalBytes };
}

function browserPackageMetadata() {
  const root = path.resolve('node_modules/monaco-editor');
  const metadata = json(path.join(root, 'package.json'));
  const candidates = [];
  const declarations = [];
  let visited = 0;
  const walk = (relative, depth = 0) => {
    if (!existsSync(path.join(root, relative))) return;
    assert.ok(depth <= 12, 'Monaco metadata depth limit');
    const filename = confined(root, relative);
    assert.ok(!lstatSync(filename).isSymbolicLink(), 'Monaco metadata symlink refused');
    for (const entry of readdirSync(filename, { withFileTypes: true })) {
      visited++; assert.ok(visited <= 6000, 'Monaco metadata inventory limit');
      const item = relative + '/' + entry.name;
      assert.ok(!entry.isSymbolicLink(), 'Monaco metadata symlink refused');
      if (entry.isDirectory()) walk(item, depth + 1);
      else {
        if (/worker/i.test(entry.name)) candidates.push(item);
        if (entry.name.endsWith('.d.ts') && item.includes('typescript')) {
          const declaration = readFileSync(confined(root, item), 'utf8');
          assert.ok(declaration.length <= 2 * 1024 * 1024, 'declaration size limit');
          const names = ['typescriptVersion', 'getTypeScriptWorker', 'typescriptDefaults'].filter(name => declaration.includes(name));
          if (names.length) declarations.push({ path: item, names });
        }
      }
    }
  };
  walk('esm/vs/languages/features/typescript');
  walk('esm/vs/editor');
  const variant = json('node_modules/@jitl/quickjs-wasmfile-release-sync/package.json');
  return {
    monaco: { version: metadata.version, exports: metadata.exports, candidateWorkerFiles: candidates.slice(0, 100), publicDeclarationNames: declarations, entrypointSelection: 'filesystem metadata only; browser worker imports and version parity require CD-006' },
    quickjsVariant: { version: variant.version, exports: variant.exports }
  };
}

function execute(label, program, args, options = {}) {
  if (program === 'npm') {
    assertNoRootExtensions(process.cwd(), options.env ?? process.env);
    if (options.cwd) assertNoRootExtensions(options.cwd, options.env ?? process.env);
  }
  const data = report();
  data.attempts.push({ label, startedAt: new Date().toISOString(), command: [program, ...args], state: 'running' });
  writeReport(data);
  const started = Date.now();
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, ...options });
  const updated = report();
  Object.assign(updated.attempts.at(-1), {
    finishedAt: new Date().toISOString(), elapsedMs: Date.now() - started,
    exitCode: result.status, signal: result.signal, state: result.status === 0 ? 'succeeded' : 'failed',
    stdoutSHA256: sha256(result.stdout ?? ''), stderrSHA256: sha256(result.stderr ?? ''),
    diagnosticTail: ((result.stdout ?? '') + '\n' + (result.stderr ?? '')).slice(-6000),
    spawnError: result.error?.message
  });
  writeReport(updated);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}
function success(result, label) { assert.equal(result.status, 0, label + ' failed; see retained acquisition report'); }
function unchangedInputs() {
  const data = report();
  assert.equal(sha256(readFileSync('package-lock.json')), data.lockSHA256, 'committed lock changed');
  assert.equal(sha256(readFileSync('package.json')), data.manifestSHA256, 'manifest changed');
}
async function probes() {
  const observations = {};
  const retainPartial = () => { const data = report(); data.probes = observations; writeReport(data); };
  const react = await import('react');
  const reactDOMServer = await import('react-dom/server');
  assert.equal(reactDOMServer.renderToStaticMarkup(react.createElement('p', null, 'probe')), '<p>probe</p>');
  observations.react = { rendered: '<p>probe</p>' };
  const tsNamespace = await import('typescript');
  const ts = tsNamespace.default ?? tsNamespace;
  assert.equal(ts.version, '5.9.3');
  assert.equal(typeof ts.createProgram, 'function');
  const emission = ts.transpileModule('export const answer: number = 42;', { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  assert.match(emission, /answer = 42/);
  observations.typescript = { version: ts.version, javaScriptCompilerAPI: true, emission, semanticParity: 'not_tested_in_acquisition' };
  const vfs = await import('@typescript/vfs');
  assert.equal(typeof vfs.createVirtualTypeScriptEnvironment, 'function');
  observations.vfs = { import: 'passed' };
  const [core, variant] = await Promise.all([import('quickjs-emscripten-core'), import('@jitl/quickjs-wasmfile-release-sync')]);
  const quickjs = await core.newQuickJSWASMModuleFromVariant(variant.default);
  const context = quickjs.newContext();
  try {
    const value = context.unwrapResult(context.evalCode('6 * 7'));
    try { assert.equal(context.dump(value), 42); } finally { value.dispose(); }
  } finally { context.dispose(); }
  observations.quickjs = { variant: '@jitl/quickjs-wasmfile-release-sync', value: 42, actualWASMInstantiated: true, scope: 'Node only; browser URLs/lifecycle not tested' };
  retainPartial();
  for (const name of ['cytoscape', 'chart.js', '@tanstack/react-table', 'dexie', '@jridgewell/trace-mapping', 'vitest/node']) {
    const module = await import(name);
    assert.ok(Object.keys(module).length > 0, 'empty imported module: ' + name);
    observations[name] = { import: 'passed', behavior: 'not_asserted' };
  }
  const { default: Fraction } = await import('fraction.js');
  assert.equal(new Fraction(1, 3).add(new Fraction(2, 3)).toFraction(), '1');
  observations.fraction = { exactOneThirdPlusTwoThirds: '1' };
  const { default: Decimal } = await import('decimal.js');
  assert.equal(new Decimal('0.1').plus('0.2').toString(), '0.3');
  observations.decimal = { sum: '0.3' };
  const fflate = await import('fflate');
  const raw = new TextEncoder().encode('acquisition probe');
  assert.equal(new TextDecoder().decode(fflate.unzlibSync(fflate.zlibSync(raw))), 'acquisition probe');
  observations.fflate = { roundTrip: 'passed' };
  const { default: Ajv } = await import('ajv');
  const validate = new Ajv().compile({ type: 'integer' });
  assert.equal(validate(42), true); assert.equal(validate('42'), false);
  observations.ajv = { primitiveValidation: 'passed' };
  const schemaToTypeScript = await import('json-schema-to-typescript');
  assert.match(await schemaToTypeScript.compile({ type: 'object', properties: { answer: { type: 'number' } }, required: ['answer'], additionalProperties: false }, 'Probe'), /answer: number/);
  observations.schemaTypes = { compile: 'passed' };
  retainPartial();
  const vite = await import('vite');
  const reactPlugin = await import('@vitejs/plugin-react');
  mkdirSync(scratch, { recursive: true });
  const entry = path.resolve(scratch, 'probe-entry.ts');
  writeFileSync(entry, 'export const answer: number = 42;\n');
  const output = await vite.build({ configFile: false, plugins: [reactPlugin.default()], build: { write: false, lib: { entry, formats: ['es'] }, minify: false } });
  const chunks = (Array.isArray(output) ? output : [output]).flatMap(item => item.output ?? []);
  assert.ok(chunks.some(item => item.type === 'chunk' && item.code.includes('42')), 'Vite emitted no probe chunk');
  observations.vite = { version: vite.version, reactPlugin: 'loaded', build: 'passed', artifactRetained: false };
  observations.browserOnlyPackages = { '3dmol': 'metadata/license only; actual-browser integration pending CD-006', 'monaco-editor': 'metadata/license only; distributed worker compiler parity pending CD-006' };
  return observations;
}
async function hookFixture() {
  const base = path.resolve(scratch, 'hook-fixture');
  const dependency = path.join(base, 'package');
  const consumer = path.join(base, 'consumer');
  mkdirSync(dependency, { recursive: true }); mkdirSync(consumer, { recursive: true });
  writeFileSync(path.join(dependency, 'package.json'), JSON.stringify({ name: 'crystal-unapproved-hook-fixture', version: '1.0.0', license: 'MIT', scripts: { install: 'node marker.cjs' } }));
  writeFileSync(path.join(dependency, 'marker.cjs'), "require('node:fs').writeFileSync(process.env.CRYSTAL_HOOK_MARKER, 'unexpected execution');\n");
  success(execute('fixture-pack-first-party', 'npm', ['pack', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], { cwd: dependency }), 'fixture pack');
  writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'crystal-hook-policy-fixture', version: '1.0.0', private: true, license: 'MIT', allowScripts: {}, dependencies: { 'crystal-unapproved-hook-fixture': 'file:../package/crystal-unapproved-hook-fixture-1.0.0.tgz' } }));
  writeFileSync(path.join(consumer, '.npmrc'), 'strict-allow-scripts=true\naudit=false\nfund=false\n');
  success(execute('fixture-lock-first-party', 'npm', ['install', '--package-lock-only', '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], { cwd: consumer }), 'fixture lock');
  const marker = path.join(base, 'hook-ran.txt');
  const env = { ...process.env, NPM_CONFIG_IGNORE_SCRIPTS: 'false', NPM_CONFIG_STRICT_ALLOW_SCRIPTS: 'true', CRYSTAL_HOOK_MARKER: marker };
  delete env.NPM_CONFIG_ALLOW_SCRIPTS;
  const result = execute('fixture-strict-denial', 'npm', ['ci', '--ignore-scripts=false', '--strict-allow-scripts', '--offline', '--no-audit', '--no-fund'], { cwd: consumer, env });
  assert.notEqual(result.status, 0, 'unapproved hook was accepted');
  assert.ok(!existsSync(marker), 'unapproved hook executed');
  assert.match((result.stdout ?? '') + (result.stderr ?? ''), /allowScripts|unapproved|not approved|install.script/i, 'failure did not identify script policy');
  return { denied: true, markerAbsent: true, exitCode: result.status, scope: 'safe first-party package fixture only; all acquisition hooks remained disabled' };
}
async function main(command) {
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  if (command === 'preflight') {
    mkdirSync(out, { recursive: true });
    const data = {
      schema: 1, kind: 'hosted-acquisition-report', startedAt: new Date().toISOString(), state: 'running',
      sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
      workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
      runner: { label: 'ubuntu-24.04', imageOS: process.env.ImageOS, imageVersion: process.env.ImageVersion, architecture: process.arch },
      tools: { node: process.version }, attempts: [], limitations: ['Acquisition probes do not establish browser integration, semantic compiler parity, sandbox security, scientific correctness or complete shipped-license compliance.']
    };
    writeReport(data);
    assert.equal(process.version, 'v24.22.3');
    const npm = execute('npm-version', 'npm', ['--version']);
    success(npm, 'npm version'); assert.equal(npm.stdout.trim(), '11.19.1');
    const manifest = validateManifest(json('package.json'));
    validateLock(json('package-lock.json'), manifest);
    assert.ok(!existsSync('node_modules'), 'acquisition must start without an installed tree');
    success(execute('committed-lock-check', 'git', ['ls-files', '--error-unmatch', 'package-lock.json']), 'committed lock check');
    const updated = report();
    updated.tools.npm = npm.stdout.trim();
    updated.lockSHA256 = sha256(readFileSync('package-lock.json'));
    updated.manifestSHA256 = sha256(readFileSync('package.json'));
    updated.installPolicy = json('policy/install-scripts.json');
    writeReport(updated);
    return;
  }
  unchangedInputs();
  if (command === 'install') success(execute('clean-npm-ci', 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']), 'clean npm ci');
  else if (command === 'verify') {
    const data = report();
    Object.assign(data, inventoryInstalled(json('package-lock.json'), process.cwd(), path.resolve(out), json('policy/license-sources.json').reviews));
    data.browserPackageMetadata = browserPackageMetadata();
    data.missingLicenseTexts = data.inventory.filter(item => item.licenseTextStatus === 'missing_requires_review').map(item => item.location);
    writeReport(data);
    assert.equal(data.missingLicenseTexts.length, 0, 'installed license texts missing; explicit review required');
  } else if (command === 'probes') {
    const data = report(); data.probes = await probes(); writeReport(data);
  } else if (command === 'hook-fixture') {
    const observation = await hookFixture(); const data = report(); data.strictHookFixture = observation; writeReport(data);
  } else if (command === 'browser-install') {
    success(execute('hosted-chromium-provisioning', 'node', ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium']), 'browser provisioning');
  } else if (command === 'browser-probe') {
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto('about:blank');
      assert.equal(await page.evaluate(() => 6 * 7), 42);
      const data = report(); data.browser = { engine: 'chromium', version: browser.version(), actualLaunch: true, scope: 'blank browser provisioning probe; no application integration claimed' }; writeReport(data);
    } finally { await browser.close(); }
  } else if (command === 'finish') {
    const data = report();
    assert.ok(data.inventory && data.probes && data.strictHookFixture?.denied && data.browser?.actualLaunch, 'required acquisition evidence absent');
    data.state = 'succeeded'; data.finishedAt = new Date().toISOString(); data.elapsedMs = Date.parse(data.finishedAt) - Date.parse(data.startedAt); writeReport(data);
  } else throw new Error('Unknown acquisition stage');
  unchangedInputs();
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv[2]).catch(error => {
    if (existsSync(stateFile)) { const data = report(); data.state = 'failed'; data.failure = { stage: process.argv[2], message: error.message, at: new Date().toISOString() }; writeReport(data); }
    console.error(error); process.exitCode = 1;
  });
}
