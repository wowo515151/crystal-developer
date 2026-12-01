import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { assertImplementedScripts, requiredScripts } from './workflow-readiness.mjs';

const read = name => readFileSync(new URL('../.github/workflows/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const workflows = { bootstrap: read('bootstrap.yml'), validation: read('validate.yml'), release: read('release.yml') };
const allWorkflows = Object.fromEntries(readdirSync(new URL('../.github/workflows/', import.meta.url))
  .filter(name => name.endsWith('.yml')).map(name => [name, read(name)]));
function job(text, name) {
  const start = text.indexOf('\n  ' + name + ':\n');
  assert.ok(start >= 0, 'job missing: ' + name);
  const after = text.slice(start + 1);
  const next = after.slice(1).search(/^  [a-z][a-z_]*:\n/m);
  return next < 0 ? after : after.slice(0, next + 1);
}

test('every workflow gates executable jobs on the standing hosted authorization', () => {
  for (const [name, text] of Object.entries(allWorkflows)) {
    assert.doesNotMatch(text, /self-hosted|pull_request_target|workflow_run:/, name);
    assert.match(text, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/, name);
    for (const [, action, pin] of text.matchAll(/uses: ([^\s]+)@([^\s]+)/g)) {
      assert.ok(action.startsWith('actions/'), 'unreviewed action publisher');
      assert.match(pin, /^[a-f0-9]{40}$/, 'mutable action pin');
    }
    assert.doesNotMatch(text, /secrets\.|secrets: inherit|--if-present|\|\|\s*true|continue-on-error: true/);
    assert.doesNotMatch(text, /--ignore-extension|NPM_CONFIG_IGNORE_EXTENSION/);
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
      if (lines[index].trimStart().startsWith('npm ')) assert.match(lines[index - 1].trim(), /^node scripts\/(?:bootstrap-policy\.mjs guard|workflow-readiness\.mjs preinstall)$/, 'npm command lacks preceding native acquisition/root extension guard');
    }
    const checkouts = text.split(/uses: actions\/checkout@/).slice(1);
    for (const checkout of checkouts) assert.match(checkout.split(/\n      - /)[0], /persist-credentials: false/);
  }
});

test('R0 Pages upload follows one production build and exact existing-artifact verification', () => {
  const build = job(read('r0-release.yml'), 'build');
  assert.match(build, /contents: read/); assert.doesNotMatch(build, /(?:contents|pages|id-token): write|environment:/);
  const production = build.indexOf('node scripts/build-release.mjs');
  const browser = build.indexOf('node scripts/check-vertical.mjs --existing-artifact');
  const verify = build.indexOf('node scripts/verify-release.mjs');
  const upload = build.indexOf('uses: actions/upload-pages-artifact@');
  assert.ok(production >= 0 && browser > production && verify > browser && upload > verify);
  assert.equal(build.match(/node scripts\/build-release\.mjs/g)?.length, 1);
  assert.doesNotMatch(build.slice(build.lastIndexOf('      - name:', upload)), /if: always\(\)|continue-on-error/);
  const deploy = job(read('r0-release.yml'), 'deploy'), verifyJob = job(read('r0-release.yml'), 'verify');
  assert.match(deploy, /needs: build/); assert.match(deploy, /needs\.build\.result == 'success'/);
  assert.match(deploy, /needs\.build\.outputs\.pages_artifact_id != ''/);
  assert.match(deploy, /pages: write/); assert.match(deploy, /id-token: write/);
  assert.doesNotMatch(deploy, /run:|checkout|setup-node|npm |node |contents: write/);
  assert.equal([...deploy.matchAll(/^      - /gm)].length, 1);
  assert.match(verifyJob, /needs: \[build, deploy\]/); assert.match(verifyJob, /contents: read/);
  assert.doesNotMatch(verifyJob, /(?:pages|id-token|contents): write|environment:/);
  assert.match(verifyJob, /EXPECTED_PAGES_ARTIFACT_ID:/); assert.match(verifyJob, /node scripts\/check-deployed\.mjs/);
});

test('ordinary PR validation has no write/deploy permissions and no event-data shell interpolation', () => {
  const text = workflows.validation;
  assert.match(text, /on:\n  pull_request:/);
  assert.match(text, /permissions: \{\}/);
  const validate = job(text, 'validate');
  assert.match(validate, /contents: read/);
  assert.doesNotMatch(validate, /(?:contents|pages|id-token|actions|pull-requests): write/);
  assert.doesNotMatch(validate, /actions\/(?:deploy-pages|upload-pages-artifact)|environment:/);
  assert.doesNotMatch(validate, /run:.*\$\{\{|\$\{\{\s*github\.event\./);
  assert.match(validate, /npm ci --ignore-scripts/);
});

test('R1 publication is explicit and cannot skip exact production headless verification', () => {
  const text = read('r0-release.yml'), build = job(text, 'build');
  assert.match(text, /profile:\n\s+description: Native release profile\n\s+type: choice\n\s+required: true\n\s+default: r0\n\s+options:\n\s+- r0\n\s+- r1/);
  assert.match(build, /RELEASE_R1_ENABLED: \$\{\{ inputs\.profile == 'r1' && 'true' \|\| 'false' \}\}/);
  const production = build.indexOf('node scripts/build-release.mjs');
  const exactR1 = build.indexOf('node scripts/check-headless.mjs --existing-artifact');
  const binding = build.indexOf('node scripts/verify-release.mjs');
  const upload = build.indexOf('uses: actions/upload-pages-artifact@');
  assert.ok(production >= 0 && exactR1 > production && binding > exactR1 && upload > binding);
  assert.match(build.slice(build.lastIndexOf('      - name:', exactR1), exactR1), /if: inputs\.profile == 'r1'/);
  assert.match(build, /headless-evidence\/report\.json/);
});

test('trusted build is manual default-branch only, bounded, read-only and contains required checks', () => {
  const text = workflows.release;
  assert.match(text, /on:\n  workflow_dispatch:/);
  const build = job(text, 'build');
  assert.match(build, /github\.event_name == 'workflow_dispatch'/);
  assert.match(build, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(build, /vars\.CAMPAIGN_DEPLOYMENT_HOLD != 'true'/);
  assert.match(build, /timeout-minutes: 60/);
  assert.match(build, /contents: read/);
  assert.doesNotMatch(build, /(?:contents|pages|id-token|actions|pull-requests): write|environment:/);
  for (const script of requiredScripts.release) assert.ok(build.includes('npm run ' + script), script + ' not run');
  assert.match(build, /git diff --exit-code/);
  assert.match(build, /npm ci --ignore-scripts/);
});

test('R1 actual-origin verification follows the full R0 gate in publication and read-only retry', () => {
  for (const [text, condition] of [[job(read('r0-release.yml'), 'verify'), "inputs.profile == 'r1'"],
    [job(read('published-verification.yml'), 'verify'), "env.VERIFIED_PUBLICATION_R1 == 'true'"]]) {
    const r0 = text.indexOf('node scripts/check-deployed.mjs');
    const r1 = text.indexOf('node scripts/check-r1-deployed.mjs');
    assert.ok(r0 >= 0 && r1 > r0);
    assert.ok(text.slice(text.lastIndexOf('      - name:', r1), r1).includes('if: ' + condition));
    assert.match(text, /r1-deployed-evidence\/report\.json/);
    assert.doesNotMatch(text, /(?:pages|id-token|contents): write|environment:|build-release\.mjs|deploy-pages@/);
  }
});

test('Pages deploy consumes the current successful trusted run and executes no project code', () => {
  const deploy = job(workflows.release, 'deploy');
  assert.match(deploy, /needs: build/);
  assert.match(deploy, /needs\.build\.result == 'success'/);
  assert.match(deploy, /needs\.build\.outputs\.pages_artifact_id != ''/);
  assert.match(deploy, /github\.event_name == 'workflow_dispatch'/);
  assert.match(deploy, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/);
  assert.match(deploy, /pages: write/);
  assert.match(deploy, /id-token: write/);
  assert.match(deploy, /name: github-pages/);
  assert.match(deploy, /artifact_name: github-pages/);
  assert.equal([...deploy.matchAll(/^      - /gm)].length, 1, 'deploy must have only the official deployment step');
  assert.doesNotMatch(deploy, /run:|actions\/checkout|setup-node|npm |node |contents: write|download-artifact/);
});

test('deployed verification is a separate read-only job bound to URL, commit and build identities', () => {
  const verify = job(workflows.release, 'verify');
  assert.match(verify, /needs: \[build, deploy\]/);
  assert.match(verify, /needs\.deploy\.result == 'success'/);
  assert.match(verify, /contents: read/);
  assert.doesNotMatch(verify, /(?:contents|pages|id-token|actions): write|environment:/);
  for (const key of ['PAGES_URL', 'EXPECTED_SOURCE_COMMIT', 'EXPECTED_SOURCE_REPOSITORY', 'EXPECTED_WORKFLOW_RUN_ID', 'EXPECTED_PAGES_ARTIFACT_ID', 'EXPECTED_EVIDENCE_ARTIFACT_ID', 'EXPECTED_EVIDENCE_ARTIFACT_DIGEST']) {
    assert.match(verify, new RegExp('      ' + key + ':'));
  }
  assert.match(verify, /npm run test:deployed/);
  assert.match(verify, /path: deployed-evidence\//);
});

test('workflow readiness refuses current absent application commands and scaffold success', () => {
  const absent = { scripts: {} };
  assert.throws(() => assertImplementedScripts(absent, 'release'), /Required checks are unimplemented/);
  const scripts = Object.fromEntries(requiredScripts.release.map(name => [name, 'node real-check.mjs']));
  assertImplementedScripts({ scripts }, 'release');
  for (const command of ['true', 'echo TODO', 'exit 0', 'npm run missing --if-present', 'node fake.mjs || true']) {
    assert.throws(() => assertImplementedScripts({ scripts: { ...scripts, 'test:core': command } }, 'release'), /placeholder|silently skipped/);
  }
});
