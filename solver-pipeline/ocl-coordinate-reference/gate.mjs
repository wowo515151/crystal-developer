import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readProbeIdentity } from './identity.mjs';

try {
  const identity = readProbeIdentity();
  const directory = 'ocl-coordinate-reference-evidence';
  mkdirSync(directory, { recursive: true });
  const report = { schema: 1, kind: 'ocl-coordinate-reference-hosted-identity', state: 'accepted', source: identity };
  writeFileSync(path.join(directory, 'identity.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  process.stdout.write(JSON.stringify({ state: report.state, commit: identity.commit, runId: identity.runId }) + '\n');
} catch {
  process.stderr.write('OCL coordinate probe identity refused before acquisition.\n');
  process.exitCode = 1;
}
