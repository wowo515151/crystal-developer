import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { compareTransportGridDeclarations } from '../../data/src/transport-comparison-metadata.ts';

const method = 'catalogue.periodic-transport-review';
const limits = { maxBytes:2097152, maxDepth:14, maxNodes:150000, maxArrayLength:10000 };
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9:._@/-]{0,159}$/.test(value)
  && !/^(unknown|unspecified|none)$/i.test(value);
const exact = (record, names) => record && typeof record === 'object' && !Array.isArray(record) &&
  Object.keys(record).sort().join(',') === names;
const fingerprint = value => sha256Text(JSON.stringify(value));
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

/** Inspect one input-ordered series against a caller-selected physical context. No values are computed. */
export async function inspectPeriodicTransportReview(input,signal) {
  stop(signal);
  inspectJson(input,limits);
  if (!exact(input,'reports,selected') || !Array.isArray(input.reports) ||
      !input.reports.length || input.reports.length > 8) fail();
  const { selected, reports } = input;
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
  const fixed = reports[0]?.declaration;
  const window = eligible ? { temperatureK:fixed.temperatureK, carrierType:fixed.carrierType,
    carrierCondition:{ ...fixed.carrierCondition }, tensorFrame:fixed.tensorFrame, volume:{ ...fixed.volume },
    spinCount:fixed.spinCount, timeConvention:fixed.timeConvention,
    units:{seebeck:fixed.units.seebeck, conductivity:{...fixed.units.conductivity}} } : null;
  return { schema:'periodic-transport-review@1', selected:{...selected}, rows, pairs,
    status:eligible ? 'metadata-comparable' : pairs.length ? 'withheld' : 'second-mesh-required',
    comparableConditions:window, reviewableDeclarations:eligible ? ['Seebeck','conductivity-over-tau'] : [],
    withheld:{ groupVelocity:'cartesian-derivative-units-2pi-and-crossing-checks-required',
      absoluteConductivity:'independent-relaxation-or-scattering-evidence-required',
      mobility:'scattering-and-carrier-normalization-required',
      dynamics:'time-evolution-initial-state-and-boundary-conditions-required',
      ZT:'compatible-electronic-and-lattice-thermal-evidence-required' },
    independentlyVerified:false, convergenceEvaluated:false, physicalQualification:false, modelAdmissionCount:0 };
}

export async function dispatchPeriodicTransportReviewAgent(text,signal) {
  let requestId = 'invalid-request';
  try {
    stop(signal);
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > limits.maxBytes) fail('RESOURCE_LIMIT');
    const command = JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:16,maxNodes:150010});
    if (!exact(command,'arguments,method,protocolVersion,requestId') || command.protocolVersion!==1 ||
        command.method!==method || !identifier(command.requestId) || !Array.isArray(command.arguments) ||
        command.arguments.length!==1) fail();
    requestId=command.requestId;
    const value=await inspectPeriodicTransportReview(command.arguments[0],signal);
    const response=JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
    if (new TextEncoder().encode(response).length > 65536) fail('RESOURCE_LIMIT');
    return response;
  } catch (err) {
    const code = ['CANCELLED','RESOURCE_LIMIT'].includes(err?.code) ? err.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method,ok:false,
      error:{code,message:'Periodic transport metadata unavailable.',diagnostics:[]}});
  }
}
