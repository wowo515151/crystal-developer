import { appendFileSync } from 'node:fs';

const codes = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','ROUTE_PIN','ENTRY_BINDING','BODY_SIZE',
  'REPORT_PARSE','CLEANUP_UNCONFIRMED','BROWSER_SPAWN','BROWSER_SANDBOX_UNAVAILABLE','BROWSER_TIMEOUT',
  ...['DOM_TIMEOUT','LOAD','PARTIAL_PROGRESS','PARTIAL_EXPORT','PARTIAL_REOPEN','PARTIAL_REEXPORT',
    'COUNTS','DENOMINATOR','INSPECTION','REJECTED_SELECTION','SELECTION_RESTORE','EXPORT_BINDING',
    'FILE_CONTROL','REOPEN','REEXPORT_BINDING','EXPORT_BLOB','INVALID','VALIDATION_FAILED'].map(code => 'FIXTURE_' + code)]);
let code = 'PASS';
try {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_OUTPUT === undefined) throw Error('IDENTITY');
  await import('./verify-chain-a-browser.mjs');
} catch (error) {
  const errorClasses = new Map([['SyntaxError','SYNTAX'],['TypeError','TYPE'],
    ['RangeError','RANGE'],['Error','ERROR']]);
  const nativeCodes = new Set(['ERR_MODULE_NOT_FOUND','ERR_UNKNOWN_FILE_EXTENSION','ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX']);
  code = codes.has(error?.message) ? error.message : nativeCodes.has(error?.code) ? error.code
    : 'UNCLASSIFIED_' + (errorClasses.get(error?.name) ?? 'OTHER');
  process.exitCode = 1;
}
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'code=' + code + '\n');
