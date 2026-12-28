import { canonical, freeze, hash, id, object, parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { photovoltaicComparisonBoundary as boundary } from '../../applications/src/photovoltaic-comparison-boundary.mjs';
import { createAbsorberStudy } from './absorber-study.mjs';

const method='catalogue.absorber-comparison';
function check(ok,code='INVALID_COMPARISON') {
  if (!ok) throw Object.assign(Error('Comparison unavailable.'),{code});
}
function copy(input) {
  inspectJson(input,{maxBytes:8388608,maxNodes:300000,maxDepth:24,maxArrayLength:4096,maxProperties:64});
  return freeze(JSON.parse(JSON.stringify(input)));
}
const equal=(a,b)=>canonical(a)===canonical(b);
const pointKeys=['temperatureK','thicknessM','spectrumSHA256','orientation'];
const fields=['modelSHA256','outputId','methodId','methodVersion','target','unit','calibrationSHA256',
  'modelId','modelVersion','coefficientsSHA256','validationReceiptSHA256','datasetSHA256s','datasetRightsSHA256s'];

function reasonFor(a,b) {
  if (!a || !b) return 'POINT_UNAVAILABLE';
  if (a.route!=='fixed-model' || b.route!=='fixed-model') return 'MODEL_COMPARISON_REQUIRED';
  if (a.binding.candidateId===b.binding.candidateId || a.binding.inputSHA256===b.binding.inputSHA256)
    return 'SAME_CANDIDATE_OR_STRUCTURE';
  if (a.thicknessM!==b.thicknessM || a.binding.temperatureK!==b.binding.temperatureK)
    return 'TEMPERATURE_OR_THICKNESS_MISMATCH';
  if (!equal(a.reference,b.reference)) return 'INCIDENT_REFERENCE_MISMATCH';
  if (a.binding.methodSHA256!==b.binding.methodSHA256) return 'METHOD_DIGEST_MISMATCH';
  const left=a.result.outputs.performance,right=b.result.outputs.performance;
  if (!equal(left.conditions,right.conditions)) return 'TEMPERATURE_OR_THICKNESS_MISMATCH';
  if (left.rights.noticeSHA256!==right.rights.noticeSHA256) return 'MODEL_RIGHTS_NOTICE_MISMATCH';
  if (!equal(left.context,right.context)) return 'OPTICAL_CONTEXT_MISMATCH';
  if (!equal(a.split,b.split)) return 'VALIDATION_SPLIT_MISMATCH';
  if (!fields.every(k=>equal(left[k],right[k]))) return 'MODEL_TARGET_OR_SOURCE_MISMATCH';
  return null;
}

// Receipts are retained application outputs supplied by the host, never wire arguments.
export async function createAbsorberComparison(inventory,receipts=[]) {
  const data=copy(inventory), study=await createAbsorberStudy(data);
  const retained=copy(receipts);
  check(Array.isArray(retained) && retained.length<=128);
  const records=new Map(data.records.map(r=>[r.recordId,r]));
  const pairs=new Map();
  for (const receipt of retained) {
    const {comparison,recordIds,sha256}=object(receipt,['comparison','recordIds','sha256']);
    hash(sha256);
    check(await sha256Text(canonical({comparison,recordIds}))===sha256);
    check(Array.isArray(recordIds) && recordIds.length===2 && comparison.schemaVersion===1 &&
      Array.isArray(comparison.rows) && Array.isArray(comparison.reasons) && Array.isArray(comparison.pairwise) &&
      Array.isArray(comparison.limitations) && comparison.limitations.length>0 &&
      comparison.rows.length===2 && comparison.status==='matched-screening-comparison' &&
      comparison.screeningConditions==='matched' && comparison.reasons.length===0 &&
      comparison.pairwise.length===1 && equal(comparison.interpretation,boundary));
    id(comparison.comparisonId);
    recordIds.forEach(id);
    const [a,b]=recordIds.map(key=>records.get(key));
    check(!reasonFor(a,b));
    object(comparison.conditions,pointKeys);
    for (const [i,r] of [a,b].entries()) {
      const row=comparison.rows[i],w=row.activeLayerCostPerSLMEScreeningWatt;
      const proof=study.inspect({selections:[{binding:r.binding,route:r.route,thicknessesM:[r.thicknessM]}]});
      check(proof.rows[0].status==='complete' && row.id===r.binding.candidateId && equal(row.assessment,r.result));
      check(pointKeys.every(k=>comparison.conditions[k]===(k==='thicknessM'?r.thicknessM:r.binding[k])));
      let subject=null;
      if (row.subjectBinding !== undefined) {
        subject=object(row.subjectBinding,['kind','id','compositionId','phaseId','structureId','inputSHA256']);
        check(subject.kind==='structure' && subject.id===r.binding.candidateId && subject.structureId===subject.id &&
          subject.phaseId===r.binding.phaseId && subject.inputSHA256===r.binding.inputSHA256);
      } else check(row.activeLayerCostPerAcceptedM2===null && row.inspectedFilmLot===undefined,
        'LEGACY_COST_RECEIPT_UNBOUND');
      check(row.qualification.status==='not-established' && w.status==='unavailable' && w.value===null && w.unit===null &&
        w.reason===boundary.modeledWatt.reason && w.costBoundary===(row.activeLayerCostPerAcceptedM2?.scope??'unavailable') &&
        w.efficiencyAssumption==='not-applied');
      if(row.activeLayerCostPerAcceptedM2===null) {
        check((row.inspectedFilmLot===null || row.inspectedFilmLot===undefined) &&
          typeof row.activeLayerCostReason==='string' && row.activeLayerCostReason.length>0);
      } else {
        check(subject!==null && row.inspectedFilmLot!==null);
        const area=object(row.activeLayerCostPerAcceptedM2,['status','kind','value','unit','batchCost','consumedMaterialValue',
          'purchaseCashOutlay','acceptedMassKg','currency','priceDate','scope','targetId','productForm','basisEvidence',
          'scenarioId','scenarioHash','costEvaluationId','outputHash','reasons','limitations']);
        const lot=object(row.inspectedFilmLot,['lotId','targetId','compositionId','phaseId','structureId',
          'routeOperationIds','evaluationId','priceDate','inspectionRef','acceptedAreaM2']);
        check(area.status==='known' && area.kind==='m2-accepted' && typeof area.value==='string' &&
          area.unit===area.currency+'/m2' && area.productForm==='film' && area.targetId===lot.targetId &&
          area.costEvaluationId===lot.evaluationId && area.priceDate===lot.priceDate &&
          lot.compositionId===subject.compositionId && lot.phaseId===subject.phaseId && lot.structureId===subject.structureId &&
          Array.isArray(lot.routeOperationIds) && lot.routeOperationIds.length>0 && typeof lot.inspectionRef==='string' &&
          lot.inspectionRef.length>0 && typeof lot.acceptedAreaM2==='string' && lot.acceptedAreaM2!=='0' &&
          Array.isArray(area.reasons) && area.reasons.length===0 && Array.isArray(area.limitations) && area.limitations.length>0 &&
          row.activeLayerCostReason===null);
      }
    }
    const pair=comparison.pairwise[0];
    check(pair.leftId===a.binding.candidateId && pair.rightId===b.binding.candidateId &&
      pair.unit==='1' && Number.isFinite(pair.nominalScreeningDifference) && Math.abs(pair.nominalScreeningDifference)<=1);
    const key=canonical(recordIds);
    check(!pairs.has(key));
    pairs.set(key,{comparisonId:comparison.comparisonId,sha256,nominalScreeningDifference:pair.nominalScreeningDifference,unit:'1',
      costs:comparison.rows.map(row=>({candidateId:row.id,cost:row.activeLayerCostPerAcceptedM2,
        ...(row.inspectedFilmLot?{lot:row.inspectedFilmLot}:{})}))});
  }
  function compare(request,signal) {
    const {incumbent,selections}=object(copy(request),['incumbent','selections']);
    check(Array.isArray(selections) && selections.length>0 && selections.length<=127);
    check(Array.isArray(incumbent?.thicknessesM) && incumbent.thicknessesM.length===1);
    const report=study.inspect({selections:[incumbent,...selections]},signal);
    const [base,...entries]=report.rows;
    const describe=(row,p,role)=>({role,binding:row.binding??null,route:row.route??null,
      thicknessM:p?.thicknessM??null,reason:row.reason??p?.reason??null,evidence:p?.evidence??null});
    const reference=describe(base,base.points[0],'incumbent');
    const rows=entries.map((row,index)=>({index,reason:row.reason??null,points:row.points.map((p,ordinal)=>{
      const candidate=describe(row,p,'challenger');
      const ids=[candidate.evidence?.recordId,reference.evidence?.recordId];
      const gap=reasonFor(...ids.map(key=>records.get(key)));
      const receipt=gap?null:pairs.get(canonical(ids))??null;
      return {ordinal,candidate,status:receipt?'conditional-screen-only':'blocked',
        reason:gap??(receipt?null:'NO_ORDERED_APPLICATION_RECEIPT'),receipt};
    })}));
    const acceptedAreas=rows.flatMap(row=>row.points.flatMap(point=>{
      if(!point.receipt) return [];
      const proof=point.receipt, candidateId=point.candidate.binding.candidateId;
      const retained=proof.costs.find(item=>item.candidateId===candidateId);
      return retained?.cost ? [{candidateId,screeningComparisonId:proof.comparisonId,
        status:'conditional-accepted-film-area-basis',cost:retained.cost,lot:retained.lot}] : [];
    }));
    const value={incumbent:reference,rows,interpretation:boundary,acceptedFilmAreaCost:acceptedAreas.length?acceptedAreas:null,
      deviceComparison:'unavailable',moduleComparison:'not-comparable',costComparison:acceptedAreas.length?'conditional-area-bases-only':'blocked',
      areaReason:acceptedAreas.length?null:'NO_MATCHED_INSPECTED_FILM_LOT',modeledWattCost:null,
      modeledWattReason:boundary.modeledWatt.reason,executed:false,ranked:false,
      trust:'host-supplied-unverified',scientificAdmission:false};
    check(new TextEncoder().encode(JSON.stringify(value)).length<=2097152,'RESOURCE_LIMIT');
    return freeze(value);
  }
  function dispatch(text,signal) {
    let requestId='invalid-request';
    try {
      const r=object(parseJSON(text),['method','protocolVersion','requestId','arguments']);
      id(r.requestId);
      check(r.protocolVersion===1 && r.method===method && Array.isArray(r.arguments) && r.arguments.length===1);
      requestId=r.requestId;
      return JSON.stringify({protocolVersion:1,method,requestId,ok:true,value:compare(r.arguments[0],signal)});
    } catch(error) {
      return JSON.stringify({protocolVersion:1,method,requestId,ok:false,error:{
        code:signal?.aborted?'CANCELLED':error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED',
        message:'Comparison unavailable.',diagnostics:[]}});
    }
  }
  return Object.freeze({compare,dispatch});
}
