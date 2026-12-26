import { canonical, freeze, object, parseJSON } from '../../../packages/imports/src/json.ts';
import { createAbsorberStudy } from '../../../packages/sdk/src/absorber-study.mjs';
import { createThermoelectricScreen } from '../../../packages/sdk/src/thermoelectric-screen.mjs';

function check(condition) {
  if (!condition) throw Error('Invalid campaign conditions.');
}
const empty = () => ({retention:[],records:[]});
const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Only the live campaign view passes its locally issued evidence here.
export function studyCandidates(evidence) {
  const candidates = [];
  for (const row of evidence.rows) {
    if (!['photovoltaic','thermoelectric'].includes(row.domain)) continue;
    for (const decision of row.decisions) {
      const candidate = row.proposal?.batch.candidates.find(c => c.id === decision.candidateId);
      const receipt = row.domain==='photovoltaic'?decision.pv:decision.te;
      const bound = !!receipt && receipt.candidateId===candidate?.id &&
        fingerprint(receipt.geometrySHA256) && fingerprint(receipt.inputSHA256);
      const eligible = !!candidate && decision.decision?.candidateId===candidate.id &&
        decision.decision?.disposition === 'retained' &&
        fingerprint(candidate.generation.fingerprint) && candidate.generation.fingerprint === decision.decision.fingerprint &&
        candidate.phase?.id && candidate.phase.id === candidate.structure?.phaseId &&
        candidate.structure?.id && candidate.geometryStatus === 'hypothetical_unrelaxed' &&
        decision.outcome !== 'duplicate' && decision.outcome !== 'cancelled';
      candidates.push({domain:row.domain,candidateId:decision.candidateId,prior:decision.outcome,
        reason:decision.reason,available:Boolean(eligible),phaseId:candidate?.phase.id ?? null,
        structureId:candidate?.structure.id ?? null,fingerprint:candidate?.generation.fingerprint ?? null,
        geometrySHA256:bound?receipt.geometrySHA256:null,inputSHA256:bound?receipt.inputSHA256:null,
        label:candidate?.phase.formulaLabel ?? decision.reason});
    }
  }
  return freeze(candidates);
}

function numbers(text,max) {
  const parts=text.trim().split(/[\s,]+/);
  check(parts.length>0 && parts.length<=8);
  return parts.map(part=>{
    check(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(part));
    const value=Number(part);
    check(value>0 && value<=max);
    return value;
  });
}

export function studyPlan(campaign,indices,input) {
  check(fingerprint(campaign.evidenceSHA256) && indices.length>0 && indices.length<=8);
  const candidates=studyCandidates(campaign);
  const temperatures=numbers(input.temperatures,5000);
  const points=[];
  const seen=new Set();
  for (const index of indices) {
    const candidate=candidates[index];
    check(candidate?.available && Number.isSafeInteger(index) && !seen.has(index));
    seen.add(index);
    const solar=candidate.domain==='photovoltaic';
    const requests=solar ? numbers(input.thicknesses,1) : [null];
    check(solar || ['n-type','p-type'].includes(input.carrier) && ['xx','yy','zz'].includes(input.direction));
    check(!solar || ['finite-band','fixed-model'].includes(input.route));
    for (const temperatureK of temperatures) {
      for (const thicknessM of requests) {
        const condition=solar ? {route:input.route,temperatureK,thicknessM} :
          {carrierType:input.carrier,component:input.direction,temperatureK,densityCm3:numbers(input.density,1e90)[0]};
        if (!solar) check(numbers(input.density,1e90).length===1);
        const identity={campaignSHA256:campaign.evidenceSHA256,index,candidateId:candidate.candidateId,
          phaseId:candidate.phaseId,structureId:candidate.structureId,fingerprint:candidate.fingerprint,
          geometrySHA256:candidate.geometrySHA256,inputSHA256:candidate.inputSHA256,condition};
        points.push({candidate,identity});
      }
    }
  }
  check(points.length<=64);
  return freeze(points);
}

export function observationTemplate(points) {
  return JSON.stringify(points.map(p=>({identity:p.identity,source:null,observation:null})),null,2);
}

function observations(points,text) {
  if (!text.trim()) return points.map(()=>null);
  check(text.length<=131072);
  const values=parseJSON(text);
  check(Array.isArray(values) && values.length===points.length);
  return values.map((row,i)=>{
    object(row,['identity','source','observation']);
    check(canonical(row.identity)===canonical(points[i].identity));
    if (row.source===null && row.observation===null) return null;
    check([row.source,row.observation].every(x=>typeof x==='string' && x.trim() &&
      x.length<=160 && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(x)));
    return row.source+' · '+row.observation;
  });
}

function photovoltaic(reader,records,identity,signal) {
  const {route,temperatureK,thicknessM}=identity.condition;
  if (!identity.inputSHA256) return {status:'unknown',reason:'NO_NATIVE_FEATURE_INPUT'};
  const exact=records.filter(r=>r?.route===route && r?.binding?.candidateId===identity.candidateId &&
    r.binding.phaseId===identity.phaseId && r.binding.inputSHA256===identity.inputSHA256 &&
    r.binding.temperatureK===temperatureK);
  if (!exact.length) return {status:'unknown',reason:'NO_BOUND_SPECTRUM_OR_METHOD'};
  const profiles=new Map(exact.map(r=>[canonical(r.binding),r.binding]));
  if (profiles.size!==1) return {status:'excluded',reason:'AMBIGUOUS_PROTOCOL'};
  const binding=exact[0].binding;
  const point=reader.inspect({selections:[{binding,route,thicknessesM:[thicknessM]}]},signal).rows[0].points[0];
  if (!point) return {status:'excluded',reason:'INVALID_BINDING'};
  const {evidence,exclusions=[]}=point;
  return {status:point.status,reason:point.reason,excluded:exclusions.map(r=>r.recordId+' '+r.reason),
    value:evidence ? evidence.fraction+' (1) · '+evidence.scope+
      (evidence.interval?' ['+evidence.interval.lower+', '+evidence.interval.upper+']':' · experimental uncertainty unknown') : null,
    origin:evidence ? (evidence.fixture?'Fixture':'Retained')+' · '+evidence.recordId+' · '+evidence.sourceId+
      ' · '+evidence.sourceVersion+' · '+evidence.orientation+' · '+binding.orientation+
      ' · spectrum '+binding.spectrumSHA256+' · method '+binding.methodSHA256+' · evidence '+evidence.sha256 : null};
}

async function thermoelectric(reader,{records,retention},identity,signal) {
  const {temperatureK,densityCm3,carrierType,component}=identity.condition;
  if (!identity.geometrySHA256) return {status:'unknown',reason:'NO_NATIVE_STRUCTURE_DIGEST'};
  const exact=records.filter(r=>{
    const t=r?.target,b=t?.binding;
    return b?.structureId===identity.structureId && b.phaseId===identity.phaseId &&
      b.structureSHA256===identity.geometrySHA256 && b.component===component &&
      t.temperatureK===temperatureK && t.densityCm3===densityCm3 && t.carrierType===carrierType;
  });
  if (!exact.length) return {status:'unknown',reason:'NO_BOUND_STATE_POINT'};
  const selections=exact.map(r=>({recordId:r.recordId,target:r.target}));
  if (selections.length>1) return {status:'excluded',reason:'AMBIGUOUS_TRANSPORT_RECORD'};
  const row=(await reader.inspect({selections},signal)).rows[0];
  const value = q => q?.status==='known'?String(q.value):'unknown';
  const target=row.target;
  const fixture=retention.find(pin=>pin.recordId===row.recordId)?.approvals.some(a=>a.scope==='synthetic-fixture');
  return {status:row.status,reason:row.reason,
    value:row.result?'PF '+value(row.result.powerFactor)+' W/(m K²) · ZT '+value(row.result.zt)+' · uncertainty unpropagated':null,
    origin:target ? (fixture?'Fixture':'Conditional metadata')+' · '+row.recordId+' · '+target.binding.sourceRecord+
      ' · '+target.binding.calculationMethodId+' · '+target.binding.spinRepresentation+' · '+target.binding.tensorFrame+
      ' · τ '+target.tauSeconds+' s · '+row.recordSHA256:null};
}

// Immutable native inventories only. Text entered in the panel cannot populate either authority.
export function createConditionReader({absorber=empty(),transport=empty()}={}) {
  const pv=structuredClone(absorber),te=structuredClone(transport);
  const solar=createAbsorberStudy(pv);
  const thermal=createThermoelectricScreen(te);
  return async (points,text,signal)=>{
    const supplied=observations(points,text);
    const rows=[];
    for (const [i,point] of points.entries()) {
      signal.throwIfAborted();
      const evidence=point.candidate.domain==='photovoltaic' ?
        photovoltaic(await solar,pv.records,point.identity,signal) :
        await thermoelectric(thermal,te,point.identity,signal);
      signal.throwIfAborted();
      rows.push({...point,evidence,caller:supplied[i]});
    }
    return freeze(rows);
  };
}
