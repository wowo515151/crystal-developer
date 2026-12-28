import { canonical, freeze, hash, object, parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { bindMolecularAtomMapReview, verifyMolecularAtomMapReview } from '../../chains/src/molecular-atom-map-selection.mjs';

export const atomMapWireLimit = 1064960;
const reject = code => { throw Object.assign(new Error('Molecular map review unavailable.'), { code }); };
const active = signal => { if (signal?.aborted) reject('CANCELLED'); };

// Project and support copies omit provider identifiers, atom labels, geometry
// and bond tables. The ordered map and opaque hashes can still be sensitive.
function project(result) {
  const flags = { automaticSelection:false, scientificAdmission:false, executed:false, authority:'none' };
  if (result.state === 'withheld') return freeze({ ...result, ...flags });
  const { reference, candidate, mapping, mappingEnumerationSHA256, indexBase, order } = result.review;
  const artifact = { schema:'molecular-map-projection@1', referenceSHA256:reference.endpointSHA256,
    candidateSHA256:candidate.endpointSHA256, mapping, mappingEnumerationSHA256, indexBase, order };
  return freeze({ state:result.state, reviewSHA256:result.reviewSHA256, artifact, ...flags });
}

export async function prepareMolecularMapReview(selection, signal) {
  active(signal);
  const result = await bindMolecularAtomMapReview(selection);
  active(signal);
  return project(result);
}

/** The expected pin belongs to the host. Never extract it from the artifact. */
export async function reopenMolecularMapReview(selection, artifact, expectedReviewSHA256, signal) {
  active(signal);
  hash(expectedReviewSHA256);
  inspectJson(artifact,{maxBytes:8192,maxDepth:3,maxNodes:160,maxArrayLength:128,maxProperties:8});
  const supplied = canonical(artifact);
  const result = await verifyMolecularAtomMapReview(selection, expectedReviewSHA256);
  active(signal);
  const current = project(result);
  if (canonical(current.artifact)!==supplied) reject('STALE_ATOM_MAP_REVIEW');
  return freeze({ ...current, state:'review-consistency-verified', independentIdentityVerified:false });
}

export async function dispatchMolecularMapAgent(text, heldPin, signal) {
  let requestId = 'invalid-request';
  try {
    active(signal);
    if (typeof text !== 'string' || text.length>atomMapWireLimit || new TextEncoder().encode(text).length>atomMapWireLimit)
      reject('RESOURCE_LIMIT');
    const { protocolVersion, requestId:id, method, arguments:args } =
      object(parseJSON(text),['protocolVersion','requestId','method','arguments']);
    if (protocolVersion!==1 || typeof id!=='string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,159}$/.test(id) ||
        method!=='molecular.atom-map.review' || !Array.isArray(args) || args.length!==1)
      reject('VALIDATION_FAILED');
    requestId=id;
    // A supplied pin selects verify-only mode. No fallback to creating a
    // replacement receipt when the archive is missing, stale or damaged.
    const verify=heldPin!==undefined;
    const input=object(args[0],verify ? ['selection','artifact'] : ['selection']);
    const value=verify ? await reopenMolecularMapReview(input.selection,input.artifact,heldPin,signal)
      : await prepareMolecularMapReview(input.selection,signal);
    active(signal);
    return JSON.stringify({protocolVersion:1,requestId,method,ok:true,value});
  } catch(error) {
    const code=['CANCELLED','RESOURCE_LIMIT','STALE_ATOM_MAP_REVIEW'].includes(error?.code)
      ? error.code : 'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,requestId,method:'molecular.atom-map.review',ok:false,
      error:{code,message:'Molecular map review unavailable.'}});
  }
}
