import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { createThermoelectricScreen } from '../packages/sdk/src/thermoelectric-screen.mjs';

const digest = data => sha256Text(canonical(data));
const split = ['seebeck','conductivity','kappa-electronic','kappa-lattice'];
const complete = ['seebeck','conductivity','kappa-total'];
const request = (...items) => ({selections:items.map(({recordId,target})=>({recordId,target}))});
const wire = input => JSON.stringify({method:'catalogue.thermoelectric-screen',protocolVersion:1,requestId:'wire',arguments:[input]});

function fixture(index=1,roles=complete) {
  const p = index%2===0;
  const selected = { structureId:'cell:'+index,structureSHA256:'a'.repeat(64),phaseId:'synthetic',
    sourceRecord:'fixture:'+index,electronicSourceSHA256:String(index).repeat(64),referenceId:'sample:'+index,
    siteMappingId:'original',calculationMethodId:'test:crta',spinRepresentation:p?'scalar-double-degeneracy':'collinear-up-down',
    basisSHA256:'c'.repeat(64),component:p?'xx':'zz',tensorFrame:p?'laboratory-cartesian':'crystal-cartesian',
    energyReferenceId:'fixture-zero',relaxationModelId:'test:constant',meshFamily:'gamma-centred' };
  const target = { binding:selected,cellCharge:0,temperatureK:p?600:300,carrierType:p?'p-type':'n-type',
    densityCm3:p?1e20:1e18,volumeAngstrom3:125,tauSeconds:1e-14,spinTreatment:'reported-charge-total',
    directionModel:'decoupled-longitudinal' };
  const reports = [2,3].map((n,i)=>{
    const axes=Array.from({length:n},(_,j)=>j/n).map(x=>x>=0.5?x-1:x);
    const points=axes.flatMap(x=>axes.flatMap(y=>axes.map(z=>({fractionalReciprocal:[x,y,z],weight:1/(n*n*n)}))));
    return {reportId:'grid:'+i,fileSHA256:(index*2+i+10).toString(16).padStart(64,'0'),binding:{...selected},declaration:{
      structureId:selected.structureId,referenceId:selected.referenceId,siteMappingId:selected.siteMappingId,
      calculationMethodId:selected.calculationMethodId,spinCount:p?1:2,tensorFrame:selected.tensorFrame,
      carrierType:target.carrierType,carrierCondition:{kind:'carrier-density',value:target.densityCm3,unit:'cm^-3'},
      volume:{value:125,unit:'angstrom^3'},temperatureK:target.temperatureK,timeConvention:'constant-relaxation-time',
      units:{seebeck:'V/K',conductivity:{basis:'conductivity-over-tau',unit:'S/(m*s)',relaxationTime:'factored-out'}},
      grid:{kind:'periodic-3d-mesh',shape:[n,n,n],points}
    }};
  });
  const curves=roles.map((quantity,i)=>({
    id:'curve:'+index+':'+i,schemaVersion:1,quantity,unit:quantity==='seebeck'?'V/K':quantity==='conductivity'?'S/m':'W/(m*K)',
    temperatureUnit:'K',interpolation:'none',identity:{paperId:'paper'+index,specimenId:selected.referenceId,
      source:{id:selected.sourceRecord,version:'fixture',sha256:selected.electronicSourceSHA256,origin:'synthetic-fixture'}},
    context:{direction:selected.component,tensorConvention:selected.tensorFrame+':'+selected.basisSHA256,
      carrierType:p?'p':'n',carrierConcentration:{value:target.densityCm3,unit:'1/cm3'},
      dopingModel:'fixed',form:'bulk',measurementBasis:'declared-longitudinal-scalar'},
    method:{id:selected.calculationMethodId,version:'marker'},
    relaxation:quantity==='kappa-lattice'?{kind:'not-applicable',tauSeconds:null,modelId:null}:
      {kind:'assumed-tau',tauSeconds:target.tauSeconds,modelId:selected.relaxationModelId},
    electricalBoundary:quantity.startsWith('kappa-')?'open-circuit':null,
    uncertainty:quantity==='seebeck'?{kind:'reported',minus:2,plus:3,unit:'uV/K'}:{kind:'unknown'},
    samples:[{temperature:target.temperatureK,value:quantity==='seebeck'?-2e-4:quantity==='conductivity'?1e5:
      quantity==='kappa-total'?3:quantity==='kappa-electronic'?2:1}]
  }));
  return {recordId:'study'+index,target,series:{selected,reports},curves};
}
async function retain(...fixtures){
  const retention=[], records=[];
  for(const data of fixtures){
    const { curves,...rest }=data;
    const record={...rest,curveTexts:curves.map(c=>JSON.stringify(c))};
    records.push(record);
    retention.push({recordId:record.recordId,recordSHA256:await digest(record),
      sourceRecord:record.target.binding.sourceRecord,sourceSHA256:record.target.binding.electronicSourceSHA256,
      purpose:'screen',paperId:curves[0]?.identity.paperId ?? 'unlinked',meshSHA256:record.series.reports.map(row=>row.fileSHA256),
      approvals:await Promise.all(record.curveTexts.map(async text=>({curveSHA256:await sha256Text(text),scope:'synthetic-fixture'})))});
  }
  return {retention,records};
}
async function screen(item){
  const sdk=createThermoelectricScreen(await retain(item)), query=request(item);
  const result=await sdk.inspect(query);
  assert.deepEqual(JSON.parse(await sdk.dispatch(wire(query))).value,result);
  return result.rows[0];
}

test('n and p studies use their own density, frame, temperature, spin and uncertainty; row order includes omissions',async()=>{
  const a=fixture(),b=fixture(2,split),missing=fixture(3),metadata=fixture(4,[]);
  const sdk=createThermoelectricScreen(await retain(a,b,metadata));
  const query=request(b,missing,a,metadata,a);
  const result=await sdk.inspect(query);
  assert.deepEqual(JSON.parse(await sdk.dispatch(wire(query))).value,result);
  assert.deepEqual(result.rows.map(r=>r.index),[0,1,2,3,4]);
  assert.deepEqual(result.rows.map(r=>r.status),['conditional-pf-and-zt','withheld','conditional-pf-and-zt',
    'metadata-only','conditional-pf-and-zt']);
  assert.equal(result.rows[1].reason,'MISSING_RETAINED_RECORD');
  assert.equal(result.rows[3].zt.value,null);
  assert.equal(result.rows[0].gridEvidence.spinCount,1);
  assert.equal(result.rows[2].gridEvidence.spinCount,2);
  for(const row of [result.rows[0],result.rows[2]]){
    assert.deepEqual(row.observations.slice(0,2).map(sample=>sample.value),[-2e-4,1e5]);
    assert.equal(row.observations[0].sourceIndex,0);
    assert.equal(row.observations[1].unit,'S/m');
    assert.equal(row.observations[0].uncertainty.kind,'reported');
    assert.equal(row.result.powerFactor.value,0.004);
    assert.equal(row.result.powerFactor.conditional,true);
    assert.ok(Math.abs(row.result.zt.value-(row.result.temperatureK===300?0.4:0.8))<1e-14);
    assert.equal(row.result.inputs[0].uncertainty.kind,'reported');
    assert.equal(row.result.uncertainty.kind,'unknown');
    assert.equal(row.result.scientificAdmission,false);
  }
  assert.equal(result.qualifiedCount,0);
  assert.ok(Object.isFrozen(result.rows[0]));
});

test('grid metadata never scales sigma over tau; missing exact knots keep the source observation unknown',async()=>{
  const only=await screen(fixture(1,[]));
  assert.equal(only.status,'metadata-only');
  assert.equal(only.powerFactor.value,null);
  assert.equal(only.zt.value,null);
  assert.equal(only.gridEvidence.convergenceEvaluated,false);
  const item=fixture();
  item.curves[1].samples=[{temperature:290,value:100},{temperature:310,value:400}];
  const row=await screen(item);
  assert.equal(row.status,'withheld');
  assert.equal(row.observations[1].missing,'NO_EXACT_KNOT');
  assert.equal(row.observations[1].value,null);
  assert.equal(row.result.powerFactor.value,null);
  const none=await createThermoelectricScreen({records:[],retention:[]}).inspect(request(item,fixture(2)));
  assert.deepEqual(none.rows.map(r=>r.status),['withheld','withheld']);
  assert.equal(none.qualifiedCount,0);
});

test('held-out source and curve digests exclude aliased candidates before admission',async()=>{
  for(const edit of [
    (a,b)=>b.sourceSHA256=a.sourceSHA256,
    (a,b)=>b.sourceRecord=a.sourceRecord,
    (a,b)=>b.paperId=a.paperId,
    (a,b)=>b.approvals[0].curveSHA256=a.approvals[0].curveSHA256]){
    const a=fixture(),b=fixture(2),facts=await retain(a,b);
    facts.retention[0].purpose='held-out';
    edit(...facts.retention);
    const report=await createThermoelectricScreen(facts).inspect(request(b,a));
    assert.ok(report.rows.every(row=>row.reason==='HOLDOUT_EXCLUDED' && !row.result));
  }
});

test('independent thermal and specimen conflicts do not masquerade as total-kappa support',async()=>{
  for (const edit of [c=>c.relaxation.tauSeconds=1e-13,c=>c.context.direction='xx',
    c=>c.identity.source.sha256='a'.repeat(64),c=>c.context.carrierType='p']){
    const item=fixture(1,split);edit(item.curves[2]);
    const row=await screen(item);
    assert.equal(row.status,'withheld');
    assert.ok(!row.result);
  }
  const item=fixture();
  item.curves[2].samples[0].value=null;
  const partial=await screen(item);
  assert.equal(partial.observations[2].missing,'NULL_SAMPLE');
  assert.equal(partial.result.zt.value,null);
});
test('temperature and density units normalize through the shared authority without scaling by tau',async()=>{
  const fixtureA=fixture();
  for(const c of fixtureA.curves){
    c.context.carrierConcentration={unit:'1/m3',value:1e18*1e6};
    c.temperatureUnit='degC';
    c.samples[0].temperature=300-273.15;
  }
  const row=await screen(fixtureA);
  assert.equal(row.status,'conditional-pf-and-zt');
  assert.equal(row.result.powerFactor.conductivitySPerM,1e5);
  assert.equal(row.result.zt.totalKappaWPerMK,3);
});
test('partial thermal roles preserve electrical observations only',async()=>{
  for(const roles of [split.slice(0,2),split.slice(0,3),[...complete,'kappa-electronic']]){
    const row=await screen(fixture(1,roles));
    assert.equal(row.status,'conditional-pf-only'); assert.equal(row.result.zt.value,null);
  }
  for(const change of [c=>c.electricalBoundary='zero-field',c=>c.electricalBoundary=null,
    c=>c.samples[0].temperature=301,c=>c.samples[0].value=null,c=>c.samples[0].value=0]){
    const item=fixture();change(item.curves.at(-1));
    const row=await screen(item);assert.equal(row.status,'conditional-pf-only');
    assert.equal(row.result.zt.value,null);assert.ok(row.reason);
  }
});
test('host pins, scalar context and declared relaxation are independent controls',async()=>{
  for(const edit of [c=>c.method.id='other',c=>c.method.version='next',c=>c.identity.source.version='next',
    c=>c.identity.specimenId='other',c=>c.identity.source.sha256='f'.repeat(64),
    c=>c.context.direction='xx',c=>c.context.tensorConvention='isotropic',c=>c.context.carrierType='p',
    c=>c.context.carrierConcentration.value=1e19,c=>c.relaxation.tauSeconds=1e-13,c=>c.relaxation.modelId='other',
    c=>c.relaxation.kind='unknown',c=>c.unit='S/(m*s)',c=>c.unit='S/cm',c=>c.context.measurementBasis='unknown']){
    const item=fixture();edit(item.curves[1]);
    assert.equal((await screen(item)).status,'withheld');
  }
  const item=fixture(),catalog=await retain(item);
  catalog.records[0].curveTexts[0]+=' ';
  assert.equal((await createThermoelectricScreen(catalog).inspect(request(item))).rows[0].reason,'PIN_MISMATCH');
  catalog.retention[0].recordSHA256=await digest(catalog.records[0]);
  assert.equal((await createThermoelectricScreen(catalog).inspect(request(item))).rows[0].reason,'REFERENCE_NOT_ADMITTED');
});
test('selection and mesh origin, carrier identity, cell charge and spin gates',async()=>{
  const item=fixture(),sdk=createThermoelectricScreen(await retain(item));
  for(const edit of [r=>r.cellCharge=1,r=>r.binding.spinRepresentation='scalar-double-degeneracy',
    r=>r.binding.component='xy',r=>r.spinTreatment='alpha',r=>r.densityCm3=1e19,r=>r.carrierType='p-type',
    r=>r.binding.phaseId='other',r=>r.binding.structureSHA256='7'.repeat(64),r=>r.volumeAngstrom3=120,
    r=>r.temperatureK=301,r=>r.binding.energyReferenceId='other',r=>r.tauSeconds=2e-14]){
    const changed=structuredClone(item);edit(changed.target);
    const result=await sdk.inspect(request(changed,item));
    assert.equal(result.rows[0].status,'withheld');assert.equal(result.rows[1].status,'conditional-pf-and-zt');
  }
  for(const edit of [d=>d.spinCount=1,d=>d.tensorFrame='laboratory-cartesian',d=>d.grid.points[0].weight=-2,
    d=>d.carrierCondition.kind='chemical-potential',d=>d.grid.kind='line-path',d=>d.temperatureK=301]){
    const bad=fixture();edit(bad.series.reports[1].declaration);
    assert.equal((await screen(bad)).status,'withheld');
  }
  const one=fixture();one.series.reports.pop();
  assert.equal((await screen(one)).reason,'MESH_REVIEW_WITHHELD');
});
test('held-out source aliases, absent and duplicated evidence deny arithmetic',async()=>{
  const a=fixture(),b=fixture(2),c=fixture(3);
  const catalog=await retain(a,b,c);
  catalog.retention[0].purpose='held-out';
  catalog.retention[1].meshSHA256[0]=catalog.retention[0].meshSHA256[0];
  catalog.records.push(catalog.records[2]);
  const rows=(await createThermoelectricScreen(catalog).inspect(request(a,b,c))).rows;
  assert.deepEqual(rows.map(r=>r.reason),['HOLDOUT_EXCLUDED','HOLDOUT_EXCLUDED','AMBIGUOUS_RECORD']);
  assert.ok(rows.every(r=>!r.result));
});
test('the agent can select only from native custody, handles malformed rows and cancels the whole operation',async()=>{
  const item=fixture(),catalog=await retain(item),sdk=createThermoelectricScreen(catalog);
  const query=request(item);
  const pending=sdk.inspect(query);catalog.records.length=0;query.selections.length=0;
  assert.equal((await pending).rows.length,1);
  const command=request(item);
  command.selections.unshift(null,{...command.selections[0],approvals:[]});
  const result=JSON.parse(await sdk.dispatch(wire(command)));
  assert.deepEqual(result.value.rows.map(r=>r.status),['withheld','withheld','conditional-pf-and-zt']);
  const poisoned=JSON.parse(wire(request(item)));
  poisoned.retention=catalog.retention;
  assert.equal(JSON.parse(await sdk.dispatch(JSON.stringify(poisoned))).ok,false);
  const abort=new AbortController(),run=sdk.dispatch(wire(request(item)),abort.signal);
  abort.abort();
  assert.equal(JSON.parse(await run).error.code,'CANCELLED');
});
