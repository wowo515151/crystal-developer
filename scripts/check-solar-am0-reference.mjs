import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
const files=['solar-reference/lasp-am0-v2.bundle.json','solar-reference/pymatgen-am0-four-cases.receipt.json','solar-reference/controlled-am0-input-policy.json',
  'solar-reference/README.md','packages/solar/src/lasp-am0-reference.ts','tests/solar/am0-reference.test.ts','scripts/check-solar-am0-reference.mjs','.github/workflows/solar-am0-reference.yml'];
const dependencies=['packages/solar/src/illumination.ts','packages/solar/src/referenced-slme.ts','packages/solar/src/thermal-tail.ts','packages/solar/src/slme.ts',
  'packages/spectra/src/series.ts','packages/spectra/src/constants.ts','packages/spectra/src/integrate.ts','packages/contracts/src/json.ts','packages/imports/src/json.ts',
  'tests/solar/referenced-slme.test.ts','tests/solar/slme.test.ts','tests/solar/fixtures.ts','tests/solar/oracles.json',
  'scripts/acquisition.mjs','scripts/bootstrap-policy.mjs','scripts/hosted-browser.mjs','scripts/workflow-readiness.mjs','package-lock.json'];
const sha=value=>createHash('sha256').update(value).digest('hex');
const report={schema:1,task:'source-only-AM0-reference-and-four-case-numerical-comparison',state:'running',sourceRepository:process.env.GITHUB_REPOSITORY,
  sourceCommit:process.env.GITHUB_SHA,sourceRef:process.env.GITHUB_REF,workflowRunId:process.env.GITHUB_RUN_ID,workflowRunAttempt:process.env.GITHUB_RUN_ATTEMPT,
  checks:[],scientificAdmission:false,slmeValidated:false,publishedCaseValidation:false,stockG173Parity:false,scientificAgreementThreshold:null,
  limitations:['The adopted capability is a source reference only. No model, scientific validation, achieved cell efficiency or public R2 activation.',
    'Four constant-absorption synthetic cases compare actual committed AM0 data and an independently executed unchanged pinned pymatgen function; they are not published material or published mathematical case validation.',
    'Upstream uses source-grid Simpson incident power, cubic wavelength absorption interpolation and a 1 mV optimizer. Native uses full exact centre-linear power, source-basis adaptive quadrature and a continuous diode optimum.',
    'A denominator-only counterfactual holds native maximum power fixed. Residual difference combines all other methods and is not a causal attribution or global numerical bound.',
    'The AM0 reference has finite vacuum-centre support; no edge extension, infrared tail zeroing, renormalization or unseen ultraviolet absorption is supplied.',
    'The omitted thermal tail alone has an analytic upper bound. Conditional endpoint efficiencies hold finite quadrature and radiative fraction estimates fixed; no overall certified interval.',
    'Source uncertainty is retained but not probabilistically propagated. Experimental uncertainty remains unknown.',
    'No acquisition, Python algorithm/dependency execution or raw source/spectrum artifact occurs in this checker. Existing reviewed hosted TypeScript performs strict checking only.',
    'Only fixed metadata, case parameters, numbers, codes, counts and hashes are returned; no source, absorption arrays, emitted code or arbitrary exceptions.']};
let activeCheck='hosted policy';
function save(){mkdirSync('solar-am0-reference-evidence',{recursive:true});const text=JSON.stringify(report,null,2)+'\n';assert.ok(Buffer.byteLength(text)<=262144);writeFileSync('solar-am0-reference-evidence/report.json',text);}
try{
  assertHostedEnvironment();assertNoRootExtensions(process.cwd());save();activeCheck='exact source and immutable upstream numeric receipt bytes';
  const bundle=readFileSync(files[0]),receipt=readFileSync(files[1]),policy=readFileSync(files[2]);
  assert.equal(bundle.length,215973);assert.equal(sha(bundle),'f64bb0108b8de491fa61c995f3d34d36d22a4fe0380f83fce0d644c0e0756776');
  assert.equal(receipt.length,13846);assert.equal(sha(receipt),'cad52af3f194c0251a9c87fa6c3c1a5bf5c8f0f54a271adacfdd647373473004');
  assert.equal(policy.length,6333);assert.equal(sha(policy),'87ce12235d4774fabeea6736254ea7f7b89e00c8ad865c6c5135d347e34bd86a');
  for(const raw of [bundle,receipt,policy]){assert.equal(raw.includes(13),false);assert.equal(Buffer.from(raw.toString('utf8')).equals(raw),true);}
  report.referenceBytes={bundle:{bytes:bundle.length,sha256:sha(bundle)},upstreamReceipt:{bytes:receipt.length,sha256:sha(receipt)},upstreamInputPolicy:{bytes:policy.length,sha256:sha(policy)}};save();
  activeCheck='strict new approval factory and comparison plus unchanged mathematical kernels';
  const {default:ts}=await import('typescript'), roots=['packages/solar/src/lasp-am0-reference.ts','tests/solar/am0-reference.test.ts','tests/solar/referenced-slme.test.ts','tests/solar/slme.test.ts'];
  const program=ts.createProgram(roots,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
    strict:true,noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,resolveJsonModule:true,allowSyntheticDefaultImports:true,types:[],lib:['lib.es2022.d.ts']});
  const diagnostics=ts.getPreEmitDiagnostics(program);report.typeDiagnosticCount=diagnostics.length;
  report.typeDiagnostics=diagnostics.slice(0,128).map(item=>{const relative=item.file&&path.relative(process.cwd(),item.file.fileName).replaceAll('\\','/'),
    file=relative&&!relative.startsWith('../')&&/^[A-Za-z0-9_.@/-]{1,512}$/.test(relative)?relative:undefined,
    pos=item.file&&item.start!==undefined?item.file.getLineAndCharacterOfPosition(item.start):undefined;return{code:item.code,...(file?{file}:{}),...(pos?{line:pos.line+1,column:pos.character+1}:{})};});save();assert.equal(diagnostics.length,0);
  const test=async(name,work)=>{assert.ok(typeof name==='string'&&name.length<=200&&/^[A-Za-z0-9 ,.:;()/-]+$/.test(name));activeCheck=name;await work();report.checks.push({name,state:'passed'});save();},hash=async text=>sha(text);
  const {runAM0ReferenceChecks,calculateAM0Comparison}=await import('../tests/solar/am0-reference.test.ts');
  await runAM0ReferenceChecks(bundle.toString('utf8'),receipt.toString('utf8'),policy.toString('utf8'),hash,test);report.newSoftwareGroups=report.checks.length;assert.equal(report.newSoftwareGroups,8);
  const {runReferencedSLMEChecks}=await import('../tests/solar/referenced-slme.test.ts'),{runSLMEChecks}=await import('../tests/solar/slme.test.ts');
  await runReferencedSLMEChecks(test,hash);await runSLMEChecks(test);report.unchangedSoftwareGroups=report.checks.length-report.newSoftwareGroups;assert.equal(report.unchangedSoftwareGroups,40);
  activeCheck='four actual source native calculations and observed upstream differences';
  report.comparison=await calculateAM0Comparison(bundle.toString('utf8'),receipt.toString('utf8'),hash);assert.equal(report.comparison.rows.length,4);
  report.numericCaseCount=report.comparison.rows.length;report.softwareGroupCount=report.checks.length;assert.equal(report.softwareGroupCount,48);
  report.referenceProvenance={sourceReferenceRun:'46683374225',sourceReferenceCommit:'6052c9262f4d5e1cf5b4f8736676da6462393a9a',sourceArchiveSHA256:'b33b4de3197115e6f34e375f8c17c0004a3ac0ee5d8d1b66f366a8c6a2fbba47',
    upstreamRun:'46700365874',upstreamCommit:'8ee45109b2c9cd4d1e61f75a0bb915d5a270d5e3',upstreamArchiveSHA256:'97ac21ca5ef380bdec041c8e741f65e83e6d86cfb7aca08d1fc3b9763ae9649c',
    upstreamModuleSHA256:'2fe1ef263250a22048be8f0ee86fc4c1ae903cce84b062390a56aec7637a4de8',upstreamFunctionASTSHA256:'cf2c2bbd0626d196e095f14bebe7faca788a86ee51dede0e827e59a50968edb8',
    upstreamPolicyHashProfile:'CPython json dumps sort_keys compact ensure_ascii false allow_nan false; not JavaScript numeric serialization',upstreamPolicySHA256:'c2f3186bc158a55b38d063e1d8a544f841652437fa61667c5cdd899621056d99'};
  report.state='succeeded-diagnostic-report';
}catch(error){report.state='failed';report.failure={check:activeCheck,...browserErrorMetadata(error),...(typeof error?.field==='string'&&/^[A-Za-z0-9_.]{1,100}$/.test(error.field)?{field:error.field}:{})};process.exitCode=1;}
report.sourceHashes=Object.fromEntries(files.map(file=>[file,sha(readFileSync(file))]));report.dependencyHashes=Object.fromEntries(dependencies.map(file=>[file,sha(readFileSync(file))]));save();
