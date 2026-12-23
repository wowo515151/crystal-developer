const stages = new Set(['initial', 'path-safety', 'withheld-catalogue', 'pack-receipts', 'electronic-inventory',
  'native-build-inventory', 'renderer-notices', 'solver-receipts', 'source-transform', 'scheduler',
  'origin-registration', 'origin-completeness']);

// Only fixed stage names may enter an official GitHub annotation.
export function publicInventoryFailureAnnotation(stage) {
  return `::error title=Public inventory failure::stage=${stages.has(stage) ? stage : 'unknown'}`;
}
