import { config } from '/probe-config.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { NativeIndexedDbProjectBackend } from '../../packages/projects/src/native-indexeddb.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { costDocument, prepareCostProject, readCostProject } from './case.mjs';

const projectId = 'project:cost-provenance-browser', witnessKey = config.database + ':witness';
const hashText = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
function check(condition, message) { if (!condition) throw new Error(message); }
function connect() {
  const backend = new NativeIndexedDbProjectBackend(config.database);
  return { backend, store: createOwnedProjectStore(backend, { hash: hashText, timestamp: () => new Date().toISOString() }) };
}
async function prepare() {
  const { backend, store } = connect();
  try {
    check(await backend.get(projectId) === undefined, 'Test project already exists');
    const doc = await costDocument(hashText, ownedProjectSchemaPins.JsonRecord);
    const session = await WorkbenchProjectSession.open(store, projectId, 'Cost provenance test', doc);
    const witness = await prepareCostProject(session, hashText);
    check(session.state.durability === 'indexeddb' && !session.state.unsaved, 'Preparation was not durable');
    sessionStorage.setItem(witnessKey, JSON.stringify(witness));
    return { phase: 'prepared', ...witness };
  } finally { await backend.close(); }
}
async function reopen() {
  check(performance.getEntriesByType('navigation')[0]?.type === 'reload', 'Reload before reopening');
  const witness = JSON.parse(sessionStorage.getItem(witnessKey) ?? 'null');
  check(witness, 'No prepared witness');
  const { backend, store } = connect();
  try {
    const doc = await costDocument(hashText, ownedProjectSchemaPins.JsonRecord);
    const session = await WorkbenchProjectSession.open(store, projectId, 'Unused', doc);
    check(session.state.durability === 'indexeddb' && !session.state.unsaved, 'Reopened project is not durable');
    const actual = await readCostProject(session, hashText);
    check(JSON.stringify(actual) === JSON.stringify(witness), 'Reopened source bindings or accounting changed');
    return { phase: 'reopened', ...actual };
  } finally { await backend.close(); }
}
async function cleanup() {
  check(/^crystal-project-test-cost-[a-f0-9-]{36}$/.test(config.database), 'Unexpected database name');
  await new Promise((resolve, reject) => {
    const deletion = indexedDB.deleteDatabase(config.database);
    deletion.onsuccess = resolve;
    deletion.onerror = () => reject(deletion.error ?? new Error('Test database deletion failed'));
    deletion.onblocked = () => reject(new Error('Test database deletion blocked'));
  });
  sessionStorage.removeItem(witnessKey);
  return { phase: 'test-database-deleted' };
}
const result = document.getElementById('result');
let busy = false;
async function run(action) {
  if (busy) return;
  busy = true;
  try { result.textContent = JSON.stringify({ ok: true, ...await action(), sourceHashes: config.sourceHashes,
    servedHashes: config.servedHashes, scope: 'Conditional accounting with synthetic assumptions; no financial ranking or full R1.' }, null, 2); }
  catch (error) { result.textContent = JSON.stringify({ ok: false, error: String(error?.message ?? error) }, null, 2); }
  finally { busy = false; }
}
document.getElementById('prepare').addEventListener('click', () => void run(prepare));
document.getElementById('reload').addEventListener('click', () => { if (!busy) location.reload(); });
document.getElementById('reopen').addEventListener('click', () => void run(reopen));
document.getElementById('cleanup').addEventListener('click', () => void run(cleanup));
