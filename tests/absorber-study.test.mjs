import test from 'node:test';
import { createAbsorberComparison } from '../packages/sdk/src/absorber-comparison.mjs';
import { createAbsorberComparisonAgent } from '../packages/sdk/src/absorber-comparison-agent.mjs';
import { photovoltaicComparisonBoundary as boundary } from '../packages/applications/src/photovoltaic-comparison-boundary.mjs';
import assert from 'node:assert/strict';
import { createAbsorberStudy } from '../packages/sdk/src/absorber-study.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const h = n => String(n).padStart(64,'0');
const orientation = 'isotropic-polycrystal';
const binding = {candidateId:'fixture-A',phaseId:'phase-1',inputSHA256:h(1),temperatureK:303,
  orientation,spectrumSHA256:h(2),methodSHA256:h(3)};
const thicknessM = 1e-6;
const source = n => ({id:'fixture-'+n,version:'v1',origin:'synthetic-fixture',sha256:h(n)});
const reference = {source:source(2),axis:'nm',unit:'W/(m2*nm)',min:400,max:800,
  orientation:'normal',quantity:'irradiance',wavelength:'vacuum'};
const absorption = {source:source(4),axis:'eV',unit:'1/m',min:.5,max:5,orientation,
  quantity:'absorption',wavelength:'vacuum'};
const scenario = {schemaVersion:1,id:'stub',version:'v1',fundamentalGapEV:1,directAllowedGapEV:1.2,
  temperatureK:303,thicknessM,absorptionOrientation:orientation,referenceOrientation:'normal',
  opticalModel:'ideal-double-pass-screening',subGapPolicy:'cutoff-below-direct-allowed',thermalBandEV:{min:1,max:4}};
function finite() {
  return structuredClone({recordId:'f',route:'finite-band',binding,reference,absorption,thicknessM,result:{
    method:'finite-band-yu-zunger-slme-v1',scope:'finite-band-screening-only',scenario,
    status:'calculated-finite-band',efficiencyFraction:.13,incidentPowerWPerM2:1000,
    maximumPower:{voltageV:1,currentAPerM2:130,powerWPerM2:130},
    referenceSource:reference.source,absorptionSource:absorption.source,
    referenceBand:{axis:'nm',min:400,max:800},solarBandEV:{min:1.55,max:3.1},
    interpolation:{reference:{axis:'nm',kind:'linear',maxGap:30},absorption:{axis:'eV',kind:'linear',maxGap:.1}},
    coverage:{incidentReference:'full',absorptionSolar:'full',absorptionThermal:'full'},
    thermalTruncation:{integratedBandEV:scenario.thermalBandEV,outsideBand:'not-integrated',
      infiniteBandEquivalent:false,omittedTailBound:null},experimentalUncertainty:null,
    refinementEstimates:{solarPhotons:.01,thermalPhotons:.02}}});
}

function fixed() {
  const partitions = Object.fromEntries(['training','selection','calibration','evaluation'].map(
    (name,i)=>[name,{count:2,sha256:h(30+i)}]));
  const performance = {status:'supported',reason:null,unit:'1',value:.2,interval:{lower:.1,upper:.24},
    scope:'independently-observed',inputSubjectKind:'structure',inputSHA256:h(1),geometry:'hypothetical_unrelaxed',
    context:{spectrumSHA256:h(2),averaging:orientation,direction:orientation},conditions:{temperatureK:303,thicknessM},
    modelId:'fixture',modelVersion:'v1',methodId:'mock',methodVersion:'v1',outputId:'test',target:'fixture response',
    modelSHA256:h(5),coefficientsSHA256:h(6),featuresSHA256:h(7),vectorSHA256:h(8),contextSHA256:h(9),
    predictionSHA256:h(10),validationReceiptSHA256:h(11),calibrationSHA256:h(12),datasetSHA256s:[h(13)],
    datasetRightsSHA256s:[h(14)],rights:{noticeSHA256:h(15),data:'permitted',coefficients:'permitted',
      descriptors:'permitted',references:'permitted'}};
  return structuredClone({recordId:'m',route:'fixed-model',binding,reference,thicknessM,
    split:{sha256:h(16),grouping:['chemistry','prototype','near-duplicate'],partitions},
    result:{schemaVersion:1,candidateId:binding.candidateId,inputSHA256:h(1),status:'partial',outputs:{performance}}});
}

async function retain(records) {
  return Promise.all(records.map(async record=>({recordId:record.recordId,sha256:await sha256Text(canonical(record)),
    review:record.route==='fixed-model'?'held-out-model':'conditional-screen',reviewSHA256:h(20),rightsReceiptSHA256:h(21)})));
}
const study = async (...records) => createAbsorberStudy({records,retention:await retain(records)});
const selection = (route = 'finite-band',patch={}) => ({binding:{...binding,...patch},route,thicknessesM:[thicknessM]});
const wire = args => JSON.stringify({protocolVersion:1,method:'catalogue.absorber-study',requestId:'a',arguments:[args]});

test('ordered incumbent comparison copies only retained method-bound outcomes',async()=>{
  const a=fixed(),b=fixed();
  b.recordId='inc';
  b.binding.candidateId=b.result.candidateId='fixture-B';
  b.binding.phaseId='phase-B';
  b.binding.inputSHA256=b.result.inputSHA256=b.result.outputs.performance.inputSHA256=h(77);
  const records=[a,b], inventory={records,retention:await retain(records)};
  const comparison={schemaVersion:1,comparisonId:'example',status:'matched-screening-comparison',
    screeningConditions:'matched',conditions:{temperatureK:303,thicknessM,spectrumSHA256:h(2),orientation},
    interpretation:boundary,limitations:['Synthetic input only'],reasons:[],rows:records.map(r=>({id:r.binding.candidateId,assessment:r.result,
      qualification:{status:'not-established',gaps:[]},activeLayerCostPerAcceptedM2:null,
      activeLayerCostReason:'PROCESS_COST_EVALUATION_NOT_PROVIDED',
      activeLayerCostPerSLMEScreeningWatt:{status:'unavailable',value:null,unit:null,
        costBoundary:'unavailable',efficiencyAssumption:'not-applied',reason:boundary.modeledWatt.reason}})),
    pairwise:[{leftId:a.binding.candidateId,rightId:b.binding.candidateId,unit:'1',nominalScreeningDifference:0}]};
  const seal=async value=>({...value,sha256:await sha256Text(canonical(value))});
  const receipt=await seal({comparison,recordIds:['m','inc']});
  const api=await createAbsorberComparison(inventory,[receipt]);
  const agent=await createAbsorberComparisonAgent(inventory,[receipt]);
  const incumbent=selection('fixed-model',b.binding);
  const args={incumbent,selections:[{...selection('fixed-model'),thicknessesM:[thicknessM,3e-6,thicknessM]},null,incumbent]};
  const send=input=>JSON.parse(api.dispatch(wire(input).replace('catalogue.absorber-study','catalogue.absorber-comparison')));
  assert.equal(agent.dispatch(wire(args).replace('catalogue.absorber-study','catalogue.absorber-comparison')),
    api.dispatch(wire(args).replace('catalogue.absorber-study','catalogue.absorber-comparison')));
  const view=api.compare(args);
  assert.deepEqual(send(args).value,view);
  assert.deepEqual(view.rows[0].points.map(p=>p.receipt?.nominalScreeningDifference??null),[0,null,0]);
  assert.equal(view.rows[1].reason,'INVALID_SELECTION');
  assert.equal(view.rows[2].points[0].reason,'SAME_CANDIDATE_OR_STRUCTURE');
  assert.equal(view.acceptedFilmAreaCost,null);
  assert.equal(view.modeledWattCost,null);
  assert.equal(view.ranked,false);
  assert.equal(view.costComparison,'blocked');
  assert.equal(view.moduleComparison,'not-comparable');
  assert.equal(view.deviceComparison,'unavailable');
  assert.equal(api.compare({...args,incumbent:selection('fixed-model',{candidateId:'missing'})})
    .rows[0].points[0].reason,'POINT_UNAVAILABLE');
  const mixed=[a,finite()];
  const mixedReader=await createAbsorberComparison({records:mixed,retention:await retain(mixed)});
  assert.equal(mixedReader.compare({incumbent:selection(),selections:[selection('fixed-model')]})
    .rows[0].points[0].reason,'MODEL_COMPARISON_REQUIRED');
  assert.equal(api.compare({incumbent:selection('fixed-model'),selections:[incumbent]})
    .rows[0].points[0].reason,'NO_ORDERED_APPLICATION_RECEIPT');
  assert.equal(send({...args,receipts:[receipt]}).ok,false);
  assert.equal(send({...args,incumbent:{...incumbent,thicknessesM:[1,2]}}).ok,false);
  assert.throws(()=>api.compare(args,AbortSignal.abort()));
  for (const alter of [c=>c.rows.reverse(),c=>c.conditions.temperatureK++,
    c=>c.rows[0].activeLayerCostPerAcceptedM2={value:'9'},
    c=>c.rows[0].activeLayerCostPerSLMEScreeningWatt.value=0,
    c=>c.rows[0].assessment.outputs.performance.interval.upper=.25,c=>c.pairwise[0].unit='W']){
    const copy=structuredClone(comparison);
    alter(copy);
    await assert.rejects(createAbsorberComparison(inventory,[await seal({comparison:copy,recordIds:['m','inc']})]));
  }
  await assert.rejects(createAbsorberComparison(inventory,[receipt,receipt]));
  await assert.rejects(createAbsorberComparison(inventory,Array(129).fill(receipt)));
  assert.throws(()=>api.compare({...args,selections:Array(128).fill(incumbent)}));
  assert.equal(JSON.parse(api.dispatch('invalid')).ok,false);
  await assert.rejects(createAbsorberComparison(inventory,[{...receipt,sha256:h(91)}]));
  const noPin=await createAbsorberComparison(inventory);
  assert.equal(noPin.compare(args).rows[0].points[0].reason,'NO_ORDERED_APPLICATION_RECEIPT');
  for (const [change,reason] of [[r=>r.binding.methodSHA256=h(73),'METHOD_DIGEST_MISMATCH'],
    [r=>r.reference.source.version='v2','INCIDENT_REFERENCE_MISMATCH'],
    [r=>r.result.outputs.performance.calibrationSHA256=h(78),'MODEL_TARGET_OR_SOURCE_MISMATCH'],
    [r=>r.result.outputs.performance.conditions.temperatureK=r.binding.temperatureK=305,'TEMPERATURE_OR_THICKNESS_MISMATCH']]){
    const other=structuredClone(b);
    change(other);
    const variants=[a,other];
    const reader=await createAbsorberComparison({records:variants,retention:await retain(variants)});
    const report=reader.compare({...args,incumbent:selection('fixed-model',other.binding)});
    assert.equal(report.rows[0].points[0].reason,reason);
  }
});

test('mixed selections preserve order, repetitions and exact fixed-model exclusion',async()=>{
  const b = finite();
  b.recordId='other';
  b.binding.candidateId='fixture-B';
  b.binding.inputSHA256=h(67);
  b.binding.phaseId='phase-B';
  const api = await study(b,fixed(),finite());
  const args={selections:[null,selection('finite-band',b.binding),selection('finite-band',{candidateId:'missing'}),
    ...['fixed-model','finite-band'].map(route=>({...selection(route),thicknessesM:[2e-6,1e-6,1e-6,0]}))]};
  const report=api.inspect(args);
  assert.deepEqual(JSON.parse(api.dispatch(wire(args))).value,report);
  assert.deepEqual(report.rows.map(row=>row.status),['excluded','complete','excluded','partial','partial']);
  assert.equal(report.rows[3].points[0].exclusions[0].reason,'FIXED_CONDITION_ONLY');
  assert.equal(report.rows[3].points[1].evidence.fraction,.2);
  assert.equal(report.rows[4].points[2].evidence.fraction,.13);
  assert.equal(report.rows[4].points[2].evidence.fixture,true);
  assert.equal(report.rows[3].points[3].reason,'THICKNESS');
  assert.equal(report.scientificAdmission,false);
  assert.equal(report.ranked,false);
  assert(Object.isFrozen(report.rows[3].points[2].evidence));
});

test('separate retained thicknesses only, duplicate candidates block just that thickness',async()=>{
  const other=finite();
  other.thicknessM=other.result.scenario.thicknessM=2e-6;
  other.recordId='second';
  const api=await study(finite(),other,{...finite(),recordId:'dup'});
  const [row]=api.inspect({selections:[{...selection(),thicknessesM:[2e-6,1e-6,1.5e-6]}]}).rows;
  assert.equal(row.points[0].status,'reported');
  assert.deepEqual(row.points[1].conflicts,['f','dup']);
  assert.equal(row.points[2].reason,'NO_COMPATIBLE_POINT');
});

test('all selected binding fields independently constrain admission',async()=>{
  const api=await study(finite(),fixed());
  for (const [key,value] of Object.entries({phaseId:'alt',inputSHA256:h(50),temperatureK:310,
    orientation:'other',spectrumSHA256:h(51),methodSHA256:h(52)})) {
    for (const route of ['finite-band','fixed-model']) {
      const row=api.inspect({selections:[selection(route,{[key]:value})]}).rows[0];
      assert.equal(row.status,'excluded');
      assert(row.points[0].exclusions.some(r=>r.reason==='MISMATCH_'+key));
    }
  }
});

for (const [name,make,edits] of [
  ['finite',finite,[r=>r.reference.unit='W/(m2*eV)',r=>r.result.referenceBand.max=790,
    r=>r.result.referenceSource=source(47),r=>r.absorption.unit='1/cm',r=>r.result.coverage.absorptionSolar='unchecked',
    r=>r.result.status='calculated-reference-screening',r=>r.result.scenario.temperatureK=304,
    r=>r.result.scenario.directAllowedGapEV=.3,r=>r.result.refinementEstimates.thermalPhotons=-1,
    r=>r.result.interpolation.absorption.kind='none',r=>r.result.thermalTruncation.infiniteBandEquivalent=true,
    r=>r.result.efficiencyFraction=1.2,r=>r.absorption.max=3,r=>r.result.solarBandEV.min=4]],
  ['model',fixed,[r=>r.result.outputs.performance.inputSubjectKind='composition',
    r=>r.result.outputs.performance.conditions.thicknessM=2e-6,r=>r.result.outputs.performance.status='abstain',
    r=>r.result.outputs.performance.interval=null,r=>r.result.outputs.performance.interval.upper=.12,
    r=>r.result.outputs.performance.scope='synthetic',r=>r.result.outputs.performance.rights.references='unknown',
    r=>r.result.outputs.performance.validationReceiptSHA256=null,r=>r.result.outputs.performance.calibrationSHA256=null,
    r=>r.split.partitions.training.sha256=r.split.partitions.evaluation.sha256,r=>r.split.grouping.pop(),
    r=>r.result.outputs.performance.context.spectrumSHA256=h(86),r=>r.result.outputs.performance.conditions.pressure=1]]
]) {
  test(name+' rejects incompatible metadata even with new custody hashes', async()=>{
    for (const edit of edits) {
      const record=make();
      edit(record);
      const api=await study(record);
      const row=api.inspect({selections:[selection(record.route)]}).rows[0];
      assert.equal(row.status,'excluded',String(edit));
      assert(!('evidence' in row.points[0]));
    }
  });
}

test('host-only pinning resists edits and wire authority injection',async()=>{
  const records=[finite()];
  const retention=await retain(records);
  records[0].result.efficiencyFraction=.9;
  const api=await createAbsorberStudy({records,retention});
  const args={selections:[selection()]};
  assert.equal(api.inspect(args).rows[0].points[0].exclusions[0].reason,'CUSTODY_MISMATCH');
  assert.equal(JSON.parse(api.dispatch(wire({...args,retention}))).ok,false);
  assert.equal(JSON.parse(api.dispatch(wire(args),{aborted:true})).error.code,'CANCELLED');
  await assert.rejects(createAbsorberStudy({records,retention:[...retention,...retention]}));
  await assert.rejects(study(finite(),finite()));
  const unpinned=await createAbsorberStudy({records,retention:[]});
  assert.equal(unpinned.inspect(args).rows[0].points[0].exclusions[0].reason,'NO_CUSTODY');
});

test('bounded requests snapshot inputs before asynchronous fingerprints',async()=>{
  const records=[fixed()];
  const pending=createAbsorberStudy({records,retention:await retain(records)});
  records[0].result.outputs.performance.value=.19;
  const api=await pending;
  const args={selections:[selection('fixed-model')]};
  assert.equal(api.inspect(args).rows[0].points[0].evidence.fraction,.2);
  assert.throws(()=>api.inspect({selections:Array(129).fill(null)}));
  assert.throws(()=>api.inspect({selections:[{...selection(),thicknessesM:[NaN]}]}));
  assert.equal(JSON.parse(api.dispatch(wire(args).replace('"requestId"', '"requestId":"b","requestId"'))).ok,false);
});

test('per-watt output needs one exact retained finite-band record and its integrated power',async()=>{
  const a=fixed(),b=fixed();
  b.recordId='inc'; b.binding.candidateId=b.result.candidateId='fixture-B'; b.binding.phaseId='phase-B';
  b.binding.inputSHA256=b.result.inputSHA256=b.result.outputs.performance.inputSHA256=h(77);
  const fa=finite(),fb=finite(); fa.recordId='finite-A'; fb.recordId='finite-B';
  fb.binding={...binding,candidateId:'fixture-B',phaseId:'phase-B',inputSHA256:h(77)};
  const records=[a,b,fa,fb];
  const areaCost=(n)=>({status:'known',kind:'m2-accepted',value:'130',unit:'CAD/m2',batchCost:null,
    consumedMaterialValue:null,purchaseCashOutlay:null,acceptedMassKg:{status:'known',value:'5'},currency:'CAD',
    priceDate:'2026-12-28',scope:'process-scenario-cost-basis',targetId:'target:'+n,productForm:'film',
    basisEvidence:{kind:'m2-accepted',density:{value:'1000',unit:'kg/m3',basis:'inspection:lot:'+n,context:{},
      evidence:{status:'supported-model',references:['inspection:lot:'+n],limitations:['Synthetic conformance only'],provenance:{}}},
      thickness:{value:'0.001',unit:'m',basis:'inspection:lot:'+n,context:{},
        evidence:{status:'supported-model',references:['inspection:lot:'+n],limitations:['Synthetic conformance only'],provenance:{}}}},
    scenarioId:'scenario:'+n,scenarioHash:h(40),costEvaluationId:'evaluation:'+n,outputHash:h(41),reasons:[],
    limitations:['Synthetic software fixture only']});
  const row=(record,n)=>({id:record.binding.candidateId,subjectBinding:{kind:'structure',id:record.binding.candidateId,
    compositionId:'composition:'+n,phaseId:record.binding.phaseId,structureId:record.binding.candidateId,
    inputSHA256:record.binding.inputSHA256},assessment:record.result,qualification:{status:'not-established',gaps:[]},
    activeLayerCostPerAcceptedM2:areaCost(n),activeLayerCostReason:null,inspectedFilmLot:{lotId:'lot:'+n,targetId:'target:'+n,
      compositionId:'composition:'+n,phaseId:record.binding.phaseId,structureId:record.binding.candidateId,
      routeOperationIds:['op:growth:'+n,'op:inspect:'+n],evaluationId:'evaluation:'+n,priceDate:'2026-12-28',
      inspectionRef:'inspection:lot:'+n,inspectedAreaM2:'6',acceptedAreaM2:'5',rejectedAreaM2:'1',openReworkAreaM2:'0'},
    activeLayerCostPerSLMEScreeningWatt:{status:'unavailable',value:null,unit:null,
      costBoundary:'process-scenario-cost-basis',efficiencyAssumption:'not-applied',reason:boundary.modeledWatt.reason}});
  const comparison={schemaVersion:1,comparisonId:'conditional-power-fixture',status:'matched-screening-comparison',
    screeningConditions:'matched',conditions:{temperatureK:303,thicknessM,spectrumSHA256:h(2),orientation},
    interpretation:boundary,limitations:['Synthetic only'],reasons:[],rows:[row(a,'A'),row(b,'B')],
    pairwise:[{leftId:a.binding.candidateId,rightId:b.binding.candidateId,unit:'1',nominalScreeningDifference:0}]};
  const seal=async value=>({...value,sha256:await sha256Text(canonical(value))});
  const receipt=await seal({comparison,recordIds:['m','inc']});
  const inventory={records,retention:await retain(records)};
  const api=await createAbsorberComparison(inventory,[receipt]);
  const agent=await createAbsorberComparisonAgent(inventory,[receipt]);
  const args={incumbent:selection('fixed-model',b.binding),selections:[selection('fixed-model',a.binding)]};
  const output=api.compare(args);
  assert.equal(output.modeledWattCost.length,2,JSON.stringify(output.acceptedFilmAreaCost));
  assert.deepEqual(output.modeledWattCost.map(item=>item.value),['1','1']);
  assert.deepEqual(output.modeledWattCost.map(item=>item.role),['incumbent','challenger']);
  assert.ok(output.modeledWattCost.every(item=>item.unit==='CAD/W'&&item.power.maximumPowerWPerM2===130&&
    item.power.incidentPowerWPerM2===1000&&item.fixtureOnly===true&&item.scientificAdmission===false));
  const request=JSON.stringify({protocolVersion:1,method:'catalogue.absorber-comparison',requestId:'positive',arguments:[args]});
  assert.deepEqual(JSON.parse(agent.dispatch(request)),JSON.parse(api.dispatch(request)));
  const noRetainedPower=await createAbsorberComparison({records:[a,b],retention:await retain([a,b])},[receipt]);
  const noPower=noRetainedPower.compare(args);
  assert.equal(noPower.acceptedFilmAreaCost.length,1);
  assert.equal(noPower.modeledWattCost,null);
  assert.equal(noPower.modeledWattReason,boundary.modeledWatt.reason);

  const rehashed=async mutate=>{const changed=structuredClone(inventory);const one=changed.records.find(record=>record.recordId==='finite-A');mutate(one);
    changed.retention=await retain(changed.records);return createAbsorberComparison(changed,[receipt]);};
  const noPowerForA=reader=>{const result=reader.compare(args);assert.equal((result.modeledWattCost??[]).some(item=>item.candidateId==='fixture-A'),false);
    assert.ok(result.modeledWattWithheld.some(item=>item.candidateId==='fixture-A'));};
  const stale=await rehashed(record=>{record.binding.inputSHA256=h(88);record.result.scenario.thicknessM=record.thicknessM;});
  noPowerForA(stale);
  const wrongMethod=await rehashed(record=>{record.binding.methodSHA256=h(89);});
  noPowerForA(wrongMethod);
  const wrongPhase=await rehashed(record=>{record.binding.phaseId='phase:wrong';});
  noPowerForA(wrongPhase);
  const wrongSource=await rehashed(record=>{record.reference.source.sha256=h(90);record.binding.spectrumSHA256=h(90);
    record.result.referenceSource=record.reference.source;});
  noPowerForA(wrongSource);
  const wrongGrid=await rehashed(record=>{record.reference.axis='eV';record.reference.unit='W/(m2*eV)';
    record.result.referenceBand.axis='eV';});
  noPowerForA(wrongGrid);
  const wrongThickness=await rehashed(record=>{record.thicknessM=2e-6;record.result.scenario.thicknessM=2e-6;});
  noPowerForA(wrongThickness);
  const inconsistent=await rehashed(record=>{record.result.maximumPower.powerWPerM2=131;});
  noPowerForA(inconsistent);
  const historicalNoPower=await rehashed(record=>{delete record.result.maximumPower;});
  noPowerForA(historicalNoPower);
  const wrongArea=structuredClone(comparison);
  wrongArea.rows[0].activeLayerCostPerAcceptedM2.basisEvidence.density.value='2000';
  await assert.rejects(createAbsorberComparison(inventory,[await seal({comparison:wrongArea,recordIds:['m','inc']})]));
  const duplicate=structuredClone(inventory), copy=structuredClone(fa); copy.recordId='finite-A-copy';
  duplicate.records.push(copy); duplicate.retention=await retain(duplicate.records);
  noPowerForA(await createAbsorberComparison(duplicate,[receipt]));
});
