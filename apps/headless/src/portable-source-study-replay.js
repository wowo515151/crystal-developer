import { validatePortableProject } from '../../../packages/projects/src/store.js';
import { createOwnedProjectContracts, ownedCatalogueContracts } from '../../../packages/projects/src/owned-project-contracts.js';
import { catalogueSnapshot,                      } from '../../../packages/data/src/catalogue.js';
import { resolveSharedMaterialStudyStructure } from '../../../packages/data/src/shared-material-study.js';
import { resolveMgoEiaIndustrialPriceReferences, verifyMgoRouteCostScenarioComparisonHistory } from '../../../packages/data/src/mgo-process-reference.js';
import { mgoProcessFlowInputKind, resolveMgoProcessFlowInputs } from '../../../packages/data/src/mgo-process-flow-reference.js';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.js';

function unsupported(message        )        { throw Object.assign(new Error(message), { code: 'VALIDATION_FAILED' }); }

/**
 * Read-only source, cost and process-input inspection of a portable snapshot.
 * The declared ID supplies binding context only. No project backend, session,
 * compiler, import or process assessment is used.
 */
export async function replayPortableSourceStudy(text        , catalogue                 ,
  hashText                                   ) {
  const envelope = await validatePortableProject(text, {
    hash: hashText, timestamp: () => new Date().toISOString(), contracts: createOwnedProjectContracts(),
  });
  if (envelope.runs.length) unsupported('Run and compiler replay is outside this source-study view.');
  const revision = envelope.revisions[envelope.revisions.length - 1], document = revision.document;
  if (revision.revision !== envelope.revision || Object.keys(document.priceOverrides).length) {
    unsupported('Only the current saved revision without price overrides is supported.');
  }
  const snapshot = catalogueSnapshot(catalogue), pin = document.packs[0];
  if (snapshot.coverage.state !== 'complete-needed-kinds' || snapshot.coverage.content !== 'real'
    || document.packs.length !== 1 || !pin || pin.id !== snapshot.manifest.id
    || pin.version !== snapshot.manifest.version || pin.manifestSHA256 !== snapshot.coverage.manifestSHA256) {
    unsupported('The snapshot does not pin the one available complete real catalogue.');
  }
  const supported = new Set(['shared-material-study', 'literature-process-route-reference',
    'mgo-economic-source-price-reference', 'mgo-route-cost-scenario-comparison', mgoProcessFlowInputKind]);
  if (document.authoredRecords.some(record => !supported.has(String(record.kind)))) {
    unsupported('The snapshot contains records outside this source-study, conditional-cost and process-input view.');
  }
  const studies = document.authoredRecords.filter(record => record.kind === 'shared-material-study');
  if (!studies.length) unsupported('The snapshot has no source study to revalidate.');
  const hashes = new Set        ();
  for (const study of studies) {
    const hash = String(study.bindingSHA256);
    if (hashes.has(hash)) unsupported('Duplicate source-study binding; no replay is presented.');
    hashes.add(hash);
    await resolveSharedMaterialStudyStructure(snapshot, study, hashText);
  }
  // Validate even unreferenced price records. The comparison verifier only needs
  // price bindings used by active comparisons.
  const prices = await resolveMgoEiaIndustrialPriceReferences(document.authoredRecords, envelope.id, ownedCatalogueContracts, hashText);
  if (prices.issues.length) unsupported('Price history failed original-context validation.');
  const costs = await verifyMgoRouteCostScenarioComparisonHistory(document.authoredRecords, envelope.id,
    new FinancialArithmetic(), hashText, ownedCatalogueContracts);
  if (!costs.valid || costs.issues.length) unsupported('Route, price or comparison history failed original-context validation.');
  const flows = await resolveMgoProcessFlowInputs(document.authoredRecords, envelope.id, costs.routes, hashText);
  if (flows.issues.length) unsupported('Process-flow inputs failed original-context validation; no declarations are presented.');
  return Object.freeze({
    scope: flows.inputs.length ? 'source-study-conditional-cost-and-flow-inputs'          : 'source-study-and-conditional-cost'         ,
    originalProjectId: envelope.id, revision: envelope.revision, documentHash: revision.hash,
    sourceHash: document.source.hash, inputHash: document.input.hash,
    studies: Object.freeze(studies), routes: costs.routes, prices: costs.priceReferences,
    comparisons: costs.comparisons, summaries: costs.summaries, flowInputs: flows.inputs,
  });
}
