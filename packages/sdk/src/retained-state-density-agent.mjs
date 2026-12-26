import { inspectJson } from '../../contracts/src/json.ts';
import { inspectRetainedStateDensity } from './retained-state-density-native.mjs';

const METHOD = 'catalogue.inspect-retained-state-density';
const INPUT_LIMIT = 4 * 1024 * 1024;
const OUTPUT_LIMIT = 64 * 1024;
const SAMPLE_LIMIT = 64;
const allowedCodes = new Set(['CANCELLED', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'DATA_CORRUPT', 'NOT_FOUND',
  'COVERAGE_UNAVAILABLE', 'UNSUPPORTED_CAPABILITY', 'STALE_SELECTION']);
const exact = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;

/** Abbreviate the checker result for agent transcripts; raw grid, source note, plane values and pack are omitted. */
export function summarizeRetainedStateDensityAgentValue(report) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const density = report.densityReport && typeof report.densityReport === 'object' ? report.densityReport : {};
  const value = {
    schema: 'retained-state-density-agent-summary@1',
    status: typeof report.status === 'string' ? report.status : 'withheld',
    selection: report.selection && typeof report.selection === 'object' ? {
      structureId: report.selection.structureId,
      structureSHA256: report.selection.structureSHA256
    } : null,
    declaration: 'user-declared',
    independentVerification: false,
    physicalQualification: false,
    modelAdmissionCount: 0,
    provenanceLimitation: 'User-declared metadata only; not independently verified. Source note, pack, raw density grid, and full plane values are omitted.'
  };
  if (density.status === 'normalization-consistent-unverified' && report.status === 'normalization-consistent-unverified') {
    const grid = density.grid, state = density.state, plane = density.plane;
    if (!grid || !state || !plane || !Array.isArray(density.requestedSamples) || density.requestedSamples.length > SAMPLE_LIMIT)
      throw Object.assign(Error(), { code: 'DATA_CORRUPT' });
    value.state = {
      kFractional: state.kFractional, bandIndex: state.bandIndex, energyEV: state.energyEV,
      energyUnit: 'eV', energyZero: state.energyZero, spinRepresentation: state.spinRepresentation,
      multiplicity: state.multiplicity, reciprocalConvention: state.reciprocalConvention
    };
    value.grid = {
      dimensions: grid.dimensions, order: grid.order, pointSampling: grid.pointSampling, unit: grid.unit,
      voxelVolumeAngstrom3: grid.voxelVolumeAngstrom3, integral: grid.integral,
      normalizationResidual: grid.normalizationResidual,
      normalizationToleranceAbsolute: grid.normalizationToleranceAbsolute, sampleCount: grid.sampleCount
    };
    value.selectedSamples = density.requestedSamples.map(sample => ({ flatIndex: sample.flatIndex,
      fractional: sample.fractional, cartesianAngstrom: sample.cartesianAngstrom,
      value: sample.densityAngstromMinus3, unit: grid.unit }));
    value.plane = { axis: plane.axis, fixedIndex: plane.fixedIndex, remainingAxes: plane.remainingAxes,
      indexOrder: plane.indexOrder, sampleCount: plane.samples?.length ?? 0 };
  } else {
    value.withheldReasons = Array.isArray(density.reasons) ? density.reasons.filter(reason => typeof reason === 'string')
      .slice(0, 32).map(reason => reason.slice(0, 256)) :
      (typeof report.reason === 'string' ? [report.reason.slice(0, 256)] : ['inspection-withheld']);
  }
  return value;
}

export async function dispatchRetainedStateDensityAgent(text, signal) {
  let requestId = 'invalid-request';
  try {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > INPUT_LIMIT)
      throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const command = JSON.parse(text);
    inspectJson(command, { maxBytes: INPUT_LIMIT, maxDepth: 14, maxNodes: 320000, maxArrayLength: 262144 });
    if (!exact(command, 'arguments,method,protocolVersion,requestId') || command.protocolVersion !== 1 || command.method !== METHOD ||
        typeof command.requestId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(command.requestId) ||
        !Array.isArray(command.arguments) || command.arguments.length !== 1) throw Error();
    requestId = command.requestId;
    const input = command.arguments[0];
    if (!exact(input, 'assignments,externalCell,pack,product,projection,request,structureId,structureSHA256') ||
        !input.request || !Array.isArray(input.request.sampleIndices)) throw Error();
    if (input.request.sampleIndices.length > SAMPLE_LIMIT) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    const inspected = await inspectRetainedStateDensity(input, signal);
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const value = summarizeRetainedStateDensityAgentValue(inspected);
    const response = JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: true, value });
    if (new TextEncoder().encode(response).length > OUTPUT_LIMIT) throw Object.assign(Error(), { code: 'RESOURCE_LIMIT' });
    return response;
  } catch (error) {
    const code = signal?.aborted ? 'CANCELLED' : allowedCodes.has(error?.code) ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({ protocolVersion: 1, requestId, method: METHOD, ok: false,
      error: { code, message: 'Retained state-density inspection unavailable.', diagnostics: [] } });
  }
}
