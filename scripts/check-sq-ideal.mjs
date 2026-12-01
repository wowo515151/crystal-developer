import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files=['solar-pipeline/sq-ideal-policy.json','tests/solar/sq-ideal-oracles.py','tests/solar/sq-ideal-oracles.json','tests/solar/sq-ideal.test.ts',
  'scripts/check-sq-ideal.mjs','docs/sq-ideal-reference.md','.github/workflows/sq-ideal.yml'];
const dependencies=['packages/solar/src/slme.ts','packages/spectra/src/constants.ts','packages/spectra/src/series.ts','packages/spectra/src/integrate.ts',
  'packages/contracts/src/json.ts','packages/imports/src/json.ts','tests/solar/slme.test.ts','tests/solar/fixtures.ts','tests/solar/oracles.json',
  'scripts/acquisition.mjs','scripts/bootstrap-policy.mjs','scripts/hosted-browser.mjs','scripts/workflow-readiness.mjs',
  'data-pipeline/pipeline.py','data-pipeline/normalization.py','data-pipeline/reviewed-pins.json','package-lock.json'];
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const report={schema:1,task:'published-SQ-ideal-blackbody-finite-v1-benchmark',state:'running',sourceRepository:process.env.GITHUB_REPOSITORY,
  sourceCommit:process.env.GITHUB_SHA,sourceRef:process.env.GITHUB_REF,workflowRunId:process.env.GITHUB_RUN_ID,workflowRunAttempt:process.env.GITHUB_RUN_ATTEMPT,
  checks:[],scientificAdmission:false,globalMaximumProved:false,realMaterial:false,publicAvailability:'unavailable',
  limitations:['One published ideal mathematical reference at Eg1.1eV, not a real material or evidence of a global maximum.',
    'Original two-face currents and incident power per projected area are uniformly divided by two. Native densities are per total emitting area, not original projected-area device currents.',
    'The opaque limit makes the generic double-pass optical parameter immaterial; no original rear mirror or one-emitting-face geometry is inferred.',
    'Own Planck theory supplies finite eV grids, with no acquired spectrum, article, figure or executable code.',
    'The 30 percent reference is low precision. Its one percentage point compatibility criterion is not experimental uncertainty or the fine numerical criterion.',
    'Finite cutoff, interpolation, geometric series truncation, opacity and binary64 effects remain separate; no certified combined interval or infinite-band native equivalence.',
    'Exact nominal SI constants and source parameters do not establish physical-device accuracy or uncertainty.',
    'Only fixed metadata, numeric theoretical results, codes, source positions, counts and hashes return; no source or exception bodies.']};
let activeCheck='hosted policy';
function save(){mkdirSync('sq-ideal-evidence',{recursive:true});const text=JSON.stringify(report,null,2)+'\n';assert.ok(Buffer.byteLength(text)<=262144);writeFileSync('sq-ideal-evidence/report.json',text);}
function python(args){const result=spawnSync('/usr/bin/python3',['-I','-B',...args],{timeout:60000,maxBuffer:65536,encoding:'utf8',windowsHide:true});
  report.lastPython={status:result.status,stdoutBytes:Buffer.byteLength(result.stdout??''),stderrBytes:Buffer.byteLength(result.stderr??''),stdoutSHA256:sha(result.stdout??''),stderrSHA256:sha(result.stderr??'')};
  save();assert.equal(result.error,undefined);assert.equal(result.status,0);return result;}
try{
  assertHostedEnvironment();assertNoRootExtensions(process.cwd());save();activeCheck='strict benchmark and unchanged finite v1 source';
  const {default:ts}=await import('typescript');
  const program=ts.createProgram(['tests/solar/sq-ideal.test.ts','tests/solar/slme.test.ts'],{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
    strict:true,noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,resolveJsonModule:true,allowSyntheticDefaultImports:true,types:[],lib:['lib.es2022.d.ts']});
  const diagnostics=ts.getPreEmitDiagnostics(program);report.typeDiagnosticCount=diagnostics.length;
  report.typeDiagnostics=diagnostics.slice(0,128).map(item=>{const relative=item.file&&path.relative(process.cwd(),item.file.fileName).replaceAll('\\','/'),file=relative&&!relative.startsWith('../')&&/^[A-Za-z0-9_.@/-]{1,512}$/.test(relative)?relative:undefined,
    pos=item.file&&item.start!==undefined?item.file.getLineAndCharacterOfPosition(item.start):undefined;return{code:item.code,...(file?{file}:{}),...(pos?{line:pos.line+1,column:pos.character+1}:{})};});save();assert.equal(diagnostics.length,0);
  activeCheck='reviewed hosted Python image';
  python(['-c',"import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_sq_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  report.pythonPin=JSON.parse(readFileSync('data-pipeline/reviewed-pins.json','utf8')).python;
  activeCheck='independent 80 digit series linear source integrals and Newton oracle';
  const oracle=python(['tests/solar/sq-ideal-oracles.py','--check']),meta=JSON.parse(oracle.stdout);
  assert.equal(meta.state,'passed');assert.match(meta.oracleSHA256,/^[a-f0-9]{64}$/);assert.ok(Number.isSafeInteger(meta.seriesCalls)&&meta.seriesCalls===7);
  assert.ok(Number.isSafeInteger(meta.maximumSeriesTerms)&&meta.maximumSeriesTerms<=40000);
  report.independentOracle={state:'passed',outputUTF8SHA256:meta.oracleSHA256,seriesCalls:meta.seriesCalls,maximumSeriesTerms:meta.maximumSeriesTerms};save();
  const test=async(name,work)=>{assert.ok(typeof name==='string'&&name.length<=200&&/^[A-Za-z0-9 ,.:;()/-]+$/.test(name));activeCheck=name;await work();report.checks.push({name,state:'passed'});save();};
  const {runSQIdealChecks}=await import('../tests/solar/sq-ideal.test.ts');report.benchmark=await runSQIdealChecks(test,async text=>sha(text));report.benchmarkGroups=report.checks.length;assert.equal(report.benchmarkGroups,12);
  const {runSLMEChecks}=await import('../tests/solar/slme.test.ts');await runSLMEChecks(test);report.unchangedGroups=report.checks.length-report.benchmarkGroups;assert.equal(report.unchangedGroups,21);
  report.caseCount=report.checks.length;assert.equal(report.caseCount,33);report.state='succeeded-software-mathematical-reference';
}catch(error){report.state='failed';report.failure={check:activeCheck,...browserErrorMetadata(error),...(typeof error?.field==='string'&&/^[A-Za-z0-9_.]{1,100}$/.test(error.field)?{field:error.field}:{})};process.exitCode=1;}
report.sourceHashes=Object.fromEntries(files.map(file=>[file,sha(readFileSync(file))]));report.dependencyHashes=Object.fromEntries(dependencies.map(file=>[file,sha(readFileSync(file))]));save();
