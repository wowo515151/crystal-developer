import { inspectRetainedSpectralDensity as inspectSelection } from '../../../apps/headless/src/retained-spectral-density.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const REPORT_LIMIT = 128 * 1024;
const REPORT_FIELDS = 'basis,energy,integrated,integrity,rows,schema,selected,selection,source,status,weightedGrid';
const fail = (code = 'VALIDATION_FAILED') => { throw Object.assign(new Error('Supplied spectral interval report unavailable'), { code }); };
const exact = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

/** Selection-bound user-supplied pre-binned crystal spectral-density metadata inspection. */
export async function inspectRetainedSpectralDensity(request, signal) {
  inspectJson(request, { maxBytes: 4 * 1024 * 1024, maxDepth: 14, maxNodes: 320000, maxArrayLength: 10000 });
  const input = JSON.parse(JSON.stringify(request));
  const result = await inspectSelection(input, signal);
  if (result.status !== 'prebinned-interval-inspected-unverified') return result;
  const productSHA256 = await sha256Text(canonical(input.product));
  return Object.freeze({ ...result, productSHA256 });
}

/** Create a portable summary only from a successful current-selection SDK result. */
export async function createRetainedSpectralIntervalReport(inspection) {
  inspectJson(inspection, { maxBytes: 4 * 1024 * 1024, maxDepth: 14, maxNodes: 320000, maxArrayLength: 10000 });
  const snapshot = JSON.parse(JSON.stringify(inspection));
  const density = snapshot?.spectralDensityReport, projection = snapshot?.projectionReport;
  if (snapshot?.schema !== 'retained-spectral-density-inspection@1' ||
      snapshot.status !== 'prebinned-interval-inspected-unverified' ||
      density?.status !== snapshot.status || !digest(snapshot.productSHA256) ||
      !snapshot.selection || !projection || typeof projection.binding !== 'string') fail();
  const bindingSHA256 = await sha256Text(projection.binding);
  const totalStatesPerCell = density.rows.reduce((sum, row) => sum + row.totalStatesInBinPerCell, 0);
  const selectedStatesPerCell = density.rows.reduce((sum, row) => sum + row.selectedStatesInBinPerCell, 0);
  const report = {
    schema: 'crystal-supplied-spectral-interval-report@1', status: 'user-declared-unverified',
    selection: { structureId: snapshot.selection.structureId, structureSHA256: snapshot.selection.structureSHA256 },
    source: { calculationId: density.calculationId, sourceFileSHA256: density.sourceFileSHA256,
      productSHA256: snapshot.productSHA256, spinRepresentation: density.spinRepresentation },
    basis: { bindingSHA256 },
    energy: { unit: density.energyReference.unit, zero: density.energyReference.zero,
      intervalConvention: 'lower-inclusive-upper-exclusive' },
    selected: { ...density.selected }, weightedGrid: { ...density.weightedGrid },
    integrated: { totalStatesPerCell, selectedStatesPerCell,
      omittedStatesPerCell: totalStatesPerCell - selectedStatesPerCell,
      omittedFraction: totalStatesPerCell > 0 ? (totalStatesPerCell - selectedStatesPerCell) / totalStatesPerCell : null },
    rows: density.rows.map(row => ({ lowerEV: row.lowerEV, upperEV: row.upperEV,
      totalStatesInBinPerCell: row.totalStatesInBinPerCell,
      selectedStatesInBinPerCell: row.selectedStatesInBinPerCell,
      omittedStatesInBinPerCell: row.totalStatesInBinPerCell - row.selectedStatesInBinPerCell })),
    integrity: { reportSHA256: '' }
  };
  report.integrity.reportSHA256 = await sha256Text(canonical(report));
  inspectJson(report, { maxBytes: REPORT_LIMIT, maxDepth: 8, maxNodes: 10000, maxArrayLength: 1024 });
  return Object.freeze(report);
}

/** Reopen inert report JSON and compare only with explicitly supplied current-scope metadata. */
export async function reopenRetainedSpectralIntervalReport(input, liveScope) {
  try {
    inspectJson(input, { maxBytes: REPORT_LIMIT, maxDepth: 8, maxNodes: 10000, maxArrayLength: 1024 });
    inspectJson(liveScope, { maxBytes: 4096, maxDepth: 4, maxNodes: 64, maxArrayLength: 16 });
    const parsed = typeof input === 'string' ? parseJSON(input) : input;
    inspectJson(parsed, { maxBytes: REPORT_LIMIT, maxDepth: 8, maxNodes: 10000, maxArrayLength: 1024 });
    const report = JSON.parse(JSON.stringify(parsed));
    const currentScope = JSON.parse(JSON.stringify(liveScope));
    if (!exact(report, REPORT_FIELDS) || report.schema !== 'crystal-supplied-spectral-interval-report@1' ||
        report.status !== 'user-declared-unverified' || !exact(report.integrity, 'reportSHA256') ||
        !digest(report.integrity.reportSHA256)) return { status: 'withheld', reason: 'report-schema-or-integrity-invalid' };
    const expectedHash = report.integrity.reportSHA256;
    const unsigned = { ...report, integrity: { reportSHA256: '' } };
    if (await sha256Text(canonical(unsigned)) !== expectedHash) return { status: 'withheld', reason: 'report-digest-mismatch' };
    if (!exact(report.selection, 'structureId,structureSHA256') || typeof report.selection.structureId !== 'string' ||
        !digest(report.selection.structureSHA256) || !exact(report.source, 'calculationId,productSHA256,sourceFileSHA256,spinRepresentation') ||
        typeof report.source.calculationId !== 'string' || !digest(report.source.productSHA256) ||
        !digest(report.source.sourceFileSHA256) || typeof report.source.spinRepresentation !== 'string' ||
        !exact(report.basis, 'bindingSHA256') || !digest(report.basis.bindingSHA256) ||
        !exact(report.energy, 'intervalConvention,unit,zero') || report.energy.unit !== 'eV' ||
        report.energy.intervalConvention !== 'lower-inclusive-upper-exclusive' || typeof report.energy.zero !== 'string' ||
        !exact(report.selected, 'fromEV,orbitalIndex,siteId,toEV') || typeof report.selected.siteId !== 'string' ||
        !Number.isSafeInteger(report.selected.orbitalIndex) || report.selected.orbitalIndex < 1 ||
        !Number.isFinite(report.selected.fromEV) || !Number.isFinite(report.selected.toEV) ||
        report.selected.fromEV >= report.selected.toEV || !exact(report.weightedGrid, 'convention,pointCount,shape,weightsNormalized') ||
        !Array.isArray(report.weightedGrid.shape) || report.weightedGrid.shape.length !== 3 ||
        !report.weightedGrid.shape.every(n => Number.isSafeInteger(n) && n > 0) ||
        !Number.isSafeInteger(report.weightedGrid.pointCount) || report.weightedGrid.pointCount < 1 ||
        report.weightedGrid.convention !== 'fractional-reciprocal-3d-periodic-full-grid' || report.weightedGrid.weightsNormalized !== true ||
        !Array.isArray(report.rows) || report.rows.length < 1 || report.rows.length > 512) {
      return { status: 'withheld', reason: 'report-metadata-invalid' };
    }
    let total = 0, selected = 0, priorUpper = report.selected.fromEV;
    for (const row of report.rows) {
      if (!exact(row, 'lowerEV,omittedStatesInBinPerCell,selectedStatesInBinPerCell,totalStatesInBinPerCell,upperEV') ||
          !Number.isFinite(row.lowerEV) || row.lowerEV !== priorUpper || !Number.isFinite(row.upperEV) ||
          row.upperEV <= row.lowerEV || !Number.isFinite(row.totalStatesInBinPerCell) || row.totalStatesInBinPerCell < 0 ||
          !Number.isFinite(row.selectedStatesInBinPerCell) || row.selectedStatesInBinPerCell < 0 ||
          !Number.isFinite(row.omittedStatesInBinPerCell) || row.omittedStatesInBinPerCell < 0 ||
          Math.abs(row.totalStatesInBinPerCell - row.selectedStatesInBinPerCell - row.omittedStatesInBinPerCell) >
            Math.max(1e-12, Math.abs(row.totalStatesInBinPerCell) * 1e-9))
        return { status: 'withheld', reason: 'report-row-arithmetic-invalid' };
      priorUpper = row.upperEV;
      total += row.totalStatesInBinPerCell;
      selected += row.selectedStatesInBinPerCell;
    }
    if (priorUpper !== report.selected.toEV || total < selected || !Number.isFinite(total) || !Number.isFinite(selected))
      return { status: 'withheld', reason: 'report-interval-total-invalid' };
    const omitted = total - selected, fraction = total > 0 ? omitted / total : null, aggregate = report.integrated;
    if (!exact(aggregate, 'omittedFraction,omittedStatesPerCell,selectedStatesPerCell,totalStatesPerCell') ||
        aggregate.totalStatesPerCell !== total || aggregate.selectedStatesPerCell !== selected ||
        aggregate.omittedStatesPerCell !== omitted || aggregate.omittedFraction !== fraction)
      return { status: 'withheld', reason: 'report-integrated-arithmetic-invalid' };
    if (!exact(currentScope, 'basisBindingSHA256,productSHA256,structureId,structureSHA256') ||
        currentScope.structureId !== report.selection.structureId || currentScope.structureSHA256 !== report.selection.structureSHA256 ||
        currentScope.productSHA256 !== report.source.productSHA256 || currentScope.basisBindingSHA256 !== report.basis.bindingSHA256)
      return { status: 'withheld', reason: 'explicit-live-scope-mismatch' };
    return Object.freeze({ status: 'validated-inert-report', report, arithmetic: Object.freeze({
      totalStatesPerCell: total, selectedStatesPerCell: selected, omittedStatesPerCell: total - selected,
      omittedFraction: total > 0 ? (total - selected) / total : null }) });
  } catch {
    return { status: 'withheld', reason: 'report-bounds-or-json-invalid' };
  }
}
