// New fixed adapter for the historical f37 tree. No project-selected code paths.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { verifyOwnedWorkbenchBuild } from '../verify-owned-workbench-build.mjs';
import { historicalEVersion as version } from './versions.mjs';

const limit = 8 * 1024 * 1024;
const check = (ok, code) => { if (!ok) throw Object.assign(new Error(code), { code }); };
const hash = value => createHash('sha256').update(value).digest('hex');
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Object.assign(new Error('FETCH_DENIED'), { code: 'FETCH_DENIED' }); };

async function readProject() {
  const chunks = []; let bytes = 0;
  const timer = setTimeout(() => process.stdin.destroy(Object.assign(new Error('INPUT_TIMEOUT'), { code: 'INPUT_TIMEOUT' })), 10000);
  try {
    for await (const chunk of process.stdin) {
      bytes += chunk.length; check(bytes <= limit, 'PROJECT_BYTE_LIMIT'); chunks.push(chunk);
    }
  } finally { clearTimeout(timer); }
  check(bytes > 0, 'PROJECT_REQUIRED');
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}
function verifyHistoricalTree() {
  check(process.versions.node === version.node, 'NODE_VERSION');
  try {
    const root = fileURLToPath(new URL('./versions/f37/workbench/', import.meta.url));
    const { manifest } = verifyOwnedWorkbenchBuild(root, version.manifestSHA256);
    const identity = manifest.identityInputs;
    check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
      identity.builderSHA256 === version.builderSHA256 && hash(JSON.stringify(identity)) === version.buildSHA256, 'BUILD_IDENTITY');
  } catch { check(false, 'HISTORICAL_BUILD_UNAVAILABLE_OR_INVALID'); }
}
async function main() {
  const args = process.argv.slice(2);
  check(args.length === 3 && args[0] === version.id && ['inspect', 'recalculate'].includes(args[1]) &&
    /^[a-f0-9]{64}$/.test(args[2]), 'USAGE_OR_VERSION');
  const [, operation, recordSHA256] = args;
  verifyHistoricalTree();
  // Literal platform imports occur only after complete tree verification.
  const { workbenchBuildIdentity: build } = await import('./versions/f37/workbench/apps/web/owned-workbench/assets.mjs');
  const { createOwnedProjectStore } = await import('./versions/f37/workbench/packages/projects/src/owned-project-contracts.js');
  const { MemoryProjectBackend, validatePortableProject } = await import('./versions/f37/workbench/packages/projects/src/store.js');
  const { sha256Text } = await import('./versions/f37/workbench/packages/chains/src/sha256.js');
  const { runChainE } = await import('./versions/f37/workbench/packages/chains/src/chain-e.js');
  const { WorkbenchProjectSession } = await import('./versions/f37/workbench/apps/headless/src/project-session.js');
  const { readChainEReplaySource, prepareChainEReplay, compareChainEReplay, saveChainEReplay, readChainEReplayReceipts } =
    await import('./versions/f37/workbench/apps/headless/src/chain-e-replay.js');
  check(build.format === 'owned-workbench-build@1' && build.sha256 === version.buildSHA256, 'BUILD_IDENTITY');
  const text = await readProject();
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const envelope = await validatePortableProject(text, store.services);
  const imported = await store.import(text, envelope.id);
  const session = await WorkbenchProjectSession.open(store, envelope.id, envelope.title, imported.project.revisions.at(-1).document);
  const revision = session.state.project.revision;
  const source = await readChainEReplaySource(session, revision, recordSHA256, build);
  const inspection = { version: 1, lane: 'new-fixed-historical-adapter', operation, trust: 'integrity-checked-untrusted',
    scientificQualification: false, storage: 'memory-only', build, container: source.container,
    recordSHA256: source.recordSHA256, packageSHA256: source.packageSHA256, sourceTrust: source.sourceTrust,
    definitionSHA256: source.old.definitionSHA256, inputsSHA256: source.old.inputsSHA256 };
  if (operation === 'inspect') return inspection;
  const input = await prepareChainEReplay(session, source, build);
  const result = await runChainE(source.definition, input);
  const comparison = await compareChainEReplay(source, result);
  const saved = await saveChainEReplay(session, revision, source, result, build,
    () => session.state.project.id === envelope.id && session.state.project.revision === revision);
  const receipts = await readChainEReplayReceipts(session, session.state.project.revision);
  const projectText = await session.export();
  check(Buffer.byteLength(projectText, 'utf8') <= limit, 'PROJECT_BYTE_LIMIT');
  return { ...inspection, comparison, save: saved.accepted, receipts, projectText };
}
const deadline = setTimeout(() => {
  process.stderr.write('CHAIN_E_HISTORICAL_REJECTED DEADLINE\n'); process.exit(1);
}, 60000);
try {
  const result = await main();
  const output = JSON.stringify({ ...result, fetchPolicy: 'deny-all-fetch', fetchAttempts });
  check(Buffer.byteLength(output, 'utf8') <= 2 * limit + 128 * 1024, 'RESPONSE_BYTE_LIMIT');
  process.stdout.write(output + '\n');
} catch (error) {
  process.stderr.write('CHAIN_E_HISTORICAL_REJECTED ' + String(error?.code ?? 'VALIDATION_FAILED').slice(0, 80) + '\n');
  process.exitCode = 1;
} finally { clearTimeout(deadline); }
