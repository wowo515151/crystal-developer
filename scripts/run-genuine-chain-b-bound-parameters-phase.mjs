// Observe bootstrap before importing the actual runner. Emit only fixed phase labels.
import { appendFileSync } from 'node:fs';

const preflightStages = ['REQUEST','CAPTURE','PROJECTION','DESCRIPTOR','GRAPH'];
const preflightReasons = ['CANCELLED','RESOURCE_LIMIT','INVALID_WIRE_DATA','REQUIRES_3D','REQUIRES_EMBEDDED_CID',
  'V2000_3D_REQUIRED','INVALID_ATOM_COUNT','ATOM_COUNT_OUTSIDE_SCOPE','CID_MISMATCH','MALFORMED_ATOM_ROW',
  'COORDINATE_OUTSIDE_SCOPE','PROJECTION_REJECTED','DUPLICATE_COORDINATES','VALIDATION_REJECTED',
  'UNSUPPORTED_DESCRIPTOR_FEATURE','DESCRIPTOR_FORMAT_REJECTED','IMPLEMENTATION_FAILURE'];
const allowed = new Set([
  'IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_INPUT_CLOSURE','BUILD_MANIFEST','OUTPUT_PATH','OUTPUT_PIN',
  'FIXTURE_PIN','HTML_BINDING','REPORT_SIZE','REPORT_SHAPE','REPORT_VALUES','REPORT_PARSE','BROWSER_SPAWN',
  'BROWSER_EXIT','BROWSER_TIMEOUT','TEMP_CONTAINMENT','CLEANUP',
  ...preflightStages.flatMap(stage => preflightReasons.map(reason => 'FIXTURE_PREPARE_' + stage + '_' + reason)),
  ...['CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','RUNTIME',
    'PREPARE','PARAMETER_BINDING','METHOD_GRAPH_BINDING','SOURCE_BINDING','RUN','RESULT','NO_CANDIDATE','CANDIDATE','SELECTED_BINDING','SAVE','COMMIT','OPEN',
    'REVISION','INSPECT_SAVED','RETAINED','EXPORT','REOPEN','INERT','INERT_SELECTION','INERT_BINDING','PROVIDER_SCOPE','UNCLASSIFIED']
    .map(code => 'FIXTURE_' + code)
]);
if (!process.env.GITHUB_OUTPUT) throw new Error('OUTPUT_UNAVAILABLE');
try {
  await import('./verify-genuine-chain-b-bound-parameters.mjs');
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=PASS\n');
} catch (error) {
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + (allowed.has(error?.message) ? error.message : 'BOOTSTRAP') + '\n');
  process.exitCode = 1;
}
