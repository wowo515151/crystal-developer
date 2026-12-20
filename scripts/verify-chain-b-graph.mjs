import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { executeCapturedBGraph } from '../apps/headless/src/native-chain-b-graph.ts';
import { planCapturedBGraph } from '../packages/chains/src/chain-b-graph.ts';
import { capturedChainBNativeSnapshot as snapshot } from '../apps/headless/src/native-chain-b-host.mjs';

const check=(v,c)=>{if(!v)throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const expected=process.env.EXPECTED_SHA??'',probe=process.env.PROBE_ID??'';
check(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&
  process.env.RUNNER_OS==='Linux'&&process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer'&&
  process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_RUN_ATTEMPT==='1'&&
  process.env.GITHUB_WORKFLOW_REF==='wowo515151/crystal-developer/.github/workflows/hosted-chain-b-graph.yml@refs/heads/main'&&
  /^[0-9a-f]{40}$/.test(expected)&&process.env.GITHUB_SHA===expected&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe)&&
  process.version==='v24.22.3'&&process.env.ImageVersion==='20261129.29.1','HOST');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()===expected,'HEAD');
const profilePath='solver-pipeline/hosted-chain-b-graph/profile.json';
const profile=JSON.parse(readFileSync(profilePath)),seen=new Set();
for(const p of profile.files){
  check(!seen.has(p.path)&&sha(readFileSync(p.path))===p.sha256&&
    execFileSync('git',['rev-parse','HEAD:'+p.path],{encoding:'utf8'}).trim()===p.gitBlob,'PIN');seen.add(p.path);
}
const spec=JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p=>p.name==='openchemlib');
check(spec.version==='9.26.0'&&spec.license==='BSD-3-Clause'&&
 spec.url==='https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz'&&
 spec.integrity==='sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==','OCL');
const prefix='chain-b-graph-',temp=mkdtempSync(join(process.env.RUNNER_TEMP,prefix));
const assets=resolve('assets/solvers'),evidence=resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets)&&!existsSync(evidence),'COLLISION');
let result,primary,clean=false;
try{
  const manifest=join(temp,'manifest.json');writeFileSync(manifest,JSON.stringify({schema:1,packages:[spec]}));
  const staged=await stageSolverPackages(resolve('.'),manifest);
  check(staged.packages[0].archiveSHA256==='e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2','ARCHIVE');
  const fixture=JSON.parse(readFileSync('tests/fixtures/rdkit-descriptors-reference.json')).cases[0];
  check(fixture.id==='rdkit-water-v2000','FIXTURE');
  const sdf=fixture.input.molBlock+'> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
  const capture={cid:'1',sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/1',
    retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d',
    retrievedAt:'2026-12-20T00:00:00Z',rights:'Authored fixture only; not retrieved from PubChem.',
    representation:'PubChem SDF text returned by maintained client',dimension:3,
    identityCheck:'Embedded CID matches the requested CID.',sdf,sha256:sha(sdf)};
  const request={version:1,capture,options:{forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2}};
  const limits={maxNodes:4,concurrency:2,timeoutMs:45000,runTimeoutMs:45000,
    maxArtifactBytes:262144,maxTotalArtifactBytes:1048576,maxArtifactDepth:20};
  const ensemble=(id,input)=>({id,operator:'captured-ensemble@1',parameters:{},bindings:[{port:'source',input}]});
  const assertion=(id,node,expectedSHA256)=>({id,operator:'assert-captured-artifact@1',parameters:{expectedSHA256},
    bindings:[{port:'result',node,output:'result'}]});
  const definition={schemaVersion:2,id:'boundedBBranches',nodes:[ensemble('left','water'),assertion('check','left','0'.repeat(64)),
    ensemble('right','water'),assertion('verified','right','ebb0746121082473f6f7d4be9d21d936bcd5247f591bd63792f6d0b621f55e21')],outputs:['check','right','verified'],limits};
  const inputs={water:request};
  const rejects=async fn=>{try{await fn();return false;}catch(e){return e.code==='VALIDATION_FAILED';}};
  const before=snapshot();
  const wrong=structuredClone(definition);wrong.nodes[1].bindings[0].node='missing';
  check(await rejects(()=>planCapturedBGraph(wrong,inputs)),'BAD_EDGE');
  const bad=structuredClone(inputs);bad.water.capture.sha256='0'.repeat(64);
  check(await rejects(()=>planCapturedBGraph(definition,bad)),'BAD_CAPTURE');
  const units=structuredClone(inputs);units.water.capture.units='nm';
  check(await rejects(()=>planCapturedBGraph(definition,units)),'BAD_UNITS');
  const dimension=structuredClone(inputs);dimension.water.capture.dimension=2;
  dimension.water.capture.retrievalUrl=dimension.water.capture.retrievalUrl.replace('3d','2d');
  check(await rejects(()=>planCapturedBGraph(definition,dimension)),'BAD_DIMENSION');
  check(snapshot().workersStarted===before.workersStarted,'PREFLIGHT_WORK');
  const graph=await executeCapturedBGraph(definition,inputs);
  const get=(g,id)=>g.results.find(x=>x.id===id);
  check(get(graph,'left').status==='succeeded'&&get(graph,'check').status==='failed'&&
    get(graph,'check').code==='VALIDATION_FAILED'&&get(graph,'right').status==='succeeded'&&get(graph,'verified').status==='succeeded','BRANCH');
  const right=get(graph,'right').artifact.value;
  check(right.captureSHA256===capture.sha256&&right.runtimeIdentity.version==='9.26.0'&&
    right.artifactSHA256===get(graph,'left').artifact.value.artifactSHA256,'BINDING');
  const drained=async()=>{
    const end=Date.now()+5000;
    while(snapshot().running||snapshot().queued){check(Date.now()<end,'DRAIN');await new Promise(r=>setTimeout(r,10));}
    return snapshot();
  };
  const settled=await drained();
  const cancel=new AbortController();
  const single={...definition,id:'cancelBranch',nodes:[ensemble('only','water')],outputs:['only'],limits:{...limits,maxNodes:1}};
  const running=executeCapturedBGraph(single,inputs,cancel.signal);
  const end=Date.now()+10000;
  while(snapshot().workersStarted===settled.workersStarted){check(Date.now()<end,'START');await new Promise(r=>setTimeout(r,1));}
  const atCancel=snapshot();cancel.abort();const afterCancel=snapshot();
  check(afterCancel.running===atCancel.running&&afterCancel.running>0&&afterCancel.workersStarted>afterCancel.workersExited,'CANCEL_LEASE');
  const cancelled=await running;
  check(get(cancelled,'only').status==='cancelled'&&!get(cancelled,'only').artifact,'LATE_PUBLICATION');
  const after=await drained();
  check(after.workersStarted===after.workersExited,'EXIT_ACK');
  const summarize=g=>({definitionSHA256:g.definitionSHA256,inputsSHA256:g.inputsSHA256,
    results:g.results.map(x=>({id:x.id,status:x.status,code:x.code??null,artifactSHA256:x.artifact?.sha256??null,
      binding:x.artifact?.value?.kind==='captured-b-graph-result@1'?{
        captureSHA256:x.artifact.value.captureSHA256,definitionSHA256:x.artifact.value.definitionSHA256,
        inputsSHA256:x.artifact.value.inputsSHA256,artifactSHA256:x.artifact.value.artifactSHA256,
        runtimeIdentity:x.artifact.value.runtimeIdentity}:null,receipt:x.receipt??null}))});
  result={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probe,profileSHA256:sha(readFileSync(profilePath)),
    graph:summarize(graph),cancelled:summarize(cancelled),snapshots:{before,settled,atCancel,afterCancel,after},
    scope:'Authored water; fixed native B DAG with deliberate artifact identity mismatch. No physical qualification.'};
}catch(e){primary=String(e?.message??e).replace(/[^A-Za-z0-9_ -]/g,'').slice(0,160);}
finally{
  try{
    const actual=realpathSync(temp),parent=realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual)===parent&&actual.startsWith(resolve(parent,prefix)),'CONTAINMENT');
    rmSync(actual,{recursive:true,force:true});
    check(assets===resolve('assets/solvers')&&evidence===resolve('dataviewer-evidence/solver-packages.json'),'STAGE_PATH');
    if(existsSync(assets))rmSync(assets,{recursive:true,force:true});
    if(existsSync(evidence))rmSync(evidence);
    clean=true;
  }catch{primary??='CLEANUP';}
}
console.log('CHAIN_B_GRAPH_CLEANUP='+JSON.stringify({clean}));
if(primary||!clean){console.log('CHAIN_B_GRAPH_FAILURE='+JSON.stringify({primary,clean}));process.exitCode=1;}
else console.log('CHAIN_B_GRAPH_RESULT='+JSON.stringify(result));
