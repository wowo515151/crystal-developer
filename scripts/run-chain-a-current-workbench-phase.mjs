// Observe bootstrap before importing the actual runner. Emit only fixed phase labels.
import { appendFileSync } from 'node:fs';

const allowed = new Set([
  'IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST','OUTPUT_PATH','OUTPUT_PIN',
  'FIXTURE_PIN','HTML_BINDING','REPORT_SIZE','REPORT_SHAPE','REPORT_VALUES','REPORT_PARSE','BROWSER_SPAWN',
  'BROWSER_EXIT','BROWSER_TIMEOUT','TEMP_CONTAINMENT','CLEANUP',
  ...['CREATE','PROJECT_ID','ACQUIRE','ACQUISITION_HANDOFF','RUN','NO_COMPLETED_3D','SELECTED_CID','INSPECTION','SELECTION','OUTCOME_BINDING',
    'SAVE_AVAILABLE','SAVE','COMMIT','OPEN_PROJECT','REOPEN_REVISION','INSPECT_PROJECT','RETAINED_BINDING',
    'SHOW_PACKAGE','EXPORT','EXPORT_BINDING','REOPEN_PACKAGE','INERT_IMPORT','PROVIDER_SCOPE','UNCLASSIFIED']
    .map(code => 'FIXTURE_' + code)
]);
if (!process.env.GITHUB_OUTPUT) throw new Error('OUTPUT_UNAVAILABLE');
try {
  const { evidence } = await import('./verify-chain-a-current-workbench.mjs');
  console.log('CHAIN_A_CURRENT_WORKBENCH=' + JSON.stringify(evidence));
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=PASS\n');
} catch (error) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + (allowed.has(error?.message) ? error.message : 'BOOTSTRAP') + '\n');
  process.exitCode = 1;
}
