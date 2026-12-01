import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files=['packages/thermoelectric/src/types.ts','packages/thermoelectric/src/curves.ts','packages/thermoelectric/src/derive.ts',
  'tests/thermoelectric/fixtures.ts','tests/thermoelectric/cases.ts','tests/thermoelectric/oracles.py','tests/thermoelectric/oracles.json','tests/import-json-number/cases.ts',
  'docs/thermoelectric-data.md','scripts/check-thermoelectric.mjs','.github/workflows/thermoelectric.yml'];
const dependencies=['packages/core/src/properties.ts','packages/spectra/src/series.ts','packages/spectra/src/constants.ts','packages/imports/src/json.ts','packages/contracts/src/json.ts',
  'packages/contracts/generated/manifest.json','scripts/generate-contracts.mjs','scripts/acquisition.mjs','scripts/bootstrap-policy.mjs','scripts/hosted-browser.mjs',
  'scripts/workflow-readiness.mjs','data-pipeline/pipeline.py','data-pipeline/normalization.py','data-pipeline/reviewed-pins.json','package-lock.json'];
const sha=raw=>createHash('sha256').update(raw).digest('hex');
const report={schema:1,task:'native-matched-thermoelectric-curve-foundation',state:'running',sourceRepository:process.env.GITHUB_REPOSITORY,sourceCommit:process.env.GITHUB_SHA,
  sourceRef:process.env.GITHUB_REF,workflowRunId:process.env.GITHUB_RUN_ID,workflowRunAttempt:process.env.GITHUB_RUN_ATTEMPT,checks:[],scientificAdmission:false,
  limitations:['Synthetic nominal arithmetic and native validation only; no Starrydata or real reference is acquired or scientifically admitted.',
    'Exact source snapshot paper specimen context and temperature joins only. No interpolation or generic source-family compatibility.',
    'Known arithmetic is not a measured or eligible PropertyRecord. Native approval pins bind exact data and source association, not physical truth.',
    'Assumed electronic relaxation and carrier-model context remain conditional. No missing lattice term or electronic-only total is accepted.',
    'Input uncertainty is preserved but not propagated without a correlation model. Experimental/device efficiency and candidate-model coverage remain unsupported.',
    'Finite scalar synchronous work is not Worker CPU isolation. Public SDK, schemas, R1 deriveZT and model availability are unchanged.',
    'Only fixed metadata, source positions, codes, counts and hashes return; no curve/source/exception bodies.']};
let activeCheck='hosted policy';
function save(){mkdirSync('thermoelectric-evidence',{recursive:true});const raw=JSON.stringify(report,null,2)+'\n';assert.ok(Buffer.byteLength(raw)<=262144);writeFileSync('thermoelectric-evidence/report.json',raw);}
function python(args){const r=spawnSync('/usr/bin/python3',['-I','-B',...args],{timeout:60000,maxBuffer:65536,encoding:'utf8',windowsHide:true});
  report.lastPython={status:r.status,stdoutBytes:Buffer.byteLength(r.stdout??''),stderrBytes:Buffer.byteLength(r.stderr??''),stdoutSHA256:sha(r.stdout??''),stderrSHA256:sha(r.stderr??'')};save();assert.equal(r.error,undefined);assert.equal(r.status,0);return r;}
try{
  assertHostedEnvironment();assertNoRootExtensions(process.cwd());save();activeCheck='manifest-bound generated native type input';
  const manifest=JSON.parse(readFileSync('packages/contracts/generated/manifest.json','utf8')),dto='packages/contracts/generated/dtos.d.ts';
  const dtoHash=sha(readFileSync(dto));assert.equal(dtoHash,manifest.outputHashes[dto]);report.generatedArtifacts={[dto]:{sha256:dtoHash,manifestBound:true}};save();
  activeCheck='strict new curve foundation and actual native physical units';const{default:ts}=await import('typescript');
  const program=ts.createProgram(files.filter(f=>f.endsWith('.ts')),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
    strict:true,noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,resolveJsonModule:true,allowSyntheticDefaultImports:true,types:[],lib:['lib.es2022.d.ts']});
  const diagnostics=ts.getPreEmitDiagnostics(program);report.typeDiagnosticCount=diagnostics.length;
  report.typeDiagnostics=diagnostics.slice(0,128).map(d=>{const relative=d.file&&path.relative(process.cwd(),d.file.fileName).replaceAll('\\','/'),file=relative&&!relative.startsWith('../')&&/^[A-Za-z0-9_.@/-]{1,512}$/.test(relative)?relative:undefined,
    p=d.file&&d.start!==undefined?d.file.getLineAndCharacterOfPosition(d.start):undefined;return{code:d.code,...(file?{file}:{}),...(p?{line:p.line+1,column:p.character+1}:{})};});save();assert.equal(diagnostics.length,0);
  activeCheck='reviewed Python image';python(['-c',"import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_te_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.assert_hosted(json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes()))"]);
  activeCheck='independent 80 digit nominal SI oracle';const result=JSON.parse(python(['tests/thermoelectric/oracles.py','--check']).stdout);assert.equal(result.state,'passed');assert.equal(result.cases,4);assert.equal(result.precision,80);report.independentOracle={state:'passed',cases:4,precision:80};
  const test=async(name,work)=>{assert.ok(typeof name==='string'&&name.length<=200&&/^[A-Za-z0-9 ,.:;()/-]+$/.test(name));activeCheck=name;await work();report.checks.push({name,state:'passed'});save();};
  const {runImportJsonNumberChecks}=await import('../tests/import-json-number/cases.ts');await runImportJsonNumberChecks(test);report.importJsonGroups=report.checks.length;assert.equal(report.importJsonGroups,10);
  const {runThermoelectricChecks}=await import('../tests/thermoelectric/cases.ts');await runThermoelectricChecks(test,async text=>sha(text));report.thermoelectricGroups=report.checks.length-report.importJsonGroups;assert.equal(report.thermoelectricGroups,23);
  report.caseCount=report.checks.length;assert.equal(report.caseCount,33);report.state='succeeded-software-foundation';
}catch(error){report.state='failed';report.failure={check:activeCheck,...browserErrorMetadata(error),...(typeof error?.field==='string'&&/^[A-Za-z0-9_.]{1,100}$/.test(error.field)?{field:error.field}:{})};process.exitCode=1;}
report.sourceHashes=Object.fromEntries(files.map(f=>[f,sha(readFileSync(f))]));report.dependencyHashes=Object.fromEntries(dependencies.map(f=>[f,sha(readFileSync(f))]));save();
