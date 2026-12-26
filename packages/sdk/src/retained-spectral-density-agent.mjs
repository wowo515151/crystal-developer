import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectRetainedSpectralDensity } from './retained-spectral-density-native.mjs';

const METHOD = 'catalogue.inspect-retained-spectral-density';
const INPUT_LIMIT = 2 * 1024 * 1024;
const OUTPUT_LIMIT = 16 * 1024;
const allowedCodes = new Set(['CANCELLED','VALIDATION_FAILED','RESOURCE_LIMIT','DATA_CORRUPT','NOT_FOUND',
  'COVERAGE_UNAVAILABLE','UNSUPPORTED_CAPABILITY','STALE_SELECTION']);
const exact = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value);
const fail = code => { throw Object.assign(Error(), { code }); };

/** Return bounded counts and identifiers; omit user notes, product arrays, grid points and pack data. */
export async function summarizeRetainedSpectralDensityAgentValue(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) fail('DATA_CORRUPT');
  const density = report.spectralDensityReport && typeof report.spectralDensityReport === 'object'
    ? report.spectralDensityReport : {};
  const value = {
    schema: 'retained-spectral-density-agent-summary@1',
    status: typeof report.status === 'string' ? report.status : 'withheld',
    selection: report.selection && typeof report.selection === 'object' ? {
      structureId: report.selection.structureId,
      structureSHA256: report.selection.structureSHA256
    } : null,
    declaration: 'user-declared',
    independentVerification: false,
    physicalQualification: false,
    modelAdmissionCount: 0,
    provenanceLimitation: 'User-declared metadata only; not independently verified. Source note, pack, raw bins and reciprocal-grid points are omitted.'
  };
  if (density.status === 'prebinned-interval-inspected-unverified' && report.status === density.status) {
    const interval = density.selected, integrated = density.integrated, projection = report.projectionReport;
    if (!interval || !integrated || !projection || typeof projection.binding !== 'string' ||
        !Array.isArray(density.rows) || density.rows.length < 1 || density.rows.length > 512 ||
        !Number.isFinite(integrated.totalStatesPerCell) || !Number.isFinite(integrated.selectedStatesPerCell) ||
        !Number.isFinite(integrated.omittedStatesPerCell) || !density.energyReference ||
        typeof density.calculationId !== 'string' || typeof density.sourceFileSHA256 !== 'string') fail('DATA_CORRUPT');
    value.interval = { fromEV: interval.fromEV, toEV: interval.toEV, convention: 'lower-inclusive-upper-exclusive', unit: density.energyReference.unit,
      energyZero: safeId(density.energyReference.zero) ? density.energyReference.zero : 'user-declared-reference-omitted',
      bins: density.rows.length };
    value.source = { calculationId: safeId(density.calculationId) ? density.calculationId : 'user-declared-id-omitted',
      fileSHA256: density.sourceFileSHA256, spinRepresentation: density.spinRepresentation };
    value.basis = { bindingSHA256: await sha256Text(projection.binding), siteId: interval.siteId,
      orbitalIndex: interval.orbitalIndex };
    value.counts = {
      total: { value: integrated.totalStatesPerCell, unit: 'states/cell' },
      selected: { value: integrated.selectedStatesPerCell, unit: 'states/cell' },
      remaining: { value: integrated.omittedStatesPerCell, unit: 'states/cell' }
    };
  } else {
    value.withheldReasons = Array.isArray(density.reasons)
      ? density.reasons.filter(reason => typeof reason === 'string' && /^[a-z0-9-]{1,96}$/.test(reason)).slice(0, 32)
      : ['inspection-withheld'];
  }
  return value;
}

export async function dispatchRetainedSpectralDensityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) fail('CANCELLED');
    if (typeof text !== 'string' || text.length > INPUT_LIMIT) fail('RESOURCE_LIMIT');
    const command = parseJSON(text);
    inspectJson(command, { maxBytes: INPUT_LIMIT, maxDepth: 14, maxNodes: 320000, maxArrayLength: 10000 });
    if (!exact(command, 'arguments,method,protocolVersion,requestId') || command.protocolVersion !== 1 ||
        command.method !== METHOD || typeof command.requestId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) fail('VALIDATION_FAILED');
    requestId = command.requestId;
    const input = command.arguments[0];
    if (!exact(input, 'assignments,externalCell,pack,product,projection,request,structureId,structureSHA256') ||
        !exact(input.request, 'fromEV,orbitalIndex,siteId,toEV') || typeof input.request.siteId !== 'string' ||
        !Number.isSafeInteger(input.request.orbitalIndex) || input.request.orbitalIndex < 1 ||
        typeof input.request.fromEV !== 'number' || !Number.isFinite(input.request.fromEV) ||
        typeof input.request.toEV !== 'number' || !Number.isFinite(input.request.toEV) ||
        input.request.fromEV >= input.request.toEV) fail('VALIDATION_FAILED');
    const edges = input.product?.energy?.edgesEV;
    if (!Array.isArray(edges) || edges.length < 2 || edges.length > 513 ||
        !edges.includes(input.request.fromEV) || !edges.includes(input.request.toEV)) fail('VALIDATION_FAILED');
    if (Array.isArray(input.product?.partials)) {
      const seen = new Set();
      for (const partial of input.product.partials) {
        const key = JSON.stringify([partial?.siteId, partial?.orbitalIndex]);
        if (seen.has(key)) fail('VALIDATION_FAILED');
        seen.add(key);
      }
    }
    const inspected = await inspectRetainedSpectralDensity(input, signal);
    if (signal?.aborted) fail('CANCELLED');
    const value = await summarizeRetainedSpectralDensityAgentValue(inspected);
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: true, value });
    if (new TextEncoder().encode(response).length > OUTPUT_LIMIT) fail('RESOURCE_LIMIT');
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : allowedCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: false,
      error: { code, message: 'Retained spectral-density inspection unavailable.', diagnostics: [] } });
  }
}
