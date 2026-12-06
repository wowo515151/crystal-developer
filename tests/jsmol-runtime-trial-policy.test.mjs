import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/jsmol-runtime-trial.yml', import.meta.url), 'utf8');
const stage = readFileSync(new URL('../scripts/jsmol-stage-runtime.py', import.meta.url), 'utf8');
const page = readFileSync(new URL('../scripts/jsmol-trial.html', import.meta.url), 'utf8');
const pageScript = readFileSync(new URL('../scripts/jsmol-trial.mjs', import.meta.url), 'utf8');
const observer = readFileSync(new URL('../scripts/jsmol-csp-observer.js', import.meta.url), 'utf8');
const runner = readFileSync(new URL('../scripts/jsmol-runtime-trial.mjs', import.meta.url), 'utf8');

test('JSmol runtime workflow is manual, default-branch and hosted-authorization gated', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.ok(workflow.includes("github.ref == format('refs/heads/{0}', github.event.repository.default_branch)"));
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /npm ci --ignore-scripts/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /install --with-deps chrome/u);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/u);
  assert.doesNotMatch(workflow, /push:|pull_request:|schedule:/u);
  assert.match(workflow, /jsmol-runtime-trial\.json/u);
  assert.doesNotMatch(workflow, /runtime\/\*\*|jmol-16\.5\.7-binary\.zip|jsmol\.zip/u);
});

test('JSmol staging pins the exact hosted-inspected archive and contains extraction paths', () => {
  assert.match(stage, /a561bda7751c82e1a4e1979e107bfa72ceb3fc744658cd729b270ba30c8be982/u);
  assert.match(stage, /82_995_324/u);
  assert.match(stage, /publishedChecksumValidated": False/u);
  assert.match(stage, /MAX_ARCHIVE_BYTES/u);
  assert.match(stage, /MAX_FILES_STAGED/u);
  assert.match(stage, /J2S_DATA_SUFFIXES/u);
  assert.match(stage, /forcefield_resources/u);
  assert.match(stage, /PurePosixPath/u);
  assert.match(stage, /destination\.open\("xb"\)/u);
  assert.match(stage, /GITHUB_ACTIONS/u);
  assert.match(stage, /HOSTED_EXECUTION_AUTHORIZED/u);
  assert.match(stage, /full original license|fullOriginalTextStaged/u);
  assert.doesNotMatch(stage, /extractall\s*\(/u);
});

test('JSmol trial page uses the existing script CSP and accepts only fixed first-party commands', () => {
  assert.match(page, /script-src 'self' 'wasm-unsafe-eval'/u);
  assert.doesNotMatch(page, /script-src[^;]*'unsafe-eval'/u);
  assert.doesNotMatch(page, /script-src[^;]*'unsafe-inline'/u);
  assert.match(page, /jsmol-trial\.mjs/u);
  assert.ok(page.indexOf('jsmol-csp-observer.js') < page.indexOf('runtime/JSmol.min.js'));
  assert.match(stage, /jsmol-csp-observer\.js/u);
  assert.match(observer, /securitypolicyviolation/u);
  assert.match(pageScript, /load DATA "model water_trial"/u);
  assert.match(pageScript, /set forcefield "MMFF"/u);
  assert.match(pageScript, /minimize steps 250/u);
  assert.match(pageScript, /getPropertyAsArray\(applet, 'atomInfo'/u);
  assert.match(pageScript, /_minimizationEnergy/u);
  assert.doesNotMatch(pageScript, /textarea|input\.value|eval\s*\(|new Function/u);
  assert.match(pageScript, /45_000/u);
  assert.match(pageScript, /value === null \|\| value === undefined \|\| typeof value === 'boolean'/u);
  assert.match(pageScript, /Jmol\.setDocument\(0\)/u);
  assert.match(pageScript, /const applet = Jmol\.getApplet\('jsmolTrialApplet', info\)/u);
  assert.match(pageScript, /Jmol\.getAppletHtml\(applet\)/u);
  assert.match(pageScript, /initializationDiagnostics\.initializationPhase = 'get-applet-html'/u);
  assert.match(pageScript, /typeofApplet/u);
  assert.match(pageScript, /typeofMarkup/u);
  assert.match(pageScript, /markupLength/u);
  assert.match(pageScript, /window\.onJSmolReady = onJSmolReady/u);
  assert.match(pageScript, /function inspectAppletMarkup\(markup\)/u);
  assert.match(pageScript, /document\.createElement\('template'\)/u);
  assert.match(pageScript, /template\.content\.querySelectorAll/u);
  assert.doesNotMatch(pageScript, /new DOMParser/u);
  assert.match(pageScript, /initializationDiagnostics/u);
  assert.match(observer, /effectiveDirective/u);
  assert.match(observer, /sameOriginSourcePath/u);
  assert.match(runner, /function initializationSummary\(value\)/u);
  assert.match(runner, /safeCodes\.includes\(value\.errorCode\)/u);
  assert.match(runner, /phases\.includes\(value\.initializationPhase\)/u);
});

test('browser runner blocks network and retains bounded JSON plus optional image only', () => {
  assert.match(runner, /route\.abort\('blockedbyclient'\)/u);
  assert.match(runner, /MAX_TRIAL_WAIT_MS = 60_000/u);
  assert.match(runner, /MAX_JSON_BYTES = 48_000/u);
  assert.match(runner, /MAX_PNG_BYTES = 8 \* 1024 \* 1024/u);
  assert.match(runner, /EXPECTED_HASH/u);
  assert.match(runner, /publishedChecksumValidated: false/u);
  assert.match(runner, /STRICT_CSP_VIOLATION/u);
  assert.match(runner, /existing strict CSP blocked a JSmol script or required operation/u);
  assert.match(runner, /process\.exitCode = 1/u);
  assert.match(runner, /missingAssets/u);
  assert.match(runner, /channel \}\)/u);
  assert.doesNotMatch(runner, /uploadArtifact|GITHUB_TOKEN|fetch\s*\(/u);
});

test('stager and runner agree on the staged root/page and report bounded failure phases', () => {
  assert.match(stage, /destination = workspace \/ "dist" \/ "jsmol-trial"/u);
  assert.match(stage, /write_member\(destination_root, filename, source\.read_bytes\(\)\)/u);
  assert.match(runner, /const SITE = path\.resolve\('dist\/jsmol-trial'\)/u);
  assert.match(runner, /path\.join\(SITE, 'jsmol-trial\.html'\)/u);
  assert.match(runner, /trialPhase = 'stage-manifest'/u);
  assert.match(runner, /trialPhase = 'copied-page-policy'/u);
  assert.match(runner, /trialPhase = 'server-setup'/u);
  assert.match(runner, /trialPhase = 'chrome-launch'/u);
  assert.match(runner, /trialPhase = 'browser-trial'/u);
  assert.match(runner, /function relativeErrorPath\(error\)/u);
  assert.ok(runner.indexOf('mkdirSync(OUT, { recursive: true })') < runner.indexOf('writeFileSync(IMAGE, png)'));
  assert.match(runner, /const missingPath = relativeErrorPath\(error\)/u);
  assert.doesNotMatch(runner, /failureMessage: error\.message/u);
});
