import { appendFileSync } from 'node:fs';
const allowed = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST','OUTPUT_PATH',
  'OUTPUT_PIN','FIXTURE_PIN','HTML_BINDING','REPORT_SIZE','REPORT_SHAPE','REPORT_VALUES','REPORT_PARSE',
  'BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','TEMP_CONTAINMENT','CLEANUP',
  ...['INITIAL','ACQUIRE_TIMEOUT','ACQUIRE','RUN_TIMEOUT','DENOMINATOR','SELECTION','INSPECTION','EXPORT_TIMEOUT',
    'EXPORT','EXPORT_BINDING','REOPEN_TIMEOUT','INERT_REOPEN','PROVIDER_SCOPE','UNCLASSIFIED'].map(code => 'FIXTURE_' + code)]);
if (!process.env.GITHUB_OUTPUT) throw Error('OUTPUT_UNAVAILABLE');
try {
  const { evidence } = await import('./verify-chain-a-live-standalone.mjs');
  console.log('CHAIN_A_LIVE_STANDALONE=' + JSON.stringify(evidence));
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=PASS\n');
} catch (error) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + (allowed.has(error?.message) ? error.message : 'BOOTSTRAP') + '\n');
  process.exitCode = 1;
}
