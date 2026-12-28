import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { formatPeriodicTransport } from '../apps/web/owned-workbench/periodic-transport-report.mjs';
import { mountPeriodicTransportReviewControls } from '../apps/web/owned-workbench/retained-plane-view.mjs';
import { dispatchPeriodicTransportReviewAgent, inspectPeriodicTransportReview } from '../packages/sdk/src/periodic-transport-review.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
function fixture(sizes = [2, 3, 4], shift = 0) {
  const selected = { structureId:'synthetic:cell', structureSHA256:'a'.repeat(64), phaseId:'synthetic-cubic',
    sourceRecord:'caller:one', electronicSourceSHA256:'b'.repeat(64), referenceId:'sample', siteMappingId:'original',
    calculationMethodId:'test:crta', spinRepresentation:'collinear-up-down', basisSHA256:'c'.repeat(64), component:'xy',
    tensorFrame:'crystal-cartesian', energyReferenceId:'fixture-zero', relaxationModelId:'test:constant',
    meshFamily:shift ? 'half-step' : 'gamma-centred' };
  const reports = sizes.map((n, i) => {
    const axes = Array.from({length:n}, (_, j) => (j + shift) / n).map(x => x >= 0.5 ? x - 1 : x);
    const points = axes.flatMap(x => axes.flatMap(y => axes.map(z => ({fractionalReciprocal:[x,y,z],weight:1/(n*n*n)}))));
    return {reportId:'request:'+i, fileSHA256:String(i+1).repeat(64), binding:{...selected}, declaration:{
      structureId:selected.structureId, referenceId:selected.referenceId, siteMappingId:selected.siteMappingId,
      calculationMethodId:selected.calculationMethodId, spinCount:2, tensorFrame:selected.tensorFrame,
      carrierType:'n-type', carrierCondition:{kind:'carrier-density',value:1e18,unit:'cm^-3'},
      volume:{value:125,unit:'angstrom^3'}, temperatureK:300, timeConvention:'constant-relaxation-time',
      units:{seebeck:'V/K',conductivity:{basis:'conductivity-over-tau',unit:'S/(m*s)',relaxationTime:'factored-out'}},
      grid:{kind:'periodic-3d-mesh',shape:[n,n,n],points}}};
  });
  return {selected,reports,numericalReview:null};
}
function reviewed(input = fixture()) {
  const committedUTC = new Date().toISOString();
  const {structureId,referenceId,siteMappingId,calculationMethodId,grid,...conditions}=input.reports[0].declaration;
  conditions.schema='transport-conditions@1';
  const freeze={freezeId:'freeze:independent-v1',holdoutReportId:'holdout:external-v1',holdoutFileSHA256:'f'.repeat(64),
    binding:{...input.selected},inputFileSHA256s:input.reports.map(row=>row.fileSHA256),committedUTC,
    conditions:structuredClone(conditions),tolerances:{seebeck:{absolute:0.02,relative:0.01},conductivityOverTau:{absolute:0.1,relative:0.01}}};
  const holdout={reportId:'holdout:external-v1',fileSHA256:'f'.repeat(64),binding:{...input.selected},
    conditions:structuredClone(conditions),values:{seebeck:0.785,conductivityOverTau:1.41}};
  const series=input.reports.map((row,i)=>({reportId:row.reportId,
    values:{seebeck:[0.80,0.795,0.79][i],conductivityOverTau:[1.42,1.411,1.401][i]}}));
  input.numericalReview={freeze,holdout,series};
  resealInputs(input);
  return input;
}
function resealInputs(input) {
  const review=input.numericalReview,{freeze,series,holdout}=review;
  const files=input.reports.map((row,i)=>{
    const text=JSON.stringify({schema:'transport-mesh@1',reportId:row.reportId,binding:row.binding,declaration:row.declaration,values:series[i].values});
    row.fileSHA256=digest(text);return text;
  });
  const text=JSON.stringify({schema:'transport-holdout@1',reportId:holdout.reportId,binding:holdout.binding,conditions:holdout.conditions,values:holdout.values});
  holdout.fileSHA256=digest(text);freeze.inputFileSHA256s=input.reports.map(row=>row.fileSHA256);freeze.holdoutFileSHA256=holdout.fileSHA256;
  review.sourceTexts=[...files,text];
  const frozen={freezeId:freeze.freezeId,holdoutReportId:freeze.holdoutReportId,holdoutFileSHA256:freeze.holdoutFileSHA256,
    binding:freeze.binding,inputFileSHA256s:freeze.inputFileSHA256s,committedUTC:freeze.committedUTC,
    conditions:freeze.conditions,tolerances:freeze.tolerances};
  freeze.freezeSHA256=digest(JSON.stringify(frozen));
}
function harness(input = reviewed(), inspectReview = inspectPeriodicTransportReview) {
  const values = {
    structure:{value:input.selected.structureId}, 'periodic-review-kind':{value:'transport'},
    'periodic-coverage-input':{value:JSON.stringify(input)}, 'inspect-periodic-coverage':{},
    'cancel-periodic-coverage':{disabled:true}, 'clear-periodic-coverage':{},
    'periodic-coverage-report':{textContent:''}, 'periodic-coverage-status':{textContent:''}
  };
  for (const control of Object.values(values)) {
    control.events = new Map();
    control.addEventListener = (name, fn) => control.events.set(name, fn);
    control.fire = name => control.events.get(name)?.();
  }
  const root = {querySelector(selector) { const name=/data-part="([^"]+)"/.exec(selector)?.[1];assert.ok(values[name],name);return values[name]; }};
  const current = {state:{project:{revision:8}}};
  const basis = {structure:{id:input.selected.structureId,provenance:{sources:[{originalRecord:input.selected.sourceRecord}]}},
    structureSHA256:input.selected.structureSHA256,pack:{manifestSHA256:'d'.repeat(64)}};
  let active=basis, project=current;
  const host={current:()=>project};
  const view=mountPeriodicTransportReviewControls(root,host,()=>active,()=>{},inspectReview);
  return {view,values,basis,setActive(value){active=value;},setProject(value){project=value;}};
}
const click=ui=>ui.values['inspect-periodic-coverage'].fire('click');
const agent=async input=>JSON.parse(await dispatchPeriodicTransportReviewAgent(JSON.stringify({requestId:'offline-ui',method:'catalogue.periodic-transport-review',protocolVersion:1,arguments:[input]})));

test('mounted transport controls render a valid positive review with direct and wire parity',async()=>{
  const input=reviewed(),ui=harness(input);
  const expected=await inspectPeriodicTransportReview(input);
  const wire=await agent(input);
  assert.deepEqual(wire.value,expected);
  await click(ui);
  assert.equal(ui.values['periodic-coverage-report'].textContent,formatPeriodicTransport(expected));
  assert.match(ui.values['periodic-coverage-report'].textContent,/Numerical convergence eligibility: tolerance-met/);
  assert.match(ui.values['periodic-coverage-report'].textContent,/tolerance met/);
  assert.match(ui.values['periodic-coverage-status'].textContent,/exact active selection/);
  assert.equal(ui.values['cancel-periodic-coverage'].disabled,true);
  ui.view.dispose();
});

test('mounted controls withhold an incorrect held-out value instead of displaying a pass',async()=>{
  const input=reviewed();input.numericalReview.holdout.values.seebeck=9.9;resealInputs(input);
  const expected=await inspectPeriodicTransportReview(input),ui=harness(input);
  assert.equal(expected.numerical.status,'tolerance-not-met');
  await click(ui);
  const report=ui.values['periodic-coverage-report'].textContent;
  assert.equal(report,formatPeriodicTransport(expected));
  assert.match(report,/tolerance not met/);
  assert.match(report,/Numerical convergence eligibility: tolerance-not-met/);
  ui.view.dispose();
});

test('mounted controls reject mismatched wire selection identity',async()=>{
  const input=reviewed(),ui=harness(input),wire=structuredClone(input);wire.selected.sourceRecord='caller:wrong';
  ui.values['periodic-coverage-input'].value=JSON.stringify(wire);await click(ui);
  assert.equal(ui.values['periodic-coverage-report'].textContent,'');
  assert.match(ui.values['periodic-coverage-status'].textContent,/STALE_SELECTION/);
  ui.view.dispose();
});

test('five fixed selection and input drifts abort or withhold late numeric values',async()=>{
  const drifts=[
    ui=>{ui.values['periodic-coverage-input'].value+=' ';ui.values['periodic-coverage-input'].fire('input');},
    ui=>{ui.values['periodic-review-kind'].value='coverage';ui.values['periodic-review-kind'].fire('change');},
    ui=>{ui.values.structure.value='synthetic:replacement';ui.values.structure.fire('input');},
    ui=>ui.setActive({...ui.basis}),
    ui=>ui.setProject({state:{project:{revision:9}}})
  ];
  for(const drift of drifts){
    let delay=true,pending;
    const ui=harness(reviewed(),async(input,signal)=>{
      const result=await inspectPeriodicTransportReview(input,signal);
      if(!delay)return result;delay=false;
      return new Promise(resolve=>{pending={resolve,result,signal};});
    });
    const work=click(ui);for(let i=0;i<20&&!pending;i++)await new Promise(resolve=>setTimeout(resolve,0));
    assert.ok(pending,'late response was not captured');drift(ui);
    pending.resolve(pending.result);await work;
    assert.equal(pending.signal.aborted,true);
    assert.equal(ui.values['periodic-coverage-report'].textContent,'');
    assert.equal(ui.values['cancel-periodic-coverage'].disabled,true);
    ui.view.dispose();
  }
});

test('cancellation clears a prior valid value and replacement rejects late inherited output',async()=>{
  let delay=false,pending;
  const ui=harness(reviewed(),async(input,signal)=>{
    const result=await inspectPeriodicTransportReview(input,signal);
    if(!delay)return result;delay=false;
    return new Promise(resolve=>{pending={resolve,result,signal};});
  });
  await click(ui);assert.match(ui.values['periodic-coverage-report'].textContent,/tolerance met/);
  delay=true;ui.values['periodic-coverage-input'].value=JSON.stringify(reviewed());
  ui.values['periodic-coverage-input'].fire('input');assert.equal(ui.values['periodic-coverage-report'].textContent,'');
  const cancelled=click(ui);for(let i=0;i<20&&!pending;i++)await new Promise(resolve=>setTimeout(resolve,0));
  assert.ok(pending);ui.values['cancel-periodic-coverage'].fire('click');assert.equal(pending.signal.aborted,true);
  pending.resolve(pending.result);await cancelled;assert.equal(ui.values['periodic-coverage-report'].textContent,'');
  const held= pending;
  const replacement=reviewed();replacement.numericalReview.holdout.values.seebeck=9.9;resealInputs(replacement);
  delay=true;ui.values['periodic-coverage-input'].value=JSON.stringify(reviewed());ui.values['periodic-coverage-input'].fire('input');
  const old=click(ui);for(let i=0;i<20&&pending===held;i++)await new Promise(resolve=>setTimeout(resolve,0));
  assert.notEqual(pending,held);
  ui.values['periodic-coverage-input'].value=JSON.stringify(replacement);ui.values['periodic-coverage-input'].fire('input');
  assert.equal(ui.values['periodic-coverage-report'].textContent,'');
  await click(ui);
  const current=ui.values['periodic-coverage-report'].textContent;assert.match(current,/tolerance not met/);
  pending.resolve(pending.result);await old;
  assert.equal(ui.values['periodic-coverage-report'].textContent,current);
  assert.match(current,/Numerical convergence eligibility: tolerance-not-met/);
  ui.view.dispose();
});
