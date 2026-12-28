import { formatPeriodicTransport } from '../apps/web/owned-workbench/periodic-transport-report.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { inspectPeriodicTransportReview, dispatchPeriodicTransportReviewAgent, freezeTransportTolerances }
  from '../packages/sdk/src/periodic-transport-review.mjs';

function fixture(sizes=[2,3,4], shift=0) {
  const selected={ structureId:'synthetic:cell', structureSHA256:'a'.repeat(64), phaseId:'synthetic-cubic',
    sourceRecord:'caller:one', electronicSourceSHA256:'b'.repeat(64),referenceId:'sample',
    siteMappingId:'original',calculationMethodId:'test:crta',spinRepresentation:'collinear-up-down',
    basisSHA256:'c'.repeat(64),component:'xy',tensorFrame:'crystal-cartesian',energyReferenceId:'fixture-zero',
    relaxationModelId:'test:constant',meshFamily:shift ? 'half-step' : 'gamma-centred' };
  const reports=sizes.map((n,i)=>{
    const axes=Array.from({length:n},(_,j)=>(j+shift)/n).map(x=>x>=0.5?x-1:x);
    const points=axes.flatMap(x=>axes.flatMap(y=>axes.map(z=>({fractionalReciprocal:[x,y,z],weight:1/(n*n*n)}))));
    return {reportId:'request:'+i,fileSHA256:String(i+1).repeat(64),binding:{...selected},declaration:{
      structureId:selected.structureId,referenceId:selected.referenceId,siteMappingId:selected.siteMappingId,
      calculationMethodId:selected.calculationMethodId,spinCount:2,tensorFrame:selected.tensorFrame,
      carrierType:'n-type',carrierCondition:{kind:'carrier-density',value:1e18,unit:'cm^-3'},
      volume:{value:125,unit:'angstrom^3'},temperatureK:300,timeConvention:'constant-relaxation-time',
      units:{seebeck:'V/K',conductivity:{basis:'conductivity-over-tau',unit:'S/(m*s)',relaxationTime:'factored-out'}},
      grid:{kind:'periodic-3d-mesh',shape:[n,n,n],points}
    }};
  });
  return {selected,reports,numericalReview:null};
}
function withNumericalReview(input=fixture(), overrides={}) {
  const committedUTC=new Date().toISOString();
  const {structureId,referenceId,siteMappingId,calculationMethodId,grid,...conditions}=input.reports[0].declaration;
  conditions.schema='transport-conditions@1';
  const freeze={freezeId:'freeze:independent-v1',holdoutReportId:'holdout:external-v1',holdoutFileSHA256:'f'.repeat(64),
    binding:{...input.selected},inputFileSHA256s:input.reports.map(row=>row.fileSHA256),committedUTC,conditions:structuredClone(conditions),
    tolerances:{seebeck:{absolute:0.02,relative:0.01},conductivityOverTau:{absolute:0.1,relative:0.01}}};
  freeze.freezeSHA256=createHash('sha256').update(JSON.stringify(freeze)).digest('hex');
  const holdout={reportId:'holdout:external-v1',fileSHA256:'f'.repeat(64),binding:{...input.selected},
    conditions:structuredClone(conditions),values:{seebeck:0.785,conductivityOverTau:1.41}};
  const series=input.reports.map((row,i)=>({reportId:row.reportId,
    values:{seebeck:[0.80,0.795,0.79][i],conductivityOverTau:[1.42,1.411,1.401][i]}}));
  input.numericalReview={freeze,holdout,series,...overrides};
  attachEvidence(input);
  return input;
}
function attachEvidence(input) {
  const {freeze,series,holdout}=input.numericalReview;
  const hash=text=>createHash('sha256').update(text).digest('hex');
  const files=input.reports.map((report,index)=>{
    const {reportId,binding,declaration}=report;
    const text=JSON.stringify({schema:'transport-mesh@1',reportId,binding,declaration,values:series[index].values});
    report.fileSHA256=hash(text);
    return text;
  });
  const {reportId,binding,conditions,values}=holdout;
  const reference=JSON.stringify({schema:'transport-holdout@1',reportId,binding,conditions,values});
  holdout.fileSHA256=hash(reference);
  input.numericalReview.sourceTexts=[...files,reference];
  freeze.inputFileSHA256s=input.reports.map(report=>report.fileSHA256);
  freeze.holdoutFileSHA256=holdout.fileSHA256;
  reseal(freeze);
}
function reseal(freeze) {
  const frozen={freezeId:freeze.freezeId,holdoutReportId:freeze.holdoutReportId,
    holdoutFileSHA256:freeze.holdoutFileSHA256,binding:freeze.binding,inputFileSHA256s:freeze.inputFileSHA256s,
    committedUTC:freeze.committedUTC,conditions:freeze.conditions,tolerances:freeze.tolerances};
  freeze.freezeSHA256=createHash('sha256').update(JSON.stringify(frozen)).digest('hex');
}
const dispatch=(input,signal)=>dispatchPeriodicTransportReviewAgent(JSON.stringify({
  requestId:'test',method:'catalogue.periodic-transport-review',protocolVersion:1,arguments:[input]
}),signal).then(JSON.parse);

test('freezes the ordered inputs before exposing mesh or holdout values', async()=>{
  const input=withNumericalReview();
  const {freezeSHA256,...terms}=structuredClone(input.numericalReview.freeze);
  const unsealed=structuredClone(terms);
  const pending=freezeTransportTolerances(terms);
  terms.binding.phaseId='changed-after-request';
  terms.tolerances.seebeck.absolute=99;
  const saved=await pending;
  assert.equal(saved.freezeSHA256,freezeSHA256);
  assert.deepEqual(saved,input.numericalReview.freeze);
  input.numericalReview.freeze=saved;
  assert.equal((await inspectPeriodicTransportReview(input)).numerical.status,'tolerance-met');
  const wire=JSON.parse(await dispatchPeriodicTransportReviewAgent(JSON.stringify({
    requestId:'freeze',method:'catalogue.periodic-transport-freeze',protocolVersion:1,
    arguments:[unsealed]
  })));
  assert.equal(wire.ok,true);
  assert.deepEqual(wire.value,saved);
  assert.equal(wire.method,'catalogue.periodic-transport-freeze');
  for (const patch of [{series:[]},{holdout:{}},{holdoutFileSHA256:unsealed.inputFileSHA256s[0]},
    {inputFileSHA256s:Array(3).fill('a'.repeat(64))},{committedUTC:'2022-01-01T00:00:00Z'},
    {tolerances:{...unsealed.tolerances,seebeck:{absolute:0,relative:1}}}]) {
    await assert.rejects(freezeTransportTolerances({...unsealed,...patch}));
  }
  await assert.rejects(freezeTransportTolerances(unsealed,AbortSignal.abort()),{code:'CANCELLED'});
});

test('retains input order, exact frame and declared carrier setting without inferring transport',async()=>{
  for (const shift of [0,0.5]) {
    const input=fixture([2,3,4],shift), before=structuredClone(input);
    const value=await inspectPeriodicTransportReview(input);
    assert.equal(value.status,'metadata-comparable');
    assert.deepEqual(value.pairs.map(p=>[p.from,p.to]),[[0,1],[1,2]]);
    assert.deepEqual(value.rows.map(r=>r.pointCount),[8,27,64]);
    assert.equal(value.selected.component,'xy');
    assert.equal(value.comparableConditions.carrierCondition.value,1e18);
    assert.equal(value.convergenceEvaluated,false);
    assert.equal(value.modelAdmissionCount,0);
    assert.deepEqual(value.reviewableDeclarations,['Seebeck','conductivity-over-tau']);
    assert.deepEqual((await dispatch(input)).value,value);
    assert.doesNotMatch(JSON.stringify(value),/fractionalReciprocal|grid.points|"weight"/);
    assert.deepEqual(input,before);
  }
  const legacy=fixture();
  delete legacy.numericalReview;
  const legacyResult=await inspectPeriodicTransportReview(legacy);
  assert.equal(legacyResult.status,'metadata-comparable');
  assert.equal(legacyResult.numerical.status,'not-supplied');
  assert.equal(legacyResult.convergenceEvaluated,false);
});

test('one incomplete or path-only record breaks both adjacent pairs without skipping over it',async()=>{
  const input=fixture();
  input.reports[1].declaration.grid={kind:'line-path',points:[[0,0,0],[-0.5,0,0]]};
  const result=await inspectPeriodicTransportReview(input);
  assert.equal(result.rows.length,3);
  assert.equal(result.pairs.length,2);
  assert.ok(result.pairs.every(p=>p.reasons.includes('line-path-excludes-bulk-integration')));
  assert.equal(result.comparableConditions,null);
  assert.equal((await inspectPeriodicTransportReview(fixture([2]))).status,'second-mesh-required');
  assert.equal((await inspectPeriodicTransportReview(fixture([4,2]))).status,'withheld');
});

test('compares Seebeck and conductivity over tau at three meshes against a digest-bound independent holdout',async()=>{
  const input=withNumericalReview();
  const result=await inspectPeriodicTransportReview(input);
  assert.equal(result.status,'metadata-comparable');
  assert.equal(result.convergenceEvaluated,true,JSON.stringify(result.numerical));
  assert.equal(result.numerical.status,'tolerance-met');
  assert.equal(result.numerical.sourceBytesVerified,true);
  assert.match(formatPeriodicTransport(result),/Held-out absolute error/);
  assert.equal(result.numerical.properties.seebeck.converged,true);
  assert.equal(result.numerical.properties.conductivityOverTau.converged,true);
  assert.deepEqual(result.numerical.properties.seebeck.refinementChecks.map(step=>step.passed),[true,true]);
  assert.equal(result.numerical.properties.seebeck.unit,'V/K');
  assert.equal(result.physicalQualification,false);
  assert.equal(result.modelAdmissionCount,0);
  const agentResult=await dispatch(input);
  assert.equal(agentResult.ok,true);
  assert.deepEqual(agentResult.value.numerical,result.numerical);
  const failedTolerance=withNumericalReview();
  failedTolerance.numericalReview.series[2].values.conductivityOverTau=2;
  attachEvidence(failedTolerance);
  const failedResult=await inspectPeriodicTransportReview(failedTolerance);
  assert.equal(failedResult.numerical.status,'tolerance-not-met');
  assert.equal(failedResult.numerical.properties.seebeck.converged,true);
  assert.equal(failedResult.numerical.properties.conductivityOverTau.converged,false);
  const nearZero=withNumericalReview();
  nearZero.numericalReview.series.forEach((row,i)=>row.values.seebeck=[0,0.005,0.01][i]);
  nearZero.numericalReview.holdout.values.seebeck=0.012;
  attachEvidence(nearZero);
  const nearZeroResult=await inspectPeriodicTransportReview(nearZero);
  assert.equal(nearZeroResult.numerical.properties.seebeck.converged,true);
  assert.match(nearZeroResult.numerical.properties.seebeck.nearZeroAbsoluteHandling,/absolute tolerance/);
  assert.equal(result.numerical.temporalIndependenceVerified,false);
  const tiny=withNumericalReview();
  tiny.numericalReview.freeze.tolerances.seebeck={absolute:1e-30,relative:0};
  reseal(tiny.numericalReview.freeze);
  tiny.numericalReview.series.forEach((row,i)=>row.values.seebeck=[0,0,2e-30][i]);
  tiny.numericalReview.holdout.values.seebeck=2e-30;
  attachEvidence(tiny);
  const tinyResult=await inspectPeriodicTransportReview(tiny);
  assert.equal(tinyResult.numerical.properties.seebeck.refinementChecks[1].passed,false);
  const overflow=withNumericalReview();
  overflow.numericalReview.series.forEach((row,i)=>row.values.seebeck=[1.79e308,-1.79e308,1.79e308][i]);
  overflow.numericalReview.holdout.values.seebeck=1.79e308;
  attachEvidence(overflow);
  const overflowResult=await inspectPeriodicTransportReview(overflow);
  assert.ok(overflowResult.numerical.reasons.includes('seebeck-nonrepresentable-numeric-difference'));
  const invalidFraction=withNumericalReview();
  invalidFraction.numericalReview.freeze.tolerances.seebeck.relative=1;
  reseal(invalidFraction.numericalReview.freeze);
  assert.ok((await inspectPeriodicTransportReview(invalidFraction)).numerical.reasons.includes('seebeck-tolerance-invalid'));
});

test('withholds convergence for incompatible meshes, changed conditions and legacy evidence', async()=>{
  const cases=[
    input=>{ input.reports[1].declaration.temperatureK=600; },
    input=>{ for (const {declaration} of input.reports) declaration.temperatureK=600; },
    input=>{ for (const {declaration} of input.reports) declaration.units.seebeck='µV/K'; },
    input=>{ for (const {declaration} of input.reports) declaration.carrierCondition.value=2e18; },
    input=>{ for (const {declaration} of input.reports) declaration.volume.value=126; },
    input=>{ input.numericalReview.holdout.conditions.temperatureK=600; },
    input=>{
      delete input.numericalReview.freeze.conditions;
      delete input.numericalReview.holdout.conditions;
      reseal(input.numericalReview.freeze);
    }
  ];
  for (const change of cases) {
    const input=withNumericalReview();
    change(input);
    const result=await inspectPeriodicTransportReview(input);
    assert.equal(result.convergenceEvaluated,false);
    assert.equal(result.numerical.status,'withheld');
    assert.equal(result.numerical.properties,null);
    assert.ok(result.numerical.reasons.includes('transport-conditions-mismatch'));
    const displayed=formatPeriodicTransport(result);
    assert.match(displayed,/Numerical convergence eligibility: withheld/);
    assert.match(displayed,/convergence evaluated: false/);
    assert.doesNotMatch(displayed,/tolerance met|Mesh refinement|Held-out absolute error/);
    assert.deepEqual((await dispatch(input)).value,result);
  }
});

test('checks the four files separately from their declared digests and numerical values',async()=>{
  const changes=[
    [review=>{delete review.sourceTexts;},'four-transport-source-files-required'],
    [review=>{review.sourceTexts[1]+=' ';},'mesh-1-source-digest-mismatch'],
    [review=>{review.sourceTexts[3]+=' ';},'holdout-source-digest-mismatch'],
    [review=>{review.series[0].values.seebeck=0.799;},'mesh-0-source-content-mismatch'],
    [review=>{review.holdout.values.seebeck=0.786;},'holdout-source-content-mismatch']
  ];
  for (const [change,reason] of changes) {
    const input=withNumericalReview();
    change(input.numericalReview);
    const result=await inspectPeriodicTransportReview(input);
    assert.equal(result.status,'metadata-comparable');
    assert.equal(result.convergenceEvaluated,false);
    assert.equal(result.numerical.sourceBytesVerified,false);
    assert.ok(result.numerical.reasons.includes(reason));
    assert.equal(result.numerical.properties,null);
    assert.deepEqual((await dispatch(input)).value,result);
    assert.match(formatPeriodicTransport(result),new RegExp(reason));
  }
});

test('rejects a stale version and detects a relabelled study even after resealing',async()=>{
  const input=withNumericalReview();
  const {freeze,holdout}=input.numericalReview;
  const {freezeSHA256,...terms}=structuredClone(freeze);
  terms.conditions.schema='transport-conditions@0';
  await assert.rejects(freezeTransportTolerances(terms),{code:'VALIDATION_FAILED'});
  for (const report of input.reports) report.declaration.temperatureK=450;
  freeze.conditions.temperatureK=450;
  holdout.conditions.temperatureK=450;
  reseal(freeze);
  const result=await inspectPeriodicTransportReview(input);
  assert.equal(result.status,'metadata-comparable');
  assert.equal(result.convergenceEvaluated,false);
  assert.deepEqual(result.numerical.reasons,['mesh-0-source-content-mismatch',
    'mesh-1-source-content-mismatch','mesh-2-source-content-mismatch','holdout-source-content-mismatch']);
  assert.deepEqual((await dispatch(input)).value,result);
});

test('a pending digest cannot mix changed selection, mesh metadata or held-out values into the review',async()=>{
  const request=withNumericalReview();
  const original=structuredClone(request);
  const pending=inspectPeriodicTransportReview(request);
  request.selected.phaseId='stale-phase';
  request.reports[0].declaration.temperatureK=800;
  request.numericalReview.holdout.values.conductivityOverTau=1000000;
  const report=await pending;
  assert.deepEqual(report,await inspectPeriodicTransportReview(original));
  assert.equal((await inspectPeriodicTransportReview(request)).convergenceEvaluated,false);
});

test('withholds stale, mutated, contaminated and changed-assumption numerical evidence',async()=>{
  const changed=withNumericalReview();
  changed.numericalReview.holdout.binding.component='xx';
  assert.equal((await inspectPeriodicTransportReview(changed)).numerical.status,'withheld');
  const contaminated=withNumericalReview();
  contaminated.reports[0].reportId=contaminated.numericalReview.holdout.reportId;
  assert.ok((await inspectPeriodicTransportReview(contaminated)).numerical.reasons.includes('held-out-reference-contaminated'));
  const tampered=withNumericalReview();
  tampered.numericalReview.freeze.tolerances.seebeck.absolute=99;
  assert.ok((await inspectPeriodicTransportReview(tampered)).numerical.reasons.includes('tolerance-freeze-digest-mismatch'));
  const wrongBinding=withNumericalReview();
  wrongBinding.numericalReview.freeze.binding.component='xx';
  assert.ok((await inspectPeriodicTransportReview(wrongBinding)).numerical.reasons.includes('tolerance-freeze-binding-mismatch'));
  const wrongInputs=withNumericalReview();
  wrongInputs.reports[0].fileSHA256='9'.repeat(64);
  assert.ok((await inspectPeriodicTransportReview(wrongInputs)).numerical.reasons.includes('tolerance-freeze-input-hashes-mismatch'));
  const stale=withNumericalReview();
  stale.numericalReview.freeze.committedUTC=new Date(Date.now()-366*24*60*60*1000).toISOString();
  assert.ok((await inspectPeriodicTransportReview(stale)).numerical.reasons.includes('stale-or-invalid-tolerance-freeze'));
  const badSeries=withNumericalReview(fixture([2,4,3]));
  assert.ok((await inspectPeriodicTransportReview(badSeries)).numerical.reasons.includes('mesh-density-not-strictly-increasing'));
});

test('withholds same-labelled studies that drift together away from the selected reference',async()=>{
  for (const field of Object.keys(fixture().selected)) {
    const input=fixture();
    for (const r of input.reports) r.binding[field]='changed';
    const result=await inspectPeriodicTransportReview(input);
    assert.ok(result.rows.every(r=>r.reasons.includes(field+'-mismatch')),field);
    assert.deepEqual(result.reviewableDeclarations,[]);
  }
  const input=fixture();
  delete input.reports[1].binding.basisSHA256;
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  delete input.selected.component;
  await assert.rejects(()=>inspectPeriodicTransportReview(input),{code:'VALIDATION_FAILED'});
});

test('rejects unequal conditions, axes, units, quadrature and hidden absolute conductivity',async()=>{
  for (const change of [d=>d.temperatureK++,d=>d.carrierType='p-type',d=>d.carrierCondition.value=2e18,
    d=>d.volume.value++,d=>d.volume.unit='cm^3',d=>d.tensorFrame='laboratory-cartesian',
    d=>d.units.seebeck='µV/K',d=>d.spinCount=1,d=>d.siteMappingId='other',
    d=>d.calculationMethodId='other',d=>d.timeConvention='scattering',
    d=>d.units.conductivity={basis:'source-conductivity',unit:'S/m',relaxationTime:'included'},
    d=>d.grid.points[0].weight=0,d=>d.grid.points.pop(),d=>d.grid.points[1]=d.grid.points[0],
    d=>d.grid=fixture([3],0.5).reports[0].declaration.grid]) {
    const input=fixture();
    change(input.reports[1].declaration);
    assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  }
});

test('distinguishes signed chemical potential from density and does not infer absolute mobility',async()=>{
  const input=fixture();
  for (const row of input.reports) row.declaration.carrierCondition={kind:'chemical-potential',unit:'eV',value:-0.05};
  const outcome=await inspectPeriodicTransportReview(input);
  assert.equal(outcome.status,'metadata-comparable');
  for(const key of ['groupVelocity','absoluteConductivity','mobility','dynamics','ZT']) assert.ok(outcome.withheld[key]);
  input.reports[1].declaration.carrierCondition.value=0.05;
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  input.reports[1].declaration.carrierCondition={kind:'carrier-density',unit:'cm^-3',value:-1};
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
});

test('rejects reused evidence, malformed input and unsupported wire operations',async()=>{
  const input=fixture();
  input.reports[2].fileSHA256=input.reports[0].fileSHA256;
  assert.equal((await dispatch(input)).value.status,'withheld');
  assert.equal((await dispatch({...input,reports:[null,...input.reports]})).value.rows[0].status,'withheld');
  assert.equal((await dispatch(input,AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal((await dispatch({...input,claim:'compute'})).ok,false);
  assert.equal((await dispatch({...input,reports:Array(9).fill(0)})).ok,false);
  assert.equal(JSON.parse(await dispatchPeriodicTransportReviewAgent(' '.repeat(2097153))).error.code,'RESOURCE_LIMIT');
});
