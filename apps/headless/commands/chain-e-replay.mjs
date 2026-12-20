// Fixed entrypoint in the owned static build. stdin is project data only.
import { workbenchBuildIdentity } from '../../web/owned-workbench/assets.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject } from '../../../packages/projects/src/store.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { runChainE } from '../../../packages/chains/src/chain-e.ts';
import { WorkbenchProjectSession } from '../src/project-session.ts';
import { readChainEReplaySource, prepareChainEReplay, compareChainEReplay, saveChainEReplay,
  readChainEReplayReceipts } from '../src/chain-e-replay.ts';

const maxProjectBytes = 8 * 1024 * 1024;
function check(value, code) { if (!value) throw Object.assign(new Error(code), { code }); }
// The fixed command has no provider client. Deny and count any attempted fetch.
let fetchAttempts = 0;
globalThis.fetch = async () => {
  fetchAttempts++;
  throw Object.assign(new Error('FETCH_DENIED'), { code: 'FETCH_DENIED' });
};

async function readProjectText() {
  const chunks = []; let bytes = 0;
  const timer = setTimeout(() => process.stdin.destroy(Object.assign(new Error('INPUT_TIMEOUT'), { code: 'INPUT_TIMEOUT' })), 10000);
  try {
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      check(bytes <= maxProjectBytes, 'PROJECT_BYTE_LIMIT');
      chunks.push(chunk);
    }
  } finally { clearTimeout(timer); }
  check(bytes > 0, 'PROJECT_REQUIRED');
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 2 && ['inspect', 'recalculate'].includes(args[0]) &&
    /^[a-f0-9]{64}$/.test(args[1]), 'USAGE');
  const [operation, recordSHA256] = args, text = await readProjectText();
  const store = createOwnedProjectStore(new MemoryProjectBackend(), {
    hash: sha256Text, timestamp: () => new Date().toISOString()
  });
  const envelope = await validatePortableProject(text, store.services);
  // This is an isolated memory copy, not proof of host ownership or durable storage.
  const imported = await store.import(text, envelope.id);
  const session = await WorkbenchProjectSession.open(store, envelope.id, envelope.title,
    imported.project.revisions.at(-1).document);
  const revision = session.state.project.revision;
  const source = await readChainEReplaySource(session, revision, recordSHA256, workbenchBuildIdentity);
  const inspection = { version: 1, operation, trust: 'integrity-checked-untrusted',
    scientificQualification: false, storage: 'memory-only', build: workbenchBuildIdentity,
    container: source.container, recordSHA256: source.recordSHA256, packageSHA256: source.packageSHA256,
    sourceTrust: source.sourceTrust, definitionSHA256: source.old.definitionSHA256,
    inputsSHA256: source.old.inputsSHA256 };
  if (operation === 'inspect') return inspection;

  // Only this explicit operation prepares a fresh native handle and runs fixed code.
  const input = await prepareChainEReplay(session, source, workbenchBuildIdentity);
  const result = await runChainE(source.definition, input);
  const comparison = await compareChainEReplay(source, result);
  const saved = await saveChainEReplay(session, revision, source, result, workbenchBuildIdentity,
    () => session.state.project.id === envelope.id && session.state.project.revision === revision);
  const receipts = await readChainEReplayReceipts(session, session.state.project.revision);
  const projectText = await session.export();
  check(Buffer.byteLength(projectText, 'utf8') <= maxProjectBytes, 'PROJECT_BYTE_LIMIT');
  return { ...inspection, comparison, save: saved.accepted, receipts, projectText };
}

const deadline = setTimeout(() => {
  process.stderr.write('CHAIN_E_COMMAND_REJECTED DEADLINE\n');
  process.exit(1);
}, 60000);
try {
  const result = await main();
  const output = JSON.stringify({ ...result, fetchPolicy: 'deny-all-fetch', fetchAttempts });
  check(Buffer.byteLength(output, 'utf8') <= 2 * maxProjectBytes + 128 * 1024, 'RESPONSE_BYTE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('CHAIN_E_COMMAND_REJECTED ' + String(error?.code ?? 'VALIDATION_FAILED').slice(0, 80) + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
