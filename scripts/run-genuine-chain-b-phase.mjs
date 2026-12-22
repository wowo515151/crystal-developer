// Observe bootstrap before importing the actual runner. Emit only fixed phase labels.
import { appendFileSync } from 'node:fs';

const allowed = new Set([
  'IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST','OUTPUT_PATH','OUTPUT_PIN',
  'FIXTURE_PIN','HTML_BINDING','REPORT_SIZE','REPORT_SHAPE','REPORT_VALUES','REPORT_PARSE','BROWSER_SPAWN',
  'BROWSER_EXIT','BROWSER_TIMEOUT','TEMP_CONTAINMENT','CLEANUP',
  ...['CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','RUNTIME',
    'PREPARE','SOURCE_BINDING','RUN','RESULT','NO_CANDIDATE','CANDIDATE','SELECTED_BINDING','SAVE','COMMIT','OPEN',
    'REVISION','INSPECT_SAVED','RETAINED','EXPORT','REOPEN','INERT','INERT_SELECTION','INERT_BINDING','PROVIDER_SCOPE','UNCLASSIFIED']
    .map(code => 'FIXTURE_' + code)
]);
if (!process.env.GITHUB_OUTPUT) throw new Error('OUTPUT_UNAVAILABLE');
try {
  await import('./verify-genuine-chain-b.mjs');
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=PASS\n');
} catch (error) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + (allowed.has(error?.message) ? error.message : 'BOOTSTRAP') + '\n');
  process.exitCode = 1;
}
