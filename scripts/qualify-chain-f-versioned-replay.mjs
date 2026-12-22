// Official step metadata contains only this closed phase vocabulary.
import { appendFileSync } from 'node:fs';
const phases = new Set(['BOOTSTRAP','HOST','PROFILE','COMMAND','BROWSER','CLEANUP']);
globalThis.chainFQualificationPhase = 'BOOTSTRAP';
function publish(phase) {
  if (!process.env.GITHUB_OUTPUT) throw Error('Hosted output unavailable');
  appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '\n');
}
try {
  await import('./verify-chain-f-versioned-replay.mjs');
  publish('PASS');
} catch {
  const phase = phases.has(globalThis.chainFQualificationPhase) ? globalThis.chainFQualificationPhase : 'BOOTSTRAP';
  publish(phase);
  process.exitCode = 1;
}
