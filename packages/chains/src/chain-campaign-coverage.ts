import type { CampaignEvidence } from './chain-campaign.ts';
import { acquiredCampaignMethod, acquiredProjectionMethod, campaignMethodAvailability } from './chain-campaign.ts';

/** Describe terminal states without turning a failed attempt into a negative measurement. */
export function campaignOutputGap(status: CampaignEvidence['rows'][number]['status']) {
  switch (status) {
    case 'validation-failed': return 'Preflight rejected the input. The chain did not start and produced no output.';
    case 'operator-failed': return 'The chain was attempted but failed. No completed output is available.';
    case 'duplicate': return 'No separate run was made. The referenced record is not independent validation.';
    case 'cancelled': return 'Chain output was not completed for this record. The attempt was cancelled.';
    case 'skipped': return 'Chain output was not completed for this record. The chain did not start.';
    case 'succeeded': return null;
  }
}

/** Derived display data only. Call with native or verified inert campaign evidence.
 * No changes to the sealed evidence format or authority are made.
 */
export function acquiredCampaignReport(evidence: CampaignEvidence) {
  const binding = evidence.manifest.acquisition;
  if (evidence.schemaVersion !== 2 || !binding || !evidence.acquiredCoverage) return null;
  const categories = ['succeeded', 'unavailable', 'ineligible', 'validation-failed', 'operator-failed',
    'cancelled', 'skipped', 'duplicate'] as const;
  const terminal = Object.fromEntries(categories.map(status => [status, 0])) as Record<typeof categories[number], number>;
  let acquired = 0, normalized = 0, eligible = 0, attempted = 0;
  const sourceClass = { id: 'pubchem-pug-sdf', source: 'PubChem PUG SDF', requested: 0,
    retrieved: 0, eligible: 0, attempted: 0, completed: 0,
    retrievedDimensions: { '2d': 0, '3d': 0, unknown: 0 } };
  const rows = evidence.acquiredCoverage.map((coverage, index) => {
    const capture = binding.capture.records[index], projection = binding.rows[index];
    const execution = evidence.rows.find(row => row.id === 'cid' + coverage.cid);
    // A retained response can fail projection. Projection precedes campaign preflight.
    sourceClass.requested++;
    if (!('unavailable' in capture)) {
      acquired++; sourceClass.retrieved++;
      if (capture.dimension === 2) sourceClass.retrievedDimensions['2d']++;
      else if (capture.dimension === 3) sourceClass.retrievedDimensions['3d']++;
      else sourceClass.retrievedDimensions.unknown++;
    }
    if (projection.state === 'eligible') normalized++;
    const rowEligible = projection.state === 'eligible' && execution?.status !== 'validation-failed';
    if (rowEligible) { eligible++; sourceClass.eligible++; }
    // A failed invocation can have a code instead of a result. Preflight,
    // duplicate references and skipped rows never invoke the chain.
    const rowAttempted = !!execution && !['validation-failed', 'duplicate', 'skipped'].includes(execution.status);
    if (rowAttempted) { attempted++; sourceClass.attempted++; }
    if (coverage.status === 'succeeded') sourceClass.completed++;
    terminal[coverage.status]++;
    const missingEvidence = [] as string[];
    if ('unavailable' in capture) missingEvidence.push('Retrieved source record and coordinates are unavailable.');
    else if (projection.state !== 'eligible') missingEvidence.push('A compatible projected geometry was not produced.');
    if (execution) {
      const gap = campaignOutputGap(execution.status);
      if (gap) missingEvidence.push(gap);
    }
    return { cid: coverage.cid, sourceSHA256: coverage.sourceSHA256, acquisition: projection.state,
      executionId: execution?.id ?? null, inputSHA256: coverage.inputSHA256,
      definitionSHA256: coverage.definitionSHA256, artifactSHA256: coverage.artifactSHA256,
      acquisitionReason: projection.reason, status: coverage.status, reason: coverage.reason,
      executionCode: execution?.code ?? execution?.result?.outputs[0]?.code ?? null,
      duplicateOf: execution?.duplicateOf ?? null, selected: coverage.selected, missingEvidence };
  });
  const methodAvailability = campaignMethodAvailability(evidence.manifest.methodBundleSHA256);
  const methodAvailable = methodAvailability === 'current-native';
  return { scope: 'retained-acquired-campaign' as const, stages: {
    requested: rows.length, acquired, normalized, eligible, attempted, completed: terminal.succeeded,
    converged: null, scientificallyQualified: 0
  }, sourceClasses: [sourceClass], checks: {
    method: { status: methodAvailable ? 'available' as const : 'unavailable-for-replay' as const,
      id: evidence.manifest.method, bundleSHA256: evidence.manifest.methodBundleSHA256, availability: methodAvailability },
    solver: { status: 'inapplicable' as const,
      reason: 'This chain computes a finite point-distance histogram; it does not solve an electronic-structure problem.' },
    model: { status: 'inapplicable' as const,
      reason: 'No molecular or material prediction model is invoked by this method.' },
    independentValidation: { status: 'unknown' as const,
      reason: 'The retained campaign has no independent reference comparison for its outputs.' }
  }, convergence: 'not-applicable-no-convergence-test' as const, terminal, rows,
    evidenceSHA256: evidence.evidenceSHA256 };
}

/** A one-way projection of retained campaign evidence. No project parser or execution handle. */
export function campaignReviewText(evidence: CampaignEvidence, imported: boolean) {
  const report = acquiredCampaignReport(evidence), binding = evidence.manifest.acquisition;
  if (!report || !binding || evidence.manifest.method !== acquiredCampaignMethod ||
      binding.projectionMethod !== acquiredProjectionMethod) return null;
  // The source may supply arbitrary text even in a valid portable record.
  // Emit fixed reasons and opaque identity pins, never provider descriptions.
  const cases = report.rows.map(row => {
    const cid = row.cid;
    const reason = row.status === 'unavailable' ? (row.reason === 'CANCELLED' ? 'acquisition cancelled' : 'source unavailable')
      : row.status === 'ineligible' ? 'geometry projection rejected'
      : row.status === 'succeeded' ? null : row.status;
    const missing: string[] = [];
    if (!row.sourceSHA256) missing.push('source');
    if (!row.inputSHA256) missing.push('method input');
    if (!row.definitionSHA256) missing.push('definition');
    if (!row.artifactSHA256) missing.push('output artifact');
    return { cid, selected: row.selected, status: row.status, reason, duplicateOf: row.duplicateOf,
      sourceSHA256: row.sourceSHA256, inputSHA256: row.inputSHA256, definitionSHA256: row.definitionSHA256,
      artifactSHA256: row.artifactSHA256, missing };
  });
  return JSON.stringify({
    format: 'acquired-campaign-coverage-only@1',
    trust: imported ? 'imported-untrusted' : 'local-retained',
    resumable: false, independentValidation: 'unknown', scientificallyQualified: 0,
    rights: 'unknown; review the original records before redistribution',
    evidenceSHA256: report.evidenceSHA256, manifestSHA256: evidence.manifestSHA256,
    method: acquiredCampaignMethod, methodBundleSHA256: evidence.manifest.methodBundleSHA256,
    methodAvailability: report.checks.method.availability,
    projection: acquiredProjectionMethod, projectionBundleSHA256: binding.projectionBundleSHA256,
    captureSHA256: binding.captureSHA256, studySHA256: binding.studySHA256,
    sourceClass: report.sourceClasses[0].id, stages: report.stages, terminal: report.terminal, cases,
    omitted: ['project history and private fields', 'source payloads, provider messages, coordinates and URLs',
      'method definitions, receipts and output values', 'cache entries and execution handles',
      'provenance verification, redistribution permission and independent scientific qualification']
  }, null, 2);
}
