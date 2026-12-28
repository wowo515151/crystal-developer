import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { compareTransportGridDeclarations, inspectTransportConditions } from '../../data/src/transport-comparison-metadata.ts';

const method = 'catalogue.periodic-transport-review';
const freezeMethod = 'catalogue.periodic-transport-freeze';
const limits = { maxBytes:2097152, maxDepth:14, maxNodes:150000, maxArrayLength:10000 };
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._@/-]{0,159}$/.test(value)
  && !/^(unknown|unspecified|none)$/i.test(value);
const exact = (record, names) => record && typeof record === 'object' && !Array.isArray(record) &&
  Object.keys(record).sort().join(',') === names;
const fingerprint = value => sha256Text(JSON.stringify(value));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fields = ['structureId','structureSHA256','phaseId','sourceRecord','electronicSourceSHA256',
  'referenceId','siteMappingId','calculationMethodId','spinRepresentation','tensorFrame','basisSHA256','component',
  'energyReferenceId','relaxationModelId','meshFamily'];
const channels = new Map([['scalar-double-degeneracy',1],['collinear-up-down',2],['total-spinor-no-axis',1]]);
function fail(code='VALIDATION_FAILED') { throw Object.assign(Error('Invalid transport report.'),{ code }); }
function stop(signal) { if (signal?.aborted) fail('CANCELLED'); }

function verifyAnchor(selected) {
  if (!exact(selected,[...fields].sort().join(',')) || !fields.every(field =>
    field.endsWith('SHA256') ? digest(selected[field]) : identifier(selected[field]))) fail();
  if (!channels.has(selected.spinRepresentation) || !/^[xyz]{2}$/.test(selected.component) ||
    !['crystal-cartesian','laboratory-cartesian'].includes(selected.tensorFrame) ||
    !['gamma-centred','half-step'].includes(selected.meshFamily)) fail();
}

// Compare k-grid origin declarations modulo one grid step, independent of supplied row order.
function matchesOrigin(grid, family) {
  const shift = family === 'half-step' ? 0.5 : 0;
  return grid.points.every(point=>point.fractionalReciprocal.every((axis,index)=>{
    const offset = axis * grid.shape[index] - shift;
    return Math.abs(offset - Math.round(offset)) <= 1e-8;
  }));
}

async function inspectRow(selected, report, index, all) {
  const reasons = [];
  const row = report ?? {};
  const { binding, declaration, reportId, fileSHA256 } = row;
  if (!exact(row,'binding,declaration,fileSHA256,reportId')) reasons.push('unexpected-record-fields');
  if (!identifier(reportId) || !digest(fileSHA256)) reasons.push('missing-report-identity');
  if (all.some((other,i)=>i !== index && (other?.reportId === reportId || other?.fileSHA256 === fileSHA256)))
    reasons.push('repeated-report-identity');
  if (!exact(binding,[...fields].sort().join(','))) reasons.push('incomplete-source-or-tensor-binding');
  for (const key of fields) if (selected[key] !== binding?.[key]) reasons.push(key+'-mismatch');
  for (const key of ['structureId','referenceId','siteMappingId','calculationMethodId','tensorFrame'])
    if (declaration?.[key] !== selected[key]) reasons.push(key+'-declaration-mismatch');
  if (declaration?.spinCount !== channels.get(selected.spinRepresentation)) reasons.push('spin-channel-count-mismatch');
  const grid = declaration?.grid;
  if (grid?.kind !== 'periodic-3d-mesh')
    reasons.push(grid?.kind === 'line-path' ? 'line-path-excludes-bulk-integration' : 'periodic-3d-mesh-required');
  if (!['crystal-cartesian','laboratory-cartesian'].includes(declaration?.tensorFrame))
    reasons.push('cartesian-tensor-frame-required');
  if (declaration?.timeConvention !== 'constant-relaxation-time') reasons.push('unsupported-relaxation-model');
  if (declaration?.units?.conductivity?.basis !== 'conductivity-over-tau')
    reasons.push('factored-conductivity-required');
  let valid = false;
  try {
    // The shared data reader checks periodic spacing, positivity, coordinate uniqueness,
    // normalized weights, volume, carrier conditions, temperature and linked units.
    compareTransportGridDeclarations([declaration]);
    valid = true;
    if (!matchesOrigin(grid,selected.meshFamily)) reasons.push('mesh-origin-mismatch');
  } catch (err) {
    if (err?.code === 'RESOURCE_LIMIT') throw err;
    reasons.push('invalid-transport-metadata-or-quadrature');
  }
  const keys = [...new Set(reasons)];
  return { index, reportId:identifier(reportId) ? reportId : null,
    fileSHA256:digest(fileSHA256) ? fileSHA256 : null, declarationSHA256:await fingerprint(report),
    metadataValid:valid, shape:valid ? [...grid.shape] : null, pointCount:valid ? grid.points.length : null,
    reasons:keys, status:keys.length ? 'withheld' : 'declared-only' };
}

function toleranceIssues(freeze) {
  const reasons=[];
  if (!exact(freeze?.tolerances,'conductivityOverTau,seebeck')) reasons.push('invalid-tolerance-properties');
  for (const key of ['seebeck','conductivityOverTau']) {
    const tolerance=freeze?.tolerances?.[key];
    if (!exact(tolerance,'absolute,relative') || !finite(tolerance.absolute) || tolerance.absolute < 0 ||
        !finite(tolerance.relative) || tolerance.relative < 0 || tolerance.relative >= 1 ||
        (tolerance.absolute===0 && tolerance.relative===0))
      reasons.push(key+'-tolerance-invalid');
  }
  const committed=Date.parse(freeze?.committedUTC);
  if (!Number.isFinite(committed) || new Date(committed).toISOString()!==freeze?.committedUTC ||
      committed>Date.now() || Date.now()-committed>365*24*60*60*1000) reasons.push('stale-or-invalid-tolerance-freeze');
  return reasons;
}

// Preserve the original wire field order and the caller's nested object order.
function freezeBody(terms) {
  const {freezeId,holdoutReportId,holdoutFileSHA256,binding,inputFileSHA256s,committedUTC,conditions,tolerances}=terms;
  return {freezeId,holdoutReportId,holdoutFileSHA256,binding,inputFileSHA256s,committedUTC,conditions,tolerances};
}

/** Prepare an input commitment without accepting any measured or predicted values. */
export async function freezeTransportTolerances(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'binding,committedUTC,conditions,freezeId,holdoutFileSHA256,holdoutReportId,inputFileSHA256s,tolerances')) fail();
  const terms=freezeBody(structuredClone(input));
  verifyAnchor(terms.binding);
  const {schema,...physical}=terms.conditions ?? {};
  if (schema!=='transport-conditions@1') fail();
  inspectTransportConditions(physical);
  if (terms.conditions.tensorFrame!==terms.binding.tensorFrame ||
      terms.conditions.spinCount!==channels.get(terms.binding.spinRepresentation) ||
      terms.conditions.units.conductivity.basis!=='conductivity-over-tau') fail();
  const {inputFileSHA256s:files,freezeId,holdoutReportId,holdoutFileSHA256}=terms;
  if (!identifier(freezeId) || !identifier(holdoutReportId) || freezeId===holdoutReportId ||
      !digest(holdoutFileSHA256) || !Array.isArray(files) || files.length!==3 ||
      !files.every(digest) || new Set([...files,holdoutFileSHA256]).size!==4 || toleranceIssues(terms).length) fail();
  const freezeSHA256=await fingerprint(terms);
  stop(signal);
  return {...terms,freezeSHA256};
}

function transportConditions(fixed) {
  if (!fixed) return null;
  return { schema:'transport-conditions@1', temperatureK:fixed.temperatureK, carrierType:fixed.carrierType,
    carrierCondition:fixed.carrierCondition, tensorFrame:fixed.tensorFrame, volume:fixed.volume,
    spinCount:fixed.spinCount, timeConvention:fixed.timeConvention,
    units:fixed.units };
}

function sameConditions(expected, actual) {
  if (expected === actual) return true;
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false;
  return Object.keys(expected).length === Object.keys(actual).length &&
    Object.keys(expected).every(key=>Object.hasOwn(actual,key) && sameConditions(expected[key],actual[key]));
}

// Data-only UTF-8 evidence records. Hash the actual supplied text before checking
// its complete contents against the declaration and the proposed values.
async function verifyTransportSources(sourceTexts, reports, series, holdout) {
  if (!Array.isArray(sourceTexts) || sourceTexts.length!==4 ||
      sourceTexts.some(text=>typeof text!=='string')) return ['four-transport-source-files-required'];
  const reasons=[];
  for (const [index,text] of sourceTexts.entries()) {
    const mesh=index<3;
    const record=mesh ? reports[index] : holdout;
    const label=mesh ? 'mesh-'+index : 'holdout';
    if (await sha256Text(text)!==record.fileSHA256) {
      reasons.push(label+'-source-digest-mismatch');
      continue;
    }
    const {reportId,binding}=record;
    const expected=mesh
      ? {schema:'transport-mesh@1',reportId,binding,declaration:record.declaration,values:series[index].values}
      : {schema:'transport-holdout@1',reportId,binding,conditions:record.conditions,values:record.values};
    if (text!==JSON.stringify(expected)) reasons.push(label+'-source-content-mismatch');
  }
  return reasons;
}

async function evaluateNumerics(review, selected, reports, rows, eligible) {
  if (!review) return { status:'not-supplied', properties:null, reasons:['numerical-review-required'] };
  if (!exact(review,'freeze,holdout,series') && !exact(review,'freeze,holdout,series,sourceTexts')) return {status:'withheld',properties:null,reasons:['invalid-numerical-review-fields']};
  const freeze=review.freeze, holdout=review.holdout, series=review.series;
  const provenance={sourceBytesVerified:false,freezeId:identifier(freeze?.freezeId)?freeze.freezeId:null,
    freezeSHA256:digest(freeze?.freezeSHA256)?freeze.freezeSHA256:null,
    holdoutReportId:identifier(holdout?.reportId)?holdout.reportId:null,
    holdoutFileSHA256:digest(holdout?.fileSHA256)?holdout.fileSHA256:null};
  const valueKeys='conductivityOverTau,seebeck';
  const reasons=[];
  if (!exact(freeze,'binding,committedUTC,conditions,freezeId,freezeSHA256,holdoutFileSHA256,holdoutReportId,inputFileSHA256s,tolerances') ||
      !identifier(freeze.freezeId) || !identifier(freeze.holdoutReportId) || !digest(freeze.holdoutFileSHA256) || !digest(freeze.freezeSHA256))
    reasons.push('invalid-tolerance-freeze');
  if (!exact(freeze?.binding,[...fields].sort().join(',')) ||
      fields.some(key=>freeze?.binding?.[key]!==selected[key])) reasons.push('tolerance-freeze-binding-mismatch');
  if (!Array.isArray(freeze?.inputFileSHA256s) || freeze.inputFileSHA256s.length!==reports.length ||
      freeze.inputFileSHA256s.some((hash,index)=>hash!==reports[index]?.fileSHA256 || !digest(hash)))
    reasons.push('tolerance-freeze-input-hashes-mismatch');
  if (!eligible) reasons.push('comparable-mesh-metadata-required');
  const conditions=freeze?.conditions;
  if (!conditions || !sameConditions(conditions,holdout?.conditions) ||
      reports.some(report=>!sameConditions(conditions,transportConditions(report?.declaration))))
    reasons.push('transport-conditions-mismatch');
  reasons.push(...toleranceIssues(freeze));
  if (digest(freeze?.freezeSHA256) && await fingerprint(freezeBody(freeze))!==freeze.freezeSHA256)
    reasons.push('tolerance-freeze-digest-mismatch');
  if (!exact(holdout,'binding,conditions,fileSHA256,reportId,values') || !identifier(holdout.reportId) || !digest(holdout.fileSHA256) ||
      !exact(holdout.binding,[...fields].sort().join(',')) || !exact(holdout.values,valueKeys) ||
      !finite(holdout.values?.seebeck) || !finite(holdout.values?.conductivityOverTau)) reasons.push('invalid-held-out-reference');
  if (holdout?.reportId!==freeze?.holdoutReportId || holdout?.fileSHA256!==freeze?.holdoutFileSHA256)
    reasons.push('held-out-reference-not-precommitted');
  if (freeze?.freezeId===holdout?.reportId || freeze?.freezeSHA256===holdout?.fileSHA256)
    reasons.push('held-out-reference-contaminated');
  if (holdout?.binding && fields.some(key=>holdout.binding[key]!==selected[key])) reasons.push('held-out-binding-mismatch');
  if (reports.some(row=>row?.reportId===holdout?.reportId || row?.fileSHA256===holdout?.fileSHA256))
    reasons.push('held-out-reference-contaminated');
  if (reports.some(row=>row?.reportId===freeze?.freezeId || row?.fileSHA256===freeze?.freezeSHA256))
    reasons.push('freeze-evidence-contaminated');
  if (rows.length!==3 || rows.some(row=>!row.metadataValid) || !Array.isArray(series) || series.length!==3 ||
      series.some((entry,index)=>!exact(entry,'reportId,values') || entry.reportId!==reports[index]?.reportId ||
        !exact(entry.values,valueKeys) || !finite(entry.values?.seebeck) || !finite(entry.values?.conductivityOverTau)))
    reasons.push('three-valid-mesh-values-required');
  if (rows.every(row=>Array.isArray(row.shape)) && !rows.every((row,index)=>index===0 ||
      row.shape.every((axis,j)=>axis>=rows[index-1].shape[j]) &&
      row.shape.reduce((a,b)=>a*b,1)>rows[index-1].shape.reduce((a,b)=>a*b,1))) reasons.push('mesh-density-not-strictly-increasing');
  if (reasons.length) return {status:'withheld',properties:null,...provenance,reasons:[...new Set(reasons)]};
  const sourceIssues=await verifyTransportSources(review.sourceTexts,reports,series,holdout);
  if (sourceIssues.length) return {status:'withheld',properties:null,...provenance,reasons:sourceIssues};
  provenance.sourceBytesVerified=true;
  for (const key of ['seebeck','conductivityOverTau']) {
    const values=[...series.map(row=>row.values[key]),holdout.values[key]];
    if (values.slice(1).some((value,index)=>!finite(Math.abs(value-values[index]))))
      reasons.push(key+'-nonrepresentable-numeric-difference');
  }
  if (reasons.length) return {status:'withheld',properties:null,...provenance,reasons};
  const properties={};
  for (const key of ['seebeck','conductivityOverTau']) {
    const tolerance=freeze.tolerances[key], samples=series.map(row=>row.values[key]), reference=holdout.values[key];
    const error=(left,right)=>Math.abs(left-right);
    const passes=(left,right)=>{
      const delta=error(left,right), scale=Math.max(Math.abs(left),Math.abs(right));
      const limit=scale<=tolerance.absolute ? tolerance.absolute : Math.max(tolerance.absolute,tolerance.relative*scale);
      return delta<=limit;
    };
    const refinementChecks=[{from:0,to:1,absoluteError:error(samples[0],samples[1]),passed:passes(samples[0],samples[1])},
      {from:1,to:2,absoluteError:error(samples[1],samples[2]),passed:passes(samples[1],samples[2])}];
    const heldOutError=error(samples[2],reference), heldOutPassed=passes(samples[2],reference);
    properties[key]={unit:key==='seebeck'?reports[0].declaration.units.seebeck:reports[0].declaration.units.conductivity.unit,
      refinementChecks,heldOutError,heldOutPassed,absoluteTolerance:tolerance.absolute,relativeTolerance:tolerance.relative,
      nearZeroAbsoluteHandling:'absolute tolerance applies when both compared magnitudes are within the absolute tolerance',
      converged:refinementChecks.every(check=>check.passed) && heldOutPassed};
  }
  return {status:Object.values(properties).every(p=>p.converged)?'tolerance-met':'tolerance-not-met',
    properties,...provenance,
    temporalIndependenceVerified:false,freezeTimestampBasis:'caller-asserted; self-hash binds contents but does not authenticate chronology',reasons:[]};
}

/** Inspect one input-ordered series against a caller-selected physical context. No values are computed. */
export async function inspectPeriodicTransportReview(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!(exact(input,'reports,selected') || exact(input,'numericalReview,reports,selected')) || !Array.isArray(input.reports) ||
      !input.reports.length || input.reports.length > 8) fail();
  // The caller may edit any nested field while a report digest is pending.
  // Use one bounded snapshot for the row hashes, comparisons and result.
  const { selected, reports, numericalReview } = structuredClone(input);
  verifyAnchor(selected);
  const rows = await Promise.all(reports.map((row,index)=>{
    stop(signal);
    return inspectRow(selected,row,index,reports);
  }));
  stop(signal);
  const pairs = [];
  for (let index=1;index<rows.length;index++) {
    stop(signal);
    const left=rows[index-1], right=rows[index];
    const reasons = [...new Set([...left.reasons,...right.reasons])];
    if (left.metadataValid && right.metadataValid) {
      const from = reports[index-1].declaration, to = reports[index].declaration;
      if (from.structureId !== to.structureId) reasons.push('different-structures');
      else {
        const pair = compareTransportGridDeclarations([from,to]).comparisons[0];
        reasons.push(...pair.reasons);
      }
    }
    pairs.push({ from:index-1, to:index, reasons, status:reasons.length ? 'withheld' : 'metadata-comparable' });
  }
  const eligible = pairs.length > 0 && pairs.every(pair=>pair.status==='metadata-comparable');
  const numerical=await evaluateNumerics(numericalReview ?? null,selected,reports,rows,eligible);
  stop(signal);
  const fixed = reports[0]?.declaration;
  const window = eligible ? transportConditions(fixed) : null;
  return { schema:'periodic-transport-review@1', selected:{...selected}, rows, pairs,
    status:eligible ? 'metadata-comparable' : pairs.length ? 'withheld' : 'second-mesh-required',
    comparableConditions:window, reviewableDeclarations:eligible ? ['Seebeck','conductivity-over-tau'] : [],
    withheld:{ groupVelocity:'cartesian-derivative-units-2pi-and-crossing-checks-required',
      absoluteConductivity:'independent-relaxation-or-scattering-evidence-required',
      mobility:'scattering-and-carrier-normalization-required',
      dynamics:'time-evolution-initial-state-and-boundary-conditions-required',
      ZT:'compatible-electronic-and-lattice-thermal-evidence-required' },
    numerical, independentlyVerified:false, convergenceEvaluated:['tolerance-met','tolerance-not-met'].includes(numerical.status),
    physicalQualification:false, modelAdmissionCount:0 };
}

export async function dispatchPeriodicTransportReviewAgent(text,signal) {
  let requestId = 'invalid-request';
  let operation = method;
  try {
    stop(signal);
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > limits.maxBytes) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:16,maxNodes:150010});
    if (!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion!==1 ||
        ![method,freezeMethod].includes(command.method) || !identifier(command.requestId) || !Array.isArray(command.arguments) ||
        command.arguments.length!==1) fail();
    requestId=command.requestId;
    operation=command.method;
    const reader=operation===freezeMethod ? freezeTransportTolerances : inspectPeriodicTransportReview;
    const value=await reader(command.arguments[0],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method:operation,ok:true,value});
    if (new TextEncoder().encode(response).length > 65536) fail('RESOURCE_LIMIT');
    return response;
  } catch (err) {
    const code = ['CANCELLED','RESOURCE_LIMIT'].includes(err?.code) ? err.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method:operation,ok:false,
      error:{code,message:'Periodic transport metadata unavailable.',diagnostics:[]}});
  }
}
