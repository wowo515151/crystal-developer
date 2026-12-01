import { ArtifactStore, type Validators } from '../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../packages/artifacts/src/indexeddb.ts';
import { artifactSource, artifactProvenance } from './fixtures.ts';
/** Actual browser IndexedDB close/reopen test, called by the hosted workbench wrapper. No fake IndexedDB. */
export async function runArtifactPersistenceProbe(validators: Validators) {
  const name = 'crystal-artifact-fixture-' + crypto.randomUUID();
  const firstBackend = new IndexedDbArtifactBackend(name);
  const first = new ArtifactStore({ projectId: 'fixture-project', backend: firstBackend, validators, authorizeSelection: () => true });
  const run = first.openRun({ runId: 'persistence:old', source: artifactSource, provenance: artifactProvenance });
  const original = run.createCollection([{ decimal: '1234567890.00000000000000000001', unknown: { status: 'unknown', reason: 'not measured' }, id: 'plain:data', runId: 'ordinary-data' }]);
  const summary = await run.outputTable({ name: 'synthetic persistence fixture', data: original });
  await run.finish('cancelled'); await firstBackend.close();
  const secondBackend = new IndexedDbArtifactBackend(name);
  try {
    let authorizations = 0;
    const reopened = new ArtifactStore({ projectId: 'fixture-project', backend: secondBackend, validators, authorizeSelection: metadata => { authorizations++; return metadata.summary.hash === summary.hash; } });
    const selection = await reopened.select(summary.id), metadata = reopened.inspect(selection);
    const next = reopened.openRun({ runId: 'persistence:new', source: { ...artifactSource, revision: 2 }, provenance: artifactProvenance });
    const rebound = next.rebind(selection), page = next.page(rebound, { offset: 0, limit: 1 }), binding = next.binding(rebound);
    let staleDenied = false, bareIdDenied = false, closedDenied = false;
    try { next.page(original, { offset: 0, limit: 1 }); } catch { staleDenied = true; }
    try { reopened.read(summary.id as never, { offset: 0, limit: 1 }); } catch { bareIdDenied = true; }
    await next.finish('succeeded');
    try { next.page(rebound, { offset: 0, limit: 1 }); } catch { closedDenied = true; }
    return { durability: reopened.durability, authorizations, summary: metadata.summary, source: metadata.source, binding, original, rebound, page, staleDenied, bareIdDenied, closedDenied, reopenedAfterDatabaseClose: true };
  } finally { await secondBackend.close(); }
}
