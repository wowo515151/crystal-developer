import { projectPubChemCapture } from '../../../packages/chains/src/chain-a-study.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

/** Adapt only the retained result of the maintained PubChem lookup. No acquisition occurs here. */
export async function prepareWorkbenchChainACapture(result) {
  if (!result || result.source !== 'pubchem' || result.format !== 'sdf' ||
      typeof result.id !== 'string' || result.metadata?.cid !== result.id || typeof result.data !== 'string')
    throw new Error('No matching retained PubChem SDF result.');
  if (result.metadata.geometryDimension !== 3)
    throw new Error('The retained result is not a provider-declared 3D conformer.');
  if (result.identityCheck !== 'Embedded CID matches the requested CID.')
    throw new Error('The retained SDF has no matching embedded CID.');
  const record = {
    cid: result.id, sourceUrl: result.sourceUrl, retrievalUrl: result.metadata.retrievalUrl,
    retrievedAt: result.metadata.retrievedAt, rights: result.license,
    representation: 'PubChem SDF text returned by maintained client', dimension: result.metadata.geometryDimension,
    identityCheck: result.identityCheck, sdf: result.data, sha256: await sha256Text(result.data)
  };
  // The shared adapter checks the source fields and V2000 coordinates without running the chain.
  await projectPubChemCapture(record);
  return { schemaVersion: 2, cids: [record.cid], records: [record] };
}
