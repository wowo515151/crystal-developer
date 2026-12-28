import { inspectJson } from '../../contracts/src/json.ts';
import { parseJSON } from '../../imports/src/json.ts';
import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';

export function selectedTable(slice,{spin,bandIndex,kIndex}) {
  return slice.projections[spin==='down'?'-1':'1'][bandIndex][kIndex];
}

// Internal: both readings must already match a single original occurrence,
// method, projector definition and unambiguous axis checks.
export function compareMappedProjections(a,b) {
  // The two controls establish the axis order. Align the entire overlapping
  // table by original positions, even for independently cropped exports.
  const left=parseJSON(a.sourceText),right=parseJSON(b.sourceText);
  const x=selectedTable(left,a.selection),y=selectedTable(right,b.selection);
  const sites=new Map(right.sourceIndices.sites.map((id,index)=>[id,index]));
  const orbitals=new Map(right.sourceIndices.orbitals.map((id,index)=>[id,index]));
  let compared=0, conflicts=0;
  for(const [o,id] of left.sourceIndices.orbitals.entries()) {
    const otherOrbital=orbitals.get(id);
    if(otherOrbital===undefined) continue;
    for(const [s,site] of left.sourceIndices.sites.entries()) {
      const otherSite=sites.get(site);
      if(otherSite===undefined) continue;
      compared++;
      if(left.siteIds[s]!==right.siteIds[otherSite] || left.orbitals[o]!==right.orbitals[otherOrbital] ||
        x[o][s]!==y[otherOrbital][otherSite]) conflicts++;
    }
  }
  return {status:conflicts?'conflict':compared?'consistent':'no-overlap',compared,conflicts};
}

// Internal comparison for a validated slice and its matching immutable reading.
// The raw weight has already matched the table at [orbital][site].
export function reviewProjectionOrder(reading, sourceText) {
  if (!reading.projection) return 'energy-only';
  if (!reading.matchedSourceChecks) return 'missing-source-checks';
  const { siteIds, orbitals, projections } = parseJSON(sourceText);
  if (siteIds.length !== orbitals.length) return 'distinct-axis-lengths';
  const table = selectedTable({projections},reading.selection);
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
