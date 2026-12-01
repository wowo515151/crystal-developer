import { ScientificImportLedger } from '../../packages/imports/src/ledger.ts';
import type { ImportServices } from '../../packages/imports/src/services.ts';
import type { RegisteredHypothesis } from '../../packages/imports/src/types.ts';
import { fail } from '../../packages/imports/src/json.ts';
import { envelope, experimentFixture, importFixture } from '../imports/fixtures.ts';
function assert(value: unknown): asserts value { if (!value) { const error = new Error(); Object.assign(error, { code: 'PERSISTENCE_ASSERTION' }); throw error; } }
async function rejected(work: () => Promise<unknown>, code: string) { let observed; try { await work(); } catch (error) { observed = error && typeof error === 'object' && 'code' in error ? error.code : undefined; } assert(observed === code); }
export async function runPersistenceChecks(services: ImportServices, validators: Record<string, ((value: unknown) => boolean) | undefined>, check: (name: string, work: () => Promise<void>) => Promise<void>) {
  const fixture = await importFixture(services, validators);
  await check('failed native persistence admits no record receipt or identity', async () => {
    const ledger = new ScientificImportLedger(services), prepared = await ledger.prepare(envelope('property', fixture.prediction.id, fixture.prediction));
    await rejected(() => ledger.append(prepared, async proposal => { assert(Object.isFrozen(proposal.entry) && Object.isFrozen(proposal.receipt)); fail('fixture.cas', 'REVISION_CONFLICT'); }), 'REVISION_CONFLICT');
    assert(ledger.list().length === 0 && ledger.receipts().length === 0);
    const result = await ledger.append(prepared, async () => 'durable'); assert(!result.deduplicated && ledger.list().length === 1);
  });
  await check('duplicate append still awaits native revision callback', async () => {
    const ledger = new ScientificImportLedger(services), prepared = await ledger.prepare(envelope('property', fixture.prediction.id, fixture.prediction));
    await ledger.append(prepared); let invoked = 0;
    await rejected(() => ledger.append(prepared, async () => { invoked++; fail('fixture.cas', 'REVISION_CONFLICT'); }), 'REVISION_CONFLICT');
    assert(invoked === 1 && ledger.list().length === 1 && ledger.receipts().length === 1);
  });
  await check('failed hypothesis persistence grants no experimental binding', async () => {
    const ledger = new ScientificImportLedger(services, { phases: [fixture.phase], specimens: [fixture.specimen] }); let candidate: RegisteredHypothesis | undefined;
    await rejected(() => ledger.registerHypothesis(fixture.registration, fixture.resolver, async value => { candidate = value; fail('fixture.cas', 'REVISION_CONFLICT'); }), 'REVISION_CONFLICT');
    assert(candidate); const record = experimentFixture(candidate);
    await rejected(() => ledger.prepare(envelope('experiment', record.id, record)), 'DEPENDENCY_UNAVAILABLE');
    const saved = await ledger.registerHypothesis(fixture.registration, fixture.resolver, async () => 'unsaved-memory');
    assert(saved.ref.hash === candidate.ref.hash); await ledger.prepare(envelope('experiment', record.id, record));
  });
  await check('duplicate hypothesis registration still checks persistence', async () => {
    let invoked = 0; await rejected(() => fixture.ledger.registerHypothesis(fixture.registration, fixture.resolver, async () => { invoked++; fail('fixture.cas', 'REVISION_CONFLICT'); }), 'REVISION_CONFLICT');
    assert(invoked === 1 && (await fixture.ledger.registerHypothesis(fixture.registration, fixture.resolver)).ref.hash === fixture.hypothesis.ref.hash);
  });
}
