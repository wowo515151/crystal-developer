import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { acquireSelectedChainACohort } from '../packages/chains/src/chain-a-data.ts';
import { loadPubChemMolecule } from '../apps/web/owned-workbench/pubchem-lookup.mjs';
import { diagnoseCapturedChainBPreflight, preflightCapturedChainB, selectCapturedChainBCandidate } from '../packages/chains/src/chain-b-study.ts';
import { runNativeCapturedChainB, capturedChainBNativeSnapshot } from '../apps/headless/src/native-chain-b-host.mjs';
import { canonical } from '../packages/imports/src/json.ts';

const check=(v,c)=>{if(!v)throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const hash=v=>sha(canonical(v));
const expected=process.env.EXPECTED_SHA??'',probe=process.env.PROBE_ID??'';
check(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&
  process.env.RUNNER_OS==='Linux'&&process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer'&&
  process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_RUN_ATTEMPT==='1'&&
  process.env.GITHUB_WORKFLOW_REF==='wowo515151/crystal-developer/.github/workflows/hosted-chain-b-live-diagnostics.yml@refs/heads/main'&&
  /^[0-9a-f]{40}$/.test(expected)&&process.env.GITHUB_SHA===expected&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe)&&
  process.version==='v24.22.3'&&process.env.ImageVersion==='20261129.29.1','HOST');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()===expected,'HEAD');
const profilePath='solver-pipeline/hosted-chain-b-live-diagnostics/profile.json';
const profile=JSON.parse(readFileSync(profilePath)),seen=new Set();
for(const p of profile.files){
  check(!seen.has(p.path)&&sha(readFileSync(p.path))===p.sha256&&
    execFileSync('git',['rev-parse','HEAD:'+p.path],{encoding:'utf8'}).trim()===p.gitBlob,'PIN');seen.add(p.path);
}
const spec=JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p=>p.name==='openchemlib');
check(spec.version==='9.26.0'&&spec.license==='BSD-3-Clause'&&
 spec.url==='https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz'&&
 spec.integrity==='sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==','OCL');
const prefix='chain-b-live-diagnostics-',temp=mkdtempSync(join(process.env.RUNNER_TEMP,prefix));
const assets=resolve('assets/solvers'),evidence=resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets)&&!existsSync(evidence),'COLLISION');
let result,primary,clean=false;
try{
  const manifest=join(temp,'manifest.json');writeFileSync(manifest,JSON.stringify({schema:1,packages:[spec]}));
  const staged=await stageSolverPackages(resolve('.'),manifest);
  check(staged.packages[0].archiveSHA256==='e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2','ARCHIVE');
  // Authored source-only cases exercise each diagnostic boundary before live requests.
  const fixture=JSON.parse(readFileSync('tests/fixtures/rdkit-descriptors-reference.json')).cases[0];
  check(fixture.id==='rdkit-water-v2000','FIXTURE');
  const sdf=fixture.input.molBlock+'> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
  const capture={cid:'1',sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/1',
    retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d',
    retrievedAt:'2026-12-20T00:00:00Z',rights:'Authored fixture only; not retrieved from PubChem.',
    representation:'PubChem SDF text returned by maintained client',dimension:3,
    identityCheck:'Embedded CID matches the requested CID.',sdf,sha256:sha(sdf)};
  const authored={version:1,capture,options:{forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2}};
  const diagnosticCases=[];
  const expect=async(request,stage,reason)=>{
    const d=await diagnoseCapturedChainBPreflight(request);
    check(d.status==='rejected'&&d.stage===stage&&d.reason===reason,'DIAGNOSTIC_CASE');
    let originalRejected=false;try{await preflightCapturedChainB(request);}catch{originalRejected=true;}
    check(originalRejected,'LEGACY_REJECTION');
    diagnosticCases.push({stage:d.stage,reason:d.reason,status:d.status});
  };
  const ready=await diagnoseCapturedChainBPreflight(authored);
  check(ready.status==='ready'&&(await preflightCapturedChainB(authored)).captureSHA256===capture.sha256,'READY');
  const badRequest=structuredClone(authored);badRequest.version=2;
  await expect(badRequest,'request','VALIDATION_REJECTED');
  const badCapture=structuredClone(authored);badCapture.capture.sha256='0'.repeat(64);
  await expect(badCapture,'capture','VALIDATION_REJECTED');
  const flat=structuredClone(authored);flat.capture.dimension=2;flat.capture.retrievalUrl=flat.capture.retrievalUrl.replace('3d','2d');
  await expect(flat,'projection','REQUIRES_3D');
  const mutate=async (lineIndex,edit)=>{
    const request=structuredClone(authored),lines=request.capture.sdf.split('\n');
    lines[lineIndex]=edit(lines[lineIndex],lines);request.capture.sdf=lines.join('\n');
    request.capture.sha256=sha(request.capture.sdf);return request;
  };
  const property=await mutate(4,line=>line.slice(0,36)+'  1'+line.slice(39));
  await expect(property,'descriptor','UNSUPPORTED_DESCRIPTOR_FEATURE');
  const duplicate=await mutate(5,(line,lines)=>lines[4].slice(0,30)+line.slice(30));
  await expect(duplicate,'graph','DUPLICATE_COORDINATES');
  const cids=['962','297'], observations=new Map(cids.map(cid=>[cid,{cid,requests:[],blockedFallbacks:0}]));
  // Observe the maintained paced client. A 3D failure must not trigger a second request.
  const load=async(cid,options)=>loadPubChemMolecule(cid,{...options,fetchImpl:async(url,init)=>{
    const o=observations.get(cid);
    const allowed='https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/'+cid+'/SDF?record_type=3d';
    if(String(url)!==allowed||o.requests.length){o.blockedFallbacks++;throw Error('REQUEST_LIMIT');}
    const entry={url:allowed,status:null,contentType:null,responseBytes:null,responseSHA256:null};
    o.requests.push(entry);
    const response=await fetch(url,init);
    entry.status=response.status;entry.contentType=response.headers.get('content-type')?.slice(0,120)??null;
    const reader=response.clone().body?.getReader();
    if(!reader)throw Error('RESPONSE_STREAM_UNAVAILABLE');
    const chunks=[];let size=0;
    try{
      while(true){const {done,value}=await reader.read();if(done)break;
        size+=value.byteLength;if(size>65536){void reader.cancel().catch(()=>{});throw Error('RESPONSE_LIMIT');}
        chunks.push(value);
      }
    }finally{reader.releaseLock();}
    entry.responseBytes=size;entry.responseSHA256=sha(Buffer.concat(chunks));
    return response;
  }});
  const cohort=await acquireSelectedChainACohort(cids,AbortSignal.timeout(120000),load);
  check(cohort.cids.join(',')===cids.join(',')&&cohort.records.length===2,'DENOMINATOR');
  const rows=[];
  for(const record of cohort.records){
    const row={cid:record.cid,provider:observations.get(record.cid),capture:null,preflight:null,
      outcome:null,execution:null};
    rows.push(row);
    if('unavailable' in record){row.outcome={kind:'acquisition-unavailable',code:record.unavailable.code};continue;}
    row.capture={sourceUrl:record.sourceUrl,retrievalUrl:record.retrievalUrl,retrievedAt:record.retrievedAt,
      rights:record.rights,representation:record.representation,dimension:record.dimension,
      identityCheck:record.identityCheck,textSHA256:record.sha256,
      rawRedistribution:'unestablished; response and source text not published',
      textBasis:'maintained client decoded UTF-8 text; raw response bytes separately hashed when read'};
    const request={version:1,capture:record,options:{forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2}};
    let stage='preflight';
    try{
      const diagnostic=await diagnoseCapturedChainBPreflight(request);
      if(diagnostic.status!=='ready'){
        row.outcome={kind:'preflight-unavailable',...diagnostic};continue;
      }
      row.preflight=diagnostic.receipt;
      stage='execution';
      const native=await runNativeCapturedChainB(request);
      const artifact=native.evidence.result.outputs[0].artifact;
      const v=artifact.value;
      row.execution={trust:native.trust,scientificQualification:native.scientificQualification,
        projectSHA256:sha(native.project),recordSHA256:native.evidence.sha256,
        preparation:native.evidence.preparation,runtimeIdentity:native.evidence.runtimeIdentity,
        definitionSHA256:native.evidence.result.definitionSHA256,inputsSHA256:native.evidence.result.inputsSHA256,
        artifactSHA256:artifact.sha256,ensembleSHA256:hash(v),outcome:v.outcome,
        parameters:v.parameters,units:{energy:v.energyUnits,coordinates:v.coordinateUnits,basis:v.unitBasis},
        attempts:v.attempts.map(a=>({seed:a.seed,status:a.status,statusCode:a.statusCode,
          candidateSHA256:a.candidateSHA256??null,initialEnergy:a.initialEnergy??null,
          minimizedEnergy:a.minimizedEnergy??null,energyChange:a.energyChange??null,
          coordinateSHA256:a.coordinatesAngstrom?hash(a.coordinatesAngstrom):null,
          energyRecheck:a.generated?.energyRecheck??null,energyDifference:a.generated?.energyDifference??null})),
        selectedSeed:v.selectedSeed,selectedExport:null};
      if(v.selectedSeed!==null){
        stage='selection';
        const selected=await selectCapturedChainBCandidate(native.project,v.selectedSeed);
        row.execution.selectedExport={sha256:hash(selected),candidateSHA256:selected.candidate.candidateSHA256,
          coordinatesSHA256:hash(selected.candidate.coordinatesAngstrom),
          precision:'unrounded native numbers',trust:selected.trust};
      }
      row.outcome={kind:v.selectedSeed===null?'no-admissible-candidate':'sampled-candidates'};
    }catch(e){row.outcome={kind:stage+'-unavailable',code:['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE','CANCELLED','OPERATOR_FAILED','RESOURCE_LIMIT'].includes(e?.code)?e.code:'UNSUPPORTED_OR_FAILED'};}
  }
  const end=capturedChainBNativeSnapshot();
  result={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probe,profileSHA256:sha(readFileSync(profilePath)),
    cids,rows,diagnosticCases,finalHostSnapshot:end,scope:'One live PubChem request per selected CID at most; no retries or replacements. Source claims unverified; no physical or redistribution admission.'};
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
console.log('CHAIN_B_LIVE_DIAGNOSTICS_CLEANUP='+JSON.stringify({clean}));
if(primary||!clean){console.log('CHAIN_B_LIVE_DIAGNOSTICS_FAILURE='+JSON.stringify({primary,clean}));process.exitCode=1;}
else console.log('CHAIN_B_LIVE_DIAGNOSTICS_RESULT='+JSON.stringify(result));
