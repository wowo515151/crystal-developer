// GitHub-hosted qualification of the contextual adapter only.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profile = readFileSync('solver-pipeline/hosted-candidate-reference-context-v1/profile.json');
for (const item of [...JSON.parse(profile).files, ...JSON.parse(profile).assets])
  check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'candidate-context-'));
let report;
try {
  const output = join(temp, 'build');
  const build = spawnSync(process.execPath, ['scripts/build-candidate-native.mjs', output],
    { encoding: 'utf8', timeout: 60000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
  check(build.status === 0 && !build.error, 'BUILD');
  const binding = JSON.parse(build.stdout);
  check(binding.profileSHA256 === sha(readFileSync('scripts/candidate-native-build-profile.json')), 'BUILD_PROFILE');
  for (const [path, digest] of Object.entries(binding.emitted))
    check(sha(readFileSync(join(output, path))) === digest, 'EMITTED_PIN');
  const sdk = await import(pathToFileURL(join(output, 'packages/sdk/src/candidate-proposals.js')).href);
  const base = { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K',
    runId: 'run:context', seed: 'seed:context', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const result = await sdk.runDeclaredCandidateReferenceContext(base);
  const ref = result.context.reference, candidate = result.screen.screening.batch.candidates[0];
  const context = result.context.candidates[0];
  check(result.context.referenceDenominator === 1 && ref.id === 'nbs:circ539v1:section2.38:table39' &&
    ref.specimen === 'Mallinckrodt Chemical Works KYD-1' && ref.temperatureCelsius === 25 &&
    ref.cubicLatticeAngstrom === 6.2931 && ref.reportedSpaceGroup === 'Fm-3m' &&
    ref.attribution.doi === '10.6028/NBS.CIRC.539v1' && ref.completeSiteCoordinates === false, 'SOURCE_CONTEXT');
  check(result.context.candidates.length === 1 && context.candidateId === candidate.id &&
    context.compositionContext === 'matches-reported-KCl' && context.referenceId === ref.id &&
    context.geometryComparison === 'unknown-incomplete-reference-sites' && context.prototypeAssignment === 'not-established' &&
    context.candidateSpaceGroup === 'not-determined' && context.disposition === 'abstained' &&
    candidate.geometryStatus === 'hypothetical_unrelaxed' && !candidate.inheritedProperties.length &&
    result.screen.screening.reference.entries.length === 2 && result.scientificQualification === false, 'KCL_SCOPE');
  const other = await sdk.runDeclaredCandidateReferenceContext({ ...base, parentId: 'JVASP-5',
    policyId: 'policy:JVASP-5-Ti-Zr', budget: { ...base.budget, maxSiteVisits: 12 } });
  check(other.context.candidates.length === 1 && other.context.candidates[0].compositionContext === 'no-composition-match' &&
    other.context.candidates[0].referenceId === null && other.context.candidates[0].disposition === 'abstained', 'OTHER_SCOPE');
  const empty = await sdk.runDeclaredCandidateReferenceContext({ ...base, budget: { ...base.budget, maxSiteVisits: 1 } });
  check(empty.context.candidates.length === 0, 'BUDGET');
  const cancelled = new AbortController(); cancelled.abort();
  for (const [request, signal, code] of [[{ ...base, policyId: 'unknown' }, undefined, 'VALIDATION_FAILED'],
    [base, cancelled.signal, 'CANCELLED']]) {
    let error; try { await sdk.runDeclaredCandidateReferenceContext(request, signal); } catch (e) { error = e; }
    check(error?.code === code, 'NEGATIVE');
  }
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, profileSHA256: sha(profile),
    referenceId: ref.id, referenceDenominator: 1, arrangementReferenceDenominator: 2,
    candidateId: candidate.id, composition: context.compositionContext, geometry: context.geometryComparison,
    secondPolicy: 'no-composition-match', negativeAndCancellation: true, scientificQualification: false };
} finally {
  rmSync(temp, { recursive: true, force: true });
}
process.stdout.write(JSON.stringify(report) + '\n');
