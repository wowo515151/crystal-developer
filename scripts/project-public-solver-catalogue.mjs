import assert from 'node:assert/strict';
import { PUBLIC_RIGHTS_PROFILE } from './public-electronic-rights-projection.mjs';
import { publicWithheldRuntimes } from './check-public-site-rights-preflight.mjs';

// Project the catalogue only in the emitted public copy. Historical evidence
// and source catalogue remain intact, and no alternate solver is substituted.
export function projectPublicSolverCatalogue(source, root = process.cwd()) {
  const withheld = publicWithheldRuntimes(root);
  const catalogue = structuredClone(source);
  for (const item of withheld) {
    const matches = catalogue.candidates.filter(candidate => candidate.id === item.id);
    assert.equal(matches.length, 1);
    const candidate = matches[0];
    assert.equal(candidate.implementationStatus, 'implemented');
    candidate.implementationStatus = 'skipped';
    candidate.reason = item.reason;
    candidate.proofStatus = 'Historical evidence remains in the source catalogue. The public profile does not provide this runtime or qualify this route.';
  }
  catalogue.publicRightsProfile = PUBLIC_RIGHTS_PROFILE;
  catalogue.withheldPublicSolvers = withheld.map(item => item.id);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'implemented').length, 19);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'skipped').length, 11);
  return { catalogue, withheld };
}
