import type { CampaignEvidence } from './chain-campaign.ts';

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
  const rows = evidence.acquiredCoverage.map((coverage, index) => {
    const capture = binding.capture.records[index], projection = binding.rows[index];
    const execution = evidence.rows.find(row => row.id === 'cid' + coverage.cid);
    // A retained response can fail projection. Projection precedes campaign preflight.
    if (!('unavailable' in capture)) acquired++;
    if (projection.state === 'eligible') normalized++;
    if (execution && execution.status !== 'validation-failed') eligible++;
    // A failed invocation can have a code instead of a result. Preflight,
    // duplicate references and skipped rows never invoke the chain.
    if (execution && !['validation-failed', 'duplicate', 'skipped'].includes(execution.status)) attempted++;
    terminal[coverage.status]++;
    return { cid: coverage.cid, sourceSHA256: coverage.sourceSHA256, acquisition: projection.state,
      acquisitionReason: projection.reason, status: coverage.status, reason: coverage.reason,
      executionCode: execution?.code ?? execution?.result?.outputs[0]?.code ?? null,
      duplicateOf: execution?.duplicateOf ?? null, selected: coverage.selected };
  });
  return { scope: 'retained-acquired-campaign' as const, stages: {
    requested: rows.length, acquired, normalized, eligible, attempted, completed: terminal.succeeded,
    converged: null, scientificallyQualified: 0
  }, convergence: 'not-applicable-no-convergence-test' as const, terminal, rows };
}
