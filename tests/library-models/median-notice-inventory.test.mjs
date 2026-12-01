import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readPackageEvidence, readmeRelevantText } from '../../scripts/collect-median-quickselect-notice.mjs';

const packageVersion = '1.0.1';
const integrity = 'sha512-/QL9ptNuLsdA68qO+2o10TKCyu621zwwTFdLvtu8rzRNKsn8zvuGoq/vDxECPyELFG8wu+BpyoMR9BnsJqfVZQ==';
const tarball = 'https://registry.npmjs.org/median-quickselect/-/median-quickselect-1.0.1.tgz';

function fixture() {
  const temporary = mkdtempSync(path.join(tmpdir(), 'median-notice-fixture-'));
  const dependencyDirectory = path.join(temporary, 'node_modules');
  const packageRoot = path.join(dependencyDirectory, 'median-quickselect');
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(path.join(packageRoot, 'package.json'), JSON.stringify({ name: 'median-quickselect', version: packageVersion, license: 'ISC', main: 'index.js' }));
  const inventory = {
    packages: [{ name: 'median-quickselect', version: packageVersion, integrity, location: 'node_modules/median-quickselect' }],
    registryPackages: [{ name: 'median-quickselect', version: packageVersion, integrity, tarball, license: 'ISC', installHooks: [], deprecated: false }]
  };
  return { temporary, packageRoot, dependencyDirectory, inventory };
}

test('retains notice text and leading comment only, filters README code', () => {
  const f = fixture();
  try {
    const notice = 'Copyright Example Authors\nPermission terms retained as found.';
    writeFileSync(path.join(f.packageRoot, 'LICENSE'), notice);
    writeFileSync(path.join(f.packageRoot, 'index.js'), `/*\n * Copyright Example Authors\n * Permission terms retained as found.\n */\nconst executableBody = true;\n`);
    writeFileSync(path.join(f.packageRoot, 'README.md'), [
      'This project is a port of an earlier implementation.', '',
      '```js', 'const fenced = "SPDX-License-Identifier";', '```', '',
      "import { value } from 'source'; // license mention", '',
      'The notice is in `require(\'source\')` form only in this inline example.', '',
      'The port includes this inline code `module.exports = require("x")`.', '',
      '~~~js', 'function fencedNotice() { /* copyright */ }', '~~~'
    ].join('\n'));
    const result = readPackageEvidence(f.dependencyDirectory, f.inventory);
    assert.equal(result.packageJson.version, packageVersion);
    assert.equal(result.packageJson.gitHead, null);
    assert.equal(result.standaloneNotices.files[0].text, notice);
    assert.equal(result.sourceHeaderCandidates.declaredMain.state, 'found');
    assert.match(result.sourceHeaderCandidates.declaredMain.text, /Copyright Example Authors/);
    assert.doesNotMatch(result.sourceHeaderCandidates.declaredMain.text, /executableBody/);
    assert.match(result.readme.relevantText, /port of an earlier implementation/);
    assert.doesNotMatch(result.readme.relevantText, /const fenced|import \{|require\(|module\.exports|fencedNotice/);
  } finally { rmSync(f.temporary, { recursive: true, force: true }); }
});

test('does not mistake code or a later source comment for a notice', () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.packageRoot, 'index.js'), 'const source = 1;\n// Copyright text after executable code\n');
    writeFileSync(path.join(f.packageRoot, 'README.md'), [
      "import { source } from 'code'; // copyright mention", '',
      'const license = "ISC";', '', '```text', 'Copyright in fenced code', '```'
    ].join('\n'));
    const result = readPackageEvidence(f.dependencyDirectory, f.inventory);
    assert.equal(result.standaloneNotices.standaloneNoticeFilesFound, 0);
    assert.equal(result.standaloneNotices.noticeTextFound, false);
    assert.equal(result.sourceHeaderCandidates.declaredMain.state, 'no-license-like-leading-comment');
    assert.equal(result.readme.relevantText, null);
  } finally { rmSync(f.temporary, { recursive: true, force: true }); }
});

test('README excerpt ignores misleading substring matches and executable-looking lines', () => {
  const text = [
    'The project has good transport support.', '',
    'The source is adapted from an earlier work.', '',
    'module.exports = require("license-data");', '',
    'Copyright attribution is described in prose.'
  ].join('\n');
  const excerpt = readmeRelevantText(text);
  assert.doesNotMatch(excerpt, /transport support|module\.exports/);
  assert.match(excerpt, /adapted from an earlier work/);
  assert.match(excerpt, /Copyright attribution/);
});
