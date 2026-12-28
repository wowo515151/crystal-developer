import { reportDiscoveryAttrition } from '../../chains/src/discovery-attrition.mjs';

// Detailed custody information is for private review only.
export { reportDiscoveryAttrition } from '../../chains/src/discovery-attrition.mjs';

// Export only fixed method attribution and pooled completion counts. Never
// release a denominator that would recover a suppressed complementary cell.
export async function exportDiscoverySummary(input, signal) {
  const { sourceMethod, totals } = await reportDiscoveryAttrition(input, signal);
  const { requested, completed } = totals;
  const visible = completed >= 5 && requested - completed >= 5;
  return {
    schemaVersion: 1,
    sourceMethod,
    trust: 'supplied-inert-unverified',
    scientificQualification: false,
    counts: visible ? { requested, completed } : null
  };
}
