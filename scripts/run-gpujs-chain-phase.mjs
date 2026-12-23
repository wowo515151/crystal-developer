import { appendFileSync } from 'node:fs';
if (!process.env.GITHUB_OUTPUT) throw Error('OUTPUT');
try { await import('./verify-gpujs-chain.mjs'); }
catch (error) {
  const allowed = ['IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_MANIFEST','OUTPUT_PATH','OUTPUT_PIN',
    'GPU_PIN','NODE_AVAILABILITY','NODE_UNAVAILABLE','NODE_SDK','FIXTURE_PIN','HTML_BINDING','REPORT','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','CLEANUP',
    ...['AVAILABILITY','PLAN','INVALID','RESULT','PRODUCT','LEGACY','REFERENCE','CANCEL','REUSE','LEASE','ACK','SURVIVOR','Q_WAIT','Q_ACK','Q_EVENT','Q_CLOSE','Q_REJECT','SDK_AVAILABILITY','SDK_IDENTITY','AGENT_INVALID','SDK_CANCEL','PROJECT_REOPEN','PROJECT_INVALID','UI_READY','UI_INVALID','UI_CANCEL','UI_STALE','UI_RESULT','UI_SAVE','UI_PROJECT','UI_OPEN','UI_PACKAGE','OTHER'].map(x=>'FIXTURE_'+x)];
  appendFileSync(process.env.GITHUB_OUTPUT,'code='+(allowed.includes(error?.message)?error.message:'BOOTSTRAP')+'\n');
  process.exitCode=1;
}
