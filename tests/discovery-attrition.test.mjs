import { test } from 'node:test';
import { conditionOutcomes, showConditionOutcomes } from '../apps/web/generated-discovery/condition-outcomes.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { exportDiscoverySummary, reportDiscoveryAttrition as report } from '../packages/sdk/src/discovery-attrition-native.mjs';
import { dispatchDiscoveryAttritionAgent } from '../packages/sdk/src/discovery-attrition-agent.mjs';

const hash = value=>sha256Text(canonical(value));
const seal = async raw=>{ const {evidenceSHA256,...body}=raw; return {...body,evidenceSHA256:await hash(body)}; };
const agent = async (input,signal)=>JSON.parse(await dispatchDiscoveryAttritionAgent(JSON.stringify({
  protocolVersion:1,method:'campaigns.discovery.attrition',requestId:'trial',arguments:[input]
}),signal));
const pin='b'.repeat(64), method='generated-discovery-campaign@1';
const condition={temperatureK:300,densityCm3:1e17,carrierType:'p-type',component:'xx'};
const generatedMethod='ordered-whole-site-substitution-v1';

async function mock() {
  const entries=['ceramic','photovoltaic','thermoelectric','thermoelectric','ceramic','photovoltaic','ceramic']
    .map((domain,i)=>({id:'entry'+i,domain,selection:{parentId:'JVASP-5',policyId:'policy:JVASP-5-Ti-Zr',runId:'r'+i,
      seed:'s',budget:{maxCandidates:1,maxTuples:2,maxSiteVisits:24}}}));
  const request={method,id:'cohort',entries},rows=[];
  for(const [i,entry] of entries.entries()) {
    const {selection:s,id,domain}=entry;
    const base={id,domain,requestSHA256:await hash({method,entry})};
    if (i>3) {
      const status=['failed','cancelled','pending'][i-4];
      const reason=['SELECTION_OR_GENERATION_UNAVAILABLE','CANCELLED_BEFORE_PUBLICATION','CANCELLED_BEFORE_START'][i-4];
      rows.push({...base,status,reason,proposal:null,decisions:[]}); continue;
    }
    const cid='candidate:'+i, fingerprint=pin;
    const operatorReceipt={method:generatedMethod,parentId:s.parentId,policyId:s.policyId,prototypeSHA256:pin,policySHA256:pin};
    const parent={prototypeId:s.parentId,prototypeSHA256:pin,policySHA256:pin};
    const retained={traversalIndex:1,tupleIndex:2,disposition:'retained',candidateId:cid,fingerprint};
    const candidate={id:cid,generation:{parent,fingerprint,traversalIndex:1,tupleIndex:2,runId:s.runId,seed:s.seed},
      composition:{id:'comp'+i},phase:{id:'phase'+i},structure:{id:'struct'+i,phaseId:'phase'+i},geometryStatus:'hypothetical_unrelaxed'};
    const unchanged={traversalIndex:0,tupleIndex:1,disposition:'unchanged-source'};
    const batch={method:generatedMethod,runId:s.runId,seed:s.seed,candidates:[candidate],decisions:[unchanged,retained],
      traversal:{method:'mixed-radix-cyclic-offset-v1',offset:1,totalTuples:4},
      accounting:{visitedTuples:2,unvisitedTuples:2,siteVisits:4,retained:1,unchangedSource:1,compositionLimited:0,
        duplicates:0,cancelledTuples:0,stop:'candidate-budget'}};
    const decision={candidateId:cid,decision:retained,outcome:i===3?'duplicate':'missing-evidence',
      reason:['CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING','CANDIDATE_BOUND_PV_MODEL_AND_FEATURES_MISSING',
        'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING','DUPLICATE_REPRESENTED_CELL'][i]};
    if(i===1){
      decision.outcome='assessed';decision.reason='NATIVE_PV_ASSESSMENT';
      decision.pv={candidateId:cid,geometrySHA256:await hash(candidate.structure),modelSHA256:pin,inputSHA256:pin,
        features:{status:'prepared'},assessment:{candidateId:candidate.structure.id,inputSHA256:pin,outputs:{bandgap:{status:'abstain',reason:'SYNTHETIC_OR_UNQUALIFIED_MODEL'}}}};
    }
    rows.push({...base,status:'complete',proposal:{batch,operatorReceipt,executionSHA256:await hash(batch)},
      decisions:[{candidateId:null,decision:unchanged,outcome:'unchanged-source',reason:'unchanged-source'},decision],
      reason:'UNVISITED_candidate-budget'});
  }
  return seal({method,scope:'hypothetical-unqualified',request,requestSHA256:await hash(request),rows,
    pvBinding:{modelSHA256:pin,contextSHA256:pin},teBinding:null,ceramicBinding:null,
    accounting:{requested:7,generated:4,unvisitedTuples:8,complete:4,cancelled:1,pending:1,failed:1}});
}
function point(e) {
  const candidate=e.rows[2].proposal.batch.candidates[0];
  return {identity:{campaignSHA256:e.evidenceSHA256,index:3,candidateId:candidate.id,phaseId:candidate.phase.id,
    structureId:candidate.structure.id,fingerprint:pin,inputSHA256:null,geometrySHA256:null,condition},
    evidence:{status:'unknown',reason:'NO_NATIVE_GEOMETRY_DIGEST'},caller:{value:999,notes:'private remark'}};
}
async function chainRun(acquired) {
  const ids=acquired?['cid10','cid30']:['one','repeat'];
  const geom={coordinatesAngstrom:[[0,0,0]],siteLabels:['A'],source:{dimensionality:'finite-3d',
    representation:acquired?'pubchem:10':'synthetic:one',sha256:pin}};
  const entries=ids.map(id=>({id,geometry:geom,definition:{schemaVersion:1,id:'a'}}));
  const rows=[];
  for(const [i,item]of entries.entries()){
    const hashes={inputSHA256:await hash(item.geometry),definitionSHA256:await hash(item.definition)};
    const value={tag:'inert'};
    rows.push(i?{id:item.id,...hashes,status:'duplicate',duplicateOf:ids[0]}:{id:item.id,...hashes,status:'succeeded',
      result:{outputs:[{artifact:{sha256:await hash(value),value}}]}});
  }
  const schemaVersion=acquired?2:1;
  const manifest={schemaVersion,method:acquired?'acquired-finite-point-chain-a@1':'synthetic-finite-point-chain-a@1',
    methodBundleSHA256:pin,entries};
  if(acquired) {
    const cids=['10','11','20','30'];
    const capture={schemaVersion:2,cids,records:[{cid:'10',dimension:3,sha256:pin},
      {cid:'11',unavailable:{code:'NOT_FOUND'}},{cid:'20',dimension:2,sha256:pin},{cid:'30',dimension:3,sha256:pin}]};
    const selection={cid:'10',artifactSHA256:null};
    const study={capture,selection,captureSHA256:await hash(capture)};
    manifest.acquisition={projectionMethod:'pubchem-v2000-finite-points@1',capture,study,selection,studySHA256:await hash(study),captureSHA256:study.captureSHA256,
      rows:cids.map((cid,i)=>({cid,sourceSHA256:i===1?null:pin,state:['eligible','unavailable','ineligible','eligible'][i],
        reason:[null,'NOT_FOUND','UNSUPPORTED_GEOMETRY',null][i]}))};
  }
  const acquiredCoverage=manifest.acquisition?.rows.map(r=>{
    const run=rows.find(o=>o.id==='cid'+r.cid);
    return {cid:r.cid,sourceSHA256:r.sourceSHA256,status:run?.status??r.state,reason:run?.code??r.reason,
      inputSHA256:run?.inputSHA256??null,definitionSHA256:run?.definitionSHA256??null,
      artifactSHA256:run?.result?.outputs[0].artifact.sha256??null,selected:r.cid==='10'};
  });
  return seal({schemaVersion,scope:acquired?'acquired-finite-point-distances':'synthetic-finite-point-distances',
    manifest,manifestSHA256:await hash(manifest),rows,counts:{succeeded:1,duplicate:1,'validation-failed':0,
      'operator-failed':0,cancelled:0,skipped:0},...(acquired?{acquiredCoverage}:{})});
}

test('generated request and traversal counts stay separate across three domains',async()=>{
  const evidence=await mock(),before=structuredClone(evidence);
  const got=await report({evidence});
  assert.deepEqual(evidence,before);
  assert.equal(got.requests.length,7);assert.equal(got.decisions.length,8);
  assert.deepEqual(got.requests.map(r=>r.unvisited),[2,2,2,2,null,null,null]);
  assert.equal(got.decisions[7].duplicateOf.entryId,'entry2');
  assert.equal(got.decisions[3].metrics[0].reason,'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(got.byClass.find(c=>c.domain==='thermoelectric').independentCells,1);
  assert.equal(got.byClass.find(c=>c.domain==='thermoelectric').stopCauses['candidate-budget'],2);
  assert.equal(got.byClass.length,3);assert.equal(got.scientificQualification,false);
  assert.equal(got.totals.retrieved,null);assert.equal(got.totals.independentlyValidated,null);
  assert.deepEqual((await agent({evidence})).value,got);
});
test('joins real matrix index order including non-retained PV and TE slots only',async()=>{
  const e=await mock(),row=point(e);
  const got=await report({evidence:e,studyRows:[row]});
  assert.equal(got.decisions[5].conditionPoints[0].ordinal,0);
  assert.equal(got.decisions[1].studyIndex,null);
  assert(!JSON.stringify(got).includes('private remark'));
  for(const key of ['phaseId','campaignSHA256','structureId','index','geometrySHA256','candidateId','fingerprint','inputSHA256']){
    const change=structuredClone(row); change.identity[key]=key==='index'?5:'other';
    await assert.rejects(report({evidence:e,studyRows:[change]}));
  }
  await assert.rejects(report({evidence:e,studyRows:[row,row]}));
});
test('retains terminal choices without equating receipt or search with validation',async()=>{
  const e=await mock();e.terminalBinding={configuration:{limit:3},configurationSHA256:await hash({limit:3})};
  for(const [i,r] of e.rows.slice(0,4).entries()){
    const cid='candidate:'+i;
    if(i===3){r.terminal={status:'not-run',selectedCandidateIds:[],excludedCandidateIds:[cid],reason:'NO_ELIGIBLE_CANDIDATES'};continue;}
    const terminal={batch:r.proposal.batch,templatePackSHA256:pin,method:'synthetic-closure',
      hypotheses:[{id:'h1',templateId:'t',choiceId:'a',candidateId:cid,precursorConnection:{status:'budget-not-evaluated'}}],
      decisions:[{candidateId:cid,templateId:'t',choiceId:'a',hypothesisId:'h1',disposition:'retained'},
        {candidateId:cid,templateId:'t',choiceId:'b',disposition:'outside-domain'}],
      accounting:{visited:2,retained:1,unvisited:2,stop:'attempt-budget'}};
    r.terminal={status:'evaluated',selectedCandidateIds:[cid],excludedCandidateIds:[],
      result:{executionSHA256:await hash(terminal),terminal}};
  }
  const report1=await report({evidence:await seal(e)});
  assert.equal(report1.requests[2].terminal.attempts[0].connection,'budget-not-evaluated');
  assert.equal(report1.decisions[3].terminal,'hypothesis-only');
  assert.equal(report1.requests[3].terminal.status,'not-run');
  e.rows[0].terminal.result.terminal.decisions[0].candidateId='other';
  await assert.rejects(report({evidence:await seal(e)}));
});
test('separates authored points and requested source records including unavailable rows',async()=>{
  const authored=await report({evidence:await chainRun(false)});
  assert.equal(authored.totals.requested,2);assert.equal(authored.totals.retrieved,0);
  const data=await chainRun(true),input=await report({evidence:data});
  assert.equal(input.totals.requested,4);assert.equal(input.totals.retrieved,3);
  assert.equal(input.totals.eligible,2);assert.equal(input.totals.attempted,1);assert.equal(input.totals.completed,1);
  assert.deepEqual(input.requests.map(r=>r.status),['succeeded','unavailable','ineligible','duplicate']);
  assert.equal(input.requests[3].duplicateOf,'cid10');
  assert.equal(input.requests[1].sourceSHA256,null);
  data.acquiredCoverage[1].status='succeeded';await assert.rejects(report({evidence:await seal(data)}));
});
test('refuses unbound, stale, duplicated and redigested contradictory claims',async()=>{
  for(const mutation of [e=>e.rows.reverse(),e=>e.rows.pop(),e=>e.accounting.generated++,
    e=>e.rows[0].decisions.reverse(),e=>e.rows[1].decisions[1].pv.candidateId='moved',
    e=>e.rows[2].proposal.batch.accounting.unvisitedTuples++,e=>e.rows[3].decisions[1].outcome='assessed']){
    const e=await mock();mutation(e);await assert.rejects(report({evidence:await seal(e)}));
  }
  const e=await mock();e.rows[0].status='pending';await assert.rejects(report({evidence:e}));
});
test('rejects cross-study joins and preserves every loss without condition rows inflating requests',async()=>{
  const e=await mock(),row=point(e),other=structuredClone(row);
  other.identity.condition.temperatureK=400;
  const r=await report({evidence:e,studyRows:[other,row]});
  assert.equal(r.requestedStudyPoints,2);assert.equal(r.decisions.length,8);assert.equal(r.totals.requested,7);
  const bucket=r.byClass.find(g=>g.domain==='thermoelectric');
  assert.equal(bucket.conditionReasons.NO_NATIVE_GEOMETRY_DIGEST,2);
  assert.equal(bucket.unknowns.CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING,1);
  assert.equal(r.requests[4].unvisited,null);assert.equal(r.requests[6].attempted,false);
  e.request.id='another';e.requestSHA256=await hash(e.request);
  await assert.rejects(report({evidence:await seal(e),studyRows:[row]}));
});
test('targeted loss and reason tampering fails even with a new outer digest',async()=>{
  for(const change of [e=>e.rows[3].decisions[1].reason='NO_DATA',
    e=>e.rows[3].decisions[1].ceramic={},e=>e.rows[2].decisions[1].reason='CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING',
    e=>e.rows[0].reason=null,e=>e.rows[1].proposal.executionSHA256=pin,e=>e.rows[6].reason='COMPLETED']){
    const e=await mock();change(e);await assert.rejects(report({evidence:await seal(e)}));
  }
});
test('fixed agent is inert, bounded and cancellable',async()=>{
  const e=await mock();
  assert.equal((await agent({evidence:e},AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal((await agent({evidence:e,run:true})).ok,false);
  assert.equal(JSON.parse(await dispatchDiscoveryAttritionAgent('x'.repeat(16778241))).error.code,'RESOURCE_LIMIT');
  assert(!await dispatchDiscoveryAttritionAgent('secret').then(s=>s.includes('secret')));
});

test('discovered native and wire entries preserve an independent condition order and explicit absence',async()=>{
  const reference=JSON.parse(readFileSync(new URL('../docs/native-evidence-contracts.json',import.meta.url),'utf8'));
  const entries=reference.methods.filter(row=>row.method==='campaigns.discovery.attrition' && row.operation===null);
  assert.equal(entries.length,1);
  const [entry]=entries;
  const send=async args=>JSON.parse(await dispatchDiscoveryAttritionAgent(JSON.stringify({...entry.example,arguments:args})));
  const empty=await send([]);
  assert.equal(empty.error.code,entry.expectedRejection);
  assert.equal(Object.hasOwn(empty,'value'),false);
  const evidence=await mock(),first=point(evidence),second=structuredClone(first);
  second.identity.condition.temperatureK=410;
  const rows=[second,first];
  const plan={campaignSHA256:evidence.evidenceSHA256,identities:structuredClone(rows.map(p=>p.identity))};
  const input={evidence,studyPlan:plan,studyRows:rows};
  const response=await send([input]);
  assert.equal(response.ok,true);
  assert.equal(response.requestId,entry.example.requestId);
  assert.equal(response.method,entry.method);
  assert.deepEqual(response.value,await report(input));
  assert.equal(response.value.studyOrder,'matched-plan');
  const display=await conditionOutcomes(evidence,plan,rows);
  assert.equal(display.digest,evidence.evidenceSHA256);
  assert.equal(display.rows.length,7);
  assert.equal(display.rows[4][5],'Unknown');
  assert.equal(display.visits[5].at(-1),'1, 2');
  assert(display.visits.some(row=>row.includes('duplicate')));
  const labels=[];
  const ownerDocument={createElement:()=>({ownerDocument,append(){},set textContent(text){labels.push(text);}})};
  showConditionOutcomes(ownerDocument.createElement(),display);
  assert(labels.some(text=>text.includes(evidence.evidenceSHA256)));
  assert(labels.some(text=>text.includes('unavailable')));
  assert(!labels.join(' ').includes('private remark'));
  await assert.rejects(conditionOutcomes(evidence,plan,[first,second]));
  await assert.rejects(conditionOutcomes(evidence,plan,rows,AbortSignal.abort()));
  await assert.rejects(conditionOutcomes({...evidence,evidenceSHA256:pin},plan,rows));
  assert.deepEqual(response.value.decisions[5].conditionPoints.map(p=>p.identity),plan.identities);
  assert(!JSON.stringify(response).includes('private remark'));
  assert.equal((await report({evidence})).studyOrder,'absent');
  assert.equal((await report({evidence,studyRows:rows})).studyOrder,'supplied-only');
  const noStudy=await send([{evidence}]);
  assert.equal(noStudy.value.studyOrder,'absent');
  assert.equal(noStudy.value.requestedStudyPoints,0);
  assert(noStudy.value.decisions.every(row=>row.conditionPoints.length===0));
  assert.equal((await send([{evidence,studyRows:rows}])).value.studyOrder,'supplied-only');
  for(const invalid of [
    {...input,studyRows:[first,second]}, {...input,studyRows:[second]}, {...input,studyRows:[]},
    {...input,studyRows:[...rows,structuredClone(first)]}, {...input,studyPlan:{...plan,permit:true}},
    {...input,studyPlan:{...plan,identities:[]},studyRows:[]},
    {...input,studyPlan:null}, {...input,studyPlan:{...plan,campaignSHA256:pin}},
    {...input,evidence:{...evidence,evidenceSHA256:pin}}, {...input,studyRows:[second,null]},
    {...input,studyRows:[second,{identity:first.identity,evidence:{}}]},
    {...input,studyPlan:{...plan,identities:[second.identity,second.identity]}}
  ]){
    await assert.rejects(report(invalid));
    const rejected=await send([invalid]);
    assert.equal(rejected.ok,false);
    assert(!Object.hasOwn(rejected,'value'));
  }
});

test('summary exports only method lineage and pooled counts with complementary suppression', async () => {
  for (const evidence of [await mock(), await chainRun(true), await chainRun(false)]) {
    const input = { evidence };
    const expected = {
      schemaVersion: 1, sourceMethod: evidence.method ?? evidence.manifest.method,
      trust: 'supplied-inert-unverified', scientificQualification: false, counts: null
    };
    const privateReport = await report(input);
    assert(Array.isArray(privateReport.requests));
    if (evidence.method) {
      assert(Array.isArray(privateReport.decisions));
      assert(Array.isArray(privateReport.byClass));
    }
    assert.deepEqual(await exportDiscoverySummary(input), expected);
    const wire = await dispatchDiscoveryAttritionAgent(JSON.stringify({
      protocolVersion: 1, method: 'campaigns.discovery.summary', requestId: 'PRIVATE_KEY', arguments: [input]
    }));
    assert.deepEqual(JSON.parse(wire), {
      protocolVersion: 1, method: 'campaigns.discovery.summary', requestId: 'summary', ok: true, value: expected
    });
    assert(!wire.includes('PRIVATE_KEY'));
    assert.deepEqual((await agent(input)).value, privateReport);
  }
  const data = await chainRun(false);
  for (let i = 2; i < 11; i++) {
    const entry = structuredClone(data.manifest.entries[0]);
    entry.id = 'PRIVATE_RECORD_' + i;
    entry.geometry.source.representation = 'synthetic:PRIVATE_SEARCH';
    entry.geometry.coordinatesAngstrom[0][0] = i;
    data.manifest.entries.push(entry);
    const row = structuredClone(data.rows[0]);
    row.id = entry.id;
    row.inputSHA256 = await hash(entry.geometry);
    if (i >= 6) {
      row.status = 'operator-failed';
      delete row.result;
    }
    data.rows.push(row);
    data.counts[row.status]++;
    data.manifestSHA256 = await hash(data.manifest);
    const input = { evidence: await seal(data) };
    const summary = await exportDiscoverySummary(input);
    const expectedCounts = i >= 9 ? { requested: i + 1, completed: 5 } : null;
    assert.deepEqual(summary.counts, expectedCounts);
    const wire = await dispatchDiscoveryAttritionAgent(JSON.stringify({ protocolVersion: 1,
      method: 'campaigns.discovery.summary', requestId: 'PRIVATE_SEARCH', arguments: [input] }));
    assert.deepEqual(JSON.parse(wire).value, summary);
    assert(!JSON.stringify(summary).includes('PRIVATE_RECORD'));
    assert(!wire.includes('PRIVATE_RECORD'));
  }
  const secret = 'PRIVATE_RECORD_PRIVATE_SEARCH';
  for (const request of [
    { protocolVersion: 1, method: 'campaigns.discovery.summary', requestId: secret, arguments: [{ evidence: { id: secret } }] },
    { protocolVersion: 1, method: 'campaigns.discovery.summary', requestId: secret, arguments: [], private: secret }
  ]) {
    const wire = await dispatchDiscoveryAttritionAgent(JSON.stringify(request));
    assert.equal(JSON.parse(wire).ok, false);
    assert(!wire.includes(secret));
  }
  const cancelled = await dispatchDiscoveryAttritionAgent(JSON.stringify({ protocolVersion: 1,
    method: 'campaigns.discovery.summary', requestId: secret, arguments: [{ evidence: await mock() }] }), AbortSignal.abort());
  assert.equal(JSON.parse(cancelled).error.code, 'CANCELLED');
  assert(!cancelled.includes(secret));
});
