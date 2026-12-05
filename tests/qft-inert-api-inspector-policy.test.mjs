import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../scripts/qft-inert-api-inspector.py', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/qft-inert-api-inspection.yml', import.meta.url), 'utf8');

test('QFT inspector pins the official commit/tree and a bounded blob set', () => {
  assert.match(script, /c82e243ed7324d488d46ab55031cff3575680d55/u);
  assert.match(script, /6e673ed4b3204d12731e4eccae024f35da58df7a/u);
  assert.match(script, /MAX_FILES = 20/u);
  assert.match(script, /MAX_FILE_BYTES = 128 \* 1024/u);
  assert.match(script, /MAX_TOTAL_SOURCE_BYTES = 512 \* 1024/u);
  assert.match(script, /MAX_REPORT_BYTES = 48 \* 1024/u);
  assert.match(script, /Git blob content hash mismatch/u);
  assert.match(script, /js\/engine\.js/u);
  assert.match(script, /js\/client\.js/u);
  assert.match(script, /js\/worker\.js/u);
});

test('upstream text is inert and only bounded JSON is persisted', () => {
  assert.match(script, /sourcePersisted": False/u);
  assert.match(script, /sourceEvaluated": False/u);
  assert.match(script, /dependenciesInstalled": False/u);
  assert.match(script, /OUTPUT = "\.runtime\/qft-inert-api-inspection\.json"/u);
  assert.match(script, /output\.write_bytes\(payload\)/u);
  assert.doesNotMatch(script, /(?:^|[^\w.])(?:eval|exec|compile)\s*\(|subprocess|tempfile/u);
  assert.doesNotMatch(script, /write_bytes\(content\)|write_text\(text/u);
});

test('API diagnostics are categorical, preserve partial pins and confine the ephemeral token', () => {
  assert.match(script, /"phase": STATE\.get\("phase"\)/u);
  assert.match(script, /"httpStatus": error\.status if isinstance\(error, InspectionError\)/u);
  assert.match(script, /"pinnedPath": STATE\.get\("pinnedPath"\)/u);
  assert.match(script, /"pinnedBlobSha": STATE\.get\("pinnedBlobSha"\)/u);
  assert.match(script, /"verifiedBlobs": value\.get\("verifiedBlobs"/u);
  assert.match(script, /API_RATE_OR_AUTH_LIMIT/u);
  assert.ok(script.indexOf('parsed.path not in allowed_paths') < script.indexOf('token = os.environ.get("GH_API_TOKEN"'));
  assert.match(script, /returnedObjectFieldNames/u);
  assert.match(script, /returnedObjectFieldScanIsHeuristic/u);
  assert.doesNotMatch(script, /print\([^\n]*token|"token"\s*:/u);
});

test('inspection workflow is manual, main-branch, hosted-authorized and JSON-only', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.ok(workflow.includes("github.ref == format('refs/heads/{0}', github.event.repository.default_branch)"));
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/u);
  assert.match(workflow, /path: \.runtime\/qft-inert-api-inspection\.json/u);
  assert.match(workflow, /GH_API_TOKEN: \$\{\{ github\.token \}\}/u);
  assert.match(workflow, /contents: read/u);
  assert.doesNotMatch(workflow, /push:|pull_request:|schedule:|npm ci|runtime\/\*\*/u);
});
