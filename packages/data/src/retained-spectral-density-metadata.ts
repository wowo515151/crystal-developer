import { inspectJson } from '../../contracts/src/json.ts';
import { inspectPeriodicWeightedMesh } from './transport-comparison-metadata.ts';

const MAX_BINS = 512;
const MAX_CHANNELS = 256;
const MAX_BYTES = 4 * 1024 * 1024;
const fail = (code: string): never => { throw Object.assign(Error('Retained spectral-density inspection unavailable'), { code }); };
const exact = (value: unknown, fields: string): value is Record<string, any> => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).sort().join(',') === fields;
const label = (value: unknown, max = 160): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value) && value !== 'unknown';
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return '{' + Object.keys(row).sort().map(key => JSON.stringify(key) + ':' + canonical(row[key])).join(',') + '}';
  }
  return JSON.stringify(value) as string;
}

/** Metadata-only check of a pre-binned, user-supplied total and exclusive projected DOS. */
export function inspectRetainedSpectralDensityMetadata(input: unknown) {
  inspectJson(input, { maxBytes: MAX_BYTES, maxDepth: 14, maxNodes: 320000, maxArrayLength: 10000 });
  if (!exact(input, 'product,projectionReport,request,selection')) fail('VALIDATION_FAILED');
  const { selection, projectionReport, product, request } = JSON.parse(JSON.stringify(input));
  const reasons: string[] = [];
  const withheld = (extra: string[] = []) => ({ schema: 'retained-spectral-density-check@1', status: 'withheld' as const,
    reasons: [...new Set([...reasons, ...extra])], declaration: 'user-declared' as const,
    independentVerification: false as const, physicalQualification: false as const, modelAdmissionCount: 0 as const,
    scope: 'Pre-binned supplied states-per-energy metadata and exact interval arithmetic only; no solver, interpolation, renormalization, Fermi occupation, rights determination, or physical qualification.' });
  if (!exact(selection, 'pack,structure,structureSHA256') || !selection.structure || typeof selection.structure !== 'object' ||
      Array.isArray(selection.structure) || !label(selection.structure.id) || !digest(selection.structureSHA256) ||
      !selection.pack || typeof selection.pack !== 'object' || Array.isArray(selection.pack)) return withheld(['retained-selection-unavailable']);
  if (!exact(projectionReport, 'basis,binding,convention,energyUnit,energyZero,entries,groups,modelAdmissionCount,pack,schema,scope,sourceEvidence,spinRepresentation,status,structureId,structureSHA256,wavevectorConvention') ||
      projectionReport.schema !== 'declared-projected-bands@2' || projectionReport.status !== 'supplied-unverified' ||
      projectionReport.structureId !== selection.structure.id || projectionReport.structureSHA256 !== selection.structureSHA256 ||
      canonical(projectionReport.pack) !== canonical(selection.pack) || projectionReport.basis?.decision !== 'complete-unverified' ||
      projectionReport.spinRepresentation !== 'total-spinor-no-axis' || projectionReport.energyUnit !== 'eV' ||
      projectionReport.wavevectorConvention !== 'fractional-reciprocal-3d' || !projectionReport.binding ||
      !Array.isArray(projectionReport.entries)) return withheld(['selected-v2-projection-does-not-match-retained-cell']);
  if (!exact(product, 'binding,calculationId,energy,grid,pack,partials,schema,semantics,sourceFileSHA256,spinRepresentation,structureId,structureSHA256,totalStatesPerEVPerCell'))
    return withheld(['spectral-product-fields-invalid']);
  if (product.schema !== 'declared-prebinned-crystal-spectral-density@1' || product.semantics !== 'total-and-exclusive-diagonal-partial-states-per-eV-per-cell')
    reasons.push('unknown-spectral-density-semantics');
  if (product.structureId !== selection.structure.id || product.structureSHA256 !== selection.structureSHA256 || canonical(product.pack) !== canonical(selection.pack))
    reasons.push('spectral-product-retained-selection-mismatch');
  if (canonical(product.binding) !== canonical(projectionReport.binding)) reasons.push('spectral-product-v2-binding-mismatch');
  const source = projectionReport.sourceEvidence;
  if (!exact(source, 'calculationId,fileSHA256,note') || !label(source.calculationId) || !digest(source.fileSHA256) ||
      !label(product.calculationId) || !digest(product.sourceFileSHA256) || product.calculationId !== source.calculationId || product.sourceFileSHA256 !== source.fileSHA256)
    reasons.push('spectral-electronic-source-mismatch');
  if (!exact(product.energy, 'edgesEV,unit,zero') || product.energy.unit !== 'eV' || !label(product.energy.zero) ||
      product.energy.zero !== projectionReport.energyZero || !Array.isArray(product.energy.edgesEV) ||
      product.energy.edgesEV.length < 2 || product.energy.edgesEV.length > MAX_BINS + 1 ||
      !product.energy.edgesEV.every((x: unknown) => typeof x === 'number' && Number.isFinite(x)) ||
      product.energy.edgesEV.some((x: number, i: number) => i > 0 && x <= product.energy.edgesEV[i - 1]))
    reasons.push('energy-edges-unit-or-reference-invalid');
  if (product.spinRepresentation !== projectionReport.spinRepresentation) reasons.push('spectral-spin-reference-mismatch');
  let mesh: ReturnType<typeof inspectPeriodicWeightedMesh> | null = null;
  try {
    mesh = inspectPeriodicWeightedMesh(product.grid);
    const axes = [0,1,2].map(axis => [...new Set(mesh!.points.map(point => Number((Object.is(point.fractionalReciprocal[axis], -0) ? 0 : point.fractionalReciprocal[axis]).toFixed(12))))].sort((a,b) => a-b));
    let flat = 0;
    for (let x = 0; x < mesh.shape[0]; x++) for (let y = 0; y < mesh.shape[1]; y++) for (let z = 0; z < mesh.shape[2]; z++) {
      const actual = mesh.points[flat++]?.fractionalReciprocal;
      const expected = [axes[0][x], axes[1][y], axes[2][z]];
      if (!actual || actual.some((value, axis) => Math.abs(value - expected[axis]) > 1e-10)) {
        reasons.push('weighted-grid-point-order-invalid'); x = mesh.shape[0]; y = mesh.shape[1]; break;
      }
    }
  } catch { reasons.push('weighted-periodic-bulk-grid-invalid'); }
  const bins = Array.isArray(product.energy?.edgesEV) ? product.energy.edgesEV.length - 1 : 0;
  const validValues = (values: unknown) => Array.isArray(values) && values.length === bins &&
    values.every((value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  if (!validValues(product.totalStatesPerEVPerCell)) reasons.push('total-density-bin-count-or-values-invalid');
  if (!Array.isArray(product.partials) || !product.partials.length || product.partials.length > MAX_CHANNELS)
    reasons.push('partial-density-channel-count-invalid');
  const channelKeys = new Set<string>();
  if (Array.isArray(product.partials)) for (const partial of product.partials) {
    if (!exact(partial, 'orbitalIndex,siteId,statesPerEVPerCell') || !label(partial.siteId) ||
        !Number.isSafeInteger(partial.orbitalIndex) || partial.orbitalIndex < 1 || !validValues(partial.statesPerEVPerCell)) {
      reasons.push('partial-density-channel-invalid'); continue;
    }
    const key = `${partial.siteId}\0${partial.orbitalIndex}`;
    if (channelKeys.has(key)) reasons.push('duplicate-partial-density-channel');
    channelKeys.add(key);
    if (!Array.isArray(projectionReport.basis?.ordered) ||
        !projectionReport.basis.ordered.some((channel: any) => channel.siteId === partial.siteId && channel.orbitalIndex === partial.orbitalIndex))
      reasons.push('partial-channel-outside-bound-v2-basis');
  }
  if (validValues(product.totalStatesPerEVPerCell) && Array.isArray(product.partials)) {
    for (let i = 0; i < bins; i++) {
      const assigned = product.partials.reduce((sum: number, partial: any) => sum +
        (Array.isArray(partial?.statesPerEVPerCell) && typeof partial.statesPerEVPerCell[i] === 'number' ? partial.statesPerEVPerCell[i] : 0), 0);
      if (assigned > product.totalStatesPerEVPerCell[i] + Math.max(1e-12, Math.abs(product.totalStatesPerEVPerCell[i]) * 1e-9)) {
        reasons.push('exclusive-partials-overassign-total'); break;
      }
    }
  }
  if (!exact(request, 'fromEV,orbitalIndex,siteId,toEV') || !label(request.siteId) || !Number.isSafeInteger(request.orbitalIndex) ||
      request.orbitalIndex < 1 || typeof request.fromEV !== 'number' || !Number.isFinite(request.fromEV) ||
      typeof request.toEV !== 'number' || !Number.isFinite(request.toEV) || request.fromEV >= request.toEV ||
      !Array.isArray(product.energy?.edgesEV) || !product.energy.edgesEV.includes(request.fromEV) || !product.energy.edgesEV.includes(request.toEV))
    reasons.push('requested-interval-or-channel-invalid');
  if (reasons.length) return withheld();
  const start = product.energy.edgesEV.indexOf(request.fromEV), end = product.energy.edgesEV.indexOf(request.toEV);
  if (end <= start) return withheld(['requested-interval-or-channel-invalid']);
  const partial = product.partials.find((entry: any) => entry.siteId === request.siteId && entry.orbitalIndex === request.orbitalIndex);
  if (!partial) return withheld(['requested-bound-partial-channel-unavailable']);
  const rows = [];
  for (let i = start; i < end; i++) {
    const width = product.energy.edgesEV[i + 1] - product.energy.edgesEV[i];
    const totalDensity = product.totalStatesPerEVPerCell[i];
    const selectedDensity = partial.statesPerEVPerCell[i];
    rows.push({ binIndex: i, lowerEV: product.energy.edgesEV[i], upperEV: product.energy.edgesEV[i + 1],
      totalStatesPerEVPerCell: totalDensity, selectedStatesPerEVPerCell: selectedDensity,
      totalStatesInBinPerCell: totalDensity * width, selectedStatesInBinPerCell: selectedDensity * width,
      omittedStatesPerEVPerCell: totalDensity - selectedDensity });
  }
  const integratedTotal = rows.reduce((sum, row) => sum + row.totalStatesInBinPerCell, 0);
  const integratedSelected = rows.reduce((sum, row) => sum + row.selectedStatesInBinPerCell, 0);
  return Object.freeze({ schema: 'retained-spectral-density-check@1', status: 'prebinned-interval-inspected-unverified' as const,
    reasons: Object.freeze([]), declaration: 'user-declared' as const, independentVerification: false as const,
    physicalQualification: false as const, structureId: selection.structure.id, structureSHA256: selection.structureSHA256,
    binding: product.binding, calculationId: product.calculationId, sourceFileSHA256: product.sourceFileSHA256,
    spinRepresentation: product.spinRepresentation, energyReference: Object.freeze({ unit: 'eV', zero: product.energy.zero }),
    weightedGrid: Object.freeze({ shape: [...mesh!.shape], pointCount: mesh!.points.length, convention: 'fractional-reciprocal-3d-periodic-full-grid',
      weightsNormalized: true as const }), selected: Object.freeze({ siteId: request.siteId, orbitalIndex: request.orbitalIndex,
      fromEV: request.fromEV, toEV: request.toEV }), rows: Object.freeze(rows.map(Object.freeze)),
    integrated: Object.freeze({ totalStatesPerCell: integratedTotal, selectedStatesPerCell: integratedSelected,
      omittedStatesPerCell: integratedTotal - integratedSelected,
      omittedFraction: integratedTotal > 0 ? (integratedTotal - integratedSelected) / integratedTotal : null }),
    modelAdmissionCount: 0 as const,
    scope: 'Supplied pre-binned values only; exact edge-aligned interval arithmetic. No interpolation, renormalization, Fermi occupation, solver, rights determination, or physical qualification.' });
}
