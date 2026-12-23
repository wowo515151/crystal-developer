import { appendFileSync } from 'node:fs';
if (!process.env.GITHUB_OUTPUT) throw Error('OUTPUT');
try { await import('./verify-webgpu-md-chain.mjs'); }
catch (error) {
  const allowed = ['NODE_IMPORT','NODE_AVAILABILITY','NODE_UNAVAILABLE','BUILD','STAGE','ROUTES','BROWSER_SETUP','BROWSER_RESULT','IDENTITY','BROWSER_VERSION','SOURCE_PIN','NODE_AVAILABILITY','NODE_UNAVAILABLE','BUILD_MANIFEST',
    'OUTPUT_PATH','OUTPUT_PIN','GPU_PIN','RUNTIME_PATH','FIXTURE_PIN','HTML_BINDING','REPORT','BROWSER_SPAWN',
    'BROWSER_EXIT','BROWSER_TIMEOUT','CLEANUP','FIXTURE_AVAILABILITY','FIXTURE_PLAN','FIXTURE_INVALID',
    'FIXTURE_RESULT','FIXTURE_REFERENCE','FIXTURE_CANCEL','FIXTURE_OTHER'];
  appendFileSync(process.env.GITHUB_OUTPUT,'code='+(allowed.includes(error?.message)?error.message:'BOOTSTRAP')+'\n');
  process.exitCode=1;
}
