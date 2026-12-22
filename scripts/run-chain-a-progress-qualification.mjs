import { appendFileSync } from 'node:fs';

const codes = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','ROUTE_PIN','ENTRY_BINDING','BODY_SIZE',
  'REPORT_PARSE','BROWSER_SPAWN','BROWSER_SANDBOX_UNAVAILABLE','BROWSER_TIMEOUT',
  ...['DOM_TIMEOUT','LOAD','PARTIAL_PROGRESS','PARTIAL_EXPORT','PARTIAL_REOPEN','PARTIAL_REEXPORT',
    'COUNTS','DENOMINATOR','INSPECTION','REJECTED_SELECTION','SELECTION_RESTORE','EXPORT_BINDING',
    'FILE_CONTROL','REOPEN','REEXPORT_BINDING','INVALID','VALIDATION_FAILED'].map(code => 'FIXTURE_' + code)]);
let code = 'PASS';
try {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_OUTPUT === undefined) throw Error('IDENTITY');
  await import('./verify-chain-a-browser.mjs');
} catch (error) {
  code = codes.has(error?.message) ? error.message : 'UNCLASSIFIED';
  process.exitCode = 1;
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'code=' + code + '\n');
