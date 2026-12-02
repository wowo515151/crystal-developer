import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { assertHostedEnvironment } from '../scripts/acquisition.mjs';
import { assertNoRootExtensions } from '../scripts/bootstrap-policy.mjs';
import { withHostedBrowser } from '../scripts/hosted-browser.mjs';

const registry = 'https://registry.npmjs.org';
const packageName = 'integrate-adaptive-simpson', packageVersion = '1.1.1';
const packageRoot = 'library-pipeline/solar-integrator';
const reportDirectory = 'solar-integrator-probe-evidence';
const reportPath = path.join(reportDirectory, 'report.json');
const outputLimit = 512 * 1024, packageFileLimit = 128, packageBytesLimit = 8 * 1024 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const controls = { 'allow-git': 'none', 'allow-directory': 'none', 'allow-file': 'none', 'allow-remote': 'none' };
const sourceFiles = ['library-pipeline/probe-solar-integrator.mjs', 'library-pipeline/solar-integrator-reviewed.json',
  'library-pipeline/solar-integrator/package.json', 'library-pipeline/solar-integrator/package-lock.json',
  '.github/workflows/solar-integrator-probe.yml', 'tests/solar/fixtures.ts', 'tests/solar/oracles.json'];
const dependencyFiles = ['package.json', 'package-lock.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs',
  'scripts/workflow-readiness.mjs', 'scripts/hosted-browser.mjs', 'scripts/hosted-tls.mjs'];
const safeCodes = new Set(['HOSTED_GUARD_FAILED', 'NODE_VERSION_REQUIRED', 'NPM_VERSION_REQUIRED', 'RUNNER_TEMP_INVALID',
  'PIN_OR_LOCK_MISMATCH', 'NPM_SOURCE_CONTROL_FAILED', 'NPM_INSTALL_FAILED', 'PACKAGE_METADATA_MISMATCH', 'PACKAGE_LIMIT',
  'FIXTURE_LOAD_FAILED', 'BUNDLE_FAILED', 'BROWSER_PROVISION_FAILED', 'BROWSER_CHECK_FAILED', 'REPORT_LIMIT', 'CLEANUP_FAILED']);
let stage = 'hosted-guard', tempRoot, startedAt = Date.now();

function fixedError(code) { const error = new Error(code); error.code = code; return error; }
function requireThat(value, code) { if (!value) throw fixedError(code); }
function safeBuildFailure(error, buildStage) {
  const names = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AssertionError']);
  const codes = new Set(['UNRESOLVED_ENTRY', 'UNRESOLVED_IMPORT', 'MISSING_EXPORT', 'PLUGIN_ERROR', 'INVALID_OPTION',
    'ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND', 'ENOENT', 'EINVAL']);
  return { stage: buildStage, name: names.has(error?.name) ? error.name : 'UnclassifiedError',
    code: codes.has(error?.code) ? error.code : 'BUILD_FAILED' };
}
function hashMap(files) { return Object.fromEntries([...files].sort().map(file => [file, sha256(readFileSync(file))])); }
function reportIdentity() { return { sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
  sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null }; }
const report = { schema: 1, kind: 'solar-integrator-private-api-browser-probe', state: 'running', ...reportIdentity(),
  timestampUTC: new Date().toISOString(), sourceHashes: {}, dependencyHashes: {}, progressStage: stage,
  policy: { package: `${packageName}@${packageVersion}`, registry, lifecycleScripts: 'disabled', sourceControls: controls,
    noProductionSwap: true, noCandidateSourceOrMessagesInReport: true, browser: 'Chromium, hosted binaries-only provisioning' },
  limits: { callbackEvaluations: 200000, requestedTolerance: 1e-8, requestedMaxDepth: 20, depthStressMaxDepth: 1,
    packageFiles: packageFileLimit, packageBytes: packageBytesLimit, reportBytes: outputLimit },
  limitations: ['Synthetic scalar API and browser-load compatibility only; no production swap, scientific admission, accuracy certification, or domain acceptance.',
    'The package API exposes no interval count/status; parity with the native 32768-processed-interval limit is not established.',
    'No full SLME voltage/root solver is run. Only scalar solar/thermal integrands and the existing synthetic Jsc/J0rad oracle fields are compared.',
    'Depth warnings invalidate that scalar result; no returned partial value is accepted.',
    'All candidate material remains in hosted runner temporary storage. The artifact contains metadata and synthetic numeric results only.'] };

function save() {
  mkdirSync(reportDirectory, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  requireThat(bytes.length <= outputLimit, 'REPORT_LIMIT');
  writeFileSync(reportPath, bytes);
}
function setStage(value) { stage = value; report.progressStage = value; save(); }
function validateLockAndManifest() {
  const manifestBytes = readFileSync(path.join(packageRoot, 'package.json'));
  const lockBytes = readFileSync(path.join(packageRoot, 'package-lock.json'));
  const reviewed = JSON.parse(readFileSync('library-pipeline/solar-integrator-reviewed.json', 'utf8'));
  const manifest = JSON.parse(manifestBytes), lock = JSON.parse(lockBytes);
  const entry = lock.packages?.[`node_modules/${packageName}`];
  const pin = reviewed?.directPackage;
  requireThat(manifest.private === true && manifest.dependencies?.[packageName] === packageVersion
    && reviewed?.state === 'reviewed-direct-pin-only' && pin?.name === packageName && pin?.version === packageVersion
    && lock.lockfileVersion === 3 && lock.packages?.['']?.dependencies?.[packageName] === packageVersion
    && entry?.version === packageVersion && entry.resolved === `${registry}/${packageName}/-/${packageName}-${packageVersion}.tgz`
    && pin.resolved === entry.resolved && entry.integrity === pin.integrity
    && entry.license === pin.license && pin.license === 'MIT' && Object.keys(lock.packages).length === 2, 'PIN_OR_LOCK_MISMATCH');
  report.reviewedLock = { bytes: lockBytes.length, sha256: sha256(lockBytes), packageCount: 1 };
  return { manifestBytes, lockBytes };
}
function npmEnvironment(root) {
  const userConfig = path.join(root, 'user.npmrc'), globalConfig = path.join(root, 'global.npmrc');
  writeFileSync(userConfig, `registry=${registry}\nignore-scripts=true\naudit=false\nfund=false\n` +
    Object.entries(controls).map(([key, value]) => `${key}=${value}`).join('\n') + '\n', { flag: 'wx' });
  writeFileSync(globalConfig, '', { flag: 'wx' });
  const env = { ...process.env, NPM_CONFIG_USERCONFIG: userConfig, NPM_CONFIG_GLOBALCONFIG: globalConfig,
    NPM_CONFIG_CACHE: path.join(root, 'npm-cache'), NPM_CONFIG_REGISTRY: registry,
    NPM_CONFIG_IGNORE_SCRIPTS: 'true', NPM_CONFIG_AUDIT: 'false', NPM_CONFIG_FUND: 'false' };
  for (const [key, value] of Object.entries(controls)) env[`NPM_CONFIG_${key.replaceAll('-', '_').toUpperCase()}`] = value;
  return env;
}
function verifySourceControls(root, env) {
  const results = [];
  for (const key of Object.keys(controls)) {
    const probe = spawnSync('npm', ['config', 'get', key], { cwd: root, env, encoding: 'buffer', timeout: 30000, maxBuffer: 16384, windowsHide: true });
    const value = Buffer.isBuffer(probe.stdout) ? probe.stdout.toString('utf8').trim() : '';
    requireThat(!probe.error && probe.status === 0 && !probe.stderr?.length && value === 'none', 'NPM_SOURCE_CONTROL_FAILED');
    results.push({ key, verified: true, value });
  }
  report.sourceControls = results;
}
function inventoryPackage(root) {
  const packageDir = path.join(root, 'node_modules', packageName), base = path.resolve(packageDir);
  const files = [];
  function walk(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      requireThat(/^[A-Za-z0-9@._/-]{1,512}$/.test(relative) && !relative.split('/').some(part => !part || part === '.' || part === '..'), 'PACKAGE_METADATA_MISMATCH');
      const absolute = path.resolve(dir, entry.name), stat = lstatSync(absolute);
      requireThat(absolute.startsWith(base + path.sep) && !stat.isSymbolicLink(), 'PACKAGE_METADATA_MISMATCH');
      if (entry.isDirectory()) walk(absolute, relative);
      else {
        requireThat(stat.isFile() && stat.nlink === 1, 'PACKAGE_METADATA_MISMATCH');
        const bytes = readFileSync(absolute);
        files.push({ path: relative, bytes: bytes.length, sha256: sha256(bytes) });
        requireThat(files.length <= packageFileLimit && files.reduce((sum, item) => sum + item.bytes, 0) <= packageBytesLimit, 'PACKAGE_LIMIT');
      }
    }
  }
  walk(packageDir);
  const manifestBytes = readFileSync(path.join(packageDir, 'package.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const licenses = files.filter(item => /^licen[cs]e(?:\.|$)/i.test(path.posix.basename(item.path)));
  requireThat(manifest.name === packageName && manifest.version === packageVersion && manifest.license === 'MIT'
    && licenses.length > 0, 'PACKAGE_METADATA_MISMATCH');
  report.installedPackage = { name: manifest.name, version: manifest.version, license: manifest.license,
    manifestSHA256: sha256(manifestBytes), fileCount: files.length, totalBytes: files.reduce((sum, item) => sum + item.bytes, 0),
    licenseFiles: licenses, files };
}
async function fixtureConfiguration() {
  try {
    const { absorption, reference, scenario } = await import('../tests/solar/fixtures.ts');
    const { cases } = JSON.parse(readFileSync('tests/solar/oracles.json', 'utf8'));
    const base = absorption();
    return {
      constant: { absorption: base, scenario: scenario(), oracle: cases.constant },
      loss: { absorption: base, scenario: scenario({ fundamentalGapEV: 0.8 }), oracle: cases.loss },
      halfThickness: { absorption: base, scenario: scenario({ thicknessM: 2.5e-7 }), oracle: cases.halfThickness },
      ramp: { absorption: absorption({ samples: base.samples.map(row => ({ x: row.x, y: 2e5 + 4e5 * row.x })) }), scenario: scenario(), oracle: cases.ramp },
      reference: reference()
    };
  } catch { throw fixedError('FIXTURE_LOAD_FAILED'); }
}
function browserEntry(configuration) {
  const config = JSON.stringify(configuration);
  return `import * as namespace from '${packageName}';
import candidateDefault from '${packageName}';
const config=${config};
const candidate=typeof candidateDefault==='function'?candidateDefault:typeof namespace.default==='function'?namespace.default:typeof namespace.integrate==='function'?namespace.integrate:null;
const output={state:'running',apiAvailable:typeof candidate==='function',apiExport:candidate===namespace.integrate?'integrate':'default',cases:[],warnings:{standard:0,depth:0,callbackBudget:0,callbackBudgetCapped:false},callbackBudget:{limit:200000,evaluations:0,interrupted:false,warningCount:0,warningCountCapped:false},intervalBudget:{nativeLimit:32768,parity:'unknown-candidate-does-not-expose-interval-count'},checks:{analytic:false,throwPropagation:false,nonfiniteRejected:false,depthWarningObserved:false,warningRestored:true}};
const budgetSentinel=Object.freeze({kind:'evaluation-budget'}),nonfiniteSentinel=Object.freeze({kind:'nonfinite-integrand'}),throwSentinel=Object.freeze({kind:'callback-throw'});
function captureWarnings(work){const original=console.warn;let count=0,capped=false,value,error=null,restored=false;try{console.warn=()=>{if(count<16)count++;else capped=true;};try{value=work();}catch(problem){error=problem;}}finally{console.warn=original;restored=console.warn===original;}return {value,error,count,capped,restored};}
function tracked(fn,a,b,tolerance=1e-8,depth=20,cap=200000){let calls=0;const captured=captureWarnings(()=>candidate((x)=>{if(calls>=cap)throw budgetSentinel;calls++;const y=fn(x);if(!Number.isFinite(y))throw nonfiniteSentinel;return y;},a,b,tolerance,depth));return {value:Number.isFinite(captured.value)?captured.value:null,finite:Number.isFinite(captured.value),calls,warnings:captured.count,warningsCapped:captured.capped,restored:captured.restored,errorCode:captured.error===budgetSentinel?'CALLBACK_LIMIT':captured.error===nonfiniteSentinel?'NONFINITE_CALLBACK':captured.error?'CANDIDATE_THROW':null};}
function relError(value,expected){return expected===0?Math.abs(value):Math.abs(value-expected)/Math.abs(expected);}
function alphaAt(samples,x){for(let i=1;i<samples.length;i++){const a=samples[i-1],b=samples[i];if(x>=a.x&&x<=b.x){if(a.y===null||b.y===null)throw new Error();const t=(x-a.x)/(b.x-a.x);return a.y+(b.y-a.y)*t;}}throw new Error();}
function absorptivity(samples,thickness,x){return x<1?0:-Math.expm1(-2*alphaAt(samples,x)*thickness);}
const q=1.602176634e-19,k=1.380649e-23,h=6.62607015e-34,c=299792458;
function photonBlackbodyPerEV(x,temp){const ej=x*q,z=ej/(k*temp),logD=z>50?z+Math.log1p(-Math.exp(-z)):Math.log(Math.expm1(z));return Math.exp(Math.log(2*Math.PI)+2*Math.log(ej)+Math.log(q)-3*Math.log(h)-2*Math.log(c)-logD);}
function run(){
 if(!output.apiAvailable){output.state='failed';output.failureCode='CANDIDATE_API_UNAVAILABLE';window.__solarIntegratorProbeResult=output;return;}
 const c1=tracked(()=>3,-2,4),c2=tracked(x=>x,0,1);output.checks.warningRestored=c1.restored&&c2.restored;output.warnings.standard=c1.warnings+c2.warnings;
 output.analyticResults={constant:{value:c1.value,finite:c1.finite,pass:c1.finite&&c1.value===18&&c1.warnings===0},linear:{value:c2.value,finite:c2.finite,pass:c2.finite&&Math.abs(c2.value-.5)<1e-12&&c2.warnings===0}};
 output.checks.analytic=output.analyticResults.constant.pass&&output.analyticResults.linear.pass;
 for(const [name,item] of Object.entries(config).filter(([key])=>key!=='reference')){
  const samples=item.absorption.samples,thickness=item.scenario.thicknessM,temp=item.scenario.temperatureK,ref=config.reference.samples;
  let solar={value:null,finite:false,calls:0,warnings:0,restored:true,errorCode:'CASE_NOT_RUN'},thermal={...solar};
  try{solar=tracked(x=>absorptivity(samples,thickness,x)*ref[0].y/x,1,3);}catch{solar={...solar,errorCode:'FIXTURE_INTEGRAND_FAILED'};}
  try{thermal=tracked(x=>absorptivity(samples,thickness,x)*photonBlackbodyPerEV(x,temp)*q,1,3);}catch{thermal={...thermal,errorCode:'FIXTURE_INTEGRAND_FAILED'};}
  const expectedSolar=Number(item.oracle.jsc),expectedThermal=Number(item.oracle.j0rad);
  const solarError=solar.finite?relError(solar.value,expectedSolar):null,thermalError=thermal.finite?relError(thermal.value,expectedThermal):null;
  const solarPass=solar.finite&&solar.warnings===0&&solarError<=2e-7,thermalPass=thermal.finite&&thermal.warnings===0&&thermalError<=2e-7;
  output.cases.push({name,state:solarPass&&thermalPass?'passed':'failed',solarValue:solar.finite?solar.value:null,thermalValue:thermal.finite?thermal.value:null,
   solarFinite:solar.finite,thermalFinite:thermal.finite,solarRelativeError:solarError,thermalRelativeError:thermalError,solarPass,thermalPass,
   callbackEvaluations:solar.calls+thermal.calls,warningCount:solar.warnings+thermal.warnings,warningCountCapped:solar.warningsCapped||thermal.warningsCapped,
   oracleFields:['jsc','j0rad'],failureCodes:[solar.errorCode,thermal.errorCode].filter(Boolean)});
  output.warnings.standard+=solar.warnings+thermal.warnings;output.checks.warningRestored=output.checks.warningRestored&&solar.restored&&thermal.restored;
 }
 const thrown=captureWarnings(()=>candidate(()=>{throw throwSentinel;},0,1,1e-8,20));output.checks.throwPropagation=thrown.error===throwSentinel;output.checks.warningRestored=output.checks.warningRestored&&thrown.restored;
 const nonfinite=captureWarnings(()=>{let calls=0;return candidate(()=>{if(++calls>64)throw budgetSentinel;return NaN;},0,1,1e-8,1);});
 output.nonfiniteProbe={finiteResult:Number.isFinite(nonfinite.value),callbackBoundReached:nonfinite.error===budgetSentinel,warningCount:nonfinite.count,warningCountCapped:nonfinite.capped};
 output.checks.nonfiniteRejected=nonfinite.error!==null&&!Number.isFinite(nonfinite.value)&&nonfinite.error!==budgetSentinel||nonfinite.error===null&&(!Number.isFinite(nonfinite.value)||nonfinite.count>0);
 output.checks.warningRestored=output.checks.warningRestored&&nonfinite.restored;
 const depth=captureWarnings(()=>candidate(x=>x<.333333333333?1:0,0,1,1e-14,1));
 output.warnings.depth=depth.count;output.depthWarningCountCapped=depth.capped;output.checks.depthWarningObserved=depth.count>0||depth.capped;
 output.depthResultAccepted=depth.error===null&&depth.count===0&&!depth.capped&&Number.isFinite(depth.value);
 output.checks.warningRestored=output.checks.warningRestored&&depth.restored;
 let evaluations=0;const budget=captureWarnings(()=>candidate(x=>{if(evaluations>=200000)throw budgetSentinel;evaluations++;return Math.sin(1e5*x)+.01*x*x;},0,1,1e-10,20));
 output.callbackBudget={limit:200000,evaluations,interrupted:budget.error===budgetSentinel,warningCount:budget.count,warningCountCapped:budget.capped};
 output.warnings.callbackBudget=budget.count;output.warnings.callbackBudgetCapped=budget.capped;output.checks.warningRestored=output.checks.warningRestored&&budget.restored;
 output.checks.callbackBudgetInterrupted=output.callbackBudget.interrupted;
 output.checks.depthPartialDiscarded=!output.depthResultAccepted;
 output.state=output.cases.every(item=>item.state==='passed')&&output.checks.analytic&&output.checks.throwPropagation&&output.checks.nonfiniteRejected
  &&output.checks.depthWarningObserved&&output.checks.depthPartialDiscarded&&output.checks.callbackBudgetInterrupted&&output.checks.warningRestored?'passed':'failed';
 window.__solarIntegratorProbeResult=output;
}
try{run();}catch{output.state='failed';output.failureCode='BROWSER_CHECK_FAILED';window.__solarIntegratorProbeResult=output;}
`;
}
async function main() {
  try {
    assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
    requireThat(process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
      && process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.RUNNER_OS === 'Linux'
      && /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '') && process.env.GITHUB_RUN_ATTEMPT === '1', 'HOSTED_GUARD_FAILED');
    requireThat(process.version === 'v24.22.3', 'NODE_VERSION_REQUIRED');
    requireThat(execFileSync('npm', ['--version'], { encoding: 'utf8', timeout: 30000 }).trim() === '11.19.1', 'NPM_VERSION_REQUIRED');
    requireThat(process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP), 'RUNNER_TEMP_INVALID');
    report.sourceHashes = hashMap(sourceFiles); report.dependencyHashes = hashMap(dependencyFiles); save();
    const { manifestBytes, lockBytes } = validateLockAndManifest();
    tempRoot = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'crystal-solar-integrator-probe-'));
    const absoluteTemp = path.resolve(tempRoot), runnerBase = path.resolve(process.env.RUNNER_TEMP) + path.sep;
    requireThat(absoluteTemp.startsWith(runnerBase) && statSync(absoluteTemp).isDirectory(), 'RUNNER_TEMP_INVALID');
    copyFileSync(path.join(packageRoot, 'package.json'), path.join(tempRoot, 'package.json'), 0);
    copyFileSync(path.join(packageRoot, 'package-lock.json'), path.join(tempRoot, 'package-lock.json'), 0);
    const env = npmEnvironment(tempRoot); verifySourceControls(tempRoot, env); save();
    setStage('candidate-npm-ci');
    const install = spawnSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', `--registry=${registry}`,
      '--allow-git=none', '--allow-directory=none', '--allow-file=none', '--allow-remote=none'],
    { cwd: tempRoot, env, encoding: 'buffer', timeout: 180000, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
    const stdout = Buffer.isBuffer(install.stdout) ? install.stdout : Buffer.from(install.stdout ?? ''), stderr = Buffer.isBuffer(install.stderr) ? install.stderr : Buffer.from(install.stderr ?? '');
    report.candidateInstall = { exitCode: install.status, errorCode: /^[A-Z0-9_]{1,48}$/.test(install.error?.code ?? '') ? install.error.code : null,
      elapsedMs: Date.now() - startedAt, stdoutBytes: stdout.length, stdoutSHA256: sha256(stdout), stderrBytes: stderr.length, stderrSHA256: sha256(stderr),
      lifecycleScriptsDisabled: true, lockBytes: lockBytes.length, manifestBytes: manifestBytes.length };
    save(); requireThat(!install.error && install.status === 0, 'NPM_INSTALL_FAILED');
    inventoryPackage(tempRoot); save();
    setStage('browser-fixture-build');
    const fixtureConfig = await fixtureConfiguration();
    const dist = path.join(tempRoot, 'dist'); mkdirSync(dist, { recursive: true });
    const entry = browserEntry(fixtureConfig);
    const candidateOnlySource = `import * as namespace from '${packageName}'; import candidateDefault from '${packageName}'; ` +
      `const candidate=typeof candidateDefault==='function'?candidateDefault:typeof namespace.default==='function'?namespace.default:typeof namespace.integrate==='function'?namespace.integrate:null; ` +
      `if(typeof candidate!=='function')throw new Error('API_UNAVAILABLE'); globalThis.__candidateAPI=candidate;`;
    const candidateOnlyEntry = path.join(tempRoot, 'candidate-only-size-entry.mjs');
    const harnessEntry = path.join(tempRoot, 'solar-integrator-probe-entry.mjs');
    writeFileSync(candidateOnlyEntry, candidateOnlySource, { flag: 'wx' });
    writeFileSync(harnessEntry, entry, { flag: 'wx' });
    const outputBytes = result => {
      const outputs = (Array.isArray(result) ? result : [result]).flatMap(item => Array.isArray(item?.output) ? item.output : []);
      const chunks = outputs.filter(item => item?.type === 'chunk' && typeof item.code === 'string');
      requireThat(chunks.length === 1, 'BUNDLE_FAILED');
      return Buffer.from(chunks[0].code, 'utf8');
    };
    const buildOptions = entryPath => ({ root: tempRoot, configFile: false, logLevel: 'silent', clearScreen: false,
      build: { write: false, outDir: dist, emptyOutDir: false, minify: false,
        lib: { entry: entryPath, name: 'SolarIntegratorProbe', formats: ['iife'], fileName: () => 'probe.js' } } });
    let viteBuild;
    try {
      viteBuild = (await import('vite')).build;
    } catch (error) {
      report.buildFailure = safeBuildFailure(error, 'vite-import'); save(); throw fixedError('BUNDLE_FAILED');
    }
    let candidateOnlyBytes;
    try { candidateOnlyBytes = outputBytes(await viteBuild(buildOptions(candidateOnlyEntry))); }
    catch (error) { report.buildFailure = safeBuildFailure(error, 'candidate-only-bundle-build'); save(); throw fixedError('BUNDLE_FAILED'); }
    report.candidateOnlyBundle = { rawBytes: candidateOnlyBytes.length, gzipBytes: gzipSync(candidateOnlyBytes, { level: 9 }).length,
      format: 'unminified-iife-with-small-api-export-wrapper', retainedInMemoryOnly: true, executed: false };
    let harnessBytes;
    try { harnessBytes = outputBytes(await viteBuild(buildOptions(harnessEntry))); }
    catch (error) { report.buildFailure = safeBuildFailure(error, 'harness-bundle-build'); save(); throw fixedError('BUNDLE_FAILED'); }
    requireThat(harnessBytes.length <= 2 * 1024 * 1024, 'BUNDLE_FAILED');
    writeFileSync(path.join(dist, 'probe.js'), harnessBytes, { flag: 'wx' });
    writeFileSync(path.join(dist, 'index.html'), '<!doctype html><meta charset="utf-8"><script src="/crystal-developer/probe.js"></script>', { flag: 'wx' });
    setStage('hosted-browser');
    const started = Date.now();
    await withHostedBrowser({ dist, port: 43297, report, save, existingArtifact: true, metadataOnlyErrors: true,
      secureFixture: true, browserEngines: ['chromium'], browserProvisionTimeoutMs: 600000,
      installOSDependencies: false, browserLaunchFailureHints: true }, async ({ context, url }) => {
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      requireThat(response && response.status() < 400, 'BROWSER_CHECK_FAILED');
      await page.waitForFunction(() => ['passed','failed'].includes(window.__solarIntegratorProbeResult?.state), null, { timeout: 30000 });
      const measured = await page.evaluate(() => {
        const result = window.__solarIntegratorProbeResult;
        const script = performance.getEntriesByName(location.origin + '/crystal-developer/probe.js').at(-1);
        return { result, pageLoadMs: performance.now(), bundleLoadMs: Number.isFinite(script?.duration) ? script.duration : null };
      });
      report.fixtureResults = measured.result ?? { state: 'failed', failureCode: 'BROWSER_CHECK_FAILED' };
      report.browserMeasurement = { browser: 'chromium', pageLoadMs: measured.pageLoadMs, candidateBundleLoadMs: measured.bundleLoadMs,
        elapsedSinceNavigationMs: Date.now() - started, bundleRawBytes: report.assets.find(item => item.path === 'probe.js')?.bytes ?? null,
        bundleGzipBytes: report.assets.find(item => item.path === 'probe.js')?.gzipBytes ?? null };
      save();
      requireThat(measured.result?.state === 'passed', 'BROWSER_CHECK_FAILED');
    });
    report.state = 'passed-software-probe-interval-parity-unresolved'; report.progressStage = 'complete';
  } catch (error) {
    report.state = 'failed'; report.progressStage = stage;
    const value = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code')?.value : null;
    report.failure = { code: safeCodes.has(value) ? value : 'BROWSER_CHECK_FAILED' };
    process.exitCode = 1;
  } finally {
    if (tempRoot) {
      try { const absolute = path.resolve(tempRoot), base = path.resolve(process.env.RUNNER_TEMP ?? '') + path.sep;
        requireThat(absolute.startsWith(base) && path.basename(absolute).startsWith('crystal-solar-integrator-probe-'), 'CLEANUP_FAILED');
        rmSync(absolute, { recursive: true, force: true }); report.cleanup = { temporaryDirectoryRemoved: true }; }
      catch { report.cleanup = { temporaryDirectoryRemoved: false }; report.state = 'failed'; report.failure = { code: 'CLEANUP_FAILED' }; process.exitCode = 1; }
    }
    try { save(); } catch { report.state = 'failed'; report.failure = { code: 'REPORT_LIMIT' }; process.exitCode = 1; }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { process.exitCode = 1; });
