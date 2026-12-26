import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotConditions, conditionProjection, compareConditions } from '../apps/web/generated-discovery/condition-history.mjs';
import { studyPlan } from '../apps/web/generated-discovery/condition-study.mjs';
const h=n=>String(n).repeat(64);
const input={temperatures:'303',route:'finite-band',thicknesses:'2e-6 1e-6',carrier:'n-type',direction:'zz',density:'1e18'};
function evidence(id='1') {
  const row=(domain,k)=>{
    const fingerprint=k.repeat(64),phaseId='phase-'+k;
    const c={id:'fixture-'+k,phase:{id:phaseId,formulaLabel:'fixture '+k},structure:{id:'cell:'+k,phaseId},
      generation:{fingerprint},geometryStatus:'hypothetical_unrelaxed'};
    const decision={candidateId:c.id,decision:{candidateId:c.id,disposition:'retained',fingerprint},
      reason:'EARLIER_SOURCE',outcome:'assessed',[domain==='thermoelectric'?'te':'pv']:{
        candidateId:c.id,inputSHA256:h(1),geometrySHA256:'a'.repeat(64)}};
    return {domain,proposal:{batch:{candidates:[c]}},decisions:[decision]};
  };
  return {evidenceSHA256:id.repeat(64),rows:[row('photovoltaic','1'),row('thermoelectric','2')]};
}

const record={projectId:'demo',baseRevision:5,evidence:evidence(),sha256:h(3)};
const inspection={entries:[{status:'integrity-checked-untrusted',record}]};
const project={id:'demo',revision:6};
const points=studyPlan(record.evidence,[0,1],{...input,temperatures:'303 301 303'});
const rows=points.map((point,i)=>({...point,evidence:{status:'unknown',
  reason:i===0?'NO_NATIVE_FEATURE_INPUT':'NO_MATCH',excluded:['body A_MISSING_POINT'],value:'private-value',
  origin:'source-private'},caller:'private note'}));
function fixture() {
  const report=snapshotConditions(record.evidence,points,{...input,temperatures:'303 301 303'},rows);
  return {projectId:project.id,revision:6,recordSHA256:h(3),report};
}
const copy=()=>JSON.parse(JSON.stringify(fixture()));
test('keeps repeated temperatures and mixed request order with no free text, values or handles',()=>{
  const original=fixture(), restored=conditionProjection(copy(),project,inspection);
  assert.deepEqual(restored,original);
  assert(!JSON.stringify(restored).includes('private'));
  assert.deepEqual(restored.report.points.map(p=>p.identity.condition.temperatureK),[303,303,301,301,303,303,303,301,303]);
  assert.equal(restored.report.points[0].coverage.reason,'NO_NATIVE_FEATURE_INPUT');
  assert.deepEqual(restored.report.points[0].coverage.reasons,['A_MISSING_POINT']);
  assert(Object.isFrozen(restored.report.points[0].identity));
  assert.match(compareConditions(restored,original,project),/0 coverage/);
  const changed=copy();
  changed.report.points[0].coverage.reason='UNAVAILABLE';
  assert.match(compareConditions(restored,changed,project),/1 coverage/);
});

test('comparison reports project, live receipt, inventory, selection and order gaps explicitly',()=>{
  const data=fixture();
  assert.match(compareConditions(null,null,null),/No coverage/);
  assert.match(compareConditions(data,null,null),/No active project/);
  assert.match(compareConditions(data,null,project),/No current/);
  assert.match(compareConditions(data,data,{...project,revision:7}),/revision/);
  assert.match(compareConditions(data,{...data,recordSHA256:h(7)},project),/campaign/);
  const changed=copy();changed.report.points.reverse();
  assert.match(compareConditions(data,changed,project),/point 1/);
});

test('unknown authority, malformed identity, stale input, duplicates, missing and reordered rows fail closed',()=>{
  for(const edit of [
    d=>d.executed=true,d=>d.authority='reuse',d=>d.revision++,d=>d.recordSHA256=h(8),
    d=>d.report.campaignSHA256=h(9),d=>d.report.indices.push(1),d=>d.report.indices.reverse(),
    d=>d.report.fields.temperatures='303 301',d=>d.report.points.reverse(),d=>d.report.points.pop(),
    d=>d.report.points[1].identity.phaseId='wrong',d=>d.report.points[1].identity.geometrySHA256=h(3),
    d=>d.report.points[1].coverage.scientificAdmission=true,d=>d.report.points[0].coverage.reason='notes here',
    d=>d.report.points[0].coverage.state='verified',d=>d.report.points[0].caller='secret'
  ]) {
    const d=copy();edit(d);
    assert.throws(()=>conditionProjection(d,project,inspection),String(edit));
  }
  const item=inspection.entries[0];
  for(const entries of [[],[item,item],[{...item,status:'unavailable'}],
    [{...item,record:{...record,projectId:'other'}}],[{...item,record:{...record,baseRevision:3}}],
    [{...item,record:{...record,baseRevision:6}}]])
    assert.throws(()=>conditionProjection(copy(),project,{entries}));
});

test('a reported fraction turns into a withheld historical marker',()=>{
  const report=snapshotConditions(record.evidence,points,{...input,temperatures:'303 301 303'},
    rows.map(r=>({...r,evidence:{status:'reported',value:'private-value'}})));
  assert.equal(report.points[0].coverage.state,'historical-value-withheld');
  assert(!JSON.stringify(report).includes('private'));
  const single=studyPlan(record.evidence,[1],input);
  const clean=snapshotConditions(record.evidence,single,{...input,route:'private',thicknesses:'private'},
    single.map(p=>({...p,evidence:{status:'unknown',reason:'NO_STATE_POINT'}})));
  assert(!JSON.stringify(clean).includes('private'));
});
