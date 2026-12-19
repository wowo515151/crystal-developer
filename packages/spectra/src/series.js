import { inspectJson } from '../../contracts/src/json.js';
import { axis, convertAxisPoint, densityJacobian, fail, photonEnergyJ, positiveCoordinate, spectralLimits,                   } from './constants.js';
                                                                                   
                                                                                                                                                                                                                                                                             
                                                                                                                                                                    
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              
                                                                           
                                                                                                               
                                                                                                                                                                                                  
 
                                                                                        
                                                                                                                                                                                                                                                                                             
const issued = new WeakSet        ();
export function frozen   (value   )    { if (value && typeof value === 'object') { for (const child of Object.values(value)) frozen(child); Object.freeze(value); } return value; }
export function object(value         , fields                   )                          { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('object'); const data = value                           ; if (Object.keys(data).length !== fields.length || fields.some(key => !Object.hasOwn(data, key))) fail('fields'); return data; }
export function inspect(value         )       { inspectJson(value, { maxBytes: spectralLimits.bytes, maxNodes: 50000, maxDepth: 20, maxArrayLength: spectralLimits.samples, maxProperties: 64 }); }
function text(value         , field        , max = 256)                          { if (typeof value !== 'string' || !value.trim() || value.length > max) fail(field); }
export function quantity(value         )                                    { if (!['irradiance', 'photon-flux', 'absorption', 'eqe'].includes(value          )) fail('quantity', 'UNSUPPORTED_CAPABILITY'); }
export function isDensity(value                  )                                        { return value === 'irradiance' || value === 'photon-flux'; }
export function unitFor(q                  , a              )         { return q === 'irradiance' ? `W/(m2*${a})` : q === 'photon-flux' ? `photons/(s*m2*${a})` : q === 'absorption' ? '1/m' : '1'; }
export function getSpectrum(value                   )                    { if (!value || !issued.has(value)) fail('native.spectrum'); return value; }
export function contextIssue(series                   )                     {
  if (series.context.orientation === null) return 'ORIENTATION_UNKNOWN'; if (series.context.temperatureK === null) return 'TEMPERATURE_UNKNOWN';
  if (series.context.collection === null) return 'COLLECTION_UNKNOWN'; if (series.context.subGap === null) return 'SUB_GAP_POLICY_UNKNOWN'; return undefined;
}
export function normalizeSpectrum(raw         )                    {
  inspect(raw); const data = object(raw, ['schemaVersion', 'id', 'quantity', 'axis', 'wavelength', 'unit', 'samples', 'interpolation', 'context', 'source']);
  if (data.schemaVersion !== 1 || data.wavelength !== 'vacuum') fail('schema.wavelength', 'UNSUPPORTED_CAPABILITY'); text(data.id, 'id', 160); quantity(data.quantity); axis(data.axis); text(data.unit, 'unit', 64);
  let scale = 1; const canonicalUnit = unitFor(data.quantity, data.axis); if (data.quantity === 'absorption' && data.unit === '1/cm') scale = 100; else if (data.unit !== canonicalUnit) fail('unit', 'UNSUPPORTED_CAPABILITY');
  const interpolation = object(data.interpolation, ['kind', 'maxGap']); if (interpolation.kind === 'linear') { if (typeof interpolation.maxGap !== 'number' || !Number.isFinite(interpolation.maxGap) || interpolation.maxGap <= 0) fail('interpolation.maxGap'); } else if (interpolation.kind !== 'none' || interpolation.maxGap !== null) fail('interpolation', 'UNSUPPORTED_CAPABILITY');
  const context = object(data.context, ['orientation', 'temperatureK', 'collection', 'subGap']);
  if (context.orientation !== null) { text(context.orientation, 'orientation'); if (['unknown', 'unspecified', 'unresolved'].includes(context.orientation.trim().toLowerCase())) fail('orientation.useExplicitNull'); }
  if (context.temperatureK !== null && context.temperatureK !== 'not-applicable' && (typeof context.temperatureK !== 'number' || !Number.isFinite(context.temperatureK) || context.temperatureK < 0 || context.temperatureK > 1e7)) fail('temperatureK');
  if (![null, 'not-applicable', 'external-qe-no-gain'].includes(context.collection                 ) || ![null, 'not-applicable', 'as-sampled-no-extension'].includes(context.subGap                 )) fail('context.policy', 'UNSUPPORTED_CAPABILITY');
  if (isDensity(data.quantity)) { if (context.collection !== 'not-applicable' || context.subGap !== 'not-applicable') fail('illumination.context'); }
  else { if (context.temperatureK === 'not-applicable' || context.subGap === 'not-applicable') fail('optical.context'); if (data.quantity === 'absorption' && context.collection !== 'not-applicable' || data.quantity === 'eqe' && context.collection === 'not-applicable') fail('collection.definition'); }
  const source = object(data.source, ['id', 'version', 'sha256', 'origin']); text(source.id, 'source.id', 160); text(source.version, 'source.version', 160); if (typeof source.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(source.sha256) || !['synthetic-fixture', 'declared-source'].includes(source.origin          )) fail('source');
  if (!Array.isArray(data.samples) || data.samples.length < 2 || data.samples.length > spectralLimits.samples) fail('samples', 'RESOURCE_LIMIT');
  const samples = data.samples.map((raw, sourceIndex) => { const row = object(raw, ['x', 'y']); positiveCoordinate(row.x, data.axis                ); if (row.y !== null) { if (typeof row.y !== 'number' || !Number.isFinite(row.y) || row.y < 0 || row.y > spectralLimits.maxValue || row.y > 0 && row.y < spectralLimits.minPositiveValue) fail('sample.value', 'NUMERIC_RANGE'); if (data.quantity === 'eqe' && row.y > 1) fail('eqe.noGainFraction'); } return { x: row.x, y: row.y === null ? null : (row.y          ) * scale, sourceIndex }; });
  const ascending = samples.every((point, i) => i === 0 || point.x > samples[i - 1].x), descending = samples.every((point, i) => i === 0 || point.x < samples[i - 1].x);
  samples.sort((a, b) => a.x - b.x); let previousConverted = Infinity;
  for (let i = 0; i < samples.length; i++) { if (i && samples[i].x === samples[i - 1].x) fail('samples.duplicateAxis'); const converted = convertAxisPoint(samples[i].x, data.axis, data.axis === 'nm' ? 'eV' : 'nm'); if (!(converted < previousConverted)) fail('samples.convertedAxisCollision', 'NUMERIC_RANGE'); previousConverted = converted; }
  const result = frozen({ ...(JSON.parse(JSON.stringify(raw))                 ), unit: canonicalUnit, samples, normalization: { inputUnit: data.unit, ordinateScale: scale, inputOrder: ascending ? 'ascending'          : descending ? 'descending'          : 'mixed'         , method: 'ascending-source-basis-v1'          } }); issued.add(result); return result;
}
/** Exact transformed-knot matching avoids treating reciprocal roundoff as extrapolation.
 * No epsilon window admits points outside the supplied support.
 */
export function nativeCoordinate(series                   , inputAxis              , x        )                                  {
  if (inputAxis === series.axis) return { x, matched: false }; let lo = 0, hi = series.samples.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >>> 1, point = series.samples[series.samples.length - 1 - mid], transformed = convertAxisPoint(point.x, series.axis, inputAxis); if (x === transformed) return { x: point.x, matched: true }; if (transformed < x) lo = mid + 1; else hi = mid - 1; }
  return { x: convertAxisPoint(x, inputAxis, series.axis), matched: false };
}
export function compatibleQuantity(series                   , requested                  )       { quantity(requested); if (requested !== series.quantity && !(isDensity(requested) && isDensity(series.quantity))) fail('quantity.conversion', 'UNSUPPORTED_CAPABILITY'); }
export function checked(value        , field        , shouldBePositive = false)         { if (!Number.isFinite(value) || value < 0 || value > spectralLimits.maxCalculatedValue || shouldBePositive && value === 0) fail(field, 'NUMERIC_RANGE'); return value; }
function ordinate(series                   , value        , nativeX        , outputAxis              , outputQuantity                  )         {
  const energyJ = photonEnergyJ(nativeX, series.axis);
  let converted = value;
  if (series.quantity !== outputQuantity) converted = outputQuantity === 'irradiance' ? value * energyJ : value / energyJ;
  if (isDensity(outputQuantity)) converted *= densityJacobian(nativeX, series.axis, outputAxis);
  return checked(converted, 'sample.converted', value > 0);
}
export function sampleSpectrum(token                   , request                                                                )                                  {
  const series = getSpectrum(token); inspect(request); const q = request.quantity ?? series.quantity; object(request, request.quantity === undefined ? ['axis', 'x'] : ['axis', 'x', 'quantity']); axis(request.axis); positiveCoordinate(request.x, request.axis); compatibleQuantity(series, q); const issue = contextIssue(series); if (issue) return frozen({ status: 'unknown', reason: issue });
  const points = series.samples, supportA = convertAxisPoint(points[0].x, series.axis, request.axis), supportB = convertAxisPoint(points.at(-1) .x, series.axis, request.axis);
  // Check coverage in the requested coordinates before reciprocal rounding can land on a knot.
  if (request.x < Math.min(supportA, supportB) || request.x > Math.max(supportA, supportB)) return frozen({ status: 'unknown', reason: 'OUTSIDE_COVERAGE' });
  const native = nativeCoordinate(series, request.axis, request.x); if (native.x < points[0].x || native.x > points.at(-1) .x) return frozen({ status: 'unknown', reason: 'OUTSIDE_COVERAGE' });
  let lo = 0, hi = points.length - 1; while (lo <= hi) { const mid = (lo + hi) >>> 1; if (points[mid].x === native.x) { const point = points[mid]; return point.y === null ? frozen({ status: 'unknown', reason: 'MISSING_SAMPLE' }) : frozen({ status: 'known', axis: request.axis, x: request.x, quantity: q, value: ordinate(series, point.y, native.x, request.axis, q), unit: unitFor(q, request.axis), sourceIndices: [point.sourceIndex, point.sourceIndex]         , axisRoundtripKnotMatch: native.matched }); } if (points[mid].x < native.x) lo = mid + 1; else hi = mid - 1; }
  const left = points[hi], right = points[lo]; if (series.interpolation.kind !== 'linear') return frozen({ status: 'unknown', reason: 'INTERPOLATION_UNAVAILABLE' }); if (right.x - left.x > series.interpolation.maxGap) return frozen({ status: 'unknown', reason: 'INTERPOLATION_GAP' }); if (left.y === null || right.y === null) return frozen({ status: 'unknown', reason: 'MISSING_SAMPLE' });
  const weight = (native.x - left.x) / (right.x - left.x), value = (1 - weight) * left.y + weight * right.y;
  return frozen({ status: 'known', axis: request.axis, x: request.x, quantity: q, value: ordinate(series, value, native.x, request.axis, q), unit: unitFor(q, request.axis), sourceIndices: [left.sourceIndex, right.sourceIndex]         , axisRoundtripKnotMatch: native.matched });
}
export function sampleSpectrumView(token                   , request                                                                            ) {
  const series = getSpectrum(token); inspect(request); object(request, request.quantity === undefined ? ['axis', 'xs'] : ['axis', 'xs', 'quantity']); axis(request.axis); const q = request.quantity ?? series.quantity; compatibleQuantity(series, q); if (!Array.isArray(request.xs) || request.xs.length < 1 || request.xs.length > spectralLimits.queryPoints) fail('query.points', 'RESOURCE_LIMIT');
  const points = request.xs.map((x, queryIndex) => { positiveCoordinate(x, request.axis); return { x, queryIndex }; }).sort((a, b) => a.x - b.x); for (let i = 1; i < points.length; i++) if (points[i].x === points[i - 1].x) fail('query.duplicateAxis');
  return frozen({ schemaVersion: 1, kind: 'spectral-sample-view', axis: request.axis, quantity: q, unit: unitFor(q, request.axis), samples: points.map(({ x, queryIndex }) => ({ queryIndex, x, result: sampleSpectrum(series, { axis: request.axis, x, quantity: q }) })),
    interpolationBasis: { axis: series.axis, quantity: series.quantity, unit: series.unit, ...series.interpolation }, source: series.source, context: series.context, limitation: 'Display samples only; no new linear interpolation basis is asserted in the converted coordinates.' });
}
