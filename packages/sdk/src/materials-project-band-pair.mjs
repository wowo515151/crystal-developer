import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';

const errorCode = error => ['CANCELLED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN']
  .includes(error?.code) ? error.code : 'VALIDATION_FAILED';

// Inspect two supplied phases independently. A failure in one phase never
// erases a successful sibling. Identity flags describe reuse only; they do
// not establish phase identity or compare physical values.
export async function inspectMaterialsProjectBandPair(phases, signal) {
  if (!Array.isArray(phases) || phases.length !== 2) {
    throw Object.assign(Error('Two phase inputs are required.'), {code:'VALIDATION_FAILED'});
  }
  const results = [];
  // Keep the requested positions stable while the first export is being hashed.
  const requested = [phases[0], phases[1]];
  for (const phase of requested) {
    try {
      // AbortSignal may throw a DOMException or an arbitrary caller-supplied reason.
      if (signal?.aborted) {
        results.push({status:'unavailable', code:'CANCELLED'});
        continue;
      }
      if (phase?.readFailure) throw Object.assign(Error(),{code:phase.readFailure});
      results.push({status:'inspected', value:await inspectMaterialsProjectBands(phase,signal)});
    } catch (error) {
      results.push({status:'unavailable', code:signal?.aborted ? 'CANCELLED' : errorCode(error)});
    }
  }
  const [a,b] = results;
  const reuse = {source:null, structure:null, phaseIdentity:'not-established', physicalComparison:'not-performed'};
  if (a.status==='inspected' && b.status==='inspected') {
    const left=a.value.identity, right=b.value.identity;
    reuse.source=left.sourceSHA256===right.sourceSHA256;
    reuse.structure=left.structureSHA256===right.structureSHA256;
  }
  return {phases:results,reuse};
}
