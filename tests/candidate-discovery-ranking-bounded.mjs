import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createNativeGeneratedDiscovery,generatedDiscoveryMethod} from '../packages/sdk/src/generated-discovery-native.ts';
import {dispatchCandidateAgent} from '../packages/sdk/src/candidate-proposal-agent.mjs';
import {rankNativeCandidates} from '../packages/sdk/src/ranking-native.mjs';
import {dispatchRankingAgent} from '../packages/sdk/src/ranking-agent.mjs';

const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const envelope=(method,arg)=>JSON.stringify({protocolVersion:1,requestId:'request:bounded-discovery',method,arguments:[arg]});
const choices=[
  {parentId:'JVASP-8555',policyId:'policy:JVASP-8555-Na-K',runId:'run:bounded-kcl',seed:'seed:bounded',budget:{maxCandidates:2,maxTuples:2,maxSiteVisits:4}},
  {parentId:'JVASP-5',policyId:'policy:JVASP-5-Ti-Zr',runId:'run:bounded-zro2',seed:'seed:bounded',budget:{maxCandidates:2,maxTuples:2,maxSiteVisits:12}}
];
export async function checkCandidateDiscoveryRanking() {
  let fetches=0;const priorFetch=globalThis.fetch;
  globalThis.fetch=()=>{fetches++;throw Error('Unexpected fetch');};
  try {
    const host=createNativeGeneratedDiscovery({});
    const request={method:generatedDiscoveryMethod,id:'discovery:retained-pairs',entries:[
      ...choices.map((selection,i)=>({id:'entry:'+i,domain:'ceramic',selection})),
      {id:'entry:duplicate',domain:'ceramic',selection:choices[0]},
      {id:'entry:limited',domain:'ceramic',selection:{...choices[1],budget:{...choices[1].budget,maxSiteVisits:1}}},
      {id:'entry:invalid',domain:'ceramic',selection:{...choices[0],budget:{...choices[0].budget,maxTuples:0}}}
    ]};
    const live=await host.run(request),e=live.evidence;
    assert.deepEqual(e.accounting,{requested:5,complete:4,failed:1,pending:0,cancelled:0,generated:3,unvisitedTuples:2});
    assert.equal(e.rows[4].reason,'SELECTION_OR_GENERATION_UNAVAILABLE');
    assert.equal(e.rows[3].reason,'UNVISITED_site-budget');
    assert.ok(e.rows[2].decisions.some(d=>d.outcome==='duplicate'));
    const candidates=[];
    for(let i=0;i<2;i++){
      const row=e.rows[i],decision=row.decisions.find(d=>d.outcome==='missing-evidence');
      assert.equal(decision.reason,'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING');
      const c=row.proposal.batch.candidates.find(c=>c.id===decision.candidateId);
      assert.ok(c);assert.equal(c.geometryStatus,'hypothetical_unrelaxed');assert.deepEqual(c.inheritedProperties,[]);
      const response=JSON.parse(await dispatchCandidateAgent(envelope('candidates.generate',choices[i])));
      assert.equal(response.ok,true);assert.deepEqual(response.value.batch,row.proposal.batch);
      candidates.push(c);
    }
    const tol={absolute:'0',relative:'0'};
    const ranking={id:'ranking:retained-pairs',method:{id:'ranking:conservative-finite-pareto',version:'1'},
      targets:[{id:'target:one'}],rows:candidates.map(c=>({id:c.id,targetId:'target:one',phase:c.phase,properties:[]})),
      metrics:[{id:'metric:density',kind:'property',query:{propertyId:'density',unit:'kg/m3',conditions:{temperature:{value:300,unit:'K'},form:'bulk'}}}],
      objectives:[{id:'objective:density',metricId:'metric:density',direction:'minimize',transform:{kind:'identity'},tolerance:tol}],
      constraints:[{id:'constraint:density',kind:'bound',metricId:'metric:density',relation:'minimum',lower:'1000',tolerance:tol}],
      constraintPolicy:'strict',uncertaintyPolicy:'declared-nominal',maxWork:1000};
    const ranked=await rankNativeCandidates(ranking);
    assert.equal(ranked.state,'complete');assert.deepEqual(ranked.targets[0].frontier,[]);
    assert.deepEqual(ranked.targets[0].rows.map(r=>r.category),['missing','missing']);
    assert.deepEqual(ranked.targets[0].rows.map(r=>r.checks[0].check.status),['unknown','unknown']);
    const agent=JSON.parse(await dispatchRankingAgent(envelope('ranking.evaluate',ranking)));
    assert.equal(agent.ok,true);assert.deepEqual(agent.value,ranked);
    const aborted=AbortSignal.abort();
    const cancelled=await host.run(request,aborted);assert.equal(cancelled.evidence.accounting.pending,5);
    assert.equal((await rankNativeCandidates(ranking,aborted)).state,'cancelled');
    assert.equal(JSON.parse(await dispatchRankingAgent(envelope('ranking.evaluate',ranking),aborted)).error.code,'CANCELLED');
    assert.equal(JSON.parse(await dispatchCandidateAgent(envelope('candidates.generate',choices[0]),aborted)).error.code,'CANCELLED');
    await assert.rejects(()=>host.run({...request,entries:[]}),{code:'VALIDATION_FAILED'});
    assert.equal(JSON.parse(await dispatchRankingAgent(envelope('ranking.evaluate',{...ranking,maxWork:0}))).ok,false);
    assert.equal(fetches,0);
    return {requestSHA256:sha(request),evidenceSHA256:e.evidenceSHA256,rankingSHA256:sha(ranked),
      accounting:e.accounting,selected:candidates.map(c=>({id:c.id,parent:c.generation.parent.prototypeId,
        fingerprint:c.generation.fingerprint})),rankedCategories:ranked.targets[0].rows.map(r=>r.category),
      constraints:['unknown','unknown'],frontier:[],agentParity:true,negativeChecks:6,fetches,
      physicalQualification:false,scope:'two-retained-parent-policies-no-bound-model-or-property'};
  } finally {globalThis.fetch=priorFetch;}
}
