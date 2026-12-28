import { createAbsorberComparison } from './absorber-comparison.mjs';

/** Host-retained custody stays outside the agent request. */
export async function createAbsorberComparisonAgent(inventory, applicationReceipts = []) {
  const reader = await createAbsorberComparison(inventory, applicationReceipts);
  return Object.freeze({ dispatch: (text, signal) => reader.dispatch(text, signal) });
}
