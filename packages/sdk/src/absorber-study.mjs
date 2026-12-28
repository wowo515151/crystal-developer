import { canonical, freeze, hash, id, object, parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const method = 'catalogue.absorber-study';
const limits = { maxBytes: 8388608, maxDepth: 20, maxNodes: 300000, maxArrayLength: 4096, maxProperties: 64 };
const positive = x => Number.isFinite(x) && x > 0;
const fraction = x => Number.isFinite(x) && x >= 0 && x <= 1;
const same = (a,b) => canonical(a) === canonical(b);
const digest = data => sha256Text(canonical(data));
function requireEvidence(ok, code = 'INVALID_EVIDENCE') {
  if (!ok) throw Object.assign(Error('Absorber study unavailable.'), {code});
}
function snapshot(input) {
  inspectJson(input,limits);
  return freeze(JSON.parse(JSON.stringify(input)));
}

function validateSelection(binding) {
  object(binding,['candidateId','phaseId','inputSHA256','temperatureK','orientation','spectrumSHA256','methodSHA256']);
  id(binding.candidateId);
  id(binding.phaseId);
  for (const h of [binding.inputSHA256,binding.spectrumSHA256,binding.methodSHA256]) hash(h);
  id(binding.orientation);
  requireEvidence(positive(binding.temperatureK) && binding.temperatureK <= 5000, 'TEMPERATURE');
}

// These are evidence descriptors. No source is fetched or sampled here.
function spectralBand(band, quantity) {
  object(band,['source','axis','unit','min','max','orientation','quantity','wavelength']);
  object(band.source,['id','version','sha256','origin']);
  id(band.source.id);
  id(band.source.version);
  hash(band.source.sha256);
  id(band.orientation);
  requireEvidence(['declared-source','synthetic-fixture'].includes(band.source.origin) &&
    band.quantity === quantity && ['eV','nm'].includes(band.axis) && band.wavelength === 'vacuum' &&
    band.unit === (quantity === 'irradiance' ? 'W/(m2*'+band.axis+')' : '1/m') &&
    positive(band.min) && positive(band.max) && band.min < band.max,'SPECTRAL_PROFILE');
}

function finiteBandPower(result) {
  const maximum=result?.maximumPower;
  if (!maximum || typeof maximum!=='object' || Array.isArray(maximum) ||
      Object.keys(maximum).length!==3 || !['voltageV','currentAPerM2','powerWPerM2'].every(key=>Object.hasOwn(maximum,key)) ||
      !positive(result.incidentPowerWPerM2) || !positive(maximum.voltageV) ||
      !positive(maximum.currentAPerM2) || !positive(maximum.powerWPerM2) ||
      !fraction(result.efficiencyFraction)) return null;
  const ratio=maximum.powerWPerM2/result.incidentPowerWPerM2, product=maximum.voltageV*maximum.currentAPerM2;
  if (!Number.isFinite(ratio) || !Number.isFinite(product) ||
      Math.abs(ratio-result.efficiencyFraction)>Math.max(1e-12,Math.abs(ratio)*1e-10) ||
      Math.abs(product-maximum.powerWPerM2)>Math.max(1e-12,Math.abs(maximum.powerWPerM2)*1e-10)) return null;
  return {status:'pinned-finite-band-power',unit:'W/m2',incidentPowerWPerM2:result.incidentPowerWPerM2,
    maximumPowerWPerM2:maximum.powerWPerM2,efficiencyFraction:result.efficiencyFraction};
}

function finitePoint(record) {
  const { binding, reference, absorption, result, thicknessM } = record;
  spectralBand(absorption,'absorption');
  const scenario = result.scenario;
  requireEvidence(result.status === 'calculated-finite-band' &&
    result.method === 'finite-band-yu-zunger-slme-v1' && result.scope === 'finite-band-screening-only' &&
    scenario.schemaVersion === 1 && scenario.opticalModel === 'ideal-double-pass-screening' &&
    scenario.subGapPolicy === 'cutoff-below-direct-allowed','FINITE_PROFILE');
  id(scenario.id);
  id(scenario.version);
  const thermal = scenario.thermalBandEV;
  const solar = result.solarBandEV;
  requireEvidence(positive(solar.min) && positive(solar.max) && solar.min < solar.max,'SOLAR_BAND');
  // Review the reported native support only. Never change interpolation axes.
  for (const band of [solar,thermal]) {
    if (band.max <= scenario.directAllowedGapEV) continue;
    requireEvidence(absorption.axis === 'eV' &&
      absorption.min <= Math.max(band.min,scenario.directAllowedGapEV) &&
      absorption.max >= band.max,'ABSORPTION_SUPPORT');
  }
  requireEvidence(scenario.temperatureK === binding.temperatureK && scenario.thicknessM === thicknessM &&
    binding.temperatureK >= 100 && binding.temperatureK <= 1000 && thicknessM >= 1e-12 && thicknessM <= .1 &&
    scenario.absorptionOrientation === binding.orientation && absorption.orientation === binding.orientation &&
    scenario.referenceOrientation === reference.orientation && scenario.fundamentalGapEV >= .01 &&
    Number.isFinite(scenario.fundamentalGapEV) && Number.isFinite(scenario.directAllowedGapEV) &&
    scenario.directAllowedGapEV >= scenario.fundamentalGapEV && scenario.directAllowedGapEV <= 20 &&
    positive(thermal.min) && positive(thermal.max) && thermal.min < thermal.max,'SCENARIO');
  requireEvidence(same(result.absorptionSource,absorption.source) && same(result.referenceSource,reference.source) &&
    same(result.referenceBand,{axis:reference.axis,min:reference.min,max:reference.max}),'SOURCE_OR_BAND');
  for (const [k,band] of [['absorption',absorption],['reference',reference]]) {
    const interpolation = result.interpolation[k];
    requireEvidence(interpolation.axis === band.axis && interpolation.kind === 'linear' &&
      positive(interpolation.maxGap),'INTERPOLATION');
  }
  requireEvidence(same(result.coverage,{incidentReference:'full',absorptionSolar:'full',absorptionThermal:'full'}) &&
    same(result.thermalTruncation,{integratedBandEV:thermal,outsideBand:'not-integrated',
      infiniteBandEquivalent:false,omittedTailBound:null}),'COVERAGE');
  const refinement = result.refinementEstimates;
  requireEvidence(fraction(result.efficiencyFraction) && positive(result.incidentPowerWPerM2) &&
    result.experimentalUncertainty === null && [refinement.solarPhotons,refinement.thermalPhotons]
      .every(x => Number.isFinite(x) && x >= 0),'VALUE_OR_REFINEMENT');
  return {scope:result.scope,fraction:result.efficiencyFraction,thermalBandEV:thermal,solarBandEV:solar,
    referenceBand:result.referenceBand,absorptionSHA256:absorption.source.sha256,
    finiteBandPower:finiteBandPower(result),uncertainty:'numerical-refinement-only-experimental-unknown',refinement};
}

function validateSplit(split) {
  object(split,['sha256','grouping','partitions']);
  hash(split.sha256);
  requireEvidence(same(split.grouping,['chemistry','prototype','near-duplicate']),'SPLIT_GROUPS');
  const names = ['training','selection','calibration','evaluation'];
  object(split.partitions,names);
  const seen = new Set();
  for (const name of names) {
    const part = split.partitions[name];
    object(part,['count','sha256']);
    hash(part.sha256);
    requireEvidence(Number.isSafeInteger(part.count) && part.count > 0 && part.count <= 10000000 &&
      !seen.has(part.sha256),'SPLIT_PARTITIONS');
    seen.add(part.sha256);
  }
}

function modelPoint({binding,thicknessM,result,split}) {
  validateSplit(split);
  requireEvidence(result.schemaVersion === 1 && result.candidateId === binding.candidateId &&
    result.inputSHA256 === binding.inputSHA256 && ['partial','supported'].includes(result.status),'ASSESSMENT');
  const head = result.outputs.performance;
  object(head.conditions,['temperatureK','thicknessM']);
  requireEvidence(head.status === 'supported' && head.reason === null && head.unit === '1' && head.scope === 'independently-observed','MODEL_SUPPORT');
  requireEvidence(head.inputSubjectKind === 'structure' && head.inputSHA256 === binding.inputSHA256 &&
    head.geometry === 'hypothetical_unrelaxed','PHASE_UNRESOLVED');
  requireEvidence(head.context.spectrumSHA256 === binding.spectrumSHA256 &&
    binding.orientation === 'isotropic-polycrystal' && head.context.averaging === binding.orientation &&
    head.context.direction === binding.orientation && head.conditions.temperatureK === binding.temperatureK &&
    head.conditions.thicknessM === thicknessM,'FIXED_CONTEXT');
  for (const field of ['modelId','modelVersion','methodId','methodVersion','outputId']) id(head[field]);
  requireEvidence(typeof head.target === 'string' && head.target.trim().length > 0,'TARGET');
  for (const field of ['modelSHA256','coefficientsSHA256','featuresSHA256','vectorSHA256','contextSHA256',
    'predictionSHA256','validationReceiptSHA256','calibrationSHA256']) hash(head[field]);
  for (const list of [head.datasetSHA256s,head.datasetRightsSHA256s]) {
    requireEvidence(Array.isArray(list) && list.length > 0,'DATASET');
    list.forEach(hash);
  }
  requireEvidence(head.datasetSHA256s.length === head.datasetRightsSHA256s.length &&
    ['data','coefficients','descriptors','references'].every(key => head.rights[key] === 'permitted'),'RIGHTS');
  hash(head.rights.noticeSHA256);
  requireEvidence(fraction(head.value) && fraction(head.interval?.lower) && fraction(head.interval?.upper) &&
    head.interval.lower <= head.value && head.interval.upper >= head.value,'UNCERTAINTY');
  return {scope:'fixed-condition-model-only',fraction:head.value,interval:head.interval,
    uncertainty:'reported-empirical-interval',splitSHA256:split.sha256,modelSHA256:head.modelSHA256,
    predictionSHA256:head.predictionSHA256,geometry:head.geometry};
}

// Custody is injected once by the host, outside the serialized request.
async function prepare(record,pins) {
  const outcome = { recordId:record?.recordId ?? null };
  try {
    id(record.recordId);
    const pin = pins.get(record.recordId);
    requireEvidence(pin,'NO_CUSTODY');
    requireEvidence(await digest(record) === pin.sha256,'CUSTODY_MISMATCH');
    const finite = record.route === 'finite-band';
    requireEvidence(finite || record.route === 'fixed-model','ROUTE');
    object(record,['recordId','route','binding','reference','thicknessM','result',finite?'absorption':'split']);
    validateSelection(record.binding);
    requireEvidence(positive(record.thicknessM) && record.thicknessM <= 1,'THICKNESS');
    spectralBand(record.reference,'irradiance');
    requireEvidence(record.reference.source.sha256 === record.binding.spectrumSHA256,'SPECTRUM_IDENTITY');
    const point = finite ? finitePoint(record) : modelPoint(record);
    requireEvidence(pin.review === (finite?'conditional-screen':'held-out-model'),'REVIEW_SCOPE');
    return { ...outcome,point:{...point,recordId:record.recordId,sha256:pin.sha256,
      sourceId:record.reference.source.id,sourceVersion:record.reference.source.version,
      axis:record.reference.axis,unit:record.reference.unit,orientation:record.reference.orientation,
      rightsReceiptSHA256:pin.rightsReceiptSHA256,reviewSHA256:pin.reviewSHA256,
      fixture:record.reference.source.origin === 'synthetic-fixture' ||
        (finite && record.absorption.source.origin === 'synthetic-fixture')} };
  } catch (error) {
    return {...outcome,reason:error.code || 'INVALID_EVIDENCE'};
  }
}

function inspectSelection(item,index,records) {
  try {
    object(item,['binding','route','thicknessesM']);
    validateSelection(item.binding);
    requireEvidence(['fixed-model','finite-band'].includes(item.route),'ROUTE');
    requireEvidence(Array.isArray(item.thicknessesM) && item.thicknessesM.length > 0 &&
      item.thicknessesM.length <= 64,'THICKNESS_LIST');
    const selected = records.filter(({record}) => record?.binding?.candidateId === item.binding.candidateId);
    const points = item.thicknessesM.map(thicknessM => {
      if (!positive(thicknessM) || thicknessM > 1) return {status:'excluded',reason:'THICKNESS'};
      const exclusions = [], matches = [];
      for (const {record,review} of selected) {
        let reason = review.reason;
        if (!reason && record.route !== item.route) reason = 'ROUTE_MISMATCH';
        if (!reason) {
          const key = Object.keys(item.binding).find(k => item.binding[k] !== record.binding[k]);
          if (key) reason = 'MISMATCH_'+key;
          else if (record.thicknessM !== thicknessM)
            reason = item.route === 'fixed-model' ? 'FIXED_CONDITION_ONLY' : 'UNRETAINED_THICKNESS';
        }
        if (reason) exclusions.push({recordId:review.recordId,reason});
        else matches.push(review.point);
      }
      if (matches.length === 1) return {status:'reported',thicknessM,evidence:matches[0],exclusions};
      return {status:'excluded',thicknessM,reason:matches.length?'AMBIGUOUS_POINT':
        exclusions.length?'NO_COMPATIBLE_POINT':'NO_RECORD',conflicts:matches.map(m=>m.recordId),exclusions};
    });
    const supported = points.filter(point => point.status === 'reported').length;
    return {index,binding:item.binding,route:item.route,points,supported,
      status:supported === 0?'excluded':supported === points.length?'complete':'partial'};
  } catch {
    return {index,status:'excluded',reason:'INVALID_SELECTION',points:[],supported:0};
  }
}

export async function createAbsorberStudy(input) {
  const {retention,records} = object(snapshot(input),['retention','records']);
  requireEvidence(Array.isArray(records) && Array.isArray(retention) && retention.length <= 256 && records.length <= 256);
  const pins = new Map();
  for (const pin of retention) {
    object(pin,['recordId','sha256','review','reviewSHA256','rightsReceiptSHA256']);
    id(pin.recordId);
    [pin.sha256,pin.reviewSHA256,pin.rightsReceiptSHA256].forEach(hash);
    requireEvidence(!pins.has(pin.recordId),'DUPLICATE_PIN');
    pins.set(pin.recordId,pin);
  }
  const seen = new Set();
  const catalogue = [];
  for (const record of records) {
    id(record?.recordId);
    requireEvidence(!seen.has(record.recordId),'DUPLICATE_RECORD');
    seen.add(record.recordId);
    catalogue.push({record,review:await prepare(record,pins)});
  }
  function inspect(request,signal) {
    requireEvidence(!signal?.aborted,'CANCELLED');
    const { selections } = object(snapshot(request),['selections']);
    requireEvidence(Array.isArray(selections) && selections.length > 0 && selections.length <= 128);
    const count = selections.reduce((n,item)=>n+(Array.isArray(item?.thicknessesM)?item.thicknessesM.length:1),0);
    requireEvidence(count <= 512 && count*Math.max(records.length,1) <= 8192,'RESOURCE_LIMIT');
    const rows = selections.map((item,index) => inspectSelection(item,index,catalogue));
    requireEvidence(!signal?.aborted,'CANCELLED');
    const report = {schema:'absorber-evidence-study@1',rows,executed:false,ranked:false,
      scientificAdmission:false,achievedDeviceEfficiency:false,rightsGranted:false,interpolated:false};
    requireEvidence(new TextEncoder().encode(JSON.stringify(report)).length <= 2097152,'RESOURCE_LIMIT');
    return freeze(report);
  }
  function dispatch(text,signal) {
    let requestId='invalid-request';
    try {
      const request=object(parseJSON(text),['method','protocolVersion','requestId','arguments']);
      id(request.requestId);
      requireEvidence(request.protocolVersion===1 && request.method===method &&
        Array.isArray(request.arguments) && request.arguments.length===1);
      requestId=request.requestId;
      const value=inspect(request.arguments[0],signal);
      return JSON.stringify({protocolVersion:1,method,requestId,ok:true,value});
    } catch(error) {
      return JSON.stringify({protocolVersion:1,method,requestId,ok:false,error:{
        code:signal?.aborted?'CANCELLED':error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED',
        message:'Absorber study unavailable.',diagnostics:[]}});
    }
  }
  return Object.freeze({inspect,dispatch});
}
