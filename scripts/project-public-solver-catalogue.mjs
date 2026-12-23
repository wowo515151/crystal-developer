import assert from 'node:assert/strict';
import { PUBLIC_RIGHTS_PROFILE } from './public-electronic-rights-projection.mjs';
import { checkPublicSiteRightsPreflight } from './check-public-site-rights-preflight.mjs';

// Project the catalogue only in the emitted public copy. Historical evidence
// and source catalogue remain intact, and no alternate solver is substituted.
export function projectPublicSolverCatalogue(source, root = process.cwd()) {
  const withheld = checkPublicSiteRightsPreflight(root);
  const catalogue = structuredClone(source);
  const matches = catalogue.candidates.filter(candidate => candidate.id === withheld.id);
  assert.equal(matches.length, 1);
  const candidate = matches[0];
  assert.equal(candidate.implementationStatus, 'implemented');
  candidate.implementationStatus = 'skipped';
  candidate.reason = withheld.reason;
  candidate.proofStatus = 'Historical hosted runtime probe only. The public profile does not provide the Molstar runtime or qualify this route.';
  catalogue.publicRightsProfile = PUBLIC_RIGHTS_PROFILE;
  catalogue.withheldPublicSolvers = [withheld.id];
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'implemented').length, 20);
  assert.equal(catalogue.candidates.filter(item => item.implementationStatus === 'skipped').length, 10);
  return { catalogue, withheld };
}
