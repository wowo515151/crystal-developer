import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateManifest, validateLock, snapshotManifests, assertNoRootExtensions } from './bootstrap-policy.mjs';

const manifest = () => ({
  name: '@crystal/workspace', version: '0.1.0', private: true, license: 'MIT',
  packageManager: 'npm@11.19.1', dependencies: { typescript: '5.9.3' }
});
const lock = () => ({
  lockfileVersion: 3,
  packages: {
    '': { dependencies: { typescript: '5.9.3' } },
    'node_modules/typescript': {
      version: '5.9.3', resolved: 'https://registry.npmjs.org/typescript/-/typescript-5.9.3.tgz',
      integrity: `sha512-${Buffer.alloc(64, 0x41).toString('base64')}`, license: 'Apache-2.0'
    }
  }
});

test('root extension guard permits absence and refuses files, environment overrides and project settings', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'crystal-extension-guard-'));
  try {
    assertNoRootExtensions(base, {});
    writeFileSync(path.join(base, '.npmrc'), '# extension-file=comment-only\n; extension-file=also-comment\nignore-scripts=true\n');
    assertNoRootExtensions(base, {});
    for (const filename of ['.npm-extension.mjs', '.npm-extension.cjs', '.npm-extension.js']) {
      const target = path.join(base, filename);
      writeFileSync(target, 'synthetic fixture text; never executed');
      assert.throws(() => assertNoRootExtensions(base, {}), /root extension files/);
      rmSync(target);
    }
    for (const key of ['NPM_CONFIG_EXTENSION_FILE', 'npm_config_extension_file', 'NpM_ConFig_ExTension_File', 'npm_config_extension-file']) {
      assert.throws(() => assertNoRootExtensions(base, { [key]: '' }), /environment settings/);
    }
    for (const key of ['extension-file', 'EXTENSION-FILE', 'extension_file', '"extension-file"', 'extension-file[]', '"extension-file[]"']) {
      writeFileSync(path.join(base, '.npmrc'), key + '=\n');
      assert.throws(() => assertNoRootExtensions(base, {}), /project settings/);
    }
  } finally {
    assert.ok(base.startsWith(path.join(tmpdir(), 'crystal-extension-guard-')));
    rmSync(base, { recursive: true, force: true });
  }
});

test('manifest admits exact registry versions and refuses ranges and arbitrary source execution paths', () => {
  validateManifest(manifest());
  for (const version of ['latest', '^5.9.3', '~5.9.3', 'file:../outside', 'git+https://example.com/x', 'https://example.com/tool.tgz']) {
    const input = manifest(); input.dependencies.typescript = version;
    assert.throws(() => validateManifest(input), /exact registry/);
  }
});

test('manifest permits only the exact Monaco DOMPurify security override', () => {
  validateManifest(manifest());
  const scoped = manifest();
  scoped.overrides = { 'monaco-editor': { dompurify: '3.5.1' } };
  validateManifest(scoped);

  for (const overrides of [
    { 'monaco-editor': { dompurify: '3.5.0' } },
    { 'monaco-editor': { dompurify: '3.5.1', marked: '14.0.0' } },
    { dompurify: '3.5.1' },
    { 'monaco-editor': { dompurify: 'https://registry.npmjs.org/dompurify/-/dompurify-3.5.1.tgz' } },
    { 'monaco-editor': { dompurify: 'file:../outside' } }
  ]) {
    const input = manifest(); input.overrides = overrides;
    assert.throws(() => validateManifest(input), /exact reviewed Monaco DOMPurify security override/);
  }
});

test('lock inventory keeps third-party license and reports install hook metadata as review input', () => {
  const input = lock(); input.packages['node_modules/typescript'].hasInstallScript = true;
  const items = validateLock(input, manifest());
  assert.equal(items.length, 1);
  assert.equal(items[0].license, 'Apache-2.0');
  assert.equal(items[0].hasInstallScript, true);
});

test('lock cannot silently resolve a different direct version or arbitrary remote source', () => {
  const mismatch = lock(); mismatch.packages[''].dependencies.typescript = '7.0.2';
  assert.throws(() => validateLock(mismatch, manifest()), /differs/);
  const substituted = lock(); substituted.packages['node_modules/typescript'].version = '7.0.2';
  assert.throws(() => validateLock(substituted, manifest()), /locked direct version/);
  const absent = lock(); delete absent.packages['node_modules/typescript'];
  assert.throws(() => validateLock(absent, manifest()), /direct registry dependency missing/);
  const shortDigest = lock(); shortDigest.packages['node_modules/typescript'].integrity = 'sha512-QUJDRA==';
  assert.throws(() => validateLock(shortDigest, manifest()), /64-byte digest/);
  for (const resolved of ['http://registry.npmjs.org/pkg.tgz', 'https://registry.npmjs.org.evil.example/pkg.tgz', 'https://user:secret@registry.npmjs.org/pkg.tgz', 'file:///tmp/pkg.tgz']) {
    const input = lock(); input.packages['node_modules/typescript'].resolved = resolved;
    assert.throws(() => validateLock(input, manifest()));
  }
  const missing = lock(); delete missing.packages['node_modules/typescript'].integrity;
  assert.throws(() => validateLock(missing, manifest()));
});

test('lock rejects escaped package paths and escaping or dangling local links', () => {
  for (const location of ['../outside', '/absolute', 'node_modules/../escape', 'node_modules\\evil']) {
    const input = lock(); input.packages[location] = input.packages['node_modules/typescript'];
    assert.throws(() => validateLock(input, manifest()), /unsafe package path/);
  }
  for (const resolved of ['../outside', '/absolute', 'packages/missing']) {
    const input = lock(); input.packages['node_modules/local'] = { link: true, resolved };
    assert.throws(() => validateLock(input, manifest()));
  }
});

test('workspace manifest snapshot detects changed source without reading node_modules', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'crystal-manifest-test-'));
  try {
    writeFileSync(path.join(base, 'package.json'), JSON.stringify(manifest()));
    mkdirSync(path.join(base, 'packages', 'compiler'), { recursive: true });
    writeFileSync(path.join(base, 'packages', 'compiler', 'package.json'), '{"name":"@crystal/compiler","license":"MIT"}');
    mkdirSync(path.join(base, 'packages', 'compiler', 'node_modules'), { recursive: true });
    writeFileSync(path.join(base, 'packages', 'compiler', 'node_modules', 'package.json'), 'must not parse');
    const before = snapshotManifests(base);
    assert.deepEqual(Object.keys(before).sort(), ['package.json', 'packages/compiler/package.json']);
    writeFileSync(path.join(base, 'packages', 'compiler', 'package.json'), '{"name":"@crystal/compiler","license":"MIT","version":"0.1.1"}');
    assert.notDeepEqual(snapshotManifests(base), before);
  } finally {
    assert.ok(base.startsWith(path.join(tmpdir(), 'crystal-manifest-test-')));
    rmSync(base, { recursive: true, force: true });
  }
});

test('manual-only workflow keeps installation isolated from repository and deployment writes', () => {
  const workflow = readFileSync(new URL('../.github/workflows/bootstrap.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /contents: read/);
  assert.doesNotMatch(workflow, /contents: write|pages: write|id-token: write|self-hosted|pull_request_target|workflow_run/);
  assert.match(workflow, /--package-lock-only --ignore-scripts/);
  const actions = [...workflow.matchAll(/uses: ([^\s]+)@([^\s]+)/g)];
  assert.equal(actions.length, 3);
  for (const [, , commit] of actions) assert.match(commit, /^[a-f0-9]{40}$/);
});
