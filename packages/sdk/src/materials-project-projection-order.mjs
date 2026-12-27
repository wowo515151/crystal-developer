import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';

// Internal comparison for a validated slice and its matching immutable reading.
// The raw weight has already matched the table at [orbital][site].
export function reviewProjectionOrder(reading, sourceText) {
  if (!reading.projection) return 'energy-only';
  if (!reading.matchedSourceChecks) return 'missing-source-checks';
  const { siteIds, orbitals, projections } = parseJSON(sourceText);
  if (siteIds.length !== orbitals.length) return 'distinct-axis-lengths';
  const { spin, bandIndex, kIndex } = reading.selection;
  const table = projections[spin === 'down' ? '-1' : '1'][bandIndex][kIndex];
  const distinguishes = reading.matchedSourceChecks.some(
    row => table[row.siteIndex][row.orbitalIndex] !== row.rawValue
  );
  return distinguishes ? 'transpose-distinguished' : 'ambiguous-square';
}

/** Inspect the selected projection without returning values or stable identifiers. */
export async function inspectProjectionOrder(request, signal) {
  if (signal?.aborted) throw Object.assign(Error('Cancelled.'), {code:'CANCELLED'});
  inspectJson(request, {maxBytes:1048576,maxDepth:14,maxNodes:50000,maxArrayLength:1024,maxProperties:64});
  const { sourceText } = request;
  const reading = await inspectMaterialsProjectBands(request, signal);
  return Object.freeze({
    orderCheck: reviewProjectionOrder(reading, sourceText),
    sourceVerified: false,
    rightsVerified: false,
    modelAdmissionCount: 0
  });
}
