// Report only a fixed bootstrap boundary. Test errors remain suppressed by the workflow.
import { appendFileSync } from 'node:fs';
try { await import('../tests/project-source-notices.test.mjs'); }
catch (error) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'report_phase=BOOTSTRAP_IMPORT\n');
  throw error;
}
