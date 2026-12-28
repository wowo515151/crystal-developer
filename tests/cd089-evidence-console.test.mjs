import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { inspectRetainedDFTBCompatibility } from '../packages/sdk/src/dftb-retained-compatibility.mjs';
import { dispatchRetainedDFTBCompatibilityAgent } from '../packages/sdk/src/dftb-retained-compatibility-agent.mjs';
import { inspectWannier90Hr } from '../packages/data/src/wannier90-hr-review.mjs';
import { dispatchWannier90HrReview } from '../packages/sdk/src/wannier90-hr-review-dispatch.mjs';
import { inspectQuantumEspressoProjwfc, dispatchQuantumEspressoProjwfcAgent, pinQeProjwfcSelection }
  from '../packages/sdk/src/quantum-espresso-projwfc.mjs';

const cli=fileURLToPath(new URL('../apps/headless/commands/cd089-evidence.mjs',import.meta.url));
const run=(input,args=['inspect'])=>spawnSync(process.execPath,[cli,...args],{input,encoding:'utf8',timeout:10000,maxBuffer:20*1024*1024});
const envelope=(method,value,requestId='cd089-console-test')=>JSON.stringify({protocolVersion:1,requestId,method,arguments:[value]});
const parse=result=>JSON.parse(result.stdout.trim());
const hash=text=>createHash('sha256').update(text).digest('hex');

test('help and capability declarations are fixed and state the non-execution boundary',()=>{
  const help=run(undefined,['--help']); assert.equal(help.status,0);
  assert.match(help.stdout,/cd089-evidence-console@1/u);
  assert.equal(run(undefined,['--version']).stdout.trim(),'cd089-evidence-console@1');
  const caps=parse(run(undefined,['capabilities']));
  assert.equal(caps.profileVersion,'cd089-evidence-console@1');
  assert.deepEqual(caps.methods.map(row=>row.method),[
    'catalogue.dftb-parameter-preflight','catalogue.dftb-retained-compatibility',
    'catalogue.dftb-retained-compatibility.reduce','studies.inspectWannier90Hr',
    'catalogue.quantum-espresso-projwfc-printed']);
  assert.equal(caps.execution.dftb,false); assert.equal(caps.execution.solver,false);
  assert.equal(caps.qualification.rightsVerified,false); assert.equal(caps.qualification.scientific,false);
});

test('directional DFTB preflight command uses the existing serialized SDK implementation',()=>{
  const digest=n=>n.toString(16).padStart(64,'0');
  const selection={structureId:'synthetic-only',structureSHA256:digest(1),sites:[{siteId:'site-1',element:'H'}],
    selectedSiteIds:['site-1'],purpose:'local-review',boundary:'periodic-3d',level:'scc',charge:0,spin:'unpolarized',outputs:['band-energies']};
  const claim={familyId:'synthetic-test',release:'draft-1',manifestSHA256:digest(2)};
  const release={...claim,provenance:{recordId:'synthetic',recordSHA256:digest(3)},
    rights:{licenseId:'synthetic',evidenceSHA256:digest(4),permittedUses:['local-review']},
    profiles:[{boundary:'periodic-3d',level:'scc',charge:0,spin:'unpolarized',outputs:['band-energies'],validationSHA256:digest(5)}],
    elements:[{...claim,element:'H',fileSHA256:digest(6),terms:['orbital-basis','onsite','hubbard']}],
    pairs:[{...claim,from:'H',to:'H',fileSHA256:digest(7),terms:['hamiltonian','overlap']}]};
  const request={lookup:{by:'structure',structureId:'synthetic-only'},selections:[selection],releases:[release]};
  const result=run(envelope('catalogue.dftb-parameter-preflight',request));
  assert.equal(result.status,0); const response=parse(result);
  assert.equal(response.ok,true); assert.equal(response.value.executionAvailable,false);
  assert.equal(response.value.solverExecuted,false); assert.equal(response.value.rightsConfirmed,false);
});

test('authentic retained-cohort DFTB routes reach the pinned SDK and serialized reducer',async()=>{
  const cohort=JSON.parse(readFileSync(new URL('../docs/verification/retained-electronic-discovery-cohort-20261227.json',import.meta.url),'utf8'));
  const shardPath=new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json',import.meta.url);
  const shard=JSON.parse(readFileSync(shardPath,'utf8'));
  const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
  const pack={id:cohort.source.pack.id,version:cohort.source.pack.version,manifestSHA256:cohort.source.pack.manifestSHA256,catalogueHash:cohort.source.pack.catalogueHash};
  const ids=new Set(cohort.cohorts.requests.flatMap(row=>row.requestedStructureIds));
  const records=shard.filter(row=>row.kind==='structure'&&ids.has(row.id)).map(row=>({structureId:row.id,structureSHA256:hash(canonical(row)),pack,structure:row,
    sites:row.sites.map(site=>({siteId:site.id,element:site.species[0].element})),sources:row.provenance.sources.map(source=>({id:source.id,sha256:source.snapshotHash,license:source.license}))}));
  const args={records,context:{purpose:'local-review',level:'scc',charge:0,spin:'unpolarized',outputs:['band-energies']},releases:[],lookup:'structure'};
  const direct=await inspectRetainedDFTBCompatibility(args);
  const cliResult=run(envelope('catalogue.dftb-retained-compatibility',args));
  assert.equal(cliResult.status,0); assert.deepEqual(parse(cliResult).value,direct);
  assert.equal(direct.requestCount,28); assert.equal(direct.solverExecuted,false); assert.equal(direct.scientificQualification,false);
  const reducer={records,context:args.context,releases:[],surfaces:[direct,direct,direct,direct].map((report,index)=>({name:['standalone','workbench','sdk','agent'][index],report}))};
  const wire=JSON.parse(await dispatchRetainedDFTBCompatibilityAgent(envelope('catalogue.dftb-retained-compatibility.reduce',reducer)));
  const cliReduced=run(envelope('catalogue.dftb-retained-compatibility.reduce',reducer));
  assert.equal(cliReduced.status,0); assert.deepEqual(parse(cliReduced),wire);
  assert.equal(wire.ok,true); assert.equal(wire.value.eligibleToRun,false);
});

test('synthetic QE and Wannier supplied-text routes match direct and serialized readers',async()=>{
  const qeSource='Program PROJWFC\nstate # 1: atom 1 (P ), wfc 1 (l=0 m=1)\nstate # 5: atom 1 (P ), wfc 2 (l=1 m=0)\nk = 0.0000 0.0000 0.0000\n==== e(   1) = -2.5000 eV ====\npsi = 0.8*[# 5]+\n      0.2*[# 1]\n|psi|^2 = 0.997\n';
  const binding={siteOrder:['site-1'],cellRows:[[4,0,0],[0,4,0],[0,0,4]],cellUnit:'angstrom',positionMode:'fractional',positions:[[0,0,0]],parentInputSHA256:'a'.repeat(64),pseudopotentialSHA256:'b'.repeat(64)};
  const selection=await pinQeProjwfcSelection(qeSource,binding,{spin:'scalar',kIndex:0,bandNumber:1,stateNumber:5});
  const qeInput={sourceText:qeSource,binding,selection}; const qeDirect=await inspectQuantumEspressoProjwfc(qeInput);
  const qeWire=JSON.parse(await dispatchQuantumEspressoProjwfcAgent(envelope('catalogue.quantum-espresso-projwfc-printed',qeInput)));
  const qeCli=run(envelope('catalogue.quantum-espresso-projwfc-printed',qeInput));
  assert.equal(qeCli.status,0); assert.deepEqual(parse(qeCli),qeWire); assert.equal(qeWire.ok,true);
  assert.equal(qeWire.value.sourceSHA256,qeDirect.sourceSHA256); assert.equal(qeWire.value.occurrence.printedWeightText,'0.8');
  assert.equal(qeWire.value.rightsVerified,false); assert.equal(qeWire.value.physicalQualification,false);

  const hr='synthetic control\n2\n3\n1 2 1\n0 0 0 1 1 1 0\n0 0 0 1 2 0.25 0.5\n0 0 0 2 1 0.25 -0.5\n0 0 0 2 2 2 0\n1 0 0 1 1 0.5 0\n1 0 0 1 2 0.1 0.2\n1 0 0 2 1 -0.3 0.4\n1 0 0 2 2 0.75 0\n-1 0 0 1 1 0.5 0\n-1 0 0 1 2 -0.3 -0.4\n-1 0 0 2 1 0.1 -0.2\n-1 0 0 2 2 0.75 0\n';
  const hrInput={text:hr,binding:{sourceSHA256:hash(hr),siteOrder:['site-A','site-B'],basisCentres:[{index:1,siteId:'site-A',centre:[0,0,0]},{index:2,siteId:'site-B',centre:[.5,.5,.5]}],cellRows:[[2,0,0],[0,2,0],[0,0,2]],method:'synthetic-tight-binding',spin:'spinless',basisOrder:[{index:1,siteId:'site-A',centre:[0,0,0],orbital:'s'},{index:2,siteId:'site-B',centre:[.5,.5,.5],orbital:'p'}],translationConvention:'raw-degeneracy'}};
  const hrDirect=await inspectWannier90Hr(hr,hrInput.binding);
  const hrWire=JSON.parse(await dispatchWannier90HrReview(envelope('studies.inspectWannier90Hr',hrInput)));
  const hrCli=run(envelope('studies.inspectWannier90Hr',hrInput));
  assert.equal(hrCli.status,0); assert.deepEqual(parse(hrCli),hrWire); assert.equal(hrWire.ok,true);
  assert.equal(hrWire.value.sourceSHA256,hrDirect.sourceSHA256); assert.equal(hrWire.value.solverExecuted,false);
  assert.equal(hrWire.value.rights.redistribution,false);
});

test('unknown, malformed, extra-field and wrong CLI routes fail without exposing request data',()=>{
  const unknown=run(envelope('catalogue.remote.fetch',{url:'https://invalid.example/private?token=secret'}));
  assert.equal(unknown.status,1); assert.equal(parse(unknown).error.code,'UNSUPPORTED_METHOD');
  assert.doesNotMatch(unknown.stdout,/invalid\.example|secret/u);
  const bad=run(JSON.stringify({protocolVersion:1,requestId:'x',method:'catalogue.dftb-parameter-preflight',arguments:[{}],extra:'x'}));
  assert.equal(bad.status,1); assert.equal(parse(bad).error.code,'VALIDATION_FAILED');
  const route=run('not-json'); assert.equal(route.status,1); assert.equal(parse(route).error.code,'VALIDATION_FAILED');
  const badArgv=run(undefined,['run-solver']); assert.equal(badArgv.status,2); assert.doesNotMatch(badArgv.stderr,/solver/u);
});
