import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertHostedEnvironment, inventoryInstalled } from './acquisition.mjs';

test('acquisition refuses workstation, self-hosted and non-Linux execution', () => {
  const valid = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux' };
  assertHostedEnvironment(valid);
  for (const env of [{}, { ...valid, GITHUB_ACTIONS: 'false' }, { ...valid, RUNNER_ENVIRONMENT: 'self-hosted' }, { ...valid, RUNNER_OS: 'Windows' }]) {
    assert.throws(() => assertHostedEnvironment(env));
  }
});

test('installed inventory rejects lock mismatch and retains only licensing text', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'crystal-acquisition-policy-'));
  try {
    const root = path.join(base, 'source');
    const packageRoot = path.join(root, 'node_modules/example');
    const evidence = path.join(base, 'evidence');
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'example', version: '1.2.3', license: 'MIT' }));
    writeFileSync(path.join(packageRoot, 'LICENSE'), 'Synthetic first-party license fixture.\n');
    writeFileSync(path.join(packageRoot, 'NOTICE.txt'), 'Synthetic notice.\n');
    writeFileSync(path.join(packageRoot, 'LICENSE.cjs'), 'must not be copied as executable source');
    writeFileSync(path.join(packageRoot, 'index.js'), 'must not be copied as executable source');
    const locked = { packages: { 'node_modules/example': { version: '1.2.3', integrity: 'synthetic-only' }, 'node_modules/optional': { version: '1.0.0', optional: true } } };
    const output = inventoryInstalled(locked, root, evidence);
    assert.equal(output.inventory[0].version, '1.2.3');
    assert.equal(output.inventory[0].licenses.length, 2);
    assert.equal(output.inventory[0].licenseTextStatus, 'retained');
    assert.equal(output.inventory[1].state, 'optional-not-installed');
    assert.deepEqual(readdirSync(path.join(evidence, 'licenses/node_modules/example')).sort(), ['LICENSE.txt', 'NOTICE.txt.txt']);
    assert.equal(readFileSync(path.join(evidence, 'licenses/node_modules/example/LICENSE.txt'), 'utf8'), 'Synthetic first-party license fixture.\n');
    locked.packages['node_modules/example'].version = '1.2.4';
    assert.throws(() => inventoryInstalled(locked, root, evidence), /installed version differs/);
    delete locked.packages['node_modules/optional'].optional;
    locked.packages['node_modules/example'].version = '1.2.3';
    assert.throws(() => inventoryInstalled(locked, root, evidence), /missing required installed/);
  } finally {
    assert.ok(base.startsWith(path.join(tmpdir(), 'crystal-acquisition-policy-')));
    rmSync(base, { recursive: true, force: true });
  }
});

test('acquisition workflow has bounded read-only hosted authority and report-only artifact', () => {
  const workflow = readFileSync(new URL('../.github/workflows/acquisition.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/);
  assert.match(workflow, /timeout-minutes: 20/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/);
  assert.doesNotMatch(workflow, /--ignore-extension|NPM_CONFIG_IGNORE_EXTENSION/);
  assert.match(workflow, /path: acquisition-evidence\//);
  assert.doesNotMatch(workflow, /(?:contents|pages|id-token|actions): write|self-hosted|secrets\.|pull_request_target|workflow_run:/);
  for (const [, pin] of workflow.matchAll(/uses: [^\s]+@([^\s]+)/g)) assert.match(pin, /^[a-f0-9]{40}$/);
});

test('missing native license uses only the reviewed version, integrity and source bytes', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'crystal-acquisition-license-'));
  try {
    const root = path.join(base, 'source');
    for (const name of ['binding', 'parent']) {
      const directory = path.join(root, 'node_modules', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', license: 'MIT' }));
    }
    const license = 'Original fixture license.\n';
    writeFileSync(path.join(root, 'node_modules/parent/LICENSE'), license);
    writeFileSync(path.join(root, 'node_modules/parent/THIRD-PARTY-LICENSE'), 'Other fixture notices.\n');
    const lock = { packages: Object.fromEntries(['binding', 'parent'].map(name => ['node_modules/' + name, { version: '1.0.0', integrity: 'fixture-integrity' }])) };
    const review = { targetLocation: 'node_modules/binding', targetVersion: '1.0.0', targetIntegrity: 'fixture-integrity', sourceLocation: 'node_modules/parent', sourceVersion: '1.0.0', sourceLicenseSHA256: createHash('sha256').update(license).digest('hex') };
    const result = inventoryInstalled(lock, root, path.join(base, 'evidence'), [review]);
    assert.equal(result.inventory[0].licenseTextStatus, 'retained-from-reviewed-upstream');
    assert.equal(result.inventory[0].licenses.length, 2, 'third-party license list must also be retained');
    for (const changed of [{ targetVersion: '2.0.0' }, { targetIntegrity: 'other' }, { sourceLicenseSHA256: '0'.repeat(64) }]) {
      assert.throws(() => inventoryInstalled(lock, root, path.join(base, 'evidence'), [{ ...review, ...changed }]));
    }
  } finally {
    assert.ok(base.startsWith(path.join(tmpdir(), 'crystal-acquisition-license-')));
    rmSync(base, { recursive: true, force: true });
  }
});
