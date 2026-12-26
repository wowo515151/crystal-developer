import { canonical, freeze, hash, id, object, parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { convertQuantity } from '../../core/src/properties.ts';
import { NativeThermoelectricAuthority } from '../../thermoelectric/src/curves.ts';
import { calculateMatchedThermoelectric } from '../../thermoelectric/src/derive.ts';
import { inspectPeriodicTransportReview } from './periodic-transport-review.mjs';

const method = 'catalogue.thermoelectric-screen';
const limit = { maxBytes: 8388608, maxDepth: 20, maxNodes: 500000, maxArrayLength: 10000, maxProperties: 48 };
const digest = value => sha256Text(canonical(value));
function guard(valid, code = 'VALIDATION_FAILED') {
  if (!valid) throw Object.assign(Error('Transport candidate unavailable.'), { code });
}
const active = signal => guard(!signal?.aborted, 'CANCELLED');
function snapshot(value) {
  inspectJson(value, limit);
  return freeze(JSON.parse(JSON.stringify(value)));
}

function condition(item) {
  object(item, ['binding','cellCharge','temperatureK','carrierType','densityCm3','volumeAngstrom3',
    'tauSeconds','spinTreatment','directionModel']);
  guard(item.cellCharge === 0, 'CELL_CHARGE_NOT_BOUND');
  guard(['n-type','p-type'].includes(item.carrierType) && Number.isFinite(item.densityCm3) &&
    item.densityCm3 > 0 && item.densityCm3 <= 1e90, 'CARRIER_DENSITY_REQUIRED');
  guard(Number.isFinite(item.temperatureK) && item.temperatureK > 0 && item.temperatureK <= 10000 &&
    Number.isFinite(item.volumeAngstrom3) && item.volumeAngstrom3 > 0, 'INVALID_STATE_POINT');
  guard(Number.isFinite(item.tauSeconds) && item.tauSeconds >= 1e-30 && item.tauSeconds <= 1, 'TAU_REQUIRED');
  guard(item.spinTreatment === 'reported-charge-total', 'SPIN_SUM_REQUIRED');
  guard(item.directionModel === 'decoupled-longitudinal' && ['xx','yy','zz'].includes(item.binding.component),
    'LONGITUDINAL_COMPONENT_REQUIRED');
}

function checkCurve(curve, target, grid) {
  const { binding } = target, { context, identity, method, relaxation, quantity } = curve;
  guard(identity.source.id === binding.sourceRecord && identity.source.sha256 === binding.electronicSourceSHA256 &&
    identity.specimenId === binding.referenceId && method.id === binding.calculationMethodId,
    'SPECIMEN_OR_METHOD_MISMATCH');
  guard(context.direction === binding.component && context.tensorConvention === binding.tensorFrame + ':' + binding.basisSHA256,
    'DIRECTION_OR_FRAME_MISMATCH');
  const density = convertQuantity({ value:target.densityCm3, unit:'1/cm3' }, '1/m3').value;
  guard(context.carrierType === target.carrierType[0] && context.carrierConcentration?.value === density &&
    context.form === 'bulk' && context.measurementBasis === 'declared-longitudinal-scalar',
    'CARRIER_OR_BASIS_MISMATCH');
  guard(['seebeck','conductivity','kappa-total','kappa-lattice','kappa-electronic'].includes(quantity),
    'DIRECT_CONDUCTIVITY_REQUIRED');
  if (quantity === 'kappa-lattice') {
    guard(relaxation.kind === 'not-applicable' && relaxation.modelId === null, 'UNSUPPORTED_LATTICE_TREATMENT');
  } else {
    guard(relaxation.kind === 'assumed-tau' && relaxation.tauSeconds === target.tauSeconds &&
      relaxation.modelId === binding.relaxationModelId, 'RELAXATION_MODEL_MISMATCH');
  }
  if (quantity === 'seebeck') {
    const declared = grid.units.seebeck === 'µV/K' ? 'uV/K' : 'V/K';
    guard(curve.normalization.inputUnit === declared, 'SEEBECK_UNIT_MISMATCH');
  }
  if (quantity === 'conductivity') guard(curve.normalization.inputUnit === 'S/m', 'ABSOLUTE_CONDUCTIVITY_REQUIRED');
}

const reasons = new Set(['CELL_CHARGE_NOT_BOUND','CARRIER_DENSITY_REQUIRED','INVALID_STATE_POINT','TAU_REQUIRED',
  'SPIN_SUM_REQUIRED','LONGITUDINAL_COMPONENT_REQUIRED','SPECIMEN_OR_METHOD_MISMATCH','DIRECTION_OR_FRAME_MISMATCH',
  'CARRIER_OR_BASIS_MISMATCH','DIRECT_CONDUCTIVITY_REQUIRED','UNSUPPORTED_LATTICE_TREATMENT',
  'RELAXATION_MODEL_MISMATCH','SEEBECK_UNIT_MISMATCH','ABSOLUTE_CONDUCTIVITY_REQUIRED',
  'MISSING_RETAINED_RECORD','PIN_MISMATCH','AMBIGUOUS_RECORD','HOLDOUT_EXCLUDED','SELECTION_MISMATCH',
  'MESH_REVIEW_WITHHELD','CONDITION_MISMATCH','CURVE_PINS_REQUIRED','REFERENCE_NOT_ADMITTED',
  'SOURCE_OR_METHOD_RELEASE_MISMATCH',
  'UNSUPPORTED_CAPABILITY','VALIDATION_FAILED','RESOURCE_LIMIT','RECORD_UNAVAILABLE']);

async function inspectRecord(record, approval, target, held, signal) {
  object(record, ['recordId','target','series','curveTexts']);
  guard(await digest(record) === approval.recordSHA256, 'PIN_MISMATCH');
  condition(target);
  guard(canonical(target) === canonical(record.target), 'SELECTION_MISMATCH');
  const { binding } = target;
  guard(binding.sourceRecord === approval.sourceRecord && binding.electronicSourceSHA256 === approval.sourceSHA256 &&
    canonical(record.series.selected) === canonical(binding), 'PIN_MISMATCH');
  guard(Array.isArray(record.series.reports) && record.series.reports.every(row =>
    !held.has(row.fileSHA256)), 'HOLDOUT_EXCLUDED');
  const review = await inspectPeriodicTransportReview(record.series, signal);
  active(signal);
  guard(review.status === 'metadata-comparable', 'MESH_REVIEW_WITHHELD');
  const window = review.comparableConditions;
  guard(window.carrierCondition.kind === 'carrier-density' && window.carrierCondition.unit === 'cm^-3' &&
    window.carrierCondition.value === target.densityCm3 && window.carrierType === target.carrierType &&
    window.temperatureK === target.temperatureK && window.volume.value === target.volumeAngstrom3 &&
    window.tensorFrame === binding.tensorFrame, 'CONDITION_MISMATCH');

  const gridEvidence = { status:review.status, reports:review.rows.map(row => ({
    reportId:row.reportId, fileSHA256:row.fileSHA256, shape:row.shape })),
    convergenceEvaluated:false, units:window.units, spinCount:window.spinCount };
  const unknown = reason => ({status:'unknown',value:null,reason});
  guard(Array.isArray(record.curveTexts) && record.curveTexts.length <= 5 && record.curveTexts.every(t=>typeof t==='string'));
  if (!record.curveTexts.length && !approval.approvals.length) {
    return { status:'metadata-only', target, gridEvidence, reason:'INDEPENDENT_SCALAR_EVIDENCE_REQUIRED',
      powerFactor:unknown('INDEPENDENT_SCALAR_EVIDENCE_REQUIRED'),zt:unknown('NO_MATCHED_THERMAL_EVIDENCE') };
  }
  guard(record.curveTexts.length >= 2 && record.curveTexts.length === approval.approvals.length, 'CURVE_PINS_REQUIRED');
  const authority = new NativeThermoelectricAuthority(approval.approvals, sha256Text);
  const tokens = [], seen = new Set(), observations = [];
  let release;
  for (const text of record.curveTexts) {
    active(signal);
    const token = await authority.admit(text);
    const curve = authority.curve(token);
    guard(!held.has(curve.identity.paperId),'HOLDOUT_EXCLUDED');
    guard(curve.identity.paperId === approval.paperId,'SPECIMEN_OR_METHOD_MISMATCH');
    guard(!seen.has(curve.normalization.curveSHA256), 'CURVE_PINS_REQUIRED');
    seen.add(curve.normalization.curveSHA256);
    checkCurve(curve,target,window);
    const versionKey = canonical({ source:curve.identity.source, method:curve.method });
    release ??= versionKey;
    guard(release === versionKey, 'SOURCE_OR_METHOD_RELEASE_MISMATCH');
    const point = curve.samples.find(sample => sample.temperatureK === target.temperatureK);
    observations.push({ id: curve.id, quantity: curve.quantity, unit: curve.unit,
      value: point?.value ?? null, sourceIndex: point?.sourceIndex ?? null,
      missing: !point ? 'NO_EXACT_KNOT' : point.value === null ? 'NULL_SAMPLE' : null,
      inputUnit: curve.normalization.inputUnit, inputValue: point?.inputValue ?? null,
      uncertainty: curve.uncertainty, electricalBoundary: curve.electricalBoundary });
    tokens.push(token);
  }
  // Only the existing exact-knot guard can join electrical and thermal roles.
  const result = calculateMatchedThermoelectric(authority,tokens,{temperature:{value:target.temperatureK,unit:'K'}});
  const status = result.powerFactor.status !== 'known' ? 'withheld' :
    result.zt.status === 'known' ? 'conditional-pf-and-zt' : 'conditional-pf-only';
  return { status,target,gridEvidence,observations,result,reason:result.powerFactor.reason ?? result.zt.reason ?? null };
}

/** Host-only immutable custody. Neither curve approvals nor held-out roles travel on the query wire. */
export function createThermoelectricScreen(custody) {
  const { retention, records } = object(snapshot(custody), ['retention','records']);
  guard(Array.isArray(retention) && retention.length <= 64 && Array.isArray(records) && records.length <= 64);
  const pins = new Map(), held = new Set(), byId = new Map();
  for(const pin of retention) {
    object(pin,['recordId','recordSHA256','sourceRecord','sourceSHA256','paperId','purpose','approvals','meshSHA256']);
    id(pin.recordId);id(pin.sourceRecord);id(pin.paperId);hash(pin.sourceSHA256);hash(pin.recordSHA256);
    guard(!pins.has(pin.recordId) && ['screen','held-out'].includes(pin.purpose) &&
      Array.isArray(pin.approvals) && pin.approvals.length <= 5 && Array.isArray(pin.meshSHA256) && pin.meshSHA256.length<=8);
    for(const value of pin.meshSHA256)hash(value);
    for(const item of pin.approvals){
      object(item,['curveSHA256','scope']);hash(item.curveSHA256);
      guard(['synthetic-fixture','source-reference'].includes(item.scope));
    }
    pins.set(pin.recordId,pin);
    if(pin.purpose==='held-out') for(const key of [pin.recordId,pin.sourceRecord,pin.sourceSHA256,pin.recordSHA256,pin.paperId,
      ...pin.meshSHA256,...pin.approvals.map(r=>r.curveSHA256)])held.add(key);
  }
  for(const row of records){
    if(typeof row?.recordId !== 'string') continue;
    byId.set(row.recordId,byId.has(row.recordId) ? null : row);
  }
  async function inspect(input,signal) {
    active(signal);
    const { selections } = object(snapshot(input),['selections']);
    guard(Array.isArray(selections) && selections.length > 0 && selections.length<=32);
    const rows = [], seen = new Map();
    for(const [index,selection] of selections.entries()) {
      active(signal);
      const recordId = typeof selection?.recordId==='string' ? selection.recordId : null;
      const row = {index,recordId:null,recordSHA256:null,scientificAdmission:false};
      try {
        object(selection,['recordId','target']);id(recordId);row.recordId=recordId;
        const pin=pins.get(recordId);
        guard(pin,'MISSING_RETAINED_RECORD');
        guard(![pin.recordId,pin.sourceRecord,pin.sourceSHA256,pin.recordSHA256,pin.paperId,...pin.meshSHA256,
          ...pin.approvals.map(p=>p.curveSHA256)].some(key=>held.has(key)),'HOLDOUT_EXCLUDED');
        guard(byId.has(recordId),'RECORD_UNAVAILABLE');
        const record=byId.get(recordId);
        guard(record,'AMBIGUOUS_RECORD');
        guard(Array.isArray(record.series?.reports) && canonical(pin.meshSHA256) ===
          canonical(record.series.reports.map(item=>item.fileSHA256)),'PIN_MISMATCH');
        row.recordSHA256=pin.recordSHA256;
        const key=canonical(selection);
        if (!seen.has(key)) seen.set(key,inspectRecord(record,pin,selection.target,held,signal));
        rows.push({...row,...await seen.get(key)});
      } catch(error) {
        active(signal);
        rows.push({...row,status:'withheld',reason:reasons.has(error.code)?error.code:'INVALID_EVIDENCE'});
      }
    }
    active(signal);
    return freeze({schema:'thermoelectric-selection-screen@1',rows,requested:rows.length,
      uncertainty:'input-only-no-propagation',modelAdmissionCount:0,qualifiedCount:0,convergenceEvaluated:false,
      executed:false,ranked:false,rightsGranted:false});
  }
  async function dispatch(text,signal) {
    let requestId='invalid-request';
    try {
      active(signal);
      const request=object(parseJSON(text),['method','protocolVersion','requestId','arguments']);
      id(request.requestId);
      guard(request.protocolVersion===1 && request.method===method &&
        Array.isArray(request.arguments) && request.arguments.length===1);
      requestId=request.requestId;
      const value=await inspect(request.arguments[0],signal);
      active(signal);
      const response=JSON.stringify({protocolVersion:1,method,requestId,ok:true,value});
      guard(new TextEncoder().encode(response).length<=2097152,'RESOURCE_LIMIT');
      return response;
    } catch(error) {
      return JSON.stringify({protocolVersion:1,method,requestId,ok:false,error:{
        code:signal?.aborted?'CANCELLED':error?.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'VALIDATION_FAILED',
        message:'Thermoelectric screen unavailable.',diagnostics:[]}});
    }
  }
  return Object.freeze({ inspect, dispatch });
}
