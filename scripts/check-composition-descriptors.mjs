import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files = ['model-pipeline/composition-descriptors.py', 'packages/models/src/composition-descriptors.ts',
  'tests/model-training/test_composition_descriptors.py', 'tests/models/composition-descriptors.test.ts',
  'docs/composition-descriptors.md', 'scripts/check-composition-descriptors.mjs', '.github/workflows/composition-descriptors.yml'];
const dependencies = ['packages/contracts/schemas/v1/Element.schema.json', 'packages/contracts/schemas/v1/Composition.schema.json',
  'packages/contracts/generated/manifest.json', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/core/src/composition.ts', 'packages/core/src/rational.ts', 'tests/composition/fixtures.ts', 'package-lock.json',
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/hosted-browser.mjs', 'scripts/workflow-readiness.mjs',
  'scripts/generate-contracts.mjs', 'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'atomic-number-stoichiometry-descriptor-foundation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY,
  sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], limitations: ['First-party numerical descriptor profile only; no real labels, fit, acquisition, admission, scientific accuracy or SDK activation.',
    'Atomic numbers use only the exact accepted 118-symbol Element enum order. No mass, radius, electronegativity or inherited property table.',
    'Exact nominal positive ratios precede binary64 point estimates. Numerical rounding is not measurement uncertainty.',
    'Unitless composition entropy is a feature, not thermodynamic entropy. Composition features do not identify a Phase or Specimen.',
    'Native generated validation and core normalization use existing reviewed dependencies on the hosted runner only.',
    'Reports contain fixed names, codes, positions, counts and hashes, never source, input, coefficients or exception bodies.'] };
let activeCheck = 'hosted-policy';
function save() { mkdirSync('composition-descriptor-evidence', { recursive: true }); const data = JSON.stringify(report, null, 2)+'\n'; assert.ok(Buffer.byteLength(data)<=262144); writeFileSync('composition-descriptor-evidence/report.json',data); }
function python(args, permitReportedFailure = false) {
  const child = spawnSync('/usr/bin/python3',['-I','-B',...args],{timeout:60000,maxBuffer:262144,encoding:'utf8',windowsHide:true});
  report.lastPython = {status:child.status,stdoutBytes:Buffer.byteLength(child.stdout??''),stderrBytes:Buffer.byteLength(child.stderr??''),
    stdoutSHA256:sha(child.stdout??''),stderrSHA256:sha(child.stderr??''),signal:['SIGTERM','SIGKILL'].includes(child.signal)?child.signal:null};
  save(); if (!permitReportedFailure) assert.equal(child.status,0); assert.equal(child.error,undefined); return child;
}
function pythonTestMetadata(raw) {
  assert.ok(Buffer.byteLength(raw)<=16384); const value=JSON.parse(raw);
  assert.equal(value.schema,1); assert.ok(['passed','failed'].includes(value.state)); assert.ok(['module-import','unit-tests'].includes(value.stage));
  assert.ok(Number.isSafeInteger(value.testsRun)&&value.testsRun>=0&&value.testsRun<=14); assert.ok(Array.isArray(value.failures)&&value.failures.length<=16);
  const names=new Set(['AssertionError','DescriptorError','ImportError','ModuleNotFoundError','SyntaxError','ValueError','TypeError','KeyError','OverflowError','RecursionError','OSError','UnclassifiedError']);
  const failures=value.failures.map(row=>{
    assert.ok(typeof row.test==='string'&&/^(?:module_import|test_[a-z0-9_]{1,100})$/.test(row.test)&&names.has(row.name));
    const result={test:row.test,name:row.name};
    if(row.code!==undefined) {assert.ok(typeof row.code==='string'&&/^[A-Z_]{1,80}$/.test(row.code));result.code=row.code;}
    if(row.file!==undefined) {assert.ok(typeof row.file==='string'&&/^(?:model-pipeline|tests\/model-training)\/[A-Za-z0-9_.-]{1,128}\.py$/.test(row.file));
      assert.ok(Number.isSafeInteger(row.line)&&row.line>0&&row.line<=10000&&/^[a-f0-9]{64}$/.test(row.sourceSHA256));Object.assign(result,{file:row.file,line:row.line,sourceSHA256:row.sourceSHA256});}
    return result;
  });
  return {schema:1,state:value.state,stage:value.stage,testsRun:value.testsRun,failures};
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  activeCheck = 'manifest-bound-generated-artifacts';
  const manifest = JSON.parse(readFileSync('packages/contracts/generated/manifest.json','utf8'));
  report.generatedArtifacts = Object.fromEntries(['packages/contracts/generated/validators.mjs','packages/contracts/generated/dtos.d.ts'].map(file=>{
    const hash=sha(readFileSync(file)); assert.equal(hash,manifest.outputHashes[file]); return [file,{sha256:hash,manifestBound:true}];
  })); save();
  activeCheck = 'strict-descriptor-and-authoritative-core-source';
  const { default:ts } = await import('typescript');
  const roots=[...files.filter(file=>file.endsWith('.ts')),'packages/core/src/composition.ts','packages/core/src/rational.ts','tests/composition/fixtures.ts'];
  const program=ts.createProgram(roots,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
    strict:true,noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,types:[],lib:['lib.es2022.d.ts']});
  const diagnostics=ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount=diagnostics.length;
  report.typeDiagnostics=diagnostics.slice(0,128).map(item=>{const relative=item.file&&path.relative(process.cwd(),item.file.fileName).replaceAll('\\','/'),
    file=relative&&!relative.startsWith('../')&&/^[A-Za-z0-9_.@/-]{1,512}$/.test(relative)?relative:undefined,
    pos=item.file&&item.start!==undefined?item.file.getLineAndCharacterOfPosition(item.start):undefined;
    return {code:item.code,...(file?{file}:{}),...(pos?{line:pos.line+1,column:pos.character+1}:{})};}); save(); assert.equal(diagnostics.length,0);
  activeCheck='reviewed-hosted-python-image-pin';
  python(['-c',"import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_descriptor_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);p=json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes());m.assert_hosted(p)"]);
  report.pythonPin=JSON.parse(readFileSync('data-pipeline/reviewed-pins.json','utf8')).python;
  activeCheck='python-independent-analytic-and-rational-tests';
  const unit=python(['tests/model-training/test_composition_descriptors.py','--metadata'],true);
  report.pythonTests=pythonTestMetadata(unit.stdout);save();assert.equal(unit.status,0);assert.equal(report.pythonTests.state,'passed');
  assert.equal(report.pythonTests.testsRun,14);assert.equal(report.pythonTests.failures.length,0);report.pythonGroups=report.pythonTests.testsRun;
  activeCheck='own-synthetic-parity-export'; const fixture=python(['tests/model-training/test_composition_descriptors.py','--export']);
  assert.ok(Buffer.byteLength(fixture.stdout)<=65536); const parity=JSON.parse(fixture.stdout); report.syntheticFixtureSHA256=sha(fixture.stdout);
  const test=async(name,work)=>{assert.ok(typeof name==='string'&&name.length<=200&&/^[A-Za-z0-9 ,.:;()/-]+$/.test(name));activeCheck=name;await work();report.checks.push({name,state:'passed'});save();};
  const {runCompositionDescriptorChecks,runCompositionDescriptorParityChecks}=await import('../tests/models/composition-descriptors.test.ts');
  const native=await import('../packages/models/src/composition-descriptors.ts'), hash=async text=>sha(text), elementText=readFileSync('packages/contracts/schemas/v1/Element.schema.json','utf8');
  await runCompositionDescriptorChecks(hash,elementText,test); report.nativeGroups=report.checks.length; assert.equal(report.nativeGroups,15);
  const profile=await native.createCompositionDescriptorProfile(elementText,hash);
  await runCompositionDescriptorParityChecks(parity,profile,test); report.parityGroups=report.checks.length-report.nativeGroups; assert.equal(report.parityGroups,3);
  activeCheck='actual-generated-composition-and-native-rational-services';
  const validators=await import('../packages/contracts/generated/validators.mjs'),{default:Fraction}=await import('fraction.js'),
    {normalizeComposition}=await import('../packages/core/src/composition.ts'),{RationalArithmetic}=await import('../packages/core/src/rational.ts'),
    {syntheticProvenance}=await import('../tests/composition/fixtures.ts');
  const contracts={validateComposition:validators.validateComposition,elements:JSON.parse(elementText).enum};
  const raw={id:'descriptor-fixture-water',kind:'composition',formulaLabel:'H2O',basis:'atom-count-ratio',basisStatus:'exact',
    elements:[{element:'O',amount:'2/2'},{element:'H',amount:'4/2'}],provenance:syntheticProvenance};
  await test('Actual generated Composition and native rational normalization feed identical descriptors',()=>{
    assert.equal(validators.validateComposition(raw),true); const c=normalizeComposition(raw,contracts,new RationalArithmetic(Fraction));
    const vector=native.prepareCompositionDescriptors(profile,{basis:c.basis,basisStatus:c.basisStatus,elements:c.elements});
    assert.equal(native.compositionDescriptorValues(profile,vector)[12],1/3); assert.equal(Object.isFrozen(c),true);
  });
  await test('Actual native validator rejects forged provenance and duplicate composition entries',()=>{
    assert.throws(()=>normalizeComposition({...raw,provenance:{}},contracts,new RationalArithmetic(Fraction)));
    assert.throws(()=>normalizeComposition({...raw,elements:[{element:'H',amount:'1'},{element:'H',amount:'2'}]},contracts,new RationalArithmetic(Fraction)));
    const c=normalizeComposition({...raw,basisStatus:'unknown'},contracts,new RationalArithmetic(Fraction));
    assert.throws(()=>native.prepareCompositionDescriptors(profile,{basis:c.basis,basisStatus:c.basisStatus,elements:c.elements}));
  });
  report.authoritativeGroups=report.checks.length-report.nativeGroups-report.parityGroups; assert.equal(report.authoritativeGroups,2);
  report.caseCount=report.pythonGroups+report.checks.length; assert.equal(report.caseCount,34); report.state='succeeded';
} catch(error) {report.state='failed';report.failure={check:activeCheck,...browserErrorMetadata(error),
  ...(typeof error?.field==='string'&&/^[A-Z_]{1,100}$/.test(error.field)?{field:error.field}:{})};process.exitCode=1;}
report.sourceHashes=Object.fromEntries(files.map(file=>[file,sha(readFileSync(file))]));
report.dependencyHashes=Object.fromEntries(dependencies.map(file=>[file,sha(readFileSync(file))]));save();
