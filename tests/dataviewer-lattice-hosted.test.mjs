import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checker = readFileSync(path.join(root, 'scripts/check-lattice-electronic.mjs'), 'utf8');
const baselineChecker = readFileSync(path.join(root, 'scripts/check-dataviewer.mjs'), 'utf8');
const app = readFileSync(path.join(root, 'dataviewer/app.mjs'), 'utf8');
const style = readFileSync(path.join(root, 'dataviewer/style.css'), 'utf8');
const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-pages.yml'), 'utf8');
const providerFixtures = readFileSync(path.join(root, 'scripts/dataviewer-provider-fixtures.mjs'), 'utf8');
const liveProbe = readFileSync(path.join(root, 'scripts/check-pubchem-live-ui.mjs'), 'utf8');

test('hosted guard runs before Playwright import and refuses workstation execution', () => {
  const guard = checker.indexOf('assertHostedEnvironment();');
  const browserImport = checker.indexOf("await import('playwright')");
  assert.ok(guard >= 0 && browserImport > guard, 'host environment guard must precede dynamic Playwright import');
  assert.doesNotMatch(checker.slice(0, guard), /playwright/u, 'Playwright must not be loaded before the hosted guard');
  const result = spawnSync(process.execPath, ['scripts/check-lattice-electronic.mjs'], {
    cwd: root,
    env: { ...process.env, GITHUB_ACTIONS: 'false', RUNNER_ENVIRONMENT: '', RUNNER_OS: '' },
    encoding: 'utf8', timeout: 10_000,
  });
  assert.notEqual(result.status, 0, 'workstation invocation must be denied');
  assert.match(result.stderr, /dependency execution is restricted to GitHub Actions/u);
  assert.doesNotMatch(result.stderr, /Cannot find package ['"]playwright/u, 'guard must stop before browser dependency loading');
});

test('new result selection clears a stale failure before the current load is awaited', () => {
  const selectStart = app.indexOf('async function selectResult(');
  const selectCatch = app.indexOf('} catch (error) {', selectStart);
  assert.ok(selectStart >= 0 && selectCatch > selectStart);
  const start = app.slice(selectStart, selectCatch);
  assert.match(start, /el\.searchStatus\.textContent\s*=\s*`Loading \$\{resultLabel\(summary\)\}…`[\s\S]*?setState\('loading'/u,
    'the prior Load failed message must be replaced synchronously when a new record selection starts');
  assert.match(checker, /const loadSettled = state\?\.status !== 'loading' && \(overlay\?\.hidden \|\| !overlay\?\.querySelector\('\.spinner'\)\)[\s\S]*?if \(loadSettled && \/\^\(\?:Load failed/u,
    'failure handling must ignore stale status during a load and treat a hidden overlay as settled even if it retains spinner markup');
  assert.match(checker, /if \(loadSettled && \/\^Loaded \/u\.test\(status\) && element\?\.getAttribute\('aria-pressed'\) === 'true'/u,
    'matching geometry and pressed-card state must not count as loaded while an attached scalar field is still pending');
});

test('Pages checks bind fixed repository URL and immutable source commit', () => {
  assert.match(checker, /EXPECTED_SOURCE_COMMIT/u);
  assert.match(checker, /https:\/\/wowo515151\.github\.io/u);
  assert.match(checker, /\/crystal-developer/u);
  assert.match(checker, /wowo515151\/crystal-developer/u);
  assert.match(checker, /site-release\.json/u);
  assert.match(checker, /requestUrl\.origin === applicationUrl\.origin && requestUrl\.pathname\.startsWith\(applicationUrl\.pathname\)/u,
    'controlled external-provider failures must leave the same-origin packaged library accessible');
  assert.match(checker, /manifest\.sourceCommit, release\.source\.commit/u);
});

test('packaged lattice verifier uses only the reviewed preinstalled Chrome channel', () => {
  assert.match(checker, /browserChannel === null \|\| browserChannel === 'chrome'/u);
  assert.match(checker, /channel: browserChannel/u);
  assert.match(checker, /browser\.version\(\)/u);
  assert.match(checker, /\['20261122\.23\.1', \{ browserVersion: '158\.0\.8127\.36'/u);
  assert.match(checker, /\['20261129\.29\.1', \{ browserVersion: '158\.0\.8127\.88'/u);
  assert.match(checker, /assert\.equal\(browserVersion, reviewedImage\.browserVersion/u);
  assert.match(checker, /runnerImageIdentityAvailable: Boolean\(runnerImageVersion\)/u);
  assert.match(checker, /officialRunnerManifestUrl/u);
  const packagedStep = workflow.slice(workflow.indexOf('name: Check emitted public viewer selection and withheld routes'),
    workflow.indexOf('name: Bind final site metadata digests'));
  assert.match(packagedStep, /scripts\/check-public-full-profile-browser\.mjs/u);
  assert.match(workflow, /DATAVIEWER_PUBLIC_RIGHTS_PROFILE: al-only-v1/u);
  const focusedStep = workflow.slice(workflow.indexOf('name: Optionally run live ioChem orbital and density integration'),
    workflow.indexOf('name: Optionally run live NOMAD molecular-level integration'));
  assert.match(focusedStep, /if: inputs\.run_strict_live_integrations == true/u, 'ioChem remains an explicit strict-live opt-in');
  assert.match(focusedStep, /BROWSER_CHANNEL:\s*chrome/u, 'the live ioChem UI check uses the reviewed preinstalled Chrome channel');
  assert.match(focusedStep, /scripts\/check-iochem-on-demand-ui\.mjs/u);
  assert.doesNotMatch(focusedStep, /continue-on-error/u, 'opted-in ioChem failures remain fatal');
  const iochemChecker = readFileSync(path.join(root, 'scripts/check-iochem-on-demand-ui.mjs'), 'utf8');
  assert.match(iochemChecker, /sceneInkPixels: metrics\.sceneInkPixels/u, 'focused ioChem screenshots must record the actual scene-ink metric');
  assert.doesNotMatch(iochemChecker, /sceneInkPixels: metrics\.inkPixels/u);
  const deployedStep = workflow.slice(workflow.indexOf('name: Verify published public viewer selection'),
    workflow.indexOf('name: Retain actual-origin JSON evidence'));
  assert.match(deployedStep, /scripts\/check-public-full-profile-browser\.mjs/u);
  assert.doesNotMatch(deployedStep, /scripts\/check-lattice-electronic\.mjs/u, 'the legacy NiO check requires withheld data');
  assert.doesNotMatch(workflow, /node scripts\/check-cafes-spatial-catalogue\.mjs/u, 'historical CAFES UI matrix is not part of this live-source release');
});

test('controlled-static profile is explicit, versioned, and keeps strict-live behavior callable', () => {
  for (const source of [checker, baselineChecker]) {
    const guard = source.indexOf('assertHostedEnvironment();');
    const profile = source.indexOf("process.env.DATAVIEWER_VERIFY_SCOPE ?? 'live'");
    const browserImport = source.indexOf("await import('playwright')");
    assert.ok(guard >= 0 && profile > guard && browserImport > profile,
      'scope selection and rejection of invalid profiles must precede the browser import');
    assert.match(source, /includes\(verificationScope\).*exactly live or controlled-static/u);
  }
  assert.match(checker, /upgrade-controlled-static\.json/u);
  assert.match(checker, /controlled-static-render-images/u);
  assert.match(baselineChecker, /report-controlled-static\.json/u);
  assert.match(baselineChecker, /const packagedRequiredCaseIds = \[/u);
  assert.match(baselineChecker, /evidence\.requiredCaseIds = baseUrl[\s\S]*\? \[\.\.\.packagedRequiredCaseIds, \.\.\.publishedOnlyRequiredCaseIds\][\s\S]*: packagedRequiredCaseIds/u);
  assert.match(baselineChecker, /publishedOnlyRequiredCaseIds = \['published-site-sha-and-every-inventoried-file'\]/u);
  const controlledReturn = checker.indexOf("if (verificationScope === 'controlled-static')", checker.indexOf('await runControlledUiFixtures();'));
  const liveSuffix = checker.indexOf('const waterAfterFixtures = await search', controlledReturn);
  assert.ok(controlledReturn >= 0 && liveSuffix > controlledReturn && /return;/u.test(checker.slice(controlledReturn, liveSuffix)),
    'controlled profile returns after declared fixture cases while the existing strict-live suffix stays in the source');
  const pageErrorCapture = checker.indexOf("evidence.pageErrors = pageErrors.slice(0, 32)", controlledReturn);
  const pageErrorAssertion = checker.indexOf("assert.deepEqual(pageErrors, [], 'controlled-static prefix", controlledReturn);
  const scopedMarker = checker.indexOf("check('controlled-static-prefix-complete-and-later-field-ui-live-deferred-explicit'", controlledReturn);
  const scopedSuccess = checker.indexOf("evidence.state = 'passed-scoped'", controlledReturn);
  assert.ok(pageErrorCapture > controlledReturn && pageErrorAssertion > pageErrorCapture && scopedMarker > pageErrorAssertion && scopedSuccess > scopedMarker,
    'controlled success captures and rejects page errors before writing the scoped pass');
  for (const id of [
    'source-acquired-manifest-source-identity-and-volume-hashes',
    'matterverse-hidden-after-single-explicit-ui-timeout',
    'alexandria-hidden-after-fresh-no-response-with-prior-success-retained',
    'odbx-hidden-after-measured-expired-certificate-with-history-preserved',
    'default-closed-volume-drawer-large-viewer-and-capability-filtered-sources',
    'cif-oblique-p1-dedup-repeat-metrics-outlines-reset-and-invalid-axis-rollback',
    'readable-auto-focused-results-workspace-preserves-viewer-and-supports-keyboard-tabs',
    'missing-3d-and-2d-representation-keeps-prior-model-unselected-card-and-visible-prior-identity',
    'mock-429-during-3d-load-honors-retry-after-and-does-not-attempt-2d-fallback',
    'related-text-mentions-stay-separate-from-exact-identity-cards',
    'results-workspace-empty-error-partial-and-cancel-states',
    'controlled-water-name-properties-sdf-visible-load-three-atoms',
    'controlled-fixture-requests-exact-bounded-no-unmatched-external-traffic',
    'controlled-static-prefix-complete-and-later-field-ui-live-deferred-explicit',
  ]) assert.ok(checker.includes(`'${id}'`), `the frozen lattice case inventory retains ${id}`);
});

test('workflow separates public-profile evidence from opt-in live integrations', () => {
  assert.match(workflow, /run_strict_live_integrations:[\s\S]*type: boolean[\s\S]*default: false/u);
  assert.match(workflow, /if: inputs\.run_strict_live_integrations == true[\s\S]*DATAVIEWER_VERIFY_SCOPE: live/u);
  assert.match(workflow, /if: inputs\.run_strict_live_integrations == true[\s\S]*check-pubchem-live-ui\.mjs/u);
  assert.equal((workflow.match(/node scripts\/check-public-full-profile-browser\.mjs/gu) || []).length, 2);
  assert.match(workflow, /dataviewer-evidence\/public-profile-browser\.json/u);
  assert.match(workflow, /name: dataviewer-strict-live-deployed-evidence/u);
});

test('controlled route fixture is original, exact-match, same-origin preserving, and fail closed', () => {
  assert.match(providerFixtures, /crystal-developer-original-water-cid962-v1/u);
  assert.match(providerFixtures, /Crystal Developer original fixture; not retrieved from PubChem/u);
  assert.match(providerFixtures, /rest\/pug\/compound\/name\/water\/cids\/JSON/u);
  assert.match(providerFixtures, /rest\/pug\/compound\/cid\/962\/property\/Title,IUPACName,MolecularFormula\/JSON/u);
  assert.match(providerFixtures, /record_type=3d/u);
  assert.match(providerFixtures, /bodySha256: createHash\('sha256'\)\.update\(item\.body/u);
  assert.match(providerFixtures, /classifySettledProviderSearch/u);
  assert.match(providerFixtures, /responseStatuses\.some\(status => status >= 500\)/u);
  assert.match(providerFixtures, /const routeScope = typeof page\.context === 'function' \? page\.context\(\) : page/u);
  assert.match(providerFixtures, /routeScope\.route\('\*\*\/\*'/u);
  assert.match(providerFixtures, /request\.method\(\) !== fixture\.method \|\| request\.url\(\) !== url/u);
  assert.match(providerFixtures, /url\.origin === appOrigin[\s\S]*route\.continue/u);
  assert.match(providerFixtures, /unmatchedExternal[\s\S]*route\.abort\('blockedbyclient'\)/u);
  assert.doesNotMatch(providerFixtures, /route\.fetch|import\(['"]playwright/u);
});

test('live PubChem probe is published-only, bounded, and records unavailable outcomes without calling them success', () => {
  assert.match(liveProbe, /assertHostedEnvironment\(\);[\s\S]*GITHUB_REPOSITORY[\s\S]*publishedUrl[\s\S]*await import\('playwright'\)/u);
  assert.match(liveProbe, /PAGES_URL[\s\S]*https:\/\/wowo515151\.github\.io\/crystal-developer\//u);
  assert.match(liveProbe, /maxDurationMs = 60_000, maxProviderGets = 4/u);
  assert.match(liveProbe, /boundedTimeout[\s\S]*Promise\.race/u, 'every live browser wait must share a positive remaining-time deadline');
  assert.match(liveProbe, /chromium\.launch\(\{ channel: browserChannel, headless: true, timeout: boundedTimeout\(\) \}\)/u,
    'browser launch itself receives the finite deadline before the browser variable is assigned');
  assert.match(liveProbe, /page\.goto\(publishedUrl[\s\S]*getByRole\('link', \{ name: \/open dataviewer\/i \}\)[\s\S]*waitForURL[\s\S]*publishedDataViewerUrl/u,
    'the published probe follows the portal link before touching DataViewer controls');
  assert.match(liveProbe, /observationProgress: \{ stage: observationStage, providerSearchAttempted, providerSearchSettled \}/u);
  const hardCatch = liveProbe.slice(liveProbe.indexOf('} catch (error) {', liveProbe.indexOf('if (hardError) throw hardError;')),
    liveProbe.indexOf('} finally {', liveProbe.indexOf('if (hardError) throw hardError;')));
  assert.match(hardCatch, /hardError = error[\s\S]*collectionCompleted = false[\s\S]*throw error/u,
    'setup and observation-deadline failures remain fatal and cannot become completed provider outcomes');
  assert.doesNotMatch(hardCatch, /collectionCompleted = true/u);
  assert.match(liveProbe, /request\.method\(\) !== 'GET'/u);
  assert.match(liveProbe, /request\.redirectedFrom\(\)/u);
  assert.match(liveProbe, /item\.query === 'record_type=3d' && item\.status === 404/u);
  assert.match(providerFixtures, /currentState\.selectedSource !== 'pubchem'/u);
  assert.match(providerFixtures, /String\(currentState\.recordId\) !== '962'/u);
  assert.match(providerFixtures, /currentState\.atomCount !== 3/u);
  assert.match(liveProbe, /classifySettledProviderStructureLoad\([\s\S]*priorState[\s\S]*structureResponseStatuses/u,
    'a retained prior scene after a settled structure failure is classified from the visible UI and bounded provider evidence');
  assert.match(liveProbe, /structureLoadOutcome === 'loaded'[\s\S]*retainedScene = \{ before: priorScene/u,
    'only a verified CID 962 render follows the success path; retained-scene failures remain separately reported');
  assert.match(liveProbe, /card\.locator\('\.result-meta'\)[\s\S]*detail-formula-row[\s\S]*visibleFormulaMatchesWater/u,
    'property HTTP 200 alone cannot satisfy the live identity; visible H2O metadata must validate before success');
  assert.match(liveProbe, /classifySettledProviderSearch\([\s\S]*providerSearchSettled/u);
  assert.match(liveProbe, /providerSearchSettled = true[\s\S]*classifySettledProviderSearch[\s\S]*collectionCompleted = providerSearchSettled/u,
    'a provider timeout or empty result is classified only after the visible search reaches a settled state');
  assert.match(liveProbe, /outcome = optionalMetadata === 'valid-visible-water-formula' \? 'loaded' : 'loaded-partial-metadata'/u);
  assert.match(liveProbe, /liveRequirementState: requirement\.liveRequirementState/u);
  assert.match(providerFixtures, /responseStatuses\.some\(status => status >= 500\)/u);
  assert.match(liveProbe, /unknownCause:/u);
  assert.match(liveProbe, /writeFileSync\(reportPath/u);
  assert.doesNotMatch(liveProbe, /route\.fetch|credentials:\s*['"]include['"]|Authorization/u);
});


test('published ioChem verification reuses a separately pinned Pages product without rebuilding or deploying', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-iochem-on-demand-verify.yml'), 'utf8');
  const checker = readFileSync(path.join(root, 'scripts/check-iochem-on-demand-ui.mjs'), 'utf8');
  const checkerSha = createHash('sha256').update(checker).digest('hex');
  assert.match(workflow, /on:\s*\n\s+workflow_dispatch:/u);
  assert.match(workflow, /run_focused_smoke:[\s\S]*type: boolean[\s\S]*default: false/u);
  assert.match(workflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ inputs\.product_commit \}\}/u);
  assert.match(workflow, /EXPECTED_CHECKER_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /EXPECTED_SITE_RELEASE_SHA256: \$\{\{ inputs\.site_release_sha256 \}\}/u);
  assert.match(workflow, /EXPECTED_SITE_INVENTORY_SHA256: \$\{\{ inputs\.site_inventory_sha256 \}\}/u);
  assert.match(workflow, /EXPECTED_ORBITAL_LIBRARY_SHA256: \$\{\{ inputs\.orbital_library_sha256 \}\}/u);
  assert.match(workflow, /PAGES_URL: https:\/\/wowo515151\.github\.io\/crystal-developer\//u);
  assert.match(workflow, new RegExp(`${checkerSha}\\s+scripts/check-iochem-on-demand-ui\\.mjs`, 'iu'));
  assert.match(workflow, /name: Repeat focused one-item live smoke\s+if: inputs\.run_focused_smoke == true/u);
  assert.match(workflow, /node scripts\/check-dataviewer\.mjs/u);
  assert.match(workflow, /name: Verify broad visible-source matrix[\s\S]*node scripts\/check-iochem-on-demand-breadth\.mjs/u);
  assert.doesNotMatch(workflow, /build-dataviewer-site|stage-verified-electronic-baseline|extract-cafes-molecular-samples|actions\/deploy-pages/u);
  assert.match(checker, /EXPECTED_CHECKER_COMMIT \|\| expectedCommit/u);
  assert.match(checker, /expectedCheckerCommit, process\.env\.GITHUB_SHA\.toLowerCase\(\)/u);
});

test('published ioChem breadth verifier is pinned, bounded, and retained without rebuilding the product', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-iochem-on-demand-verify.yml'), 'utf8');
  const checkerPath = path.join(root, 'scripts/check-iochem-on-demand-breadth.mjs');
  const checker = readFileSync(checkerPath, 'utf8');
  const checkerSha = createHash('sha256').update(checker).digest('hex');
  assert.match(workflow, new RegExp(`${checkerSha}\\s+scripts/check-iochem-on-demand-breadth\\.mjs`, 'iu'));
  assert.match(workflow, /node scripts\/check-iochem-on-demand-breadth\.mjs/u);
  assert.match(workflow, /dataviewer-evidence\/iochem-on-demand-breadth\.json/u);
  assert.match(workflow, /dataviewer-evidence\/iochem-on-demand-breadth-images\/\*\.png/u);
  assert.match(checker, /const TARGET_PAIRS = 12/u);
  assert.match(checker, /const MAX_FORMULA_QUERIES = 8/u);
  assert.match(checker, /const MAX_CANDIDATE_LOADS = 24/u);
  assert.match(checker, /const MAX_EXPORTS = 6/u);
  assert.match(checker, /const MAX_IMAGES = 40/u);
  assert.match(checker, /source-MO-and-same-item-density/u);
  const visibleSearch = checker.slice(checker.indexOf('async function submitVisibleSearch'), checker.indexOf('async function waitCandidateSelection'));
  assert.match(visibleSearch, /return response;/u, 'visible search helper must return the awaited exact search response');
  assert.match(checker, /source occupation\\s\+O\\b/u);
  assert.match(checker, /canonicalFormula\(cardFormulaText\)/u);
  assert.match(checker, /canonicalFormula\(bundle\.dataset\.formula\), expectedFormula/u);
  assert.match(checker, /source-mo-198/u);
  assert.match(checker, /source-mo-1/u);
  assert.match(checker, /browserRequests\.filter\(item => item\.path\.includes\(`\/item\/\$\{uuid\}\/field\/density-cube`\)\)/u);
  assert.match(checker, /selectOption\(DENSITY_FIELD\)[\s\S]*assert\.equal\(beforeDensity, 0/u);
  assert.match(checker, /sourceDensityConvention: exportedDensity\.summary\.sourceDensityConvention/u);
  assert.match(checker, /sourceDownload\.compressedBytes, sourceResponse\.contentLength/u);
  assert.match(checker, /sourceDownload\.itemId, itemId/u);
  assert.match(checker, /replacement-search-superseded-density-field-load/u);
  assert.match(checker, /mobile\?\.screenshots\?\.length, 3/u);
  assert.match(checker, /response\.status\(\), 200/u);
  assert.match(checker, /browserRequests\.every\(item => !item\.directProviderRequest\)/u);
  assert.doesNotMatch(workflow, /build-dataviewer-site|stage-verified-electronic-baseline|extract-cafes-molecular-samples|actions\/deploy-pages/u);
});

test('focused ioChem recovery verifier is separately pinned and can run without replaying the broad matrix', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-iochem-on-demand-verify.yml'), 'utf8');
  const checkerPath = path.join(root, 'scripts/check-iochem-on-demand-recovery.mjs');
  const checker = readFileSync(checkerPath, 'utf8');
  const checkerSha = createHash('sha256').update(checker).digest('hex');
  assert.match(workflow, new RegExp(`${checkerSha}\\s+scripts/check-iochem-on-demand-recovery\\.mjs`, 'iu'));
  assert.match(workflow, /name: Verify cancellation recovery and mobile layout\s+if: inputs\.run_cancel_recovery == true[\s\S]*node scripts\/check-iochem-on-demand-recovery\.mjs/u);
  assert.match(workflow, /recovery_anchor_only:[\s\S]*default: false/u);
  assert.match(workflow, /RECOVERY_ANCHOR_ONLY: \$\{\{ inputs\.recovery_anchor_only \}\}/u);
  assert.match(workflow, /name: Verify broad visible-source matrix\s+if: inputs\.run_broad_matrix == true/u);
  assert.match(workflow, /dataviewer-evidence\/iochem-on-demand-recovery\.json/u);
  assert.match(workflow, /dataviewer-evidence\/iochem-on-demand-recovery-images\/\*\.png/u);
  assert.match(checker, /expectedProductCommit/u);
  assert.match(checker, /expectedCheckerCommit/u);
  assert.match(checker, /375/u);
  assert.match(checker, /scrollWidth/u);
  assert.doesNotMatch(workflow, /build-dataviewer-site|stage-verified-electronic-baseline|extract-cafes-molecular-samples|actions\/deploy-pages/u);
});

test('own-Pages static GET checks retry one bounded transient 5xx without retrying 429 or following redirects', () => {
  for (const verifier of [checker, baselineChecker]) {
    assert.match(verifier, /target\.origin === 'https:\/\/wowo515151\.github\.io'/u);
    assert.match(verifier, /\[502, 503, 504\]\.includes\(response\.status\)/u);
    assert.match(verifier, /retry-after/u);
    assert.match(verifier, /waitMs > 5000/u);
    assert.match(verifier, /redirect: 'error'/u);
    assert.match(verifier, /retryStatus: null/u);
  }
  assert.doesNotMatch(checker.slice(checker.indexOf('async function fetchBounded'), checker.indexOf('function serveLocalDist')),
    /\[429/u, 'provider throttles are not retried');
});

test('hosted verifier covers acquired sources, UI workflows and cell bounds without solver acceptance gates', () => {
  for (const name of [
    'readable-auto-focused-results-workspace-preserves-viewer-and-supports-keyboard-tabs',
    'source-acquired-manifest-source-identity-and-volume-hashes',
    'default-closed-volume-drawer-large-viewer-and-capability-filtered-sources',
    'cif-oblique-p1-dedup-repeat-metrics-outlines-reset-and-invalid-axis-rollback',
    'alexandria-hidden-after-fresh-no-response-with-prior-success-retained',
    'matterverse-hidden-after-single-explicit-ui-timeout',
    'new-available-optimade-crystal-records-load-and-render-source-bound-3d',
    'nomad-optimade-timeout-ui-preserves-prior-model-with-prior-success-receipt',
    'all-active-legacy-structure-clients-search-load-and-render',
    'rcsb-structure-camera-gestures-reset-style-buttons-and-record-exports',
    'related-text-mentions-stay-separate-from-exact-identity-cards',
    'latest-structure-selection-supersedes-delayed-acquired-field',
    'new-search-owns-results-status-after-delayed-field-completes',
    'local-structure-import-supersedes-delayed-provider-selection',
    'invalid-local-import-supersedes-provider-and-keeps-last-good-scene-with-error-visible',
    'local-cube-import-supersedes-delayed-acquired-field',
    'invalid-local-structure-import-preserves-loaded-field-transactionally',
    'all-nine-interactive-control-inventory-areas-mapped-to-outcomes-or-applicability',
    'all-available-sources-rendered-or-have-explicit-current-outcome-with-prior-ui-receipts',
    'nomad-optimade-siO2-search-load-render-or-bounded-intermittent-timeout',
    'nomad-electronic-bounded-timeout-preserves-prior-model-with-prior-ui-receipt',
    'nomad-live-bands-dos-numeric-series-units-and-interactive-3d-rotation',
    'rejected-local-structure-preserves-prior-nomad-identity-graph-mode-and-repeat',
    'nomad-live-bands-dos-numeric-series-and-unit-labels',
    'search-discovered-archived-water-homo-hash-locked-signed-volume-and-display-controls',
    'materials-cloud-retrieved-al-density-attribution-geometry-render-and-unrelated-structure-clear',
    'mock-429-retry-after-guidance-and-no-automatic-retry',
    '375px-mobile-large-viewer-and-compact-volume-drawer',
    'mobile-375px-long-source-field-result-wraps-without-overflow',
    'mobile-nioprojector-result-loads-exact-volume-identity-and-frame',
  ]) assert.ok(checker.includes(name), `missing acceptance case ${name}`);
  assert.doesNotMatch(checker, /toolchain\.pyscf|SCF\s+must\s+converge|periodicDiamondValidated|generated molecule and crystal reference set/iu);
  assert.match(checker, /does not run or validate an electronic-structure solver/u);
  assert.match(checker, /saveImage\('nomad-disordered-visible\.png'/u, 'the actual unsupported NOMAD selection retains its composed error screenshot');
  assert.match(checker, /visibleAlertScreenshotSHA256:\s*sha256\(visibleFailureFrame\),\s*screenshotName:\s*null,\s*screenshotRetained:\s*false/u,
    'controlled fixture screenshot is represented by a hash while bounded PNG slots are reserved for actual source evidence');
  assert.match(checker, /\.viewer-overlay\{visibility:hidden!important\}[\s\S]*?unchangedWaterHash/u,
    'underlying prior-scene pixel equality is checked with the full translucent alert overlay masked only in the comparison capture');
  assert.match(app, /getRendererView:\s*\(\)\s*=>\s*viewer\s*&&\s*typeof\s+viewer\.getView\s*===\s*'function'\s*\?\s*\[\.\.\.viewer\.getView\(\)\]/u,
    'renderer diagnostics must read the live viewer camera vector directly');
  assert.match(checker, /\.viewer-host:focus-visible\{outline:none!important\}[\s\S]*?readRendererView[\s\S]*?keyboardFocusState\.outlineStyle/u,
    'camera comparison must mask only focus decoration and separately assert keyboard focus and live renderer view');
  assert.match(checker, /viewMatches\s*=\s*\(left, right\)[\s\S]*?1e-9/u);
  assert.match(checker, /resetViewMatchesInitial[\s\S]*?pixelComparison\.changedPixels\s*<=\s*100[\s\S]*?maxChannelDelta\s*<=\s*16[\s\S]*?meanMaxChannelDeltaRaw\s*<=\s*0\.001/u,
    'camera reset must compare the renderer vector and enforce the reviewed bounded raster tolerance');
  assert.match(checker, /saveImage\('camera-reset-before\.png'[\s\S]*?saveImage\('camera-reset-after\.png'/u,
    'camera reset mismatches must preserve aligned before and after screenshots');
  assert.match(app, /Still displaying \$\{previousLabel\}[\s\S]*?el\.overlay\.classList\.add\('retained-model-error'\)/u,
    'a failed replacement keeps a source-bound alert for the retained structure or field');
  assert.match(app, /activeRecord \|\| activeVolume[\s\S]*?retained scalar volume/u,
    'failed replacement while a standalone volume is active must identify the retained field');
  assert.match(app, /remove\('retained-model-error'\)/u, 'pending searches, loads, imports and successful renders must clear retained-error state');
  assert.match(style, /\.viewer-overlay\.retained-model-error\{(?=[^}]*pointer-events:none)(?=[^}]*backdrop-filter:none)[^}]*\}/u,
    'a visible retained-model alert must leave the existing structure or graph readable and interactive');
  assert.match(checker, /retainedErrorOverlay\.passThrough[\s\S]*?retainedErrorOverlay\.backdropFilter/u,
    'the NOMAD timeout case must exercise the visible nonblocking alert before graph interaction');
  assert.match(checker, /saveImage\('zno-pubchem-2d-visible\.png'/u);
  assert.match(checker, /saveImage\('zno-mc3d-crystal-3d-visible\.png'/u);
  assert.match(checker, /saveImage\('nio-projector-cloud-field-only\.png'/u);
  assert.match(checker, /saveImage\('mobile-results-375\.png'/u);
  assert.match(checker, /async function ensureSearchWorkspace\(targetPage = page\)[\s\S]*?visible Search navigation must complete/u,
    'all form/source mutations must be preceded by visible Search workspace navigation');
  assert.match(checker, /await ensureSearchWorkspace\(\);\s+await page\.locator\('#search-mode'\)\.selectOption\('exact'\)/u,
    'after a related-text search opens Results, the mode reset must navigate visibly back to Search');
  assert.match(checker, /await ensureSearchWorkspace\(mobilePage\);[\s\S]*?mobile source controls require visible Search tab navigation/u);
  assert.match(checker, /RENDER_IMAGE_BUDGET_NAMES\.includes\(name\)[\s\S]*?recordRenderImage\(evidence\.renderImages/u,
    'all retained screenshots must use the named finite artifact budget');
  assert.match(checker, /let disorderedNomadImagesRetained = false[\s\S]*?const disorderImagesRetained = !disorderedNomadImagesRetained[\s\S]*?if \(disorderImagesRetained\)/u,
    'only the first unsupported NOMAD record may consume its three reserved screenshots');
  assert.match(checker, /visibleAlertBounds\.y >= viewerHudBounds\.y \+ viewerHudBounds\.height/u,
    'the retained-model notice must remain below the viewer HUD');
  assert.match(app, /function commitRecordReplacingVolume\(record\)/u, 'failed structure replacement must restore the active source field transactionally');
  assert.match(checker, /activeFieldRejectedStructureImport/u, 'invalid local import from a loaded source field must be exercised visibly');
  assert.match(checker, /kind: 'mock browser route, not a live provider observation'/u);
  assert.match(checker, /createServer\(/u, 'local hosted checks must serve the first-party dist over HTTP');
  assert.match(checker, /await import\(clientsUrl\.href\)/u, 'browser module inspection must use the app module cache version');
  assert.match(checker, /loadCardOutcome/u, 'provider selection must observe terminal load outcomes instead of waiting blindly');
  assert.match(checker, /activeSearchContext = context/u, 'network observations must be tied to the specific visible query and selected source');
  assert.match(checker, /let recentSearchContext = null/u, 'late request failures must remain bound to the immediately preceding completed visible search');
  assert.match(checker, /allowObservedNoHttpFailure && !\(await cards\.count\(\)\)[\s\S]*?item\.mockFixture == null[\s\S]*?priorSuccess\?\.runId/u,
    'ODBX no-response search outcomes require exact current source/query failure evidence and a prior successful UI record receipt');
  assert.match(checker, /const controlledRateResponses = networkObservations\.filter[\s\S]*?item\.status === 429[\s\S]*?mockFixture === 'controlled-pubchem-rate-limit'[\s\S]*?assert\.equal\(controlledRateResponses\.length, 1/u,
    'the controlled 429 check must prove one exact intercepted response, not just a UI error label');
  assert.match(checker, /'access-control-expose-headers': 'Retry-After'[\s\S]*?controlledRateResponses\[0\]\.retryAfter, '17'/u,
    'the controlled cross-origin fixture must expose the exact Retry-After header to browser JavaScript and verify it');
  assert.doesNotMatch(checker, /znOCardCount\s*>=\s*10/u, 'ZnO coverage must account for actually returned cards without an arbitrary provider population floor');
  assert.match(checker, /mockRequestObservations: controlledRouteObservations/u, 'synthetic route responses must be separately identified as mocks');
  assert.match(checker, /page\.reload\(\{ waitUntil: 'domcontentloaded'/u, 'live source checks must start in a fresh app after controlled route tests');
  assert.match(checker, /item\.search\?\.stage === 'visible UI load'[\s\S]*?item\.search\?\.recordId === recordId && item\.mockFixture == null/u,
    'NOMAD timeout allowance must be bound to that exact record load and nonmock request');
  assert.match(checker, /assert\.deepEqual\(blockingSourceFailures, \[\]/u, 'unexpected provider errors remain fatal after independent checks finish');
  assert.ok(checker.includes('Load failed\\.'), 'provider failures must be captured as visible UI statuses');
  assert.ok(checker.includes('data-record-id=') && checker.includes('knownAluminaId'), 'known Al2O3 entry must be selected by stable public result identity');
  assert.ok(checker.includes("const knownAluminaId = 'Wq4p4eJG7cDP_W5LiW9rjvowkwUA'"), 'known Al2O3 entry identity must be pinned in the live check');
  assert.match(checker, /source-list \[data-source-id\].*waitFor/u, 'actual-origin checks must wait for async source initialization without fixed sleeps');
  assert.match(app, /button\.dataset\.recordId = recordId/u, 'search cards must expose stable public record identity');
  assert.match(app, /button\.dataset\.sourceId = sourceId/u, 'search cards must expose source identity for terminal load synchronization');
  assert.match(app, /className = 'result-id'/u, 'NOMAD result cards must visibly distinguish entries with the same formula');
  assert.match(app, /recordId: activeRecord\?\.id/u, 'read-only UI state must expose the identity of the loaded result');
  assert.match(checker, /search\(query, 'nomad-electronic', 'electronic', 90_000\)/u, 'live NOMAD discovery needs a 90 second deadline');
  assert.match(checker, /loadCardOutcome\(card, 105_000\)/u, 'NOMAD card loads need the full client deadline plus a small rendering margin');
  assert.match(checker, /attemptNomadElectronic\('Si', '1EJK0UuAd17kH1qdaTkAR_ISH9nc'\)/u, 'verified Si lookup must be attempted by exact public ID');
  assert.match(checker, /aluminumProvenance\.includes\(aluminumField\.unitsBasis\)/u, 'retrieved field units basis must be visible in the drawer');
  assert.match(checker, /aluminumState\.orbital\.isovalue > aluminumState\.orbital\.min && aluminumState\.orbital\.isovalue < aluminumState\.orbital\.max/u,
    'retrieved density threshold must be inside the sampled data range');
  assert.match(checker, /#orbital-show-atoms'\)\.uncheck\(\)[\s\S]*?#orbital-isovalue'\)\.press\('End'\)[\s\S]*?atomsHiddenDensityPixels/u,
    'hosted pixels must show threshold-sensitive density with atoms hidden');
  assert.match(checker, /saveImage\('mobile-results-375\.png'/u, 'hosted visual evidence must include mobile search results with long field names and IDs');
  assert.match(checker, /setViewportSize\(\{ width: 1440, height: 640 \}\)/u, 'results must be checked at a short desktop height');
  assert.match(checker, /all-electron versus valence-electron convention remains unresolved/u, 'retrieved density convention must be visibly qualified');
  assert.match(checker, /only the source-verified neutral Al density is currently indexed/u);
  assert.match(checker, /providerId: 'archived-orbital-fields'[\s\S]*?not a provider failure/u);
  assert.match(checker, /manifest\.excludedDatasets/u, 'unsupported Al2O3 must be explicitly documented in the published manifest');
  assert.doesNotMatch(checker, /secondaryDensity|at least two source-retrieved Materials Cloud/u);
});

test('discovery results use an accessible dedicated workspace and remain responsive', () => {
  const html = readFileSync(path.join(root, 'dataviewer/index.html'), 'utf8');
  const css = readFileSync(path.join(root, 'dataviewer/style.css'), 'utf8');
  assert.match(html, /role="tablist" aria-label="Discovery workspace"/u);
  assert.match(html, /id="search-tab"[^>]*role="tab"[^>]*aria-controls="search-pane"/u);
  assert.match(html, /id="results-tab"[^>]*role="tab"[^>]*aria-controls="results-pane"/u);
  assert.match(html, /id="results-pane"[^>]*role="tabpanel"[^>]*aria-labelledby="results-tab"/u);
  assert.match(html, /id="result-list"[^>]*role="group"[^>]*aria-label="Exact search matches"/u);
  assert.match(html, /id="edit-search"/u);
  assert.match(app, /setDiscoveryTab\('results'\); el\.resultsTab\.focus/u, 'search must move keyboard focus into the visible Results workspace');
  assert.match(app, /el\.resultsHeading\.focus\(\)/u, 'focus should scroll results into view on smaller screens');
  assert.match(app, /Source catalogue unavailable:[^\n]*setDiscoveryTab\('results'\)/u, 'source initialization failures must be shown in the visible Results panel');
  assert.match(app, /button\.setAttribute\('aria-pressed', 'false'\)/u, 'result cards must retain native button selection semantics');
  assert.match(app, /nomadEntry \? 'Entry' : 'Record'/u, 'all sources should expose their stable result identifiers');
  assert.match(app, /vectors \? 'unavailable' : 'CIF \/ PDB'/u, 'a malformed provider lattice must be called unavailable');
  assert.match(checker, /verifySourceStructure\(\{ source: 'optimade-nomad', query: 'SiO2',[\s\S]{0,240}?atoms: 12, requireCell: true, allowIntermittentTimeout: true/u,
    'NOMAD coverage must use the receipt-proven 12-site SiO2 record and validate the cell actually returned by the provider');
  assert.match(app, /el\.searchTab\.disabled = true/u, 'the Search tab must not hide the Cancel control during a live request');
  assert.match(app, /ArrowLeft.*ArrowRight.*Home.*End/u, 'tablist must support standard arrow/Home/End navigation');
  assert.match(css, /\.result-title\{font-size:14px;line-height:1\.4;white-space:normal;overflow-wrap:anywhere/u);
  assert.match(css, /\.result-meta\{font-size:12px;line-height:1\.45;overflow-wrap:anywhere/u);
  assert.match(css, /\.workspace:has\(\.sidebar\.results-active\)/u, 'desktop results mode must give the discovery pane more width');
  assert.match(css, /@media\(max-width:720px\).*?\.sidebar\.results-active/u, 'mobile results mode must have its own usable layout');
});

test('oblique CUBE fields require and expose the renderer affine grid mapping', () => {
  assert.match(app, /button\.dataset\.volumeDatasetId = result\.volume\.datasetId/u);
  assert.match(app, /button\.dataset\.volumeFieldId = result\.volume\.fieldId/u,
    'source volume result cards must expose their exact dataset and field identity');
  assert.match(checker, /state\?\.orbital\?\.datasetId === expectedDataset && state\?\.orbital\?\.fieldId === expectedField/u,
    'hosted source-volume checks must bind loaded field identity even when structure IDs differ');
  assert.match(app, /typeof volumeData\.getCoordinates !== 'function' \|\| typeof volumeData\.getIndex !== 'function'/u,
    'the UI must reject fields when the renderer cannot map coordinates');
  assert.match(app, /if \(!hasMatrix\) \{\s+const orthogonal = axes\.every/u,
    'the renderer may use its documented origin/unit transform only for orthogonal source grids');
  assert.match(app, /transformKind: hasMatrix \? 'matrix' : 'origin-unit'/u,
    'bounded hosted evidence must identify whether the renderer used a full matrix or origin/unit transform');
  assert.match(app, /field\.unitsUnknown === true && !\(field\.defaultIsovalue > 0\)[\s\S]*field\.quantity === 'orbital'[\s\S]*range\.min < 0 && range\.max > 0[\s\S]*displayScale \* 0\.05/u,
    'only unit-unknown signed orbital fields without a source default may receive a scale-aware display contour');
  assert.match(checker, /nioState\.orbital\.isovalue \/ Math\.max\(Math\.abs\(nioState\.orbital\.min\), Math\.abs\(nioState\.orbital\.max\)\) - 0\.05/u,
    'hosted field display checks must verify the unknown-units contour uses the actual sampled range');
  assert.match(app, /basis\.some\(\(vector, index\) => vector\.some\(\(value, component\) => Math\.abs\(value - axes\[index\]\[component\]\) > tolerance\)\)/u,
    'renderer basis steps must match all three original oblique CUBE axes');
  assert.match(app, /mappedAtomCount = atoms\.filter\(atom => volumeData\.getIndex\(atom\.x, atom\.y, atom\.z\) >= 0\)\.length/u,
    'the hosted viewer hook must report source-frame atoms inside the grid without requiring every atom to be inside');
  assert.match(app, /unmappedAtomCount: atoms\.length - mappedAtomCount/u,
    'atoms outside the finite grid domain must be reported rather than silently rejected');
  assert.match(app, /rendererGeometry: activeVolumeRendererGeometry \? Object\.freeze/u,
    'read-only hosted evidence must expose only bounded affine matrix, corners and mapped counts');
  assert.match(app, /Signed Wannier\/projector amplitude/u, 'source projector fields need a source-accurate signed amplitude mode label');
  assert.match(app, /field\?\.quantity === 'orbital' \|\| Boolean\(field\?\.orbitalKind\)/u,
    'renderer mode availability must recognize source-typed projectors even if quantity is not the legacy MO orbital type');
  assert.match(app, /Squared amplitude \|ψ\|² unavailable · source units not reported/u,
    'unknown scalar units must disable probability conversion and state why');
  assert.match(app, /Grid spatial units: \$\{field\.spatialUnits\}/u,
    'source CUBE spatial units must be shown separately from unknown scalar units');
  assert.match(app, /Paired geometry displayed in \$\{dataset\.geometry\.units\}/u,
    'the paired XYZ frame coordinate units must be explicit');
});

test('source audit records the already-authorized upgrade as technical acceptance work', () => {
  const audit = readFileSync(path.join(root, 'scripts/audit-dataviewer-sources.mjs'), 'utf8');
  assert.match(audit, /state: 'authorized_scope_technical_evidence_pending', specDevelopmentReady: true, requiresExplicitApproval: false/u);
  assert.match(audit, /original CrystalDeveloper R2 work remains deferred/iu);
  assert.doesNotMatch(audit, /Do not begin Spec development|requiresExplicitApproval: true|requires explicit owner approval/iu);
});

test('generic live-source smoke separates structure search from dedicated electronic and volume UI cases', () => {
  assert.match(baselineChecker, /availableSources\.filter\(source => Array\.isArray\(source\.capabilities\) && source\.capabilities\.includes\('structure'\)\)/u);
  assert.match(baselineChecker, /not-applicable-to-generic-structure-smoke/u);
  assert.match(baselineChecker, /This client returns source-bound electronic arrays or scalar fields, not a searchable structure result/u);
  assert.match(baselineChecker, /dedicatedSuite: dedicatedChecks\[source\.id\]\?\.suite/u);
  assert.match(baselineChecker, /'nomad-molecular-levels': \{ suite: 'scripts\/check-nomad-molecular-levels\.mjs', checks:/u);
  assert.match(baselineChecker, /scripts\/check-lattice-electronic\.mjs', 'scripts\/check-nomad-molecular-levels\.mjs/u);
  assert.match(baselineChecker, /state: controller\.signal\.aborted \? 'timeout' : dispatcherBug \? 'client-error'/u);
  assert.match(baselineChecker, /source dispatcher\/client contract errors must not be recorded as provider outages/u);
  for (const sourceId of ['nomad-electronic', 'materials-cloud-electron-density', 'archived-orbital-fields', 'materials-cloud-nio-spin-projectors']) {
    assert.match(baselineChecker, new RegExp(`['"]${sourceId}['"]: \\{ suite: 'scripts\\/check-lattice-electronic\\.mjs'`, 'u'));
  }
  assert.match(checker, /const delegatedSourceIds = \['iochem-bd-molecular-electronics', 'nomad-molecular-levels', 'cafes-qm9-spatial'\]/u);
  assert.match(checker, /delegatedToDedicatedVerifier: delegatedSourceIds/u);
});

test('ZnO all-source partial failures stay visible while every returned card is still exercised', () => {
  assert.match(checker, /if \(await odbxZnO\.count\(\) === 0\)/u);
  assert.match(checker, /requestFailures: currentOdbxRequestFailures, httpStatus: null/u);
  assert.match(checker, /net::ERR_CERT_DATE_INVALID/u);
  assert.match(checker, /priorSuccessfulUiRunId: '47122109605'/u);
  assert.match(checker, /if \(await odbxZnO\.count\(\)\) \{/u,
    'a returned ODBX result must still be loaded and rendered through the ordinary card action');
  assert.match(checker, /every-returned-zno-result-card-visited-once-without-retrying-throttled-sources/u);
  assert.match(checker, /\$\{sourceId\}\\u0000\$\{recordId\}/u, 'ZnO card coverage identity must include source and record ID');
  assert.match(checker, /coveredZnOIdsPresent\.size/u, 'covered card accounting must intersect fixed identities with this run’s actual result list');
  assert.match(checker, /#result-list \.result-card\[data-source-id="pubchem"\]\[data-record-id="3007857"\]/u,
    'PubChem ZnO selection is bound to source and record identity rather than card position');
});

test('hosted acceptance binds the NiO projector to its source frame and oblique grid', () => {
  assert.match(checker, /materials-cloud-nio-spin-projectors/u);
  assert.match(checker, /materialscloud-nio-down-projectors/u);
  assert.match(checker, /nio-dn-00001/u);
  assert.match(checker, /f1d1f75058ee63e7d6c66adc43ca98f83c1b04073d6f5b0974293ef02f10a967/u);
  assert.match(checker, /assert\.equal\(Number\(nioGeometryLines\[0\]\), 572/u);
  assert.match(checker, /nioGrid\.gridAxesAngstrom/u);
  assert.match(checker, /rendererGrid\.corners\[mask\]/u);
  assert.match(checker, /nioNextThreshold/u);
  assert.match(checker, /nioCloudBefore[\s\S]*?nioCloudAfter[\s\S]*?changing the projector cloud threshold must change rendered pixels/u);
  assert.match(checker, /nioState\.orbital\.min < 0 && nioState\.orbital\.max > 0/u);
  assert.match(checker, /nioPhaseState\.orbital\.surfaceCount, 2/u);
});

test('MC3D terms distinguish withheld starting CIFs from published relaxed records', () => {
  const optimade = readFileSync(path.join(root, 'dataviewer/clients/optimade.mjs'), 'utf8');
  assert.match(optimade, /Some original starting CIFs or ICSD\/MPDS provenance may be withheld where redistribution is restricted/u);
  assert.match(optimade, /serves its published final DFT-relaxed structures/u);
  assert.doesNotMatch(optimade, /ICSD\/MPDS source structures are not redistributed by the archive/u);
});

test('electronic package requires the exact nine-source baseline and 100-record CAFES subset', () => {
  const validator = readFileSync(path.join(root, 'scripts/validate-electronic-package.mjs'), 'utf8');
  assert.match(validator, /manifest\.datasets\.length, baselineDatasetCount \+ cafesDatasets\.length/u);
  assert.match(validator, /const baselineDatasetCount = publicRights \? 1 : 9/u);
  assert.match(validator, /const baselineFieldCount = publicRights \? 1 : 32/u);
  assert.match(validator, /baselineDatasets\.length, baselineDatasetCount/u);
  assert.match(validator, /archived-orbital-fields'\)\.length, publicRights \? 0 : 7/u);
  assert.match(validator, /materials-cloud-nio-spin-projectors'\)\.length, publicRights \? 0 : 1/u);
  assert.match(validator, /assertPublicElectronicInventory\(manifest\)/u);
  assert.match(validator, /cafesDatasets\.length, 100/u);
  assert.match(validator, /baselineAssets\.size, baselineFieldCount/u);
  assert.match(validator, /10\.24435\/materialscloud:zb-sz/u);
  assert.match(validator, /f1d1f75058ee63e7d6c66adc43ca98f83c1b04073d6f5b0974293ef02f10a967/u);
  assert.match(validator, /summary\.retrievedDatasetCount, publicRights \? 1 : 2/u);
  assert.match(validator, /summary\.storedGaussianDatasetCount, 0/u);
  assert.match(validator, /cafes-qm9-spatial/u);
  const legacyVerifier = readFileSync(path.join(root, 'scripts/check-lattice-electronic.mjs'), 'utf8');
  assert.match(legacyVerifier, /status: 'not-included-in-release'/u);
  assert.match(legacyVerifier, /the deferred ioChem prototype is not part of this release/u);
  assert.match(legacyVerifier, /assert\.equal\(manifest\.datasets\.length, 101\)/u);
  assert.match(legacyVerifier, /manifest\.datasets\.length === 109/u);
  assert.match(legacyVerifier, /assertPublicElectronicInventory\(manifest\)/u);
});
